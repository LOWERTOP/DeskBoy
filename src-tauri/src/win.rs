// Windows：全局光标、DWM 前台窗口矩形、非阻塞键盘钩子、事件驱动剪贴板、系统音量与扬声器峰值
use std::cell::RefCell;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicIsize, AtomicU32, AtomicU64, Ordering};
use std::sync::{mpsc, OnceLock};
use std::time::Instant;
use tauri::{AppHandle, Emitter, Manager};

#[derive(Clone, Copy, Debug)]
pub struct ForegroundInfo {
    pub rect: (f64, f64, f64, f64),
    pub mon_bounds: (f64, f64, f64, f64),
    pub mon_work: (f64, f64, f64, f64),
    pub is_fullscreen: bool,
    pub id: i64,
}

#[repr(C)]
#[derive(Default, Clone, Copy, PartialEq, Eq)]
struct Rect {
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
}

#[repr(C)]
#[derive(Default, Clone, Copy)]
struct Point {
    x: i32,
    y: i32,
}

#[repr(C)]
struct MonitorInfo {
    cb_size: u32,
    rc_monitor: Rect,
    rc_work: Rect,
    dw_flags: u32,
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

#[repr(C)]
struct WndClassW {
    style: u32,
    lpfn_wnd_proc: WndProc,
    cb_cls_extra: i32,
    cb_wnd_extra: i32,
    h_instance: isize,
    h_icon: isize,
    h_cursor: isize,
    hbr_background: isize,
    lpsz_menu_name: *const u16,
    lpsz_class_name: *const u16,
}

type HookProc = unsafe extern "system" fn(i32, usize, isize) -> isize;
type WndProc = unsafe extern "system" fn(isize, u32, usize, isize) -> isize;
type WinEventProc = unsafe extern "system" fn(isize, u32, isize, i32, i32, u32, u32);

#[link(name = "user32")]
extern "system" {
    fn GetForegroundWindow() -> isize;
    fn MessageBoxW(hwnd: isize, text: *const u16, caption: *const u16, flags: u32) -> i32;
    fn GetWindowRect(hwnd: isize, rect: *mut Rect) -> i32;
    fn IsWindowVisible(hwnd: isize) -> i32;
    fn IsWindow(hwnd: isize) -> i32;
    fn ShowWindow(hwnd: isize, cmd_show: i32) -> i32;
    fn IsIconic(hwnd: isize) -> i32;
    fn IsZoomed(hwnd: isize) -> i32;
    fn GetClassNameW(hwnd: isize, buf: *mut u16, max: i32) -> i32;
    fn GetCursorPos(p: *mut Point) -> i32;
    fn GetAsyncKeyState(vk: i32) -> i16;
    fn GetKeyState(vk: i32) -> i16;
    fn ToUnicodeEx(
        vk: u32,
        scan: u32,
        state: *const u8,
        buf: *mut u16,
        n: i32,
        flags: u32,
        layout: isize,
    ) -> i32;
    fn GetKeyboardLayout(thread: u32) -> isize;
    fn GetWindowThreadProcessId(hwnd: isize, pid: *mut u32) -> u32;
    fn MapVirtualKeyW(code: u32, map_type: u32) -> u32;
    fn AttachThreadInput(id_attach: u32, id_attach_to: u32, attach: i32) -> i32;
    fn SetWindowsHookExW(id: i32, proc_: HookProc, hmod: isize, thread: u32) -> isize;
    fn UnhookWindowsHookEx(hhk: isize) -> i32;
    fn CallNextHookEx(hook: isize, code: i32, wp: usize, lp: isize) -> isize;
    fn GetMessageW(msg: *mut Msg, hwnd: isize, min: u32, max: u32) -> i32;
    fn PeekMessageW(msg: *mut Msg, hwnd: isize, min: u32, max: u32, remove: u32) -> i32;
    fn PostQuitMessage(exit_code: i32);
    fn TranslateMessage(msg: *const Msg) -> i32;
    fn DispatchMessageW(msg: *const Msg) -> isize;
    fn PostMessageW(hwnd: isize, msg: u32, wp: usize, lp: isize) -> i32;
    fn PostThreadMessageW(id_thread: u32, msg: u32, wp: usize, lp: isize) -> i32;
    fn SetForegroundWindow(hwnd: isize) -> i32;
    fn IsHungAppWindow(hwnd: isize) -> i32;
    fn MonitorFromWindow(hwnd: isize, flags: u32) -> isize;
    fn MonitorFromPoint(pt: Point, flags: u32) -> isize;
    fn GetMonitorInfoW(hmon: isize, info: *mut MonitorInfo) -> i32;
    fn SetWindowPos(
        hwnd: isize,
        insert_after: isize,
        x: i32,
        y: i32,
        cx: i32,
        cy: i32,
        flags: u32,
    ) -> i32;
    fn GetWindowLongW(hwnd: isize, index: i32) -> i32;
    fn SetWindowLongW(hwnd: isize, index: i32, new_long: i32) -> i32;
    fn GetWindow(hwnd: isize, cmd: u32) -> isize;
    fn GetTopWindow(hwnd: isize) -> isize;
    fn EnumWindows(cb: unsafe extern "system" fn(isize, isize) -> i32, param: isize) -> i32;
    fn RegisterClassW(wc: *const WndClassW) -> u16;
    fn CreateWindowExW(
        ex_style: u32,
        class_name: *const u16,
        window_name: *const u16,
        style: u32,
        x: i32,
        y: i32,
        w: i32,
        h: i32,
        parent: isize,
        menu: isize,
        instance: isize,
        param: *const std::ffi::c_void,
    ) -> isize;
    fn DestroyWindow(hwnd: isize) -> i32;
    fn DefWindowProcW(hwnd: isize, msg: u32, wp: usize, lp: isize) -> isize;
    fn AddClipboardFormatListener(hwnd: isize) -> i32;
    fn RemoveClipboardFormatListener(hwnd: isize) -> i32;
    fn IsClipboardFormatAvailable(format: u32) -> i32;
    fn RegisterClipboardFormatW(name: *const u16) -> u32;
    fn GetDC(hwnd: isize) -> isize;
    fn ReleaseDC(hwnd: isize, hdc: isize) -> i32;
    fn GetSystemMetrics(index: i32) -> i32;
    fn SetWinEventHook(
        event_min: u32,
        event_max: u32,
        hmod_win_event_proc: isize,
        pfn_win_event_proc: WinEventProc,
        id_process: u32,
        id_thread: u32,
        dw_flags: u32,
    ) -> isize;
    fn UnhookWinEvent(hook: isize) -> i32;
    fn UpdateLayeredWindow(
        hwnd: isize,
        hdc_dst: isize,
        ppt_dst: *const Point,
        psize: *const Size,
        hdc_src: isize,
        ppt_src: *const Point,
        cr_key: u32,
        pblend: *const BlendFunction,
        dw_flags: u32,
    ) -> i32;
}

#[link(name = "dwmapi")]
extern "system" {
    fn DwmGetWindowAttribute(
        hwnd: isize,
        attr: u32,
        pv: *mut std::ffi::c_void,
        cb: u32,
    ) -> i32;
}

#[link(name = "kernel32")]
extern "system" {
    fn GetModuleHandleW(name: *const u16) -> isize;
    fn GetCurrentProcessId() -> u32;
    fn GetCurrentThreadId() -> u32;
}

#[link(name = "gdi32")]
extern "system" {
    fn CreateCompatibleDC(hdc: isize) -> isize;
    fn CreateCompatibleBitmap(hdc: isize, w: i32, h: i32) -> isize;
    fn SelectObject(hdc: isize, obj: isize) -> isize;
    fn BitBlt(dst: isize, x: i32, y: i32, w: i32, h: i32, src: isize, sx: i32, sy: i32, rop: u32) -> i32;
    fn DeleteObject(obj: isize) -> i32;
    fn DeleteDC(hdc: isize) -> i32;
    fn GetDIBits(hdc: isize, bmp: isize, start: u32, lines: u32, bits: *mut u8, bmi: *mut BitmapInfo, usage: u32) -> i32;
    fn CreateDIBSection(
        hdc: isize,
        pbmi: *const BitmapInfo,
        usage: u32,
        ppv_bits: *mut *mut std::ffi::c_void,
        hsection: isize,
        offset: u32,
    ) -> isize;
}

#[repr(C)]
struct Guid {
    data1: u32,
    data2: u16,
    data3: u16,
    data4: [u8; 8],
}

#[link(name = "shell32")]
extern "system" {
    fn ShellExecuteW(
        hwnd: isize,
        op: *const u16,
        file: *const u16,
        params: *const u16,
        dir: *const u16,
        show: i32,
    ) -> isize;
    fn SHGetKnownFolderPath(
        rfid: *const Guid,
        flags: u32,
        token: isize,
        ppsz_path: *mut *mut u16,
    ) -> i32;
    fn SHChangeNotify(
        w_event_id: i32,
        u_flags: u32,
        dw_item1: *const std::ffi::c_void,
        dw_item2: *const std::ffi::c_void,
    );
}

#[link(name = "ole32")]
extern "system" {
    fn CoTaskMemFree(pv: *mut std::ffi::c_void);
}

#[link(name = "advapi32")]
extern "system" {
    fn RegCreateKeyExW(
        hkey: isize,
        sub_key: *const u16,
        reserved: u32,
        class: *const u16,
        options: u32,
        sam_desired: u32,
        sec_attr: *const std::ffi::c_void,
        result: *mut isize,
        disposition: *mut u32,
    ) -> i32;
    fn RegSetValueExW(
        hkey: isize,
        value_name: *const u16,
        reserved: u32,
        dw_type: u32,
        data: *const u8,
        cb_data: u32,
    ) -> i32;
    fn RegDeleteTreeW(hkey: isize, sub_key: *const u16) -> i32;
    fn RegCloseKey(hkey: isize) -> i32;
}

/// 用系统默认程序打开文件 / 文件夹 / 网址。
/// 不经过 `cmd /C start`，路径里出现 & ^ % " 时不会被命令解释器拆坏。
pub fn shell_open(target: &str) -> Result<(), String> {
    let wide: Vec<u16> = target.encode_utf16().chain(std::iter::once(0)).collect();
    let op: Vec<u16> = "open".encode_utf16().chain(std::iter::once(0)).collect();
    let ret = unsafe {
        ShellExecuteW(
            0,
            op.as_ptr(),
            wide.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            1,
        )
    };
    if ret as isize > 32 {
        Ok(())
    } else {
        Err(format!("ShellExecuteW 返回 {}", ret as isize))
    }
}

#[repr(C)]
#[derive(Default, Clone, Copy)]
struct BitmapInfoHeader {
    bi_size: u32,
    bi_width: i32,
    bi_height: i32,
    bi_planes: u16,
    bi_bit_count: u16,
    bi_compression: u32,
    bi_size_image: u32,
    bi_x_pels_per_meter: i32,
    bi_y_pels_per_meter: i32,
    bi_clr_used: u32,
    bi_clr_important: u32,
}

#[repr(C)]
struct BitmapInfo {
    header: BitmapInfoHeader,
    colors: [u32; 3],
}

const SRCCOPY: u32 = 0x00CC_0020;
const CAPTUREBLT: u32 = 0x4000_0000;
const DIB_RGB_COLORS: u32 = 0;
const SM_SWAPBUTTON: i32 = 23;
const SM_XVIRTUALSCREEN: i32 = 76;
const SM_YVIRTUALSCREEN: i32 = 77;
const SM_CXVIRTUALSCREEN: i32 = 78;
const SM_CYVIRTUALSCREEN: i32 = 79;

const WH_KEYBOARD_LL: i32 = 13;
const WM_KEYDOWN: u32 = 0x0100;
const WM_KEYUP: u32 = 0x0101;
const WM_SYSKEYDOWN: u32 = 0x0104;
const WM_SYSKEYUP: u32 = 0x0105;
const PM_NOREMOVE: u32 = 0x0000;
const WM_CLIPBOARDUPDATE: u32 = 0x031D;
const WM_APP_SYNC_CLIP: u32 = 0x8001;
const WM_APP_TOGGLE_HOOK: u32 = 0x8002;
const WM_APP_QUIT_HOOK: u32 = 0x8003;
const HWND_MESSAGE: isize = -3;

const DWMWA_EXTENDED_FRAME_BOUNDS: u32 = 9;
const DWMWA_CLOAKED: u32 = 14;
const MONITOR_DEFAULTTONEAREST: u32 = 2;
const GWL_STYLE: i32 = -16;
const GWL_EXSTYLE: i32 = -20;
const WS_CAPTION: i32 = 0x00C00000;
const WS_THICKFRAME: i32 = 0x0004_0000;
const WS_EX_TOPMOST: i32 = 0x0000_0008;
const WS_EX_TRANSPARENT: i32 = 0x0000_0020;
const WS_EX_TOOLWINDOW: i32 = 0x0000_0080;
const WS_EX_LAYERED: i32 = 0x0008_0000;
const WS_EX_NOACTIVATE: i32 = 0x0800_0000;
const SW_SHOWNOACTIVATE: i32 = 4;
const SW_RESTORE: i32 = 9;
const CF_UNICODETEXT: u32 = 13;
const CF_HDROP: u32 = 15;
const GW_HWNDNEXT: u32 = 2;
const GW_HWNDPREV: u32 = 3;
const GW_OWNER: u32 = 4;

const HWND_TOP: isize = 0;
const HWND_TOPMOST: isize = -1;
const HWND_NOTOPMOST: isize = -2;
const SWP_NOSIZE: u32 = 0x0001;
const SWP_NOMOVE: u32 = 0x0002;
const SWP_NOZORDER: u32 = 0x0004;
const SWP_NOACTIVATE: u32 = 0x0010;
const SWP_FRAMECHANGED: u32 = 0x0020;
const SWP_SHOWWINDOW: u32 = 0x0040;
const SWP_NOOWNERZORDER: u32 = 0x0200;
const SWP_ASYNCWINDOWPOS: u32 = 0x4000;

const EVENT_SYSTEM_FOREGROUND: u32 = 0x0003;
const EVENT_OBJECT_SHOW: u32 = 0x8002;
const EVENT_OBJECT_REORDER: u32 = 0x8004;
const OBJID_WINDOW: i32 = 0;
const WINEVENT_OUTOFCONTEXT: u32 = 0x0000;
const WINEVENT_SKIPOWNPROCESS: u32 = 0x0002;
const MAPVK_VSC_TO_VK_EX: u32 = 3;

#[derive(Clone, Copy)]
struct KeyEvent {
    vk: u32,
    scan: u32,
    flags: u32,
    shift: bool,
    ctrl: bool,
    alt: bool,
    caps: bool,
}

#[derive(Clone, Copy)]
enum ClipCmd {
    Reseed,
    Update(u64),
    Quit,
}

static KEY_TX: OnceLock<mpsc::SyncSender<KeyEvent>> = OnceLock::new();
static KEY_THREAD_ID: AtomicU32 = AtomicU32::new(0);
static Z_THREAD_ID: AtomicU32 = AtomicU32::new(0);
static CLIP_HWND: AtomicIsize = AtomicIsize::new(0);
static CLIP_TX: OnceLock<mpsc::Sender<ClipCmd>> = OnceLock::new();
static CLIP_SEQ: AtomicU64 = AtomicU64::new(0);
static CLIP_STOP: AtomicBool = AtomicBool::new(false);
static Z_EVENT_LAST_MS: AtomicU64 = AtomicU64::new(0);
static PET_HWND: AtomicIsize = AtomicIsize::new(0);
static PET_HWNDS: OnceLock<std::sync::Mutex<Vec<isize>>> = OnceLock::new();
static FX_HWND: AtomicIsize = AtomicIsize::new(0);
static SOCK_HWND: AtomicIsize = AtomicIsize::new(0);
static SHOT_HWND: AtomicIsize = AtomicIsize::new(0);
static TASKBAR_GUARD: AtomicBool = AtomicBool::new(true);
static TASKBAR_RECHECK_ACTIVE: AtomicBool = AtomicBool::new(false);
static PIN_TOPMOST: AtomicBool = AtomicBool::new(false);
static PET_VISIBLE: AtomicBool = AtomicBool::new(false);
static PET_DRAGGING: AtomicBool = AtomicBool::new(false);
static FULLSCREEN_ACTIVE: AtomicBool = AtomicBool::new(false);
static DOCK_TARGETS: OnceLock<std::sync::Mutex<std::collections::HashMap<isize, isize>>> =
    OnceLock::new();
static Z_EPOCH: OnceLock<Instant> = OnceLock::new();
/// 每只桌宠各自的抬升节流（旧实现全局共享，多只时同一轮只有第一只被抬）
static Z_LAST_RAISE: OnceLock<std::sync::Mutex<std::collections::HashMap<isize, u64>>> =
    OnceLock::new();
/// 键盘/剪贴板采集开关下沉到 Rust：关掉或桌宠隐藏时钩子真正卸载，不拦截/不上报
static KEY_ENABLED: AtomicBool = AtomicBool::new(true);
static CLIP_ENABLED: AtomicBool = AtomicBool::new(true);
static MOD_SHIFT: AtomicBool = AtomicBool::new(false);
static MOD_CTRL: AtomicBool = AtomicBool::new(false);
static MOD_ALT: AtomicBool = AtomicBool::new(false);

#[inline]
fn key_hook_wanted() -> bool {
    KEY_ENABLED.load(Ordering::SeqCst) && PET_VISIBLE.load(Ordering::SeqCst)
}

pub fn set_key_enabled(on: bool) {
    let prev = KEY_ENABLED.swap(on, Ordering::SeqCst);
    if prev != on {
        let tid = KEY_THREAD_ID.load(Ordering::Acquire);
        if tid != 0 {
            unsafe {
                PostThreadMessageW(tid, WM_APP_TOGGLE_HOOK, if key_hook_wanted() { 1 } else { 0 }, 0);
            }
        }
    }
}

pub fn set_pet_visible(visible: bool) {
    let prev = PET_VISIBLE.swap(visible, Ordering::SeqCst);
    if prev != visible {
        let tid = KEY_THREAD_ID.load(Ordering::Acquire);
        if tid != 0 {
            unsafe {
                PostThreadMessageW(tid, WM_APP_TOGGLE_HOOK, if key_hook_wanted() { 1 } else { 0 }, 0);
            }
        }
    }
}

pub fn set_clip_enabled(on: bool) {
    let prev = CLIP_ENABLED.swap(on, Ordering::SeqCst);
    if on && !prev {
        if let Some(tx) = CLIP_TX.get() {
            let _ = tx.send(ClipCmd::Reseed);
        }
    }
    if prev != on || on {
        let hwnd = CLIP_HWND.load(Ordering::Acquire);
        if hwnd != 0 {
            unsafe {
                PostMessageW(hwnd, WM_APP_SYNC_CLIP, if on { 1 } else { 0 }, 0);
            }
        }
    }
}

pub fn shutdown_hooks() {
    CLIP_STOP.store(true, Ordering::SeqCst);
    if let Some(tx) = CLIP_TX.get() {
        let _ = tx.send(ClipCmd::Quit);
    }
    let ktid = KEY_THREAD_ID.load(Ordering::Acquire);
    if ktid != 0 {
        unsafe { PostThreadMessageW(ktid, WM_APP_QUIT_HOOK, 0, 0); }
    }
    let ztid = Z_THREAD_ID.load(Ordering::Acquire);
    if ztid != 0 {
        unsafe { PostThreadMessageW(ztid, WM_APP_QUIT_HOOK, 0, 0); }
    }
    let chwnd = CLIP_HWND.load(Ordering::Acquire);
    if chwnd != 0 {
        unsafe { PostMessageW(chwnd, WM_APP_QUIT_HOOK, 0, 0); }
    }
}

/// 任务栏遮挡保护开关（pet.ini: taskbar_guard）
pub fn set_taskbar_guard(on: bool) {
    TASKBAR_GUARD.store(on, Ordering::Relaxed);
}

pub fn taskbar_guard() -> bool {
    TASKBAR_GUARD.load(Ordering::Relaxed)
}

/// 全屏置顶开关（pet.ini: pin_topmost）
pub fn set_pin_topmost(on: bool) {
    PIN_TOPMOST.store(on, Ordering::Relaxed);
}

/// 标记当前是否有桌宠正在被拖拽；非全屏置顶模式下开始拖拽时将其抬到普通窗口层顶部（不抢 TOPMOST）
pub fn set_pet_dragging(pet_hwnd: isize, on: bool) {
    PET_DRAGGING.store(on, Ordering::Relaxed);
    if on && pet_hwnd != 0 && !PIN_TOPMOST.load(Ordering::Relaxed) {
        let ex_style = unsafe { GetWindowLongW(pet_hwnd, GWL_EXSTYLE) };
        if (ex_style & WS_EX_TOPMOST) == 0 {
            let flags = SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER;
            unsafe {
                SetWindowPos(pet_hwnd, HWND_TOP, 0, 0, 0, 0, flags);
            }
        }
    }
}

pub fn set_fullscreen(on: bool) {
    FULLSCREEN_ACTIVE.store(on, Ordering::Relaxed);
}

pub fn set_dock_target(pet_hwnd: isize, target_hwnd: isize) {
    if pet_hwnd == 0 {
        return;
    }
    let map = DOCK_TARGETS.get_or_init(|| std::sync::Mutex::new(std::collections::HashMap::new()));
    if let Ok(mut m) = map.lock() {
        if target_hwnd == 0 || target_hwnd == pet_hwnd {
            m.remove(&pet_hwnd);
        } else {
            m.insert(pet_hwnd, target_hwnd);
        }
    }
}

pub fn clear_dock_targets() {
    if let Some(map) = DOCK_TARGETS.get() {
        if let Ok(mut m) = map.lock() {
            m.clear();
        }
    }
}

fn dock_target_of(pet_hwnd: isize) -> isize {
    DOCK_TARGETS
        .get()
        .and_then(|m| m.lock().ok())
        .and_then(|m| m.get(&pet_hwnd).copied())
        .unwrap_or(0)
}

pub fn register_pet_hwnd(hwnd: isize) {
    if hwnd == 0 {
        return;
    }
    let list = PET_HWNDS.get_or_init(|| std::sync::Mutex::new(Vec::new()));
    if let Ok(mut v) = list.lock() {
        if !v.contains(&hwnd) {
            v.push(hwnd);
        }
        v.retain(|&h| unsafe { IsWindow(h) } != 0);
    }
}

pub fn unregister_pet_hwnd(hwnd: isize) {
    if let Some(list) = PET_HWNDS.get() {
        if let Ok(mut v) = list.lock() {
            v.retain(|&h| (hwnd == 0 || h != hwnd) && unsafe { IsWindow(h) } != 0);
        }
    }
    if hwnd != 0 {
        if let Some(map) = DOCK_TARGETS.get() {
            if let Ok(mut m) = map.lock() {
                m.remove(&hwnd);
            }
        }
    }
}

fn is_pet_hwnd(hwnd: isize) -> bool {
    if hwnd == 0 {
        return false;
    }
    if hwnd == PET_HWND.load(Ordering::Relaxed) {
        return true;
    }
    PET_HWNDS
        .get()
        .and_then(|m| m.lock().ok())
        .map(|v| v.contains(&hwnd))
        .unwrap_or(false)
}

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
    if hwnd == 0 {
        return false;
    }
    let mut pid = 0u32;
    unsafe { GetWindowThreadProcessId(hwnd, &mut pid) };
    pid == unsafe { GetCurrentProcessId() }
}

