// 大壮桌宠 · 全平台版后端（Windows / macOS）
mod characters;
mod config;
mod instance;
mod stash;
mod vault;
mod updater;
// Z 序让位/豁免类名名单与全屏纯判定（仅 win.rs 使用）
#[cfg(windows)]
mod zorder_logic;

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
    pub fn power_state() -> serde_json::Value { serde_json::json!({ "present": false, "ac": false, "charging": false, "pct": null }) }
    pub fn audio_peak() -> Option<f64> { None }
    pub fn audio_reset() {}
    pub fn lbutton_down() -> bool { false }
    pub fn virtual_screen() -> Option<(i32, i32, i32, i32)> { None }
    pub fn cursor_monitor_rect() -> Option<(i32, i32, i32, i32)> { None }
    pub fn set_fx_hwnd(_hwnd: isize) {}
    pub fn set_shot_hwnd(_hwnd: isize) {}
    pub fn set_shot_editing(_on: bool) {}
    pub fn shot_editing() -> bool { false }
    pub fn apply_shot_rect(_hwnd: isize, _x: i32, _y: i32, _w: i32, _h: i32) {}
    pub fn set_sock_hwnd(_hwnd: isize) {}
    pub fn set_pet_visible(_visible: bool) {}
    pub fn set_findme_enabled(_on: bool) {}
    pub fn bring_topmost_no_activate(_hwnd: isize) {}
    pub fn register_aux_topmost(_hwnd: isize) {}
    pub fn unregister_aux_topmost(_hwnd: isize) {}
    pub fn foreground_is_transient() -> bool { false }
    static PIN_TOPMOST: std::sync::atomic::AtomicBool =
        std::sync::atomic::AtomicBool::new(false);
    pub fn set_pin_topmost(on: bool) {
        PIN_TOPMOST.store(on, std::sync::atomic::Ordering::Relaxed);
    }
    pub fn pin_topmost() -> bool {
        PIN_TOPMOST.load(std::sync::atomic::Ordering::Relaxed)
    }
    pub fn set_pet_dragging(_hwnd: isize, _on: bool) {}
    pub fn set_dock_target(_pet_hwnd: isize, _target_hwnd: isize) {}
    pub fn clear_dock_targets() {}
    pub fn force_pin_topmost(_hwnd: isize) {}
    pub fn reassert_pet_layers() {}
    pub fn demote_from_topmost(_hwnd: isize) {}
    pub fn rbutton_down() -> bool { false }
    pub fn bring_window_to_front(_hwnd: isize) {}
    pub fn bring_window_to_front_no_show(_hwnd: isize) {}
    pub fn register_pet_hwnd(_hwnd: isize) {}
    pub fn unregister_pet_hwnd(_hwnd: isize) {}
    pub fn native_sock_has_impact(_key: &str) -> bool { false }
    pub fn native_sock_available() -> bool { false }
    pub fn native_sock_stop(_gen: Option<u64>) {}
    pub fn native_sock_cache_impact(
        _key: &str, _cols: u32, _frames: u32, _cell_px: u32, _image_b64: &str,
    ) -> bool { false }
    #[allow(clippy::too_many_arguments)]
    pub fn native_sock_start(
        _gen: u64, _x0: f64, _y0: f64, _tx: f64, _ty: f64, _scale: f64, _mon_scale: f64,
        _fly_dur: f64, _perf_mode: bool, _sprite_w: u32, _sprite_h: u32, _sprite_rgba_b64: &str,
        _impact_key: Option<&str>,
    ) -> bool { false }
    pub fn local_timestamp() -> Option<String> { None }
    pub fn known_folder_path(_kind: &str) -> Option<std::path::PathBuf> { None }
    pub fn shutdown_hooks() {}
    pub fn drag_out_files(_paths: &[std::path::PathBuf]) -> Result<bool, String> { Err("当前平台不支持拖出".into()) }
    pub fn set_drop_callback(_cb: fn(&str, &str, &[String])) {}
    pub fn register_drop_target(_hwnd: isize, _label: &str) -> String { "非 Windows".into() }
    pub fn set_drag_out_active(_on: bool) {}
    pub fn focus_window(_hwnd: isize) -> bool { false }
    pub fn send_ctrl_v() -> bool { false }
    pub fn z_diag() -> String { String::new() }
    pub fn foreground_hwnd() -> isize { 0 }
}

use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
#[cfg(not(windows))]
use tauri::LogicalPosition;
use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem},
    tray::TrayIconBuilder,
    AppHandle, Emitter, LogicalSize, Manager, Monitor, PhysicalPosition, State, WebviewUrl,
    WebviewWindow, WebviewWindowBuilder,
};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_global_shortcut::GlobalShortcutExt;

/// 已经走「退出程序」流程：此时桌宠窗口的 CloseRequested 不能再拦，否则退不掉
static EXITING: AtomicBool = AtomicBool::new(false);

pub struct AppState {
    pub config_path: OnceLock<PathBuf>,
    pub characters_dir: OnceLock<PathBuf>,
    /// 采集开关下沉 Rust：关掉时后台线程不采集/不上报（见 S5/M4）
    pub key_log: AtomicBool,
    pub clip_on: AtomicBool,
    pub music_on: AtomicBool,
    pub peek_folder: AtomicBool,
    pub shot_enabled: AtomicBool,
    pub follow_on: AtomicBool,
    pub calibrator_closing: AtomicBool,
    pub calibrator_close_gen: AtomicU64,
    pub sock_ready: AtomicBool,
    pub fx_hide_gen: AtomicU64,
    pub fx_last_active_ms: AtomicU64,
    pub fx_ring_active: AtomicBool,
    pub fx_feed_active: AtomicBool,
    pub sock_hide_gen: AtomicU64,
    pub shot_hide_gen: AtomicU64,
    pub panel_hide_gen: AtomicU64,
    /// 隐藏桌宠时连带隐藏的面板/角色助手原可见状态，显示时按原状态恢复
    pub panel_hidden_with_pet: AtomicBool,
    pub calibrator_hidden_with_pet: AtomicBool,
    pub shot_seq: AtomicU64,
    pub config_gen: AtomicU64,
    pub hit_dirty: AtomicBool,
    pub pending_fx: Mutex<Vec<serde_json::Value>>,
    pub pending_sock: Mutex<Option<serde_json::Value>>,
    pub pending_sock_preload: Mutex<Option<serde_json::Value>>,
    /// 每只桌宠窗口一份命中掩膜（多只大壮互不干扰）
    pub hit: Mutex<HashMap<String, HitMask>>,
    /// 每只桌宠窗口一份拖拽状态
    pub dragging: Mutex<HashMap<String, bool>>,
    /// 多只大壮碰撞用：各窗口上报的实时矩形
    pub inst: Mutex<HashMap<String, InstRect>>,
    pub update: Mutex<Option<updater::UpdateInfo>>,
    pub verified_installer_path: Mutex<Option<PathBuf>>,
    pub pending_remind_prefill: Mutex<Option<String>>,
    pub monitor_cache: Mutex<Option<(u64, Vec<MonitorRect>)>>,
    pub desired_rects: Mutex<HashMap<String, (i32, i32, f64, f64)>>,
    pub hotkey: Mutex<String>,
    pub shot_hotkey: Mutex<String>,
    pub stash_hotkey: Mutex<String>,
    pub stash_paused: AtomicBool,
    pub stash_on: AtomicBool,
    pub stash_text_on: AtomicBool,
    pub stash_image_on: AtomicBool,
    pub stash_text_max: AtomicU64,
    pub stash_image_max: AtomicU64,
    /// 暂存抽屉锚点：当前动作可见像素盒屏幕矩形 (x,y,w,h)，pet 上报；托盘开抽屉也贴可见像素
    pub stash_anchor: Mutex<Option<(f64, f64, f64, f64)>>,
    /// 圆环真图标缓存（fx 窗销毁后 JS 缓存不存活，缓存放 Rust 进程级）
    pub path_icon_cache: Mutex<std::collections::HashMap<String, Vec<u8>>>,
    /// 抽屉拖动中/刚拖完时刻：原生拖拽短暂失焦不关抽屉
    pub stash_drawer_dragging: AtomicBool,
    pub stash_drawer_drag_ended_ms: AtomicU64,
    /// 抽屉期望状态（stash7）：toggle 以此为准，不以 is_visible 猜；
    /// 期望开但被压掉/秒关时右键重开而不是反关。gen 防延迟重申复活已关抽屉。
    pub stash_drawer_open: AtomicBool,
    pub stash_drawer_gen: AtomicU64,
    pub stash_drawer_opened_ms: AtomicU64,
    /// 打开抽屉前的前台窗口（点击直达粘贴目标，stash11）；0=无
    pub stash_paste_target: std::sync::atomic::AtomicIsize,
    /// 飞袜窗口来源仲裁（M17）：单 sock 窗口多只桌宠共用，记录当前
    /// owner 窗口 label 与代次；非 owner 的 hide/move 不得干扰在飞的袜子
    pub sock_owner: Mutex<Option<(String, u64)>>,
    pub shot: Mutex<Option<ShotData>>,
    /// stash30：截图编辑期被隐藏的活体桌宠 label（冻结背景图里已有桌宠，
    /// 活体再叠一层切拍照动作就成双影）。只记原本可见的，关窗按原样恢复；
    /// 编辑中再截图不覆盖（已隐藏的不重复记，防恢复时漏掉第一批）。
    pub shot_hidden_pets: Mutex<Vec<String>>,
    /// 截图钉图：label -> (PNG 字节, 原始宽, 原始高, 当前缩放)；关窗即移除释放
    pub pin_images: Mutex<HashMap<String, (Vec<u8>, u32, u32, f64)>>,
    pub pin_seq: AtomicU64,
    /// 拖图提示（可见像素命中）最近亮着的时刻 ms（stash14 原生落点把关）
    pub drop_hover_at: Mutex<HashMap<String, u64>>,
}

impl AppState {
    fn new() -> Self {
        Self {
            config_path: OnceLock::new(),
            characters_dir: OnceLock::new(),
            key_log: AtomicBool::new(true),
            clip_on: AtomicBool::new(true),
            music_on: AtomicBool::new(true),
            peek_folder: AtomicBool::new(false),
            shot_enabled: AtomicBool::new(false),
            follow_on: AtomicBool::new(false),
            calibrator_closing: AtomicBool::new(false),
            calibrator_close_gen: AtomicU64::new(0),
            sock_ready: AtomicBool::new(false),
            fx_hide_gen: AtomicU64::new(0),
            fx_last_active_ms: AtomicU64::new(0),
            fx_ring_active: AtomicBool::new(false),
            fx_feed_active: AtomicBool::new(false),
            sock_hide_gen: AtomicU64::new(0),
            shot_hide_gen: AtomicU64::new(0),
            panel_hide_gen: AtomicU64::new(0),
            panel_hidden_with_pet: AtomicBool::new(false),
            calibrator_hidden_with_pet: AtomicBool::new(false),
            shot_seq: AtomicU64::new(0),
            config_gen: AtomicU64::new(0),
            hit_dirty: AtomicBool::new(true),
            pending_fx: Mutex::new(Vec::new()),
            pending_sock: Mutex::new(None),
            pending_sock_preload: Mutex::new(None),
            hit: Mutex::new(HashMap::new()),
            dragging: Mutex::new(HashMap::new()),
            inst: Mutex::new(HashMap::new()),
            update: Mutex::new(None),
            verified_installer_path: Mutex::new(None),
            pending_remind_prefill: Mutex::new(None),
            monitor_cache: Mutex::new(None),
            desired_rects: Mutex::new(HashMap::new()),
            hotkey: Mutex::new(String::new()),
            shot_hotkey: Mutex::new(String::new()),
            stash_hotkey: Mutex::new(String::new()),
            stash_paused: AtomicBool::new(false),
            stash_on: AtomicBool::new(true),
            stash_text_on: AtomicBool::new(true),
            stash_image_on: AtomicBool::new(true),
            stash_text_max: AtomicU64::new(stash::TEXT_MAX_DEFAULT),
            stash_image_max: AtomicU64::new(stash::IMAGE_MAX_DEFAULT),
            stash_anchor: Mutex::new(None),
            path_icon_cache: Mutex::new(std::collections::HashMap::new()),
            stash_drawer_dragging: AtomicBool::new(false),
            stash_drawer_drag_ended_ms: AtomicU64::new(0),
            stash_drawer_open: AtomicBool::new(false),
            stash_drawer_gen: AtomicU64::new(0),
            stash_drawer_opened_ms: AtomicU64::new(0),
            stash_paste_target: std::sync::atomic::AtomicIsize::new(0),
            sock_owner: Mutex::new(None),
            shot: Mutex::new(None),
            shot_hidden_pets: Mutex::new(Vec::new()),
            pin_images: Mutex::new(HashMap::new()),
            pin_seq: AtomicU64::new(0),
            drop_hover_at: Mutex::new(HashMap::new()),
        }
    }

    fn cfg_path(&self) -> &PathBuf {
        self.config_path.get_or_init(config::resolve)
    }

    fn chars_dir(&self) -> &PathBuf {
        self.characters_dir
            .get_or_init(|| characters::characters_dir(self.cfg_path()))
    }
}

fn async_lock(
    cell: &'static OnceLock<tauri::async_runtime::Mutex<()>>,
) -> &'static tauri::async_runtime::Mutex<()> {
    cell.get_or_init(|| tauri::async_runtime::Mutex::new(()))
}

fn decode_percent(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(h), Some(l)) = (
                (bytes[i + 1] as char).to_digit(16),
                (bytes[i + 2] as char).to_digit(16),
            ) {
                out.push(((h << 4) | l) as u8);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

pub struct ShotData {
    pub seq: u64,
    pub bmp: Arc<Vec<u8>>,
    pub w: i32,
    pub h: i32,
    pub x: i32,
    pub y: i32,
    pub mon_x: i32,
    pub mon_y: i32,
    pub mon_w: i32,
    pub mon_h: i32,
}

#[derive(Clone, Copy, Default)]
pub struct InstRect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    pub vx: f64,
    pub vy: f64,
    pub at: u64,
}

fn epoch_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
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
    shot_protocol_base: String,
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

fn collect_monitors_cached(window: &WebviewWindow, state: Option<&AppState>) -> Vec<MonitorRect> {
    if let Some(st) = state {
        let now = epoch_ms();
        if let Ok(cache) = st.monitor_cache.lock() {
            if let Some((ts, ref mons)) = *cache {
                if !mons.is_empty() && now.saturating_sub(ts) < 500 {
                    return mons.clone();
                }
            }
        }
        let mons = collect_monitors(window);
        if let Ok(mut cache) = st.monitor_cache.lock() {
            *cache = Some((now, mons.clone()));
        }
        return mons;
    }
    collect_monitors(window)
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

/// 窗口矩形所在显示器：按「最大重叠面积」选，和 Windows 自己对窗口归属的判定
/// （MonitorFromWindow 取交集最大的显示器）保持一致。
/// 旧实现按窗口中心点选，窗口横跨两块不同缩放的屏幕时，物理尺寸会按另一块屏幕的
/// 缩放算，而 WebView 实际按最大重叠显示器的 DPI 渲染 → 人物忽大忽小 / 被裁掉一截。
fn monitor_for_rect(mons: &[MonitorRect], x: f64, y: f64, w: f64, h: f64) -> Option<MonitorRect> {
    let mut best: Option<(f64, MonitorRect)> = None;
    for m in mons {
        let ix = (x + w).min(m.x + m.w) - x.max(m.x);
        let iy = (y + h).min(m.y + m.h) - y.max(m.y);
        let area = if ix > 0.0 && iy > 0.0 { ix * iy } else { 0.0 };
        if area > 0.0 {
            let better = match &best {
                Some((ba, _)) => area > *ba,
                None => true,
            };
            if better {
                best = Some((area, m.clone()));
            }
        }
    }
    if let Some((_, m)) = best {
        return Some(m);
    }
    monitor_for_point(mons, x + w * 0.5, y + h * 0.5)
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
) -> f64 {
    if window.is_maximized().unwrap_or(false) {
        let _ = window.unmaximize();
    }
    let lw = lw.max(1.0);
    let lh = lh.max(1.0);

    #[cfg(windows)]
    {
        let mons = collect_monitors_cached(window, state);
        let cur_scale = window.scale_factor().unwrap_or(1.0);
        let target_scale = monitor_for_rect(&mons, x, y, lw * cur_scale, lh * cur_scale)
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
            return target_scale;
        }
        let _ = window.set_size(LogicalSize::new(lw, lh));
        let _ = window.set_position(PhysicalPosition::new(px, py));
        return target_scale;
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
        scale
    }
}

// 版本号纯显示 Cargo 版本，不加任何 dev 后缀（kaiwen 2027-01-01 定）。
fn app_version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

/// 运行时置顶/撤置顶唯一入口（stash32）：Windows 只走 win 路径
/// （SetWindowPos 改 exstyle），不再与 Tauri set_always_on_top 双写；
/// mac/其他平台保留 Tauri。建窗 builder 的 always_on_top 只定初始层级。
fn set_window_topmost(win: &WebviewWindow, on: bool) {
    #[cfg(windows)]
    if let Ok(hwnd) = win.hwnd() {
        platform::set_window_topmost(hwnd.0 as isize, on);
    }
    #[cfg(not(windows))]
    let _ = win.set_always_on_top(on);
}

/// 把配置里的采集开关同步到 Rust 状态与 Windows 钩子
fn apply_switches(state: &AppState, text: &str) {
    let key = ini_bool(text, "key_log", true);
    let clip = ini_bool(text, "clip", true);
    let stash_on = ini_bool(text, "stash_enabled", true) && !ini_bool(text, "stash_paused", false);
    let stash_text = ini_bool(text, "stash_text", true);
    let stash_image = ini_bool(text, "stash_image", true);
    state.key_log.store(key, Ordering::Relaxed);
    // clip_on = 剪贴板监听是否需要工作（提醒或暂存任一开启）；分项门控在 worker 内
    state.clip_on.store(
        clip || (ini_bool(text, "stash_enabled", true)
            && !ini_bool(text, "stash_paused", false)
            && (ini_bool(text, "stash_text", true) || ini_bool(text, "stash_image", true))),
        Ordering::Relaxed,
    );
    state.music_on.store(ini_bool(text, "music", true), Ordering::Relaxed);
    state
        .peek_folder
        .store(ini_bool(text, "peek_folder", false), Ordering::Relaxed);
    state
        .shot_enabled
        .store(ini_bool(text, "shot_enabled", false), Ordering::Relaxed);
    let pin = ini_bool(text, "pin_topmost", true);
    // pin 状态单源在 platform（win PIN_TOPMOST / mac 静态量），不再双写 AppState
    platform::set_pin_topmost(pin);
    let follow = ini_bool(text, "follow", false);
    state.follow_on.store(follow, Ordering::Relaxed);
    let proxy_mode = config::ini_get(text, "pet", "proxy_mode").unwrap_or_else(|| "system".to_string());
    let proxy_url = config::ini_get(text, "pet", "proxy_url").unwrap_or_default();
    updater::set_proxy(proxy_mode, proxy_url);
    // 暂存箱：监听开关 = 剪贴板提醒 或 暂存自动入箱（任一开就监听，worker 内再分项门控）
    state
        .stash_paused
        .store(ini_bool(text, "stash_paused", false), Ordering::Relaxed);
    let previous_stash_on = state.stash_on.swap(stash_on, Ordering::Relaxed);
    state.stash_text_on.store(stash_text, Ordering::Relaxed);
    state.stash_image_on.store(stash_image, Ordering::Relaxed);
    let stash_text_max = ini_u64(text, "stash_text_max", stash::TEXT_MAX_DEFAULT);
    let stash_image_max = ini_u64(text, "stash_image_max", stash::IMAGE_MAX_DEFAULT);
    let previous_text = state.stash_text_max.swap(stash_text_max, Ordering::Relaxed);
    let previous_image = state.stash_image_max.swap(stash_image_max, Ordering::Relaxed);
    if ini_bool(text, "stash_enabled", true)
        && (!previous_stash_on
            || previous_text != stash_text_max || previous_image != stash_image_max) {
        stash::apply_limits(state.cfg_path(), stash_text_max, stash_image_max);
    }
    #[cfg(windows)]
    {
        platform::set_key_enabled(key);
        // 双击 Ctrl 找我开关在 interact JSON 里（默认开，关任一即停钩子透传）
        let interact_raw = config::ini_get(text, "pet", "interact").unwrap_or_default();
        let findme_on = !interact_raw.contains("\"findme\":0")
            && !interact_raw.contains("\"enabled\":0");
        platform::set_findme_enabled(findme_on);
        platform::set_clip_enabled(clip || (stash_on && (stash_text || stash_image)));
        if !follow {
            platform::clear_dock_targets();
        }
    }
}

/// 统一的面板隐藏并闲置延迟销毁路径：
/// 立即隐藏避免视觉延迟，保留 20 秒热缓存让右键/圆环二次打开瞬开，超时无操作再 destroy 释放 WebView2 内存
fn hide_panel_restore(app: &AppHandle) {
    // 用户自己关面板：清掉「随桌宠隐藏」的恢复记录，显示桌宠时不再把面板弹回来
    app.state::<AppState>()
        .panel_hidden_with_pet
        .store(false, Ordering::SeqCst);
    let gen = app
        .state::<AppState>()
        .panel_hide_gen
        .fetch_add(1, Ordering::SeqCst)
        + 1;
    if let Some(panel) = app.get_webview_window("panel") {
        // 记忆标准设置窗口外框尺寸与位置：所有隐藏路径（X/Esc/关闭按钮）统一在此保存，
        // 外框与 apply_rect_on_window 的外框口径一致，避免标题栏高度逐次吞掉高度
        if panel.is_visible().unwrap_or(false)
            && !panel.is_maximized().unwrap_or(false)
            && !panel.is_minimized().unwrap_or(false)
        {
            let sf = panel.scale_factor().unwrap_or(1.0).max(0.5);
            if let (Ok(sz), Ok(pos)) = (panel.outer_size(), panel.outer_position()) {
                if pos.x > -10000 && pos.y > -10000 {
                let st = app.state::<AppState>();
                let mut txt = config::read(st.cfg_path());
                txt = config::ini_set(&txt, "pet", "panel_w", &format!("{:.0}", (sz.width as f64 / sf).max(680.0)));
                txt = config::ini_set(&txt, "pet", "panel_h", &format!("{:.0}", (sz.height as f64 / sf).max(520.0)));
                txt = config::ini_set(&txt, "pet", "panel_x", &format!("{}", pos.x));
                txt = config::ini_set(&txt, "pet", "panel_y", &format!("{}", pos.y));
                let _ = config::write(st.cfg_path(), &txt);
                }
            }
        }
        let _ = panel.hide();
        let h = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_secs(20));
            loop {
                if h.state::<AppState>().panel_hide_gen.load(Ordering::SeqCst) != gen {
                    return;
                }
                if !updater::is_downloading() {
                    break;
                }
                std::thread::sleep(Duration::from_secs(5));
            }
            tauri::async_runtime::block_on(async move {
                let _g = async_lock(&PANEL_BUILD_LOCK).lock().await;
                if h.state::<AppState>().panel_hide_gen.load(Ordering::SeqCst) != gen {
                    return;
                }
                if let Some(p) = h.get_webview_window("panel") {
                    if !p.is_visible().unwrap_or(false) {
                        let _ = p.destroy();
                    }
                }
            });
        });
    }
    let _ = app.emit_to("panel", "panel-close", serde_json::json!({}));
    for (label, w) in app.webview_windows() {
        if label.starts_with("pet") {
            let _ = w.emit("panel-close", serde_json::json!({}));
            let pin_top = platform::pin_topmost();
            #[cfg(windows)]
            if let Ok(hwnd) = w.hwnd() {
                if pin_top {
                    platform::force_pin_topmost(hwnd.0 as isize);
                } else {
                    platform::ensure_above_taskbar(hwnd.0 as isize, platform::taskbar_guard(),
                    );
                }
            }
            #[cfg(not(windows))]
            let _ = w.set_always_on_top(pin_top);
        }
    }
}

