// 按 exe 文件夹隔离的多开实例：同一文件夹重复启动只唤起已有实例，
// 不同文件夹各开各的。实例标识 = 规范化 exe 目录的 SHA256 前 16 位，
// 单实例互斥体/命名管道、WebView2 数据目录、不可写回退目录、更新临时
// 目录都以它命名，配置/皮肤/暂存/密码本则随 pet.ini 同目录天然隔离。
use std::path::PathBuf;
use std::sync::OnceLock;

static EXE_DIR: OnceLock<PathBuf> = OnceLock::new();
static KEY: OnceLock<String> = OnceLock::new();
static PRIMARY: OnceLock<bool> = OnceLock::new();

pub fn exe_dir() -> PathBuf {
    EXE_DIR
        .get_or_init(|| {
            std::env::current_exe()
                .ok()
                .and_then(|p| p.parent().map(|d| d.to_path_buf()))
                .unwrap_or_else(|| PathBuf::from("."))
        })
        .clone()
}

/// 规范化目录：解析符号链接/相对段、剥 Windows \\?\ 前缀、统一小写与
/// 分隔符，保证同一文件夹无论从快捷方式、相对路径还是大小写不同的
/// 路径启动都得到同一标识；不同文件夹必然不同。
fn normalized_dir() -> String {
    let dir = exe_dir();
    let canon = dir.canonicalize().unwrap_or(dir);
    let s = canon.to_string_lossy().to_string();
    let s = s
        .strip_prefix(r"\\?\UNC\")
        .map(|r| format!(r"\\{}", r))
        .or_else(|| s.strip_prefix(r"\\?\").map(|r| r.to_string()))
        .unwrap_or(s);
    #[cfg(windows)]
    let s = s.replace('/', "\\").to_lowercase();
    s.trim_end_matches(['\\', '/']).to_string()
}

pub fn key() -> String {
    KEY.get_or_init(|| {
        use sha2::Digest;
        let mut h = sha2::Sha256::new();
        h.update(normalized_dir().as_bytes());
        hex::encode(h.finalize())[..16].to_string()
    })
    .clone()
}

/// 托盘提示用：当前 exe 所在文件夹名，多个实例靠它区分。
pub fn folder_name() -> String {
    exe_dir()
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .filter(|n| !n.is_empty())
        .unwrap_or_else(|| "大壮".to_string())
}

/// 是否为本机第一个启动的大壮（全局主实例）：开机自启首次自动开启、
/// 右键召唤菜单自动注册这类全局单份资源只由它做，后开的其他文件夹
/// 实例不重复注册、不覆盖。手动在面板里切换不受此限制（显式操作）。
pub fn is_primary() -> bool {
    *PRIMARY.get_or_init(|| false)
}

/// 不可写时的回退根目录：按实例分分子目录，两个不可写文件夹的实例
/// 不再共用一份 pet.ini/characters/stash/vault。
pub fn fallback_root() -> PathBuf {
    #[cfg(target_os = "windows")]
    {
        if let Ok(dir) = std::env::var("APPDATA") {
            return PathBuf::from(dir)
                .join("DaZhuang")
                .join("instances")
                .join(key());
        }
    }
    #[cfg(target_os = "macos")]
    {
        if let Ok(home) = std::env::var("HOME") {
            return PathBuf::from(home)
                .join("Library/Application Support/DaZhuang/instances")
                .join(key());
        }
    }
    std::env::temp_dir().join(format!("dazhuang-{}", key()))
}

/// WebView2 用户数据目录（localStorage：喂食自定义图、角色助手草稿等）：
/// 优先 exe 同目录 webview2-data 随文件夹走，不可写时落回退根目录。
/// 同一实例所有窗口共用一份，不同文件夹互不串。
pub fn webview_data_dir() -> PathBuf {
    static DIR: OnceLock<PathBuf> = OnceLock::new();
    DIR.get_or_init(|| {
        let beside = exe_dir().join("webview2-data");
        let probe = beside.join(".dazhuang_write_test");
        if std::fs::create_dir_all(&beside).is_ok()
            && std::fs::write(&probe, b"1").is_ok()
        {
            let _ = std::fs::remove_file(&probe);
            return beside;
        }
        let fb = fallback_root().join("webview2-data");
        let _ = std::fs::create_dir_all(&fb);
        fb
    })
    .clone()
}

/// 更新下载/助手临时目录按实例分开，两个实例同时检查/下载更新不互踩。
pub fn update_temp_dir() -> PathBuf {
    std::env::temp_dir()
        .join("dazhuang-update")
        .join(key())
}

fn message(summon: &Option<String>) -> String {
    serde_json::json!({ "key": key(), "summon": summon }).to_string()
}

/// 启动时调用：同文件夹已有实例时把召唤/唤起消息发给它并返回 true
/// （调用方直接退出，不碰配置与 WebView2）；否则占住本文件夹的单实例
/// 锁、起消息监听线程并返回 false。handler 收到第二实例发来的消息原文。
pub fn acquire(summon: Option<String>, handler: fn(&str)) -> bool {
    platform::acquire(&message(&summon), handler)
}

#[cfg(windows)]
mod platform {
    use std::io::Write;
    use std::sync::atomic::{AtomicIsize, Ordering};

    // 互斥体句柄进程存活期间不释放（退出时系统回收）；存下来防被优化掉
    static FOLDER_MUTEX: AtomicIsize = AtomicIsize::new(0);
    static PRIMARY_MUTEX: AtomicIsize = AtomicIsize::new(0);

    extern "system" {
        fn CreateMutexW(attrs: *const u8, initial_owner: i32, name: *const u16) -> isize;
        fn GetLastError() -> u32;
        fn CreateNamedPipeW(
            name: *const u16,
            open_mode: u32,
            pipe_mode: u32,
            max_instances: u32,
            out_buffer: u32,
            in_buffer: u32,
            default_timeout: u32,
            attrs: *const u8,
        ) -> isize;
        fn ConnectNamedPipe(pipe: isize, overlapped: *const u8) -> i32;
        fn ReadFile(
            file: isize,
            buf: *mut u8,
            to_read: u32,
            read: *mut u32,
            overlapped: *const u8,
        ) -> i32;
        fn DisconnectNamedPipe(pipe: isize) -> i32;
        fn CloseHandle(handle: isize) -> i32;
    }

    const ERROR_ALREADY_EXISTS: u32 = 183;
    const INVALID_HANDLE: isize = -1;

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    /// 抢命名互斥体：true = 本进程第一个拿到（此前无人持有）
    fn grab_mutex(name: &str, slot: &AtomicIsize) -> bool {
        let w = wide(name);
        let handle = unsafe { CreateMutexW(std::ptr::null(), 0, w.as_ptr()) };
        if handle == 0 {
            // 建不出来（极少见）按已有人持有处理，宁可让位不双开同文件夹
            return false;
        }
        slot.store(handle, Ordering::SeqCst);
        unsafe { GetLastError() != ERROR_ALREADY_EXISTS }
    }

    fn send_to_existing(pipe_name: &str, msg: &str) {
        // 主实例可能刚占住互斥体、管道监听还没起来，重试约 3 秒；
        // 实在连不上也直接退出，同文件夹绝不双开。
        for _ in 0..30 {
            if let Ok(mut f) = std::fs::OpenOptions::new().write(true).open(pipe_name) {
                let _ = f.write_all(msg.as_bytes());
                let _ = f.flush();
                return;
            }
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
    }

    fn serve_pipe(pipe_name: String, handler: fn(&str)) {
        std::thread::spawn(move || loop {
            let w = wide(&pipe_name);
            // PIPE_ACCESS_INBOUND=1, PIPE_TYPE_MESSAGE|PIPE_READMODE_MESSAGE|PIPE_WAIT=0x6
            let pipe = unsafe {
                CreateNamedPipeW(w.as_ptr(), 1, 0x6, 1, 8192, 8192, 0, std::ptr::null())
            };
            if pipe == INVALID_HANDLE || pipe == 0 {
                std::thread::sleep(std::time::Duration::from_millis(500));
                continue;
            }
            let connected = unsafe { ConnectNamedPipe(pipe, std::ptr::null()) } != 0
                || unsafe { GetLastError() } == 535; // ERROR_PIPE_CONNECTED
            if connected {
                let mut buf = vec![0u8; 8192];
                let mut read: u32 = 0;
                let ok = unsafe {
                    ReadFile(
                        pipe,
                        buf.as_mut_ptr(),
                        buf.len() as u32,
                        &mut read,
                        std::ptr::null(),
                    )
                } != 0;
                if ok && read > 0 {
                    handler(&String::from_utf8_lossy(&buf[..read as usize]));
                }
            }
            unsafe {
                DisconnectNamedPipe(pipe);
                CloseHandle(pipe);
            }
        });
    }

    pub fn acquire(msg: &str, handler: fn(&str)) -> bool {
        let key = super::key();
        let pipe_name = format!(r"\\.\pipe\DaZhuang-inst-{}", key);
        if !grab_mutex(&format!(r"Local\DaZhuang-inst-{}", key), &FOLDER_MUTEX) {
            send_to_existing(&pipe_name, msg);
            return true;
        }
        let primary = grab_mutex(r"Local\DaZhuang-primary", &PRIMARY_MUTEX);
        let _ = super::PRIMARY.set(primary);
        serve_pipe(pipe_name, handler);
        false
    }
}

#[cfg(not(windows))]
mod platform {
    use std::io::{Read, Write};
    use std::os::unix::net::{UnixListener, UnixStream};
    use std::path::PathBuf;

    fn sock_path(name: &str) -> PathBuf {
        std::env::temp_dir().join(format!("dazhuang-{}.sock", name))
    }

    /// 绑 Unix socket 当锁：绑上 = 第一个；绑不上且能连上 = 已有实例；
    /// 连不上是崩溃残留的死 socket，删掉重试一次。
    fn grab(name: &str) -> Option<UnixListener> {
        let path = sock_path(name);
        match UnixListener::bind(&path) {
            Ok(l) => Some(l),
            Err(_) => {
                if UnixStream::connect(&path).is_ok() {
                    None
                } else {
                    let _ = std::fs::remove_file(&path);
                    UnixListener::bind(&path).ok()
                }
            }
        }
    }

    pub fn acquire(msg: &str, handler: fn(&str)) -> bool {
        let name = format!("inst-{}", super::key());
        let Some(listener) = grab(&name) else {
            if let Ok(mut s) = UnixStream::connect(sock_path(&name)) {
                let _ = s.write_all(msg.as_bytes());
            }
            return true;
        };
        // 全局主实例标记：绑上 primary socket 的是第一个大壮，
        // 监听线程只占位不处理消息
        let primary = grab("primary");
        let _ = super::PRIMARY.set(primary.is_some());
        if let Some(p) = primary {
            std::thread::spawn(move || {
                for conn in p.incoming() {
                    drop(conn);
                }
            });
        }
        std::thread::spawn(move || {
            for conn in listener.incoming() {
                if let Ok(mut s) = conn {
                    let mut buf = String::new();
                    let _ = s.read_to_string(&mut buf);
                    if !buf.is_empty() {
                        handler(&buf);
                    }
                }
            }
        });
        false
    }
}
