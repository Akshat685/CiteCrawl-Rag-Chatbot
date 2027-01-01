# CiteCrawl

Chat with the content of a website using a small, source-grounded retrieval-augmented generation (RAG) pipeline.

Enter a URL, crawl a bounded set of same-host pages, extract the readable content, create embeddings, and ask questions about the indexed site. Answers stream into the chat UI and include links and expandable excerpts from the retrieved pages.

## What it does

- Crawls up to **10 pages** by default, with a maximum depth of **2**.
- Stays on the starting hostname, following a switch between `example.com` and `www.example.com`, and normalizes URLs to avoid duplicate requests.
- Reads `robots.txt` and applies the site's crawl delay, never using less than the default **700 ms** delay.
- Fetches HTML only, with a **12-second** limit per page and **60 seconds** for all pages. When time runs out, it indexes the pages already read.
- Shows which page is being read, and a **Cancel** button that also stops the work on the server.
- Removes common boilerplate such as navigation, footers, forms, ads, cookie banners, and social-sharing elements.
- Splits useful page text into overlapping **850-word** chunks with **120 words** of overlap.
- Embeds chunks with Gemini through its OpenAI-compatible API.
- Retrieves the top **5** chunks using cosine similarity.
- Prompts Gemini to answer only from the retrieved excerpts.
- Streams chat tokens over Server-Sent Events (SSE).
- Lists only the pages the answer cites, and no sources when the information was not found.
- Retries failed Gemini calls (`429`, `5xx` and connection errors) up to 3 times, and limits the length of each answer.
- Applies rate limits: **5 crawls/minute/IP** and **20 chat requests/minute/IP**, counted separately.
- Caps the whole app at **200 crawls** and **1,000 questions** per day (UTC) to limit Gemini cost.

## Tech stack

- **Next.js 16** App Router with Node.js API routes
- **React 18** and TypeScript
- **Tailwind CSS** plus a custom dark glass/plasma design system
- **htmlparser2** for streaming server-side HTML parsing
- **robots-parser** for `robots.txt`
- **OpenAI SDK** configured for Google's Gemini OpenAI-compatible endpoint
- **Upstash Redis** (optional) to share indexes and limits between servers, with an in-memory fallback
- **Cosine similarity** search over each site's chunks
- **Vitest** for unit tests
- **Docker** multi-stage production image with Next.js standalone output

## Requirements

- Node.js 22 or newer is required (the Docker image uses `node:22-alpine`)
- npm
- A Gemini API key with access to the configured chat and embedding models

## Local setup

Install dependencies:

```bash
npm install
```

Create `.env.local` in the project root:

```env
GEMINI_API_KEY=your-gemini-api-key
GEMINI_API_KEY_MODEL=gemini-2.5-flash
GEMINI_EMBEDDING_MODEL=gemini-embedding-001
OPENAI_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai/
```

