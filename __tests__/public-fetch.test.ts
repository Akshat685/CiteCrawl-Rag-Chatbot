import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { crawlSite } from "../lib/crawler";
import { BlockedAddressError, createPublicFetch, isPublicAddress, publicFetch } from "../lib/public-fetch";
import { loadRobotsPolicy } from "../lib/robots";

describe("isPublicAddress", () => {
  it.each([
    "127.0.0.1", "0.0.0.0", "10.0.0.1", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1",
    "224.0.0.1", "255.255.255.255", "::", "::1", "fe80::1", "fd00::1", "::ffff:127.0.0.1", "64:ff9b::7f00:1", "not-an-ip"
  ])("blocks %s", address => expect(isPublicAddress(address)).toBe(false));

  it.each(["8.8.8.8", "93.184.216.34", "2606:4700:4700::1111", "::ffff:8.8.8.8"])(
    "allows %s", address => expect(isPublicAddress(address)).toBe(true)
  );
});

describe("requests to a private server", () => {
  let server: Server;
  let port: number;
  let hits: string[] = [];

  beforeAll(async () => {
    server = createServer((request, response) => {
      hits.push(request.url ?? "");
      if (request.url === "/go-ip") response.writeHead(302, { location: `http://127.0.0.2:${port}/secret` });
      if (request.url === "/go-name") response.writeHead(302, { location: `http://localhost:${port}/secret` });
      response.end("internal only");
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    port = (server.address() as AddressInfo).port;
  });
  beforeEach(() => { hits = []; });
  afterAll(() => { server.closeAllConnections(); server.close(); });

  it.each(["127.0.0.1", "localhost", "2130706433", "0x7f.1", "[::ffff:127.0.0.1]"])(
    "never connects to %s", async host => {
      await expect(publicFetch(`http://${host}:${port}/`, {}, 2000)).rejects.toThrow(BlockedAddressError);
      expect(hits).toEqual([]);
    }
  );

  it.each(["/go-ip", "/go-name"])("checks the address again after the redirect from %s", async path => {
    // Only the first hop is allowed, as if 127.0.0.1 were a public website.
    let first = true;
    const allowFirstHop = createPublicFetch(address => {
      const allowed = first && address === "127.0.0.1";
      first = false;
      return allowed;
    });
    const url = `http://127.0.0.1:${port}${path}`;
    await expect(allowFirstHop(url, { redirect: "follow" }, 2000)).rejects.toThrow(BlockedAddressError);
    expect(hits).toEqual([path]);
  });

  it("still fetches an allowed address", async () => {
    const response = await createPublicFetch(() => true)(`http://localhost:${port}/`, {}, 2000);
    expect(await response.text()).toBe("internal only");
  });

  it("stops the crawl and the robots.txt request", async () => {
    await expect(crawlSite(`http://localhost:${port}/`)).rejects.toThrow(BlockedAddressError);
    await loadRobotsPolicy(`http://127.0.0.1:${port}`, "test");
    expect(hits).toEqual([]);
  });
});
