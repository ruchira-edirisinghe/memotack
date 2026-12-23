// Example data for looking at the screens in a normal browser. Never used inside the apps.
import type { State, Task } from "./bridge";
const at = (day: number, h: number, m = 0) => { const d = new Date(); d.setDate(d.getDate() + day); d.setHours(h, m, 0, 0); return d.getTime(); };
const t = (id: string, title: string, o: Partial<Task> = {}): Task => ({ id, title, status: "open", created: at(-1, 9), sorted: true, ...o });
const empty = new URLSearchParams(location.search).has("new");
let v = 1;
const s: State = {
  id: "me", device: "Browser", pairing: false, local: { onboarded: !empty }, server: { url: null, on: false, status: "off", error: "" }, files: [], settings: empty ? {} : { started: true },
  profile: empty ? null : { name: "Alex" }, spaces: [],
  peers: empty ? [] : [{ id: "p", name: "Example PC", connected: true, last_synced: Date.now() }],
  tasks: empty ? [] : [
    t("a", "Send the banner files to the team", { space: "office", due: at(0, 23, 30), now_at: 1, steps: [{ text: "Export", done: true }, { text: "Check sizes", done: true }, { text: "Send", done: false }], asked_by: "Example person" }),
    t("b", "Call the bank", { space: "personal", due: at(0, 23, 45), strength: "alarm" }), t("c", "Pay the internet bill", { space: "other", due: at(0, 23, 50), repeat: "monthly" }),
    t("d", "Book the dentist", { space: "personal", due: at(1, 10) }), t("e", "Review the project plan", { space: "office", due: at(-1, 15) }),
    t("f", "Voice note", { sorted: false }), t("g", "Printer quote", { status: "waiting", waiting_on: "Example shop", space: "office" }), t("h", "Water the plants", { status: "done", done_at: at(0, 8), space: "personal" }),
  ],
};
export function answer(i: any): any {
  const task = s.tasks.find((x) => x.id === i.id);
  const ok = (r: any = {}) => { v++; setTimeout(() => (window as any).__changed?.()); return r; };
  switch (i.do) {
    case "local": s.local[i.id] = i.value; if (i.id === "server") s.server.on = i.value && !!s.server.url; return ok();
    case "server_setup": if (!i.token.startsWith("good")) throw new Error("Cloudflare did not accept this key. Create it again from the link, without changing the permissions."); s.server = { url: "https://memotack.example.workers.dev", on: true, status: "on", error: "" }; return ok({ url: s.server.url });
    case "new_code": s.pairing = true; return ok({ code: "F9S3 QVKN" });
    case "state": return structuredClone(s);
    case "add": { const id = "n" + v; s.tasks.push({ id, title: "", status: "open", created: Date.now(), ...i.fields }); return ok({ id }); }
    case "set": if (i.kind === "task") Object.assign(task!, i.fields); if (i.kind === "profile") s.profile = { ...s.profile, ...i.fields }; if (i.kind === "space") { const o = s.spaces.find((x) => x.id === i.id); o ? Object.assign(o, i.fields) : s.spaces.push({ id: i.id, ...i.fields }); } s.tasks = s.tasks.filter((x) => !x.deleted); return ok();
    case "setting": s.settings[i.id] = i.value; return ok();
    case "done": Object.assign(task!, { status: "done", done_at: Date.now() }); return ok();
    case "snooze": task!.due = Date.now() + i.minutes * 6e4; return ok();
    case "new_code": s.pairing = true; return ok({ code: "7KMP 4XRD" });
    case "cancel_code": s.pairing = false; return ok();
    case "bin": return [];
    case "native.status": return { platform: "browser", notifications: true, exact: true, fullscreen: true, battery: true, live: true, folder: null };
    default: return ok();
  }
}
