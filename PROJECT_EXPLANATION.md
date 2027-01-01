# CiteCrawl: Project Explanation

This document explains the implemented architecture and the decisions behind the CiteCrawl website chat application. It is intentionally aligned with the current source rather than describing a planned or hypothetical version.

## 1. Product and RAG model

CiteCrawl converts a bounded portion of a website into a searchable knowledge base:

1. The user supplies a URL.
2. The server crawls same-host HTML pages.
3. Readable content is extracted and divided into overlapping chunks.
4. Gemini converts each chunk into an embedding vector.
5. The vectors and metadata are stored in a `SiteIndex`, in Redis or in memory.
6. A user question is embedded with the same model.
7. The five most similar chunks are passed to Gemini as the only answer context.
8. The model streams the answer and the UI shows the retrieved source pages.

This is Retrieval-Augmented Generation (RAG):

| Stage | CiteCrawl implementation |
| --- | --- |
| Retrieval | Embed the question, compare it with every indexed chunk using cosine similarity, and select the top five |
| Augmentation | Format each match with URL, title, chunk number, similarity, and excerpt |
| Generation | Ask Gemini to answer only from those website excerpts at temperature `0` |

The system does not claim that prompt instructions eliminate hallucinations. Instead, it narrows the context, uses deterministic generation, cites the retrieved pages, and lists only the pages that the answer cites.

## 2. System architecture

```text
Browser: app/page.tsx
       │
       ├── POST /api/crawl { url, maxPages?, maxDepth? }
       │       │
       │       ├── zod validation and crawl rate limit
       │       ├── crawlSite()
       │       ├── chunkPages()
       │       ├── embedTexts()
       │       └── vectorStore.save(siteIndex)
       │
       │       └── { siteId, counts, warnings, errors }
       │
       └── POST /api/chat { question, siteId }
               │
               ├── zod validation and chat rate limit
               ├── vectorStore.get(siteId)
               ├── embedQuery(question)
               ├── searchIndex(..., topK=5)
               ├── Gemini chat completion with stream=true
               └── SSE token/done/error events
```

The browser never posts the full embedded index to `/api/chat`. The crawl route stores the index on the server side and returns only an identifier. This keeps chat requests smaller and prevents the client from being the source of truth for indexed content.

## 3. Repository map

```text
app/
  layout.tsx                 Root layout, metadata and fonts
  page.tsx                   Home page and crawl form
  conversation.tsx           Chat screen
  *.css                      Design tokens, shared parts, content and motion
  api/
    crawl/route.ts           Crawl, chunk, embed, and save endpoint
    chat/route.ts            Retrieval and streaming answer endpoint

lib/
  types.ts                   Shared domain and API types
  crawler.ts                 Bounded BFS crawler and URL normalization
  robots.ts                  robots.txt policy loading
  extract.ts                 HTML cleanup and readable text extraction
  chunk.ts                   Overlapping word-based chunking
  embeddings.ts              Batched embedding calls
  redis.ts                   Small client for the Upstash REST API
  vector-store.ts            SiteIndex storage (Redis or memory) and search
  rag.ts                     Reusable non-streaming RAG pipeline for eval
  openai.ts                  Gemini OpenAI-compatible client configuration
  public-error.ts            Safe error messages for visitors
  rate-limit.ts              Per-IP limits and daily caps (Redis or memory)
  logger.ts                  Pino structured logging

eval/
  examples.json              Evaluation sites and question/source hints
  run.ts                     CLI crawl/index/question runner

__tests__/
  chunk.test.ts              Chunk sizes, overlap behavior, and metadata
  normalizeUrl.test.ts       URL validation and canonicalization
  vectorStore.test.ts        Cosine similarity and top-K retrieval
  ...                        One file per area, such as limits, Redis and slow crawls

Dockerfile                   Multi-stage standalone production image
docker-compose.yml           Local production deployment
next.config.mjs              Next.js output and security headers
proxy.ts                     Content-Security-Policy with a new code for every page request
package.json                 Scripts and dependencies
vitest.config.ts             Vitest configuration
```

## 4. Crawl and indexing pipeline

### 4.1 Request validation and limits

[`app/api/crawl/route.ts`](./app/api/crawl/route.ts) accepts:

```ts
{
  url: string;       // required, valid URL
  maxPages?: number; // integer, 1..50; default 10
  maxDepth?: number; // integer, 0..4; default 2
}
```

