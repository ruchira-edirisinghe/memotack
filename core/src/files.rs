//! Photos, voice notes and videos. Each is stored once, named by the SHA-256 of its content.
use crate::store::{gone, now_ms, random_hex, Core};
use anyhow::{ensure, Context, Result};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};

const PIECE: usize = 256 * 1024;

pub(crate) fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

fn is_hex(s: &str) -> bool {
    !s.is_empty() && s.len() <= 64 && s.bytes().all(|b| b.is_ascii_hexdigit())
}

pub(crate) fn hash(p: &Path) -> Result<String> {
    let (mut f, mut h, mut b) = (File::open(p)?, Sha256::new(), vec![0; 1 << 16]);
    loop {
        let n = f.read(&mut b)?;
        if n == 0 {
            return Ok(hex(&h.finalize()));
        }
        h.update(&b[..n]);
    }
}

impl Core {
    /// Where a file lives. Names come from other devices, so anything but a hash is refused.
    pub fn file_path(&self, sha: &str) -> Result<PathBuf> {
        ensure!(is_hex(sha) && sha.len() == 64, "bad file name");
        Ok(self.dir.join("files").join(sha))
    }

    fn part(&self, name: &str) -> Result<PathBuf> {
        ensure!(is_hex(name), "bad file name");
        Ok(self.dir.join("files").join(format!("{name}.part")))
    }

    pub fn file_begin(&self) -> Result<String> {
        let token = random_hex(8);
        File::create(self.part(&token)?)?;
        Ok(token)
    }

    /// Added piece by piece, so a recording survives a crash up to its last second.
    pub fn file_append(&self, token: &str, data: &str) -> Result<()> {
        let mut f = OpenOptions::new().append(true).open(self.part(token)?)?;
        f.write_all(&B64.decode(data)?)?;
        Ok(())
    }

    /// Finishes a file and ties it to its owner through `fields` (task, kind, mime, name, seconds).
    pub fn file_end(&self, token: &str, mut fields: Map<String, Value>) -> Result<String> {
        let p = self.part(token)?;
        let sha = hash(&p)?;
        let bytes = fs::metadata(&p)?.len();
        ensure!(bytes > 0, "the file is empty");
        fs::rename(&p, self.file_path(&sha)?)?;
        fields.insert("sha".into(), json!(sha));
        fields.insert("bytes".into(), json!(bytes));
        fields.insert("created".into(), json!(now_ms()));
        let id = random_hex(16);
        self.set("file", &id, fields)?;
        Ok(id)
    }

    pub fn file_cancel(&self, token: &str) -> Result<()> {
        let _ = fs::remove_file(self.part(token)?);
        Ok(())
    }

    /// Files that some item uses and this device does not have yet, smallest first.
    pub(crate) fn missing_files(&self) -> Result<Vec<String>> {
        let mut v: Vec<(u64, String)> = vec![];
        for f in self.all("file")?.iter().filter(|f| !gone(f)) {
            if let Some(sha) = f.get("sha").and_then(Value::as_str) {
                if self.file_path(sha).is_ok_and(|p| !p.exists()) {
                    v.push((f.get("bytes").and_then(Value::as_u64).unwrap_or(0), sha.into()));
                }
            }
        }
        v.sort();
        v.dedup();
        Ok(v.into_iter().map(|x| x.1).collect())
    }

    pub(crate) fn partial_len(&self, sha: &str) -> u64 {
        self.part(sha).ok().and_then(|p| fs::metadata(p).ok()).map_or(0, |m| m.len())
    }

    pub(crate) fn read_piece(&self, sha: &str, offset: u64) -> Result<(u64, String)> {
        let Ok(mut f) = File::open(self.file_path(sha)?) else { return Ok((0, String::new())) };
        let total = f.metadata()?.len();
        f.seek(SeekFrom::Start(offset))?;
        let mut b = Vec::with_capacity(PIECE);
        f.take(PIECE as u64).read_to_end(&mut b)?;
        Ok((total, B64.encode(b)))
    }

    /// Saves a received piece. Returns where to continue, or None when the file is complete.
    pub(crate) fn write_piece(&self, sha: &str, offset: u64, total: u64, data: &str) -> Result<Option<u64>> {
        let (p, b) = (self.part(sha)?, B64.decode(data)?);
        let mut f = OpenOptions::new().create(true).append(true).open(&p)?;
        let len = f.metadata()?.len();
        ensure!(len == offset, "file pieces out of order");
        f.write_all(&b)?;
        let len = len + b.len() as u64;
        if len < total && !b.is_empty() {
            return Ok(Some(len));
        }
        drop(f);
        if hash(&p)? != sha {
            fs::remove_file(&p)?;
            anyhow::bail!("a file arrived damaged and will be fetched again");
        }
        fs::rename(&p, self.file_path(sha)?).context("save file")?;
        Ok(None)
    }

    /// Frees space: bin items over 30 days old and finished videos not marked Keep.
    pub fn clean_up(&self) -> Result<()> {
        let old = now_ms() - 30 * 86_400_000;
        let tasks = self.all("task")?;
        let files = self.all("file")?;
        let time = |m: &Map<String, Value>, k: &str| m.get(k).and_then(Value::as_i64);
        for f in &files {
            let t = tasks.iter().find(|t| t["id"].as_str() == f.get("task").and_then(Value::as_str));
            let done_long = t.is_some_and(|t| time(t, "done_at").is_some_and(|d| d < old) && t.get("status") == Some(&json!("done")));
            let binned = t.is_some_and(|t| time(t, "deleted").is_some_and(|d| d < old));
            let video = f.get("kind") == Some(&json!("video")) && f.get("keep") != Some(&json!(true));
            if !gone(f) && (binned || (video && done_long)) {
                self.set("file", f["id"].as_str().unwrap_or(""), Map::from_iter([("deleted".into(), json!(now_ms()))]))?;
            }
        }
        // Content leaves the disk only when nothing uses it any more.
        let files = self.all("file")?;
        for f in files.iter().filter(|f| time(f, "deleted").is_some_and(|d| d < old || binned_file(f))) {
            let sha = f.get("sha").and_then(Value::as_str).unwrap_or("");
            if !files.iter().any(|g| !gone(g) && g.get("sha") == f.get("sha")) {
                let _ = self.file_path(sha).map(fs::remove_file);
            }
        }
        Ok(())
    }
}

fn binned_file(f: &Map<String, Value>) -> bool {
    f.get("kind") == Some(&json!("video"))
}
