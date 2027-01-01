import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { chunkPages } from "@/lib/chunk";
import { crawlSite, DEFAULT_CRAWL_CONFIG } from "@/lib/crawler";
import { embedTexts } from "@/lib/embeddings";
import { createLogger } from "@/lib/logger";
import { BlockedAddressError } from "@/lib/public-fetch";
import { crawlLimiter, dailyCrawlLimiter, getClientIp, shortenIp, type LimitResult } from "@/lib/rate-limit";
import type { IndexedChunk, SiteIndex } from "@/lib/types";
import { vectorStore } from "@/lib/vector-store";

const log = createLogger("api/crawl");

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Every chunk is a paid embedding, so one crawl has a fixed maximum cost.
const MAX_CHUNKS = 200;

// ── Input validation schema ────────────────────────────────────
const CrawlRequestSchema = z.object({
  url: z
    .string({ error: "URL is required." })
    .trim()
    .min(1, "URL is required.")
    .url("Please enter a valid URL."),
  maxPages: z
    .number()
    .int()
    .min(1)
    .max(50)
    .optional()
    .default(DEFAULT_CRAWL_CONFIG.maxPages),
  maxDepth: z
    .number()
    .int()
    .min(0)
    .max(4)
    .optional()
    .default(DEFAULT_CRAWL_CONFIG.maxDepth)
});

function dailyLimitResponse(result: Extract<LimitResult, { allowed: false }>) {
  log.error("Daily crawl limit reached");
  return NextResponse.json(
    { error: "CiteCrawl has reached its daily limit for crawls. Please try again tomorrow." },
    { status: 429, headers: { "Retry-After": String(result.retryAfterSeconds) } }
  );
}

export async function POST(request: NextRequest) {
  const startTime = Date.now();

  // ── Rate limiting ──────────────────────────────────────────────
  const clientIp = getClientIp(request);
  const rateLimitResult = await crawlLimiter.check(clientIp);

  if (!rateLimitResult.allowed) {
    log.warn({ client: shortenIp(clientIp) }, "Rate limited");
    return NextResponse.json(
      {
        error: `Too many crawl requests. Please wait ${rateLimitResult.retryAfterSeconds} seconds before trying again.`
      },
      {
        status: 429,
        headers: {
          "Retry-After": String(rateLimitResult.retryAfterSeconds)
        }
      }
    );
  }

  try {
    // ── Input validation ───────────────────────────────────────────
    const rawBody = await request.json();
    const parseResult = CrawlRequestSchema.safeParse(rawBody);

    if (!parseResult.success) {
      const firstError = parseResult.error.issues[0];
      log.warn({ error: firstError?.message }, "Invalid crawl request");
      return NextResponse.json(
        { error: firstError?.message ?? "Invalid request." },
        { status: 400 }
      );
    }

    const { url, maxPages, maxDepth } = parseResult.data;
    // A full URL can contain private details, so logs keep only the hostname.
    const site = new URL(url).hostname;
    log.info({ site, maxPages, maxDepth, client: shortenIp(clientIp) }, "Crawl started");

    // Do not crawl someone's site when the result could not be indexed.
    const dailyCheck = await dailyCrawlLimiter.check();
    if (!dailyCheck.allowed) return dailyLimitResponse(dailyCheck);

    // ── Crawl ────────────────────────────────────────────────────
    const crawlStart = Date.now();
    const crawl = await crawlSite(url, { maxPages, maxDepth });
    const crawlDurationMs = Date.now() - crawlStart;
    log.info(
      { site, pagesCrawled: crawl.pages.length, warnings: crawl.warnings.length, errors: crawl.errors.length, crawlDurationMs },
      "Crawl completed"
    );

    const allChunks = chunkPages(crawl.pages);
    const chunks = allChunks.slice(0, MAX_CHUNKS);
    if (allChunks.length > chunks.length) {
      crawl.warnings.push(`This site has a lot of text. Only the first ${MAX_CHUNKS} of ${allChunks.length} passages were indexed.`);
    }
    if (chunks.length === 0) {
      log.warn({ site }, "Crawl produced zero chunks");
      return NextResponse.json(
        {
          error: crawl.redirectedTo
            ? `That address redirects to another site, ${crawl.redirectedTo}. Enter that address to crawl it.`
            : "Crawl completed, but no useful text chunks were found.",
          warnings: crawl.warnings,
          errors: crawl.errors
        },
        { status: 422 }
      );
    }

    // ── Embed & index ────────────────────────────────────────────
    const dailyUse = await dailyCrawlLimiter.consume();
    if (!dailyUse.allowed) return dailyLimitResponse(dailyUse);

    const embedStart = Date.now();
    const embeddings = await embedTexts(chunks.map((chunk) => chunk.text));
    const embedDurationMs = Date.now() - embedStart;
    log.info({ chunksEmbedded: chunks.length, embedDurationMs }, "Embedding completed");

    const indexedChunks: IndexedChunk[] = chunks.map((chunk, index) => ({
      ...chunk,
      embedding: embeddings[index]
    }));

    const root = new URL(crawl.rootUrl);
    // Anyone with this ID can ask about the site, so it must be impossible to guess.
    const siteId = randomUUID();
    const siteIndex: SiteIndex = {
      siteId,
      rootUrl: crawl.rootUrl,
      hostname: root.hostname,
      indexedAt: new Date().toISOString(),
      chunks: indexedChunks
    };

    try {
      await vectorStore.save(siteIndex);
    } catch (error) {
      // The embeddings are already paid for, and this server can still answer.
      log.error({ error: error instanceof Error ? error.message : String(error) }, "Could not save the index");
      crawl.warnings.push("This site could not be saved. If questions stop working, crawl it again.");
    }

    const totalDurationMs = Date.now() - startTime;
    log.info({ siteId, site, pagesCrawled: crawl.pages.length, chunksCreated: chunks.length, totalDurationMs }, "Index saved — crawl pipeline complete");

    return NextResponse.json({
      siteId,
      rootUrl: crawl.rootUrl,
      pagesCrawled: crawl.pages.length,
      chunksCreated: chunks.length,
      errors: crawl.errors,
      warnings: crawl.warnings
    });
  } catch (error) {
    if (error instanceof BlockedAddressError) {
      log.warn({ client: shortenIp(clientIp) }, "Blocked crawl of a non-public address");
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    const raw = error instanceof Error ? error.message : String(error);
    log.error({ error: raw, durationMs: Date.now() - startTime }, "Crawl pipeline failed");

    let message = raw;
    if (raw.includes("503")) {
      message = "The AI service is temporarily unavailable (503). Please wait a moment and try again.";
    } else if (raw.includes("429")) {
      message = "Too many requests — the AI service is rate-limiting us (429). Please wait a few seconds and try again.";
    } else if (raw.includes("401") || raw.includes("403")) {
      message = "Authentication failed. Please check that your API key is correct in .env.local.";
    }

    return NextResponse.json({ error: message }, { status: 500 });
  }
}