Zod returns a `400` response for malformed input. Before parsing, the route checks the crawl limiter: five requests per IP per minute. With Redis this is a fixed window shared by all servers; otherwise it is a sliding window on one server. A rejected request returns `429` and a `Retry-After` header.

### 4.2 URL normalization

[`lib/crawler.ts`](./lib/crawler.ts) canonicalizes URLs before they enter the queue:

- accepts only `http:` and `https:`;
- resolves relative links against the final page URL;
- removes fragments;
- lowercases hostnames;
- removes default ports;
- collapses repeated path slashes;
- removes trailing slashes except for the root path;
- removes common tracking parameters (`utm_*`, `fbclid`, and `gclid`);
- sorts remaining query parameters.

The normalized URL is used for both scope checks and deduplication.

### 4.3 robots.txt and politeness

[`lib/robots.ts`](./lib/robots.ts) fetches `/robots.txt` with an eight-second timeout. Missing or unavailable policies do not stop the crawl; they create a warning and fall back to permissive behavior with the normal delay. When a policy is available:

- `robots-parser` decides whether a URL is allowed;
- a configured `Crawl-delay` is converted to milliseconds and respected; if the next pause does not fit in the time left, the crawl ends with the pages already read;
- the effective delay is `max(700 ms, configured delay)`.

The user agent is:

```text
CiteCrawlBot/1.0 (+CRAWLER_CONTACT_URL, when set)
```

### 4.4 BFS traversal

The crawler maintains:

- a FIFO queue of `{ url, depth }` entries;
- `queued` URLs to prevent duplicate enqueues;
- `visited` URLs to prevent repeated processing;
- a `requestedPages` counter for the hard page limit.

For each entry it:

1. checks depth, hostname, visited state, and robots permission;
2. waits for the effective polite delay;
3. fetches with a 12-second limit that includes the page body, within a 60-second limit for the whole crawl, and follows redirects;
4. rejects failed responses, redirects outside the original hostname, and redirects to pages that `robots.txt` blocks or that were already read. The first page may switch between `example.com` and `www.example.com`; the crawl then continues on that hostname with its own `robots.txt`;
5. accepts only HTML or XHTML content types;
6. extracts text and links;
7. saves pages with at least 80 words;
8. queues same-host links when the depth limit allows it.

Fetch failures are recorded in `errors`; HTTP, robots, non-HTML, redirect, and low-text decisions are recorded in `warnings`. The result is a `CrawlOutput` containing the normalized root URL, accepted pages, warnings, and errors.

### 4.5 Content extraction

[`lib/extract.ts`](./lib/extract.ts) reads the HTML once as a stream with `htmlparser2` and adds each piece of text at most once. Links are collected everywhere, including menus, so they remain available for discovery. The title is taken from `<title>`, then the first `<h1>`, then `"Untitled page"`.

The extractor skips scripts, styles, SVG/canvas content, form fields, navigation, footers, asides, hidden content, and elements whose IDs/classes/ARIA labels contain whole words such as cookie, consent, newsletter, ad, promo, or modal. It uses the text of the `<main>` element when that holds more than half of the page's text, and otherwise the whole page.

Pages are untrusted, so reading is limited to 2 MB and 200,000 characters of text per page, 500 levels of nesting, and 200 chunks per crawl.

This is intentionally heuristic. It is effective for ordinary server-rendered pages but does not execute JavaScript.

### 4.6 Chunking

[`lib/chunk.ts`](./lib/chunk.ts) uses word boundaries instead of model tokens:

| Option | Default |
| --- | ---: |
| `targetWords` | 850 |
| `overlapWords` | 120 |
| `minChunkWords` | 80 |

The next chunk starts 120 words before the previous chunk ends. A trailing chunk shorter than 80 words is discarded unless it is the page's first chunk. Each chunk preserves its source URL, title, page index, and chunk index:

```ts
{
  id: "page-0-chunk-1",
  url: "https://example.com/docs",
  title: "Documentation",
  text: "...",
  chunkIndex: 1
}
```

### 4.7 Embedding and storage

[`lib/embeddings.ts`](./lib/embeddings.ts) sends up to 64 texts per embedding request. Batches after the first wait two seconds to reduce Gemini free-tier rate-limit pressure. Requests use the configured embedding model and are retried up to three times for transient failures.

The crawl route combines each chunk with its embedding and creates:

```ts
type SiteIndex = {
  siteId: string;
  rootUrl: string;
  hostname: string;
  indexedAt: string;
  chunks: IndexedChunk[];
};
```

