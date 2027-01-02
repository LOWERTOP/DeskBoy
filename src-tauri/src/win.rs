// Windows：全局光标、DWM 前台窗口矩形、非阻塞键盘钩子、事件驱动剪贴板、系统音量与扬声器峰值
use std::cell::RefCell;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicIsize, AtomicU32, AtomicU64, Ordering};
use std::sync::{mpsc, OnceLock};
use std::time::Instant;
use tauri::{AppHandle, Emitter, Manager};

use crate::zorder_logic::{
    is_fullscreen_style, is_native_menu_class, is_shell_class, is_taskbar_or_preview_class,
    is_taskbar_preview_class, is_tray_overflow_class, is_z_exempt_class, is_z_overlay_exempt_class, is_z_yield_class,
    is_z_yield_overlay_class,
};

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
    fn BringWindowToTop(hwnd: isize) -> i32;
    fn SendInput(count: u32, inputs: *const Input, size: i32) -> u32;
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
    fn GetIconInfo(h_icon: isize, info: *mut IconInfo) -> i32;
    fn DestroyIcon(h_icon: isize) -> i32;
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
    fn LockWorkStation() -> i32;
    fn SendMessageW(hwnd: isize, msg: u32, wp: usize, lp: isize) -> isize;
    fn keybd_event(vk: u8, scan: u8, flags: u32, extra: usize);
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
    fn GetObjectW(obj: isize, size: i32, buf: *mut std::ffi::c_void) -> i32;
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
    fn SHGetFileInfoW(
        path: *const u16,
        file_attributes: u32,
        info: *mut ShFileInfoW,
        info_size: u32,
        flags: u32,
    ) -> usize;
    fn SHEmptyRecycleBinW(hwnd: isize, root: *const u16, flags: u32) -> i32;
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
    fn CoInitializeEx(reserved: *const std::ffi::c_void, co_init: u32) -> i32;
    fn CoUninitialize();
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


// ---------- 圆环真图标：SHGetFileInfoW 提取（lnk/exe/文件夹/.url 通吃） ----------

#[repr(C)]
struct IconInfo {
    f_icon: i32,
    x_hotspot: u32,
    y_hotspot: u32,
    hbm_mask: isize,
    hbm_color: isize,
}

#[repr(C)]
struct ShFileInfoW {
    h_icon: isize,
    i_icon: i32,
    dw_attributes: u32,
    sz_display_name: [u16; 260],
    sz_type_name: [u16; 80],
}

#[repr(C)]
#[derive(Default)]
struct BitmapObj {
    bm_type: i32,
    bm_width: i32,
    bm_height: i32,
    bm_width_bytes: i32,
    bm_planes: u16,
    bm_bits_pixel: u16,
    bm_bits: *mut std::ffi::c_void,
}

const SHGFI_ICON: u32 = 0x0000_0100;
const SHGFI_LARGEICON: u32 = 0x0000_0000;
const COINIT_APARTMENTTHREADED: u32 = 0x2;
pub const PATH_ICON_SIZE: u32 = 32;

/// 把 HICON 的颜色位图读成 RGBA（直通 alpha），统一缩放为 32x32。
/// 现代图标自带 alpha；老图标 alpha 全 0 时用 1bpp 掩膜（1=透明）补 alpha。
unsafe fn hicon_to_rgba32(h_icon: isize) -> Option<Vec<u8>> {
    let mut info = IconInfo {
        f_icon: 0,
        x_hotspot: 0,
        y_hotspot: 0,
        hbm_mask: 0,
        hbm_color: 0,
    };
    if GetIconInfo(h_icon, &mut info) == 0 {
        return None;
    }
    // GetIconInfo 给的两个位图归调用方释放，任何出口都要删
    let cleanup = |info: &IconInfo| {
        if info.hbm_mask != 0 {
            DeleteObject(info.hbm_mask);
        }
        if info.hbm_color != 0 {
            DeleteObject(info.hbm_color);
        }
    };
    if info.hbm_color == 0 {
        cleanup(&info);
        return None;
    }
    let mut bmp = BitmapObj::default();
    if GetObjectW(
        info.hbm_color,
        std::mem::size_of::<BitmapObj>() as i32,
        &mut bmp as *mut BitmapObj as *mut std::ffi::c_void,
    ) == 0
        || bmp.bm_width < 1
        || bmp.bm_height < 1
        || bmp.bm_width > 256
        || bmp.bm_height > 256
    {
        cleanup(&info);
        return None;
    }
    let (sw, sh) = (bmp.bm_width as usize, bmp.bm_height as usize);
    let hdc = GetDC(0);
    if hdc == 0 {
        cleanup(&info);
        return None;
    }
    let mut bgra = vec![0u8; sw * sh * 4];
    let mut bi = BitmapInfo {
        header: BitmapInfoHeader {
            bi_size: std::mem::size_of::<BitmapInfoHeader>() as u32,
            bi_width: bmp.bm_width,
            bi_height: -bmp.bm_height,
            bi_planes: 1,
            bi_bit_count: 32,
            bi_compression: 0,
            bi_size_image: (sw * sh * 4) as u32,
            bi_x_pels_per_meter: 0,
            bi_y_pels_per_meter: 0,
            bi_clr_used: 0,
            bi_clr_important: 0,
        },
        colors: [0; 3],
    };
    let lines = GetDIBits(
        hdc,
        info.hbm_color,
        0,
        sh as u32,
        bgra.as_mut_ptr(),
        &mut bi,
        DIB_RGB_COLORS,
    );
    if lines != sh as i32 {
        ReleaseDC(0, hdc);
        cleanup(&info);
        return None;
    }
    let mut rgba = vec![0u8; sw * sh * 4];
    let mut any_alpha = false;
    let mut any_rgb = false;
    for i in 0..sw * sh {
        rgba[i * 4] = bgra[i * 4 + 2];
        rgba[i * 4 + 1] = bgra[i * 4 + 1];
        rgba[i * 4 + 2] = bgra[i * 4];
        rgba[i * 4 + 3] = bgra[i * 4 + 3];
        if rgba[i * 4 + 3] > 0 {
            any_alpha = true;
        }
        if rgba[i * 4] > 0 || rgba[i * 4 + 1] > 0 || rgba[i * 4 + 2] > 0 {
            any_rgb = true;
        }
    }
    if !any_alpha {
        if !any_rgb {
            // 整张全零 = 没有可用图标，交给前端矢量兜底
            ReleaseDC(0, hdc);
            cleanup(&info);
            return None;
        }
        // 老式图标：alpha 全 0，用掩膜位图补（掩膜 1=透明、0=不透明）
        let mut mask_applied = false;
        if info.hbm_mask != 0 {
            let mut mbmp = BitmapObj::default();
            if GetObjectW(
                info.hbm_mask,
                std::mem::size_of::<BitmapObj>() as i32,
                &mut mbmp as *mut BitmapObj as *mut std::ffi::c_void,
            ) != 0
                && mbmp.bm_width as usize == sw
                && mbmp.bm_height as usize == sh
            {
                let stride = ((sw + 31) / 32) * 4;
                let mut mask = vec![0u8; stride * sh];
                let mut mbi = BitmapInfo {
                    header: BitmapInfoHeader {
                        bi_size: std::mem::size_of::<BitmapInfoHeader>() as u32,
                        bi_width: bmp.bm_width,
                        bi_height: -bmp.bm_height,
                        bi_planes: 1,
                        bi_bit_count: 1,
                        bi_compression: 0,
                        bi_size_image: (stride * sh) as u32,
                        bi_x_pels_per_meter: 0,
                        bi_y_pels_per_meter: 0,
                        bi_clr_used: 0,
                        bi_clr_important: 0,
                    },
                    colors: [0; 3],
                };
                if GetDIBits(
                    hdc,
                    info.hbm_mask,
                    0,
                    sh as u32,
                    mask.as_mut_ptr(),
                    &mut mbi,
                    DIB_RGB_COLORS,
                ) == sh as i32
                {
                    for y in 0..sh {
                        for x in 0..sw {
                            let byte = mask[y * stride + x / 8];
                            let transparent = (byte >> (7 - (x % 8))) & 1 == 1;
                            let i = (y * sw + x) * 4;
                            rgba[i + 3] = if transparent { 0 } else { 255 };
                            if transparent {
                                rgba[i] = 0;
                                rgba[i + 1] = 0;
                                rgba[i + 2] = 0;
                            }
                        }
                    }
                    mask_applied = true;
                }
            }
        }
        if !mask_applied {
            for i in 0..sw * sh {
                rgba[i * 4 + 3] = 255;
            }
        }
    }
    ReleaseDC(0, hdc);
    cleanup(&info);
    if sw == PATH_ICON_SIZE as usize && sh == PATH_ICON_SIZE as usize {
        return Some(rgba);
    }
    // 双线性缩放（预乘 alpha 加权，避免透明区颜色渗出光晕）
    let dw = PATH_ICON_SIZE as usize;
    let mut out = vec![0u8; dw * dw * 4];
    for dy in 0..dw {
        let sy = ((dy as f32 + 0.5) * sh as f32 / dw as f32 - 0.5).clamp(0.0, (sh - 1) as f32);
        let y0 = sy.floor() as usize;
        let y1 = (y0 + 1).min(sh - 1);
        let fy = sy - y0 as f32;
        for dx in 0..dw {
            let sx = ((dx as f32 + 0.5) * sw as f32 / dw as f32 - 0.5).clamp(0.0, (sw - 1) as f32);
            let x0 = sx.floor() as usize;
            let x1 = (x0 + 1).min(sw - 1);
            let fx = sx - x0 as f32;
            let corners = [
                (x0, y0, (1.0 - fx) * (1.0 - fy)),
                (x1, y0, fx * (1.0 - fy)),
                (x0, y1, (1.0 - fx) * fy),
                (x1, y1, fx * fy),
            ];
            let (mut acc_a, mut acc_r, mut acc_g, mut acc_b) = (0f32, 0f32, 0f32, 0f32);
            for (cx, cy, w) in corners {
                let i = (cy * sw + cx) * 4;
                let a = rgba[i + 3] as f32;
                acc_a += w * a;
                acc_r += w * rgba[i] as f32 * a / 255.0;
                acc_g += w * rgba[i + 1] as f32 * a / 255.0;
                acc_b += w * rgba[i + 2] as f32 * a / 255.0;
            }
            let o = (dy * dw + dx) * 4;
            if acc_a > 0.5 {
                out[o] = (acc_r * 255.0 / acc_a).round().clamp(0.0, 255.0) as u8;
                out[o + 1] = (acc_g * 255.0 / acc_a).round().clamp(0.0, 255.0) as u8;
                out[o + 2] = (acc_b * 255.0 / acc_a).round().clamp(0.0, 255.0) as u8;
                out[o + 3] = acc_a.round().clamp(0.0, 255.0) as u8;
            }
        }
    }
    Some(out)
}

