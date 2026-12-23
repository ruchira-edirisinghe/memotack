// Draws the picture Android shows before the widget is added.
import { chromium } from "playwright-core";
import { readFileSync } from "node:fs";
const R = "../android/app/src/main/res/drawable-nodpi/", img = (n) => "data:image/webp;base64," + readFileSync(R + `w_${n}.webp`).toString("base64");
const b = await chromium.launch({ channel: "msedge" }), p = await b.newPage({ viewport: { width: 336, height: 180 }, deviceScaleFactor: 2 });
await p.setContent(`<style>*{box-sizing:border-box}body{margin:0;font:13px "Segoe UI",sans-serif;color:#1a1a1d}#g{height:180px;background:#f4f3f7;border-radius:28px;padding:10px;display:grid;grid-template-rows:1fr auto;gap:8px}#n{background:#c084fc;border-radius:22px;padding:0 8px 0 16px;display:flex;align-items:center;justify-content:space-between;color:#1f0b36}b{font-size:16px;display:block}i{font-style:normal;background:#fff;color:#1a1a1d;border-radius:20px;padding:0 16px;line-height:40px;font-weight:700}#r{display:grid;grid-template-columns:repeat(4,1fr);gap:8px}#r div{background:#fff;border-radius:20px;display:grid;justify-items:center;padding:6px 0 7px;font-weight:600}img{width:38px;height:38px}</style>
<div id=g><div id=n><span><b>Send the invoice</b>Today, 16:00</span><i>Done</i></div><div id=r>${[["note", "Text"], ["mic", "Voice"], ["camera", "Photo"], ["video", "Video"]].map(([i, t]) => `<div><img src="${img(i)}">${t}</div>`).join("")}</div></div>`);
await p.waitForTimeout(200);
await p.locator("#g").screenshot({ path: R + "w_preview.png", omitBackground: true });
await b.close();
