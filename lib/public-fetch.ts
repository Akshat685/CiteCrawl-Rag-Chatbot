import { lookup } from "node:dns";
import { isIP, type LookupFunction } from "node:net";
import ipaddr from "ipaddr.js";
import { Agent, buildConnector, fetch, type RequestInit, type Response } from "undici";

export class BlockedAddressError extends Error {
  constructor() {
    super("That address is not a public website. Enter a public http:// or https:// URL.");
    this.name = "BlockedAddressError";
  }
}

/** False for loopback, private, link-local (cloud metadata) and other reserved ranges. */
export function isPublicAddress(address: string): boolean {
  // process() unwraps IPv4-mapped IPv6, so ::ffff:127.0.0.1 is treated as 127.0.0.1.
  return ipaddr.isValid(address) && ipaddr.process(address).range() === "unicast";
}

/**
 * Create a fetch for untrusted URLs. Addresses are checked when a socket opens, so the
 * check covers every redirect, and DNS cannot change between the check and the connection.
 */
export function createPublicFetch(isAllowed: (address: string) => boolean = isPublicAddress) {
  const checkedLookup: LookupFunction = (hostname, options, callback) => {
    lookup(hostname, { ...options, all: true }, (error, addresses) => {
      if (error) return callback(error, "");
      if (!addresses.length || !addresses.every(({ address }) => isAllowed(address))) {
        return callback(new BlockedAddressError(), "");
      }
      if (options.all) return callback(null, addresses);
      callback(null, addresses[0].address, addresses[0].family);
    });
  };

  const connect = buildConnector({ lookup: checkedLookup });
  const dispatcher = new Agent({
    connect(options, callback) {
      // Node skips the lookup when the host is already an IP address.
      const host = options.hostname.replace(/^\[|\]$/g, "");
      if (isIP(host) && !isAllowed(host)) return callback(new BlockedAddressError(), null);
      connect(options, callback);
    }
  });

  return async function publicFetch(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
    const controller = new AbortController();
    const caller = init.signal;
    const stop = () => controller.abort(caller?.reason);
    if (caller?.aborted) stop();
    caller?.addEventListener("abort", stop, { once: true });
    // Not cleared when the headers arrive, so a body that is sent slowly is stopped too.
    setTimeout(() => controller.abort(new Error(`took longer than ${timeoutMs / 1000} seconds`)), timeoutMs).unref();

    try {
      return await fetch(url, { ...init, dispatcher, signal: controller.signal });
    } catch (error) {
      // undici reports connection failures as "fetch failed" with the reason in `cause`.
      if (error instanceof Error && error.cause instanceof BlockedAddressError) throw error.cause;
      throw error;
    }
  };
}

/** Read at most maxBytes (after decompression) so one response cannot fill the server's memory. */
export async function readText(response: Response, maxBytes: number): Promise<{ text: string; truncated: boolean }> {
  const decoder = new TextDecoder();
  let text = "";
  let remaining = maxBytes;

  for await (const chunk of response.body ?? []) {
    const bytes: Uint8Array = chunk;
    text += decoder.decode(bytes.subarray(0, remaining), { stream: true });
    remaining -= bytes.length;
    // Leaving the loop also cancels the rest of the download.
    if (remaining < 0) return { text, truncated: true };
  }

  return { text: text + decoder.decode(), truncated: false };
}

export const publicFetch = createPublicFetch();
