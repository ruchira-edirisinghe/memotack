// Clicks through the screens in a browser with sample tasks: undo, sorting, colours, filing, Back.
// Usage: npm run build in ui, then node tests/ui.mjs
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
const ui = fileURLToPath(new URL("../ui/", import.meta.url));
const { chromium } = createRequire(ui + "x.js")("playwright-core");
const port = 4800 + Math.floor(Math.random() * 100);
const v = spawn("node", ["node_modules/vite/bin/vite.js", "preview", "--port", String(port), "--strictPort"], { cwd: ui });
await new Promise((k) => v.stdout.on("data", (d) => String(d).includes(port) && k()));
const b = await chromium.launch({ channel: "msedge" });
let bad = 0;
const ok = (n, x, more = "") => { if (!x) bad++; console.log((x ? "ok   " : "FAIL ") + n + (x ? "" : "  " + more)); };
const fresh = async () => {
  const p = await b.newPage({ viewport: { width: 400, height: 860 }, reducedMotion: "reduce" });
  p.setDefaultTimeout(8000);
  p.on("pageerror", (e) => ok("no page error", false, e.message));
  await p.goto(`http://localhost:${port}/`); await p.waitForSelector("nav"); await p.waitForFunction(() => !document.querySelector("#preload"));
  return p;
};
const titles = (p) => p.$$eval(".card-t b", (x) => x.map((e) => e.textContent));
const tab = (p, l) => p.click(`nav button:has-text("${l}")`);
const back = (p) => p.evaluate(() => window.__back());
const w = (p) => p.waitForTimeout(150);
const T = {
  async undo() {
    const p = await fresh(); const now = () => p.textContent(".now h2"); const was = await now();
    await p.click(".acts button"); await w(p); ok("Done moves on to the next task", (await now()) !== was);
    await p.click(".toast button"); await w(p); ok("Undo brings it back", (await now()) === was);
    await p.click(".acts button >> nth=1"); await w(p); ok("Snooze says until when", /Snoozed until/.test(await p.textContent(".toast")));
    await p.click(".toast button"); await w(p); ok("Undo of snooze", (await now()) === was, await now());
    await p.click(".card-t .tick"); await w(p); ok("Ticking off in the list offers Undo", await p.isVisible(".toast button")); await p.close();
  },
  async sort() {
    const p = await fresh(); await tab(p, "Tasks"); await p.click('text="All days"'); const seen = new Set();
    for (const by of ["Name", "Newest first", "Loudest reminder", "Space", "Time"]) {
      await p.click("#sort"); await p.click(`dialog [role=radio]:has-text("${by}")`); await w(p);
      const t = await titles(p); seen.add(t.join());
      if (by === "Name") ok("Name is A to Z", t.join() === [...t].sort((x, y) => x.localeCompare(y)).join(), t.join());
      if (by === "Time") ok("Late comes first", (await p.textContent(".part")).startsWith("Late"));
      ok(`Sort by ${by} shows all`, t.length === 7 && (await p.textContent("#sort")) === by, String(t.length));
    }
    ok("The orders differ", seen.size >= 4, String(seen.size));
    await tab(p, "Home"); await tab(p, "Tasks"); ok("The view is kept", (await p.getAttribute('.seg button:has-text("All days")', "aria-pressed")) === "true"); await p.close();
  },
  async colour() {
    const p = await fresh(); await p.click(".now .hit"); await p.click(".tints button >> nth=3"); await w(p); await back(p); await w(p);
    ok("A picked colour is on the card", (await p.getAttribute(".now", "class")).includes("c-blue"));
    await tab(p, "Tasks"); const c = await p.$$eval(".card-t", (x) => x.map((e) => e.className)); ok("Tasks look different", new Set(c).size >= 5, c.join("|"));
    const contrast = await p.$$eval(".card-t", (x) => x.map((e) => { const [R, G, B] = getComputedStyle(e).backgroundColor.match(/\d+(\.\d+)?/g).map(Number).map((n) => { n /= 255; return n <= 0.03928 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4; }); return 1.05 / (0.2126 * R + 0.7152 * G + 0.0722 * B + 0.05); }));
    ok("White text reads well on every card", Math.min(...contrast) > 5.9, contrast.join()); await p.close();
  },
  async back() {
    const p = await fresh(); await tab(p, "Settings"); await p.click('main button.row:has-text("Look")'); await w(p);
    await back(p); await w(p); ok("Back leaves a settings page", (await p.textContent("h1")) === "Settings");
    await back(p); await w(p); ok("Back goes home", await p.isVisible(".top")); ok("Back at home leaves the app", (await back(p)) === false);
    const open = async () => (await p.$$("dialog[open]")).length;
    await p.click(".now .hit"); await p.click("#t-due"); await w(p); await back(p); await w(p); ok("Back closes one pop-up at a time", (await open()) === 1, String(await open()));
    await back(p); await w(p); ok("Then the next", (await open()) === 0); await p.close();
  },
  async inbox() {
    const p = await fresh(); await tab(p, "Inbox"); const count = async () => (await p.$$("article")).length; const n = await count();
    const notes = () => p.$$eval("article b", (x) => x.map((e) => e.textContent)); const first = await notes();
    for (const by of ["Oldest first", "Name", "Type"]) { await p.click("#sort"); await p.click(`dialog [role=radio]:has-text("${by}")`); await w(p); const t = await notes(); ok(`Inbox by ${by}`, t.length === n && (by === "Type" ? t[0] === "Voice note" : by === "Name" ? t.join() === [...t].sort((x, y) => x.localeCompare(y)).join() : t.join() === [...first].reverse().join()), t.join()); }
    await p.click(".chips .chip"); await w(p); ok("Filing takes it out of the inbox", (await count()) === n - 1);
    await p.click(".toast button"); await w(p); ok("Undo of filing", (await count()) === n);
    await p.click(".who .ib"); await w(p); ok("The bin button works", (await count()) === n - 1); await p.click(".toast button"); await w(p); ok("Undo of the bin", (await count()) === n); await p.close();
  },
  async edit() {
    const p = await fresh(); await p.click(".now .hit"); await w(p);
    const first = await p.$$eval("#t-title,#t-note", (x) => x.map((e) => [e.clientHeight, e.scrollHeight])); ok("Name and details have room when a task opens", first.every(([h, all]) => h >= 44 && all - h <= 1), first.join(" | "));
    await p.fill("#t-title", "Send the very long list of banner files to the whole team before the office closes today please");
    const box = await p.$eval("#t-title", (e) => [e.scrollHeight - e.clientHeight, e.clientHeight]); ok("A long name is fully visible", box[0] <= 1 && box[1] > 80, box.join());
    await p.press("#t-title", "Enter"); await back(p); await w(p); ok("The name is saved", (await p.textContent(".now h2")).startsWith("Send the very long"));
    await p.click('[aria-label="Add a task"]'); await p.fill("#new-task", "Call mum tomorrow 6pm"); await p.click("dialog .big"); await w(p);
    await tab(p, "Tasks"); await p.click('text="All days"'); ok("A new task is in the list", (await titles(p)).some((t) => /Call mum/.test(t)), (await titles(p)).join()); await p.close();
  },
};
await Promise.all(Object.entries(T).map(([n, f]) => f().catch((e) => ok(n, false, e.message.split("\n").slice(0, 3).join(" ")))));
console.log(bad ? bad + " failed" : "all ok");
await b.close(); v.kill(); process.exit();