/// 召唤目标校验：拒绝通配符/控制字符/根目录，必须是真实存在的路径，返回规范化路径
fn validate_summon_path(raw: &str) -> Option<String> {
    let p = raw.trim().trim_matches('"');
    if p.is_empty()
        || p.contains('*')
        || p.contains('?')
        || p.chars().any(|c| c.is_control())
    {
        return None;
    }
    let canon = Path::new(p).canonicalize().ok()?;
    if canon.parent().is_none() {
        return None;
    }
    let s = canon.to_string_lossy().to_string();
    // Windows canonicalize 的 \\?\ 前缀前端/回收站都不认，剥掉
    let clean = s
        .strip_prefix(r"\\?\UNC\")
        .map(|r| format!(r"\\{}", r))
        .or_else(|| s.strip_prefix(r"\\?\").map(|r| r.to_string()))
        .unwrap_or(s);
    Some(clean)
}

/// 把召唤事件只发给主宠（走单实例参数传递，不再用可伪造的 summon.cmd 文件轮询）
fn emit_summon(app: &AppHandle, raw: &str) {
    let Some(path) = validate_summon_path(raw) else {
        return;
    };
    let cur = platform::cursor_desktop().unwrap_or((0.0, 0.0));
    if let Some(pet) = app.get_webview_window("pet") {
        let _ = pet.emit(
            "summon",
            serde_json::json!({ "path": path, "x": cur.0, "y": cur.1 }),
        );
    }
}

fn summon_arg(args: &[String]) -> Option<String> {
    let i = args.iter().position(|a| a == "--summon")?;
    let mut val = args.get(i + 1)?.clone();
    // 兼容盘符根目录右键菜单传入的 "%V\."（避免 "C:\" 触发 CommandLineToArgvW 引号转义）
    if let Some(stripped) = val.strip_suffix("\\.") {
        if stripped.len() == 2 && stripped.as_bytes()[1] == b':' {
            val = format!("{}\\", stripped);
        } else {
            val = stripped.to_string();
        }
    }
    Some(val)
}

/// 同文件夹第二实例的消息入口（instance 命名管道/socket 线程回调）：
/// 带实例标识，只处理发给本文件夹实例的；setup 完成前先排队。
static APP_HANDLE: OnceLock<AppHandle> = OnceLock::new();
static PENDING_INSTANCE_MSGS: Mutex<Vec<Option<String>>> = Mutex::new(Vec::new());

fn on_instance_message(raw: &str) {
    let Ok(v) = serde_json::from_str::<serde_json::Value>(raw) else {
        return;
    };
    if v.get("key").and_then(|k| k.as_str()) != Some(instance::key().as_str()) {
        return;
    }
    let summon = v
        .get("summon")
        .and_then(|t| t.as_str())
        .map(|t| t.to_string());
    match APP_HANDLE.get() {
        Some(app) => dispatch_instance_message(app, summon),
        None => {
            if let Ok(mut q) = PENDING_INSTANCE_MSGS.lock() {
                q.push(summon);
            }
        }
    }
}

fn dispatch_instance_message(app: &AppHandle, summon: Option<String>) {
    if let Some(target) = summon {
        emit_summon(app, &target);
        return;
    }
    #[cfg(windows)]
    let prev = platform::foreground_hwnd();
    let pin_top = platform::pin_topmost();
    #[cfg(windows)]
    let guard = platform::taskbar_guard();
    // 同文件夹重复双击：给所有 pet* 同步 recall 并拉回可见且按全屏置顶开关维持层级（不抢前台焦点）
    for (label, win) in app.webview_windows() {
        if label.starts_with("pet") {
            let _ = win.emit("panel-cmd", serde_json::json!({ "cmd": "recall" }));
            set_window_topmost(&win, pin_top);
            let _ = win.set_focusable(false);
            let _ = win.show();
        }
    }
    #[cfg(windows)]
    {
        platform::restore_foreground(prev);
        for (label, win) in app.webview_windows() {
            if label.starts_with("pet") {
                if let Ok(hwnd) = win.hwnd() {
                    if pin_top {
                        platform::force_pin_topmost(hwnd.0 as isize);
                    } else {
                        platform::ensure_above_taskbar(hwnd.0 as isize, guard);
                    }
                }
            }
        }
    }
}

#[tauri::command]
fn get_env(state: State<AppState>) -> EnvInfo {
    let char_protocol_base = if cfg!(windows) {
        "http://petchar.localhost".to_string()
    } else {
        "petchar://localhost".to_string()
    };
    let shot_protocol_base = if cfg!(windows) {
        "http://petshot.localhost".to_string()
    } else {
        "petshot://localhost".to_string()
    };
    EnvInfo {
        version: app_version().to_string(),
        platform: std::env::consts::OS.to_string(),
        config: config::read(state.cfg_path()),
        char_protocol_base,
        shot_protocol_base,
        characters_dir: state.chars_dir().to_string_lossy().to_string(),
    }
}

#[tauri::command]
fn load_config(state: State<AppState>) -> String {
    config::read(state.cfg_path())
}

fn ini_bool(text: &str, key: &str, default: bool) -> bool {
    config::ini_get(text, "pet", key)
        .map(|v| !matches!(v.trim(), "0" | "false" | "False" | "off"))
        .unwrap_or(default)
}

/// 上限类数值：用户自设不钳制，只防无效值（非数字/负数回默认），0 合法。
fn ini_u64(text: &str, key: &str, default: u64) -> u64 {
    config::ini_get(text, "pet", key)
        .and_then(|v| v.trim().parse::<f64>().ok())
        .filter(|n| n.is_finite() && *n >= 0.0)
        .map(|n| n as u64)
        .unwrap_or(default)
}

fn stash_limits_from_ini(text: &str) -> (u64, u64) {
    (
        ini_u64(text, "stash_text_max", stash::TEXT_MAX_DEFAULT),
        ini_u64(text, "stash_image_max", stash::IMAGE_MAX_DEFAULT),
    )
}

#[tauri::command]
fn save_config(app: AppHandle, state: State<AppState>, text: String) -> Result<(), String> {
    let prev_pin = platform::pin_topmost();
    let _stash_guard = stash::directory_switch_lock();
    // 保存失败回传前端，不再静默吞掉（只读/杀软拦截时用户能看到提示）；
    // 先写盘完成再递增 config_gen，避免 quit 线程抢在写盘完成前 exit(0)。
    // 桌宠定时落盘（如陪伴统计/位置保存）不持有面板窗口几何字段：
    // 若 incoming text 缺失 panel_w/h/x/y，保留磁盘现有值，防止跨屏记忆的设置窗口位置被抹掉
    let mut final_text = text;
    let existing = config::read(state.cfg_path());
    // Directory changes are transactional through stash_set_dir; stale UI snapshots must not undo them.
    final_text = config::ini_set(&final_text, "pet", "stash_dir",
        &config::ini_get(&existing, "pet", "stash_dir").unwrap_or_default());
    for key in ["panel_w", "panel_h", "panel_x", "panel_y"] {
        if config::ini_get(&final_text, "pet", key).is_none() {
            if let Some(val) = config::ini_get(&existing, "pet", key) {
                final_text = config::ini_set(&final_text, "pet", key, &val);
            }
        }
    }
    config::write(state.cfg_path(), &final_text)?;
    drop(_stash_guard);
    state.config_gen.fetch_add(1, Ordering::SeqCst);
    apply_switches(&state, &final_text);

    let next_pin = platform::pin_topmost();
    #[cfg(windows)]
    if next_pin != prev_pin {
        for (label, w) in app.webview_windows() {
            if label.starts_with("pet") {
                if let Ok(hwnd) = w.hwnd() {
                    if next_pin {
                        platform::force_pin_topmost(hwnd.0 as isize);
                    } else {
                        platform::demote_from_topmost(hwnd.0 as isize);
                    }
                }
            }
        }
    }
    #[cfg(not(windows))]
    if next_pin != prev_pin {
        for (label, w) in app.webview_windows() {
            if label.starts_with("pet") {
                let _ = w.set_always_on_top(next_pin);
            }
        }
    }
    Ok(())
}

#[tauri::command]
fn request_seat(app: AppHandle, window: WebviewWindow) -> Option<serde_json::Value> {
    if window.label() != "pet" {
        return None;
    }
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
    let _ = app.emit_to("pet", "seat", payload.clone());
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
fn set_window_rect(
    window: WebviewWindow,
    state: State<AppState>,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
) -> serde_json::Value {
    let scale = apply_rect_on_window(&window, Some(&state), x, y, w, h);
    serde_json::json!({ "x": x.round() as i64, "y": y.round() as i64, "scale": scale })
}

#[tauri::command]
fn get_layout(window: WebviewWindow, state: State<AppState>) -> LayoutInfo {
    let dpr = window.scale_factor().unwrap_or(1.0);
    let div = if cfg!(windows) { 1.0 } else { dpr };
    let pos = window.outer_position().unwrap_or(PhysicalPosition::new(0, 0));
    let size = window.outer_size().unwrap_or_default();
    let monitors = collect_monitors_cached(&window, Some(&state));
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
fn set_hit_mask(state: State<AppState>, window: WebviewWindow, request: tauri::ipc::Request<'_>) {
    let mask: Option<HitMask> = match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes) => {
            let hdr_u32 = |k: &str| -> u32 {
                request
                    .headers()
                    .get(k)
                    .and_then(|v| v.to_str().ok())
                    .and_then(|s| s.trim().parse().ok())
                    .unwrap_or(0)
            };
            let w = hdr_u32("x-w");
            let h = hdr_u32("x-h");
            let n = (w as usize).saturating_mul(h as usize);
            let packed = request
                .headers()
                .get("x-packed")
                .and_then(|v| v.to_str().ok())
                .map(|s| s.trim() == "1")
                .unwrap_or(false);
            if w > 0 && h > 0 && n <= 65536 {
                if packed || (bytes.len() == (n + 7) / 8 && bytes.len() < n) {
                    let mut cells = vec![0u8; n];
                    for (i, cell) in cells.iter_mut().enumerate() {
                        if let Some(&b) = bytes.get(i >> 3) {
                            *cell = (b >> (i & 7)) & 1;
                        }
                    }
                    Some(HitMask { w, h, cells })
                } else if bytes.len() == n {
                    Some(HitMask { w, h, cells: bytes.clone() })
                } else {
                    None
                }
            } else {
                None
            }
        }
        tauri::ipc::InvokeBody::Json(val) => {
            let w = val.get("w").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
            let h = val.get("h").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
            let n = (w as usize).saturating_mul(h as usize);
            if w > 0 && h > 0 && n <= 65536 {
                let cells: Vec<u8> = val
                    .get("cells")
                    .and_then(|v| v.as_array())
                    .map(|arr| {
                        arr.iter()
                            .map(|x| if x.as_u64().unwrap_or(0) != 0 { 1 } else { 0 })
                            .collect()
                    })
                    .unwrap_or_default();
                Some(HitMask { w, h, cells })
            } else {
                None
            }
        }
    };
    if let Some(hm) = mask {
        if let Ok(mut m) = state.hit.lock() {
            m.insert(window.label().to_string(), hm);
            state.hit_dirty.store(true, Ordering::Relaxed);
        }
    }
}

#[tauri::command]
fn set_ignore_cursor(window: WebviewWindow, ignore: bool) {
    let _ = window.set_ignore_cursor_events(ignore);
}

#[tauri::command]
fn set_dragging(state: State<AppState>, window: WebviewWindow, on: bool) {
    let any_dragging = if let Ok(mut m) = state.dragging.lock() {
        m.insert(window.label().to_string(), on);
        m.values().any(|&v| v)
    } else {
        on
    };
    #[cfg(windows)]
    {
        let pet_hwnd = window.hwnd().map(|h| h.0 as isize).unwrap_or(0);
        platform::set_pet_dragging(pet_hwnd, any_dragging);
        if !any_dragging && pet_hwnd != 0 && !platform::pin_topmost() {
            platform::ensure_above_taskbar(pet_hwnd, platform::taskbar_guard());
        }
    }
    #[cfg(not(windows))]
    let _ = (&window, any_dragging);
}

#[tauri::command]
fn show_pet(_state: State<AppState>, window: WebviewWindow, show: bool) {
    if show {
        let pin_top = platform::pin_topmost();
        set_window_topmost(&window, pin_top);
        let _ = window.set_focusable(false);
        #[cfg(windows)]
        let prev = platform::foreground_hwnd();
        let _ = window.show();
        #[cfg(windows)]
        {
            platform::set_pet_visible(true);
            platform::restore_foreground(prev);
            if let Ok(hwnd) = window.hwnd() {
                if pin_top {
                    platform::force_pin_topmost(hwnd.0 as isize);
                } else {
                    platform::ensure_above_taskbar(hwnd.0 as isize, platform::taskbar_guard(),
                    );
                }
            }
        }
    } else {
        let _ = window.hide();
    }
}

/// 显示 / 隐藏所有桌宠窗口（主窗口的隐藏快捷键对多只大壮一起生效）
#[tauri::command]
fn set_pets_hidden(app: AppHandle, state: State<AppState>, hidden: bool) {
    #[cfg(windows)]
    platform::set_pet_visible(!hidden);
    #[cfg(windows)]
    let prev = if !hidden { platform::foreground_hwnd() } else { 0 };
    let pin_top = platform::pin_topmost();
    for (label, win) in app.webview_windows() {
        if !label.starts_with("pet") {
            continue;
        }
        if hidden {
            let _ = win.hide();
        } else {
            set_window_topmost(&win, pin_top);
            let _ = win.set_focusable(false);
            let _ = win.show();
        }
    }
    // 隐藏桌宠连设置面板与角色助手一并隐藏；显示时按隐藏前状态恢复
    // （隐藏前没开的不会被弹出来）。直接 hide/show 保留窗口与前端状态，
    // 不走面板的闲置销毁路径，恢复即原样。
    let mut restored_aux = false;
    if hidden {
        if let Some(panel) = app.get_webview_window("panel") {
            let was = panel.is_visible().unwrap_or(false);
            state.panel_hidden_with_pet.store(was, Ordering::SeqCst);
            if was {
                let _ = panel.hide();
            }
        }
        if let Some(cal) = app.get_webview_window("calibrator") {
            let was = cal.is_visible().unwrap_or(false);
            state.calibrator_hidden_with_pet.store(was, Ordering::SeqCst);
            if was {
                let _ = cal.hide();
            }
        }
    } else {
        if state.panel_hidden_with_pet.swap(false, Ordering::SeqCst) {
            if let Some(panel) = app.get_webview_window("panel") {
                let _ = panel.show();
                let _ = panel.set_focus();
                schedule_front_reassert(&app, "panel", false);
                restored_aux = true;
            }
        }
        if state.calibrator_hidden_with_pet.swap(false, Ordering::SeqCst) {
            if let Some(cal) = app.get_webview_window("calibrator") {
                let _ = cal.show();
                let _ = cal.set_focus();
                schedule_front_reassert(&app, "calibrator", false);
                restored_aux = true;
            }
        }
    }
    #[cfg(windows)]
    if !hidden {
        // 恢复了面板/角色助手时不再把焦点抢回外部窗口
        if !restored_aux {
            platform::restore_foreground(prev);
        }
        let guard = platform::taskbar_guard();
        for (label, win) in app.webview_windows() {
            if !label.starts_with("pet") {
                continue;
            }
            if let Ok(hwnd) = win.hwnd() {
                if pin_top {
                    platform::ensure_pin_topmost(hwnd.0 as isize);
                } else {
                    platform::ensure_above_taskbar(hwnd.0 as isize, guard);
                }
            }
        }
    }
    #[cfg(not(windows))]
    let _ = restored_aux;
}

#[tauri::command]
fn cursor_pos() -> Option<(f64, f64)> {
    platform::cursor_desktop()
}

const SOCK_BOX: f64 = 180.0; // 与 sock.js BOX 同步,命中特效大窗

static SOCK_GEN: AtomicU64 = AtomicU64::new(0);
static SOCK_BUILD_LOCK: OnceLock<tauri::async_runtime::Mutex<()>> = OnceLock::new();
static PANEL_BUILD_LOCK: OnceLock<tauri::async_runtime::Mutex<()>> = OnceLock::new();
static CALIBRATOR_BUILD_LOCK: OnceLock<tauri::async_runtime::Mutex<()>> = OnceLock::new();
static FX_BUILD_LOCK: OnceLock<tauri::async_runtime::Mutex<()>> = OnceLock::new();
static SHOT_BUILD_LOCK: OnceLock<tauri::async_runtime::Mutex<()>> = OnceLock::new();

fn encode_query_val(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{:02X}", b));
        }
    }
    out
}

/// 建窗失败重试一次：上一个同 label 窗口可能正处于异步 destroy 收尾，
/// 等 80ms 后已有窗口直接复用，否则再 build 一次。错误串保留两次原因。
fn build_window_retry(
    app: &AppHandle,
    label: &str,
    build: impl Fn() -> Result<WebviewWindow, tauri::Error>,
) -> Result<WebviewWindow, String> {
    match build() {
        Ok(w) => Ok(w),
        Err(first_err) => {
            std::thread::sleep(Duration::from_millis(80));
            if let Some(existing) = app.get_webview_window(label) {
                Ok(existing)
            } else {
                build().map_err(|e| format!("{first_err}; {e}"))
            }
        }
    }
}

fn build_hidden_sock_window(app: &AppHandle, state: &AppState) -> Result<WebviewWindow, String> {
    state.sock_ready.store(false, Ordering::SeqCst);
    let build_once = || {
        WebviewWindowBuilder::new(app, "sock", WebviewUrl::App("sock.html".into()))
            .data_directory(instance::webview_data_dir())
            .title("sock")
            .transparent(true)
            .decorations(false)
            .shadow(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .resizable(false)
            .focusable(false)
            .visible(false)
            .inner_size(SOCK_BOX, SOCK_BOX)
            .build()
    };
    let built = build_window_retry(app, "sock", build_once)?;
    let _ = built.set_ignore_cursor_events(true);
    Ok(built)
}

const SOCK_IDLE_DESTROY_SECS: u64 = 15;

fn should_destroy_idle_sock(current_gen: u64, scheduled_gen: u64, is_visible: bool) -> bool {
    current_gen == scheduled_gen && !is_visible
}

fn reset_sock_state(state: &AppState) {
    state.sock_ready.store(false, Ordering::SeqCst);
    platform::set_sock_hwnd(0);
    if let Ok(mut pending) = state.pending_sock.lock() {
        *pending = None;
    }
    if let Ok(mut pre) = state.pending_sock_preload.lock() {
        *pre = None;
    }
    if let Ok(mut owner) = state.sock_owner.lock() {
        *owner = None;
    }
}

fn destroy_sock_window(app: &AppHandle, state: &AppState, reason: &str) {
    reset_sock_state(state);
    if let Some(w) = app.get_webview_window("sock") {
        let _ = w.hide();
        let res = w.destroy();
        log_line(
            state.cfg_path(),
            &format!("[sock] destroy ({reason}): ok={}", res.is_ok()),
        );
    }
}

fn schedule_sock_destroy(app: &AppHandle, state: &AppState) -> u64 {
    let hide_gen = state.sock_hide_gen.fetch_add(1, Ordering::SeqCst) + 1;
    let h = app.clone();
    std::thread::spawn(move || {
        // 空闲热缓存 15 秒：既覆盖连续投掷复用，又能在切换动作/角色后迅速释放 WebView2 渲染进程；
        // sock_prepare 与 sock_hide 共用本回收调度，避免预热后立刻切走导致隐藏窗永久常驻
        std::thread::sleep(Duration::from_secs(SOCK_IDLE_DESTROY_SECS));
        tauri::async_runtime::block_on(async move {
            let _g = async_lock(&SOCK_BUILD_LOCK).lock().await;
            let st = h.state::<AppState>();
            if let Some(w) = h.get_webview_window("sock") {
                let visible = w.is_visible().unwrap_or(false);
                if should_destroy_idle_sock(
                    st.sock_hide_gen.load(Ordering::SeqCst),
                    hide_gen,
                    visible,
                ) {
                    destroy_sock_window(&h, &st, "idle");
                }
            }
        });
    });
    hide_gen
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct NativeSockBitmap {
    w: u32,
    h: u32,
    rgba_base64: String,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct NativeSockImpactSheet {
    key: String,
    cols: u32,
    frames: u32,
    cell_px: u32,
    image_base64: String,
}

#[tauri::command]
async fn sock_prepare(
    app: AppHandle,
    state: State<'_, AppState>,
    skin: String,
    sprite_url: Option<String>,
    sprite_urls: Option<Vec<String>>,
    scale: Option<f64>,
    perf_mode: Option<bool>,
    native_ready: Option<bool>,
    native_impact: Option<NativeSockImpactSheet>,
) -> Result<(), String> {
    let _g = async_lock(&SOCK_BUILD_LOCK).lock().await;
    // 先递增代次让旧回收计时立刻失效；建窗/预热完成后立即安排新的回收，
    // 防止用户刚预热就切走动作、未进入 sock_start/sock_hide 导致隐藏 sock 窗口永久常驻
    state.sock_hide_gen.fetch_add(1, Ordering::SeqCst);
    // Windows 原生分层窗可用且前端已就绪静态贴图时，预缓存 Canvas 2D 星爆帧表且不拉起 sock WebView2 进程
    if platform::native_sock_available() && native_ready.unwrap_or(false) {
        if let Some(ref imp) = native_impact {
            if !platform::native_sock_cache_impact(
                &imp.key,
                imp.cols,
                imp.frames,
                imp.cell_px,
                &imp.image_base64,
            ) {
                return Err("原生星爆帧表预热失败".into());
            }
        }
        if app.get_webview_window("sock").is_some() {
            schedule_sock_destroy(&app, &state);
        }
        return Ok(());
    }
    let preload = serde_json::json!({
        "skin": skin,
        "spriteUrl": sprite_url,
        "spriteUrls": sprite_urls,
        "scale": scale,
        "perfMode": perf_mode.unwrap_or(false)
    });
    let existed = app.get_webview_window("sock").is_some();
    if !existed {
        let _ = build_hidden_sock_window(&app, &state)?;
    }
    let is_ready = existed && state.sock_ready.load(Ordering::SeqCst);
    if !is_ready {
        if let Ok(mut pre) = state.pending_sock_preload.lock() {
            *pre = Some(preload.clone());
        }
    }
    let _ = app.emit_to("sock", "sock-preload", preload);
    schedule_sock_destroy(&app, &state);
    Ok(())
}

#[tauri::command]
async fn sock_start(
    app: AppHandle,
    state: State<'_, AppState>,
    window: WebviewWindow,
    x0: f64,
    y0: f64,
    tx: f64,
    ty: f64,
    scale: f64,
    skin: String,
    _sock_black: Option<bool>,
    sprite_url: Option<String>,
    sprite_urls: Option<Vec<String>>,
    fly_dur: Option<f64>,
    perf_mode: Option<bool>,
    native_sprite: Option<NativeSockBitmap>,
    native_impact: Option<NativeSockImpactSheet>,
    native_impact_key: Option<String>,
) -> Result<u64, String> {
    // 先取建窗锁，避免重叠调用之间交错写 owner / pending_sock
    let _g = async_lock(&SOCK_BUILD_LOCK).lock().await;
    // Cache misses are explicit; the same caller retries with its encoded sheet.
    if platform::native_sock_available() && native_sprite.is_some()
        && native_impact.is_none()
        && native_impact_key.as_deref().is_some_and(|key| !platform::native_sock_has_impact(key))
    {
        return Err("native-impact-cache-miss".into());
    }
    // Every accepted takeover retires the previous native flight, including WebView fallback.
    platform::native_sock_stop(None);
    // 来源仲裁（M17）：记录发起窗口与代次，后到者接管单 sock 窗口，
    // 先到者的 hide/move 带旧代次会被忽略，不误关接管者的飞袜
    let gen = SOCK_GEN.fetch_add(1, Ordering::SeqCst) + 1;
    state.sock_hide_gen.fetch_add(1, Ordering::SeqCst);
    let source = window.label().to_string();
    let perf = perf_mode.unwrap_or(false);
    let dur = fly_dur.filter(|v| v.is_finite() && *v > 0.0);
    if let Ok(mut owner) = state.sock_owner.lock() {
        *owner = Some((source.clone(), gen));
    }
    // Windows 原生分层窗直出：彻底跳过 WebView2 建窗与跨窗 IPC
    if platform::native_sock_available() {
        if let Some(ref imp) = native_impact {
            platform::native_sock_cache_impact(
                &imp.key,
                imp.cols,
                imp.frames,
                imp.cell_px,
                &imp.image_base64,
            );
        }
        if let Some(ref sp) = native_sprite {
            // 先回收遗留 WebView2 sock 窗再启动原生窗，避免 destroy_sock_window 内部 set_sock_hwnd(0)
            // 与新原生线程的 set_sock_hwnd(hwnd) 产生竞态清零
            if app.get_webview_window("sock").is_some() {
                destroy_sock_window(&app, &state, "native-takeover");
                if let Ok(mut owner) = state.sock_owner.lock() {
                    *owner = Some((source.clone(), gen));
                }
            }
            let eff_impact_key = native_impact_key
                .as_deref()
                .or_else(|| native_impact.as_ref().map(|i| i.key.as_str()));
            let mons = collect_monitors_cached(&window, Some(&state));
            let mon_scale = monitor_for_point(&mons, x0, y0)
                .map(|m| m.scale)
                .unwrap_or_else(|| if cfg!(windows) { window.scale_factor().unwrap_or(1.0) } else { 1.0 });
            let started = platform::native_sock_start(
                gen,
                x0,
                y0,
                tx,
                ty,
                scale,
                mon_scale,
                dur.unwrap_or(0.5),
                perf,
                sp.w,
                sp.h,
                &sp.rgba_base64,
                eff_impact_key,
            );
            if started {
                return Ok(gen);
            }
        }
    }
    let payload = serde_json::json!({
        "x0": x0, "y0": y0, "tx": tx, "ty": ty,
        "scale": scale, "skin": skin,
        "spriteUrl": sprite_url, "spriteUrls": sprite_urls,
        "flyDur": dur,
        "perfMode": perf,
        "source": source, "gen": gen
    });
    if let Ok(mut pre) = state.pending_sock_preload.lock() {
        *pre = None;
    }
    if let Ok(mut pending) = state.pending_sock.lock() {
        *pending = Some(payload.clone());
    }
    let existed = app.get_webview_window("sock").is_some();
    let sock = if let Some(w) = app.get_webview_window("sock") {
        w
    } else {
        build_hidden_sock_window(&app, &state)?
    };
    let mons = collect_monitors_cached(&sock, Some(&state));
    let mon_scale = monitor_for_point(&mons, x0, y0)
        .map(|m| m.scale)
        .unwrap_or_else(|| if cfg!(windows) { sock.scale_factor().unwrap_or(1.0) } else { 1.0 });
    let half = (SOCK_BOX * mon_scale) * 0.5;
    apply_rect_on_window(&sock, Some(&state), x0 - half, y0 - half, SOCK_BOX, SOCK_BOX);
    set_window_topmost(&sock, true);
    let _ = sock.set_focusable(false);
    let _ = sock.set_ignore_cursor_events(true);
    #[cfg(windows)]
    {
        if let Ok(hwnd) = sock.hwnd() {
            let h = hwnd.0 as isize;
            platform::set_sock_hwnd(h);
            let sock_c = sock.clone();
            let _ = sock.run_on_main_thread(move || {
                platform::show_window_no_activate(h, true, true);
                let _ = sock_c.set_ignore_cursor_events(true);
            });
        } else {
            let _ = sock.show();
        }
    }
    #[cfg(not(windows))]
    {
        let _ = sock.show();
    }
    let is_ready = existed && state.sock_ready.load(Ordering::SeqCst);
    let _ = app.emit_to("sock", "sock-fly", payload);
    if is_ready {
        // 窗口已就绪、emit 已投递：清 pending，防窗口异常重载时重放旧飞袜；
        // 刚建窗或页面尚未 take_pending 时保留 pending，避免丢失第二次起飞事件
        if let Ok(mut pending) = state.pending_sock.lock() {
            *pending = None;
        }
    }
    // 硬超时兜底：防止 sock.js 未回调 sock_hide 时透明窗口停在 is_visible==true 永不回收；
    // 预留 +8s 余量覆盖 FX_DUR(1.15s) 与冷建 WebView2/动图解码，避免慢机误杀
    let watchdog_secs = (fly_dur
        .filter(|v| v.is_finite() && *v > 0.0)
        .unwrap_or(0.5)
        .clamp(0.2, 30.0)
        + 8.0)
        .ceil() as u64;
    let h_wd = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(watchdog_secs));
        tauri::async_runtime::block_on(async move {
            let _g = async_lock(&SOCK_BUILD_LOCK).lock().await;
            let st = h_wd.state::<AppState>();
            let still_same_flight = st
                .sock_owner
                .lock()
                .ok()
                .and_then(|o| o.as_ref().map(|(_, g)| *g == gen))
                .unwrap_or(false);
            if still_same_flight && SOCK_GEN.load(Ordering::SeqCst) == gen {
                st.sock_hide_gen.fetch_add(1, Ordering::SeqCst);
                destroy_sock_window(&h_wd, &st, "watchdog");
            }
        });
    });
    Ok(gen)
}

#[tauri::command]
fn sock_take_pending(state: State<AppState>) -> Option<serde_json::Value> {
    state.sock_ready.store(true, Ordering::SeqCst);
    state.pending_sock.lock().ok().and_then(|mut s| s.take())
}

#[tauri::command]
fn sock_take_preload(state: State<AppState>) -> Option<serde_json::Value> {
    state.pending_sock_preload.lock().ok().and_then(|mut s| s.take())
}

#[tauri::command]
fn sock_move(
    app: AppHandle,
    state: State<AppState>,
    window: WebviewWindow,
    cx: f64,
    cy: f64,
    gen: Option<u64>,
) {
    // 仲裁：sock 窗口自身带当前代次才可移动；桌宠窗口只有 owner 可移动
    if let Ok(owner) = state.sock_owner.lock() {
        if let Some((label, cur_gen)) = owner.as_ref() {
            let is_sock = window.label() == "sock";
            if gen.map_or(false, |g| g != *cur_gen) {
                return;
            }
            if !is_sock && window.label() != label {
                return;
            }
        }
    }
    if let Some(sock) = app.get_webview_window("sock") {
        let mons = collect_monitors_cached(&sock, Some(&state));
        let mon_scale = monitor_for_point(&mons, cx, cy)
            .map(|m| m.scale)
            .unwrap_or_else(|| if cfg!(windows) { sock.scale_factor().unwrap_or(1.0) } else { 1.0 });
        let half = (SOCK_BOX * mon_scale) * 0.5;
        apply_rect_on_window(&sock, Some(&state), cx - half, cy - half, SOCK_BOX, SOCK_BOX);
    }
}

#[tauri::command]
async fn sock_hide(
    app: AppHandle,
    state: State<'_, AppState>,
    window: WebviewWindow,
    gen: Option<u64>,
    immediate: Option<bool>,
) -> Result<(), String> {
    if immediate.unwrap_or(false) {
        // 切换至无投掷动作角色等场景要求立即回收：仅当无其他桌宠占用 sock 时直接销毁
        let _g = async_lock(&SOCK_BUILD_LOCK).lock().await;
        if let Ok(mut owner) = state.sock_owner.lock() {
            if let Some((label, _)) = owner.as_ref() {
                if window.label() != "sock" && window.label() != label {
                    return Ok(());
                }
            }
            *owner = None;
        }
        platform::native_sock_stop(None);
        state.sock_hide_gen.fetch_add(1, Ordering::SeqCst);
        destroy_sock_window(&app, &state, "immediate");
        return Ok(());
    }
    // 仲裁（M17）：只有 owner 桌宠或 sock 窗口自身（代次匹配时）可隐藏；
    // 一只大壮提醒取消的 sockHide 不再关掉另一只正在飞的袜子。
    // 无 owner 记录时放行（兼容旧调用/异常残留清理）。
    if let Ok(mut owner) = state.sock_owner.lock() {
        if let Some((label, cur_gen)) = owner.clone() {
            if gen.map_or(false, |g| g != cur_gen) {
                return Ok(());
            }
            if window.label() != "sock" && window.label() != label {
                return Ok(());
            }
            *owner = None;
        }
    }
    platform::native_sock_stop(gen);
    if let Ok(mut pending) = state.pending_sock.lock() {
        *pending = None;
    }
    if let Some(sock) = app.get_webview_window("sock") {
        let _ = sock.hide();
        platform::set_sock_hwnd(0);
        schedule_sock_destroy(&app, &state);
    }
    Ok(())
}

/// stash30：截图编辑期隐藏全部活体桌宠。冻结背景图里已有抓屏那一刻的
/// 桌宠，活体再抬到编辑窗之上切拍照动作，两只错位叠加成双影（stash29
/// 实机图一）。编辑期只留冻结图里那一只，保存/钉图也只有一只；关窗
/// restore_pets_after_shot 按原可见状态恢复，截图互动关窗后才切动作。
/// 只记原本可见的 label；编辑中再截图时列表非空不覆盖（活体已隐藏，
/// 重新采集会记成空、恢复时第一批永久不回来）。
#[cfg(windows)]
fn hide_pets_for_shot(app: &AppHandle) {
    let st = app.state::<AppState>();
    let locked = st.shot_hidden_pets.lock();
    if let Ok(mut list) = locked {
        if !list.is_empty() {
            return;
        }
        for (label, pet) in app.webview_windows() {
            if label.starts_with("pet") && pet.is_visible().unwrap_or(false) {
                let _ = pet.hide();
                list.push(label);
            }
        }
    }
}

/// stash30：截图编辑结束恢复活体桌宠（close_shot/Alt+F4/销毁/建窗失败
/// 所有出口共用）。只恢复 hide_pets_for_shot 记下的，原本手动隐藏的不
/// 复活；恢复后重申层级（坐任务栏/置顶口径不变）。
#[cfg(windows)]
fn restore_pets_after_shot(app: &AppHandle) {
    let st = app.state::<AppState>();
    let labels: Vec<String> = st
        .shot_hidden_pets
        .lock()
        .map(|mut l| std::mem::take(&mut *l))
        .unwrap_or_default();
    if labels.is_empty() {
        return;
    }
    let pin_top = platform::pin_topmost();
    for label in labels {
        if let Some(pet) = app.get_webview_window(&label) {
            set_window_topmost(&pet, pin_top);
            let _ = pet.set_focusable(false);
            let _ = pet.show();
        }
    }
    platform::reassert_pet_layers();
}

/// 打开后延迟重申前台：拖拽刚结束时前台锁/异步 SetWindowPos 竞态会让面板/抽屉
/// 偶尔落到其他窗口后面（stash5 实机反馈）。120ms+450ms 两次重申，
/// 窗口已隐藏/前台是系统浮层（开始菜单等）时跳过，不破坏让位规则。
/// 延迟重申公共定时器：依次睡 delays（增量）后跑 f，f 返回 false 提前停。
fn spawn_delayed(delays: &'static [u64], mut f: impl FnMut() -> bool + Send + 'static) {
    std::thread::spawn(move || {
        for delay in delays {
            std::thread::sleep(Duration::from_millis(*delay));
            if !f() {
                break;
            }
        }
    });
}

fn schedule_front_reassert(app: &AppHandle, label: &'static str, keep_topmost: bool) {
    #[cfg(windows)]
    {
        let app = app.clone();
        spawn_delayed(&[120, 450], move || {
            let Some(w) = app.get_webview_window(label) else { return false };
            if !w.is_visible().unwrap_or(false) { return false; }
            // stash27：刚打开就最小化不得被延迟重申 SW_RESTORE 复活
            if w.is_minimized().unwrap_or(false) { return false; }
            // stash7：抽屉已关（期望状态关）时延迟重申不得复活它
            if label == "stash"
                && !app.state::<AppState>().stash_drawer_open.load(Ordering::SeqCst) {
                return false;
            }
            if platform::foreground_is_system_overlay() { return true; }
            if let Ok(hwnd) = w.hwnd() {
                let h = hwnd.0 as isize;
                if platform::foreground_hwnd() == h { return true; }
                if keep_topmost {
                    // 不带 SHOWWINDOW：只抬层级，绝不把已隐藏窗口复活（stash7 钉图后抽屉反复弹出）
                    platform::reassert_topmost_no_show(h);
                } else {
                    // stash29：panel/calibrator 延迟重申改无 SHOWWINDOW/
                    // 无 SW_RESTORE 变体，堵检查-执行竞态复活最小化窗口
                    platform::bring_window_to_front_no_show(h);
                }
            }
            true
        });
    }
    #[cfg(not(windows))]
    {
        let _ = (app, label, keep_topmost);
    }
}

#[tauri::command]
async fn open_panel(app: AppHandle, state: State<'_, AppState>, page: String) -> Result<(), String> {
    let _g = async_lock(&PANEL_BUILD_LOCK).lock().await;
    let pet = app.get_webview_window("pet");
    let primary = pet
        .as_ref()
        .and_then(|p| p.primary_monitor().ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten());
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
    let cfg_text = config::read(state.cfg_path());
    let saved_w = config::ini_get(&cfg_text, "pet", "panel_w").and_then(|s| s.parse::<f64>().ok());
    let saved_h = config::ini_get(&cfg_text, "pet", "panel_h").and_then(|s| s.parse::<f64>().ok());
    let saved_x = config::ini_get(&cfg_text, "pet", "panel_x")
        .and_then(|s| s.parse::<f64>().ok())
        .filter(|v| *v > -10000.0 && *v < 50000.0);
    let saved_y = config::ini_get(&cfg_text, "pet", "panel_y")
        .and_then(|s| s.parse::<f64>().ok())
        .filter(|v| *v > -10000.0 && *v < 50000.0);
    let has_saved_pos = saved_x.is_some() && saved_y.is_some();
    let all_mons = pet.as_ref().map(|p| collect_monitors(p)).unwrap_or_default();
    let est_w = saved_w.unwrap_or(780.0).max(680.0);
    // 默认高度加高到外观页基本一屏放下、尽量不滚动；小屏由下方工作区钳制不超屏
    let est_h = saved_h.unwrap_or(860.0).max(520.0);
    let target_mon = if has_saved_pos {
        if let (Some(sx), Some(sy)) = (saved_x, saved_y) {
            // 先按物理左上角匹配所在显示器（避免异构 DPI 场景用未知候选屏 scale 错算中心点），
            // 命中后再以该屏 scale 计算中心点复核跨屏停靠归属，最后才回退到 ±16px 边缘容差
            let origin_mon = all_mons
                .iter()
                .find(|m| sx >= m.x && sx < m.x + m.w && sy >= m.y && sy < m.y + m.h);
            if let Some(m) = origin_mon {
                let cx = sx + est_w * m.scale * 0.5;
                let cy = sy + est_h * m.scale * 0.5;
                all_mons
                    .iter()
                    .find(|cand| cx >= cand.x && cx < cand.x + cand.w && cy >= cand.y && cy < cand.y + cand.h)
                    .or(Some(m))
            } else {
                all_mons.iter().find(|m| {
                    sx >= m.x - 16.0 && sx < m.x + m.w + 16.0 && sy >= m.y - 16.0 && sy < m.y + m.h + 16.0
                })
            }
        } else {
            None
        }
    } else {
        None
    };
    let target_mon_scale = target_mon.map(|m| m.scale).unwrap_or(cs);
    let target_max_pw_log = target_mon
        .map(|m| ((m.work_w - margin * 2.0) / m.scale).max(680.0))
        .unwrap_or(max_pw_log);
    let target_max_ph_log = target_mon
        .map(|m| ((m.work_h - margin * 2.0) / m.scale).max(520.0))
        .unwrap_or(max_ph_log);
    let pw_log = est_w.min(target_max_pw_log);
    let ph_log = est_h.min(target_max_ph_log);
    let pw = pw_log * target_mon_scale;
    let ph = ph_log * target_mon_scale;

    let mut px = saved_x.unwrap_or(wx + (ww - pw) * 0.5);
    let mut py = saved_y.unwrap_or(wy + (wh - ph) * 0.5);

    if !has_saved_pos { if let Some(p) = pet.as_ref() {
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
                // 桌宠保持置顶，不与设置面板互相压盖：顶部放不下时依次尝试下方 / 右侧 / 左侧
                if y + h + margin + ph <= wy + wh - margin {
                    py = y + h + margin;
                } else if x + w + margin + pw <= wx + ww - margin {
                    px = x + w + margin;
                    py = y + h * 0.5 - ph * 0.5;
                } else if x - margin - pw >= wx + margin {
                    px = x - margin - pw;
                    py = y + h * 0.5 - ph * 0.5;
                } else {
                    py = y + h - 40.0 * cs;
                }
            }
        }
    }

    }
    // 已保存位置若仍落在任一显示器工作区内则原样保留（多屏记忆），否则钳制到桌宠所在屏
    let saved_on_screen = has_saved_pos && all_mons.iter().any(|m| {
        let ix = (px + pw).min(m.work_x + m.work_w) - px.max(m.work_x);
        let iy = (py + ph).min(m.work_y + m.work_h) - py.max(m.work_y);
        ix >= 100.0 && iy >= 40.0
    });
    if !saved_on_screen {
        let min_x = wx + margin;
        let max_x = (wx + ww - pw - margin).max(min_x);
        let min_y = wy + margin;
        let max_y = (wy + wh - ph - margin).max(min_y);
        px = px.clamp(min_x, max_x);
        py = py.clamp(min_y, max_y);
    }

    state.panel_hide_gen.fetch_add(1, Ordering::SeqCst);
    let panel = if let Some(p) = app.get_webview_window("panel") {
        p
    } else {
        let url = format!("panel.html?page={}", encode_query_val(&page));
        let build_once = || {
            WebviewWindowBuilder::new(&app, "panel", WebviewUrl::App(url.clone().into()))
                .data_directory(instance::webview_data_dir())
                .title("大壮 · 设置")
                .transparent(false)
                .decorations(true)
                .shadow(true)
                .resizable(true)
                .maximizable(true)
                .minimizable(true)
                .min_inner_size(680.0, 520.0)
                .skip_taskbar(false)
                .always_on_top(false)
                .focused(true)
                .visible(false)
                .inner_size(pw_log, ph_log)
                .build()
        };
        let built = build_window_retry(&app, "panel", build_once)
            .map_err(|e| format!("打开设置窗口失败: {e}"))?;
        let _ = built.set_ignore_cursor_events(false);
        built
    };

    let panel_c = panel.clone();
    let app_c = app.clone();
    let (done_tx, done_rx) = std::sync::mpsc::channel::<()>();
    let scheduled = app.run_on_main_thread(move || {
        let st = app_c.state::<AppState>();
        apply_rect_on_window(&panel_c, Some(&st), px, py, pw_log, ph_log);
        // 设置页面不需要始终置顶，避免挡住全屏置顶的桌宠本体
        set_window_topmost(&panel_c, false);
        let _ = panel_c.unminimize();
        let _ = panel_c.show();
        // 跨屏打开面板时 WM_DPICHANGED 可能在 show 前后改写大小/位置，再同步一次确保贴合
        apply_rect_on_window(&panel_c, Some(&st), px, py, pw_log, ph_log);
        #[cfg(windows)]
        if let Ok(hwnd) = panel_c.hwnd() {
            platform::bring_window_to_front(hwnd.0 as isize);
        }
        let _ = panel_c.set_focus();
        let _ = done_tx.send(());
    });
    if scheduled.is_ok() {
        let _ = done_rx.recv_timeout(Duration::from_secs(2));
    } else {
        apply_rect_on_window(&panel, Some(&state), px, py, pw_log, ph_log);
        set_window_topmost(&panel, false);
        let _ = panel.unminimize();
        let _ = panel.show();
        apply_rect_on_window(&panel, Some(&state), px, py, pw_log, ph_log);
        #[cfg(windows)]
        if let Ok(hwnd) = panel.hwnd() {
            platform::bring_window_to_front(hwnd.0 as isize);
        }
        let _ = panel.set_focus();
    }
    schedule_front_reassert(&app, "panel", false);
    let open_payload = serde_json::json!({ "page": page });
    let _ = app.emit_to("panel", "panel-open", open_payload.clone());
    for (label, w) in app.webview_windows() {
        if label.starts_with("pet") {
            let _ = w.emit("panel-open", open_payload.clone());
        }
    }
    Ok(())
}

