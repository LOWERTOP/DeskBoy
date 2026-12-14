use serde::Serialize;
use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::io;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

static LAST_REV: AtomicU64 = AtomicU64::new(0);

const RESERVED_ID: &str = "dazhuang";
const MAX_ZIP_FILES: usize = 2000;
const MAX_ZIP_BYTES: u64 = 200 * 1024 * 1024;
const ALLOWED_EXTS: &[&str] = &["png", "gif", "webp", "jpg", "jpeg", "json"];
const IMAGE_EXTS: &[&str] = &["png", "gif", "webp", "jpg", "jpeg"];

#[derive(Serialize, Clone)]
pub struct CharacterEntry {
    pub id: String,
    pub dir: String,
    pub rev: u64,
    pub manifest: Option<serde_json::Value>,
    pub error: Option<String>,
}

pub fn characters_dir(config_path: &Path) -> PathBuf {
    config_path
        .parent()
        .unwrap_or_else(|| Path::new("."))
        .join("characters")
}

pub fn is_valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

fn sanitize_id(raw: &str, fallback: &str) -> String {
    let mut s = String::new();
    for ch in raw.chars() {
        if ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' {
            s.push(ch.to_ascii_lowercase());
        } else if (ch.is_whitespace() || ch == '.') && !s.ends_with('_') && !s.is_empty() {
            s.push('_');
        }
    }
    let trimmed = s.trim_matches(|c| c == '_' || c == '-').to_string();
    let base = if trimmed.is_empty() {
        fallback.to_string()
    } else {
        trimmed
    };
    let mut out = if base.len() > 48 {
        base[..48].to_string()
    } else {
        base
    };
    if out.is_empty() || out == RESERVED_ID {
        out = format!("{}_custom", fallback);
    }
    out
}

fn unique_id(root: &Path, desired: &str) -> String {
    let base = sanitize_id(desired, "character");
    if !root.join(&base).exists() && base != RESERVED_ID {
        return base;
    }
    for idx in 2..=999 {
        let cand = format!("{}-{}", base, idx);
        if !root.join(&cand).exists() && cand != RESERVED_ID {
            return cand;
        }
    }
    format!("{}-{}", base, now_millis())
}

fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn file_rev(path: &Path) -> u64 {
    fs::metadata(path)
        .ok()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or_else(now_millis)
}

fn monotonic_rev(base: u64, bump: bool) -> u64 {
    let mut cur = LAST_REV.load(Ordering::Relaxed);
    loop {
        let next = if bump {
            base.max(cur.saturating_add(1))
        } else {
            base.max(cur)
        };
        match LAST_REV.compare_exchange_weak(cur, next, Ordering::Relaxed, Ordering::Relaxed) {
            Ok(_) => return next,
            Err(actual) => cur = actual,
        }
    }
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(h), Some(l)) = (
                (bytes[i + 1] as char).to_digit(16),
                (bytes[i + 2] as char).to_digit(16),
            ) {
                out.push(((h << 4) | l) as u8);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn content_type_for(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .as_deref()
    {
        Some("png") => "image/png",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("json") => "application/json; charset=utf-8",
        _ => "application/octet-stream",
    }
}

fn has_allowed_ext(path: &Path, allow: &[&str]) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| {
            let low = e.to_ascii_lowercase();
            allow.contains(&low.as_str())
        })
        .unwrap_or(false)
}

fn protocol_response(status: u16, content_type: &str, body: Vec<u8>) -> tauri::http::Response<Vec<u8>> {
    tauri::http::Response::builder()
        .status(status)
        .header("Content-Type", content_type)
        .header("Access-Control-Allow-Origin", "*")
        .header("Access-Control-Allow-Methods", "GET, OPTIONS")
        .header("Access-Control-Allow-Headers", "*")
        .header("Cache-Control", "no-cache")
        .body(body)
        .unwrap_or_else(|_| tauri::http::Response::new(Vec::new()))
}

