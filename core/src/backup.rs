//! One encrypted file with everything in it. Uses the age format, so a password opens it anywhere.
use crate::store::{gone, now_ms, Change, Core};
use anyhow::{bail, ensure, Context, Result};
use serde_json::{json, Map, Value};
use std::collections::BTreeMap;
use std::fs::{self, File};
use std::io::{BufReader, BufWriter, Read, Write};
use std::path::Path;

const MAGIC: &[u8] = b"MEMOTACK BACKUP 1\n";
const KINDS: [&str; 5] = ["task", "file", "space", "setting", "profile"];

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Restore {
    /// Brings back what is missing or deleted here. Newer edits stay.
    AddMissing,
    /// Makes everything match the backup. Other items go to the bin.
    Replace,
}

fn put(w: &mut impl Write, name: &str, len: u64, r: &mut impl Read) -> Result<()> {
    w.write_all(&(name.len() as u32).to_be_bytes())?;
    w.write_all(name.as_bytes())?;
    w.write_all(&len.to_be_bytes())?;
    ensure!(std::io::copy(&mut r.take(len), w)? == len, "a file changed during backup");
    Ok(())
}

impl Core {
    pub fn backup(&self, to: &Path, password: &str, videos: bool) -> Result<()> {
        ensure!(!password.is_empty(), "a backup needs a password");
        // Written beside the target first, so a failed backup never replaces a good one.
        let tmp = to.with_extension("part");
        let changes = self.missing(&BTreeMap::new(), usize::MAX)?;
        let enc = age::Encryptor::with_user_passphrase(age::secrecy::Secret::new(password.to_owned()));
        let mut w = enc.wrap_output(BufWriter::new(File::create(&tmp)?))?;
        w.write_all(MAGIC)?;
        let body = serde_json::to_vec(&changes)?;
        put(&mut w, "changes", body.len() as u64, &mut body.as_slice())?;
        for f in self.all("file")?.iter().filter(|f| !gone(f) && (videos || f.get("kind") != Some(&json!("video")))) {
            let sha = f.get("sha").and_then(Value::as_str).unwrap_or("");
            if let Ok(mut b) = File::open(self.file_path(sha)?) {
                let len = b.metadata()?.len();
                put(&mut w, sha, len, &mut b)?;
            }
        }
        put(&mut w, "end", 0, &mut std::io::empty())?;
        w.finish()?.into_inner().map_err(|e| e.into_error())?.sync_all()?;
        fs::rename(&tmp, to)?;
        Ok(())
    }

    /// Reads and checks the whole file before touching any data. Returns how many tasks it holds.
    pub fn restore(&self, from: &Path, password: &str, how: Restore) -> Result<usize> {
        let dec = match age::Decryptor::new(BufReader::new(File::open(from)?)).context("this is not a Memotack backup")? {
            age::Decryptor::Passphrase(d) => d,
            _ => bail!("this is not a Memotack backup"),
        };
        let mut r = dec
            .decrypt(&age::secrecy::Secret::new(password.to_owned()), None)
            .map_err(|_| anyhow::anyhow!("wrong password"))?;
        let mut magic = vec![0; MAGIC.len()];
        r.read_exact(&mut magic)?;
        ensure!(magic == MAGIC, "this backup is from a newer version of Memotack");
        let hold = self.dir.join("restore");
        let _ = fs::remove_dir_all(&hold);
        fs::create_dir_all(&hold)?;
        let result = self.read_parts(&mut r, &hold).context("the backup is damaged. Nothing was changed").and_then(|c| self.bring_back(c, &hold, how));
        let _ = fs::remove_dir_all(&hold);
        result
    }

    fn read_parts(&self, r: &mut impl Read, hold: &Path) -> Result<Vec<Change>> {
        let mut changes = None;
        loop {
            let (mut n, mut l) = ([0; 4], [0; 8]);
            r.read_exact(&mut n)?;
            let mut name = vec![0; (u32::from_be_bytes(n) as usize).min(100)];
            r.read_exact(&mut name)?;
            let name = String::from_utf8(name)?;
            r.read_exact(&mut l)?;
            let len = u64::from_be_bytes(l);
            match name.as_str() {
                "end" => return changes.context("no tasks in the file"),
                "changes" => {
                    let mut b = vec![];
                    ensure!(r.take(len).read_to_end(&mut b)? as u64 == len, "cut short");
                    changes = Some(serde_json::from_slice(&b)?);
                }
                sha => {
                    self.file_path(sha)?;
                    let p = hold.join(sha);
                    ensure!(std::io::copy(&mut r.take(len), &mut File::create(&p)?)? == len, "cut short");
                    ensure!(crate::files::hash(&p)? == sha, "a file inside is damaged");
                }
            }
        }
    }

    fn bring_back(&self, changes: Vec<Change>, hold: &Path, how: Restore) -> Result<usize> {
        self.safety_copy()?;
        for f in fs::read_dir(hold)? {
            let f = f?;
            let to = self.file_path(&f.file_name().to_string_lossy())?;
            if !to.exists() {
                fs::rename(f.path(), to)?;
            }
        }
        // The state as it was in the backup: newest value of each field.
        let mut then: BTreeMap<(String, String), BTreeMap<String, (i64, String, Value)>> = BTreeMap::new();
        for c in &changes {
            let e = then.entry((c.kind.clone(), c.id.clone())).or_default();
            for (k, v) in &c.fields {
                if e.get(k).map_or(true, |o| (o.0, &o.1) < (c.clock, &c.device)) {
                    e.insert(k.clone(), (c.clock, c.device.clone(), v.clone()));
                }
            }
        }
        // The old edits keep their old times, so a paired device with newer ones still wins.
        self.receive(&changes)?;
        let mut edits = vec![];
        for kind in KINDS {
            for now in self.all(kind)? {
                let id = now["id"].as_str().unwrap_or("").to_string();
                let old: Option<Map<String, Value>> =
                    then.get(&(kind.to_string(), id.clone())).map(|f| f.iter().map(|(k, v)| (k.clone(), v.2.clone())).collect());
                let mut fix = Map::new();
                match (&old, how) {
                    (Some(old), Restore::AddMissing) => {
                        if gone(&now) && !gone(old) {
                            fix.insert("deleted".into(), Value::Null);
                        }
                    }
                    (Some(old), Restore::Replace) => {
                        for k in now.keys().filter(|k| *k != "id") {
                            let v = old.get(k).cloned().unwrap_or(Value::Null);
                            if now[k] != v {
                                fix.insert(k.clone(), v);
                            }
                        }
                    }
                    (None, Restore::Replace) if !gone(&now) && kind != "setting" => {
                        fix.insert("deleted".into(), json!(now_ms()));
                    }
                    _ => {}
                }
                if !fix.is_empty() {
                    edits.push((kind.to_string(), id, fix));
                }
            }
        }
        self.set_many(edits)?;
        Ok(then.iter().filter(|((k, _), f)| k == "task" && f.get("deleted").map_or(true, |d| d.2.is_null())).count())
    }

    /// A copy of the database kept on this device before a restore.
    pub fn safety_copy(&self) -> Result<()> {
        let to = self.dir.join("before-restore.db");
        let _ = fs::remove_file(&to);
        self.db.lock().unwrap().execute("VACUUM INTO ?1", [to.to_string_lossy()])?;
        Ok(())
    }
}