#[tauri::command]
fn set_panel_title(app: AppHandle, title: String) {
    // 设置页窗口标题与当前角色名字一致；托盘与 app 名字不变
    if let Some(panel) = app.get_webview_window("panel") {
        let _ = panel.set_title(&title);
    }
}

#[tauri::command]
fn close_panel(app: AppHandle) {
    hide_panel_restore(&app);
}

#[tauri::command]
fn set_panel_prefill(state: State<AppState>, text: String) {
    if let Ok(mut g) = state.pending_remind_prefill.lock() {
        let t = text.trim().to_string();
        *g = if t.is_empty() { None } else { Some(t) };
    }
}

#[tauri::command]
fn take_panel_prefill(state: State<AppState>) -> Option<String> {
    state
        .pending_remind_prefill
        .lock()
        .ok()
        .and_then(|mut g| g.take())
}

fn try_bind_shortcut(app: &AppHandle, accel: &str, event_name: &'static str) -> bool {
    if accel.trim().is_empty() {
        return false;
    }
    let gs = app.global_shortcut();
    let handle = app.clone();
    gs.on_shortcut(accel, move |_app, _shortcut, event| {
        if event.state() == tauri_plugin_global_shortcut::ShortcutState::Pressed {
            // 只发主宠：多只大壮时不广播，避免每只都响应隐藏/截图
            if let Some(pet) = handle.get_webview_window("pet") {
                let _ = pet.emit(event_name, serde_json::json!({}));
            }
        }
    })
    .is_ok()
}

/// 隐藏/截图热键共用注册逻辑：注册前先注销旧键，空 accel 表示禁用（注销并成功），
/// 与当前键相同且已注册直接成功，失败时恢复旧键。
fn register_shortcut_slot(
    app: &AppHandle,
    slot: &Mutex<String>,
    accel: &str,
    event_name: &'static str,
) -> bool {
    let prev = slot.lock().ok().map(|g| g.clone()).unwrap_or_default();
    let gs = app.global_shortcut();
    if accel.trim().is_empty() {
        if !prev.is_empty() {
            let _ = gs.unregister(prev.as_str());
        }
        if let Ok(mut g) = slot.lock() {
            *g = String::new();
        }
        return true;
    }
    if prev == accel && gs.is_registered(accel) {
        return true;
    }
    // 只注销自己这一个快捷键：其它全局快捷键不能被连坐清掉
    if !prev.is_empty() {
        let _ = gs.unregister(prev.as_str());
    }
    if try_bind_shortcut(app, accel, event_name) {
        if let Ok(mut g) = slot.lock() {
            *g = accel.to_string();
        }
        return true;
    }
    if !prev.is_empty() && prev != accel && try_bind_shortcut(app, &prev, event_name) {
        if let Ok(mut g) = slot.lock() {
            *g = prev;
        }
    } else if let Ok(mut g) = slot.lock() {
        *g = String::new();
    }
    false
}

fn register_hotkey_impl(app: &AppHandle, state: Option<&AppState>, accel: &str) -> bool {
    match state {
        Some(st) => register_shortcut_slot(app, &st.hotkey, accel, "hotkey"),
        None => try_bind_shortcut(app, accel, "hotkey"),
    }
}

#[tauri::command]
fn register_hotkey(app: AppHandle, state: State<AppState>, accel: String) -> bool {
    register_hotkey_impl(&app, Some(&state), &accel)
}

#[tauri::command]
fn get_autostart(app: AppHandle) -> bool {
    use tauri_plugin_autostart::ManagerExt;
    app.autolaunch().is_enabled().unwrap_or(false)
}

#[tauri::command]
fn set_autostart(app: AppHandle, on: bool) -> bool {
    use tauri_plugin_autostart::ManagerExt;
    let manager = app.autolaunch();
    let res = if on { manager.enable() } else { manager.disable() };
    // 返回系统实际状态，前端能发现与预期不一致
    res.is_ok() && manager.is_enabled().unwrap_or(on) == on
}

// 在线更新地址固定内置，不再暴露给用户配置
const UPDATE_URL: &str = "https://kejiruanku.cc.cd/dazhuang/latest.json";

#[tauri::command]
async fn check_update(state: State<'_, AppState>) -> Result<Option<updater::UpdateInfo>, String> {
    let text = config::read(state.cfg_path());
    let proxy_mode = config::ini_get(&text, "pet", "proxy_mode").unwrap_or_else(|| "system".to_string());
    let proxy_url = config::ini_get(&text, "pet", "proxy_url").unwrap_or_default();
    updater::set_proxy(proxy_mode, proxy_url);
    let beta = config::ini_get(&text, "pet", "beta_update").as_deref() == Some("1");
    let custom = config::ini_get(&text, "pet", "update_url").unwrap_or_default();
    let info = tauri::async_runtime::spawn_blocking(move || {
        // 测试版更新开关（默认关闭）：打开后只检查 LOWERTOP/DeskBoy 仓库的
        // 最新发行版/预发行版，详见 updater.rs 中 BETA_REPO_API 的注释，
        // 该地址不得改到其他仓库。
        if beta {
            updater::check_beta(app_version())
        } else {
            let url = if custom.trim().is_empty() {
                UPDATE_URL
            } else {
                custom.trim()
            };
            updater::check(url, app_version())
        }
    })
    .await
    .map_err(|e| e.to_string())??;
    if let Ok(mut slot) = state.update.lock() {
        *slot = info.clone();
    }
    Ok(info)
}

#[tauri::command]
async fn proxy_fetch(
    state: State<'_, AppState>,
    url: String,
    max_bytes: Option<u64>,
    timeout_ms: Option<u64>,
) -> Result<tauri::ipc::Response, String> {
    let text = config::read(state.cfg_path());
    let proxy_mode = config::ini_get(&text, "pet", "proxy_mode").unwrap_or_else(|| "system".to_string());
    let proxy_url = config::ini_get(&text, "pet", "proxy_url").unwrap_or_default();
    updater::set_proxy(proxy_mode, proxy_url);
    let cap = max_bytes
        .unwrap_or(64 * 1024 * 1024)
        .min(256 * 1024 * 1024) as usize;
    let timeout = timeout_ms.unwrap_or(30_000).clamp(1_000, 120_000);
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        updater::proxy_fetch_bytes(&url, cap, timeout)
    })
    .await
    .map_err(|e| e.to_string())??;
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
async fn download_update(app: AppHandle, state: State<'_, AppState>) -> Result<String, String> {
    let text = config::read(state.cfg_path());
    let proxy_mode = config::ini_get(&text, "pet", "proxy_mode").unwrap_or_else(|| "system".to_string());
    let proxy_url = config::ini_get(&text, "pet", "proxy_url").unwrap_or_default();
    updater::set_proxy(proxy_mode, proxy_url);
    let info = {
        let slot = state.update.lock().map_err(|e| e.to_string())?;
        slot.clone().ok_or_else(|| "请先检查更新".to_string())?
    };
    let app_c = app.clone();
    let path = tauri::async_runtime::spawn_blocking(move || updater::download(&app_c, &info))
        .await
        .map_err(|e| e.to_string())??;
    let canon = std::fs::canonicalize(&path).unwrap_or_else(|_| path.clone());
    if let Ok(mut vp) = state.verified_installer_path.lock() {
        *vp = Some(canon.clone());
    }
    let clean = updater::strip_verbatim(&canon);
    let _ = app.emit_to("panel", "download-done", serde_json::json!({ "path": clean }));
    Ok(clean)
}

#[tauri::command]
fn install_update(app: AppHandle, state: State<AppState>, path: String) -> Result<(), String> {
    // 只接受本会话经过 download_update 校验且在下载目录内的安装包
    let dir = instance::update_temp_dir();
    let canon = std::fs::canonicalize(&path).map_err(|_| "安装包不存在".to_string())?;
    let dir_canon = std::fs::canonicalize(&dir).map_err(|_| "安装包不存在".to_string())?;
    if !canon.starts_with(&dir_canon) {
        return Err("安装包路径不在更新下载目录内，已拒绝".into());
    }
    let verified = state
        .verified_installer_path
        .lock()
        .ok()
        .and_then(|g| g.clone());
    if verified.as_ref() != Some(&canon) {
        return Err("安装包未经过本会话下载校验，已拒绝".into());
    }
    let clean = updater::strip_verbatim(&canon);
    updater::install(&app, &clean)
}

#[tauri::command]
fn list_characters(state: State<AppState>) -> Vec<characters::CharacterEntry> {
    characters::list_characters(state.chars_dir())
}