pub fn serve_protocol(
    root: &Path,
    req: tauri::http::Request<Vec<u8>>,
) -> tauri::http::Response<Vec<u8>> {
    if req.method() == tauri::http::Method::OPTIONS {
        return protocol_response(204, "text/plain", Vec::new());
    }
    let raw_path = req.uri().path().trim_start_matches('/');
    let mut parts = raw_path.splitn(2, '/');
    let char_id = percent_decode(parts.next().unwrap_or(""));
    let rel_raw = percent_decode(parts.next().unwrap_or(""));

    if !is_valid_id(&char_id) || rel_raw.is_empty() {
        return protocol_response(400, "text/plain; charset=utf-8", b"bad character path".to_vec());
    }

    let mut clean_rel = PathBuf::new();
    for seg in rel_raw.replace('\\', "/").split('/') {
        if seg.is_empty() || seg == "." {
            continue;
        }
        if seg == ".." {
            return protocol_response(403, "text/plain; charset=utf-8", b"forbidden".to_vec());
        }
        clean_rel.push(seg);
    }

    let Ok(base) = root.join(&char_id).canonicalize() else {
        return protocol_response(404, "text/plain; charset=utf-8", b"character not found".to_vec());
    };
    let Ok(target) = base.join(&clean_rel).canonicalize() else {
        return protocol_response(404, "text/plain; charset=utf-8", b"asset not found".to_vec());
    };
    if !target.starts_with(&base) || !target.is_file() {
        return protocol_response(403, "text/plain; charset=utf-8", b"forbidden".to_vec());
    }
    if !has_allowed_ext(&target, ALLOWED_EXTS) {
        return protocol_response(403, "text/plain; charset=utf-8", b"unsupported file type".to_vec());
    }

    match fs::read(&target) {
        Ok(bytes) => protocol_response(200, content_type_for(&target), bytes),
        Err(_) => protocol_response(404, "text/plain; charset=utf-8", b"read failed".to_vec()),
    }
}

fn read_entry(dir: &Path, id: &str) -> CharacterEntry {
    let manifest_path = dir.join("character.json");
    let rev = monotonic_rev(file_rev(&manifest_path), false);
    let dir_str = dir.to_string_lossy().to_string();
    match fs::read_to_string(&manifest_path) {
        Ok(raw) => match serde_json::from_str::<serde_json::Value>(&raw) {
            Ok(mut val) => {
                if let Some(obj) = val.as_object_mut() {
                    obj.insert("id".to_string(), serde_json::Value::String(id.to_string()));
                }
                CharacterEntry {
                    id: id.to_string(),
                    dir: dir_str,
                    rev,
                    manifest: Some(val),
                    error: None,
                }
            }
            Err(e) => CharacterEntry {
                id: id.to_string(),
                dir: dir_str,
                rev,
                manifest: None,
                error: Some(format!("character.json 解析失败: {}", e)),
            },
        },
        Err(e) => CharacterEntry {
            id: id.to_string(),
            dir: dir_str,
            rev,
            manifest: None,
            error: Some(format!("缺少 character.json: {}", e)),
        },
    }
}

pub fn list_characters(root: &Path) -> Vec<CharacterEntry> {
    let Ok(entries) = fs::read_dir(root) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for item in entries.flatten() {
        let path = item.path();
        if !path.is_dir() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if name.starts_with('.') || !is_valid_id(name) || name == RESERVED_ID {
            continue;
        }
        if !path.join("character.json").exists() {
            continue;
        }
        out.push(read_entry(&path, name));
    }
    out.sort_by(|a, b| a.id.cmp(&b.id));
    out
}

fn atomic_write_json(path: &Path, val: &serde_json::Value) -> Result<(), String> {
    let text = serde_json::to_string_pretty(val).map_err(|e| e.to_string())?;
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, text.as_bytes()).map_err(|e| e.to_string())?;
    if fs::rename(&tmp, path).is_err() {
        fs::write(path, text.as_bytes()).map_err(|e| e.to_string())?;
        let _ = fs::remove_file(&tmp);
    }
    Ok(())
}

fn split_frame_stem(stem: &str) -> Option<(String, u32)> {
    let bytes = stem.as_bytes();
    let mut end = bytes.len();
    while end > 0 && bytes[end - 1].is_ascii_digit() {
        end -= 1;
    }
    if end == bytes.len() || end == 0 {
        return None;
    }
    let idx: u32 = stem[end..].parse().ok()?;
    let base = stem[..end].trim_end_matches(|c| c == '_' || c == '-' || c == ' ');
    if base.is_empty() {
        return None;
    }
    Some((base.to_string(), idx))
}