const SHELL_CLASS: [&str; 8] = [
    "Progman",
    "WorkerW",
    "Shell_TrayWnd",
    "Shell_SecondaryTrayWnd",
    "Windows.UI.Core.CoreWindow",
    "TopLevelWindowForOverflowXamlIsland",
    "XamlExplorerHostIslandWindow",
    "PetWndClass",
];

fn visual_rect(hwnd: isize) -> Option<Rect> {
    let mut r = Rect::default();
    let hr = unsafe {
        DwmGetWindowAttribute(
            hwnd,
            DWMWA_EXTENDED_FRAME_BOUNDS,
            (&mut r as *mut Rect).cast(),
            std::mem::size_of::<Rect>() as u32,
        )
    };
    if hr == 0 && r.right > r.left && r.bottom > r.top {
        return Some(r);
    }
    if unsafe { GetWindowRect(hwnd, &mut r) } != 0 {
        return Some(r);
    }
    None
}

fn is_cloaked(hwnd: isize) -> bool {
    let mut cloaked: u32 = 0;
    let hr = unsafe {
        DwmGetWindowAttribute(
            hwnd,
            DWMWA_CLOAKED,
            (&mut cloaked as *mut u32).cast(),
            std::mem::size_of::<u32>() as u32,
        )
    };
    hr == 0 && cloaked != 0
}

fn valid_target_rect(hwnd: isize) -> Option<Rect> {
    if hwnd == 0 || ours(hwnd) {
        return None;
    }
    unsafe {
        if IsWindowVisible(hwnd) == 0 || IsIconic(hwnd) != 0 {
            return None;
        }
    }
    if is_cloaked(hwnd) {
        return None;
    }
    let cls = class_of(hwnd);
    if SHELL_CLASS.contains(&cls.as_str()) {
        return None;
    }
    let r = visual_rect(hwnd)?;
    let w = (r.right - r.left) as f64;
    let h = (r.bottom - r.top) as f64;
    if w < 200.0 || h < 120.0 {
        return None;
    }
    Some(r)
}

/// 窗口是否已关闭、隐藏、最小化或处于其他虚拟桌面（吸附目标消失判定）
pub fn window_gone(id: i64) -> bool {
    if id == 0 { return false; }
    let hwnd = id as isize;
    unsafe {
        IsWindow(hwnd) == 0
            || IsWindowVisible(hwnd) == 0
            || IsIconic(hwnd) != 0
            || is_cloaked(hwnd)
    }
}

/// 全局光标物理像素坐标
pub fn cursor_desktop() -> Option<(f64, f64)> {
    let mut p = Point::default();
    if unsafe { GetCursorPos(&mut p) } == 0 {
        return None;
    }
    Some((p.x as f64, p.y as f64))
}

/// 前台有效窗口的可视矩形、所在显示器物理边界与全屏判定
pub fn foreground_info() -> Option<ForegroundInfo> {
    let hwnd = unsafe { GetForegroundWindow() };
    let r = valid_target_rect(hwnd)?;
    let hmon = unsafe { MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST) };
    let mut mi = MonitorInfo {
        cb_size: std::mem::size_of::<MonitorInfo>() as u32,
        rc_monitor: Rect::default(),
        rc_work: Rect::default(),
        dw_flags: 0,
    };
    if hmon == 0 || unsafe { GetMonitorInfoW(hmon, &mut mi) } == 0 {
        return None;
    }
    let m = mi.rc_monitor;
    let wa = mi.rc_work;
    let covers = r.left <= m.left + 2
        && r.top <= m.top + 2
        && r.right >= m.right - 2
        && r.bottom >= m.bottom - 2;
    // 全屏判定必须同时满足「铺满整块显示器」+「没有标题栏」。
    // 旧实现在任务栏不是自动隐藏时只要铺满屏幕就算全屏，
    // 某些最大化窗口（无边框 IDE / 播放器暖场页）会被误判，
    // 桌宠随即被自动隐藏，用户看到的就是「大壮莫名其妙不见了」
    let auto_hide_tb = (wa.left - m.left).abs() <= 2
        && (wa.top - m.top).abs() <= 2
        && (wa.right - m.right).abs() <= 2
        && (wa.bottom - m.bottom).abs() <= 2;
    let is_fullscreen = if covers {
        let style = unsafe { GetWindowLongW(hwnd, GWL_STYLE) };
        let zoomed_frame =
            auto_hide_tb && unsafe { IsZoomed(hwnd) } != 0 && (style & WS_THICKFRAME) != 0;
        (style & WS_CAPTION) != WS_CAPTION && !zoomed_frame
    } else {
        false
    };
    Some(ForegroundInfo {
        rect: (
            r.left as f64,
            r.top as f64,
            (r.right - r.left) as f64,
            (r.bottom - r.top) as f64,
        ),
        mon_bounds: (
            m.left as f64,
            m.top as f64,
            (m.right - m.left) as f64,
            (m.bottom - m.top) as f64,
        ),
        mon_work: (
            wa.left as f64,
            wa.top as f64,
            (wa.right - wa.left) as f64,
            (wa.bottom - wa.top) as f64,
        ),
        is_fullscreen,
        id: hwnd as i64,
    })
}

/// 顶边靠近锚点、且与桌宠水平区间重叠的最上层未被遮挡有效窗口（拖拽吸附用，z序枚举）。
pub fn window_at(x0: f64, x1: f64, y: f64, tol: f64) -> Option<ForegroundInfo> {
    struct Ctx {
        x0: i32,
        x1: i32,
        y: i32,
        tol: i32,
        found: isize,
        occluders: Vec<Rect>,
    }
    fn top_edge_occluded(r: &Rect, x0: i32, x1: i32, occluders: &[Rect]) -> bool {
        let sx0 = r.left.max(x0);
        let sx1 = r.right.min(x1);
        if sx1 <= sx0 {
            return false;
        }
        // 检查桌面水平交叠段的顶边是否被任意上层不透明窗口完整遮挡
        occluders.iter().any(|o| {
            o.left <= sx0 && o.right >= sx1 && o.top <= r.top + 8 && o.bottom >= r.top + 8
        })
    }
    unsafe extern "system" fn cb(hwnd: isize, param: isize) -> i32 {
        let ctx = &mut *(param as *mut Ctx);
        if IsWindowVisible(hwnd) != 0 && IsIconic(hwnd) == 0 && !ours(hwnd) && !is_cloaked(hwnd) {
            if let Some(r) = valid_target_rect(hwnd) {
                if ctx.x1 > r.left && ctx.x0 < r.right && (ctx.y - r.top).abs() <= ctx.tol {
                    if !top_edge_occluded(&r, ctx.x0, ctx.x1, &ctx.occluders) {
                        ctx.found = hwnd;
                        return 0;
                    }
                }
                if ctx.occluders.len() < 32 {
                    ctx.occluders.push(r);
                }
            }
        }
        1
    }
    let mut ctx = Ctx {
        x0: x0 as i32,
        x1: x1 as i32,
        y: y as i32,
        tol: tol.max(0.0) as i32,
        found: 0,
        occluders: Vec::new(),
    };
    unsafe { EnumWindows(cb, &mut ctx as *mut Ctx as isize) };
    if ctx.found == 0 { return None; }
    let r = valid_target_rect(ctx.found)?;
    Some(ForegroundInfo {
        rect: (r.left as f64, r.top as f64, (r.right - r.left) as f64, (r.bottom - r.top) as f64),
        mon_bounds: (0.0, 0.0, 0.0, 0.0), mon_work: (0.0, 0.0, 0.0, 0.0), is_fullscreen: false, id: ctx.found as i64,
    })
}

