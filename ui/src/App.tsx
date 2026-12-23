import { useEffect, useState } from "react";
import { House, Inbox as InboxIcon, ListTodo, Plus, Settings as Cog } from "lucide-react";
import { Capture } from "./Capture";
import { Editor } from "./Editor";
import { Home } from "./Home";
import { Inbox } from "./Inbox";
import { Settings } from "./Settings";
import { Start } from "./Start";
import { acts, Toast, type Say } from "./cards";
import { Tasks, type View } from "./Tasks";
import { useApp } from "./useApp";

type Tab = "home" | "day" | "inbox" | "settings";
const TABS = [["home", "Home", House], ["day", "Tasks", ListTodo], ["inbox", "Inbox", InboxIcon], ["settings", "Settings", Cog]] as const;
const today = () => new Date(new Date().setHours(12, 0, 0, 0));

export function App() {
  const { s, host, loadHost } = useApp(1500);
  const [tab, setTab] = useState<Tab>("home");
  const [part, setPart] = useState<string>();
  const [view, setView] = useState<View>({ all: false, show: "todo", day: today() });
  const [task, setTask] = useState<string>();
  const [add, setAdd] = useState<false | "text" | "voice">(false);
  const [msg, setMsg] = useState<{ text: string; undo?: () => unknown } | null>(null);
  const say: Say = (text, undo) => setMsg({ text, undo });
  const go = (to: Tab) => { setTab(to); setPart(undefined); scrollTo(0, 0); };
  useEffect(() => {
    // Shortcuts, the pin and the phone's Back button talk to the screen through this.
    (window as any).__go = (to: string) => to === "voice" || to === "text" ? setAdd(to) : to.startsWith("task:") ? setTask(to.slice(5)) : go(to as Tab);
    (window as any).__back = () => { const d = [...document.querySelectorAll("dialog[open]")].pop(); if (d) d.dispatchEvent(new Event("cancel", { cancelable: true })); else if (part) setPart(undefined); else if (tab !== "home") go("home"); else return false; return true; };
  }, [tab, part]);
  if (!s || !host) return null;
  const toast = <Toast msg={msg} clear={() => setMsg(null)} />;
  if (!s.local.onboarded) return <><Start s={s} host={host} refresh={loadHost} say={say} />{toast}</>;
  const p = { s, open: setTask, act: acts(s, say) };
  const current = s.tasks.find((t) => t.id === task);
  const inbox = s.tasks.filter((t) => t.status === "open" && !t.sorted).length;
  return (
    <>
      <main className={"page " + tab} key={tab + (part ?? "")}>
        {tab === "home" && <Home {...p} add={() => setAdd("text")} me={() => { go("settings"); setPart("you"); }} show={(v) => { setView({ all: true, show: "todo", day: today(), ...v }); go("day"); }} />}
        {tab === "day" && <Tasks {...p} view={view} set={(v) => setView({ ...view, ...v })} add={() => setAdd("text")} />}
        {tab === "inbox" && <Inbox {...p} add={() => setAdd("text")} />}
        {tab === "settings" && <Settings s={s} host={host} refresh={loadHost} say={say} part={part} go={(x) => { setPart(x); scrollTo(0, 0); }} />}
      </main>
      <nav aria-label="Main">
        {TABS.map(([k, label, I], i) => (
          <button key={k} style={{ order: i < 2 ? i : i + 1 }} aria-current={tab === k ? "page" : undefined} aria-label={k === "inbox" && inbox ? `Inbox, ${inbox} to sort` : label} onClick={() => go(k)}>
            <i><I />{k === "inbox" && inbox > 0 && <em>{inbox > 99 ? "99+" : inbox}</em>}</i><span>{label}</span>
          </button>
        ))}
        <button className="fab" style={{ order: 2 }} aria-label="Add a task" onClick={() => setAdd("text")}><Plus /></button>
      </nav>
      {add && <Capture key={add} s={s} start={add === "voice" ? "voice" : undefined} close={() => setAdd(false)} say={say} />}
      {current && <Editor key={current.id} s={s} task={current} act={p.act} close={() => setTask(undefined)} say={say} />}
      {toast}
    </>
  );
}
