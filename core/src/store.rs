use anyhow::{Context, Result};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

/// One edit. Numbered per device, so two devices can tell exactly what the other is missing.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Change {
    pub device: String,
    pub counter: i64,
    pub clock: i64,
    /// task, file, space, setting or profile
    pub kind: String,
    pub id: String,
    pub fields: Map<String, Value>,
}

#[derive(Clone, Debug, Serialize)]
pub struct Peer {
    pub id: String,
    pub name: String,
    pub last_synced: i64,
    pub connected: bool,
}

pub(crate) type Seen = BTreeMap<String, i64>;

pub struct Core {
    pub(crate) db: Mutex<Connection>,
    pub id: String,
    pub name: String,
    pub(crate) private: Vec<u8>,
    pub(crate) dir: PathBuf,
    /// (data version, session pulse). The pulse wakes connections without redrawing screens.
    version: Mutex<(u64, u64)>,
    changed: Condvar,
    pub(crate) fetching: Mutex<HashSet<String>>,
    pub(crate) sessions: Mutex<HashSet<String>>,
    pub(crate) pairing: Mutex<Option<crate::net::Pairing>>,
    pub(crate) port: Mutex<Option<u16>>,
    pub(crate) relay: crate::relay::Relay,
}

/// Card colours, ordered so that neighbours are easy to tell apart. The screens draw them.
pub const COLOURS: [&str; 8] = ["lilac", "teal", "coral", "blue", "rose", "green", "amber", "black"];

pub(crate) fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

pub(crate) fn random_hex(bytes: usize) -> String {
    let mut b = vec![0u8; bytes];
    getrandom::getrandom(&mut b).expect("system random source");
    b.iter().map(|x| format!("{x:02x}")).collect()
}

impl Core {
    pub fn open(dir: &Path, name: &str) -> Result<Arc<Core>> {
        std::fs::create_dir_all(dir.join("files"))?;
        let db = Connection::open(dir.join("memotack.db")).context("open database")?;
        db.busy_timeout(Duration::from_secs(5))?;
        db.execute_batch(
            "PRAGMA journal_mode=WAL;
             CREATE TABLE IF NOT EXISTS me(k TEXT PRIMARY KEY, v BLOB);
             CREATE TABLE IF NOT EXISTS change(device TEXT, counter INTEGER, clock INTEGER, kind TEXT, id TEXT, fields TEXT,
                PRIMARY KEY(device, counter));
             CREATE TABLE IF NOT EXISTS field(kind TEXT, id TEXT, name TEXT, value TEXT, clock INTEGER, device TEXT,
                PRIMARY KEY(kind, id, name));
             CREATE TABLE IF NOT EXISTS relay_seen(device TEXT PRIMARY KEY, counter INTEGER);
             CREATE TABLE IF NOT EXISTS peer(id TEXT PRIMARY KEY, name TEXT, key BLOB, last_synced INTEGER);",
        )?;
        let id: Option<String> = db.query_row("SELECT v FROM me WHERE k='id'", [], |r| r.get(0)).optional()?;
        let id = match id {
            Some(id) => id,
            None => {
                let id = random_hex(16);
                let pair = snow::Builder::new(crate::net::SYNC.parse()?).generate_keypair()?;
                let tx = db.unchecked_transaction()?;
                tx.execute("INSERT INTO me VALUES('id', ?1)", [&id])?;
                tx.execute("INSERT INTO me VALUES('private', ?1)", [&pair.private])?;
                tx.commit()?;
                id
            }
        };
        let private = db.query_row("SELECT v FROM me WHERE k='private'", [], |r| r.get(0))?;
        Ok(Arc::new(Core {
            db: Mutex::new(db),
            id,
            name: name.into(),
            private,
            dir: dir.into(),
            version: Mutex::new((1, 0)),
            fetching: Default::default(),
            changed: Condvar::new(),
            sessions: Default::default(),
            pairing: Mutex::new(None),
            port: Mutex::new(None),
            relay: crate::relay::Relay::new()?,
        }))
    }

    pub fn version(&self) -> u64 {
        self.version.lock().unwrap().0
    }

    /// Blocks until something differs from `since`, or the time is up. Returns the current version.
    pub fn wait(&self, since: u64, max: Duration) -> u64 {
        let g = self.version.lock().unwrap();
        self.changed.wait_timeout_while(g, max, |v| v.0 == since).unwrap().0 .0
    }

    pub(crate) fn bump(&self) {
        self.version.lock().unwrap().0 += 1;
        self.changed.notify_all();
        self.relay.nudge();
    }

    pub(crate) fn pulse(&self) {
        self.version.lock().unwrap().1 += 1;
        self.changed.notify_all();
    }

