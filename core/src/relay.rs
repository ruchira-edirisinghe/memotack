//! Sync through the user's own Cloudflare server.
//!
//! Every change and file piece is sealed with a key that only the user's devices have. The server
//! stores the sealed pieces in order and tells the other devices when something new arrives.
use crate::files::hex;
use crate::store::{gone, now_ms, random_hex, Change, Core, Seen};
use anyhow::{anyhow, bail, ensure, Context, Result};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use chacha20poly1305::{aead::{Aead, Payload}, KeyInit, XChaCha20Poly1305, XNonce};
use polling::{Event, Events, Poller};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use spake2::{Ed25519Group, Identity, Password, Spake2};
use std::collections::HashSet;
use std::io::ErrorKind;
use std::net::{TcpStream, ToSocketAddrs};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use tungstenite::client::IntoClientRequest;
use tungstenite::stream::MaybeTlsStream;
use tungstenite::{Error as WsError, HandshakeError, Message, WebSocket};

/// The server itself, so the app can put it on the user's own Cloudflare account.
const WORKER: &str = include_str!("../../relay/worker.js");
const CLOUDFLARE: &str = "https://api.cloudflare.com/client/v4";
const PIECE: u64 = 256 * 1024;
const SEAL: &str = "Noise_X_25519_ChaChaPoly_BLAKE2s";

/// What one device tells another so both use the same server. The newest one wins.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub(crate) struct Offer {
    pub url: String,
    pub key: String,
    pub at: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct Saved {
    #[serde(flatten)]
    offer: Offer,
    epoch: String,
    cursor: i64,
}

pub(crate) struct Relay {
    poller: Poller,
    started: AtomicBool,
    /// Counts reasons to stop waiting and try again.
    again: Mutex<u64>,
    wake: Condvar,
    status: Mutex<(&'static str, String)>,
}

impl Relay {
    pub fn new() -> Result<Relay> {
        Ok(Relay { poller: Poller::new()?, started: AtomicBool::new(false), again: Mutex::new(0), wake: Condvar::new(), status: Mutex::new(("off", String::new())) })
    }
    /// New data to send. Wakes an open connection only.
    pub fn nudge(&self) {
        let _ = self.poller.notify();
    }
}

type Ws = WebSocket<MaybeTlsStream<TcpStream>>;

/// An open connection with the TCP stream kept beside it, to switch between waiting and talking.
struct Line {
    ws: Ws,
    tcp: TcpStream,
    fresh: bool,
    knocks: Vec<Value>,
    heard: Instant,
}

struct Keys {
    seal: XChaCha20Poly1305,
    tag: [u8; 32],
    token: String,
}

fn derive(key: &str, what: &str) -> [u8; 32] {
    Sha256::new().chain_update(b"memotack server v1 ").chain_update(what).chain_update(b" ").chain_update(key).finalize().into()
}

impl Keys {
    fn new(key: &str) -> Keys {
        Keys { seal: XChaCha20Poly1305::new((&derive(key, "seal")).into()), tag: derive(key, "tag"), token: hex(&derive(key, "token")) }
    }
    /// A name the server can compare but not understand.
    fn name(&self, what: &str) -> String {
        hex(&Sha256::new().chain_update(self.tag).chain_update(what).finalize())
    }
}

fn close(k: &XChaCha20Poly1305, name: &str, plain: &[u8]) -> Result<String> {
    let mut out = [0u8; 24].to_vec();
    getrandom::getrandom(&mut out).map_err(|e| anyhow!("{e}"))?;
    let c = k.encrypt(XNonce::from_slice(&out), Payload { msg: plain, aad: name.as_bytes() }).map_err(|_| anyhow!("could not encrypt"))?;
    out.extend(c);
    Ok(B64.encode(out))
}

fn unclose(k: &XChaCha20Poly1305, name: &str, body: &str) -> Result<Vec<u8>> {
    let b = B64.decode(body)?;
    ensure!(b.len() > 24, "too short");
    k.decrypt(XNonce::from_slice(&b[..24]), Payload { msg: &b[24..], aad: name.as_bytes() }).map_err(|_| anyhow!("could not decrypt"))
}

fn unhex(s: &str) -> Result<Vec<u8>> {
    ensure!(s.len() % 2 == 0 && s.is_ascii(), "bad hex");
    (0..s.len()).step_by(2).map(|i| Ok(u8::from_str_radix(&s[i..i + 2], 16)?)).collect()
}

/// Accepts what people paste. Plain http is allowed only for a server on this same device, for testing.
fn tidy(url: &str) -> Result<String> {
    let u = url.trim().trim_end_matches('/');
    let (scheme, host) = u.split_once("://").unwrap_or(("https", u));
    let local = host.split(':').next().is_some_and(|h| h == "127.0.0.1" || h == "localhost");
    ensure!(scheme == "https" || (scheme == "http" && local), "The address must start with https://");
    ensure!(!host.is_empty() && host.bytes().all(|b| b.is_ascii_alphanumeric() || b".-:".contains(&b)) && (local || host.contains('.')), "This is not a server address");
    Ok(format!("{scheme}://{}", host.to_ascii_lowercase()))
}

fn dial(url: &str, path: &str, token: Option<&str>) -> Result<Line> {
    #[allow(deprecated)] // ring builds for Android without extra tools
    let _ = rustls::crypto::ring::default_provider().install_default();
    let host = url.split_once("://").context("bad address")?.1;
    let secure = url.starts_with("https");
    let addr = if host.contains(':') { host.to_string() } else { format!("{host}:{}", if secure { 443 } else { 80 }) };
    let mut last = anyhow!("The server could not be found. Check the address and your internet connection.");
    let mut tcp = None;
    for a in addr.to_socket_addrs().map_err(|_| anyhow!("The server could not be found. Check the address and your internet connection."))? {
        match TcpStream::connect_timeout(&a, Duration::from_secs(10)) {
            Ok(s) => {
                tcp = Some(s);
                break;
            }
            Err(_) => last = anyhow!("The server did not answer."),
        }
    }
    let tcp = tcp.ok_or(last)?;
    tcp.set_nodelay(true)?;
    tcp.set_read_timeout(Some(Duration::from_secs(30)))?;
    tcp.set_write_timeout(Some(Duration::from_secs(60)))?;
    let mut req = format!("{}://{host}{path}", if secure { "wss" } else { "ws" }).into_client_request()?;
    if let Some(t) = token {
        req.headers_mut().insert("Authorization", format!("Bearer {t}").parse()?);
    }
    match tungstenite::client_tls(req, tcp.try_clone()?) {
        Ok((ws, _)) => Ok(Line { ws, tcp, fresh: true, knocks: vec![], heard: Instant::now() }),
        Err(HandshakeError::Failure(WsError::Http(r))) => bail!(Refused(r.status().as_u16())),
        Err(e) => bail!("The server did not answer as expected: {e}"),
    }
}

#[derive(Debug)]
struct Refused(u16);
impl std::fmt::Display for Refused {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self.0 {
            403 => "This server uses a different key now. Add this device again with a code.",
            409 => "No device is showing a code. Open Add a device on the other one first.",
            404 => "This address is not a Memotack server.",
            _ => "The server refused the connection.",
        })
    }
}
impl std::error::Error for Refused {}

