// Removes the PC, checks that it is locked out, then joins it again with a code through the server only.
import { phone, pc, until, sleep } from "./both.mjs";
const J = JSON.stringify, made = [];
const step = (name, ok, more = "") => console.log(ok ? "ok  " : "FAIL", name, more);
const both = (id, v) => Promise.all([phone, pc].map((d) => d(`call('local',{id:'${id}',value:${v}}).then(()=>call('server_now'))`)));
const has = (d, id) => d(`call('state').then(s=>s.tasks.some(t=>t.id===${J(id)}))`);
const add = async (d, title) => { const { id } = await d(`call('add',{fields:{title:${J(title)}}})`); made.push(id); return id; };
const join = (code) => pc(`call('server_join',{url:${J(url)},code:${J(code)}}).then(()=>'joined',e=>String(e.message??e))`);
const { server: { url } } = await phone("call('state').then(s=>({server:s.server}))");
await both("wifi", false);
try {
  const me = await pc("call('state').then(s=>s.id)");
  await phone(`call('forget',{id:${J(me)}})`);
  const secret = await add(phone, "Code check: after removal");
  await sleep(5000);
  step("removed PC gets nothing new", !(await has(pc, secret)), J(await pc("call('state').then(s=>[s.server.status,s.server.error,s.peers.length])")));
  const { code } = await phone("call('new_code')");
  const wrong = code.replace(/[A-Z2-9](?=.$)/, (c) => (c === "A" ? "B" : "A"));
  step("wrong code refused", (await join(wrong)) !== "joined");
  const { code: again } = await phone("call('new_code')");
  const t = Date.now(), r = await join(again);
  step("right code joins", r === "joined", `${r} ${((Date.now() - t) / 1000).toFixed(1)} s`);
  const [ok, s] = await until(() => has(pc, secret), 20);
  step("PC then receives everything", !!ok, `${s.toFixed(1)} s`);
  step("used code refused", (await join(again)) !== "joined");
  const back = await add(pc, "Code check: from PC");
  const [ok2, s2] = await until(() => has(phone, back), 15);
  step("and sends to the phone", !!ok2, `${s2.toFixed(1)} s`);
} finally {
  await phone("call('cancel_code')");
  for (const id of made) for (const d of [phone, pc]) if (await has(d, id)) await d(`call('set',{kind:'task',id:${J(id)},fields:{deleted:Date.now()}})`);
  await both("wifi", true);
}
process.exit();