#[tauri::command]
async fn import_character_folder(
    app: AppHandle,
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<Option<characters::CharacterEntry>, String> {
    let app_c = app.clone();
    let win_c = window.clone();
    let picked = tauri::async_runtime::spawn_blocking(move || {
        let builder = app_c
            .dialog()
            .file()
            .set_title("选择角色文件夹（含 character.json 或纯图片目录）")
            .set_parent(&win_c);
        builder.blocking_pick_folder()
    })
    .await
    .map_err(|e| e.to_string())?;
    let _ = window.set_focus();
    let Some(fp) = picked else {
        return Ok(None);
    };
    let path = fp.into_path().map_err(|e| e.to_string())?;
    let chars_dir = state.chars_dir().clone();
    let entry = tauri::async_runtime::spawn_blocking(move || {
        characters::import_from_folder(&chars_dir, &path)
    })
    .await
    .map_err(|e| e.to_string())??;
    let _ = app.emit("characters-changed", serde_json::json!({ "id": entry.id }));
    Ok(Some(entry))
}

#[tauri::command]
async fn import_character_zip(
    app: AppHandle,
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<Option<characters::CharacterEntry>, String> {
    let app_c = app.clone();
    let win_c = window.clone();
    let picked = tauri::async_runtime::spawn_blocking(move || {
        let builder = app_c
            .dialog()
            .file()
            .set_title("选择角色包 (.zip / .deskboy)")
            .add_filter("角色压缩包", &["zip", "deskboy"])
            .set_parent(&win_c);
        builder.blocking_pick_file()
    })
    .await
    .map_err(|e| e.to_string())?;
    let _ = window.set_focus();
    let Some(fp) = picked else {
        return Ok(None);
    };
    let path = fp.into_path().map_err(|e| e.to_string())?;
    let chars_dir = state.chars_dir().clone();
    let entry = tauri::async_runtime::spawn_blocking(move || {
        characters::import_from_zip(&chars_dir, &path)
    })
    .await
    .map_err(|e| e.to_string())??;
    let _ = app.emit("characters-changed", serde_json::json!({ "id": entry.id }));
    Ok(Some(entry))
}

#[tauri::command]
async fn create_character(
    app: AppHandle,
    state: State<'_, AppState>,
    name: String,
) -> Result<Option<characters::CharacterEntry>, String> {
    let app_c = app.clone();
    let picked = tauri::async_runtime::spawn_blocking(move || {
        let mut builder = app_c
            .dialog()
            .file()
            .set_title("选择至少一张初始角色图片（支持多选）")
            .add_filter("图片或动图", &["png", "gif", "webp", "jpg", "jpeg"]);
        if let Some(panel) = app_c.get_webview_window("panel") {
            builder = builder.set_parent(&panel);
        }
        builder.blocking_pick_files()
    })
    .await
    .map_err(|e| e.to_string())?;
    if let Some(panel) = app.get_webview_window("panel") {
        let _ = panel.set_focus();
    }
    let Some(fps) = picked else {
        return Ok(None);
    };
    let mut paths = Vec::new();
    for fp in fps {
        let pb = fp.into_path().map_err(|e| e.to_string())?;
        characters::allow_picked_action_path(&pb);
        paths.push(pb);
    }
    let chars_dir = state.chars_dir().clone();
    let entry = tauri::async_runtime::spawn_blocking(move || {
        characters::create_blank_character(&chars_dir, &name, paths)
    })
    .await
    .map_err(|e| e.to_string())??;
    let _ = app.emit("characters-changed", serde_json::json!({ "id": entry.id }));
    Ok(Some(entry))
}

#[tauri::command]
async fn pick_action_files(
    app: AppHandle,
    multiple: bool,
) -> Result<Vec<String>, String> {
    let app_c = app.clone();
    let result = tauri::async_runtime::spawn_blocking(move || -> Result<Vec<String>, String> {
        let mut builder = app_c
            .dialog()
            .file()
            .set_title("选择动作图片或动图")
            .add_filter("图片或动图", &["png", "gif", "webp", "jpg", "jpeg"]);
        if let Some(panel) = app_c.get_webview_window("panel") {
            builder = builder.set_parent(&panel);
        }
        if multiple {
            match builder.blocking_pick_files() {
                Some(fps) => {
                    let mut out = Vec::new();
                    for fp in fps {
                        let pb = fp.into_path().map_err(|e| e.to_string())?;
                        characters::allow_picked_action_path(&pb);
                        out.push(pb.to_string_lossy().to_string());
                    }
                    Ok(out)
                }
                None => Ok(Vec::new()),
            }
        } else {
            match builder.blocking_pick_file() {
                Some(fp) => {
                    let pb = fp.into_path().map_err(|e| e.to_string())?;
                    characters::allow_picked_action_path(&pb);
                    Ok(vec![pb.to_string_lossy().to_string()])
                }
                None => Ok(Vec::new()),
            }
        }
    })
    .await
    .map_err(|e| e.to_string())??;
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
        state.chars_dir(),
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
    let entry = characters::delete_action(state.chars_dir(), &char_id, &action_id)?;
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
    let entry = characters::save_manifest(state.chars_dir(), &char_id, manifest)?;
    let _ = app.emit("characters-changed", serde_json::json!({ "id": char_id }));
    Ok(entry)
}

#[tauri::command]
async fn save_character_asset(
    app: AppHandle,
    state: State<'_, AppState>,
    request: tauri::ipc::Request<'_>,
) -> Result<characters::CharacterEntry, String> {
    let (char_id, rel_path, emit_event, bytes) = match request.body() {
        tauri::ipc::InvokeBody::Raw(raw) => {
            let hdr_str = |k: &str| -> String {
                request
                    .headers()
                    .get(k)
                    .and_then(|v| v.to_str().ok())
                    .map(|s| decode_percent(s.trim()))
                    .unwrap_or_default()
            };
            let emit_ev = request
                .headers()
                .get("x-emit-event")
                .and_then(|v| v.to_str().ok())
                .map(|s| !matches!(s.trim(), "0" | "false"))
                .unwrap_or(true);
            (hdr_str("x-char-id"), hdr_str("x-rel-path"), emit_ev, raw.clone())
        }
        tauri::ipc::InvokeBody::Json(val) => {
            let cid = val.get("charId").or_else(|| val.get("char_id")).and_then(|v| v.as_str()).unwrap_or("").to_string();
            let rel = val.get("relPath").or_else(|| val.get("rel_path")).and_then(|v| v.as_str()).unwrap_or("").to_string();
            let emit_ev = val.get("emitEvent").or_else(|| val.get("emit_event")).and_then(|v| v.as_bool()).unwrap_or(true);
            let b: Vec<u8> = val
                .get("bytes")
                .and_then(|v| v.as_array())
                .map(|arr| arr.iter().map(|x| x.as_u64().unwrap_or(0) as u8).collect())
                .unwrap_or_default();
            (cid, rel, emit_ev, b)
        }
    };
    if char_id.is_empty() || rel_path.is_empty() {
        return Err("缺少角色或资源路径参数".into());
    }
    let dir = state.chars_dir().clone();
    let cid = char_id.clone();
    let entry = tauri::async_runtime::spawn_blocking(move || {
        characters::save_asset_bytes(&dir, &cid, &rel_path, &bytes)
    })
    .await
    .map_err(|e| e.to_string())??;
    if emit_event {
        let _ = app.emit("characters-changed", serde_json::json!({ "id": char_id }));
    }
    Ok(entry)
}

#[tauri::command]
async fn delete_character_asset(
    app: AppHandle,
    state: State<'_, AppState>,
    char_id: String,
    rel_path: String,
    emit_event: Option<bool>,
) -> Result<characters::CharacterEntry, String> {
    let dir = state.chars_dir().clone();
    let cid = char_id.clone();
    let entry = tauri::async_runtime::spawn_blocking(move || {
        characters::delete_asset(&dir, &cid, &rel_path)
    })
    .await
    .map_err(|e| e.to_string())??;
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
    let entry = characters::rename_character(state.chars_dir(), &char_id, &name)?;
    let _ = app.emit("characters-changed", serde_json::json!({ "id": char_id }));
    Ok(entry)
}

#[tauri::command]
fn delete_character(app: AppHandle, state: State<AppState>, char_id: String) -> Result<(), String> {
    characters::delete_character(state.chars_dir(), &char_id)?;
    let _ = app.emit("characters-changed", serde_json::json!({ "deleted": char_id }));
    Ok(())
}

#[tauri::command]
fn reset_builtin_character(app: AppHandle, state: State<AppState>) -> Result<(), String> {
    characters::reset_builtin_character(state.chars_dir())?;
    let _ = app.emit("characters-changed", serde_json::json!({ "reset": "dazhuang" }));
    Ok(())
}

#[tauri::command]
fn open_characters_dir(state: State<AppState>) -> Result<(), String> {
    characters::open_dir_in_os(state.chars_dir())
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
    read_export_dir(state.cfg_path())
}

#[tauri::command]
fn set_export_dir(state: State<AppState>, dir: String) -> Result<String, String> {
    write_export_dir(state.cfg_path(), &dir)
}

#[tauri::command]
async fn pick_export_dir(app: AppHandle, state: State<'_, AppState>) -> Result<Option<String>, String> {
    let cur = read_export_dir(state.cfg_path());
    let app_c = app.clone();
    let picked = tauri::async_runtime::spawn_blocking(move || {
        let mut builder = app_c
            .dialog()
            .file()
            .set_title("选择角色助手默认导出文件夹");
        if !cur.is_empty() {
            builder = builder.set_directory(PathBuf::from(&cur));
        }
        if let Some(win) = app_c
            .get_webview_window("calibrator")
            .or_else(|| app_c.get_webview_window("panel"))
        {
            builder = builder.set_parent(&win);
        }
        builder.blocking_pick_folder()
    })
    .await
    .map_err(|e| e.to_string())?;
    if let Some(win) = app
        .get_webview_window("calibrator")
        .or_else(|| app.get_webview_window("panel"))
    {
        let _ = win.set_focus();
    }
    let Some(fp) = picked else {
        return Ok(None);
    };
    let path = fp.into_path().map_err(|e| e.to_string())?;
    let path_str = path.to_string_lossy().to_string();
    write_export_dir(state.cfg_path(), &path_str)?;
    Ok(Some(path_str))
}

#[tauri::command]
async fn save_export_file(
    app: AppHandle,
    state: State<'_, AppState>,
    request: tauri::ipc::Request<'_>,
) -> Result<Option<String>, String> {
    let (default_name, filter_name, filter_exts, bytes) = match request.body() {
        tauri::ipc::InvokeBody::Raw(raw) => {
            let hdr_str = |k: &str| -> String {
                request
                    .headers()
                    .get(k)
                    .and_then(|v| v.to_str().ok())
                    .map(|s| decode_percent(s.trim()))
                    .unwrap_or_default()
            };
            let exts: Vec<String> = hdr_str("x-filter-exts")
                .split(',')
                .map(|s| s.trim().trim_start_matches('.').to_string())
                .filter(|s| !s.is_empty())
                .collect();
            (
                hdr_str("x-default-name"),
                hdr_str("x-filter-name"),
                exts,
                raw.clone(),
            )
        }
        tauri::ipc::InvokeBody::Json(val) => {
            let dname = val
                .get("defaultName")
                .or_else(|| val.get("default_name"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let fname = val
                .get("filterName")
                .or_else(|| val.get("filter_name"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let exts = val
                .get("filterExts")
                .or_else(|| val.get("filter_exts"))
                .and_then(|v| v.as_array())
                .map(|a| {
                    a.iter()
                        .filter_map(|x| x.as_str().map(|s| s.trim().to_string()))
                        .filter(|s| !s.is_empty())
                        .collect()
                })
                .unwrap_or_default();
            let b: Vec<u8> = val
                .get("bytes")
                .and_then(|v| v.as_array())
                .map(|arr| arr.iter().map(|x| x.as_u64().unwrap_or(0) as u8).collect())
                .unwrap_or_default();
            (dname, fname, exts, b)
        }
    };
    let cur_dir = read_export_dir(state.cfg_path());
    let app_c = app.clone();
    let dname_c = default_name.trim().to_string();
    let fname_c = filter_name.clone();
    let exts_c = filter_exts.clone();
    let picked = tauri::async_runtime::spawn_blocking(move || {
        let mut builder = app_c
            .dialog()
            .file()
            .set_title("选择导出保存位置")
            .set_file_name(&dname_c);
        if !cur_dir.is_empty() {
            builder = builder.set_directory(PathBuf::from(&cur_dir));
        }
        let ext_refs: Vec<&str> = exts_c.iter().map(|s| s.as_str()).collect();
        if !ext_refs.is_empty() {
            builder = builder.add_filter(&fname_c, &ext_refs);
        }
        if let Some(win) = app_c
            .get_webview_window("calibrator")
            .or_else(|| app_c.get_webview_window("panel"))
        {
            builder = builder.set_parent(&win);
        }
        builder.blocking_save_file()
    })
    .await
    .map_err(|e| e.to_string())?;
    if let Some(win) = app
        .get_webview_window("calibrator")
        .or_else(|| app.get_webview_window("panel"))
    {
        let _ = win.set_focus();
    }
    let Some(fp) = picked else {
        return Ok(None);
    };
    let mut path = fp.into_path().map_err(|e| e.to_string())?;
    if path.extension().is_none() {
        if let Some(first_ext) = filter_exts.first().filter(|s| !s.is_empty()) {
            path.set_extension(first_ext);
        }
    }
    let path_ret = path.to_string_lossy().to_string();
    tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let tmp = path.with_extension(format!(
            "{}.{}.tmp",
            path.extension().and_then(|e| e.to_str()).unwrap_or("dat"),
            std::process::id()
        ));
        std::fs::write(&tmp, &bytes).map_err(|e| e.to_string())?;
        if std::fs::rename(&tmp, &path).is_err() {
            std::fs::write(&path, &bytes).map_err(|e| e.to_string())?;
            let _ = std::fs::remove_file(&tmp);
        }
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())??;
    Ok(Some(path_ret))
}

#[tauri::command]
async fn open_calibrator(app: AppHandle, state: State<'_, AppState>, char_id: Option<String>) -> Result<(), String> {
    state.calibrator_close_gen.fetch_add(1, Ordering::SeqCst);
    state.calibrator_closing.store(false, Ordering::SeqCst);
    let _g = async_lock(&CALIBRATOR_BUILD_LOCK).lock().await;
    if let Some(win) = app.get_webview_window("calibrator") {
        let _ = win.show();
        let _ = win.unminimize();
        #[cfg(windows)]
        if let Ok(hwnd) = win.hwnd() {
            platform::bring_window_to_front(hwnd.0 as isize);
        }
        let _ = win.set_focus();
        schedule_front_reassert(&app, "calibrator", false);
        let _ = app.emit_to("calibrator", "calibrator-open", serde_json::json!({ "charId": char_id }));
        return Ok(());
    }
    let url = match char_id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(id) => format!("calibrator.html?char={}", encode_query_val(id)),
        None => "calibrator.html".to_string(),
    };
    let build_once = || {
        WebviewWindowBuilder::new(&app, "calibrator", WebviewUrl::App(url.clone().into()))
            .data_directory(instance::webview_data_dir())
            // Windows 上 Tauri 默认接管 WebView2 拖放生成 DragDropEvent，
            // 会拦截前端 HTML5 拖放（动作列表拖拽排序、画布拖入文件均显示禁止光标）；
            // 角色助手只用 HTML5 拖放，不用 Tauri 拖放事件，必须关掉默认处理器。
            .disable_drag_drop_handler()
            .title("DeskBoy · 角色助手")
            .transparent(false)
            .decorations(true)
            .shadow(true)
            .resizable(true)
            .skip_taskbar(false)
            .always_on_top(false)
            .focused(true)
            .visible(true)
            .inner_size(1240.0, 780.0)
            .build()
    };
    let win = build_window_retry(&app, "calibrator", build_once)
        .map_err(|e| format!("打开角色助手失败: {e}"))?;
    #[cfg(windows)]
    if let Ok(hwnd) = win.hwnd() {
        platform::bring_window_to_front(hwnd.0 as isize);
    }
    let _ = win.set_focus();
    schedule_front_reassert(&app, "calibrator", false);
    let _ = app.emit_to("calibrator", "calibrator-open", serde_json::json!({ "charId": char_id }));
    Ok(())
}

#[tauri::command]
fn destroy_calibrator(app: AppHandle, state: State<AppState>, gen: Option<u64>) {
    let cur = state.calibrator_close_gen.load(Ordering::SeqCst);
    if let Some(g) = gen {
        if g != cur {
            return;
        }
    }
    state.calibrator_close_gen.fetch_add(1, Ordering::SeqCst);
    state.calibrator_closing.store(false, Ordering::SeqCst);
    if let Some(win) = app.get_webview_window("calibrator") {
        let _ = win.destroy();
    }
}

// ---------- 特效覆盖层（圆环菜单 / 召唤动画） ----------
const FX_IDLE_DESTROY_SECS: u64 = 4;
const FX_WATCHDOG_SECS: u64 = 90;
const FX_RING_WATCHDOG_SECS: u64 = 180;
const FX_RING_POLL_SECS: u64 = 15;
const FX_RING_HARD_CAP_SECS: u64 = 600;

fn reset_fx_state(state: &AppState) {
    platform::set_fx_hwnd(0);
    if let Ok(mut pending) = state.pending_fx.lock() {
        pending.clear();
    }
    state.fx_last_active_ms.store(0, Ordering::SeqCst);
    state.fx_ring_active.store(false, Ordering::SeqCst);
    state.fx_feed_active.store(false, Ordering::SeqCst);
}

fn should_keep_fx_alive(
    ring_active: bool,
    button_down: bool,
    last_active_ms: u64,
    now_ms: u64,
) -> Option<u64> {
    let elapsed_ms = now_ms.saturating_sub(last_active_ms);
    let limit_secs = if ring_active {
        FX_RING_WATCHDOG_SECS
    } else {
        FX_WATCHDOG_SECS
    };
    if last_active_ms > 0 && elapsed_ms < limit_secs * 1000 {
        let remain_ms = limit_secs * 1000 - elapsed_ms;
        return Some(((remain_ms + 999) / 1000).max(1));
    }
    // 圆环菜单打开期间用户可能一直按着不松手/不移动：仍在按住且未达硬上限时延后复查，避免误关
    if ring_active && button_down && elapsed_ms < FX_RING_HARD_CAP_SECS * 1000 {
        return Some(FX_RING_POLL_SECS);
    }
    None
}

fn schedule_fx_idle_destroy(app: &AppHandle, state: &AppState) -> u64 {
    let hide_gen = state.fx_hide_gen.fetch_add(1, Ordering::SeqCst) + 1;
    let h = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(FX_IDLE_DESTROY_SECS));
        if EXITING.load(Ordering::SeqCst) {
            return;
        }
        tauri::async_runtime::block_on(async move {
            let _g = async_lock(&FX_BUILD_LOCK).lock().await;
            let st = h.state::<AppState>();
            if st.fx_hide_gen.load(Ordering::SeqCst) == hide_gen {
                if let Some(w) = h.get_webview_window("fx") {
                    if !w.is_visible().unwrap_or(false) {
                        reset_fx_state(&st);
                        let _ = w.destroy();
                    }
                }
            }
        });
    });
    hide_gen
}

fn spawn_fx_watchdog(app: &AppHandle, active_gen: u64) {
    let h = app.clone();
    std::thread::spawn(move || {
        let mut wait_secs = FX_WATCHDOG_SECS;
        loop {
            std::thread::sleep(Duration::from_secs(wait_secs));
            if EXITING.load(Ordering::SeqCst) {
                return;
            }
            let (gen_ok, keep_secs) = {
                let st = h.state::<AppState>();
                if st.fx_hide_gen.load(Ordering::SeqCst) != active_gen {
                    (false, None)
                } else {
                    (
                        true,
                        should_keep_fx_alive(
                            st.fx_ring_active.load(Ordering::SeqCst)
                                || st.fx_feed_active.load(Ordering::SeqCst),
                            platform::lbutton_down(),
                            st.fx_last_active_ms.load(Ordering::SeqCst),
                            epoch_ms(),
                        ),
                    )
                }
            };
            if !gen_ok {
                return;
            }
            if let Some(next_wait) = keep_secs {
                wait_secs = next_wait;
                continue;
            }
            let retry_wait = tauri::async_runtime::block_on(async {
                let _g = async_lock(&FX_BUILD_LOCK).lock().await;
                let st = h.state::<AppState>();
                if st.fx_hide_gen.load(Ordering::SeqCst) != active_gen {
                    return None;
                }
                if let Some(next_wait) = should_keep_fx_alive(
                    st.fx_ring_active.load(Ordering::SeqCst)
                        || st.fx_feed_active.load(Ordering::SeqCst),
                    platform::lbutton_down(),
                    st.fx_last_active_ms.load(Ordering::SeqCst),
                    epoch_ms(),
                ) {
                    return Some(next_wait);
                }
                st.fx_hide_gen.fetch_add(1, Ordering::SeqCst);
                reset_fx_state(&st);
                if let Some(w) = h.get_webview_window("fx") {
                    let _ = w.hide();
                    let res = w.destroy();
                    log_line(
                        st.cfg_path(),
                        &format!("[fx] destroy (watchdog): ok={}", res.is_ok()),
                    );
                }
                None
            });
            match retry_wait {
                Some(next_wait) => {
                    wait_secs = next_wait;
                }
                None => return,
            }
        }
    });
}

#[tauri::command]
async fn fx_show(app: AppHandle, state: State<'_, AppState>) -> Result<serde_json::Value, String> {
    let active_gen = state.fx_hide_gen.fetch_add(1, Ordering::SeqCst) + 1;
    let _g = async_lock(&FX_BUILD_LOCK).lock().await;
    let win = if let Some(w) = app.get_webview_window("fx") {
        w
    } else {
        let build_once = || {
            WebviewWindowBuilder::new(&app, "fx", WebviewUrl::App("fx.html".into()))
                .data_directory(instance::webview_data_dir())
                .title("大壮 · 特效")
                .transparent(true)
                .decorations(false)
                .shadow(false)
                .always_on_top(true)
                .skip_taskbar(true)
                .resizable(false)
                .focusable(false)
                .visible(false)
                .inner_size(200.0, 200.0)
                .build()
        };
        let built = build_window_retry(&app, "fx", build_once)?;
        let _ = built.set_ignore_cursor_events(true);
        built
    };
    let Some((x, y, w, h)) = platform::virtual_screen() else {
        if state.fx_hide_gen.load(Ordering::SeqCst) == active_gen {
            reset_fx_state(&state);
            schedule_fx_idle_destroy(&app, &state);
        }
        return Err("取不到屏幕范围".to_string());
    };
    #[cfg(windows)]
    if let Ok(hwnd) = win.hwnd() {
        platform::set_hwnd_rect(hwnd.0 as isize, x, y, w, h, true);
    } else {
        let _ = win.set_position(PhysicalPosition::new(x, y));
        let _ = win.set_size(tauri::PhysicalSize::new(w.max(1) as u32, h.max(1) as u32));
    }
    #[cfg(not(windows))]
    {
        let _ = win.set_position(LogicalPosition::new(x as f64, y as f64));
        let _ = win.set_size(LogicalSize::new(w.max(1) as f64, h.max(1) as f64));
    }
    set_window_topmost(&win, true);
    let _ = win.set_focusable(false);
    if let Err(e) = win.show() {
        if state.fx_hide_gen.load(Ordering::SeqCst) == active_gen {
            reset_fx_state(&state);
            schedule_fx_idle_destroy(&app, &state);
        }
        return Err(e.to_string());
    }
    // 显示之后再设一次穿透：覆盖层必须完全不接收鼠标，否则松手事件会被它吃掉
    let _ = win.set_ignore_cursor_events(true);
    #[cfg(windows)]
    if let Ok(hwnd) = win.hwnd() {
        let h = hwnd.0 as isize;
        platform::set_fx_hwnd(h);
        platform::bring_topmost_no_activate(h);
    }
    if state.fx_hide_gen.load(Ordering::SeqCst) == active_gen {
        state.fx_last_active_ms.store(epoch_ms(), Ordering::SeqCst);
        spawn_fx_watchdog(&app, active_gen);
    }
    Ok(serde_json::json!({ "x": x, "y": y, "w": w, "h": h }))
}

/// fx 覆盖层穿透开关：喂食光标在食物上/拖拽中临时接管鼠标，
/// 防止拖拽食物时下层窗口选中文字；其余时间保持穿透不挡桌面。
#[tauri::command]
fn fx_set_ignore(app: AppHandle, ignore: bool) {
    if let Some(win) = app.get_webview_window("fx") {
        let _ = win.set_ignore_cursor_events(ignore);
    }
}

#[tauri::command]
fn fx_hide(app: AppHandle, state: State<AppState>) {
    // 分层共存（圆环/特效/喂食全屏层）：还有其他层场景时不藏窗（含活跃层与待消费队列），
    // 否则 pending_fx 被 fx_take_pending 清空后，关圆环会把进行中的喂食食物一起藏掉（feed2）
    if state.fx_ring_active.load(Ordering::SeqCst) || state.fx_feed_active.load(Ordering::SeqCst) {
        return;
    }
    if let Ok(pending) = state.pending_fx.lock() {
        if !pending.is_empty() {
            return;
        }
    }
    reset_fx_state(&state);
    if let Some(win) = app.get_webview_window("fx") {
        let _ = win.hide();
        schedule_fx_idle_destroy(&app, &state);
    }
}

/// 鼠标左键当前是否按住（圆环菜单打开期间用它判断松手，不依赖 pointerup 是否送达）
#[tauri::command]
fn lbutton_down() -> bool {
    platform::lbutton_down()
}

#[tauri::command]
fn fx_send(app: AppHandle, state: State<AppState>, payload: serde_json::Value) {
    let typ = payload.get("type").and_then(|v| v.as_str()).unwrap_or("");
    let layer = payload.get("layer").and_then(|v| v.as_str()).unwrap_or("");
    if typ == "ring" {
        state.fx_ring_active.store(true, Ordering::SeqCst);
        state.fx_last_active_ms.store(epoch_ms(), Ordering::SeqCst);
    } else if typ == "feed" {
        state.fx_feed_active.store(true, Ordering::SeqCst);
        state.fx_last_active_ms.store(epoch_ms(), Ordering::SeqCst);
    } else if typ == "clear" {
        if layer == "ring" || layer.is_empty() {
            state.fx_ring_active.store(false, Ordering::SeqCst);
        }
        if layer == "feed" || layer.is_empty() {
            state.fx_feed_active.store(false, Ordering::SeqCst);
        }
    } else {
        state.fx_last_active_ms.store(epoch_ms(), Ordering::SeqCst);
    }
    if let Ok(mut q) = state.pending_fx.lock() {
        if typ == "clear" {
            if layer == "ring" || layer == "feed" {
                q.retain(|p| p.get("type").and_then(|v| v.as_str()) != Some(layer));
            } else if layer == "fx" {
                q.retain(|p| matches!(p.get("type").and_then(|v| v.as_str()), Some("ring") | Some("feed")));
            } else {
                q.clear();
            }
        } else {
            // 同层只留最新一条，异层互不覆盖
            let layer_of = |t: &str| match t { "ring" => "ring", "feed" => "feed", _ => "fx" };
            let mine = layer_of(typ);
            q.retain(|p| layer_of(p.get("type").and_then(|v| v.as_str()).unwrap_or("")) != mine);
            q.push(payload.clone());
        }
    }
    let _ = app.emit_to("fx", "fx-cmd", payload);
}

#[tauri::command]
fn fx_take_pending(state: State<AppState>) -> Vec<serde_json::Value> {
    state
        .pending_fx
        .lock()
        .map(|mut q| std::mem::take(&mut *q))
        .unwrap_or_default()
}

// ---------- 截图 ----------
fn reset_shot_state(state: &AppState) {
    platform::set_shot_hwnd(0);
    if let Ok(mut s) = state.shot.lock() {
        *s = None;
    }
}

#[tauri::command]
async fn start_shot(app: AppHandle, state: State<'_, AppState>) -> Result<bool, String> {
    if !state.shot_enabled.load(Ordering::Relaxed) {
        return Ok(false);
    }
    #[cfg(windows)]
    {
        let _g = async_lock(&SHOT_BUILD_LOCK).lock().await;
        state.shot_hide_gen.fetch_add(1, Ordering::SeqCst);
        if let Some(old) = app.get_webview_window("shot") {
            let was_vis = old.is_visible().unwrap_or(false);
            platform::set_shot_hwnd(0);
            let _ = old.hide();
            if was_vis {
                std::thread::sleep(Duration::from_millis(30));
            }
        }
        let Some(shot) = tauri::async_runtime::spawn_blocking(platform::capture_screen)
            .await
            .ok()
            .flatten()
        else {
            // stash18: 编辑中再按快捷键且抓屏失败，旧编辑窗已被隐藏，
            // 必须复位+发 end，否则 editing 卡死（永久穿透/动作卡拍照）
            if platform::shot_editing() {
                end_shot_session(&app, "capture-fail", false);
            }
            return Ok(false);
        };
        let (mon_x, mon_y, mon_w, mon_h) =
            platform::cursor_monitor_rect().unwrap_or((shot.x, shot.y, shot.w, shot.h));
        let seq = state.shot_seq.fetch_add(1, Ordering::SeqCst) + 1;
        if let Ok(mut s) = state.shot.lock() {
            *s = Some(ShotData {
                seq,
                bmp: Arc::new(shot.bmp),
                w: shot.w,
                h: shot.h,
                x: shot.x,
                y: shot.y,
                mon_x,
                mon_y,
                mon_w,
                mon_h,
            });
        }
        // stash17 瞬间切换：抓屏一完成立刻通知桌宠切拍照动作（截图内容已
        // 抓定，不污染），不等编辑窗现建 WebView+show（那段 100-600ms 全
        // 压在切换之前，是「按了不瞬间切」的主因）。编辑标志同步置位：
        // spawn_follow 跳过吸附/全屏判定，命中轮询让桌宠编辑期全穿透。
        platform::set_shot_editing(true);
        // stash30：抓屏已定格（含桌宠），编辑窗 show 前隐藏活体桌宠，
        // 编辑期只见冻结图里那一只，不再双影；关窗恢复+切拍照动作。
        hide_pets_for_shot(&app);
        let _ = app.emit_to("pet", "shot-react", serde_json::json!({ "phase": "start" }));
        let win = if let Some(w) = app.get_webview_window("shot") {
            w
        } else {
            let build_once = || {
                WebviewWindowBuilder::new(&app, "shot", WebviewUrl::App("shot.html".into()))
                    .data_directory(instance::webview_data_dir())
                    .title("大壮 · 截图")
                    .transparent(false)
                    .decorations(false)
                    .shadow(false)
                    .always_on_top(true)
                    .skip_taskbar(true)
                    .resizable(true)
                    .focused(true)
                    .visible(false)
                    .inner_size(800.0, 600.0)
                    .build()
            };
            let built = build_window_retry(&app, "shot", build_once);
            let Ok(w) = built else {
                end_shot_session(&app, "build-fail", false);
                return Ok(false);
            };
            w
        };
        // 直接使用抓屏时对应的完整虚拟屏幕物理矩形，避免显示器插拔竞态或跨屏窗口与位图错位
        let (x, y, w, h) = (shot.x, shot.y, shot.w, shot.h);
        let win_c = win.clone();
        let (done_tx, done_rx) = std::sync::mpsc::channel::<()>();
        let scheduled = app.run_on_main_thread(move || {
            if let Ok(hwnd) = win_c.hwnd() {
                let h_win = hwnd.0 as isize;
                platform::apply_shot_rect(h_win, x, y, w, h);
                set_window_topmost(&win_c, true);
                let _ = win_c.show();
                let _ = win_c.set_focus();
                // 跨异构 DPI / 负坐标副屏显示后 Windows 可能触发 WM_DPICHANGED 缩回单屏，再校验重设一次
                platform::apply_shot_rect(h_win, x, y, w, h);
                platform::set_shot_hwnd(h_win);
                platform::bring_topmost_no_activate(h_win);
                // stash30：活体桌宠编辑期已隐藏，不再抬到编辑窗之上。
            } else {
                let _ = win_c.set_position(PhysicalPosition::new(x, y));
                let _ = win_c.set_size(tauri::PhysicalSize::new(w.max(1) as u32, h.max(1) as u32));
                set_window_topmost(&win_c, true);
                let _ = win_c.show();
                let _ = win_c.set_focus();
            }
            let _ = done_tx.send(());
        });
        if scheduled.is_ok() {
            let _ = done_rx.recv_timeout(Duration::from_secs(2));
        } else {
            if let Ok(hwnd) = win.hwnd() {
                platform::apply_shot_rect(hwnd.0 as isize, x, y, w, h);
            }
            set_window_topmost(&win, true);
            let _ = win.show();
            let _ = win.set_focus();
            if let Ok(hwnd) = win.hwnd() {
                let h_win = hwnd.0 as isize;
                platform::apply_shot_rect(h_win, x, y, w, h);
                platform::set_shot_hwnd(h_win);
                platform::bring_topmost_no_activate(h_win);
            }
        }
        // 延迟兜底：部分显卡驱动/Win11 多屏在首帧绘制后再派发一次 WM_DPICHANGED
        let app_retry = app.clone();
        let shot_seq = seq;
        std::thread::spawn(move || {
            for delay_ms in [60u64, 160u64] {
                std::thread::sleep(Duration::from_millis(delay_ms));
                let active = app_retry
                    .state::<AppState>()
                    .shot
                    .lock()
                    .ok()
                    .and_then(|s| s.as_ref().map(|d| d.seq == shot_seq))
                    .unwrap_or(false);
                if !active {
                    break;
                }
                let app_mt = app_retry.clone();
                let _ = app_retry.run_on_main_thread(move || {
                    if let Some(w_shot) = app_mt.get_webview_window("shot") {
                        if w_shot.is_visible().unwrap_or(false) {
                            if let Ok(hwnd) = w_shot.hwnd() {
                                platform::apply_shot_rect(hwnd.0 as isize, x, y, w, h);
                                }
                        }
                    }
                });
            }
        });
        let _ = app.emit_to("shot", "shot-open", serde_json::json!({}));
        // stash30：编辑窗已 show，活体桌宠保持隐藏（冻结图单只）。
        Ok(true)
    }
    #[cfg(not(windows))]
    {
        let _ = (app, state);
        Ok(false)
    }
}

#[tauri::command]
fn take_shot_data(window: WebviewWindow, state: State<AppState>) -> Option<serde_json::Value> {
    let monitors: Vec<serde_json::Value> = collect_monitors_cached(&window, Some(&state))
        .into_iter()
        .map(|m| serde_json::json!({
            "x": m.x, "y": m.y, "w": m.w, "h": m.h,
            "work_x": m.work_x, "work_y": m.work_y, "work_w": m.work_w, "work_h": m.work_h
        }))
        .collect();
    state.shot.lock().ok().and_then(|s| {
        s.as_ref().map(|d| {
            serde_json::json!({
                "seq": d.seq, "w": d.w, "h": d.h, "x": d.x, "y": d.y,
                "monX": d.mon_x, "monY": d.mon_y, "monW": d.mon_w, "monH": d.mon_h,
                "monitors": monitors
            })
        })
    })
}

#[tauri::command]
fn release_shot_raw(state: State<AppState>) {
    if let Ok(mut s) = state.shot.lock() {
        if let Some(ref mut d) = *s {
            d.bmp = Arc::new(Vec::new());
        }
    }
}

/// 截图编辑会话结束清理唯一入口（close_shot/Alt+F4/Destroyed/抓屏与
/// 建窗失败共用）：清数据、复位 editing 与登记、先藏编辑窗再恢复活体
/// 桌宠（防双影）、原本开着才发 end 切拍照动作。
fn end_shot_session(app: &AppHandle, reason: &str, hide_win: bool) {
    let st = app.state::<AppState>();
    let was_open = st
        .shot
        .lock()
        .map(|mut s| s.take().is_some())
        .unwrap_or(false);
    platform::set_shot_editing(false);
    platform::set_shot_hwnd(0);
    if hide_win {
        if let Some(win) = app.get_webview_window("shot") {
            let _ = win.hide();
        }
    }
    #[cfg(windows)]
    restore_pets_after_shot(app);
    if was_open {
        let _ = app.emit_to(
            "pet",
            "shot-react",
            serde_json::json!({ "phase": "end", "reason": reason }),
        );
    }
}

#[tauri::command]
fn close_shot(app: AppHandle, state: State<AppState>, seq: Option<u64>) {
    // stash18: 旧会话的延迟 closeTimer 带 seq 时只关匹配的会话
    if let Some(want) = seq {
        let cur = state.shot.lock().ok()
            .and_then(|s| s.as_ref().map(|d| d.seq));
        if cur != Some(want) {
            return;
        }
    }
    end_shot_session(&app, "close", true);
    reset_shot_state(&state);
    if let Some(_win) = app.get_webview_window("shot") {
        let gen = state.shot_hide_gen.fetch_add(1, Ordering::SeqCst) + 1;
        let h = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(50));
            tauri::async_runtime::block_on(async move {
                let _g = async_lock(&SHOT_BUILD_LOCK).lock().await;
                let st = h.state::<AppState>();
                if st.shot_hide_gen.load(Ordering::SeqCst) != gen {
                    return;
                }
                if let Some(w) = h.get_webview_window("shot") {
                    if !w.is_visible().unwrap_or(false) {
                        reset_shot_state(&st);
                        let _ = w.destroy();
                    }
                }
            });
        });
    }
}


