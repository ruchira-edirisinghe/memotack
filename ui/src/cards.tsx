import { useEffect, useRef, useState } from "react";
import { AlarmClock, ArrowDownUp, Check, Clock, ListChecks, Paperclip, Repeat, User } from "lucide-react";
import { call, type Space, type State, type Task } from "./bridge";
import { Options, Sheet, type Option } from "./Pop";
import { dayName, sameDay, time, when } from "./useApp";

export type Say = (text: string, undo?: () => unknown) => void;

// The card colours. The core hands them out in the same order, so neighbours are easy to tell apart.
export const TINTS: Option[] = [["lilac", "Violet"], ["teal", "Teal"], ["coral", "Rust"], ["blue", "Blue"], ["rose", "Rose"], ["green", "Green"], ["amber", "Gold"], ["black", "Graphite"]].map(([c, l]) => [c, l, undefined, c]);
const known = (c?: string) => TINTS.some((x) => x[0] === c);
/** A task's own colour. Tasks from before 0.3 have none saved, so they take turns. */
export function tintOf(t: Task, s: State): string {
  if (known(t.colour)) return t.colour!;
  const old = s.tasks.filter((x) => !known(x.colour)).sort((a, b) => a.created - b.created || (a.id < b.id ? -1 : 1));
  return TINTS[Math.max(0, old.findIndex((x) => x.id === t.id)) % TINTS.length][0];
}

export const name = (t: Task, s: State) => t.title || ({ voice: "Voice note", photo: "Photo", video: "Video", file: "File" } as const)[s.files.find((f) => f.task === t.id)?.kind ?? "voice"];
export const late = (t: Task) => t.status === "open" && !!t.due && t.due < Date.now();
/** The one line under a title. Inside a day only the clock time is needed. */
export function whenLine(t: Task, day?: Date) {
  const at = (ms: number) => (day && sameDay(ms, day) ? time(ms) : when(ms));
  if (t.status === "done") return t.done_at ? "Done " + at(t.done_at) : "Done";
  if (t.status === "waiting") return "Waiting on " + (t.waiting_on || "someone") + (t.due ? ", " + at(t.due) : "");
  return t.due ? at(t.due) : "Any time";
}

/** Opens a task again, also as the task for now if it was that. */
export const unfinish = (t: Task) => call("undone", { id: t.id, status: t.status }).then(() => t.now_at && call("set", { kind: "task", id: t.id, fields: { now_at: t.now_at } }));

/** Everything a card can do, each with a way back. */
export function acts(s: State, say: Say) {
  const put = (id: string, fields: Partial<Task>) => call("set", { kind: "task", id, fields }).catch((e) => say(e.message));
  return {
    put,
    finish: (t: Task) => call("done", { id: t.id }).then(() => say("Done: " + name(t, s), () => unfinish(t)), (e) => say(e.message)),
    reopen: (t: Task) => call("undone", { id: t.id, status: t.waiting_on ? "waiting" : "open" }).then(() => say("Open again: " + name(t, s)), (e) => say(e.message)),
    snooze: (t: Task) => {
      const minutes = s.settings.snooze ?? 10;
      return call("snooze", { id: t.id, minutes }).then(() => say("Snoozed until " + time(Date.now() + minutes * 6e4), () => put(t.id, { due: t.due ?? null, now_at: t.now_at ?? null, snoozes: t.snoozes ?? 0 })), (e) => say(e.message));
    },
    remove: (t: Task) => put(t.id, { deleted: Date.now() }).then(() => say("Moved to the bin for 30 days", () => put(t.id, { deleted: null }))),
    place: (t: Task, x: Space) => put(t.id, { space: x.id, sorted: true }).then(() => say(`Moved to ${x.name}`, () => put(t.id, { space: t.space ?? null, sorted: !!t.sorted } as Partial<Task>))),
  };
}
export type Acts = ReturnType<typeof acts>;

export const sorts = (s: State): Option[] => [
  ["time", "Time", "Late first, then the soonest. No time comes last."], ["new", "Newest first", "What you added last is on top."],
  ["strong", "Loudest reminder", "Alarms first, then repeating reminders."], ["space", "Space", s.spaces.map((x) => x.name).join(", ")], ["name", "Name", "A to Z"],
];
/** The button at the top that shows the order, and the pop-up to change it. The choice is remembered as a setting. */
export function Sorter({ k, value, options, title }: { k: string; value: string; options: Option[]; title: string }) {
  const [open, setOpen] = useState(false), now = (options.find((o) => o[0] === value) ?? options[0])[1];
  return <><button id="sort" className="pick" aria-haspopup="dialog" aria-label={"Sort by: " + now} onClick={() => setOpen(true)}><ArrowDownUp />{now}</button>
    {open && <Sheet title={title} close={() => setOpen(false)}><Options value={value} options={options} pick={(v) => { call("setting", { id: k, value: v }); setOpen(false); }} /></Sheet>}</>;
}

