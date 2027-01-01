# CiteCrawl: Project Details Sheet

Built from the code and files in this repository. "Not found" means the repository does not contain it.

## 1. Name and purpose

**CiteCrawl** (package name `chat-with-website-rag`, version 1.0.0).

A retrieval-augmented generation (RAG) web app: paste a website URL, it crawls a limited number of pages, indexes their text, and answers questions with citations to the source pages.

## 2. Users and problem

- **Users:** readers who want to explore a site, check a policy, or understand documentation (`docs/redesign/INVENTORY.md`).
- **Problem:** finding an answer inside a website and being able to verify it. The design notes define success as "getting from a URL to a verified passage".
- **User research, usage numbers, customers:** Not found.

## 3. Features

**Crawling and indexing**
- Breadth-first crawl of the starting hostname only; default 10 pages, depth 2 (the API accepts 1–50 pages and depth 0–4)
- URL normalization and de-duplication (fragments, default ports, repeated and trailing slashes, `utm_*`, `fbclid`, `gclid`, query order)
- `robots.txt` rules and `Crawl-delay`, with at least 700 ms between page requests
- HTML and XHTML only; pages under 80 words are skipped
- Boilerplate removal (navigation, footers, forms, ads, cookie banners, share widgets and similar)
- Overlapping word-based chunks and batched embeddings

**Questions and answers**
- Top-5 passage retrieval by cosine similarity
- Answers instructed to use only the retrieved excerpts, at temperature 0
- Token-by-token streaming over Server-Sent Events
- Inline `[Source N]` citations turned into links to the matching page
- Source list with expandable 300-character excerpts
- Sources hidden when the answer contains a "not found" phrase
- Markdown answer formatting and a "Copy answer" button

**Interface**
- Light and dark themes, saved in `localStorage`
- "How it works" dialog
- Indexed page and chunk counts, expandable crawl warnings and errors
- "New crawl" dialog that keeps the current conversation until the new crawl succeeds
- Offline notice, custom 404 page, error recovery page
- Cancels a replacement crawl request when the dialog closes (the browser stops waiting; the server code does not stop the crawl)
- Vercel Analytics, not loaded on localhost

**Developer tools**
- Unit tests, browser journey, layout and screenshot scripts, a command-line smoke evaluation, Docker image, CI pipeline

**Not present:** user accounts, saved chat history, database, file upload, follow-up memory (each question is sent to the model on its own).

## 4. Tech stack

| Tool | Version in `package.json` | What it is used for |
|---|---|---|
| Next.js (App Router) | ^16.3.6 | UI and both API routes in one project; standalone output for Docker |
| React / React DOM | 18.3.1 | Client interface |
| TypeScript (strict) | ^5.7.2 | Type safety across client, server and shared types |
| OpenAI SDK | ^4.77.0 | Client pointed at Gemini's OpenAI-compatible endpoint, for embeddings and chat |
| Gemini API | models set by env vars | Embeddings and answer generation (docs example: `gemini-2.5-flash`, `gemini-embedding-001`) |
| htmlparser2 | ^12.0.0 | Streaming server-side HTML parsing and text extraction |
| robots-parser | ^3.0.1 | Interpreting `robots.txt` |
| Zod | ^3.25.76 | Validating API request bodies |
| Pino | ^10.3.1 | Structured logging |
| react-markdown | 10.1.0 | Safe Markdown rendering; lazy-loaded when an answer appears |
| Tailwind CSS, PostCSS, Autoprefixer | ^3.4.17 and related | CSS build, alongside custom CSS files with design tokens |
| Fontsource (Newsreader, DM Sans) | 5.3.1 | Self-hosted fonts |
| @vercel/analytics | ^2.0.1 | Page analytics |
| Vitest | ^5.0.2 | Unit tests |
| tsx | ^4.19.2 | Runs the TypeScript evaluation script |
| Playwright, axe-core | 1.66.1, 4.14.1 | Browser tests, screenshots, accessibility checks |
| Docker, GitHub Actions | n/a | Packaging and CI |

`@google/genai` is listed as a dependency but no source file imports it.

## 5. Folder structure and architecture

```text
app/                 UI and API
  page.tsx           Landing page and crawl form
  conversation.tsx   Chat thread, sources, copy button
  answer.tsx         Markdown rendering and citation links
  api-client.ts      Browser requests and stream parsing
  header.tsx         Theme toggle, guide dialog, analytics
  api/crawl/route.ts crawl → chunk → embed → store
  api/chat/route.ts  retrieve → generate → stream
  *.css              globals, tokens, shell, motion
lib/                 crawler, robots, extract, chunk, embeddings,
                     vector-store, rag, rate-limit, retry, openai,
                     logger, types
__tests__/           5 unit test files
e2e/                 journeys, layout, capture, answer scripts
eval/                live smoke evaluation
docs/redesign/       design notes, QA results, screenshots
public/              landscape images (840, 1500, 2172 px)
.github/workflows/   CI and Docker publish pipeline
Dockerfile, docker-compose.yml, next.config.mjs
```

