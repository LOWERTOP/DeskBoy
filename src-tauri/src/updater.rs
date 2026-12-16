use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::PathBuf;
use std::time::Duration;
use tauri::{AppHandle, Emitter};

#[derive(Debug, Clone, Deserialize)]
pub struct Asset {
    pub url: String,
    #[serde(default)]
    pub sha256: String,
    #[serde(default)]
    pub size: u64,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Manifest {
    pub version: String,
    #[serde(default)]
    pub notes: String,
    #[serde(default)]
    pub pub_date: String,
    #[serde(default)]
    pub platforms: HashMap<String, Asset>,
}

#[derive(Debug, Clone, Serialize)]
pub struct UpdateInfo {
    pub version: String,
    pub notes: String,
    pub url: String,
    pub sha256: String,
    pub size: u64,
}

#[derive(Serialize, Clone)]
pub struct Progress {
    pub received: u64,
    pub total: u64,
}

pub fn platform_key() -> &'static str {
    #[cfg(all(target_os = "windows", target_arch = "x86_64"))]
    return "windows-x86_64";
    #[cfg(all(target_os = "windows", target_arch = "aarch64"))]
    return "windows-aarch64";
    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    return "darwin-aarch64";
    #[cfg(all(target_os = "macos", target_arch = "x86_64"))]
    return "darwin-x86_64";
    #[cfg(target_os = "android")]
    return "android";
    #[allow(unreachable_code)]
    "unknown"
}

fn parse_ver(v: &str) -> Vec<u64> {
    v.trim_start_matches('v')
        .split(['.', '-', '+'])
        .map(|p| p.parse::<u64>().unwrap_or(0))
        .collect()
}

pub fn newer(remote: &str, local: &str) -> bool {
    let a = parse_ver(remote);
    let b = parse_ver(local);
    for i in 0..a.len().max(b.len()) {
        let x = *a.get(i).unwrap_or(&0);
        let y = *b.get(i).unwrap_or(&0);
        if x != y {
            return x > y;
        }
    }
    // 数字段相同：正式版 > Dev/预发布后缀版（如 2.2.6.21 > 2.2.6.21-Dev），
    // Dev 版不覆盖同号正式版。LOWERTOP 仓库以 -Dev 标识开发版，
    // 上游接受 PR 后自行定正式版本号。
    let pre = |v: &str| {
        let l = v.to_ascii_lowercase();
        l.contains("-dev") || l.contains("-beta") || l.contains("-alpha") || l.contains("-rc")
    };
    !pre(remote) && pre(local)
}

pub fn fetch(url: &str) -> Result<Manifest, String> {
    if url.trim().is_empty() {
        return Err("未配置更新地址".into());
    }
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client.get(url).send().map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("服务器返回 {}", resp.status()));
    }
    resp.json::<Manifest>().map_err(|e| e.to_string())
}

pub fn check(url: &str, current: &str) -> Result<Option<UpdateInfo>, String> {
    let m = fetch(url)?;
    if !newer(&m.version, current) {
        return Ok(None);
    }
    let key = platform_key();
    let asset = m
        .platforms
        .get(key)
        .ok_or_else(|| format!("该版本没有 {} 安装包", key))?;
    Ok(Some(UpdateInfo {
        version: m.version,
        notes: m.notes,
        url: asset.url.clone(),
        sha256: asset.sha256.clone(),
        size: asset.size,
    }))
}

pub fn download(app: &AppHandle, info: &UpdateInfo) -> Result<PathBuf, String> {
    // 测试版资产在 GitHub 上：直连失败（网络问题/非 2xx）自动切中国内地
    // CDN 加速地址重试；正式通道地址不在 github.com 下，只尝试直连一次。
    let mut last_err = String::new();
    for url in beta_url_candidates(&info.url) {
        match download_from(app, info, &url) {
            Ok(p) => return Ok(p),
            Err(e) => last_err = e,
        }
    }
    Err(last_err)
}

