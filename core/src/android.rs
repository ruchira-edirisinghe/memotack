//! Lets Kotlin use the core with no screen open.
use crate::Core;
use anyhow::{Context, Result};
use jni::objects::{JClass, JString};
use jni::sys::jstring;
use jni::JNIEnv;
use serde_json::{json, Value};
use std::sync::{Arc, OnceLock};

static CORE: OnceLock<Arc<Core>> = OnceLock::new();

fn run(input: &str) -> Result<Value> {
    let v: Value = serde_json::from_str(input)?;
    if v["do"] == "open" {
        if CORE.get().is_none() {
            let dir = v["dir"].as_str().context("dir")?;
            let _ = CORE.set(Core::open(dir.as_ref(), v["name"].as_str().context("name")?)?);
        }
        return Ok(json!({}));
    }
    crate::call(CORE.get().context("not open")?, &v)
}

#[no_mangle]
pub extern "system" fn Java_app_memotack_Core_call(mut env: JNIEnv, _: JClass, input: JString) -> jstring {
    let text: String = env.get_string(&input).map(Into::into).unwrap_or_default();
    let out = std::panic::catch_unwind(|| run(&text))
        .unwrap_or_else(|_| Err(anyhow::anyhow!("core crashed")))
        .unwrap_or_else(|e| json!({"error": format!("{e:#}")}));
    env.new_string(out.to_string()).map(|s| s.into_raw()).unwrap_or(std::ptr::null_mut())
}
