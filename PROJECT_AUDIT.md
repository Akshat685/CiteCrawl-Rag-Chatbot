# CiteCrawl: Full Project Audit

Commit audited: `7733018`. Date: 1 January 2027. Project type: **AI web app** (retrieval-augmented generation, "RAG": find relevant text first, then ask an AI model to answer from it).

## Verdict

**Do not put this in front of real users yet.** It is a strong portfolio project with a very good interface, but the crawler trusts the internet too much. Two problems block release:

1. Anyone can make your server fetch private addresses and read the result back in chat (SEC-1).
2. One small hostile web page can freeze the server and cause large AI bills (SEC-2).

The core promise, answers with reliable citations, also breaks on ordinary sites: prices in tables are thrown away, and some correct answers lose their sources (BUG-1, BUG-4).

**Level:** portfolio project, close to MVP.

| Area | Score | Reason |
|---|---:|---|
| Security | 3/10 | Two open P0s. The output side (rendering, links) is good. |
| Code quality | 6/10 | Small, typed, readable modules; some duplication and comments that do not match the code. |
| Performance | 4/10 | The page is excellent (Lighthouse 100), but one crawl can block every user. Capped by the P0. |
| UX | 7/10 | Polished, responsive, accessible; no cancel, no progress, chat lost on reload. |
| Testing | 5/10 | 40 unit tests and good browser tests, but the crawler, extractor, limiter and API routes are untested. |
| Production readiness | 3/10 | Memory-only data, no monitoring, no spending cap. |

## Top 5 actions

1. Block private addresses and check every redirect (SEC-1).
2. Replace the text extractor and cap crawl time, page size and chunks (SEC-2, BUG-1, BUG-2).
3. Give each rate limiter its own counter and add a global daily spending cap (SEC-3).
4. Stop deleting sources based on phrases in the answer (BUG-4).
5. Upgrade Next.js and the HTML parsing packages (SEC-4).

## Coverage

**Files:** 116 listed by git, **63 read completely**, 53 skipped.

| Skipped | Count | Why |
|---|---:|---|
| Images (`docs/redesign/screenshots`, `public/*.webp`, app icons) | 52 | Binary assets |
| `package-lock.json` | 1 | Used for the vulnerability check, not read line by line |

`.env.local` and `.vercel/` are not tracked. `.env.local` was not opened.

**Screens:** the app has 2 pages (`/` and the 404 page). `/` has several states. 45 screenshots were taken and all were viewed.

| State | 375 | 768 | 1440 | Other sizes |
|---|:-:|:-:|:-:|---|
| Home | ✓ | ✓ | ✓ | 320, 1024, 1920, 844×390, 720×450 (equals 200% zoom at 1440), dark 375 and 1440 |
| Answer with sources | ✓ | ✓ | ✓ | same as above |
| Guide, form error, loading, ready, replace dialog, long text, chat error, 404 | ✓ | ✓ | ✓ | not taken |
| Lost sources (BUG-4) | | | | 1280 |

Loading screenshots were taken with reduced motion on.

**Could not check (BLOCKED)**

| What | Why | How you can check |
|---|---|---|
| Docker image build and health check | Docker Desktop was not running | `docker compose up --build`, then `docker compose ps` |
| Real Gemini answers, cost and quality | Paid API; tests used a fake local AI server | `npm run eval` (spends quota) |
| Live Vercel deployment | No URL in the repo | Crawl a site, wait 30 minutes, then ask a question |
| Firefox | Playwright's Firefox lacks `gkcodecs.dll` on this PC | `node e2e/journeys.mjs firefox` on another machine |
| `app/error.tsx` screen | No natural way to trigger it without changing code | Throw an error temporarily in `page.tsx` |
| Screen reader, real phone | Not available | NVDA on Windows, or a phone |

---

# 1. Understanding the project

**What it does:** a visitor pastes a URL; the server reads up to 10 pages of that site, and the visitor asks questions and gets cited answers. **For:** people exploring a site, a policy or documentation (`docs/redesign/INVENTORY.md`).

**Stack:** Next.js 16.3.6, React 18, TypeScript, Cheerio (HTML parsing), OpenAI SDK pointed at Gemini, Zod (input checks), Pino (logs), Tailwind plus custom CSS, Vitest, Playwright, Docker, GitHub Actions.

**Folders:** `app/` (screens and two API routes), `lib/` (crawl, extract, chunk, embed, search), `__tests__/`, `e2e/`, `eval/`, `docs/redesign/`.

```mermaid
flowchart LR
  B[Browser] -->|POST /api/crawl| C[Crawl route]
  C --> L1[Rate limit + Zod]
  L1 --> R[robots.txt]
  R --> F[Fetch pages]
  F --> X[Extract text]
  X --> K[850-word chunks]
  K --> E[Gemini embeddings]
  E --> M[(In-memory index)]
  B -->|POST /api/chat| H[Chat route]
  H --> L2[Rate limit + Zod]
  L2 --> S[Top 5 by similarity]
  M --> S
  S --> G[Gemini answer]
  G -->|token stream| B
```

## Main flows

1. **Crawl:** `app/page.tsx` `submit` → `api-client.ts` `indexSite` → `api/crawl/route.ts` → `crawlSite` → `chunkPages` → `embedTexts` → `vectorStore.save` → the browser gets a `siteId` and counts.
2. **Ask:** `conversation.tsx` `submit` → `ask` → `api/chat/route.ts` → `embedQuery` → `searchIndex` → Gemini stream → `readAnswer` → `answer.tsx` renders Markdown and links citations.
3. **Replace site:** the dialog keeps the old chat until the new crawl succeeds (`page.tsx:38-42`).
4. **Error recovery:** the failed question is put back in the box (`conversation.tsx:50-52`).

