// Drives the phone app and the Windows app together; imported by the two-device tests.
import { execSync } from "node:child_process";
// The phone on USB, or the one named in PHONE.
export const DEVICE = process.env.PHONE ? "-s " + process.env.PHONE : "-d";
export const adb = (c) => execSync(`adb ${DEVICE} ${c}`, { env: { ...process.env, MSYS_NO_PATHCONV: "1" } }).toString().trim();
async function open(port, pick, call) {
  const [t] = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).filter(pick);
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((r, j) => ((ws.onopen = r), (ws.onerror = j)));
  let n = 0;
  const wait = new Map();
  ws.onmessage = (m) => { const d = JSON.parse(m.data); wait.get(d.id)?.(d); wait.delete(d.id); };
  return (expr) => new Promise((ok, no) => {
    wait.set(++n, (r) => r.result.exceptionDetails ? no(Error(r.result.exceptionDetails.exception?.description ?? "failed")) : ok(JSON.parse(r.result.result.value ?? "null")));
    ws.send(JSON.stringify({ id: n, method: "Runtime.evaluate", params: { expression: `(async()=>{${call};return JSON.stringify((await (async()=>(${expr}))())??null)})()`, awaitPromise: true, returnByValue: true, userGesture: true } }));
  });
}
adb(`forward tcp:9333 localabstract:webview_devtools_remote_${adb("shell pidof app.memotack")}`);
export const phone = await open(9333, (x) => x.type === "page", `const call=(w,a={})=>new Promise((ok,no)=>{const k=1e6+Math.floor(Math.random()*1e9),o=__reply;window.__reply=(i,v)=>{if(i!==k)return o(i,v);v&&v.error?no(Error(v.error)):ok(v)};MemotackHost.send(k,JSON.stringify({do:w,...a}))})`);
export const pc = await open(9444, (x) => x.type === "page" && x.url.includes("?main"), `const call=(w,a={})=>__TAURI__.core.invoke("call",{input:{do:w,...a}})`);
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Waits until `ask` gives something truthy; returns [answer, seconds]. */
export async function until(ask, limit = 20) {
  const from = Date.now();
  for (;;) {
    const v = await ask();
    if (v) return [v, (Date.now() - from) / 1000];
    if (Date.now() - from > limit * 1000) return [null, limit];
    await sleep(60);
  }
}