It is a single Next.js application with no separate backend service.

```text
Browser ──POST /api/crawl──► robots → crawl → extract → chunk → embed ──► in-memory index
        ◄──── siteId + counts ─────────────────────────────────────────────┘
Browser ──POST /api/chat───► look up siteId → embed question → top 5 → Gemini
        ◄──── token stream + sources (SSE)
```

## 6. How it works, input to output

1. The user enters a URL. The browser rejects non-HTTP(S) URLs and URLs with login details.
2. `/api/crawl` applies the rate limit and validates the body with Zod.
3. The crawler normalizes the URL and reads `robots.txt` (8 s timeout).
4. It visits pages breadth-first, waiting between requests (12 s fetch timeout).
5. The extractor reads the HTML once, collecting links and text, skipping boilerplate and preferring the `<main>` element.
6. Text is split into 850-word chunks with 120 words of overlap. A trailing chunk under 80 words is dropped.
7. Chunks are embedded in batches of 64, with a 2 s pause between batches.
8. The index is saved in a `Map` on `globalThis` under the ID `hostname-timestamp`.
9. The browser receives the ID, page and chunk counts, warnings and errors.
10. The user asks a question (up to 2,000 characters).
11. `/api/chat` embeds it and scores every chunk by cosine similarity.
12. The top 5 chunks are numbered by page and sent to Gemini with grounding instructions.
13. Tokens stream to the browser, followed by a `done` event with the sources.
14. The interface renders the Markdown, links the citations and shows excerpts.

## 7. APIs, database and storage

### `POST /api/crawl`
- **Body:** `url` (required), `maxPages` (1–50, default 10), `maxDepth` (0–4, default 2). The UI sends only `url`.
- **Success:** `siteId`, `rootUrl`, `pagesCrawled`, `chunksCreated`, `errors`, `warnings`
- **Errors:** 400 invalid input, 422 no usable text, 429 rate limit, 500 pipeline failure

### `POST /api/chat`
- **Body:** `question` (1–2,000 characters), `siteId`
- **Success:** SSE events `token`, `done` (with sources), `error`
- **Errors:** 400, 404 unknown index, 429, 500

**External API:** Gemini, through the OpenAI-compatible endpoint.

**Database:** Not found. There is no database or external vector store.

**Storage**
- Server memory: site indexes (text, embeddings, metadata) and rate-limit timestamps. Lost on restart.
- Browser: theme choice in `localStorage`. The conversation lives in React state and is lost on reload.

## 8. Technical challenges and solutions

| Challenge | Solution in the code |
|---|---|
| Crawling without overloading a site | Page and depth limits, `robots.txt`, minimum 700 ms delay, timeouts |
| The same page under many URLs | Canonical URL normalization plus `queued` and `visited` sets |
| Noisy HTML | Selector and class-name based removal, then pick the container with the most structured text |
| Losing context at chunk edges | 120-word overlap |
| Provider rate limits and transient errors | 64-item batches, 2 s pauses, exponential backoff (1, 2, 4 s) |
| Slow full responses | SSE streaming |
| Stream pieces split mid-character or mid-line | Streaming `TextDecoder` and line buffer; unit-tested with one byte per chunk |
| Unverifiable answers | Grounding prompt, numbered sources, inline citations, excerpts |
| Raw Markdown and repeated URLs in answers | Syntax-tree transform in `answer.tsx` that turns references into links |
| Unsafe links in answers | Only returned source URLs become links; images become alt text |
| Citation numbers shifting when a source is filtered | Each source keeps its original number; unit-tested |
| State lost on development hot reload | Store attached to `globalThis` |
| Long answers scrolling the reader away | Thread follows the latest answer only while the reader is at the bottom |

## 9. Error handling and security

**Error handling**
- Failed page fetches go to `errors`; skipped pages go to `warnings`; the crawl continues
- Unreadable `robots.txt` produces a warning and the crawl proceeds as allowed
- API routes map 503, 429, 401 and 403 to readable messages
- The browser shows only validation messages for 400, 404, 422 and 429, and generic text for other failures
- Incomplete or failed streams are rejected, and the question is restored to the input
- Missing Gemini settings raise an explicit error
- An error page and a 404 page are provided

**Security measures present**
- Zod validation and a question length limit
- Per-IP limits: 5 crawls and 20 chats per 60 s, with `Retry-After`
- Headers: `X-Frame-Options: DENY`, `nosniff`, referrer policy, permissions policy
- HTTP(S) only; credentialed links rejected in the browser; `noopener noreferrer`
- No raw HTML rendering of answers
- Environment files excluded from Git and the Docker build context
- Docker runs as a non-root user