## Data model (`lib/types.ts`)

`SiteIndex` has many `IndexedChunk` (text, URL, title, number list). A search returns `RetrievalMatch`, which becomes `Source`. There is no database.

## Feature status

| Status | Features |
|---|---|
| Finished | Crawl, streaming answers, citations, themes, guide, offline notice, copy, 404, responsive layout |
| Half-built | Extraction (drops real content), not-found detection, rate limiting, evaluation (1 question) |
| Not reachable from the UI | `maxPages` and `maxDepth` API options |
| Dead | `@google/genai` package; `vectorStore.clear()` and the "latest site" fallback (`vector-store.ts:22,27,31-35`) |

## Where the docs and code disagree

| Document | Says | Code |
|---|---|---|
| `README.md:12` | 12-second page timeout | Covers only the headers. A 25 s page body was accepted (test) |
| `README.md:27`, `PROJECT_EXPLANATION.md:303` | Dark glass/plasma design, animated background | Light "field guide" design |
| `PROJECT_EXPLANATION.md:283` | `page.tsx` is the only client component | `header.tsx` and `error.tsx` are too, and the chat is in `conversation.tsx` |
| `lib/logger.ts:6` | Development logs are human-readable | `pino/file` writes JSON |
| `next.config.mjs` comment | Headers protect against XSS | No Content-Security-Policy |
| README test list | Three test areas | Five test files |

---

# 2. What was run

Your dev server was using port 3000, so everything ran in a copy outside the project with no real `.env`, a dummy key, and fake AI and website servers on this computer.

| Command | Result |
|---|---|
| `npm ci` | Passed |
| `npm run typecheck` | Passed (run on the previous commit; the current one adds only a document). The build also type-checks. |
| Lint | No lint script exists |
| `npm test` | 40 of 40 passed |
| `npm run build` | Passed in about 10 s |
| `npm audit` | 23 issues: 2 critical, 14 high, 7 moderate |
| `npm audit --omit=dev` | 18 issues: 1 critical, 13 high, 4 moderate |
| Chromium, Edge and WebKit journeys | Passed |
| Firefox journey | Could not start (missing system library) |
| Layout test | Passed: 16 sizes × 4 states |
| Answer format test | Passed at 375 and 1280 |
| axe accessibility check | 0 violations in 14 page states, light and dark |
| Lighthouse 13.9.1, mobile, local production build | Performance 100, Accessibility 100, Best practices 100, SEO 100 |
| Secret pattern scan of all git history | No matches for common key formats |
| `git status` | No tracked file changed |

| Web vital | Result | Google "good" limit |
|---|---:|---:|
| LCP (largest content visible) | 1.8 s | 2.5 s |
| CLS (layout jumping) | 0.002 | 0.1 |
| INP (response to taps) | Lighthouse cannot measure real INP. Blocking time was 60 ms. | 200 ms |

---

# 3. Problems

| ID | Priority | Label | Problem | File:line | Effort |
|---|---|---|---|---|---|
| SEC-1 (FIXED) | P0 | CONFIRMED | Server can be made to read private addresses (SSRF) | `lib/crawler.ts:131-155` | 4–6 h |
| SEC-2 (FIXED) | P0 | CONFIRMED | A small hostile page freezes the server and multiplies AI cost | `lib/extract.ts:12-26` | 4 h |
| SEC-3 (FIXED) | P1 | CONFIRMED | Rate limits share a counter, can be spoofed, and there is no spending cap | `lib/rate-limit.ts:19,42,82-88` | 4 h |
| SEC-4 (FIXED) | P1 | CONFIRMED | Vulnerable packages, including ones that parse untrusted HTML | `package.json` | 2–4 h |
| BUG-1 (FIXED) | P1 | CONFIRMED | Prices, code, short list items and definitions are dropped | `lib/extract.ts:16-19` | with SEC-2 |
| BUG-2 (FIXED) | P1 | CONFIRMED | Whole pages are deleted because of harmless class names | `lib/extract.ts:36` | with SEC-2 |
| BUG-3 (FIXED) | P1 | CONFIRMED | Sites that redirect to another hostname fail, such as `example.com` to `www.example.com` | `lib/crawler.ts:155` | 2 h |
| BUG-4 (FIXED) | P1 | CONFIRMED | Correct answers lose all their sources | `app/api/chat/route.ts:196-209` | 2–3 h |
| REL-1 (FIXED) | P1 | CONFIRMED | A crawl has no total time or size limit and cannot be stopped | `lib/crawler.ts:33-42,101,168` | 4 h |
| REL-2 (FIXED) | P1 | CONFIRMED (loss on restart, growth) / LIKELY (Vercel) | Indexes live only in memory and never expire | `lib/vector-store.ts:8-24` | 1–2 days |
| PRIV-1 (FIXED) | P1 | CONFIRMED | No privacy notice, while questions go to Google and analytics run | `app/header.tsx:61`, `app/layout.tsx` | 3 h |
| SEC-5 (FIXED) | P2 | CONFIRMED | Raw provider errors reach the browser | `api/chat/route.ts:220-224,242-251`, `api/crawl/route.ts:147` | 1 h |
| SEC-6 (FIXED) | P2 | CONFIRMED | Guessable `siteId`, no ownership check | `api/crawl/route.ts:112` | 15 min |
| SEC-7 (FIXED) | P2 | CONFIRMED | No Content-Security-Policy; `X-Powered-By` is exposed | `next.config.mjs` | 2 h |
| SEC-8 (FIXED) | P2 | CONFIRMED | Missing `OPENAI_BASE_URL` sends the Gemini key to OpenAI | `lib/openai.ts:12-16` | 10 min |
| AI-1 (FIXED) | P2 | CONFIRMED | 12 AI calls for one question during an outage; no answer length limit | `lib/retry.ts:20-35`, `lib/openai.ts:12` | 1 h |
| AI-2 | P2 | CONFIRMED | The excerpt is the first 300 characters of a chunk, not the supporting text | `api/chat/route.ts:108-110` | 3 h |
| AI-3 | P2 | CONFIRMED | Evaluation has one question and uses a different prompt from production | `eval/`, `lib/rag.ts:62-70` | 1 day |
| BUG-5 | P2 | CONFIRMED | Languages without spaces are skipped as "low-text" | `lib/crawler.ts:25-27,171` | 3 h |
| BUG-6 (FIXED) | P2 | CONFIRMED | Malformed input returns 500 instead of 400 | both routes | 30 min |
| BUG-7 (FIXED) | P2 | CONFIRMED | One broken page discards the whole crawl | `lib/crawler.ts:168-169` | 30 min |
| UX-1 | P2 | CONFIRMED | No progress, cancel or stop button; chat lost on reload | `app/page.tsx`, `app/conversation.tsx` | 1 day |
| TEST-1 | P2 | CONFIRMED | Riskiest code has no tests | `__tests__/` | 1–2 days |
| OPS-1 | P2 | CONFIRMED | No monitoring, alerts, real health check or dependency check in CI | `.github/workflows/pipeline.yml`, `docker-compose.yml` | 1 day |
| CRAWL-1 (FIXED) | P2 | CONFIRMED | Placeholder bot identity; failed pages use up the page limit | `lib/crawler.ts:11,122` | 1 h |
| DOC-1 (FIXED) | P2 | CONFIRMED | No `.env.example`, no licence, outdated docs | root | 2 h |
| UX-2 | P3 | CONFIRMED | Small visual issues | see section 4 | 3 h |
| CODE-1 | P3 | CONFIRMED | Duplicate and unused code, misleading comments | see below | 3 h |

