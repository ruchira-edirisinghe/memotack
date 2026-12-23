// Walks through the first-start screens on the phone, with pop-ups, in light and dark.
import { DEVICE, phone, adb, sleep } from "./both.mjs";
import { execSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
const JS = `const click=(t)=>{const b=[...document.querySelectorAll('button,label')].filter(b=>(b.getAttribute('aria-label')??'').startsWith(t)||b.textContent.trim().startsWith(t)).pop();if(!b)throw Error('no button '+t);b.click()};`;
const press = async (t, ms = 650) => { await phone(`(()=>{${JS}click(${JSON.stringify(t)})})()`); await sleep(ms); };
mkdirSync("art/shots/phone", { recursive: true });
let n = 0;
const shot = async (name) => {
  const o = await phone(`(()=>{const w=innerWidth;return {wide:document.documentElement.scrollWidth>w,out:[...document.querySelectorAll('button,h1,h2,p,span,input,small')].filter(e=>{const r=e.getBoundingClientRect();return r.width&&(r.right>w+1||r.left<-1)}).map(e=>e.textContent.slice(0,30)).slice(0,4),dark:document.documentElement.dataset.theme??document.documentElement.className}})()`);
  writeFileSync(`art/shots/phone/s${String(n++).padStart(2, "0")}-${name}.png`, execSync(`adb ${DEVICE} exec-out screencap -p`, { maxBuffer: 5e7 }));
  console.log(name, JSON.stringify(o));
};
const was = await phone("call('state').then(s=>s.settings)");
console.log("settings before", JSON.stringify(was));
try {
  await press("Set up Memotack"); await shot("you");
  await press("Continue"); await shot("look");
  await press("Dark"); await shot("look-dark");
  await press("Main colour"); await shot("colour-popup"); await press("Violet");
  await press("Continue"); await shot("spaces");
  await press("Continue"); await shot("remind");
  await press("Continue"); await shot("view");
  await press("Continue"); await shot("sync");
  await press("My server", 900); await shot("server-popup");
  await phone("(__back(),1)"); await sleep(500);
  await press("Add a device", 900); await shot("code-popup");
  await phone("(__back(),1)"); await sleep(500);
  await press("Continue"); await shot("ready");
} finally {
  for (const k of ["theme", "accent"]) await phone(`call('setting',{id:'${k}',value:${JSON.stringify(was[k] ?? null)}})`);
}
process.exit();