impl Line {
    fn read(&mut self) -> Result<Option<Value>> {
        loop {
            match self.ws.read() {
                Ok(Message::Text(t)) => {
                    self.heard = Instant::now();
                    if t.as_str() == "pong" {
                        continue;
                    }
                    let v: Value = serde_json::from_str(&t)?;
                    match v["op"].as_str() {
                        Some("new") => self.fresh = true,
                        Some("knock") => self.knocks.push(v),
                        _ => return Ok(Some(v)),
                    }
                }
                Ok(Message::Close(_)) => bail!("The server closed the connection."),
                Ok(_) => {}
                Err(WsError::Io(e)) if e.kind() == ErrorKind::WouldBlock => return Ok(None),
                Err(e) => bail!("The connection was lost: {e}"),
            }
        }
    }

    fn ask(&mut self, q: Value, reply: &str) -> Result<Value> {
        self.ws.send(Message::Text(q.to_string()))?;
        let v = self.read()?.context("The server took too long.")?;
        ensure!(v["op"] == reply, "The server sent an unexpected answer.");
        Ok(v)
    }

    /// Sleeps until the server says something, this device has something new, or a keep-alive is due.
    fn idle(&mut self, p: &Poller) -> Result<()> {
        self.tcp.set_nonblocking(true)?;
        let early = self.read()?.is_some() || self.fresh || !self.knocks.is_empty();
        if !early {
            p.modify(&self.tcp, Event::readable(1))?;
            let quiet = p.wait(&mut Events::new(), Some(Duration::from_secs(55)))? == 0;
            self.read()?;
            self.tcp.set_nonblocking(false)?;
            // Woken by local news as well as by silence, so the clock decides about the keep-alive.
            if quiet && self.heard.elapsed() > Duration::from_secs(50) {
                ensure!(self.heard.elapsed() < Duration::from_secs(150), "The connection went quiet.");
                self.ws.send(Message::Text("ping".into()))?;
            }
        }
        self.tcp.set_nonblocking(false)?;
        Ok(())
    }
}

/// Progress of the files going up and down on one connection.
#[derive(Default)]
struct Files {
    names: HashSet<String>,
    up: Option<(String, u64, u64)>,
    down: Option<String>,
}

