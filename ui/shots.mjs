import { chromium } from "playwright-core";
const b = await chromium.launch({ channel: "msedge" });
const out = "../art/shots/"; const errs = [];
const page = async (q, o = {}) => { const p = await (await b.newContext({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 1, ...o })).newPage(); p.on("console", (m) => m.type() === "error" && errs.push(m.text())); p.on("response", (r) => r.status() >= 400 && errs.push(r.status() + " " + r.url())); p.on("pageerror", (e) => errs.push(String(e))); await p.goto("http://localhost:4187/" + q, { waitUntil: q.includes("dark=") ? "commit" : "load" }); return p; };
const go = async (n, f, q = "", o) => { const p = await page(q, o); if (!n.endsWith("preload")) await p.waitForSelector("#preload", { state: "detached" }); await f?.(p); await p.waitForTimeout(n.endsWith("preload") ? 350 : 500); await p.screenshot({ path: out + n + ".png" }); const w = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); if (w > 0) errs.push(n + " scrolls sideways " + w); await p.close(); };
await Promise.all([
  go("preload", (p) => p.waitForTimeout(300)), go("home"),
  go("day", (p) => p.click("nav [aria-label=Tasks]")), go("settings", (p) => p.click("nav [aria-label=Settings]")),
  go("capture", async (p) => { await p.click(".fab"); await p.fill("#new-task", "Call the bank tomorrow 4pm"); }),
  go("editor", (p) => p.click(".now .hit", { position: { x: 60, y: 40 } })),
  go("dark", null, "", { colorScheme: "dark", viewport: { width: 393, height: 852 } }), go("inbox", (p) => p.click("nav [aria-label=Inbox]")),
  ...["day", "editor", "capture", "settings", "preload", "widget"].map((n) => go("dark-" + n, async (p) => {
    if (n === "day" || n === "settings") await p.click(`nav [aria-label=${n === "day" ? "Tasks" : "Settings"}]`);
    if (n === "editor") await p.click(".now .hit", { position: { x: 60, y: 40 } });
    if (n === "capture") await p.click(".fab");
  }, n === "widget" ? "?widget" : n === "preload" ? "?dark=1" : "", { colorScheme: n === "preload" ? "light" : "dark", viewport: n === "widget" ? { width: 330, height: 460 } : { width: 393, height: 852 } })),
  // One tap switches, whichever mode the device is in.
  go("switched", async (p) => { await p.click("[aria-label='Switch to dark mode']"); await p.waitForFunction(() => getComputedStyle(document.documentElement).backgroundColor === "rgb(19, 19, 22)", null, { timeout: 3000 }); await p.click("[aria-label='Switch to light mode']"); await p.waitForFunction(() => getComputedStyle(document.documentElement).backgroundColor === "rgb(244, 243, 247)", null, { timeout: 3000 }); }, "", { colorScheme: "light", viewport: { width: 393, height: 852 } }),
  go("widget", null, "?widget", { viewport: { width: 330, height: 460 } }),
]);
// Setup from start to end, then each pop-up.
const D = { colorScheme: "dark", viewport: { width: 393, height: 852 } }, L = { ...D, colorScheme: "light" };
const upto = (n) => async (p) => { for (let i = 0; i < n; i++) await p.click(".setup footer .big"); };
await Promise.all([
  ...["hello", "you", "look", "spaces", "remind", "view", "sync", "ready"].map((n, i) => go("setup-" + n, async (p) => { if (i > 1) { await upto(1)(p); await p.fill("#s-name", "Sam"); await upto(i - 1)(p); } else await upto(i)(p); }, "?new", i % 2 ? D : L)),
  go("setup-finish", async (p) => { await upto(8)(p); await p.waitForSelector("nav"); }, "?new", L),
]);
await Promise.all([
  go("pop-when", async (p) => { await p.click(".now .hit", { position: { x: 60, y: 40 } }); await p.click("#t-due"); await p.click(".days button:text-is('28')"); await p.click(".clock [aria-label='Later minute']"); }, "", L),
  go("pop-choice", async (p) => { await p.click(".now .hit", { position: { x: 60, y: 40 } }); await p.click("#t-strength"); }, "", D),
  go("pop-guide", async (p) => { await p.click("nav [aria-label=Settings]"); await p.click("text=Set up my own free server"); await p.fill("#srv-token", "bad key bad key bad key"); await p.click("text=Create my server"); }, "", L),
  go("pop-server", async (p) => { await p.click("nav [aria-label=Settings]"); await p.click("text=Set up my own free server"); await p.fill("#srv-token", "good key good key good key"); await p.click("text=Create my server"); await p.waitForSelector("#srv-on"); }, "", D),
  go("pop-code", async (p) => { await p.click("nav [aria-label=Settings]"); await p.click("text=Add a device"); }, "", D),
  go("pop-type", async (p) => { await p.click("nav [aria-label=Settings]"); await p.click("text=Type a code"); await p.click("text=Through my server"); }, "", L),
  ...["Privacy", "Security", "Licence", "Open source parts"].map((t, i) => go("legal-" + i, async (p) => { await p.click("nav [aria-label=Settings]"); await p.click(`button.row:has-text("${t}")`); await p.waitForFunction(() => document.querySelector(".doc")?.textContent.length > 900); if (await p.evaluate(() => document.querySelector("dialog").scrollWidth > innerWidth)) errs.push(t + " is too wide"); }, "", i % 2 ? D : L)),
  go("legal-setup", async (p) => { await p.click("text=Security"); await p.waitForSelector("dialog .doc"); }, "?new", D),
  go("pop-remove", async (p) => { await p.click("nav [aria-label=Settings]"); await p.click("text=Remove"); }, "", D),
  go("pop-back", async (p) => { await p.click(".now .hit", { position: { x: 60, y: 40 } }); await p.click("#t-due"); const n = () => p.evaluate(() => { const r = window.__back(); return r; }); await n(); await p.waitForTimeout(100); const one = await p.locator("dialog[open]").count(); await n(); await p.waitForTimeout(100); const none = await p.locator("dialog[open]").count(); if (one !== 1 || none !== 0 || (await n()) !== false) errs.push("Back button closes in the wrong order " + one + none); }),
  go("settings2", async (p) => { await p.click("nav [aria-label=Settings]"); }, "", { ...L, viewport: { width: 393, height: 2300 } }),
]);
console.log(errs.length ? errs : "no errors"); await b.close();
