// 大壮桌宠 · 全平台版后端（Windows / macOS）
mod characters;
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
    #[derive(Clone, Copy, Debug)]
    pub struct ForegroundInfo {
        pub rect: (f64, f64, f64, f64),
        pub mon_bounds: (f64, f64, f64, f64),
        pub mon_work: (f64, f64, f64, f64),
        pub is_fullscreen: bool,
        pub id: i64,
    }
    pub fn cursor_desktop() -> Option<(f64, f64)> { None }
    pub fn foreground_info() -> Option<ForegroundInfo> { None }
    pub fn window_at(_x0: f64, _x1: f64, _y: f64, _tol: f64) -> Option<ForegroundInfo> { None }
    pub fn window_gone(_id: i64) -> bool { false }
    pub fn volume_pct() -> Option<f64> { None }
    pub fn audio_peak() -> Option<f64> { None }
    pub fn audio_reset() {}
    pub fn lbutton_down() -> bool { false }
}

use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;
#[cfg(not(windows))]
use tauri::LogicalPosition;
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::TrayIconBuilder,
    AppHandle, Emitter, LogicalSize, Manager, Monitor, PhysicalPosition, State, WebviewWindow,
};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_global_shortcut::GlobalShortcutExt;

pub struct AppState {
    pub config_path: PathBuf,
    pub characters_dir: PathBuf,
    pub dialog_open: AtomicBool,
    /// 文件对话框关闭后的失焦宽限截止（epoch 毫秒）：焦点回 panel 前的
    /// Focused(false) 不得隐藏 panel，否则 modal 被关、已选图片丢失
    pub dialog_grace_until_ms: AtomicU64,
    pub dragging: AtomicBool,
    pub pin_topmost: AtomicBool,
    pub hit: Mutex<HitMask>,
    pub update: Mutex<Option<updater::UpdateInfo>>,
    pub desired_rects: Mutex<HashMap<String, (i32, i32, f64, f64)>>,
    pub hotkey: Mutex<String>,
}

fn epoch_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

struct DialogGuard<'a> {
    flag: &'a AtomicBool,
    grace_until_ms: &'a AtomicU64,
}
impl<'a> DialogGuard<'a> {
    fn new(state: &'a AppState) -> Self {
        state.dialog_open.store(true, Ordering::Relaxed);
        Self {
            flag: &state.dialog_open,
            grace_until_ms: &state.dialog_grace_until_ms,
        }
    }
}
impl Drop for DialogGuard<'_> {
    fn drop(&mut self) {
        // 先开宽限再清标志，避免两者之间失焦事件把 panel 隐藏
        self.grace_until_ms
            .store(epoch_ms() + 1200, Ordering::Relaxed);
        self.flag.store(false, Ordering::Relaxed);
    }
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
    char_protocol_base: String,
    characters_dir: String,
}

#[derive(Serialize, Clone)]
struct WorkRect {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
}

#[derive(Serialize, Clone)]
struct MonitorRect {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    work_x: f64,
    work_y: f64,
    work_w: f64,
    work_h: f64,
    scale: f64,
    dpr: f64,
    primary: bool,
}

#[derive(Serialize)]
struct LayoutInfo {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    scale: f64,
    work: WorkRect,
    monitors: Vec<MonitorRect>,
}

/// 桌面坐标换算因子：Windows 下桌面坐标为物理像素（= scale_factor），macOS 下为逻辑点（= 1.0）
fn coord_scale(m: &Monitor) -> f64 {
    if cfg!(windows) {
        m.scale_factor()
    } else {
        1.0
    }
}

fn monitor_to_rect(m: &Monitor, primary: Option<&Monitor>) -> MonitorRect {
    let dpr = m.scale_factor();
    let div = if cfg!(windows) { 1.0 } else { dpr };
    let pos = m.position();
    let sz = m.size();
    let wa = m.work_area();
    let is_primary = primary
        .map(|p| p.position() == pos && p.size() == sz)
        .unwrap_or(false);
    MonitorRect {
        x: pos.x as f64 / div,
        y: pos.y as f64 / div,
        w: sz.width as f64 / div,
        h: sz.height as f64 / div,
        work_x: wa.position.x as f64 / div,
        work_y: wa.position.y as f64 / div,
        work_w: wa.size.width as f64 / div,
        work_h: wa.size.height as f64 / div,
        scale: coord_scale(m),
        dpr,
        primary: is_primary,
    }
}

fn collect_monitors(window: &WebviewWindow) -> Vec<MonitorRect> {
    let primary = window.primary_monitor().ok().flatten();
    let mons = window.available_monitors().unwrap_or_default();
    mons.iter()
        .map(|m| monitor_to_rect(m, primary.as_ref()))
        .collect()
}

fn dist_sq_to_rect(px: f64, py: f64, rx: f64, ry: f64, rw: f64, rh: f64) -> f64 {
    let dx = if px < rx {
        rx - px
    } else if px > rx + rw {
        px - (rx + rw)
    } else {
        0.0
    };
    let dy = if py < ry {
        ry - py
    } else if py > ry + rh {
        py - (ry + rh)
    } else {
        0.0
    };
    dx * dx + dy * dy
}

fn monitor_for_point(mons: &[MonitorRect], px: f64, py: f64) -> Option<MonitorRect> {
    if let Some(hit) = mons
        .iter()
        .find(|m| px >= m.x && px < m.x + m.w && py >= m.y && py < m.y + m.h)
    {
        return Some(hit.clone());
    }
    mons.iter()
        .min_by(|a, b| {
            let da = dist_sq_to_rect(px, py, a.x, a.y, a.w, a.h);
            let db = dist_sq_to_rect(px, py, b.x, b.y, b.w, b.h);
            da.partial_cmp(&db).unwrap_or(std::cmp::Ordering::Equal)
        })
        .cloned()
}

fn record_desired(state: &AppState, label: &str, x: i32, y: i32, lw: f64, lh: f64) {
    if let Ok(mut map) = state.desired_rects.lock() {
        map.insert(label.to_string(), (x, y, lw, lh));
    }
}