Get a key from [Google AI Studio](https://aistudio.google.com/apikey). Keep `.env.local` private; environment files are ignored by Git and Docker build context.

Optional shared storage with [Upstash Redis](https://upstash.com/docs/redis/overall/getstarted):

```env
KV_REST_API_URL=
KV_REST_API_TOKEN=
```

Without these, indexes and limits stay in the memory of one server. Set them when the app runs on Vercel or on more than one server. On Vercel, connect an Upstash Redis database from the project's Storage tab, which adds both variables, and then redeploy. Indexes are kept for 24 hours either way.

Optional limits, shown with their defaults:

```env
DAILY_CRAWL_LIMIT=200
DAILY_CHAT_LIMIT=1000
TRUSTED_PROXY_COUNT=1
```

Set `PRIVACY_CONTACT` to an email address to show it on the `/privacy` page. Use an address you are happy to publish.

Set `CRAWLER_CONTACT_URL` to a public page with your contact details. The crawler then includes it in the name it sends to websites, so their owners can reach you.

Set a daily limit to `0` to pause that feature. `TRUSTED_PROXY_COUNT` is the number of proxies in front of the app that add to `X-Forwarded-For`, for example `2` for a CDN plus a load balancer.

Start the development server:

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

## Using the application

1. Paste an `http://` or `https://` URL into the crawl form.
2. Select **Crawl site** and wait for the page and chunk counts.
3. Review any crawl warnings or errors in the expandable status panel.
4. Ask a question about the indexed website.
5. Read the streamed answer and open the cited source pages or their retrieved excerpts.

Each new crawl resets the current chat in the browser. The index is stored on the server and referenced by the returned `siteId`.

## API routes

### `POST /api/crawl`

Request:

```json
{
  "url": "https://example.com",
  "maxPages": 10,
  "maxDepth": 2
}
```

`maxPages` accepts integers from 1 to 50 and `maxDepth` accepts integers from 0 to 4. Both are optional and default to the crawler defaults.

Successful response:

```json
{
  "siteId": "55b182fe-0551-4963-88ee-f0f3d1780447",
  "rootUrl": "https://example.com/",
  "pagesCrawled": 4,
  "chunksCreated": 8,
  "errors": [],
  "warnings": []
}
```

Clients that send `Accept: text/event-stream` receive `progress` events and then one `result` event with the same body and its status code.

The index itself remains server-side; the client uses `siteId` for chat requests. Invalid input returns `400`, an empty crawl returns `422`, and rate limiting returns `429`.

### `POST /api/chat`

Request:

```json
{
  "question": "What are the pricing plans?",
  "siteId": "55b182fe-0551-4963-88ee-f0f3d1780447"
}
```

The response is an SSE stream with `data:` events:

```text
data: {"type":"token","content":"The ..."}

data: {"type":"done","sources":[{"url":"https://example.com/pricing","title":"Pricing","excerpt":"..."}]}
```

Stream errors use `{ "type": "error", "error": "..." }`. Questions are limited to 2,000 characters. If the index has expired, the route returns `404` and the site must be crawled again. If Redis cannot be reached, it returns `503`.

## Architecture

```text
URL
 │
 ▼
/api/crawl
 │
 ├─ robots.txt policy
 ├─ bounded BFS crawler
 ├─ streaming HTML extraction and boilerplate removal
 ├─ word-based chunking
 ├─ Gemini embeddings
 └─ SiteIndex saved for 24 hours (Redis or memory)
                 │
                 ▼
             siteId
                 │
Question ─────► /api/chat
                 │
                 ├─ embed question
                 ├─ cosine-similarity search (top 5)
                 ├─ grounded Gemini streaming completion
                 └─ SSE tokens + deduplicated sources
```

The main implementation is organized as follows:

| Path | Responsibility |
| --- | --- |
| [`app/page.tsx`](./app/page.tsx) | Crawl form, streaming chat UI, status cards, source excerpts |
| [`app/privacy/page.tsx`](./app/privacy/page.tsx) | Privacy notice; update it when stored, logged, or shared data changes |
| [`app/api/crawl/route.ts`](./app/api/crawl/route.ts) | Validates crawl input and runs crawl → chunk → embed → store |
| [`app/api/chat/route.ts`](./app/api/chat/route.ts) | Validates chat input, retrieves the server-side index, and streams SSE |
| [`lib/crawler.ts`](./lib/crawler.ts) | URL normalization, BFS traversal, fetching, scope and crawl limits |
| [`lib/robots.ts`](./lib/robots.ts) | `robots.txt` loading and permission policy |
| [`lib/extract.ts`](./lib/extract.ts) | HTML text and link extraction |
| [`lib/chunk.ts`](./lib/chunk.ts) | Overlapping word-based chunks |
| [`lib/embeddings.ts`](./lib/embeddings.ts) | Batched Gemini embeddings with retries |
| [`lib/vector-store.ts`](./lib/vector-store.ts) | Saves indexes in Redis or memory, and cosine-similarity search |
| [`lib/redis.ts`](./lib/redis.ts) | Small client for the Upstash REST API |
| [`lib/grounding.ts`](./lib/grounding.ts) | Shared prompt, source numbering, and choice of sources to show |
| [`lib/rag.ts`](./lib/rag.ts) | Reusable non-streaming RAG orchestration used by the eval |
| [`lib/rate-limit.ts`](./lib/rate-limit.ts) | Per-IP sliding-window limits and app-wide daily caps |
| [`lib/public-error.ts`](./lib/public-error.ts) | Safe error messages for visitors |
| [`eval/`](./eval/) | Command-line retrieval smoke test |
| [`__tests__/`](./__tests__/) | Chunking, URL normalization, and vector search tests |

## Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the development server |
| `npm run build` | Create the production Next.js build |
| `npm run start` | Start the production server |
| `npm run typecheck` | Run TypeScript without emitting files |
| `npm test` | Run the Vitest suite once |
| `npm run test:watch` | Run Vitest in watch mode |
| `npm run eval` | Crawl the sites in `eval/examples.json` and print answers/source checks |

Run the focused validation suite before submitting changes:

```bash
npm run typecheck
npm test
npm run build
```

The eval command makes live website and Gemini requests. Update [`eval/examples.json`](./eval/examples.json) before using it for a different site.

## Docker

The project includes a three-stage `Dockerfile` that installs dependencies, builds Next.js with standalone output, and runs as a non-root user.

```bash
docker compose up --build
```

The Compose service reads `.env.local`, publishes port `3000`, restarts unless stopped, and defines a health check. Stop it with:

```bash
docker compose down
```

## Limitations and future improvements

- **Without Redis, indexes are in memory:** Restarting the process, redeploying, or moving between server instances loses them. Connect Redis for any deployment with more than one instance.
- **JavaScript-rendered pages:** The crawler uses `fetch`, not a browser. Content rendered only after client-side JavaScript runs will not be indexed.
- **Single active site in the UI:** The interface is intentionally centered on one crawl at a time, although the server store can hold multiple indexes during the process lifetime.
- **Simple retrieval:** All chunks are scored linearly with cosine similarity; reranking, metadata filters, and hybrid search could improve precision.
- **Heuristic not-found detection:** When an answer cites no page, phrases such as "could not find" decide whether to list the retrieved pages. This is a safeguard, not a factuality guarantee.
- **Rate limits:** Without Redis, or while it is unavailable, each server counts separately and counts reset on restart, so also set a budget alert or quota in Google Cloud. Without a proxy in front of the app, a client can fake its IP address and only the daily caps apply.
- **No sitemap discovery or background jobs:** Large sites would benefit from sitemap support and crawling in the background.

## License

No license file is currently included in the repository.