impl Core {
    fn saved(&self) -> Result<Option<Saved>> {
        Ok(self.me("relay")?.and_then(|v| serde_json::from_value(v).ok()))
    }

    fn save(&self, s: &Saved) -> Result<()> {
        self.set_me("relay", &serde_json::to_value(s)?)
    }

    fn relay_on(&self) -> bool {
        self.local().get("server") != Some(&json!(false))
    }

    pub(crate) fn relay_state(&self) -> Value {
        let s = self.relay.status.lock().unwrap().clone();
        let url = self.saved().ok().flatten().map(|s| s.offer.url);
        json!({"url": url, "on": url.is_some() && self.relay_on(), "status": s.0, "error": s.1})
    }

    fn status(&self, s: &'static str, error: String) {
        let mut g = self.relay.status.lock().unwrap();
        if g.0 != s || g.1 != error {
            *g = (s, error);
            drop(g);
            self.bump();
        }
    }

    pub(crate) fn relay_offer(&self) -> Result<Option<Offer>> {
        Ok(self.saved()?.map(|s| s.offer).filter(|_| self.relay_on()))
    }

    pub(crate) fn take_offer(&self, o: Offer) -> Result<()> {
        tidy(&o.url)?;
        if self.saved()?.is_none_or(|s| o.at > s.offer.at) {
            self.adopt(o)?;
        }
        Ok(())
    }

    /// Starts using a server from its beginning.
    fn adopt(&self, offer: Offer) -> Result<()> {
        self.db.lock().unwrap().execute("DELETE FROM relay_seen", [])?;
        self.save(&Saved { offer, epoch: String::new(), cursor: 0 })?;
        self.relay_now();
        self.bump();
        Ok(())
    }

    pub fn relay_now(&self) {
        *self.relay.again.lock().unwrap() += 1;
        self.relay.wake.notify_all();
        self.relay.nudge();
    }

    /// Uses a server that is already running and has no owner yet.
    pub fn relay_use(&self, url: &str) -> Result<()> {
        let offer = Offer { url: tidy(url)?, key: random_hex(32), at: now_ms() };
        // Checked before anything is changed, so a typing mistake loses nothing.
        dial(&offer.url, "/sync", Some(&Keys::new(&offer.key).token)).map_err(|e| match e.downcast_ref::<Refused>() {
            Some(Refused(403)) => anyhow!("This server is already in use. Join it with a code from one of its devices."),
            _ => e,
        })?;
        self.set_local("server", json!(true))?;
        self.adopt(offer)
    }

    pub fn start_relay(self: &Arc<Self>) {
        if self.relay.started.swap(true, Ordering::SeqCst) {
            return;
        }
        let core = self.clone();
        thread::spawn(move || {
            let mut pause = 2;
            loop {
                let turn = *core.relay.again.lock().unwrap();
                let saved = core.saved().ok().flatten().filter(|_| core.relay_on());
                let wait = match saved {
                    None => {
                        core.status("off", String::new());
                        3600
                    }
                    Some(s) => {
                        core.status("connecting", String::new());
                        let from = Instant::now();
                        match core.session(s.clone()) {
                            Ok(()) => continue,
                            Err(e) => {
                                let refused = matches!(e.downcast_ref::<Refused>(), Some(Refused(403)));
                                if refused && core.fetch_mail(&s.offer).unwrap_or(false) {
                                    continue;
                                }
                                core.status("error", format!("{e:#}"));
                                pause = if from.elapsed().as_secs() > 120 { 2 } else { (pause * 2).min(300) };
                                pause
                            }
                        }
                    }
                };
                let g = core.relay.again.lock().unwrap();
                let g = core.relay.wake.wait_timeout_while(g, Duration::from_secs(wait), |x| *x == turn).unwrap().0;
                if *g != turn {
                    pause = 2;
                }
            }
        });
    }

    fn session(self: &Arc<Self>, mut s: Saved) -> Result<()> {
        let k = Keys::new(&s.offer.key);
        let mut line = dial(&s.offer.url, "/sync", Some(&k.token))?;
        let hello = line.read()?.context("The server took too long.")?;
        ensure!(hello["op"] == "hello" && hello["v"] == 1, "This server needs a newer app.");
        let epoch = hello["epoch"].as_str().unwrap_or("");
        if s.epoch != epoch {
            // Emptied or new: everything is sent again.
            self.db.lock().unwrap().execute("DELETE FROM relay_seen", [])?;
            s = Saved { epoch: epoch.into(), cursor: 0, ..s };
            self.save(&s)?;
        }
        // SAFETY: the stream stays alive in `line` and is removed again below.
        unsafe { self.relay.poller.add(&line.tcp, Event::none(1))? };
        let mut files = Files::default();
        let r = self.talk(&mut line, &k, &mut s, &mut files);
        let _ = self.relay.poller.delete(&line.tcp);
        if let Some(sha) = files.down {
            self.fetching.lock().unwrap().remove(&sha);
        }
        r
    }

