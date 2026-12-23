import { createContext, useContext, useEffect, useState } from "react";
import { Bell, Camera, ChevronLeft, ChevronRight, HardDriveDownload, Info, LayoutGrid, Palette, RefreshCw, Tag, Trash2 } from "lucide-react";
import { call, type Host, type State, type Task } from "./bridge";
import { tintOf, type Say } from "./cards";
import { About } from "./Legal";
import { Choice, Confirm, Options, Sheet, type Option } from "./Pop";
import { COLOURS, EVENINGS, Perm, picture, PINS, pinMode, SIZES, SNOOZES, SpaceRow, STRENGTHS, THEMES } from "./Start";
import { Sync, way, WAYS } from "./Sync";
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

type P = { s: State; host: Host; refresh: () => void; say: Say; part?: string; go: (part?: string) => void };
export function Settings({ s, host, refresh, say, part, go }: P) {
  const [open, setOpen] = useState<"backup" | "restore" | "bin" | "log" | "again">();
  const g = (k: string, d: any) => s.settings[k] ?? d;
  const set = (id: string, value: any) => call("setting", { id, value }).catch((e) => say(e.message));
  const me = (fields: object) => call("set", { kind: "profile", id: "me", fields });
  const phone = host.platform === "android";
  const label = (o: Option[], v: any) => (o.find((x) => x[0] === v) ?? o[0])[1];
  const off = [host.notifications, host.exact, host.fullscreen, host.battery].filter((x) => x === false).length;
  const link = (text: string, small: string, to: () => void) => <button className="row" onClick={to}><span>{text}<small>{small}</small></span><ChevronRight /></button>;

  // Each page: its name, its icon and colour, the one line that says how it is set now, and what is on it.
  const PAGES: Record<string, [string, typeof Bell, string, string, () => React.ReactNode, boolean?]> = {
    sync: ["Sync", RefreshCw, "blue", label(WAYS, way(s)) + (s.peers.length ? `, ${s.peers.length} other ${s.peers.length === 1 ? "device" : "devices"}` : ", no other device yet"), () => <Sync s={s} say={say} />, s.server.status === "error"],
    backup: ["Backup", HardDriveDownload, "green", host.last_backup ? "Last one " + when(host.last_backup) : "No backup yet", () => <section>
      <div className="bk"><img src="./art/backup.webp" alt="" /><p>{host.last_backup ? "Last backup " + when(host.last_backup) : "No backup yet. If you lose every device, your tasks are gone."}{host.folder && <small>{host.folder}</small>}</p></div>
      <button className="big" onClick={() => setOpen("backup")}>{host.has_password ? "Back up now" : "Set up backup"}</button>
      {link("Restore from a backup", "Add missing tasks, or go back to how it was", () => setOpen("restore"))}</section>, !host.last_backup],
    look: ["Look", Palette, "lilac", `${label(THEMES, g("theme", "system"))}, ${label(COLOURS, g("accent", "lilac")).toLowerCase()}`, () => <section>
      <Pick k="theme" d="system" label="Theme" o={THEMES} /><Pick k="accent" d="lilac" label="Main colour" o={COLOURS} /><Pick k="text_size" d={1} label="Text size" o={SIZES} /><Sw k="less_motion" d={false} label="Less motion" /></section>],
    spaces: ["Spaces", Tag, "teal", s.spaces.map((x) => x.name).join(", "), () => <><p className="lead">Where your tasks come from. Tap a name to change it.</p><section>{s.spaces.map((x) => <SpaceRow key={x.id} x={x} />)}</section></>],
    remind: ["Reminders", Bell, "coral", phone && off ? `${off} ${off === 1 ? "permission is" : "permissions are"} missing` : label(STRENGTHS, g("strength", "persistent")), () => <>
      {phone && <section><h2>Allowed on this phone</h2><Perm ok={host.notifications} label="Notifications" go={() => call("native.ask_notifications").then(refresh)} /><Perm ok={host.exact} label="Exact times" go={() => call("native.ask_exact")} /><Perm ok={host.fullscreen} label="Full-screen alarms" go={() => call("native.ask_fullscreen")} /><Perm ok={host.battery} label="Run without battery limits" go={() => call("native.ask_battery")} /></section>}
      <section><h2>How reminders behave</h2><Pick k="strength" d="persistent" label="Reminds you" o={STRENGTHS} /><Pick k="snooze" d={10} label="Snooze for" o={SNOOZES} /><Pick k="evening" d={20} label="Evening check of the inbox" o={EVENINGS} />
        {!phone && <label className="row"><span>Start with Windows<small>So reminders work after a restart</small></span><input id="set-auto" type="checkbox" className="sw" checked={!!host.autostart} onChange={(e) => call("native.autostart", { on: e.target.checked }).then(refresh)} /></label>}</section>
      {phone && <section><h2>Always in view</h2><Choice id="set-pin" label="Pinned notification" value={pinMode(g("pin", "tasks"))} options={PINS} pick={(v) => set("pin", v)} />
        <label className="row"><span>Live sync<small>Stay connected in the background while something is waiting</small></span><input id="set-live" type="checkbox" className="sw" checked={!!host.live} onChange={(e) => call("native.live", { on: e.target.checked }).then(refresh)} /></label>
        <Sw k="hide_locked" d={false} label="Hide task names on the lock screen" />
        {host.can_widget && link("Add the home screen widget", "Goes on the home page you used last, if it has space", () => call("native.add_widget"))}
        {link("Pinned notification log", "For finding out why it went away", () => setOpen("log"))}</section>}</>, phone && off > 0],
    parts: ["Features", LayoutGrid, "rose", "Turn off what you do not use", () => <><p className="lead">Turned off parts are hidden. Nothing you wrote is lost.</p><section><Sw k="feature_steps" label="Steps inside a task" /><Sw k="feature_repeat" label="Repeating tasks" /><Sw k="feature_people" label="Asked by and waiting on" /><Sw k="feature_video" label="Video notes" /></section></>],
    about: ["About", Info, "amber", "Made by Ruchira Edirisinghe", () => <><About /><section>{link("Run the setup again", "Your tasks and settings stay", () => setOpen("again"))}</section></>],
    you: ["You", Camera, "lilac", "", () => <><p className="lead">There is no account. This stays on your devices.</p><section className="me"><label className="pic">{s.profile?.picture ? <img src={s.profile.picture} alt="Your picture" /> : <Camera />}<input id="set-pic" type="file" accept="image/*" aria-label="Change picture" onChange={async (e) => { const p = await picture(e.target.files?.[0]).catch(() => { say("This picture could not be read."); return undefined; }); if (p) me({ picture: p }); }} /></label>
      <label className="field"><span>Your name</span><input id="set-name" key={s.profile?.name} defaultValue={s.profile?.name} placeholder="Your name" autoComplete="given-name" onBlur={(e) => e.target.value.trim() !== (s.profile?.name ?? "") && me({ name: e.target.value.trim() })} /></label></section></>],
  };
  const row = (k: string) => { const [title, I, c, now, , alert] = PAGES[k]; return <button className="row" key={k} onClick={() => go(k)}><i className={"tile c-" + c}><I /></i><span>{title}<small className={alert ? "no" : ""}>{now}</small></span><ChevronRight /></button>; };
  const page = part ? PAGES[part] : undefined;
  return (
    <Values.Provider value={{ g, set }}>
      <header className="bar">{page && <button className="ib" aria-label="Back to Settings" onClick={() => go()}><ChevronLeft /></button>}<h1>{page ? page[0] : "Settings"}</h1></header>
      {page ? page[4]() : <>
        <section><button className="row you" onClick={() => go("you")}>{s.profile?.picture ? <img className="av" src={s.profile.picture} alt="" /> : <span className="av" aria-hidden>{(s.profile?.name || "M")[0].toUpperCase()}</span>}<span><b>{s.profile?.name || "Add your name"}</b><small>Name and picture</small></span><ChevronRight /></button></section>
        <section>{["sync", "backup"].map(row)}</section>
        <section>{["look", "spaces", "remind", "parts"].map(row)}</section>
        <section><button className="row" onClick={() => setOpen("bin")}><i className="tile c-black"><Trash2 /></i><span>Bin<small>Deleted tasks stay for 30 days</small></span><ChevronRight /></button>{row("about")}</section></>}
      {open === "backup" && <Backup host={host} close={() => { setOpen(undefined); refresh(); }} say={say} />}
      {open === "restore" && <RestoreSheet close={() => setOpen(undefined)} say={say} />}
      {open === "bin" && <Bin s={s} close={() => setOpen(undefined)} />}
      {open === "log" && <TestLog close={() => setOpen(undefined)} />}
      {open === "again" && <Confirm title="Run the setup again?" text="You answer the first questions once more. Your tasks and settings stay as they are." yes="Run it" calm close={() => setOpen(undefined)} go={() => call("local", { id: "onboarded", value: false })} />}
    </Values.Provider>
  );
}
function Backup({ host, close, say }: { host: Host; close: () => void; say: Say }) {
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
function Bin({ s, close }: { s: State; close: () => void }) {
  const [list, setList] = useState<Task[]>();
  const load = () => call<Task[]>("bin").then((x) => setList(x.filter((t) => t.deleted! > Date.now() - 30 * 864e5)));
  useEffect(() => { load(); }, []);
  return <Sheet title="Bin" close={close}>{!!list?.length && <p className="hint">Tasks stay here for 30 days, then they are gone for good.</p>}{list?.map((t) => <div className="row" key={t.id}><i className={"dot c-" + tintOf(t, s)} /><span>{t.title || "Note without a name"}<small>Deleted {when(t.deleted!)}</small></span><button className="chip" onClick={() => call("set", { kind: "task", id: t.id, fields: { deleted: null } }).then(load)}>Put back</button></div>)}{list?.length === 0 && <div className="empty"><img src="./art/check.webp" alt="" /><h2>The bin is empty</h2></div>}</Sheet>;
}
function TestLog({ close }: { close: () => void }) {
  const [lines, setLines] = useState<string[]>([]);
  useEffect(() => { call("native.log").then((r) => setLines(r.lines)); }, []);
  return <Sheet title="Pin test log" close={close}><ol className="log">{lines.map((l, i) => <li key={i}>{l}</li>)}</ol></Sheet>;
}
