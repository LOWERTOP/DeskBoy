// macOS：全局光标（CGEvent）、前台窗口（System Events，需辅助功能权限）、系统音量
use std::process::Command;

#[derive(Clone, Copy, Debug)]
pub struct ForegroundInfo {
    pub rect: (f64, f64, f64, f64),
    pub mon_bounds: (f64, f64, f64, f64),
    pub mon_work: (f64, f64, f64, f64),
    pub is_fullscreen: bool,
    pub id: i64,
}

#[repr(C)]
#[derive(Default, Clone, Copy)]
struct CGPoint {
    x: f64,
    y: f64,
}

#[link(name = "CoreGraphics", kind = "framework")]
extern "C" {
    fn CGEventCreate(source: *const std::ffi::c_void) -> *mut std::ffi::c_void;
    fn CGEventGetLocation(event: *mut std::ffi::c_void) -> CGPoint;
}

#[link(name = "CoreFoundation", kind = "framework")]
extern "C" {
    fn CFRelease(cf: *mut std::ffi::c_void);
}

pub fn cursor_desktop() -> Option<(f64, f64)> {
    unsafe {
        let ev = CGEventCreate(std::ptr::null());
        if ev.is_null() {
            return None;
        }
        let p = CGEventGetLocation(ev);
        CFRelease(ev);
        Some((p.x, p.y))
    }
}

fn osascript(script: &str) -> Option<String> {
    let out = Command::new("osascript").arg("-e").arg(script).output().ok()?;
    if !out.status.success() {
        return None;
    }
    Some(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

/// 前台应用第一个窗口的 (x, y, 宽, 高)，需要辅助功能权限
pub fn foreground_info() -> Option<ForegroundInfo> {
    let text = osascript(
        "tell application \"System Events\" to tell (first application process \
         whose frontmost is true) to get {name, position of window 1, size of window 1}",
    )?;
    let (proc_name, rest) = text.split_once(',')?;
    let p_low = proc_name.trim().to_ascii_lowercase();
    if p_low == "dazhuang" || p_low == "deskboy" {
        return None;
    }
    let nums: Vec<f64> = rest
        .split(|c: char| !(c.is_ascii_digit() || c == '.' || c == '-'))
        .filter(|s| !s.is_empty())
        .filter_map(|s| s.parse::<f64>().ok())
        .collect();
    if nums.len() < 4 {
        return None;
    }
    let (x, y, w, h) = (nums[0], nums[1], nums[2], nums[3]);
    if w < 200.0 || h < 120.0 {
        return None;
    }
    Some(ForegroundInfo {
        rect: (x, y, w, h),
        mon_bounds: (0.0, 0.0, 0.0, 0.0),
        mon_work: (0.0, 0.0, 0.0, 0.0),
        is_fullscreen: false,
        id: 0,
    })
}

pub fn window_gone(_id: i64) -> bool { false }

/// 枚举所有可见应用窗口的几何（x, y, 宽, 高），按进程顺序（前台优先）
fn window_list() -> Vec<(f64, f64, f64, f64)> {
    let script = "tell application \"System Events\"\n\
        set out to \"\"\n\
        repeat with p in (every application process whose visible is true)\n\
          try\n\
            repeat with w in windows of p\n\
              set {x, y} to position of w\n\
              set {ww, hh} to size of w\n\
              set out to out & (x as integer as text) & \",\" & (y as integer as text) & \",\" & (ww as integer as text) & \",\" & (hh as integer as text) & linefeed\n\
            end repeat\n\
          end try\n\
        end repeat\n\
        return out\n\
      end tell";
    let text = match osascript(script) { Some(t) => t, None => return Vec::new() };
    text.lines()
        .filter_map(|line| {
            let nums: Vec<f64> = line
                .split(',')
                .filter_map(|s| s.trim().parse::<f64>().ok())
                .collect();
            if nums.len() >= 4 { Some((nums[0], nums[1], nums[2], nums[3])) } else { None }
        })
        .collect()
}

/// 顶边靠近锚点、且与桌宠水平区间重叠的有效窗口（拖拽吸附用）
/// 旧实现忽略几何参数直接返回前台窗口，导致 macOS 上拖到哪里都吸到前台窗口。
pub fn window_at(x0: f64, x1: f64, y: f64, tol: f64) -> Option<ForegroundInfo> {
    let tol = tol.max(0.0);
    for (x, top, w, h) in window_list() {
        if w < 200.0 || h < 120.0 { continue; }
        if x1 > x && x0 < x + w && (y - top).abs() <= tol {
            return Some(ForegroundInfo {
                rect: (x, top, w, h),
                mon_bounds: (0.0, 0.0, 0.0, 0.0),
                mon_work: (0.0, 0.0, 0.0, 0.0),
                is_fullscreen: false,
                id: 0,
            });
        }
    }
    None
}

pub fn volume_pct() -> Option<f64> {
    let text = osascript("output volume of (get volume settings)")?;
    text.trim().parse::<f64>().ok()
}

pub fn audio_peak() -> Option<f64> {
    None
}

/// 电源状态（stash8）：pmset -g batt 解析；无电池 present=false。
pub fn power_state() -> serde_json::Value {
    let out = std::process::Command::new("pmset").args(["-g", "batt"]).output();
    let text = match out {
        Ok(o) => String::from_utf8_lossy(&o.stdout).to_string(),
        Err(_) => return serde_json::json!({ "present": false, "ac": false, "charging": false, "pct": null }),
    };
    let ac = text.contains("AC Power");
    let pct: Option<f64> = text.split('%').next()
        .and_then(|head| head.rsplit(|c: char| !c.is_ascii_digit()).next())
        .and_then(|n| n.parse::<f64>().ok());
    serde_json::json!({
        "present": pct.is_some(),
        "ac": ac,
        "charging": text.contains("; charging"),
        "pct": pct,
    })
}

pub fn audio_reset() {}

/// 虚拟屏幕矩形：macOS 覆盖层坐标走逻辑点，这里取主屏逻辑尺寸近似。
/// 之前缺这个函数，mac 构建直接编译失败（被 Dev 标签排除 mac 构建掩盖）。
pub fn virtual_screen() -> Option<(i32, i32, i32, i32)> {
    // CGMainDisplayID / CGDisplayBounds
    #[repr(C)]
    #[derive(Default, Clone, Copy)]
    struct CGSize { width: f64, height: f64 }
    #[repr(C)]
    #[derive(Default, Clone, Copy)]
    struct CGRect { origin: CGPoint, size: CGSize }
    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGMainDisplayID() -> u32;
        fn CGDisplayBounds(display: u32) -> CGRect;
    }
    let r = unsafe { CGDisplayBounds(CGMainDisplayID()) };
    if r.size.width <= 0.0 || r.size.height <= 0.0 {
        return None;
    }
    Some((
        r.origin.x.round() as i32,
        r.origin.y.round() as i32,
        r.size.width.round() as i32,
        r.size.height.round() as i32,
    ))
}

/// 鼠标左键是否按住：CGEventSourceButtonState(kCGEventSourceStateHIDSystemState=1, kCGMouseButtonLeft=0)
pub fn lbutton_down() -> bool {
    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGEventSourceButtonState(state_id: i32, button: u32) -> u8;
    }
    unsafe { CGEventSourceButtonState(1, 0) != 0 }
}

