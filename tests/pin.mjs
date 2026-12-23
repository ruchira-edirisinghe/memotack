// The pinned notification: shown only when something is pending, always, or never.
import { phone, adb, until, sleep } from "./both.mjs";
const pinned = () => /NotificationRecord\([^)]*pkg=app\.memotack/.test(adb('shell "dumpsys notification --noredact | grep NotificationRecord"')) && /isForeground=true/.test(adb('shell "dumpsys activity services app.memotack | grep -i isForeground || true"'));
const text = () => adb('shell "dumpsys notification --noredact | grep -A40 pkg=app.memotack | grep -E \'android.title=|android.text=|flags=\' | head -4"').replace(/\s+/g, " ");
const is = async (name, want) => { const [ok, s] = await until(async () => pinned() === want, 8); if (ok && !want) await sleep(600); console.log(ok && pinned() === want ? "ok  " : "FAIL", name, s.toFixed(1) + " s", want && ok ? text() : ""); };
const pin = (v) => phone(`call('setting',{id:'pin',value:${v}})`);
const was = await phone("call('state').then(s=>s.settings.pin??null)");
console.log("setting before:", was);
let id;
try {
  await pin(null); await is("nothing pending: no notification", false);
  ({ id } = await phone("call('add',{fields:{title:'Pin check'}})")); await is("one pending: shown", true);
  await pin(false); await is("never: hidden with one pending", false);
  await pin(null); await is("back to pending only: shown", true);
  await phone(`call('done',{id:'${id}'})`); await is("ticked off: gone", false);
  await pin('"always"'); await is("always: shown with nothing pending", true);
} finally {
  await pin(JSON.stringify(was));
  if (id) await phone(`call('set',{kind:'task',id:'${id}',fields:{deleted:Date.now()}})`);
}
await is("back to the setting before", false);
process.exit();
