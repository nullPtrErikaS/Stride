// usage: node shots.mjs <outdir>
import chromium from "@sparticuz/chromium";
import puppeteer from "puppeteer-core";
import fs from "node:fs";
const out = process.argv[2]; fs.mkdirSync(out, { recursive: true });
const WEB = "http://localhost:3780", API = "http://localhost:8780";
const login = async (u) => {
  const r = await fetch(API + "/auth/login", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: `username=${u}&password=demo-password-123` });
  return (await r.json());
};
const tok = await login("demo_maya");
const H = { Authorization: "Bearer " + tok.access_token };
const friends = (await (await fetch(API + "/friends", { headers: H })).json()).map((f) => f.user.username);
const all = ["demo_theo", "demo_priya", "demo_jonas", "demo_lena", "demo_omar"];
const stranger = all.find((u) => !friends.includes(u) && u !== "demo_maya");
const friend = friends[0];
console.log("friends", friends, "stranger", stranger);
const b = await puppeteer.launch({ executablePath: await chromium.executablePath(), args: [...chromium.args, "--no-sandbox", "--font-render-hinting=none"], headless: true });
const sizes = { phone: { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, desktop: { width: 1440, height: 900, deviceScaleFactor: 1 } };
const pages = [
  ["landing", "/", false], ["login", "/login", false], ["signup", "/signup", false],
  ["feed", "/feed", true], ["friends", "/friends", true], ["profile-self", "/u/demo_maya", true],
  ["profile-friend", `/u/${friend}`, true], ["profile-stranger", `/u/${stranger}`, true],
];
for (const [sname, vp] of Object.entries(sizes)) {
  for (const scheme of ["light", "dark"]) {
    const p = await b.newPage();
    await p.setViewport(vp);
    await p.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    const errors = [];
    p.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
    p.on("pageerror", (e) => errors.push(String(e)));
    await p.goto(WEB + "/", { waitUntil: "networkidle0" });
    for (const [name, path, authed] of pages) {
      if (scheme === "dark" && !["landing", "feed", "friends", "profile-friend"].includes(name)) continue;
      await p.evaluate((t, authed) => {
        if (authed) localStorage.setItem("stride.token", JSON.stringify({ token: t, expiresAt: Date.now() + 3600e3 }));
        else localStorage.removeItem("stride.token");
      }, tok.access_token, authed);
      await p.goto(WEB + path, { waitUntil: "networkidle0" });
      await new Promise((r) => setTimeout(r, 900));
      const file = `${out}/${sname}-${scheme}-${name}.png`;
      await p.screenshot({ path: file, fullPage: true });
      console.log(file, p.url());
    }
    if (errors.length) console.log("console errors", sname, scheme, errors.slice(0, 5));
    await p.close();
  }
}
await b.close();