/** Puts tasks in the chosen order, in groups with a heading where that helps. */
export function arrange(tasks: Task[], by: string, s: State): [string, Task[]][] {
  const list = [...tasks], done = list.every((t) => t.status === "done");
  const soon = (a: Task, b: Task) => done ? (b.done_at ?? 0) - (a.done_at ?? 0) : (a.due ?? Infinity) - (b.due ?? Infinity) || a.created - b.created;
  const fixed = (order: (t: Task) => number) => (a: Task, b: Task) => order(a) - order(b) || soon(a, b) || 0;
  if (by === "new") return [["", list.sort((a, b) => b.created - a.created)]];
  if (by === "name") return [["", list.sort((a, b) => name(a, s).localeCompare(name(b, s), undefined, { numeric: true, sensitivity: "base" }))]];
  if (by === "strong") return [["", list.sort(fixed((t) => (t.due ? ["alarm", "persistent", "gentle"].indexOf(t.strength ?? s.settings.strength ?? "persistent") : 9)))]];
  const group = by === "space" ? (t: Task) => s.spaces.find((x) => x.id === t.space)?.name ?? "No space yet"
    : (t: Task) => (done ? (t.done_at ? dayName(t.done_at) : "Done") : late(t) ? "Late" : t.due ? dayName(t.due) : "Any time");
  const place = (t: Task) => { const i = s.spaces.findIndex((x) => x.id === t.space); return i < 0 ? 99 : i; };
  const out = new Map<string, Task[]>();
  for (const t of list.sort(by === "space" ? fixed(place) : soon)) { const g = group(t); out.set(g, [...(out.get(g) ?? []), t]); }
  return [...out];
}

/** One task as a card: tick it off on the left, open it anywhere else. */
export function Card({ t, s, open, act, day, bare }: { t: Task; s: State; open: (id: string) => void; act: Acts; day?: Date; bare?: boolean }) {
  const files = s.files.filter((f) => f.task === t.id).length, steps = t.steps?.length ?? 0, done = t.status === "done";
  const space = s.spaces.find((x) => x.id === t.space);
  return <li className={`card-t c-${tintOf(t, s)}${done ? " did" : ""}`}>
    <button className={"tick" + (done ? " on" : "")} aria-label={(done ? "Open again: " : "Finish ") + name(t, s)} onClick={() => (done ? act.reopen(t) : act.finish(t))}><Check /></button>
    <button className="body" onClick={() => open(t.id)}><b>{name(t, s)}</b>
      <span className="meta">{late(t) && <em>Late</em>}<span>{t.status === "waiting" ? <User /> : t.strength === "alarm" && t.due && !done ? <AlarmClock aria-label="Alarm" /> : <Clock />}{whenLine(t, late(t) ? undefined : day)}</span>
        {space && t.sorted && !bare && <span>{space.name}</span>}
        {steps > 0 && <span><ListChecks aria-label="Steps" />{t.steps!.filter((x) => x.done).length}/{steps}</span>}
        {t.repeat && !done && <span><Repeat aria-label="Repeats" /></span>}{files > 0 && <span><Paperclip aria-label="Attachments" />{files}</span>}</span></button>
  </li>;
}
export const Cards = ({ tasks, ...p }: { tasks: Task[]; s: State; open: (id: string) => void; act: Acts; day?: Date; bare?: boolean }) => <ul className="cards">{tasks.map((t) => <Card key={t.id} t={t} {...p} />)}</ul>;

/** The short message at the bottom. It sits above every pop-up, and stays longer when it can be undone. */
export function Toast({ msg, clear }: { msg: { text: string; undo?: () => unknown } | null; clear: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current as any;
    if (!msg || !el) return;
    el.setAttribute("popover", "manual");
    try { el.hidePopover?.(); } catch { /* it was not showing */ }
    try { el.showPopover?.(); } catch { /* older WebView: it still shows, under pop-ups */ }
    const i = setTimeout(clear, msg.undo ? 7000 : 4000);
    return () => clearTimeout(i);
  }, [msg]);
  return <div className="toast" role="status" ref={ref} hidden={!msg}>{msg && <div><span>{msg.text}</span>{msg.undo && <button onClick={() => { msg.undo!(); clear(); }}>Undo</button>}</div>}</div>;
}
