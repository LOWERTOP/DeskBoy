// 大壮桌宠 · 全平台版后端（Windows / macOS）
mod config;
mod updater;

#[cfg(windows)]
#[path = "win.rs"]
mod platform;
#[cfg(target_os = "macos")]
#[path = "mac.rs"]
mod platform;

#[cfg(not(any(windows, target_os = "macos")))]
mod platform {
    pub fn cursor_logical(_scale: f64) -> Option<(f64, f64)> { None }
    pub fn foreground_rect(_scale: f64) -> Option<(f64, f64, f64, f64)> { None }
    pub fn taskbar_rect(_scale: f64) -> Option<(f64, f64, f64, f64)> { None }
    pub fn volume_pct() -> Option<f64> { None }
    pub fn audio_peak() -> Option<f64> { None }
    pub fn audio_reset() {}
}

use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, PhysicalPosition, State,
    WebviewWindow,
};
use tauri_plugin_global_shortcut::GlobalShortcutExt;

pub struct AppState {
    pub config_path: std::path::PathBuf,
    pub dragging: AtomicBool,
    pub hit: Mutex<HitMask>,
    pub update: Mutex<Option<updater::UpdateInfo>>,
}

#[derive(Default, Clone)]
pub struct HitMask {
    pub w: u32,
    pub h: u32,
    pub cells: Vec<u8>,
}

#[derive(Serialize)]
struct EnvInfo {
    version: String,
    platform: String,
    config: String,
}

#[derive(Serialize)]
struct LayoutInfo {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    work: WorkRect,
}

#[derive(Serialize, Clone)]
struct WorkRect {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
}

#[tauri::command]
fn get_env(state: State<AppState>) -> EnvInfo {
    EnvInfo {
        version: env!("CARGO_PKG_VERSION").to_string(),
        platform: std::env::consts::OS.to_string(),
        config: config::read(&state.config_path),
    }
}

#[tauri::command]
fn load_config(state: State<AppState>) -> String {
    config::read(&state.config_path)
}

#[tauri::command]
fn save_config(state: State<AppState>, text: String) {
    config::write(&state.config_path, &text);
}

#[tauri::command]
fn set_window_rect(window: WebviewWindow, x: f64, y: f64, w: f64, h: f64) {
    // 无边框窗口理论上不会被最大化，但抢焦点/系统手势偶尔会把它置成最大化，
    // 最大化状态下 set_position 无效，表现为“拖不动”，这里先还原再移动
    if window.is_maximized().unwrap_or(false) {
        let _ = window.unmaximize();
    }
    let _ = window.set_size(LogicalSize::new(w.max(1.0), h.max(1.0)));
    let _ = window.set_position(LogicalPosition::new(x, y));
}

#[tauri::command]
fn get_layout(window: WebviewWindow) -> LayoutInfo {
    let scale = window.scale_factor().unwrap_or(1.0);
    let pos = window.outer_position().unwrap_or(PhysicalPosition::new(0, 0));
    let size = window.outer_size().unwrap_or_default();
    let mut work = WorkRect { x: 0.0, y: 0.0, w: 1600.0, h: 900.0 };
    if let Ok(Some(m)) = window.current_monitor() {
        let s = m.scale_factor();
        let wa = m.work_area();
        work = WorkRect {
            x: wa.position.x as f64 / s,
            y: wa.position.y as f64 / s,
            w: wa.size.width as f64 / s,
            h: wa.size.height as f64 / s,
        };
    }
    LayoutInfo {
        x: pos.x as f64 / scale,
        y: pos.y as f64 / scale,
        w: size.width as f64 / scale,
        h: size.height as f64 / scale,
        work,
    }
}

#[tauri::command]
fn set_hit_mask(state: State<AppState>, w: u32, h: u32, cells: Vec<u8>) {
    if let Ok(mut m) = state.hit.lock() {
        m.w = w;
        m.h = h;
        m.cells = cells;
    }
}

#[tauri::command]
fn set_ignore_cursor(window: WebviewWindow, ignore: bool) {
    let _ = window.set_ignore_cursor_events(ignore);
}

#[tauri::command]
fn set_dragging(state: State<AppState>, on: bool) {
    state.dragging.store(on, Ordering::Relaxed);
}

#[tauri::command]
fn show_pet(window: WebviewWindow, show: bool) {
    if show {
        let _ = window.set_always_on_top(true);
        let _ = window.set_focusable(false);
        #[cfg(windows)]
        let prev = platform::foreground();
        let _ = window.show();
        #[cfg(windows)]
        platform::restore_foreground(prev);
    } else {
        let _ = window.hide();
    }
}