/// 原子设置窗口物理位置（以及可选的物理尺寸），避免拆成两次 SetWindowPos 触发跨屏 DPI 跳变
pub fn set_hwnd_rect(hwnd: isize, x: i32, y: i32, w: i32, h: i32, resize: bool) {
    if hwnd == 0 {
        return;
    }
    // 纯移动（抛飞/拖拽每帧）走异步投递：同步 SetWindowPos 会等窗口线程处理
    // WM_WINDOWPOSCHANGING，WebView2 繁忙时 IPC 往返抖动、窗口位置一顿一跳
    let flags = SWP_NOZORDER | SWP_NOACTIVATE
        | if resize { 0 } else { SWP_NOSIZE | SWP_ASYNCWINDOWPOS };
    unsafe {
        SetWindowPos(hwnd, 0, x, y, w.max(1), h.max(1), flags);
    }
}

/// 将无边框截图覆盖窗强制展开到完整虚拟屏幕物理矩形（兼容异构 DPI / 负坐标副屏）。
/// 跨屏移动时 Windows 可能触发 WM_DPICHANGED 改写窗口尺寸，这里校验 GetWindowRect 并在不符时立即重设一次。
pub fn apply_shot_rect(hwnd: isize, x: i32, y: i32, w: i32, h: i32) {
    if hwnd == 0 || w <= 0 || h <= 0 {
        return;
    }
    let flags = SWP_FRAMECHANGED | SWP_NOACTIVATE | SWP_NOOWNERZORDER;
    unsafe {
        if IsIconic(hwnd) != 0 {
            ShowWindow(hwnd, SW_RESTORE);
        }
        let style = GetWindowLongW(hwnd, GWL_STYLE);
        // WS_MAXIMIZE (0x01000000) 会把无边框窗口限制在单屏工作区内
        if (style & 0x0100_0000) != 0 {
            SetWindowLongW(hwnd, GWL_STYLE, style & !0x0100_0000);
        }
        SetWindowPos(hwnd, HWND_TOPMOST, x, y, w, h, flags);
        let mut got = Rect::default();
        if GetWindowRect(hwnd, &mut got) != 0
            && (got.left != x || got.top != y || got.right - got.left != w || got.bottom - got.top != h)
        {
            SetWindowPos(hwnd, HWND_TOPMOST, x, y, w, h, flags);
        }
    }
}

fn sync_window_topmost(hwnd: isize) {
    let flags = SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER | SWP_ASYNCWINDOWPOS;
    unsafe {
        SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, flags);
    }
}

/// 刷新 Win32 窗口样式与命中测试缓存（配合 Tauri set_ignore_cursor_events 使用，不私自改写 GWL_EXSTYLE）
pub fn refresh_window_frame(hwnd: isize) {
    if hwnd == 0 {
        return;
    }
    unsafe {
        SetWindowPos(
            hwnd,
            0,
            0,
            0,
            0,
            0,
            SWP_NOMOVE
                | SWP_NOSIZE
                | SWP_NOZORDER
                | SWP_NOACTIVATE
                | SWP_FRAMECHANGED
                | SWP_ASYNCWINDOWPOS,
        );
    }
}

fn is_taskbar_or_preview_class(cls: &str) -> bool {
    matches!(
        cls,
        "Shell_TrayWnd"
            | "Shell_SecondaryTrayWnd"
            | "TaskListThumbnailWnd"
            | "TaskListOverlayWnd"
    )
}

fn is_z_overlay_exempt_class(cls: &str) -> bool {
    matches!(
        cls,
        "Progman"
            | "WorkerW"
            | "IME"
            | "MSCTFIME UI"
            | "tooltips_class32"
            | "Windows.UI.Core.CoreWindow"
            | "ApplicationFrameInputSinkWindow"
            | "Shell_TrayWnd"
            | "Shell_SecondaryTrayWnd"
            | "NotifyIconOverflowWindow"
            | "Xaml_WindowedPopupClass"
            | "TopLevelWindowForOverflowXamlIsland"
            | "XamlExplorerHostIslandWindow"
    )
}

fn rects_intersect(a: &Rect, b: &Rect) -> bool {
    a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
}

/// 鼠标主键当前是否按下（兼容 Windows 左手习惯交换主副键）
pub fn lbutton_down() -> bool {
    unsafe {
        let vk = if GetSystemMetrics(SM_SWAPBUTTON) != 0 { 0x02 } else { 0x01 };
        (GetAsyncKeyState(vk) as i16) < 0
    }
}

/// 鼠标副键（逻辑右键）当前是否按下
pub fn rbutton_down() -> bool {
    unsafe {
        let vk = if GetSystemMetrics(SM_SWAPBUTTON) != 0 { 0x01 } else { 0x02 };
        (GetAsyncKeyState(vk) as i16) < 0
    }
}

fn live_pet_hwnds() -> Vec<isize> {
    let mut out = PET_HWNDS
        .get()
        .and_then(|m| m.lock().ok())
        .map(|v| v.clone())
        .unwrap_or_default();
    let main = PET_HWND.load(Ordering::Relaxed);
    if main != 0 && !out.contains(&main) {
        out.insert(0, main);
    }
    out.retain(|&h| h != 0 && unsafe { IsWindow(h) } != 0);
    out
}

/// 把非置顶的设置面板拉到普通应用最前并尝试激活焦点，同时不遮挡置顶桌宠
pub fn bring_window_to_front(hwnd: isize) {
    if hwnd == 0 {
        return;
    }
    let flags = SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW | SWP_NOOWNERZORDER;
    unsafe {
        // 面板已打开但被最小化时 show/SetWindowPos 不恢复，必须先 SW_RESTORE
        if IsIconic(hwnd) != 0 {
            ShowWindow(hwnd, SW_RESTORE);
        }
        // 先瞬时放进 TOPMOST 再撤回 NOTOPMOST：能干净地越过全屏/普通窗口 Z 序，
        // 同时保证设置页本身不留 TOPMOST，让桌宠依然盖在设置页与任务栏之上
        SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, flags | SWP_NOACTIVATE);
        SetWindowPos(hwnd, HWND_NOTOPMOST, 0, 0, 0, 0, flags);
        let fg = GetForegroundWindow();
        let target_tid = GetWindowThreadProcessId(hwnd, std::ptr::null_mut());
        let fg_tid = if fg != 0 {
            GetWindowThreadProcessId(fg, std::ptr::null_mut())
        } else {
            0
        };
        if fg != 0 && fg != hwnd && fg_tid != 0 && target_tid != 0 && fg_tid != target_tid && IsHungAppWindow(fg) == 0 {
            let attached = AttachThreadInput(fg_tid, target_tid, 1) != 0;
            SetForegroundWindow(hwnd);
            if attached {
                AttachThreadInput(fg_tid, target_tid, 0);
            }
        } else {
            SetForegroundWindow(hwnd);
        }
    }
    let pin = PIN_TOPMOST.load(Ordering::Relaxed);
    if pin {
        for pet in live_pet_hwnds() {
            ensure_pin_topmost(pet, None);
        }
    }
}

pub fn set_fx_hwnd(hwnd: isize) {
    FX_HWND.store(hwnd, Ordering::Relaxed);
}

pub fn set_sock_hwnd(hwnd: isize) {
    SOCK_HWND.store(hwnd, Ordering::Relaxed);
}

pub fn set_shot_hwnd(hwnd: isize) {
    SHOT_HWND.store(hwnd, Ordering::Relaxed);
}

pub fn bring_topmost_no_activate(hwnd: isize) {
    if hwnd == 0 {
        return;
    }
    let flags = SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER | SWP_ASYNCWINDOWPOS;
    unsafe {
        SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, flags);
    }
}

/// 以不抢焦点/不激活的方式显示窗口，并按需附加穿透样式（飞袜等覆盖窗避免触发 panel blur）
pub fn show_window_no_activate(hwnd: isize, topmost: bool, click_through: bool) {
    if hwnd == 0 {
        return;
    }
    unsafe {
        let mut ex = GetWindowLongW(hwnd, GWL_EXSTYLE);
        ex |= WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW;
        if click_through {
            ex |= WS_EX_TRANSPARENT | WS_EX_LAYERED;
        }
        SetWindowLongW(hwnd, GWL_EXSTYLE, ex);
        ShowWindow(hwnd, SW_SHOWNOACTIVATE);
        let z = if topmost { HWND_TOPMOST } else { 0 };
        let zflag = if topmost { 0 } else { SWP_NOZORDER };
        SetWindowPos(
            hwnd,
            z,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_NOOWNERZORDER | zflag,
        );
    }
}

fn is_pet_overlay_hwnd(hwnd: isize) -> bool {
    hwnd != 0
        && (is_pet_hwnd(hwnd)
            || hwnd == FX_HWND.load(Ordering::Relaxed)
            || hwnd == SOCK_HWND.load(Ordering::Relaxed)
            || hwnd == SHOT_HWND.load(Ordering::Relaxed))
}

fn is_pet_monitor_fullscreen(pet_hwnd: isize) -> bool {
    if !FULLSCREEN_ACTIVE.load(Ordering::Relaxed) {
        return false;
    }
    let Some(fg) = foreground_info() else {
        return false;
    };
    if !fg.is_fullscreen || fg.id == 0 {
        return false;
    }
    unsafe {
        let pm = MonitorFromWindow(pet_hwnd, MONITOR_DEFAULTTONEAREST);
        let fm = MonitorFromWindow(fg.id as isize, MONITOR_DEFAULTTONEAREST);
        pm != 0 && pm == fm
    }
}

/// 将桌宠精确放在 target_hwnd 正上方（低于遮挡 target_hwnd 的其他窗口）。
/// 若 target_hwnd 无效/最小化/被隐藏，返回 false，调用方应清除吸附目标。
fn place_just_above(pet_hwnd: isize, target_hwnd: isize) -> bool {
    if target_hwnd == 0 || target_hwnd == pet_hwnd {
        return false;
    }
    unsafe {
        if IsWindow(target_hwnd) == 0
            || IsWindowVisible(target_hwnd) == 0
            || IsIconic(target_hwnd) != 0
        {
            return false;
        }
    }
    if is_cloaked(target_hwnd) {
        return false;
    }
    let pet_top = (unsafe { GetWindowLongW(pet_hwnd, GWL_EXSTYLE) } & WS_EX_TOPMOST) != 0;
    let target_top = (unsafe { GetWindowLongW(target_hwnd, GWL_EXSTYLE) } & WS_EX_TOPMOST) != 0;

    // 幂等快路径：若跳过自身覆盖层后下一个窗口正好是 target_hwnd 且 TOPMOST 属性一致，零调用防抖动
    let mut next = unsafe { GetWindow(pet_hwnd, GW_HWNDNEXT) };
    let mut next_steps = 0;
    while next != 0 && is_pet_overlay_hwnd(next) && next_steps < 16 {
        next = unsafe { GetWindow(next, GW_HWNDNEXT) };
        next_steps += 1;
    }
    if next == target_hwnd && pet_top == target_top {
        return true;
    }

    // 寻找 target_hwnd 正上方的第一个非本宠窗口，将桌宠插在其正下方即严格高于 target_hwnd
    let mut prev = unsafe { GetWindow(target_hwnd, GW_HWNDPREV) };
    let mut prev_steps = 0;
    while prev != 0 && (prev == pet_hwnd || is_pet_overlay_hwnd(prev)) && prev_steps < 32 {
        prev = unsafe { GetWindow(prev, GW_HWNDPREV) };
        prev_steps += 1;
    }

    let flags = SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER;
    unsafe {
        if !target_top {
            if pet_top {
                SetWindowPos(pet_hwnd, HWND_NOTOPMOST, 0, 0, 0, 0, flags);
            }
            if prev == 0 || (GetWindowLongW(prev, GWL_EXSTYLE) & WS_EX_TOPMOST) != 0 {
                // target_hwnd 已处于普通窗口层最顶层
                SetWindowPos(pet_hwnd, HWND_TOP, 0, 0, 0, 0, flags);
            } else {
                SetWindowPos(pet_hwnd, prev, 0, 0, 0, 0, flags);
            }
        } else if prev == 0 {
            SetWindowPos(pet_hwnd, HWND_TOPMOST, 0, 0, 0, 0, flags);
        } else {
            SetWindowPos(pet_hwnd, prev, 0, 0, 0, 0, flags);
        }
        // 特效层（圆环菜单）、飞袜层与截图覆盖层仍保持在桌宠之上
        for overlay in [
            SOCK_HWND.load(Ordering::Relaxed),
            FX_HWND.load(Ordering::Relaxed),
            SHOT_HWND.load(Ordering::Relaxed),
        ] {
            if overlay != 0 && IsWindow(overlay) != 0 && IsWindowVisible(overlay) != 0 {
                sync_window_topmost(overlay);
            }
        }
    }
    true
}

/// 扫描桌宠是否与可见任务栏/预览缩略图重叠（忽略普通应用窗口，确保后台开浏览器时任务栏保护依然生效）
fn intersects_visible_taskbar(pet_hwnd: isize, pet_r: &Rect) -> (bool, bool, bool) {
    let mut intersects = false;
    let mut behind_taskbar = false;
    let mut menu_above = false;
    let mut seen_pet = false;
    let mut cur = unsafe { GetTopWindow(0) };
    let mut steps = 0;
    while cur != 0 && steps < 512 {
        if cur == pet_hwnd {
            seen_pet = true;
        } else if unsafe { IsWindowVisible(cur) } != 0 {
            let cls = class_of(cur);
            if cls == "#32768" && !seen_pet {
                menu_above = true;
            } else if is_taskbar_or_preview_class(&cls) && !is_cloaked(cur) {
                if let Some(cr) = visual_rect(cur) {
                    if rects_intersect(pet_r, &cr) {
                        intersects = true;
                        if !seen_pet {
                            behind_taskbar = true;
                        }
                    }
                }
            }
        }
        cur = unsafe { GetWindow(cur, GW_HWNDNEXT) };
        steps += 1;
    }
    (intersects, behind_taskbar, menu_above)
}

fn set_notopmost_only(pet_hwnd: isize) {
    let has_topmost = (unsafe { GetWindowLongW(pet_hwnd, GWL_EXSTYLE) } & WS_EX_TOPMOST) != 0;
    if has_topmost {
        let flags = SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER;
        unsafe {
            SetWindowPos(pet_hwnd, HWND_NOTOPMOST, 0, 0, 0, 0, flags);
        }
    }
}

/// 仅在从「全屏置顶」切回关闭时执行一次：
/// - 吸附到某个窗口时：精确插到该窗口正上方（低于压在该窗口上的其他窗口）；
/// - 否则若开启任务栏保护且与任务栏重叠（非全屏）：保留在任务栏之上；
/// - 否则撤下 WS_EX_TOPMOST 回到普通层（不沉底，也不强压全屏）。
pub fn demote_from_topmost(pet_hwnd: isize) {
    if pet_hwnd == 0 || unsafe { IsWindow(pet_hwnd) } == 0 {
        return;
    }
    let dock = dock_target_of(pet_hwnd);
    if dock != 0 {
        if place_just_above(pet_hwnd, dock) {
            return;
        }
        set_dock_target(pet_hwnd, 0);
    }
    if is_pet_monitor_fullscreen(pet_hwnd) {
        set_notopmost_only(pet_hwnd);
        return;
    }
    let guard = TASKBAR_GUARD.load(Ordering::Relaxed);
    if guard {
        if let Some(pet_r) = visual_rect(pet_hwnd) {
            let (intersects, _, _) = intersects_visible_taskbar(pet_hwnd, &pet_r);
            if intersects {
                return;
            }
        }
    }
    set_notopmost_only(pet_hwnd);
}