[`lib/vector-store.ts`](./lib/vector-store.ts) keeps indexes for 24 hours. When `KV_REST_API_URL` and `KV_REST_API_TOKEN` are set, each index is compressed, its vectors are reduced to one byte per number, and it is saved in Upstash Redis in parts of up to 500,000 characters. Each server also caches its 50 most recently used indexes. Without Redis, only that memory copy exists. IDs are random UUIDs, because anyone with an ID can ask about that site.

The successful crawl response intentionally contains counts and identifiers, not the complete index:

```ts
{
  siteId,
  rootUrl,
  pagesCrawled,
  chunksCreated,
  errors,
  warnings
}
```

## 5. Chat and retrieval pipeline

### 5.1 Request validation and lookup

[`app/api/chat/route.ts`](./app/api/chat/route.ts) accepts a non-empty question up to 2,000 characters and a required `siteId`. The chat limiter allows 20 requests per IP per 60 seconds, counted separately from crawls. An app-wide daily cap is counted just before the first AI call.

The route loads the index from `vectorStore`. If the index has expired or the ID is unknown, it returns `404` with a message asking the user to crawl again.

### 5.2 Similarity search

The question is embedded with the same model used for page chunks. `searchIndex` calculates cosine similarity for every stored chunk:

```text
similarity(a, b) = dot(a, b) / (||a|| * ||b||)
```

Mismatched or zero-length vectors safely score `0`. Matches are sorted descending and truncated to `TOP_K = 5`.

Each retrieved match contributes:

- source URL;
- page title;
- chunk index;
- similarity score;
- full chunk text for the model context.

Sources are deduplicated by URL. The UI also receives a short 300-character excerpt for each unique URL so a user can inspect why it was cited.

### 5.3 Grounded generation

The model receives a system instruction to:

- answer only from supplied website excerpts;
- avoid outside knowledge;
- clearly say when the answer is missing;
- cite the provided URLs;
- remain concise.

The completion uses `temperature: 0`, `stream: true` and a limit of 8,192 tokens. The OpenAI library retries `408`, `409`, `429`, `5xx` and connection errors up to 3 times with growing pauses. Visitors see fixed messages, and provider details go only to the logs.

### 5.4 SSE response protocol

The route returns `text/event-stream` with no-cache and keep-alive headers. It emits:

```text
data: {"type":"token","content":"..."}

data: {"type":"done","sources":[...]}
```

If streaming fails after the response starts, it emits a typed error event and closes the stream. The client incrementally appends token content to the last assistant message and attaches sources when the `done` event arrives.

[`lib/grounding.ts`](./lib/grounding.ts) builds the prompt and chooses the final `sources` for both the chat route and the evaluation script. Pages cited in the answer are listed with their original numbers. If the answer cites nothing, phrases such as `"not found"` or `"no information"` produce an empty list; otherwise all retrieved pages are listed so the reader can still check.

## 6. Frontend behavior

The interface is split into small files in `app/`:

- `page.tsx`: the home page, crawl form, progress and Cancel button;
- `conversation.tsx`: the chat, crawl warnings and question box;
- `answer.tsx`: answer formatting, citation links and sources;
- `api-client.ts`: requests, streamed events and error messages;
- `header.tsx`: the guide, theme switch and Vercel Analytics;
- `waiting.tsx`: waiting text with a running timer;
- `privacy/page.tsx`: the privacy page.

A successful new crawl replaces the previous site and conversation. A failed or cancelled one keeps them. The chat form becomes available after a successful crawl response, even when the crawl contains warnings. The UI shows:

- page count;
- chunk count;
- indexed hostname;
- collapsible warning/error details;
- streamed assistant text with a blinking caret;
- source links opening in a new tab;
- expandable retrieved excerpts.

[`app/layout.tsx`](./app/layout.tsx) supplies metadata, fonts and the header. The design uses warm paper colours, serif headings and a valley illustration, with light and dark themes. [`app/tokens.css`](./app/tokens.css) holds the colours and sizes, `shell.css` the shared buttons, header and dialogs, `globals.css` the page content, and `motion.css` the animations.

## 7. Configuration and operations

### Environment variables