fn download_from(app: &AppHandle, info: &UpdateInfo, url: &str) -> Result<PathBuf, String> {
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(600))
        .user_agent("DeskBoy")
        .build()
        .map_err(|e| e.to_string())?;
    let mut resp = client.get(url).send().map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("下载失败：{}", resp.status()));
    }
    let total = resp.content_length().unwrap_or(info.size);
    let ext = if cfg!(windows) {
        "exe"
    } else if cfg!(target_os = "macos") {
        "dmg"
    } else {
        "bin"
    };
    let dir = std::env::temp_dir().join("dazhuang-update");
    let _ = std::fs::create_dir_all(&dir);
    let path = dir.join(format!("DaZhuang-{}.{}", info.version, ext));
    let mut file = std::fs::File::create(&path).map_err(|e| e.to_string())?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 64 * 1024];
    let mut received: u64 = 0;
    loop {
        let n = resp.read(&mut buf).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
        file.write_all(&buf[..n]).map_err(|e| e.to_string())?;
        received += n as u64;
        let _ = app.emit("update-progress", Progress { received, total });
    }
    drop(file);
    let digest = hex::encode(hasher.finalize());
    if !info.sha256.is_empty() && !digest.eq_ignore_ascii_case(&info.sha256) {
        let _ = std::fs::remove_file(&path);
        return Err("安装包校验失败（SHA256 不匹配）".into());
    }
    // 与 Android 协程版对齐：下载完成后发 download-done，前端统一走事件驱动
    let p = path.to_string_lossy().to_string();
    let _ = app.emit("download-done", serde_json::json!({ "path": p }));
    Ok(path)
}

/// Windows 更新助手：以 `--dazhuang-update-helper <安装器> <旧进程PID> <重拉exe>`
/// 启动的自复制副本走这里，在 run() 最前面拦截，不初始化 Tauri/WebView2。
/// GUI 子系统 exe 本身无控制台，全程不弹任何命令行窗口。
#[cfg(target_os = "windows")]
pub fn maybe_run_update_helper() -> bool {
    let args: Vec<String> = std::env::args().collect();
    if args.get(1).map(String::as_str) != Some("--dazhuang-update-helper") {
        return false;
    }
    let installer = args.get(2).cloned().unwrap_or_default();
    let parent_pid: u32 = args.get(3).and_then(|v| v.parse().ok()).unwrap_or(0);
    let relaunch = args.get(4).cloned().unwrap_or_default();
    // 等旧进程真正退出（最长 30 秒），而不是靠 ping 猜延迟：
    // 旧进程没退干净就启动安装器会触发 NSIS 的运行检查报错。
    wait_process_exit(parent_pid, Duration::from_secs(30));
    // 直接启动安装器并等它结束（用户取消安装也算结束，随后重拉旧版）
    // /P /UPDATE：被动覆盖升级，跳过重装选择页与完成页（完成页默认勾选
    // 运行会与助手重拉叠加成双进程）；装完由助手唯一重拉新版。
    let _ = std::process::Command::new(&installer)
        .args(["/P", "/UPDATE"])
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status();
    if !relaunch.is_empty() && std::path::Path::new(&relaunch).is_file() {
        let _ = std::process::Command::new(&relaunch)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn();
    }
    true
}

#[cfg(not(target_os = "windows"))]
pub fn maybe_run_update_helper() -> bool {
    false
}

#[cfg(target_os = "windows")]
fn wait_process_exit(pid: u32, timeout: Duration) {
    if pid == 0 {
        std::thread::sleep(Duration::from_millis(800));
        return;
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn OpenProcess(access: u32, inherit: i32, pid: u32) -> isize;
        fn WaitForSingleObject(handle: isize, ms: u32) -> u32;
        fn CloseHandle(handle: isize) -> i32;
    }
    const SYNCHRONIZE: u32 = 0x0010_0000;
    unsafe {
        let h = OpenProcess(SYNCHRONIZE, 0, pid);
        if h == 0 {
            // 进程已退出或无权限打开：短暂等待文件句柄释放即可
            std::thread::sleep(Duration::from_millis(800));
            return;
        }
        WaitForSingleObject(h, timeout.as_millis() as u32);
        CloseHandle(h);
    }
    // 进程退出后 exe 文件锁释放还有一瞬延迟，留一点余量给 NSIS 覆盖
    std::thread::sleep(Duration::from_millis(300));
}