    pub(crate) fn marks(&self) -> (u64, u64) {
        *self.version.lock().unwrap()
    }

    /// For connections: wakes on new data or on a pulse.
    pub(crate) fn wait_marks(&self, since: (u64, u64), max: Duration) -> (u64, u64) {
        let g = self.version.lock().unwrap();
        *self.changed.wait_timeout_while(g, max, |v| *v == since).unwrap().0
    }

    pub fn add(&self, mut fields: Map<String, Value>) -> Result<String> {
        let id = random_hex(16);
        for (k, v) in [("title", json!("")), ("status", json!("open")), ("created", json!(now_ms()))] {
            fields.entry(k).or_insert(v);
        }
        if fields.get("colour").and_then(Value::as_str).is_none() {
            fields.insert("colour".into(), json!(self.free_colour()?));
        }
        self.set("task", &id, fields)?;
        Ok(id)
    }

    /// The card colour used least by the open tasks, so tasks next to each other look different.
    fn free_colour(&self) -> Result<&'static str> {
        let open: Vec<_> = self.tasks()?.into_iter().filter(|t| t.get("status") != Some(&json!("done"))).collect();
        let used = |c: &str| open.iter().filter(|t| t.get("colour").and_then(Value::as_str) == Some(c)).count();
        Ok(COLOURS.into_iter().min_by_key(|c| used(c)).unwrap_or(COLOURS[0]))
    }

    pub fn set(&self, kind: &str, id: &str, fields: Map<String, Value>) -> Result<()> {
        self.set_many(vec![(kind.into(), id.into(), fields)])
    }

    /// Several edits at once: all are saved, or none.
    pub fn set_many(&self, edits: Vec<(String, String, Map<String, Value>)>) -> Result<()> {
        {
            let mut db = self.db.lock().unwrap();
            let tx = db.transaction()?;
            let mut counter: i64 =
                tx.query_row("SELECT COALESCE(MAX(counter),0) FROM change WHERE device=?1", [&self.id], |r| r.get(0))?;
            // Real time in the high bits, a counter in the low 16: later edits always sort later,
            // even when this device's clock is behind one it has synced with.
            let mut clock: i64 = tx.query_row("SELECT COALESCE(MAX(clock),0) FROM change", [], |r| r.get(0))?;
            for (kind, id, fields) in edits {
                counter += 1;
                clock = (now_ms() << 16).max(clock + 1);
                apply(&tx, &Change { device: self.id.clone(), counter, clock, kind, id, fields })?;
            }
            tx.commit()?;
        }
        self.bump();
        Ok(())
    }

    /// Everything of one kind, deleted items included, each as its fields plus "id".
    pub fn all(&self, kind: &str) -> Result<Vec<Map<String, Value>>> {
        let db = self.db.lock().unwrap();
        let mut q = db.prepare("SELECT id, name, value FROM field WHERE kind=?1 ORDER BY id")?;
        let rows = q.query_map([kind], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?)))?;
        let mut out: Vec<Map<String, Value>> = vec![];
        for row in rows {
            let (id, name, value) = row?;
            if out.last().and_then(|m| m["id"].as_str()) != Some(&id) {
                out.push(Map::from_iter([("id".to_string(), json!(id))]));
            }
            out.last_mut().unwrap().insert(name, serde_json::from_str(&value)?);
        }
        Ok(out)
    }

    pub fn one(&self, kind: &str, id: &str) -> Result<Option<Map<String, Value>>> {
        Ok(self.all(kind)?.into_iter().find(|m| m["id"] == id))
    }

    /// Tasks in the order every screen shows them: the chosen one, then by time, then by age.
    pub fn tasks(&self) -> Result<Vec<Map<String, Value>>> {
        let mut t = self.all("task")?;
        t.retain(|t| !gone(t));
        let n = |t: &Map<String, Value>, k: &str| t.get(k).and_then(Value::as_i64);
        t.sort_by_key(|t| (n(t, "due").unwrap_or(i64::MAX), n(t, "created").unwrap_or(0), t["id"].to_string()));
        let now = (0..t.len()).filter(|&i| t[i].get("status") == Some(&json!("open")) && n(&t[i], "now_at").is_some()).max_by_key(|&i| n(&t[i], "now_at"));
        if let Some(i) = now {
            let x = t.remove(i);
            t.insert(0, x);
        }
        Ok(t)
    }

    /// Finishes a task. A repeating one gets its next turn, with an id both devices would pick.
    pub fn done(&self, id: &str) -> Result<()> {
        let t = self.one("task", id)?.context("no such task")?;
        if t.get("status") == Some(&json!("done")) {
            return Ok(());
        }
        let finished = json!({"status": "done", "done_at": now_ms(), "now_at": null}).as_object().unwrap().clone();
        let mut edits = vec![("task".to_string(), id.to_string(), finished)];
        let (due, rule) = (t.get("due").and_then(Value::as_i64), t.get("repeat").and_then(Value::as_str));
        if let (Some(due), Some(rule)) = (due, rule) {
            if let Some(next) = next_time(due, rule, now_ms()) {
                let mut n = t.clone();
                for k in ["id", "now_at", "done_at", "snoozes"] {
                    n.remove(k);
                }
                n.insert("due".into(), json!(next));
                n.insert("status".into(), json!("open"));
                // It is back in the bin when this was finished once before and then undone.
                n.insert("deleted".into(), Value::Null);
                if let Some(steps) = n.get_mut("steps").and_then(Value::as_array_mut) {
                    steps.iter_mut().for_each(|s| s["done"] = json!(false));
                }
                edits.push(("task".into(), next_id(id, due), n));
            }
        }
        self.set_many(edits)
    }

    /// Takes a finished task back. The next turn that finishing it made goes away again.
    pub fn undone(&self, id: &str, status: &str) -> Result<()> {
        let t = self.one("task", id)?.context("no such task")?;
        let back = json!({"status": status, "done_at": null}).as_object().unwrap().clone();
        let mut edits = vec![("task".to_string(), id.to_string(), back)];
        if let (Some(due), Some(_)) = (t.get("due").and_then(Value::as_i64), t.get("repeat").and_then(Value::as_str)) {
            let nid = next_id(id, due);
            if self.one("task", &nid)?.is_some_and(|n| n.get("status") == Some(&json!("open")) && !gone(&n)) {
                edits.push(("task".into(), nid, Map::from_iter([("deleted".into(), json!(now_ms()))])));
            }
        }
        self.set_many(edits)
    }

    pub fn snooze(&self, id: &str, minutes: i64) -> Result<()> {
        let t = self.one("task", id)?.context("no such task")?;
        let n = t.get("snoozes").and_then(Value::as_i64).unwrap_or(0) + 1;
        let v = json!({"due": now_ms() + minutes * 60_000, "snoozes": n, "now_at": null});
        self.set("task", id, v.as_object().unwrap().clone())
    }

    pub(crate) fn me(&self, k: &str) -> Result<Option<Value>> {
        let v: Option<String> = self.db.lock().unwrap().query_row("SELECT v FROM me WHERE k=?1", [k], |r| r.get(0)).optional()?;
        Ok(v.and_then(|v| serde_json::from_str(&v).ok()))
    }

    pub(crate) fn set_me(&self, k: &str, v: &Value) -> Result<()> {
        self.db.lock().unwrap().execute("INSERT INTO me VALUES(?1,?2) ON CONFLICT(k) DO UPDATE SET v=?2", params![k, v.to_string()])?;
        Ok(())
    }

    /// Choices that belong to this device only and are never synced.
    pub fn local(&self) -> Map<String, Value> {
        self.me("local").ok().flatten().and_then(|v| v.as_object().cloned()).unwrap_or_default()
    }

    pub fn set_local(&self, k: &str, v: Value) -> Result<()> {
        let mut m = self.local();
        m.insert(k.into(), v);
        self.set_me("local", &Value::Object(m))?;
        self.bump();
        if k == "server" {
            self.relay_now();
        }
        Ok(())
    }

    /// Whether this device talks to others directly on the same network.
    pub fn wifi(&self) -> bool {
        self.local().get("wifi") != Some(&json!(false))
    }

    pub(crate) fn seen(&self) -> Result<Seen> {
        let db = self.db.lock().unwrap();
        let mut q = db.prepare("SELECT device, MAX(counter) FROM change GROUP BY device")?;
        let r = q.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<_>>()?;
        Ok(r)
    }

    /// Up to `most` changes the other side has not got, oldest first per device.
    pub(crate) fn missing(&self, seen: &Seen, most: usize) -> Result<Vec<Change>> {
        let db = self.db.lock().unwrap();
        let mut q = db.prepare("SELECT device, counter, clock, kind, id, fields FROM change ORDER BY device, counter")?;
        let mut rows = q.query([])?;
        let mut out = vec![];
        while let Some(r) = rows.next()? {
            let (device, counter): (String, i64) = (r.get(0)?, r.get(1)?);
            if counter > seen.get(&device).copied().unwrap_or(0) {
                let fields: String = r.get(5)?;
                out.push(Change { device, counter, clock: r.get(2)?, kind: r.get(3)?, id: r.get(4)?, fields: serde_json::from_str(&fields)? });
                if out.len() == most {
                    break;
                }
            }
        }
        Ok(out)
    }

    pub(crate) fn receive(&self, changes: &[Change]) -> Result<()> {
        let mut fresh = false;
        {
            let mut db = self.db.lock().unwrap();
            let tx = db.transaction()?;
            for c in changes {
                fresh |= apply(&tx, c)?;
            }
            tx.commit()?;
        }
        if fresh {
            self.bump();
        }
        Ok(())
    }

    pub fn peers(&self) -> Result<Vec<Peer>> {
        let on = self.sessions.lock().unwrap().clone();
        let db = self.db.lock().unwrap();
        let mut q = db.prepare("SELECT id, name, last_synced FROM peer ORDER BY name")?;
        let r = q
            .query_map([], |r| {
                let id: String = r.get(0)?;
                Ok(Peer { connected: on.contains(&id), id, name: r.get(1)?, last_synced: r.get(2)? })
            })?
            .collect::<rusqlite::Result<_>>()?;
        Ok(r)
    }

    pub fn forget(&self, peer: &str) -> Result<()> {
        self.db.lock().unwrap().execute("DELETE FROM peer WHERE id=?1", [peer])?;
        self.lock_out(peer)?;
        self.bump();
        Ok(())
    }

    pub(crate) fn save_peer(&self, id: &str, name: &str, key: &[u8]) -> Result<()> {
        self.db.lock().unwrap().execute(
            "INSERT INTO peer VALUES(?1,?2,?3,0) ON CONFLICT(id) DO UPDATE SET name=?2, key=?3",
            params![id, name, key],
        )?;
        Ok(())
    }

    pub(crate) fn peer_key(&self, id: &str) -> Result<Option<Vec<u8>>> {
        Ok(self.db.lock().unwrap().query_row("SELECT key FROM peer WHERE id=?1", [id], |r| r.get(0)).optional()?)
    }

    pub(crate) fn peer_by_key(&self, key: &[u8]) -> Result<Option<String>> {
        Ok(self.db.lock().unwrap().query_row("SELECT id FROM peer WHERE key=?1", [key], |r| r.get(0)).optional()?)
    }

    pub(crate) fn mark_synced(&self, id: &str) -> Result<()> {
        self.db.lock().unwrap().execute("UPDATE peer SET last_synced=?2 WHERE id=?1", params![id, now_ms()])?;
        Ok(())
    }
}

