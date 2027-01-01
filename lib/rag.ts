import { embedQuery } from "./embeddings";
import { buildGroundedPrompt, NO_MATCH_ANSWER, selectSources } from "./grounding";
import { getChatModel, getOpenAIClient } from "./openai";
import { withRetry } from "./retry";
import type { ChatApiResponse, SiteIndex } from "./types";
import { searchIndex } from "./vector-store";

const TOP_K = 5;

export async function answerQuestion(question: string, siteIndex: SiteIndex): Promise<ChatApiResponse> {
  if (!siteIndex) {
    throw new Error("No crawled site index found. Crawl a website before asking questions.");
  }

  const queryEmbedding = await embedQuery(question);
  const matches = searchIndex(siteIndex, queryEmbedding, TOP_K);

  if (matches.length === 0) {
    return {
      answer: NO_MATCH_ANSWER,
      sources: []
    };
  }

  const client = getOpenAIClient();
  const model = getChatModel();
  const { messages, sources } = buildGroundedPrompt(question, matches);

  // Wrap in retry — transient 429/503 errors are retried with exponential backoff
  const completion = await withRetry(
    () =>
      client.chat.completions.create({
        model,
        temperature: 0,
        messages
      }),
    {
      maxRetries: 3,
      onRetry: (_error, attempt) => {
        console.warn(`⚠️ Chat completion retry #${attempt}`);
      }
    }
  );

  const answer = completion.choices[0]?.message?.content?.trim() || NO_MATCH_ANSWER;

  return { answer, sources: selectSources(answer, sources) };
}
