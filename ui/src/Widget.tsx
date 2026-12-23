import { useState } from "react";
import { Camera, Check, Clock, Maximize2, Mic, Minus, Pin, Plus, Video } from "lucide-react";
import { call, type Task } from "./bridge";
import { late, name, tintOf } from "./cards";
import { Recorder, useAttach } from "./Capture";
import { Media } from "./Pop";
import { useApp, when } from "./useApp";
import { readWhen } from "./when";

export function Widget() {
  const { s } = useApp(900);
  const [text, setText] = useState("");
  const [top, setTop] = useState(false);
  const [voice, setVoice] = useState(false);
  const [said, setSaid] = useState<{ text: string; undo?: () => unknown }>();
  const tell = (e?: string, undo?: () => unknown) => { const m = { text: e ?? "Saved to your inbox", undo }; setSaid(m); setTimeout(() => setSaid((x) => (x === m ? undefined : x)), undo ? 7000 : 4000); };
  const { busy, add } = useAttach(tell);
  if (!s) return null;
  const finish = (t: Task) => call("done", { id: t.id }).then(() => tell("Done: " + name(t, s), () => call("undone", { id: t.id })), (e) => tell(e.message));
  const open = s.tasks.filter((t) => t.status === "open");
  const [now, ...rest] = open;
  const inbox = open.filter((t) => !t.sorted).length;
  return (
    <main className="w">
      <header data-tauri-drag-region>
        <img src="./art/logo.webp" alt="" data-tauri-drag-region /><b data-tauri-drag-region>Today</b>
        <button className="ib" aria-label="Keep on top" aria-pressed={top} onClick={() => { setTop(!top); call("native.on_top", { on: !top }); }}><Pin /></button>
        <button className="ib" aria-label="Open Memotack" onClick={() => call("native.open_main")}><Maximize2 /></button>
        <button className="ib" aria-label="Hide" onClick={() => call("native.hide")}><Minus /></button>
      </header>
      <section className={"wnow c-" + (now ? tintOf(now, s) : "lilac")}>
        <b>{now ? name(now, s) : "Nothing to do"}</b>
        {now?.due && <span>{late(now) && <em>Late</em>}{when(now.due)}</span>}
        {now && <div><button onClick={() => finish(now)}><Check />Done</button><button onClick={() => call("snooze", { id: now.id, minutes: s.settings.snooze ?? 10 })}><Clock />Snooze</button></div>}
      </section>
      {voice ? <Recorder finish={(e) => { setVoice(false); tell(e); }} /> : <ul>{rest.slice(0, 20).map((t) => (
        <li key={t.id} className={"c-" + tintOf(t, s)}><button className="tick" aria-label={"Finish " + name(t, s)} onClick={() => finish(t)}><Check /></button><span>{name(t, s)}{t.due && <small className={late(t) ? "no" : ""}>{when(t.due)}</small>}</span></li>
      ))}</ul>}
      <form onSubmit={(e) => { e.preventDefault(); if (!text.trim()) return; const r = readWhen(text); call("add", { fields: { ...r, sorted: !!r.due } }); setText(""); }}>
        <input id="quick" value={text} onChange={(e) => setText(e.target.value)} placeholder="Call bank tomorrow 4pm" aria-label="New task" autoComplete="off" /><button aria-label="Add"><Plus /></button>
      </form>
      <div className="memo"><button onClick={() => setVoice(true)} disabled={voice}><Mic />Voice</button><Media kind="photo" busy={busy} add={add}><Camera />Photo</Media>{s.settings.feature_video !== false && <Media kind="video" busy={busy} add={add}><Video />Video</Media>}</div>
      {(said || inbox > 0) && <footer role="status"><span>{said?.text ?? `${inbox} in the inbox to sort`}</span>{said?.undo && <button onClick={() => { said.undo!(); setSaid(undefined); }}>Undo</button>}</footer>}
    </main>
  );
}