## P0: fix before any user

### SEC-1. The server can be made to read private addresses (SSRF)

> **Status: FIXED on 1 January 2027, not committed.** `lib/public-fetch.ts` checks the address as each connection opens, including redirects and `robots.txt`, which also covers DNS rebinding. Repeating the attack against a production build returned 400 with zero requests to the internal server. The text below describes the code before the fix.

SSRF (server-side request forgery) means a stranger uses your server to reach places only your server can reach.

**Proof.** A fake internal service ran on `127.0.0.1:3445`.
- `POST /api/crawl {"url":"http://127.0.0.1:3445/admin"}` returned **200**. Chat then returned the excerpt `INTERNAL-ONLY customer table row…`.
- A public page that redirected to the internal address also reached it. The log showed `INTERNAL HIT /admin`, although the crawler then reported "Skipped redirected out-of-scope URL". The check happens after the request.

**Tried to disprove it:** searched `app/` and `lib/` for an address check. There is none; only the protocol is checked. `robots.ts:29` has the same weakness.

**Real life.** An attacker reads internal dashboards, or on some cloud servers the metadata address that can hold credentials. On Vercel the internal network is smaller (ASSUMPTION), so Docker or a virtual machine is the worst case.

**Fix.** Add `lib/safe-fetch.ts` and use it in both `crawler.ts` and `robots.ts`. Not yet tested:

```ts
import { lookup } from "node:dns/promises";
import ipaddr from "ipaddr.js";

export async function assertPublic(raw: string) {
  const url = new URL(raw);
  if (!["http:", "https:"].includes(url.protocol)) throw new Error("Blocked address");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const found = await lookup(host, { all: true });
  if (!found.length || found.some(a => ipaddr.process(a.address).range() !== "unicast"))
    throw new Error("Blocked address");
}

export async function safeFetch(raw: string, init: RequestInit, allow: (u: string) => boolean) {
  let url = raw;
  for (let hop = 0; hop < 5; hop++) {
    await assertPublic(url);
    const res = await fetch(url, { ...init, redirect: "manual" });
    const next = res.headers.get("location");
    if (res.status < 300 || res.status >= 400 || !next) return { res, url };
    url = new URL(next, url).toString();
    if (!allow(url)) throw new Error("Redirect outside the site");
  }
  throw new Error("Too many redirects");
}
```

An attacker can change DNS between the check and the request ("DNS rebinding"). Close that gap with outbound firewall rules, or a connection that uses the address already checked.

**Test the fix.** Unit-test `127.0.0.1`, `localhost`, `10.0.0.1`, `169.254.169.254`, `[::1]`, `[::ffff:127.0.0.1]`, and a redirect to each. The internal server must log zero requests.

### SEC-2. A small page freezes the server and multiplies cost

> **Status: FIXED on 1 January 2027, not committed**, together with BUG-1, BUG-2 and BUG-7. The fix suggested below was not enough: loading a 200 KB nested page in Cheerio alone took 17 s. `lib/extract.ts` now reads the page as a stream with `htmlparser2`, with limits of 2 MB, 200,000 characters, 500 nesting levels and 200 chunks per crawl. Repeating the attack gave 3 chunks instead of 301, and another visitor waited 11 ms instead of 3.1 s. Cheerio was removed, which also clears its entries in SEC-4. The text below describes the code before the fix.