/// 提取本地路径（文件/文件夹/.lnk/.url）的系统图标，返回 32x32 RGBA 字节。
/// 路径不存在或提取失败返回 None，前端走矢量兜底。应在后台线程调用。
pub fn path_icon_rgba(path: &str) -> Option<Vec<u8>> {
    let wide: Vec<u16> = path.encode_utf16().chain(std::iter::once(0)).collect();
    unsafe {
        // SHGetFileInfoW 可能走 shell 扩展，要求调用线程已初始化 COM；
        // 已初始化（S_FALSE）或模式冲突时不配对 CoUninitialize
        let hr = CoInitializeEx(std::ptr::null(), COINIT_APARTMENTTHREADED);
        let com_owned = hr == 0;
        let mut info: ShFileInfoW = std::mem::zeroed();
        let ret = SHGetFileInfoW(
            wide.as_ptr(),
            0,
            &mut info,
            std::mem::size_of::<ShFileInfoW>() as u32,
            SHGFI_ICON | SHGFI_LARGEICON,
        );
        let result = if ret != 0 && info.h_icon != 0 {
            let rgba = hicon_to_rgba32(info.h_icon);
            DestroyIcon(info.h_icon);
            rgba
        } else {
            None
        };
        if com_owned {
            CoUninitialize();
        }
        result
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
const CF_DIB: u32 = 8;
const CF_DIBV5: u32 = 17;
const GW_HWNDNEXT: u32 = 2;
const GW_HWNDPREV: u32 = 3;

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
    down: bool,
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
/// 截图编辑进行中（stash17）：spawn_follow 据此整轮跳过（fg 判定排除
/// 自家窗）；桌宠保持在编辑窗之上可见。
static SHOT_EDITING: AtomicBool = AtomicBool::new(false);
/// 钉图/暂存抽屉/系统信息窗等辅助置顶窗：桌宠守护抬升后必须把它们重新抬回桌宠之上，
/// 否则守护一抬桌宠就把它们盖住（stash5 Z 序审计 P1）。
static AUX_TOPMOST: std::sync::Mutex<Vec<isize>> = std::sync::Mutex::new(Vec::new());
pub fn register_aux_topmost(hwnd: isize) {
    if hwnd == 0 { return; }
    if let Ok(mut v) = AUX_TOPMOST.lock() {
        // stash27：只留本进程仍存活的句柄。钉图窗反复创建/销毁，旧句柄
        // 被系统回收给别的窗口后，relift 会把那个窗口反复抬到桌宠之上，
        // 桌宠再也置不了顶（与 stash26 副宠句柄同类）。
        v.retain(|&h| h != hwnd && unsafe { IsWindow(h) } != 0 && ours(h));
        v.push(hwnd);
    }
}
/// 辅助窗销毁时注销（stash27，钉图关闭/Alt+F4 路径调用）
pub fn unregister_aux_topmost(hwnd: isize) {
    if hwnd == 0 { return; }
    if let Ok(mut v) = AUX_TOPMOST.lock() {
        v.retain(|&h| h != hwnd);
    }
}
fn relift_aux_topmost() {
    // stash27：抬升前逐个验明正身并剪掉失效/被回收的句柄，绝不抬别人
    let list: Vec<isize> = {
        let Ok(mut v) = AUX_TOPMOST.lock() else { return };
        v.retain(|&h| h != 0 && unsafe { IsWindow(h) } != 0 && ours(h));
        v.clone()
    };
    for h in list {
        if unsafe { IsWindowVisible(h) } != 0 {
            sync_window_topmost(h);
        }
    }
}
static TASKBAR_GUARD: AtomicBool = AtomicBool::new(true);
static TASKBAR_RECHECK_ACTIVE: AtomicBool = AtomicBool::new(false);
/// stash30：复检冷却。不停点击（输入框/内容/桌宠）前台事件连发，
/// 每击都排 16/40/70ms 三轮重申抬升，透明窗反复 SetWindowPos 重组
/// 合成 = 一闪一闪。250ms 内只排一轮，层级靠事件当下 ensure+本轮复检。
static TASKBAR_RECHECK_LAST_MS: AtomicU64 = AtomicU64::new(0);
static PIN_TOPMOST: AtomicBool = AtomicBool::new(false);
static PET_VISIBLE: AtomicBool = AtomicBool::new(false);
static PET_DRAGGING: AtomicBool = AtomicBool::new(false);
/// 暂存 OLE 拖出进行中（stash10）：期间守护抬升走保层路径，不让桌宠被目标窗压到底层
static DRAG_OUT_ACTIVE: AtomicBool = AtomicBool::new(false);
static DOCK_TARGETS: OnceLock<std::sync::Mutex<std::collections::HashMap<isize, isize>>> =
    OnceLock::new();
static Z_EPOCH: OnceLock<Instant> = OnceLock::new();
/// 每只桌宠各自的抬升节流（旧实现全局共享，多只时同一轮只有第一只被抬）
static Z_LAST_RAISE: OnceLock<std::sync::Mutex<std::collections::HashMap<isize, u64>>> =
    OnceLock::new();
/// 键盘/剪贴板采集开关下沉到 Rust：关掉或桌宠隐藏时钩子真正卸载，不拦截/不上报
static KEY_ENABLED: AtomicBool = AtomicBool::new(true);
/// 双击 Ctrl 找我（stash31）：只报 Ctrl down/up 与组合 cancel，不记其他键
static FINDME_ENABLED: AtomicBool = AtomicBool::new(true);
static CLIP_ENABLED: AtomicBool = AtomicBool::new(true);
static MOD_SHIFT: AtomicBool = AtomicBool::new(false);
static MOD_CTRL: AtomicBool = AtomicBool::new(false);
static MOD_ALT: AtomicBool = AtomicBool::new(false);

#[inline]
fn key_hook_wanted() -> bool {
    (KEY_ENABLED.load(Ordering::SeqCst) || FINDME_ENABLED.load(Ordering::SeqCst))
        && PET_VISIBLE.load(Ordering::SeqCst)
}

pub fn set_findme_enabled(on: bool) {
    let prev = FINDME_ENABLED.swap(on, Ordering::SeqCst);
    if prev != on {
        let tid = KEY_THREAD_ID.load(Ordering::Acquire);
        if tid != 0 {
            unsafe {
                PostThreadMessageW(tid, WM_APP_TOGGLE_HOOK, if key_hook_wanted() { 1 } else { 0 }, 0);
            }
        }
    }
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

/// 全屏置顶开关（pet.ini: pin_topmost）。状态单源在此（stash32 删
/// AppState 双写），lib 侧读 pin_topmost()、apply_switches 写这里。
pub fn set_pin_topmost(on: bool) {
    PIN_TOPMOST.store(on, Ordering::Relaxed);
}

pub fn pin_topmost() -> bool {
    PIN_TOPMOST.load(Ordering::Relaxed)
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
        v.retain(|&h| unsafe { IsWindow(h) } != 0 && ours(h));
    }
}

/// 副宠/主宠销毁时注销句柄（stash26/29）：清理 PET_HWNDS、PET_HWND、DOCK_TARGETS 与 Z_LAST_RAISE，
/// 并顺带修剪已失效 HWND，防止系统回收句柄后守护把陌生窗口当桌宠。
pub fn unregister_pet_hwnd(hwnd: isize) {
    if let Some(list) = PET_HWNDS.get() {
        if let Ok(mut v) = list.lock() {
            v.retain(|&h| (hwnd == 0 || h != hwnd) && unsafe { IsWindow(h) } != 0);
        }
    }
    if hwnd == 0 {
        return;
    }
    // stash29：主宠句柄注销时清 PET_HWND，防回收后 live_pet_hwnds/is_pet_hwnd
    // 把陌生窗口当主宠（ours 校验之外的第二道）
    if PET_HWND.load(Ordering::Relaxed) == hwnd {
        PET_HWND.store(0, Ordering::Relaxed);
    }
    set_dock_target(hwnd, 0);
    if let Some(map) = Z_LAST_RAISE.get() {
        if let Ok(mut m) = map.lock() {
            m.remove(&hwnd);
        }
    }
}

fn is_pet_hwnd(hwnd: isize) -> bool {
    // stash27：句柄被回收给别的进程后不再认作桌宠，防守护豁免/抬错窗口
    if hwnd == 0 || !ours(hwnd) {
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
    if is_shell_class(&cls) {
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
    let _ = wa;
    let is_fullscreen = if covers {
        let style = unsafe { GetWindowLongW(hwnd, GWL_STYLE) };
        // stash27：最大化（IsZoomed）一律不是全屏，与扫描版同口径。
        // 自定义标题栏应用最大化铺满屏（无 thickframe/任务栏非自动隐藏）
        // 旧判定误判全屏：前台桌宠被隐藏/让位、后台永久沉底。
        // 无边框全屏游戏通常不带 WS_MAXIMIZE，不受影响。
        // stash30：HTML5 全屏保留 WS_MAXIMIZE 但无标题栏/粗边框，认全屏
        is_fullscreen_style(
            true,
            (style & WS_CAPTION) == WS_CAPTION,
            (style & WS_THICKFRAME) != 0,
            unsafe { IsZoomed(hwnd) } != 0,
        )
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

/// Windows 层级唯一写入口（stash32）：运行时置顶/撤置顶只走 win 路径，
/// 不再与 Tauri set_always_on_top 双写同一 exstyle（标志与真实状态不一致）。
/// 建窗 builder 的 always_on_top 只定初始层级，之后归这里与守护管。
pub fn set_window_topmost(hwnd: isize, on: bool) {
    if hwnd == 0 {
        return;
    }
    let flags = SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER;
    unsafe {
        SetWindowPos(hwnd, if on { HWND_TOPMOST } else { HWND_NOTOPMOST }, 0, 0, 0, 0, flags);
    }
}

/// 抬到 TOPMOST 层（不移动/不改大小/不抢 owner 序），extra 叠加标志。
fn raise_topmost(hwnd: isize, extra_flags: u32) {
    if hwnd == 0 {
        return;
    }
    let flags = SWP_NOMOVE | SWP_NOSIZE | SWP_NOOWNERZORDER | extra_flags;
    unsafe {
        SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, flags);
    }
}

/// 沿 Z 序链扫描（first 起、cmd 方向、最多 max 步），回调返回 false 提前停。
fn scan_z(first: isize, cmd: u32, max: usize, mut f: impl FnMut(isize) -> bool) {
    let mut cur = first;
    let mut steps = 0;
    while cur != 0 && steps < max {
        if !f(cur) {
            break;
        }
        cur = unsafe { GetWindow(cur, cmd) };
        steps += 1;
    }
}

/// 扫描 hwnd 上方的窗口（GW_HWNDPREV 链）。
fn scan_above(hwnd: isize, max: usize, f: impl FnMut(isize) -> bool) {
    scan_z(unsafe { GetWindow(hwnd, GW_HWNDPREV) }, GW_HWNDPREV, max, f);
}

/// 从 from 沿 cmd 方向跳过满足 skip 的窗口，返回第一个不跳的（或 0）。
fn skip_z(from: isize, cmd: u32, max: usize, skip: impl Fn(isize) -> bool) -> isize {
    let mut cur = unsafe { GetWindow(from, cmd) };
    let mut steps = 0;
    while cur != 0 && skip(cur) && steps < max {
        cur = unsafe { GetWindow(cur, cmd) };
        steps += 1;
    }
    cur
}

/// Z 序节流共用单调时钟（毫秒，+1 避开 0 初值）。
fn z_now_ms() -> u64 {
    Z_EPOCH.get_or_init(Instant::now).elapsed().as_millis() as u64 + 1
}

fn sync_window_topmost(hwnd: isize) {
    // stash30 幂等：已 TOPMOST 且上方无普通窗压住时不重申，
    // 连点触发的 relift 反复 SetWindowPos 会让透明辅助窗闪烁。
    let ex = unsafe { GetWindowLongW(hwnd, GWL_EXSTYLE) };
    if (ex & WS_EX_TOPMOST) != 0 {
        let mut clear = true;
        scan_above(hwnd, 32, |next| {
            // 上方有自家窗（桌宠刚抬过辅助窗）或普通窗压住都要重抬；
            // 只剩系统 TOPMOST 浮层在上时才算已居首可跳过
            if unsafe { IsWindowVisible(next) } != 0
                && (ours(next)
                    || is_taskbar_or_preview_class(&class_of(next))
                    || (unsafe { GetWindowLongW(next, GWL_EXSTYLE) } & WS_EX_TOPMOST) == 0) {
                clear = false;
                return false;
            }
            true
        });
        if clear {
            return;
        }
    }
    raise_topmost(hwnd, SWP_NOACTIVATE | SWP_ASYNCWINDOWPOS);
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
    out.retain(|&h| h != 0 && unsafe { IsWindow(h) } != 0 && ours(h));
    out
}

/// 把目标线程与前台线程 AttachThreadInput 后带前台（绕前台锁）。
/// 返回 (fg_tid, target_tid, 是否已 attach)，调用方负责 detach。
unsafe fn attach_fg_thread(hwnd: isize) -> (u32, u32, bool) {
    let fg = GetForegroundWindow();
    let target_tid = GetWindowThreadProcessId(hwnd, std::ptr::null_mut());
    let fg_tid = if fg != 0 {
        GetWindowThreadProcessId(fg, std::ptr::null_mut())
    } else {
        0
    };
    let attached = fg != 0
        && fg != hwnd
        && fg_tid != 0
        && target_tid != 0
        && fg_tid != target_tid
        && IsHungAppWindow(fg) == 0
        && AttachThreadInput(fg_tid, target_tid, 1) != 0;
    (fg_tid, target_tid, attached)
}

unsafe fn set_foreground_attached(hwnd: isize) {
    let (fg_tid, target_tid, attached) = attach_fg_thread(hwnd);
    SetForegroundWindow(hwnd);
    if attached {
        AttachThreadInput(fg_tid, target_tid, 0);
    }
}

/// 把非置顶的设置面板/校准器拉到普通应用最前并尝试激活焦点，同时不遮挡置顶桌宠。
/// show=true（首次打开）：带 SWP_SHOWWINDOW、最小化先 SW_RESTORE；
/// show=false（stash29 延迟重申）：入口与抬层后各查一次可见/最小化，
/// flags 不带 SHOWWINDOW、不做 SW_RESTORE，竞态下最多抬层级，
/// 绝不复活检查-执行之间被用户最小化/隐藏的窗口。
fn bring_window_to_front_ex(hwnd: isize, show: bool) {
    if hwnd == 0 {
        return;
    }
    unsafe {
        if !show && (IsWindow(hwnd) == 0 || IsIconic(hwnd) != 0 || IsWindowVisible(hwnd) == 0) {
            return;
        }
        // 面板已打开但被最小化时 show/SetWindowPos 不恢复，必须先 SW_RESTORE
        if show && IsIconic(hwnd) != 0 {
            ShowWindow(hwnd, SW_RESTORE);
        }
        let flags = SWP_NOMOVE | SWP_NOSIZE | SWP_NOOWNERZORDER
            | if show { SWP_SHOWWINDOW } else { 0 };
        // 先瞬时放进 TOPMOST 再撤回 NOTOPMOST：能干净地越过全屏/普通窗口 Z 序，
        // 同时保证设置页本身不留 TOPMOST，让桌宠依然盖在设置页与任务栏之上
        SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, flags | SWP_NOACTIVATE);
        SetWindowPos(hwnd, HWND_NOTOPMOST, 0, 0, 0, 0, flags);
        if !show && (IsIconic(hwnd) != 0 || IsWindowVisible(hwnd) == 0) {
            return;
        }
        set_foreground_attached(hwnd);
    }
    if PIN_TOPMOST.load(Ordering::Relaxed) {
        for pet in live_pet_hwnds() {
            ensure_pin_topmost(pet);
        }
    }
}

pub fn bring_window_to_front(hwnd: isize) {
    bring_window_to_front_ex(hwnd, true);
}

pub fn bring_window_to_front_no_show(hwnd: isize) {
    bring_window_to_front_ex(hwnd, false);
}

/// 前台是开始菜单/搜索/任务栏预览等系统浮层时，延迟重申不得抢盖（让位规则不变）
pub fn foreground_is_system_overlay() -> bool {
    let fg = unsafe { GetForegroundWindow() };
    fg != 0 && is_z_yield_class(&class_of(fg))
}
pub fn foreground_hwnd() -> isize { unsafe { GetForegroundWindow() } }

/// 抽屉/信息窗保持 TOPMOST 的前台重申（不撤回 NOTOPMOST，与面板不同）
pub fn bring_topmost_to_front(hwnd: isize) {
    if hwnd == 0 { return; }
    let flags = SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW | SWP_NOOWNERZORDER;
    unsafe {
        if IsIconic(hwnd) != 0 { ShowWindow(hwnd, SW_RESTORE); }
        SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, flags);
        SetForegroundWindow(hwnd);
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

pub fn set_shot_editing(on: bool) {
    SHOT_EDITING.store(on, Ordering::SeqCst);
}

pub fn shot_editing() -> bool {
    SHOT_EDITING.load(Ordering::SeqCst)
}

/// 延迟重申专用：只抬 TOPMOST 层级，不带 SHOWWINDOW 绝不复活已隐藏
/// 窗口，SWP_NOACTIVATE 不激活/抢前台（sysinfo 不抢焦点口径）。
pub fn reassert_topmost_no_show(hwnd: isize) {
    raise_topmost(hwnd, SWP_NOACTIVATE);
}

/// 同 reassert_topmost_no_show，异步投递版（打开抽屉/钉图等即时抬升）。
pub fn bring_topmost_no_activate(hwnd: isize) {
    raise_topmost(hwnd, SWP_NOACTIVATE | SWP_ASYNCWINDOWPOS);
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
    // stash27：fx/sock/shot 句柄销毁后被回收时 ours() 挡住，不再豁免别人
    hwnd != 0
        && ours(hwnd)
        && (is_pet_hwnd(hwnd)
            || hwnd == FX_HWND.load(Ordering::Relaxed)
            || hwnd == SOCK_HWND.load(Ordering::Relaxed)
            || hwnd == SHOT_HWND.load(Ordering::Relaxed))
}

/// 前台全屏窗句柄（与桌宠所在显示器有交叠才算同屏，跨屏全屏也算）。
/// 直接查前台真相（foreground_info 单源判定），不依赖 spawn_follow
/// 150/400ms 才更新的事件标志——前台切到全屏游戏的事件先到、标志未
/// 置位时 force 会把桌宠抬到游戏之上且永不降层（被动让位粘住）。
fn fullscreen_fg_for_pet(pet_hwnd: isize) -> isize {
    let Some(fg) = foreground_info() else {
        return 0;
    };
    if !fg.is_fullscreen || fg.id == 0 {
        return 0;
    }
    unsafe {
        let pm = MonitorFromWindow(pet_hwnd, MONITOR_DEFAULTTONEAREST);
        if pm == 0 {
            return 0;
        }
        let mut mi = MonitorInfo {
            cb_size: std::mem::size_of::<MonitorInfo>() as u32,
            rc_monitor: Rect::default(),
            rc_work: Rect::default(),
            dw_flags: 0,
        };
        if GetMonitorInfoW(pm, &mut mi) == 0 {
            return 0;
        }
        let mr = mi.rc_monitor;
        let (fx, fy, fw, fh) = fg.rect;
        let overlap = fx < mr.right as f64
            && fx + fw > mr.left as f64
            && fy < mr.bottom as f64
            && fy + fh > mr.top as f64;
        if overlap {
            fg.id as isize
        } else {
            0
        }
    }
}

fn is_pet_monitor_fullscreen(pet_hwnd: isize) -> bool {
    fullscreen_fg_for_pet(pet_hwnd) != 0
}

/// 把桌宠降到 fg 正下方（已在它下方则零调用防巡检刷屏）。
fn yield_below_hwnd(pet_hwnd: isize, fg: isize) {
    if fg == 0 || fg == pet_hwnd {
        return;
    }
    let mut already_below = false;
    scan_above(pet_hwnd, 256, |cur| {
        already_below = cur == fg;
        !already_below
    });
    if already_below {
        return;
    }
    let flags = SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER;
    unsafe {
        // 插到 fg 正下方（insert_after=fg 即低于 fg），同时撤 TOPMOST
        SetWindowPos(pet_hwnd, fg, 0, 0, 0, 0, flags);
    }
}

/// stash31：全屏让位门（回退 LOWERTOP 口径 + kaiwen 全屏让位）。
/// 只认同步查到的前台真全屏：降到它正下方并 return。stash29 的
/// 「标志+临时浮层保持让位」已删——标志一旦粘住（网页全屏后），
/// 点普通窗口/开小浮层都会被降到旧全屏窗正下方 = 跑到最下方，
/// 过会儿巡检抬回、再点又沉，正是 kaiwen stash30 实机现象。
/// 全屏中开开始菜单：前台变菜单、同步判定无全屏，守护按菜单让位
/// 不抬升（ensure_pin 的 #32768/豁免类、ensure_above 的 menu_above），
/// 不会反抬盖游戏；菜单关后前台回全屏，下一轮重新让位。
fn yield_below_fullscreen(pet_hwnd: isize) -> bool {
    let fg = fullscreen_fg_for_pet(pet_hwnd);
    if fg != 0 {
        yield_below_hwnd(pet_hwnd, fg);
        return true;
    }
    false
}

/// stash27：前台是临时浮层（开始菜单/搜索/任务视图/自家面板/小候选窗）
/// 时全屏状态保持不变，spawn_follow 不得误报退出全屏。桌面/任务栏本体
/// 不算临时浮层——退出游戏到桌面必须能清标志。
pub fn foreground_is_transient() -> bool {
    unsafe {
        let fg = GetForegroundWindow();
        if fg == 0 {
            return false;
        }
        if ours(fg) {
            return true;
        }
        if is_z_yield_overlay_class(&class_of(fg)) {
            return true;
        }
        // 输入法候选等小窗抢前台不算退出全屏（与 valid_target_rect 同阈值）
        if let Some(r) = visual_rect(fg) {
            if r.right - r.left < 200 || r.bottom - r.top < 120 {
                return true;
            }
        }
        false
    }
}

/// 桌宠抬升后把特效层（圆环菜单）/飞袜层与辅助置顶窗重新抬回桌宠之上。
/// stash17: 截图编辑窗不在内——编辑期间桌宠要在编辑窗之上保持拍照
/// 动作可见，否则切了动作也被不透明全屏编辑窗盖住。
fn relift_pet_overlays() {
    for overlay in [
        SOCK_HWND.load(Ordering::Relaxed),
        FX_HWND.load(Ordering::Relaxed),
    ] {
        if overlay != 0
            && ours(overlay)
            && unsafe { IsWindow(overlay) } != 0
            && unsafe { IsWindowVisible(overlay) } != 0
        {
            sync_window_topmost(overlay);
        }
    }
    relift_aux_topmost();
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
    let next = skip_z(pet_hwnd, GW_HWNDNEXT, 16, is_pet_overlay_hwnd);
    if next == target_hwnd && pet_top == target_top {
        return true;
    }

    // 寻找 target_hwnd 正上方的第一个非本宠窗口，将桌宠插在其正下方即严格高于 target_hwnd
    let prev = skip_z(target_hwnd, GW_HWNDPREV, 32, |h| {
        h == pet_hwnd || is_pet_overlay_hwnd(h)
    });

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
        relift_pet_overlays();
    }
    true
}

/// 扫描桌宠是否与可见任务栏/预览缩略图重叠（忽略普通应用窗口，确保后台开浏览器时任务栏保护依然生效）。
/// 让位浮层（开始菜单/预览/右键菜单等）在 scan_above_pet 里一并判定。
fn intersects_visible_taskbar(pet_hwnd: isize, pet_r: &Rect) -> (bool, bool) {
    let mut intersects = false;
    let mut behind_taskbar = false;
    let mut seen_pet = false;
    scan_z(unsafe { GetTopWindow(0) }, GW_HWNDNEXT, 512, |cur| {
        if cur == pet_hwnd {
            seen_pet = true;
        } else if unsafe { IsWindowVisible(cur) } != 0 {
            let cls = class_of(cur);
            if is_taskbar_or_preview_class(&cls) && !is_cloaked(cur) {
                if let Some(cr) = visual_rect(cur) {
                    if rects_intersect(pet_r, &cr) {
                        intersects = true;
                        // stash30：behind 只认任务栏本体。预览在上方是
                        // 正常让位（插预览正下方），不算被任务栏盖腿。
                        if !seen_pet && !is_taskbar_preview_class(&cls) {
                            behind_taskbar = true;
                        }
                    }
                }
            }
        }
        true
    });
    (intersects, behind_taskbar)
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
            let (intersects, _) = intersects_visible_taskbar(pet_hwnd, &pet_r);
            if intersects {
                return;
            }
        }
    }
    set_notopmost_only(pet_hwnd);
}

/// stash31 置顶口径（对齐 LOWERTOP/DeskBoy 1f8a563，只保留 kaiwen
/// 明确要求且不冲突的两条：全屏让位、pin 关也不被网页压住）：
/// - LOWERTOP 原版：pin 开 = TOPMOST 带 + WinEvent 守护，被遮挡/丢
///   TOPMOST 才抬，菜单/输入法豁免；pin 关 = 普通层，仅与任务栏
///   重叠（taskbar_guard）才抬 TOPMOST 压任务栏，其余遵循普通 Z 序。
/// - 我们 stash23-30 在此上叠了四层：①pin 开菜单不让位居首；
///   ②pin 关普通层天花板决策表（raise_normal_layer 先 NOTOPMOST
///   再 HWND_TOP/天花板正下方）；③下方让位窗扫描主动降层；
///   ④全屏标志+临时浮层保持让位。②③④任一误判都主动把桌宠
///   降到别的窗口正下方（沉底/跑网页后），巡检过会儿抬回、点击
///   再触发降层——层层补丁互相打架。stash31 全部删掉，回到单决策：
///   正常路径只抬不降（永不主动降层），唯一降层是前台真全屏让位
///   与用户关 pin 的 demote。pin 关被普通窗口遮挡或压任务栏时直接
///   抬 TOPMOST（不走普通层天花板），菜单/开始菜单在上方重叠时让位
///   不抬，预览只让预览本身（插其正下方，腿不被任务栏盖）。
fn raise_drag_out_layer(pet_hwnd: isize) {
    if pet_hwnd == 0 || unsafe { IsWindowVisible(pet_hwnd) } == 0 {
        return;
    }
    if yield_below_fullscreen(pet_hwnd) {
        return;
    }
    raise_topmost_pair_ex(pet_hwnd, 0, false);
}

/// 暂存拖出开始/结束（stash10）：开始即保层抬一次；结束重申正常层级
/// （pin 强制 TOPMOST，否则走守护决策恢复吸附/任务栏口径）。
pub fn set_drag_out_active(on: bool) {
    DRAG_OUT_ACTIVE.store(on, Ordering::SeqCst);
    let pin = PIN_TOPMOST.load(Ordering::Relaxed);
    let guard = TASKBAR_GUARD.load(Ordering::Relaxed);
    for pet in live_pet_hwnds() {
        if on {
            raise_drag_out_layer(pet);
        } else if pin {
            force_pin_topmost(pet);
        } else {
            ensure_above_taskbar(pet, guard);
        }
    }
}

/// stash31：pin 关单决策（见 raise_drag_out_layer 上方口径注释）。
/// 只抬不降：被普通窗口遮挡/被任务栏压住 -> 抬 TOPMOST；菜单/开始
/// 菜单等让位浮层在上方重叠 -> 不抬（等它关）；预览在上方且任务栏
/// 压住 -> 插预览正下方。已 TOPMOST 且无遮挡 -> 零调用。
pub fn ensure_above_taskbar(pet_hwnd: isize, guard: bool) {
    if shot_editing() {
        return;
    }
    if pet_hwnd == 0 || unsafe { IsWindowVisible(pet_hwnd) } == 0 {
        return;
    }
    if PET_DRAGGING.load(Ordering::Relaxed) {
        if lbutton_down() || rbutton_down() {
            return;
        }
        PET_DRAGGING.store(false, Ordering::Relaxed);
    }
    if yield_below_fullscreen(pet_hwnd) {
        return;
    }
    if DRAG_OUT_ACTIVE.load(Ordering::Relaxed) {
        raise_drag_out_layer(pet_hwnd);
        return;
    }
    let mut dock = dock_target_of(pet_hwnd);
    if dock != 0
        && (unsafe { IsWindow(dock) } == 0
            || unsafe { IsWindowVisible(dock) } == 0
            || unsafe { IsIconic(dock) } != 0
            || is_cloaked(dock))
    {
        set_dock_target(pet_hwnd, 0);
        dock = 0;
    }
    if dock != 0 {
        if place_just_above(pet_hwnd, dock) {
            return;
        }
        set_dock_target(pet_hwnd, 0);
    }
    let Some(pet_r) = visual_rect(pet_hwnd) else {
        return;
    };
    let (intersects, behind_taskbar) = intersects_visible_taskbar(pet_hwnd, &pet_r);
    let has_topmost =
        (unsafe { GetWindowLongW(pet_hwnd, GWL_EXSTYLE) } & WS_EX_TOPMOST) != 0;
    // 扫上方：普通遮挡 / 让位浮层（菜单/开始菜单，不含预览）/ 最低预览
    let mut obscured = false;
    let mut menu_above = false;
    let mut tray_above = false;
    let mut preview_hwnd = 0isize;
    scan_above(pet_hwnd, 256, |cur| {
        if unsafe { IsWindowVisible(cur) } != 0 && !ours(cur) && !is_cloaked(cur)
            && !is_pet_overlay_hwnd(cur)
        {
            let cls = class_of(cur);
            let overlaps = visual_rect(cur)
                .map(|cr| rects_intersect(&pet_r, &cr))
                .unwrap_or(false);
            if overlaps {
                if is_taskbar_preview_class(&cls) {
                    if preview_hwnd == 0 {
                        preview_hwnd = cur;
                    }
                } else if is_z_yield_overlay_class(&cls) {
                    menu_above = true;
                    if is_tray_overflow_class(&cls) {
                        tray_above = true;
                    }
                } else if !is_z_exempt_class(&cls)
                    && !is_taskbar_or_preview_class(&cls)
                {
                    obscured = true;
                }
            }
        }
        true
    });
    if preview_hwnd != 0 && behind_taskbar && !menu_above {
        // 只让预览本身：插到预览正下方，高于任务栏本体、低于预览
        let next = skip_z(pet_hwnd, GW_HWNDPREV, 16, is_pet_overlay_hwnd);
        if next != preview_hwnd {
            let flags = SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER;
            unsafe {
                SetWindowPos(pet_hwnd, preview_hwnd, 0, 0, 0, 0, flags);
            }
            relift_aux_topmost();
        }
        return;
    }
    if menu_above {
        // 托盘溢出展开瞬间任务栏重抬会盖住圆环层（fx）：桌宠仍让位，
        // 只把可见的圆环/飞袜层抬回任务栏之上。开始菜单/原生菜单不走此路。
        if tray_above {
            relift_pet_overlays();
        }
        return;
    }
    if obscured || behind_taskbar || (!has_topmost && guard && intersects) {
        raise_topmost_pair_ex(pet_hwnd, if behind_taskbar { 0 } else { 40 }, false);
    }
}

fn schedule_taskbar_recheck() {
    let now_ms = z_now_ms();
    let last = TASKBAR_RECHECK_LAST_MS.load(Ordering::Relaxed);
    if now_ms.saturating_sub(last) < 250 {
        return;
    }
    TASKBAR_RECHECK_LAST_MS.store(now_ms, Ordering::Relaxed);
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
            if !pin && !guard && !DRAG_OUT_ACTIVE.load(Ordering::Relaxed) {
                break;
            }
            for pet in live_pet_hwnds() {
                if pin {
                    ensure_pin_topmost(pet);
                } else {
                    ensure_above_taskbar(pet, guard);
                }
            }
        }
        TASKBAR_RECHECK_ACTIVE.store(false, Ordering::Release);
    });
}