/// 非全屏置顶模式下的 Z 序协调：
/// 1. 拖拽途中不干扰层级（开始拖拽时已抬到普通层顶部，松手不强行沉底）；
/// 2. 本显示器全屏时撤下 TOPMOST，不遮挡全屏应用；
/// 3. 吸附在窗口上时：严格保持「仅高于该吸附窗口一层」；
/// 4. 未吸附时若开启任务栏遮挡保护且与任务栏重叠：抬到任务栏之上（不受后台浏览器/IDE 影响）；
/// 5. 其余情况仅确保不占 TOPMOST，遵循 Windows 标准普通窗口 Z 序（可正常拖放至窗口上，点击其他窗口自然覆盖）。
pub fn ensure_above_taskbar(pet_hwnd: isize, _panel_hwnd: Option<isize>, guard: bool) {
    ensure_above_taskbar_ex(pet_hwnd, guard, false);
}

fn ensure_above_taskbar_ex(pet_hwnd: isize, guard: bool, immediate: bool) {
    if pet_hwnd == 0 || unsafe { IsWindowVisible(pet_hwnd) } == 0 {
        return;
    }
    if PET_DRAGGING.load(Ordering::Relaxed) {
        return;
    }
    let ex_style = unsafe { GetWindowLongW(pet_hwnd, GWL_EXSTYLE) };
    let has_topmost = (ex_style & WS_EX_TOPMOST) != 0;

    if is_pet_monitor_fullscreen(pet_hwnd) {
        if has_topmost {
            set_notopmost_only(pet_hwnd);
        }
        return;
    }

    let dock = dock_target_of(pet_hwnd);
    if dock != 0 {
        if place_just_above(pet_hwnd, dock) {
            return;
        }
        set_dock_target(pet_hwnd, 0);
    }

    let Some(pet_r) = visual_rect(pet_hwnd) else {
        return;
    };
    let (intersects, behind_taskbar, menu_above) = intersects_visible_taskbar(pet_hwnd, &pet_r);
    if guard && intersects {
        if !menu_above && (!has_topmost || behind_taskbar) {
            let throttle = if immediate || !has_topmost || behind_taskbar { 0 } else { 40 };
            raise_topmost_pair_ex(pet_hwnd, throttle, false);
        }
    } else if has_topmost {
        set_notopmost_only(pet_hwnd);
    }
}

fn schedule_taskbar_recheck() {
    if TASKBAR_RECHECK_ACTIVE
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        return;
    }
    std::thread::spawn(|| {
        for delay_ms in [16u64, 40u64, 70u64] {
            std::thread::sleep(std::time::Duration::from_millis(delay_ms));
            if !PET_VISIBLE.load(Ordering::Relaxed) {
                break;
            }
            let pin = PIN_TOPMOST.load(Ordering::Relaxed);
            let guard = TASKBAR_GUARD.load(Ordering::Relaxed);
            if !pin && !guard {
                break;
            }
            for pet in live_pet_hwnds() {
                if pin {
                    ensure_pin_topmost(pet, None);
                } else {
                    ensure_above_taskbar_ex(pet, guard, true);
                }
            }
        }
        TASKBAR_RECHECK_ACTIVE.store(false, Ordering::Release);
    });
}

/// 开启「全屏置顶」时：在避免抢夺系统右键菜单与输入法浮层的前提下，将桌宠保持在遮挡它的任务栏/全屏/普通窗口之上
pub fn ensure_pin_topmost(pet_hwnd: isize, _panel_hwnd: Option<isize>) {
    if pet_hwnd == 0 || unsafe { IsWindowVisible(pet_hwnd) } == 0 {
        return;
    }
    let ex_style = unsafe { GetWindowLongW(pet_hwnd, GWL_EXSTYLE) };
    let lost_topmost = (ex_style & WS_EX_TOPMOST) == 0;
    let pet_r = visual_rect(pet_hwnd);
    let mut obscured = false;
    let mut behind_taskbar = false;
    let mut obscured_fullscreen = false;
    let mut cur = unsafe { GetWindow(pet_hwnd, GW_HWNDPREV) };
    let mut steps = 0;
    while cur != 0 && steps < 256 {
        if unsafe { IsWindowVisible(cur) } != 0 && !ours(cur) && !is_cloaked(cur) {
            let cls = class_of(cur);
            if cls == "#32768" {
                return;
            }
            if is_taskbar_or_preview_class(&cls) {
                if let (Some(pr), Some(cr)) = (&pet_r, &visual_rect(cur)) {
                    if rects_intersect(pr, cr) {
                        behind_taskbar = true;
                        obscured = true;
                    }
                }
            } else if !is_z_overlay_exempt_class(&cls) {
                if let (Some(pr), Some(cr)) = (&pet_r, &visual_rect(cur)) {
                    if rects_intersect(pr, cr) {
                        obscured = true;
                        let hmon = unsafe { MonitorFromWindow(cur, MONITOR_DEFAULTTONEAREST) };
                        let mut mi = MonitorInfo {
                            cb_size: std::mem::size_of::<MonitorInfo>() as u32,
                            rc_monitor: Rect::default(),
                            rc_work: Rect::default(),
                            dw_flags: 0,
                        };
                        if hmon != 0 && unsafe { GetMonitorInfoW(hmon, &mut mi) } != 0 {
                            let mr = mi.rc_monitor;
                            if cr.left <= mr.left + 2
                                && cr.top <= mr.top + 2
                                && cr.right >= mr.right - 2
                                && cr.bottom >= mr.bottom - 2
                            {
                                obscured_fullscreen = true;
                            }
                        }
                    }
                }
            }
        }
        cur = unsafe { GetWindow(cur, GW_HWNDPREV) };
        steps += 1;
    }
    if lost_topmost || obscured {
        // 失去 TOPMOST 或真正被全屏窗压住时才 NOTOPMOST->TOPMOST 重申；
        // 被任务栏压住时绝不能先降为 NOTOPMOST（否则会瞬间落到任务栏后面），直接 0ms 节流抬升到 TOPMOST。
        let need_reassert = lost_topmost || (obscured_fullscreen && !behind_taskbar);
        let throttle = if lost_topmost || behind_taskbar { 0 } else { 120 };
        raise_topmost_pair_ex(pet_hwnd, throttle, need_reassert);
    }
}

/// 切换全屏窗口或刚开启全屏置顶时，立即重申一次 TOPMOST（若已在 TOPMOST 层则不再先降层，防止被任务栏抢压）
pub fn force_pin_topmost(pet_hwnd: isize) {
    if pet_hwnd == 0 || unsafe { IsWindowVisible(pet_hwnd) } == 0 {
        return;
    }
    let mut cur = unsafe { GetWindow(pet_hwnd, GW_HWNDPREV) };
    let mut steps = 0;
    while cur != 0 && steps < 32 {
        if unsafe { IsWindowVisible(cur) } != 0 && !ours(cur) && class_of(cur) == "#32768" {
            return;
        }
        cur = unsafe { GetWindow(cur, GW_HWNDPREV) };
        steps += 1;
    }
    let lost_topmost = (unsafe { GetWindowLongW(pet_hwnd, GWL_EXSTYLE) } & WS_EX_TOPMOST) == 0;
    raise_topmost_pair_ex(pet_hwnd, 0, lost_topmost);
}

fn raise_topmost_pair_ex(pet_hwnd: isize, throttle_ms: u64, reassert: bool) {
    if throttle_ms > 0 {
        let epoch = Z_EPOCH.get_or_init(Instant::now);
        let now_ms = epoch.elapsed().as_millis() as u64 + 1;
        let map = Z_LAST_RAISE.get_or_init(|| std::sync::Mutex::new(Default::default()));
        let Ok(mut map) = map.lock() else { return };
        let prev_ms = map.get(&pet_hwnd).copied().unwrap_or(0);
        if now_ms.saturating_sub(prev_ms) < throttle_ms {
            return;
        }
        if map.len() > 64 {
            map.retain(|_, t| now_ms.saturating_sub(*t) < 60_000);
        }
        map.insert(pet_hwnd, now_ms);
    }
    // reassert 需要先后执行 NOTOPMOST -> TOPMOST：去掉 SWP_ASYNCWINDOWPOS 防止异步乱序/短暂掉层
    let base_flags = SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER;
    let flags = if reassert {
        base_flags
    } else {
        base_flags | SWP_ASYNCWINDOWPOS
    };
    unsafe {
        if reassert {
            SetWindowPos(pet_hwnd, HWND_NOTOPMOST, 0, 0, 0, 0, flags);
        }
        SetWindowPos(pet_hwnd, HWND_TOPMOST, 0, 0, 0, 0, flags);
        // 特效层（圆环菜单）、飞袜层与截图覆盖层必须保持在桌宠之上，不能被抬升的桌宠盖住
        for overlay in [
            SOCK_HWND.load(Ordering::Relaxed),
            FX_HWND.load(Ordering::Relaxed),
            SHOT_HWND.load(Ordering::Relaxed),
        ] {
            if overlay != 0 && IsWindow(overlay) != 0 && IsWindowVisible(overlay) != 0 {
                sync_window_topmost(overlay);
            }
        }
    }
}

unsafe extern "system" fn z_event_proc(
    _hook: isize,
    event: u32,
    hwnd: isize,
    id_object: i32,
    _id_child: i32,
    _event_thread: u32,
    _event_time: u32,
) {
    if id_object != OBJID_WINDOW || !PET_VISIBLE.load(Ordering::Relaxed) {
        return;
    }
    let pin = PIN_TOPMOST.load(Ordering::Relaxed);
    let guard = TASKBAR_GUARD.load(Ordering::Relaxed);
    let trigger = if event == EVENT_SYSTEM_FOREGROUND || event == EVENT_OBJECT_REORDER {
        true
    } else if event == EVENT_OBJECT_SHOW {
        hwnd != 0 && (pin || guard) && is_taskbar_or_preview_class(&class_of(hwnd))
    } else {
        false
    };
    if !trigger {
        return;
    }
    if event != EVENT_SYSTEM_FOREGROUND {
        let epoch = Z_EPOCH.get_or_init(Instant::now);
        let now_ms = epoch.elapsed().as_millis() as u64 + 1;
        let prev = Z_EVENT_LAST_MS.load(Ordering::Relaxed);
        if now_ms.saturating_sub(prev) < 16 {
            return;
        }
        Z_EVENT_LAST_MS.store(now_ms, Ordering::Relaxed);
    }
    let taskbar_fg = event == EVENT_SYSTEM_FOREGROUND
        && hwnd != 0
        && is_taskbar_or_preview_class(&class_of(hwnd));
    for pet in live_pet_hwnds() {
        if pin {
            if event == EVENT_SYSTEM_FOREGROUND {
                force_pin_topmost(pet);
            } else {
                ensure_pin_topmost(pet, None);
            }
        } else {
            ensure_above_taskbar_ex(pet, guard, event == EVENT_SYSTEM_FOREGROUND);
        }
    }
    if taskbar_fg && (pin || guard) {
        schedule_taskbar_recheck();
    }
}

