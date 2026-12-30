# Stride

Stride is a small social app for keeping a daily habit going with friends. Once a day you post what
you got done, in up to 280 characters. Your friends see it in their feed as it happens and can cheer
it. Stride keeps a personal streak (how many days in a row you have posted) and a friend streak for
each friendship (how many days in a row you both posted). Streaks follow each person's own time zone,
so a friend on the other side of the world isn't counted as missing a day that hasn't started for them.

Author: Erika Sy

## Features

- Sign up and log in with a username or email and password; access tokens expire (60 minutes by default).
- Friends: search by username or display name, send, accept, decline or cancel requests, unfriend.
  Sending a request to someone who already asked you accepts theirs.
- Daily posts (1 to 280 characters), delete your own, cheer and un-cheer posts in your feed.
- Feed of your posts and your friends' posts, newest first, with cursor paging ("Load more").
- Live feed: new posts, deleted posts and cheer counts arrive over a WebSocket without a reload,
  with automatic reconnect.
- Personal streak (current and longest) and friend streak per friendship, both time-zone aware.
- Profiles: your own and your friends' streaks are shown; strangers see only a display name,
  username and whether you are connected.
- Web app pages: landing, sign up, log in, feed with composer, friends, and user profiles.

## Architecture

**Backend** (`backend/`, Python 3.13)

- FastAPI for HTTP and the WebSocket endpoint; SQLModel (SQLAlchemy + Pydantic) for tables and bodies.
- SQLite for development and tests. `STRIDE_DATABASE_URL` takes any SQLAlchemy URL; only SQLite has
  been tested, and no Postgres driver is in `requirements.txt` yet. Tables are created on startup
  (no migrations yet).
- Auth: passwords hashed with Argon2 (pwdlib), access tokens are HS256 JWTs signed with PyJWT. The
  login form follows the OAuth2 password flow, so the interactive docs at `/docs` can log in.
- Live feed: routes commit, then publish a small event (`post.created`, `post.deleted`,
  `cheer.updated`) to a `Broker`. The broker is an interface; the current `InMemoryBroker` queues
  events and delivers them in order on one background thread. A connection manager looks up who
  should get each event (the author and their accepted friends, plus the cheerer), builds each
  recipient's message, and hands it to that socket's own send queue. A slow or broken socket is
  dropped without holding up the others.
- WebSocket auth: the client opens `/ws` and sends `{"type": "auth", "token": "..."}` as its first
  message within 5 seconds. Tokens are never read from the URL, so they can't end up in access logs.
  Sockets are closed when their token expires.

**Web** (`web/`)

- Next.js 16 App Router, React 19, TypeScript in strict mode, Tailwind CSS 4.
- API types in `src/lib/api-types.ts` are generated from the backend's OpenAPI schema
  (`openapi-typescript`), and a check fails when they are out of date.
- The live client sends a ping every 25 seconds, reconnects with exponential backoff (1 s up to
  30 s, with jitter), and sends the user to log in again when the server rejects the token.

```
Browser (Next.js app)
   |                                  |
   | HTTP: JSON + Bearer token        | WebSocket /ws (token in first message)
   v                                  v
HTTP routers                        ws router <-- per-socket send queues
(auth, friends, posts)                                  ^
   |       |                                            |
   |       +-- publish(event) --> Broker -----> ConnectionManager
   |                      (in-memory, one         (finds recipients)
   |                       delivery thread)             |
   v                                                    |
SQLModel / SQLAlchemy  <--------------------------------+
   |
   v
SQLite (dev) or STRIDE_DATABASE_URL
```

## How streaks work

The rules live in `backend/stride_api/streaks.py`.

- Every post is stamped with the calendar date it was written on, in the author's time zone at that
  moment. Changing your time zone later doesn't move old posts.
- Several posts on the same day count as one day.
- **Personal streak:** the number of days in a row, ending at your newest post, on which you posted.
  It stays alive while your newest post is from today or yesterday in your time zone, so you have until
  the end of your own day to keep it going. Once a full day is missed, the current streak is 0.
  The longest run ever is kept as well.
- **Friend streak:** the same count, but only over days on which both of you posted, each day taken
  in that person's own time zone. It stays alive while the newest shared day is no older than
  yesterday for whichever of you is further behind in time, so the friend whose day started later
  still has time to post.

## API overview

All routes except register, login, health and the WebSocket need `Authorization: Bearer <token>`.
Full schemas are at `/docs` when the backend is running.

| Method | Path | What |
|---|---|---|
| GET | `/health` | Liveness check |
| POST | `/auth/register` | Create an account (username, email, password, optional display name and time zone) |
| POST | `/auth/login` | OAuth2 password form; `username` may be the username or the email; returns a bearer token |
| GET | `/me` | Your account, including your personal streak |
| PATCH | `/me` | Change your display name or time zone |
| GET | `/users/search?q=` | Find users by username or display-name prefix (up to 20), with your relationship to each |
| GET | `/users/{username}` | Profile; streak shown for yourself and friends, friend streak for friends |
| GET | `/users/{username}/posts` | That user's posts, for yourself and friends only (cursor paging) |
| POST | `/friends/requests` | Send a friend request (accepts theirs if they already asked you) |
| GET | `/friends/requests` | Your incoming and outgoing pending requests |
| POST | `/friends/requests/{username}/accept` | Accept a request from that user |
| POST | `/friends/requests/{username}/decline` | Decline a request from that user |
| DELETE | `/friends/requests/{username}` | Cancel your request to that user |
| GET | `/friends` | Your friends, each with your friend streak |
| DELETE | `/friends/{username}` | Unfriend |
| POST | `/posts` | Post today's accomplishment (1 to 280 characters) |
| DELETE | `/posts/{post_id}` | Delete your own post |
| GET | `/feed` | Your posts and your friends', newest first (`cursor`, `limit` 1 to 50, default 20) |
| POST | `/posts/{post_id}/cheer` | Cheer a post you can see (idempotent) |
| DELETE | `/posts/{post_id}/cheer` | Remove your cheer |
| WS | `/ws` | Live feed: `auth` first, then `post.created`, `post.deleted`, `cheer.updated`; `ping` gets `pong` |