fn apply_rect_on_window(
    window: &WebviewWindow,
    state: Option<&AppState>,
    x: f64,
    y: f64,
    lw: f64,
    lh: f64,
) {
    if window.is_maximized().unwrap_or(false) {
        let _ = window.unmaximize();
    }
    let lw = lw.max(1.0);
    let lh = lh.max(1.0);

    #[cfg(windows)]
    {
        let mons = collect_monitors(window);
        let cur_scale = window.scale_factor().unwrap_or(1.0);
        let cx = x + (lw * cur_scale) * 0.5;
        let cy = y + (lh * cur_scale) * 0.5;
        let target_scale = monitor_for_point(&mons, cx, cy)
            .map(|m| m.scale)
            .unwrap_or(cur_scale);
        let pw = (lw * target_scale).round().max(1.0) as i32;
        let ph = (lh * target_scale).round().max(1.0) as i32;
        let px = x.round() as i32;
        let py = y.round() as i32;
        if let Some(st) = state {
            record_desired(st, window.label(), px, py, lw, lh);
        }
        let need_resize = window
            .outer_size()
            .map(|s| (s.width as i32 - pw).abs() > 1 || (s.height as i32 - ph).abs() > 1)
            .unwrap_or(true);
        if let Ok(hwnd) = window.hwnd() {
            platform::set_hwnd_rect(hwnd.0 as isize, px, py, pw, ph, need_resize);
            return;
        }
        let _ = window.set_size(LogicalSize::new(lw, lh));
        let _ = window.set_position(PhysicalPosition::new(px, py));
    }

    #[cfg(not(windows))]
    {
        let _ = state;
        let scale = window.scale_factor().unwrap_or(1.0);
        let need_resize = window
            .outer_size()
            .map(|s| {
                let cur_w = s.width as f64 / scale;
                let cur_h = s.height as f64 / scale;
                (cur_w - lw).abs() > 0.5 || (cur_h - lh).abs() > 0.5
            })
            .unwrap_or(true);
        if need_resize {
            let _ = window.set_size(LogicalSize::new(lw, lh));
        }
        let _ = window.set_position(LogicalPosition::new(x, y));
    }
}

// 版本号从 Cargo.toml 自动派生（2.2.6-20 → 2.2.6.20），不再手写：
// 2.2.6.10 发布时曾漏改此处写死值，导致更新后设置里仍显示旧版本、
// 更新检查反复提示有新版。发版只需改 Cargo.toml/tauri.conf.json 等
// 带连字符的版本号，本处自动跟随。
fn app_version() -> &'static str {
    static V: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    V.get_or_init(|| format!("{}-Dev", env!("CARGO_PKG_VERSION").replacen('-', ".", 1))) // Dev 开发版标识；上游定正式版时去掉 -Dev 后缀
}

#[tauri::command]
fn get_env(state: State<AppState>) -> EnvInfo {
    let char_protocol_base = if cfg!(windows) {
        "http://petchar.localhost".to_string()
    } else {
        "petchar://localhost".to_string()
    };
    EnvInfo {
        version: app_version().to_string(),
        platform: std::env::consts::OS.to_string(),
        config: config::read(&state.config_path),
        char_protocol_base,
        characters_dir: state.characters_dir.to_string_lossy().to_string(),
    }
}

#[tauri::command]
fn load_config(state: State<AppState>) -> String {
    config::read(&state.config_path)
}

fn ini_bool(text: &str, key: &str, default: bool) -> bool {
    config::ini_get(text, "pet", key)
        .map(|v| !matches!(v.trim(), "0" | "false" | "False" | "off"))
        .unwrap_or(default)
}

#[tauri::command]
fn save_config(state: State<AppState>, text: String) {
    state
        .pin_topmost
        .store(ini_bool(&text, "pin_topmost", false), Ordering::Relaxed);
    config::write(&state.config_path, &text);
}

#[tauri::command]
fn request_seat(app: AppHandle, window: WebviewWindow) -> Option<serde_json::Value> {
    let primary = window.primary_monitor().ok().flatten();
    let pet_mon = window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| primary.clone());
    let pet_mr = pet_mon
        .as_ref()
        .map(|m| monitor_to_rect(m, primary.as_ref()))?;
    let fg = platform::foreground_info()
        .filter(|i| !i.is_fullscreen || fg_same_monitor(&window, i, &pet_mr));
    let fg_id = fg.as_ref().map(|i| i.id).unwrap_or(0);
    let (rect, work, is_taskbar) = if let Some(info) = fg {
        (info.rect, fg_work_rect(&window, &info, Some(&pet_mr)), false)
    } else {
        let work = WorkRect {
            x: pet_mr.work_x,
            y: pet_mr.work_y,
            w: pet_mr.work_w,
            h: pet_mr.work_h,
        };
        ((pet_mr.work_x, pet_mr.work_y + pet_mr.work_h, pet_mr.work_w, 2.0), work, true)
    };
    let payload = serde_json::json!({
        "x": rect.0.round() as i64,
        "y": rect.1.round() as i64,
        "w": rect.2.round() as i64,
        "h": rect.3.round() as i64,
        "is_taskbar": is_taskbar,
        "id": fg_id,
        "work": {
            "x": work.x.round() as i64,
            "y": work.y.round() as i64,
            "w": work.w.round() as i64,
            "h": work.h.round() as i64
        }
    });
    let _ = app.emit("seat", payload.clone());
    Some(payload)
}

#[tauri::command]
fn snap_target(x0: f64, x1: f64, y: f64, tol: f64) -> Option<serde_json::Value> {
    let info = platform::window_at(x0, x1, y, tol)?;
    Some(serde_json::json!({
        "x": info.rect.0.round() as i64, "y": info.rect.1.round() as i64,
        "w": info.rect.2.round() as i64, "h": info.rect.3.round() as i64,
        "is_taskbar": false, "id": info.id
    }))
}

#[tauri::command]
fn set_window_rect(window: WebviewWindow, state: State<AppState>, x: f64, y: f64, w: f64, h: f64) {
    apply_rect_on_window(&window, Some(&state), x, y, w, h);
}

#[tauri::command]
fn get_layout(window: WebviewWindow) -> LayoutInfo {
    let dpr = window.scale_factor().unwrap_or(1.0);
    let div = if cfg!(windows) { 1.0 } else { dpr };
    let pos = window.outer_position().unwrap_or(PhysicalPosition::new(0, 0));
    let size = window.outer_size().unwrap_or_default();
    let monitors = collect_monitors(&window);
    let primary = window.primary_monitor().ok().flatten();
    let cur = window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| primary.clone());
    let (scale, work) = if let Some(m) = cur {
        let mr = monitor_to_rect(&m, primary.as_ref());
        (
            mr.scale,
            WorkRect {
                x: mr.work_x,
                y: mr.work_y,
                w: mr.work_w,
                h: mr.work_h,
            },
        )
    } else {
        (
            if cfg!(windows) { dpr } else { 1.0 },
            WorkRect {
                x: 0.0,
                y: 0.0,
                w: 1600.0,
                h: 900.0,
            },
        )
    };
    LayoutInfo {
        x: pos.x as f64 / div,
        y: pos.y as f64 / div,
        w: size.width as f64 / div,
        h: size.height as f64 / div,
        scale,
        work,
        monitors,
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
        {
            platform::restore_foreground(prev);
            if let Ok(hwnd) = window.hwnd() {
                platform::ensure_above_taskbar(hwnd.0 as isize, None);
            }
        }
    } else {
        let _ = window.hide();
    }
}

