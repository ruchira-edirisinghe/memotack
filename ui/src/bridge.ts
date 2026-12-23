// The same calls on every platform. The host app answers "native.*"; the shared core answers the rest.
export type Task = {
  id: string; title: string; note?: string; status: "open" | "waiting" | "done" | "dropped"; space?: string; due?: number | null;
  strength?: "gentle" | "persistent" | "alarm"; repeat?: string | null; steps?: { text: string; done: boolean }[]; asked_by?: string;
  waiting_on?: string; colour?: string; now_at?: number | null; sorted?: boolean; created: number; done_at?: number; deleted?: number | null; snoozes?: number;
};
export type FileItem = { id: string; task: string; kind: "voice" | "photo" | "video" | "file"; mime: string; sha: string; bytes: number; seconds?: number; name?: string; keep?: boolean; here: boolean };
export type Space = { id: string; name: string; colour: string; position: number };
export type Peer = { id: string; name: string; last_synced: number; connected: boolean };
export type State = { id: string; device: string; tasks: Task[]; files: FileItem[]; spaces: Space[]; settings: Record<string, any>; profile: { name?: string; picture?: string } | null; peers: Peer[]; pairing: boolean; local: Record<string, any>; server: { url: string | null; on: boolean; status: "off" | "connecting" | "on" | "error"; error: string } };
export type Host = { platform: "android" | "windows" | "browser"; notifications?: boolean; exact?: boolean; fullscreen?: boolean; battery?: boolean; live?: boolean; folder?: string | null; last_backup?: number; has_password?: boolean; version?: string; autostart?: boolean; can_widget?: boolean };

const w = window as any;
const waiting = new Map<number, { ok: (v: any) => void; no: (e: Error) => void }>();
let n = 0;
w.__reply = (id: number, v: any) => {
  const p = waiting.get(id);
  waiting.delete(id);
  v?.error ? p?.no(new Error(v.error)) : p?.ok(v);
};
export const platform: Host["platform"] = w.MemotackHost ? "android" : w.__TAURI__ ? "windows" : "browser";

export async function call<T = any>(what: string, args: object = {}): Promise<T> {
  const input = { do: what, ...args };
  if (platform === "android") return new Promise((ok, no) => { waiting.set(++n, { ok, no }); w.MemotackHost.send(n, JSON.stringify(input)); });
  if (platform === "windows") return w.__TAURI__.core.invoke("call", { input }).catch((e: any) => { throw new Error(String(e)); });
  return (await import("./sample")).answer(input) as T;
}
export function onChange(f: () => void) {
  w.__changed = f;
  if (platform === "windows") w.__TAURI__.event.listen("changed", f);
}
export const fileUrl = (f: { sha: string; mime: string }) =>
  (platform === "windows" ? "http://memofile.localhost/" : "/file/") + f.sha + "?m=" + encodeURIComponent(f.mime);

const b64 = (b: Blob) => new Promise<string>((ok, no) => {
  const r = new FileReader();
  r.onload = () => ok((r.result as string).split(",")[1] ?? "");
  r.onerror = () => no(r.error);
  r.readAsDataURL(b);
});
export const append = async (token: string, b: Blob) => { if (b.size) await call("file_append", { token, data: await b64(b) }); };

export async function saveFile(b: Blob, fields: object): Promise<string> {
  const { token } = await call("file_begin");
  try {
    for (let i = 0; i < b.size; i += 512 * 1024) await append(token, b.slice(i, i + 512 * 1024));
    return (await call("file_end", { token, fields: { mime: b.type || "application/octet-stream", ...fields } })).id;
  } catch (e) {
    await call("file_cancel", { token });
    throw e;
  }
}
/** Redrawn on a canvas, which also removes the location and camera details. */
export async function shrink(b: Blob, most: number): Promise<Blob> {
  const im = await createImageBitmap(b, { imageOrientation: "from-image" });
  const k = Math.min(1, most / Math.max(im.width, im.height));
  const c = Object.assign(document.createElement("canvas"), { width: Math.round(im.width * k), height: Math.round(im.height * k) });
  c.getContext("2d")!.drawImage(im, 0, 0, c.width, c.height);
  return new Promise((ok, no) => c.toBlob((x) => (x ? ok(x) : no(new Error("This picture could not be read."))), "image/jpeg", 0.85));
}
