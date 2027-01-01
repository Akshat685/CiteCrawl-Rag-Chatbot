import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { redis } from "../lib/redis";
import type { SiteIndex } from "../lib/types";
import { decodeIndex, encodeIndex, searchIndex } from "../lib/vector-store";
import { startFakeRedis } from "./helpers/fake-redis";

let server: Awaited<ReturnType<typeof startFakeRedis>>;
beforeAll(async () => { server = await startFakeRedis(); });
afterAll(() => server.stop());
beforeEach(() => {
  server.state.down = false;
  server.state.data.clear();
  vi.stubEnv("KV_REST_API_URL", server.url);
  vi.stubEnv("KV_REST_API_TOKEN", "test-token");
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

/** Load the modules again with empty memory, like another server instance or a restart. */
async function newInstance() {
  vi.resetModules();
  delete (globalThis as Record<string, unknown>).__citecrawlIndexes;
  return { ...await import("../lib/vector-store"), ...await import("../lib/rate-limit") };
}

const vector = (seed: number, size: number) => Array.from({ length: size }, (_, i) => Math.sin(seed * 7.3 + i * (1 + seed / 11)) / 40);
const makeIndex = (chunks = 3, size = 64, text = "Text “quoted” नमस्ते"): SiteIndex => ({
  siteId: randomUUID(), rootUrl: "https://example.org/", hostname: "example.org", indexedAt: new Date().toISOString(),
  chunks: Array.from({ length: chunks }, (_, i) => ({
    id: `page-${i}`, url: `https://example.org/${i}`, title: `Page ${i}`, text, chunkIndex: 0, embedding: vector(i, size)
  }))
});

describe("saved indexes", () => {
  it("can be read by another instance after a restart", async () => {
    const index = makeIndex();
    await (await newInstance()).vectorStore.save(index);
    const loaded = await (await newInstance()).vectorStore.get(index.siteId);
    expect(loaded).toMatchObject({ ...index, chunks: index.chunks.map(({ embedding: _embedding, ...chunk }) => chunk) });
    expect(searchIndex(loaded!, index.chunks[2].embedding, 1)[0].chunk.id).toBe("page-2");
  });

  it("expire after 24 hours, in Redis and in memory", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const index = makeIndex();
    const instance = await newInstance();
    await instance.vectorStore.save(index);
    vi.advanceTimersByTime(23 * 3600_000);
    expect(await instance.vectorStore.get(index.siteId)).toBeDefined();
    vi.advanceTimersByTime(3600_000);
    expect(await instance.vectorStore.get(index.siteId)).toBeUndefined();
    expect(await (await newInstance()).vectorStore.get(index.siteId)).toBeUndefined();
  });

  it("saves the largest possible index in several small requests", async () => {
    const text = Array.from({ length: 850 }, () => Math.random().toString(36).slice(2, 9)).join(" ");
    const index = makeIndex(200, 3072, text);
    server.state.largestRequest = 0;
    await (await newInstance()).vectorStore.save(index);
    expect(server.state.largestRequest).toBeLessThan(600_000);
    expect((await (await newInstance()).vectorStore.get(index.siteId))?.chunks).toHaveLength(200);
  });

  it("are not found when a part is missing or the ID is not one of ours", async () => {
    const index = makeIndex();
    await (await newInstance()).vectorStore.save(index);
    server.state.data.delete(`citecrawl:index:${index.siteId}:0`);
    const { vectorStore } = await newInstance();
    expect(await vectorStore.get(index.siteId)).toBeUndefined();
    const before = server.state.requests;
    expect(await vectorStore.get(`${index.siteId}:0`)).toBeUndefined();
    expect(server.state.requests).toBe(before);
  });

  it("still work on the same instance when saving fails", async () => {
    server.state.down = true;
    const index = makeIndex();
    const { vectorStore } = await newInstance();
    await expect(vectorStore.save(index)).rejects.toThrow("HTTP 500");
    expect(await vectorStore.get(index.siteId)).toBeDefined();
    await expect((await newInstance()).vectorStore.get(index.siteId)).rejects.toThrow("HTTP 500");
  });

  it("stay in memory without Redis, up to a limit", async () => {
    vi.stubEnv("KV_REST_API_URL", "");
    const { vectorStore } = await newInstance();
    const indexes = Array.from({ length: 51 }, () => makeIndex(1, 4));
    for (const index of indexes.slice(0, 50)) await vectorStore.save(index);
    await vectorStore.get(indexes[0].siteId); // recently used, so it stays
    await vectorStore.save(indexes[50]);
    expect(await vectorStore.get(indexes[0].siteId)).toBeDefined();
    expect(await vectorStore.get(indexes[1].siteId)).toBeUndefined();
  });

  it("find the same passages after the vectors are compressed", () => {
    const index = makeIndex(200, 768);
    const compact = decodeIndex(encodeIndex(index, 1)).index;
    for (let seed = 0; seed < 20; seed++) {
      const query = vector(seed * 9.7 + 0.37, 768);
      const exact = searchIndex(index, query, 5);
      const found = searchIndex(compact, query, 5);
      found.forEach((match, i) => expect(match.score).toBeCloseTo(exact[i].score, 2));
      expect(found[0].chunk.id).toBe(exact[0].chunk.id);
    }
  });
});

describe("shared limits", () => {
  it("count one client across instances, separately for crawls and chats", async () => {
    const [a, b] = [await newInstance(), await newInstance()];
    for (let i = 0; i < 5; i++) expect((await (i % 2 ? a : b).crawlLimiter.check("192.0.2.1")).allowed).toBe(true);
    expect(await a.crawlLimiter.check("192.0.2.1")).toMatchObject({ allowed: false });
    expect(await b.crawlLimiter.check("192.0.2.1")).toMatchObject({ allowed: false });
    expect((await b.crawlLimiter.check("192.0.2.2")).allowed).toBe(true);
    expect((await b.chatLimiter.check("192.0.2.1")).allowed).toBe(true);
  });

  it("never exceed the daily cap when instances compete", async () => {
    vi.stubEnv("DAILY_CRAWL_LIMIT", "3");
    const [a, b] = [await newInstance(), await newInstance()];
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) => (i % 2 ? a : b).dailyCrawlLimiter.consume()));
    expect(results.filter((result) => result.allowed)).toHaveLength(3);
    expect(await a.dailyCrawlLimiter.check()).toMatchObject({ allowed: false });
    vi.stubEnv("DAILY_CRAWL_LIMIT", "4");
    expect((await b.dailyCrawlLimiter.consume()).allowed).toBe(true);
  });

  it("fall back to local counts when Redis is down", async () => {
    vi.stubEnv("DAILY_CHAT_LIMIT", "1");
    server.state.down = true;
    const instance = await newInstance();
    for (let i = 0; i < 5; i++) expect((await instance.crawlLimiter.check("192.0.2.1")).allowed).toBe(true);
    expect((await instance.crawlLimiter.check("192.0.2.1")).allowed).toBe(false);
    expect((await instance.dailyChatLimiter.consume()).allowed).toBe(true);
    expect((await instance.dailyChatLimiter.consume()).allowed).toBe(false);
  });
});

it("reports rejected commands and wrong keys without showing the token", async () => {
  await expect(redis([["NOPE", "x"]])).rejects.toThrow("unknown command");
  vi.stubEnv("KV_REST_API_TOKEN", "wrong-token");
  await expect(redis([["GET", "x"]])).rejects.toThrow(/^Redis request failed with HTTP 401\.$/);
});