    fn talk(self: &Arc<Self>, line: &mut Line, k: &Keys, s: &mut Saved, files: &mut Files) -> Result<()> {
        let mut told_pairing = false;
        let mut first = true;
        loop {
            // Another server, another key, or switched off: end quietly and start over.
            if !self.relay_on() || self.saved()?.map(|x| x.offer.at) != Some(s.offer.at) {
                return Ok(());
            }
            if self.me("lock_out")?.is_some_and(|v| v == json!(true)) {
                return self.change_key(line, s);
            }
            for q in std::mem::take(&mut line.knocks) {
                self.answer_knock(line, s, &q)?;
            }
            let pairing = self.is_pairing();
            if pairing != told_pairing {
                line.ask(json!({"op": "pair", "on": pairing}), "pair")?;
                told_pairing = pairing;
            }
            if std::mem::take(&mut line.fresh) {
                self.pull(line, k, s)?;
                let r = line.ask(json!({"op": "names"}), "names")?;
                files.names = serde_json::from_value(r["names"].clone())?;
                if first {
                    self.publish(false)?;
                    self.drop_old(line, k, files)?;
                    first = false;
                }
                self.adopt_devices()?;
                continue;
            }
            if self.push(line, k, s)? || self.send_file(line, k, files)? || self.fetch_file(line, k, files)? {
                continue;
            }
            self.status("on", String::new());
            line.idle(&self.relay.poller)?;
        }
    }

    fn pull(&self, line: &mut Line, k: &Keys, s: &mut Saved) -> Result<()> {
        loop {
            let r = line.ask(json!({"op": "pull", "after": s.cursor}), "items")?;
            let items: Vec<(i64, String)> = serde_json::from_value(r["items"].clone())?;
            let mut list = vec![];
            for (_, body) in &items {
                list.push(serde_json::from_slice::<Change>(&unclose(&k.seal, "change", body)?)?);
            }
            self.receive(&list)?;
            self.note_relay(&list)?;
            if let Some(last) = items.last() {
                s.cursor = last.0;
                self.save_cursor(s)?;
            }
            if r["more"] != true {
                return Ok(());
            }
        }
    }

    /// Never writes over a server that was changed while this connection was busy.
    fn save_cursor(&self, s: &Saved) -> Result<()> {
        if self.saved()?.is_some_and(|x| x.offer.at == s.offer.at) {
            self.save(s)?;
        }
        Ok(())
    }

    fn note_relay(&self, list: &[Change]) -> Result<()> {
        let mut db = self.db.lock().unwrap();
        let tx = db.transaction()?;
        for c in list {
            tx.execute(
                "INSERT INTO relay_seen VALUES(?1,?2) ON CONFLICT(device) DO UPDATE SET counter=MAX(counter, ?2)",
                rusqlite::params![c.device, c.counter],
            )?;
        }
        Ok(tx.commit()?)
    }

    fn relay_seen(&self) -> Result<Seen> {
        let db = self.db.lock().unwrap();
        let mut q = db.prepare("SELECT device, counter FROM relay_seen")?;
        let r = q.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<_>>()?;
        Ok(r)
    }

    fn push(&self, line: &mut Line, k: &Keys, s: &mut Saved) -> Result<bool> {
        let batch = self.missing(&self.relay_seen()?, 300)?;
        if batch.is_empty() {
            return Ok(false);
        }
        let items = batch
            .iter()
            .map(|c| Ok((k.name(&format!("change {} {}", c.device, c.counter)), close(&k.seal, "change", &serde_json::to_vec(c)?)?)))
            .collect::<Result<Vec<_>>>()?;
        let r = line.ask(json!({"op": "push", "items": items}), "pushed")?;
        self.note_relay(&batch)?;
        // Nothing of anyone else's in between: no need to fetch our own changes back.
        if r["before"].as_i64() == Some(s.cursor) {
            s.cursor = r["head"].as_i64().unwrap_or(s.cursor);
            self.save_cursor(s)?;
        } else {
            line.fresh = true;
        }
        Ok(true)
    }

