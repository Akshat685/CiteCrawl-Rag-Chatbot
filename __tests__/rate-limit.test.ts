import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDailyLimiter, createRateLimiter, getClientIp } from "../lib/rate-limit";

const ai = vi.hoisted(() => ({ calls: 0 }));
vi.mock("../lib/embeddings", () => {
  const embed = async (texts: string[]) => { ai.calls += 1; return texts.map(() => [1, 0]); };
  return { embedTexts: embed, embedQuery: async () => (await embed([""]))[0] };
});
vi.mock("../lib/openai", () => ({
  getChatModel: () => "test",
  getOpenAIClient: () => ({
    chat: { completions: { create: async function* () { yield { choices: [{ delta: { content: "Yes [Source 1]." } }] }; } } }
  })
}));
vi.mock("../lib/crawler", () => ({
  DEFAULT_CRAWL_CONFIG: { maxPages: 10, maxDepth: 2 },
  crawlSite: async () => ({
    rootUrl: "https://example.org/", errors: [], warnings: [],
    pages: [{ url: "https://example.org/", title: "Home", text: "Useful text", depth: 0 }]
  })
}));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01T12:00:00Z") });
  vi.resetModules();
  ai.calls = 0;
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

describe("createRateLimiter", () => {
  it("limits each client and recovers as the window moves", () => {
    const limiter = createRateLimiter({ maxRequests: 2, windowMs: 60_000 });
    expect(limiter.check("a").allowed).toBe(true);
    vi.advanceTimersByTime(20_000);
    expect(limiter.check("a").allowed).toBe(true);
    expect(limiter.check("a")).toEqual({ allowed: false, retryAfterSeconds: 40 });
    expect(limiter.check("b").allowed).toBe(true);
    vi.advanceTimersByTime(40_000);
    expect(limiter.check("a").allowed).toBe(true);
    expect(limiter.check("a").allowed).toBe(false);
  });

  it("keeps separate counts for separate limiters", () => {
    const chat = createRateLimiter({ maxRequests: 1, windowMs: 60_000 });
    const crawl = createRateLimiter({ maxRequests: 1, windowMs: 60_000 });
    chat.check("a");
    expect(crawl.check("a").allowed).toBe(true);
  });
});

it("resets the daily limit at midnight UTC", () => {
  const limiter = createDailyLimiter(() => 1);
  expect(limiter.check().allowed).toBe(true);
  expect(limiter.consume().allowed).toBe(true);
  expect(limiter.consume()).toEqual({ allowed: false, retryAfterSeconds: 12 * 3600 });
  vi.advanceTimersByTime(12 * 3600 * 1000);
  expect(limiter.consume().allowed).toBe(true);
});

describe("getClientIp", () => {
  const ip = (forwarded?: string) =>
    getClientIp(new Request("http://localhost", { headers: forwarded ? { "x-forwarded-for": forwarded } : {} }));

  it("ignores addresses the client added itself", () => {
    expect(ip("203.0.113.7")).toBe("203.0.113.7");
    expect(ip("1.1.1.1, 203.0.113.7")).toBe("203.0.113.7");
    vi.stubEnv("TRUSTED_PROXY_COUNT", "2");
    expect(ip("1.1.1.1, 203.0.113.7, 10.0.0.1")).toBe("203.0.113.7");
  });

  it("groups addresses that belong to one client", () => {
    expect(ip("::ffff:203.0.113.7")).toBe("203.0.113.7");
    expect(ip("2001:db8:1:2::1")).toBe(ip("2001:db8:1:2:ffff::9"));
    expect(ip("2001:db8:1:2::1")).not.toBe(ip("2001:db8:1:3::1"));
  });

  it("puts missing and invalid addresses in one group", () => {
    expect([ip(), ip("anything"), ip("1.1.1.1, ")]).toEqual(["unknown", "unknown", "unknown"]);
  });
});

describe("API routes", () => {
  // Fresh modules give every test its own counters.
  async function load() {
    const crawl = await import("../app/api/crawl/route");
    const chat = await import("../app/api/chat/route");
    const call = (post: (request: NextRequest) => Promise<Response>, body: object, client: string) => post(new NextRequest("http://localhost/api", {
      method: "POST", headers: { "x-forwarded-for": client }, body: JSON.stringify(body)
    }));
    return {
      crawl: (client: string, url = "https://example.org") => call(crawl.POST, { url }, client),
      chat: (client: string, siteId: string) => call(chat.POST, { question: "Why?", siteId }, client)
    };
  }

  it("lets a client crawl after using the whole chat limit", async () => {
    const api = await load();
    for (let i = 0; i < 20; i++) expect((await api.chat("192.0.2.1", "none")).status).toBe(404);
    const blocked = await api.chat("192.0.2.1", "none");
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("retry-after")).toBe("60");
    expect((await api.crawl("192.0.2.1")).status).toBe(200);
  });

  it("stops paid calls for every client at the daily limit", async () => {
    vi.stubEnv("DAILY_CRAWL_LIMIT", "1");
    vi.stubEnv("DAILY_CHAT_LIMIT", "1");
    const api = await load();

    // Requests that never reach the AI do not use up the limits.
    expect((await api.crawl("192.0.2.1", "bad")).status).toBe(400);
    expect((await api.chat("192.0.2.1", "none")).status).toBe(404);

    const { siteId } = await (await api.crawl("192.0.2.1")).json();
    expect((await api.chat("192.0.2.1", siteId)).status).toBe(200);
    expect(ai.calls).toBe(2);

    for (const response of [await api.crawl("192.0.2.2"), await api.chat("192.0.2.3", siteId)]) {
      expect(response.status).toBe(429);
      expect(response.headers.get("retry-after")).toBe(String(12 * 3600));
      expect((await response.json()).error).toMatch(/daily limit/);
    }
    expect(ai.calls).toBe(2);
  });

  it("does not exceed the daily limit when crawls run at the same time", async () => {
    vi.stubEnv("DAILY_CRAWL_LIMIT", "1");
    const api = await load();
    const statuses = await Promise.all(["192.0.2.1", "192.0.2.2", "192.0.2.3"].map(async ip => (await api.crawl(ip)).status));
    expect(statuses.sort()).toEqual([200, 429, 429]);
    expect(ai.calls).toBe(1);
  });
});
