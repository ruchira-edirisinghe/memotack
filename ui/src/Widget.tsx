import { useState } from "react";
import { Camera, Check, Clock, Maximize2, Mic, Minus, Pin, Plus, Video } from "lucide-react";
import { call } from "./bridge";
import { Recorder, useAttach } from "./Capture";
import { Media } from "./Pop";
import { useApp, when } from "./useApp";
import { readWhen } from "./when";

export function Widget() {
  const { s } = useApp(900);
  const [text, setText] = useState("");
  const [top, setTop] = useState(false);
  const [voice, setVoice] = useState(false);
  const [said, setSaid] = useState("");
  const tell = (e?: string) => { setSaid(e ?? "Saved to your inbox"); setTimeout(() => setSaid(""), 4000); };
  const { busy, add } = useAttach(tell);
  if (!s) return null;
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
      <section className={"wnow c-" + (s.spaces.find((x) => x.id === now?.space)?.colour ?? "lilac")}>
        <b>{now ? now.title || "Voice note" : "Nothing waiting"}</b>
        {now?.due && <span>{when(now.due)}</span>}
        {now && <div><button onClick={() => call("done", { id: now.id })}><Check />Done</button><button onClick={() => call("snooze", { id: now.id, minutes: s.settings.snooze ?? 10 })}><Clock />Snooze</button></div>}
      </section>
      {voice ? <Recorder finish={(e) => { setVoice(false); tell(e); }} /> : <ul>{rest.slice(0, 20).map((t) => (
        <li key={t.id}><button className="tick" aria-label={"Finish " + t.title} onClick={() => call("done", { id: t.id })}><Check /></button><span>{t.title || "Voice note"}{t.due && <small>{when(t.due)}</small>}</span></li>
      ))}</ul>}
      <form onSubmit={(e) => { e.preventDefault(); if (!text.trim()) return; const r = readWhen(text); call("add", { fields: { ...r, sorted: !!r.due } }); setText(""); }}>
        <input id="quick" value={text} onChange={(e) => setText(e.target.value)} placeholder="Call bank tomorrow 4pm" aria-label="New task" autoComplete="off" /><button aria-label="Add"><Plus /></button>
      </form>
      <div className="memo"><button onClick={() => setVoice(true)} disabled={voice}><Mic />Voice</button><Media kind="photo" busy={busy} add={add}><Camera />Photo</Media>{s.settings.feature_video !== false && <Media kind="video" busy={busy} add={add}><Video />Video</Media>}</div>
      {(said || inbox > 0) && <footer role="status">{said || `${inbox} in the inbox to sort`}</footer>}
    </main>
  );
}