pub fn set_fx_hwnd(_hwnd: isize) {}
pub fn set_sock_hwnd(_hwnd: isize) {}
pub fn set_shot_hwnd(_hwnd: isize) {}
pub fn apply_shot_rect(_hwnd: isize, _x: i32, _y: i32, _w: i32, _h: i32) {}
pub fn bring_topmost_no_activate(_hwnd: isize) {}
pub fn show_window_no_activate(_hwnd: isize, _topmost: bool, _click_through: bool) {}
pub fn refresh_window_frame(_hwnd: isize) {}
static PIN_TOPMOST: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);
pub fn set_pin_topmost(on: bool) {
    PIN_TOPMOST.store(on, std::sync::atomic::Ordering::Relaxed);
}
pub fn pin_topmost() -> bool {
    PIN_TOPMOST.load(std::sync::atomic::Ordering::Relaxed)
}
pub fn set_findme_enabled(_on: bool) {}
pub fn register_aux_topmost(_hwnd: isize) {}
pub fn unregister_aux_topmost(_hwnd: isize) {}
pub fn foreground_is_transient() -> bool { false }
pub fn set_pet_visible(_visible: bool) {}
pub fn set_pet_dragging(_hwnd: isize, _on: bool) {}
pub fn set_dock_target(_pet_hwnd: isize, _target_hwnd: isize) {}
pub fn clear_dock_targets() {}
pub fn force_pin_topmost(_hwnd: isize) {}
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

pub fn known_folder_path(_kind: &str) -> Option<std::path::PathBuf> { None }
pub fn shutdown_hooks() {}
pub fn cursor_monitor_rect() -> Option<(i32, i32, i32, i32)> {
    virtual_screen()
}

/// 本地时间戳 YYYYMMDD_HHMMSS（截图文件名用）
pub fn local_timestamp() -> Option<String> {
    let out = Command::new("date").arg("+%Y%m%d_%H%M%S").output().ok()?;
    if !out.status.success() {
        return None;
    }
    let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if s.len() == 15 { Some(s) } else { None }
}

/// 暂存拖出（stash9）：mac 暂未实现原生文件拖放，干净报错不崩。
pub fn set_drag_out_active(_on: bool) {}
pub fn focus_window(_hwnd: isize) -> bool { false }
pub fn send_ctrl_v() -> bool { false }
pub fn z_diag() -> String { String::new() }
pub fn drag_out_files(_paths: &[std::path::PathBuf]) -> Result<bool, String> {
    Err("macOS 暂不支持拖出，可点条目复制后粘贴".into())
}

static SHOT_EDITING: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);
pub fn set_shot_editing(on: bool) {
    SHOT_EDITING.store(on, std::sync::atomic::Ordering::Relaxed);
}
pub fn shot_editing() -> bool {
    SHOT_EDITING.load(std::sync::atomic::Ordering::Relaxed)
}
