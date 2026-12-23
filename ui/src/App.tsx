import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, Bell, CalendarDays, Check, ChevronLeft, ChevronRight, Moon, Sun, Home as HomeIcon, Inbox as InboxIcon, Plus, Search, Settings as Cog } from "lucide-react";
import { call, type State, type Task } from "./bridge";
import { Capture } from "./Capture";
import { Editor } from "./Editor";
import { Settings } from "./Settings";
import { Start } from "./Start";
import { isDark, sameDay, time, useApp, when } from "./useApp";

type Tab = "home" | "day" | "inbox" | "settings";
type Open = { s: State; open: (id: string) => void };
export const name = (t: Task, s: State) => t.title || ({ voice: "Voice note", photo: "Photo", video: "Video", file: "File" } as const)[s.files.find((f) => f.task === t.id)?.kind ?? "voice"];
export const colour = (t: Task | undefined, s: State) => "c-" + (s.spaces.find((x) => x.id === t?.space)?.colour ?? "lilac");
const late = (t: Task) => t.status === "open" && !!t.due && t.due < Date.now();

export function App() {
  const { s, host, loadHost } = useApp(1500);
  const [tab, setTab] = useState<Tab>("home");
  const [task, setTask] = useState<string>();
  const [add, setAdd] = useState<false | "text" | "voice">(false);
  const [msg, setMsg] = useState("");
  useEffect(() => { if (msg) { const i = setTimeout(() => setMsg(""), 4000); return () => clearTimeout(i); } }, [msg]);
  useEffect(() => {
    // Shortcuts, the pin and the phone's Back button talk to the screen through this.
    (window as any).__go = (to: string) => to === "voice" || to === "text" ? setAdd(to) : to.startsWith("task:") ? setTask(to.slice(5)) : setTab(to as Tab);
    (window as any).__back = () => { const d = [...document.querySelectorAll("dialog[open]")].pop(); if (d) d.dispatchEvent(new Event("cancel", { cancelable: true })); else if (tab !== "home") setTab("home"); else return false; return true; };
  }, [tab]);
  if (!s || !host) return null;
  const toast = <div className="toast" role="status">{msg && <span>{msg}</span>}</div>;
  if (!s.local.onboarded) return <><Start s={s} host={host} refresh={loadHost} say={setMsg} />{toast}</>;
  const p = { s, open: setTask };
  const current = s.tasks.find((t) => t.id === task);
  const inbox = s.tasks.filter((t) => t.status === "open" && !t.sorted).length;
  const tabs = [["home", "Home", HomeIcon], ["day", "Tasks", CalendarDays], ["inbox", "Inbox", InboxIcon], ["settings", "Settings", Cog]] as const;
  return (
    <>
      <main className="page" key={tab}>
        {tab === "home" && <Home {...p} go={setTab} inbox={inbox} />}
        {tab === "day" && <Day {...p} />}
        {tab === "inbox" && <Inbox {...p} />}
        {tab === "settings" && <Settings s={s} host={host} refresh={loadHost} say={setMsg} />}
      </main>
      <nav aria-label="Main">
        {tabs.map(([k, label, I], i) => (
          <button key={k} style={{ order: i < 2 ? i : i + 1 }} aria-current={tab === k ? "page" : undefined} aria-label={label} onClick={() => { setTab(k); scrollTo(0, 0); }}>
            <I />{tab === k && <span>{label}</span>}{k === "inbox" && inbox > 0 && <em>{inbox}</em>}
          </button>
        ))}
        <button className="fab" style={{ order: 2 }} aria-label="Add a task" onClick={() => setAdd("text")}><Plus /></button>
      </nav>
      {add && <Capture key={add} s={s} start={add === "voice" ? "voice" : undefined} close={() => setAdd(false)} say={setMsg} />}
      {current && <Editor key={current.id} s={s} task={current} close={() => setTask(undefined)} say={setMsg} />}
      {toast}
    </>
  );
}

function Avatar({ s }: { s: State }) {
  return s.profile?.picture ? <img className="av" src={s.profile.picture} alt="" /> : <span className="av" aria-hidden>{(s.profile?.name || "M")[0].toUpperCase()}</span>;
}

function ThemeButton({ s }: { s: State }) {
  const dark = (s.settings.theme ?? "system") === "system" ? isDark() : s.settings.theme === "dark";
  return <button className="ib" aria-label={dark ? "Switch to light mode" : "Switch to dark mode"} onClick={() => call("setting", { id: "theme", value: dark ? "light" : "dark" })}>{dark ? <Sun /> : <Moon />}</button>;
}

