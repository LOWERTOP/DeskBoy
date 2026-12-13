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
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(600))
        .build()
        .map_err(|e| e.to_string())?;
    let mut resp = client.get(&info.url).send().map_err(|e| e.to_string())?;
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
        std::process::Command::new(path)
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