#[tauri::command]
fn cursor_pos(window: WebviewWindow) -> Option<(f64, f64)> {
    let scale = window.scale_factor().unwrap_or(1.0);
    platform::cursor_logical(scale)
}

const SOCK_BOX: f64 = 120.0;

#[tauri::command]
fn sock_start(
    app: AppHandle,
    x0: f64,
    y0: f64,
    tx: f64,
    ty: f64,
    scale: f64,
    skin: String,
    sock_black: bool,
) {
    let Some(sock) = app.get_webview_window("sock") else { return };
    let _ = sock.set_size(LogicalSize::new(SOCK_BOX, SOCK_BOX));
    let _ = sock.set_position(LogicalPosition::new(x0 - SOCK_BOX / 2.0, y0 - SOCK_BOX / 2.0));
    let _ = sock.set_always_on_top(true);
    let _ = sock.set_focusable(false);
    let _ = sock.set_ignore_cursor_events(true);
    let _ = sock.show();
    let _ = sock.emit("sock-fly", serde_json::json!({
        "x0": x0, "y0": y0, "tx": tx, "ty": ty,
        "scale": scale, "skin": skin, "sock_black": sock_black
    }));
}

#[tauri::command]
fn sock_move(app: AppHandle, cx: f64, cy: f64) {
    if let Some(sock) = app.get_webview_window("sock") {
        let _ = sock.set_position(LogicalPosition::new(
            cx - SOCK_BOX / 2.0,
            cy - SOCK_BOX / 2.0,
        ));
    }
}

#[tauri::command]
fn sock_hide(app: AppHandle) {
    if let Some(sock) = app.get_webview_window("sock") {
        let _ = sock.hide();
    }
}

#[tauri::command]
fn open_panel(app: AppHandle, page: String) {
    let Some(panel) = app.get_webview_window("panel") else { return };
    let pet = app.get_webview_window("pet");
    let mut px: f64 = 200.0;
    let mut py: f64 = 200.0;
    let mut pw: f64 = 620.0;
    let mut ph: f64 = 700.0;
    if let Some(p) = pet.as_ref() {
        let scale = p.scale_factor().unwrap_or(1.0);
        if let (Ok(pos), Ok(size)) = (p.outer_position(), p.outer_size()) {
            let x = pos.x as f64 / scale;
            let y = pos.y as f64 / scale;
            let w = size.width as f64 / scale;
            let h = size.height as f64 / scale;
            px = x + w / 2.0 - 310.0;
            py = y - ph - 12.0;
            if py < 40.0 {
                py = y + h - 40.0;
            }
        }
    }
    if let Ok(Some(mon)) = panel.current_monitor() {
        let s = mon.scale_factor();
        let wx = mon.position().x as f64 / s;
        let wy = mon.position().y as f64 / s;
        let ww = mon.size().width as f64 / s;
        let wh = mon.size().height as f64 / s;
        pw = pw.min(ww - 24.0);
        ph = ph.min(wh - 24.0);
        px = px.clamp(wx + 12.0, wx + ww - pw - 12.0);
        py = py.clamp(wy + 12.0, wy + wh - ph - 12.0);
    }
    let _ = panel.set_size(LogicalSize::new(pw, ph));
    let _ = panel.set_position(LogicalPosition::new(px, py));
    let _ = panel.show();
    let _ = panel.set_focus();
    let _ = app.emit("panel-open", serde_json::json!({ "page": page }));
}

#[tauri::command]
fn close_panel(app: AppHandle) {
    if let Some(panel) = app.get_webview_window("panel") {
        let _ = panel.hide();
    }
    let _ = app.emit("panel-close", serde_json::json!({}));
}

fn register_hotkey_impl(app: &AppHandle, accel: &str) {
    let gs = app.global_shortcut();
    let _ = gs.unregister_all();
    let handle = app.clone();
    let acc = accel.to_string();
    let _ = gs.on_shortcut(acc.as_str(), move |_app, _shortcut, event| {
        if event.state() == tauri_plugin_global_shortcut::ShortcutState::Pressed {
            let _ = handle.emit("hotkey", serde_json::json!({}));
        }
    });
}

#[tauri::command]
fn register_hotkey(app: AppHandle, accel: String) -> bool {
    register_hotkey_impl(&app, &accel);
    true
}

