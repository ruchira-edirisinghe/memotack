import { useCallback, useEffect, useRef, useState } from "react";
import { call, onChange, platform, type Host, type Space, type State } from "./bridge";

export const SPACES: Space[] = [
  { id: "personal", name: "Personal", colour: "lilac", position: 0 },
  { id: "office", name: "Office", colour: "green", position: 1 },
  { id: "other", name: "Other", colour: "black", position: 2 },
];
// Light or dark: the user's choice, or the device's when they have not chosen.
// Android tells us the device's own mode, because its WebView does not always report it.
let choice = "system";
let device = platform === "android" ? document.documentElement.dataset.theme : undefined;
function paint() {
  const d = document.documentElement;
  const t = choice === "system" ? device : choice;
  t ? (d.dataset.theme = t) : delete d.dataset.theme;
}
(window as any).__dark = (on: boolean) => { device = on ? "dark" : "light"; paint(); };
export const isDark = () => (document.documentElement.dataset.theme ?? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")) === "dark";
export function useApp(minimum: number) {
  const [s, setS] = useState<State | null>(null);
  const [host, setHost] = useState<Host | null>(null);
  const [, tick] = useState(0);
  const busy = useRef(false);
  const again = useRef(false);
  const load = useCallback(async () => {
    if (busy.current) { again.current = true; return; }
    busy.current = true;
    do {
      again.current = false;
      const x = await call<State>("state");
      // The three starting spaces exist without being saved, so two new devices never make doubles.
      x.spaces = SPACES.map((d) => ({ ...d, ...x.spaces.find((y) => y.id === d.id) })).concat(x.spaces.filter((y) => !SPACES.some((d) => d.id === y.id))).sort((a, b) => a.position - b.position);
      setS(x);
    } while (again.current);
    busy.current = false;
  }, []);
  const loadHost = useCallback(() => call<Host>("native.status").then(setHost), []);
  useEffect(() => {
    onChange(load);
    const back = () => { if (!document.hidden) { load(); loadHost(); } };
    document.addEventListener("visibilitychange", back);
    window.addEventListener("focus", loadHost);
    const i = setInterval(() => tick((x) => x + 1), 30_000);
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    Promise.all([load(), loadHost(), new Promise((r) => setTimeout(r, still ? 0 : minimum))]).then(() => {
      const p = document.getElementById("preload");
      p?.classList.add("out");
      setTimeout(() => p?.remove(), 320);
    }).catch((e) => { const b = document.querySelector("#preload b"); if (b) b.textContent = "Could not open: " + e.message; });
    return () => clearInterval(i);
  }, []);
  useEffect(() => {
    if (!s) return;
    const d = document.documentElement;
    choice = s.settings.theme ?? "system";
    paint();
    d.dataset.accent = s.settings.accent ?? "lilac";
    d.style.fontSize = 16 * (s.settings.text_size ?? 1) + "px";
    d.classList.toggle("still", !!s.settings.less_motion);
  }, [s]);
  return { s, host, loadHost };
}
export const time = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
export const sameDay = (a: number | Date, b: number | Date) => new Date(a).toDateString() === new Date(b).toDateString();
export function dayName(ms: number) {
  const d = Math.round((new Date(ms).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 864e5);
  return d === 0 ? "Today" : d === 1 ? "Tomorrow" : d === -1 ? "Yesterday" : new Date(ms).toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" });
}
export const when = (ms: number) => `${dayName(ms)}, ${time(ms)}`;
/** Whether this device writes 4:00 PM instead of 16:00. */
export const twelve = !!new Intl.DateTimeFormat([], { hour: "numeric" }).resolvedOptions().hour12;
