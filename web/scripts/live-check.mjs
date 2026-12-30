// End-to-end check of the live feed against a running API (Node 22: built-in fetch and WebSocket).
// Usage: node scripts/live-check.mjs [api-url]   (default http://localhost:8768)
// Registers users A and B, makes them friends, opens a socket as B (auth in the first message),
// posts as A, and checks that B gets post.created for that post. Exits non-zero on failure.

const API = (process.argv[2] ?? process.env.API_URL ?? "http://localhost:8768").replace(/\/+$/, "");
const WS_URL = API.replace(/^http/, "ws") + "/ws";
const tag = Date.now().toString(36).slice(-6);

async function call(method, path, { token, json, form } = {}) {
  const headers = { Accept: "application/json" };
  let body;
  if (json) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(json);
  } else if (form) {
    headers["Content-Type"] = "application/x-www-form-urlencoded";
    body = new URLSearchParams(form).toString();
  }
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(API + path, { method, headers, body });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${text}`);
  return text ? JSON.parse(text) : null;
}

async function user(name) {
  const username = `${name}${tag}`;
  const password = "live-check-password";
  await call("POST", "/auth/register", { json: { username, email: `${username}@example.com`, password, display_name: name.toUpperCase() } });
  const { access_token } = await call("POST", "/auth/login", { form: { username, password } });
  return { username, token: access_token };
}

function withTimeout(promise, ms, what) {
  return Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error(`timed out waiting for ${what}`)), ms))]);
}

const a = await user("ann");
const b = await user("ben");
await call("POST", "/friends/requests", { token: a.token, json: { username: b.username } });
await call("POST", `/friends/requests/${a.username}/accept`, { token: b.token });
console.log(`users ${a.username} and ${b.username} are friends`);

if (WS_URL.includes(b.token)) throw new Error("token must not be in the URL");
const ws = new WebSocket(WS_URL);
const inbox = [];
let notify = () => {};
ws.onmessage = (e) => {
  inbox.push(JSON.parse(e.data));
  notify();
};
const next = (match, what) =>
  withTimeout(
    new Promise((resolve) => {
      const check = () => {
        const i = inbox.findIndex(match);
        if (i >= 0) resolve(inbox.splice(i, 1)[0]);
      };
      notify = check;
      check();
    }),
    5000,
    what,
  );

await withTimeout(new Promise((resolve, reject) => ((ws.onopen = resolve), (ws.onerror = () => reject(new Error("socket error"))))), 5000, "open");
ws.send(JSON.stringify({ type: "auth", token: b.token }));
const ready = await next((m) => m.type === "ready", "ready");
console.log("B socket ready", JSON.stringify(ready));

const post = await call("POST", "/posts", { token: a.token, json: { text: `live check ${tag}` } });
const event = await next((m) => m.type === "post.created" && m.post?.id === post.id, "post.created");
console.log("B got post.created", JSON.stringify({ id: event.post.id, author: event.post.author.username, text: event.post.text }));

ws.send(JSON.stringify({ type: "ping" }));
await next((m) => m.type === "pong", "pong");
console.log("ping -> pong ok");
ws.close(1000);
console.log("LIVE CHECK PASSED");
