import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "../app/api/chat/route";
import { readAnswer } from "../app/api-client";
import { buildGroundedPrompt, selectSources } from "../lib/grounding";
import type { IndexedChunk } from "../lib/types";
import { vectorStore } from "../lib/vector-store";

const model = vi.hoisted(() => ({ answer: "" }));
vi.mock("../lib/embeddings", () => ({ embedQuery: async () => [1, 0] }));
vi.mock("../lib/openai", () => ({
  getChatModel: () => "test",
  getOpenAIClient: () => ({
    chat: { completions: { create: async function* () {
      for (const content of model.answer.match(/.{1,7}/gs) ?? []) yield { choices: [{ delta: { content } }] };
    } } }
  })
}));

const siteId = "00000000-0000-4000-8000-000000000001";
const chunk = (page: string, chunkIndex = 0): IndexedChunk => ({
  id: page + chunkIndex, url: `https://example.org/${page}`, title: page, text: `Text of ${page}`, chunkIndex, embedding: [1, 0]
});
const sources = [1, 2, 3].map(number => ({ number, url: `https://example.org/${number}`, title: `Page ${number}` }));
const shown = (answer: string) => selectSources(answer, sources).map(source => source.number);

describe("selectSources", () => {
  it.each([
    "Single sign-on is not available on the free plan, but the Team plan includes it [Source 1].",
    "Sorry, but refunds are not provided after 30 days [Source 1]."
  ])("keeps the source of a correct answer: %s", answer => expect(shown(answer)).toEqual([1]));

  it.each([
    ["Both apply [Source 1, Source 3].", [1, 3]],
    ["Both apply [Sources 2 and 3].", [2, 3]],
    ["Later first [Source 3], then [source 1].", [1, 3]],
    ["Only one exists [Source 2] [Source 9].", [2]]
  ])("shows only the cited pages: %s", (answer, expected) => expect(shown(answer)).toEqual(expected));

  it.each([
    "I could not find that information in the crawled website content.",
    "The excerpts do not contain pricing details.",
    "I'm sorry, the pages don't say."
  ])("shows nothing when the answer was not found: %s", answer => expect(shown(answer)).toEqual([]));

  it("shows every retrieved page when an answer forgets its citations", () => {
    expect(shown("The Team plan costs $19 per month.")).toEqual([1, 2, 3]);
  });
});

it("numbers passages from the same page once in the prompt", () => {
  const matches = [chunk("a"), chunk("b"), chunk("a", 1)].map(item => ({ chunk: item, score: 1 }));
  const prompt = buildGroundedPrompt("Why?", matches);
  expect(prompt.sources.map(source => [source.number, source.title])).toEqual([[1, "a"], [2, "b"]]);
  expect(prompt.messages[1].content.match(/^SOURCE \d/gm)).toEqual(["SOURCE 1", "SOURCE 2", "SOURCE 1"]);
});

describe("POST /api/chat", () => {
  beforeEach(() => vectorStore.save({
    siteId, rootUrl: "https://example.org/", hostname: "example.org", indexedAt: "", chunks: [chunk("a"), chunk("b")]
  }));
  const ask = async (answer: string) => {
    model.answer = answer;
    const body = JSON.stringify({ question: "Is SSO free?", siteId });
    return readAnswer(await POST(new NextRequest("http://localhost/api/chat", { method: "POST", body })), () => {});
  };

  it("delivers the cited page to the browser with its original number", async () => {
    const answer = "SSO is not available on the free plan [Source 2].";
    expect(await ask(answer)).toMatchObject({ answer, sources: [{ number: 2, url: "https://example.org/b" }] });
  });

  it("sends no sources for a missing answer", async () => {
    expect((await ask("The excerpts do not mention this.")).sources).toEqual([]);
  });
});
