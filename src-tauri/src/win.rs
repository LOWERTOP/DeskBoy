// Windows：全局光标、前台窗口矩形、键盘钩子、系统音量与扬声器峰值
use std::sync::Mutex;
use tauri::{AppHandle, Emitter};

#[repr(C)]
#[derive(Default, Clone, Copy)]
struct Rect {
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
}

#[repr(C)]
#[derive(Default)]
struct Point {
    x: i32,
    y: i32,
}

#[repr(C)]
struct KeyHook {
    vk_code: u32,
    scan_code: u32,
    flags: u32,
    time: u32,
    extra: usize,
}

#[repr(C)]
#[derive(Default)]
struct Msg {
    hwnd: isize,
    message: u32,
    wparam: usize,
    lparam: isize,
    time: u32,
    pt: Point,
}

type HookProc = unsafe extern "system" fn(i32, usize, isize) -> isize;

#[link(name = "user32")]
extern "system" {
    fn GetForegroundWindow() -> isize;
    fn GetWindowRect(hwnd: isize, rect: *mut Rect) -> i32;
    fn IsWindowVisible(hwnd: isize) -> i32;
    fn IsIconic(hwnd: isize) -> i32;
    fn GetClassNameW(hwnd: isize, buf: *mut u16, max: i32) -> i32;
    fn FindWindowW(class: *const u16, title: *const u16) -> isize;
    fn GetCursorPos(p: *mut Point) -> i32;
    fn GetAsyncKeyState(vk: i32) -> i16;
    fn GetKeyboardState(state: *mut u8) -> i32;
    fn ToUnicodeEx(vk: u32, scan: u32, state: *const u8, buf: *mut u16, n: i32,
                   flags: u32, layout: isize) -> i32;
    fn GetKeyboardLayout(thread: u32) -> isize;
    fn GetWindowThreadProcessId(hwnd: isize, pid: *mut u32) -> u32;
    fn SetWindowsHookExW(id: i32, proc_: HookProc, hmod: isize, thread: u32) -> isize;
    fn CallNextHookEx(hook: isize, code: i32, wp: usize, lp: isize) -> isize;
    fn GetMessageW(msg: *mut Msg, hwnd: isize, min: u32, max: u32) -> i32;
    fn TranslateMessage(msg: *const Msg) -> i32;
    fn DispatchMessageW(msg: *const Msg) -> isize;
    fn ShowWindow(hwnd: isize, cmd: i32) -> i32;
    fn SetForegroundWindow(hwnd: isize) -> i32;
    fn SetWindowPos(hwnd: isize, after: isize, x: i32, y: i32,
                    cx: i32, cy: i32, flags: u32) -> i32;
    fn GetWindow(hwnd: isize, cmd: u32) -> isize;
    fn GetWindowLongPtrW(hwnd: isize, index: i32) -> isize;
}

#[link(name = "kernel32")]
extern "system" {
    fn GetModuleHandleW(name: *const u16) -> isize;
    fn GetCurrentProcessId() -> u32;
}

const WH_KEYBOARD_LL: i32 = 13;
const WM_KEYDOWN: u32 = 0x0100;
const WM_SYSKEYDOWN: u32 = 0x0104;

static APP: Mutex<Option<AppHandle>> = Mutex::new(None);

fn wide(s: &str) -> Vec<u16> {
    let mut v: Vec<u16> = s.encode_utf16().collect();
    v.push(0);
    v
}

fn class_of(hwnd: isize) -> String {
    let mut buf = [0u16; 256];
    let n = unsafe { GetClassNameW(hwnd, buf.as_mut_ptr(), 256) };
    String::from_utf16_lossy(&buf[..n.max(0) as usize])
}

fn ours(hwnd: isize) -> bool {
    let mut pid = 0u32;
    unsafe { GetWindowThreadProcessId(hwnd, &mut pid) };
    pid == unsafe { GetCurrentProcessId() }
}

const SHELL_CLASS: [&str; 7] = [
    "Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd",
    "Windows.UI.Core.CoreWindow", "PetWndClass", "Tauri Window",
];

