# CiteCrawl coverage
Research utility for readers exploring a site, checking a policy or understanding documentation. The product promise is a conversation grounded in original pages.

## Baseline
Next 16.3.6 App Router, strict TypeScript 5.9.3, React and DOM 18.3.1, npm lockfile. Tailwind 3.4.19, PostCSS 8.5.23 and Autoprefixer 10.5.0 with global CSS. Analytics 2.0.1 in root layout. Google-hosted Inter, emoji and caret glyphs, inline spinner, two identical 403,555 byte JPEG app icons. No video. Dark glass, gradients, moving plasma, glow, slide-ins and fixed scroll region.

- / (app/page.tsx) client state for URL, result, duplicate site ID, errors, two pending flags, question and messages. Hero, form and limits, Spinner, StatusCard x3, warning details, chat log, composer, MessageBubble, source links and excerpts, technology footer. No permanent browser storage.
- Unknown paths use framework 404. No separate auth, payments, tables, filters, admin, i18n, marketing routes or mobile menu.
- POST /api/crawl validates and rate-limits, follows robots policy, extracts pages, chunks and embeds, saves process-local vector index. POST /api/chat retrieves by siteId and streams token/done/error SSE or returns JSON for no matches. No client database, sign-in or role model. Index availability depends on server process.
- lib uses cheerio 1.0.0, robots-parser 3.0.1, openai 4.104.0 with configured endpoint, pino 10.3.1 and zod 3.25.76. @google/genai 2.8.0 appears unimported. Left provider dependencies alone under backend scope. No duplicate client library identified. Vite 8.3.1 supports Vitest 5.0.2 (__tests__), tsx 4.22.4 for eval. Docker standalone, GitHub Actions Node 22. Public originally empty.

## Coverage targets
- Shell, metadata, app icons, analytics, footer, keyboard help and appearance.
- Landing, focus, invalid/missing URL, pending crawl, rejected crawl, offline and retry.
- Indexed hostname, page and chunk counts, empty chat, warnings and errors, replacing site.
- Question, waiting, streaming, partial failure, empty sources, JSON fallback, expiry and retry. Long messages, unsafe/missing citations, new tabs and excerpt expansion.
- Direct URL, refresh and navigation, missing path and unexpected error recovery.

## Findings before implementation
Low contrast helper text and placeholder, oversized stacked panels competing with the input, small excerpt targets and no brand header. New crawls immediately discard conversation, even on failure. Unconditional autoscroll, ignored JSON answer, silent stream parse failures, unvalidated source href and raw service errors. External font request and always-on background work. Local analytics script returns 404 and MIME errors. Production static chunks total 591,918 JS and 14,100 CSS bytes on disk. Chrome reported 142,345 encoded static resource bytes at home. npm install, typecheck, 28 tests and build passed (Windows required junction access outside sandbox). No lint script. Existing Vite loader and Browserslist warnings. Screenshots in screenshots/before use test-only API fixtures for repeatability.
Lighthouse mobile on localhost scored 82 performance, 95 accessibility, 96 best practices and 100 SEO. FCP 1.66 s, LCP 4.53 s, TBT 156 ms, CLS 0, transfer 604686 bytes.
