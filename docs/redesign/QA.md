# Verification and review

## Production measurements
One mobile Lighthouse 13.9.1 navigation per version, headless Chrome at 127.0.0.1:3210. These are local lab observations, subject to machine load and network variation. No production traffic or field INP measured.

|Metric|Before|After|
|---|---:|---:|
|Performance|82|96|
|Accessibility|95|100|
|Best practices|96|100|
|SEO|100|100|
|First contentful paint|1.66 s|1.11 s|
|Largest contentful paint|4.53 s|1.79 s|
|Cumulative layout shift|0|0.0014|
|Total blocking time|156 ms|209 ms|
|Total transfer|604,686 B|362,063 B|
|Static JS chunks, disk|591,918 B|597,559 B|
|Static CSS chunks, disk|14,100 B|16,161 B|
|Chrome encoded /_next/static/ resources, home|142,345 B|305,091 B|

The last row now includes three Latin font files served locally. The original Inter was external. Icon JPEGs went from 403,555 B each to 1,834 and 7,876 B. The mobile report fetched the 840px WebP. Total bytes decreased but static JS, CSS and local font weight increased. Blocking time also increased. LCP and CLS met the requested 2.5 s and 0.1 targets in this run. INP ≤200 ms and sustained 60 fps remain unverified. Lighthouse still flags image delivery, LCP discovery, dependency chains and render-blocking resources.

## Pass 1 · Visual
Reviewed matched home and expanded source screenshots for [phone](screenshots/compare-375.jpg), [tablet](screenshots/compare-768.jpg) and [desktop](screenshots/compare-1440.jpg). More room for source material, shorter mobile flow, header outside the task, indexing information consolidated. Increased tablet landscape height and title size after the first render, loosened display tracking and adjusted the narrow crop to keep the sun visible. The stack attribution moved into the guide. App icons retain the original artwork, the masthead uses an open book.

## Pass 2 · Interaction
Tested keyboard Tab, Enter, Escape, native dialog return, repeated submits, reduced motion, touch, offline event, theme persistence, delayed replies, streaming, copy, errors, replacement confirmation, popup, back/forward and missing image fallback. Native history fixed a failed forward navigation through the 404. Added a hydration guard after an early form submit during a development server interruption. CSS timing is scoped to motion preferences. Log scrolling follows new content until the reader scrolls up. No JS timeline or frame loop. Timing under sustained live token loads and physical device gestures remain unverified.

## Pass 3 · Engineering
- npm install, typecheck, production builds and 37 Vitest tests passed, including nine new protocol and URL cases. No project lint command. Vite warns about future native config loading, Browserslist warns about stale data and next start warns on standalone builds.
- Chrome viewport checks passed 16 pairs × four states including the 14 requested widths plus landscape phone and tablet. Checked document overflow, control bounds, target size, long strings and touch. 21 production captures per version. Chromium and Edge journeys passed. Windows reported missing libraries for Playwright Firefox and WebKit. Files existed, but explicit executable smoke checks also failed. Those two engines remain unverified.
- Axe reported zero violations on home, dark home, guide, indexed site, expanded answer and replacement dialog in Chromium. Calculated normal text against paper, card and tint at ≥4.70:1 in light mode and ≥5.46:1 in dark. Primary white text at 4.98:1 and 6.68:1 on hover. Manual screenshot and keyboard checks complement automation. No screen reader session or full WCAG conformance claim.
- Journeys assert no unexpected console errors or warnings through history navigation. Screenshot runs include expected fixture 400 and missing route 404, plus a loopback request aborted across navigation. No deployed analytics test. Backend validation and remaining risks in [SECURITY](SECURITY.md). Success responses, live provider, real crawl throughput, deployment and Docker runtime were not independently validated against an external site.
- The phase tracker uses verified production builds for implementation changes. Documentation and test-only gates reuse the unchanged compiled application. See [RUN](RUN.md) for commands, screenshot matrix and environment.