    /// Sends one piece of one file, so tasks never wait behind a big photo.
    fn send_file(&self, line: &mut Line, k: &Keys, files: &mut Files) -> Result<bool> {
        if files.up.is_none() {
            let videos = self.local().get("server_videos") == Some(&json!(true));
            for f in self.all("file")?.iter().filter(|f| !gone(f)) {
                let Some(sha) = f.get("sha").and_then(Value::as_str) else { continue };
                if (f.get("kind") == Some(&json!("video")) && !videos) || files.names.contains(&k.name(sha)) {
                    continue;
                }
                if let Ok(m) = std::fs::metadata(self.file_path(sha)?) {
                    if m.len() < 200 << 20 {
                        files.up = Some((sha.into(), 0, m.len().div_ceil(PIECE)));
                        break;
                    }
                }
            }
        }
        let Some((sha, part, parts)) = files.up.take() else { return Ok(false) };
        let (total, data) = self.read_piece(&sha, part * PIECE)?;
        if total == 0 {
            return Ok(true);
        }
        let name = k.name(&sha);
        let body = close(&k.seal, &format!("{name} {part}"), &B64.decode(data)?)?;
        line.ask(json!({"op": "put", "name": name, "part": part, "parts": parts, "body": body}), "put")?;
        if part + 1 < parts {
            files.up = Some((sha, part + 1, parts));
        } else {
            files.names.insert(name);
        }
        Ok(true)
    }

    fn fetch_file(&self, line: &mut Line, k: &Keys, files: &mut Files) -> Result<bool> {
        if files.down.is_none() {
            for sha in self.missing_files()? {
                if files.names.contains(&k.name(&sha)) && self.fetching.lock().unwrap().insert(sha.clone()) {
                    files.down = Some(sha);
                    break;
                }
            }
        }
        let Some(sha) = files.down.clone() else { return Ok(false) };
        let (name, have) = (k.name(&sha), self.partial_len(&sha));
        let part = have / PIECE;
        let r = line.ask(json!({"op": "get", "name": name, "part": part}), "part")?;
        let parts = r["parts"].as_u64().unwrap_or(0);
        let next = if parts == 0 {
            files.names.remove(&name);
            None
        } else {
            let b = unclose(&k.seal, &format!("{name} {part}"), r["body"].as_str().unwrap_or(""))?;
            let end = part * PIECE + b.len() as u64;
            // Only the last piece may finish the file.
            self.write_piece(&sha, part * PIECE, if part + 1 == parts { end } else { u64::MAX }, &B64.encode(b))?
        };
        if next.is_none() {
            files.down = None;
            self.fetching.lock().unwrap().remove(&sha);
            self.bump();
        }
        Ok(true)
    }

    /// Frees server space from files that no item uses any more.
    fn drop_old(&self, line: &mut Line, k: &Keys, files: &mut Files) -> Result<()> {
        let all = self.all("file")?;
        let name = |f: &Map<String, Value>| f.get("sha").and_then(Value::as_str).map(|s| k.name(s));
        let used: HashSet<String> = all.iter().filter(|f| !gone(f)).filter_map(name).collect();
        let old: Vec<String> = all.iter().filter(|f| gone(f)).filter_map(name).filter(|n| !used.contains(n) && files.names.contains(n)).collect();
        if !old.is_empty() {
            line.ask(json!({"op": "drop", "names": old}), "dropped")?;
            files.names.retain(|n| !old.contains(n));
        }
        Ok(())
    }

    // ---- Devices

    fn public(&self) -> Result<String> {
        let b: [u8; 32] = self.private.as_slice().try_into()?;
        Ok(hex(x25519_dalek::PublicKey::from(&x25519_dalek::StaticSecret::from(b)).as_bytes()))
    }

    /// Lets the other devices know this one, so they can also connect to it directly.
    fn publish(&self, again: bool) -> Result<()> {
        let mine = self.one("device", &self.id)?;
        if !again && mine.as_ref().is_some_and(gone) {
            return Ok(());
        }
        let v = json!({"name": self.name, "key": self.public()?, "deleted": null});
        if again || mine.is_none_or(|m| ["name", "key"].iter().any(|k| m.get(*k) != Some(&v[*k]))) {
            self.set("device", &self.id, v.as_object().unwrap().clone())?;
        }
        Ok(())
    }

    fn adopt_devices(&self) -> Result<()> {
        for d in self.all("device")? {
            let id = d["id"].as_str().unwrap_or("");
            if id == self.id {
                continue;
            }
            let known = self.peer_key(id)?;
            if gone(&d) {
                if known.is_some() {
                    self.db.lock().unwrap().execute("DELETE FROM peer WHERE id=?1", [id])?;
                    self.bump();
                }
                continue;
            }
            let (Some(name), Some(key)) = (d.get("name").and_then(Value::as_str), d.get("key").and_then(Value::as_str)) else { continue };
            let key = unhex(key)?;
            if known.is_none() {
                // Someone new arrived, so the code has done its job.
                self.cancel_code();
            }
            if known.as_ref() != Some(&key) {
                self.save_peer(id, name, &key)?;
                self.bump();
            }
        }
        Ok(())
    }

