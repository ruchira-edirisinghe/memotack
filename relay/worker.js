// The optional Memotack server. It keeps encrypted changes and files until your other devices collect them.
// It never sees the key, so it cannot read anything it stores.
// The first device that connects owns it. Every later device needs the same key, or a pairing code.
import { DurableObject } from "cloudflare:workers";

const PAIR_MS = 5 * 60_000;
const PAGE = 400_000; // characters per answer
const FILE = /^[0-9a-f]{64}$/;

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (path === "/") return new Response("The Memotack server is running. Add this address in the Memotack app.");
    const socket = (path === "/sync" || path === "/join") && request.headers.get("Upgrade") === "websocket";
    if (!socket && !/^\/mail\/[0-9a-f]{32}$/.test(path)) return new Response("Not found", { status: 404 });
    return env.BOX.get(env.BOX.idFromName("memotack")).fetch(request);
  },
};

// The other side may have just left.
const send = (ws, o) => { try { ws?.send(JSON.stringify(o)); } catch {} };
const hash = async (s) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join("");

export class Box extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS me(k TEXT PRIMARY KEY, v TEXT);
      CREATE TABLE IF NOT EXISTS item(seq INTEGER PRIMARY KEY AUTOINCREMENT, tag TEXT UNIQUE, body TEXT);
      CREATE TABLE IF NOT EXISTS mail(id TEXT PRIMARY KEY, body TEXT);
      CREATE TABLE IF NOT EXISTS piece(name TEXT, part INTEGER, parts INTEGER, body TEXT, PRIMARY KEY(name, part));`);
    // Setting the server up again from the app starts it empty, which is the way back in after losing every device.
    if (env.RESET && env.RESET !== this.get("reset")) { this.wipe(); this.sql.exec("DELETE FROM me"); this.put("reset", env.RESET); }
    // Answers keep-alives without waking the object, so idle devices cost nothing.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }
  get(k) { return this.sql.exec("SELECT v FROM me WHERE k=?", k).toArray()[0]?.v; }
  put(k, v) { this.sql.exec("INSERT INTO me VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", k, v); }
  wipe() { this.sql.exec("DELETE FROM item; DELETE FROM piece; DELETE FROM mail;"); }
  head() { return this.sql.exec("SELECT COALESCE(MAX(seq),0) n FROM item").one().n; }
  hello() { return JSON.stringify({ op: "hello", v: 1, epoch: this.get("epoch"), head: this.head() }); }

  async fetch(request) {
    const path = new URL(request.url).pathname;
    // After a key change, each remaining device finds the new key here, sealed so only it can open it.
    if (path.startsWith("/mail/")) {
      const r = this.sql.exec("SELECT body FROM mail WHERE id=?", path.slice(6)).toArray()[0];
      return new Response(r?.body ?? "", { status: r ? 200 : 404 });
    }
    const joining = path === "/join";
    if (joining) {
      if (!(Number(this.get("pair_until")) > Date.now()) || !this.host()) return new Response("No device is showing a code", { status: 409 });
      if (this.ctx.getWebSockets("join").length >= 3) return new Response("Busy", { status: 429 });
    } else {
      const token = (request.headers.get("Authorization") ?? "").replace("Bearer ", "");
      if (!/^[0-9a-f]{64}$/.test(token)) return new Response("Missing key", { status: 401 });
      const h = await hash(token);
      if (!this.get("owner")) { this.put("owner", h); this.put("epoch", crypto.randomUUID()); }
      if (this.get("owner") !== h) return new Response("This server belongs to another key", { status: 403 });
    }
    const [mine, theirs] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(theirs, [joining ? "join" : "device"]);
    theirs.serializeAttachment({ id: crypto.randomUUID(), joining });
    if (!joining) theirs.send(this.hello());
    return new Response(null, { status: 101, webSocket: mine });
  }

  // The device showing a code is remembered by its id, because tags cannot change after accepting.
  host() { const id = this.get("pair_host"); return this.ctx.getWebSockets("device").find((w) => w.deserializeAttachment()?.id === id); }

  async webSocketMessage(ws, text) {
    const who = ws.deserializeAttachment();
    let m;
    try { m = JSON.parse(text); } catch { return ws.close(1008, "bad message"); }
    const say = (o) => send(ws, o);
    // A joining device can do one thing: exchange pairing messages with the device showing the code.
    if (who.joining) {
      const host = this.host();
      if (!host || typeof m.body !== "string" || m.body.length > 4000 || who.used) return ws.close(1008, "not allowed");
      ws.serializeAttachment({ ...who, used: true });
      return send(host, { op: "knock", from: who.id, body: m.body });
    }
    switch (m.op) {
      case "pull": {
        const items = [];
        let size = 0, more = false;
        for (const r of this.sql.exec("SELECT seq, body FROM item WHERE seq>? ORDER BY seq LIMIT 1000", m.after)) {
          if (size > PAGE) { more = true; break; }
          items.push([r.seq, r.body]);
          size += r.body.length;
        }
        return say({ op: "items", items, more: more || items.length === 1000 });
      }
      case "push": {
        const before = this.head();
        this.ctx.storage.transactionSync(() => { for (const [tag, body] of m.items) this.sql.exec("INSERT INTO item(tag, body) VALUES(?,?) ON CONFLICT(tag) DO NOTHING", tag, body); });
        const head = this.head();
        say({ op: "pushed", before, head });
        if (head > before) this.tell(ws);
        return;
      }
      case "names": return say({ op: "names", names: this.sql.exec("SELECT name, parts, COUNT(*) n FROM piece GROUP BY name").toArray().filter((r) => r.n === r.parts).map((r) => r.name) });
      case "put": {
        if (!FILE.test(m.name) || !(m.parts > 0 && m.parts < 2000 && m.part >= 0 && m.part < m.parts)) return ws.close(1008, "bad file");
        this.sql.exec("INSERT OR REPLACE INTO piece VALUES(?,?,?,?)", m.name, m.part, m.parts, m.body);
        say({ op: "put", part: m.part });
        if (m.part === m.parts - 1) this.tell(ws);
        return;
      }
      case "get": {
        const r = this.sql.exec("SELECT parts, body FROM piece WHERE name=? AND part=?", m.name, m.part).toArray()[0];
        return say({ op: "part", part: m.part, parts: r?.parts ?? 0, body: r?.body ?? "" });
      }
      case "drop": for (const n of m.names) this.sql.exec("DELETE FROM piece WHERE name=?", n); return say({ op: "dropped" });
      case "pair": this.put("pair_until", m.on ? String(Date.now() + PAIR_MS) : "0"); this.put("pair_host", who.id); return say({ op: "pair" });
      case "answer": {
        const j = this.ctx.getWebSockets("join").find((w) => w.deserializeAttachment()?.id === m.to);
        send(j, { op: "answer", body: m.body });
        return say({ op: "answered" });
      }
      // Starts empty with a new key. Everyone holding only the old key is locked out.
      case "reset": {
        if (!/^[0-9a-f]{64}$/.test(m.token)) return ws.close(1008, "bad key");
        const h = await hash(m.token);
        this.wipe();
        for (const [id, body] of m.mail) this.sql.exec("INSERT INTO mail VALUES(?,?)", id, body);
        this.put("owner", h); this.put("epoch", crypto.randomUUID()); this.put("pair_until", "0");
        say({ op: "reset" });
        for (const w of this.ctx.getWebSockets()) if (w !== ws) w.close(4003, "key changed");
        return ws.close(1000, "done");
      }
      default: ws.close(1008, "unknown");
    }
  }
  tell(from) { for (const w of this.ctx.getWebSockets("device")) if (w !== from) send(w, { op: "new" }); }
  webSocketClose(ws, code) { try { ws.close(code === 1006 || code === 1005 ? 1000 : code); } catch {} }
  webSocketError() {}
}