// ---------- 截图钉图（图钉）：选区原位置置顶小窗，可拖动/滚轮缩放/双击或右键关闭 ----------
// 建窗命令必须 async（同步命令主线程 build 死锁，stash1 教训）；不抢焦点；
// 图片 PNG 只存进程内存 map，关窗（按钮/双击/右键/Alt+F4/销毁）即移除释放。
#[tauri::command]
async fn pin_shot(
    app: AppHandle,
    state: State<'_, AppState>,
    request: tauri::ipc::Request<'_>,
) -> Result<bool, String> {
    let tauri::ipc::InvokeBody::Raw(rgba_ref) = request.body() else {
        return Err("图片数据格式错误".to_string());
    };
    let hdr = |k: &str| {
        request.headers().get(k)
            .and_then(|v| v.to_str().ok()).unwrap_or("").to_string()
    };
    let w: u32 = hdr("x-w").trim().parse().unwrap_or(0);
    let h: u32 = hdr("x-h").trim().parse().unwrap_or(0);
    let x: i32 = hdr("x-x").trim().parse().unwrap_or(0);
    let y: i32 = hdr("x-y").trim().parse().unwrap_or(0);
    if w == 0 || h == 0 || rgba_ref.len() != (w as usize) * (h as usize) * 4 {
        return Err("图片数据长度不符".to_string());
    }
    let rgba = rgba_ref.clone();
    let png = tauri::async_runtime::spawn_blocking(move || stash::encode_png(w, h, &rgba))
        .await.map_err(|e| e.to_string())??;
    let seq = state.pin_seq.fetch_add(1, Ordering::SeqCst) + 1;
    let label = format!("pin-{seq}");
    if let Ok(mut map) = state.pin_images.lock() {
        map.insert(label.clone(), (png, w, h, 1.0));
    }
    // 逻辑尺寸 = 物理像素 / 缩放（截图窗 scale_factor 与选区所在屏一致）
    let scale = app.get_webview_window("shot")
        .and_then(|win| win.scale_factor().ok())
        .filter(|v| *v > 0.0).unwrap_or(1.0);
    let built = WebviewWindowBuilder::new(&app, label.clone(), WebviewUrl::App("pin.html".into()))
        .data_directory(instance::webview_data_dir())
        .title("钉图")
        .transparent(true)
        .decorations(false)
        .shadow(true)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .focused(false)
        .visible(false)
        .inner_size(w as f64 / scale, h as f64 / scale)
        .build();
    let win = match built {
        Ok(win) => win,
        Err(e) => {
            if let Ok(mut map) = state.pin_images.lock() { map.remove(&label); }
            return Err(format!("钉图失败: {e}"));
        }
    };
    #[cfg(windows)]
    {
        let _ = win.set_position(PhysicalPosition::new(x, y));
        let _ = win.set_size(tauri::PhysicalSize::new(w, h));
    }
    #[cfg(not(windows))]
    {
        let _ = win.set_position(tauri::LogicalPosition::new(x as f64 / scale, y as f64 / scale));
        let _ = win.set_size(tauri::LogicalSize::new(w as f64 / scale, h as f64 / scale));
    }
    set_window_topmost(&win, true);
    let _ = win.show();
    #[cfg(windows)]
    if let Ok(hwnd) = win.hwnd() {
        platform::register_aux_topmost(hwnd.0 as isize);
        platform::bring_topmost_no_activate(hwnd.0 as isize);
    }
    Ok(true)
}

#[tauri::command]
fn pin_take(window: WebviewWindow, state: State<AppState>) -> Option<String> {
    state.pin_images.lock().ok()
        .and_then(|map| map.get(window.label()).map(|(png, _, _, _)| {
            format!("data:image/png;base64,{}", stash::b64_encode(png))
        }))
}

#[tauri::command]
fn pin_close(window: WebviewWindow, state: State<AppState>) {
    if let Ok(mut map) = state.pin_images.lock() {
        map.remove(window.label());
    }
    // stash27：销毁前注销辅助置顶句柄，防 HWND 回收后守护抬错窗口
    #[cfg(windows)]
    if let Ok(hwnd) = window.hwnd() {
        platform::unregister_aux_topmost(hwnd.0 as isize);
    }
    let _ = window.destroy();
}

#[tauri::command]
fn pin_zoom(window: WebviewWindow, state: State<AppState>, dir: f64) {
    let next = {
        let Ok(mut map) = state.pin_images.lock() else { return };
        let Some(entry) = map.get_mut(window.label()) else { return };
        let factor = if dir > 0.0 { 1.1 } else { 1.0 / 1.1 };
        entry.3 = (entry.3 * factor).clamp(0.2, 3.0);
        (entry.1, entry.2, entry.3)
    };
    let (w, h, zoom) = next;
    #[cfg(windows)]
    let _ = window.set_size(tauri::PhysicalSize::new(
        ((w as f64 * zoom).round() as u32).max(1),
        ((h as f64 * zoom).round() as u32).max(1),
    ));
    #[cfg(not(windows))]
    {
        let scale = window.scale_factor().ok().filter(|v| *v > 0.0).unwrap_or(1.0);
        let _ = window.set_size(tauri::LogicalSize::new(
            w as f64 * zoom / scale, h as f64 * zoom / scale,
        ));
    }
}

fn serve_shot_protocol(
    state: &AppState,
    req: tauri::http::Request<Vec<u8>>,
) -> tauri::http::Response<Vec<u8>> {
    let cors_origin = characters::allowed_cors_origin(&req);
    let with_cors = |mut b: tauri::http::response::Builder| {
        b = b
            .header("Access-Control-Allow-Methods", "GET, OPTIONS")
            .header("Access-Control-Allow-Headers", "Content-Type")
            .header("Vary", "Origin");
        if let Some(origin) = cors_origin {
            b = b.header("Access-Control-Allow-Origin", origin);
        }
        b
    };
    if req.method() == tauri::http::Method::OPTIONS {
        return with_cors(tauri::http::Response::builder().status(204))
            .body(Vec::new())
            .unwrap_or_else(|_| tauri::http::Response::new(Vec::new()));
    }
    let bmp_arc = state
        .shot
        .lock()
        .ok()
        .and_then(|g| g.as_ref().map(|s| Arc::clone(&s.bmp)))
        .filter(|b| !b.is_empty());
    match bmp_arc {
        Some(arc) => with_cors(
            tauri::http::Response::builder()
                .status(200)
                .header("Content-Type", "image/bmp")
                .header("Cache-Control", "no-store"),
        )
        .body((*arc).clone())
        .unwrap_or_else(|_| tauri::http::Response::new(Vec::new())),
        None => with_cors(
            tauri::http::Response::builder()
                .status(404)
                .header("Content-Type", "text/plain; charset=utf-8"),
        )
        .body(b"no shot".to_vec())
        .unwrap_or_else(|_| tauri::http::Response::new(Vec::new())),
    }
}

// ---------- 圆环快捷菜单 ----------
fn validate_open_target(raw: &str) -> Result<(), String> {
    if raw.is_empty() {
        return Err("路径为空".to_string());
    }
    if raw.chars().any(|c| c == '\0' || c == '\r' || c == '\n') {
        return Err("路径包含非法字符".to_string());
    }
    let lower = raw.to_ascii_lowercase();
    let is_windows_drive = raw.len() >= 3
        && raw.as_bytes()[0].is_ascii_alphabetic()
        && raw.as_bytes()[1] == b':'
        && matches!(raw.as_bytes()[2], b'\\' | b'/');
    if !is_windows_drive {
        if let Some(colon) = raw.find(':') {
            let scheme = &lower[..colon];
            let valid_scheme_chars = !scheme.is_empty()
                && scheme.as_bytes()[0].is_ascii_alphabetic()
                && scheme
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'-' | b'.'));
            if valid_scheme_chars {
                if !matches!(scheme, "http" | "https") {
                    return Err("仅支持打开 http/https 网址或本地文件".to_string());
                }
                let rest = if scheme == "http" {
                    &raw[4..]
                } else {
                    &raw[5..]
                };
                let after_slashes = rest
                    .strip_prefix("://")
                    .ok_or_else(|| "网址格式无效".to_string())?;
                let host = after_slashes
                    .split(['/', '?', '#'])
                    .next()
                    .unwrap_or("")
                    .trim();
                if host.is_empty() {
                    return Err("网址缺少有效域名".to_string());
                }
                return Ok(());
            }
        }
    }
    // 本地路径：拒绝 UNC 网络共享路径，避免触发 SMB 凭据泄露
    if raw.starts_with(r"\\") || raw.starts_with("//") {
        return Err("不支持直接打开网络共享路径".to_string());
    }
    if !Path::new(raw).exists() {
        return Err("目标文件或文件夹不存在".to_string());
    }
    Ok(())
}

#[tauri::command]
fn open_path(path: String) -> Result<(), String> {
    let p = path.trim();
    validate_open_target(p)?;
    #[cfg(windows)]
    {
        // 先走 ShellExecute：网址、文件、文件夹都交给系统关联程序，
        // 路径里带 & ^ % " 也不会被命令解释器拆坏
        // ShellExecute 失败直接报错：旧的 cmd /C start 回退会把带引号路径拆坏，
        // 与「不经命令解释器」的设计目标矛盾
        return platform::shell_open(p);
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(p)
            .spawn()
            .map_err(|e| e.to_string())?;
        return Ok(());
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let _ = p;
        Err("当前平台不支持".to_string())
    }
}

/// 圆环真图标：提取本地路径的系统图标（Windows SHGetFileInfoW，lnk/exe/文件夹/.url），
/// 返回 { w: 32, h: 32, rgba: number[] }；非 Windows / 网址 / 路径不存在 / 提取失败返回 null，
/// 前端走矢量兜底。提取可能碰磁盘/网络盘，放后台线程不堵主线程。
/// 圆环系统命令：白名单枚举分发（Windows），mac/其他平台干净报错不崩。
#[tauri::command]
async fn run_ring_command(cmd: String, path: String) -> Result<(), String> {
    #[cfg(windows)]
    {
        tauri::async_runtime::spawn_blocking(move || platform::ring_system_command(&cmd, &path))
            .await
            .map_err(|e| e.to_string())?
    }
    #[cfg(not(windows))]
    {
        let _ = (cmd, path);
        Err("系统命令仅 Windows 可用".to_string())
    }
}

#[tauri::command]
async fn get_path_icon(app: AppHandle, path: String) -> Option<serde_json::Value> {
    let p = path.trim().to_string();
    if p.is_empty()
        || p.chars().count() > 8192
        || p.chars().any(|c| c == '\0' || c == '\r' || c == '\n')
    {
        return None;
    }
    let lower = p.to_ascii_lowercase();
    if lower.starts_with("http://") || lower.starts_with("https://") {
        return None;
    }
    #[cfg(windows)]
    {
        // 进程级缓存：fx 窗关后销毁、JS 缓存不存活；启动预取先暖这里，首开圆环即命中
        if let Ok(cache) = app.state::<AppState>().path_icon_cache.lock() {
            if let Some(rgba) = cache.get(&p) {
                return Some(serde_json::json!({
                    "w": platform::PATH_ICON_SIZE,
                    "h": platform::PATH_ICON_SIZE,
                    "rgba": rgba.clone()
                }));
            }
        }
        let p2 = p.clone();
        let rgba = tauri::async_runtime::spawn_blocking(move || platform::path_icon_rgba(&p2))
            .await
            .ok()
            .flatten()?;
        if rgba.len() != (platform::PATH_ICON_SIZE * platform::PATH_ICON_SIZE * 4) as usize {
            return None;
        }
        if let Ok(mut cache) = app.state::<AppState>().path_icon_cache.lock() {
            if cache.len() >= 64 { cache.clear(); }
            cache.insert(p, rgba.clone());
        }
        Some(serde_json::json!({
            "w": platform::PATH_ICON_SIZE,
            "h": platform::PATH_ICON_SIZE,
            "rgba": rgba
        }))
    }
    #[cfg(not(windows))]
    {
        let _ = (app, p);
        None
    }
}

#[tauri::command]
async fn pick_path(app: AppHandle, kind: String) -> Result<Option<String>, String> {
    let app_c = app.clone();
    let kind_c = kind.clone();
    let picked = tauri::async_runtime::spawn_blocking(move || {
        let mut builder = app_c.dialog().file().set_title(match kind_c.as_str() {
            "dir" => "选择文件夹",
            _ => "选择文件",
        });
        if let Some(panel) = app_c.get_webview_window("panel") {
            builder = builder.set_parent(&panel);
        }
        if kind_c == "dir" {
            builder.blocking_pick_folder()
        } else {
            builder.blocking_pick_file()
        }
    })
    .await
    .map_err(|e| e.to_string())?;
    if let Some(panel) = app.get_webview_window("panel") {
        let _ = panel.set_focus();
    }
    let Some(fp) = picked else {
        return Ok(None);
    };
    let path = fp.into_path().map_err(|e| e.to_string())?;
    Ok(Some(path.to_string_lossy().to_string()))
}

// ---------- 截图保存与剪贴板 ----------
#[tauri::command]
async fn save_shot_file(
    app: AppHandle,
    state: State<'_, AppState>,
    request: tauri::ipc::Request<'_>,
) -> Result<Option<String>, String> {
    let _ = &state;
    let tauri::ipc::InvokeBody::Raw(bytes_ref) = request.body() else {
        return Err("截图数据格式错误".to_string());
    };
    if bytes_ref.is_empty() {
        return Err("截图数据为空".to_string());
    }
    let bytes = bytes_ref.clone();
    // 图片目录：优先系统 Shell Known Folder，其次 OneDrive 重定向与用户 Pictures
    let pictures = platform::known_folder_path("pictures").or_else(|| {
        for var in ["OneDrive", "OneDriveConsumer", "OneDriveCommercial"] {
            if let Ok(root) = std::env::var(var) {
                let cand = PathBuf::from(root).join("Pictures");
                if cand.is_dir() {
                    return Some(cand);
                }
            }
        }
        None
    });
    let base = pictures
        .or_else(|| {
            std::env::var("USERPROFILE")
                .ok()
                .map(|u| PathBuf::from(u).join("Pictures"))
        })
        .or_else(|| {
            std::env::var("HOME")
                .ok()
                .map(|u| PathBuf::from(u).join("Pictures"))
        })
        .unwrap_or_else(std::env::temp_dir)
        .join("大壮截图");
    let _ = std::fs::create_dir_all(&base);
    // 本地时区时间戳（不再硬编码 UTC+8）；取不到才退回 UTC
    let stamp = platform::local_timestamp().unwrap_or_else(|| {
        let secs = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        format!("utc{}", secs)
    });
    let default_name = format!("大壮截图_{}.png", stamp);
    let shot_win = app.get_webview_window("shot");
    if let Some(ref w) = shot_win {
        // 对话框打开期间暂时取消截图全屏窗置顶，防止 Z-order 守护把截图窗拉到保存对话框之上
        platform::set_shot_hwnd(0);
        set_window_topmost(w, false);
    }
    let app_c = app.clone();
    let picked = tauri::async_runtime::spawn_blocking(move || {
        let mut builder = app_c
            .dialog()
            .file()
            .set_title("选择截图保存位置")
            .set_file_name(&default_name)
            .set_directory(&base)
            .add_filter("PNG 图片", &["png"]);
        if let Some(w) = app_c.get_webview_window("shot") {
            builder = builder.set_parent(&w);
        }
        builder.blocking_save_file()
    })
    .await;
    // stash27：对话框任务出错也先恢复编辑窗置顶/登记再返回错误，
    // 旧实现 ? 直接返回，编辑窗停普通层被埋且守护挂起无人抬回
    if let Some(ref w) = app.get_webview_window("shot") {
        if w.is_visible().unwrap_or(false) {
            set_window_topmost(w, true);
            #[cfg(windows)]
            if let Ok(hwnd) = w.hwnd() {
                let h = hwnd.0 as isize;
                platform::set_shot_hwnd(h);
                platform::bring_topmost_no_activate(h);
            }
            let _ = w.set_focus();
            // stash30：保存对话框恢复后活体桌宠仍隐藏（编辑未结束），
            // 不抬回编辑窗之上，防双影复现。
        }
    }
    let picked = picked.map_err(|e| e.to_string())?;
    let Some(fp) = picked else {
        return Ok(None);
    };
    let mut path = fp.into_path().map_err(|e| e.to_string())?;
    if path.extension().is_none() {
        path.set_extension("png");
    }
    let path_ret = path.to_string_lossy().to_string();
    tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())??;
    Ok(Some(path_ret))
}

#[tauri::command]
async fn copy_image(request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(rgba_ref) = request.body() else {
        return Err("图片数据格式错误".to_string());
    };
    let w: u32 = request
        .headers()
        .get("x-w")
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.trim().parse().ok())
        .unwrap_or(0);
    let h: u32 = request
        .headers()
        .get("x-h")
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.trim().parse().ok())
        .unwrap_or(0);
    let expect = (w as usize)
        .checked_mul(h as usize)
        .and_then(|n| n.checked_mul(4))
        .ok_or_else(|| "图片尺寸溢出".to_string())?;
    if w == 0 || h == 0 || rgba_ref.len() != expect {
        return Err(format!(
            "图片数据长度不符: {}x{} 应为 {} 字节，实际 {}",
            w,
            h,
            expect,
            rgba_ref.len()
        ));
    }
    let rgba = rgba_ref.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut cb = arboard::Clipboard::new().map_err(|e| e.to_string())?;
        let img = arboard::ImageData {
            width: w as usize,
            height: h as usize,
            bytes: rgba.into(),
        };
        cb.set_image(img).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

// ---------- 桌面右键菜单「召唤大壮」 ----------

#[tauri::command]
fn set_summon_menu(on: bool) -> Result<(), String> {
    #[cfg(windows)]
    {
        let exe = std::env::current_exe()
            .map_err(|e| e.to_string())?
            .to_string_lossy()
            .to_string();
        return platform::set_summon_menu(&exe, on);
    }
    #[cfg(not(windows))]
    {
        let _ = on;
        Err("当前平台暂不支持".to_string())
    }
}

#[tauri::command]
fn set_taskbar_guard(on: bool) {
    #[cfg(windows)]
    platform::set_taskbar_guard(on);
    #[cfg(not(windows))]
    let _ = on;
}

#[tauri::command]
fn set_dock_target(window: WebviewWindow, state: State<AppState>, hwnd: i64) {
    #[cfg(windows)]
    {
        let follow = state.follow_on.load(Ordering::Relaxed);
        let target = if follow && hwnd > 0 { hwnd as isize } else { 0 };
        if let Ok(pet_h) = window.hwnd() {
            let ph = pet_h.0 as isize;
            platform::set_dock_target(ph, target);
            if !platform::pin_topmost() {
                platform::ensure_above_taskbar(ph, platform::taskbar_guard());
            }
        }
    }
    #[cfg(not(windows))]
    let _ = (window, state, hwnd);
}

// ---------- 多只大壮 ----------
#[tauri::command]
fn inst_report(
    state: State<AppState>,
    window: WebviewWindow,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    vx: f64,
    vy: f64,
) {
    if let Ok(mut m) = state.inst.lock() {
        m.insert(
            window.label().to_string(),
            InstRect { x, y, w, h, vx, vy, at: epoch_ms() },
        );
    }
}

#[tauri::command]
fn inst_peers(state: State<AppState>, window: WebviewWindow) -> Vec<serde_json::Value> {
    let me = window.label().to_string();
    let now = epoch_ms();
    let mut out = Vec::new();
    if let Ok(m) = state.inst.lock() {
        for (label, r) in m.iter() {
            if *label == me || now.saturating_sub(r.at) > 1200 {
                continue;
            }
            out.push(serde_json::json!({
                "label": label, "x": r.x, "y": r.y, "w": r.w, "h": r.h,
                "vx": r.vx, "vy": r.vy
            }));
        }
    }
    out
}

// 注意：必须是 async 命令。同步命令在 Tauri 里跑在主线程上，而
// WebviewWindowBuilder::build() 内部要把「建窗口」这件事派回主线程并阻塞等待结果，
// 主线程自己等自己 → 当场死锁：新窗口的页面永远不加载，主线程卡死后设置面板关不掉、
// 换肤/缩放/唤回全部失灵（表现为「多个大壮点了没反应，软件假死」）。
// 声明成 async 后命令跑在运行时线程上，build() 才能正常等主线程建完。
static INST_LOCK: OnceLock<tauri::async_runtime::Mutex<()>> = OnceLock::new();

#[tauri::command]
async fn set_instances(app: AppHandle, n: u32) -> Result<u32, String> {
    // 串行化：并发调用（面板连点/启动恢复撞车）不重复建同 label 窗口
    let _guard = async_lock(&INST_LOCK).lock().await;
    let want = n.min(5);
    let cfg_path = app.state::<AppState>().cfg_path().clone();
    for k in 2..=(want + 1) {
        let label = format!("pet{}", k);
        if app.get_webview_window(&label).is_some() {
            continue;
        }
        let pin_top = platform::pin_topmost();
        let url = format!("pet.html?inst={}", k);
        let build_once = || {
            WebviewWindowBuilder::new(&app, label.clone(), WebviewUrl::App(url.clone().into()))
                .data_directory(instance::webview_data_dir())
                .title("大壮")
                .transparent(true)
                .decorations(false)
                .shadow(false)
                .always_on_top(pin_top)
                .skip_taskbar(true)
                .resizable(false)
                .focusable(false)
                .visible(false)
                .inner_size(220.0, 460.0)
                .build()
        };
        let built = build_window_retry(&app, &label, build_once);
        let win = match built {
            Ok(w) => w,
            Err(e) => {
                // 单个窗口建失败不要连累后面的，记一行日志继续；最终返回实际数量
                log_line(&cfg_path, &format!("inst {} build failed: {}", label, e));
                continue;
            }
        };
        let _ = win.set_ignore_cursor_events(true);
        #[cfg(windows)]
        if let Ok(hwnd) = win.hwnd() {
            platform::register_pet_hwnd(hwnd.0 as isize);
        }
        {
            let app2 = app.clone();
            let win2 = win.clone();
            let _ = win.run_on_main_thread(move || register_native_drop(&app2, &win2));
        }
        log_line(&cfg_path, &format!("inst {} created", label));
    }
    // 多余的窗口关掉，并清理其命中/拖拽/碰撞/期望矩形状态
    for k in (want + 2)..=6 {
        let label = format!("pet{}", k);
        if let Some(win) = app.get_webview_window(&label) {
            #[cfg(windows)]
            if let Ok(hwnd) = win.hwnd() {
                platform::unregister_pet_hwnd(hwnd.0 as isize);
            }
            let _ = win.destroy();
            log_line(&cfg_path, &format!("inst {} destroyed", label));
        }
        let state = app.state::<AppState>();
        if let Ok(mut m) = state.hit.lock() {
            m.remove(&label);
        }
        if let Ok(mut m) = state.dragging.lock() {
            m.remove(&label);
        }
        if let Ok(mut m) = state.inst.lock() {
            m.remove(&label);
        }
        if let Ok(mut m) = state.desired_rects.lock() {
            m.remove(&label);
        };
    }
    // stash26：多只创建/销毁后重申剩余桌宠层级。销毁是异步的、焦点与
    // Z 序洗牌在之后几百毫秒内发生，事件钩子跳过本进程收不到，旧实现
    // 关多只后无人补抬，主宠被普通窗口压住不置顶。立即+延迟两轮。
    #[cfg(windows)]
    {
        platform::reassert_pet_layers();
        spawn_delayed(&[150, 450], || {
            platform::reassert_pet_layers();
            true
        });
    }
    // 返回实际存在的额外窗口数，建失败时面板能看到真实结果
    // destroy 是异步的，只数目标范围内的窗口，避免把待销毁的也算进去
    let actual = (2..=(want + 1))
        .filter(|k| app.get_webview_window(&format!("pet{}", k)).is_some())
        .count() as u32;
    Ok(actual)
}

// ---------- 截图快捷键 ----------
#[tauri::command]
fn register_shot_hotkey(app: AppHandle, state: State<AppState>, accel: String) -> bool {
    register_shortcut_slot(&app, &state.shot_hotkey, &accel, "shot-hotkey")
}


// ---------- 暂存箱（桌面三端共用命令；安卓无 Tauri，不走这里） ----------
#[tauri::command]
fn register_stash_hotkey(app: AppHandle, state: State<AppState>, accel: String) -> bool {
    register_shortcut_slot(&app, &state.stash_hotkey, &accel, "stash-hotkey")
}

/// source: clipboard | shot | drop（前端据此门控「已暂存」提示，stash10）
/// 剪贴板文字入箱（哈希去重在 stash 内，自己复制回不重复/不提示），
/// 新增才广播 stash-changed。
pub(crate) fn stash_clipboard_text(
    app: &AppHandle,
    cfg: &Path,
    text: &str,
    text_max: u64,
    image_max: u64,
) {
    if let Ok(stash::AddResult::New(_)) =
        stash::add_text(cfg, text, "clipboard", text_max, image_max)
    {
        emit_stash_changed_source(app, "text", "clipboard");
    }
}

/// 剪贴板图片入箱，新增才广播 stash-changed。
pub(crate) fn stash_clipboard_image(
    app: &AppHandle,
    cfg: &Path,
    w: u32,
    h: u32,
    rgba: &[u8],
    text_max: u64,
    image_max: u64,
) {
    if let Ok(stash::AddResult::New(_)) =
        stash::add_image_rgba(cfg, w, h, rgba, "clipboard", "", text_max, image_max)
    {
        emit_stash_changed_source(app, "image", "clipboard");
    }
}

pub(crate) fn emit_stash_changed_source(app: &AppHandle, kind: &str, source: &str) {
    let payload = serde_json::json!({ "kind": kind, "source": source });
    for label in ["pet", "panel", "stash"] {
        let _ = app.emit_to(label, "stash-changed", payload.clone());
    }
}

#[tauri::command]
fn stash_list(state: State<AppState>) -> serde_json::Value {
    stash::list_json(state.cfg_path())
}