    /// Marks a removed device and asks for a new key, so it cannot read anything sent from now on.
    pub(crate) fn lock_out(&self, peer: &str) -> Result<()> {
        if self.saved()?.is_none() {
            return Ok(());
        }
        self.set("device", peer, Map::from_iter([("deleted".into(), json!(now_ms()))]))?;
        self.set_me("lock_out", &json!(true))
    }

    /// Empties the server under a new key and leaves that key for each remaining device, sealed to it.
    fn change_key(&self, line: &mut Line, s: &Saved) -> Result<()> {
        let offer = Offer { url: s.offer.url.clone(), key: random_hex(32), at: now_ms().max(s.offer.at + 1) };
        let mut mail = vec![];
        for p in self.peers()? {
            let key = self.peer_key(&p.id)?.context("no key")?;
            let mut h = snow::Builder::new(SEAL.parse()?).local_private_key(&self.private).remote_public_key(&key).build_initiator()?;
            let mut buf = vec![0u8; 4096];
            let n = h.write_message(&serde_json::to_vec(&offer)?, &mut buf)?;
            mail.push((p.id, B64.encode(&buf[..n])));
        }
        // Saved first: if the answer is lost, the next connection finds out which key counts.
        self.set_me("next_key", &serde_json::to_value(&offer)?)?;
        line.ask(json!({"op": "reset", "token": Keys::new(&offer.key).token, "mail": mail}), "reset")?;
        self.set_me("lock_out", &json!(false))?;
        self.adopt(offer)
    }

    /// After a refused key: was a new one left for this device by one it trusts?
    fn fetch_mail(&self, old: &Offer) -> Result<bool> {
        if let Some(o) = self.me("next_key")?.and_then(|v| serde_json::from_value::<Offer>(v).ok()).filter(|o| o.at > old.at) {
            self.set_me("next_key", &Value::Null)?;
            self.set_me("lock_out", &json!(false))?;
            self.adopt(o)?;
            return Ok(true);
        }
        let body = ureq::get(&format!("{}/mail/{}", old.url, self.id)).timeout(Duration::from_secs(20)).call()?.into_string()?;
        let mut h = snow::Builder::new(SEAL.parse()?).local_private_key(&self.private).build_responder()?;
        let mut buf = vec![0u8; 4096];
        let n = h.read_message(&B64.decode(body)?, &mut buf)?;
        self.peer_by_key(h.get_remote_static().context("no sender")?)?.context("unknown sender")?;
        let o: Offer = serde_json::from_slice(&buf[..n])?;
        ensure!(o.at > old.at && tidy(&o.url)? == old.url, "old key");
        self.adopt(o)?;
        Ok(true)
    }

    // ---- Joining with a code through the server

    fn answer_knock(&self, line: &mut Line, s: &Saved, q: &Value) -> Result<()> {
        // Counted before answering: five wrong codes end the pairing.
        let Some(code) = self.take_try() else { return Ok(()) };
        let (st, mine) = Spake2::<Ed25519Group>::start_b(&Password::new(code), &Identity::new(b"new device"), &Identity::new(b"known device"));
        let Ok(secret) = st.finish(&unhex(q["body"].as_str().unwrap_or(""))?) else { return Ok(()) };
        let k = XChaCha20Poly1305::new((&derive(&hex(&secret), "join")).into());
        let body = json!({"m": hex(&mine), "c": close(&k, "join", &serde_json::to_vec(&s.offer)?)?}).to_string();
        line.ask(json!({"op": "answer", "to": q["from"], "body": body}), "answered")?;
        Ok(())
    }

    /// Joins a group that already uses this server. Works from any network.
    pub fn relay_join(&self, url: &str, code: &str) -> Result<()> {
        let url = tidy(url)?;
        let mut line = dial(&url, "/join", None)?;
        let (st, mine) = Spake2::<Ed25519Group>::start_a(&Password::new(crate::net::clean(code)), &Identity::new(b"new device"), &Identity::new(b"known device"));
        line.tcp.set_read_timeout(Some(Duration::from_secs(15)))?;
        let r = line.ask(json!({"body": hex(&mine)}), "answer").map_err(|_| anyhow!("The other device did not answer. Check that it still shows the code."))?;
        let r: Value = serde_json::from_str(r["body"].as_str().unwrap_or(""))?;
        let secret = st.finish(&unhex(r["m"].as_str().unwrap_or(""))?).map_err(|e| anyhow!("{e:?}"))?;
        let k = XChaCha20Poly1305::new((&derive(&hex(&secret), "join")).into());
        let plain = unclose(&k, "join", r["c"].as_str().unwrap_or("")).map_err(|_| anyhow!("That code is not right. Check it and try again."))?;
        let mut offer: Offer = serde_json::from_slice(&plain)?;
        // The address that was typed is the one that worked.
        offer.url = url;
        self.publish(true)?;
        self.set_local("server", json!(true))?;
        self.adopt(offer)
    }

