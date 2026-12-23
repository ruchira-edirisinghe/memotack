import { useState } from "react";
import { Camera, ChevronLeft } from "lucide-react";
import { call, shrink, type Host, type State } from "./bridge";
import { LegalSheet } from "./Legal";
import { Choice, Options, type Option } from "./Pop";
import { Server, setWay, ShowCode, TypeCode, way, WAYS } from "./Sync";

export const THEMES: Option[] = [["system", "Same as device"], ["light", "Light"], ["dark", "Dark"]];
export const COLOURS: Option[] = ["lilac", "green", "blue", "coral"].map((c) => [c, c[0].toUpperCase() + c.slice(1), undefined, c]);
export const SPACE_COLOURS: Option[] = ["lilac", "green", "black", "blue", "coral"].map((c) => [c, c[0].toUpperCase() + c.slice(1), undefined, c]);
export const SIZES: Option[] = [[0.9, "Small"], [1, "Normal"], [1.15, "Large"], [1.3, "Largest"]];
export const STRENGTHS: Option[] = [["gentle", "Once", "One notification"], ["persistent", "Repeat until answered", "Every 10 minutes, up to an hour"], ["alarm", "Ring like an alarm", "With sound and a full screen page"]];
export const SNOOZES: Option[] = [[5, "5 minutes"], [10, "10 minutes"], [30, "30 minutes"], [60, "1 hour"]];
export const EVENINGS: Option[] = [[false, "Off"], ...[18, 19, 20, 21, 22].map((h): Option => [h, h + ":00"])];
export const PINS: Option[] = [["tasks", "Only when something is waiting", "Goes away when everything is done"], ["always", "Always", "Stays on top even with nothing to do"], [false, "Never"]];
export const pinMode = (v: any) => (v === false || v === "always" ? v : "tasks");

export async function picture(f?: File) {
  if (!f) return undefined;
  const b = await shrink(f, 256);
  return new Promise<string>((ok) => { const r = new FileReader(); r.onload = () => ok(r.result as string); r.readAsDataURL(b); });
}
export function Perm({ ok, label, go }: { ok?: boolean; label: string; go: () => void }) {
  return <div className="row"><span>{label}</span>{ok ? <b className="yes">Allowed</b> : <button type="button" className="chip" onClick={go}>Allow</button>}</div>;
}