#[tauri::command]
fn cursor_pos() -> Option<(f64, f64)> {
    platform::cursor_desktop()
}

const SOCK_BOX: f64 = 180.0; // 与 sock.js BOX 同步,命中特效大窗

#[tauri::command]
fn sock_start(
    app: AppHandle,
    state: State<AppState>,
    x0: f64,
    y0: f64,
    tx: f64,
    ty: f64,
    scale: f64,
    skin: String,
    _sock_black: Option<bool>,
    sprite_url: Option<String>,
) {
    let Some(sock) = app.get_webview_window("sock") else {
        return;
    };
    let mons = collect_monitors(&sock);
    let mon_scale = monitor_for_point(&mons, x0, y0)
        .map(|m| m.scale)
        .unwrap_or_else(|| if cfg!(windows) { sock.scale_factor().unwrap_or(1.0) } else { 1.0 });
    let half = (SOCK_BOX * mon_scale) * 0.5;
    apply_rect_on_window(&sock, Some(&state), x0 - half, y0 - half, SOCK_BOX, SOCK_BOX);
    let _ = sock.set_always_on_top(true);
    let _ = sock.set_focusable(false);
    let _ = sock.set_ignore_cursor_events(true);
    let _ = sock.show();
    let _ = sock.emit(
        "sock-fly",
        serde_json::json!({
            "x0": x0, "y0": y0, "tx": tx, "ty": ty,
            "scale": scale, "skin": skin,
            "spriteUrl": sprite_url
        }),
    );
}

#[tauri::command]
fn sock_move(app: AppHandle, state: State<AppState>, cx: f64, cy: f64) {
    if let Some(sock) = app.get_webview_window("sock") {
        let mons = collect_monitors(&sock);
        let mon_scale = monitor_for_point(&mons, cx, cy)
            .map(|m| m.scale)
            .unwrap_or_else(|| if cfg!(windows) { sock.scale_factor().unwrap_or(1.0) } else { 1.0 });
        let half = (SOCK_BOX * mon_scale) * 0.5;
        apply_rect_on_window(&sock, Some(&state), cx - half, cy - half, SOCK_BOX, SOCK_BOX);
    }
}

#[tauri::command]
fn sock_hide(app: AppHandle) {
    if let Some(sock) = app.get_webview_window("sock") {
        let _ = sock.hide();
    }
}