#[cfg(target_os = "windows")]
fn spawn_update_helper(installer: &str) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    // 只用 CREATE_NO_WINDOW，绝不能叠加 DETACHED_PROCESS（叠加后前者失效弹窗）
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let dir = std::env::temp_dir().join("dazhuang-update");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let helper = dir.join("dazhuang-update-helper.exe");
    // 复制失败常见于上次助手还没退出占用文件：换带 PID 的名字再试
    let helper = if std::fs::copy(&exe, &helper).is_ok() {
        helper
    } else {
        let alt = dir.join(format!("dazhuang-update-helper-{}.exe", std::process::id()));
        std::fs::copy(&exe, &alt).map_err(|e| e.to_string())?;
        alt
    };
    // 只有安装版（同目录有 uninstall.exe）装完才重拉本 exe 路径的新版；
    // 便携版运行 setup 后重拉便携旧版会让用户以为没升级，故不重拉。
    let relaunch = if exe
        .parent()
        .map(|d| d.join("uninstall.exe").is_file())
        .unwrap_or(false)
    {
        exe.to_string_lossy().to_string()
    } else {
        String::new()
    };
    std::process::Command::new(&helper)
        .arg("--dazhuang-update-helper")
        .arg(installer)
        .arg(std::process::id().to_string())
        .arg(relaunch)
        .creation_flags(CREATE_NO_WINDOW)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

pub fn install(app: &AppHandle, path: &str) -> Result<(), String> {
    if path.is_empty() {
        return Err("安装包不存在".into());
    }
    #[cfg(target_os = "windows")]
    {
        // 不能先拉起安装器再退出：NSIS 启动即检查 DaZhuang.exe 是否运行，
        // 旧进程还在（尤其以管理员运行时普通权限安装器 taskkill 被拒）
        // 会报 "Insufficient permissions to close DaZhuang"。
        // 旧实现用 cmd /C "ping ... & start ..." 延迟拉起，有三个坑：
        // 1) DETACHED_PROCESS 与 CREATE_NO_WINDOW 同用时后者被系统忽略，
        //    cmd 必然弹出可见控制台窗口；
        // 2) 用户关掉该窗口（或 ping/start 被安全软件拦截）整条链就断了，
        //    安装器根本没启动，本进程却已退出，表现为升级失败；
        // 3) 路径经 cmd 引号解析，含空格/特殊字符时 start 容易失败。
        // 改为自复制助手：把本 exe 复制到临时目录改名后以隐藏参数启动，
        // 助手等本进程真正退出后直接 CreateProcess 安装器（不经任何 shell），
        // 装完再拉起新版。改名是必须的：助手若仍叫 DaZhuang.exe，
        // NSIS 的运行检查与 hooks 里的 taskkill 会把助手一起误杀。
        // 助手继承本进程权限令牌，旧版若管理员运行，安装器同为管理员权限。
        if !std::path::Path::new(path).is_file() {
            return Err("安装包不存在，请重新下载".into());
        }
        spawn_update_helper(path).or_else(|_| {
            // 助手拉起失败时兜底直接启动安装器（NSIS hooks 会强杀旧进程），
            // 仍失败则报错且不退出本进程，用户可重试，不会升级到一半消失。
            std::process::Command::new(path)
                .args(["/P", "/UPDATE"])
                .spawn()
                .map(|_| ())
                .map_err(|e| format!("启动安装器失败：{}", e))
        })?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(path)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        let _ = path;
        return Err("当前平台请手动安装".into());
    }
    let handle = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(600));
        handle.exit(0);
    });
    Ok(())
}