/// 抽屉内放大预览原图（stash22）：只读，不关抽屉、不复制。
#[tauri::command]
async fn stash_image_data(state: State<'_, AppState>, id: String) -> Result<String, String> {
    let cfg = state.cfg_path().clone();
    tauri::async_runtime::spawn_blocking(move || stash::image_data_url(&cfg, &id))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn stash_copy(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let cfg = state.cfg_path().clone();
    tauri::async_runtime::spawn_blocking(move || stash::copy_item(&cfg, &id))
        .await
        .map_err(|e| e.to_string())?
        .map(|_| ())
}

/// 点击直达粘贴（stash11）：复制 -> 关抽屉 -> 恢复打开抽屉前的目标窗口
/// 焦点 -> 模拟 Ctrl+V 到光标处。开关 stash_direct_paste 关、目标已关/
/// 焦点恢复失败/SendInput 失败时只复制并返回原因。密码本不走此命令，
/// 永不自动粘贴。返回 "pasted" | "copied" | "copied-no-target"。
#[tauri::command]
async fn stash_copy_paste(app: AppHandle, state: State<'_, AppState>, id: String) -> Result<String, String> {
    let cfg = state.cfg_path().clone();
    let cfg2 = cfg.clone();
    let sequence = tauri::async_runtime::spawn_blocking(move || stash::copy_item(&cfg2, &id))
        .await
        .map_err(|e| e.to_string())??;
    let direct = std::fs::read_to_string(&cfg)
        .map(|t| ini_bool(&t, "stash_direct_paste", true))
        .unwrap_or(true);
    if !direct {
        return Ok("copied".into());
    }
    let target = state.stash_paste_target.load(Ordering::SeqCst);
    close_stash_drawer(&app);
    if target == 0 {
        return Ok("copied-no-target".into());
    }
    // 等抽屉隐藏/焦点洗牌落定再恢复目标焦点，避免粘贴打进抽屉
    std::thread::sleep(Duration::from_millis(70));
    #[cfg(windows)]
    {
        if sequence != Some(platform::clipboard_sequence()) || !platform::focus_window(target) {
            let _ = app.emit_to("pet", "stash-paste-result", serde_json::json!({ "ok": false }));
            return Ok("copied-no-target".into());
        }
        std::thread::sleep(Duration::from_millis(40));
        // 发送前再核前台仍是目标，防 40ms 内用户切窗把内容打错地方
        if platform::foreground_hwnd() != target
            || sequence != Some(platform::clipboard_sequence()) {
            return Ok("copied-no-target".into());
        }
        if platform::send_ctrl_v() {
            let _ = app.emit_to("pet", "stash-paste-result", serde_json::json!({ "ok": true }));
            return Ok("pasted".into());
        }
        let _ = app.emit_to("pet", "stash-paste-result", serde_json::json!({ "ok": false }));
        return Ok("copied-no-target".into());
    }
    #[cfg(not(windows))]
    {
        let _ = (target, sequence);
        Ok("copied".into())
    }
}


/// 暂存拖出（stash9，stash10 修）：选中条目按系统文件列表拖放（图片原文件 + 文字临时 txt）。
/// DoDragDrop 必须在 UI 主线程跑：stash9 放阻塞线程，OLE 模态泵收不到鼠标释放，
/// 放下后不返回，前端抑制点击标志永不清（点复制/多选全死）。主线程模态泵是 OLE 标准路径。
/// 拖放期间抽屉 dragging 防失焦秒关 + 桌宠保层；结束写 drag_ended 走 500ms 宽限。
/// 所有路径（成功/取消/失败/调度失败）都复位标志。拖出不删除条目。
#[tauri::command]
async fn stash_drag_out(app: AppHandle, state: State<'_, AppState>, ids: Vec<String>) -> Result<bool, String> {
    let cfg = state.cfg_path().clone();
    let files = stash::drag_out_files(&cfg, &ids)?;
    let st = app.state::<AppState>();
    st.stash_drawer_dragging.store(true, Ordering::SeqCst);
    platform::set_drag_out_active(true);
    let (tx, rx) = std::sync::mpsc::channel::<Result<bool, String>>();
    let scheduled = app.run_on_main_thread(move || {
        let _ = tx.send(platform::drag_out_files(&files));
    });
    let res = match scheduled {
        Ok(()) => tauri::async_runtime::spawn_blocking(move || {
            rx.recv().map_err(|e| format!("拖放通道中断: {e}"))?
        })
        .await
        .map_err(|e| e.to_string())?,
        Err(e) => Err(format!("拖放调度失败: {e}")),
    };
    platform::set_drag_out_active(false);
    st.stash_drawer_dragging.store(false, Ordering::SeqCst);
    let ms = epoch_ms();
    st.stash_drawer_drag_ended_ms.store(ms, Ordering::SeqCst);
    res
}

#[tauri::command]
fn stash_delete(app: AppHandle, state: State<AppState>, id: String) -> Result<(), String> {
    stash::delete_item(state.cfg_path(), &id)?;
    emit_stash_changed_source(&app, "delete", "");
    Ok(())
}

#[tauri::command]
fn stash_pin(app: AppHandle, state: State<AppState>, id: String, pinned: bool) -> Result<(), String> {
    stash::set_pinned(state.cfg_path(), &id, pinned)?;
    emit_stash_changed_source(&app, "pin", "");
    Ok(())
}

#[tauri::command]
fn stash_clear(app: AppHandle, state: State<AppState>, keep_pinned: bool) -> Result<(), String> {
    stash::clear(state.cfg_path(), keep_pinned)?;
    emit_stash_changed_source(&app, "clear", "");
    Ok(())
}

/// 设置存储位置（stash15）：path 为空 = 恢复默认（pet.ini 同目录 stash/）。
/// 现有条目迁移/切换见 stash::migrate_dir；成功后写回 pet.ini 并广播刷新。
#[tauri::command]
async fn stash_set_dir(
    app: AppHandle,
    state: State<'_, AppState>,
    path: String,
) -> Result<serde_json::Value, String> {
    let cfg = state.cfg_path().clone();
    let trimmed = path.trim().to_string();
    let target = if trimmed.is_empty() {
        None
    } else {
        Some(PathBuf::from(&trimmed))
    };
    let cfg2 = cfg.clone();
    let (dir, note) = tauri::async_runtime::spawn_blocking(move || {
        stash::migrate_dir(&cfg2, target)
    })
    .await
    .map_err(|e| e.to_string())??;
    emit_stash_changed_source(&app, "dir", "");
    Ok(serde_json::json!({ "dir": dir.to_string_lossy(), "note": note }))
}

/// 选择存储目录（只选不切换，切换走 stash_set_dir 带迁移）。
#[tauri::command]
async fn stash_pick_dir(app: AppHandle, state: State<'_, AppState>) -> Result<Option<String>, String> {
    let cur = stash::stash_dir(state.cfg_path());
    let app_c = app.clone();
    let picked = tauri::async_runtime::spawn_blocking(move || {
        let mut builder = app_c
            .dialog()
            .file()
            .set_title("选择暂存箱存储位置")
            .set_directory(cur);
        if let Some(win) = app_c.get_webview_window("panel") {
            builder = builder.set_parent(&win);
        }
        builder.blocking_pick_folder()
    })
    .await
    .map_err(|e| e.to_string())?;
    if let Some(win) = app.get_webview_window("panel") {
        let _ = win.set_focus();
    }
    let Some(fp) = picked else {
        return Ok(None);
    };
    let path = fp.into_path().map_err(|e| e.to_string())?;
    Ok(Some(path.to_string_lossy().to_string()))
}


// ---------- 密码本（stash6：独立加密区，主密码解锁） ----------
fn vault_cfg_num(cfg: &PathBuf, key: &str, dflt: f64) -> f64 {
    std::fs::read_to_string(cfg).ok()
        .and_then(|t| config::ini_get(&t, "pet", key))
        .and_then(|v| v.parse::<f64>().ok())
        .filter(|v| v.is_finite() && *v >= 0.0)
        .unwrap_or(dflt)
}

/// 自动锁定分钟：0 = 免密进入（stash20，本机凭据自动解锁，进密码区/重启
/// 都不输主密码）；>0 = 无操作超时自动锁。
fn vault_lock_mins(cfg: &PathBuf) -> f64 {
    vault_cfg_num(cfg, "vault_lock_mins", 5.0)
}

/// 免密自动解锁：仅自动锁定为 0 时用本机凭据（DPAPI/降级包裹的派生密钥）
/// 解 vault.dat。凭据缺失/盐不符（改密、导入、换文件）/解不开一律清除
/// 失效凭据并回落输主密码，不计错误次数、不绕过锁定守卫。
fn vault_try_auto_unlock(cfg: &PathBuf) -> bool {
    if vault_lock_mins(cfg) != 0.0 { return false; }
    let Some((key, salt)) = vault::load_auto_key(cfg) else { return false; };
    if vault::file_salt(cfg).as_deref() != Some(salt.as_slice()) {
        vault::clear_auto_key(cfg);
        return false;
    }
    let Ok(text) = vault::read_bounded(&vault::vault_path(cfg)) else { return false; };
    match vault::decrypt_with_key(&key, &text) {
        Ok((_salt, entries)) => {
            let mut st = vault::state().lock().unwrap_or_else(|e| e.into_inner());
            st.key = Some(key); st.entries = entries; st.fails = 0;
            st.last_active_ms = vault::now_ms();
            true
        }
        Err(_) => {
            vault::clear_auto_key(cfg);
            false
        }
    }
}

/// 检查自动锁；返回是否已解锁。超时清密钥与条目。
/// 0 = 免密：未解锁时先凭本机凭据自动解锁（手动锁定后下次进仍免密打开，
/// 与「不需要输入密码」自洽；要恢复输密码把自动锁定改回 >0）。
/// >0 时若残留免密凭据（手改 ini 等）直接清除，杜绝绕过。
fn vault_check_lock(cfg: &PathBuf) -> bool {
    let mins = vault_lock_mins(cfg);
    if mins > 0.0 && vault::auto_key_exists(cfg) {
        vault::clear_auto_key(cfg);
    }
    {
        let mut st = vault::state().lock().unwrap_or_else(|e| e.into_inner());
        if st.key.is_some() {
            if mins > 0.0 && vault::now_ms() - st.last_active_ms > (mins * 60_000.0) as i64 {
                st.key = None;
                st.entries.clear();
                return false;
            }
            return true;
        }
    }
    mins == 0.0 && vault_try_auto_unlock(cfg)
}

fn vault_touch() {
    if let Ok(mut st) = vault::state().lock() { st.last_active_ms = vault::now_ms(); }
}

/// 已证明主密码（解锁/创建/改密/导入成功）后，若自动锁定为 0 则同步
/// 保存免密凭据——含旧版已设 0 的用户首次解锁后自愈为真免密。
fn vault_sync_auto_key(cfg: &PathBuf, key: &[u8; 32], salt: &[u8]) {
    if vault_lock_mins(cfg) == 0.0 {
        let _ = vault::save_auto_key(cfg, key, salt);
    }
}

#[tauri::command]
fn vault_status(state: State<AppState>) -> serde_json::Value {
    let _txn = vault::transaction();
    let cfg = state.cfg_path().clone();
    let exists = vault::vault_path(&cfg).exists();
    let unlocked = exists && vault_check_lock(&cfg);
    let mins = vault_lock_mins(&cfg);
    serde_json::json!({
        "exists": exists, "unlocked": unlocked,
        "lock_mins": mins,
        "passwordless": mins == 0.0 && vault::auto_key_exists(&cfg),
    })
}

#[tauri::command]
async fn vault_setup(state: State<'_, AppState>, password: String) -> Result<(), String> {
    if password.chars().count() < 6 { return Err("主密码至少 6 位".into()); }
    let cfg = state.cfg_path().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _txn = vault::transaction();
        if vault::vault_path(&cfg).exists() { return Err("密码本已存在，请直接解锁".into()); }
        let salt = vault::random_bytes(16);
        let key = vault::derive_key(&password, &salt, vault::ITERS);
        vault::save(&cfg, &key, &salt, &[])?;
        vault_sync_auto_key(&cfg, &key, &salt);
        let mut st = vault::state().lock().unwrap_or_else(|e| e.into_inner());
        st.key = Some(key); st.entries = Vec::new(); st.fails = 0;
        st.last_active_ms = vault::now_ms();
        Ok(())
    }).await.map_err(|e| e.to_string())?
}

/// 验主密码（解锁与「锁定态设 0 开免密」共用）：限次/锁定时长与原解锁一致，
/// 成功返回派生密钥/盐/条目并置已解锁。设 0 不能绕过这一步。
fn vault_verify_password(cfg: &PathBuf, password: &str) -> Result<([u8; 32], Vec<u8>), String> {
    {
        let st = vault::state().lock().unwrap_or_else(|e| e.into_inner());
        if vault::now_ms() < st.lockout_until_ms {
            let secs = (st.lockout_until_ms - vault::now_ms() + 999) / 1000;
            return Err(format!("错误次数过多，请 {secs} 秒后再试"));
        }
    }
    let text = vault::read_bounded(&vault::vault_path(cfg))
        .map_err(|_| "还没有密码本，请先设置主密码".to_string())?;
    match vault::decrypt_file(password, &text) {
        Ok((key, salt, entries)) => {
            let mut st = vault::state().lock().unwrap_or_else(|e| e.into_inner());
            st.key = Some(key); st.entries = entries; st.fails = 0;
            st.last_active_ms = vault::now_ms();
            Ok((key, salt))
        }
        Err(e) => {
            let mut st = vault::state().lock().unwrap_or_else(|e| e.into_inner());
            st.fails += 1;
            if st.fails >= 5 {
                // 限次：5 次错锁 30 秒，之后每次翻倍上限 10 分钟
                let backoff = (30_000i64 << (st.fails - 5).min(4)).min(600_000);
                st.lockout_until_ms = vault::now_ms() + backoff;
                return Err(format!("主密码不对（已错 {} 次，锁定 {} 秒）", st.fails, backoff / 1000));
            }
            Err(format!("{e}（已错 {} 次，5 次后暂时锁定）", st.fails))
        }
    }
}

#[tauri::command]
async fn vault_unlock(state: State<'_, AppState>, password: String) -> Result<(), String> {
    let cfg = state.cfg_path().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _txn = vault::transaction();
        let (key, salt) = vault_verify_password(&cfg, &password)?;
        vault_sync_auto_key(&cfg, &key, &salt);
        Ok(())
    }).await.map_err(|e| e.to_string())?
}

/// 设置自动锁定分钟。0 = 免密进入：已解锁直接存本机凭据；锁定态必须先
/// 输一次主密码验证（限次同解锁）才存凭据，不能绕过。还没有密码本时只
/// 写配置，创建密码本后自动生效。改回 >0：先清免密凭据再写配置，恢复
/// 输主密码并按分钟自动锁（当前已解锁的从现在起算超时）。
#[tauri::command]
async fn vault_set_lock_mins(state: State<'_, AppState>, mins: f64, password: Option<String>) -> Result<(), String> {
    if !mins.is_finite() || mins < 0.0 { return Err("自动锁定分钟不能为负数".into()); }
    let cfg = state.cfg_path().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _txn = vault::transaction();
        let write_mins = |cfg: &PathBuf| -> Result<(), String> {
            let text = config::read(cfg);
            let val = if mins == mins.trunc() { format!("{}", mins as i64) } else { format!("{mins}") };
            config::write(cfg, &config::ini_set(&text, "pet", "vault_lock_mins", &val))
        };
        if mins > 0.0 {
            vault::clear_auto_key(&cfg);
            write_mins(&cfg)?;
            vault_touch();
            return Ok(());
        }
        // mins == 0 免密进入
        if !vault::vault_path(&cfg).exists() {
            return write_mins(&cfg);
        }
        let (key, salt) = if vault_check_lock(&cfg) {
            let st = vault::state().lock().unwrap_or_else(|e| e.into_inner());
            let key = st.key.ok_or("密码本已锁定")?;
            let salt = vault::file_salt(&cfg).ok_or("密码本文件不存在")?;
            (key, salt)
        } else {
            let pw = password.filter(|p| !p.is_empty())
                .ok_or("密码本已锁定：开启免密进入需先输一次主密码验证")?;
            vault_verify_password(&cfg, &pw)?
        };
        // 先写配置 0 再存凭据：并发的 vault_check_lock 读到旧 >0 时会清
        // 残留凭据，反序会把刚存的凭据误删
        write_mins(&cfg)?;
        vault::save_auto_key(&cfg, &key, &salt)?;
        vault_touch();
        Ok(())
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
fn vault_lock() {
    let _txn = vault::transaction();
    // 手动锁定只清内存密钥/条目；自动锁定为 0（免密）时下次进密码区仍
    // 凭本机凭据自动打开（界面明示），改回 >0 才恢复输主密码
    if let Ok(mut st) = vault::state().lock() {
        st.key = None;
        st.entries.clear();
    }
}

#[tauri::command]
fn vault_list(state: State<AppState>) -> Result<serde_json::Value, String> {
    let _txn = vault::transaction();
    let cfg = state.cfg_path().clone();
    if !vault_check_lock(&cfg) { return Err("密码本已锁定".into()); }
    vault_touch();
    let st = vault::state().lock().unwrap_or_else(|e| e.into_inner());
    // 列表不回密码明文，只回掩码长度；复制走 vault_copy 服务端解密
    let items: Vec<serde_json::Value> = st.entries.iter().map(|e| serde_json::json!({
        "id": e.id, "name": e.name, "account": e.account, "note": e.note,
        "pw_len": e.password.chars().count(), "ts": e.ts,
    })).collect();
    Ok(serde_json::json!({ "items": items }))
}

fn vault_persist(cfg: &PathBuf, entries: &[vault::VaultEntry]) -> Result<(), String> {
    let key = vault::state().lock().unwrap_or_else(|e| e.into_inner())
        .key.ok_or("密码本已锁定")?;
    let salt = vault::file_salt(cfg).ok_or("密码本文件不存在")?;
    vault::save(cfg, &key, &salt, entries)?;
    let mut st = vault::state().lock().unwrap_or_else(|e| e.into_inner());
    st.entries = entries.to_vec();
    st.last_active_ms = vault::now_ms();
    Ok(())
}

#[tauri::command]
fn vault_save_entry(state: State<AppState>, entry: serde_json::Value) -> Result<String, String> {
    let _txn = vault::transaction();
    let cfg = state.cfg_path().clone();
    if !vault_check_lock(&cfg) { return Err("密码本已锁定".into()); }
    let get = |k: &str| entry.get(k).and_then(|v| v.as_str()).unwrap_or("").to_string();
    let mut id = get("id");
    let mut entries = vault::state().lock().unwrap_or_else(|e| e.into_inner()).entries.clone();
    if id.is_empty() {
        id = format!("v{}", hex::encode(&vault::random_bytes(6)));
        entries.insert(0, vault::VaultEntry {
            id: id.clone(), name: get("name"), account: get("account"),
            password: get("password"), note: get("note"), ts: vault::now_ms(),
        });
    } else if let Some(e) = entries.iter_mut().find(|e| e.id == id) {
        e.name = get("name"); e.account = get("account");
        let pw = get("password");
        if !pw.is_empty() { e.password = pw; }
        e.note = get("note"); e.ts = vault::now_ms();
    } else { return Err("条目不存在".into()); }
    vault_persist(&cfg, &entries)?;
    Ok(id)
}

#[tauri::command]
fn vault_delete(state: State<AppState>, id: String) -> Result<(), String> {
    let _txn = vault::transaction();
    let cfg = state.cfg_path().clone();
    if !vault_check_lock(&cfg) { return Err("密码本已锁定".into()); }
    let mut entries = vault::state().lock().unwrap_or_else(|e| e.into_inner()).entries.clone();
    entries.retain(|e| e.id != id);
    vault_persist(&cfg, &entries)
}

/// 复制账号/密码：服务端取明文进剪贴板，登记抑制防回流暂存箱，
/// 到时自动清（仅当剪贴板仍是该内容时清，不误清用户新复制）。
#[tauri::command]
async fn vault_copy(state: State<'_, AppState>, id: String, field: String) -> Result<(), String> {
    let cfg = state.cfg_path().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _txn = vault::transaction();
        if !vault_check_lock(&cfg) { return Err("密码本已锁定".into()); }
        let text = {
            let st = vault::state().lock().unwrap_or_else(|e| e.into_inner());
            let e = st.entries.iter().find(|e| e.id == id).ok_or("条目不存在")?;
            if field == "account" { e.account.clone() } else if field == "password" {
                e.password.clone()
            } else { return Err("字段无效".into()); }
        };
        if text.is_empty() { return Err("该字段为空".into()); }
        stash::suppress_text(&text);
        let secs = vault_cfg_num(&cfg, "vault_clip_secs", 20.0).clamp(0.0, 86_400.0);
        #[cfg(windows)]
        {
            let sequence = platform::copy_sensitive_text(&text)?;
            if secs > 0.0 {
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_secs_f64(secs));
                    platform::clear_sensitive_if_sequence(sequence);
                });
            }
        }
        #[cfg(not(windows))]
        {
            let mut cb = arboard::Clipboard::new().map_err(|e| e.to_string())?;
            cb.set_text(text.clone()).map_err(|e| e.to_string())?;
            if secs > 0.0 {
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_secs_f64(secs));
                    if let Ok(mut cb) = arboard::Clipboard::new() {
                        if cb.get_text().map(|t| t == text).unwrap_or(false) { let _ = cb.set_text(String::new()); }
                    }
                });
            }
        }
        vault_touch();
        Ok::<(), String>(())
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn vault_change_password(state: State<'_, AppState>, old_password: String, new_password: String) -> Result<(), String> {
    if new_password.chars().count() < 6 { return Err("新主密码至少 6 位".into()); }
    let cfg = state.cfg_path().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _txn = vault::transaction();
        let text = vault::read_bounded(&vault::vault_path(&cfg))
            .map_err(|_| "还没有密码本".to_string())?;
        let (_k, _s, entries) = vault::decrypt_file(&old_password, &text)
            .map_err(|_| "原主密码不对".to_string())?;
        let salt = vault::random_bytes(16);
        let key = vault::derive_key(&new_password, &salt, vault::ITERS);
        vault::save(&cfg, &key, &salt, &entries)?;
        vault_sync_auto_key(&cfg, &key, &salt);
        let mut st = vault::state().lock().unwrap_or_else(|e| e.into_inner());
        st.key = Some(key); st.entries = entries; st.fails = 0;
        st.last_active_ms = vault::now_ms();
        Ok(())
    }).await.map_err(|e| e.to_string())?
}

/// 导出加密备份（就是 vault.dat 内容，仍需主密码才能打开）
#[tauri::command]
async fn vault_export(app: AppHandle, state: State<'_, AppState>) -> Result<bool, String> {
    let cfg = state.cfg_path().clone();
    let text = {
        let _txn = vault::transaction();
        vault::read_bounded(&vault::vault_path(&cfg))
            .map_err(|_| "还没有密码本".to_string())?
    };
    let app_c = app.clone();
    let picked = tauri::async_runtime::spawn_blocking(move || {
        app_c.dialog().file().set_title("导出密码本加密备份")
            .set_file_name("dazhuang-vault-backup.dat")
            .add_filter("密码本备份", &["dat"])
            .blocking_save_file()
    }).await.map_err(|e| e.to_string())?;
    let Some(fp) = picked else { return Ok(false) };
    let path = fp.into_path().map_err(|e| e.to_string())?;
    std::fs::write(&path, text).map_err(|e| e.to_string())?;
    Ok(true)
}

/// 导入加密备份：验主密码通过才覆盖当前密码本（导入前旧文件留 .bak）
#[tauri::command]
async fn vault_import(app: AppHandle, state: State<'_, AppState>, password: String) -> Result<(), String> {
    let cfg = state.cfg_path().clone();
    let app_c = app.clone();
    let picked = tauri::async_runtime::spawn_blocking(move || {
        app_c.dialog().file().set_title("导入密码本加密备份")
            .add_filter("密码本备份", &["dat"])
            .blocking_pick_file()
    }).await.map_err(|e| e.to_string())?;
    let Some(fp) = picked else { return Err("已取消".into()) };
    let path = fp.into_path().map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let _txn = vault::transaction();
        let text = vault::read_bounded(&path)?;
        let (key, salt, entries) = vault::decrypt_file(&password, &text)
            .map_err(|_| "备份的主密码不对，未导入".to_string())?;
        let dest = vault::vault_path(&cfg);
        if dest.exists() {
            let previous = vault::read_bounded(&dest)?;
            vault::write_private(&dest.with_extension("dat.bak"), previous.as_bytes())?;
        }
        vault::write_private(&dest, text.as_bytes())?;
        vault_sync_auto_key(&cfg, &key, &salt);
        let mut st = vault::state().lock().unwrap_or_else(|e| e.into_inner());
        st.key = Some(key); st.entries = entries; st.fails = 0;
        st.last_active_ms = vault::now_ms();
        Ok(())
    }).await.map_err(|e| e.to_string())?
}

/// 截图/拖入等前端主动入箱（RGBA 原始字节 + 头）。source=shot 时受截图入箱开关门控，
/// 暂停监听时自动入箱全部停（截图自动入箱也算自动）。
#[tauri::command]
async fn stash_add_image(
    app: AppHandle,
    state: State<'_, AppState>,
    request: tauri::ipc::Request<'_>,
) -> Result<bool, String> {
    let tauri::ipc::InvokeBody::Raw(rgba_ref) = request.body() else {
        return Err("图片数据格式错误".to_string());
    };
    let hdr = |k: &str| {
        request
            .headers()
            .get(k)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_string()
    };
    let w: u32 = hdr("x-w").trim().parse().unwrap_or(0);
    let h: u32 = hdr("x-h").trim().parse().unwrap_or(0);
    let source = hdr("x-source");
    let text = config::read(state.cfg_path());
    if !ini_bool(&text, "stash_enabled", true) || ini_bool(&text, "stash_paused", false) {
        return Ok(false);
    }
    if source == "shot" && !ini_bool(&text, "stash_shot", true) {
        return Ok(false);
    }
    let (tmax, imax) = stash_limits_from_ini(&text);
    let cfg = state.cfg_path().clone();
    let rgba = rgba_ref.clone();
    let src = if source.is_empty() { "drop".to_string() } else { source };
    let src2 = src.clone();
    let added = tauri::async_runtime::spawn_blocking(move || {
        stash::add_image_rgba(&cfg, w, h, &rgba, &src2, "", tmax, imax)
    })
    .await
    .map_err(|e| e.to_string())??;
    let is_new = matches!(added, stash::AddResult::New(_));
    if is_new {
        emit_stash_changed_source(&app, "image", &src);
    }
    Ok(is_new)
}

#[tauri::command]
async fn stash_add_files(
    app: AppHandle,
    state: State<'_, AppState>,
    paths: Vec<String>,
) -> Result<serde_json::Value, String> {
    let text = config::read(state.cfg_path());
    if !ini_bool(&text, "stash_enabled", true) {
        return Ok(serde_json::json!({ "added": 0, "errors": ["暂存箱未开启"] }));
    }
    let (tmax, imax) = stash_limits_from_ini(&text);
    let cfg = state.cfg_path().clone();
    let (added, existing, errors) = tauri::async_runtime::spawn_blocking(move || {
        let mut added = 0;
        let mut existing = 0;
        let mut errors = Vec::new();
        // stash12：整批一次全入——本批张数超过图片上限时本批不被淘汰
        // 挤掉（有效上限抬到批大小），下次入箱再按上限淘汰最旧；
        // 单张失败只记 errors 不拖垮整批；同批重复路径去重照常
        let imax_eff = imax.max(paths.len() as u64);
        let mut seen = std::collections::HashSet::new();
        for p in &paths {
            if !seen.insert(p.clone()) { existing += 1; continue; }
            match stash::add_image_file(&cfg, Path::new(p), tmax, imax_eff) {
                Ok(stash::AddResult::New(_)) => added += 1,
                Ok(stash::AddResult::Existing) => existing += 1,
                Err(e) => errors.push(e),
            }
        }
        (added, existing, errors)
    })
    .await
    .map_err(|e| e.to_string())?;
    if added > 0 {
        emit_stash_changed_source(&app, "image", "drop");
    }
    Ok(serde_json::json!({ "added": added, "existing": existing, "errors": errors }))
}

/// 托盘/面板共用：暂停或恢复自动监听，写回 ini 并同步开关。
fn stash_set_paused_impl(app: &AppHandle, paused: bool) {
    let state = app.state::<AppState>();
    let text = config::read(state.cfg_path());
    let updated = config::ini_set(&text, "pet", "stash_paused", if paused { "1" } else { "0" });
    if config::write(state.cfg_path(), &updated).is_err() { return; }
    apply_switches(&state, &updated);
    let payload = serde_json::json!({ "paused": paused });
    for label in ["pet", "panel", "stash"] {
        let _ = app.emit_to(label, "stash-paused", payload.clone());
    }
}

#[tauri::command]
fn stash_set_paused(app: AppHandle, paused: bool) {
    stash_set_paused_impl(&app, paused);
}

const STASH_DRAWER_W: f64 = 340.0;
const STASH_DRAWER_H: f64 = 480.0;

/// 侧边窗定位（stash33 按入口分流，同一函数）：at_cursor=快捷键调用抽屉，
/// 出现在光标右下（溢出翻左/上，钳制光标所在屏工作区）；其余贴桌宠可见像素侧边。
fn side_window_pos(app: &AppHandle, win_w: f64, win_h: f64, at_cursor: bool) -> (f64, f64, f64) {
    let pet = app.get_webview_window("pet");
    let primary = pet
        .as_ref()
        .and_then(|p| p.primary_monitor().ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten());
    let cursor = if at_cursor { platform::cursor_desktop() } else { None };
    // 光标所在屏：含光标的屏优先，无则最近屏（多屏钳制按光标屏，不按桌宠屏）
    let cursor_mon = cursor.and_then(|(cx, cy)| {
        let mons = pet.as_ref().map(|p| collect_monitors(p)).unwrap_or_default();
        mons.iter()
            .find(|m| cx >= m.x && cx < m.x + m.w && cy >= m.y && cy < m.y + m.h)
            .or_else(|| mons.iter().min_by(|a, b| {
                let d = |m: &MonitorRect| {
                    let dx = (m.x - cx).max(cx - (m.x + m.w)).max(0.0);
                    let dy = (m.y - cy).max(cy - (m.y + m.h)).max(0.0);
                    dx * dx + dy * dy
                };
                d(a).partial_cmp(&d(b)).unwrap_or(std::cmp::Ordering::Equal)
            }))
            .map(|m| (m.work_x, m.work_y, m.work_w, m.work_h, m.scale))
    });
    let mon = pet
        .as_ref()
        .and_then(|p| p.current_monitor().ok().flatten())
        .or_else(|| primary.clone());
    let (wx, wy, ww, wh, scale) = if let Some(cm) = cursor_mon {
        cm
    } else if let Some(ref m) = mon {
        let mr = monitor_to_rect(m, primary.as_ref());
        (mr.work_x, mr.work_y, mr.work_w, mr.work_h, mr.scale)
    } else {
        (0.0, 0.0, 1600.0, 900.0, 1.0)
    };
    // Windows 坐标为物理像素、macOS 为逻辑点（monitor_to_rect 已按平台归一），抽屉尺寸同口径
    let unit = if cfg!(windows) { scale } else { 1.0 };
    let dw = win_w * unit;
    let dh = win_h * unit;
    let gap = 6.0 * unit; // 紧贴可见像素外侧
    let (px, py, pw, ph) = pet
        .as_ref()
        .and_then(|p| match (p.outer_position(), p.outer_size()) {
            (Ok(pos), Ok(size)) => {
                let div = if cfg!(windows) { 1.0 } else { scale };
                Some((
                    pos.x as f64 / div,
                    pos.y as f64 / div,
                    size.width as f64 / div,
                    size.height as f64 / div,
                ))
            }
            _ => None,
        })
        .unwrap_or((wx + ww - dw, wy + wh - dh, 0.0, 0.0));
    // 优先贴当前动作可见像素盒（pet 上报锚点），无锚点才贴窗口矩形
    let (px, py, pw, ph) = app
        .state::<AppState>()
        .stash_anchor
        .lock()
        .ok()
        .and_then(|a| *a)
        .filter(|a| a.2 > 0.0 && a.3 > 0.0 && a.0.is_finite() && a.1.is_finite())
        .unwrap_or((px, py, pw, ph));
    if let Some((cx, cy)) = cursor {
        // 光标右下偏移 12，右/下溢出翻到光标左/上，再钳制工作区（不盖任务栏）
        let off = 12.0 * unit;
        let mut x = cx + off;
        if x + dw > wx + ww { x = cx - off - dw; }
        let mut y = cy + off;
        if y + dh > wy + wh { y = cy - off - dh; }
        return (
            x.clamp(wx, (wx + ww - dw).max(wx)),
            y.clamp(wy, (wy + wh - dh).max(wy)),
            scale,
        );
    }
    let right_x = px + pw + gap;
    let left_x = px - gap - dw;
    let x = if right_x + dw <= wx + ww {
        right_x
    } else if left_x >= wx {
        left_x
    } else {
        right_x.clamp(wx, (wx + ww - dw).max(wx))
    };
    let cy = py + ph / 2.0;
    let y = (cy - dh / 2.0).clamp(wy, (wy + wh - dh).max(wy));
    (x, y, scale)
}