#[tauri::command]
fn open_panel(app: AppHandle, state: State<AppState>, page: String) {
    let Some(panel) = app.get_webview_window("panel") else {
        return;
    };
    let pet = app.get_webview_window("pet");
    let primary = panel.primary_monitor().ok().flatten();
    let pet_mon = pet
        .as_ref()
        .and_then(|p| p.current_monitor().ok().flatten())
        .or_else(|| primary.clone());

    let (wx, wy, ww, wh, cs) = if let Some(ref m) = pet_mon {
        let mr = monitor_to_rect(m, primary.as_ref());
        (mr.work_x, mr.work_y, mr.work_w, mr.work_h, mr.scale)
    } else {
        (0.0, 0.0, 1600.0, 900.0, 1.0)
    };

    let margin = 4.0 * cs;
    let max_pw_log = ((ww - margin * 2.0) / cs).max(320.0);
    let max_ph_log = ((wh - margin * 2.0) / cs).max(360.0);
    let pw_log = 664.0f64.min(max_pw_log);
    let ph_log = 744.0f64.min(max_ph_log);
    let pw = pw_log * cs;
    let ph = ph_log * cs;

    let mut px = wx + (ww - pw) * 0.5;
    let mut py = wy + (wh - ph) * 0.5;

    if let Some(p) = pet.as_ref() {
        let div = if cfg!(windows) {
            1.0
        } else {
            p.scale_factor().unwrap_or(1.0)
        };
        if let (Ok(pos), Ok(size)) = (p.outer_position(), p.outer_size()) {
            let x = pos.x as f64 / div;
            let y = pos.y as f64 / div;
            let w = size.width as f64 / div;
            let h = size.height as f64 / div;
            px = x + w * 0.5 - pw * 0.5;
            py = y - ph - margin;
            if py < wy + margin {
                py = y + h - 40.0 * cs;
            }
        }
    }

    let min_x = wx + margin;
    let max_x = (wx + ww - pw - margin).max(min_x);
    let min_y = wy + margin;
    let max_y = (wy + wh - ph - margin).max(min_y);
    px = px.clamp(min_x, max_x);
    py = py.clamp(min_y, max_y);

    apply_rect_on_window(&panel, Some(&state), px, py, pw_log, ph_log);
    let _ = panel.show();
    // 跨屏打开面板时 WM_DPICHANGED 可能在 show 前后改写大小/位置，再同步一次确保贴合
    apply_rect_on_window(&panel, Some(&state), px, py, pw_log, ph_log);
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

fn try_bind_shortcut(app: &AppHandle, accel: &str) -> bool {
    if accel.trim().is_empty() {
        return false;
    }
    let gs = app.global_shortcut();
    let handle = app.clone();
    gs.on_shortcut(accel, move |_app, _shortcut, event| {
        if event.state() == tauri_plugin_global_shortcut::ShortcutState::Pressed {
            let _ = handle.emit("hotkey", serde_json::json!({}));
        }
    })
    .is_ok()
}

fn register_hotkey_impl(app: &AppHandle, state: Option<&AppState>, accel: &str) -> bool {
    let prev = state
        .and_then(|s| s.hotkey.lock().ok().map(|g| g.clone()))
        .unwrap_or_default();
    let gs = app.global_shortcut();
    let _ = gs.unregister_all();
    if try_bind_shortcut(app, accel) {
        if let Some(st) = state {
            if let Ok(mut g) = st.hotkey.lock() {
                *g = accel.to_string();
            }
        }
        return true;
    }
    if !prev.is_empty() && prev != accel {
        let _ = try_bind_shortcut(app, &prev);
    }
    false
}

#[tauri::command]
fn register_hotkey(app: AppHandle, state: State<AppState>, accel: String) -> bool {
    register_hotkey_impl(&app, Some(&state), &accel)
}

#[tauri::command]
fn set_autostart(app: AppHandle, on: bool) -> bool {
    use tauri_plugin_autostart::ManagerExt;
    let manager = app.autolaunch();
    let res = if on { manager.enable() } else { manager.disable() };
    res.is_ok()
}

// 在线更新地址固定内置，不再暴露给用户配置
const UPDATE_URL: &str = "https://kejiruanku.cc.cd/dazhuang/latest.json";

#[tauri::command]
fn check_update(state: State<AppState>) -> Result<Option<updater::UpdateInfo>, String> {
    let text = config::read(&state.config_path);
    // 测试版更新开关（默认关闭）：打开后只检查 LOWERTOP/DeskBoy 仓库的
    // 最新发行版/预发行版，详见 updater.rs 中 BETA_REPO_API 的注释，
    // 该地址不得改到其他仓库。
    if config::ini_get(&text, "pet", "beta_update").as_deref() == Some("1") {
        let info = updater::check_beta(app_version())?;
        if let Ok(mut slot) = state.update.lock() {
            *slot = info.clone();
        }
        return Ok(info);
    }
    let custom = config::ini_get(&text, "pet", "update_url").unwrap_or_default();
    let url = if custom.trim().is_empty() { UPDATE_URL } else { custom.trim() };
    let info = updater::check(url, app_version())?;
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
fn list_characters(state: State<AppState>) -> Vec<characters::CharacterEntry> {
    characters::list_characters(&state.characters_dir)
}

#[tauri::command]
async fn import_character_folder(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Option<characters::CharacterEntry>, String> {
    let _guard = DialogGuard::new(&state);
    let picked = app
        .dialog()
        .file()
        .set_title("选择角色文件夹（含 character.json 或纯图片目录）")
        .blocking_pick_folder();
    let Some(fp) = picked else {
        return Ok(None);
    };
    let path = fp.into_path().map_err(|e| e.to_string())?;
    let entry = characters::import_from_folder(&state.characters_dir, &path)?;
    let _ = app.emit("characters-changed", serde_json::json!({ "id": entry.id }));
    Ok(Some(entry))
}

#[tauri::command]
async fn import_character_zip(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Option<characters::CharacterEntry>, String> {
    let _guard = DialogGuard::new(&state);
    let picked = app
        .dialog()
        .file()
        .set_title("选择角色包 (.zip / .deskboy)")
        .add_filter("角色压缩包", &["zip", "deskboy"])
        .blocking_pick_file();
    let Some(fp) = picked else {
        return Ok(None);
    };
    let path = fp.into_path().map_err(|e| e.to_string())?;
    let entry = characters::import_from_zip(&state.characters_dir, &path)?;
    let _ = app.emit("characters-changed", serde_json::json!({ "id": entry.id }));
    Ok(Some(entry))
}

#[tauri::command]
async fn create_character(
    app: AppHandle,
    state: State<'_, AppState>,
    name: String,
) -> Result<Option<characters::CharacterEntry>, String> {
    let _guard = DialogGuard::new(&state);
    let picked = app
        .dialog()
        .file()
        .set_title("选择至少一张初始角色图片（支持多选）")
        .add_filter("图片或动图", &["png", "gif", "webp", "jpg", "jpeg"])
        .blocking_pick_files();
    let Some(fps) = picked else {
        return Ok(None);
    };
    let mut paths = Vec::new();
    for fp in fps {
        paths.push(fp.into_path().map_err(|e| e.to_string())?);
    }
    let entry = characters::create_blank_character(&state.characters_dir, &name, paths)?;
    let _ = app.emit("characters-changed", serde_json::json!({ "id": entry.id }));
    Ok(Some(entry))
}

#[tauri::command]
async fn pick_action_files(
    app: AppHandle,
    state: State<'_, AppState>,
    multiple: bool,
) -> Result<Vec<String>, String> {
    let _guard = DialogGuard::new(&state);
    let mut builder = app
        .dialog()
        .file()
        .set_title("选择动作图片或动图")
        .add_filter("图片或动图", &["png", "gif", "webp", "jpg", "jpeg"]);
    if let Some(panel) = app.get_webview_window("panel") {
        builder = builder.set_parent(&panel);
    }
    let result = if multiple {
        match builder.blocking_pick_files() {
            Some(fps) => {
                let mut out = Vec::new();
                for fp in fps {
                    out.push(
                        fp.into_path()
                            .map_err(|e| e.to_string())?
                            .to_string_lossy()
                            .to_string(),
                    );
                }
                out
            }
            None => Vec::new(),
        }
    } else {
        match builder.blocking_pick_file() {
            Some(fp) => vec![fp
                .into_path()
                .map_err(|e| e.to_string())?
                .to_string_lossy()
                .to_string()],
            None => Vec::new(),
        }
    };
    // 对话框关闭后焦点先回 panel，避免失焦隐藏把 modal 关掉、已选图片丢失
    if let Some(panel) = app.get_webview_window("panel") {
        let _ = panel.set_focus();
    }
    Ok(result)
}

#[tauri::command]
fn upsert_character_action(
    app: AppHandle,
    state: State<AppState>,
    char_id: String,
    action: serde_json::Value,
    frame_sources: Vec<String>,
    closed_source: Option<String>,
    projectile_source: Option<String>,
    bindings_patch: Option<HashMap<String, bool>>,
) -> Result<characters::CharacterEntry, String> {
    let entry = characters::upsert_action(
        &state.characters_dir,
        &char_id,
        action,
        frame_sources,
        closed_source,
        projectile_source,
        bindings_patch,
    )?;
    let _ = app.emit("characters-changed", serde_json::json!({ "id": char_id }));
    Ok(entry)
}

#[tauri::command]
fn delete_character_action(
    app: AppHandle,
    state: State<AppState>,
    char_id: String,
    action_id: String,
) -> Result<characters::CharacterEntry, String> {
    let entry = characters::delete_action(&state.characters_dir, &char_id, &action_id)?;
    let _ = app.emit("characters-changed", serde_json::json!({ "id": char_id }));
    Ok(entry)
}

#[tauri::command]
fn save_character_manifest(
    app: AppHandle,
    state: State<AppState>,
    char_id: String,
    manifest: serde_json::Value,
) -> Result<characters::CharacterEntry, String> {
    let entry = characters::save_manifest(&state.characters_dir, &char_id, manifest)?;
    let _ = app.emit("characters-changed", serde_json::json!({ "id": char_id }));
    Ok(entry)
}

#[tauri::command]
fn save_character_asset(
    app: AppHandle,
    state: State<AppState>,
    char_id: String,
    rel_path: String,
    bytes: Vec<u8>,
    emit_event: Option<bool>,
) -> Result<characters::CharacterEntry, String> {
    let entry = characters::save_asset_bytes(&state.characters_dir, &char_id, &rel_path, &bytes)?;
    if emit_event.unwrap_or(true) {
        let _ = app.emit("characters-changed", serde_json::json!({ "id": char_id }));
    }
    Ok(entry)
}

#[tauri::command]
fn rename_character(
    app: AppHandle,
    state: State<AppState>,
    char_id: String,
    name: String,
) -> Result<characters::CharacterEntry, String> {
    let entry = characters::rename_character(&state.characters_dir, &char_id, &name)?;
    let _ = app.emit("characters-changed", serde_json::json!({ "id": char_id }));
    Ok(entry)
}

#[tauri::command]
fn delete_character(app: AppHandle, state: State<AppState>, char_id: String) -> Result<(), String> {
    characters::delete_character(&state.characters_dir, &char_id)?;
    let _ = app.emit("characters-changed", serde_json::json!({ "deleted": char_id }));
    Ok(())
}

#[tauri::command]
fn open_characters_dir(state: State<AppState>) -> Result<(), String> {
    characters::open_dir_in_os(&state.characters_dir)
}

fn calibrator_prefs_path(config_path: &Path) -> PathBuf {
    config_path
        .parent()
        .unwrap_or_else(|| Path::new("."))
        .join("calibrator_prefs.json")
}

fn read_export_dir(config_path: &Path) -> String {
    let Ok(raw) = std::fs::read_to_string(calibrator_prefs_path(config_path)) else {
        return String::new();
    };
    let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) else {
        return String::new();
    };
    let dir = val
        .get("export_dir")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .unwrap_or_default();
    if !dir.is_empty() && Path::new(&dir).is_dir() {
        dir
    } else {
        String::new()
    }
}

fn write_export_dir(config_path: &Path, dir: &str) -> Result<String, String> {
    let trimmed = dir.trim().to_string();
    if !trimmed.is_empty() && !Path::new(&trimmed).is_dir() {
        return Err("默认导出路径不存在或不是文件夹".to_string());
    }
    let p = calibrator_prefs_path(config_path);
    if let Some(parent) = p.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let mut obj = std::fs::read_to_string(&p)
        .ok()
        .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_default();
    if trimmed.is_empty() {
        obj.remove("export_dir");
    } else {
        obj.insert("export_dir".to_string(), serde_json::Value::String(trimmed.clone()));
    }
    let text = serde_json::to_string_pretty(&serde_json::Value::Object(obj))
        .map_err(|e| e.to_string())?;
    let tmp = p.with_extension("json.tmp");
    std::fs::write(&tmp, text.as_bytes()).map_err(|e| e.to_string())?;
    if std::fs::rename(&tmp, &p).is_err() {
        std::fs::write(&p, text.as_bytes()).map_err(|e| e.to_string())?;
        let _ = std::fs::remove_file(&tmp);
    }
    Ok(trimmed)
}

#[tauri::command]
fn get_export_dir(state: State<AppState>) -> String {
    read_export_dir(&state.config_path)
}

#[tauri::command]
fn set_export_dir(state: State<AppState>, dir: String) -> Result<String, String> {
    write_export_dir(&state.config_path, &dir)
}

#[tauri::command]
async fn pick_export_dir(app: AppHandle, state: State<'_, AppState>) -> Result<Option<String>, String> {
    let _guard = DialogGuard::new(&state);
    let mut builder = app
        .dialog()
        .file()
        .set_title("选择角色助手默认导出文件夹");
    let cur = read_export_dir(&state.config_path);
    if !cur.is_empty() {
        builder = builder.set_directory(PathBuf::from(&cur));
    }
    let Some(fp) = builder.blocking_pick_folder() else {
        return Ok(None);
    };
    let path = fp.into_path().map_err(|e| e.to_string())?;
    let path_str = path.to_string_lossy().to_string();
    write_export_dir(&state.config_path, &path_str)?;
    Ok(Some(path_str))
}

#[tauri::command]
async fn save_export_file(
    app: AppHandle,
    state: State<'_, AppState>,
    default_name: String,
    filter_name: String,
    filter_exts: Vec<String>,
    bytes: Vec<u8>,
) -> Result<Option<String>, String> {
    let _guard = DialogGuard::new(&state);
    let mut builder = app
        .dialog()
        .file()
        .set_title("选择导出保存位置")
        .set_file_name(default_name.trim());
    let cur_dir = read_export_dir(&state.config_path);
    if !cur_dir.is_empty() {
        builder = builder.set_directory(PathBuf::from(&cur_dir));
    }
    let ext_refs: Vec<&str> = filter_exts.iter().map(|s| s.as_str()).collect();
    if !ext_refs.is_empty() {
        builder = builder.add_filter(&filter_name, &ext_refs);
    }
    let Some(fp) = builder.blocking_save_file() else {
        return Ok(None);
    };
    let mut path = fp.into_path().map_err(|e| e.to_string())?;
    if path.extension().is_none() {
        if let Some(first_ext) = filter_exts.first().filter(|s| !s.is_empty()) {
            path.set_extension(first_ext);
        }
    }
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let tmp = path.with_extension(format!(
        "{}.tmp",
        path.extension().and_then(|e| e.to_str()).unwrap_or("dat")
    ));
    std::fs::write(&tmp, &bytes).map_err(|e| e.to_string())?;
    if std::fs::rename(&tmp, &path).is_err() {
        std::fs::write(&path, &bytes).map_err(|e| e.to_string())?;
        let _ = std::fs::remove_file(&tmp);
    }
    Ok(Some(path.to_string_lossy().to_string()))
}

#[tauri::command]
fn open_calibrator(app: AppHandle, char_id: Option<String>) {
    if let Some(win) = app.get_webview_window("calibrator") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
    }
    let _ = app.emit("calibrator-open", serde_json::json!({ "charId": char_id }));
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
    let truncate = std::fs::metadata(&path)
        .map(|m| m.len() > 512 * 1024)
        .unwrap_or(false);
    let mut opt = std::fs::OpenOptions::new();
    opt.create(true).write(true);
    if truncate {
        opt.truncate(true);
    } else {
        opt.append(true);
    }
    if let Ok(mut f) = opt.open(path) {
        let _ = writeln!(f, "{}", msg);
    }
}

fn spawn_poller(app: AppHandle) {
    std::thread::spawn(move || {
        let mut last_ignore: Option<bool> = None;
        let mut lbtn_prev = false;
        let mut press_inside = false;
        let mut z_tick: u32 = 0;
        let mut shake_hist: Vec<(f64, f64)> = Vec::new();
        let mut shake_lvl: i32 = -1;
        loop {
            std::thread::sleep(Duration::from_millis(33));
            let Some(win) = app.get_webview_window("pet") else {
                continue;
            };
            if !win.is_visible().unwrap_or(false) {
                last_ignore = None;
                continue;
            }
            let state = app.state::<AppState>();
            z_tick = z_tick.wrapping_add(1);
            #[cfg(windows)]
            {
                let pin_top = state.pin_topmost.load(Ordering::Relaxed);
                let step = if pin_top { 6 } else { 3 };
                if z_tick % step == 0 {
                    if let Ok(pet_hwnd) = win.hwnd() {
                        let panel_hwnd = app
                            .get_webview_window("panel")
                            .and_then(|p| p.hwnd().ok())
                            .map(|h| h.0 as isize);
                        if pin_top {
                            platform::ensure_pin_topmost(pet_hwnd.0 as isize, panel_hwnd);
                        } else {
                            platform::ensure_above_taskbar(pet_hwnd.0 as isize, panel_hwnd);
                        }
                    }
                }
            }
            if state.dragging.load(Ordering::Relaxed) {
                if last_ignore != Some(false) {
                    let _ = win.set_ignore_cursor_events(false);
                    last_ignore = Some(false);
                }
                continue;
            }
            let Some((cx, cy)) = platform::cursor_desktop() else {
                continue;
            };
            let pos = match win.outer_position() {
                Ok(p) => p,
                Err(_) => continue,
            };
            let size = match win.outer_size() {
                Ok(s) => s,
                Err(_) => continue,
            };
            let div = if cfg!(windows) {
                1.0
            } else {
                win.scale_factor().unwrap_or(1.0)
            };
            let wx = pos.x as f64 / div;
            let wy = pos.y as f64 / div;
            let ww = size.width as f64 / div;
            let wh = size.height as f64 / div;
            // 鼠标摇晃强度：看最近几帧光标的“来回程度”（路程减去净位移），
            // 晃得越剧烈值越大；离桌宠越远越弱，正面影响桌宠的物理摆动
            shake_hist.push((cx, cy));
            if shake_hist.len() > 8 {
                shake_hist.remove(0);
            }
            let mut path = 0.0f64;
            for i in 1..shake_hist.len() {
                let dx = shake_hist[i].0 - shake_hist[i - 1].0;
                let dy = shake_hist[i].1 - shake_hist[i - 1].1;
                path += (dx * dx + dy * dy).sqrt();
            }
            let (sx0, sy0) = shake_hist[0];
            let (sx1, sy1) = *shake_hist.last().unwrap_or(&(cx, cy));
            let net = ((sx1 - sx0).powi(2) + (sy1 - sy0).powi(2)).sqrt();
            let span = ((shake_hist.len().saturating_sub(1)) as f64 * 0.033).max(0.033);
            let wasted = ((path - net) / span).max(0.0);
            let near = (1.0 - dist_sq_to_rect(cx, cy, wx, wy, ww, wh).sqrt() / 900.0).clamp(0.0, 1.0);
            let level = (((wasted - 260.0) / 2200.0).clamp(0.0, 1.0) * near * 20.0).round() as i32;
            if level != shake_lvl {
                shake_lvl = level;
                let _ = app.emit("mouse-shake", serde_json::json!({ "v": level as f64 / 20.0 }));
            }
            let lx = cx - wx;
            let ly = cy - wy;
            let inside = lx >= 0.0 && ly >= 0.0 && lx < ww && ly < wh;
            let mut opaque = false;
            if inside {
                if let Ok(hit) = state.hit.lock() {
                    if hit.w > 0 && hit.h > 0 && !hit.cells.is_empty() {
                        let gx = ((lx / ww.max(1.0)) * hit.w as f64)
                            .floor()
                            .max(0.0)
                            .min(hit.w as f64 - 1.0) as usize;
                        let gy = ((ly / wh.max(1.0)) * hit.h as f64)
                            .floor()
                            .max(0.0)
                            .min(hit.h as f64 - 1.0) as usize;
                        opaque = hit
                            .cells
                            .get(gy * hit.w as usize + gx)
                            .copied()
                            .unwrap_or(0)
                            == 1;
                    }
                }
            }
            #[cfg(windows)]
            let lbtn = platform::lbutton_down();
            #[cfg(not(windows))]
            let lbtn = false;
            if lbtn && !lbtn_prev {
                press_inside = opaque;
            }
            lbtn_prev = lbtn;
            let ignore = (lbtn && !press_inside) || !opaque;
            if last_ignore != Some(ignore) {
                let _ = win.set_ignore_cursor_events(ignore);
                let _ = app.emit("hover", serde_json::json!({ "inside": !ignore }));
                last_ignore = Some(ignore);
            }
        }
    });
}

fn fg_same_monitor(win: &WebviewWindow, info: &platform::ForegroundInfo, pm: &MonitorRect) -> bool {
    if cfg!(windows) {
        (info.mon_bounds.0 - pm.x).abs() <= 2.0
            && (info.mon_bounds.1 - pm.y).abs() <= 2.0
            && (info.mon_bounds.2 - pm.w).abs() <= 2.0
            && (info.mon_bounds.3 - pm.h).abs() <= 2.0
    } else {
        let mons = collect_monitors(win);
        let cx = info.rect.0 + info.rect.2 * 0.5;
        let cy = info.rect.1 + info.rect.3 * 0.5;
        monitor_for_point(&mons, cx, cy)
            .map(|m| (m.x - pm.x).abs() <= 2.0 && (m.y - pm.y).abs() <= 2.0)
            .unwrap_or(true)
    }
}

fn fg_work_rect(
    win: &WebviewWindow,
    info: &platform::ForegroundInfo,
    pet_mr: Option<&MonitorRect>,
) -> WorkRect {
    if cfg!(windows) {
        return WorkRect {
            x: info.mon_work.0,
            y: info.mon_work.1,
            w: info.mon_work.2,
            h: info.mon_work.3,
        };
    }
    let mons = collect_monitors(win);
    let cx = info.rect.0 + info.rect.2 * 0.5;
    let cy = info.rect.1 + info.rect.3 * 0.5;
    if let Some(m) = monitor_for_point(&mons, cx, cy) {
        WorkRect {
            x: m.work_x,
            y: m.work_y,
            w: m.work_w,
            h: m.work_h,
        }
    } else if let Some(pm) = pet_mr {
        WorkRect {
            x: pm.work_x,
            y: pm.work_y,
            w: pm.work_w,
            h: pm.work_h,
        }
    } else {
        WorkRect {
            x: 0.0,
            y: 0.0,
            w: 1600.0,
            h: 900.0,
        }
    }
}

fn spawn_follow(app: AppHandle) {
    std::thread::spawn(move || {
        #[derive(PartialEq, Eq)]
        struct SeatKey {
            x: i64,
            y: i64,
            w: i64,
            h: i64,
            wx: i64,
            wy: i64,
            ww: i64,
            wh: i64,
            taskbar: bool,
            id: i64,
            gone: bool,
        }
        let mut last: Option<SeatKey> = None;
        let mut fullscreen = false;
        let mut prev_fg_id: i64 = 0;
        loop {
            std::thread::sleep(Duration::from_millis(150));
            let Some(win) = app.get_webview_window("pet") else {
                continue;
            };
            let primary = win.primary_monitor().ok().flatten();
            let pet_mon = win
                .current_monitor()
                .ok()
                .flatten()
                .or_else(|| primary.clone());
            let pet_mr = pet_mon
                .as_ref()
                .map(|m| monitor_to_rect(m, primary.as_ref()));

            let fg = platform::foreground_info();
            let same_mon = match (&fg, &pet_mr) {
                (Some(info), Some(pm)) => fg_same_monitor(&win, info, pm),
                _ => true,
            };

            let is_fs = match (&fg, &pet_mr) {
                (Some(info), Some(pm)) if same_mon => {
                    if cfg!(windows) {
                        info.is_fullscreen
                    } else {
                        let r = info.rect;
                        (r.2 - pm.w).abs() <= 2.0
                            && (r.3 - pm.h).abs() <= 2.0
                            && (r.0 - pm.x).abs() <= 2.0
                            && (r.1 - pm.y).abs() <= 2.0
                    }
                }
                _ => false,
            };

            if is_fs != fullscreen {
                fullscreen = is_fs;
                let _ = app.emit("fullscreen", serde_json::json!({ "on": fullscreen }));
            }
            if is_fs {
                last = None;
                continue;
            }
            if fg.is_some() && !same_mon && fg.as_ref().map(|i| i.is_fullscreen).unwrap_or(false) {
                // 另一块显示器上开着全屏应用时不跟过去，避免桌宠压到全屏游戏/视频上
                last = None;
                continue;
            }

            let fg_id = fg.as_ref().map(|i| i.id).unwrap_or(0);
            // 吸附目标窗口关闭/最小化：发 gone 任务栏落座，前端重力掉落且不跳新前台窗口
            let gone = pet_mr.is_some() && prev_fg_id != 0 && fg_id != prev_fg_id && platform::window_gone(prev_fg_id);
            if fg_id != 0 { prev_fg_id = fg_id; }
            let (rect, work, is_taskbar) = if gone {
                let pm = pet_mr.as_ref().unwrap();
                let work = WorkRect { x: pm.work_x, y: pm.work_y, w: pm.work_w, h: pm.work_h };
                ((pm.work_x, pm.work_y + pm.work_h, pm.work_w, 2.0), work, true)
            } else if let Some(info) = fg {
                (info.rect, fg_work_rect(&win, &info, pet_mr.as_ref()), false)
            } else if let Some(ref pm) = pet_mr {
                let work = WorkRect {
                    x: pm.work_x,
                    y: pm.work_y,
                    w: pm.work_w,
                    h: pm.work_h,
                };
                ((pm.work_x, pm.work_y + pm.work_h, pm.work_w, 2.0), work, true)
            } else {
                last = None;
                continue;
            };

            let key = SeatKey {
                id: if is_taskbar { 0 } else { fg_id },
                gone,
                x: rect.0.round() as i64,
                y: rect.1.round() as i64,
                w: rect.2.round() as i64,
                h: rect.3.round() as i64,
                wx: work.x.round() as i64,
                wy: work.y.round() as i64,
                ww: work.w.round() as i64,
                wh: work.h.round() as i64,
                taskbar: is_taskbar,
            };
            if last.as_ref() != Some(&key) {
                let payload = serde_json::json!({
                    "x": key.x, "y": key.y, "w": key.w, "h": key.h,
                    "is_taskbar": key.taskbar, "id": key.id, "gone": key.gone, "next_id": fg_id,
                    "work": { "x": key.wx, "y": key.wy, "w": key.ww, "h": key.wh }
                });
                last = Some(key);
                let _ = app.emit("seat", payload);
            }
        }
    });
}

#[cfg(windows)]
fn spawn_clipboard(app: AppHandle) {
    platform::start_clipboard_listener(app);
}

#[cfg(not(windows))]
fn spawn_clipboard(app: AppHandle) {
    std::thread::spawn(move || {
        let mut cb = arboard::Clipboard::new().ok();
        let mut last = cb
            .as_mut()
            .and_then(|c| c.get_text().ok())
            .map(|t| t.trim().to_string())
            .unwrap_or_default();
        loop {
            std::thread::sleep(Duration::from_millis(900));
            if cb.is_none() {
                cb = arboard::Clipboard::new().ok();
            }
            if let Some(ref mut c) = cb {
                if let Ok(text) = c.get_text() {
                    let text = text.trim().to_string();
                    if !text.is_empty() && text != last && text.chars().count() <= 500 {
                        last = text.clone();
                        let _ = app.emit("clip", serde_json::json!({ "text": text }));
                    }
                }
            }
        }
    });
}

fn spawn_volume(app: AppHandle) {
    std::thread::spawn(move || {
        let interval = if cfg!(windows) { 500 } else { 1500 };
        let mut last = -1.0f64;
        loop {
            std::thread::sleep(Duration::from_millis(interval));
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
    // 更新助手副本（自复制改名）只负责等旧进程退出后拉起安装器，
    // 必须在任何初始化之前拦截，否则会多开一个桌宠实例。
    if updater::maybe_run_update_helper() {
        return;
    }
    // 没有 WebView2 运行库的电脑先给中文提示并自动安装，避免弹出 Tauri 的英文报错
    #[cfg(windows)]
    platform::ensure_webview2();
    let config_path = config::resolve();
    if let Some(dir) = config_path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if !config_path.exists() {
        let _ = std::fs::write(&config_path, "");
    }
    let characters_dir = characters::characters_dir(&config_path);
    let _ = std::fs::create_dir_all(&characters_dir);
    let init_text = config::read(&config_path);
    let init_pin_topmost = ini_bool(&init_text, "pin_topmost", false);
    let setup_path = config_path.clone();
    tauri::Builder::default()
        .manage(AppState {
            config_path,
            characters_dir,
            dialog_open: AtomicBool::new(false),
            dialog_grace_until_ms: AtomicU64::new(0),
            dragging: AtomicBool::new(false),
            pin_topmost: AtomicBool::new(init_pin_topmost),
            hit: Mutex::new(HitMask::default()),
            update: Mutex::new(None),
            desired_rects: Mutex::new(HashMap::new()),
            hotkey: Mutex::new(String::new()),
        })
        .register_uri_scheme_protocol("petchar", |ctx, req| {
            let state = ctx.app_handle().state::<AppState>();
            characters::serve_protocol(&state.characters_dir, req)
        })
        // 单实例兜底：第二实例直接退出并唤起已有实例（更新助手副本已在
        // run() 最前面拦截，不受影响）
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(pet) = app.get_webview_window("pet") {
                let _ = pet.show();
                let _ = pet.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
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
            request_seat,
            snap_target,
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
            list_characters,
            import_character_folder,
            import_character_zip,
            create_character,
            pick_action_files,
            upsert_character_action,
            delete_character_action,
            save_character_manifest,
            save_character_asset,
            rename_character,
            delete_character,
            open_characters_dir,
            get_export_dir,
            set_export_dir,
            pick_export_dir,
            save_export_file,
            open_calibrator,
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
            if let Some(cal) = app.get_webview_window("calibrator") {
                let _ = cal.hide();
            }
            let text = config::read(&path);
            let accel = config::ini_get(&text, "pet", "hide_key")
                .unwrap_or_else(|| "Ctrl+Alt+H".to_string());
            let state = handle.state::<AppState>();
            register_hotkey_impl(&handle, Some(&state), &accel);
            let autostart_on = ini_bool(&text, "autostart", true);
            if autostart_on {
                use tauri_plugin_autostart::ManagerExt;
                let manager = handle.autolaunch();
                if !manager.is_enabled().unwrap_or(false) {
                    let _ = manager.enable();
                }
            }
            spawn_poller(handle.clone());
            spawn_follow(handle.clone());
            spawn_clipboard(handle.clone());
            spawn_volume(handle.clone());
            spawn_audio(handle.clone());
            #[cfg(windows)]
            {
                platform::start_keyboard_hook(handle.clone());
                let pet_hwnd = handle
                    .get_webview_window("pet")
                    .and_then(|w| w.hwnd().ok())
                    .map(|h| h.0 as isize)
                    .unwrap_or(0);
                let panel_hwnd = handle
                    .get_webview_window("panel")
                    .and_then(|w| w.hwnd().ok())
                    .map(|h| h.0 as isize)
                    .unwrap_or(0);
                if pet_hwnd != 0 {
                    platform::start_zorder_guard(pet_hwnd, panel_hwnd);
                }
            }
            // 系统托盘（桌面版）
            {
                let open_settings = MenuItem::with_id(app, "open-panel-home", "设置", true, None::<&str>)?;
                let quit_item = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
                let separator = PredefinedMenuItem::separator(app)?;
                let menu = Menu::with_items(app, &[&open_settings, &separator, &quit_item])?;
                let mut tray_builder = TrayIconBuilder::with_id("main");
                if let Some(icon) = app.default_window_icon().cloned() {
                    tray_builder = tray_builder.icon(icon);
                }
                let _tray = tray_builder
                    .menu(&menu)
                    .show_menu_on_left_click(true)
                    .tooltip("大壮桌宠")
                    .on_menu_event(|app, event| match event.id.as_ref() {
                        "open-panel-home" => {
                            let _ = app.emit("tray-open-panel", serde_json::json!({}));
                        }
                        "quit" => {
                            let _ = app.emit("panel-cmd", serde_json::json!({ "cmd": "quit" }));
                            let handle_q = app.clone();
                            std::thread::spawn(move || {
                                std::thread::sleep(Duration::from_millis(300));
                                handle_q.exit(0);
                            });
                        }
                        _ => {}
                    })
                    .build(app)?;
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "panel" {
                    api.prevent_close();
                    let _ = window.hide();
                    let _ = window.app_handle().emit("panel-close", serde_json::json!({}));
                } else if window.label() == "calibrator" {
                    api.prevent_close();
                    let _ = window.app_handle().emit("calibrator-hide", serde_json::json!({}));
                    let _ = window.hide();
                }
            }
            if let tauri::WindowEvent::Focused(false) = event {
                if window.label() == "panel" {
                    let st = window.app_handle().state::<AppState>();
                    let dialog_busy = st.dialog_open.load(Ordering::Relaxed)
                        || epoch_ms() < st.dialog_grace_until_ms.load(Ordering::Relaxed);
                    #[cfg(windows)]
                    let keep_open = dialog_busy
                        || window
                            .hwnd()
                            .map(|h| platform::is_panel_or_owned_foreground(h.0 as isize))
                            .unwrap_or(false);
                    #[cfg(not(windows))]
                    let keep_open = dialog_busy;
                    if !keep_open {
                        let _ = window.hide();
                        let _ = window.app_handle().emit("panel-close", serde_json::json!({}));
                    }
                }
            }
            #[cfg(windows)]
            if let tauri::WindowEvent::ScaleFactorChanged { scale_factor, .. } = event {
                let label = window.label().to_string();
                let sf = *scale_factor;
                let w_clone = window.clone();
                let _ = window.run_on_main_thread(move || {
                    let app = w_clone.app_handle();
                    let state = app.state::<AppState>();
                    let desired = state
                        .desired_rects
                        .lock()
                        .ok()
                        .and_then(|map| map.get(&label).copied());
                    if let Some((dx, dy, lw, lh)) = desired {
                        let pw = (lw * sf).round().max(1.0) as i32;
                        let ph = (lh * sf).round().max(1.0) as i32;
                        if let Ok(hwnd) = w_clone.hwnd() {
                            platform::set_hwnd_rect(hwnd.0 as isize, dx, dy, pw, ph, true);
                        }
                        if label == "pet" {
                            let _ = app.emit(
                                "window-sync",
                                serde_json::json!({
                                    "x": dx, "y": dy, "scale": sf
                                }),
                            );
                        }
                    }
                });
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