/// 通过 WinEventHook 实时监听前台切换、任务栏 Z-order 重排与缩略图弹出，毫秒级保住置顶
pub fn start_zorder_guard(pet_hwnd: isize, _panel_hwnd: isize) {
    PET_HWND.store(pet_hwnd, Ordering::Relaxed);
    register_pet_hwnd(pet_hwnd);
    std::thread::spawn(|| unsafe {
        let mut msg: Msg = std::mem::zeroed();
        let _ = PeekMessageW(&mut msg, 0, 0, 0, PM_NOREMOVE);
        Z_THREAD_ID.store(GetCurrentThreadId(), Ordering::Release);
        let fg_hook = SetWinEventHook(
            EVENT_SYSTEM_FOREGROUND,
            EVENT_SYSTEM_FOREGROUND,
            0,
            z_event_proc,
            0,
            0,
            WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS,
        );
        let show_hook = SetWinEventHook(
            EVENT_OBJECT_SHOW,
            EVENT_OBJECT_SHOW,
            0,
            z_event_proc,
            0,
            0,
            WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS,
        );
        let reorder_hook = SetWinEventHook(
            EVENT_OBJECT_REORDER,
            EVENT_OBJECT_REORDER,
            0,
            z_event_proc,
            0,
            0,
            WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS,
        );
        if fg_hook == 0 && show_hook == 0 && reorder_hook == 0 {
            return;
        }
        while GetMessageW(&mut msg, 0, 0, 0) > 0 {
            if msg.message == WM_APP_QUIT_HOOK {
                break;
            }
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
        if fg_hook != 0 { let _ = UnhookWinEvent(fg_hook); }
        if show_hook != 0 { let _ = UnhookWinEvent(show_hook); }
        if reorder_hook != 0 { let _ = UnhookWinEvent(reorder_hook); }
    });
}

fn vk_text(ev: KeyEvent, fg: isize) -> Option<String> {
    // 中文输入法（IME）组词期间系统钩子会收到 VK_PROCESSKEY (0xE5)，
    // 通过扫描码反解真实物理键，避免打开中文输入法时打字动画与气泡完全失效
    let vk = if ev.vk == 0xE5 {
        let vsc_ext = (ev.scan & 0xFF) | if (ev.flags & 0x01) != 0 { 0xE000 } else { 0 };
        let m1 = unsafe { MapVirtualKeyW(vsc_ext, MAPVK_VSC_TO_VK_EX) };
        if m1 != 0 && m1 != 0xE5 {
            m1
        } else {
            let m2 = unsafe { MapVirtualKeyW(ev.scan & 0xFF, MAPVK_VSC_TO_VK_EX) };
            if m2 != 0 && m2 != 0xE5 { m2 } else { ev.vk }
        }
    } else {
        ev.vk
    };
    let special = match vk {
        0x20 => Some("␣"),
        0x0D => Some("⏎"),
        0x08 => Some("⌫"),
        0x09 => Some("⇥"),
        0x2E => Some("Del"),
        0x1B => Some("Esc"),
        0x25 => Some("←"),
        0x26 => Some("↑"),
        0x27 => Some("→"),
        0x28 => Some("↓"),
        0x24 => Some("Home"),
        0x23 => Some("End"),
        0x21 => Some("PgUp"),
        0x22 => Some("PgDn"),
        0x60..=0x69 => {
            const KP: [&str; 10] = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"];
            Some(KP[(vk - 0x60) as usize])
        }
        0x6A => Some("*"),
        0x6B => Some("+"),
        0x6D => Some("-"),
        0x6E => Some("."),
        0x6F => Some("/"),
        0x14 => Some("Caps"),
        0x2C => Some("PrtSc"),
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
    // 非 AltGr 的 Ctrl/Alt 组合快捷键不落入字母气泡（如 Ctrl+C/Ctrl+V 不应冒出普通 c/v）
    if (ev.ctrl || ev.alt) && !(ev.ctrl && ev.alt) {
        return None;
    }
    unsafe {
        let mut state = [0u8; 256];
        if ev.shift {
            state[0x10] = 0x80;
        }
        if ev.ctrl {
            state[0x11] = 0x80;
        }
        if ev.alt {
            state[0x12] = 0x80;
        }
        if ev.caps {
            state[0x14] = 0x01;
        }
        let mut buf = [0u16; 8];
        let tid = if fg != 0 {
            GetWindowThreadProcessId(fg, std::ptr::null_mut())
        } else {
            0
        };
        let layout = GetKeyboardLayout(tid);
        // flags = 0x4 (Bit 2): 不改变当前线程键盘/死键状态
        let n = ToUnicodeEx(vk, ev.scan, state.as_ptr(), buf.as_mut_ptr(), 8, 1 << 2, layout);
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
                let upper = ev.shift ^ ev.caps;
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
        0x70 => Some("F1"),
        0x71 => Some("F2"),
        0x72 => Some("F3"),
        0x73 => Some("F4"),
        0x74 => Some("F5"),
        0x75 => Some("F6"),
        0x76 => Some("F7"),
        0x77 => Some("F8"),
        0x78 => Some("F9"),
        0x79 => Some("F10"),
        0x7A => Some("F11"),
        0x7B => Some("F12"),
        _ => None,
    }
}

unsafe extern "system" fn hook_proc(code: i32, wp: usize, lp: isize) -> isize {
    if code >= 0 {
        let kb = &*(lp as *const KeyHook);
        let msg_u = wp as u32;
        let is_down = msg_u == WM_KEYDOWN || msg_u == WM_SYSKEYDOWN;
        let is_up = msg_u == WM_KEYUP || msg_u == WM_SYSKEYUP;
        if is_down || is_up {
            match kb.vk_code {
                0x10 | 0xA0 | 0xA1 => MOD_SHIFT.store(is_down, Ordering::Relaxed),
                0x11 | 0xA2 | 0xA3 => MOD_CTRL.store(is_down, Ordering::Relaxed),
                0x12 | 0xA4 | 0xA5 => MOD_ALT.store(is_down, Ordering::Relaxed),
                _ => {}
            }
        }
        if is_down && key_hook_wanted() {
            let shift = MOD_SHIFT.load(Ordering::Relaxed) || ((GetAsyncKeyState(0x10) as u16 & 0x8000) != 0);
            let ctrl = MOD_CTRL.load(Ordering::Relaxed) || ((GetAsyncKeyState(0x11) as u16 & 0x8000) != 0);
            let alt = MOD_ALT.load(Ordering::Relaxed) || ((GetAsyncKeyState(0x12) as u16 & 0x8000) != 0);
            let caps = (GetKeyState(0x14) & 1) != 0;
            if let Some(tx) = KEY_TX.get() {
                let _ = tx.try_send(KeyEvent {
                    vk: kb.vk_code,
                    scan: kb.scan_code,
                    flags: kb.flags,
                    shift,
                    ctrl,
                    alt,
                    caps,
                });
            }
        }
    }
    CallNextHookEx(0, code, wp, lp)
}

pub fn foreground() -> isize {
    unsafe { GetForegroundWindow() }
}

pub fn restore_foreground(prev: isize) {
    if prev == 0 {
        return;
    }
    unsafe {
        SetForegroundWindow(prev);
    }
}

pub fn start_keyboard_hook(app: AppHandle) {
    let (tx, rx) = mpsc::sync_channel::<KeyEvent>(64);
    if KEY_TX.set(tx).is_err() {
        return;
    }
    std::thread::spawn(move || {
        while let Ok(ev) = rx.recv() {
            if !key_hook_wanted() {
                continue;
            }
            let fg = unsafe { GetForegroundWindow() };
            // 只跳过设置/校准器/截图等带输入的窗口，桌宠本体被点击激活时不抑制打字动画
            if ours(fg) && !is_pet_hwnd(fg) {
                continue;
            }
            if let Some(ch) = vk_text(ev, fg) {
                if ch.chars().count() <= 5 {
                    // 只发主宠窗口，不广播到 panel/calibrator 等每个 WebView
                    if let Some(pet) = app.get_webview_window("pet") {
                        let _ = pet.emit("key", serde_json::json!({ "ch": ch }));
                    }
                }
            }
        }
    });
    std::thread::spawn(|| unsafe {
        let mut msg: Msg = std::mem::zeroed();
        let _ = PeekMessageW(&mut msg, 0, 0, 0, PM_NOREMOVE);
        KEY_THREAD_ID.store(GetCurrentThreadId(), Ordering::Release);
        let hmod = GetModuleHandleW(std::ptr::null());
        let mut hook = if key_hook_wanted() {
            SetWindowsHookExW(WH_KEYBOARD_LL, hook_proc, hmod, 0)
        } else {
            0
        };
        while GetMessageW(&mut msg, 0, 0, 0) > 0 {
            if msg.message == WM_APP_QUIT_HOOK {
                break;
            }
            if msg.message == WM_APP_TOGGLE_HOOK {
                let want = key_hook_wanted();
                if want && hook == 0 {
                    hook = SetWindowsHookExW(WH_KEYBOARD_LL, hook_proc, hmod, 0);
                } else if !want && hook != 0 {
                    let _ = UnhookWindowsHookEx(hook);
                    hook = 0;
                }
                continue;
            }
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
        if hook != 0 {
            let _ = UnhookWindowsHookEx(hook);
        }
    });
}

// 事件驱动剪贴板监听（WM_CLIPBOARDUPDATE）：只向防抖工作线程投递序号，不在 WndProc 同步抢剪贴板锁
fn spreadsheet_clip_formats() -> &'static [u32] {
    static FMTS: OnceLock<Vec<u32>> = OnceLock::new();
    FMTS.get_or_init(|| {
        ["Biff12", "Biff8", "XML Spreadsheet", "ET.Sheet"]
            .iter()
            .filter_map(|name| {
                let w = wide(name);
                let id = unsafe { RegisterClipboardFormatW(w.as_ptr()) };
                if id != 0 { Some(id) } else { None }
            })
            .collect()
    })
}

fn should_skip_clipboard_read() -> bool {
    unsafe {
        if IsClipboardFormatAvailable(CF_UNICODETEXT) == 0 {
            return true;
        }
        if IsClipboardFormatAvailable(CF_HDROP) != 0 {
            return true;
        }
        for &fmt in spreadsheet_clip_formats() {
            if IsClipboardFormatAvailable(fmt) != 0 {
                return true;
            }
        }
    }
    false
}

struct ClipState {
    listening: bool,
}

thread_local! {
    static CLIP_STATE: RefCell<Option<ClipState>> = const { RefCell::new(None) };
}

unsafe extern "system" fn clip_wnd_proc(
    hwnd: isize,
    msg: u32,
    wp: usize,
    lp: isize,
) -> isize {
    if msg == WM_APP_QUIT_HOOK {
        CLIP_STOP.store(true, Ordering::SeqCst);
        if let Some(tx) = CLIP_TX.get() {
            let _ = tx.send(ClipCmd::Quit);
        }
        CLIP_STATE.with(|slot| {
            if let Some(st) = slot.borrow_mut().as_mut() {
                if st.listening {
                    let _ = RemoveClipboardFormatListener(hwnd);
                    st.listening = false;
                }
            }
        });
        let _ = DestroyWindow(hwnd);
        PostQuitMessage(0);
        return 0;
    }
    if msg == WM_APP_SYNC_CLIP {
        let on = CLIP_ENABLED.load(Ordering::SeqCst);
        CLIP_STATE.with(|slot| {
            let mut slot = slot.borrow_mut();
            if let Some(st) = slot.as_mut() {
                if on {
                    if !st.listening {
                        st.listening = AddClipboardFormatListener(hwnd) != 0;
                    }
                } else if st.listening {
                    let _ = RemoveClipboardFormatListener(hwnd);
                    st.listening = false;
                }
            }
        });
        return 0;
    }
    if msg == WM_CLIPBOARDUPDATE {
        if !CLIP_ENABLED.load(Ordering::SeqCst) || should_skip_clipboard_read() {
            return 0;
        }
        if let Some(tx) = CLIP_TX.get() {
            let seq = CLIP_SEQ.fetch_add(1, Ordering::Relaxed) + 1;
            let _ = tx.send(ClipCmd::Update(seq));
        }
        return 0;
    }
    DefWindowProcW(hwnd, msg, wp, lp)
}

pub fn start_clipboard_listener(app: AppHandle) {
    let (tx, rx) = mpsc::channel::<ClipCmd>();
    if CLIP_TX.set(tx).is_err() {
        return;
    }
    // 工作线程延迟读取剪贴板，避免阻塞 WM_CLIPBOARDUPDATE 或与 Excel/WPS 延迟渲染冲突
    std::thread::spawn(move || {
        let mut cb: Option<arboard::Clipboard> = None;
        let mut last = if CLIP_ENABLED.load(Ordering::SeqCst) && !should_skip_clipboard_read() {
            cb = arboard::Clipboard::new().ok();
            cb.as_mut()
                .and_then(|c| c.get_text().ok())
                .map(|t| t.trim().to_string())
                .unwrap_or_default()
        } else {
            String::new()
        };
        while let Ok(cmd) = rx.recv() {
            if CLIP_STOP.load(Ordering::SeqCst) {
                break;
            }
            match cmd {
                ClipCmd::Quit => break,
                ClipCmd::Reseed => {
                    if !CLIP_ENABLED.load(Ordering::SeqCst) {
                        continue;
                    }
                    if should_skip_clipboard_read() {
                        last.clear();
                        continue;
                    }
                    if cb.is_none() {
                        cb = arboard::Clipboard::new().ok();
                    }
                    last = cb
                        .as_mut()
                        .and_then(|c| c.get_text().ok())
                        .map(|t| t.trim().to_string())
                        .unwrap_or_default();
                }
                ClipCmd::Update(mut seq) => {
                    for _ in 0..4 {
                        std::thread::sleep(std::time::Duration::from_millis(150));
                        let mut newer = false;
                        let mut reseed = false;
                        while let Ok(next) = rx.try_recv() {
                            match next {
                                ClipCmd::Quit => return,
                                ClipCmd::Reseed => {
                                    reseed = true;
                                }
                                ClipCmd::Update(ns) => {
                                    if ns > seq {
                                        seq = ns;
                                        newer = true;
                                    }
                                }
                            }
                        }
                        if reseed || !newer || CLIP_STOP.load(Ordering::SeqCst) {
                            break;
                        }
                    }
                    if CLIP_STOP.load(Ordering::SeqCst) {
                        break;
                    }
                    if !CLIP_ENABLED.load(Ordering::SeqCst) || should_skip_clipboard_read() {
                        continue;
                    }
                    if cb.is_none() {
                        cb = arboard::Clipboard::new().ok();
                    }
                    if let Some(c) = cb.as_mut() {
                        if let Ok(text) = c.get_text() {
                            let text = text.trim().to_string();
                            if !text.is_empty() && text != last && text.chars().count() <= 500 {
                                last = text.clone();
                                if let Some(pet) = app.get_webview_window("pet") {
                                    let _ = pet.emit("clip", serde_json::json!({ "text": text }));
                                }
                            }
                        }
                    }
                }
            }
        }
    });
    std::thread::spawn(move || {
        CLIP_STATE.with(|slot| {
            *slot.borrow_mut() = Some(ClipState { listening: false });
        });
        unsafe {
            let hmod = GetModuleHandleW(std::ptr::null());
            let cls = wide("DaZhuangClipMon");
            let title = wide("clip");
            let wc = WndClassW {
                style: 0,
                lpfn_wnd_proc: clip_wnd_proc,
                cb_cls_extra: 0,
                cb_wnd_extra: 0,
                h_instance: hmod,
                h_icon: 0,
                h_cursor: 0,
                hbr_background: 0,
                lpsz_menu_name: std::ptr::null(),
                lpsz_class_name: cls.as_ptr(),
            };
            let _ = RegisterClassW(&wc);
            let hwnd = CreateWindowExW(
                0,
                cls.as_ptr(),
                title.as_ptr(),
                0,
                0,
                0,
                0,
                0,
                HWND_MESSAGE,
                0,
                hmod,
                std::ptr::null(),
            );
            if hwnd == 0 {
                return;
            }
            CLIP_HWND.store(hwnd, Ordering::Release);
            if CLIP_ENABLED.load(Ordering::SeqCst) {
                let ok = AddClipboardFormatListener(hwnd) != 0;
                CLIP_STATE.with(|slot| {
                    if let Some(st) = slot.borrow_mut().as_mut() {
                        st.listening = ok;
                    }
                });
                if let Some(tx) = CLIP_TX.get() {
                    let _ = tx.send(ClipCmd::Reseed);
                }
            }
            let mut msg: Msg = std::mem::zeroed();
            while GetMessageW(&mut msg, 0, 0, 0) > 0 {
                TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        }
    });
}

// 系统音量：COM 对象按线程缓存，失效时重建
mod vol_com {
    use std::cell::RefCell;
    use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
    use windows::Win32::Media::Audio::{
        eMultimedia, eRender, IMMDeviceEnumerator, MMDeviceEnumerator,
    };
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CLSCTX_ALL, COINIT_MULTITHREADED,
    };

    struct Vol {
        en: IMMDeviceEnumerator,
        ep: Option<IAudioEndpointVolume>,
        calls: u32,
    }

    thread_local! {
        static COM_READY: RefCell<bool> = const { RefCell::new(false) };
        static VOL: RefCell<Option<Vol>> = const { RefCell::new(None) };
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

    pub fn pct() -> Option<f64> {
        com_init();
        VOL.with(|slot| {
            let mut slot = slot.borrow_mut();
            if slot.is_none() {
                let en: IMMDeviceEnumerator =
                    unsafe { CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL) }.ok()?;
                *slot = Some(Vol { en, ep: None, calls: 0 });
            }
            let v = slot.as_mut()?;
            // 周期性丢弃缓存端点：默认输出设备切换（插耳机等）后重新取默认设备
            v.calls = v.calls.wrapping_add(1);
            if v.calls % 60 == 0 {
                v.ep = None;
            }
            if v.ep.is_none() {
                let dev = match unsafe { v.en.GetDefaultAudioEndpoint(eRender, eMultimedia) } {
                    Ok(d) => d,
                    Err(_) => {
                        *slot = None;
                        return None;
                    }
                };
                match unsafe { dev.Activate::<IAudioEndpointVolume>(CLSCTX_ALL, None) } {
                    Ok(ep) => v.ep = Some(ep),
                    Err(_) => {
                        *slot = None;
                        return None;
                    }
                }
            }
            let ep = v.ep.as_ref()?;
            match unsafe { ep.GetMasterVolumeLevelScalar() } {
                Ok(s) => Some(s as f64 * 100.0),
                Err(_) => {
                    v.ep = None;
                    None
                }
            }
        })
    }
}

pub fn volume_pct() -> Option<f64> {
    vol_com::pct()
}

// 扬声器峰值监听：COM 对象按线程缓存，接口失效（换耳机/音频服务重启）时重建。
// 枚举所有活动的 eRender 端点取峰值最大者 —— 只盯默认设备时，浏览器/播放器
// 走蓝牙耳机、HDMI 声卡等非默认设备播放，电脑明明在出声桌宠却毫无反应。
mod audio {
    use std::cell::RefCell;
    use windows::Win32::Media::Audio::Endpoints::IAudioMeterInformation;
    use windows::Win32::Media::Audio::{
        eRender, DEVICE_STATE, IMMDeviceCollection, IMMDeviceEnumerator, MMDeviceEnumerator,
    };
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CLSCTX_ALL, COINIT_MULTITHREADED,
    };

    const DEVICE_STATE_ACTIVE: u32 = 0x0000_0001;

    struct Meter {
        en: IMMDeviceEnumerator,
        coll: Option<IMMDeviceCollection>,
        meters: Vec<IAudioMeterInformation>,
        calls: u32,
    }

    thread_local! {
        static COM_READY: RefCell<bool> = const { RefCell::new(false) };
        static METER: RefCell<Option<Meter>> = const { RefCell::new(None) };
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

    fn rebuild(m: &mut Meter) -> bool {
        let coll = match unsafe { m.en.EnumAudioEndpoints(eRender, DEVICE_STATE(DEVICE_STATE_ACTIVE)) } {
            Ok(c) => c,
            Err(_) => return false,
        };
        let count = match unsafe { coll.GetCount() } {
            Ok(n) => n,
            Err(_) => return false,
        };
        let mut meters = Vec::new();
        for i in 0..count {
            let Ok(dev) = (unsafe { coll.Item(i) }) else {
                continue;
            };
            if let Ok(mm) = unsafe { dev.Activate::<IAudioMeterInformation>(CLSCTX_ALL, None) } {
                meters.push(mm);
            }
        }
        if meters.is_empty() {
            return false;
        }
        m.coll = Some(coll);
        m.meters = meters;
        true
    }

    pub fn peak() -> Option<f64> {
        com_init();
        METER.with(|slot| {
            let mut slot = slot.borrow_mut();
            if slot.is_none() {
                let en: IMMDeviceEnumerator =
                    unsafe { CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL) }.ok()?;
                *slot = Some(Meter { en, coll: None, meters: Vec::new(), calls: 0 });
            }
            let m = slot.as_mut()?;
            // 周期性重枚举：新插耳机而旧设备仍存活时也能检测到新设备出声
            m.calls = m.calls.wrapping_add(1);
            if m.calls % 100 == 0 {
                m.coll = None;
                m.meters.clear();
            }
            if m.meters.is_empty() && !rebuild(m) {
                // 设备列表为空（全部拔出 / 音频服务重启中）：清缓存下次重试
                *slot = None;
                return None;
            }
            let mut best = 0.0f64;
            let mut alive = 0usize;
            for meter in m.meters.iter() {
                match unsafe { meter.GetPeakValue() } {
                    Ok(p) => {
                        alive += 1;
                        if (p as f64) > best {
                            best = p as f64;
                        }
                    }
                    Err(_) => {}
                }
            }
            if alive == 0 {
                // 接口全部失效：整批重建
                m.coll = None;
                m.meters.clear();
                return None;
            }
            Some(best)
        })
    }
}

pub fn audio_peak() -> Option<f64> {
    audio::peak()
}

pub fn audio_reset() {
    audio::reset();
}

// ---------- 截图（虚拟屏幕整屏抓取，返回 BMP 字节） ----------
pub struct ScreenShot {
    pub bmp: Vec<u8>,
    pub w: i32,
    pub h: i32,
    pub x: i32,
    pub y: i32,
}

/// 光标所在显示器的物理矩形（截图工具条/弹窗居中定位用）
pub fn cursor_monitor_rect() -> Option<(i32, i32, i32, i32)> {
    let mut pt = Point::default();
    unsafe {
        if GetCursorPos(&mut pt) == 0 {
            return virtual_screen();
        }
        let hmon = MonitorFromPoint(pt, MONITOR_DEFAULTTONEAREST);
        if hmon == 0 {
            return virtual_screen();
        }
        let mut mi = MonitorInfo {
            cb_size: std::mem::size_of::<MonitorInfo>() as u32,
            rc_monitor: Rect::default(),
            rc_work: Rect::default(),
            dw_flags: 0,
        };
        if GetMonitorInfoW(hmon, &mut mi) == 0 {
            return virtual_screen();
        }
        let m = mi.rc_monitor;
        let w = m.right - m.left;
        let h = m.bottom - m.top;
        if w <= 0 || h <= 0 {
            return virtual_screen();
        }
        Some((m.left, m.top, w, h))
    }
}

/// 虚拟屏幕（所有显示器合并）的物理矩形：特效 / 截图覆盖层用
pub fn virtual_screen() -> Option<(i32, i32, i32, i32)> {
    unsafe {
        let x = GetSystemMetrics(SM_XVIRTUALSCREEN);
        let y = GetSystemMetrics(SM_YVIRTUALSCREEN);
        let w = GetSystemMetrics(SM_CXVIRTUALSCREEN);
        let h = GetSystemMetrics(SM_CYVIRTUALSCREEN);
        if w <= 0 || h <= 0 {
            return None;
        }
        Some((x, y, w, h))
    }
}

pub fn capture_screen() -> Option<ScreenShot> {    unsafe {
        let x = GetSystemMetrics(SM_XVIRTUALSCREEN);
        let y = GetSystemMetrics(SM_YVIRTUALSCREEN);
        let w = GetSystemMetrics(SM_CXVIRTUALSCREEN);
        let h = GetSystemMetrics(SM_CYVIRTUALSCREEN);
        if w <= 0 || h <= 0 {
            return None;
        }
        let hdc = GetDC(0);
        if hdc == 0 {
            return None;
        }
        let mem = CreateCompatibleDC(hdc);
        let bmp = CreateCompatibleBitmap(hdc, w, h);
        if mem == 0 || bmp == 0 {
            if bmp != 0 {
                DeleteObject(bmp);
            }
            if mem != 0 {
                DeleteDC(mem);
            }
            ReleaseDC(0, hdc);
            return None;
        }
        // 像素缓冲大小先做溢出/上限检查，避免大虚拟屏乘法溢出或 OOM panic
        let byte_len = match (w as usize)
            .checked_mul(h as usize)
            .and_then(|n| n.checked_mul(4))
        {
            Some(n) if n <= 512 * 1024 * 1024 => n,
            _ => {
                DeleteObject(bmp);
                DeleteDC(mem);
                ReleaseDC(0, hdc);
                return None;
            }
        };
        // 单块缓冲同时容纳 54 字节 BMP 头 + 像素区，避免 2× 内存峰值与无保护分配
        let total_len = match byte_len.checked_add(54) {
            Some(n) => n,
            None => {
                DeleteObject(bmp);
                DeleteDC(mem);
                ReleaseDC(0, hdc);
                return None;
            }
        };
        let mut out: Vec<u8> = Vec::new();
        if out.try_reserve_exact(total_len).is_err() {
            DeleteObject(bmp);
            DeleteDC(mem);
            ReleaseDC(0, hdc);
            return None;
        }
        out.resize(total_len, 0);
        let old = SelectObject(mem, bmp);
        // CAPTUREBLT 才能抓到 layered/透明窗口
        let ok = BitBlt(mem, 0, 0, w, h, hdc, x, y, SRCCOPY | CAPTUREBLT);
        let mut bi = BitmapInfo {
            header: BitmapInfoHeader {
                bi_size: std::mem::size_of::<BitmapInfoHeader>() as u32,
                bi_width: w,
                bi_height: -h,
                bi_planes: 1,
                bi_bit_count: 32,
                bi_compression: 0,
                bi_size_image: u32::try_from(byte_len).unwrap_or(0),
                bi_x_pels_per_meter: 0,
                bi_y_pels_per_meter: 0,
                bi_clr_used: 0,
                bi_clr_important: 0,
            },
            colors: [0; 3],
        };
        let lines = if ok != 0 {
            GetDIBits(mem, bmp, 0, h as u32, out[54..].as_mut_ptr(), &mut bi, DIB_RGB_COLORS)
        } else {
            0
        };
        SelectObject(mem, old);
        DeleteObject(bmp);
        DeleteDC(mem);
        ReleaseDC(0, hdc);
        if lines != h {
            // 部分行成功也算失败，避免半张截图
            return None;
        }
        // 抹平 CAPTUREBLT 可能带出的半透明桌面窗 Alpha，保证截图 100% 不透明
        for px in out[54..].chunks_exact_mut(4) {
            px[3] = 255;
        }
        let hd = &bi.header;
        out[0..2].copy_from_slice(b"BM");
        out[2..6].copy_from_slice(&(total_len as u32).to_le_bytes());
        out[6..10].copy_from_slice(&0u32.to_le_bytes());
        out[10..14].copy_from_slice(&54u32.to_le_bytes());
        out[14..18].copy_from_slice(&hd.bi_size.to_le_bytes());
        out[18..22].copy_from_slice(&hd.bi_width.to_le_bytes());
        out[22..26].copy_from_slice(&hd.bi_height.to_le_bytes());
        out[26..28].copy_from_slice(&hd.bi_planes.to_le_bytes());
        out[28..30].copy_from_slice(&hd.bi_bit_count.to_le_bytes());
        out[30..34].copy_from_slice(&hd.bi_compression.to_le_bytes());
        out[34..38].copy_from_slice(&hd.bi_size_image.to_le_bytes());
        out[38..42].copy_from_slice(&hd.bi_x_pels_per_meter.to_le_bytes());
        out[42..46].copy_from_slice(&hd.bi_y_pels_per_meter.to_le_bytes());
        out[46..50].copy_from_slice(&hd.bi_clr_used.to_le_bytes());
        out[50..54].copy_from_slice(&hd.bi_clr_important.to_le_bytes());
        Some(ScreenShot { bmp: out, w, h, x, y })
    }
}

// ---------- 桌面右键菜单「召唤大壮」（进程内注册表 API，避免每次派生 6 次 reg.exe） ----------
const HKEY_CURRENT_USER: isize = -0x7FFF_FFFF; // 0x80000001 as isize
const KEY_WRITE: u32 = 0x0002_0006;
const REG_SZ: u32 = 1;

fn reg_set_default_sz(sub_key: &str, value: &str) -> bool {
    let sub_w = wide(sub_key);
    let val_w = wide(value);
    let mut hkey: isize = 0;
    unsafe {
        if RegCreateKeyExW(
            HKEY_CURRENT_USER,
            sub_w.as_ptr(),
            0,
            std::ptr::null(),
            0,
            KEY_WRITE,
            std::ptr::null(),
            &mut hkey,
            std::ptr::null_mut(),
        ) != 0
            || hkey == 0
        {
            return false;
        }
        let cb = (val_w.len() * 2) as u32;
        let rc = RegSetValueExW(
            hkey,
            std::ptr::null(),
            0,
            REG_SZ,
            val_w.as_ptr() as *const u8,
            cb,
        );
        let _ = RegCloseKey(hkey);
        rc == 0
    }
}

pub fn set_summon_menu(exe: &str, on: bool) -> Result<(), String> {
    let roots = [
        "Software\\Classes\\*\\shell\\DaZhuangSummon",
        "Software\\Classes\\Directory\\shell\\DaZhuangSummon",
        "Software\\Classes\\Directory\\Background\\shell\\DaZhuangSummon",
    ];
    let mut ok = true;
    for r in roots {
        if on {
            ok &= reg_set_default_sz(r, "召唤大壮");
            let cmd_key = format!("{}\\command", r);
            // 文件夹背景/桌面空白处 %1 为空，必须用 %V 表示当前文件夹；
            // 追加 \. 防止盘符根目录（如 C:\）展开成 "C:\" 触发 CommandLineToArgvW 引号转义
            let placeholder = if r.contains("Background") { "%V\\." } else { "%1" };
            let val = format!("\"{}\" --summon \"{}\"", exe, placeholder);
            ok &= reg_set_default_sz(&cmd_key, &val);
        } else {
            let sub_w = wide(r);
            unsafe {
                let _ = RegDeleteTreeW(HKEY_CURRENT_USER, sub_w.as_ptr());
            }
        }
    }
    unsafe {
        // SHCNE_ASSOCCHANGED (0x08000000), SHCNF_IDLIST (0)
        SHChangeNotify(0x0800_0000, 0, std::ptr::null(), std::ptr::null());
    }
    if on && !ok {
        return Err("写入注册表失败".to_string());
    }
    Ok(())
}

/// 解析 Windows 已知目录（支持桌面/图片目录重定向到非 C 盘）
pub fn known_folder_path(kind: &str) -> Option<PathBuf> {
    const FOLDERID_DESKTOP: Guid = Guid {
        data1: 0xB4BF_CC3A,
        data2: 0xDB2C,
        data3: 0x424C,
        data4: [0xB0, 0x29, 0x7F, 0xE9, 0x9A, 0x87, 0xC6, 0x41],
    };
    const FOLDERID_PICTURES: Guid = Guid {
        data1: 0x33E2_8130,
        data2: 0x4E1E,
        data3: 0x4676,
        data4: [0x83, 0x5A, 0x98, 0x39, 0x5C, 0x3B, 0xC3, 0xBB],
    };
    let guid = match kind {
        "desktop" => &FOLDERID_DESKTOP,
        "pictures" => &FOLDERID_PICTURES,
        _ => return None,
    };
    let mut ptr: *mut u16 = std::ptr::null_mut();
    let hr = unsafe { SHGetKnownFolderPath(guid, 0, 0, &mut ptr) };
    if hr >= 0 && !ptr.is_null() {
        let mut len = 0usize;
        unsafe {
            while *ptr.add(len) != 0 && len < 32768 {
                len += 1;
            }
            let slice = std::slice::from_raw_parts(ptr, len);
            let s = String::from_utf16_lossy(slice);
            CoTaskMemFree(ptr.cast());
            if !s.is_empty() {
                return Some(PathBuf::from(s));
            }
        }
    } else if !ptr.is_null() {
        unsafe { CoTaskMemFree(ptr.cast()); }
    }
    None
}

/// 本地时间戳 YYYYMMDD_HHMMSS（截图文件名用，不再硬编码 UTC+8）
pub fn local_timestamp() -> Option<String> {
    #[repr(C)]
    #[derive(Default)]
    struct SystemTimeW {
        year: u16,
        month: u16,
        day_of_week: u16,
        day: u16,
        hour: u16,
        minute: u16,
        second: u16,
        millis: u16,
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn GetLocalTime(st: *mut SystemTimeW);
    }
    let mut st = SystemTimeW::default();
    unsafe { GetLocalTime(&mut st) };
    if st.year == 0 {
        return None;
    }
    Some(format!(
        "{:04}{:02}{:02}_{:02}{:02}{:02}",
        st.year, st.month, st.day, st.hour, st.minute, st.second
    ))
}

// ---------- WebView2 运行库自检 / 自动安装 ----------

const MB_OK: u32 = 0x0;
const MB_YESNO: u32 = 0x4;
const MB_ICONERROR: u32 = 0x10;
const MB_ICONWARNING: u32 = 0x30;
const IDYES: i32 = 6;

const WEBVIEW2_URL: &str = "https://developer.microsoft.com/microsoft-edge/webview2/";

fn msg_box(text: &str, title: &str, flags: u32) -> i32 {
    let t = wide(text);
    let c = wide(title);
    unsafe { MessageBoxW(0, t.as_ptr(), c.as_ptr(), flags) }
}

/// 精简版系统 / 关掉 Edge 的电脑没有 WebView2 运行库，Tauri 会直接弹英文报错，
/// 这里先给中文说明，并支持一键下载安装，装好后自动继续启动
pub fn ensure_webview2() {
    if tauri::webview_version().is_ok() {
        return;
    }
    let ans = msg_box(
        "这台电脑缺少 WebView2 运行库（Windows 自带的网页内核），大壮需要它才能显示。\n\n\
         【是】现在自动下载安装（约 2 MB，需要联网，约 1 分钟）\n\
         【否】打开官方下载页面，手动安装后再打开大壮",
        "大壮 · 缺少 WebView2 运行库",
        MB_YESNO | MB_ICONWARNING,
    );
    if ans != IDYES {
        open_url(WEBVIEW2_URL);
        std::process::exit(0);
    }
    if install_webview2() && tauri::webview_version().is_ok() {
        return;
    }
    msg_box(
        "自动安装没有完成（可能没联网、被安全软件拦截，或取消了管理员授权）。\n\n\
         请手动下载安装后重新打开大壮：\nhttps://developer.microsoft.com/microsoft-edge/webview2/",
        "大壮 · 安装失败",
        MB_OK | MB_ICONERROR,
    );
    std::process::exit(0);
}

fn open_url(url: &str) {
    let _ = shell_open(url);
}

/// 下载微软官方 Evergreen 引导程序（约 2MB）并运行它的安装界面
fn install_webview2() -> bool {
    let url = "https://go.microsoft.com/fwlink/p/?LinkId=2124703";
    let path = std::env::temp_dir().join("MicrosoftEdgeWebview2Setup.exe");
    let timeout = std::time::Duration::from_secs(600);
    let client = crate::updater::http_client_builder(timeout)
        .and_then(|b| b.build().map_err(|e| e.to_string()))
        .or_else(|_| reqwest::blocking::Client::builder().timeout(timeout).build().map_err(|e| e.to_string()));
    let resp = client
        .and_then(|c| c.get(url).send().map_err(|e| e.to_string()))
        .and_then(|r| r.error_for_status().map_err(|e| e.to_string()))
        .and_then(|r| r.bytes().map_err(|e| e.to_string()));
    let bytes = match resp {
        Ok(b) if b.len() > 100_000 => b,
        _ => return false,
    };
    if std::fs::write(&path, &bytes).is_err() {
        return false;
    }
    let st = std::process::Command::new(&path).arg("/install").status();
    let _ = std::fs::remove_file(&path);
    matches!(st, Ok(s) if s.success())
}

// ==================== Windows 原生分层窗飞袜渲染（零 WebView2 进程） ====================

#[repr(C)]
#[derive(Default, Clone, Copy)]
struct Size {
    cx: i32,
    cy: i32,
}

#[repr(C)]
#[derive(Default, Clone, Copy)]
struct BlendFunction {
    blend_op: u8,
    blend_flags: u8,
    source_constant_alpha: u8,
    alpha_format: u8,
}

const WS_POPUP_SOCK: u32 = 0x8000_0000;
const ULW_ALPHA: u32 = 0x0000_0002;
const AC_SRC_OVER: u8 = 0x00;
const AC_SRC_ALPHA: u8 = 0x01;
const PM_REMOVE_SOCK: u32 = 0x0001;
const NATIVE_SOCK_FX_DUR: f64 = 1.15;
const NATIVE_SOCK_SHAKE_DUR: f64 = 0.30;

static NATIVE_SOCK_GEN: AtomicU64 = AtomicU64::new(0);
static NATIVE_SOCK_CLASS_REG: OnceLock<std::sync::Mutex<bool>> = OnceLock::new();
static NATIVE_PA_CACHE: OnceLock<std::sync::Mutex<Option<(u32, u32, Vec<u8>)>>> = OnceLock::new();
static NATIVE_IMPACT_CACHE: OnceLock<std::sync::Mutex<Option<BakedImpactSet>>> = OnceLock::new();

struct BakedImpactSet {
    box_px: i32,
    k_bucket: i32,
    perf_mode: bool,
    has_pa: bool,
    frames: std::sync::Arc<Vec<Vec<u8>>>,
}

pub fn native_sock_available() -> bool {
    true
}

pub fn native_sock_stop(gen: Option<u64>) {
    match gen {
        Some(g) => {
            let _ = NATIVE_SOCK_GEN.compare_exchange(g, 0, Ordering::SeqCst, Ordering::SeqCst);
        }
        None => {
            NATIVE_SOCK_GEN.store(0, Ordering::SeqCst);
        }
    }
}

fn decode_base64_bytes(input: &str) -> Option<Vec<u8>> {
    let mut out = Vec::with_capacity(input.len() * 3 / 4);
    let mut buf: u32 = 0;
    let mut bits: u32 = 0;
    for b in input.bytes() {
        let v = match b {
            b'A'..=b'Z' => (b - b'A') as u32,
            b'a'..=b'z' => (b - b'a' + 26) as u32,
            b'0'..=b'9' => (b - b'0' + 52) as u32,
            b'+' => 62,
            b'/' => 63,
            b'=' => break,
            b' ' | b'\n' | b'\r' | b'\t' => continue,
            _ => return None,
        };
        buf = (buf << 6) | v;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((buf >> bits) & 0xFF) as u8);
        }
    }
    Some(out)
}

