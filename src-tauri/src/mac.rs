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
         whose frontmost is true) to get {position, size} of window 1",
    )?;
    let nums: Vec<f64> = text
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

/// 设置面板 Z 序控制：macOS 上目前不需要（面板打开时桌宠不会压在上面）
pub fn set_panel_open(_open: bool) {}

pub fn panel_open() -> bool {
    false
}
