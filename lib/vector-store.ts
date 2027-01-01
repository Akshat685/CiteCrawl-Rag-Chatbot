import { gunzipSync, gzipSync } from "node:zlib";
import { hasRedis, redis } from "./redis";
import type { IndexedChunk, RetrievalMatch, SiteIndex } from "./types";

export const INDEX_LIFETIME_HOURS = 24;

const LIFETIME_SECONDS = INDEX_LIFETIME_HOURS * 3600;
const MAX_INDEXES_IN_MEMORY = 50;
// Redis providers limit the size of one request, so a large index is saved in parts.
const PART_CHARS = 500_000;
const TRANSFER_TIMEOUT_MS = 10_000;
const SITE_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

type StoredIndex = { index: SiteIndex; expiresAt: number };

// Development reloads modules, so the map lives on globalThis.
const globalForStore = globalThis as unknown as { __citecrawlIndexes?: Map<string, StoredIndex> };

/** Recently used indexes. With Redis this is only a cache that saves downloads. */
function memory(): Map<string, StoredIndex> {
  return (globalForStore.__citecrawlIndexes ??= new Map());
}

function remember(index: SiteIndex, expiresAt: number): void {
  const indexes = memory();
  for (const [id, stored] of indexes) {
    if (stored.expiresAt <= Date.now()) indexes.delete(id);
  }
  // Adding an entry again moves it to the end, so the first one is the least recently used.
  indexes.delete(index.siteId);
  indexes.set(index.siteId, { index, expiresAt });
  for (const id of indexes.keys()) {
    if (indexes.size <= MAX_INDEXES_IN_MEMORY) break;
    indexes.delete(id);
  }
}

/**
 * Store each vector as one byte per number, about a tenth of its size as JSON. Cosine
 * similarity ignores the length of a vector, so the scale does not need to be kept.
 */
export function encodeIndex(index: SiteIndex, expiresAt: number): string {
  const vectors = index.chunks.map(({ embedding }) => {
    const largest = embedding.reduce((max, value) => Math.max(max, Math.abs(value)), 0) || 1;
    return Buffer.from(Int8Array.from(embedding, (value) => Math.round((value / largest) * 127)).buffer).toString("base64");
  });
  const chunks = index.chunks.map(({ embedding: _embedding, ...chunk }) => chunk);
  return gzipSync(JSON.stringify({ ...index, chunks, vectors, expiresAt })).toString("base64");
}

export function decodeIndex(data: string): StoredIndex {
  const { vectors, expiresAt, ...index } = JSON.parse(gunzipSync(Buffer.from(data, "base64")).toString());
  const chunks = index.chunks.map((chunk: Omit<IndexedChunk, "embedding">, i: number) => ({
    ...chunk,
    embedding: Array.from(new Int8Array(Buffer.from(vectors[i], "base64")))
  }));
  return { index: { ...index, chunks }, expiresAt };
}

export const vectorStore = {
  /** Save an index for INDEX_LIFETIME_HOURS. If Redis fails, it still works on this server and the call throws. */
  async save(index: SiteIndex): Promise<void> {
    const expiresAt = Date.now() + LIFETIME_SECONDS * 1000;
    remember(index, expiresAt);
    if (!hasRedis()) return;

    const data = encodeIndex(index, expiresAt);
    const parts = data.match(new RegExp(`.{1,${PART_CHARS}}`, "g")) ?? [];
    await Promise.all(parts.map((part, i) =>
      redis([["SET", `index:${index.siteId}:${i}`, part, "EX", LIFETIME_SECONDS]], TRANSFER_TIMEOUT_MS)
    ));
    // Written last, so a half-saved index is never found.
    await redis([["SET", `index:${index.siteId}`, parts.length, "EX", LIFETIME_SECONDS]]);
  },

  async get(siteId: string): Promise<SiteIndex | undefined> {
    if (!SITE_ID.test(siteId)) return undefined;

    const cached = memory().get(siteId);
    if (cached && cached.expiresAt > Date.now()) {
      remember(cached.index, cached.expiresAt);
      return cached.index;
    }
    if (!hasRedis()) return undefined;

    const [count] = await redis([["GET", `index:${siteId}`]]);
    if (!count) return undefined;
    const parts = await Promise.all(Array.from({ length: Number(count) }, async (_, i) =>
      (await redis([["GET", `index:${siteId}:${i}`]], TRANSFER_TIMEOUT_MS))[0]
    ));
    // Parts can expire a moment before the entry that counts them.
    if (parts.some((part) => typeof part !== "string")) return undefined;

    const stored = decodeIndex(parts.join(""));
    remember(stored.index, stored.expiresAt);
    return stored.index;
  }
};

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) {
    return 0;
  }

  let dot = 0;
  let normA = 0;
  let normB = 0;

  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }

  if (normA === 0 || normB === 0) {
    return 0;
  }

  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

export function searchIndex(index: SiteIndex, queryEmbedding: number[], topK = 5): RetrievalMatch[] {
  return index.chunks
    .map((chunk: IndexedChunk) => ({
      chunk,
      score: cosineSimilarity(queryEmbedding, chunk.embedding)
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);
}