`structuredText` takes the text of every list item, and a parent's text already includes its children. Nested lists repeat the same text again and again.

**Proof**

| Hostile page | Extracted text | Time blocked |
|---:|---:|---:|
| 21 KB | 4.4 million characters | 0.6 s |
| 43 KB | 17.5 million characters | 4.2 s |
| 86 KB | 70 million characters | **22.5 s** |

- Running app: a **10.8 KB** page produced **301 chunks** of up to 850 words, all sent for embedding.
- While a 52 KB page was processed, another visitor's home page took **3.1 s**.

**Tried to disprove it:** no page size, text or chunk limit exists in the crawler, chunker or route.

**Real life.** Node.js handles all users on one thread. A few requests make the site hang for everyone, and the AI bill grows from a tiny page.

**Fix.** Read each piece of text once. I tested this version outside the project; it also fixes BUG-1 and BUG-2. The 43 KB page gave 35,000 characters in 0.7 s.

```ts
const NOISE = /(^|[\s_-])(cookie|consent|gdpr|newsletter|popup|modal|advert|ads?|promo|social-share)([\s_-]|$)/i;
const BLOCKS = "h1,h2,h3,h4,h5,h6,p,li,dt,dd,td,th,tr,pre,blockquote,div,section,br";

$("body *").not("main,article").each((_, el) => {
  const node = $(el);
  if (node.find("main,article").length) return;
  if (NOISE.test(`${node.attr("id") ?? ""} ${node.attr("class") ?? ""}`)) node.remove();
});
$(BLOCKS).append("\n");
const main = $("main,article,[role='main']").first();
const root = main.text().trim().length > 200 ? main : $("body");
const text = root.text().replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, "\n").trim();
```

Also cap pages at 2 MB, 200,000 characters per page, and about 200 chunks per crawl. Parsing 1,000 nested lists still takes 0.7 s, so move it to a worker thread before a large launch.

**Test the fix.** Assert that 1,000 nested lists produce less text than the input and finish in under 2 s.

## P1: fix before launch

### SEC-3. Rate limits do not protect you

> **Status: FIXED, not committed.** Crawl and chat have separate counters. The IP is the entry added by your proxy (`TRUSTED_PROXY_COUNT`), not the one the visitor sends. Daily caps of 200 crawls and 1,000 questions apply to everyone together. Remaining limits: counters live in memory and reset on restart, and with no proxy in front an IP can still be faked, so a Google budget alert or quota is still needed. The text below describes the code before the fix.

**Proof**
- Both limiters use one `store` keyed only by IP. In the running app, 5 chat requests followed by 1 crawl gave **429** for the crawl.
- 7 crawls from one IP: two were blocked. 7 crawls with a different `x-forwarded-for` each time: **none** were blocked.

**Real life.** A normal user who asks 5 quick questions cannot start a new crawl for up to a minute. An attacker has no limit and spends your Gemini quota. Vercel normally sets this header itself (ASSUMPTION), so spoofing matters most for Docker.

**Fix**

```ts
export function createRateLimiter(name: string, config: RateLimiterConfig) {
  // ...
  const key = `${name}:${identifier}`;
  let entry = store.get(key);
```

Trust `x-forwarded-for` only behind a proxy you control. Add a global daily limit on crawls and chats, plus a budget alert at Google. Move counters to Redis when you run more than one server.

**Test.** 20 chats then 1 crawl from the same IP must allow the crawl. Exceeding the global limit must return 429 for every IP.

### SEC-4. Vulnerable packages

> **Status: FIXED, not committed.** `npm audit` reports 0 issues, including development packages. Next.js is now 16.5.3, `openai` 7 and `zod` 4. Cheerio and the unused `@google/genai` were removed. The text below describes the packages before the fix.

**Proof.** `npm audit --omit=dev` reports 18 issues. What matters here:

| Package | Issue | Reachable here? |
|---|---|---|
| `domutils`, through Cheerio | Nested HTML causes very slow processing | **Yes.** The crawler parses pages from strangers with `.find()` |
| `parse5`, through Cheerio | Certain invalid characters throw an error | **Likely.** It would fail the crawl (see BUG-7) |
| `next` 16.3.6 | Critical: code execution through image optimization | **Unlikely.** The advisory's fix is `sharp` 0.35.5 or later; the lock file has 0.35.5 |
| `next` 16.3.6 | Critical: `use cache`; high: Server Actions | No. The app uses neither |
| `zod` 3 | Memory use with large arrays | No. The API accepts no arrays |
| `vite` (development only) | Critical: exposed dev server | No. Only used by the test runner |

**Fix.** `npm install next@latest`, then `npm audit fix`. Do **not** run `npm audit fix --force`: it would downgrade Cheerio to 0.22.0. Update Cheerio when a version with a fixed `domutils` exists; the SEC-2 limits reduce the risk until then.

**Test.** Run type-check, tests, build and the browser journeys, then `npm audit --omit=dev` again.

### BUG-1. Useful content is thrown away

**Proof.** Running `extractPage` on sample pages lost all of these: `$19/month` in a table cell, the list item `Email support`, `npm install…` in a code block, a definition list entry, and an address in a plain `div`. Causes: text of 20 characters or less is dropped (`extract.ts:19`), and only certain tags are read (`extract.ts:16`).

