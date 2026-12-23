use memotack_core::{Core, PairReply, Restore};
use serde_json::json;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Arc;
use std::thread::{self, sleep};
use std::time::{Duration, Instant};

fn dir() -> PathBuf {
    static N: AtomicU32 = AtomicU32::new(0);
    let d = std::env::temp_dir().join(format!("memotack-test-{}-{}", std::process::id(), N.fetch_add(1, Ordering::SeqCst)));
    let _ = std::fs::remove_dir_all(&d);
    d
}
fn dev(name: &str) -> Arc<Core> {
    Core::open(&dir(), name).unwrap()
}
fn addr(c: &Arc<Core>) -> SocketAddr {
    ([127, 0, 0, 1], c.listen().unwrap()).into()
}
fn until(what: &str, f: impl Fn() -> bool) {
    let t = Instant::now();
    while !f() {
        assert!(t.elapsed() < Duration::from_secs(10), "timed out: {what}");
        sleep(Duration::from_millis(20));
    }
}
fn pair(pc: &Arc<Core>, phone: &Arc<Core>) {
    let code = pc.new_code();
    phone.use_code(&code.to_lowercase());
    assert_eq!(pc.pair_with(addr(phone)).unwrap(), PairReply::Paired(phone.id.clone()));
    until("phone saved the pc", || phone.peers().unwrap().iter().any(|p| p.id == pc.id));
}
fn connect(pc: &Arc<Core>, phone: &Arc<Core>) {
    let (a, b, at) = (pc.clone(), phone.id.clone(), addr(phone));
    thread::spawn(move || a.sync_with(&b, at));
}
fn task(title: &str, due: Option<i64>) -> serde_json::Map<String, serde_json::Value> {
    json!({"title": title, "due": due}).as_object().unwrap().clone()
}
fn view(c: &Core) -> String {
    serde_json::to_string(&c.tasks().unwrap()).unwrap()
}
fn set(c: &Core, id: &str, v: serde_json::Value) {
    c.set("task", id, v.as_object().unwrap().clone()).unwrap();
}

#[test]
fn pairs_and_syncs_live_both_ways() {
    let (pc, phone) = (dev("PC"), dev("Phone"));
    let a = pc.add(task("made on pc before pairing", None)).unwrap();
    phone.add(task("made on phone before pairing", Some(5))).unwrap();
    pair(&pc, &phone);
    connect(&pc, &phone);
    until("first sync", || pc.tasks().unwrap().len() == 2 && view(&pc) == view(&phone));
    let t = Instant::now();
    set(&phone, &a, json!({"status": "done"}));
    until("done reaches pc", || pc.tasks().unwrap().iter().any(|t| t["id"] == a && t["status"] == "done"));
    println!("live change took {:?}", t.elapsed());
    pc.add(task("later", None)).unwrap();
    until("later reaches phone", || view(&pc) == view(&phone));
}

#[test]
fn wrong_code_never_pairs_and_runs_out() {
    let (pc, phone) = (dev("PC"), dev("Phone"));
    let at = addr(&phone);
    pc.new_code();
    assert_eq!(pc.pair_with(at).unwrap(), PairReply::NotReady);
    phone.use_code("AAAA AAAA");
    for _ in 0..5 {
        assert!(pc.pair_with(at).is_err());
    }
    assert!(!pc.is_pairing() && !phone.is_pairing());
    assert!(pc.peers().unwrap().is_empty() && phone.peers().unwrap().is_empty());
}

#[test]
fn code_works_once() {
    let (pc, phone, other) = (dev("PC"), dev("Phone"), dev("Other"));
    let code = pc.new_code();
    phone.use_code(&code);
    pc.pair_with(addr(&phone)).unwrap();
    until("used up", || !phone.is_pairing());
    other.use_code(&code);
    assert_eq!(other.pair_with(addr(&phone)).unwrap(), PairReply::NotReady);
}

#[test]
fn removed_device_is_refused_and_dropped() {
    let (pc, phone) = (dev("PC"), dev("Phone"));
    pair(&pc, &phone);
    connect(&pc, &phone);
    until("connected", || phone.peers().unwrap()[0].connected);
    phone.forget(&pc.id).unwrap();
    until("dropped", || !pc.peers().unwrap()[0].connected);
    assert!(pc.sync_with(&phone.id, addr(&phone)).is_err());
    phone.add(task("private now", None)).unwrap();
    sleep(Duration::from_millis(300));
    assert!(pc.tasks().unwrap().is_empty());
}