    // ---- Setting the server up

    pub fn relay_setup(&self, token: &str) -> Result<String> {
        let url = install(CLOUDFLARE, token.trim())?;
        // A new address can take a minute to work everywhere.
        let from = Instant::now();
        loop {
            match self.relay_use(&url) {
                Ok(()) => return Ok(url),
                Err(e) if from.elapsed().as_secs() > 120 => {
                    return Err(e.context(format!("The server was created at {url}, but it does not answer yet. Wait a few minutes, then choose “I already have a server” and enter that address")))
                }
                Err(_) => thread::sleep(Duration::from_secs(4)),
            }
        }
    }
}

/// Puts the server on the user's Cloudflare account and returns its address.
/// The token is used here only and never saved.
pub(crate) fn install(api: &str, token: &str) -> Result<String> {
    ensure!(token.len() >= 20 && token.bytes().all(|b| b.is_ascii_graphic()), "This does not look like a Cloudflare key. Copy it again.");
    let http = ureq::AgentBuilder::new().timeout(Duration::from_secs(40)).build();
    let go = |method: &str, path: &str, body: Option<(String, Vec<u8>)>| -> Result<Value> {
        let mut r = http.request(method, &format!("{api}{path}")).set("Authorization", &format!("Bearer {token}"));
        let r = match body {
            Some((kind, b)) => {
                r = r.set("Content-Type", &kind);
                r.send_bytes(&b)
            }
            None => r.call(),
        };
        let (status, v): (u16, Value) = match r {
            Ok(r) => (200, r.into_json()?),
            Err(ureq::Error::Status(c, r)) => (c, r.into_json().unwrap_or_default()),
            Err(_) => bail!("Cloudflare could not be reached. Check your internet connection."),
        };
        if status == 200 && v["success"] != false {
            return Ok(v["result"].clone());
        }
        let why = v["errors"][0]["message"].as_str().unwrap_or("no reason given").to_string();
        bail!(Cloudflare(status, why))
    };
    let json_body = |v: Value| Some(("application/json".to_string(), v.to_string().into_bytes()));

    let accounts = go("GET", "/accounts?per_page=5", None)?;
    let account = accounts[0]["id"].as_str().context("This key cannot see your account. Create it again from the link, without changing the permissions.")?.to_string();
    let base = format!("/accounts/{account}/workers");

    let scripts = go("GET", &format!("{base}/scripts"), None)?;
    let old = scripts.as_array().and_then(|a| a.iter().find(|s| s["id"] == "memotack")).cloned();
    let mut meta = json!({
        "main_module": "worker.js",
        "compatibility_date": "2026-09-01",
        "bindings": [
            {"type": "durable_object_namespace", "name": "BOX", "class_name": "Box"},
            // A new value empties the server, so setting up again always works.
            {"type": "plain_text", "name": "RESET", "text": random_hex(8)},
        ],
    });
    match old.as_ref().map(|o| o["migration_tag"].as_str()) {
        Some(Some("v1")) => {}
        // Someone's own Worker of the same name must never be written over.
        Some(_) => bail!("Your Cloudflare account already has a different Worker called “memotack”. Rename or delete that one first."),
        None => meta["migrations"] = json!({"new_tag": "v1", "steps": [{"new_sqlite_classes": ["Box"]}]}),
    }
    let line = format!("memotack{}", random_hex(12));
    let form = format!(
        "--{line}\r\nContent-Disposition: form-data; name=\"metadata\"; filename=\"metadata.json\"\r\nContent-Type: application/json\r\n\r\n{meta}\r\n\
         --{line}\r\nContent-Disposition: form-data; name=\"worker.js\"; filename=\"worker.js\"\r\nContent-Type: application/javascript+module\r\n\r\n{WORKER}\r\n--{line}--\r\n"
    );
    go("PUT", &format!("{base}/scripts/memotack"), Some((format!("multipart/form-data; boundary={line}"), form.into_bytes())))?;

    let sub = match go("GET", &format!("{base}/subdomain"), None) {
        Ok(v) => v["subdomain"].as_str().map(str::to_string),
        // A new account has none yet.
        Err(e) if matches!(e.downcast_ref::<Cloudflare>(), Some(Cloudflare(404, _))) => None,
        Err(e) => return Err(e),
    };
    let sub = match sub {
        Some(s) => s,
        None => {
            let s = format!("memo-{}", random_hex(4));
            go("PUT", &format!("{base}/subdomain"), json_body(json!({"subdomain": s})))?;
            s
        }
    };
    go("POST", &format!("{base}/scripts/memotack/subdomain"), json_body(json!({"enabled": true})))?;
    Ok(format!("https://memotack.{sub}.workers.dev"))
}