**Real life.** The README's own example question, "What are the pricing plans?", can fail on a pricing table. The user sees "not found" although the price is on the page.

**Fix.** The SEC-2 extractor keeps the price, code and definition samples (tested).

**Test.** Add a fixture page with a pricing table, code and definitions, and assert that each value survives.

### BUG-2. Harmless class names delete whole pages

**Proof.** The pattern includes `ad-` and `modal` with no word boundary. A `<body>` with class `download-section`, `thread-body`, `lead-text`, `head-content` or `modal-open` lost **all** its text.

**Real life.** The user sees "no useful text chunks were found" on a normal site.

**Fix and test.** The `NOISE` pattern above matches whole words only and never removes `body`, `main` or `article`. In testing it kept content in `download-section`, `modal-open` and `thread-body`, and still removed a cookie banner. Add those cases as unit tests.

### BUG-3. Redirects to another hostname fail

> **Status: FIXED, not committed.** A switch between `example.com` and `www.example.com` is followed, using the new host's `robots.txt`. A redirect to an unrelated site is still refused, and the user is told where it leads. The text below describes the code before the fix.

**Proof.** A start URL that redirected to a different hostname returned **422** with "Skipped redirected out-of-scope URL". Hostnames must match exactly (`crawler.ts:75-81,155`), so `example.com` to `www.example.com` takes the same path.

**Real life.** People often type a site without `www`. The crawl finds 0 pages and shows an error that does not explain why.

**Fix.** Resolve the start URL first, then use the final hostname, allowing only a `www.` difference:

```ts
const bare = (h: string) => h.replace(/^www\./, "");
// first page only:
if (bare(finalHost) === bare(hostname)) hostname = finalHost; // and reload robots.txt for it
```

**Test.** A mock site that redirects from the bare name to `www` must index its pages; a redirect to an unrelated host must still be refused.

### BUG-4. Correct answers lose their sources

> **Status: FIXED, not committed.** `lib/grounding.ts` lists the pages an answer cites. The phrases are used only when an answer cites nothing. The eval now uses the same prompt as the chat, which fixes that part of AI-3. The text below describes the code before the fix.

**Proof.** The answer "Single sign-on is not available on the free plan, but the Team plan includes it [Source 1]." came back with `"sources":[]`. Screenshot `audit-screenshots/false-not-found-1280.png` shows plain `[Source 1]` text and no source list. The phrases "not available", "not provided", "not mention" and others trigger this.

**Real life.** The product promises verifiable answers, and it removes the proof from correct ones.

**Fix.** Decide from the citations, not from the wording:

```ts
const cited = new Set([...fullAnswer.matchAll(/\[Source\s+(\d+)\]/gi)].map(m => Number(m[1])));
const payload = cited.size ? sources : [];
```

Send only the cited sources if you prefer, but then include each source's original `number`; the client currently numbers sources by position (`api-client.ts:44-47`).

**Test.** The sentence above must keep its source. "I could not find that information" with no citation must return none.

### REL-1. A crawl can run for a very long time

> **Status: FIXED, not committed.** Each page has 12 s including its body, and a crawl has 60 s, after which the pages already read are indexed. `Crawl-delay` is respected, but a pause that does not fit in the time left ends the crawl. Visitors see which page is being read and can cancel, which also stops site and AI calls. `vercel.json` turns on cancellation for Vercel (not tested there). The progress and cancel parts of UX-1, and BUG-6 for the crawl route, are fixed too. The text below describes the code before the fix.

**Proof**
- A page that sent its body slowly was accepted after **25.4 s**, although the timeout is 12 s. The timer is cleared as soon as headers arrive (`crawler.ts:36-41`).
- A site with `Crawl-delay: 25` made a 2-page crawl take **25.2 s**. There is no maximum (`crawler.ts:101`).
- Nothing in `app/` or `lib/` uses the request's abort signal, so closing the browser does not stop the crawl or its AI calls.

**Real life.** A site asking for a one-hour delay keeps the request open. The user watches a spinner with no way to cancel. Serverless hosts stop long requests (LIKELY on Vercel).

**Fix.** Pass one deadline through the whole crawl and keep the timer running while the body is read:

```ts
const signal = AbortSignal.any([request.signal, AbortSignal.timeout(60_000)]);
if ((robots.crawlDelayMs ?? 0) > 10_000) throw new Error("This site asks for very slow crawling.");
// read the body in pieces and stop after 2 MB
```

Return the pages already read when the deadline passes.

**Test.** A slow-body server must fail that page at 12 s. Closing the request must stop further site and AI calls.

### REL-2. Indexes disappear and memory keeps growing

> **Status: FIXED in code, not committed; needs a Redis database connected on Vercel.** Indexes are saved in Upstash Redis for 24 hours, and rate limits and daily caps are shared there too. Without Redis, at most 50 indexes stay in memory for 24 hours. Site IDs are now random (SEC-6). Redis was chosen over pgvector because a crawl has at most 200 chunks. The text below describes the code before the fix.

**Proof.** Indexes sit in a `Map` in server memory (`vector-store.ts:8-15`). The only method that removes them, `clear()`, is never called.

**Real life.** Every deploy or restart breaks all open chats with "Site index not found". Memory grows until the process restarts. The repo has a Vercel project link; on serverless hosting, a crawl and its chat can reach different copies of the app (LIKELY; not tested).

**Fix.** Now: keep at most about 100 indexes for 2 hours and delete the oldest. Before launch: store them in Postgres with pgvector, with an expiry column.

