#![windows_subsystem = "windows"]
mod connect;

use anyhow::{anyhow, bail, Context, Result};
use memotack_core::Core;
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::fs;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::Duration;
use tauri::http::{Request, Response};
use tauri::menu::{CheckMenuItem, Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_autostart::ManagerExt as _;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use tauri_plugin_notification::NotificationExt;

/// Cloudflare's own form, filled in with the two permissions the server needs.
const PORTFOLIO: &str = "https://ruchira-edirisinghe.github.io/";
const CLOUDFLARE: &str = "https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=%5B%7B%22key%22%3A%22workers_scripts%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22account_settings%22%2C%22type%22%3A%22read%22%7D%5D&accountId=%2A&zoneId=all&name=Memotack";

struct App {
    core: Arc<Core>,
    dir: PathBuf,
    on_top: AtomicBool,
}

fn now() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

// ---- Settings that belong to this PC only

impl App {
    fn local(&self) -> Map<String, Value> {
        fs::read(self.dir.join("pc.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
    }
    fn save_local(&self, k: &str, v: Value) -> Result<()> {
        let mut m = self.local();
        m.insert(k.into(), v);
        Ok(fs::write(self.dir.join("pc.json"), serde_json::to_vec(&m)?)?)
    }
    /// Kept in Windows Credential Manager.
    fn secret(&self) -> Result<keyring::Entry> {
        Ok(keyring::Entry::new("Memotack", &format!("backup-{}", &self.core.id[..8]))?)
    }
    fn setting(&self, k: &str) -> Value {
        self.core.one("setting", k).ok().flatten().and_then(|m| m.get("value").cloned()).unwrap_or(Value::Null)
    }

    fn backup_to(&self, to: &Path) -> Result<()> {
        let pw = self.secret()?.get_password().context("Set up backup first")?;
        self.core.backup(to, &pw, false)?;
        self.save_local("last_backup", json!(now()))
    }
    fn backup_folder(&self) -> Result<()> {
        let dir = PathBuf::from(self.local().get("folder").and_then(Value::as_str).context("Set up backup first")?);
        if !dir.is_dir() {
            bail!("The backup folder is not available: {}", dir.display());
        }
        self.backup_to(&dir.join(file_name()))?;
        // Keeps the newest 7, then one a week for 4 more weeks. Touches only files this app named.
        let mut ours: Vec<PathBuf> = fs::read_dir(&dir)?.flatten().map(|e| e.path()).filter(|p| backup_day(p).is_some()).collect();
        ours.sort();
        ours.reverse();
        let mut weeks = vec![];
        for p in ours.iter().skip(7) {
            let w = backup_day(p).unwrap_or(0) / 7;
            if weeks.contains(&w) || weeks.len() == 4 {
                let _ = fs::remove_file(p);
            } else {
                weeks.push(w);
            }
        }
        Ok(())
    }
}

fn file_name() -> String {
    chrono::Local::now().format("Memotack %Y-%m-%d %H-%M-%S.memotack").to_string()
}
/// The day number of one of our backup files, or None for any other file.
fn backup_day(p: &Path) -> Option<i64> {
    let n = p.file_name()?.to_str()?;
    let t = chrono::NaiveDateTime::parse_from_str(n, "Memotack %Y-%m-%d %H-%M-%S.memotack").ok()?;
    Some(t.and_utc().timestamp() / 86_400)
}

// ---- What the screens can ask for

#[tauri::command(async)]
fn call(app: AppHandle, input: Value) -> Result<Value, String> {
    let a = app.state::<Arc<App>>();
    let what = input["do"].as_str().unwrap_or("");
    match what.strip_prefix("native.") {
        Some(n) => native(&app, &a, n, &input),
        None => memotack_core::call(&a.core, &input),
    }
    .map_err(|e| format!("{e:#}"))
}

fn native(app: &AppHandle, a: &App, what: &str, v: &Value) -> Result<Value> {
    let saved = Ok(json!({"saved": true}));
    let password = || v["password"].as_str().filter(|p| !p.is_empty()).context("Type the password first");
    let path = |f: tauri_plugin_dialog::FilePath| f.into_path().map_err(|e| anyhow!("{e}"));
    match what {
        "status" => {
            let l = a.local();
            let has = l.contains_key("folder") && a.secret().is_ok_and(|s| s.get_password().is_ok());
            return Ok(json!({"platform": "windows", "folder": l.get("folder"), "last_backup": l.get("last_backup"), "has_password": has, "autostart": app.autolaunch().is_enabled().unwrap_or(false)}));
        }
        "on_top" => {
            a.on_top.store(v["on"] == true, Ordering::SeqCst);
            place(app);
        }
        "hide" => {
            if let Some(w) = app.get_webview_window("widget") {
                w.hide()?;
            }
        }
        "autostart" => {
            let l = app.autolaunch();
            if v["on"] == true { l.enable()? } else { l.disable()? }
        }
        // Opens the user's browser, only ever at one of these two fixed pages.
        "open_cloudflare" | "open_portfolio" => {
            let page = if what == "open_portfolio" { PORTFOLIO } else { CLOUDFLARE };
            std::process::Command::new("rundll32").args(["url.dll,FileProtocolHandler", page]).spawn()?;
        }
        "open_main" => open_main(app)?,
        "backup_setup" => {
            let pw = password()?;
            let Some(f) = app.dialog().file().set_title("Choose a folder for backups").blocking_pick_folder() else { return Ok(json!({})) };
            a.secret()?.set_password(pw)?;
            a.save_local("folder", json!(path(f)?))?;
            a.backup_folder()?;
            return saved;
        }
        "backup_now" => {
            a.backup_folder()?;
            return saved;
        }
        "backup_copy" => {
            let Some(f) = app.dialog().file().set_file_name(file_name()).add_filter("Memotack backup", &["memotack"]).blocking_save_file() else { return Ok(json!({})) };
            a.backup_to(&path(f)?)?;
            return saved;
        }
        "backup_forget" => {
            let _ = a.secret()?.delete_credential();
        }
        "restore" => {
            let pw = password()?;
            let Some(f) = app.dialog().file().add_filter("Memotack backup", &["memotack"]).blocking_pick_file() else { return Ok(json!({})) };
            return memotack_core::call(&a.core, &json!({"do": "restore", "path": path(f)?, "password": pw, "replace": v["replace"]}));
        }
        _ => bail!("Not available on this PC"),
    }
    Ok(json!({}))
}

// ---- Windows

fn place(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("widget") {
        let top = app.state::<Arc<App>>().on_top.load(Ordering::SeqCst);
        let _ = w.set_always_on_bottom(!top);
        let _ = w.set_always_on_top(top);
    }
}

/// The light or dark choice, or None to follow Windows.
fn look(app: &AppHandle) -> Option<bool> {
    match app.state::<Arc<App>>().setting("theme").as_str() {
        Some("dark") => Some(true),
        Some("light") => Some(false),
        _ => None,
    }
}
fn page(app: &AppHandle, q: &str) -> WebviewUrl {
    let dark = look(app).map(|d| format!("&dark={}", d as u8)).unwrap_or_default();
    WebviewUrl::App(format!("index.html?{q}{dark}").into())
}

fn open_widget(app: &AppHandle, focus: bool) -> tauri::Result<()> {
    let w = match app.get_webview_window("widget") {
        Some(w) => w,
        None => {
            let w = WebviewWindowBuilder::new(app, "widget", page(app, "widget"))
                .title("Memotack widget")
                .inner_size(330.0, 470.0)
                .min_inner_size(270.0, 260.0)
                .decorations(false)
                .transparent(true)
                .shadow(false)
                .skip_taskbar(true)
                .visible(false)
                .build()?;
            // First time: the top right corner of the screen. Later the last place is restored.
            if let (Some(m), Ok(s), Ok(p)) = (w.primary_monitor()?, w.outer_size(), w.outer_position()) {
                let known = app.state::<Arc<App>>().local().contains_key("placed");
                if !known || p.x < -30_000 {
                    let gap = (24.0 * m.scale_factor()) as i32;
                    w.set_position(PhysicalPosition::new(m.position().x + m.size().width as i32 - s.width as i32 - gap, m.position().y + gap))?;
                    let _ = app.state::<Arc<App>>().save_local("placed", json!(true));
                }
            }
            let h = app.clone();
            w.on_window_event(move |e| {
                if let WindowEvent::Focused(false) = e {
                    place(&h);
                }
            });
            place(app);
            w
        }
    };
    w.show()?;
    if focus {
        let _ = w.set_always_on_bottom(false);
        w.set_focus()?;
        w.eval("document.getElementById('quick')?.focus()")?;
    }
    Ok(())
}

fn open_main(app: &AppHandle) -> tauri::Result<()> {
    let w = match app.get_webview_window("main") {
        Some(w) => w,
        None => WebviewWindowBuilder::new(app, "main", page(app, "main")).title("Memotack").inner_size(480.0, 860.0).min_inner_size(360.0, 480.0).build()?,
    };
    w.unminimize()?;
    w.show()?;
    w.set_focus()
}

/// True while a game, film or presentation fills the screen.
fn full_screen() -> bool {
    use windows_sys::Win32::UI::Shell::{SHQueryUserNotificationState, QUNS_BUSY, QUNS_PRESENTATION_MODE, QUNS_RUNNING_D3D_FULL_SCREEN};
    let mut s = 0;
    unsafe { SHQueryUserNotificationState(&mut s) == 0 && [QUNS_BUSY, QUNS_PRESENTATION_MODE, QUNS_RUNNING_D3D_FULL_SCREEN].contains(&s) }
}

/// Rings what is due, holds it during full-screen apps, and backs up once a day.
fn clock(app: AppHandle, a: Arc<App>) {
    let mut rung: HashMap<String, (i64, u32, i64)> = HashMap::new();
    let started = now();
    let mut hidden = false;
    let mut daily = 0;
    loop {
        thread::sleep(Duration::from_secs(3));
        let busy = full_screen();
        if let Some(w) = app.get_webview_window("widget") {
            if busy && a.on_top.load(Ordering::SeqCst) && w.is_visible().unwrap_or(false) {
                let _ = w.hide();
                hidden = true;
            } else if !busy && hidden {
                let _ = w.show();
                hidden = false;
            }
        }
        let t = now();
        for task in a.core.tasks().unwrap_or_default() {
            let (Some(id), Some(due)) = (task["id"].as_str(), task.get("due").and_then(Value::as_i64)) else { continue };
            if task.get("status") != Some(&json!("open")) || due > t {
                continue;
            }
            let strength = task.get("strength").and_then(Value::as_str).map(str::to_string).or(a.setting("strength").as_str().map(str::to_string)).unwrap_or("persistent".into());
            if busy && strength != "alarm" {
                continue;
            }
            // Old tasks do not all ring at once when the PC starts.
            let r = rung.entry(id.into()).or_insert((due, 0, if due < started - 3_600_000 { i64::MAX } else { due }));
            if r.0 != due {
                *r = (due, 0, due);
            }
            let most = if strength == "gentle" { 1 } else { 7 };
            if r.1 < most && r.2 <= t {
                *r = (due, r.1 + 1, t + 600_000);
                let title = task.get("title").and_then(Value::as_str).filter(|s| !s.is_empty()).unwrap_or("Voice note");
                let mut n = app.notification().builder().title(title).body("It is time. Mark it done or snooze it in Memotack.");
                if strength == "alarm" {
                    n = n.sound("Alarm");
                }
                let _ = n.show();
                if !busy {
                    let _ = open_widget(&app, false);
                }
            }
        }
        if t - daily > 3_600_000 {
            daily = t;
            let _ = a.core.clean_up();
            let last = a.local().get("last_backup").and_then(Value::as_i64).unwrap_or(0);
            if a.local().contains_key("folder") && t - last > 23 * 3_600_000 {
                if let Err(e) = a.backup_folder() {
                    if t - last > 14 * 86_400_000 {
                        let _ = app.notification().builder().title("Memotack could not back up").body(e.to_string()).show();
                    }
                }
            }
        }
    }
}

/// Serves photos, voice notes and videos to the screens, with seeking.
fn serve(core: &Core, r: Request<Vec<u8>>) -> Result<Response<Vec<u8>>> {
    let mut f = fs::File::open(core.file_path(r.uri().path().trim_start_matches('/'))?)?;
    let size = f.metadata()?.len();
    let mime = r.uri().query().and_then(|q| q.strip_prefix("m=")).unwrap_or("").replace("%2F", "/").replace("%2f", "/").replace("%3B", ";").replace("%3D", "=");
    let mime = if mime.is_empty() || mime.contains('%') { "application/octet-stream".into() } else { mime };
    let mut b = Response::builder().header("Content-Type", mime).header("Accept-Ranges", "bytes");
    let range = r.headers().get("range").and_then(|h| h.to_str().ok()).and_then(|h| h.strip_prefix("bytes=")).and_then(|h| h.split_once('-'));
    let mut out = vec![];
    if let Some((from, to)) = range {
        let from: u64 = from.parse()?;
        if from >= size {
            return Ok(b.status(416).header("Content-Range", format!("bytes */{size}")).body(out)?);
        }
        // Pieces of at most 4 MB, so a long video is never read into memory at once.
        let to = to.parse().unwrap_or(size - 1).min(size - 1).min(from + (4 << 20) - 1);
        anyhow::ensure!(to >= from, "bad range");
        f.seek(SeekFrom::Start(from))?;
        f.take(to - from + 1).read_to_end(&mut out)?;
        b = b.status(206).header("Content-Range", format!("bytes {from}-{to}/{size}"));
    } else {
        f.read_to_end(&mut out)?;
    }
    Ok(b.body(out)?)
}

fn main() {
    let dir = std::env::var_os("MEMOTACK_DIR").map(PathBuf::from).unwrap_or_else(|| dirs::data_dir().expect("app data folder").join("Memotack"));
    let name = std::env::var("COMPUTERNAME").unwrap_or_else(|_| "PC".into());
    let core = Core::open(&dir, &name).expect("open Memotack data");
    let testing = std::env::var_os("MEMOTACK_DIR").is_some();
    let a = Arc::new(App { core: core.clone(), dir, on_top: AtomicBool::new(false) });
    let files = core.clone();

    let mut b = tauri::Builder::default();
    if !testing {
        b = b.plugin(tauri_plugin_single_instance::init(|app, _, _| {
            let _ = open_main(app);
        }));
    }
    b.plugin(tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent, Some(vec!["--quiet"])))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_window_state::Builder::default().with_state_flags(tauri_plugin_window_state::StateFlags::POSITION | tauri_plugin_window_state::StateFlags::SIZE).build())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _, e| {
                    if e.state() == ShortcutState::Pressed {
                        let _ = open_widget(app, true);
                    }
                })
                .build(),
        )
        .register_uri_scheme_protocol("memofile", move |_, r| serve(&files, r).unwrap_or_else(|_| Response::builder().status(404).body(vec![]).expect("empty answer")))
        .manage(a.clone())
        .invoke_handler(tauri::generate_handler![call])
        .setup(move |app| {
            let h = app.handle().clone();
            // Another program may already use these keys. The app works without them.
            let _ = app.global_shortcut().register("ctrl+alt+space");
            let open = MenuItem::with_id(app, "open", "Open Memotack", true, None::<&str>)?;
            let widget = MenuItem::with_id(app, "widget", "Show widget", true, None::<&str>)?;
            let start = CheckMenuItem::with_id(app, "start", "Start with Windows", true, app.autolaunch().is_enabled().unwrap_or(false), None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            TrayIconBuilder::new()
                .icon(app.default_window_icon().expect("icon").clone())
                .tooltip("Memotack")
                .menu(&Menu::with_items(app, &[&open, &widget, &start, &quit])?)
                .show_menu_on_left_click(false)
                .on_tray_icon_event(|t, e| {
                    if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = e {
                        let _ = open_main(t.app_handle());
                    }
                })
                .on_menu_event(|app, e| match e.id.as_ref() {
                    "open" => drop(open_main(app)),
                    "widget" => drop(open_widget(app, true)),
                    "start" => {
                        let l = app.autolaunch();
                        let _ = if l.is_enabled().unwrap_or(false) { l.disable() } else { l.enable() };
                    }
                    "quit" => app.exit(0),
                    _ => {}
                })
                .build(app)?;
            core.start_relay();
            open_widget(&h, false)?;
            if !std::env::args().any(|x| x == "--quiet") {
                open_main(&h)?;
            }
            let c = core.clone();
            thread::spawn(move || connect::run(c));
            let (c, e) = (core.clone(), h.clone());
            thread::spawn(move || {
                let mut v = 0;
                let mut shown = None;
                loop {
                    // Title bars and dialogs follow the same choice.
                    let l = look(&e);
                    if shown != Some(l) {
                        e.set_theme(l.map(|d| if d { tauri::Theme::Dark } else { tauri::Theme::Light }));
                        shown = Some(l);
                    }
                    let n = c.wait(v, Duration::from_secs(300));
                    if n != v {
                        let _ = e.emit("changed", ());
                    }
                    v = n;
                    thread::sleep(Duration::from_millis(120));
                }
            });
            thread::spawn(move || clock(h, a));
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("start Memotack")
        // Closing the windows leaves reminders running in the tray.
        .run(|_, e| {
            if let tauri::RunEvent::ExitRequested { api, code: None, .. } = e {
                api.prevent_exit();
            }
        });
}