#[tauri::command]
fn set_autostart(app: AppHandle, on: bool) -> bool {
    use tauri_plugin_autostart::ManagerExt;
    let manager = app.autolaunch();
    let res = if on { manager.enable() } else { manager.disable() };
    res.is_ok()
}

#[tauri::command]
fn check_update(state: State<AppState>) -> Result<Option<updater::UpdateInfo>, String> {
    let text = config::read(&state.config_path);
    let url = config::ini_get(&text, "pet", "update_url").unwrap_or_default();
    let current = env!("CARGO_PKG_VERSION");
    let info = updater::check(&url, current)?;
    if let Ok(mut slot) = state.update.lock() {
        *slot = info.clone();
    }
    Ok(info)
}

#[tauri::command]
fn download_update(app: AppHandle, state: State<AppState>) -> Result<String, String> {
    let info = {
        let slot = state.update.lock().map_err(|e| e.to_string())?;
        slot.clone().ok_or_else(|| "请先检查更新".to_string())?
    };
    let path = updater::download(&app, &info)?;
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
fn install_update(app: AppHandle, path: String) -> Result<(), String> {
    updater::install(&app, &path)
}

#[tauri::command]
fn quit_app(app: AppHandle) {
    app.exit(0);
}

#[tauri::command]
fn debug_log(state: State<AppState>, msg: String) {
    use std::io::Write;
    let path = state
        .config_path
        .parent()
        .map(|p| p.join("dazhuang.log"))
        .unwrap_or_else(|| std::env::temp_dir().join("dazhuang.log"));
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
        let _ = writeln!(f, "{}", msg);
    }
}

fn spawn_poller(app: AppHandle) {
    std::thread::spawn(move || {
        let mut last: Option<bool> = None;
        loop {
            std::thread::sleep(Duration::from_millis(33));
            let Some(win) = app.get_webview_window("pet") else { continue };
            if !win.is_visible().unwrap_or(false) {
                continue;
            }
            let state = app.state::<AppState>();
            if state.dragging.load(Ordering::Relaxed) {
                if last != Some(true) {
                    let _ = win.set_ignore_cursor_events(false);
                    last = Some(true);
                }
                continue;
            }
            let scale = win.scale_factor().unwrap_or(1.0);
            let Some((cx, cy)) = platform::cursor_logical(scale) else { continue };
            let pos = match win.outer_position() {
                Ok(p) => p,
                Err(_) => continue,
            };
            let size = match win.outer_size() {
                Ok(s) => s,
                Err(_) => continue,
            };
            let lx = cx * scale - pos.x as f64;
            let ly = cy * scale - pos.y as f64;
            let inside = lx >= 0.0 && ly >= 0.0
                && lx < size.width as f64 && ly < size.height as f64;
            let mut opaque = false;
            if inside {
                if let Ok(hit) = state.hit.lock() {
                    if hit.w > 0 && hit.h > 0 && !hit.cells.is_empty() {
                        let gx = ((lx / size.width.max(1) as f64) * hit.w as f64)
                            .floor().max(0.0).min(hit.w as f64 - 1.0) as usize;
                        let gy = ((ly / size.height.max(1) as f64) * hit.h as f64)
                            .floor().max(0.0).min(hit.h as f64 - 1.0) as usize;
                        opaque = hit.cells.get(gy * hit.w as usize + gx)
                            .copied().unwrap_or(0) == 1;
                    }
                }
            }
            if last != Some(opaque) {
                let _ = win.set_ignore_cursor_events(!opaque);
                let _ = app.emit("hover", serde_json::json!({ "inside": opaque }));
                last = Some(opaque);
            }
        }
    });
}

fn spawn_follow(app: AppHandle) {
    std::thread::spawn(move || {
        let mut last: Option<(i64, i64, i64, i64)> = None;
        let mut fullscreen = false;
        loop {
            std::thread::sleep(Duration::from_millis(350));
            let Some(win) = app.get_webview_window("pet") else { continue };
            let scale = win.scale_factor().unwrap_or(1.0);
            let mut rect = platform::foreground_rect(scale);
            if let (Some(r), Ok(Some(m))) = (rect, win.current_monitor()) {
                let s = m.scale_factor();
                let mw = m.size().width as f64 / s;
                let mh = m.size().height as f64 / s;
                let is_fs = (r.2 - mw).abs() <= 2.0 && (r.3 - mh).abs() <= 2.0
                    && r.0 <= 1.0 && r.1 <= 1.0;
                if is_fs != fullscreen {
                    fullscreen = is_fs;
                    let _ = app.emit("fullscreen", serde_json::json!({ "on": fullscreen }));
                }
                if is_fs {
                    rect = None;
                    last = None;
                }
            }
            let rect = rect.or_else(|| platform::taskbar_rect(scale));
            let Some((x, y, w, h)) = rect else {
                last = None;
                continue;
            };
            let key = (
                x.round() as i64, y.round() as i64,
                w.round() as i64, h.round() as i64,
            );
            if last != Some(key) {
                last = Some(key);
                let _ = app.emit("seat", serde_json::json!({
                    "x": key.0, "y": key.1, "w": key.2, "h": key.3
                }));
            }
        }
    });
}

