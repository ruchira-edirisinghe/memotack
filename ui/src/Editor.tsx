import { useRef, useState } from "react";
import { Check, Mic, Paperclip, Plus, Trash2, X } from "lucide-react";
import { call, fileUrl, type State, type Task } from "./bridge";
import { Recorder, useAttach } from "./Capture";
import { Choice, Confirm, Media, Player, Sheet, WhenPicker } from "./Pop";
import { STRENGTHS } from "./Start";


export function Editor({ s, task: t, close, say }: { s: State; task: Task; close: () => void; say: (m: string) => void }) {
  const set = (fields: Partial<Task>) => call("set", { kind: "task", id: t.id, fields }).catch((e) => say(e.message));
  const [title, setTitle] = useState(t.title);
  const [note, setNote] = useState(t.note ?? "");
  const [step, setStep] = useState("");
  const [voice, setVoice] = useState(false);
  const [drop, setDrop] = useState<string>();
  const typed = useRef({ title: t.title, note: t.note ?? "" });
  // Only what was really typed is saved, so closing the page never undoes an edit from the PC.
  const keep = () => {
    if (title !== typed.current.title) { typed.current.title = title; set({ title }); }
    if (note !== typed.current.note) { typed.current.note = note; set({ note }); }
  };
  const leave = () => { keep(); close(); };
  const { busy, add } = useAttach((e) => e && say(e));
  const files = s.files.filter((f) => f.task === t.id);
  const on = (k: string) => s.settings["feature_" + k] !== false;
  const quick = (h: number, d = 0) => { const x = new Date(); x.setDate(x.getDate() + d); x.setHours(h, 0, 0, 0); if (+x < Date.now()) x.setDate(x.getDate() + 1); return set({ due: +x, sorted: true, now_at: null }); };
  if (voice) return <Sheet title="Voice note" close={() => setVoice(false)}><Recorder task={t.id} finish={(e) => { if (e) say(e); setVoice(false); }} /></Sheet>;
  return (
    <Sheet title="Task" close={leave}>
      <input id="t-title" className="ttl" value={title} onChange={(e) => setTitle(e.target.value)} onBlur={keep} placeholder="Give it a name" aria-label="Name" />
      <div className="chips">{s.spaces.map((x) => <button key={x.id} className={"chip c-" + x.colour} aria-pressed={t.space === x.id} onClick={() => set({ space: x.id, sorted: true })}>{x.name}</button>)}</div>
      {files.map((f) => (
        <div className="file" key={f.id}>{!f.here ? <p>This {f.kind} is still on your other device. It arrives when they connect.</p>
          : f.kind === "photo" ? <img src={fileUrl(f)} alt={f.name || "Photo"} /> : f.kind === "video" ? <video src={fileUrl(f)} controls preload="metadata" /> : f.kind === "voice" ? <Player src={fileUrl(f)} seconds={f.seconds} /> : <p>{f.name}</p>}
          <button className="ib" aria-label="Remove attachment" onClick={() => setDrop(f.id)}><X /></button>
          {f.kind === "video" && <label className="row"><span>Keep after the task is finished</span><input id={"keep-" + f.id} type="checkbox" className="sw" checked={!!f.keep} onChange={(e) => call("set", { kind: "file", id: f.id, fields: { keep: e.target.checked } })} /></label>}</div>
      ))}
      <textarea id="t-note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} onBlur={keep} placeholder="Notes" aria-label="Notes" />
      <h3>Remind me</h3>
      <div className="chips"><button className="chip" onClick={() => set({ due: Date.now() + 36e5, sorted: true })}>In 1 hour</button><button className="chip" onClick={() => quick(19)}>Evening</button><button className="chip" onClick={() => quick(9, 1)}>Tomorrow</button>{t.due && <button className="chip" onClick={() => set({ due: null })}>No time</button>}</div>
      <WhenPicker value={t.due} pick={(due) => set({ due, sorted: true, now_at: null })} />
      {t.due && <>
        <Choice id="t-strength" label="How strongly" value={t.strength ?? s.settings.strength ?? "persistent"} options={STRENGTHS} pick={(strength) => set({ strength })} />
        {on("repeat") && <Choice id="t-repeat" label="Repeat" value={t.repeat || null} options={[[null, "Never"], ["daily", "Every day"], ["weekdays", "Weekdays"], ["weekly", "Every week"], ["monthly", "Every month"]]} pick={(repeat) => set({ repeat })} />}
      </>}
      {on("steps") && <><h3>Steps</h3>
        {t.steps?.map((x, i) => <div className="step" key={i}><button className={"tick " + (x.done ? "on" : "")} aria-label={(x.done ? "Undo " : "Finish ") + x.text} onClick={() => set({ steps: t.steps!.map((y, j) => (j === i ? { ...y, done: !y.done } : y)) })}><Check /></button><span className={x.done ? "off" : ""}>{x.text}</span><button className="ib" aria-label={"Remove " + x.text} onClick={() => set({ steps: t.steps!.filter((_, j) => j !== i) })}><X /></button></div>)}
        <form className="step" onSubmit={(e) => { e.preventDefault(); if (step.trim()) { set({ steps: [...(t.steps ?? []), { text: step.trim(), done: false }] }); setStep(""); } }}><input id="t-step" value={step} onChange={(e) => setStep(e.target.value)} placeholder="Add a small step" aria-label="New step" /><button className="ib" aria-label="Add step"><Plus /></button></form></>}
      {on("people") && <><h3>People</h3>
        <label className="row"><span>Asked by</span><input id="t-asked" defaultValue={t.asked_by} onBlur={(e) => e.target.value !== (t.asked_by ?? "") && set({ asked_by: e.target.value })} /></label>
        <label className="row"><span>Waiting on</span><input id="t-wait" defaultValue={t.waiting_on} onBlur={(e) => { const v = e.target.value.trim(); if (v !== (t.waiting_on ?? "")) set({ waiting_on: v, status: v ? "waiting" : "open", sorted: true }); }} /></label></>}
      <div className="attach" aria-busy={busy}><button onClick={() => { keep(); setVoice(true); }}><Mic />Voice</button><Media kind="both" busy={busy} add={(f) => add(f, t.id)}><Paperclip />{busy ? "Saving" : "Photo or video"}</Media></div>
      <div className="two">
        {t.status === "open" && <button onClick={() => { keep(); set({ now_at: Date.now(), sorted: true }); close(); }}>Do this now</button>}
        <button className="big" onClick={() => { keep(); t.status === "done" ? set({ status: "open", done_at: undefined }) : call("done", { id: t.id }); close(); }}>{t.status === "done" ? "Open again" : "Done"}</button>
      </div>
      {(t.snoozes ?? 0) >= 3 && t.status === "open" && <p className="hint">You have put this off {t.snoozes} times. Add one small step, pick a new day, or delete it.</p>}
      <button className="del" onClick={() => { set({ deleted: Date.now() }); say("Moved to the bin for 30 days"); close(); }}><Trash2 />Delete</button>
      {drop && <Confirm title="Remove this attachment?" text="It is deleted from all your devices." yes="Remove" close={() => setDrop(undefined)} go={() => call("set", { kind: "file", id: drop, fields: { deleted: Date.now() } })} />}
    </Sheet>
  );
}
