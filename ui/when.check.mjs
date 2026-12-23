import { readWhen } from "./src/when.ts";
const now = new Date(2026, 11, 23, 14, 0); // Wednesday
const f = (s) => { const r = readWhen(s, now); return r.title + " | " + (r.due ? new Date(r.due).toString().slice(0, 21) : "-"); };
const want = { "call bank tomorrow 4pm": "call bank | Thu Dec 24 2026 16:00", "pay bill at 5": "pay bill | Wed Dec 23 2026 17:00", "gym 7:30": "gym | Thu Dec 24 2026 07:30", "tea in 20 min": "tea | Wed Dec 23 2026 14:20", "report on friday": "report | Fri Dec 25 2026 09:00", "meet wednesday 10am": "meet | Wed Dec 30 2026 10:00", "buy 2 apples": "buy 2 apples | -", "read chapter 12": "read chapter 12 | -", "call 0771234567": "call 0771234567 | -", "movie tonight": "movie | Wed Dec 23 2026 20:00", "lunch 12pm tomorrow": "lunch | Thu Dec 24 2026 12:00", "tomorrow": "tomorrow | Thu Dec 24 2026 09:00", "sync at 13:45 with team": "sync with team | Thu Dec 24 2026 13:45" };
let bad = 0;
for (const [k, v] of Object.entries(want)) if (f(k) !== v) { bad++; console.log("WRONG", k, "->", f(k)); }
console.log(bad ? bad + " wrong" : "all " + Object.keys(want).length + " dates right");
process.exit(bad ? 1 : 0);
