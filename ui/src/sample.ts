// Example data for looking at the screens in a normal browser. Never used inside the apps.
import type { State, Task } from "./bridge";
const at = (day: number, h: number, m = 0) => { const d = new Date(); d.setDate(d.getDate() + day); d.setHours(h, m, 0, 0); return d.getTime(); };
const t = (id: string, title: string, o: Partial<Task> = {}): Task => ({ id, title, status: "open", created: at(-1, 9), sorted: true, ...o });
const empty = new URLSearchParams(location.search).has("new");
const worst = new URLSearchParams(location.search).has("worst");
let v = 1;
const s: State = {
  id: "me", device: "Browser", pairing: false, local: { onboarded: !empty }, server: { url: null, on: false, status: "off", error: "" }, files: empty ? [] : [{ id: "v", task: "i", kind: "voice", mime: "audio/webm", sha: "x", bytes: 1, seconds: 42, here: true }], settings: empty ? {} : { started: true },
  profile: empty ? null : { name: "Alex" }, spaces: [],
  peers: empty ? [] : [{ id: "p", name: "Example PC", connected: true, last_synced: Date.now() }],
  tasks: empty ? [] : [
    t("a", "Send the banner files to the team", { space: "office", due: at(0, 23, 30), now_at: 1, steps: [{ text: "Export", done: true }, { text: "Check sizes", done: true }, { text: "Send", done: false }], asked_by: "Example person" }),
    t("b", "Call the bank", { space: "personal", due: at(0, 23, 45), strength: "alarm" }), t("c", "Pay the internet bill", { space: "other", due: at(0, 23, 50), repeat: "monthly" }),
    t("d", "Book the dentist", { space: "personal", due: at(1, 10) }), t("e", "Review the project plan", { space: "office", due: at(-1, 15) }),
    t("f", "Ask about the parking pass", { sorted: false }), t("i", "", { sorted: false, created: at(0, 8) }), t("g", "Printer quote", { status: "waiting", waiting_on: "Example shop", space: "office" }), t("h", "Water the plants", { status: "done", done_at: at(0, 8), space: "personal" }),
  ],
};
// Everything that can go wrong with a layout: long words, long names, very many tasks.
if (worst) {
  s.profile = { name: "Wolfeschlegelsteinhausenbergerdorff" };
  s.spaces = [{ id: "office", name: "Marketing and communications department", colour: "green", position: 1 }];
  s.tasks.push(
    t("w1", "Rindfleischetikettierungsüberwachungsaufgabenübertragungsgesetz", { due: at(-2, 9), space: "office", asked_by: "Wolfeschlegelsteinhausenbergerdorff", strength: "alarm", repeat: "weekly", steps: [{ text: "x".repeat(60), done: true }, { text: "Two", done: false }] }),
    t("w2", "Send everybody the updated plan, the pictures from Tuesday, both invoices and the note about the new address before the meeting starts", { due: at(0, 23, 55), space: "office" }),
    t("w3", "A", { due: at(0, 23, 56) }), t("w4", "අම්මාට කතා කරන්න 📞", { due: at(2, 11) }), t("w5", "اتصل بالبنك غدًا", { due: at(3, 11) }),
    ...Array.from({ length: 24 }, (_, i) => t("m" + i, "Task number " + (i + 1), { due: i % 3 ? at(i % 9, 9 + (i % 8)) : null, space: ["office", "personal", "other"][i % 3] })));
}
export function answer(i: any): any {
  const task = s.tasks.find((x) => x.id === i.id);
  const ok = (r: any = {}) => { v++; setTimeout(() => (window as any).__changed?.()); return r; };
  switch (i.do) {
    case "local": s.local[i.id] = i.value; if (i.id === "server") s.server.on = i.value && !!s.server.url; return ok();
    case "server_setup": if (!i.token.startsWith("good")) throw new Error("Cloudflare did not accept this key. Create it again from the link, without changing the permissions."); s.server = { url: "https://memotack.example.workers.dev", on: true, status: "on", error: "" }; return ok({ url: s.server.url });
    case "new_code": s.pairing = true; return ok({ code: "F9S3 QVKN" });
    case "state": return { ...structuredClone(s), tasks: structuredClone(s.tasks).filter((x) => !x.deleted).sort((a, b) => +!!b.now_at - +!!a.now_at || (a.due ?? Infinity) - (b.due ?? Infinity)) };
    case "add": { const id = "n" + v; s.tasks.push({ id, title: "", status: "open", created: Date.now(), ...i.fields }); return ok({ id }); }
    case "set": if (i.kind === "task") Object.assign(task!, i.fields); if (i.kind === "profile") s.profile = { ...s.profile, ...i.fields }; if (i.kind === "space") { const o = s.spaces.find((x) => x.id === i.id); o ? Object.assign(o, i.fields) : s.spaces.push({ id: i.id, ...i.fields }); } return ok();
    case "setting": s.settings[i.id] = i.value; return ok();
    case "done": Object.assign(task!, { status: "done", done_at: Date.now(), now_at: null }); return ok();
    case "undone": Object.assign(task!, { status: i.status ?? "open", done_at: null }); return ok();
    case "snooze": Object.assign(task!, { due: Date.now() + i.minutes * 6e4, now_at: null }); return ok();
    case "new_code": s.pairing = true; return ok({ code: "7KMP 4XRD" });
    case "cancel_code": s.pairing = false; return ok();
    case "bin": return s.tasks.filter((x) => x.deleted);
    case "native.status": return { platform: "browser", notifications: true, exact: true, fullscreen: true, battery: true, live: true, folder: null };
    default: return ok();
  }
}
