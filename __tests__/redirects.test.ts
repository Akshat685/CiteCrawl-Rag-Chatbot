import { NextRequest } from "next/server";
import { Response } from "undici";
import { beforeEach, expect, it, vi } from "vitest";
import { POST } from "../app/api/crawl/route";
import { crawlSite } from "../lib/crawler";

const words = "Useful words about this product for readers. ".repeat(20);
const page = (...links: string[]) => `<p>${words}</p>${links.map(link => `<a href="${link}">link</a>`).join("")}`;

// A tiny fake web: a page's HTML, or where it redirects.
const web = vi.hoisted(() => ({ pages: {} as Record<string, string | { to: string }>, requests: [] as string[] }));
vi.mock("../lib/public-fetch", async importOriginal => ({
  ...await importOriginal<typeof import("../lib/public-fetch")>(),
  publicFetch: async (url: string) => {
    web.requests.push(url);
    let entry = web.pages[url];
    while (typeof entry === "object") {
      url = entry.to;
      entry = web.pages[url];
    }
    const response = new Response(entry ?? "", { status: entry === undefined ? 404 : 200, headers: { "content-type": "text/html" } });
    Object.defineProperty(response, "url", { value: url });
    return response;
  }
}));

const crawl = (url: string) => crawlSite(url, { requestDelayMs: 0 });
beforeEach(() => { web.requests = []; });

it.each([
  ["https://example.org/", "https://www.example.org/"],
  ["https://www.example.org/", "https://example.org/"]
])("continues on the new hostname from %s", async (from, to) => {
  web.pages = { [from]: { to }, [to]: page("/a", `${from}b`, `${to}b`), [`${to}a`]: page(), [`${to}b`]: page() };
  const result = await crawl(from);
  expect(result.rootUrl).toBe(to);
  expect(result.pages.map(item => item.url)).toEqual([to, `${to}a`, `${to}b`]);
  expect(web.requests).not.toContain(`${from}b`);
});

it("follows the robots.txt of the new hostname", async () => {
  web.pages = {
    "https://example.org/": { to: "https://www.example.org/" },
    "https://www.example.org/robots.txt": "User-agent: *\nDisallow: /private",
    "https://www.example.org/": page("/private", "/moved"),
    "https://www.example.org/private": page(),
    "https://www.example.org/moved": { to: "https://www.example.org/private/b" },
    "https://www.example.org/private/b": page()
  };
  const result = await crawl("https://example.org/");
  expect(result.pages.map(item => item.url)).toEqual(["https://www.example.org/"]);
  expect(web.requests).not.toContain("https://www.example.org/private");
  expect(result.warnings.filter(item => item.startsWith("Skipped by robots.txt"))).toHaveLength(2);
});

it("reads a page only once when another link redirects to it", async () => {
  web.pages = { "https://example.org/": page("/home"), "https://example.org/home": { to: "https://example.org/" } };
  expect((await crawl("https://example.org/")).pages).toHaveLength(1);
});

it.each(["https://other.org/", "https://docs.example.org/", "https://www.example.org.evil.org/"])(
  "does not crawl %s and tells the user where the address leads", async to => {
    web.pages = { "https://example.org/": { to }, [to]: page("/a") };
    const response = await POST(new NextRequest("http://localhost/api/crawl", {
      method: "POST", headers: { "x-forwarded-for": "192.0.2.1" }, body: JSON.stringify({ url: "https://example.org" })
    }));
    expect(response.status).toBe(422);
    expect((await response.json()).error).toContain(`redirects to another site, ${new URL(to).hostname}.`);
  }
);

it("ignores a later link that redirects to the www hostname of another site", async () => {
  web.pages = {
    "https://example.org/": page("/out"), "https://example.org/out": { to: "https://www.other.org/" }, "https://www.other.org/": page()
  };
  const result = await crawl("https://example.org/");
  expect(result.pages).toHaveLength(1);
  expect(result.redirectedTo).toBeUndefined();
});