```ts
for (const [id, i] of indexes) if (Date.now() - Date.parse(i.indexedAt) > 7_200_000) indexes.delete(id);
while (indexes.size >= 100) indexes.delete(indexes.keys().next().value!);
```

**Test.** Save 101 indexes and expect 100. After the move to a database: crawl, restart, ask.

### PRIV-1. No privacy information

> **Status: FIXED, not committed.** There is a `/privacy` page and a notice under the question box. Logs keep the hostname and a shortened IP instead of the full URL and IP. Still for the owner: set `PRIVACY_CONTACT`, choose a log retention period, and have the text reviewed. The text below describes the code before the fix.

**Proof.** No privacy page or notice exists in `app/`. Questions and page text go to Gemini (`api/chat/route.ts:145-165`), Vercel Analytics loads for every non-local visitor (`header.tsx:16,61`), and IP addresses and crawled URLs are logged (`api/crawl/route.ts:76`).

**Real life.** People may type personal or confidential questions without knowing that Google receives them. India's DPDP and Europe's GDPR are likely to expect a clear notice. This is a flag for review, not legal advice.

**Fix.** Add a short `/privacy` page and a line under the question box, such as "Questions are sent to Google Gemini. Do not enter personal data." Hash or shorten IPs in logs and set a log retention period. Check your Gemini plan's data-use terms.

**Test.** The notice is visible before the first question, and logs contain no full IP.

## P2: quality

- **SEC-5 (FIXED):** an upstream error containing `internal-proj-42 quota detail` was returned to the browser word for word. The UI hides it, but the network response does not. *Fix:* log the detail and return a fixed message.
- **SEC-6:** `siteId` is a hostname plus a timestamp, and anyone with it can query that index. *Fix:* use `crypto.randomUUID()`.
- **SEC-7 (FIXED):** *Fix:* add a Content-Security-Policy and HSTS, and set `poweredByHeader: false`.
- **SEC-8 (FIXED):** with `OPENAI_BASE_URL` unset, the SDK uses OpenAI's address, so your Gemini key goes to the wrong company. *Fix:* default to the Gemini URL.
- **AI-1 (FIXED):** one question during a simulated outage made **12** model calls over 12.2 s (SDK retries times app retries). No `max_tokens` is sent, and the SDK default timeout is 10 minutes. The retry check also matches any message containing "rate". *Fix:* set `maxRetries: 0` and `timeout: 30_000` on the client, set `max_tokens`, and check `error.status`.
- **AI-2:** the screenshots show an excerpt that does not contain the cited fact. *Fix:* show the sentences most similar to the question, or smaller chunks.
- **AI-3:** *Fix:* make the chat route and eval share one prompt, then add 20–30 questions with expected facts, including some that have no answer.
- **BUG-5:** 3,750 Chinese characters count as 1 word, below the 80-word minimum. *Fix:* count with `Intl.Segmenter`.
- **BUG-6 (FIXED):** broken JSON, an empty body and `ftp://` URLs all returned 500. *Fix:* catch JSON errors and restrict the Zod URL to HTTP(S).
- **BUG-7:** `response.text()` and `extractPage()` are outside the `try`. HTML nested 4,000 levels deep made the extractor throw "Maximum call stack size exceeded", which would discard every page already read. *Fix:* put both inside the per-page `try`.
- **UX-1:** no cancel button while crawling and no stop button while answering (checked in the browser); reload returns to the home screen. *Fix:* stream crawl progress, add both buttons, and keep `siteId` and the chat in `sessionStorage`.
- **TEST-1:** untested: `crawlSite`, `robots.ts`, `extract.ts`, `rate-limit.ts`, `retry.ts`, and both API routes. SEC-3, BUG-1 and BUG-2 would have been caught by small tests. One existing test cannot fail in a useful way: "drops tiny trailing chunks" only checks for at least one chunk (`chunk.test.ts:42-49`).
- **OPS-1:** the health check only loads the home page. *Fix:* add `/api/health`, error tracking, an alert on failed AI calls, and browser tests plus `npm audit --omit=dev --audit-level=high` in CI. Pin GitHub Actions to commit hashes.
- **CRAWL-1 (FIXED):** the crawler introduces itself as `+https://local.dev; respectful take-home crawler`, so site owners cannot contact you. Failed and non-HTML pages count towards the 10-page limit. A `robots.txt` server error is treated as "allowed". *Fix:* use a real contact page, count only indexed pages with a separate request cap, and stop on `robots.txt` 5xx errors.
- **DOC-1 (FIXED; the owner chose not to add a licence):** *Fix:* add `.env.example` and a licence, and update the two outdated documents.

## P3: polish

- **CODE-1:** remove `@google/genai`, the duplicate `fetchWithTimeout` (crawler and robots), and the duplicated phrase list (`rag.ts`, chat route). Replace `console.warn` in `embeddings.ts:33` and `rag.ts:83` with the logger. The container list in `extract.ts:54` never helps, because `body` always contains at least as much text. `next-env.d.ts` is tracked and changes between `dev` and `build`; ignore it in git.
- **UX-2:** see the next section.

---

# 4. Design and accessibility

**Overall: good, and it was checked on real screens.** No sideways scrolling, broken images, text under 12 px or targets under 24 px at any size tested. The only console errors were the 500 and 404 responses I triggered.

