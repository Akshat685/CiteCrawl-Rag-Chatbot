import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { embedQuery } from "@/lib/embeddings";
import { buildGroundedPrompt, MAX_ANSWER_TOKENS, NO_MATCH_ANSWER, selectSources } from "@/lib/grounding";
import { createLogger } from "@/lib/logger";
import { getChatModel, getOpenAIClient } from "@/lib/openai";
import { publicErrorMessage } from "@/lib/public-error";
import { chatLimiter, dailyChatLimiter, getClientIp, shortenIp, type LimitResult } from "@/lib/rate-limit";
import type { SiteIndex } from "@/lib/types";
import { searchIndex, vectorStore } from "@/lib/vector-store";

const log = createLogger("api/chat");

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TOP_K = 5;

// ── Input validation schema ────────────────────────────────────
const ChatRequestSchema = z.object({
  question: z
    .string({ error: "Question is required." })
    .trim()
    .min(1, "Question is required.")
    .max(2000, "Question is too long (max 2000 characters)."),
  siteId: z
    .string({ error: "Site ID is required. Crawl a website first." })
    .min(1, "Site ID is required. Crawl a website first.")
});

function dailyLimitResponse(result: Extract<LimitResult, { allowed: false }>) {
  log.error("Daily question limit reached");
  return NextResponse.json(
    { error: "CiteCrawl has reached its daily limit for questions. Please try again tomorrow." },
    { status: 429, headers: { "Retry-After": String(result.retryAfterSeconds) } }
  );
}

export async function POST(request: NextRequest) {
  const startTime = Date.now();

  // ── Rate limiting ──────────────────────────────────────────────
  const clientIp = getClientIp(request);
  const rateLimitResult = await chatLimiter.check(clientIp);

  if (!rateLimitResult.allowed) {
    log.warn({ client: shortenIp(clientIp) }, "Rate limited");
    return NextResponse.json(
      {
        error: `Too many requests. Please wait ${rateLimitResult.retryAfterSeconds} seconds before asking again.`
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
    const rawBody = await request.json().catch(() => undefined);
    const parseResult = ChatRequestSchema.safeParse(rawBody);

    if (!parseResult.success) {
      const message = rawBody && typeof rawBody === "object" ? parseResult.error.issues[0]?.message : undefined;
      log.warn({ error: message }, "Invalid chat request");
      return NextResponse.json({ error: message ?? "Invalid request." }, { status: 400 });
    }

    const { question, siteId } = parseResult.data;
    log.info({ siteId, questionLength: question.length }, "Chat request received");

    // ── Look up the index on the server ────────────────────────────
    let siteIndex: SiteIndex | undefined;
    try {
      siteIndex = await vectorStore.get(siteId);
    } catch (error) {
      log.error({ siteId, error: error instanceof Error ? error.message : String(error) }, "Could not load the index");
      return NextResponse.json({ error: "The saved website could not be loaded. Please try again in a moment." }, { status: 503 });
    }
    if (!siteIndex) {
      log.warn({ siteId }, "Site index not found");
      return NextResponse.json(
        { error: "Site index not found. The index may have expired — please crawl the website again." },
        { status: 404 }
      );
    }

    // ── Retrieve relevant chunks ──────────────────────────────────
    const dailyUse = await dailyChatLimiter.consume();
    if (!dailyUse.allowed) return dailyLimitResponse(dailyUse);

    const retrievalStart = Date.now();
    const queryEmbedding = await embedQuery(question);
    const matches = searchIndex(siteIndex, queryEmbedding, TOP_K);
    const retrievalMs = Date.now() - retrievalStart;

    log.info(
      {
        matchCount: matches.length,
        topScore: matches[0]?.score?.toFixed(4),
        retrievalMs
      },
      "Retrieval completed"
    );

    if (matches.length === 0) {
      return NextResponse.json({
        answer: NO_MATCH_ANSWER,
        sources: []
      });
    }

    const { messages, sources } = buildGroundedPrompt(question, matches);

    // ── Stream the LLM response (Item 9) ──────────────────────────
    const client = getOpenAIClient();
    const model = getChatModel();

    const stream = await client.chat.completions.create({
      model,
      temperature: 0,
      max_tokens: MAX_ANSWER_TOKENS,
      stream: true,
      messages
    });

    // ── Stream via SSE ────────────────────────────────────────────
    const encoder = new TextEncoder();

    const readable = new ReadableStream({
      async start(controller) {
        let fullAnswer = "";
        const addText = (content: string) => {
          fullAnswer += content;
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: "token", content })}\n\n`));
        };

        try {
          for await (const chunk of stream) {
            const choice = chunk.choices[0];
            if (choice?.delta?.content) addText(choice.delta.content);
            if (choice?.finish_reason === "length") {
              log.warn({ siteId }, "Answer reached the length limit");
              addText("\n\nThis answer was cut short because it became too long. Try a more specific question.");
            }
          }

          const shownSources = selectSources(fullAnswer, sources);

          // Send sources and completion event
          controller.enqueue(
            encoder.encode(
              `data: ${JSON.stringify({
                type: "done",
                sources: shownSources
              })}\n\n`
            )
          );

          const totalMs = Date.now() - startTime;
          log.info(
            { siteId, answerLength: fullAnswer.length, sourcesShown: shownSources.length, totalMs },
            "Chat response streamed"
          );
        } catch (streamError) {
          const msg = streamError instanceof Error ? streamError.message : String(streamError);
          log.error({ error: msg }, "Stream error");
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify({ type: "error", error: publicErrorMessage(streamError) })}\n\n`)
          );
        } finally {
          controller.close();
        }
      }
    });

    return new Response(readable, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive"
      }
    });
  } catch (error) {
    const raw = error instanceof Error ? error.message : String(error);
    log.error({ error: raw, durationMs: Date.now() - startTime }, "Chat pipeline failed");
    return NextResponse.json({ error: publicErrorMessage(error) }, { status: 500 });
  }
}