fn collect_images_in_dir(dir: &Path, rel_prefix: &str) -> Vec<(String, String)> {
    let mut files = Vec::new();
    let Ok(rd) = fs::read_dir(dir) else {
        return files;
    };
    for entry in rd.flatten() {
        let p = entry.path();
        if !p.is_file() || !has_allowed_ext(&p, IMAGE_EXTS) {
            continue;
        }
        if let Some(fname) = p.file_name().and_then(|n| n.to_str()) {
            let rel = if rel_prefix.is_empty() {
                fname.to_string()
            } else {
                format!("{}/{}", rel_prefix, fname)
            };
            files.push((fname.to_string(), rel));
        }
    }
    files.sort_by(|a, b| a.0.to_lowercase().cmp(&b.0.to_lowercase()));
    files
}

fn guess_binding_slot(action_id: &str) -> Option<&'static str> {
    let k = action_id.to_ascii_lowercase();
    if matches!(k.as_str(), "idle" | "glance" | "default" | "stand" | "sit") {
        return Some("default");
    }
    if matches!(k.as_str(), "drag" | "struggle" | "pick" | "picked" | "grab" | "hold") {
        return Some("drag");
    }
    if matches!(k.as_str(), "fall" | "fly" | "throwfly" | "throw_fly") {
        return Some("throwFly");
    }
    if matches!(k.as_str(), "tumble" | "land" | "throwland" | "throw_land") {
        return Some("throwLand");
    }
    if matches!(k.as_str(), "typing" | "type" | "keyboard" | "work") {
        return Some("typing");
    }
    if matches!(k.as_str(), "shy" | "hover" | "blush" | "pet") {
        return Some("hover");
    }
    if matches!(k.as_str(), "music" | "listen" | "hp" | "headphone" | "sing") {
        return Some("music");
    }
    if matches!(k.as_str(), "sign" | "remind" | "board" | "remindboard") {
        return Some("remindBoard");
    }
    if matches!(k.as_str(), "sock" | "throw" | "remindthrow" | "throw_prop") {
        return Some("remindThrow");
    }
    None
}