| Page | Width | Screenshot | Problem | File:line | Fix |
|---|---|---|---|---|---|
| Home, error and loading | 375–1440 | `error-1440.png`, `loading-1440.png` | Message text is centred beside a left accent bar, which looks misaligned | `globals.css:68-75` | `text-align: left` |
| Answer | 844×390, 720×450 | `answer-844x390.png`, `answer-720x450.png` | The chat area scrolls inside a page that also scrolls, and the question box starts below the visible screen | `globals.css:95` | On short screens, let the page scroll and make the question box sticky |
| Long question | 375, 1440 | `longtext-375.png` | A 600-character question fills the chat area and pushes the answer out of view | `conversation.tsx:106` | Clamp to 4 lines with "Show more" |
| Dark mode | all | found in code | The theme is applied after loading, so dark-mode users can see a light flash; the system preference is ignored | `header.tsx:15-25` | Small inline script in `layout.tsx` that sets the theme first |
| Answer | 1920 | `answer-1920.png` | No problem: the narrow column keeps lines readable | | |

**Keyboard:** the order is guide, theme, URL, Crawl. Every control shows a clear focus ring, and the repo's browser test confirms that Escape closes the guide and returns focus. **Empty form:** the browser's own message appears. **`example.com` without `https://`** is rejected with "Please enter a URL." *Fix:* add `https://` automatically.

**SEO:** the title and description are present. No social sharing image, sitemap or `robots.txt` was found.

---

# 5. Other areas

**Access control**

| Endpoint | Who may call it | Check |
|---|---|---|
| `POST /api/crawl` | Anyone | Rate limit, Zod |
| `POST /api/chat` | Anyone with a `siteId` | Rate limit, Zod |

There are no accounts, cookies or Server Actions. Classic CSRF has little to steal, although another site could trigger crawls.

**Good security, with proof:** answers render without raw HTML, images are removed, and only returned source URLs become links (`answer.tsx:72-82`, tested in `format-answer.test.tsx`). Zod limits questions to 2,000 characters. `X-Frame-Options` and `nosniff` are live (seen in the response). Docker runs as a non-root user. Secrets are excluded from git and Docker.

**AI risks:** a web page can contain instructions to the model (prompt injection). The damage is limited because the model has no tools and its output is displayed safely, but a page can still make answers false. *Fix:* tell the model to treat excerpts as data, and test a hostile page in the eval.

**Database, migrations, backups, file uploads, payments, emails:** Not applicable; none exist.

**API:** consistent `{error}` format and sensible 400, 404, 422 and 429 codes. No versioning, which is fine for a private API.

**Rollback:** CI tags Docker images by commit, so an older image can be redeployed. No written steps were found.

**Licences:** fonts are OFL-1.1, and the landscape image was AI-generated (`RESOURCES_USED.md`). The project itself has no licence, so others have no clear right to reuse it.

**Can a new developer start in 10 minutes?** Nearly. Installation is simple, but they must copy four variables from the README by hand.

**Scale (ASSUMPTION: estimates, not load tests)**

| Users | What breaks first |
|---|---|
| 100 | Gemini quota, and one heavy page blocking everyone |
| 10,000 | Memory and lost indexes as soon as a second server is added |
| 1,000,000 | The design itself: crawling needs a job queue, search needs a vector database, and AI cost needs accounts or billing |

---

# 6. What to add