/// Stores a change once and updates each field it wins. True when the change was new.
fn apply(db: &Connection, c: &Change) -> Result<bool> {
    let n = db.execute(
        "INSERT OR IGNORE INTO change VALUES(?1,?2,?3,?4,?5,?6)",
        params![c.device, c.counter, c.clock, c.kind, c.id, serde_json::to_string(&c.fields)?],
    )?;
    if n == 0 {
        return Ok(false);
    }
    for (name, value) in &c.fields {
        db.execute(
            "INSERT INTO field VALUES(?1,?2,?3,?4,?5,?6) ON CONFLICT(kind,id,name) DO UPDATE
             SET value=excluded.value, clock=excluded.clock, device=excluded.device
             WHERE (excluded.clock, excluded.device) > (field.clock, field.device)",
            params![c.kind, c.id, name, value.to_string(), c.clock, c.device],
        )?;
    }
    Ok(true)
}

/// Both devices pick the same id for the next turn, so it is never made twice.
fn next_id(id: &str, due: i64) -> String {
    crate::files::hex(&Sha256::digest(format!("{id}/{due}")))[..32].to_string()
}

pub(crate) fn gone(m: &Map<String, Value>) -> bool {
    m.get("deleted").is_some_and(|d| !d.is_null() && d != &json!(false))
}

/// The next turn after both the old time and now, at the same local clock time.
pub(crate) fn next_time(due: i64, rule: &str, now: i64) -> Option<i64> {
    use chrono::{Datelike, Days, Local, Months, TimeZone, Weekday};
    let start = Local.timestamp_millis_opt(due).single()?.naive_local();
    (1..4000u32).find_map(|i| {
        let d = match rule {
            "daily" => start.checked_add_days(Days::new(i as u64))?,
            "weekly" => start.checked_add_days(Days::new(7 * i as u64))?,
            // Counted from the first date, so the 31st comes back after a short month.
            "monthly" => start.checked_add_months(Months::new(i))?,
            "weekdays" => {
                let d = start.checked_add_days(Days::new(i as u64))?;
                if matches!(d.weekday(), Weekday::Sat | Weekday::Sun) {
                    return None;
                }
                d
            }
            _ => return None,
        };
        let at = Local.from_local_datetime(&d).earliest()?.timestamp_millis();
        (at > now && at > due).then_some(at)
    })
}
