import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Check, ChevronDown, ChevronLeft, ChevronRight, Minus, Pause, Play, Plus, X } from "lucide-react";
import { platform } from "./bridge";
import { sameDay, time, twelve, when } from "./useApp";

/** A text field that is as tall as its text, so a long name is never cut off. */
export function Grow({ value, set, ...rest }: { value: string; set: (v: string) => void } & Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, "value" | "onChange">) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const fit = () => { const el = ref.current; if (el?.clientWidth) { el.style.height = "auto"; el.style.height = el.scrollHeight + "px"; } };
  useLayoutEffect(fit, [value]);
  // Measured again when it first appears, and when the window gets wider or narrower.
  useEffect(() => { let was = 0; const o = new ResizeObserver(() => { const w = ref.current?.clientWidth ?? 0; if (w !== was) { was = w; fit(); } }); o.observe(ref.current!); return () => o.disconnect(); }, []);
  return <textarea ref={ref} rows={1} value={value} onChange={(e) => set(e.target.value)} {...rest} />;
}

// Every pop-up is drawn here, so all of them follow the app's colours on both systems.
// Buttons in "foot" stay in reach however long the page is.
export function Sheet({ title, close, children, foot, tint }: { title: string; close: () => void; children: React.ReactNode; foot?: React.ReactNode; tint?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} className="sheet" aria-label={title} onCancel={(e) => { e.preventDefault(); e.stopPropagation(); close(); }} onClick={(e) => { e.stopPropagation(); if (e.target === ref.current) close(); }}>
      <div><header>{tint && <i className={"dot c-" + tint} />}<h2>{title}</h2><button type="button" className="ib" aria-label="Close" onClick={close}><X /></button></header>{children}</div>{foot && <footer className="two">{foot}</footer>}
    </dialog>
  );
}

export type Option = [value: any, label: string, hint?: string, colour?: string];
export function Options({ value, options, pick }: { value: any; options: Option[]; pick: (v: any) => void }) {
  return <div className="opts" role="radiogroup">{options.map(([v, label, hint, colour]) => (
    <button type="button" role="radio" aria-checked={v === value} key={label} onClick={() => pick(v)}>
      {colour && <i className={"dot c-" + colour} />}<span><b>{label}</b>{hint && <small>{hint}</small>}</span>{v === value && <Check />}
    </button>))}</div>;
}
/** A setting with a list to pick from. */
export function Choice({ id, label, value, options, pick, bare }: { id: string; label: string; value: any; options: Option[]; pick: (v: any) => void; bare?: boolean }) {
  const [open, setOpen] = useState(false);
  const now = options.find((o) => o[0] === value) ?? options[0];
  const button = <button type="button" id={id} className="pick" aria-haspopup="dialog" aria-label={`${label}: ${now[1]}`} onClick={() => setOpen(true)}>{now[3] && <i className={"dot c-" + now[3]} />}{now[1]}<ChevronDown /></button>;
  return <>{bare ? button : <div className="row"><span>{label}</span>{button}</div>}
    {open && <Sheet title={label} close={() => setOpen(false)}><Options value={now[0]} options={options} pick={(v) => { pick(v); setOpen(false); }} /></Sheet>}</>;
}

export function Confirm({ title, text, yes, go, close, calm }: { title: string; text: string; yes: string; go: () => void; close: () => void; calm?: boolean }) {
  return <Sheet title={title} close={close}><p>{text}</p><div className="two"><button type="button" onClick={close}>Cancel</button><button type="button" className={calm ? "big" : "big bad"} onClick={() => { close(); go(); }}>{yes}</button></div></Sheet>;
}

