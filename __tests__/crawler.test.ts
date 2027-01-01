import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { crawlSite } from "../lib/crawler";

// The test site runs on this computer, so allow local addresses here only.
vi.mock("../lib/public-fetch", async importOriginal => {
  const original = await importOriginal<typeof import("../lib/public-fetch")>();
  return { ...original, publicFetch: original.createPublicFetch(() => true) };
});

const words = "Useful words about this product for readers. ".repeat(20);
let server: Server;
let origin: string;

beforeAll(async () => {
  server = createServer((request, response) => {
    response.setHeader("content-type", "text/html");
    if (request.url === "/") response.end(`<p>${words}</p><a href="/broken">1</a><a href="/huge">2</a>`);
    else if (request.url === "/broken") {
      response.write(`<p>${words}</p>`, () => response.destroy());
    } else if (request.url === "/huge") {
      response.end(`<p>${words}</p>${"<!-- padding -->".repeat(200_000)}<p>PAST THE LIMIT</p>`);
    } else response.writeHead(404).end();
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server.closeAllConnections(); server.close(); });

it("limits large pages and keeps the other pages when one breaks", async () => {
  const crawl = await crawlSite(origin, { requestDelayMs: 0 });
  expect(crawl.pages.map(page => page.url)).toEqual([`${origin}/`, `${origin}/huge`]);
  expect(crawl.pages[1].text).not.toContain("PAST THE LIMIT");
  expect(crawl.warnings).toContain(`Read only the first 2 MB of ${origin}/huge`);
  expect(crawl.errors).toEqual([expect.stringContaining(`Failed to read ${origin}/broken`)]);
});