pub fn auto_generate_manifest(
    dir: &Path,
    char_id: &str,
    display_name: &str,
) -> Result<serde_json::Value, String> {
    let mut candidates = collect_images_in_dir(&dir.join("actions"), "actions");
    let root_imgs = collect_images_in_dir(dir, "");
    candidates.extend(root_imgs);

    if candidates.is_empty() {
        return Err("文件夹中未找到 PNG / GIF / WebP / JPG 图片".to_string());
    }

    let mut avatar_rel: Option<String> = None;
    let mut closed_map: HashMap<String, String> = HashMap::new();
    let mut projectile_rel: Option<String> = None;
    let mut normal_imgs: Vec<(String, String, String)> = Vec::new(); // (stem, rel, ext)

    for (fname, rel) in &candidates {
        let p = Path::new(fname);
        let stem = p.file_stem().and_then(|s| s.to_str()).unwrap_or("action");
        let ext = p
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("png")
            .to_ascii_lowercase();
        let low_stem = stem.to_ascii_lowercase();
        if low_stem == "avatar" {
            avatar_rel = Some(rel.clone());
            continue;
        }
        if low_stem == "sockfly" || low_stem == "projectile" || low_stem.ends_with("_fly") {
            projectile_rel = Some(rel.clone());
            continue;
        }
        if let Some(base) = low_stem.strip_suffix("_closed") {
            closed_map.insert(base.to_string(), rel.clone());
            continue;
        }
        normal_imgs.push((stem.to_string(), rel.clone(), ext));
    }

    if normal_imgs.is_empty() {
        if let Some(av) = &avatar_rel {
            normal_imgs.push(("idle".to_string(), av.clone(), "png".to_string()));
        } else if let Some(pr) = &projectile_rel {
            normal_imgs.push(("idle".to_string(), pr.clone(), "png".to_string()));
        }
    }

    // 分组识别序列帧（仅当同一前缀有 >= 2 帧时合并为多帧动作）
    let mut seq_buckets: BTreeMap<String, Vec<(u32, String, String)>> = BTreeMap::new();
    for (stem, rel, ext) in &normal_imgs {
        if let Some((base, idx)) = split_frame_stem(stem) {
            seq_buckets
                .entry(base.to_ascii_lowercase())
                .or_default()
                .push((idx, rel.clone(), ext.clone()));
        }
    }

    let mut grouped: BTreeMap<String, Vec<(u32, String, String)>> = BTreeMap::new();
    for (stem, rel, ext) in &normal_imgs {
        if let Some((base, idx)) = split_frame_stem(stem) {
            let key = base.to_ascii_lowercase();
            if seq_buckets.get(&key).map(|v| v.len()).unwrap_or(0) >= 2 {
                grouped
                    .entry(key)
                    .or_default()
                    .push((idx, rel.clone(), ext.clone()));
                continue;
            }
        }
        let key = sanitize_id(stem, "act");
        grouped
            .entry(key)
            .or_default()
            .push((0, rel.clone(), ext.clone()));
    }

    let mut actions = Vec::new();
    let mut bindings = serde_json::Map::new();
    let mut first_action_id: Option<String> = None;

    for (act_id, mut frames) in grouped {
        frames.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.cmp(&b.1)));
        if first_action_id.is_none() {
            first_action_id = Some(act_id.clone());
        }
        if avatar_rel.is_none() {
            avatar_rel = Some(frames[0].1.clone());
        }

        let slot = guess_binding_slot(&act_id);
        if let Some(s) = slot {
            bindings
                .entry(s.to_string())
                .or_insert_with(|| serde_json::Value::String(act_id.clone()));
        }
        let category = match slot {
            Some("drag" | "throwFly" | "throwLand" | "typing" | "hover" | "music" | "remindBoard" | "remindThrow") => "trigger",
            _ => "idle",
        };
        let frame_objs: Vec<serde_json::Value> = frames
            .iter()
            .map(|(_, rel, _)| serde_json::json!({ "file": rel }))
            .collect();

        let mut act_obj = serde_json::json!({
            "id": act_id,
            "label": act_id,
            "category": category,
            "playback": "loop",
            "frameDur": 0.24,
            "dwell": [8, 18],
            "frames": frame_objs,
            "effects": {}
        });

        if let Some(closed_rel) = closed_map.get(&act_id.to_ascii_lowercase()) {
            act_obj["blink"] = serde_json::json!({
                "mode": "frame",
                "closedFile": closed_rel
            });
        } else {
            act_obj["blink"] = serde_json::json!({ "mode": "none" });
        }

        if slot == Some("typing") {
            act_obj["effects"] = serde_json::json!({
                "typingBubbles": { "enabled": true, "origin": [0.5, 0.56] },
                "sweat": { "enabled": true, "origin": [0.5, 0.24] }
            });
        } else if slot == Some("drag") {
            act_obj["effects"] = serde_json::json!({
                "dizzy": { "enabled": true, "origin": [0.5, 0.14] }
            });
        } else if slot == Some("music") {
            act_obj["effects"] = serde_json::json!({
                "notes": { "enabled": true }
            });
        } else if slot == Some("remindThrow") {
            if let Some(pr) = &projectile_rel {
                act_obj["projectile"] = serde_json::json!({
                    "file": pr,
                    "launchFrame": frames.len().saturating_sub(1),
                    "origin": [0.28, 0.3]
                });
            }
        }

        actions.push(act_obj);
    }

    let default_act = bindings
        .get("default")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .or(first_action_id)
        .unwrap_or_else(|| "idle".to_string());
    bindings
        .entry("default".to_string())
        .or_insert_with(|| serde_json::Value::String(default_act.clone()));

    let mut variants = vec![serde_json::json!({ "id": "default", "name": "默认", "dir": "" })];
    if let Ok(rd) = fs::read_dir(dir.join("variants")) {
        let mut sub_names: Vec<String> = rd
            .flatten()
            .filter(|e| e.path().is_dir())
            .filter_map(|e| e.file_name().to_str().map(|s| s.to_string()))
            .collect();
        sub_names.sort();
        for sub in sub_names {
            variants.push(serde_json::json!({
                "id": sanitize_id(&sub, "variant"),
                "name": sub,
                "dir": format!("variants/{}", sub)
            }));
        }
    }

    Ok(serde_json::json!({
        "schemaVersion": 1,
        "id": char_id,
        "name": if display_name.trim().is_empty() { char_id } else { display_name.trim() },
        "version": "1.0.0",
        "avatar": avatar_rel.unwrap_or_default(),
        "defaultScale": 0.35,
        "defaultAction": default_act,
        "canvas": {
            "width": 600,
            "height": 600,
            "anchorX": 300,
            "anchorY": 480,
            "headTopY": 80,
            "feetY": 540
        },
        "variants": variants,
        "bindings": serde_json::Value::Object(bindings),
        "actions": actions
    }))
}