/** Day and time together. */
export function WhenPicker({ value, pick, clear }: { value?: number | null; pick: (ms: number) => void; clear?: () => void }) {
  const [open, setOpen] = useState(false);
  return <><div className="row"><span>{value ? "When" : "Another time"}</span><button type="button" id="t-due" className="pick" aria-haspopup="dialog" onClick={() => setOpen(true)}>{value ? when(value) : "Choose"}<ChevronDown /></button>{!!value && clear && <button type="button" className="ib" aria-label="Remove the reminder" onClick={clear}><X /></button>}</div>
    {open && <WhenSheet value={value} pick={pick} close={() => setOpen(false)} />}</>;
}
function WhenSheet({ value, pick, close }: { value?: number | null; pick: (ms: number) => void; close: () => void }) {
  const [d, setD] = useState(() => { if (value) return new Date(value); const x = new Date(); x.setHours(x.getHours() + 1, 0, 0, 0); return x; });
  const [month, setMonth] = useState(() => new Date(d.getFullYear(), d.getMonth(), 1));
  const first = (month.getDay() + 6) % 7;
  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const move = (n: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + n, 1));
  const at = (h: number, m: number) => { const x = new Date(d); x.setHours((h + 24) % 24, (m + 60) % 60, 0, 0); setD(x); };
  const h = d.getHours(), m = d.getMinutes();
  return <Sheet title="When?" close={close}>
    <div className="cal"><button type="button" className="ib" aria-label="Previous month" disabled={+month <= Date.now()} onClick={() => move(-1)}><ChevronLeft /></button><b aria-live="polite">{month.toLocaleDateString([], { month: "long", year: "numeric" })}</b><button type="button" className="ib" aria-label="Next month" onClick={() => move(1)}><ChevronRight /></button></div>
    <div className="days">{Array.from({ length: 7 }, (_, i) => <small key={i}>{new Date(2024, 0, 1 + i).toLocaleDateString([], { weekday: "narrow" })}</small>)}
      {Array.from({ length: days }, (_, i) => { const x = new Date(month.getFullYear(), month.getMonth(), i + 1, h, m); return <button type="button" key={i} style={i ? undefined : { gridColumnStart: first + 1 }} disabled={+x < new Date().setHours(0, 0, 0, 0)} aria-pressed={sameDay(x, d)} aria-label={x.toLocaleDateString([], { dateStyle: "full" })} className={sameDay(x, Date.now()) ? "today" : ""} onClick={() => setD(x)}>{i + 1}</button>; })}</div>
    <div className="clock">
      {([["hour", (n: number) => at(h + n, m), twelve ? String(h % 12 || 12) : String(h).padStart(2, "0")], ["minute", (n: number) => at(h, (n > 0 ? Math.floor(m / 5) + 1 : Math.ceil(m / 5) - 1) * 5), String(m).padStart(2, "0")]] as const).map(([k, go, v]) =>
        <div key={k}><button type="button" className="ib" aria-label={"Earlier " + k} onClick={() => go(-1)}><Minus /></button><b>{v}</b><button type="button" className="ib" aria-label={"Later " + k} onClick={() => go(1)}><Plus /></button></div>)}
      {twelve && <button type="button" className="half" aria-label={h < 12 ? "Morning. Change to afternoon" : "Afternoon. Change to morning"} onClick={() => at(h + (h < 12 ? 12 : -12), m)}><span aria-hidden className={h < 12 ? "on" : ""}>AM</span><span aria-hidden className={h < 12 ? "" : "on"}>PM</span></button>}</div>
    <div className="chips line">{[9, 12, 15, 18, 21].map((x) => <button type="button" className="chip" key={x} aria-pressed={h === x && m === 0} onClick={() => at(x, 0)}>{time(+new Date(2024, 0, 1, x))}</button>)}</div>
    <button type="button" className="big" disabled={+d < Date.now()} onClick={() => { pick(+d); close(); }}>{+d < Date.now() ? "This time has passed" : "Remind me " + when(+d)}</button>
  </Sheet>;
}

export function Player({ src, seconds }: { src: string; seconds?: number }) {
  const ref = useRef<HTMLAudioElement>(null);
  const [on, setOn] = useState(false);
  const [at, setAt] = useState(0);
  // A fresh recording has no length inside the file, so the measured one is used.
  const all = seconds || 1;
  const c = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s) % 60).padStart(2, "0")}`;
  return <div className="play"><audio ref={ref} src={src} preload="metadata" onPlay={() => setOn(true)} onPause={() => setOn(false)} onEnded={() => { setOn(false); setAt(0); }} onTimeUpdate={(e) => setAt(e.currentTarget.currentTime)} />
    <button type="button" aria-label={on ? "Pause" : "Play"} onClick={() => (on ? ref.current!.pause() : ref.current!.play())}>{on ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}</button>
    <input type="range" aria-label="Position" min={0} max={all} step={0.1} value={Math.min(at, all)} style={{ "--p": Math.min(100, (at / all) * 100) + "%" } as any} onChange={(e) => { ref.current!.currentTime = +e.target.value; setAt(+e.target.value); }} /><small>{c(at || all)}</small></div>;
}

/** Take a new one or choose one. A PC only chooses. */
export function Media({ kind, busy, add, children }: { kind: "photo" | "video" | "both"; busy: boolean; add: (f?: File) => void; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const pc = platform === "windows";
  const file = (id: string, accept: string, label: React.ReactNode, camera?: boolean) => <label key={id}>{label}<input id={id} type="file" accept={accept} {...(camera && { capture: "environment" })} disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) { setOpen(false); add(f); } }} /></label>;
  const all = kind === "both" ? "image/*,video/*" : kind === "photo" ? "image/*" : "video/*";
  if (pc) return file("m-" + kind, all, children);
  return <><button type="button" disabled={busy} onClick={() => setOpen(true)}>{children}</button>
    {open && <Sheet title={kind === "video" ? "Video" : kind === "photo" ? "Photo" : "Photo or video"} close={() => setOpen(false)}><div className="cap">
      {kind !== "video" && file("m-shoot", "image/*", <><img src="./art/camera.webp" alt="" />Take a photo</>, true)}
      {kind !== "photo" && file("m-film", "video/*", <><img src="./art/video.webp" alt="" />Record a video</>, true)}
      {file("m-choose", all, <><img src="./art/inbox.webp" alt="" />Choose from phone</>)}</div></Sheet>}</>;
}
