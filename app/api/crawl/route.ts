import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { chunkPages } from "@/lib/chunk";
import { crawlSite, DEFAULT_CRAWL_CONFIG } from "@/lib/crawler";
import { embedTexts } from "@/lib/embeddings";
import { createLogger } from "@/lib/logger";
import { BlockedAddressError } from "@/lib/public-fetch";
import { crawlLimiter, dailyCrawlLimiter, getClientIp, shortenIp, type LimitResult } from "@/lib/rate-limit";
import type { CrawlProgress, IndexedChunk, SiteIndex } from "@/lib/types";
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

type Outcome = { status: number; body: Record<string, unknown>; headers?: Record<string, string> };

function dailyLimitOutcome(result: Extract<LimitResult, { allowed: false }>): Outcome {
  log.error("Daily crawl limit reached");
  return {
    status: 429,
    body: { error: "CiteCrawl has reached its daily limit for crawls. Please try again tomorrow." },
    headers: { "Retry-After": String(result.retryAfterSeconds) }
  };
}

async function runCrawl(
  { url, maxPages, maxDepth }: z.infer<typeof CrawlRequestSchema>,
  clientIp: string,
  signal: AbortSignal,
  onProgress: (progress: CrawlProgress) => void
): Promise<Outcome> {
  const startTime = Date.now();

  try {
    // A full URL can contain private details, so logs keep only the hostname.
    const site = new URL(url).hostname;
    log.info({ site, maxPages, maxDepth, client: shortenIp(clientIp) }, "Crawl started");

    // Do not crawl someone's site when the result could not be indexed.
    const dailyCheck = await dailyCrawlLimiter.check();
    if (!dailyCheck.allowed) return dailyLimitOutcome(dailyCheck);

    // ── Crawl ────────────────────────────────────────────────────
    const crawlStart = Date.now();
    const crawl = await crawlSite(url, { maxPages, maxDepth }, { signal, onProgress });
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
      return {
        status: 422,
        body: {
          error: crawl.redirectedTo
            ? `That address redirects to another site, ${crawl.redirectedTo}. Enter that address to crawl it.`
            : "Crawl completed, but no useful text chunks were found.",
          warnings: crawl.warnings,
          errors: crawl.errors
        }
      };
    }

    // ── Embed & index ────────────────────────────────────────────
    const dailyUse = await dailyCrawlLimiter.consume();
    if (!dailyUse.allowed) return dailyLimitOutcome(dailyUse);

    onProgress({ stage: "indexing", passages: chunks.length });
    const embedStart = Date.now();
    const embeddings = await embedTexts(chunks.map((chunk) => chunk.text), signal);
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

    return {
      status: 200,
      body: {
        siteId,
        rootUrl: crawl.rootUrl,
        pagesCrawled: crawl.pages.length,
        chunksCreated: chunks.length,
        errors: crawl.errors,
        warnings: crawl.warnings
      }
    };
  } catch (error) {
    if (signal.aborted) {
      log.info({ client: shortenIp(clientIp), durationMs: Date.now() - startTime }, "Crawl cancelled by the visitor");
      return { status: 499, body: { error: "The crawl was cancelled." } };
    }

    if (error instanceof BlockedAddressError) {
      log.warn({ client: shortenIp(clientIp) }, "Blocked crawl of a non-public address");
      return { status: 400, body: { error: error.message } };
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

    return { status: 500, body: { error: message } };
  }
}

export async function POST(request: NextRequest) {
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

  // ── Input validation ───────────────────────────────────────────
  const rawBody = await request.json().catch(() => undefined);
  const parseResult = CrawlRequestSchema.safeParse(rawBody);

  if (!parseResult.success) {
    const message = rawBody && typeof rawBody === "object" ? parseResult.error.issues[0]?.message : undefined;
    log.warn({ error: message }, "Invalid crawl request");
    return NextResponse.json({ error: message ?? "Invalid request." }, { status: 400 });
  }

  // ── Crawl, with live progress for clients that ask for it ──────
  const left = new AbortController();
  const signal = AbortSignal.any([request.signal, left.signal]);

  if (!request.headers.get("accept")?.includes("text/event-stream")) {
    const { status, body, headers } = await runCrawl(parseResult.data, clientIp, signal, () => {});
    return NextResponse.json(body, { status, headers });
  }

  const encoder = new TextEncoder();
  const events = new ReadableStream({
    async start(controller) {
      const send = (event: object) => {
        if (!signal.aborted) controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      };
      const { status, body } = await runCrawl(parseResult.data, clientIp, signal, (progress) =>
        send({ type: "progress", ...progress })
      );
      // The HTTP status was sent when the stream opened, so the real one travels in the event.
      send({ type: "result", status, body });
      if (!left.signal.aborted) controller.close();
    },
    cancel() {
      left.abort();
    }
  });

  return new Response(events, {
    headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" }
  });
}
