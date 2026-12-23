// Opens the main screens and pop-ups on the phone, reports anything past the screen edge, and saves pictures.
// NEWCSS=1 loads ui/src/app.css over the installed one, to check a style fix before a new build.
import { DEVICE, phone, sleep } from "./both.mjs";
import { execSync } from "node:child_process";
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
const css = process.env.NEWCSS ? readFileSync("ui/src/app.css", "utf8") : "";
const js = (body) => phone(`(()=>{const find=(t)=>[...document.querySelectorAll('button,label,summary')].filter(b=>(b.getAttribute('aria-label')??'').startsWith(t)||b.textContent.trim().startsWith(t)).filter(b=>b.getClientRects().length).pop();${body}})()`);
const press = async (t, ms = 600) => { await js(`const b=find(${JSON.stringify(t)});if(!b)throw Error('no button ${t}');b.click()`); await sleep(ms); };
const back = async () => { await js("__back()"); await sleep(350); };
mkdirSync("art/shots/phone", { recursive: true });
let n = 0, bad = 0;
const shot = async (name) => {
  const out = await js(`const w=screen.width,side=(e)=>{for(let x=e;x;x=x.parentElement)if(/auto|scroll/.test(getComputedStyle(x).overflowX)&&x!==document.documentElement&&x.scrollWidth>x.clientWidth&&!x.matches('dialog'))return 1};const o=[...document.querySelectorAll('button,h1,h2,h3,p,span,input,small,textarea,.card')].filter(e=>{const r=e.getBoundingClientRect();return r.width&&(r.right>w+1||r.left<-1)&&!side(e)}).map(e=>e.tagName+':'+(e.textContent||e.value||'').slice(0,30));return document.documentElement.scrollWidth>w||innerWidth>w+1?['page is too wide',...o]:o`);
  if (out.length) bad++;
  writeFileSync(`art/shots/phone/m${String(n++).padStart(2, "0")}-${name}.png`, execSync(`adb ${DEVICE} exec-out screencap -p`, { maxBuffer: 5e7 }));
  console.log(out.length ? "FAIL" : "ok  ", name, out.length ? JSON.stringify(out.slice(0, 5)) : "");
};
const was = await phone("call('state').then(s=>({theme:s.settings.theme??null,onboarded:s.local.onboarded??false}))");
if (css) await js(`const s=document.createElement('style');s.textContent=${JSON.stringify(css)};document.head.append(s)`);
await phone("call('local',{id:'onboarded',value:true})");
const ids = [];
const add = async (f) => ids.push((await phone(`call('add',{fields:${JSON.stringify(f)}})`)).id);
try {
  const day = 864e5, now = Date.now();
  await add({ title: "Send the banner sizes to the design team before lunch", sorted: true, space: "office", due: now + 3 * 36e5, notes: "The ones with the long bar" });
  await add({ title: "Buy milk", sorted: true, due: now + day });
  await add({ title: "Supercalifragilisticexpialidocious-and-one-very-long-unbroken-word-to-test" });
  await sleep(900); await shot("home");
  await press("Tasks"); await shot("tasks");
  await press("Inbox"); await shot("inbox");
  await press("Settings"); await shot("settings");
  for (const page of ["Backup", "Look", "Spaces", "Reminders", "Features", "About"]) { await press(page); await shot(page.toLowerCase()); await back(); }
  await press("Sync"); await shot("sync");
  await press("Add a device", 900); await shot("code"); await back();
  await press("Type a code", 700); await shot("type"); await back(); await back();
  await phone("call('setting',{id:'theme',value:'dark'})"); await sleep(500);
  await press("Home"); await shot("home-dark");
  await press("Add a task", 700); await shot("add-dark"); await back();
  await js("document.querySelector('.hit').click()"); await sleep(700); await shot("editor-dark");
  await js("document.querySelector('#t-due').click()"); await sleep(600); await shot("when-dark"); await back();
  await press("Delete").catch(() => {}); await sleep(200);
} finally {
  await phone(`call('setting',{id:'theme',value:${JSON.stringify(was.theme)}})`);
  for (const id of ids) await phone(`call('set',{kind:'task',id:'${id}',fields:{deleted:Date.now()}})`);
  await phone(`call('local',{id:'onboarded',value:${was.onboarded}})`);
}
console.log(bad ? bad + " screens to fix" : "all inside the screen");
process.exit();
