import { embedQuery } from "./embeddings";
import { buildGroundedPrompt, MAX_ANSWER_TOKENS, NO_MATCH_ANSWER, selectSources } from "./grounding";
import { getChatModel, getOpenAIClient } from "./openai";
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

  const completion = await client.chat.completions.create({
    model,
    temperature: 0,
    max_tokens: MAX_ANSWER_TOKENS,
    messages
  });

  const answer = completion.choices[0]?.message?.content?.trim() || NO_MATCH_ANSWER;

  return { answer, sources: selectSources(answer, sources) };
}
