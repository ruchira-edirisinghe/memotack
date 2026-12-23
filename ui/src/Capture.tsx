import { useEffect, useRef, useState } from "react";
import { Clock, Square } from "lucide-react";
import { append, call, saveFile, shrink, type State } from "./bridge";
import { Media, Sheet } from "./Pop";
import { when } from "./useApp";
import { readWhen } from "./when";

/** Saves while you speak: each second goes to disk at once. */
export function Recorder({ task, finish }: { task?: string; finish: (error?: string) => void }) {
  const [sec, setSec] = useState(0);
  const stop = useRef<() => void>(() => {});
  useEffect(() => {
    let live = true, timer = 0, stream: MediaStream | undefined;
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (!live) return stream.getTracks().forEach((t) => t.stop());
        const { token } = await call("file_begin");
        const mime = ["audio/webm;codecs=opus", "audio/mp4"].find((m) => MediaRecorder.isTypeSupported(m));
        const r = new MediaRecorder(stream, { mimeType: mime, audioBitsPerSecond: 32000 });
        let queue = Promise.resolve();
        const from = Date.now();
        r.ondataavailable = (e) => { queue = queue.then(() => append(token, e.data)); };
        r.onstop = async () => {
          clearInterval(timer);
          stream!.getTracks().forEach((t) => t.stop());
          try {
            await queue;
            const seconds = Math.max(1, Math.round((Date.now() - from) / 1000));
            const id = task ?? (await call("add", { fields: { title: "", sorted: false } })).id;
            await call("file_end", { token, fields: { task: id, kind: "voice", mime: (mime ?? "audio/webm").split(";")[0], seconds } });
            finish();
          } catch (e: any) { finish("The recording could not be saved: " + e.message); }
        };
        r.start(1000);
        timer = window.setInterval(() => setSec(Math.floor((Date.now() - from) / 1000)), 250);
        stop.current = () => r.state !== "inactive" && r.stop();
      } catch (e: any) {
        finish(e.name === "NotAllowedError" ? "Allow the microphone to record voice notes." : "The microphone could not be opened.");
      }
    })();
    return () => { live = false; stop.current(); };
  }, []);
  return (
    <div className="rec"><img src="./art/mic.webp" alt="" /><b aria-live="off">{Math.floor(sec / 60)}:{String(sec % 60).padStart(2, "0")}</b>
      <button className="big" onClick={() => stop.current()}><Square fill="currentColor" />Stop and save</button></div>
  );
}

export function useAttach(done: (error?: string) => void) {
  const [busy, setBusy] = useState(false);
  const add = async (f: File | undefined, task?: string) => {
    if (!f) return;
    setBusy(true);
    try {
      const kind = f.type.startsWith("image/") ? "photo" : f.type.startsWith("video/") ? "video" : f.type.startsWith("audio/") ? "voice" : "file";
      const body = kind === "photo" ? await shrink(f, 2000) : f;
      const id = task ?? (await call("add", { fields: { title: "", sorted: false } })).id;
      await saveFile(body, { task: id, kind, name: f.name });
      done();
    } catch (e: any) { done("This could not be saved: " + e.message); }
    setBusy(false);
  };
  return { busy, add };
}

export function Capture({ s, close, say, start }: { s: State; close: () => void; say: (m: string) => void; start?: "voice" }) {
  const [text, setText] = useState("");
  const [space, setSpace] = useState<string>();
  const [voice, setVoice] = useState(start === "voice");
  const end = (e?: string) => { say(e ?? "Saved to your inbox"); close(); };
  const { busy, add } = useAttach(end);
  const r = readWhen(text);
  const video = s.settings.feature_video !== false;
  if (voice) return <Sheet title="Voice note" close={close}><Recorder finish={end} /></Sheet>;
  return (
    <Sheet title="New task" close={close}>
      <form onSubmit={async (e) => {
        e.preventDefault();
        if (!text.trim()) return;
        await call("add", { fields: { ...r, space, sorted: !!(space || r.due) } });
        say(r.due ? `Saved for ${when(r.due)}` : space ? "Saved" : "Saved to your inbox");
        close();
      }}>
        <textarea id="new-task" autoFocus rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder="Call the bank tomorrow 4pm" aria-label="Task"
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); e.currentTarget.form!.requestSubmit(); } }} />
        {r.due ? <p className="got"><Clock />Reminds you <b>{when(r.due)}</b></p> : <p className="got">Add a time in your own words, like “at 4” or “friday 10am”.</p>}
        <div className="chips">{s.spaces.map((x) => <button type="button" key={x.id} className={"chip c-" + x.colour} aria-pressed={space === x.id} onClick={() => setSpace(space === x.id ? undefined : x.id)}><i className="dot" />{x.name}</button>)}</div>
        <button className="big" disabled={!text.trim()}>{r.due || space || !text.trim() ? "Save" : "Save to inbox"}</button>
      </form>
      <div className="or"><span>or capture it</span></div>
      <div className="cap" aria-busy={busy}>
        <button onClick={() => setVoice(true)}><img src="./art/mic.webp" alt="" />Voice</button>
        <Media kind="photo" busy={busy} add={add}><img src="./art/camera.webp" alt="" />{busy ? "Saving" : "Photo"}</Media>
        {video && <Media kind="video" busy={busy} add={add}><img src="./art/video.webp" alt="" />{busy ? "Saving" : "Video"}</Media>}
      </div>
    </Sheet>
  );
}