fn rgba_to_premul_bgra(rgba: &[u8]) -> Vec<u8> {
    let mut out = vec![0u8; rgba.len()];
    for (dst, src) in out.chunks_exact_mut(4).zip(rgba.chunks_exact(4)) {
        let a = src[3] as u32;
        dst[0] = ((src[2] as u32 * a + 127) / 255) as u8;
        dst[1] = ((src[1] as u32 * a + 127) / 255) as u8;
        dst[2] = ((src[0] as u32 * a + 127) / 255) as u8;
        dst[3] = src[3];
    }
    out
}

#[inline]
fn blend_premul_px(dst: &mut [u8], sr: u8, sg: u8, sb: u8, sa: u8) {
    if sa == 0 {
        return;
    }
    let a = sa as u32;
    let inv = 255 - a;
    let psb = (sb as u32 * a + 127) / 255;
    let psg = (sg as u32 * a + 127) / 255;
    let psr = (sr as u32 * a + 127) / 255;
    dst[0] = (psb + (dst[0] as u32 * inv + 127) / 255).min(255) as u8;
    dst[1] = (psg + (dst[1] as u32 * inv + 127) / 255).min(255) as u8;
    dst[2] = (psr + (dst[2] as u32 * inv + 127) / 255).min(255) as u8;
    dst[3] = (a + (dst[3] as u32 * inv + 127) / 255).min(255) as u8;
}