| Variable | Required | Purpose |
| --- | --- | --- |
| `GEMINI_API_KEY` | Yes | Gemini credential used by the OpenAI SDK |
| `GEMINI_API_KEY_MODEL` | Yes | Chat completion model, for example `gemini-2.5-flash` |
| `GEMINI_EMBEDDING_MODEL` | Yes | Embedding model, for example `gemini-embedding-001` |
| `OPENAI_BASE_URL` | No | OpenAI-compatible endpoint; defaults to the Gemini endpoint |
| `CRAWLER_CONTACT_URL` | No | Contact page included in the crawler's user agent |
| `LOG_LEVEL` | No | Pino log level; defaults to `info` |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | On Vercel or several servers | Upstash Redis connection for shared indexes and limits |
| `DAILY_CRAWL_LIMIT` | No | Crawls per UTC day for the whole app; defaults to `200`, and `0` pauses crawling |
| `DAILY_CHAT_LIMIT` | No | Questions per UTC day for the whole app; defaults to `1000`, and `0` pauses chat |
| `PRIVACY_CONTACT` | No | Email address shown on the public `/privacy` page |
| `TRUSTED_PROXY_COUNT` | No | Proxies in front of the app that add to `X-Forwarded-For`; defaults to `1` |

`lib/openai.ts` fails explicitly when the three Gemini variables are missing. The application does not include a committed `.env.local.example`; create `.env.local` locally and never commit credentials.

### Logging

[`lib/logger.ts`](./lib/logger.ts) uses Pino with a `citecrawl-rag` service field and module-scoped child loggers. Development logs are human-readable; production logs are JSON. Crawl and chat routes record validation, rate limiting, durations, retries, retrieval scores, and failures without logging API keys. Logs contain the crawled hostname, question length, and a shortened IP address, not full URLs, questions, or IPs.

### Security and abuse controls

[`next.config.mjs`](./next.config.mjs) adds:

- `X-Frame-Options: DENY`;
- `X-Content-Type-Options: nosniff`;
- strict-origin referrer policy;
- DNS prefetch control;
- a permissions policy disabling camera, microphone, and geolocation.

Zod validation, same-host crawling, redirect scope checks, robots handling, timeouts, retries, and rate limits reduce common operational risks. For a deployment with several instances, connect Redis so they share indexes and limits.

## 8. Testing and evaluation

The unit tests cover deterministic core behavior:

- [`__tests__/chunk.test.ts`](./__tests__/chunk.test.ts): empty text, single/multiple chunks, trailing fragments, metadata, and unique IDs;
- [`__tests__/normalizeUrl.test.ts`](./__tests__/normalizeUrl.test.ts): protocols, hosts, fragments, tracking parameters, ports, slashes, relative links, and query ordering;
- [`__tests__/vectorStore.test.ts`](./__tests__/vectorStore.test.ts): identical, orthogonal, opposite, invalid, and zero vectors plus top-K ordering.

Run:

```bash
npm run typecheck
npm test
npm run build
```

[`eval/run.ts`](./eval/run.ts) is a live smoke test. It crawls each site in [`eval/examples.json`](./eval/examples.json), embeds its chunks, asks each question through [`lib/rag.ts`](./lib/rag.ts), prints answers and sources, and optionally checks whether a source URL contains `expectedSourceHint`. It is not a benchmark and requires network access plus valid Gemini credentials.

## 9. Docker deployment

The `Dockerfile` uses three stages:

1. `deps`: installs exact lockfile dependencies with `npm ci --legacy-peer-deps`;
2. `builder`: copies source and runs `npm run build`;
3. `runner`: copies the standalone Next.js output, runs as non-root user `nextjs`, and exposes port 3000.

`docker-compose.yml` reads `.env.local`, sets production mode, maps `3000:3000`, restarts unless stopped, and checks `http://localhost:3000` with `wget`.

```bash
docker compose up --build
docker compose down
```

Documentation is excluded from the production image by `.dockerignore`, and evaluation files are not needed at runtime.

## 10. Current limitations and sensible next steps

1. **Larger sites:** move from scanning every chunk to a vector database if the 200-chunk limit is raised.
2. **Browser rendering:** add an opt-in Playwright worker for JavaScript-heavy pages.
3. **Sitemaps and background jobs:** discover larger sites efficiently and avoid holding a request open for a full crawl.
4. **Better retrieval:** add hybrid search, metadata filtering, or a reranker.
5. **Evaluation quality:** track retrieval recall, answer faithfulness, latency, and rate-limit behavior with a larger labeled dataset.
6. **Data deletion:** let users delete an index before its 24 hours end.
7. **User/site management:** add authentication and explicit multi-site lifecycle management.

The current implementation is deliberately small and understandable: it provides a complete crawl → index → retrieve → stream workflow without requiring a database or worker system.
