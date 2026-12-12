// macOS：全局光标（CGEvent）、前台窗口（System Events，需辅助功能权限）、系统音量
use std::process::Command;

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

pub fn cursor_logical(_scale: f64) -> Option<(f64, f64)> {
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
pub fn foreground_rect(_scale: f64) -> Option<(f64, f64, f64, f64)> {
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
    Some((x, y, w, h))
}

pub fn taskbar_rect(_scale: f64) -> Option<(f64, f64, f64, f64)> {
    // 菜单栏高度 + 屏幕宽度：macOS 没有可吸附的任务栏，退化为屏幕底部
    let text = osascript(
        "tell application \"Finder\" to get bounds of window of desktop",
    )?;
    let nums: Vec<f64> = text
        .split(|c: char| !(c.is_ascii_digit() || c == '.' || c == '-'))
        .filter(|s| !s.is_empty())
        .filter_map(|s| s.parse::<f64>().ok())
        .collect();
    if nums.len() < 4 {
        return None;
    }
    Some((nums[0], nums[3] - 2.0, nums[2] - nums[0], 2.0))
}

pub fn volume_pct() -> Option<f64> {
    let text = osascript("output volume of (get volume settings)")?;
    text.trim().parse::<f64>().ok()
}

pub fn audio_peak() -> Option<f64> {
    None
}
