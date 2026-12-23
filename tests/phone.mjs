// Runs JavaScript inside the app's page on the connected phone (debug builds only).
// Usage: node phone.mjs "<expression>"
import { execSync } from "node:child_process";
const adb = (c) => execSync("adb " + (process.env.PHONE ? "-s " + process.env.PHONE : "-d") + " " + c).toString().trim();
const pid = adb("shell pidof app.memotack");
adb(`forward tcp:9333 localabstract:webview_devtools_remote_${pid}`);
const [t] = (await (await fetch("http://127.0.0.1:9333/json")).json()).filter((x) => x.type === "page");
const ws = new WebSocket(t.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
ws.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression: `(async()=>{const call=(w,a={})=>new Promise((ok)=>{const k=1e6+Math.floor(Math.random()*1e6),o=__reply;window.__reply=(i,v)=>i===k?(window.__reply=o,ok(v)):o(i,v);MemotackHost.send(k,JSON.stringify({do:w,...a}))});const sleep=(m)=>new Promise(r=>setTimeout(r,m));const q=(s)=>document.querySelector(s);const type=(s,v)=>{const e=q(s);Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e),"value").set.call(e,v);e.dispatchEvent(new Event("input",{bubbles:true}))};const click=async(t,m=700)=>{const b=[...document.querySelectorAll("button")].filter(b=>b.getAttribute("aria-label")===t||b.textContent.trim().startsWith(t)).pop();if(!b)throw Error("no button "+t);b.click();await sleep(m)};return ${process.argv[2]}})()`, awaitPromise: true, returnByValue: true, userGesture: true } }));
const r = await new Promise((ok) => (ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id === 1) ok(d); }));
console.log(r.result.exceptionDetails ? "FAILED " + JSON.stringify(r.result.exceptionDetails.exception?.description) : JSON.stringify(r.result.result.value));
process.exit();
