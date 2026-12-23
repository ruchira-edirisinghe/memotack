import { useEffect, useState } from "react";
import { ChevronRight, ExternalLink } from "lucide-react";
import { version } from "../../desktop/tauri.conf.json";
import licence from "../../LICENSE?raw";
import privacy from "../../PRIVACY.md?raw";
import security from "../../SECURITY.md?raw";
import { call } from "./bridge";
import { Sheet } from "./Pop";

/** Shows the same documents that are on GitHub, so the two never differ. Works offline. */
function Doc({ text }: { text: string }) {
  const rich = (t: string) => t.replace(/\[(.*?)\]\((.*?)\)/g, "$1 ($2)").split("**").map((x, i) => (i % 2 ? <b key={i}>{x}</b> : x));
  return <div className="doc">{text.trim().split(/\n\s*\n/).slice(1).map((b, i) =>
    b.startsWith("## ") ? <h3 key={i}>{b.slice(3)}</h3>
      : b.startsWith("- ") ? <ul key={i}>{b.split(/\n(?=- )/).map((l, j) => <li key={j}>{rich(l.slice(2))}</li>)}</ul>
        : <p key={i}>{rich(b)}</p>)}</div>;
}

/** Hundreds of licence texts: loaded only when someone opens them. */
function Parts() {
  const [text, setText] = useState("Loading");
  useEffect(() => { import("../../THIRD-PARTY-NOTICES.txt?raw").then((m) => setText(m.default), () => setText("The list could not be opened. It is also on GitHub.")); }, []);
  return <pre className="doc">{text}</pre>;
}

const DOCS = {
  privacy: ["Privacy", "What is kept, and what leaves your device", () => <Doc text={privacy} />],
  security: ["Security", "How your data is protected, and its limits", () => <Doc text={security} />],
  licence: ["Licence", "Free and open source, MIT", () => <Doc text={licence} />],
  parts: ["Open source parts", "The work of others inside this app", Parts],
} as const;
export type DocName = keyof typeof DOCS;

export function LegalSheet({ name, close }: { name: DocName; close: () => void }) {
  const [title, , Body] = DOCS[name];
  return <Sheet title={title} close={close}><Body /></Sheet>;
}

export function About() {
  const [open, setOpen] = useState<DocName>();
  return <section><h2>About</h2>
    <div className="maker"><img src="./art/logo.webp" alt="" /><p><small>Made by</small><b>Ruchira Edirisinghe</b><span>The idea, the design and the app are my own work.</span></p>
      <button id="portfolio" type="button" onClick={() => call("native.open_portfolio")}>See my portfolio<ExternalLink aria-label="opens in your browser" /></button></div>
    <div className="row"><span>Memotack {version}<small>github.com/ruchira-edirisinghe/memotack</small></span></div>
    {(Object.keys(DOCS) as DocName[]).map((n) => <button className="row" key={n} onClick={() => setOpen(n)}><span>{DOCS[n][0]}<small>{DOCS[n][1]}</small></span><ChevronRight /></button>)}
    {open && <LegalSheet name={open} close={() => setOpen(undefined)} />}
  </section>;
}
