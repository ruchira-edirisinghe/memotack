import { About } from "./Legal";
import { createContext, useContext, useEffect, useState } from "react";
import { Camera } from "lucide-react";
import { call, type Host, type State, type Task } from "./bridge";
import { COLOURS, EVENINGS, Perm, picture, PINS, pinMode, SIZES, SNOOZES, SpaceRow, STRENGTHS, THEMES } from "./Start";
import { Sync } from "./Sync";
import { Choice, Options, Sheet, type Option } from "./Pop";
import { when } from "./useApp";

const Values = createContext<{ g: (k: string, d: any) => any; set: (k: string, v: any) => void }>(null!);
function Pick({ k, d, label, o }: { k: string; d: any; label: string; o: Option[] }) {
  const { g, set } = useContext(Values);
  return <Choice id={"set-" + k} label={label} value={g(k, d)} options={o} pick={(v) => set(k, v)} />;
}
function Sw({ k, d = true, label }: { k: string; d?: boolean; label: string }) {
  const { g, set } = useContext(Values);
  return <label className="row"><span>{label}</span><input id={"set-" + k} type="checkbox" className="sw" checked={g(k, d)} onChange={(e) => set(k, e.target.checked)} /></label>;
}

type P = { s: State; host: Host; refresh: () => void; say: (m: string) => void };
export function Settings({ s, host, refresh, say }: P) {
  const [open, setOpen] = useState<"backup" | "restore" | "bin" | "log">();
  const g = (k: string, d: any) => s.settings[k] ?? d;
  const set = (id: string, value: any) => call("setting", { id, value }).catch((e) => say(e.message));
  const me = (fields: object) => call("set", { kind: "profile", id: "me", fields });
  const phone = host.platform === "android";
  return (
    <Values.Provider value={{ g, set }}>
      <h1 className="title">Settings</h1>
      <section className="me"><label className="pic">{s.profile?.picture ? <img src={s.profile.picture} alt="Your picture" /> : <Camera />}<input id="set-pic" type="file" accept="image/*" aria-label="Change picture" onChange={async (e) => { const p = await picture(e.target.files?.[0]).catch(() => { say("This picture could not be read."); return undefined; }); if (p) me({ picture: p }); }} /></label>
        <input id="set-name" key={s.profile?.name} defaultValue={s.profile?.name} placeholder="Your name" aria-label="Your name" onBlur={(e) => e.target.value !== (s.profile?.name ?? "") && me({ name: e.target.value.trim() })} /></section>

      <Sync s={s} say={say} />

      <section><h2>Look</h2>
        <Pick k="theme" d="system" label="Theme" o={THEMES} />
        <Pick k="accent" d="lilac" label="Main colour" o={COLOURS} />
        <Pick k="text_size" d={1} label="Text size" o={SIZES} />
        <Sw k="less_motion" d={false} label="Less motion" /></section>

      <section><h2>Spaces</h2>{s.spaces.map((x) => <SpaceRow key={x.id} x={x} />)}</section>

      <section><h2>Reminders</h2>
        {phone && <><Perm ok={host.notifications} label="Notifications" go={() => call("native.ask_notifications").then(refresh)} /><Perm ok={host.exact} label="Exact times" go={() => call("native.ask_exact")} /><Perm ok={host.fullscreen} label="Full-screen alarms" go={() => call("native.ask_fullscreen")} /><Perm ok={host.battery} label="Run without battery limits" go={() => call("native.ask_battery")} />
          <Choice id="set-pin" label="Pinned notification" value={pinMode(g("pin", "tasks"))} options={PINS} pick={(v) => set("pin", v)} />
          <label className="row"><span>Live sync<small>Stay connected in the background while something is waiting</small></span><input id="set-live" type="checkbox" className="sw" checked={!!host.live} onChange={(e) => call("native.live", { on: e.target.checked }).then(refresh)} /></label>
          {host.can_widget && <button className="row" onClick={() => call("native.add_widget")}><span>Add the home screen widget<small>Goes on the home page you used last, if it has space</small></span></button>}<Sw k="hide_locked" d={false} label="Hide task names on the lock screen" /></>}
        {!phone && <label className="row"><span>Start with Windows</span><input id="set-auto" type="checkbox" className="sw" checked={!!host.autostart} onChange={(e) => call("native.autostart", { on: e.target.checked }).then(refresh)} /></label>}
        <Pick k="strength" d="persistent" label="Usual strength" o={STRENGTHS} />
        <Pick k="snooze" d={10} label="Snooze for" o={SNOOZES} />
        <Pick k="evening" d={20} label="Evening check of the inbox" o={EVENINGS} /></section>

      <section><h2>Features</h2><Sw k="feature_steps" label="Steps" /><Sw k="feature_repeat" label="Repeating tasks" /><Sw k="feature_people" label="Asked by and waiting on" /><Sw k="feature_video" label="Video notes" /></section>

      <section><h2>Backup</h2><div className="bk"><img src="./art/backup.webp" alt="" /><p>{host.last_backup ? "Last backup " + when(host.last_backup) : "No backup yet. If you lose every device, your tasks are gone."}{host.folder && <small>{host.folder}</small>}</p></div>
        <button className="big" onClick={() => setOpen("backup")}>{host.has_password ? "Back up now" : "Set up backup"}</button>
        <button className="row" onClick={() => setOpen("restore")}>Restore from a backup</button><button className="row" onClick={() => setOpen("bin")}>Bin</button><button className="row" onClick={() => call("local", { id: "onboarded", value: false })}>Run the setup again</button>{phone && <button className="row" onClick={() => setOpen("log")}>Pin test log</button>}</section>

      <About />
      {open === "backup" && <Backup host={host} close={() => { setOpen(undefined); refresh(); }} say={say} />}
      {open === "restore" && <RestoreSheet close={() => setOpen(undefined)} say={say} />}
      {open === "bin" && <Bin close={() => setOpen(undefined)} />}
      {open === "log" && <TestLog close={() => setOpen(undefined)} />}
    </Values.Provider>
  );
}
function Backup({ host, close, say }: { host: Host; close: () => void; say: (m: string) => void }) {
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  const run = async (what: string, args: object = {}) => { setBusy(true); try { const r = await call(what, args); if (r?.saved) { say("Backup saved"); close(); } else close(); } catch (e: any) { say("Backup failed: " + e.message); } setBusy(false); };
  return <Sheet title="Backup" close={close}>
    {!host.has_password ? <form onSubmit={(e) => { e.preventDefault(); run("native.backup_setup", { password: pw }); }}><p>Choose a password, then a folder. Memotack saves an encrypted copy there by itself.</p><input id="bk-pw" type="text" value={pw} onChange={(e) => setPw(e.target.value)} placeholder="Backup password" aria-label="Backup password" autoComplete="off" autoCapitalize="none" /><p className="hint">Write it down. Without it, nobody can open the backup.</p><button className="big" disabled={busy || pw.length < 6}>Choose folder</button></form>
      : <><button className="big" disabled={busy} onClick={() => run("native.backup_now")}>{busy ? "Saving" : "Save to my backup folder"}</button><button className="row" disabled={busy} onClick={() => run("native.backup_copy")}>Save a copy somewhere else</button><button className="row" disabled={busy} onClick={() => run("native.backup_forget")}>Turn off backup and forget the password</button></>}
  </Sheet>;
}
function RestoreSheet({ close, say }: { close: () => void; say: (m: string) => void }) {
  const [pw, setPw] = useState("");
  const [replace, setReplace] = useState(false);
  const [busy, setBusy] = useState(false);
  return <Sheet title="Restore" close={close}><form onSubmit={async (e) => { e.preventDefault(); setBusy(true); try { const r = await call("native.restore", { password: pw, replace }); if (r?.tasks != null) { say(`Restored a backup with ${r.tasks} tasks`); close(); } } catch (x: any) { say(x.message); } setBusy(false); }}>
    <input id="rs-pw" type="text" value={pw} onChange={(e) => setPw(e.target.value)} placeholder="Backup password" aria-label="Backup password" autoComplete="off" autoCapitalize="none" />
    <Options value={replace} pick={setReplace} options={[[false, "Add missing items", "Keeps everything you have now."], [true, "Replace everything", "Goes back to the backup on all your devices. Newer tasks go to the bin."]]} />
    <button className="big" disabled={busy || !pw}>{busy ? "Restoring" : "Choose backup file"}</button></form></Sheet>;
}
function Bin({ close }: { close: () => void }) {
  const [list, setList] = useState<Task[]>();
  const load = () => call<Task[]>("bin").then((x) => setList(x.filter((t) => t.deleted! > Date.now() - 30 * 864e5)));
  useEffect(() => { load(); }, []);
  return <Sheet title="Bin" close={close}><p className="hint">Items stay here for 30 days.</p>{list?.map((t) => <div className="row" key={t.id}><span>{t.title || "Note"}</span><button className="chip" onClick={() => call("set", { kind: "task", id: t.id, fields: { deleted: null } }).then(load)}>Put back</button></div>)}{list?.length === 0 && <p>The bin is empty.</p>}</Sheet>;
}
function TestLog({ close }: { close: () => void }) {
  const [lines, setLines] = useState<string[]>([]);
  useEffect(() => { call("native.log").then((r) => setLines(r.lines)); }, []);
  return <Sheet title="Pin test log" close={close}><ol className="log">{lines.map((l, i) => <li key={i}>{l}</li>)}</ol></Sheet>;
}
