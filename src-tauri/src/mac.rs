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

pub fn window_at(_x0: f64, _x1: f64, _y: f64, _tol: f64) -> Option<ForegroundInfo> { foreground_info() }

pub fn volume_pct() -> Option<f64> {
    let text = osascript("output volume of (get volume settings)")?;
    text.trim().parse::<f64>().ok()
}

pub fn audio_peak() -> Option<f64> {
    None
}