// ============================================================================
// 测试版更新通道（设置里「检查测试版更新」开关，默认关闭）
//
// 【重要 / 不得更改】测试版更新只能检查 LOWERTOP/DeskBoy 这一个仓库的版本
// （含发行版与预发行版）。本功能是 LOWERTOP 为其 DeskBoy 分支单独添加的，
// 与上游源仓库无关；即使本代码被 PR 回源仓库，也不得把下面的仓库地址改成
// 源仓库或任何其他仓库——改掉会导致测试版用户被导向错误版本的更新。
// 如需调整，只能改 CDN 加速前缀，不能改仓库本身。
// ============================================================================
const BETA_REPO_API: &str =
    "https://api.github.com/repos/LOWERTOP/DeskBoy/releases?per_page=10";
// 中国内地 GitHub 加速 CDN 前缀（直连失败时自动切换，顺序即优先级）
const BETA_CDN_PREFIXES: [&str; 2] = ["https://gh-proxy.com/", "https://ghfast.top/"];

#[derive(Debug, Deserialize)]
struct GhAsset {
    name: String,
    browser_download_url: String,
    #[serde(default)]
    size: u64,
    #[serde(default)]
    digest: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GhRelease {
    tag_name: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    body: String,
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    prerelease: bool,
    #[serde(default)]
    assets: Vec<GhAsset>,
}

/// 给 GitHub 直连地址生成「直连 + CDN 加速」的尝试顺序
fn beta_url_candidates(url: &str) -> Vec<String> {
    let mut v = vec![url.to_string()];
    if url.starts_with("https://github.com/") || url.starts_with("https://api.github.com/") {
        for p in BETA_CDN_PREFIXES {
            v.push(format!("{}{}", p, url));
        }
    }
    v
}

fn beta_pick_asset<'a>(assets: &'a [GhAsset]) -> Option<&'a GhAsset> {
    let prefs: &[&str] = if cfg!(windows) {
        &["setup.exe", ".exe"]
    } else if cfg!(target_os = "macos") {
        &[".dmg", ".app.zip"]
    } else {
        &[]
    };
    for suf in prefs {
        if let Some(a) = assets
            .iter()
            .find(|a| a.name.to_lowercase().ends_with(suf))
        {
            return Some(a);
        }
    }
    None
}

/// 检查测试版更新：取 LOWERTOP/DeskBoy Releases 列表最新一条
/// （含预发行版，故不用 /releases/latest）。直连失败自动切 CDN。
pub fn check_beta(current: &str) -> Result<Option<UpdateInfo>, String> {
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(15))
        .user_agent("DeskBoy")
        .build()
        .map_err(|e| e.to_string())?;
    let mut last_err = String::new();
    let mut releases: Option<Vec<GhRelease>> = None;
    for url in beta_url_candidates(BETA_REPO_API) {
        match client.get(&url).send() {
            Ok(resp) if resp.status().is_success() => match resp.json::<Vec<GhRelease>>() {
                Ok(r) => {
                    releases = Some(r);
                    break;
                }
                Err(e) => last_err = e.to_string(),
            },
            Ok(resp) => last_err = format!("服务器返回 {}", resp.status()),
            Err(e) => last_err = e.to_string(),
        }
    }
    let releases = releases.ok_or_else(|| format!("测试版更新检查失败：{}", last_err))?;
    // 列表按发布时间倒序，最新一条非草稿即目标（发行版/预发行版都算）
    let rel = releases
        .iter()
        .find(|r| !r.draft)
        .ok_or_else(|| "仓库暂无发行版本".to_string())?;
    let version = rel.tag_name.trim_start_matches('v').to_string();
    if !newer(&version, current) {
        return Ok(None);
    }
    let asset = beta_pick_asset(&rel.assets)
        .ok_or_else(|| format!("该版本没有 {} 安装包", platform_key()))?;
    let sha256 = asset
        .digest
        .as_deref()
        .and_then(|d| d.strip_prefix("sha256:"))
        .unwrap_or("")
        .to_string();
    let notes = if rel.body.trim().is_empty() {
        rel.name.clone()
    } else {
        rel.body.clone()
    };
    let _ = rel.prerelease;
    Ok(Some(UpdateInfo {
        version,
        notes,
        url: asset.browser_download_url.clone(),
        sha256,
        size: asset.size,
    }))
}
