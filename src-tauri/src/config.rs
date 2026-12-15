use std::path::{Path, PathBuf};

/// 配置位置：优先使用 exe 同目录的 pet.ini（绿色可迁移），不可写时回退到用户配置目录
pub fn resolve() -> PathBuf {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let candidate = dir.join("pet.ini");
            if candidate.exists() {
                return candidate;
            }
            let probe = dir.join(".dazhuang_write_test");
            if std::fs::write(&probe, b"1").is_ok() {
                let _ = std::fs::remove_file(&probe);
                return candidate;
            }
        }
    }
    #[cfg(target_os = "windows")]
    {
        if let Ok(dir) = std::env::var("APPDATA") {
            return PathBuf::from(dir).join("DaZhuang").join("pet.ini");
        }
    }
    #[cfg(target_os = "macos")]
    {
        if let Ok(home) = std::env::var("HOME") {
            return PathBuf::from(home)
                .join("Library/Application Support/DaZhuang")
                .join("pet.ini");
        }
    }
    PathBuf::from("pet.ini")
}

pub fn read(path: &Path) -> String {
    std::fs::read_to_string(path).unwrap_or_default()
}

pub fn write(path: &Path, text: &str) {
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    // 保险：旧文件明明有内容却丢了 [pet] 段（被别的程序截断 / 写坏），
    // 先留一份备份再覆盖，避免用户设置被默认值无声抹掉
    if let Ok(old) = std::fs::read_to_string(path) {
        let old_has_pet = old.lines().any(|l| l.trim() == "[pet]");
        if !old_has_pet && old.trim().len() > 40 {
            let _ = std::fs::write(path.with_extension("ini.bak"), &old);
        }
    }
    let tmp = path.with_extension("ini.tmp");
    if std::fs::write(&tmp, text.as_bytes()).is_ok() {
        if std::fs::rename(&tmp, path).is_err() {
            let _ = std::fs::write(path, text.as_bytes());
            let _ = std::fs::remove_file(&tmp);
        }
    }
}

/// 从 ini 文本里取某个小节的键值
pub fn ini_get(text: &str, section: &str, key: &str) -> Option<String> {
    let mut cur = String::new();
    for raw in text.lines() {
        let line = raw.trim();
        if line.is_empty() || line.starts_with(';') || line.starts_with('#') {
            continue;
        }
        if line.starts_with('[') && line.ends_with(']') {
            cur = line[1..line.len() - 1].trim().to_string();
            continue;
        }
        if cur != section {
            continue;
        }
        if let Some(i) = line.find('=') {
            if line[..i].trim() == key {
                return Some(line[i + 1..].trim().to_string());
            }
        }
    }
    None
}