#[inline]
fn blend_premul_src(dst: &mut [u8], sb: u8, sg: u8, sr: u8, sa: u8, alpha_mul: f32) {
    if sa == 0 || alpha_mul <= 0.001 {
        return;
    }
    let m = alpha_mul.clamp(0.0, 1.0);
    let psb = (sb as f32 * m).round() as u32;
    let psg = (sg as f32 * m).round() as u32;
    let psr = (sr as f32 * m).round() as u32;
    let psa = (sa as f32 * m).round() as u32;
    let inv = 255 - psa.min(255);
    dst[0] = (psb + (dst[0] as u32 * inv + 127) / 255).min(255) as u8;
    dst[1] = (psg + (dst[1] as u32 * inv + 127) / 255).min(255) as u8;
    dst[2] = (psr + (dst[2] as u32 * inv + 127) / 255).min(255) as u8;
    dst[3] = (psa + (dst[3] as u32 * inv + 127) / 255).min(255) as u8;
}

fn blit_scaled_bgra(
    dst: &mut [u8],
    dw: i32,
    dh: i32,
    src: &[u8],
    sw: i32,
    sh: i32,
    cx: f32,
    cy: f32,
    tw: f32,
    th: f32,
    alpha_mul: f32,
) {
    if tw < 1.0 || th < 1.0 || sw <= 0 || sh <= 0 {
        return;
    }
    let x0 = (cx - tw * 0.5).floor() as i32;
    let y0 = (cy - th * 0.5).floor() as i32;
    let x1 = (cx + tw * 0.5).ceil() as i32;
    let y1 = (cy + th * 0.5).ceil() as i32;
    let sx0 = x0.max(0);
    let sy0 = y0.max(0);
    let sx1 = x1.min(dw);
    let sy1 = y1.min(dh);
    let left = cx - tw * 0.5;
    let top = cy - th * 0.5;
    for y in sy0..sy1 {
        let v = ((y as f32 + 0.5 - top) / th * sh as f32) as i32;
        if v < 0 || v >= sh {
            continue;
        }
        let srow = (v * sw) as usize;
        let drow = (y * dw) as usize;
        for x in sx0..sx1 {
            let u = ((x as f32 + 0.5 - left) / tw * sw as f32) as i32;
            if u < 0 || u >= sw {
                continue;
            }
            let si = (srow + u as usize) * 4;
            let di = (drow + x as usize) * 4;
            blend_premul_src(
                &mut dst[di..di + 4],
                src[si],
                src[si + 1],
                src[si + 2],
                src[si + 3],
                alpha_mul,
            );
        }
    }
}

#[inline]
fn ease_out_cubic(t: f32) -> f32 {
    let inv = 1.0 - t.clamp(0.0, 1.0);
    1.0 - inv * inv * inv
}

fn rasterize_impact_frame(
    box_px: i32,
    t: f32,
    k: f32,
    pa_glyph: Option<&(u32, u32, Vec<u8>)>,
) -> Vec<u8> {
    let mut buf = vec![0u8; (box_px * box_px * 4) as usize];
    let dpr = box_px as f32 / 180.0;
    let ks = k * dpr;
    let cx = box_px as f32 * 0.5;
    let cy = box_px as f32 * 0.5;

    // 1) 中心闪光（前 18%）
    if t < 0.18 {
        let ft = t / 0.18;
        let r = (30.0 + 120.0 * ease_out_cubic(ft)) * ks;
        let x0 = ((cx - r).floor() as i32).max(0);
        let y0 = ((cy - r).floor() as i32).max(0);
        let x1 = ((cx + r).ceil() as i32).min(box_px);
        let y1 = ((cy + r).ceil() as i32).min(box_px);
        for y in y0..y1 {
            let dy = y as f32 + 0.5 - cy;
            for x in x0..x1 {
                let dx = x as f32 + 0.5 - cx;
                let dist = (dx * dx + dy * dy).sqrt();
                if dist >= r {
                    continue;
                }
                let u = dist / r;
                let (cr, cg, cb, ca) = if u < 0.5 {
                    let p = u / 0.5;
                    (
                        255.0,
                        255.0 - 45.0 * p,
                        240.0 - 160.0 * p,
                        (0.95 - 0.40 * p) * (1.0 - ft),
                    )
                } else {
                    let p = (u - 0.5) / 0.5;
                    (255.0, 210.0 - 50.0 * p, 80.0 - 40.0 * p, 0.55 * (1.0 - p) * (1.0 - ft))
                };
                let di = ((y * box_px + x) * 4) as usize;
                blend_premul_px(
                    &mut buf[di..di + 4],
                    cr as u8,
                    cg as u8,
                    cb as u8,
                    (ca.clamp(0.0, 1.0) * 255.0) as u8,
                );
            }
        }
    }

    // 2) 漫画爆裂 14 尖角
    let burst_t = (t / 0.22).min(1.0);
    let burst_r = (40.0 + 95.0 * ease_out_cubic(burst_t)) * ks;
    let burst_a = if t < 0.45 {
        0.95
    } else {
        (0.95 * (1.0 - (t - 0.45) / 0.35)).max(0.0)
    };
    if burst_a > 0.01 {
        let rot = -0.12 + 0.25 * ease_out_cubic(burst_t);
        let stroke_w = 5.0 * ks;
        let bound = burst_r + stroke_w;
        let x0 = ((cx - bound).floor() as i32).max(0);
        let y0 = ((cy - bound).floor() as i32).max(0);
        let x1 = ((cx + bound).ceil() as i32).min(box_px);
        let y1 = ((cy + bound).ceil() as i32).min(box_px);
        let seg = std::f32::consts::TAU / 14.0;
        let ba = (burst_a * 255.0) as u8;
        for y in y0..y1 {
            let dy = y as f32 + 0.5 - cy;
            for x in x0..x1 {
                let dx = x as f32 + 0.5 - cx;
                let dist = (dx * dx + dy * dy).sqrt();
                if dist > bound {
                    continue;
                }
                let mut ang = dy.atan2(dx) - rot;
                if ang < 0.0 {
                    ang += std::f32::consts::TAU;
                }
                let frac = (ang % seg) / seg;
                let tri = if frac < 0.5 { 1.0 - frac * 2.0 } else { (frac - 0.5) * 2.0 };
                let edge_r = burst_r * (0.38 + 0.62 * tri);
                let di = ((y * box_px + x) * 4) as usize;
                if dist <= edge_r - stroke_w * 0.5 {
                    blend_premul_px(&mut buf[di..di + 4], 255, 201, 40, ba);
                } else if dist <= edge_r + stroke_w * 0.5 {
                    blend_premul_px(&mut buf[di..di + 4], 230, 90, 20, ba);
                }
            }
        }
    }

    // 3) 双冲击波圆环
    for ring in 0..2 {
        let rt = (t - ring as f32 * 0.14) / 0.75;
        if rt <= 0.0 || rt >= 1.0 {
            continue;
        }
        let rad = (18.0 + 150.0 * ease_out_cubic(rt)) * ks;
        let lw = ((9.0 - 8.0 * rt) * ks).max(1.0);
        let half_w = lw * 0.5;
        let a = ((0.85 * (1.0 - rt)).clamp(0.0, 1.0) * 255.0) as u8;
        let cg = if ring == 1 { 150u8 } else { 220u8 };
        let bound = rad + half_w + 1.0;
        let x0 = ((cx - bound).floor() as i32).max(0);
        let y0 = ((cy - bound).floor() as i32).max(0);
        let x1 = ((cx + bound).ceil() as i32).min(box_px);
        let y1 = ((cy + bound).ceil() as i32).min(box_px);
        for y in y0..y1 {
            let dy = y as f32 + 0.5 - cy;
            for x in x0..x1 {
                let dx = x as f32 + 0.5 - cx;
                let dist = (dx * dx + dy * dy).sqrt();
                let diff = (dist - rad).abs();
                if diff <= half_w {
                    let di = ((y * box_px + x) * 4) as usize;
                    blend_premul_px(&mut buf[di..di + 4], 255, cg, 60, a);
                }
            }
        }
    }

    // 5) 星爆粒子：24 颗四角星，重力下坠
    const COLORS: [(u8, u8, u8); 6] = [
        (255, 217, 59),
        (255, 138, 59),
        (255, 77, 109),
        (77, 201, 255),
        (138, 255, 90),
        (255, 255, 255),
    ];
    let fade = (1.0 - t).max(0.0).powf(1.2);
    let pa = (fade * 255.0) as u8;
    if pa > 2 {
        for i in 0..24 {
            let ang = (i as f32 / 24.0) * std::f32::consts::TAU + (i % 3) as f32 * 0.13;
            let dist = (24.0 + (95.0 + (i % 5) as f32 * 18.0) * ease_out_cubic(t)) * ks;
            let px = cx + ang.cos() * dist;
            let py = cy + ang.sin() * dist + 55.0 * t * t * ks;
            let s = ((11.0 - 7.0 * t) * ks * (0.7 + (i % 4) as f32 * 0.18)).max(1.5 * dpr);
            let rot = ang + t * 5.0;
            let (sr, sc) = rot.sin_cos();
            let (cr, cg, cb) = COLORS[i % COLORS.len()];
            let x0 = ((px - s).floor() as i32).max(0);
            let y0 = ((py - s).floor() as i32).max(0);
            let x1 = ((px + s).ceil() as i32).min(box_px);
            let y1 = ((py + s).ceil() as i32).min(box_px);
            for y in y0..y1 {
                let dy = y as f32 + 0.5 - py;
                for x in x0..x1 {
                    let dx = x as f32 + 0.5 - px;
                    let lx = (dx * sc + dy * sr).abs();
                    let ly = (-dx * sr + dy * sc).abs();
                    let in_v = lx / (s * 0.32) + ly / s <= 1.0;
                    let in_h = lx / s + ly / (s * 0.32) <= 1.0;
                    if in_v || in_h {
                        let di = ((y * box_px + x) * 4) as usize;
                        blend_premul_px(&mut buf[di..di + 4], cr, cg, cb, pa);
                    }
                }
            }
        }
    }

    // 6) 「啪!」弹字：复用心缓存字形贴图，过冲放大后上浮淡出
    if let Some((pw, ph, pbuf)) = pa_glyph {
        let pop_t = (t / 0.28).min(1.0);
        let pop = if pop_t < 0.7 {
            ease_out_cubic(pop_t / 0.7) * 1.35
        } else {
            1.35 - 0.35 * ease_out_cubic((pop_t - 0.7) / 0.3)
        };
        let text_a = if t < 0.65 {
            1.0
        } else {
            (1.0 - (t - 0.65) / 0.35).max(0.0)
        };
        if text_a > 0.01 && pop > 0.05 {
            let tw = 96.0 * ks * pop * 1.15;
            let th = 72.0 * ks * pop * 1.15;
            let half_w = tw * 0.5;
            let half_h = th * 0.5;
            let tx = (cx + 62.0 * ks).clamp(half_w, (box_px as f32 - half_w).max(half_w));
            let ty = (cy - 68.0 * ks - 26.0 * t * ks)
                .clamp(half_h, (box_px as f32 - half_h).max(half_h));
            blit_scaled_bgra(
                &mut buf,
                box_px,
                box_px,
                pbuf,
                *pw as i32,
                *ph as i32,
                tx,
                ty,
                tw,
                th,
                text_a,
            );
        }
    }

    buf
}

