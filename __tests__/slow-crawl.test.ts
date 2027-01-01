import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "../app/api/crawl/route";
import { crawlSite } from "../lib/crawler";

const ai = vi.hoisted(() => ({ calls: 0 }));
vi.mock("../lib/embeddings", () => ({
  embedTexts: async (texts: string[]) => { ai.calls += 1; return texts.map(() => [1, 0]); }
}));
vi.mock("../lib/public-fetch", async importOriginal => {
  const original = await importOriginal<typeof import("../lib/public-fetch")>();
  return { ...original, publicFetch: original.createPublicFetch(() => true) };
});

const words = "Useful words about this product for readers. ".repeat(20);
const links = Array.from({ length: 9 }, (_, i) => `<a href="/page-${i}">Page</a>`).join("");
let server: Server;
let origin: string;
let robots = "";
let requests: string[] = [];

beforeAll(async () => {
  server = createServer((request, response) => {
    const path = request.url ?? "";
    requests.push(path);
    if (path === "/robots.txt") return void response.end(robots);
    response.setHeader("content-type", "text/html");
    if (path === "/drip") {
      const timer = setInterval(() => response.write(`<p>${words}</p>`), 50);
      return void response.on("close", () => clearInterval(timer));
    }
    if (path === "/stuck") return; // never answers
    response.end(`<p>${words}</p>${links}`);
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server.closeAllConnections(); server.close(); });
beforeEach(() => { robots = ""; requests = []; ai.calls = 0; });

const pageRequests = () => requests.filter(path => path !== "/robots.txt").length;
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

describe("time limits", () => {
  it.each(["/drip", "/stuck"])("gives up on a page that is too slow: %s", async path => {
    const started = Date.now();
    const crawl = await crawlSite(origin + path, { fetchTimeoutMs: 300 });
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(crawl.errors).toEqual([expect.stringContaining("took longer than 0.3 seconds")]);
  });

  it("keeps the pages already read when time runs out", async () => {
    const started = Date.now();
    const crawl = await crawlSite(origin, { requestDelayMs: 200, timeLimitMs: 700 });
    expect(Date.now() - started).toBeLessThan(1_500);
    expect(crawl.pages.length).toBeGreaterThan(1);
    expect(crawl.pages.length).toBeLessThan(10);
    expect(crawl.warnings.at(-1)).toBe(
      `This site took a long time to read, so crawling stopped early. Pages read: ${crawl.pages.length}.`);
  });

  it("does not ignore or wait for an hour-long pause between pages", async () => {
    robots = "User-agent: *\nCrawl-delay: 3600";
    const started = Date.now();
    const crawl = await crawlSite(origin);
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(pageRequests()).toBe(1);
    expect(crawl.warnings.at(-1)).toBe(
      "This site asks for a 3600-second pause between pages, so crawling stopped early. Pages read: 1.");
  });
});

it("stops when the caller aborts, during a pause or a slow page", async () => {
  for (const path of ["/", "/stuck"]) {
    requests = [];
    const controller = new AbortController();
    const crawl = crawlSite(origin + path, { requestDelayMs: 5_000 }, { signal: controller.signal });
    setTimeout(() => controller.abort(), 200);
    const started = Date.now();
    await expect(crawl).rejects.toThrow();
    expect(Date.now() - started).toBeLessThan(1_500);
    expect(pageRequests()).toBe(1);
  }
});

describe("crawl route", () => {
  const post = (body: unknown, accept?: string, signal?: AbortSignal) => POST(new NextRequest("http://localhost/api/crawl", {
    method: "POST", signal, body: typeof body === "string" ? body : JSON.stringify(body),
    headers: { "x-forwarded-for": `203.0.113.${Math.floor(Math.random() * 250)}`, ...(accept && { accept }) }
  }));
  const parse = (text: string) => text.trim().split("\n\n").map(event => JSON.parse(event.replace("data: ", "")));

  it("streams progress and the result", async () => {
    const response = await post({ url: origin, maxPages: 2 }, "text/event-stream");
    const events = parse(await response.text());
    expect(events.slice(0, 3)).toEqual([
      { type: "progress", stage: "reading", page: 1, maxPages: 2 },
      { type: "progress", stage: "reading", page: 2, maxPages: 2 },
      { type: "progress", stage: "indexing", passages: expect.any(Number) }
    ]);
    expect(events[3]).toMatchObject({ type: "result", status: 200, body: { pagesCrawled: 2 } });
    expect(events).toHaveLength(4);
  });

  it("still returns plain JSON and real status codes to other clients", async () => {
    const ok = await post({ url: origin, maxPages: 1 });
    expect([ok.status, (await ok.json()).pagesCrawled]).toEqual([200, 1]);
    for (const body of ["not json", "null", { url: "nope" }]) {
      const bad = await post(body, "text/event-stream");
      expect(bad.status).toBe(400);
      expect(typeof (await bad.json()).error).toBe("string");
    }
  });

  it("stops reading pages and never calls the AI after the visitor leaves", async () => {
    const reader = (await post({ url: origin }, "text/event-stream")).body!.getReader();
    await reader.read();
    await reader.cancel();
    const controller = new AbortController();
    const aborted = post({ url: origin }, undefined, controller.signal);
    await pause(300);
    controller.abort();
    expect((await aborted).status).toBe(499);
    const before = pageRequests();
    await pause(1_200);
    expect(pageRequests()).toBe(before);
    expect(ai.calls).toBe(0);
  });
});
