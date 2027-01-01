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
- Only cited pages are listed as sources, and none when the information was not found
- Markdown answer formatting and a "Copy answer" button

**Interface**
- Light and dark themes, saved in `localStorage`
- "How it works" dialog
- Privacy page, and a notice under the question box
- Indexed page and chunk counts, expandable crawl warnings and errors
- "New crawl" dialog that keeps the current conversation until the new crawl succeeds
- Offline notice, custom 404 page, error recovery page
- Cancels a replacement crawl request when the dialog closes (the browser stops waiting; the server code does not stop the crawl)
- Vercel Analytics, not loaded on localhost

**Developer tools**
- Unit tests, browser journey, layout and screenshot scripts, a command-line smoke evaluation, Docker image, CI pipeline

**Not present:** user accounts, saved chat history, file upload, follow-up memory (each question is sent to the model on its own).

## 4. Tech stack

| Tool | Version in `package.json` | What it is used for |
|---|---|---|
| Next.js (App Router) | ^16.5.3 | UI and both API routes in one project; standalone output for Docker |
| React / React DOM | 18.3.1 | Client interface |
| TypeScript (strict) | ^5.7.2 | Type safety across client, server and shared types |
| OpenAI SDK | ^7.83.0 | Client pointed at Gemini's OpenAI-compatible endpoint, for embeddings and chat |
| Gemini API | models set by env vars | Embeddings and answer generation (docs example: `gemini-2.5-flash`, `gemini-embedding-001`) |
| Upstash Redis (REST API) | external service | Shares indexes and usage limits between servers |
| htmlparser2 | ^12.0.0 | Streaming server-side HTML parsing and text extraction |
| robots-parser | ^3.0.1 | Interpreting `robots.txt` |
| Zod | ^4.6.7 | Validating API request bodies |
| Pino | ^10.3.1 | Structured logging |
| react-markdown | 10.1.0 | Safe Markdown rendering; lazy-loaded when an answer appears |
| Tailwind CSS, PostCSS, Autoprefixer | ^3.4.17 and related | CSS build, alongside custom CSS files with design tokens |
| Fontsource (Newsreader, DM Sans) | 5.3.1 | Self-hosted fonts |
| @vercel/analytics | ^2.0.1 | Page analytics |
| Vitest | ^5.0.2 | Unit tests |
| tsx | ^4.19.2 | Runs the TypeScript evaluation script |
| Playwright, axe-core | 1.66.1, 4.14.1 | Browser tests, screenshots, accessibility checks |
| Docker, GitHub Actions | n/a | Packaging and CI |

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
Browser ──POST /api/crawl──► robots → crawl → extract → chunk → embed ──► index (Redis or memory)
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
8. The index is saved for 24 hours under a random ID, in Redis when it is configured and otherwise in memory.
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

**Database:** Upstash Redis, optional. It stores indexes for 24 hours and the shared usage counts. There is no vector database; every chunk of a site is scored directly.

**Storage**
- Server memory: the 50 most recently used indexes, and usage counts when Redis is not configured. Lost on restart.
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
| State lost on restarts and between serverless instances | Compressed indexes and usage counts in Redis, with a memory cache |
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
- Separate per-IP limits: 5 crawls and 20 chats per 60 s, with `Retry-After`
- App-wide daily caps: 200 crawls and 1,000 questions by default
- Headers: `X-Frame-Options: DENY`, `nosniff`, referrer policy, permissions policy
- HTTP(S) only; credentialed links rejected in the browser; `noopener noreferrer`
- No raw HTML rendering of answers
- Environment files excluded from Git and the Docker build context
- Docker runs as a non-root user

**Weaknesses still in the code**
1. **Limits are weaker without Redis**, because each server counts alone. Without a proxy, a client can fake its IP address, leaving only the daily caps.
2. **Provider error text can reach the browser** in 500 responses and stream error events. The UI hides it, but it is visible in network traffic.
3. **No authentication.** Anyone who has an index's random ID can ask about that site.
4. **Slow pages:** the 12 s timeout stops applying once response headers arrive, so reading the body is not covered.
5. **No Content-Security-Policy** header.
6. **Prompt injection:** crawled text goes into the model prompt with no filtering.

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

**Requirements:** Node.js 22 or newer, npm, a Gemini API key.

**Environment variables** (names only, set in `.env.local`):

| Name | Required |
|---|---|
| `GEMINI_API_KEY` | Yes |
| `GEMINI_API_KEY_MODEL` | Yes |
| `GEMINI_EMBEDDING_MODEL` | Yes |
| `OPENAI_BASE_URL` | Optional in code; needed to reach Gemini's endpoint |
| `LOG_LEVEL` | No |
| `DAILY_CRAWL_LIMIT`, `DAILY_CHAT_LIMIT` | No |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | On Vercel or several servers |
| `TRUSTED_PROXY_COUNT` | No |
| `PRIVACY_CONTACT` | No |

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
| Security items in section 9 | Block private addresses, check each redirect, cap response size, redact errors |
| JavaScript-rendered pages are not read | Optional headless-browser crawling |
| Crawl runs inside one HTTP request with no progress | Background job with progress updates |
| No sitemap discovery | Read `sitemap.xml` |
| Every chunk is scored linearly; no reranking | Hybrid search or a reranker |
| When an answer cites nothing, "not found" is detected by phrase matching | Have the model return a structured answered/not-answered flag |
| Retry matching includes the word "rate", which also matches unrelated messages; the SDK's own 2 retries stack on the app's 3 | Match on HTTP status and set one retry layer |
| The eval has one example question and checks only the source URL | Larger labeled set with faithfulness and latency measures |
| No follow-up memory or multi-site management in the UI | Send recent turns; let users switch sites |
| `README.md` and `PROJECT_EXPLANATION.md` still describe the earlier dark glass design | Update the docs |
