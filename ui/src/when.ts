const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
/** Finds a time in plain words: "call bank tomorrow 4pm" gives the title "call bank" and the time. */
export function readWhen(text: string, now = new Date()): { title: string; due: number | null } {
  let t = " " + text + " ";
  const take = (r: RegExp) => { const m = t.match(r); if (m) t = t.replace(m[0], " "); return m; };
  const rel = take(/\sin (\d{1,3}) ?(min(?:ute)?s?|h(?:ou)?rs?|days?)(?=\s)/i);
  const clean = () => t.replace(/\s+/g, " ").trim() || text.trim();
  if (rel) {
    const k = /^m/i.test(rel[2]) ? 6e4 : /^h/i.test(rel[2]) ? 36e5 : 864e5;
    return { title: clean(), due: now.getTime() + +rel[1] * k };
  }
  const day = take(/\s(?:on |next )?(today|tonight|tomorrow|(?:sun|mon|tues|wednes|thurs|fri|satur)day)(?=\s)/i)?.[1].toLowerCase();
  const at = take(/\s(?:at )?(\d{1,2})(?:[:.](\d{2}))? ?(am|pm)(?=\s)/i) ?? take(/\s(?:at )?([01]?\d|2[0-3]):([0-5]\d)()(?=\s)/i) ?? take(/\sat ([1-9]|1\d|2[0-3])()()(?=\s)/i);
  if (!day && !at) return { title: text.trim(), due: null };
  const d = new Date(now);
  let h = at ? +at[1] : day === "tonight" ? 20 : 9;
  if (at?.[3]) h = (h % 12) + (/pm/i.test(at[3]) ? 12 : 0);
  else if (at && !at[2] && h < 8) h += 12; // "at 4" means the afternoon
  if (h > 23 || (at?.[2] && +at[2] > 59)) return { title: text.trim(), due: null };
  d.setHours(h, at?.[2] ? +at[2] : 0, 0, 0);
  if (day === "tomorrow") d.setDate(d.getDate() + 1);
  else if (day && DAYS.includes(day)) d.setDate(d.getDate() + ((DAYS.indexOf(day) - d.getDay() + 7) % 7 || 7));
  else if (d <= now) day ? d.setTime(now.getTime() + 36e5) : d.setDate(d.getDate() + 1);
  return { title: clean(), due: d.getTime() };
}