fn copy_dir_filtered(src: &Path, dst: &Path) -> Result<(), String> {
    fs::create_dir_all(dst).map_err(|e| e.to_string())?;
    let rd = fs::read_dir(src).map_err(|e| e.to_string())?;
    for entry in rd.flatten() {
        let sp = entry.path();
        let Some(name) = sp.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if name.starts_with('.') || name == "__MACOSX" {
            continue;
        }
        let dp = dst.join(name);
        if sp.is_dir() {
            copy_dir_filtered(&sp, &dp)?;
        } else if sp.is_file() && has_allowed_ext(&sp, ALLOWED_EXTS) {
            fs::copy(&sp, &dp).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

fn finalize_staged_import(
    root: &Path,
    staged: &Path,
    fallback_name: &str,
) -> Result<CharacterEntry, String> {
    let manifest_path = staged.join("character.json");
    let mut manifest = if manifest_path.exists() {
        let raw = fs::read_to_string(&manifest_path).map_err(|e| e.to_string())?;
        let val: serde_json::Value =
            serde_json::from_str(&raw).map_err(|e| format!("character.json 解析失败: {}", e))?;
        if !val.get("actions").and_then(|v| v.as_array()).map(|a| !a.is_empty()).unwrap_or(false) {
            return Err("character.json 缺少非空的 actions 数组".to_string());
        }
        val
    } else {
        auto_generate_manifest(staged, &sanitize_id(fallback_name, "char"), fallback_name)?
    };

    let raw_id = manifest
        .get("id")
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(fallback_name);
    let final_id = unique_id(root, raw_id);
    if let Some(obj) = manifest.as_object_mut() {
        obj.insert("id".to_string(), serde_json::Value::String(final_id.clone()));
        if !obj.contains_key("name") {
            obj.insert(
                "name".to_string(),
                serde_json::Value::String(fallback_name.to_string()),
            );
        }
    }
    atomic_write_json(&manifest_path, &manifest)?;

    let final_dir = root.join(&final_id);
    if let Err(e) = fs::rename(staged, &final_dir) {
        copy_dir_filtered(staged, &final_dir)?;
        let _ = fs::remove_dir_all(staged);
        let _ = e;
    }
    Ok(read_entry(&final_dir, &final_id))
}

pub fn import_from_folder(root: &Path, src_dir: &Path) -> Result<CharacterEntry, String> {
    if !src_dir.is_dir() {
        return Err("所选路径不是有效文件夹".to_string());
    }
    fs::create_dir_all(root).map_err(|e| e.to_string())?;
    let staged = root.join(format!(".tmp-import-{}", now_millis()));
    let res = (|| {
        copy_dir_filtered(src_dir, &staged)?;
        let fallback = src_dir
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("character");
        finalize_staged_import(root, &staged, fallback)
    })();
    if res.is_err() {
        let _ = fs::remove_dir_all(&staged);
    }
    res
}

fn unwrap_single_root(staged: &Path) -> PathBuf {
    if staged.join("character.json").exists() {
        return staged.to_path_buf();
    }
    let Ok(rd) = fs::read_dir(staged) else {
        return staged.to_path_buf();
    };
    let mut dirs = Vec::new();
    let mut files = 0usize;
    for e in rd.flatten() {
        let p = e.path();
        if let Some(name) = p.file_name().and_then(|n| n.to_str()) {
            if name.starts_with('.') || name == "__MACOSX" {
                continue;
            }
        }
        if p.is_dir() {
            dirs.push(p);
        } else {
            files += 1;
        }
    }
    if files == 0 && dirs.len() == 1 {
        return dirs.remove(0);
    }
    staged.to_path_buf()
}

pub fn import_from_zip(root: &Path, zip_path: &Path) -> Result<CharacterEntry, String> {
    if !zip_path.is_file() {
        return Err("所选 ZIP 文件不存在".to_string());
    }
    fs::create_dir_all(root).map_err(|e| e.to_string())?;
    let file = fs::File::open(zip_path).map_err(|e| e.to_string())?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| format!("无法打开 ZIP: {}", e))?;
    if archive.len() > MAX_ZIP_FILES {
        return Err(format!("ZIP 文件数量过多（上限 {}）", MAX_ZIP_FILES));
    }

    let staged = root.join(format!(".tmp-zip-{}", now_millis()));
    fs::create_dir_all(&staged).map_err(|e| e.to_string())?;

    let res = (|| {
        let mut total_bytes: u64 = 0;
        for i in 0..archive.len() {
            let mut entry = archive.by_index(i).map_err(|e| e.to_string())?;
            let Some(enclosed) = entry.enclosed_name().map(|p| p.to_path_buf()) else {
                continue;
            };
            let first = enclosed.components().next();
            if matches!(first, Some(Component::Normal(os)) if os.to_str() == Some("__MACOSX")) {
                continue;
            }
            let out_path = staged.join(&enclosed);
            if entry.is_dir() {
                fs::create_dir_all(&out_path).map_err(|e| e.to_string())?;
                continue;
            }
            if !has_allowed_ext(&out_path, ALLOWED_EXTS) {
                continue;
            }
            total_bytes = total_bytes.saturating_add(entry.size());
            if total_bytes > MAX_ZIP_BYTES {
                return Err("ZIP 解压体积超过 200MB 上限".to_string());
            }
            if let Some(parent) = out_path.parent() {
                fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
            let mut out_file = fs::File::create(&out_path).map_err(|e| e.to_string())?;
            io::copy(&mut entry, &mut out_file).map_err(|e| e.to_string())?;
        }
        let inner = unwrap_single_root(&staged);
        let fallback = zip_path
            .file_stem()
            .and_then(|n| n.to_str())
            .unwrap_or("character");
        finalize_staged_import(root, &inner, fallback)
    })();

    let _ = fs::remove_dir_all(&staged);
    res
}

fn copy_asset_into_actions(char_dir: &Path, src: &Path, hint: &str) -> Result<String, String> {
    if !src.is_file() {
        return Err(format!("图片文件不存在: {}", src.display()));
    }
    if !has_allowed_ext(src, IMAGE_EXTS) {
        return Err("仅支持 PNG / GIF / WebP / JPG 图片".to_string());
    }
    let actions_dir = char_dir.join("actions");
    fs::create_dir_all(&actions_dir).map_err(|e| e.to_string())?;

    // 若文件本身就在当前角色目录下，直接返回相对路径
    if let (Ok(base_can), Ok(src_can)) = (char_dir.canonicalize(), src.canonicalize()) {
        if let Ok(rel) = src_can.strip_prefix(&base_can) {
            return Ok(rel.to_string_lossy().replace('\\', "/"));
        }
    }

    let ext = src
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("png")
        .to_ascii_lowercase();
    let stem = sanitize_id(
        src.file_stem().and_then(|s| s.to_str()).unwrap_or(hint),
        hint,
    );
    let mut candidate = format!("{}.{}", stem, ext);
    let mut n = 2;
    while actions_dir.join(&candidate).exists() {
        candidate = format!("{}_{}.{}", stem, n, ext);
        n += 1;
    }
    fs::copy(src, actions_dir.join(&candidate)).map_err(|e| e.to_string())?;
    Ok(format!("actions/{}", candidate))
}

pub fn create_blank_character(
    root: &Path,
    name: &str,
    image_paths: Vec<PathBuf>,
) -> Result<CharacterEntry, String> {
    if image_paths.is_empty() {
        return Err("请至少选择一张角色图片".to_string());
    }
    fs::create_dir_all(root).map_err(|e| e.to_string())?;
    let char_id = unique_id(root, name);
    let char_dir = root.join(&char_id);
    let res = (|| {
        fs::create_dir_all(char_dir.join("actions")).map_err(|e| e.to_string())?;
        for (i, p) in image_paths.iter().enumerate() {
            let hint = if i == 0 { "idle" } else { "pose" };
            copy_asset_into_actions(&char_dir, p, hint)?;
        }
        let manifest = auto_generate_manifest(&char_dir, &char_id, name)?;
        atomic_write_json(&char_dir.join("character.json"), &manifest)?;
        Ok(read_entry(&char_dir, &char_id))
    })();
    if res.is_err() {
        let _ = fs::remove_dir_all(&char_dir);
    }
    res
}

pub fn upsert_action(
    root: &Path,
    char_id: &str,
    mut action: serde_json::Value,
    frame_sources: Vec<String>,
    closed_source: Option<String>,
    projectile_source: Option<String>,
    bindings_patch: Option<HashMap<String, bool>>,
) -> Result<CharacterEntry, String> {
    if !is_valid_id(char_id) || char_id == RESERVED_ID {
        return Err("不允许修改内置角色".to_string());
    }
    let char_dir = root.join(char_id);
    let manifest_path = char_dir.join("character.json");
    let raw = fs::read_to_string(&manifest_path).map_err(|e| e.to_string())?;
    let mut manifest: serde_json::Value =
        serde_json::from_str(&raw).map_err(|e| e.to_string())?;

    let act_id = sanitize_id(
        action
            .get("id")
            .and_then(|v| v.as_str())
            .unwrap_or("action"),
        "action",
    );
    if let Some(obj) = action.as_object_mut() {
        obj.insert("id".to_string(), serde_json::Value::String(act_id.clone()));
    }

    // 处理帧图片路径：外部绝对路径拷入 actions/，已有相对路径保留
    if !frame_sources.is_empty() {
        let old_frames = action
            .get("frames")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default();
        let mut new_frames = Vec::with_capacity(frame_sources.len());
        for (idx, src_str) in frame_sources.iter().enumerate() {
            let mut fobj = old_frames
                .get(idx)
                .and_then(|v| v.as_object())
                .cloned()
                .unwrap_or_default();
            let p = Path::new(src_str);
            let rel = if p.is_absolute() {
                copy_asset_into_actions(&char_dir, p, &format!("{}_{}", act_id, idx + 1))?
            } else {
                src_str.replace('\\', "/")
            };
            fobj.insert("file".to_string(), serde_json::Value::String(rel));
            new_frames.push(serde_json::Value::Object(fobj));
        }
        if let Some(obj) = action.as_object_mut() {
            obj.insert("frames".to_string(), serde_json::Value::Array(new_frames));
        }
    }

    if let Some(cs) = closed_source.filter(|s| !s.trim().is_empty()) {
        let p = Path::new(&cs);
        let rel = if p.is_absolute() {
            copy_asset_into_actions(&char_dir, p, &format!("{}_closed", act_id))?
        } else {
            cs.replace('\\', "/")
        };
        action["blink"] = serde_json::json!({
            "mode": "frame",
            "closedFile": rel
        });
    }

    if let Some(ps) = projectile_source.filter(|s| !s.trim().is_empty()) {
        let p = Path::new(&ps);
        let rel = if p.is_absolute() {
            copy_asset_into_actions(&char_dir, p, &format!("{}_fly", act_id))?
        } else {
            ps.replace('\\', "/")
        };
        let mut proj = action
            .get("projectile")
            .and_then(|v| v.as_object())
            .cloned()
            .unwrap_or_default();
        proj.insert("file".to_string(), serde_json::Value::String(rel));
        proj.entry("launchFrame".to_string())
            .or_insert_with(|| serde_json::json!(0));
        proj.entry("origin".to_string())
            .or_insert_with(|| serde_json::json!([0.3, 0.3]));
        action["projectile"] = serde_json::Value::Object(proj);
    }

    let arr = manifest
        .get_mut("actions")
        .and_then(|v| v.as_array_mut())
        .ok_or_else(|| "manifest 缺少 actions 数组".to_string())?;
    if let Some(pos) = arr
        .iter()
        .position(|a| a.get("id").and_then(|v| v.as_str()) == Some(act_id.as_str()))
    {
        arr[pos] = action;
    } else {
        arr.push(action);
    }

    if let Some(patch) = bindings_patch {
        if !manifest.get("bindings").map(|v| v.is_object()).unwrap_or(false) {
            manifest["bindings"] = serde_json::json!({});
        }
        if let Some(bmap) = manifest.get_mut("bindings").and_then(|v| v.as_object_mut()) {
            for (slot, bound) in patch {
                if bound {
                    bmap.insert(slot, serde_json::Value::String(act_id.clone()));
                } else if bmap.get(&slot).and_then(|v| v.as_str()) == Some(act_id.as_str()) {
                    bmap.remove(&slot);
                }
            }
        }
    }

    atomic_write_json(&manifest_path, &manifest)?;
    Ok(read_entry(&char_dir, char_id))
}

pub fn delete_action(
    root: &Path,
    char_id: &str,
    action_id: &str,
) -> Result<CharacterEntry, String> {
    if !is_valid_id(char_id) || char_id == RESERVED_ID {
        return Err("不允许修改内置角色".to_string());
    }
    let char_dir = root.join(char_id);
    let manifest_path = char_dir.join("character.json");
    let raw = fs::read_to_string(&manifest_path).map_err(|e| e.to_string())?;
    let mut manifest: serde_json::Value =
        serde_json::from_str(&raw).map_err(|e| e.to_string())?;

    let arr = manifest
        .get_mut("actions")
        .and_then(|v| v.as_array_mut())
        .ok_or_else(|| "manifest 缺少 actions 数组".to_string())?;
    if arr.len() <= 1 {
        return Err("至少需要保留一个动作".to_string());
    }
    arr.retain(|a| a.get("id").and_then(|v| v.as_str()) != Some(action_id));

    if let Some(bmap) = manifest.get_mut("bindings").and_then(|v| v.as_object_mut()) {
        let keys: Vec<String> = bmap
            .iter()
            .filter_map(|(k, v)| {
                if v.as_str() == Some(action_id) {
                    Some(k.clone())
                } else {
                    None
                }
            })
            .collect();
        for k in keys {
            bmap.remove(&k);
        }
    }

    atomic_write_json(&manifest_path, &manifest)?;
    Ok(read_entry(&char_dir, char_id))
}

pub fn save_manifest(
    root: &Path,
    char_id: &str,
    mut manifest: serde_json::Value,
) -> Result<CharacterEntry, String> {
    if !is_valid_id(char_id) || char_id == RESERVED_ID {
        return Err("不允许直接覆盖内置角色".to_string());
    }
    let char_dir = root.join(char_id);
    fs::create_dir_all(&char_dir).map_err(|e| e.to_string())?;
    if let Some(obj) = manifest.as_object_mut() {
        obj.insert("id".to_string(), serde_json::Value::String(char_id.to_string()));
    }
    atomic_write_json(&char_dir.join("character.json"), &manifest)?;
    monotonic_rev(now_millis(), true);
    Ok(read_entry(&char_dir, char_id))
}

pub fn save_asset_bytes(
    root: &Path,
    char_id: &str,
    rel_path: &str,
    bytes: &[u8],
) -> Result<CharacterEntry, String> {
    if !is_valid_id(char_id) || char_id == RESERVED_ID {
        return Err("不允许直接修改内置角色素材".to_string());
    }
    if bytes.is_empty() || bytes.len() > 32 * 1024 * 1024 {
        return Err("素材体积超出限制（最大 32MB）".to_string());
    }
    let raw_char_dir = root.join(char_id);
    fs::create_dir_all(&raw_char_dir).map_err(|e| e.to_string())?;
    let base = raw_char_dir
        .canonicalize()
        .map_err(|_| "目标角色目录不存在".to_string())?;
    let mut clean_rel = PathBuf::new();
    for seg in rel_path.replace('\\', "/").split('/') {
        if seg.is_empty() || seg == "." {
            continue;
        }
        if seg == ".." {
            return Err("非法素材路径".to_string());
        }
        clean_rel.push(seg);
    }
    if clean_rel.as_os_str().is_empty() || !has_allowed_ext(&clean_rel, IMAGE_EXTS) {
        return Err("仅支持保存 PNG / GIF / WebP / JPG 图片".to_string());
    }
    let target = base.join(&clean_rel);
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        let parent_can = parent.canonicalize().map_err(|e| e.to_string())?;
        if !parent_can.starts_with(&base) {
            return Err("路径越界被拦截".to_string());
        }
    }
    let tmp = target.with_extension(format!("tmp.{}", now_millis()));
    fs::write(&tmp, bytes).map_err(|e| e.to_string())?;
    if fs::rename(&tmp, &target).is_err() {
        fs::write(&target, bytes).map_err(|e| e.to_string())?;
        let _ = fs::remove_file(&tmp);
    }
    monotonic_rev(now_millis(), true);
    Ok(read_entry(&base, char_id))
}

pub fn delete_character(root: &Path, char_id: &str) -> Result<(), String> {
    if !is_valid_id(char_id) || char_id == RESERVED_ID {
        return Err("内置角色不可删除".to_string());
    }
    let Ok(base) = root.canonicalize() else {
        return Err("角色目录不存在".to_string());
    };
    let Ok(target) = base.join(char_id).canonicalize() else {
        return Err("目标角色不存在".to_string());
    };
    if !target.starts_with(&base) || target == base {
        return Err("非法目录".to_string());
    }
    fs::remove_dir_all(&target).map_err(|e| e.to_string())
}

pub fn open_dir_in_os(dir: &Path) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    #[cfg(windows)]
    {
        std::process::Command::new("explorer")
            .arg(dir)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(dir)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(all(not(windows), not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(dir)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}