#[test]
fn three_devices_offline_edits_converge_through_the_phone() {
    let (home, office, phone) = (dev("Home"), dev("Office"), dev("Phone"));
    pair(&home, &phone);
    pair(&office, &phone);
    let id = home.add(task("report", None)).unwrap();
    connect(&home, &phone);
    until("phone has it", || phone.tasks().unwrap().len() == 1);
    connect(&office, &phone);
    until("office has it", || office.tasks().unwrap().len() == 1);
    // Different fields are both kept, and enough edits to need several batches.
    set(&home, &id, json!({"title": "monthly report"}));
    set(&office, &id, json!({"status": "done"}));
    for i in 0..700 {
        office.add(task(&format!("t{i}"), None)).unwrap();
    }
    until("all equal", || home.tasks().unwrap().len() == 701 && view(&home) == view(&phone) && view(&phone) == view(&office));
    let t = home.tasks().unwrap().into_iter().find(|t| t["id"] == id).unwrap();
    assert_eq!((&t["title"], &t["status"]), (&json!("monthly report"), &json!("done")));
}

#[test]
fn data_and_pairing_survive_a_restart() {
    let (pc, d) = (dev("PC"), dir());
    let phone = Core::open(&d, "Phone").unwrap();
    pair(&pc, &phone);
    phone.add(task("kept", None)).unwrap();
    let id = phone.id.clone();
    let again = Core::open(&d, "Phone").unwrap();
    assert_eq!(again.id, id);
    connect(&pc, &again);
    until("synced after restart", || pc.tasks().unwrap().len() == 1);
}

fn attach(c: &Core, task: &str, kind: &str, bytes: &[u8]) -> String {
    use base64::{engine::general_purpose::STANDARD, Engine};
    let k = c.file_begin().unwrap();
    for b in bytes.chunks(100_000) {
        c.file_append(&k, &STANDARD.encode(b)).unwrap();
    }
    c.file_end(&k, json!({"task": task, "kind": kind}).as_object().unwrap().clone()).unwrap();
    c.one_sha(task)
}
trait Sha {
    fn one_sha(&self, task: &str) -> String;
}
impl Sha for Core {
    fn one_sha(&self, task: &str) -> String {
        self.all("file").unwrap().iter().find(|f| f["task"] == task).unwrap()["sha"].as_str().unwrap().into()
    }
}
fn has(c: &Core, sha: &str) -> bool {
    c.file_path(sha).unwrap().exists()
}

#[test]
fn files_travel_and_continue_after_a_drop() {
    let (pc, phone) = (dev("PC"), dev("Phone"));
    pair(&pc, &phone);
    let id = phone.add(task("video", None)).unwrap();
    let big: Vec<u8> = (0..3_000_000u32).map(|i| (i.wrapping_mul(2654435761) >> 24) as u8).collect();
    let sha = attach(&phone, &id, "video", &big);
    // Half of it is already there from a connection that dropped.
    std::fs::write(pc.file_path(&sha).unwrap().with_extension("part"), &big[..1_500_000]).unwrap();
    let voice = phone.add(task("voice", None)).unwrap();
    let vs = attach(&phone, &voice, "voice", b"hello");
    connect(&pc, &phone);
    until("files arrive", || has(&pc, &sha) && has(&pc, &vs));
    assert_eq!(std::fs::read(pc.file_path(&sha).unwrap()).unwrap(), big);
    // A damaged start is noticed, thrown away and fetched again.
    let id = phone.add(task("photo", None)).unwrap();
    let mut data = big[..600_000].to_vec();
    data[0] ^= 1;
    let bad = { use sha2::{Digest, Sha256}; Sha256::digest(&data).iter().map(|b| format!("{b:02x}")).collect::<String>() };
    std::fs::write(pc.file_path(&bad).unwrap().with_extension("part"), &big[..300_000]).unwrap();
    assert_eq!(attach(&phone, &id, "photo", &data), bad);
    until("damaged connection closed", || !pc.peers().unwrap()[0].connected);
    connect(&pc, &phone);
    until("fetched again", || has(&pc, &bad));
}

#[test]
fn file_names_cannot_escape() {
    let c = dev("PC");
    for n in ["../memotack.db", "", "abc", "C:\\x"] {
        assert!(c.file_path(n).is_err());
    }
}

#[test]
fn backup_restores_a_wiped_device_and_refuses_bad_files() {
    let old = dev("Phone");
    let id = old.add(task("report", Some(9))).unwrap();
    let sha = attach(&old, &id, "photo", b"picture");
    old.set("profile", "me", json!({"name": "R"}).as_object().unwrap().clone()).unwrap();
    let f = dir().with_extension("memotack");
    old.backup(&f, "pass word", true).unwrap();

    let new = dev("New phone");
    assert!(new.restore(&f, "wrong", Restore::AddMissing).unwrap_err().to_string().contains("wrong password"));
    let mut b = std::fs::read(&f).unwrap();
    let n = b.len();
    b[n - 40] ^= 1;
    let broken = f.with_extension("broken");
    std::fs::write(&broken, &b).unwrap();
    assert!(new.restore(&broken, "pass word", Restore::Replace).is_err());
    assert!(new.tasks().unwrap().is_empty());
    assert_eq!(new.restore(&f, "pass word", Restore::AddMissing).unwrap(), 1);
    assert_eq!(view(&new), view(&old));
    assert!(has(&new, &sha) && new.one("profile", "me").unwrap().unwrap()["name"] == "R");
}