/// 开启「全屏置顶」时：在避免抢夺系统右键菜单与输入法浮层的前提下，将桌宠保持在遮挡它的任务栏/全屏/普通窗口之上
pub fn ensure_pin_topmost(pet_hwnd: isize) {
    if shot_editing() {
        return;
    }
    // kaiwen 口径：全屏让位（LOWERTOP pin 开压全屏，此处保留让位）
    if yield_below_fullscreen(pet_hwnd) {
        return;
    }
    if pet_hwnd == 0 || unsafe { IsWindowVisible(pet_hwnd) } == 0 {
        return;
    }
    // 以下与 LOWERTOP/DeskBoy ensure_pin_topmost 同构：菜单在上让位、
    // 豁免类不算遮挡、被遮挡/丢 TOPMOST 才抬、被任务栏压住绝不先降层
    let ex_style = unsafe { GetWindowLongW(pet_hwnd, GWL_EXSTYLE) };
    let lost_topmost = (ex_style & WS_EX_TOPMOST) == 0;
    let pet_r = visual_rect(pet_hwnd);
    let mut obscured = false;
    let mut behind_taskbar = false;
    let mut menu_above = false;
    scan_above(pet_hwnd, 256, |cur| {
        if unsafe { IsWindowVisible(cur) } != 0 && !ours(cur) && !is_cloaked(cur) {
            let cls = class_of(cur);
            if is_native_menu_class(&cls) {
                menu_above = true;
                return false;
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
                    }
                }
            }
        }
        true
    });
    if menu_above {
        return;
    }
    if lost_topmost || obscured {
        let throttle = if lost_topmost || behind_taskbar { 0 } else { 120 };
        raise_topmost_pair_ex(pet_hwnd, throttle, lost_topmost);
    }
}

