import { NextRequest } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";
import { POST } from "../app/api/crawl/route";
import { crawlSite } from "../lib/crawler";

const web = vi.hoisted(() => ({ robots: 404, agents: [] as string[], requests: [] as string[], broken: 0 }));
vi.mock("../lib/public-fetch", async importOriginal => ({
  ...await importOriginal<typeof import("../lib/public-fetch")>(),
  publicFetch: async (url: string, init: { headers: Record<string, string> }) => {
    web.agents.push(init.headers["User-Agent"]);
    const path = new URL(url).pathname;
    if (path === "/robots.txt") return new Response("", { status: web.robots });
    web.requests.push(path);
    const number = Number(path.slice(2)) || 0;
    const links = Array.from({ length: 30 }, (_, i) => `<a href="/p${i + 1}">x</a>`).join("");
    const status = number > 0 && number <= web.broken ? 404 : 200;
    return new Response(`<p>${"Useful words about this product. ".repeat(30)}</p>${links}`,
      { status, headers: { "content-type": "text/html" } });
  }
}));
beforeEach(() => { web.robots = 404; web.broken = 0; web.requests = []; web.agents = []; });

const post = (url: string) => POST(new NextRequest("http://localhost/api/crawl", { method: "POST", body: JSON.stringify({ url }) }));

it("does not count broken pages towards the page limit", async () => {
  web.broken = 3;
  const pages: number[] = [];
  const crawl = await crawlSite("https://example.org", { requestDelayMs: 0, maxPages: 5 },
    { onProgress: progress => { if (progress.stage === "reading") pages.push(progress.page); } });
  expect(crawl.pages).toHaveLength(5);
  expect(web.requests).toHaveLength(8);
  expect(pages).toEqual([1, 2, 2, 2, 2, 3, 4, 5]);
});

it("still limits requests when most pages are broken", async () => {
  web.broken = 30;
  await crawlSite("https://example.org", { requestDelayMs: 0, maxPages: 5 });
  expect(web.requests).toHaveLength(10);
});

it("does not crawl when the site cannot serve its rules", async () => {
  web.robots = 503;
  const response = await post("https://example.org");
  expect(response.status).toBe(422);
  expect((await response.json()).error).toContain("This website is having problems");
  expect(web.requests).toEqual([]);
});

it("introduces itself by name, with a contact link only when one is set", async () => {
  await crawlSite("https://example.org", { maxPages: 1 });
  expect(new Set(web.agents)).toEqual(new Set(["CiteCrawlBot/1.0"]));
  vi.stubEnv("CRAWLER_CONTACT_URL", "https://example.org/bot");
  vi.resetModules();
  const { DEFAULT_CRAWL_CONFIG } = await import("../lib/crawler");
  vi.unstubAllEnvs();
  expect(DEFAULT_CRAWL_CONFIG.userAgent).toBe("CiteCrawlBot/1.0 (+https://example.org/bot)");
});

it("rejects addresses that are not web pages", async () => {
  const response = await post("ftp://example.org");
  expect(response.status).toBe(400);
  expect((await response.json()).error).toContain("http://");
});
