import { useRef, useState } from "react";
import { AlarmClock, Check, ChevronRight, Clock, Moon, Plus, Search, Sun } from "lucide-react";
import { call, type State, type Task } from "./bridge";
import { Cards, late, name, tintOf, whenLine, type Acts } from "./cards";
import type { View } from "./Tasks";
import { isDark, sameDay } from "./useApp";

function Avatar({ s }: { s: State }) {
  return s.profile?.picture ? <img className="av" src={s.profile.picture} alt="" /> : <span className="av" aria-hidden>{(s.profile?.name || "M")[0].toUpperCase()}</span>;
}
function ThemeButton({ s }: { s: State }) {
  const dark = (s.settings.theme ?? "system") === "system" ? isDark() : s.settings.theme === "dark";
  return <button className="ib" aria-label={dark ? "Switch to light mode" : "Switch to dark mode"} onClick={() => call("setting", { id: "theme", value: dark ? "light" : "dark" })}>{dark ? <Sun /> : <Moon />}</button>;
}

/** Leans towards the mouse, like a card lying on a desk. A finger only scrolls. */
function Tilt({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const set = (x: number, y: number) => { if (ref.current) ref.current.style.transform = x || y ? `perspective(900px) rotateX(${-y * 6}deg) rotateY(${x * 7}deg)` : ""; };
  return <div ref={ref} className={"tilt " + className} onPointerMove={(e) => { if (e.pointerType !== "mouse") return; const b = e.currentTarget.getBoundingClientRect(); set((e.clientX - b.x) / b.width - 0.5, (e.clientY - b.y) / b.height - 0.5); }} onPointerLeave={() => set(0, 0)}>{children}</div>;
}

function NowCard({ t, s, open, act }: { t: Task; s: State; open: (id: string) => void; act: Acts }) {
  const steps = t.steps?.length ?? 0, ready = t.steps?.filter((x) => x.done).length ?? 0, space = s.spaces.find((x) => x.id === t.space);
  return <Tilt className={"now c-" + tintOf(t, s)}>
    <button className="hit" aria-label={"Open " + name(t, s)} onClick={() => open(t.id)} />
    <div className="meta"><strong>Now</strong>{late(t) && <em>Late</em>}</div>
    <h2>{name(t, s)}</h2>
    <div className="meta"><span>{t.strength === "alarm" && t.due ? <AlarmClock aria-label="Alarm" /> : <Clock />}{whenLine(t)}</span>{t.asked_by && <span>for {t.asked_by}</span>}{space && t.sorted && <span>{space.name}</span>}</div>
    {!t.due && t.note && <p>{t.note}</p>}
    {steps > 0 && <div className="prog"><span>{ready} of {steps} steps</span><progress max={steps} value={ready} aria-label="Steps done" /></div>}
    <div className="acts"><button onClick={() => act.finish(t)}><Check />Done</button><button onClick={() => act.snooze(t)}><Clock />Snooze</button></div>
  </Tilt>;
}

export function Home({ s, open, act, add, me, show }: { s: State; open: (id: string) => void; act: Acts; add: () => void; me: () => void; show: (v: Partial<View>) => void }) {
  const [q, setQ] = useState("");
  const live = s.tasks.filter((t) => t.status === "open");
  const [now, ...next] = live;
  const words = q.trim().toLowerCase();
  const found = words ? s.tasks.filter((t) => [name(t, s), t.note, t.asked_by, t.waiting_on, s.spaces.find((x) => x.id === t.space)?.name, ...(t.steps ?? []).map((x) => x.text)].join(" ").toLowerCase().includes(words)) : null;
  const n = { late: live.filter(late).length, waiting: s.tasks.filter((t) => t.status === "waiting").length, done: s.tasks.filter((t) => t.status === "done" && t.done_at && sameDay(t.done_at, Date.now())).length };
  const h = new Date().getHours(), hello = h < 5 ? "Good night" : h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
  const tiles: [string, string, number, Partial<View>][] = [["To do", "note", live.length, {}], ["Late", "bell", n.late, {}], ["Waiting", "calendar", n.waiting, { show: "waiting" }], ["Done today", "check", n.done, { show: "done", all: false }]];
  return (
    <>
      <header className="top"><button className="face" aria-label="Your name and picture" onClick={me}><Avatar s={s} /></button><div><h1>{hello}{s.profile?.name ? ", " + s.profile.name : ""}</h1><small>{new Date().toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" })}</small></div><ThemeButton s={s} /></header>
      <label className="search"><Search /><input id="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search tasks and people" type="search" /></label>
      {found ? found.length ? <><p className="hint" role="status">{found.length === 1 ? "1 task" : found.length + " tasks"}</p><Cards tasks={found} s={s} open={open} act={act} /></> : <div className="empty"><img src="./art/note.webp" alt="" /><h2>Nothing found</h2><p>No task, note or person matches “{q.trim()}”.</p></div> : (
        <>
          {!now ? <div className="empty"><img src="./art/empty.webp" alt="" /><h2>Nothing to do</h2><p>When someone tells you something, put it here before it slips away.</p><button className="big" onClick={add}><Plus />Add a task</button></div> : <NowCard t={now} s={s} open={open} act={act} />}
          {next.length > 0 && <><div className="head"><h2>Up next</h2><button onClick={() => show({})}>See all {live.length}<ChevronRight /></button></div><div className="next"><Cards tasks={next.slice(0, 4)} s={s} open={open} act={act} /></div></>}
          <div className="head"><h2>Overview</h2></div>
          <div className="grid">{tiles.map(([label, art, count, v]) => <button key={label} className={label === "Late" && count ? "alert" : ""} onClick={() => show(v)}><img src={`./art/${art}.webp`} alt="" /><b>{count}</b><span>{label}</span></button>)}</div>
        </>
      )}
    </>
  );
}