/// 切换全屏窗口或刚开启全屏置顶时，立即重申一次 TOPMOST（若已在 TOPMOST 层则不再先降层，防止被任务栏抢压）
pub fn force_pin_topmost(pet_hwnd: isize) {
    if shot_editing() {
        return;
    }
    if yield_below_fullscreen(pet_hwnd) {
        return;
    }
    if pet_hwnd == 0 || unsafe { IsWindowVisible(pet_hwnd) } == 0 {
        return;
    }
    let mut menu_above = false;
    scan_above(pet_hwnd, 32, |cur| {
        menu_above = unsafe { IsWindowVisible(cur) } != 0
            && !ours(cur)
            && is_native_menu_class(&class_of(cur));
        !menu_above
    });
    if menu_above {
        return;
    }
    let lost_topmost = (unsafe { GetWindowLongW(pet_hwnd, GWL_EXSTYLE) } & WS_EX_TOPMOST) == 0;
    raise_topmost_pair_ex(pet_hwnd, 0, lost_topmost);
}

fn raise_topmost_pair_ex(pet_hwnd: isize, throttle_ms: u64, reassert: bool) {
    if throttle_ms > 0 {
        let now_ms = z_now_ms();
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
        relift_pet_overlays();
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
        let now_ms = z_now_ms();
        let prev = Z_EVENT_LAST_MS.load(Ordering::Relaxed);
        if now_ms.saturating_sub(prev) < 16 {
            return;
        }
        Z_EVENT_LAST_MS.store(now_ms, Ordering::Relaxed);
    }
    for pet in live_pet_hwnds() {
        if pin {
            if event == EVENT_SYSTEM_FOREGROUND {
                force_pin_topmost(pet);
            } else {
                ensure_pin_topmost(pet);
            }
        } else {
            ensure_above_taskbar(pet, guard);
        }
    }
    // 前台切换/任务栏重排后 DWM 可能延迟重排 Z 序，事件当下抬升会被
    // 随后的重排压回去；16/40/70ms 复检补抬/补插预览下方
    if (pin || guard)
        && (event == EVENT_SYSTEM_FOREGROUND
            || ((event == EVENT_OBJECT_SHOW || event == EVENT_OBJECT_REORDER)
                && hwnd != 0
                && is_taskbar_or_preview_class(&class_of(hwnd))))
    {
        schedule_taskbar_recheck();
    }
}

/// stash23：主动重申所有桌宠层级（抽屉/菜单/预览关闭后调用）。
/// 事件钩子跳过本进程，前台在本应用窗口间切换时守护不会被触发，
/// 靠这里补一脚；置顶开走 pin 口径，关走普通口径，截图编辑期让位不变。
pub fn reassert_pet_layers() {
    if shot_editing() || !PET_VISIBLE.load(Ordering::Relaxed) {
        return;
    }
    let pin = PIN_TOPMOST.load(Ordering::Relaxed);
    let guard = TASKBAR_GUARD.load(Ordering::Relaxed);
    for pet in live_pet_hwnds() {
        if pin {
            ensure_pin_topmost(pet);
        } else {
            ensure_above_taskbar(pet, guard);
        }
    }
}