/// 侧边小窗（暂存抽屉/系统信息窗）共用打开路径：贴可见像素侧边定位、
/// 已有窗复用否则建窗（失败重试一次）、定位-置顶-显示-再定位、登记
/// 辅助置顶。返回 (窗口, 所在屏 scale, x, y)；焦点/事件由调用方决定
/// （抽屉抢焦点、信息窗不抢）。
#[allow(clippy::too_many_arguments)]
fn open_side_window(
    app: &AppHandle,
    label: &str,
    url: &str,
    title: &str,
    w: f64,
    h: f64,
    focused: bool,
    err_prefix: &str,
    at_cursor: bool,
) -> Result<(WebviewWindow, f64, f64, f64), String> {
    let (x, y, scale) = side_window_pos(app, w, h, at_cursor);
    let win = if let Some(win) = app.get_webview_window(label) {
        win
    } else {
        build_window_retry(app, label, || {
            WebviewWindowBuilder::new(app, label, WebviewUrl::App(url.into()))
                .data_directory(instance::webview_data_dir())
                .background_color(tauri::window::Color(0, 0, 0, 0))
                .title(title)
                .transparent(true)
                .decorations(false)
                .shadow(false)
                .resizable(false)
                .skip_taskbar(true)
                .always_on_top(true)
                .focused(focused)
                .visible(false)
                .inner_size(w, h)
                .build()
        })
        .map_err(|e| format!("{err_prefix}: {e}"))?
    };
    let state = app.state::<AppState>();
    apply_rect_on_window(&win, Some(&state), x, y, w, h);
    set_window_topmost(&win, true);
    let _ = win.show();
    apply_rect_on_window(&win, Some(&state), x, y, w, h);
    #[cfg(windows)]
    if let Ok(hwnd) = win.hwnd() {
        platform::register_aux_topmost(hwnd.0 as isize);
    }
    Ok((win, scale, x, y))
}

fn open_stash_drawer(app: &AppHandle, at_cursor: bool) -> Result<(), String> {
    // 记录打开抽屉前的前台窗口作直达粘贴目标（stash11）；
    // 前台是本应用窗口（面板/桌宠）时不覆盖旧目标
    #[cfg(windows)]
    {
        let fg = platform::foreground_hwnd();
        if fg != 0 {
            let ours = app.webview_windows().values().any(|w| {
                w.hwnd().map(|h| h.0 as isize).unwrap_or(0) == fg
            });
            if !ours {
                app.state::<AppState>()
                    .stash_paste_target
                    .store(fg, Ordering::SeqCst);
            }
        }
    }
    {
        let st = app.state::<AppState>();
        st.stash_drawer_open.store(true, Ordering::SeqCst);
        st.stash_drawer_gen.fetch_add(1, Ordering::SeqCst);
        st.stash_drawer_opened_ms.store(epoch_ms(), Ordering::SeqCst);
    }
    let (win, _scale, _x, _y) = open_side_window(
        app, "stash", "stash.html", "暂存箱",
        STASH_DRAWER_W, STASH_DRAWER_H, true, "打开暂存箱失败", at_cursor,
    )?;
    #[cfg(windows)]
    if let Ok(hwnd) = win.hwnd() {
        platform::bring_topmost_to_front(hwnd.0 as isize);
    }
    let _ = win.set_focus();
    schedule_front_reassert(app, "stash", true);
    let _ = app.emit_to("stash", "stash-open", serde_json::json!({}));
    Ok(())
}

fn close_stash_drawer(app: &AppHandle) {
    {
        let st = app.state::<AppState>();
        st.stash_drawer_open.store(false, Ordering::SeqCst);
        st.stash_drawer_gen.fetch_add(1, Ordering::SeqCst);
    }
    // stash23：抽屉/预览/右键菜单之后桌宠不置顶——关闭时主动重申层级
    // （立即+180ms 两次，盖住焦点洗牌后的延迟重排）
    #[cfg(windows)]
    {
        platform::reassert_pet_layers();
        spawn_delayed(&[180], || {
            platform::reassert_pet_layers();
            true
        });
    }
    if let Some(w) = app.get_webview_window("stash") {
        if w.is_visible().unwrap_or(false) {
            let _ = w.hide();
            let _ = app.emit_to("stash", "stash-closed", serde_json::json!({}));
        }
    }
}

// 抽屉窗创建必须 async：同步命令跑主线程，build() 派回主线程阻塞等待=死锁卡死
// （stash1 右键开抽屉卡死根因，与 set_instances 同型）。锁防连开重复建窗。
static STASH_DRAWER_LOCK: OnceLock<tauri::async_runtime::Mutex<()>> = OnceLock::new();
#[derive(serde::Deserialize)]
struct StashAnchor { x: f64, y: f64, w: f64, h: f64 }

fn stash_store_anchor(app: &AppHandle, anchor: Option<StashAnchor>) {
    if let Some(a) = anchor {
        if a.w > 0.0 && a.h > 0.0 && a.x.is_finite() && a.y.is_finite() {
            if let Ok(mut slot) = app.state::<AppState>().stash_anchor.lock() {
                *slot = Some((a.x, a.y, a.w, a.h));
            }
        }
    }
}

#[tauri::command]
fn stash_set_anchor(app: AppHandle, anchor: StashAnchor) {
    stash_store_anchor(&app, Some(anchor));
}

#[tauri::command]
fn stash_drawer_dragging(app: AppHandle, on: bool) {
    let st = app.state::<AppState>();
    st.stash_drawer_dragging.store(on, Ordering::SeqCst);
    if !on {
        let ms = epoch_ms();
        st.stash_drawer_drag_ended_ms.store(ms, Ordering::SeqCst);
    }
}

#[tauri::command]
async fn stash_open_drawer(app: AppHandle, anchor: Option<StashAnchor>, source: Option<String>) -> Result<(), String> {
    stash_store_anchor(&app, anchor);
    let _g = async_lock(&STASH_DRAWER_LOCK).lock().await;
    open_stash_drawer(&app, source.as_deref() == Some("hotkey"))
}

#[tauri::command]
fn stash_close_drawer(app: AppHandle) {
    close_stash_drawer(&app);
}

#[tauri::command]
async fn stash_toggle_drawer(app: AppHandle, anchor: Option<StashAnchor>, source: Option<String>) -> Result<bool, String> {
    stash_store_anchor(&app, anchor);
    let _g = async_lock(&STASH_DRAWER_LOCK).lock().await;
    let visible = app
        .get_webview_window("stash")
        .map(|w| w.is_visible().unwrap_or(false))
        .unwrap_or(false);
    // 期望开但实际不可见（被钉图/失焦竞态压掉）→ 重开，不反关（stash7）
    let desired = app.state::<AppState>().stash_drawer_open.load(Ordering::SeqCst);
    if desired && visible {
        close_stash_drawer(&app);
        Ok(false)
    } else {
        open_stash_drawer(&app, source.as_deref() == Some("hotkey"))?;
        Ok(true)
    }
}

const SYSINFO_W: f64 = 300.0;
const SYSINFO_H: f64 = 420.0;
static SYSINFO_LOCK: OnceLock<tauri::async_runtime::Mutex<()>> = OnceLock::new();

/// 悬停系统信息窗：贴可见像素侧边（与抽屉同定位），不抢焦点；返回窗口矩形供前端判移开。
#[tauri::command]
async fn sysinfo_open(app: AppHandle, anchor: Option<StashAnchor>) -> Result<serde_json::Value, String> {
    stash_store_anchor(&app, anchor);
    let _g = async_lock(&SYSINFO_LOCK).lock().await;
    let (win, scale, x, y) = open_side_window(
        &app, "sysinfo", "sysinfo.html", "系统信息",
        SYSINFO_W, SYSINFO_H, false, "打开系统信息失败", false,
    )?;
    #[cfg(windows)]
    if let Ok(hwnd) = win.hwnd() {
        platform::bring_topmost_no_activate(hwnd.0 as isize);
    }
    schedule_front_reassert(&app, "sysinfo", true);
    let _ = app.emit_to("sysinfo", "sysinfo-open", serde_json::json!({}));
    let unit = if cfg!(windows) { scale } else { 1.0 };
    Ok(serde_json::json!({ "x": x, "y": y, "w": SYSINFO_W * unit, "h": SYSINFO_H * unit }))
}

#[tauri::command]
fn sysinfo_close(app: AppHandle) {
    if let Some(w) = app.get_webview_window("sysinfo") {
        if w.is_visible().unwrap_or(false) {
            let _ = w.hide();
            let _ = app.emit_to("sysinfo", "sysinfo-closed", serde_json::json!({}));
        }
    }
}

/// 采样仅信息窗显示期间由其 JS 每秒调用；非 Windows 返回 null 前端显示 --。
#[tauri::command]
async fn sysinfo_sample() -> Option<serde_json::Value> {
    #[cfg(windows)]
    {
        tauri::async_runtime::spawn_blocking(platform::sysinfo_sample).await.ok()
    }
    #[cfg(not(windows))]
    {
        None
    }
}

#[tauri::command]
fn quit_app(app: AppHandle) {
    EXITING.store(true, Ordering::SeqCst);
    platform::shutdown_hooks();
    app.exit(0);
}

