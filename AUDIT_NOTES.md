# Audit notes (working file)

Commit audited: 7733018. Files listed: 116 (before audit files).

## Root and config: all read
package.json, next.config.mjs, tsconfig, tailwind, postcss, vitest, Dockerfile, compose, ignores, README, PROJECT_EXPLANATION, PROJECT_DETAILS, next-env.d.ts.
- No `.env.example`. No lint script. `@google/genai` unused. No license file.
- next-env.d.ts is tracked and points to `.next/dev/types`; builds may rewrite it.

## .github: read
- CI runs typecheck, tests, build. No audit step, no e2e. Actions pinned by tag, not SHA.

## lib/: all 12 files read
- rate-limit.ts: both limiters share one Map keyed by IP (reproduced). Header-based IP.
- crawler.ts: no private-address block; redirect followed before host check; body read has no timeout or size cap.
- robots.ts: same fetch, `redirect: follow`.
- vector-store.ts: no eviction. rag.ts used only by eval, different prompt.
- retry.ts: matches the text "rate"; SDK retries twice as well.

## app/: all files read (ts, tsx, css)
- api/chat: raw error text in 500 and SSE error; phrase-based not-found check; no max tokens; no abort on disconnect.
- api/crawl: crawl does not stop on disconnect.

## __tests__, e2e, eval, types: all read
- No test for crawler fetch, robots, extract, rate-limit, retry, or either route.
- eval: 1 question.

## docs/redesign: all .md read. 50+ screenshots and public images are binary assets, skipped.
## package-lock.json: not read line by line; used for npm audit.

## Result
All 63 readable files read, tests run in a copy outside the repo, 45 screenshots viewed. Findings are in PROJECT_AUDIT.md.
