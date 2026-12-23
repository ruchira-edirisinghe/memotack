//! Direct, encrypted connections between paired devices. The phone listens, the PC connects.
//!
//! Pairing: the typed code goes through SPAKE2, and its result is mixed into a Noise XX handshake,
//! which proves both sides knew the code and swaps their permanent keys.
//! Later connections use Noise IK with those keys, and unknown keys are refused.
use crate::store::{now_ms, Change, Core, Seen};
use anyhow::{anyhow, bail, ensure, Context, Result};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use snow::{Builder, HandshakeState, StatelessTransportState};
use spake2::{Ed25519Group, Identity, Password, Spake2};
use std::io::{Read, Write};
use std::net::{Shutdown, SocketAddr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

pub(crate) const SYNC: &str = "Noise_IK_25519_ChaChaPoly_BLAKE2s";
const PAIR: &str = "Noise_XXpsk3_25519_ChaChaPoly_BLAKE2s";
pub const PAIR_SECONDS: i64 = 300;
pub const PAIR_TRIES: u32 = 5;
const CHUNK: usize = 60_000;
const MAX_MESSAGE: usize = 32 << 20;

pub(crate) struct Pairing {
    code: String,
    until: i64,
    failed: u32,
}

#[derive(Debug, PartialEq)]
pub enum PairReply {
    Paired(String),
    /// The other device is not waiting for a code yet. Try again shortly.
    NotReady,
}

#[derive(Serialize, Deserialize)]
enum Msg {
    Info { id: String, name: String },
    Seen(Seen),
    Changes(Vec<Change>),
    /// Asks for one piece of a file. One at a time, so tasks never wait behind a video.
    Want { sha: String, offset: u64 },
    /// `total` 0 means this device does not have it either.
    Piece { sha: String, offset: u64, total: u64, data: String },
    Ping,
    /// The server this group uses, so one device sets it up for all.
    Server(crate::relay::Offer),
}

fn write_frame(s: &mut impl Write, b: &[u8]) -> Result<()> {
    let mut out = Vec::with_capacity(b.len() + 4);
    out.extend_from_slice(&(b.len() as u32).to_be_bytes());
    out.extend_from_slice(b);
    s.write_all(&out)?;
    Ok(())
}

fn read_frame(s: &mut impl Read) -> Result<Vec<u8>> {
    let mut n = [0u8; 4];
    s.read_exact(&mut n)?;
    let n = u32::from_be_bytes(n) as usize;
    ensure!(n <= 65_535, "frame too large");
    let mut b = vec![0; n];
    s.read_exact(&mut b)?;
    Ok(b)
}

/// What one open connection remembers about the other side.
#[derive(Default)]
struct Talk {
    seen: Option<Seen>,
    asked: Vec<(String, u64)>,
    fetching: Option<String>,
    next: Option<u64>,
    lacks: std::collections::HashSet<String>,
}

struct Link {
    noise: StatelessTransportState,
}

impl Link {
    fn send(&self, s: &mut TcpStream, nonce: &mut u64, m: &Msg) -> Result<()> {
        let plain = serde_json::to_vec(m)?;
        let mut parts = vec![(plain.len() as u32).to_be_bytes().to_vec()];
        parts.extend(plain.chunks(CHUNK).map(|c| c.to_vec()));
        let mut buf = vec![0u8; 65_535];
        for p in parts {
            let n = self.noise.write_message(*nonce, &p, &mut buf)?;
            *nonce += 1;
            write_frame(s, &buf[..n])?;
        }
        Ok(())
    }

    fn recv(&self, s: &mut TcpStream, nonce: &mut u64) -> Result<Msg> {
        let mut buf = vec![0u8; 65_535];
        let mut next = |s: &mut TcpStream| -> Result<Vec<u8>> {
            let f = read_frame(s)?;
            let n = self.noise.read_message(*nonce, &f, &mut buf)?;
            *nonce += 1;
            Ok(buf[..n].to_vec())
        };
        let head: [u8; 4] = next(s)?.try_into().map_err(|_| anyhow!("bad header"))?;
        let len = u32::from_be_bytes(head) as usize;
        ensure!(len <= MAX_MESSAGE, "message too large");
        let mut all = Vec::new();
        while all.len() < len {
            let part = next(s)?;
            ensure!(!part.is_empty(), "empty part");
            all.extend(part);
        }
        ensure!(all.len() == len, "bad length");
        Ok(serde_json::from_slice(&all)?)
    }
}

fn shake(h: &mut HandshakeState, s: &mut TcpStream) -> Result<()> {
    let mut buf = vec![0u8; 65_535];
    while !h.is_handshake_finished() {
        if h.is_my_turn() {
            let n = h.write_message(&[], &mut buf)?;
            write_frame(s, &buf[..n])?;
        } else {
            let f = read_frame(s)?;
            h.read_message(&f, &mut buf)?;
        }
    }
    Ok(())
}

fn psk(secret: &[u8]) -> [u8; 32] {
    Sha256::new().chain_update(b"memotack pairing v1").chain_update(secret).finalize().into()
}

pub(crate) fn clean(code: &str) -> String {
    code.chars().filter(|c| c.is_ascii_alphanumeric()).map(|c| c.to_ascii_uppercase()).collect()
}

impl Core {
    /// Makes a fresh code for this device to show.
    pub fn new_code(&self) -> String {
        // No 0/O, 1/I/L. 32 symbols, so a random byte maps to one without bias.
        const ABC: &[u8; 32] = b"23456789ABCDEFGHJKMNPQRSTUVWXYZ+";
        let mut code = String::new();
        while code.len() < 8 {
            let mut b = [0u8; 1];
            getrandom::getrandom(&mut b).expect("system random source");
            let c = ABC[(b[0] & 31) as usize] as char;
            if c != '+' {
                code.push(c);
            }
        }
        self.use_code(&code);
        format!("{} {}", &code[..4], &code[4..])
    }

    /// Accepts pairing with this code for five minutes.
    pub fn use_code(&self, code: &str) {
        *self.pairing.lock().unwrap() =
            Some(Pairing { code: clean(code), until: now_ms() + PAIR_SECONDS * 1000, failed: 0 });
        self.bump();
    }

    pub fn cancel_code(&self) {
        *self.pairing.lock().unwrap() = None;
        self.bump();
    }

    pub fn is_pairing(&self) -> bool {
        self.live_code().is_some()
    }

    fn live_code(&self) -> Option<String> {
        let p = self.pairing.lock().unwrap();
        p.as_ref().filter(|p| p.until > now_ms() && p.failed < PAIR_TRIES).map(|p| p.code.clone())
    }

    /// Counts a try before it is made, so parallel guesses cannot get past the limit.
    pub(crate) fn take_try(&self) -> Option<String> {
        let mut g = self.pairing.lock().unwrap();
        let p = g.as_mut().filter(|p| p.until > now_ms() && p.failed < PAIR_TRIES)?;
        p.failed += 1;
        Some(p.code.clone())
    }

    /// Starts listening once and returns the port. Later calls return the same port.
    pub fn listen(self: &Arc<Self>) -> Result<u16> {
        let mut port = self.port.lock().unwrap();
        if let Some(p) = *port {
            return Ok(p);
        }
        let l = TcpListener::bind("0.0.0.0:0")?;
        let p = l.local_addr()?.port();
        let core = self.clone();
        thread::spawn(move || {
            for s in l.incoming() {
                match s {
                    Ok(s) => {
                        let core = core.clone();
                        thread::spawn(move || core.answer(s));
                    }
                    Err(_) => thread::sleep(Duration::from_millis(200)),
                }
            }
        });
        *port = Some(p);
        Ok(p)
    }

    fn answer(self: Arc<Self>, mut s: TcpStream) -> Result<()> {
        ensure!(self.wifi(), "Wi-Fi sync is off");
        prepare(&s)?;
        let mut mode = [0u8; 1];
        s.read_exact(&mut mode)?;
        match mode[0] {
            b'P' => {
                let Some(code) = self.take_try() else {
                    s.write_all(&[0])?;
                    return Ok(());
                };
                s.write_all(&[1])?;
                let (a, b) = (Identity::new(b"pc"), Identity::new(b"phone"));
                let (st, mine) = Spake2::<Ed25519Group>::start_b(&Password::new(code), &a, &b);
                let theirs = read_frame(&mut s)?;
                write_frame(&mut s, &mine)?;
                let k = psk(&st.finish(&theirs).map_err(|e| anyhow!("{e:?}"))?);
                let mut h = Builder::new(PAIR.parse()?).local_private_key(&self.private).psk(3, &k).build_responder()?;
                shake(&mut h, &mut s)?;
                self.finish_pair(h, s).map(|_| ())
            }
            b'S' => {
                let mut h = Builder::new(SYNC.parse()?).local_private_key(&self.private).build_responder()?;
                let mut buf = vec![0u8; 65_535];
                let f = read_frame(&mut s)?;
                h.read_message(&f, &mut buf)?;
                let key = h.get_remote_static().context("no key")?;
                let id = self.peer_by_key(key)?.context("unknown device")?;
                shake(&mut h, &mut s)?;
                self.run(h, s, id)
            }
            _ => bail!("not a Memotack connection"),
        }
    }

    /// Tries the current code against a device that may be waiting for it.
    pub fn pair_with(self: &Arc<Self>, addr: SocketAddr) -> Result<PairReply> {
        ensure!(self.is_pairing(), "the code has expired");
        let mut s = TcpStream::connect_timeout(&addr, Duration::from_secs(3))?;
        prepare(&s)?;
        s.write_all(b"P")?;
        let mut ready = [0u8; 1];
        s.read_exact(&mut ready)?;
        if ready[0] == 0 {
            return Ok(PairReply::NotReady);
        }
        let code = self.take_try().context("the code has expired")?;
        let (a, b) = (Identity::new(b"pc"), Identity::new(b"phone"));
        let (st, mine) = Spake2::<Ed25519Group>::start_a(&Password::new(code), &a, &b);
        write_frame(&mut s, &mine)?;
        let theirs = read_frame(&mut s)?;
        let k = psk(&st.finish(&theirs).map_err(|e| anyhow!("{e:?}"))?);
        let mut h = Builder::new(PAIR.parse()?).local_private_key(&self.private).psk(3, &k).build_initiator()?;
        shake(&mut h, &mut s)?;
        Ok(PairReply::Paired(self.finish_pair(h, s)?))
    }

    fn finish_pair(self: &Arc<Self>, h: HandshakeState, mut s: TcpStream) -> Result<String> {
        let key = h.get_remote_static().context("no key")?.to_vec();
        let link = Link { noise: h.into_stateless_transport_mode()? };
        // Receiving this proves the other side finished with the same code.
        link.send(&mut s, &mut 0, &Msg::Info { id: self.id.clone(), name: self.name.clone() })?;
        let Msg::Info { id, name } = link.recv(&mut s, &mut 0)? else { bail!("expected a name") };
        ensure!(id != self.id, "cannot pair with itself");
        self.save_peer(&id, &name, &key)?;
        self.cancel_code();
        Ok(id)
    }

    /// Connects to a paired device and stays connected until either side goes away.
    pub fn sync_with(self: &Arc<Self>, peer: &str, addr: SocketAddr) -> Result<()> {
        let key = self.peer_key(peer)?.context("not paired")?;
        let mut s = TcpStream::connect_timeout(&addr, Duration::from_secs(3))?;
        prepare(&s)?;
        s.write_all(b"S")?;
        let mut h =
            Builder::new(SYNC.parse()?).local_private_key(&self.private).remote_public_key(&key).build_initiator()?;
        shake(&mut h, &mut s)?;
        self.run(h, s, peer.into())
    }

    fn run(self: &Arc<Self>, h: HandshakeState, s: TcpStream, peer: String) -> Result<()> {
        let link = Arc::new(Link { noise: h.into_stateless_transport_mode()? });
        s.set_read_timeout(Some(Duration::from_secs(150)))?;
        // None until the other side has said what it already has.
        let theirs: Arc<Mutex<Talk>> = Default::default();
        let open = Arc::new(AtomicBool::new(true));

        let writer = {
            let (core, link, theirs, open) = (self.clone(), link.clone(), theirs.clone(), open.clone());
            let (mut s, peer) = (s.try_clone()?, peer.clone());
            thread::spawn(move || {
                let r = core.write_loop(&link, &mut s, &theirs, &open, &peer);
                let _ = s.shutdown(Shutdown::Both);
                r
            })
        };
        self.sessions.lock().unwrap().insert(peer.clone());
        self.bump();
        let r = self.read_loop(&link, &mut s.try_clone()?, &theirs, &peer);
        open.store(false, Ordering::SeqCst);
        let _ = s.shutdown(Shutdown::Both);
        self.sessions.lock().unwrap().remove(&peer);
        self.bump();
        let _ = writer.join();
        if let Some(sha) = theirs.lock().unwrap().fetching.take() {
            self.fetching.lock().unwrap().remove(&sha);
        }
        r
    }

    fn write_loop(&self, link: &Link, s: &mut TcpStream, theirs: &Mutex<Talk>, open: &AtomicBool, peer: &str) -> Result<()> {
        let mut nonce = 0;
        let mut offered = 0;
        link.send(s, &mut nonce, &Msg::Seen(self.seen()?))?;
        while open.load(Ordering::SeqCst) {
            let v = self.marks();
            ensure!(self.wifi() && self.peer_key(peer)?.is_some(), "device was removed");
            if let Some(o) = self.relay_offer()?.filter(|o| o.at > offered) {
                offered = o.at;
                link.send(s, &mut nonce, &Msg::Server(o))?;
            }
            let known = theirs.lock().unwrap().seen.clone();
            if let Some(known) = known {
                let batch = self.missing(&known, 500)?;
                if !batch.is_empty() {
                    link.send(s, &mut nonce, &Msg::Changes(batch.clone()))?;
                    note(theirs, &batch);
                    continue;
                }
            }
            let asked = std::mem::take(&mut theirs.lock().unwrap().asked);
            if !asked.is_empty() {
                for (sha, offset) in asked {
                    let (total, data) = self.read_piece(&sha, offset)?;
                    link.send(s, &mut nonce, &Msg::Piece { sha, offset, total, data })?;
                }
                continue;
            }
            if let Some((sha, offset)) = self.next_want(theirs)? {
                link.send(s, &mut nonce, &Msg::Want { sha, offset })?;
                continue;
            }
            if self.wait_marks(v, Duration::from_secs(60)) == v {
                link.send(s, &mut nonce, &Msg::Ping)?;
            }
        }
        Ok(())
    }

    /// The next piece to ask this device for, if nothing is already on its way.
    fn next_want(&self, theirs: &Mutex<Talk>) -> Result<Option<(String, u64)>> {
        let mut t = theirs.lock().unwrap();
        if let (Some(sha), Some(next)) = (t.fetching.clone(), t.next.take()) {
            return Ok(Some((sha, next)));
        }
        if t.fetching.is_some() || t.seen.is_none() {
            return Ok(None);
        }
        for sha in self.missing_files()? {
            if !t.lacks.contains(&sha) && self.fetching.lock().unwrap().insert(sha.clone()) {
                t.fetching = Some(sha.clone());
                let have = self.partial_len(&sha);
                return Ok(Some((sha, have)));
            }
        }
        Ok(None)
    }

    fn read_loop(&self, link: &Link, s: &mut TcpStream, theirs: &Mutex<Talk>, peer: &str) -> Result<()> {
        let mut nonce = 0;
        loop {
            match link.recv(s, &mut nonce)? {
                Msg::Seen(seen) => {
                    theirs.lock().unwrap().seen = Some(seen);
                    self.mark_synced(peer)?;
                    self.bump();
                }
                Msg::Changes(list) => {
                    // Noted first, so the writer does not echo them back.
                    note(theirs, &list);
                    self.receive(&list)?;
                    self.mark_synced(peer)?;
                }
                Msg::Want { sha, offset } => {
                    theirs.lock().unwrap().asked.push((sha, offset));
                    self.pulse();
                }
                Msg::Piece { sha, offset, total, data } => {
                    let mut t = theirs.lock().unwrap();
                    ensure!(t.fetching.as_deref() == Some(&sha), "unexpected file");
                    let next = if total == 0 { None } else { self.write_piece(&sha, offset, total, &data)? };
                    if total == 0 {
                        t.lacks.insert(sha.clone());
                    }
                    t.next = next;
                    if next.is_none() {
                        t.fetching = None;
                        self.fetching.lock().unwrap().remove(&sha);
                    }
                    drop(t);
                    if next.is_none() && total > 0 { self.bump() } else { self.pulse() }
                }
                Msg::Ping => self.mark_synced(peer)?,
                Msg::Server(o) => self.take_offer(o)?,
                Msg::Info { .. } => {}
            }
        }
    }
}

fn note(theirs: &Mutex<Talk>, list: &[Change]) {
    if let Some(m) = theirs.lock().unwrap().seen.as_mut() {
        for c in list {
            let e = m.entry(c.device.clone()).or_insert(0);
            *e = (*e).max(c.counter);
        }
    }
}

fn prepare(s: &TcpStream) -> Result<()> {
    s.set_nodelay(true)?;
    s.set_read_timeout(Some(Duration::from_secs(10)))?;
    s.set_write_timeout(Some(Duration::from_secs(15)))?;
    Ok(())
}