/** Leans towards the finger or pointer, like a card lying on a desk. */
function Tilt({ children, className = "", ...p }: React.HTMLAttributes<HTMLDivElement>) {
  const ref = useRef<HTMLDivElement>(null);
  const set = (x: number, y: number) => { ref.current?.style.setProperty("--rx", -y * 9 + "deg"); ref.current?.style.setProperty("--ry", x * 11 + "deg"); };
  return <div {...p} ref={ref} className={"tilt " + className} onPointerMove={(e) => { const b = e.currentTarget.getBoundingClientRect(); set((e.clientX - b.x) / b.width - 0.5, (e.clientY - b.y) / b.height - 0.5); }} onPointerLeave={() => set(0, 0)} onPointerCancel={() => set(0, 0)}>{children}</div>;
}

function Home({ s, open, go, inbox }: Open & { go: (t: Tab) => void; inbox: number }) {
  const [q, setQ] = useState("");
  const live = s.tasks.filter((t) => t.status === "open");
  const [now, ...next] = live;
  const found = q.trim() ? s.tasks.filter((t) => [t.title, t.note, t.asked_by, t.waiting_on].join(" ").toLowerCase().includes(q.trim().toLowerCase())) : null;
  const [list, setList] = useState<string>();
  const groups: [string, string, Task[]][] = [
    ["To do", "note", live.filter((t) => !late(t))], ["Done today", "check", s.tasks.filter((t) => t.status === "done" && t.done_at && sameDay(t.done_at, Date.now()))],
    ["Needs a new time", "bell", live.filter(late)], ["Waiting on", "calendar", s.tasks.filter((t) => t.status === "waiting")],
  ];
  const shown = groups.find((g) => g[0] === list);
  return (
    <>
      <header className="top"><Avatar s={s} /><div>{s.profile?.name ? <><small>Welcome back,</small><h1>{s.profile.name}</h1></> : <h1>Welcome back</h1>}</div><ThemeButton s={s} />
        <button className="ib" aria-label={inbox ? `${inbox} to sort` : "Inbox"} onClick={() => go("inbox")}><Bell />{inbox > 0 && <i />}</button></header>
      <label className="search"><Search /><input id="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search tasks" type="search" /></label>
      {found ? <List tasks={found} s={s} open={open} none="Nothing matches that." /> : (
        <>
          {!now ? <div className="empty"><img src="./art/empty.webp" alt="" /><h2>Nothing waiting</h2><p>Tap + when something comes up.</p></div> : (
            <div className="deck">
              <Tilt className={"now " + colour(now, s)}>
                <button className="hit" aria-label={"Open " + name(now, s)} onClick={() => open(now.id)} />
                <small>Now</small><h2>{name(now, s)}</h2>
                <p>{[now.due && when(now.due), now.asked_by && "for " + now.asked_by].filter(Boolean).join(" · ") || now.note?.slice(0, 60)}</p>
                {!!now.steps?.length && <Progress t={now} />}
                <div className="acts"><button onClick={() => call("done", { id: now.id })}><Check />Done</button><button onClick={() => call("snooze", { id: now.id, minutes: s.settings.snooze ?? 10 })}>Snooze</button></div>
              </Tilt>
              {next.slice(0, 5).map((t) => (
                <Tilt key={t.id} className={"next " + colour(t, s)}><button className="hit" aria-label={"Open " + name(t, s)} onClick={() => open(t.id)} />
                  <small>Next</small><h2>{name(t, s)}</h2><p>{t.due ? when(t.due) : "Any time"}</p></Tilt>
              ))}
            </div>
          )}
          <h2 className="h">Overview</h2>
          <div className="grid">{groups.map(([label, art, g]) => (
            <button key={label} aria-expanded={list === label} onClick={() => setList(list === label ? undefined : label)}><img src={`./art/${art}.webp`} alt="" /><span>{label}</span><b>{g.length}</b></button>
          ))}</div>
          {shown && <List tasks={shown[2]} s={s} open={open} none="Nothing here." />}
        </>
      )}
    </>
  );
}
function Progress({ t }: { t: Task }) {
  const n = t.steps!.filter((x) => x.done).length;
  return <div className="prog"><span>{n} of {t.steps!.length} steps</span><progress max={t.steps!.length} value={n} aria-label="Steps done" /></div>;
}

