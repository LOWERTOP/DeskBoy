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
    false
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

pub fn install(app: &AppHandle, path: &str) -> Result<(), String> {
    if path.is_empty() {
        return Err("安装包不存在".into());
    }
    #[cfg(target_os = "windows")]
    {
        // 不能先拉起安装器再退出：NSIS 启动即检查 DaZhuang.exe 是否运行，
        // 旧进程还在（尤其以管理员运行时普通权限安装器 taskkill 被拒）
        // 会报 "Insufficient permissions to close DaZhuang"。
        // 改由独立 cmd 助手等本进程退出后再启动安装器；助手继承本进程
        // 权限令牌，旧版若管理员运行，安装器同为管理员权限。
        use std::os::windows::process::CommandExt;
        const DETACHED_PROCESS: u32 = 0x0000_0008;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let script = format!(
            "ping -n 3 127.0.0.1 >nul & start \"\" \"{}\"",
            path.replace('"', "")
        );
        // raw_arg 绕过 Rust 对参数的 MSVC 转义：普通 .args 会把脚本里的引号转成 \"，
        // cmd.exe 无法识别，安装器将永不启动。
        std::process::Command::new("cmd")
            .raw_arg("/C")
            .raw_arg(&script)
            .creation_flags(DETACHED_PROCESS | CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| e.to_string())?;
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