Sources opened on 1 January 2027: [SiteGPT pricing](https://sitegpt.ai/pricing), [Chatbase pricing](https://www.chatbase.co/pricing), [Chatbase data sources](https://www.chatbase.co/docs/user-guides/chatbot/data-sources), [AnythingLLM](https://github.com/Mintplex-Labs/anything-llm), [NotebookLM sources help](https://support.google.com/notebooklm/answer/16215270?hl=en). "Not stated" means those pages did not say.

| Feature | SiteGPT | Chatbase | NotebookLM | AnythingLLM | CiteCrawl |
|---|---|---|---|---|---|
| Crawls a whole site from one URL | Not stated | Yes | No, single pages | Not stated | Partly (10 pages) |
| Sitemap import | Not stated | Yes | Not stated | Not stated | No |
| Exclude paths | Not stated | Yes | Not stated | Not stated | No |
| Keeps content fresh | Yes, by plan | Weekly on some plans | Not stated | Not stated | No |
| Sources under answers | Yes ([docs](https://sitegpt.ai/docs)) | Not stated | Not stated | Yes | Yes, with excerpts |
| Saved data | Not stated | Not stated | Not stated | Yes (vector databases) | No |
| Use without an account | Not stated | Not stated | Not stated | Self-hosted | Yes |
| Price | From $59/month | Credit-based plans | Not stated | Open source (MIT) | Self-hosted |

**What users complain about.** G2, Trustpilot and Product Hunt blocked direct access, so this comes from **search summaries only**: SiteGPT's [G2 reviews](https://www.g2.com/products/sitegpt/reviews) mention generic answers and inaccuracy on complex questions; Chatbase's [Product Hunt reviews](https://www.producthunt.com/products/chatbase-2/reviews) mention pricing, limits and reliability. CiteCrawl's opening is **answers people can check**, with no account.

Ranked by value against effort. None of these exist in the code today.

| # | Type | Idea | User value | Effort | Files | First step |
|---|---|---|---|---|---|---|
| 1 | Must have | Accept `example.com` without `https://` | Removes the first error many people hit | 1 h | `page.tsx` | Change the input from `type="url"` and add the prefix |
| 2 | Must have | Live progress and cancel | Shows that it is working | 1 day | crawl route, `crawler.ts`, `page.tsx` | Add an `onPage` callback to `crawlSite` |
| 3 | Stand out | Highlight the exact supporting sentence and open it on the page | Proof in one click | 1 day | chat route, `conversation.tsx` | Pick the best sentence and build a `#:~:text=` link |
| 4 | Must have | Keep the chat after reload | No lost work | 4 h | `page.tsx`, `conversation.tsx` | Save to `sessionStorage` |
| 5 | Must have | Sitemap support | Finds the important pages first | 1 day | `crawler.ts` | Read `/sitemap.xml` before following links |
| 6 | Stand out | Coverage report: pages read, skipped and why | Honest about what the answer is based on | 1 day | crawl route, `conversation.tsx` | Return the page list (the warnings already exist) |
| 7 | Stand out | Suggested questions after a crawl | Helps people start | 4 h | crawl route, `conversation.tsx` | One small model call using page titles |
| 8 | Stand out | Public quality score from the eval | Shows measured accuracy; rare in portfolios | 2 days | `eval/` | Write 20 questions with expected facts |
| 9 | Must have | Follow-up questions | "And the price?" works | 1 day | chat route, `conversation.tsx` | Send the last 3 turns and rewrite the question |

**Do not build:** AI agents with tools, a microservice split, Kubernetes, support for many AI providers, or a team/billing system. None of them fixes the current weaknesses.

---

# 7. What to keep

- **Safe answer rendering** (`app/answer.tsx`): tested against HTML, images and invented links.
- **Stream parser** (`api-client.ts:57-92`): handles text split in the middle of a character and rejects incomplete answers.
- **URL normalization** (`crawler.ts:44-73`): clear and well tested.
- **Replace dialog:** never destroys a conversation until the new crawl works.
- **Interface:** Lighthouse 100, 0 axe violations, no overflow at any size tested.
- **Honest QA notes** (`docs/redesign/QA.md`): they record what got worse as well as what improved.

**What separates this from the next level:** to be an MVP, fix the P0s and P1s. To be production ready, add a database, monitoring, a spending cap, and measured answer quality.

## Roadmap

- **This week:** SEC-1, SEC-2 with BUG-1 and BUG-2, SEC-3, BUG-4, SEC-4, and tests for each.
- **Next 2 weeks:** BUG-3, REL-1, REL-2 (limits first, then the database), PRIV-1, the SEC and AI items in P2, progress and cancel.
- **Later:** evaluation set, sitemap, sentence highlighting, follow-up questions, docs and polish.

---

# 8. Interview and resume

**60-second explanation.** "CiteCrawl lets you paste a website URL and ask questions about it. The server crawls up to ten pages while respecting robots.txt, extracts the text, splits it into overlapping 850-word chunks and turns each into an embedding, which is a list of numbers that represents meaning. When you ask something, I embed the question, find the five closest chunks with cosine similarity, and send only those to Gemini with an instruction to answer from them. The answer streams in, and each citation links to its source page. I kept the index in memory to keep the first version simple. An audit then showed me the real risks of fetching URLs from strangers, and that is what I am fixing now."

## 10 hard questions

| # | Question | Honest answer | Study |
|---|---|---|---|
| 1 | What stops me from crawling `http://169.254.169.254`? | Nothing today. I need to check the resolved IP on every hop, and block it at the network too. | `lib/crawler.ts` |
| 2 | How do you know the answers are correct? | I do not measure it yet. The eval has one question. I need a labelled set that scores retrieval and accuracy. | `eval/run.ts` |
| 3 | Why 850 words with 120 overlap? | They are fixed defaults; the repo has no experiment behind them. Large chunks keep context but make search and excerpts less precise. | `lib/chunk.ts` |
| 4 | Why no vector database? | Few chunks per site, so a linear scan is enough. The real cost is losing data on restart, not search speed. | `lib/vector-store.ts` |
| 5 | What happens on two servers? | The crawl may be on one and the chat on the other, giving a 404. It needs shared storage. | `lib/vector-store.ts` |
| 6 | How can a web page attack your AI? | By including instructions in its text. The model has no tools and output is rendered safely, so the risk is wrong answers. | `app/answer.tsx`, chat route |
| 7 | How does your rate limiter work, and how do I beat it? | A sliding 60-second window per IP. Both routes share one counter by mistake, and a fake header bypasses it. | `lib/rate-limit.ts` |
| 8 | Why SSE and not WebSockets? | Data flows one way, and it works over a normal HTTP response. I use `fetch` because the request is a POST. | `app/api-client.ts` |
| 9 | What happens when Gemini is down? | It retries with growing delays, but the SDK retries too, so one question makes 12 calls. I should use one layer. | `lib/retry.ts`, `lib/openai.ts` |
| 10 | How do you detect "no answer"? | By matching phrases, which wrongly removes sources from some correct answers. Checking for citations is better. | `app/api/chat/route.ts` |

**Weakest decision:** fetching any URL from a public form without network protection. Do not defend it. Say that you found it, reproduced it with a fake internal server, and then describe the fix. That is a stronger story than a perfect project.

## Resume bullets

Adjust these to match the work you did yourself; the docs say OpenAI Codex helped with the redesign.

- Built a full-stack RAG app with Next.js, TypeScript and Gemini that crawls a website, indexes its text with embeddings, and streams answers with links to the source pages.
- Implemented a crawler that follows robots.txt, with URL de-duplication and a 700 ms minimum delay between page requests, plus cosine-similarity retrieval over overlapping text chunks.
- Delivered an accessible, responsive interface scoring 100 in all four Lighthouse categories (local mobile test), with 0 axe violations in 14 tested states and 40 passing unit tests.