#[derive(Debug)]
struct Cloudflare(u16, String);
impl std::fmt::Display for Cloudflare {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self.0 {
            400 | 401 | 403 if self.1.to_lowercase().contains("auth") || self.1.to_lowercase().contains("token") => {
                write!(f, "Cloudflare did not accept this key. Create it again from the link, without changing the permissions.")
            }
            _ => write!(f, "Cloudflare said: {} ({})", self.1, self.0),
        }
    }
}
impl std::error::Error for Cloudflare {}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    /// Answers like Cloudflare's API and records what was asked.
    fn cloudflare(answers: Vec<(&'static str, u16, &'static str)>) -> (String, Arc<Mutex<Vec<String>>>) {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", l.local_addr().unwrap());
        let seen: Arc<Mutex<Vec<String>>> = Default::default();
        let s2 = seen.clone();
        thread::spawn(move || {
            for s in l.incoming() {
                let mut s = s.unwrap();
                let (mut b, mut t) = (vec![], [0u8; 65536]);
                loop {
                    let n = s.read(&mut t).unwrap();
                    b.extend_from_slice(&t[..n]);
                    let x = String::from_utf8_lossy(&b).to_string();
                    if let Some(h) = x.find("\r\n\r\n") {
                        let want = x.lines().find_map(|l| l.to_lowercase().strip_prefix("content-length: ").and_then(|v| v.parse::<usize>().ok())).unwrap_or(0);
                        if b.len() >= h + 4 + want {
                            break;
                        }
                    }
                    assert!(n > 0);
                }
                let x = String::from_utf8_lossy(&b).to_string();
                let line = x.lines().next().unwrap().trim_end_matches(" HTTP/1.1").to_string();
                let (_, code, body) = *answers.iter().find(|a| a.0 == line).unwrap_or_else(|| panic!("unexpected {line}"));
                s2.lock().unwrap().push(x);
                write!(s, "HTTP/1.1 {code} X\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{body}", body.len()).unwrap();
            }
        });
        (url, seen)
    }
    const TOKEN: &str = "abcdefghijklmnopqrstuvwxyz0123";

    #[test]
    fn installs_on_a_new_account() {
        let (api, seen) = cloudflare(vec![
            ("GET /accounts?per_page=5", 200, r#"{"success":true,"result":[{"id":"acc1"}]}"#),
            ("GET /accounts/acc1/workers/scripts", 200, r#"{"success":true,"result":[]}"#),
            ("PUT /accounts/acc1/workers/scripts/memotack", 200, r#"{"success":true,"result":{}}"#),
            ("GET /accounts/acc1/workers/subdomain", 404, r#"{"success":false,"errors":[{"code":10007,"message":"none"}]}"#),
            ("PUT /accounts/acc1/workers/subdomain", 200, r#"{"success":true,"result":{}}"#),
            ("POST /accounts/acc1/workers/scripts/memotack/subdomain", 200, r#"{"success":true,"result":{}}"#),
        ]);
        let url = install(&api, TOKEN).unwrap();
        assert!(url.starts_with("https://memotack.memo-") && url.ends_with(".workers.dev"), "{url}");
        let seen = seen.lock().unwrap();
        assert_eq!(seen.len(), 6);
        assert!(seen.iter().all(|s| s.contains(TOKEN)));
        assert!(seen[2].contains("new_sqlite_classes") && seen[2].contains("export class Box") && seen[2].contains("application/javascript+module"));
    }

    #[test]
    fn install_leaves_a_strangers_worker_alone_and_explains_a_bad_key() {
        let (api, _) = cloudflare(vec![
            ("GET /accounts?per_page=5", 200, r#"{"success":true,"result":[{"id":"a"}]}"#),
            ("GET /accounts/a/workers/scripts", 200, r#"{"success":true,"result":[{"id":"memotack"}]}"#),
        ]);
        assert!(install(&api, TOKEN).unwrap_err().to_string().contains("different Worker"));
        let (api, _) = cloudflare(vec![("GET /accounts?per_page=5", 403, r#"{"success":false,"errors":[{"code":9109,"message":"Invalid access token"}]}"#)]);
        assert!(install(&api, TOKEN).unwrap_err().to_string().contains("did not accept this key"));
    }

    #[test]
    fn addresses() {
        assert_eq!(tidy(" Memotack.Name.workers.dev/ ").unwrap(), "https://memotack.name.workers.dev");
        for bad in ["http://a.b", "", "https://", "a b.c", "https://a.b/x", "nodots"] {
            assert!(tidy(bad).is_err(), "{bad}");
        }
    }
}