**Weaknesses found in the code**
1. **Server-side request forgery risk:** no block on localhost, private or internal addresses, so the server can be asked to fetch them.
2. **Redirects are checked too late:** `fetch` follows a redirect before the hostname is checked, and `robots.txt` is not rechecked for the target.
3. **Crawl and chat limits share one counter** (bug). Both limiters in `lib/rate-limit.ts` use the same map keyed by IP. Reproduced: after 5 chat checks, a crawl check from the same IP was rejected.
4. **Rate limit can be bypassed** by changing `x-forwarded-for` if no trusted proxy overwrites it.
5. **Provider error text can reach the browser** in 500 responses and stream error events. The UI hides it, but it is visible in network traffic.
6. **No authentication or index ownership.** `siteId` is a hostname plus timestamp.
7. **No size limit** on downloaded pages, and the 12 s timeout stops applying once response headers arrive, so reading the body is not covered.
8. **No Content-Security-Policy** header.
9. **Prompt injection:** crawled text goes into the model prompt with no filtering.

## 10. Performance and measurable numbers

### Lighthouse (from `docs/redesign/QA.md`)
One mobile run per version on localhost, before and after the redesign. These are lab results, not production traffic, and they predate the later answer-formatting change.

| Metric | Before | After |
|---|---:|---:|
| Performance | 82 | 96 |
| Accessibility | 95 | 100 |
| Best practices | 96 | 100 |
| SEO | 100 | 100 |
| First contentful paint | 1.66 s | 1.11 s |
| Largest contentful paint | 4.53 s | 1.79 s |
| Cumulative layout shift | 0 | 0.0014 |
| Total blocking time | 156 ms | 209 ms |
| Total transfer | 604,686 B | 362,063 B |
| Static JS on disk | 591,918 B | 597,559 B |
| Static CSS on disk | 14,100 B | 16,161 B |
| Encoded `/_next/static/` on home | 142,345 B | 305,091 B |

Blocking time and static asset weight went up; the last row includes fonts that were previously loaded externally.

### Checks
- **Run while writing this sheet:** 40 of 40 unit tests passed (5 files); TypeScript check passed.
- **Recorded in the docs, not rerun:** 16 viewport sizes × 4 states passed; Chromium and Edge journeys passed; zero axe violations in the states tested; Firefox and WebKit unverified.

### Fixed limits
10 pages, depth 2, 700 ms delay, 12 s page timeout, 8 s robots timeout, 850/120/80-word chunking, batch size 64, top 5, 3 app-level retries.

**Not found:** crawl time, answer latency, answer accuracy or retrieval quality scores, cost per query, concurrent user capacity, user counts. The app logs durations, but no results are recorded.

## 11. Deployment and setup

**Requirements:** Node.js 22 or newer recommended, npm, a Gemini API key.

**Environment variables** (names only, set in `.env.local`):

| Name | Required |
|---|---|
| `GEMINI_API_KEY` | Yes |
| `GEMINI_API_KEY_MODEL` | Yes |
| `GEMINI_EMBEDDING_MODEL` | Yes |
| `OPENAI_BASE_URL` | Optional in code; needed to reach Gemini's endpoint |
| `LOG_LEVEL` | No |

**Local**
```bash
npm install
npm run dev        # http://localhost:3000
```

**Checks**
```bash
npm run typecheck
npm test
npm run build
```

**Docker**
```bash
docker compose up --build
```
Three-stage build on `node:22-alpine`, port 3000, health check, restarts unless stopped.

**CI (`.github/workflows/pipeline.yml`):** on pushes and pull requests to `main`, runs install, type check, tests and build. On pushes, it also builds the Docker image and pushes it to GitHub Container Registry.

**Hosting:** a local `.vercel` folder shows the project is linked to a Vercel project named `webcrawl`. Live URL: Not found.

**Repository:** https://github.com/Akshat685/CiteCrawl-Rag-Chatbot
**License:** Not found.

## 12. Current limits and improvements

| Limit | Possible improvement |
|---|---|
| Indexes live in process memory, never expire and can be lost between serverless instances | Shared store such as pgvector or Qdrant, with expiry |
| Rate limits are per process and share a counter | Separate keys per route; Redis-based limiter |
| Security items in section 9 | Block private addresses, check each redirect, cap response size, redact errors |
| JavaScript-rendered pages are not read | Optional headless-browser crawling |
| Crawl runs inside one HTTP request with no progress | Background job with progress updates |
| No sitemap discovery | Read `sitemap.xml` |
| Every chunk is scored linearly; no reranking | Hybrid search or a reranker |
| "Not found" detection is phrase matching; an answer such as "that feature is not available on the free plan" would lose its sources | Have the model return a structured answered/not-answered flag |
| Retry matching includes the word "rate", which also matches unrelated messages; the SDK's own 2 retries stack on the app's 3 | Match on HTTP status and set one retry layer |
| `lib/rag.ts` (used by the eval) has a different prompt from the chat route | Share one pipeline so the eval tests what users get |
| The eval has one example question and checks only the source URL | Larger labeled set with faithfulness and latency measures |
| No follow-up memory or multi-site management in the UI | Send recent turns; let users switch sites |
| `README.md` and `PROJECT_EXPLANATION.md` still describe the earlier dark glass design | Update the docs |
| Unused `@google/genai` dependency | Remove it |