fn spawn_clipboard(app: AppHandle) {
    std::thread::spawn(move || {
        let mut last = String::new();
        loop {
            std::thread::sleep(Duration::from_millis(700));
            let Ok(mut cb) = arboard::Clipboard::new() else { continue };
            if let Ok(text) = cb.get_text() {
                let text = text.trim().to_string();
                if !text.is_empty() && text != last && text.chars().count() <= 500 {
                    last = text.clone();
                    let _ = app.emit("clip", serde_json::json!({ "text": text }));
                }
            }
        }
    });
}

fn spawn_volume(app: AppHandle) {
    std::thread::spawn(move || {
        let mut last = -1.0f64;
        loop {
            std::thread::sleep(Duration::from_millis(500));
            if let Some(pct) = platform::volume_pct() {
                if (pct - last).abs() >= 1.0 {
                    last = pct;
                    let _ = app.emit("volume", serde_json::json!({ "pct": pct }));
                }
            }
        }
    });
}

#[cfg(windows)]
fn spawn_audio(app: AppHandle) {
    std::thread::spawn(move || {
        // 始终按 300ms 心跳上报，取不到就报 0（当作静音）：
        // 前端靠这个心跳判断监听是否还活着，断流时才会自动收起耳机
        let mut fails = 0u32;
        loop {
            std::thread::sleep(Duration::from_millis(300));
            let peak = platform::audio_peak();
            if peak.is_none() {
                fails += 1;
                if fails % 3 == 0 {
                    platform::audio_reset();
                }
            } else {
                fails = 0;
            }
            let _ = app.emit("audio", serde_json::json!({ "peak": peak.unwrap_or(0.0) }));
        }
    });
}

#[cfg(not(windows))]
fn spawn_audio(_app: AppHandle) {}

pub fn run() {
    let config_path = config::resolve();
    if let Some(dir) = config_path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if !config_path.exists() {
        let _ = std::fs::write(&config_path, "");
    }
    let setup_path = config_path.clone();
    tauri::Builder::default()
        .manage(AppState {
            config_path,
            dragging: AtomicBool::new(false),
            hit: Mutex::new(HitMask::default()),
            update: Mutex::new(None),
        })
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        .invoke_handler(tauri::generate_handler![
            get_env,
            load_config,
            save_config,
            set_window_rect,
            get_layout,
            set_hit_mask,
            set_ignore_cursor,
            set_dragging,
            show_pet,
            cursor_pos,
            sock_start,
            sock_move,
            sock_hide,
            open_panel,
            close_panel,
            register_hotkey,
            set_autostart,
            check_update,
            download_update,
            install_update,
            quit_app,
            debug_log
        ])
        .setup(move |app| {
            let handle = app.handle().clone();
            let path = setup_path.clone();
            if let Some(panel) = app.get_webview_window("panel") {
                let _ = panel.hide();
                let _ = panel.set_ignore_cursor_events(false);
            }
            if let Some(sock) = app.get_webview_window("sock") {
                let _ = sock.hide();
                let _ = sock.set_ignore_cursor_events(true);
            }
            let text = config::read(&path);
            let accel = config::ini_get(&text, "pet", "hide_key")
                .unwrap_or_else(|| "Ctrl+Alt+H".to_string());
            register_hotkey_impl(&handle, &accel);
            spawn_poller(handle.clone());
            spawn_follow(handle.clone());
            spawn_clipboard(handle.clone());
            spawn_volume(handle.clone());
            spawn_audio(handle.clone());
            #[cfg(windows)]
            platform::start_keyboard_hook(handle.clone());
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "panel" {
                    api.prevent_close();
                    let _ = window.hide();
                    let _ = window.app_handle().emit("panel-close", serde_json::json!({}));
                }
            }
            if let tauri::WindowEvent::Focused(false) = event {
                if window.label() == "panel" {
                    let _ = window.hide();
                    let _ = window.app_handle().emit("panel-close", serde_json::json!({}));
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
