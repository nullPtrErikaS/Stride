# Real-browser screenshots

Headless Chromium via `puppeteer-core` + `@sparticuz/chromium` (install them in a scratch folder, not in the app).

1. `bash scripts/shots/serve.sh <repo dir>`: seeds demo data, serves the API on :8780 and the web app on :3780.
2. `node scripts/shots/shots.mjs <outdir>` (run from the folder with puppeteer installed): every page, phone 390x844 @2x and desktop 1440x900, light and dark.