#[test]
fn restore_choices_and_syncing_afterwards() {
    let (pc, phone) = (dev("PC"), dev("Phone"));
    pair(&pc, &phone);
    let a = pc.add(task("a", None)).unwrap();
    let f = dir().with_extension("memotack");
    pc.backup(&f, "p", false).unwrap();
    set(&pc, &a, json!({"title": "a edited", "deleted": 1}));
    let b = pc.add(task("b", None)).unwrap();
    pc.restore(&f, "p", Restore::AddMissing).unwrap();
    // Back from the bin, with the newer title, and b is untouched.
    let titles = |c: &Core| c.tasks().unwrap().iter().map(|t| t["title"].as_str().unwrap().to_string()).collect::<Vec<_>>();
    assert_eq!(titles(&pc), ["a edited", "b"]);
    pc.restore(&f, "p", Restore::Replace).unwrap();
    assert_eq!(titles(&pc), ["a"]);
    connect(&pc, &phone);
    until("the other device follows", || titles(&phone) == ["a"]);
    assert!(phone.one("task", &b).unwrap().is_some(), "b is in the bin, not lost");
}

#[test]
fn an_old_backup_does_not_beat_newer_edits_elsewhere() {
    let (pc, lost) = (dev("PC"), dev("Lost phone"));
    pair(&pc, &lost);
    let a = lost.add(task("first", None)).unwrap();
    let f = dir().with_extension("memotack");
    lost.backup(&f, "p", false).unwrap();
    connect(&pc, &lost);
    until("pc has it", || pc.tasks().unwrap().len() == 1);
    set(&pc, &a, json!({"title": "newer"}));
    let new = dev("New phone");
    new.restore(&f, "p", Restore::AddMissing).unwrap();
    pair(&pc, &new);
    connect(&pc, &new);
    until("newer title wins", || view(&new) == view(&pc) && pc.tasks().unwrap()[0]["title"] == "newer");
}

#[test]
fn repeats_make_one_next_turn_on_both_devices() {
    let (pc, phone) = (dev("PC"), dev("Phone"));
    pair(&pc, &phone);
    let day = 86_400_000i64;
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as i64;
    let mut f = task("pills", Some(now - 3 * day - 1000));
    f.insert("repeat".into(), json!("daily"));
    let id = pc.add(f).unwrap();
    connect(&pc, &phone);
    until("both have it", || phone.tasks().unwrap().len() == 1);
    phone.done(&id).unwrap();
    pc.done(&id).unwrap();
    until("same", || view(&pc) == view(&phone));
    let open: Vec<_> = pc.tasks().unwrap().into_iter().filter(|t| t["status"] == "open").collect();
    assert_eq!(open.len(), 1);
    let due = open[0]["due"].as_i64().unwrap();
    assert!(due > now && due <= now + day + 3_600_000);
}

#[test]
fn undoing_a_repeating_task_leaves_one_open_turn() {
    let pc = dev("PC");
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as i64;
    let mut f = task("pills", Some(now - 1000));
    f.insert("repeat".into(), json!("daily"));
    let id = pc.add(f).unwrap();
    let open = || pc.tasks().unwrap().into_iter().filter(|t| t["status"] == "open").map(|t| t["id"].as_str().unwrap().to_string()).collect::<Vec<_>>();
    pc.done(&id).unwrap();
    assert!(open().len() == 1 && open()[0] != id, "the next turn is open");
    pc.undone(&id, "open").unwrap();
    assert_eq!(open(), [id.clone()], "only the first one is open again");
    pc.done(&id).unwrap();
    assert!(open().len() == 1 && open()[0] != id, "finishing it again brings the next turn back");
    // A next turn that is already finished is left alone.
    let next = open()[0].clone();
    pc.done(&next).unwrap();
    pc.undone(&id, "waiting").unwrap();
    assert_eq!(pc.one("task", &next).unwrap().unwrap()["status"], "done");
    assert_eq!(pc.one("task", &id).unwrap().unwrap()["status"], "waiting");
}

#[test]
fn new_tasks_get_different_colours() {
    let pc = dev("PC");
    let colour = |id: &str| pc.one("task", id).unwrap().unwrap()["colour"].as_str().unwrap().to_string();
    let ids: Vec<_> = (0..8).map(|i| pc.add(task(&format!("t{i}"), None)).unwrap()).collect();
    let mut seen: Vec<_> = ids.iter().map(|i| colour(i)).collect();
    seen.sort();
    seen.dedup();
    assert_eq!(seen.len(), 8, "eight tasks, eight colours");
    // The colour of a finished task is free again, and a chosen colour is kept.
    let free = colour(&ids[3]);
    pc.done(&ids[3]).unwrap();
    assert_eq!(colour(&pc.add(task("new", None)).unwrap()), free);
    let mut f = task("mine", None);
    f.insert("colour".into(), json!("rose"));
    assert_eq!(colour(&pc.add(f).unwrap()), "rose");
}