/// 通过 WinEventHook 实时监听前台切换、任务栏 Z-order 重排与缩略图弹出，毫秒级保住置顶
pub fn start_zorder_guard(pet_hwnd: isize) {
    // stash23 周期自愈：置顶开时每 700ms 复检一次，非全屏任何路径沉底都能自己
    // 抬回来（本进程菜单/抽屉/面板等事件钩子收不到的情形靠它兜底）。
    // 只读扫描上方窗口、无遮挡不发 SetWindowPos，游戏时开销可忽略。
    std::thread::spawn(|| loop {
        std::thread::sleep(std::time::Duration::from_millis(700));
        // stash31：pin 关也巡检自愈（被遮挡 700ms 内抬回），无遮挡零调用
        reassert_pet_layers();
    });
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
        // stash31 双击Ctrl：Ctrl 的 down/up 与「Ctrl 按住期间按了别的键」
        // 的 cancel（vk=0 标记）透传；其他按键内容不为 findme 记录
        let is_ctrl = matches!(kb.vk_code, 0x11 | 0xA2 | 0xA3);
        if key_hook_wanted() && FINDME_ENABLED.load(Ordering::SeqCst)
            && ((is_ctrl && (is_down || is_up))
                || (is_down && !is_ctrl && MOD_CTRL.load(Ordering::Relaxed)))
        {
            if let Some(tx) = KEY_TX.get() {
                let _ = tx.try_send(KeyEvent {
                    vk: if is_ctrl { kb.vk_code } else { 0 },
                    down: is_down,
                    scan: 0, flags: 0, shift: false, ctrl: true, alt: false, caps: false,
                });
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
                    down: true,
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

pub fn restore_foreground(prev: isize) {
    if prev == 0 {
        return;
    }
    unsafe {
        SetForegroundWindow(prev);
    }
}

/// 把目标窗口恢复为前台并验证（暂存点击直达粘贴 stash11）。
/// AttachThreadInput 绕过前台锁；目标已关/隐藏/最小化恢复失败返回 false，
/// 调用方只复制不粘贴。验证 GetForegroundWindow 确实切过去才算成功，
/// 避免 Ctrl+V 打进错误窗口。
pub fn focus_window(hwnd: isize) -> bool {
    if hwnd == 0 || unsafe { IsWindow(hwnd) } == 0 || ours(hwnd) {
        return false;
    }
    unsafe {
        if IsIconic(hwnd) != 0 {
            ShowWindow(hwnd, SW_RESTORE);
        }
        if IsWindowVisible(hwnd) == 0 {
            return false;
        }
        if GetForegroundWindow() == hwnd {
            return true;
        }
        let (fg_tid, target_tid, attached_fg) = attach_fg_thread(hwnd);
        let cur_tid = GetCurrentThreadId();
        let attached_cur = cur_tid != target_tid
            && AttachThreadInput(cur_tid, target_tid, 1) != 0;
        BringWindowToTop(hwnd);
        SetForegroundWindow(hwnd);
        if attached_cur {
            AttachThreadInput(cur_tid, target_tid, 0);
        }
        if attached_fg {
            AttachThreadInput(fg_tid, target_tid, 0);
        }
        GetForegroundWindow() == hwnd
    }
}

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct KeybdInput {
    w_vk: u16,
    w_scan: u16,
    dw_flags: u32,
    time: u32,
    dw_extra_info: usize,
}

#[repr(C)]
#[derive(Clone, Copy)]
struct Input {
    input_type: u32,
    ki: KeybdInput,
    // INPUT 联合体按 MOUSEINPUT 对齐补足（40 字节 x64）
    _pad: [u8; 8],
}

/// 模拟 Ctrl+V（stash11 点击直达粘贴）。SendInput 返回实际注入数，
/// 必须 4 个事件全注入才算成功；失败调用方提示只复制。
pub fn send_ctrl_v() -> bool {
    const INPUT_KEYBOARD: u32 = 1;
    const KEYEVENTF_KEYUP: u32 = 0x0002;
    const VK_CONTROL: u16 = 0x11;
    const VK_V: u16 = 0x56;
    let mk = |vk: u16, up: bool| Input {
        input_type: INPUT_KEYBOARD,
        ki: KeybdInput {
            w_vk: vk,
            w_scan: 0,
            dw_flags: if up { KEYEVENTF_KEYUP } else { 0 },
            time: 0,
            dw_extra_info: 0,
        },
        _pad: [0; 8],
    };
    let inputs = [
        mk(VK_CONTROL, false),
        mk(VK_V, false),
        mk(VK_V, true),
        mk(VK_CONTROL, true),
    ];
    let sent = unsafe {
        SendInput(
            inputs.len() as u32,
            inputs.as_ptr(),
            std::mem::size_of::<Input>() as i32,
        )
    };
    sent == inputs.len() as u32
}

/// Z 序诊断快照（开发者模式日志用，stash11）：一行可判读状态，
/// kaiwen 再遇不置顶时发 dazhuang.log 尾部即可定位哪条路径。
pub fn z_diag() -> String {
    let pets = live_pet_hwnds();
    let mut parts = vec![format!(
        "pin={} guard={} dragging={} drag_out={} visible={} fullscreen={} shot={}",
        PIN_TOPMOST.load(Ordering::Relaxed) as u8,
        TASKBAR_GUARD.load(Ordering::Relaxed) as u8,
        PET_DRAGGING.load(Ordering::Relaxed) as u8,
        DRAG_OUT_ACTIVE.load(Ordering::Relaxed) as u8,
        PET_VISIBLE.load(Ordering::Relaxed) as u8,
        foreground_info().map(|i| i.is_fullscreen).unwrap_or(false) as u8,
        SHOT_EDITING.load(Ordering::Relaxed) as u8,
    )];
    for pet in pets {
        let top = (unsafe { GetWindowLongW(pet, GWL_EXSTYLE) } & WS_EX_TOPMOST) != 0;
        let mut above: Vec<String> = Vec::new();
        if let Some(pr) = visual_rect(pet) {
            scan_above(pet, 64, |cur| {
                if unsafe { IsWindowVisible(cur) } != 0 && !is_cloaked(cur) {
                    if let Some(cr) = visual_rect(cur) {
                        if rects_intersect(&pr, &cr) {
                            let ct = (unsafe { GetWindowLongW(cur, GWL_EXSTYLE) }
                                & WS_EX_TOPMOST)
                                != 0;
                            above.push(format!(
                                "{}{}{}",
                                class_of(cur),
                                if ct { "[top]" } else { "" },
                                if ours(cur) { "[ours]" } else { "" }
                            ));
                        }
                    }
                }
                above.len() < 6
            });
        }
        parts.push(format!("pet topmost={} above=[{}]", top as u8, above.join(",")));
    }
    parts.join(" ")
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
            // stash31 双击Ctrl找我：vk=0 是组合 cancel 标记，Ctrl 只报阶段
            if ev.vk == 0 || matches!(ev.vk, 0x11 | 0xA2 | 0xA3) {
                if FINDME_ENABLED.load(Ordering::SeqCst) {
                    if let Some(pet) = app.get_webview_window("pet") {
                        let phase = if ev.vk == 0 { "cancel" } else if ev.down { "down" } else { "up" };
                        let _ = pet.emit("ctrl-tap", serde_json::json!({ "phase": phase }));
                    }
                }
                continue;
            }
            if !KEY_ENABLED.load(Ordering::SeqCst) {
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
fn register_clip_formats(names: &[&str]) -> Vec<u32> {
    names
        .iter()
        .filter_map(|name| {
            let w = wide(name);
            let id = unsafe { RegisterClipboardFormatW(w.as_ptr()) };
            if id != 0 { Some(id) } else { None }
        })
        .collect()
}

fn spreadsheet_clip_formats() -> &'static [u32] {
    static FMTS: OnceLock<Vec<u32>> = OnceLock::new();
    FMTS.get_or_init(|| register_clip_formats(&["Biff12", "Biff8", "XML Spreadsheet", "ET.Sheet"]))
}

/// 密码管理器等标记的敏感内容：带 ExcludeClipboardContentFromMonitorProcessing
/// 格式的内容不读、不入箱。
fn sensitive_clip_formats() -> &'static [u32] {
    static FMTS: OnceLock<Vec<u32>> = OnceLock::new();
    FMTS.get_or_init(|| register_clip_formats(&["ExcludeClipboardContentFromMonitorProcessing"]))
}

fn should_skip_clipboard_read() -> bool {
    unsafe {
        if IsClipboardFormatAvailable(CF_HDROP) != 0 {
            return true;
        }
        for &fmt in spreadsheet_clip_formats() {
            if IsClipboardFormatAvailable(fmt) != 0 {
                return true;
            }
        }
        for &fmt in sensitive_clip_formats() {
            if IsClipboardFormatAvailable(fmt) != 0 {
                return true;
            }
        }
        // 文字或图片任一存在才读（图片复制无 CF_UNICODETEXT，不能在这里挡掉）
        IsClipboardFormatAvailable(CF_UNICODETEXT) == 0
            && IsClipboardFormatAvailable(CF_DIB) == 0
            && IsClipboardFormatAvailable(CF_DIBV5) == 0
    }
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
                        let text = c.get_text().map(|t| t.trim().to_string()).unwrap_or_default();
                        if !text.is_empty() {
                            if text != last {
                                last = text.clone();
                                // 暂存入箱（配置单源 AppState，apply_switches 写）
                                let st = app.state::<crate::AppState>();
                                if st.stash_on.load(Ordering::Relaxed)
                                    && st.stash_text_on.load(Ordering::Relaxed)
                                {
                                    crate::stash_clipboard_text(
                                        &app,
                                        st.cfg_path(),
                                        &text,
                                        st.stash_text_max.load(Ordering::Relaxed),
                                        st.stash_image_max.load(Ordering::Relaxed),
                                    );
                                }
                                if text.chars().count() <= 500 && !crate::stash::is_suppressed(&text) {
                                    if let Some(pet) = app.get_webview_window("pet") {
                                        let _ = pet.emit("clip", serde_json::json!({ "text": text }));
                                    }
                                }
                            }
                        } else {
                            // 文字为空才看图片（Word 等图文混排不误存图片）
                            let st = app.state::<crate::AppState>();
                            if st.stash_on.load(Ordering::Relaxed)
                                && st.stash_image_on.load(Ordering::Relaxed)
                            {
                                if let Ok(img) = c.get_image() {
                                    crate::stash_clipboard_image(
                                        &app,
                                        st.cfg_path(),
                                        img.width as u32,
                                        img.height as u32,
                                        &img.bytes,
                                        st.stash_text_max.load(Ordering::Relaxed),
                                        st.stash_image_max.load(Ordering::Relaxed),
                                    );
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

// ==================== Windows 原生分层窗飞袜渲染（零 WebView2 进程） =============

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

// ---------- 圆环系统命令（白名单分发） ----------
// 只接受预设枚举 id 或单个 .exe/.com 路径，绝不经 shell、无参数拼接。
pub fn validate_custom_command_path(path: &str) -> Result<String, String> {
    let p = path.trim();
    if p.is_empty() || p.chars().count() > 1024 { return Err("自定义程序路径无效".into()); }
    if p.chars().any(|c| "&|;`$><^%\"'\r\n\0".contains(c)) {
        return Err("自定义程序路径含不允许的字符".into());
    }
    let lower = p.to_ascii_lowercase();
    if lower.starts_with("http:") || lower.starts_with("https:") || lower.starts_with("file:")
        || p.starts_with("\\\\") || p.starts_with("//") {
        return Err("只允许本地可执行文件".into());
    }
    if !(lower.ends_with(".exe") || lower.ends_with(".com")) {
        return Err("只允许 .exe / .com 程序（不支持脚本）".into());
    }
    if !std::path::Path::new(p).is_file() { return Err("找不到这个程序".into()); }
    Ok(p.to_string())
}

fn spawn_fixed(program: &str, args: &[&str]) -> Result<(), String> {
    std::process::Command::new(program).args(args).spawn()
        .map(|_| ()).map_err(|e| format!("执行失败：{e}"))
}

fn find_ssms() -> Option<String> {
    // 常见安装位置扫描（版本目录名不定），找不到再靠 PATH 的 ssms
    for base in [r"C:\Program Files (x86)\Microsoft SQL Server Management Studio",
                 r"C:\Program Files\Microsoft SQL Server Management Studio"] {
        if let Ok(rd) = std::fs::read_dir(base) {
            for e in rd.flatten() {
                let cand = e.path().join(r"Common7\IDE\Ssms.exe");
                if cand.is_file() { return Some(cand.to_string_lossy().into_owned()); }
            }
        }
        let direct = format!(r"{base}\Common7\IDE\Ssms.exe");
        if std::path::Path::new(&direct).is_file() { return Some(direct); }
    }
    None
}

pub fn ring_system_command(cmd: &str, path: &str) -> Result<(), String> {
    match cmd {
        "lock" => {
            if unsafe { LockWorkStation() } == 0 { Err("锁屏失败".into()) } else { Ok(()) }
        }
        "display_off" => {
            // WM_SYSCOMMAND(0x0112) + SC_MONITORPOWER(0xF170) + 2=关
            unsafe { SendMessageW(0xffff, 0x0112, 0xF170, 2) };
            Ok(())
        }
        "mute" => {
            const VK_VOLUME_MUTE: u8 = 0xAD;
            unsafe {
                keybd_event(VK_VOLUME_MUTE, 0, 0, 0);
                keybd_event(VK_VOLUME_MUTE, 0, 2, 0); // KEYEVENTF_KEYUP
            }
            Ok(())
        }
        "empty_recycle" => {
            // SHERB_NOCONFIRMATION|SHERB_NOPROGRESSUI|SHERB_NOSOUND = 0x7
            let hr = unsafe { SHEmptyRecycleBinW(0, std::ptr::null(), 0x7) };
            if hr < 0 { Err("清空回收站失败".into()) } else { Ok(()) }
        }
        "ssms" => match find_ssms() {
            Some(p) => spawn_fixed(&p, &[]),
            None => spawn_fixed("ssms", &[]).map_err(|_| "没找到 SSMS，请确认已安装".to_string()),
        },
        "event_viewer" => spawn_fixed("mmc.exe", &["eventvwr.msc"]),
        "custom" => {
            let p = validate_custom_command_path(path)?;
            spawn_fixed(&p, &[])
        }
        _ => Err("未知系统命令".into()),
    }
}

// ---------- 悬停系统信息采样（仅窗口显示期间被调用，无常驻轮询） ----------
#[repr(C)]
#[derive(Default, Clone, Copy)]
struct FileTime { lo: u32, hi: u32 }
impl FileTime { fn v(&self) -> u64 { ((self.hi as u64) << 32) | self.lo as u64 } }
#[repr(C)]
#[derive(Default)]
struct MemoryStatusEx {
    length: u32, memory_load: u32, total_phys: u64, avail_phys: u64,
    total_page_file: u64, avail_page_file: u64, total_virtual: u64,
    avail_virtual: u64, avail_extended_virtual: u64,
}
#[repr(C)]
#[derive(Default)]
struct SystemPowerStatus {
    ac_line_status: u8, battery_flag: u8, battery_life_percent: u8,
    system_status_flag: u8, battery_life_time: u32, battery_full_life_time: u32,
}
#[link(name = "kernel32")]
extern "system" {
    fn GetSystemTimes(idle: *mut FileTime, kernel: *mut FileTime, user: *mut FileTime) -> i32;
    fn GlobalMemoryStatusEx(buf: *mut MemoryStatusEx) -> i32;
    fn GetLogicalDrives() -> u32;
    fn GetDriveTypeW(root: *const u16) -> u32;
    fn GetDiskFreeSpaceExW(dir: *const u16, free_avail: *mut u64, total: *mut u64, total_free: *mut u64) -> i32;
    fn GetTickCount64() -> u64;
    fn GetSystemPowerStatus(status: *mut SystemPowerStatus) -> i32;
}
#[link(name = "iphlpapi")]
extern "system" {
    fn GetIfTable2(table: *mut *mut MibIfTable2) -> u32;
    fn FreeMibTable(memory: *mut std::ffi::c_void);
}

// MIB_IF_ROW2（netioapi.h）：64 位累计字节计数器。stash20 前用旧
// GetIfTable/MIB_IFROW 且误把 dwOperStatus==1 当 connected——那套枚举里
// 1=Unreachable、4=Connected、5=Operational（LAN 默认），真实网卡被全过滤、
// 汇总恒 0，发送/接收永远显示 0。ROW2 的 OperStatus 是另一套
// IF_OPER_STATUS（1=Up），且 flags 能区分硬件/虚拟/过滤接口。
#[repr(C)]
#[derive(Clone, Copy)]
struct MibGuid { d1: u32, d2: u16, d3: u16, d4: [u8; 8] }
#[repr(C)]
#[allow(dead_code)]
struct MibIfRow2 {
    interface_luid: u64,
    interface_index: u32,
    interface_guid: MibGuid,
    alias: [u16; 257],       // IF_MAX_STRING_SIZE + 1
    description: [u16; 257],
    physical_address_length: u32,
    physical_address: [u8; 32], // IF_MAX_PHYS_ADDRESS_LENGTH
    permanent_physical_address: [u8; 32],
    mtu: u32,
    if_type: u32,
    tunnel_type: i32,
    media_type: i32,
    physical_medium_type: i32,
    access_type: i32,
    direction_type: i32,
    // InterfaceAndOperStatusFlags 位域（BOOLEAN 各 1 位，低位起）：
    // bit0 HardwareInterface, bit1 FilterInterface, bit2 ConnectorPresent,
    // bit3 NotAuthenticated, bit4 NotMediaConnected, bit5 Paused,
    // bit6 LowPower, bit7 EndPointInterface
    flags: u8,
    oper_status: i32, // IF_OPER_STATUS: 1=Up, 2=Down, ...
    admin_status: i32,
    media_connect_state: i32,
    network_guid: MibGuid,
    connection_type: i32,
    transmit_link_speed: u64,
    receive_link_speed: u64,
    in_octets: u64,
    in_ucast_pkts: u64,
    in_nucast_pkts: u64,
    in_discards: u64,
    in_errors: u64,
    in_unknown_protos: u64,
    in_ucast_octets: u64,
    in_multicast_octets: u64,
    in_broadcast_octets: u64,
    out_octets: u64,
    out_ucast_pkts: u64,
    out_nucast_pkts: u64,
    out_discards: u64,
    out_errors: u64,
    out_ucast_octets: u64,
    out_multicast_octets: u64,
    out_broadcast_octets: u64,
    out_qlen: u64,
}
#[repr(C)]
struct MibIfTable2 { num_entries: u32, table: [MibIfRow2; 1] }
// 布局守卫：与 Windows SDK 的 sizeof/offsetof 对齐，字段增删错位时编译期即爆
const _: () = assert!(std::mem::size_of::<MibIfRow2>() == 1352);
const _: () = assert!(std::mem::offset_of!(MibIfRow2, if_type) == 1128);
const _: () = assert!(std::mem::offset_of!(MibIfRow2, flags) == 1152);
const _: () = assert!(std::mem::offset_of!(MibIfRow2, oper_status) == 1156);
const _: () = assert!(std::mem::offset_of!(MibIfRow2, in_octets) == 1208);
const _: () = assert!(std::mem::offset_of!(MibIfRow2, out_octets) == 1280);
const _: () = assert!(std::mem::offset_of!(MibIfTable2, table) == 8);

/// 网卡口径（与 hover_info.js isCountedInterface 同规则）：汇总所有活动
/// 物理网卡——OperStatus=Up、非回环(type=24)、硬件接口且非过滤接口；
/// 虚拟/隧道（Clash TUN、VPN、WSL、Hyper-V 虚拟交换机）不计，避免与
/// 物理网卡重复计数。fallback 仅在无任何硬件网卡合格时放宽到活动非回环
/// 非过滤接口，避免个别虚拟化环境再次恒 0。
fn counted_interface(r: &MibIfRow2, fallback: bool) -> bool {
    if r.oper_status != 1 || r.if_type == 24 { return false; }
    let hardware = r.flags & 0b0000_0001 != 0;
    let filter = r.flags & 0b0000_0010 != 0;
    if filter { return false; }
    hardware || fallback
}

fn net_octets() -> Option<(u64, u64)> {
    unsafe {
        let mut table: *mut MibIfTable2 = std::ptr::null_mut();
        if GetIfTable2(&mut table) != 0 || table.is_null() { return None; }
        let n = (*table).num_entries as usize;
        let (mut inn, mut out, mut counted) = (0u64, 0u64, 0usize);
        if n <= 4096 {
            let rows = std::slice::from_raw_parts((*table).table.as_ptr(), n);
            for fallback in [false, true] {
                for r in rows {
                    if counted_interface(r, fallback) {
                        inn = inn.saturating_add(r.in_octets);
                        out = out.saturating_add(r.out_octets);
                        counted += 1;
                    }
                }
                if counted > 0 { break; }
            }
        }
        FreeMibTable(table as *mut std::ffi::c_void);
        // 无合格网卡返回 None（前端无速率），不返回 (0,0) 冒充无流量
        if counted == 0 { None } else { Some((inn, out)) }
    }
}

struct SysinfoPrev {
    cpu: Option<(u64, u64)>, // (idle, total)
    net: Option<(u64, u64, std::time::Instant)>, // (in, out, at)
}
static SYSINFO_PREV: std::sync::Mutex<Option<SysinfoPrev>> = std::sync::Mutex::new(None);

pub fn sysinfo_sample() -> serde_json::Value {
    let now = std::time::Instant::now();
    // CPU：GetSystemTimes 两次差分（首次无基准返回 null，前端显示 --）
    let (mut idle, mut kernel, mut user) = (FileTime::default(), FileTime::default(), FileTime::default());
    let cpu_ok = unsafe { GetSystemTimes(&mut idle, &mut kernel, &mut user) } != 0;
    let (idle_v, total_v) = (idle.v(), kernel.v() + user.v());
    let net = net_octets();
    let (mut cpu_pct, mut net_down, mut net_up) = (None, None, None);
    if let Ok(mut prev) = SYSINFO_PREV.lock() {
        let old = prev.take();
        let mut next = SysinfoPrev {
            cpu: if cpu_ok { Some((idle_v, total_v)) } else { None },
            net: net.map(|(i, o)| (i, o, now)),
        };
        if let Some(p) = old {
            if let (Some((p_idle, p_total)), true) = (p.cpu, cpu_ok) {
                if total_v > p_total && idle_v >= p_idle {
                    let busy = 1.0 - (idle_v - p_idle) as f64 / (total_v - p_total) as f64;
                    cpu_pct = Some((busy * 100.0).clamp(0.0, 100.0));
                }
            }
            if !cpu_ok { next.cpu = p.cpu; } // 采样失败保留基线，不写 0 造尖峰
            match (p.net, net) {
                (Some((p_in, p_out, p_at)), Some((net_in, net_out))) => {
                    let dt = now.duration_since(p_at).as_secs_f64();
                    // dt>5：窗口关闭/休眠后基线过期，本帧只重建基线（前端显示
                    // 计算中），不拿长间隔摊薄；计数器回退（网卡重置）同理无速率
                    if dt > 0.2 && dt <= 5.0 {
                        if net_in >= p_in { net_down = Some((net_in - p_in) as f64 / dt); }
                        if net_out >= p_out { net_up = Some((net_out - p_out) as f64 / dt); }
                    }
                }
                (Some(old_net), None) => { next.net = Some(old_net); }
                _ => {}
            }
        }
        *prev = Some(next);
    }
    // 内存
    let mut mem = MemoryStatusEx { length: std::mem::size_of::<MemoryStatusEx>() as u32, ..Default::default() };
    let mem_ok = unsafe { GlobalMemoryStatusEx(&mut mem) } != 0 && mem.total_phys > 0;
    // 硬盘：固定盘（DRIVE_FIXED=3）
    let mut disks = Vec::new();
    let drives = unsafe { GetLogicalDrives() };
    for i in 0..26u32 {
        if drives & (1 << i) == 0 { continue; }
        let letter = (b'A' + i as u8) as char;
        let root: Vec<u16> = format!("{letter}:\\").encode_utf16().chain([0]).collect();
        if unsafe { GetDriveTypeW(root.as_ptr()) } != 3 { continue; }
        let (mut free_avail, mut total, mut total_free) = (0u64, 0u64, 0u64);
        if unsafe { GetDiskFreeSpaceExW(root.as_ptr(), &mut free_avail, &mut total, &mut total_free) } != 0 && total > 0 {
            disks.push(serde_json::json!({ "name": format!("{letter}:"), "free": free_avail, "total": total }));
        }
    }
    // 电池：present/ac/charging 分开报（接通电源 != 充电中，满电接通未充电）
    let pwr = power_state();
    let battery_pct = pwr.get("pct").cloned().unwrap_or(serde_json::Value::Null);
    serde_json::json!({
        "cpu_pct": cpu_pct,
        "mem_pct": if mem_ok { Some(mem.memory_load as f64) } else { None },
        "mem_used": if mem_ok { Some(mem.total_phys - mem.avail_phys) } else { None },
        "mem_total": if mem_ok { Some(mem.total_phys) } else { None },
        "net_down": net_down, "net_up": net_up,
        "disks": disks,
        "uptime_secs": unsafe { GetTickCount64() } / 1000,
        "battery_pct": battery_pct,
        "battery_present": pwr.get("present").cloned().unwrap_or(serde_json::json!(false)),
        "battery_ac": pwr.get("ac").cloned().unwrap_or(serde_json::json!(false)),
        "battery_charging": pwr.get("charging").cloned().unwrap_or(serde_json::json!(false)),
    })
}

/// 电源状态（stash8）：present=有电池，ac=接通电源，charging=正在充电
/// （battery_flag bit3），pct=电量%。台式机 present=false、ac=true，不报错。
pub fn power_state() -> serde_json::Value {
    let mut pwr = SystemPowerStatus::default();
    if unsafe { GetSystemPowerStatus(&mut pwr) } == 0 {
        return serde_json::json!({ "present": false, "ac": false, "charging": false, "pct": null });
    }
    let present = pwr.battery_flag != 128;
    serde_json::json!({
        "present": present,
        "ac": pwr.ac_line_status == 1,
        "charging": present && (pwr.battery_flag & 8) != 0,
        "pct": if present && pwr.battery_life_percent != 255 {
            serde_json::json!(pwr.battery_life_percent as f64)
        } else { serde_json::Value::Null },
    })
}

// ---------- 暂存拖出（stash9）：OLE DoDragDrop + CF_HDROP 真实文件列表 ----------
// 手写 COM vtable（IDataObject 只供 CF_HDROP、IDropSource 标准三态），不引新依赖。
// 必须在鼠标左键仍按下时调用；DoDragDrop 自带消息泵，阻塞到放下/取消。
mod drag_out {
    use std::ffi::c_void;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU32, Ordering};

    #[repr(C)]
    #[derive(Clone, Copy, PartialEq, Eq)]
    struct Guid { d1: u32, d2: u16, d3: u16, d4: [u8; 8] }
    const IID_IUNKNOWN: Guid = Guid { d1: 0, d2: 0, d3: 0, d4: [0xC0, 0, 0, 0, 0, 0, 0, 0x46] };
    const IID_IDATAOBJECT: Guid = Guid { d1: 0x0000_010e, d2: 0, d3: 0, d4: [0xC0, 0, 0, 0, 0, 0, 0, 0x46] };
    const IID_IDROPSOURCE: Guid = Guid { d1: 0x0000_0121, d2: 0, d3: 0, d4: [0xC0, 0, 0, 0, 0, 0, 0, 0x46] };
    const S_OK: i32 = 0;
    const E_NOINTERFACE: i32 = 0x8000_4002u32 as i32;
    const E_NOTIMPL: i32 = 0x8000_4001u32 as i32;
    const DV_E_FORMATETC: i32 = 0x8004_0064u32 as i32;
    const DRAGDROP_S_DROP: i32 = 0x0004_0100;
    const DRAGDROP_S_CANCEL: i32 = 0x0004_0101;
    const CF_HDROP: u16 = 15;
    const TYMED_HGLOBAL: u32 = 1;
    const DVASPECT_CONTENT: u32 = 1;
    const DROPEFFECT_COPY: u32 = 1;
    const MK_LBUTTON: u32 = 0x0001;

    #[repr(C)]
    struct FormatEtc { cf_format: u16, ptd: *mut c_void, dw_aspect: u32, lindex: i32, tymed: u32 }
    #[repr(C)]
    struct StgMedium { tymed: u32, h_global: isize, p_unk_for_release: *mut c_void }
    #[repr(C)]
    struct DropFiles { p_files: u32, pt_x: i32, pt_y: i32, f_nc: i32, f_wide: i32 }

    type QueryInterfaceFn = unsafe extern "system" fn(*mut c_void, *const Guid, *mut *mut c_void) -> i32;
    type RefFn = unsafe extern "system" fn(*mut c_void) -> u32;

    #[repr(C)]
    struct DataObjectVtbl {
        query_interface: QueryInterfaceFn,
        add_ref: RefFn,
        release: RefFn,
        get_data: unsafe extern "system" fn(*mut c_void, *const FormatEtc, *mut StgMedium) -> i32,
        get_data_here: unsafe extern "system" fn(*mut c_void, *const FormatEtc, *mut StgMedium) -> i32,
        query_get_data: unsafe extern "system" fn(*mut c_void, *const FormatEtc) -> i32,
        get_canonical: unsafe extern "system" fn(*mut c_void, *const FormatEtc, *mut FormatEtc) -> i32,
        set_data: unsafe extern "system" fn(*mut c_void, *const FormatEtc, *const StgMedium, i32) -> i32,
        enum_format_etc: unsafe extern "system" fn(*mut c_void, u32, *mut *mut c_void) -> i32,
        d_advise: unsafe extern "system" fn(*mut c_void, *const FormatEtc, u32, *mut c_void, *mut u32) -> i32,
        d_unadvise: unsafe extern "system" fn(*mut c_void, u32) -> i32,
        enum_d_advise: unsafe extern "system" fn(*mut c_void, *mut *mut c_void) -> i32,
    }
    #[repr(C)]
    struct DataObject {
        vtbl: *const DataObjectVtbl,
        refs: AtomicU32,
        paths: Vec<Vec<u16>>, // 每条绝对路径 UTF-16（不含结尾 0）
    }
    #[repr(C)]
    struct DropSourceVtbl {
        query_interface: QueryInterfaceFn,
        add_ref: RefFn,
        release: RefFn,
        query_continue_drag: unsafe extern "system" fn(*mut c_void, i32, u32) -> i32,
        give_feedback: unsafe extern "system" fn(*mut c_void, u32) -> i32,
    }
    #[repr(C)]
    struct DropSource { vtbl: *const DropSourceVtbl, refs: AtomicU32 }

    extern "system" {
        fn OleInitialize(pv: *mut c_void) -> i32;
        fn OleUninitialize();
        fn DoDragDrop(data: *mut c_void, src: *mut c_void, ok_effects: u32, effect: *mut u32) -> i32;
        fn GlobalAlloc(flags: u32, bytes: usize) -> isize;
        fn GlobalLock(h: isize) -> *mut c_void;
        fn GlobalUnlock(h: isize) -> i32;
        fn GlobalFree(h: isize) -> isize;
    }
    const GMEM_MOVEABLE: u32 = 0x0002;
    const GMEM_ZEROINIT: u32 = 0x0040;

    unsafe fn qi<T>(this: *mut c_void, iid: *const Guid, out: *mut *mut c_void, own: Guid) -> i32 {
        if out.is_null() || iid.is_null() { return E_NOINTERFACE; }
        if *iid == IID_IUNKNOWN || *iid == own {
            // AddRef：refs 在 vtbl 指针之后（两结构体同布局）
            let refs = &*((this as *const u8).add(std::mem::size_of::<usize>()) as *const AtomicU32);
            refs.fetch_add(1, Ordering::SeqCst);
            *out = this;
            let _ = std::marker::PhantomData::<T>;
            S_OK
        } else {
            *out = std::ptr::null_mut();
            E_NOINTERFACE
        }
    }
    unsafe extern "system" fn add_ref(this: *mut c_void) -> u32 {
        let refs = &*((this as *const u8).add(std::mem::size_of::<usize>()) as *const AtomicU32);
        refs.fetch_add(1, Ordering::SeqCst) + 1
    }
    unsafe extern "system" fn release_data(this: *mut c_void) -> u32 {
        let obj = this as *mut DataObject;
        let n = (*obj).refs.fetch_sub(1, Ordering::SeqCst) - 1;
        if n == 0 { drop(Box::from_raw(obj)); }
        n
    }
    unsafe extern "system" fn release_src(this: *mut c_void) -> u32 {
        let obj = this as *mut DropSource;
        let n = (*obj).refs.fetch_sub(1, Ordering::SeqCst) - 1;
        if n == 0 { drop(Box::from_raw(obj)); }
        n
    }
    unsafe extern "system" fn data_qi(this: *mut c_void, iid: *const Guid, out: *mut *mut c_void) -> i32 {
        qi::<DataObject>(this, iid, out, IID_IDATAOBJECT)
    }
    unsafe extern "system" fn src_qi(this: *mut c_void, iid: *const Guid, out: *mut *mut c_void) -> i32 {
        qi::<DropSource>(this, iid, out, IID_IDROPSOURCE)
    }
    unsafe fn is_hdrop(fmt: *const FormatEtc) -> bool {
        !fmt.is_null() && (*fmt).cf_format == CF_HDROP
            && ((*fmt).dw_aspect == DVASPECT_CONTENT || (*fmt).dw_aspect == 0)
            && ((*fmt).tymed & TYMED_HGLOBAL) != 0
    }
    unsafe extern "system" fn get_data(this: *mut c_void, fmt: *const FormatEtc, medium: *mut StgMedium) -> i32 {
        if medium.is_null() || !is_hdrop(fmt) { return DV_E_FORMATETC; }
        let obj = &*(this as *const DataObject);
        // DROPFILES 头 + 路径双 0 结尾 UTF-16 串
        let mut total = std::mem::size_of::<DropFiles>() + 2; // 末尾空串的 0
        for p in &obj.paths { total += (p.len() + 1) * 2; }
        let h = GlobalAlloc(GMEM_MOVEABLE | GMEM_ZEROINIT, total);
        if h == 0 { return 0x8007_000Eu32 as i32; } // E_OUTOFMEMORY
        let ptr = GlobalLock(h) as *mut u8;
        if ptr.is_null() { GlobalFree(h); return 0x8007_000Eu32 as i32; }
        let head = ptr as *mut DropFiles;
        (*head).p_files = std::mem::size_of::<DropFiles>() as u32;
        (*head).f_wide = 1;
        let mut dst = ptr.add(std::mem::size_of::<DropFiles>()) as *mut u16;
        for p in &obj.paths {
            std::ptr::copy_nonoverlapping(p.as_ptr(), dst, p.len());
            dst = dst.add(p.len());
            *dst = 0;
            dst = dst.add(1);
        }
        *dst = 0;
        GlobalUnlock(h);
        *medium = StgMedium { tymed: TYMED_HGLOBAL, h_global: h, p_unk_for_release: std::ptr::null_mut() };
        S_OK
    }
    unsafe extern "system" fn query_get_data(_this: *mut c_void, fmt: *const FormatEtc) -> i32 {
        if is_hdrop(fmt) { S_OK } else { DV_E_FORMATETC }
    }
    unsafe extern "system" fn not_impl3(_a: *mut c_void, _b: *const FormatEtc, _c: *mut StgMedium) -> i32 { E_NOTIMPL }
    unsafe extern "system" fn canonical(_a: *mut c_void, _b: *const FormatEtc, out: *mut FormatEtc) -> i32 {
        if !out.is_null() { (*out).ptd = std::ptr::null_mut(); }
        E_NOTIMPL
    }
    unsafe extern "system" fn set_data(_a: *mut c_void, _b: *const FormatEtc, _c: *const StgMedium, _d: i32) -> i32 { E_NOTIMPL }
    unsafe extern "system" fn enum_fmt(_a: *mut c_void, _dir: u32, out: *mut *mut c_void) -> i32 {
        if !out.is_null() { *out = std::ptr::null_mut(); }
        E_NOTIMPL
    }
    unsafe extern "system" fn d_advise(_a: *mut c_void, _b: *const FormatEtc, _c: u32, _d: *mut c_void, _e: *mut u32) -> i32 { E_NOTIMPL }
    unsafe extern "system" fn d_unadvise(_a: *mut c_void, _b: u32) -> i32 { E_NOTIMPL }
    unsafe extern "system" fn enum_advise(_a: *mut c_void, out: *mut *mut c_void) -> i32 {
        if !out.is_null() { *out = std::ptr::null_mut(); }
        E_NOTIMPL
    }
    unsafe extern "system" fn query_continue(_a: *mut c_void, escape: i32, keys: u32) -> i32 {
        if escape != 0 { return DRAGDROP_S_CANCEL; }
        if keys & MK_LBUTTON == 0 { return DRAGDROP_S_DROP; }
        S_OK
    }
    unsafe extern "system" fn give_feedback(_a: *mut c_void, _effect: u32) -> i32 {
        0x0004_0102 // DRAGDROP_S_USEDEFAULTCURSORS
    }

    static DATA_VTBL: DataObjectVtbl = DataObjectVtbl {
        query_interface: data_qi, add_ref, release: release_data,
        get_data, get_data_here: not_impl3, query_get_data,
        get_canonical: canonical, set_data, enum_format_etc: enum_fmt,
        d_advise, d_unadvise, enum_d_advise: enum_advise,
    };
    static SRC_VTBL: DropSourceVtbl = DropSourceVtbl {
        query_interface: src_qi, add_ref, release: release_src,
        query_continue_drag: query_continue, give_feedback,
    };

    /// 同步执行一次文件拖放；返回 Ok(true)=已放下，Ok(false)=取消/未放下。
    pub fn drag_out_files(paths: &[PathBuf]) -> Result<bool, String> {
        if paths.is_empty() { return Err("没有可拖出的文件".into()); }
        let wide: Vec<Vec<u16>> = paths.iter()
            .map(|p| p.to_string_lossy().encode_utf16().collect()).collect();
        unsafe {
            let hr = OleInitialize(std::ptr::null_mut());
            // S_OK(0)/S_FALSE(1) 都算已初始化；负数失败
            if hr < 0 { return Err(format!("OLE 初始化失败 {hr:#x}")); }
            let data = Box::into_raw(Box::new(DataObject {
                vtbl: &DATA_VTBL, refs: AtomicU32::new(1), paths: wide,
            })) as *mut c_void;
            let src = Box::into_raw(Box::new(DropSource {
                vtbl: &SRC_VTBL, refs: AtomicU32::new(1),
            })) as *mut c_void;
            let mut effect: u32 = 0;
            let hr = DoDragDrop(data, src, DROPEFFECT_COPY, &mut effect);
            release_data(data);
            release_src(src);
            OleUninitialize();
            if hr == DRAGDROP_S_DROP { Ok(true) }
            else if hr == DRAGDROP_S_CANCEL || hr >= 0 { Ok(false) }
            else { Err(format!("拖放失败 {hr:#x}")) }
        }
    }
}

pub fn drag_out_files(paths: &[PathBuf]) -> Result<bool, String> {
    drag_out::drag_out_files(paths)
}

// ---------- 暂存拖入（stash14）：Rust 原生 IDropTarget 接 CF_HDROP ----------
// 此前拖入全靠 Tauri/WebView2 的 tauri://drag-drop 事件：像素穿透切换
// WS_EX_TRANSPARENT 的时机与 OLE 目标命中竞态，提示能出（像素轮询通）
// 但落点事件三版都没到 JS。现直接在桌宠父窗+全部子窗（WebView2 子窗
// 盖满窗口，目标必须注册在它身上）RegisterDragDrop，Drop 时解析
// CF_HDROP 文件清单回调上层入箱，不依赖 WebView 事件。
// 代价：桌宠窗的 HTML5 拖放被原生目标接管（该窗本就只用文件拖入）。
mod drop_in {
    use std::ffi::c_void;
    use std::sync::atomic::{AtomicU32, Ordering};
    use std::sync::Mutex;

    #[repr(C)]
    #[derive(Clone, Copy, PartialEq, Eq)]
    struct Guid { d1: u32, d2: u16, d3: u16, d4: [u8; 8] }
    const IID_IUNKNOWN: Guid = Guid { d1: 0, d2: 0, d3: 0, d4: [0xC0, 0, 0, 0, 0, 0, 0, 0x46] };
    const IID_IDROPTARGET: Guid = Guid { d1: 0x0000_0122, d2: 0, d3: 0, d4: [0xC0, 0, 0, 0, 0, 0, 0, 0x46] };
    const S_OK: i32 = 0;
    const E_NOINTERFACE: i32 = 0x8000_4002u32 as i32;
    const CF_HDROP: u16 = 15;
    const TYMED_HGLOBAL: u32 = 1;
    const DVASPECT_CONTENT: u32 = 1;
    const DROPEFFECT_NONE: u32 = 0;
    const DROPEFFECT_COPY: u32 = 1;

    #[repr(C)]
    struct FormatEtc { cf_format: u16, ptd: *mut c_void, dw_aspect: u32, lindex: i32, tymed: u32 }
    #[repr(C)]
    struct StgMedium { tymed: u32, h_global: isize, p_unk_for_release: *mut c_void }
    #[repr(C)]
    #[derive(Clone, Copy)]
    struct PointL { x: i32, y: i32 }

    pub type DropCallback = fn(&str, &str, &[String]);
    static CALLBACK: Mutex<Option<DropCallback>> = Mutex::new(None);
    /// 已注册目标对象指针（进程级保活，窗口销毁不回收——数量有界：每只桌宠几个）
    static TARGETS: Mutex<Vec<usize>> = Mutex::new(Vec::new());

    pub fn set_callback(cb: DropCallback) {
        if let Ok(mut g) = CALLBACK.lock() { *g = Some(cb); }
    }
    fn fire(phase: &str, label: &str, paths: &[String]) {
        let cb = CALLBACK.lock().ok().and_then(|g| *g);
        if let Some(cb) = cb { cb(phase, label, paths); }
    }

    type QueryInterfaceFn = unsafe extern "system" fn(*mut c_void, *const Guid, *mut *mut c_void) -> i32;
    type RefFn = unsafe extern "system" fn(*mut c_void) -> u32;
    #[repr(C)]
    struct DropTargetVtbl {
        query_interface: QueryInterfaceFn,
        add_ref: RefFn,
        release: RefFn,
        drag_enter: unsafe extern "system" fn(*mut c_void, *mut c_void, u32, PointL, *mut u32) -> i32,
        drag_over: unsafe extern "system" fn(*mut c_void, u32, PointL, *mut u32) -> i32,
        drag_leave: unsafe extern "system" fn(*mut c_void) -> i32,
        drop: unsafe extern "system" fn(*mut c_void, *mut c_void, u32, PointL, *mut u32) -> i32,
    }
    #[repr(C)]
    struct DropTarget {
        vtbl: *const DropTargetVtbl,
        refs: AtomicU32,
        label: String,
        has_hdrop: std::sync::atomic::AtomicBool,
    }

    extern "system" {
        fn OleInitialize(pv: *mut c_void) -> i32;
        fn RegisterDragDrop(hwnd: isize, target: *mut c_void) -> i32;
        fn RevokeDragDrop(hwnd: isize) -> i32;
        fn EnumChildWindows(parent: isize, cb: extern "system" fn(isize, isize) -> i32, lparam: isize) -> i32;
        fn DragQueryFileW(hdrop: isize, index: u32, buf: *mut u16, cch: u32) -> u32;
        fn ReleaseStgMedium(medium: *mut StgMedium);
    }

    unsafe extern "system" fn qi(this: *mut c_void, iid: *const Guid, out: *mut *mut c_void) -> i32 {
        if out.is_null() || iid.is_null() { return E_NOINTERFACE; }
        if *iid == IID_IUNKNOWN || *iid == IID_IDROPTARGET {
            let obj = &*(this as *const DropTarget);
            obj.refs.fetch_add(1, Ordering::SeqCst);
            *out = this;
            S_OK
        } else {
            *out = std::ptr::null_mut();
            E_NOINTERFACE
        }
    }
    unsafe extern "system" fn add_ref(this: *mut c_void) -> u32 {
        let obj = &*(this as *const DropTarget);
        obj.refs.fetch_add(1, Ordering::SeqCst) + 1
    }
    unsafe extern "system" fn release(this: *mut c_void) -> u32 {
        // 对象进程级保活（TARGETS 持有），Release 只减计数不释放，
        // 避免窗口销毁后 OLE 仍回调悬空指针
        let obj = &*(this as *const DropTarget);
        obj.refs.fetch_sub(1, Ordering::SeqCst).saturating_sub(1)
    }

    /// IDataObject::QueryGetData(CF_HDROP) —— vtbl 第 5 槽（0 起）
    unsafe fn data_has_hdrop(data: *mut c_void) -> bool {
        if data.is_null() { return false; }
        let vtbl = *(data as *const *const usize);
        let query_get_data: unsafe extern "system" fn(*mut c_void, *const FormatEtc) -> i32 =
            std::mem::transmute(*vtbl.add(5));
        let fmt = FormatEtc {
            cf_format: CF_HDROP, ptd: std::ptr::null_mut(),
            dw_aspect: DVASPECT_CONTENT, lindex: -1, tymed: TYMED_HGLOBAL,
        };
        query_get_data(data, &fmt) == S_OK
    }
    /// IDataObject::GetData(CF_HDROP) 解析文件清单 —— vtbl 第 3 槽
    unsafe fn data_paths(data: *mut c_void) -> Vec<String> {
        let mut out = Vec::new();
        if data.is_null() { return out; }
        let vtbl = *(data as *const *const usize);
        let get_data: unsafe extern "system" fn(*mut c_void, *const FormatEtc, *mut StgMedium) -> i32 =
            std::mem::transmute(*vtbl.add(3));
        let fmt = FormatEtc {
            cf_format: CF_HDROP, ptd: std::ptr::null_mut(),
            dw_aspect: DVASPECT_CONTENT, lindex: -1, tymed: TYMED_HGLOBAL,
        };
        let mut medium = StgMedium { tymed: 0, h_global: 0, p_unk_for_release: std::ptr::null_mut() };
        if get_data(data, &fmt, &mut medium) != S_OK || medium.h_global == 0 {
            return out;
        }
        let count = DragQueryFileW(medium.h_global, 0xFFFF_FFFF, std::ptr::null_mut(), 0);
        for i in 0..count {
            let len = DragQueryFileW(medium.h_global, i, std::ptr::null_mut(), 0);
            if len == 0 { continue; }
            let mut buf = vec![0u16; (len + 1) as usize];
            let got = DragQueryFileW(medium.h_global, i, buf.as_mut_ptr(), len + 1);
            if got > 0 {
                out.push(String::from_utf16_lossy(&buf[..got as usize]));
            }
        }
        ReleaseStgMedium(&mut medium);
        out
    }

    unsafe extern "system" fn drag_enter(this: *mut c_void, data: *mut c_void, _keys: u32, _pt: PointL, effect: *mut u32) -> i32 {
        let obj = &*(this as *const DropTarget);
        let has = data_has_hdrop(data);
        obj.has_hdrop.store(has, Ordering::SeqCst);
        if !effect.is_null() {
            *effect = if has { DROPEFFECT_COPY } else { DROPEFFECT_NONE };
        }
        fire(if has { "enter" } else { "enter-no-hdrop" }, &obj.label, &[]);
        S_OK
    }
    unsafe extern "system" fn drag_over(this: *mut c_void, _keys: u32, _pt: PointL, effect: *mut u32) -> i32 {
        let obj = &*(this as *const DropTarget);
        if !effect.is_null() {
            *effect = if obj.has_hdrop.load(Ordering::SeqCst) { DROPEFFECT_COPY } else { DROPEFFECT_NONE };
        }
        S_OK
    }
    unsafe extern "system" fn drag_leave(this: *mut c_void) -> i32 {
        let obj = &*(this as *const DropTarget);
        obj.has_hdrop.store(false, Ordering::SeqCst);
        fire("leave", &obj.label, &[]);
        S_OK
    }
    unsafe extern "system" fn drop_cb(this: *mut c_void, data: *mut c_void, _keys: u32, _pt: PointL, effect: *mut u32) -> i32 {
        let obj = &*(this as *const DropTarget);
        let paths = data_paths(data);
        obj.has_hdrop.store(false, Ordering::SeqCst);
        if !effect.is_null() {
            *effect = if paths.is_empty() { DROPEFFECT_NONE } else { DROPEFFECT_COPY };
        }
        fire("drop", &obj.label, &paths);
        S_OK
    }

    static VTBL: DropTargetVtbl = DropTargetVtbl {
        query_interface: qi, add_ref, release,
        drag_enter, drag_over, drag_leave, drop: drop_cb,
    };

    extern "system" fn collect_child(hwnd: isize, lparam: isize) -> i32 {
        let list = unsafe { &mut *(lparam as *mut Vec<isize>) };
        list.push(hwnd);
        1
    }

    /// 在桌宠父窗+全部子窗注册原生拖放目标；返回诊断串（注册了几个、失败 hr）。
    /// 必须在窗口所属 UI 线程调用。
    pub fn register(hwnd: isize, label: &str) -> String {
        if hwnd == 0 { return "hwnd=0".into(); }
        unsafe {
            let hr = OleInitialize(std::ptr::null_mut());
            if hr < 0 { return format!("OleInitialize hr={hr:#x}"); }
            let mut wins = vec![hwnd];
            let mut children: Vec<isize> = Vec::new();
            EnumChildWindows(hwnd, collect_child, &mut children as *mut Vec<isize> as isize);
            wins.extend(children.iter().copied());
            let mut ok = 0usize;
            let mut fails: Vec<String> = Vec::new();
            for w in &wins {
                let obj = Box::into_raw(Box::new(DropTarget {
                    vtbl: &VTBL,
                    refs: AtomicU32::new(1),
                    label: label.to_string(),
                    has_hdrop: std::sync::atomic::AtomicBool::new(false),
                })) as *mut c_void;
                // 先撤销 WebView2/Tauri 原目标，再注册我们的（同窗只能一个）
                RevokeDragDrop(*w);
                let hr = RegisterDragDrop(*w, obj);
                if hr == S_OK {
                    ok += 1;
                    if let Ok(mut g) = TARGETS.lock() { g.push(obj as usize); }
                } else {
                    fails.push(format!("{w:#x}:{hr:#x}"));
                    drop(Box::from_raw(obj as *mut DropTarget));
                }
            }
            format!("wins={} ok={} fails=[{}]", wins.len(), ok, fails.join(","))
        }
    }
}

pub fn set_drop_callback(cb: drop_in::DropCallback) {
    drop_in::set_callback(cb);
}
pub fn register_drop_target(hwnd: isize, label: &str) -> String {
    drop_in::register(hwnd, label)
}