fn valid_target(hwnd: isize) -> Option<(f64, f64, f64, f64)> {
    if hwnd == 0 || ours(hwnd) {
        return None;
    }
    unsafe {
        if IsWindowVisible(hwnd) == 0 || IsIconic(hwnd) != 0 {
            return None;
        }
    }
    let cls = class_of(hwnd);
    if SHELL_CLASS.contains(&cls.as_str()) {
        return None;
    }
    let mut r = Rect::default();
    if unsafe { GetWindowRect(hwnd, &mut r) } == 0 {
        return None;
    }
    let w = (r.right - r.left) as f64;
    let h = (r.bottom - r.top) as f64;
    if w < 200.0 || h < 120.0 {
        return None;
    }
    Some((r.left as f64, r.top as f64, w, h))
}

pub fn cursor_logical(scale: f64) -> Option<(f64, f64)> {
    let mut p = Point::default();
    if unsafe { GetCursorPos(&mut p) } == 0 {
        return None;
    }
    Some((p.x as f64 / scale, p.y as f64 / scale))
}

pub fn foreground_rect(scale: f64) -> Option<(f64, f64, f64, f64)> {
    let hwnd = unsafe { GetForegroundWindow() };
    let r = valid_target(hwnd)?;
    Some((r.0 / scale, r.1 / scale, r.2 / scale, r.3 / scale))
}

pub fn taskbar_rect(scale: f64) -> Option<(f64, f64, f64, f64)> {
    let cls = wide("Shell_TrayWnd");
    let hwnd = unsafe { FindWindowW(cls.as_ptr(), std::ptr::null()) };
    if hwnd == 0 {
        return None;
    }
    let mut r = Rect::default();
    if unsafe { GetWindowRect(hwnd, &mut r) } == 0 || r.right <= r.left {
        return None;
    }
    Some((r.left as f64 / scale, r.top as f64 / scale,
          (r.right - r.left) as f64 / scale, (r.bottom - r.top) as f64 / scale))
}

fn vk_text(vk: u32) -> Option<String> {
    let special = match vk {
        0x20 => Some("␣"), 0x0D => Some("⏎"), 0x08 => Some("⌫"), 0x09 => Some("⇥"),
        0x2E => Some("Del"), 0x1B => Some("Esc"),
        0x25 => Some("←"), 0x26 => Some("↑"), 0x27 => Some("→"), 0x28 => Some("↓"),
        0x24 => Some("Home"), 0x23 => Some("End"), 0x21 => Some("PgUp"), 0x22 => Some("PgDn"),
        0x6A => Some("*"), 0x6B => Some("+"), 0x6D => Some("-"), 0x6E => Some("."),
        0x6F => Some("/"), 0x14 => Some("Caps"), 0x2C => Some("PrtSc"),
        0x2D => Some("Ins"),
        _ => None,
    };
    if let Some(s) = special {
        return Some(s.to_string());
    }
    // 忽略纯修饰键
    if matches!(vk, 0x10 | 0x11 | 0x12 | 0x5B | 0x5C | 0xA0..=0xA5 | 0x5D) {
        return None;
    }
    unsafe {
        let mut state = [0u8; 256];
        if GetKeyboardState(state.as_mut_ptr()) == 0 {
            return None;
        }
        let mut buf = [0u16; 8];
        let layout = GetKeyboardLayout(0);
        let n = ToUnicodeEx(vk, 0, state.as_ptr(), buf.as_mut_ptr(), 8, 0, layout);
        if n > 0 {
            let s = String::from_utf16_lossy(&buf[..n as usize]);
            let s = s.trim_matches(|c: char| c.is_control()).to_string();
            if !s.is_empty() {
                return Some(s);
            }
        }
        if (0x30..=0x5A).contains(&vk) {
            let ch = vk as u8 as char;
            if ch.is_ascii_alphanumeric() {
                let shifted = GetAsyncKeyState(0x10) < 0;
                let caps = GetAsyncKeyState(0x14) & 1 != 0;
                let upper = shifted ^ caps;
                return Some(if upper {
                    ch.to_uppercase().to_string()
                } else {
                    ch.to_lowercase().to_string()
                });
            }
        }
        if let Some(name) = vk_name(vk) {
            return Some(name.to_string());
        }
    }
    None
}

