import { useEffect, useState } from "react";
import { ChevronRight, Copy, ExternalLink } from "lucide-react";
import { call, type State } from "./bridge";
import { Choice, Confirm, Sheet, type Option } from "./Pop";
import { when } from "./useApp";

export const WAYS: Option[] = [
  ["wifi", "Same Wi-Fi", "Free, nothing to set up. Works when both devices are on one network."],
  ["both", "Wi-Fi and my server", "Direct at home, through your own free Cloudflare server everywhere else."],
  ["server", "Only my server", "Everything goes through your own free Cloudflare server."],
  ["none", "Only this device", "Nothing leaves this device."],
];
export const way = (s: State) => { const w = s.local.wifi !== false, v = s.server.on; return w && v ? "both" : v ? "server" : w ? "wifi" : "none"; };
export const setWay = async (w: string) => {
  await call("local", { id: "wifi", value: w === "wifi" || w === "both" });
  await call("local", { id: "server", value: w === "server" || w === "both" });
  await call("server_now");
};
const said = (s: State) => ({ on: "Connected", connecting: "Connecting", off: "Off", error: s.server.error })[s.server.status];
const letters = (c: string) => c.toUpperCase().replace(/[^A-Z0-9]/g, "");

export function Sync({ s, say }: { s: State; say: (m: string) => void }) {
  const [open, setOpen] = useState<"show" | "type" | "server">();
  const [gone, setGone] = useState<{ id: string; name: string }>();
  const w = way(s);
  const server = w === "both" || w === "server";
  return <section>
    <Choice id="set-way" label="How to sync" value={w} options={WAYS} pick={(v) => { setWay(v); if ((v === "both" || v === "server") && !s.server.url) setOpen("server"); }} />
    {s.server.url ? <button className="row" onClick={() => setOpen("server")}><span>My server<small className={s.server.status === "error" ? "no" : ""}>{said(s)}</small></span><ChevronRight /></button>
      : <button className="row" onClick={() => setOpen("server")}><span>Set up my own free server<small>To sync when you are not on the same Wi-Fi</small></span><ChevronRight /></button>}
    {s.peers.map((p) => <div className="row" key={p.id}><span>{p.name}<small>{p.connected ? "Connected on Wi-Fi" : server ? "Through my server" : p.last_synced ? "Last synced " + when(p.last_synced) : "Not synced yet"}</small></span><button className="chip" onClick={() => setGone(p)}>Remove</button></div>)}
    {w !== "none" && <div className="two"><button className="big" onClick={() => setOpen("show")}>Add a device</button><button onClick={() => setOpen("type")}>Type a code</button></div>}
    {open === "show" && <ShowCode s={s} close={() => setOpen(undefined)} />}
    {open === "type" && <TypeCode s={s} close={() => setOpen(undefined)} say={say} />}
    {open === "server" && <Server s={s} close={() => setOpen(undefined)} say={say} />}
    {gone && <Confirm title={`Remove ${gone.name}?`} yes="Remove" close={() => setGone(undefined)} go={() => call("forget", { id: gone.id }).then(() => say("Device removed"))} text={"It stops receiving changes. Tasks already on it stay there." + (server ? " Your server is emptied and gets a new key, which your other devices pick up by themselves." : "")} />}
  </section>;
}

export function ShowCode({ s, close }: { s: State; close: () => void }) {
  const [code, setCode] = useState("");
  const [had] = useState(s.peers.length);
  useEffect(() => { call("new_code").then((r) => setCode(r.code)); return () => { call("cancel_code"); }; }, []);
  const added = s.peers.length > had;
  return <Sheet title={added ? "Device added" : "Add a device"} close={close}>
    {added ? <><p>{s.peers.map((p) => p.name).join(", ")} now syncs with this device.</p><button className="big" onClick={close}>Done</button></> : <div className="code">
      <p>On the other device, open Memotack, choose <b className="in">Type a code</b> and enter:</p><strong>{code}</strong>
      {s.server.on && <><p>If it is not on this Wi-Fi, also enter your server address:</p><Address url={s.server.url!} /></>}
      <p className="hint">{s.pairing ? "Waiting for the other device. The code works for 5 minutes." : code && "This code has expired. Close this and try again."}</p></div>}
  </Sheet>;
}
const Address = ({ url }: { url: string }) => { const [ok, setOk] = useState(false); return <button type="button" className="chip addr" onClick={() => navigator.clipboard?.writeText(url).then(() => setOk(true), () => {})}><span>{url.replace("https://", "")}</span>{ok ? "Copied" : <Copy aria-label="Copy" />}</button>; };

