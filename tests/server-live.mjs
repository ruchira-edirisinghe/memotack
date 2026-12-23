// Everything through the real server: Wi-Fi sync is off on both devices while this runs.
import { phone, pc, until, sleep } from "./both.mjs";
import { createHash, randomBytes } from "node:crypto";
const J = JSON.stringify, made = [];
const both = (id, v) => Promise.all([phone, pc].map((d) => d(`call('local',{id:'${id}',value:${v}}).then(()=>call('server_now'))`)));
const has = (d, id, f = "true") => d(`call('state').then(s=>{const t=s.tasks.find(t=>t.id===${J(id)});return !!t&&(${f})})`);
const med = (a) => a.sort((x, y) => x - y)[a.length >> 1];
const step = (name, ok, more = "") => console.log(ok ? "ok  " : "FAIL", name, more);
await both("wifi", false);
await sleep(600);
try {
  for (const [name, from, to] of [["phone to PC", phone, pc], ["PC to phone", pc, phone]]) {
    const times = [];
    for (let i = 0; i < 6; i++) {
      const { id } = await from(`call('add',{fields:{title:'Server check ${i}'}})`);
      made.push(id);
      const [ok, s] = await until(() => has(to, id), 15);
      times.push(ok ? s : 99);
    }
    step("new task, " + name, Math.max(...times) < 15, `median ${med(times).toFixed(2)} s, slowest ${Math.max(...times).toFixed(2)} s`);
  }
  const b = randomBytes(1_300_000), sha = createHash("sha256").update(b).digest("hex");
  const { id: task } = await pc(`call('add',{fields:{title:'Server check photo'}})`);
  made.push(task);
  const { token } = await pc("call('file_begin')");
  for (let i = 0; i < b.length; i += 300_000) await pc(`call('file_append',{token:${J(token)},data:'${b.subarray(i, i + 300_000).toString("base64")}'})`);
  const { id: file } = await pc(`call('file_end',{token:${J(token)},fields:{task:${J(task)},kind:'photo',mime:'image/png'}})`);
  const [f, fs] = await until(() => phone(`call('state').then(s=>{const f=s.files.find(f=>f.id===${J(file)});return f&&f.here?f.sha:null})`), 40);
  step("1.3 MB photo, PC to phone", !!f, `${fs.toFixed(1)} s, same bytes ${f === sha}`);
  // Both offline, both edit the same task, then both come back.
  await both("server", false);
  await sleep(500);
  const id = made[0];
  await phone(`call('set',{kind:'task',id:${J(id)},fields:{title:'Title from phone',notes:'old'}})`);
  await sleep(1200);
  await pc(`call('set',{kind:'task',id:${J(id)},fields:{notes:'Notes from PC'}})`);
  await sleep(2500);
  step("nothing crosses while offline", !(await has(pc, id, "t.title==='Title from phone'")));
  await both("server", true);
  const want = "t.title==='Title from phone'&&t.notes==='Notes from PC'";
  const [m, ms] = await until(async () => (await has(phone, id, want)) && (await has(pc, id, want)), 25);
  step("offline edits from both kept", !!m, `${ms.toFixed(1)} s after coming back`);
  if (!m) for (const d of [phone, pc]) console.log(J(await d(`call('state').then(s=>s.tasks.find(t=>t.id===${J(id)}))`)));
} finally {
  await both("server", true);
  for (const id of made) await phone(`call('set',{kind:'task',id:${J(id)},fields:{deleted:Date.now()}})`);
  const [gone, s] = await until(() => pc(`call('state').then(s=>!s.tasks.some(t=>${J(made)}.includes(t.id)))`), 15);
  step("removed on phone, gone on PC", !!gone, `${s.toFixed(1)} s`);
  await both("wifi", true);
}
process.exit();
