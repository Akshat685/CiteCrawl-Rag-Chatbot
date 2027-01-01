import type { RetrievalMatch, Source } from "./types";

// Limits the cost of one answer. Gemini counts its hidden thinking here too, so this is well above a normal answer.
export const MAX_ANSWER_TOKENS = 8_192;

export const NO_MATCH_ANSWER = "I could not find that information in the crawled website content.";

const EXCERPT_CHARS = 300;

const SYSTEM_PROMPT = [
  "Answer only from the provided website excerpts.",
  "Do not use outside knowledge.",
  "If the answer is missing, say so clearly.",
  "Start with a direct answer. When comparing pages, use a short bullet list with bold page names.",
  "Cite supporting pages inline as [Source 1], [Source 2], etc., using the exact SOURCE numbers provided.",
  "Do not repeat URLs or add a bibliography. The interface links each citation to its page.",
  "Keep the answer concise and useful."
].join("\n");

/** Build the model messages and the numbered pages that the answer can cite. */
export function buildGroundedPrompt(question: string, matches: RetrievalMatch[]) {
  const sources = new Map<string, Source & { number: number }>();

  const excerpts = matches.map(({ chunk, score }) => {
    // Multiple retrieved passages can belong to one page in the source list.
    let source = sources.get(chunk.url);
    if (!source) {
      source = {
        number: sources.size + 1,
        url: chunk.url,
        title: chunk.title,
        excerpt: chunk.text.length > EXCERPT_CHARS ? chunk.text.slice(0, EXCERPT_CHARS) + "…" : chunk.text
      };
      sources.set(chunk.url, source);
    }

    return [
      `SOURCE ${source.number}`,
      `URL: ${chunk.url}`,
      `Title: ${chunk.title}`,
      `Chunk: ${chunk.chunkIndex}`,
      `Similarity: ${score.toFixed(4)}`,
      "Excerpt:",
      chunk.text
    ].join("\n");
  });

  return {
    sources: [...sources.values()],
    messages: [
      { role: "system" as const, content: SYSTEM_PROMPT },
      {
        role: "user" as const,
        content: [`Question: ${question}`, "", "Website excerpts:", excerpts.join("\n\n---\n\n")].join("\n")
      }
    ]
  };
}

// Only consulted when an answer cites nothing. A cited answer can say "not available" and still be correct.
const NOT_FOUND =
  /\b(not (contain|found|mention|available|provided)|(cannot|can't|could not|couldn't) find|no information|sorry)/i;

/** Choose the sources to show: the cited pages, or none when the answer was not found. */
export function selectSources<T extends Source & { number: number }>(answer: string, sources: T[]): T[] {
  const cited = new Set<number>();
  // Models also group citations, as in [Source 1, Source 3] or [Sources 1 and 3].
  for (const [group] of answer.matchAll(/\[sources?\s+\d[^\]]*\]/gi)) {
    for (const [number] of group.matchAll(/\d+/g)) cited.add(Number(number));
  }

  const used = sources.filter(source => cited.has(source.number));
  if (used.length > 0) return used;

  // The model sometimes answers without citing. Show what it was given so the reader can still check.
  return NOT_FOUND.test(answer) ? [] : sources;
}