fn vk_name(vk: u32) -> Option<&'static str> {
    match vk {
        0x70 => Some("F1"), 0x71 => Some("F2"), 0x72 => Some("F3"), 0x73 => Some("F4"),
        0x74 => Some("F5"), 0x75 => Some("F6"), 0x76 => Some("F7"), 0x77 => Some("F8"),
        0x78 => Some("F9"), 0x79 => Some("F10"), 0x7A => Some("F11"), 0x7B => Some("F12"),
        _ => None,
    }
}

unsafe extern "system" fn hook_proc(code: i32, wp: usize, lp: isize) -> isize {
    if code >= 0 && (wp as u32 == WM_KEYDOWN || wp as u32 == WM_SYSKEYDOWN) {
        let kb = &*(lp as *const KeyHook);
        let fg = GetForegroundWindow();
        if !ours(fg) {
            if let Some(ch) = vk_text(kb.vk_code) {
                if ch.len() <= 4 {
                    if let Some(app) = APP.lock().ok().and_then(|g| g.clone()) {
                        let _ = app.emit("key", serde_json::json!({ "ch": ch }));
                    }
                }
            }
        }
    }
    CallNextHookEx(0, code, wp, lp)
}

pub fn foreground() -> isize {
    unsafe { GetForegroundWindow() }
}

/// 把窗口重新提到 TOPMOST 队列最前。
/// Windows 的任务栏自己也是 topmost，点过任务栏后它会把桌宠压到下面，
/// 表现就是“坐在任务栏上腿被挡住”“置顶失效”，所以需要周期性重刷。
///
/// 但无条件 SetWindowPos 会不断触发重绘（表现为闪屏）：
/// - 右键菜单覆盖桌宠时，菜单本身是 topmost，我们再去顶它就会来回抢 z 序 → 闪
///   （Win10 经典菜单类名是 "#32768"，Win11 新菜单是 XAML 窗口，类名并不固定）
/// - 别的应用自己的置顶窗口也不该被我们顶掉
/// 因此只有“压在上面的是任务栏”时才重刷，其余情况一律不动。
pub fn keep_topmost(hwnd: isize) {
    const HWND_TOPMOST: isize = -1;
    const SWP_NOSIZE: u32 = 0x0001;
    const SWP_NOMOVE: u32 = 0x0002;
    const SWP_NOACTIVATE: u32 = 0x0010;
    const SWP_NOOWNERZORDER: u32 = 0x0200;
    if hwnd == 0 {
        return;
    }
    match topmost_above(hwnd) {
        // 没有别的 topmost 窗口压着（任务栏也没盖住），什么都不做
        None => return,
        // 只有任务栏需要抢回来；右键菜单（任何类名）、其它应用置顶窗口都不抢
        Some(cls) if is_taskbar(&cls) => {}
        Some(_) => return,
    }
    unsafe {
        SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0,
                     SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE | SWP_NOOWNERZORDER);
    }
}

/// 任务栏（主屏 / 副屏）的窗口类名
fn is_taskbar(class: &str) -> bool {
    matches!(class, "Shell_TrayWnd" | "Shell_SecondaryTrayWnd")
}

/// 返回 z 序中位于 hwnd 之上、且可见的第一个 topmost 窗口类名。
/// 普通（非 topmost）窗口永远在 topmost 之下，不会盖住桌宠，跳过即可。
fn topmost_above(hwnd: isize) -> Option<String> {
    const GW_HWNDPREV: u32 = 3;
    const GWL_EXSTYLE: i32 = -20;
    const WS_EX_TOPMOST: isize = 0x0000_0008;
    unsafe {
        let mut cur = GetWindow(hwnd, GW_HWNDPREV);
        // 限制遍历次数，避免异常 z 序下长时间空转
        for _ in 0..40 {
            if cur == 0 {
                return None;
            }
            if IsWindowVisible(cur) != 0
                && (GetWindowLongPtrW(cur, GWL_EXSTYLE) & WS_EX_TOPMOST) != 0 {
                return Some(class_of(cur));
            }
            cur = GetWindow(cur, GW_HWNDPREV);
        }
    }
    None
}

