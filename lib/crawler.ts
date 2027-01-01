import { setTimeout as sleep } from "node:timers/promises";
import type { Response } from "undici";
import { extractPage } from "./extract";
import { BlockedAddressError, publicFetch, readText } from "./public-fetch";
import { loadRobotsPolicy } from "./robots";
import type { CrawlConfig, CrawlOutput, CrawlProgress, CrawledPage } from "./types";

// Site owners see this name in their logs. The link tells them how to get in touch.
const contactUrl = process.env.CRAWLER_CONTACT_URL;

export const DEFAULT_CRAWL_CONFIG: CrawlConfig = {
  maxPages: 10,
  maxDepth: 2,
  requestDelayMs: 700,
  fetchTimeoutMs: 12_000,
  timeLimitMs: 60_000,
  minPageWords: 80,
  userAgent: contactUrl ? `CiteCrawlBot/1.0 (+${contactUrl})` : "CiteCrawlBot/1.0"
};

const MAX_PAGE_BYTES = 2_000_000;

const TRACKING_PARAMS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
  "utm_id",
  "fbclid",
  "gclid"
];

function wordCount(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

export function normalizeUrl(rawUrl: string, baseUrl?: string): string | null {
  try {
    const url = baseUrl ? new URL(rawUrl, baseUrl) : new URL(rawUrl);

    if (!['http:', 'https:'].includes(url.protocol)) {
      return null;
    }

    url.hash = "";
    url.hostname = url.hostname.toLowerCase();

    if ((url.protocol === "http:" && url.port === "80") || (url.protocol === "https:" && url.port === "443")) {
      url.port = "";
    }

    url.pathname = url.pathname.replace(/\/+/g, "/");
    if (url.pathname.length > 1 && url.pathname.endsWith("/")) {
      url.pathname = url.pathname.slice(0, -1);
    }

    for (const param of TRACKING_PARAMS) {
      url.searchParams.delete(param);
    }
    url.searchParams.sort();

    return url.toString();
  } catch {
    return null;
  }
}

function sameHostname(candidateUrl: string, hostname: string): boolean {
  try {
    return new URL(candidateUrl).hostname === hostname;
  } catch {
    return false;
  }
}

const withoutWww = (hostname: string) => hostname.replace(/^www\./, "");

/** Many sites link to both example.com and www.example.com. Use one form so pages are not read twice. */
function useSiteHostname(url: string, hostname: string): string {
  const parsed = new URL(url);
  if (withoutWww(parsed.hostname) === withoutWww(hostname)) parsed.hostname = hostname;
  return parsed.toString();
}

type CrawlOptions = {
  /** Aborting stops the crawl, and crawlSite throws. */
  signal?: AbortSignal;
  onProgress?: (progress: CrawlProgress) => void;
};

export async function crawlSite(
  inputUrl: string,
  overrides: Partial<CrawlConfig> = {},
  { signal, onProgress }: CrawlOptions = {}
): Promise<CrawlOutput> {
  const config = { ...DEFAULT_CRAWL_CONFIG, ...overrides };
  const deadline = Date.now() + config.timeLimitMs;
  let rootUrl = normalizeUrl(inputUrl);

  if (!rootUrl) {
    throw new Error("Please enter a valid http(s) URL.");
  }

  const root = new URL(rootUrl);
  let hostname = root.hostname;
  let robots = await loadRobotsPolicy(root.origin, config.userAgent, signal);
  const warnings = [...robots.warnings];
  const errors: string[] = [];
  const pages: CrawledPage[] = [];
  const visited = new Set<string>();
  const queued = new Set<string>([rootUrl]);
  const queue: Array<{ url: string; depth: number }> = [{ url: rootUrl, depth: 0 }];

  let lastRequestAt = 0;
  let requestedPages = 0;
  let redirectedTo: string | undefined;

  // Only pages that could be used count towards the limit, so requests need their own.
  const maxRequests = config.maxPages * 2;

  while (queue.length > 0 && pages.length < config.maxPages && requestedPages < maxRequests) {
    signal?.throwIfAborted();
    const current = queue.shift();
    if (!current || current.depth > config.maxDepth || visited.has(current.url)) {
      continue;
    }

    visited.add(current.url);

    if (!sameHostname(current.url, hostname)) {
      continue;
    }

    if (!robots.isAllowed(current.url)) {
      warnings.push(`Skipped by robots.txt: ${current.url}`);
      continue;
    }

    const effectiveDelayMs = Math.max(config.requestDelayMs, robots.crawlDelayMs ?? 0);
    const waitMs = lastRequestAt > 0 ? Math.max(0, lastRequestAt + effectiveDelayMs - Date.now()) : 0;
    // Respect the pause a site asks for. When it does not fit in the time left, stop now.
    if (Date.now() + waitMs >= deadline) {
      const reason = effectiveDelayMs > config.requestDelayMs
        ? `This site asks for a ${effectiveDelayMs / 1000}-second pause between pages`
        : "This site took a long time to read";
      warnings.push(`${reason}, so crawling stopped early. Pages read: ${pages.length}.`);
      break;
    }

    requestedPages += 1;
    onProgress?.({ stage: "reading", page: pages.length + 1, maxPages: config.maxPages });
    if (waitMs > 0) await sleep(waitMs, undefined, { signal });

    let response: Response;
    try {
      response = await publicFetch(
        current.url,
        {
          headers: {
            "User-Agent": config.userAgent,
            Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8"
          },
          redirect: "follow",
          signal
        },
        Math.min(config.fetchTimeoutMs, Math.max(1, deadline - Date.now()))
      );
      lastRequestAt = Date.now();
    } catch (error) {
      // Tell the user when the site they entered is off limits. Later links are only reported.
      if (error instanceof BlockedAddressError && current.depth === 0) throw error;
      const message = error instanceof Error ? error.message : "unknown error";
      errors.push(`Failed to fetch ${current.url}: ${message}`);
      continue;
    }

    const finalUrl = normalizeUrl(response.url || current.url);
    if (!response.ok) {
      warnings.push(`Skipped ${current.url}: HTTP ${response.status}`);
      continue;
    }

    // The entered address may switch between example.com and www.example.com. Crawl where it leads.
    if (finalUrl && current.depth === 0 && !sameHostname(finalUrl, hostname)) {
      const final = new URL(finalUrl);
      if (withoutWww(final.hostname) === withoutWww(hostname)) {
        rootUrl = finalUrl;
        hostname = final.hostname;
        robots = await loadRobotsPolicy(final.origin, config.userAgent, signal);
        warnings.push(...robots.warnings);
      } else {
        redirectedTo = final.hostname;
      }
    }

    if (!finalUrl || !sameHostname(finalUrl, hostname)) {
      warnings.push(`Skipped redirected out-of-scope URL from ${current.url}`);
      continue;
    }

    if (finalUrl !== current.url) {
      if (visited.has(finalUrl)) continue;
      if (!robots.isAllowed(finalUrl)) {
        warnings.push(`Skipped by robots.txt: ${finalUrl}`);
        continue;
      }
    }

    visited.add(finalUrl);

    const contentType = response.headers.get("content-type") ?? "";
    if (!contentType.includes("text/html") && !contentType.includes("application/xhtml+xml")) {
      warnings.push(`Skipped non-HTML page: ${finalUrl}`);
      continue;
    }

    let page: { text: string; truncated: boolean };
    try {
      page = await readText(response, MAX_PAGE_BYTES);
    } catch (error) {
      const message = error instanceof Error ? error.message : "unknown error";
      errors.push(`Failed to read ${finalUrl}: ${message}`);
      continue;
    }

    if (page.truncated) {
      warnings.push(`Read only the first ${MAX_PAGE_BYTES / 1_000_000} MB of ${finalUrl}`);
    }
    const extracted = extractPage(page.text);

    if (wordCount(extracted.text) >= config.minPageWords) {
      pages.push({
        url: finalUrl,
        title: extracted.title,
        text: extracted.text,
        depth: current.depth
      });
    } else {
      warnings.push(`Skipped low-text page: ${finalUrl}`);
    }

    if (current.depth >= config.maxDepth) {
      continue;
    }

    for (const href of extracted.links) {
      const linkedUrl = normalizeUrl(href, finalUrl);
      const nextUrl = linkedUrl && useSiteHostname(linkedUrl, hostname);
      if (!nextUrl || queued.has(nextUrl) || visited.has(nextUrl)) {
        continue;
      }

      if (!sameHostname(nextUrl, hostname)) {
        continue;
      }

      queued.add(nextUrl);
      queue.push({ url: nextUrl, depth: current.depth + 1 });
    }
  }

  signal?.throwIfAborted();
  return { rootUrl, pages, errors, warnings, redirectedTo };
}
