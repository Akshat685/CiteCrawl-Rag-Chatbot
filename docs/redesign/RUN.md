# Running CiteCrawl
Use Node with npm (tested Node 26.13 and npm 11.20). Keep the existing local environment configuration. From the project root in PowerShell:

```powershell
npm.cmd ci
npm.cmd run dev -- --hostname 127.0.0.1 --port 3001
```

Open http://127.0.0.1:3001/. Use a separate terminal for checks. The project has no lint script.

```powershell
npm.cmd run typecheck
npm.cmd test
npm.cmd run build
npm.cmd start -- --hostname 127.0.0.1 --port 3210
```

The last command is a local comparison server at http://127.0.0.1:3210/. Next warns about standalone output with next start. Use the existing Dockerfile for the standalone layout with public and .next/static copied into place. Windows needs permission to create junctions. Test in another terminal with the comparison server running. Chrome stable is used for screenshot parity and layout. Browser installation requires network access.

```powershell
npx.cmd playwright install chromium firefox webkit
npm.cmd run test:e2e
npm.cmd run test:browsers
node e2e/journeys.mjs edge
npm.cmd run capture
npx.cmd --yes lighthouse@13.9.1 http://127.0.0.1:3210/ --chrome-flags="--headless" --quiet --only-categories=performance,accessibility,best-practices,seo --output=json --output-path=./node_modules/after.json
```

The browser scripts use local fixture responses for reproducible success, delay and failure branches. They do not alter app traffic outside the test context. The default browser matrix attempts Chromium, Firefox and WebKit and fails if any cannot run. Edge is an additional Windows check. To target a different local port set `$env:BASE_URL` before running browser scripts.

## Visual comparisons
Screenshots use Chrome at 1x. All illustrated chat content is test input.

|State|375 × 812|768 × 1024|1440 × 900|
|---|---|---|---|
|home|[Before](screenshots/before/375-home.jpg) · [After](screenshots/after/375-home.jpg)|[Before](screenshots/before/768-home.jpg) · [After](screenshots/after/768-home.jpg)|[Before](screenshots/before/1440-home.jpg) · [After](screenshots/after/1440-home.jpg)|
|crawl|[Before](screenshots/before/375-crawl.jpg) · [After](screenshots/after/375-crawl.jpg)|[Before](screenshots/before/768-crawl.jpg) · [After](screenshots/after/768-crawl.jpg)|[Before](screenshots/before/1440-crawl.jpg) · [After](screenshots/after/1440-crawl.jpg)|
|ready|[Before](screenshots/before/375-ready.jpg) · [After](screenshots/after/375-ready.jpg)|[Before](screenshots/before/768-ready.jpg) · [After](screenshots/after/768-ready.jpg)|[Before](screenshots/before/1440-ready.jpg) · [After](screenshots/after/1440-ready.jpg)|
|waiting|[Before](screenshots/before/375-waiting.jpg) · [After](screenshots/after/375-waiting.jpg)|[Before](screenshots/before/768-waiting.jpg) · [After](screenshots/after/768-waiting.jpg)|[Before](screenshots/before/1440-waiting.jpg) · [After](screenshots/after/1440-waiting.jpg)|
|sources|[Before](screenshots/before/375-sources.jpg) · [After](screenshots/after/375-sources.jpg)|[Before](screenshots/before/768-sources.jpg) · [After](screenshots/after/768-sources.jpg)|[Before](screenshots/before/1440-sources.jpg) · [After](screenshots/after/1440-sources.jpg)|
|error|[Before](screenshots/before/375-error.jpg) · [After](screenshots/after/375-error.jpg)|[Before](screenshots/before/768-error.jpg) · [After](screenshots/after/768-error.jpg)|[Before](screenshots/before/1440-error.jpg) · [After](screenshots/after/1440-error.jpg)|
|404|[Before](screenshots/before/375-404.jpg) · [After](screenshots/after/375-404.jpg)|[Before](screenshots/before/768-404.jpg) · [After](screenshots/after/768-404.jpg)|[Before](screenshots/before/1440-404.jpg) · [After](screenshots/after/1440-404.jpg)|