/// 鼠标左键当前是否按下（用来判断用户是不是在拖桌面图标/文件）
pub fn lbutton_down() -> bool {
    unsafe { (GetAsyncKeyState(0x01) as i16) < 0 }
}

pub fn restore_foreground(prev: isize) {
    if prev == 0 {
        return;
    }
    unsafe { SetForegroundWindow(prev); }
}

pub fn start_keyboard_hook(app: AppHandle) {
    if let Ok(mut slot) = APP.lock() {
        *slot = Some(app);
    }
    std::thread::spawn(|| unsafe {
        let hmod = GetModuleHandleW(std::ptr::null());
        let hook = SetWindowsHookExW(WH_KEYBOARD_LL, hook_proc, hmod, 0);
        if hook == 0 {
            return;
        }
        let mut msg: Msg = std::mem::zeroed();
        while GetMessageW(&mut msg, 0, 0, 0) > 0 {
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
    });
}

pub fn volume_pct() -> Option<f64> {
    use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
    use windows::Win32::Media::Audio::{
        eMultimedia, eRender, IMMDeviceEnumerator, MMDeviceEnumerator,
    };
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CLSCTX_ALL, COINIT_MULTITHREADED,
    };
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        let en: IMMDeviceEnumerator =
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).ok()?;
        let dev = en.GetDefaultAudioEndpoint(eRender, eMultimedia).ok()?;
        let vol: IAudioEndpointVolume = dev.Activate(CLSCTX_ALL, None).ok()?;
        let v = vol.GetMasterVolumeLevelScalar().ok()?;
        Some(v as f64 * 100.0)
    }
}

// 扬声器峰值监听：COM 对象按线程缓存，接口失效（换耳机/音频服务重启）时重建，
// 不再每 300ms 重新 CoCreateInstance 一遍 —— 那样在切设备时会连续失败、听歌动画卡死
mod audio {
    use std::cell::RefCell;
    use windows::Win32::Media::Audio::Endpoints::IAudioMeterInformation;
    use windows::Win32::Media::Audio::{
        eMultimedia, eRender, IMMDeviceEnumerator, MMDeviceEnumerator,
    };
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CLSCTX_ALL, COINIT_MULTITHREADED,
    };

    struct Meter {
        en: IMMDeviceEnumerator,
        meter: Option<IAudioMeterInformation>,
    }

    thread_local! {
        static COM_READY: RefCell<bool> = RefCell::new(false);
        static METER: RefCell<Option<Meter>> = RefCell::new(None);
    }

    fn com_init() {
        COM_READY.with(|c| {
            let mut c = c.borrow_mut();
            if !*c {
                unsafe {
                    let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
                }
                *c = true;
            }
        });
    }

    /// 丢掉缓存的设备与接口，下次调用重新获取默认设备
    pub fn reset() {
        METER.with(|m| {
            *m.borrow_mut() = None;
        });
    }

    pub fn peak() -> Option<f64> {
        com_init();
        METER.with(|slot| {
            let mut slot = slot.borrow_mut();
            if slot.is_none() {
                let en: IMMDeviceEnumerator =
                    unsafe { CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL) }.ok()?;
                *slot = Some(Meter { en, meter: None });
            }
            let m = slot.as_mut()?;
            if m.meter.is_none() {
                let dev = match unsafe { m.en.GetDefaultAudioEndpoint(eRender, eMultimedia) } {
                    Ok(d) => d,
                    Err(_) => {
                        // 默认设备暂时不可用（切设备/独占模式）：整块重建，下一轮再来
                        *slot = None;
                        return None;
                    }
                };
                match unsafe { dev.Activate::<IAudioMeterInformation>(CLSCTX_ALL, None) } {
                    Ok(mm) => m.meter = Some(mm),
                    Err(_) => {
                        *slot = None;
                        return None;
                    }
                }
            }
            let meter = m.meter.as_ref()?;
            match unsafe { meter.GetPeakValue() } {
                Ok(p) => Some(p as f64),
                Err(_) => {
                    // 接口失效：只清掉 meter，保留枚举器，下一轮重新 Activate
                    m.meter = None;
                    None
                }
            }
        })
    }
}

pub fn audio_peak() -> Option<f64> {
    audio::peak()
}

pub fn audio_reset() {
    audio::reset();
}
