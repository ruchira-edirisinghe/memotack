import { useRef, useState } from "react";
import { Check, Mic, Paperclip, Pin, Plus, RotateCcw, Trash2, X } from "lucide-react";
import { call, fileUrl, type State, type Task } from "./bridge";
import { TINTS, tintOf, type Acts, type Say } from "./cards";
import { Recorder, useAttach } from "./Capture";
import { Choice, Confirm, Grow, Media, Player, Sheet, WhenPicker } from "./Pop";
import { STRENGTHS } from "./Start";

export function Editor({ s, task: t, act, close, say }: { s: State; task: Task; act: Acts; close: () => void; say: Say }) {
  const set = (fields: Partial<Task>) => act.put(t.id, fields);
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
  const done = t.status === "done", tint = tintOf(t, s);
  const at = (h: number, d = 0) => { const x = new Date(); x.setDate(x.getDate() + d); x.setHours(h, 0, 0, 0); if (+x < Date.now()) x.setDate(x.getDate() + 1); return +x; };
  const quick: [string, number][] = [["In 1 hour", 0], [new Date().getHours() < 19 ? "This evening" : "Tomorrow evening", at(19)], ["Tomorrow morning", at(9, 1)]];
  if (voice) return <Sheet title="Voice note" close={() => setVoice(false)}><Recorder task={t.id} finish={(e) => { if (e) say(e); setVoice(false); }} /></Sheet>;
  return (
    <Sheet title={done ? "Finished task" : "Task"} tint={tint} close={leave} foot={done
      ? <button className="big" onClick={() => { keep(); act.reopen(t); close(); }}><RotateCcw />Open again</button>
      : <>{t.status === "open" && !t.now_at && <button onClick={() => { keep(); set({ now_at: Date.now(), sorted: true }); say("This is your task for now"); close(); }}><Pin />Do this now</button>}<button className="big" onClick={() => { keep(); act.finish(t); close(); }}><Check />Done</button></>}>
      <Grow id="t-title" className="ttl" value={title} set={(v) => setTitle(v.replace(/\s*\n\s*/g, " "))} onBlur={keep} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); } }} placeholder="Give it a name" aria-label="Name" />
      <Grow id="t-note" rows={2} value={note} set={setNote} onBlur={keep} placeholder="Add details" aria-label="Details" />
      {files.map((f) => (
        <div className="file" key={f.id}>{!f.here ? <p>This {f.kind} is still on your other device. It arrives when they connect.</p>
          : f.kind === "photo" ? <img src={fileUrl(f)} alt={f.name || "Photo"} /> : f.kind === "video" ? <video src={fileUrl(f)} controls preload="metadata" /> : f.kind === "voice" ? <Player src={fileUrl(f)} seconds={f.seconds} /> : <p>{f.name}</p>}
          <button className="ib" aria-label="Remove attachment" onClick={() => setDrop(f.id)}><X /></button>
          {f.kind === "video" && <label className="row"><span>Keep after the task is finished</span><input id={"keep-" + f.id} type="checkbox" className="sw" checked={!!f.keep} onChange={(e) => call("set", { kind: "file", id: f.id, fields: { keep: e.target.checked } })} /></label>}</div>
      ))}
      <div className="attach" aria-busy={busy}><button onClick={() => { keep(); setVoice(true); }}><Mic />Voice</button><Media kind="both" busy={busy} add={(f) => add(f, t.id)}><Paperclip />{busy ? "Saving" : "Photo or video"}</Media></div>

      <section className="box"><h3>Space</h3><div className="chips">{s.spaces.map((x) => <button key={x.id} className={"chip c-" + x.colour} aria-pressed={t.space === x.id} onClick={() => set({ space: x.id, sorted: true })}><i className="dot" />{x.name}</button>)}</div></section>

      <section className="box"><h3>Reminder</h3>
        {!t.due && <div className="chips">{quick.map(([l, ms]) => <button key={l} className="chip" onClick={() => set({ due: ms || Date.now() + 36e5, sorted: true, now_at: null })}>{l}</button>)}</div>}
        <WhenPicker value={t.due} pick={(due) => set({ due, sorted: true, now_at: null })} clear={() => set({ due: null, repeat: null })} />
        {t.due && <>
          <Choice id="t-strength" label="Reminds you" value={t.strength ?? s.settings.strength ?? "persistent"} options={STRENGTHS} pick={(strength) => set({ strength })} />
          {on("repeat") && <Choice id="t-repeat" label="Repeats" value={t.repeat || null} options={[[null, "Never"], ["daily", "Every day"], ["weekdays", "Weekdays"], ["weekly", "Every week"], ["monthly", "Every month"]]} pick={(repeat) => set({ repeat })} />}
        </>}
        {(t.snoozes ?? 0) >= 3 && t.status === "open" && <p className="hint">You have put this off {t.snoozes} times. One small step, a new day or the bin may help.</p>}</section>

      {on("steps") && <section className="box"><h3>Steps{!!t.steps?.length && <small>{t.steps.filter((x) => x.done).length} of {t.steps.length}</small>}</h3>
        {t.steps?.map((x, i) => <div className="step" key={i}><button className={"tick " + (x.done ? "on" : "")} aria-label={(x.done ? "Undo " : "Finish ") + x.text} onClick={() => set({ steps: t.steps!.map((y, j) => (j === i ? { ...y, done: !y.done } : y)) })}><Check /></button><span className={x.done ? "off" : ""}>{x.text}</span><button className="ib" aria-label={"Remove " + x.text} onClick={() => set({ steps: t.steps!.filter((_, j) => j !== i) })}><X /></button></div>)}
        <form className="step" onSubmit={(e) => { e.preventDefault(); if (step.trim()) { set({ steps: [...(t.steps ?? []), { text: step.trim(), done: false }] }); setStep(""); } }}><input id="t-step" value={step} onChange={(e) => setStep(e.target.value)} placeholder="Add a small step" aria-label="New step" enterKeyHint="done" /><button className="ib" aria-label="Add step" disabled={!step.trim()}><Plus /></button></form></section>}

      {on("people") && <section className="box"><h3>People</h3>
        <label className="field"><span>Asked by</span><input id="t-asked" defaultValue={t.asked_by} placeholder="Who wants this from you" onBlur={(e) => e.target.value !== (t.asked_by ?? "") && set({ asked_by: e.target.value })} /></label>
        <label className="field"><span>Waiting on</span><input id="t-wait" defaultValue={t.waiting_on} placeholder="Who has to act first" onBlur={(e) => { const v = e.target.value.trim(); if (v !== (t.waiting_on ?? "")) { set({ waiting_on: v, status: v ? "waiting" : "open", sorted: true }); say(v ? "Moved to Waiting" : "Back in To do"); } }} /></label></section>}

      <section className="box"><h3>Card colour</h3><div className="tints" role="radiogroup" aria-label="Card colour">{TINTS.map(([c, l]) => <button key={c} type="button" role="radio" aria-checked={tint === c} aria-label={l} className={"c-" + c} onClick={() => set({ colour: c })}>{tint === c && <Check />}</button>)}</div></section>

      <button className="del" onClick={() => { act.remove(t); close(); }}><Trash2 />Delete task</button>
      <p className="hint end">Changes are saved as you make them.</p>
      {drop && <Confirm title="Remove this attachment?" text="It is deleted from all your devices." yes="Remove" close={() => setDrop(undefined)} go={() => call("set", { kind: "file", id: drop, fields: { deleted: Date.now() } })} />}
    </Sheet>
  );
}