/** First start: one question at a time, each with a working answer already chosen. */
export function Start({ s, host, refresh, say }: { s: State; host: Host; refresh: () => void; say: (m: string) => void }) {
  const phone = host.platform === "android";
  const pages = ["hello", "you", "look", "spaces", "remind", "view", "sync", "ready"] as const;
  const [i, setI] = useState(0);
  const [name, setName] = useState(s.profile?.name ?? "");
  const [open, setOpen] = useState<"type" | "show" | "server" | "privacy" | "security">();
  const page = pages[i];
  const g = (k: string, d: any) => s.settings[k] ?? d;
  const set = (id: string) => (value: any) => { call("setting", { id, value }).catch((e) => say(e.message)); };
  const me = (fields: object) => call("set", { kind: "profile", id: "me", fields });
  const next = async () => {
    if (page === "you" && name.trim() !== (s.profile?.name ?? "")) await me({ name: name.trim() });
    if (page === "ready") return call("local", { id: "onboarded", value: true });
    setI(i + 1);
    scrollTo(0, 0);
  };
  const w = way(s);
  const wants = w === "both" || w === "server";
  return <main className="setup" key={page}>
    {i > 0 && <header><button className="ib" aria-label="Back" onClick={() => setI(i - 1)}><ChevronLeft /></button><progress aria-label={`Step ${i} of ${pages.length - 1}`} max={pages.length - 1} value={i} />{page !== "ready" && <button className="chip" onClick={() => setI(pages.length - 1)}>Skip</button>}</header>}
    {page === "hello" && <><img src="./art/logo.webp" alt="" /><h1>Things get told to you. Memotack holds on to them.</h1><p>Set it up your way in about a minute. You can change everything later.</p><div className="lnks"><button onClick={() => setOpen("privacy")}>Privacy</button><button onClick={() => setOpen("security")}>Security</button></div></>}
    {page === "you" && <><h1>What should we call you?</h1>
      <label className="pic">{s.profile?.picture ? <img src={s.profile.picture} alt="Your picture" /> : <Camera />}<input id="s-pic" type="file" accept="image/*" aria-label="Choose a picture" onChange={async (e) => { const p = await picture(e.target.files?.[0]).catch(() => { say("This picture could not be read."); return undefined; }); if (p) me({ picture: p }); }} /></label>
      <form id="s-form" onSubmit={(e) => { e.preventDefault(); next(); }}><input id="s-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name (optional)" aria-label="Your name" autoComplete="given-name" /></form><p className="hint">There is no account. This stays on your devices.</p></>}
    {page === "look" && <><h1>Pick your look</h1><Options value={g("theme", "system")} options={THEMES} pick={set("theme")} />
      <div className="card"><Choice id="s-accent" label="Main colour" value={g("accent", "lilac")} options={COLOURS} pick={set("accent")} /><Choice id="s-size" label="Text size" value={g("text_size", 1)} options={SIZES} pick={set("text_size")} />
        <label className="row"><span>Less motion</span><input id="s-still" type="checkbox" className="sw" checked={g("less_motion", false)} onChange={(e) => set("less_motion")(e.target.checked)} /></label></div></>}
    {page === "spaces" && <><h1>Where do your tasks come from?</h1><p>Rename these three to fit your life.</p><div className="card">{s.spaces.map((x) => <SpaceRow key={x.id} x={x} />)}</div></>}
    {page === "remind" && <><h1>How should reminders behave?</h1><Options value={g("strength", "persistent")} options={STRENGTHS} pick={set("strength")} />
      <div className="card"><Choice id="s-snooze" label="Snooze for" value={g("snooze", 10)} options={SNOOZES} pick={set("snooze")} /><Choice id="s-evening" label="Evening check of the inbox" value={g("evening", 20)} options={EVENINGS} pick={set("evening")} /></div></>}
    {page === "view" && (phone ? <><img src="./art/bell.webp" alt="" /><h1>Keep your current task in view</h1><div className="card"><Perm ok={host.notifications} label="Show notifications" go={() => call("native.ask_notifications").then(refresh)} /><Perm ok={host.exact} label="Remind at the exact time" go={() => call("native.ask_exact").then(refresh)} /></div>
        <h2>Pinned notification</h2><Options value={pinMode(g("pin", "tasks"))} options={PINS} pick={set("pin")} /></>
      : <><img src="./art/bell.webp" alt="" /><h1>Keep your current task in view</h1><p>A small widget sits on your desktop. Press Ctrl + Alt + Space anywhere to add a task.</p><div className="card"><label className="row"><span>Start with Windows<small>So reminders work after a restart</small></span><input id="s-auto" type="checkbox" className="sw" checked={!!host.autostart} onChange={(e) => call("native.autostart", { on: e.target.checked }).then(refresh)} /></label></div></>)}
    {page === "sync" && <><h1>Do you want your tasks on other devices too?</h1><Options value={w} options={WAYS} pick={(v) => { setWay(v); if ((v === "both" || v === "server") && !s.server.url) setOpen("server"); }} />
      {w !== "none" && <div className="card">{wants && !s.server.url && <button className="row" onClick={() => setOpen("server")}>Set up my server</button>}{s.server.url && <button className="row" onClick={() => setOpen("server")}><span>My server<small>{s.server.status === "on" ? "Connected" : s.server.error || "Connecting"}</small></span></button>}
        {s.peers.map((p) => <div className="row" key={p.id}><span>{p.name}</span><b className="yes">Added</b></div>)}
        <button className="row" onClick={() => setOpen("show")}>Add a device</button><button className="row" onClick={() => setOpen("type")}>Type a code</button></div>}</>}
    {page === "ready" && <><img src="./art/check.webp" alt="" /><h1>You are ready{name.trim() ? ", " + name.trim() : ""}</h1><p>When someone asks you for something, press the plus button and write or say it. Sort it later.</p>
      {phone && <div className="card">{host.can_widget && <button className="row" onClick={() => call("native.add_widget")}><span>Add the home screen widget<small>Text, voice, photo or video in one tap. Goes on the home page you used last, if it has space.</small></span></button>}</div>}</>}
    <footer>{page === "hello" && <button className="row" onClick={() => setOpen("type")}>I already use Memotack on another device</button>}<button className="big" form={page === "you" ? "s-form" : undefined} onClick={page === "you" ? undefined : next}>{page === "hello" ? "Set up Memotack" : page === "ready" ? "Start" : "Continue"}</button></footer>
    {open === "type" && <TypeCode s={s} close={() => { setOpen(undefined); }} say={(m) => { say(m); if (page === "hello") setI(pages.indexOf("view")); }} />}
    {open === "show" && <ShowCode s={s} close={() => setOpen(undefined)} />}
    {(open === "privacy" || open === "security") && <LegalSheet name={open} close={() => setOpen(undefined)} />}
    {open === "server" && <Server s={s} close={() => { setOpen(undefined); }} say={say} />}
  </main>;
}
export function SpaceRow({ x }: { x: State["spaces"][0] }) {
  const set = (fields: object) => call("set", { kind: "space", id: x.id, fields });
  return <div className="row"><input id={"sp-" + x.id} key={x.name} defaultValue={x.name} aria-label="Space name" onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== x.name && set({ name: e.target.value.trim() })} /><Choice bare id={"spc-" + x.id} label={x.name + " colour"} value={x.colour} options={SPACE_COLOURS} pick={(colour) => set({ colour })} /></div>;
}
