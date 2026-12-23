import { ArrowRight, MonitorSmartphone } from "lucide-react";

// The things people tell you, flying in. Where each one sits is in app.css.
const PIECES = ["dots", "tack", "said", "said2", "mic", "photo", "bell"];

/** The first screen anyone sees. */
export function Hello({ start, join, read }: { start: () => void; join: () => void; read: (what: "privacy" | "security") => void }) {
  return <>
    <div className="scene" aria-hidden="true"><div>{PIECES.map((p) => <img key={p} className={"hi-" + p} src={`./art/hi-${p}.webp`} alt="" />)}</div></div>
    <div className="intro">
      <h1><img src="./art/icon.webp" alt="" />Memotack</h1>
      <p className="tag">Things get told to you. <span>Memotack holds on to them.</span></p>
      <p>Set it up your way in about a minute. You can change everything later.</p>
      <button className="big" onClick={start}>Set up Memotack<i><ArrowRight /></i></button>
      <button className="join" onClick={join}><MonitorSmartphone /><span>I already use Memotack on another device</span></button>
      <div className="lnks"><button onClick={() => read("privacy")}>Privacy</button><button onClick={() => read("security")}>Security</button></div>
    </div>
  </>;
}
