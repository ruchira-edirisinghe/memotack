//! Runs against the real server code in Cloudflare's local runtime. Start it with `sh tests/relay.sh`.
use memotack_core::{call, Core};
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

fn dev(name: &str) -> Arc<Core> {
    let d: PathBuf = std::env::temp_dir().join(format!("memotack-relay-{}-{name}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    let c = Core::open(&d, name).unwrap();
    // Every test here is about the server alone.
    c.set_local("wifi", json!(false)).unwrap();
    c.start_relay();
    c
}
fn go(c: &Arc<Core>, v: Value) -> Value {
    call(c, &v).unwrap()
}
fn until(what: &str, f: impl Fn() -> bool) -> Duration {
    let t = Instant::now();
    while !f() {
        assert!(t.elapsed() < Duration::from_secs(20), "timed out: {what}");
        thread::sleep(Duration::from_millis(5));
    }
    t.elapsed()
}
fn has(c: &Arc<Core>, title: &str) -> bool {
    c.tasks().unwrap().iter().any(|t| t["title"] == title)
}
fn add(c: &Arc<Core>, title: &str) -> String {
    go(c, json!({"do": "add", "fields": {"title": title}}))["id"].as_str().unwrap().into()
}
fn status(c: &Arc<Core>) -> String {
    go(c, json!({"do": "state"}))["server"]["status"].as_str().unwrap().into()
}
fn join(new: &Arc<Core>, old: &Arc<Core>, url: &str) {
    let code = old.new_code();
    // The code reaches the server a moment after it is shown.
    until("join", || new.relay_join(url, &code).is_ok());
}
fn file(c: &Arc<Core>, task: &str, n: usize, kind: &str) -> String {
    use base64::{engine::general_purpose::STANDARD as B, Engine};
    let t = c.file_begin().unwrap();
    let b: Vec<u8> = (0..n).map(|i| (i * 31 % 253) as u8).collect();
    b.chunks(300_000).for_each(|x| c.file_append(&t, &B.encode(x)).unwrap());
    let id = c.file_end(&t, json!({"task": task, "kind": kind, "mime": "x/y"}).as_object().unwrap().clone()).unwrap();
    c.one("file", &id).unwrap().unwrap()["sha"].as_str().unwrap().into()
}
fn here(c: &Arc<Core>, sha: &str) -> bool {
    c.file_path(sha).unwrap().exists()
}

#[test]
fn everything_through_the_server() {
    let Ok(url) = std::env::var("RELAY_URL") else { return eprintln!("skipped: no RELAY_URL") };
    let (a, b, c) = (dev("Phone A"), dev("PC B"), dev("Tablet C"));
    let secret = "Secret words nobody should read";
    let id = add(&a, secret);
    let photo = file(&a, &id, 900_000, "photo");
    let video = file(&a, &id, 5_000, "video");
    for i in 0..1200 {
        a.set("setting", "filler", json!({"value": i}).as_object().unwrap().clone()).unwrap();
    }
    a.relay_use(&url).unwrap();
    println!("first upload of 1,204 changes and a photo: {:?}", until("a on", || status(&a) == "on"));

    // A stranger cannot take it over, and cannot join without a code.
    assert!(b.relay_use(&url).unwrap_err().to_string().contains("already in use"));
    assert!(b.relay_join(&url, "AAAA BBBB").unwrap_err().to_string().contains("showing a code"));
    let code = a.new_code();
    let wrong = if code.starts_with('A') { "BBBB BBBB" } else { "AAAA AAAA" };
    until("wrong code refused", || b.relay_join(&url, wrong).is_err_and(|e| e.to_string().contains("not right")));
    b.relay_join(&url, &code).unwrap();
    println!("B has everything after {:?}", until("b tasks", || has(&b, secret) && here(&b, &photo)));
    assert_eq!(std::fs::read(a.file_path(&photo).unwrap()).unwrap(), std::fs::read(b.file_path(&photo).unwrap()).unwrap());
    until("a knows b", || a.peers().unwrap().len() == 1 && !a.is_pairing());

    // Videos wait for Wi-Fi unless this device was told to send them.
    assert!(!here(&b, &video));
    a.set_local("server_videos", json!(true)).unwrap();
    until("video", || here(&b, &video));

    let mut t = vec![];
    for i in 0..10 {
        let (x, y) = if i % 2 == 0 { (&a, &b) } else { (&b, &a) };
        let title = format!("live {i}");
        add(x, &title);
        t.push(until("live", || has(y, &title)));
    }
    t.sort();
    println!("live change, median {:?}, slowest {:?}", t[5], t[9]);

    // Both edit the same task while one is away.
    b.set_local("server", json!(false)).unwrap();
    until("b off", || status(&b) == "off");
    b.set("task", &id, json!({"note": "from B"}).as_object().unwrap().clone()).unwrap();
    a.set("task", &id, json!({"title": "renamed by A"}).as_object().unwrap().clone()).unwrap();
    thread::sleep(Duration::from_millis(300));
    b.set_local("server", json!(true)).unwrap();
    b.relay_now();
    until("merge", || [&a, &b].iter().all(|c| c.one("task", &id).unwrap().is_some_and(|t| t["title"] == "renamed by A" && t.get("note") == Some(&json!("from B")))));

    // Removing C locks it out, while B gets the new key by itself.
    join(&c, &b, &url);
    until("c has all", || has(&c, "renamed by A"));
    until("a knows c", || a.peers().unwrap().len() == 2);
    a.forget(&c.id).unwrap();
    until("c refused", || status(&c) == "error");
    let after = add(&a, "after removal");
    until("b still in", || has(&b, "after removal"));
    a.relay_now();
    c.relay_now();
    thread::sleep(Duration::from_secs(2));
    assert!(c.one("task", &after).unwrap().is_none(), "C read a change after it was removed");
    until("b dropped c", || b.peers().unwrap().iter().all(|p| p.id != c.id));
    // The server was emptied and filled again under the new key.
    assert!(status(&a) == "on" && has(&b, secret) == has(&a, secret));

    // A new device can still join, and gets the photo as well.
    let d = dev("New phone D");
    join(&d, &b, &url);
    println!("D has everything after {:?}", until("d", || has(&d, "after removal") && here(&d, &photo)));

    // The removed device can come back only with a code.
    join(&c, &a, &url);
    until("c back", || has(&c, "after removal") && status(&c) == "on" && a.peers().unwrap().len() == 3);
}

#[test]
fn wifi_partner_receives_the_server() {
    let Ok(url) = std::env::var("RELAY_URL2") else { return eprintln!("skipped: no RELAY_URL2") };
    let (a, b) = (dev("A"), dev("B"));
    for x in [&a, &b] {
        x.set_local("wifi", json!(true)).unwrap();
    }
    a.relay_use(&url).unwrap();
    let port = b.listen().unwrap();
    let at = format!("127.0.0.1:{port}").parse().unwrap();
    let code = a.new_code();
    b.use_code(&code);
    a.pair_with(at).unwrap();
    let (a2, bid) = (a.clone(), b.id.clone());
    thread::spawn(move || a2.sync_with(&bid, at));
    until("b on the server", || status(&b) == "on");
    // Direct connection gone: the server carries on.
    for x in [&a, &b] {
        x.set_local("wifi", json!(false)).unwrap();
    }
    until("direct link closed", || !a.peers().unwrap()[0].connected);
    add(&b, "over the server");
    until("arrived", || has(&a, "over the server"));
    a.set_local("server", json!(false)).unwrap();
    until("off", || status(&a) == "off");
}
