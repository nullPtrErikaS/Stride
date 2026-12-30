# Putting the Stride demo online

Two free services, both signed in with GitHub, no passwords to make up:

- **Render** runs the API (FastAPI + live WebSocket + SQLite). Set up from `render.yaml`.
- **Vercel** runs the web app (Next.js) from the `web/` folder.

**Cost:** $0. Both free plans stop the app rather than bill you when a limit is reached.

**Before you start:** `render.yaml` has to be on the `master` branch of the Stride repo on GitHub.

## Part A: the API on Render (about 5 minutes)

1. Go to **render.com** and tap **Get Started**, then **GitHub**. Sign in with your GitHub account.
2. When GitHub asks which repos Render can see, pick **Only select repositories** and choose **Stride**.
3. In the Render dashboard tap **New** and then **Blueprint**. Pick the **Stride** repo and the **master** branch.
4. Give the Blueprint any name (for example `stride`) and tap **Deploy Blueprint**. You don't type any
   values: Render generates the secret key itself, so it never goes in the repo.
5. Wait until the **stride-api** service says **Live** (3 to 5 minutes the first time). Open it and copy
   its URL. It looks like `https://stride-api-xxxx.onrender.com`. Add `/health` to the end and open it:
   you should see `{"status":"ok"}`.

## Part B: the web app on Vercel (about 3 minutes)

6. Go to **vercel.com**, tap **Sign Up**, choose **Hobby**, then **Continue with GitHub**.
7. Tap **Add New**, then **Project**, and **Import** the **Stride** repo. Give Vercel access to it if asked.
8. On the setup screen:
   - **Project Name:** leave it as `stride` (the API only accepts web addresses that start with `stride`).
   - **Root Directory:** tap **Edit** and pick `web`.
   - Framework should show **Next.js** by itself.
9. Open **Environment Variables** and add one:
   - Key: `NEXT_PUBLIC_API_URL`
   - Value: the Render URL from step 5, without `/health`.
10. Tap **Deploy**. When it finishes, open the address Vercel shows (like `https://stride-xxxx.vercel.app`)
    and log in as **demo_maya** with password **demo-password-123**.

That's it. From now on, every push to `master` redeploys both by itself.

## What you'll notice

- **It falls asleep.** After 15 minutes with no visitors the API stops. The next visit wakes it, which takes
  about a minute. During that minute the web page loads but shows an error or keeps loading. Before showing
  someone, open your `https://stride-api-xxxx.onrender.com/health` link and wait for `{"status":"ok"}`.
- **Everything resets when it sleeps.** The free plan has no lasting disk. Each time the API wakes up it
  starts from a fresh database with the six fake demo users and about three weeks of fake posts, dated
  relative to today, so the streaks always look current. Any account or post someone adds is gone after the
  next sleep, and everyone is logged out.
- **All demo data is fake.** Names like Maya Example and `@example.com` emails, one shared demo password.
  The web app shows a thin "Demo: all data is fake and resets" bar at the top on Vercel builds. To hide it,
  add `STRIDE_DEMO_NOTE` = `0` in Vercel's Environment Variables and redeploy.
- **Limits.** Render gives 750 free hours a month, enough for one service running all month. Vercel's Hobby
  plan is for personal, non-commercial projects.
- **Card.** Neither free plan lists a credit card as required, but some people report Render asking for one
  at sign-up. The free plan isn't billed.

## If something doesn't work

- **Web app says it can't reach the server:** wait a minute (it's waking up), then reload. Check that
  `NEXT_PUBLIC_API_URL` in Vercel is exactly the Render URL with `https://` and no `/health`. After changing
  it, redeploy in Vercel (the value is baked in when the app builds).
- **You named the Vercel project something other than `stride`:** in Render, open stride-api, then
  **Environment**, and change `STRIDE_CORS_ORIGIN_REGEX` so it starts with your project name, for example
  `https://myname(-[a-z0-9-]+)?\.vercel\.app`. Save; Render redeploys.

## How it's set up (for later)

- `render.yaml` describes one free Python web service with root `backend/`. It installs
  `requirements.txt`, runs `scripts/start.sh` and checks `/health`. Python 3.13 comes from `.python-version`.
- `backend/scripts/start.sh` (with `STRIDE_SEED_DEMO=1`) seeds the demo users when the database has none,
  mixes a fresh random value into the signing key on each boot so tokens from before a reset stop working
  (a wiped database reuses user ids), and starts uvicorn on Render's `$PORT`.
- `STRIDE_CORS_ORIGIN_REGEX` is a new optional setting for extra allowed web origins (here the Vercel
  production and preview addresses). Tokens are sent as a header, not cookies, so this list isn't what keeps
  accounts safe; it only controls which sites' pages may call the API from a browser.
- One server process only: the live feed's broker is in memory. Don't scale the service past one instance.
- For data that lasts: add a hosted Postgres (Render's free one expires after 30 days) plus the `psycopg`
  driver, and test the app on Postgres first, since only SQLite has been tested. Railway's free plan, with a
  0.5 GB volume for the SQLite file, is the other option.

Sources (read Dec 30, 2026): render.com/docs/free, render.com/docs/blueprint-spec,
render.com/docs/environment-variables, render.com/docs/python-version, vercel.com/docs/plans/hobby,
vercel.com/docs/environment-variables/system-environment-variables.