fn get_or_bake_impact_frames(
    box_px: i32,
    scale: f64,
    perf_mode: bool,
    pa_glyph: Option<&(u32, u32, Vec<u8>)>,
) -> std::sync::Arc<Vec<Vec<u8>>> {
    let k = (scale * 1.2).clamp(0.425, 0.8) as f32;
    let k_bucket = (k * 20.0).round() as i32;
    let has_pa = pa_glyph.is_some();
    let cache = NATIVE_IMPACT_CACHE.get_or_init(|| std::sync::Mutex::new(None));
    if let Ok(guard) = cache.lock() {
        if let Some(ref set) = *guard {
            if set.box_px == box_px
                && set.k_bucket == k_bucket
                && set.perf_mode == perf_mode
                && set.has_pa == has_pa
            {
                return std::sync::Arc::clone(&set.frames);
            }
        }
    }
    let steps = if perf_mode { 18usize } else { 28usize };
    let k_val = k_bucket as f32 / 20.0;
    let mut frames = Vec::with_capacity(steps);
    for i in 0..steps {
        frames.push(rasterize_impact_frame(
            box_px,
            i as f32 / steps as f32,
            k_val,
            pa_glyph,
        ));
    }
    let frames = std::sync::Arc::new(frames);
    if let Ok(mut guard) = cache.lock() {
        *guard = Some(BakedImpactSet {
            box_px,
            k_bucket,
            perf_mode,
            has_pa,
            frames: std::sync::Arc::clone(&frames),
        });
    }
    frames
}

unsafe extern "system" fn native_sock_wnd_proc(
    hwnd: isize,
    msg: u32,
    wp: usize,
    lp: isize,
) -> isize {
    DefWindowProcW(hwnd, msg, wp, lp)
}

pub fn native_sock_start(
    gen: u64,
    x0: f64,
    y0: f64,
    tx: f64,
    ty: f64,
    scale: f64,
    mon_scale: f64,
    fly_dur: f64,
    perf_mode: bool,
    sprite_w: u32,
    sprite_h: u32,
    sprite_rgba_b64: &str,
    pa_w: u32,
    pa_h: u32,
    pa_rgba_b64: Option<&str>,
) -> bool {
    if sprite_w == 0 || sprite_h == 0 || sprite_w > 512 || sprite_h > 512 {
        return false;
    }
    let expected = (sprite_w as usize) * (sprite_h as usize) * 4;
    let Some(sprite_rgba) = decode_base64_bytes(sprite_rgba_b64) else {
        return false;
    };
    if sprite_rgba.len() != expected {
        return false;
    }
    let sprite_bgra = rgba_to_premul_bgra(&sprite_rgba);

    // 缓存「啪!」字形，后续扔袜子免重复传输/转换
    let pa_cache = NATIVE_PA_CACHE.get_or_init(|| std::sync::Mutex::new(None));
    if let Some(b64) = pa_rgba_b64 {
        if pa_w > 0 && pa_h > 0 && pa_w <= 256 && pa_h <= 256 {
            if let Some(pa_rgba) = decode_base64_bytes(b64) {
                if pa_rgba.len() == (pa_w as usize) * (pa_h as usize) * 4 {
                    if let Ok(mut g) = pa_cache.lock() {
                        *g = Some((pa_w, pa_h, rgba_to_premul_bgra(&pa_rgba)));
                    }
                }
            }
        }
    }
    let pa_glyph = pa_cache.lock().ok().and_then(|g| g.clone());

    NATIVE_SOCK_GEN.store(gen, Ordering::SeqCst);
    let dur = fly_dur.clamp(0.15, 10.0);
    let mscale = if mon_scale.is_finite() && mon_scale > 0.25 {
        mon_scale
    } else {
        1.0
    };
    let box_px = (180.0 * mscale).round().clamp(90.0, 420.0) as i32;
    let half = box_px as f64 * 0.5;
    let arc = (90.0 * scale).max(40.0) * mscale;

    std::thread::spawn(move || unsafe {
        let reset_gen = || {
            if NATIVE_SOCK_GEN.load(Ordering::SeqCst) == gen {
                set_sock_hwnd(0);
                let _ =
                    NATIVE_SOCK_GEN.compare_exchange(gen, 0, Ordering::SeqCst, Ordering::SeqCst);
            }
        };
        let cls_name: Vec<u16> = "DeskBoyNativeSock\0".encode_utf16().collect();
        let hinst = GetModuleHandleW(std::ptr::null());
        let reg_lock = NATIVE_SOCK_CLASS_REG.get_or_init(|| std::sync::Mutex::new(false));
        if let Ok(mut registered) = reg_lock.lock() {
            if !*registered {
                let wc = WndClassW {
                    style: 0,
                    lpfn_wnd_proc: native_sock_wnd_proc,
                    cb_cls_extra: 0,
                    cb_wnd_extra: 0,
                    h_instance: hinst,
                    h_icon: 0,
                    h_cursor: 0,
                    hbr_background: 0,
                    lpsz_menu_name: std::ptr::null(),
                    lpsz_class_name: cls_name.as_ptr(),
                };
                if RegisterClassW(&wc) != 0 {
                    *registered = true;
                }
            }
        }

        let ix0 = (x0 - half).round() as i32;
        let iy0 = (y0 - half).round() as i32;
        let ex_style = (WS_EX_LAYERED
            | WS_EX_TRANSPARENT
            | WS_EX_TOPMOST
            | WS_EX_TOOLWINDOW
            | WS_EX_NOACTIVATE) as u32;
        let hwnd = CreateWindowExW(
            ex_style,
            cls_name.as_ptr(),
            std::ptr::null(),
            WS_POPUP_SOCK,
            ix0,
            iy0,
            box_px,
            box_px,
            0,
            0,
            hinst,
            std::ptr::null(),
        );
        if hwnd == 0 {
            reset_gen();
            return;
        }
        // 类已存在导致 RegisterClassW 返回 0 但建窗成功时，标记已注册避免后续重复注册
        if let Ok(mut registered) = reg_lock.lock() {
            *registered = true;
        }
        set_sock_hwnd(hwnd);

        let screen_dc = GetDC(0);
        if screen_dc == 0 {
            DestroyWindow(hwnd);
            reset_gen();
            return;
        }
        let mem_dc = CreateCompatibleDC(screen_dc);
        if mem_dc == 0 {
            ReleaseDC(0, screen_dc);
            DestroyWindow(hwnd);
            reset_gen();
            return;
        }
        let bmi = BitmapInfo {
            header: BitmapInfoHeader {
                bi_size: std::mem::size_of::<BitmapInfoHeader>() as u32,
                bi_width: box_px,
                bi_height: -box_px,
                bi_planes: 1,
                bi_bit_count: 32,
                bi_compression: 0,
                bi_size_image: 0,
                bi_x_pels_per_meter: 0,
                bi_y_pels_per_meter: 0,
                bi_clr_used: 0,
                bi_clr_important: 0,
            },
            colors: [0; 3],
        };
        let mut bits_ptr: *mut std::ffi::c_void = std::ptr::null_mut();
        let hbmp = CreateDIBSection(
            mem_dc,
            &bmi,
            DIB_RGB_COLORS,
            &mut bits_ptr,
            0,
            0,
        );
        if hbmp == 0 || bits_ptr.is_null() {
            DeleteDC(mem_dc);
            ReleaseDC(0, screen_dc);
            DestroyWindow(hwnd);
            reset_gen();
            return;
        }
        let old_obj = SelectObject(mem_dc, hbmp);
        let dib_len = (box_px * box_px * 4) as usize;
        let dib = std::slice::from_raw_parts_mut(bits_ptr as *mut u8, dib_len);

        let blend = BlendFunction {
            blend_op: AC_SRC_OVER,
            blend_flags: 0,
            source_constant_alpha: 255,
            alpha_format: AC_SRC_ALPHA,
        };
        let win_size = Size {
            cx: box_px,
            cy: box_px,
        };
        let pt_src = Point { x: 0, y: 0 };

        // 1) 飞行阶段：静态贴图只绘制一次，后续仅更新窗口坐标，零重绘零 IPC
        dib.fill(0);
        blit_scaled_bgra(
            dib,
            box_px,
            box_px,
            &sprite_bgra,
            sprite_w as i32,
            sprite_h as i32,
            box_px as f32 * 0.5,
            box_px as f32 * 0.5,
            sprite_w as f32,
            sprite_h as f32,
            1.0,
        );
        let mut pt_dst = Point { x: ix0, y: iy0 };
        UpdateLayeredWindow(
            hwnd,
            screen_dc,
            &pt_dst,
            &win_size,
            mem_dc,
            &pt_src,
            0,
            &blend,
            ULW_ALPHA,
        );
        ShowWindow(hwnd, SW_SHOWNOACTIVATE);

        let mut last_ix = ix0;
        let mut last_iy = iy0;
        let fly_t0 = Instant::now();
        let fly_sleep = std::time::Duration::from_millis(if perf_mode { 33 } else { 16 });
        let mut msg = Msg::default();

        while NATIVE_SOCK_GEN.load(Ordering::SeqCst) == gen {
            while PeekMessageW(&mut msg, hwnd, 0, 0, PM_REMOVE_SOCK) != 0 {
                TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
            let elapsed = fly_t0.elapsed().as_secs_f64();
            let p = elapsed / dur;
            if p >= 1.0 {
                break;
            }
            let cx = x0 + (tx - x0) * p;
            let cy = y0 + (ty - y0) * p - 4.0 * arc * p * (1.0 - p);
            let ix = (cx - half).round() as i32;
            let iy = (cy - half).round() as i32;
            if ix != last_ix || iy != last_iy {
                last_ix = ix;
                last_iy = iy;
                SetWindowPos(
                    hwnd,
                    HWND_TOPMOST,
                    ix,
                    iy,
                    0,
                    0,
                    SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOZORDER,
                );
            }
            std::thread::sleep(fly_sleep);
        }

        // 2) 命中阶段：播放预烘焙星爆/闪光/冲击波/弹字，震屏结束后停止位置更新
        if NATIVE_SOCK_GEN.load(Ordering::SeqCst) == gen {
            let baked = get_or_bake_impact_frames(box_px, scale, perf_mode, pa_glyph.as_ref());
            let itx = (tx - half).round() as i32;
            let ity = (ty - half).round() as i32;
            let fx_t0 = Instant::now();
            let fx_sleep = std::time::Duration::from_millis(if perf_mode { 66 } else { 33 });
            let mut settled = false;
            let mut last_idx: Option<usize> = None;
            let mut seed: u32 = (gen as u32).wrapping_mul(1664525).wrapping_add(1013904223);
            let mut work = vec![0u8; dib_len];

            while NATIVE_SOCK_GEN.load(Ordering::SeqCst) == gen {
                while PeekMessageW(&mut msg, hwnd, 0, 0, PM_REMOVE_SOCK) != 0 {
                    TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }
                let age = fx_t0.elapsed().as_secs_f64();
                if age >= NATIVE_SOCK_FX_DUR {
                    break;
                }
                let t = (age / NATIVE_SOCK_FX_DUR) as f32;
                let idx = ((t * baked.len() as f32) as usize).min(baked.len().saturating_sub(1));

                let mut move_ptr: *const Point = std::ptr::null();
                if age < NATIVE_SOCK_SHAKE_DUR {
                    let shake = ((1.0 - age / NATIVE_SOCK_SHAKE_DUR) * 7.0 * mscale) as f32;
                    seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
                    let rx = (((seed >> 16) & 0xFF) as f32 / 127.5 - 1.0) * shake;
                    seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
                    let ry = (((seed >> 16) & 0xFF) as f32 / 127.5 - 1.0) * shake;
                    let nx = itx + rx.round() as i32;
                    let ny = ity + ry.round() as i32;
                    if nx != last_ix || ny != last_iy {
                        last_ix = nx;
                        last_iy = ny;
                        pt_dst = Point { x: nx, y: ny };
                        move_ptr = &pt_dst;
                    }
                } else if !settled {
                    settled = true;
                    if itx != last_ix || ity != last_iy {
                        last_ix = itx;
                        last_iy = ity;
                        pt_dst = Point { x: itx, y: ity };
                        move_ptr = &pt_dst;
                    }
                }

                let need_draw = t < 0.45 || last_idx != Some(idx);
                if need_draw {
                    last_idx = Some(idx);
                    work.copy_from_slice(&baked[idx]);
                    if t < 0.45 {
                        let sq = ((t / 0.45).min(1.0) * std::f32::consts::PI).sin();
                        let fit = ((box_px as f32 * 0.6)
                            / (sprite_w.max(sprite_h).max(1) as f32 * 0.8))
                            .min(1.0);
                        let tw = sprite_w as f32 * 0.8 * fit * (1.0 + 0.55 * sq);
                        let th = sprite_h as f32 * 0.8 * fit * (1.0 - 0.40 * sq);
                        let alpha = 1.0 - ((t - 0.30) / 0.15).max(0.0);
                        blit_scaled_bgra(
                            &mut work,
                            box_px,
                            box_px,
                            &sprite_bgra,
                            sprite_w as i32,
                            sprite_h as i32,
                            box_px as f32 * 0.5,
                            box_px as f32 * 0.5,
                            tw,
                            th,
                            alpha,
                        );
                    }
                    dib.copy_from_slice(&work);
                    UpdateLayeredWindow(
                        hwnd,
                        screen_dc,
                        move_ptr,
                        &win_size,
                        mem_dc,
                        &pt_src,
                        0,
                        &blend,
                        ULW_ALPHA,
                    );
                } else if !move_ptr.is_null() {
                    SetWindowPos(
                        hwnd,
                        HWND_TOPMOST,
                        pt_dst.x,
                        pt_dst.y,
                        0,
                        0,
                        SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOZORDER,
                    );
                }
                std::thread::sleep(fx_sleep);
            }
        }

        SelectObject(mem_dc, old_obj);
        DeleteObject(hbmp);
        DeleteDC(mem_dc);
        ReleaseDC(0, screen_dc);
        DestroyWindow(hwnd);
        if NATIVE_SOCK_GEN.load(Ordering::SeqCst) == gen {
            set_sock_hwnd(0);
            let _ = NATIVE_SOCK_GEN.compare_exchange(gen, 0, Ordering::SeqCst, Ordering::SeqCst);
        }
    });
    true
}