## Run locally

Needs Python 3.13 and Node 22 (the versions it is tested on), plus OpenSSL for making a secret.

**Backend** (port 8000):

```sh
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
openssl rand -hex 32          # paste the output after STRIDE_SECRET_KEY= in .env
set -a; . ./.env; set +a      # load .env into the shell
uvicorn stride_api.main:app --reload --port 8000
```

The app refuses to start without a `STRIDE_SECRET_KEY` of at least 32 characters. Other settings in
`.env`: `STRIDE_DATABASE_URL` (default `sqlite:///./stride.db`), `STRIDE_CORS_ORIGINS`
(comma-separated, default `http://localhost:3000`), `STRIDE_CORS_ORIGIN_REGEX` (optional regex for
extra allowed origins, such as a host's preview URLs) and `STRIDE_TOKEN_MINUTES` (default 60).

**Web** (port 3000), in a second terminal:

```sh
cd web
npm ci
echo "NEXT_PUBLIC_API_URL=http://localhost:8000" > .env.local   # optional: this is the default
npm run dev
```

Open http://localhost:3000.

**Demo data:** with the backend's `.env` loaded (so it uses the same database), run
`python3 scripts/seed_demo.py` from `backend/`. It adds six demo users with fake names and
`@example.com` emails, friendships, about three weeks of posts and a spread of streaks, then prints
the shared demo password. `--reset` removes only the demo users' data and seeds again. It refuses a
non-SQLite database unless `--force`.

**Online demo:** see [DEPLOY.md](DEPLOY.md) for a free setup (API on Render, web app on Vercel) with fake
demo data that resets.

## Testing

Everything in one go, stopping at the first failure, with a summary at the end:

```sh
bash scripts/check-all.sh
```

It runs the steps below. The backend tests also need `pip install pytest==9.2.0 pytest-cov==7.1.0`.
If the backend packages live outside your active Python (no venv), point `PYTHON_DEPS` at them.

| Check | Command | Current result |
|---|---|---|
| Backend tests and coverage | `cd backend && python3 -m pytest --cov=stride_api --cov-branch` | 243 passed, 99% coverage (lines and branches) |
| Backend end-to-end run | `cd backend && python3 scripts/e2e.py` | 16 steps passed |
| Web type check | `cd web && npm run typecheck` | no errors |
| Web lint | `cd web && npm run lint` | no problems |
| Web unit tests and coverage | `cd web && npm run test:coverage` | 196 passed, 99% line coverage of `src/lib` and components |
| Web production build | `cd web && npm run build` | builds |
| API types up to date | `cd web && npm run check:openapi` | up to date |

The end-to-end script starts a real uvicorn server on a free port with a throwaway SQLite file and
secret, then drives three users in different time zones through register, login, friends, posts,
cheers, streaks and the live socket over real HTTP and WebSocket connections.
`web/scripts/live-check.mjs` does a shorter live-feed run from Node against a running API.

## Security notes

What is in place:

- Passwords are hashed with Argon2. Login takes about the same time whether or not the user exists,
  and gives the same error for a wrong username or a wrong password.
- Tokens are short-lived JWTs checked for signature, type and expiry; the WebSocket takes the token
  in its first message rather than the URL and closes when the token expires.
- No secrets in the repo: the signing key comes from the environment, `.env` files and databases are
  git-ignored, and a pre-commit hook (`scripts/hooks/pre-commit`) blocks `.env` files, database
  files and common key patterns.
- CORS origins come from `STRIDE_CORS_ORIGINS`; credentials are not allowed cross-origin.
- Privacy: emails are never shown to other users; posts are visible only to the author and accepted
  friends (a pending request grants nothing); streaks are hidden from non-friends, since a streak's
  last date would show when someone last posted; posts you can't see return 404, not 403.
- The web app escapes all user text through React and only follows same-site `?next=` paths after
  login.

Known limits:

- The web app keeps the token in `localStorage`, which a cross-site scripting bug could read.
  Planned: an httpOnly cookie set through a Next.js proxy.
- The live feed broker is in-process, so live updates only reach sockets on the same server process.
- No rate limiting on login, sign-up or posting.
- No email verification or password reset.

## Roadmap

- Redis broker behind the existing `Broker` interface, so several server processes share live updates.
- React Native app with push notifications for friends' posts and streaks at risk.
- Lasting hosted data (Postgres). The free demo deploy in [DEPLOY.md](DEPLOY.md) resets its data on every restart.

## License

Not chosen yet.
