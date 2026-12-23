import { useState } from "react";
import { ArrowDownUp, ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { call, type State, type Task } from "./bridge";
import { Options, Sheet } from "./Pop";
import { arrange, Cards, late, sorts, type Acts } from "./cards";
import { dayName, sameDay } from "./useApp";

export type View = { all: boolean; show: "todo" | "waiting" | "done"; day: Date };
// In a group that is named after its day, a card only needs the clock time.
const dayOf = (t: Task) => { const ms = t.status === "done" ? t.done_at : t.due; return ms ? new Date(ms) : undefined; };
const plus = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

export function Tasks({ s, open, act, view, set, add }: { s: State; open: (id: string) => void; act: Acts; view: View; set: (v: Partial<View>) => void; add: () => void }) {
  const [sorting, setSorting] = useState(false);
  const { all, show, day } = view;
  const by: string = s.settings.sort ?? "time", ways = sorts(s);
  const now = sameDay(day, Date.now());
  // Late tasks and tasks without a time belong to today.
  const on = (t: Task, d: Date) => { const today = sameDay(d, Date.now()); return t.due ? sameDay(t.due, d) || (today && late(t)) : today; };
  const sets = {
    todo: s.tasks.filter((t) => t.status === "open" && (all || on(t, day))),
    waiting: s.tasks.filter((t) => t.status === "waiting" && (all || on(t, day) || now)),
    done: s.tasks.filter((t) => t.status === "done" && (all || (!!t.done_at && sameDay(t.done_at, day)))),
  };
  const monday = plus(day, -((day.getDay() + 6) % 7));
  const groups = arrange(sets[show], by, s);
  return (
    <>
      <header className="bar"><h1>Tasks</h1><button id="sort" className="pick" aria-haspopup="dialog" aria-label={"Sort by: " + (ways.find((w) => w[0] === by) ?? ways[0])[1]} onClick={() => setSorting(true)}><ArrowDownUp />{(ways.find((w) => w[0] === by) ?? ways[0])[1]}</button></header>
      <div className="seg" role="group" aria-label="Which days"><button aria-pressed={!all} onClick={() => set({ all: false })}>By day</button><button aria-pressed={all} onClick={() => set({ all: true })}>All days</button></div>
      {!all && <div className="week">
        <header><button className="ib" aria-label="Week before" onClick={() => set({ day: plus(day, -7) })}><ChevronLeft /></button><b aria-live="polite">{day.toLocaleDateString([], { month: "long", year: "numeric" })}</b>{!now && <button className="chip" onClick={() => set({ day: new Date(new Date().setHours(12, 0, 0, 0)) })}>Today</button>}<button className="ib" aria-label="Week after" onClick={() => set({ day: plus(day, 7) })}><ChevronRight /></button></header>
        <div>{Array.from({ length: 7 }, (_, i) => plus(monday, i)).map((d) => { const n = s.tasks.filter((t) => t.status === "open" && on(t, d)).length; return <button key={d.toDateString()} aria-pressed={sameDay(d, day)} aria-label={`${d.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" })}, ${n} to do`} className={sameDay(d, Date.now()) ? "today" : ""} onClick={() => set({ day: d })}><small>{d.toLocaleDateString([], { weekday: "short" }).slice(0, 3)}</small><b>{d.getDate()}</b><i>{Array.from({ length: Math.min(n, 3) }, (_, j) => <u key={j} />)}</i></button>; })}</div>
      </div>}
      <div className="tabs" role="group" aria-label="Show">{([["todo", "To do"], ["waiting", "Waiting"], ["done", "Done"]] as const).map(([k, l]) => <button key={k} aria-pressed={show === k} onClick={() => set({ show: k })}>{l}<b>{sets[k].length}</b></button>)}</div>
      {sets[show].length ? groups.map(([title, list]) => <div key={title}>{title && (groups.length > 1 || all) && <h2 className={"part" + (title === "Late" ? " bad" : "")}>{title}<small>{list.length}</small></h2>}<Cards tasks={list} s={s} open={open} act={act} bare={by === "space" && !!title} day={all ? (by === "time" ? dayOf(list[0]) : undefined) : day} /></div>)
        : <div className="empty"><img src={show === "done" ? "./art/check.webp" : show === "waiting" ? "./art/calendar.webp" : "./art/empty.webp"} alt="" /><h2>{show === "done" ? "Nothing finished yet" : show === "waiting" ? "You are not waiting on anyone" : all ? "Nothing to do" : now ? "Nothing for today" : `Nothing for ${dayName(+day)}`}</h2>
          {show === "todo" && <button className="big" onClick={add}><Plus />Add a task</button>}{show === "waiting" && <p>Open a task and fill in “Waiting on” when someone else has to act first.</p>}</div>}
      {sorting && <Sheet title="Sort tasks by" close={() => setSorting(false)}><Options value={by} options={ways} pick={(value) => { call("setting", { id: "sort", value }); setSorting(false); }} /></Sheet>}
    </>
  );
}