function Day({ s, open }: Open) {
  const [day, setDay] = useState(() => new Date(new Date().setHours(12, 0, 0, 0)));
  const [tab, setTab] = useState("todo");
  const today = sameDay(day, Date.now());
  const move = (n: number) => { const d = new Date(day); d.setDate(d.getDate() + n); setDay(d); };
  const week = [-2, -1, 0, 1, 2].map((i) => { const d = new Date(day); d.setDate(d.getDate() + i); return d; });
  const on = (t: Task) => (t.due ? sameDay(t.due, day) || (today && late(t)) : today);
  const sets: Record<string, Task[]> = {
    todo: s.tasks.filter((t) => t.status === "open" && on(t)), waiting: s.tasks.filter((t) => t.status === "waiting" && (today || on(t))),
    done: s.tasks.filter((t) => t.status === "done" && t.done_at && sameDay(t.done_at, day)),
  };
  return (
    <>
      <h1 className="title">Daily tasks</h1>
      <div className="week"><button className="ib" aria-label="Earlier" onClick={() => move(-1)}><ChevronLeft /></button>
        {week.map((d) => <button key={d.toDateString()} aria-pressed={sameDay(d, day)} className={sameDay(d, Date.now()) ? "today" : ""} onClick={() => setDay(d)}><small>{d.toLocaleDateString([], { weekday: "short" })}</small>{d.getDate()}</button>)}
        <button className="ib" aria-label="Later" onClick={() => move(1)}><ChevronRight /></button></div>
      <div className="tabs" role="group" aria-label="Show">{[["todo", "To do"], ["waiting", "Waiting"], ["done", "Done"]].map(([k, l]) => <button key={k} aria-pressed={tab === k} onClick={() => setTab(k)}>{l} ({sets[k].length})</button>)}</div>
      {sets[tab].length ? <div className="stack" key={tab + day.toDateString()}>{sets[tab].map((t, i) => (
        <button key={t.id} className={colour(t, s)} style={{ "--i": Math.min(i, 8), "--tilt": `${[0, -1.2, 2.4, -2, 1.4][i % 5]}deg` } as any} onClick={() => open(t.id)}>
          <h2>{name(t, s)}</h2><p>{t.status === "waiting" ? "Waiting on " + (t.waiting_on || "someone") : t.due ? (sameDay(t.due, day) ? time(t.due) : when(t.due)) : "Any time"}</p><span className="go"><ArrowUpRight /></span>
        </button>
      ))}</div> : <div className="empty"><img src="./art/empty.webp" alt="" /><h2>{tab === "done" ? "Nothing finished yet" : "Nothing here"}</h2></div>}
    </>
  );
}

function Inbox({ s, open }: Open) {
  const list = s.tasks.filter((t) => t.status === "open" && !t.sorted);
  return (
    <>
      <h1 className="title">Inbox</h1>
      {!list.length ? <div className="empty"><img src="./art/inbox.webp" alt="" /><h2>All sorted</h2><p>New notes land here first.</p></div>
        : <><p className="hint">Pick where each one belongs.</p>{list.map((t) => (
          <article className="sort" key={t.id}><button onClick={() => open(t.id)}><b>{name(t, s)}</b><small>{when(t.created)}</small></button>
            <div className="chips">{s.spaces.map((x) => <button key={x.id} className={"chip c-" + x.colour} onClick={() => call("set", { kind: "task", id: t.id, fields: { space: x.id, sorted: true } })}>{x.name}</button>)}</div></article>
        ))}</>}
    </>
  );
}

function List({ tasks, s, open, none }: Open & { tasks: Task[]; none: string }) {
  if (!tasks.length) return <p className="hint">{none}</p>;
  return <ul className="list">{tasks.map((t) => (
    <li key={t.id}>{t.status === "open" ? <button className="tick" aria-label={"Finish " + name(t, s)} onClick={() => call("done", { id: t.id })}><Check /></button> : <span className={"tick " + (t.status === "done" ? "on" : "")}>{t.status === "done" && <Check />}</span>}
      <button onClick={() => open(t.id)}><b>{name(t, s)}</b><small>{t.status === "waiting" ? "Waiting on " + (t.waiting_on || "someone") : t.due ? when(t.due) : "Any time"}</small></button></li>
  ))}</ul>;
}