// 往 exe 同目录的 dazhuang.log 追加一行（前端 debug_log 和 Rust 侧诊断共用）
fn log_line(config_path: &std::path::Path, msg: &str) {
    use std::io::Write;
    let path = config_path
        .parent()
        .map(|p| p.join("dazhuang.log"))
        .unwrap_or_else(|| std::env::temp_dir().join(format!("dazhuang-{}.log", instance::key())));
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

#[tauri::command]
fn debug_log(state: State<AppState>, msg: String) {
    log_line(state.cfg_path(), &msg);
}

/// 原生拖放目标回调的 AppHandle（stash14）：IDropTarget::Drop 在 UI 线程
/// 同步回调，这里直接入箱并通知前端，不再依赖 WebView drag-drop 事件。
static DROP_APP: OnceLock<AppHandle> = OnceLock::new();

fn drop_diag(app: &AppHandle, msg: &str) {
    let state = app.state::<AppState>();
    let dev = std::fs::read_to_string(state.cfg_path())
        .map(|t| ini_bool(&t, "dev_overlay", false))
        .unwrap_or(false);
    if dev {
        log_line(state.cfg_path(), &format!("drop-diag {msg}"));
    }
}

fn on_native_drop(phase: &str, label: &str, paths: &[String]) {
    let Some(app) = DROP_APP.get() else { return };
    drop_diag(app, &format!("phase={phase} label={label} paths={}", paths.len()));
    if phase != "drop" {
        return;
    }
    let state = app.state::<AppState>();
    // 落点把关：提示（可见像素命中）最近 1.2 秒内亮过才入箱；
    // 全程透明区松手不入（与前端 dropInAccept 同口径，宽限放宽防竞态）
    let hover_at = state
        .drop_hover_at
        .lock()
        .ok()
        .and_then(|m| m.get(label).copied())
        .unwrap_or(0);
    let accept = hover_at > 0 && epoch_ms().saturating_sub(hover_at) <= 1200;
    let text = config::read(state.cfg_path());
    let stash_on = ini_bool(&text, "stash_enabled", true);
    drop_diag(app, &format!("drop accept={accept} stash_on={stash_on} hover_age_ms={}",
        epoch_ms().saturating_sub(hover_at)));
    if !accept || !stash_on || paths.is_empty() {
        let _ = app.emit_to(label, "drop-result", serde_json::json!({
            "accepted": false, "added": 0, "existing": 0, "errors": []
        }));
        return;
    }
    let (tmax, imax) = stash_limits_from_ini(&text);
    let imax_eff = imax.max(paths.len() as u64);
    let cfg = state.cfg_path().clone();
    let mut added = 0u64;
    let mut existing = 0u64;
    let mut errors: Vec<String> = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for p in paths {
        if !seen.insert(p.clone()) { existing += 1; continue; }
        match stash::add_image_file(&cfg, Path::new(p), tmax, imax_eff) {
            Ok(stash::AddResult::New(_)) => added += 1,
            Ok(stash::AddResult::Existing) => existing += 1,
            Err(e) => errors.push(e),
        }
    }
    drop_diag(app, &format!("drop added={added} existing={existing} errors={errors:?}"));
    if added > 0 {
        emit_stash_changed_source(app, "image", "drop");
    }
    let _ = app.emit_to(label, "drop-result", serde_json::json!({
        "accepted": true, "added": added, "existing": existing, "errors": errors
    }));
}

/// 给一只桌宠窗注册原生拖放目标（必须在 UI 线程调用）
fn register_native_drop(app: &AppHandle, win: &WebviewWindow) {
    let _ = DROP_APP.set(app.clone());
    platform::set_drop_callback(on_native_drop);
    #[cfg(windows)]
    if let Ok(hwnd) = win.hwnd() {
        let diag = platform::register_drop_target(hwnd.0 as isize, win.label());
        drop_diag(app, &format!("register label={} {diag}", win.label()));
    }
}

fn spawn_poller(app: AppHandle) {
    std::thread::spawn(move || {
        let mut last_ignore: HashMap<String, bool> = HashMap::new();
        let mut lbtn_prev = false;
        // 每只桌宠各自记录「按下这一刻是否压在人物本体上」
        let mut press_inside: HashMap<String, bool> = HashMap::new();
        let mut prev_cursor_btn: Option<(f64, f64, bool)> = None;
        let mut prev_dragging: HashMap<String, bool> = HashMap::new();
        let mut prev_rects: HashMap<String, (i32, i32, u32, u32)> = HashMap::new();
        let mut z_tick: u32 = 0;
        let mut sleep_ms: u64 = 33;
        let mut last_any_visible: Option<bool> = None;
        let mut prev_any_inside = false;
        let mut prev_drop_hover: HashMap<String, bool> = HashMap::new();
        let mut z_diag_tick: u32 = 0;
        loop {
            std::thread::sleep(Duration::from_millis(sleep_ms));
            let state = app.state::<AppState>();
            let wins: Vec<WebviewWindow> = app
                .webview_windows()
                .into_values()
                .filter(|w| w.label().starts_with("pet"))
                .collect();
            if wins.is_empty() {
                if last_any_visible != Some(false) {
                    last_any_visible = Some(false);
                    platform::set_pet_visible(false);
                }
                last_ignore.clear();
                press_inside.clear();
                prev_cursor_btn = None;
                prev_rects.clear();
                sleep_ms = 200;
                continue;
            }
            let mut visible_wins: Vec<(String, WebviewWindow)> = Vec::with_capacity(wins.len());
            for win in wins {
                let label = win.label().to_string();
                if win.is_visible().unwrap_or(false) {
                    visible_wins.push((label, win));
                } else {
                    last_ignore.remove(&label);
                    press_inside.remove(&label);
                    prev_rects.remove(&label);
                }
            }
            if visible_wins.is_empty() {
                if last_any_visible != Some(false) {
                    last_any_visible = Some(false);
                    platform::set_pet_visible(false);
                }
                prev_cursor_btn = None;
                sleep_ms = 200;
                continue;
            }
            if last_any_visible != Some(true) {
                last_any_visible = Some(true);
                platform::set_pet_visible(true);
            }
            sleep_ms = 33;
            z_tick = z_tick.wrapping_add(1);
            #[cfg(windows)]
            {
                let pin_top = platform::pin_topmost();
                let step = if pin_top { 1 } else { 2 };
                if z_tick % step == 0 {
                    for (_, win) in visible_wins.iter() {
                        if let Ok(pet_hwnd) = win.hwnd() {
                            if pin_top {
                                platform::ensure_pin_topmost(pet_hwnd.0 as isize);
                            } else {
                                platform::ensure_above_taskbar(pet_hwnd.0 as isize, platform::taskbar_guard(),
                                );
                            }
                        }
                    }
                }
            }
            let Some((cx, cy)) = platform::cursor_desktop() else {
                continue;
            };
            let dragging_map = state
                .dragging
                .lock()
                .ok()
                .map(|m| m.clone())
                .unwrap_or_default();
            #[cfg(windows)]
            let btn_now = platform::lbutton_down() || platform::rbutton_down();
            #[cfg(not(windows))]
            let btn_now = platform::lbutton_down();

            let mut cur_rects: HashMap<String, (i32, i32, u32, u32)> =
                HashMap::with_capacity(visible_wins.len());
            for (label, win) in visible_wins.iter() {
                if let (Ok(p), Ok(s)) = (win.outer_position(), win.outer_size()) {
                    cur_rects.insert(label.clone(), (p.x, p.y, s.width, s.height));
                }
            }
            let hit_dirty = state.hit_dirty.swap(false, Ordering::AcqRel);
            let cursor_unchanged = prev_cursor_btn
                .map(|(px, py, pb)| {
                    (cx - px).abs() < 0.5 && (cy - py).abs() < 0.5 && btn_now == pb
                })
                .unwrap_or(false);
            if !hit_dirty
                && cursor_unchanged
                && dragging_map == prev_dragging
                && cur_rects == prev_rects
            {
                sleep_ms = if prev_any_inside { 10 } else { 33 };
                continue;
            }
            prev_cursor_btn = Some((cx, cy, btn_now));
            prev_dragging = dragging_map.clone();
            prev_rects = cur_rects.clone();

            let pressed_now = btn_now && !lbtn_prev;
            let mut claimed = false;
            let mut any_cursor_inside = false;
            for (label, win) in visible_wins.iter() {
                if dragging_map.get(label).copied().unwrap_or(false) {
                    any_cursor_inside = true;
                    if last_ignore.get(label) != Some(&false) {
                        if win.set_ignore_cursor_events(false).is_ok() {
                            #[cfg(windows)]
                            if let Ok(hwnd) = win.hwnd() {
                                let h = hwnd.0 as isize;
                                let _ = win.run_on_main_thread(move || {
                                    platform::refresh_window_frame(h);
                                });
                            }
                            last_ignore.insert(label.clone(), false);
                        }
                    }
                    continue;
                }
                let Some(&(px, py, pw, ph)) = cur_rects.get(label) else {
                    continue;
                };
                let div = if cfg!(windows) {
                    1.0
                } else {
                    win.scale_factor().unwrap_or(1.0)
                };
                let wx = px as f64 / div;
                let wy = py as f64 / div;
                let ww = pw as f64 / div;
                let wh = ph as f64 / div;
                let lx = cx - wx;
                let ly = cy - wy;
                let inside = lx >= 0.0 && ly >= 0.0 && lx < ww && ly < wh;
                if inside {
                    any_cursor_inside = true;
                }
                let mut opaque = false;
                if inside {
                    if let Ok(hit) = state.hit.lock() {
                        if let Some(h) = hit.get(label) {
                            if h.w > 0 && h.h > 0 && !h.cells.is_empty() {
                                let gx = ((lx / ww.max(1.0)) * h.w as f64)
                                    .floor()
                                    .max(0.0)
                                    .min(h.w as f64 - 1.0) as usize;
                                let gy = ((ly / wh.max(1.0)) * h.h as f64)
                                    .floor()
                                    .max(0.0)
                                    .min(h.h as f64 - 1.0) as usize;
                                opaque = h
                                    .cells
                                    .get(gy * h.w as usize + gx)
                                    .copied()
                                    .unwrap_or(0)
                                    == 1;
                            }
                        }
                    }
                }
                let lbtn = btn_now;
                if pressed_now {
                    let take = opaque && !claimed;
                    if take {
                        claimed = true;
                    }
                    press_inside.insert(label.clone(), take);
                }
                let held_inside = press_inside.get(label).copied().unwrap_or(false);
                // 外部拖拽（从资源管理器拖图片文件进来，stash11）：按下不在
                // 人物上、按住中光标进入桌宠窗口矩形时临时取消穿透，
                // 否则 OLE 拖放目标永远选不中桌宠、直接穿透到下面窗口，
                // Tauri drag-enter/drop 事件根本不触发。源应用持有鼠标捕获，
                // 取消穿透不会抢点击；拖离/松手恢复像素穿透。
                // stash12：提示只在人物可见像素（opaque）上出现，
                // 透明区不提示（kaiwen 明确要求）。
                // stash13：取消穿透（drop_arm）提前到光标进入窗口矩形——
                // stash12 等光标压到可见像素才取消穿透，OLE 拖放目标来不及
                // 重新命中注册，用户一松手落点仍归下面窗口，单张也拖不进去。
                // 提前取消只为给 OLE 注册留出移动距离；透明区松手是否入箱
                // 由前端按提示状态把关（dropInAccept），透明区仍不入箱。
                let drop_hover = lbtn
                    && !held_inside
                    && opaque
                    && state.stash_on.load(Ordering::Relaxed);
                let drop_arm = lbtn
                    && !held_inside
                    && inside
                    && state.stash_on.load(Ordering::Relaxed);
                if drop_hover {
                    if let Ok(mut m) = state.drop_hover_at.lock() {
                        m.insert(label.clone(), epoch_ms());
                    }
                }
                if prev_drop_hover.get(label).copied().unwrap_or(false) != drop_hover {
                    prev_drop_hover.insert(label.clone(), drop_hover);
                    let _ = app.emit_to(
                        label,
                        "drop-hover",
                        serde_json::json!({ "on": drop_hover, "label": label }),
                    );
                }
                // 按住期间只认「按下那一刻是否压在人物上」：拖拽时窗口跟着光标跑，
                // 光标必然会有几帧落在人物轮廓外，若这时按当前像素判穿透，
                // 窗口立刻变成点击穿透，前端收不到 pointermove/pointerup，人就彻底拖不动了
                // stash17: 截图编辑期主桌宠在编辑窗之上可见，但必须全
                // 穿透，否则人物身体挡住框选/标注落点
                let ignore = if platform::shot_editing() && label == "pet" {
                    true
                } else if drop_arm {
                    false
                } else if lbtn {
                    !held_inside
                } else {
                    !opaque
                };
                if last_ignore.get(label) != Some(&ignore) {
                    if win.set_ignore_cursor_events(ignore).is_ok() {
                        #[cfg(windows)]
                        if let Ok(hwnd) = win.hwnd() {
                            let h = hwnd.0 as isize;
                            let _ = win.run_on_main_thread(move || {
                                platform::refresh_window_frame(h);
                            });
                        }
                        let _ = app.emit_to(
                            label,
                            "hover",
                            serde_json::json!({ "inside": !ignore, "label": label }),
                        );
                        last_ignore.insert(label.clone(), ignore);
                    }
                }
            }
            prev_any_inside = any_cursor_inside;
            sleep_ms = if any_cursor_inside { 10 } else { 33 };
            lbtn_prev = btn_now;
            if !btn_now {
                press_inside.clear();
                for (label, on) in prev_drop_hover.iter_mut() {
                    if *on {
                        *on = false;
                        let _ = app.emit_to(
                            label.as_str(),
                            "drop-hover",
                            serde_json::json!({ "on": false, "label": label }),
                        );
                    }
                }
            }
            // 开发者模式开时每约 2 秒落一行 Z 序诊断（stash11 可判读证据）
            #[cfg(windows)]
            {
                z_diag_tick = z_diag_tick.wrapping_add(1);
                if z_diag_tick % 60 == 0 {
                    let dev = std::fs::read_to_string(state.cfg_path())
                        .map(|t| ini_bool(&t, "dev_overlay", false))
                        .unwrap_or(false);
                    if dev {
                        log_line(state.cfg_path(), &format!("z-diag {}", platform::z_diag()));
                    }
                }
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
        let state = win.app_handle().try_state::<AppState>();
        let mons = collect_monitors_cached(win, state.as_deref());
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
    let state = win.app_handle().try_state::<AppState>();
    let mons = collect_monitors_cached(win, state.as_deref());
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
            let follow = app.state::<AppState>().follow_on.load(Ordering::Relaxed);
            let sleep_ms = if cfg!(windows) {
                if follow { 150 } else { 400 }
            } else if follow {
                500
            } else {
                1500
            };
            std::thread::sleep(Duration::from_millis(sleep_ms));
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

            // stash17: 截图编辑进行中整轮跳过——fg 判定排除自家进程，
            // 实际 fg=None 会发 seat 把桌宠拉到任务栏/自由落体、
            // 发 fullscreen-off。
            if platform::shot_editing() {
                continue;
            }
            let fg = platform::foreground_info();
            let same_mon = match (&fg, &pet_mr) {
                (Some(info), Some(pm)) => fg_same_monitor(&win, info, pm),
                _ => true,
            };

            // 全屏判定必须包含已自动隐藏的桌宠窗口：若只看可见窗口，
            // pin off 时隐藏后 pet_wins 为空 -> 误判退出全屏 -> 显示 ->
            // 再次判定全屏 -> 隐藏，形成规律闪烁（TG 全屏看图复现）。
            let pet_wins: Vec<WebviewWindow> = app
                .webview_windows()
                .into_iter()
                .filter(|(lbl, _)| lbl.starts_with("pet"))
                .map(|(_, w)| w)
                .collect();
            let is_fs = match &fg {
                Some(info) => pet_wins.iter().any(|pw| {
                    let pm_opt = pw
                        .current_monitor()
                        .ok()
                        .flatten()
                        .or_else(|| primary.clone())
                        .map(|m| monitor_to_rect(&m, primary.as_ref()));
                    let Some(pm) = pm_opt else { return false };
                    if !fg_same_monitor(pw, info, &pm) {
                        return false;
                    }
                    if cfg!(windows) {
                        info.is_fullscreen
                    } else {
                        let r = info.rect;
                        (r.2 - pm.w).abs() <= 2.0
                            && (r.3 - pm.h).abs() <= 2.0
                            && (r.0 - pm.x).abs() <= 2.0
                            && (r.1 - pm.y).abs() <= 2.0
                    }
                }),
                None => false,
            };

            // stash27：全屏中前台变成临时浮层（开始菜单/任务视图/自家面板/
            // 输入法小窗）不算退出全屏。旧实现 foreground_info=None 直接清
            // 标志+发 fullscreen-off，桌宠重新显示盖游戏、浮层关后又误报
            // 进入。桌面/任务栏/普通应用前台不属临时浮层，照常清标志。
            if fullscreen && !is_fs && platform::foreground_is_transient() {
                continue;
            }
            if is_fs != fullscreen {
                fullscreen = is_fs;
                let fs_payload = serde_json::json!({ "on": fullscreen });
                for (label, w) in app.webview_windows() {
                    if label.starts_with("pet") {
                        let _ = w.emit("fullscreen", fs_payload.clone());
                    }
                }
            }
            if is_fs {
                last = None;
                prev_fg_id = 0;
                continue;
            }
            if !follow && last.is_some() {
                prev_fg_id = 0;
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
            // 无条件更新：旧实现 fg 为桌面(0) 时不更新，prev 指向已关闭窗口，
            // 之后用户切到任何新窗口都会再误报一次 gone，把新窗口误判为
            // 「掉落后不自动跳过去」的目标，吸附跟随就此卡死
            prev_fg_id = fg_id;
            let (rect, work, is_taskbar) = if let (true, Some(pm)) = (gone, pet_mr.as_ref()) {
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
                let _ = app.emit_to("pet", "seat", payload);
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
    // macOS/Linux：无事件驱动监听，900ms 轮询（既有路线）。暂存与提醒同口径：
    // 文字优先，文字为空才看图片；刚开启时当前内容只做基线不入箱。
    std::thread::spawn(move || {
        let mut cb = arboard::Clipboard::new().ok();
        let mut last = String::new();
        let mut last_img_hash = String::new();
        let mut was_on = false;
        loop {
            std::thread::sleep(Duration::from_millis(900));
            let st = app.state::<AppState>();
            let on = st.clip_on.load(Ordering::Relaxed);
            if !on {
                was_on = false;
                continue;
            }
            if cb.is_none() {
                cb = arboard::Clipboard::new().ok();
            }
            let Some(ref mut c) = cb else { continue };
            let text = c.get_text().map(|t| t.trim().to_string()).unwrap_or_default();
            if !was_on {
                last = text;
                if let Ok(img) = c.get_image() {
                    use sha2::Digest;
                    let mut h = sha2::Sha256::new();
                    h.update(&img.bytes);
                    last_img_hash = hex::encode(h.finalize());
                }
                was_on = true;
                continue;
            }
            let stash_on = st.stash_on.load(Ordering::Relaxed);
            let tmax = st.stash_text_max.load(Ordering::Relaxed);
            let imax = st.stash_image_max.load(Ordering::Relaxed);
            if !text.is_empty() {
                if text != last {
                    last = text.clone();
                    if stash_on && st.stash_text_on.load(Ordering::Relaxed) {
                        stash_clipboard_text(&app, st.cfg_path(), &text, tmax, imax);
                    }
                    if text.chars().count() <= 500 && !stash::is_suppressed(&text) {
                        if let Some(pet) = app.get_webview_window("pet") {
                            let _ = pet.emit("clip", serde_json::json!({ "text": text }));
                        }
                    }
                }
                continue;
            }
            // 文字为空才看图片（Word 等图文混排不误存图片）
            if stash_on && st.stash_image_on.load(Ordering::Relaxed) {
                if let Ok(img) = c.get_image() {
                    use sha2::Digest;
                    let mut h = sha2::Sha256::new();
                    h.update(&img.bytes);
                    let hash = hex::encode(h.finalize());
                    if hash != last_img_hash {
                        last_img_hash = hash;
                        stash_clipboard_image(
                            &app,
                            st.cfg_path(),
                            img.width as u32,
                            img.height as u32,
                            &img.bytes,
                            tmax,
                            imax,
                        );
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
            // 桌宠隐藏时不轮询音量（OSD 本来也不会显示），省掉无谓 COM 调用
            let pet_visible = app
                .get_webview_window("pet")
                .and_then(|w| w.is_visible().ok())
                .unwrap_or(false);
            if !pet_visible {
                continue;
            }
            if let Some(pct) = platform::volume_pct() {
                if (pct - last).abs() >= 1.0 {
                    last = pct;
                    let _ = app.emit_to("pet", "volume", serde_json::json!({ "pct": pct }));
                }
            }
        }
    });
}

#[cfg(windows)]
fn spawn_audio(app: AppHandle) {
    std::thread::spawn(move || {
        // 有声音时 300ms 实时追踪；连续静音时节流为 1.5s 发一次心跳（远小于前端 AUDIO_LOST = 2.5s），
        // 桌宠隐藏或关掉听歌开关时不采 COM 音频接口
        let mut fails = 0u32;
        let mut silent_ticks = 5u32;
        let mut was_loud = false;
        loop {
            std::thread::sleep(Duration::from_millis(300));
            let pet_visible = app
                .get_webview_window("pet")
                .and_then(|w| w.is_visible().ok())
                .unwrap_or(false);
            if !pet_visible || !app.state::<AppState>().music_on.load(Ordering::Relaxed) {
                fails = 0;
                silent_ticks = 5;
                was_loud = false;
                continue;
            }
            let peak = platform::audio_peak();
            if peak.is_none() {
                fails += 1;
                if fails % 3 == 0 {
                    platform::audio_reset();
                }
            } else {
                fails = 0;
            }
            let val = peak.unwrap_or(0.0);
            if val > 0.0005 {
                was_loud = true;
                silent_ticks = 0;
                let _ = app.emit_to("pet", "audio", serde_json::json!({ "peak": val }));
            } else {
                silent_ticks += 1;
                if was_loud || silent_ticks >= 5 {
                    was_loud = false;
                    silent_ticks = 0;
                    let _ = app.emit_to("pet", "audio", serde_json::json!({ "peak": 0.0 }));
                }
            }
        }
    });
}

#[cfg(not(windows))]
fn spawn_audio(_app: AppHandle) {}

/// 电源状态采样（stash8，stash26 提速）：2 秒查一次、状态变化立刻发
/// power-state 给主宠，无变化 30 秒心跳一次（低电量百分比靠心跳更新）。
/// 旧实现 30 秒一发，插拔后最长等 30 秒人物才反应、快插快拔直接漏掉
/// 跃迁，体感就是「没反应」。GetSystemPowerStatus 是廉价系统调用，
/// 2 秒一次开销可忽略。跃迁判定在前端 shared/power_react。
/// 无电池台式机 present=false 前端不触发；非 Windows 无实现不发。
#[cfg(any(windows, target_os = "macos"))]
fn spawn_power_watch(app: AppHandle) {
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(2));
        let mut last: Option<serde_json::Value> = None;
        let mut since_emit = 0u32;
        loop {
            let cur = platform::power_state();
            since_emit += 1;
            if last.as_ref() != Some(&cur) || since_emit >= 15 {
                let _ = app.emit_to("pet", "power-state", cur.clone());
                last = Some(cur);
                since_emit = 0;
            }
            std::thread::sleep(Duration::from_secs(2));
        }
    });
}
#[cfg(not(any(windows, target_os = "macos")))]
fn spawn_power_watch(_app: AppHandle) {}

/// 轮询桌面新出现的文件夹 → folder-new 事件（peek_folder 开着才扫）
fn spawn_folder_watch(app: AppHandle) {
    std::thread::spawn(move || {
        let mut dirs: Vec<PathBuf> = Vec::new();
        if let Some(d) = platform::known_folder_path("desktop") {
            let canon = d.canonicalize().unwrap_or_else(|_| d.clone());
            if d.is_dir() && !dirs.contains(&canon) {
                dirs.push(canon);
            }
        }
        // OneDrive 重定向桌面优先，其次个人/公用桌面；去重
        for var in ["OneDrive", "OneDriveConsumer", "OneDriveCommercial", "USERPROFILE", "PUBLIC"] {
            if let Ok(root) = std::env::var(var) {
                let d = PathBuf::from(root).join("Desktop");
                // 按规范化路径去重（重定向桌面与个人桌面可能是同一目录）
                let canon = d.canonicalize().unwrap_or_else(|_| d.clone());
                if d.is_dir() && !dirs.contains(&canon) {
                    dirs.push(canon);
                }
            }
        }
        if let Ok(home) = std::env::var("HOME") {
            let d = PathBuf::from(home).join("Desktop");
            if d.is_dir() && !dirs.contains(&d) {
                dirs.push(d);
            }
        }
        let mut known: HashMap<PathBuf, std::collections::HashSet<String>> = HashMap::new();
        let mut seeded = false;
        loop {
            std::thread::sleep(Duration::from_millis(1200));
            if !app.state::<AppState>().peek_folder.load(Ordering::Relaxed) {
                // 开关关着：不扫桌面；重新打开时重新播种，已有文件夹不误报新建
                seeded = false;
                known.clear();
                continue;
            }
            for d in dirs.iter() {
                let mut cur: std::collections::HashSet<String> = Default::default();
                if let Ok(rd) = std::fs::read_dir(d) {
                    for e in rd.flatten() {
                        if e.path().is_dir() {
                            cur.insert(e.file_name().to_string_lossy().to_string());
                        }
                    }
                }
                let prev = known.entry(d.clone()).or_default();
                if seeded {
                    for name in cur.iter() {
                        if !prev.contains(name) {
                            // 改名/移动进桌面的旧文件夹创建时间很旧，不算新建；
                            // 取不到创建时间时保守上报
                            let fresh = std::fs::metadata(d.join(name))
                                .and_then(|m| m.created())
                                .map(|t| {
                                    t.elapsed()
                                        .map(|e| e < Duration::from_secs(20))
                                        .unwrap_or(true)
                                })
                                .unwrap_or(true);
                            if fresh {
                                if let Some(pet) = app.get_webview_window("pet") {
                                    let _ = pet.emit(
                                        "folder-new",
                                        serde_json::json!({
                                            "dir": d.to_string_lossy().to_string(),
                                            "name": name
                                        }),
                                    );
                                }
                            }
                        }
                    }
                }
                *prev = cur;
            }
            seeded = true;
        }
    });
}

pub fn run() {
    // 更新助手副本（自复制改名）只负责等旧进程退出后拉起安装器，
    // 必须在任何初始化之前拦截，否则会多开一个桌宠实例。
    if updater::maybe_run_update_helper() {
        return;
    }
    // 按 exe 文件夹单实例：同文件夹已有实例时把召唤/唤起发给它就退出
    // （不碰配置与 WebView2）；不同文件夹各开各的，互不影响。
    let startup_summon = summon_arg(&std::env::args().collect::<Vec<_>>());
    if instance::acquire(startup_summon.clone(), on_instance_message) {
        return;
    }
    // 没有 WebView2 运行库的电脑先给中文提示并自动安装（先加载代理配置以兼容内网/代理环境）
    #[cfg(windows)]
    {
        let boot_cfg = config::read(&config::resolve());
        let proxy_mode = config::ini_get(&boot_cfg, "pet", "proxy_mode")
            .unwrap_or_else(|| "system".to_string());
        let proxy_url = config::ini_get(&boot_cfg, "pet", "proxy_url").unwrap_or_default();
        updater::set_proxy(proxy_mode, proxy_url);
        platform::ensure_webview2();
    }
    tauri::Builder::default()
        .manage(AppState::new())
        .register_asynchronous_uri_scheme_protocol("petchar", |ctx, req, responder| {
            let dir = ctx.app_handle().state::<AppState>().chars_dir().clone();
            tauri::async_runtime::spawn_blocking(move || {
                responder.respond(characters::serve_protocol(&dir, req));
            });
        })
        .register_uri_scheme_protocol("petshot", |ctx, req| {
            let state = ctx.app_handle().state::<AppState>();
            serve_shot_protocol(&state, req)
        })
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
            set_pets_hidden,
            cursor_pos,
            sock_prepare,
            sock_start,
            sock_move,
            sock_hide,
            sock_take_pending,
            sock_take_preload,
            open_panel,
            set_panel_title,
            close_panel,
            set_panel_prefill,
            take_panel_prefill,
            register_hotkey,
            get_autostart,
            set_autostart,
            check_update,
            proxy_fetch,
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
            delete_character_asset,
            rename_character,
            delete_character,
            reset_builtin_character,
            open_characters_dir,
            get_export_dir,
            set_export_dir,
            pick_export_dir,
            save_export_file,
            open_calibrator,
            destroy_calibrator,
            fx_show,
            fx_hide,
            fx_set_ignore,
            fx_send,
            fx_take_pending,
            lbutton_down,
            start_shot,
            take_shot_data,
            release_shot_raw,
            close_shot,
            pin_shot,
            pin_take,
            pin_close,
            pin_zoom,
            open_path,
            run_ring_command,
            pick_path,
            get_path_icon,
            save_shot_file,
            copy_image,
            set_summon_menu,
            set_taskbar_guard,
            set_dock_target,
            inst_report,
            inst_peers,
            set_instances,
            register_shot_hotkey,
            register_stash_hotkey,
            stash_list,
            stash_image_data,
            stash_copy,
            stash_copy_paste,
            vault_status,
            vault_setup,
            vault_unlock,
            vault_set_lock_mins,
            vault_lock,
            vault_list,
            vault_save_entry,
            vault_delete,
            vault_copy,
            vault_change_password,
            vault_export,
            vault_import,
            stash_delete,
            stash_pin,
            stash_clear,
            stash_set_dir,
            stash_pick_dir,
            stash_add_image,
            stash_add_files,
            stash_set_paused,
            stash_open_drawer,
            stash_set_anchor,
            stash_drawer_dragging,
            stash_close_drawer,
            stash_toggle_drawer,
            stash_drag_out,
            sysinfo_open,
            sysinfo_close,
            sysinfo_sample,
            quit_app,
            debug_log
        ])
        .setup(move |app| {
            let handle = app.handle().clone();
            let _ = APP_HANDLE.set(handle.clone());
            // 主宠窗口改代码创建（原 tauri.conf.json 静态窗口）：WebView2
            // 数据目录要按 exe 文件夹分开，静态配置给不了动态路径。
            // 属性与原配置逐项一致。
            let _ = WebviewWindowBuilder::new(&handle, "pet", WebviewUrl::App("pet.html".into()))
                .data_directory(instance::webview_data_dir())
                .title("大壮")
                .inner_size(220.0, 460.0)
                .transparent(true)
                .decorations(false)
                .shadow(false)
                .always_on_top(true)
                .skip_taskbar(true)
                .resizable(false)
                .focused(false)
                .visible(false)
                .build();
            // 启动期间排队的第二实例消息等前端监听就绪再发（同 startup_summon）
            let queued: Vec<Option<String>> = PENDING_INSTANCE_MSGS
                .lock()
                .map(|mut q| q.drain(..).collect())
                .unwrap_or_default();
            if !queued.is_empty() {
                let h = handle.clone();
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_millis(2500));
                    for summon in queued {
                        dispatch_instance_message(&h, summon);
                    }
                });
            }
            let state = handle.state::<AppState>();
            let path = state.cfg_path().clone();
            if let Some(dir) = path.parent() {
                let _ = std::fs::create_dir_all(dir);
                let _ = std::fs::remove_file(dir.join("summon.cmd"));
            }
            if !path.exists() {
                let _ = std::fs::write(&path, "");
            }
            let _ = std::fs::create_dir_all(state.chars_dir());
            std::thread::spawn(updater::cleanup_stale_temp);
            let text = config::read(&path);
            let accel = config::ini_get(&text, "pet", "hide_key")
                .unwrap_or_else(|| "Ctrl+Alt+H".to_string());
            let stash_dir_cfg = config::ini_get(&text, "pet", "stash_dir").unwrap_or_default();
            stash::set_dir_override(if stash_dir_cfg.trim().is_empty() { None }
                else { Some(PathBuf::from(stash_dir_cfg.trim())) });
            apply_switches(&state, &text);
            if ini_bool(&text, "stash_enabled", true) {
                let (text_max, image_max) = stash_limits_from_ini(&text);
                stash::apply_limits(state.cfg_path(), text_max, image_max);
            }
            register_hotkey_impl(&handle, Some(&state), &accel);
            if ini_bool(&text, "shot_enabled", false) {
                let shot_accel = config::ini_get(&text, "pet", "shot_key")
                    .unwrap_or_else(|| "Ctrl+Alt+S".to_string());
                let _ = register_shot_hotkey(handle.clone(), state, shot_accel);
            }
            if ini_bool(&text, "stash_enabled", true) {
                let stash_accel = config::ini_get(&text, "pet", "stash_key")
                    .unwrap_or_else(|| "Alt+V".to_string());
                if !stash_accel.trim().is_empty() {
                    let _ = register_stash_hotkey(handle.clone(), handle.state::<AppState>(), stash_accel);
                }
            }
            #[cfg(windows)]
            {
                platform::set_taskbar_guard(ini_bool(&text, "taskbar_guard", true));
                // 右键召唤菜单是全局单份注册表：只由第一个大壮自动注册，
                // 后开的其他文件夹实例不覆盖（面板里手动切换仍可改指向）
                if ini_bool(&text, "summon_menu", false) && instance::is_primary() {
                    let _ = set_summon_menu(true);
                }
            }
            // 开机自启只在首次运行（ini 里还没有 autostart 键）按默认开启一次；
            // 之后以系统实际状态为准，不再每次启动把用户在系统设置里的禁用改回去，
            // 也不主动 disable。用户在面板切换时由 set_autostart 写注册表。
            if config::ini_get(&text, "pet", "autostart").is_none() && instance::is_primary() {
                use tauri_plugin_autostart::ManagerExt;
                let manager = handle.autolaunch();
                if !manager.is_enabled().unwrap_or(false) {
                    let _ = manager.enable();
                }
                let actual = if manager.is_enabled().unwrap_or(false) { "1" } else { "0" };
                let updated = config::ini_set(&text, "pet", "autostart", actual);
                let _ = config::write(&path, &updated);
            }
            spawn_poller(handle.clone());
            spawn_follow(handle.clone());
            spawn_clipboard(handle.clone());
            spawn_volume(handle.clone());
            spawn_audio(handle.clone());
            spawn_power_watch(handle.clone());
            spawn_folder_watch(handle.clone());
            if let Some(target) = startup_summon.clone() {
                // 本进程就是主实例且带 --summon 启动：等前端监听就绪再发
                let h = handle.clone();
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_millis(2500));
                    emit_summon(&h, &target);
                });
            }
            #[cfg(windows)]
            {
                platform::start_keyboard_hook(handle.clone());
                let pet_hwnd = handle
                    .get_webview_window("pet")
                    .and_then(|w| w.hwnd().ok())
                    .map(|h| h.0 as isize)
                    .unwrap_or(0);
                if pet_hwnd != 0 {
                    if !platform::pin_topmost() {
                        platform::demote_from_topmost(pet_hwnd);
                    }
                    platform::start_zorder_guard(pet_hwnd);
                    if let Some(w) = handle.get_webview_window("pet") {
                        register_native_drop(&handle, &w);
                    }
                }
            }
            #[cfg(not(windows))]
            if !platform::pin_topmost() {
                if let Some(w) = handle.get_webview_window("pet") {
                    let _ = w.set_always_on_top(false);
                }
            }
            // 系统托盘（桌面版）
            {
                let recall_item = MenuItem::with_id(app, "recall", "叫回大壮", true, None::<&str>)?;
                let open_settings = MenuItem::with_id(app, "open-panel-home", "设置", true, None::<&str>)?;
                let stash_item = MenuItem::with_id(app, "open-stash", "暂存箱", true, None::<&str>)?;
                let stash_paused_init = handle.state::<AppState>().stash_paused.load(Ordering::Relaxed);
                let stash_pause_item = CheckMenuItem::with_id(
                    app,
                    "stash-pause",
                    "暂停暂存监听",
                    true,
                    stash_paused_init,
                    None::<&str>,
                )?;
                let quit_item = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
                let separator = PredefinedMenuItem::separator(app)?;
                let menu = Menu::with_items(
                    app,
                    &[
                        &recall_item,
                        &open_settings,
                        &stash_item,
                        &stash_pause_item,
                        &separator,
                        &quit_item,
                    ],
                )?;
                let mut tray_builder = TrayIconBuilder::with_id("main");
                if let Some(icon) = app.default_window_icon().cloned() {
                    tray_builder = tray_builder.icon(icon);
                }
                let _tray = tray_builder
                    .menu(&menu)
                    .show_menu_on_left_click(true)
                    .tooltip(format!("大壮桌宠（{}）", instance::folder_name()))
                    .on_menu_event(|app, event| match event.id.as_ref() {
                        "recall" => {
                            // 托盘「叫回大壮」：被别的程序挡住 / 自己跑到屏幕外时一键拉回最前
                            let _ = app.emit("panel-cmd", serde_json::json!({ "cmd": "recall" }));
                        }
                        "open-panel-home" => {
                            let _ = app.emit_to("pet", "tray-open-panel", serde_json::json!({}));
                        }
                        "open-stash" => {
                            // 托盘事件在主线程，建窗必须派到异步任务防死锁
                            let app2 = app.clone();
                            tauri::async_runtime::spawn(async move {
                                let _g = async_lock(&STASH_DRAWER_LOCK).lock().await;
                                let _ = open_stash_drawer(&app2, false);
                            });
                        }
                        "stash-pause" => {
                            let cur = app.state::<AppState>().stash_paused.load(Ordering::Relaxed);
                            stash_set_paused_impl(app, !cur);
                        }
                        "quit" => {
                            EXITING.store(true, Ordering::SeqCst);
                            let before_gen = app.state::<AppState>().config_gen.load(Ordering::SeqCst);
                            let _ = app.emit("panel-cmd", serde_json::json!({ "cmd": "quit" }));
                            let handle_q = app.clone();
                            std::thread::spawn(move || {
                                // 等前端 persist 落盘（config_gen 递增）再退出，最多等 2 秒
                                for _ in 0..40 {
                                    std::thread::sleep(Duration::from_millis(50));
                                    if handle_q.state::<AppState>().config_gen.load(Ordering::SeqCst) != before_gen {
                                        break;
                                    }
                                }
                                platform::shutdown_hooks();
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
                if window.label() == "stash" {
                    api.prevent_close();
                    close_stash_drawer(&window.app_handle());
                } else if window.label() == "sysinfo" {
                    // stash29：与抽屉对齐，Alt+F4 只隐藏不销毁——旧实现真
                    // 销毁后 aux 登记残留、句柄回收风险，且下次悬停冷建窗
                    api.prevent_close();
                    sysinfo_close(window.app_handle().clone());
                } else if window.label() == "panel" {
                    // Alt+F4 与失焦/关闭按钮统一走隐藏+恢复 Z 序，不直接销毁
                    api.prevent_close();
                    hide_panel_restore(&window.app_handle());
                } else if window.label() == "fx" {
                    let st = window.app_handle().state::<AppState>();
                    st.fx_hide_gen.fetch_add(1, Ordering::SeqCst);
                    reset_fx_state(&st);
                } else if window.label() == "sock" {
                    let st = window.app_handle().state::<AppState>();
                    st.sock_hide_gen.fetch_add(1, Ordering::SeqCst);
                    reset_sock_state(&st);
                } else if window.label() == "shot" {
                    // Alt+F4 关编辑窗也要发 end（stash17），否则 editing 卡死
                    let st = window.app_handle().state::<AppState>();
                    st.shot_hide_gen.fetch_add(1, Ordering::SeqCst);
                    end_shot_session(&window.app_handle(), "alt-f4", false);
                    reset_shot_state(&st);
                } else if window.label() == "calibrator" {
                    api.prevent_close();
                    let st = window.app_handle().state::<AppState>();
                    if st
                        .calibrator_closing
                        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
                        .is_ok()
                    {
                        let cgen = st.calibrator_close_gen.fetch_add(1, Ordering::SeqCst) + 1;
                        let _ = window.app_handle().emit_to(
                            "calibrator",
                            "calibrator-close-req",
                            serde_json::json!({ "gen": cgen }),
                        );
                        let h = window.app_handle().clone();
                        std::thread::spawn(move || {
                            // 前端保存完成后主动 destroy；这里只是长超时兜底，
                            // 1.5 秒会中断大素材保存形成不一致角色包
                            std::thread::sleep(Duration::from_secs(20));
                            tauri::async_runtime::block_on(async move {
                                let _g = async_lock(&CALIBRATOR_BUILD_LOCK).lock().await;
                                let st = h.state::<AppState>();
                                if st.calibrator_close_gen.load(Ordering::SeqCst) == cgen
                                    && st.calibrator_closing.swap(false, Ordering::SeqCst)
                                {
                                    if let Some(w) = h.get_webview_window("calibrator") {
                                        let _ = w.destroy();
                                    }
                                }
                            });
                        });
                    }
                } else if window.label().starts_with("pet") && !EXITING.load(Ordering::SeqCst) {
                    // Alt+F4 / 任务栏关闭桌宠时不能真把窗口销毁：主宠窗口一没，
                    // 面板指令、命中掩膜、碰撞上报全断线，进程留在后台再也叫不回来。
                    // 这里改成「隐藏」，前端把 hidden 状态同步上，快捷键一键召回。
                    api.prevent_close();
                    let _ = window.hide();
                    let _ = window
                        .app_handle()
                        .emit("pet-hidden", serde_json::json!({ "label": window.label() }));
                }
            }
            if let tauri::WindowEvent::Focused(false) = event {
                if window.label() == "stash" {
                    // 标题栏原生拖拽会短暂失焦：拖动中/刚拖完 500ms 内不关
                    let st = window.app_handle().state::<AppState>();
                    let now_ms = epoch_ms();
                    let ended = st.stash_drawer_drag_ended_ms.load(Ordering::SeqCst);
                    let opened = st.stash_drawer_opened_ms.load(Ordering::SeqCst);
                    // 打开后 800ms 宽限：钉图/截图窗焦点洗牌不秒关抽屉（stash7）
                    if st.stash_drawer_open.load(Ordering::SeqCst)
                        && !st.stash_drawer_dragging.load(Ordering::SeqCst)
                        && now_ms.saturating_sub(opened) >= 800
                        && now_ms.saturating_sub(ended) >= 500
                    {
                        close_stash_drawer(&window.app_handle());
                    }
                }
            }
            if let tauri::WindowEvent::Destroyed = event {
                // stash29：无条件注销辅助置顶句柄（覆盖 sysinfo/stash/pin 等全部 aux 窗）
                #[cfg(windows)]
                if let Ok(hwnd) = window.hwnd() {
                    platform::unregister_aux_topmost(hwnd.0 as isize);
                }
                if window.label() == "calibrator" {
                    let st = window.app_handle().state::<AppState>();
                    st.calibrator_close_gen.fetch_add(1, Ordering::SeqCst);
                    st.calibrator_closing.store(false, Ordering::SeqCst);
                } else if window.label() == "sock" {
                    let st = window.app_handle().state::<AppState>();
                    st.sock_hide_gen.fetch_add(1, Ordering::SeqCst);
                    reset_sock_state(&st);
                } else if window.label() == "fx" {
                    let st = window.app_handle().state::<AppState>();
                    st.fx_hide_gen.fetch_add(1, Ordering::SeqCst);
                    reset_fx_state(&st);
                } else if window.label() == "shot" {
                    // stash18: 编辑窗被销毁（非 CloseRequested）也要复位+发 end
                    let st = window.app_handle().state::<AppState>();
                    st.shot_hide_gen.fetch_add(1, Ordering::SeqCst);
                    end_shot_session(&window.app_handle(), "destroyed", false);
                    reset_shot_state(&st);
                } else if window.label().starts_with("pin-") {
                    // 钉图窗销毁（Alt+F4 等）释放图片内存
                    if let Ok(mut map) = window.app_handle().state::<AppState>().pin_images.lock() {
                        map.remove(window.label());
                    }
                } else if window.label().starts_with("pet") {
                    // stash27：非 set_instances 路径销毁副宠也要注销句柄
                    #[cfg(windows)]
                    {
                        let h = window.hwnd().map(|h| h.0 as isize).unwrap_or(0);
                        platform::unregister_pet_hwnd(h);
                    }
                }
            }
            if let tauri::WindowEvent::Moved(pos) = event {
                if window.label() == "panel" {
                    let st = window.app_handle().state::<AppState>();
                    if let Ok(mut map) = st.desired_rects.lock() {
                        if let Some(entry) = map.get_mut("panel") {
                            entry.0 = pos.x;
                            entry.1 = pos.y;
                        }
                    };
                }
            }
            #[cfg(windows)]
            if let tauri::WindowEvent::ScaleFactorChanged { scale_factor, .. } = event {
                let label = window.label().to_string();
                let sf = *scale_factor;
                if let Ok(mut c) = window.app_handle().state::<AppState>().monitor_cache.lock() {
                    *c = None;
                }
                let w_clone = window.clone();
                let _ = window.run_on_main_thread(move || {
                    let app = w_clone.app_handle();
                    if label == "fx" || label == "shot" {
                        if let Some((vx, vy, vw, vh)) = platform::virtual_screen() {
                            #[cfg(windows)]
                            if let Ok(hwnd) = w_clone.hwnd() {
                                platform::set_hwnd_rect(hwnd.0 as isize, vx, vy, vw, vh, true);
                            }
                            #[cfg(not(windows))]
                            {
                                let _ = w_clone.set_position(LogicalPosition::new(vx as f64, vy as f64));
                                let _ = w_clone.set_size(LogicalSize::new(vw.max(1) as f64, vh.max(1) as f64));
                            }
                            let _ = w_clone.emit(
                                "window-sync",
                                serde_json::json!({
                                    "x": vx, "y": vy, "scale": sf, "label": label
                                }),
                            );
                        }
                        return;
                    }
                    let state = app.state::<AppState>();
                    let desired = state
                        .desired_rects
                        .lock()
                        .ok()
                        .and_then(|map| map.get(&label).copied());
                    let (dx, dy) = if label == "panel" {
                        if let Some((_, _, lw, lh)) = desired {
                            let pw = (lw * sf).round().max(1.0) as u32;
                            let ph = (lh * sf).round().max(1.0) as u32;
                            let _ = w_clone.set_size(tauri::PhysicalSize::new(pw, ph));
                        }
                        w_clone
                            .outer_position()
                            .map(|pos| (pos.x, pos.y))
                            .unwrap_or((0, 0))
                    } else {
                        match desired {
                            Some((dx, dy, lw, lh)) => {
                                #[cfg(windows)]
                                {
                                    let pw = (lw * sf).round().max(1.0) as i32;
                                    let ph = (lh * sf).round().max(1.0) as i32;
                                    if let Ok(hwnd) = w_clone.hwnd() {
                                        platform::set_hwnd_rect(hwnd.0 as isize, dx, dy, pw, ph, true);
                                    }
                                }
                                #[cfg(not(windows))]
                                {
                                    let _ = w_clone.set_size(LogicalSize::new(lw, lh));
                                    let _ = w_clone.set_position(PhysicalPosition::new(dx, dy));
                                }
                                (dx, dy)
                            }
                            None => w_clone
                                .outer_position()
                                .map(|pos| (pos.x, pos.y))
                                .unwrap_or((0, 0)),
                        }
                    };
                    // 定向发给发生 DPI 变化的窗口本身（pet2-pet6 也要更新 coordScale，
                    // 旧实现只通知主宠，额外大壮拖拽抓点/hitMask 偏移）
                    let _ = w_clone.emit(
                        "window-sync",
                        serde_json::json!({
                            "x": dx, "y": dy, "scale": sf, "label": label
                        }),
                    );
                });
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