export function TypeCode({ s, close, say }: { s: State; close: () => void; say: (m: string) => void }) {
  const [code, setCode] = useState("");
  const [far, setFar] = useState(s.local.wifi === false);
  const [url, setUrl] = useState(s.server.url ?? "");
  const [busy, setBusy] = useState(false);
  const [had] = useState(s.peers.length);
  const [error, setError] = useState("");
  const [tried, setTried] = useState(false);
  useEffect(() => { if (s.peers.length > had) { say("Device added"); close(); } }, [s.peers.length]);
  useEffect(() => () => { call("cancel_code"); }, []);
  const go = async () => {
    setError("");
    if (!far) { setTried(true); await call("local", { id: "wifi", value: true }); return call("code", { code }); }
    setBusy(true);
    try { await call("server_join", { url, code }); say("Joined your server"); close(); } catch (e: any) { setError(e.message); }
    setBusy(false);
  };
  return <Sheet title="Type a code" close={close}><p>On a device that already has your tasks, open Settings and choose <b>Add a device</b>.</p>
    <form onSubmit={(e) => { e.preventDefault(); go(); }}>
      <input id="join-code" className="codein" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="ABCD 2345" aria-label="Code" autoCapitalize="characters" autoComplete="off" spellCheck={false} maxLength={9} />
      <div className="chips"><button type="button" className="chip" aria-pressed={!far} onClick={() => setFar(false)}>Same Wi-Fi</button><button type="button" className="chip" aria-pressed={far} onClick={() => setFar(true)}>Through my server</button></div>
      {far && <input id="join-url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="memotack.example.workers.dev" aria-label="Server address" inputMode="url" autoCapitalize="none" autoComplete="off" spellCheck={false} />}
      {error && <p className="no" role="alert">{error}</p>}
      {!far && tried && <p className="hint" role="status">{s.pairing ? "Looking for the other device on this Wi-Fi." : "No device accepted this code. Check it, and that both are on the same Wi-Fi."}</p>}
      <button className="big" disabled={busy || letters(code).length !== 8 || (far && !url.trim())}>{busy ? "Joining" : "Connect"}</button></form></Sheet>;
}

export function Server({ s, close, say }: { s: State; close: () => void; say: (m: string) => void }) {
  const [token, setToken] = useState("");
  const [url, setUrl] = useState("");
  const [have, setHave] = useState(false);
  const [again, setAgain] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = async (what: string, args: object) => {
    setBusy(true); setError("");
    try { await call(what, args); await call("local", { id: "server", value: true }); setToken(""); say("Your server is ready"); setAgain(false); setHave(false); } catch (e: any) { setError(e.message); }
    setBusy(false);
  };
  if (s.server.url && !again) return <Sheet title="My server" close={close}>
    <p className={s.server.status === "error" ? "no" : ""}>{said(s)}</p><Address url={s.server.url} />
    <label className="row"><span>Use it on this device</span><input id="srv-on" type="checkbox" className="sw" checked={s.server.on} onChange={(e) => call("local", { id: "server", value: e.target.checked }).then(() => call("server_now"))} /></label>
    <label className="row"><span>Send videos too<small>They fill the free 5 GB fastest. Without this they wait for Wi-Fi.</small></span><input id="srv-video" type="checkbox" className="sw" checked={!!s.local.server_videos} onChange={(e) => call("local", { id: "server_videos", value: e.target.checked })} /></label>
    {s.server.status === "error" && <button className="big" onClick={() => call("server_now")}>Try again</button>}
    <button className="row" onClick={() => setAgain(true)}>Set the server up again</button>
    <p className="hint">Everything is encrypted before it leaves your device. The server only sees sizes and times. Your other devices on this Wi-Fi start using it by themselves.</p></Sheet>;
  return <Sheet title={have ? "Use my server" : "Set up my server"} close={close}>
    {have ? <form onSubmit={(e) => { e.preventDefault(); run("server_use", { url }); }}><p>Enter the address of a Memotack server that has no devices yet. To join one that is already in use, choose Type a code instead.</p>
      <input id="srv-url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="memotack.example.workers.dev" aria-label="Server address" inputMode="url" autoCapitalize="none" autoComplete="off" spellCheck={false} />
      {error && <p className="no" role="alert">{error}</p>}<button className="big" disabled={busy || !url.trim()}>{busy ? "Checking" : "Use this server"}</button><button type="button" className="row" onClick={() => setHave(false)}>Back to the guide</button></form>
    : <form onSubmit={(e) => { e.preventDefault(); run("server_setup", { token: token.trim() }); }}>
      <p>Your server runs in your own Cloudflare account, on the free plan. It takes about 3 minutes, once, on one device.</p>
      <ol className="guide">
        <li><b>Open Cloudflare</b><span>Sign in, or create a free account. If the next page looks empty afterwards, tap this button again.</span><button type="button" className="chip" onClick={() => call("native.open_cloudflare")}><ExternalLink />Open Cloudflare</button></li>
        <li><b>Create the key</b><span>The form is already filled in. Scroll down, press Continue to summary, then Create Token.</span></li>
        <li><b>Copy it here</b><span>Press Copy at Cloudflare, come back, and paste.</span><input id="srv-token" value={token} onChange={(e) => setToken(e.target.value)} placeholder="Paste the key" aria-label="Cloudflare key" autoCapitalize="none" autoComplete="off" spellCheck={false} /></li>
      </ol>
      {error && <p className="no" role="alert">{error}</p>}
      <button className="big" disabled={busy || token.trim().length < 20}>{busy ? "Creating your server. Up to 2 minutes" : "Create my server"}</button>
      <p className="hint">Memotack uses the key once and does not save it. You can delete it at Cloudflare afterwards.{again && " Setting up again empties the server and fills it from this device. Other devices need a new code."}</p>
      <button type="button" className="row" onClick={() => setHave(true)}>I already have a server</button></form>}
  </Sheet>;
}
