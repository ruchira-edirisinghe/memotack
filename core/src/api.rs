//! The one JSON interface that every screen uses, on the phone and on the PC.
use crate::store::{gone, Core};
use crate::Restore;
use anyhow::{bail, Context, Result};
use serde_json::{json, Map, Value};
use std::sync::Arc;
use std::time::Duration;

pub fn call(core: &Arc<Core>, v: &Value) -> Result<Value> {
    let s = |k: &str| v[k].as_str().with_context(|| format!("missing {k}"));
    let fields = || v["fields"].as_object().cloned().context("missing fields");
    let live = |kind: &str| -> Result<Vec<Map<String, Value>>> {
        Ok(core.all(kind)?.into_iter().filter(|m| !gone(m)).collect())
    };
    Ok(match s("do")? {
        "state" => {
            let settings: Map<String, Value> =
                core.all("setting")?.into_iter().map(|m| (m["id"].as_str().unwrap_or("").into(), m.get("value").cloned().unwrap_or(Value::Null))).collect();
            let files: Vec<_> = live("file")?
                .into_iter()
                .map(|mut f| {
                    let here = f.get("sha").and_then(Value::as_str).and_then(|x| core.file_path(x).ok()).is_some_and(|p| p.exists());
                    f.insert("here".into(), json!(here));
                    f
                })
                .collect();
            json!({
                "id": core.id, "device": core.name, "version": core.version(), "tasks": core.tasks()?, "files": files,
                "spaces": live("space")?, "settings": settings, "profile": core.one("profile", "me")?, "peers": core.peers()?,
                "pairing": core.is_pairing(), "local": core.local(), "server": core.relay_state(),
            })
        }
        "bin" => json!(core.all("task")?.into_iter().filter(gone).collect::<Vec<_>>()),
        "add" => json!({"id": core.add(fields()?)?}),
        "set" => {
            core.set(s("kind")?, s("id")?, fields()?)?;
            json!({})
        }
        "setting" => {
            core.set("setting", s("id")?, Map::from_iter([("value".into(), v["value"].clone())]))?;
            json!({})
        }
        "done" => {
            core.done(s("id")?)?;
            json!({})
        }
        "undone" => {
            core.undone(s("id")?, v["status"].as_str().unwrap_or("open"))?;
            json!({})
        }
        "snooze" => {
            core.snooze(s("id")?, v["minutes"].as_i64().unwrap_or(10))?;
            json!({})
        }
        "wait" => json!({"version": core.wait(v["since"].as_u64().unwrap_or(0), Duration::from_secs(300))}),
        "local" => {
            core.set_local(s("id")?, v["value"].clone())?;
            json!({})
        }
        "server_start" => {
            core.start_relay();
            json!({})
        }
        // The network came back or the app was opened: do not wait for the next retry.
        "server_now" => {
            core.relay_now();
            json!({})
        }
        "server_setup" => json!({"url": core.relay_setup(s("token")?)?}),
        "server_use" => {
            core.relay_use(s("url")?)?;
            json!({})
        }
        "server_join" => {
            core.relay_join(s("url")?, s("code")?)?;
            json!({})
        }
        "listen" => json!({"port": core.listen()?}),
        "new_code" => json!({"code": core.new_code()}),
        "code" => {
            core.use_code(s("code")?);
            json!({})
        }
        "cancel_code" => {
            core.cancel_code();
            json!({})
        }
        "forget" => {
            core.forget(s("id")?)?;
            json!({})
        }
        "file_begin" => json!({"token": core.file_begin()?}),
        "file_append" => {
            core.file_append(s("token")?, s("data")?)?;
            json!({})
        }
        "file_end" => json!({"id": core.file_end(s("token")?, fields()?)?}),
        "file_cancel" => {
            core.file_cancel(s("token")?)?;
            json!({})
        }
        "file_path" => json!({"path": core.file_path(s("sha")?)?}),
        "clean_up" => {
            core.clean_up()?;
            json!({})
        }
        "backup" => {
            core.backup(s("path")?.as_ref(), s("password")?, v["videos"].as_bool().unwrap_or(false))?;
            json!({})
        }
        "restore" => {
            let how = if v["replace"] == json!(true) { Restore::Replace } else { Restore::AddMissing };
            json!({"tasks": core.restore(s("path")?.as_ref(), s("password")?, how)?})
        }
        other => bail!("unknown call {other}"),
    })
}
