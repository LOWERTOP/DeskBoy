// 暂存箱存储层：内容不进 pet.ini，单独 stash/ 目录（index.json + 图片/缩略图文件）。
// 内存只在读写瞬间持有单张图，列表接口只回缩略图 data URL；上限用户自设不钳制，
// 超限删最旧未置顶，置顶永不淘汰。哈希去重：同内容只更新时间，不新增。
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

pub const TEXT_MAX_DEFAULT: u64 = 20;
pub const IMAGE_MAX_DEFAULT: u64 = 10;
const TEXT_LEN_CAP: usize = 20_000; // 单条文字上限（防超大复制撑爆索引），超出截断存储
const IMAGE_PIXEL_CAP: u64 = 40_000_000; // 单图像素上限，防异常尺寸吃内存
const THUMB_MAX: u32 = 240;

#[derive(Clone, Serialize, Deserialize)]
pub struct StashItem {
    pub id: String,
    pub kind: String, // text | image
    pub hash: String,
    pub ts: i64, // ms
    #[serde(default)]
    pub pinned: bool,
    #[serde(default)]
    pub source: String, // clipboard | shot | drop
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub text: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub name: String,
    #[serde(default)]
    pub w: u32,
    #[serde(default)]
    pub h: u32,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub file: String, // 图片文件名（stash 目录内）
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub thumb: String,
}

#[derive(Serialize, Deserialize, Default)]
struct StashIndex {
    items: Vec<StashItem>, // 时间倒序（新→旧）
}

fn lock() -> std::sync::MutexGuard<'static, ()> {
    static L: OnceLock<Mutex<()>> = OnceLock::new();
    L.get_or_init(|| Mutex::new(()))
        .lock()
        .unwrap_or_else(|e| e.into_inner())
}

/// 用户自设存储位置（pet.ini stash_dir，stash15）；None = 默认 pet.ini 同目录 stash/。
/// 密码本 vault.dat 不随此迁移，仍在 pet.ini 同目录。
static DIR_OVERRIDE: OnceLock<Mutex<Option<PathBuf>>> = OnceLock::new();
static DIR_LEASE: Mutex<Option<(PathBuf, std::fs::File)>> = Mutex::new(None);
static DIR_SWITCH: Mutex<()> = Mutex::new(());
pub(crate) fn directory_switch_lock() -> std::sync::MutexGuard<'static, ()> {
    DIR_SWITCH.lock().unwrap_or_else(|e| e.into_inner())
}

fn acquire_dir_lease(dir: &Path) -> Result<(PathBuf, std::fs::File), String> {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let canonical = dir.canonicalize().map_err(|e| e.to_string())?;
    let mut opts = std::fs::OpenOptions::new();
    opts.read(true).write(true).create(true);
    #[cfg(windows)] {
        use std::os::windows::fs::OpenOptionsExt;
        // Deny all sharing for the lifetime of the handle, released automatically on exit/crash.
        opts.share_mode(0);
    }
    let file = opts.open(canonical.join(".dazhuang-stash.lock"))
        .map_err(|e| format!("暂存目录正在被其他实例使用或不可写: {e}"))?;
    #[cfg(unix)] {
        use std::os::fd::AsRawFd;
        extern "C" { fn flock(fd: i32, operation: i32) -> i32; }
        if unsafe { flock(file.as_raw_fd(), 2 | 4) } != 0 {
            return Err("暂存目录正在被其他实例使用".into());
        }
    }
    Ok((canonical, file))
}

// Must be called while holding lock(). Never silently switch to a different folder
// when a directory is busy: the UI must be able to show the error.
fn leased_dir(cfg_path: &Path) -> Result<PathBuf, String> {
    let dir = stash_dir(cfg_path);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let canonical = dir.canonicalize().map_err(|e| e.to_string())?;
    let mut lease = DIR_LEASE.lock().unwrap_or_else(|e| e.into_inner());
    if lease.as_ref().map(|(p, _)| p == &canonical).unwrap_or(false) { return Ok(canonical); }
    *lease = Some(acquire_dir_lease(&canonical)?);
    Ok(canonical)
}

fn valid_image_filename(name: &str) -> bool {
    let stem = name.strip_suffix(".thumb.png").or_else(|| name.strip_suffix(".png"));
    stem.and_then(|v| v.strip_prefix('i'))
        .is_some_and(|id| id.len() == 16 && id.bytes().all(|c| c.is_ascii_hexdigit()))
}

fn validate_index_names(index: &StashIndex) -> Result<(), String> {
    for item in &index.items {
        if item.kind != "image" { continue; }
        for name in [&item.file, &item.thumb] {
            if !valid_image_filename(name) {
                return Err(format!("暂存图片路径无效: {}", item.id));
            }
        }
    }
    Ok(())
}

fn validate_index_files(dir: &Path, index: &StashIndex) -> Result<(), String> {
    validate_index_names(index)?;
    for item in &index.items {
        if item.kind != "image" { continue; }
        for name in [&item.file, &item.thumb] {
            if !dir.join(name).is_file() {
                return Err(format!("暂存图片文件缺失: {}，请先删除该条目再迁移", item.id));
            }
        }
    }
    Ok(())
}

fn copy_new_or_identical(src: &Path, dst: &Path) -> Result<(), String> {
    use std::io::{Read, Write};
    if dst.exists() {
        // A retry after interruption can reuse identical orphan files, but never overwrite an unrelated file.
        let mut a = std::fs::File::open(src).map_err(|e| e.to_string())?;
        let mut b = std::fs::File::open(dst).map_err(|e| e.to_string())?;
        if a.metadata().map_err(|e| e.to_string())?.len() != b.metadata().map_err(|e| e.to_string())?.len() {
            return Err("目标有不同的同名文件，拒绝覆盖".into());
        }
        let mut x = [0u8; 8192]; let mut y = [0u8; 8192];
        loop {
            let n = a.read(&mut x).map_err(|e| e.to_string())?;
            b.read_exact(&mut y[..n]).map_err(|e| e.to_string())?;
            if x[..n] != y[..n] { return Err("目标有不同的同名文件，拒绝覆盖".into()); }
            if n == 0 { return Ok(()); }
        }
    }
    let mut input = std::fs::File::open(src).map_err(|e| e.to_string())?;
    // No final filename is published until the whole file has been copied and synced.
    static COPY_SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let temp = dst.with_extension(format!("migrate.{}.{}", std::process::id(),
        COPY_SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed)));
    let result = (|| -> Result<(), String> {
        let mut output = std::fs::OpenOptions::new().write(true).create_new(true).open(&temp)
            .map_err(|e| e.to_string())?;
        std::io::copy(&mut input, &mut output).map_err(|e| e.to_string())?;
        output.flush().map_err(|e| e.to_string())?;
        output.sync_all().map_err(|e| e.to_string())?;
        drop(output);
        // Hard-link publishes without overwriting even if a non-cooperating app creates dst.
        if std::fs::hard_link(&temp, dst).is_err() {
            // FAT/exFAT/remote volumes may not support hard links. create_new never overwrites.
            let mut complete = std::fs::File::open(&temp).map_err(|e| e.to_string())?;
            let mut output = std::fs::OpenOptions::new().write(true).create_new(true).open(dst)
                .map_err(|e| e.to_string())?;
            let copied = std::io::copy(&mut complete, &mut output).and_then(|_| output.sync_all());
            drop(output);
            if let Err(e) = copied {
                let _ = std::fs::remove_file(dst);
                return Err(e.to_string());
            }
        }
        Ok(())
    })();
    let _ = std::fs::remove_file(&temp);
    result
}

pub fn set_dir_override(dir: Option<PathBuf>) {
    let m = DIR_OVERRIDE.get_or_init(|| Mutex::new(None));
    if let Ok(mut v) = m.lock() {
        *v = dir.filter(|d| !d.as_os_str().is_empty());
    }
}

pub fn default_stash_dir(cfg_path: &Path) -> PathBuf {
    cfg_path
        .parent()
        .map(|d| d.join("stash"))
        .unwrap_or_else(|| PathBuf::from("stash"))
}

pub fn stash_dir(cfg_path: &Path) -> PathBuf {
    if let Some(m) = DIR_OVERRIDE.get() {
        if let Ok(v) = m.lock() {
            if let Some(d) = &*v {
                return d.clone();
            }
        }
    }
    default_stash_dir(cfg_path)
}

/// 切换存储位置（stash15）：目标已有 index.json 就直接切换到那份数据；
/// 目标为空则把现有条目文件（索引+图片+缩略图）复制过去再切换。
/// 原目录文件一律保留不删，任何一步失败不切换、不丢数据。
/// 全程持锁，剪贴板监听/拖入不会在迁移中途写进旧目录。
/// 返回 (生效目录, 给用户看的说明)。
pub fn migrate_dir(
    cfg_path: &Path,
    target: Option<PathBuf>,
) -> Result<(PathBuf, String), String> {
    let _switch = directory_switch_lock();
    let _g = lock();
    let dest = target.clone().unwrap_or_else(|| default_stash_dir(cfg_path));
    std::fs::create_dir_all(&dest).map_err(|e| e.to_string())?;
    let dest = dest.canonicalize().map_err(|e| e.to_string())?;
    // The current directory may be busy in another instance or damaged; that
    // must not block switching away to a destination that already has data.
    // Only the copy-out path needs the current directory's lease.
    let cur_path = stash_dir(cfg_path);
    let _ = std::fs::create_dir_all(&cur_path);
    let cur_canon = cur_path.canonicalize().unwrap_or_else(|_| cur_path.clone());
    let mut new_lease = None;
    let note = if cur_canon == dest {
        let _ = leased_dir(cfg_path)?;
        "存储位置未变化".to_string()
    } else {
        new_lease = Some(acquire_dir_lease(&dest)?);
        if dest.join("index.json").exists() {
            let text = std::fs::read_to_string(dest.join("index.json")).map_err(|e| e.to_string())?;
            let index: StashIndex = serde_json::from_str(&text).map_err(|e| e.to_string())?;
            validate_index_names(&index)?;
            "目标已有暂存数据，原目录文件保留".to_string()
        } else if leased_dir(cfg_path).is_err()
            || load_index_checked(&cur_canon).is_err() {
            // Current directory is busy in another instance or its index is
            // unreadable: switching to a fresh empty directory is the UI
            // recovery path. Original files are left untouched.
            save_index(&dest, &StashIndex::default())?;
            "原暂存目录不可用，已切换到空目录，原文件保留".to_string()
        } else {
            let cur = leased_dir(cfg_path)?;
            let index = load_index_checked(&cur)?;
            validate_index_files(&cur, &index)?;
            for item in &index.items {
                if item.kind == "image" {
                    for name in [&item.file, &item.thumb] {
                        copy_new_or_identical(&cur.join(name), &dest.join(name))?;
                    }
                }
            }
            validate_index_files(&dest, &index)?;
            // Index is published last. A partial copy is not a valid destination.
            save_index(&dest, &index)?;
            "现有条目已迁移，原目录保留作备份".to_string()
        }
    };
    let value = target.as_ref().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default();
    let current = crate::config::read(cfg_path);
    crate::config::write(cfg_path, &crate::config::ini_set(&current, "pet", "stash_dir", &value))?;
    // Only after config succeeds publish the new in-memory location and lease.
    if let Some(lease) = new_lease {
        *DIR_LEASE.lock().unwrap_or_else(|e| e.into_inner()) = Some(lease);
    }
    set_dir_override(target);
    Ok((dest, note))
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn hash_bytes(parts: &[&[u8]]) -> String {
    let mut h = Sha256::new();
    for p in parts {
        h.update(p);
    }
    hex::encode(h.finalize())
}

fn load_index_checked(dir: &Path) -> Result<StashIndex, String> {
    let mut present = false;
    for name in ["index.json", "index.json.tmp", "index.json.bak"] {
        let path = dir.join(name);
        match std::fs::read_to_string(&path) {
            Ok(text) => {
                present = true;
                if let Ok(idx) = serde_json::from_str::<StashIndex>(&text) {
                    // A single missing image file must not lock the whole stash:
                    // text items stay usable and the broken entry can be deleted
                    // from the UI. File existence is enforced only on migration.
                    if validate_index_names(&idx).is_ok() { return Ok(idx); }
                }
            }
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
            Err(err) => return Err(err.to_string()),
        }
    }
    if present { return Err("暂存索引或图片损坏，未覆盖原文件".into()); }
    Ok(StashIndex::default())
}

fn save_index(dir: &Path, idx: &StashIndex) -> Result<(), String> {
    let text = serde_json::to_vec(idx).map_err(|e| e.to_string())?;
    crate::vault::write_private(&dir.join("index.json"), &text)?;
    // Keep the backup at the committed generation, not a stale plaintext/history index.
    // Never delete referenced image files if the backup cannot be committed.
    crate::vault::write_private(&dir.join("index.json.bak"), &text)?;
    let _ = std::fs::remove_file(dir.join("index.json.tmp"));
    Ok(())
}

fn remove_item_files(dir: &Path, it: &StashItem) {
    for f in [&it.file, &it.thumb] {
        if !f.is_empty() {
            // 只删 stash 目录内纯文件名，防索引被篡改后误删外部文件
            if valid_image_filename(f) {
                let _ = std::fs::remove_file(dir.join(f));
            }
        }
    }
}

/// 淘汰：与 shared/stash_logic.js evictStashItems 同口径。
fn evict(idx: &mut StashIndex, text_max: u64, image_max: u64) -> Vec<StashItem> {
    let mut removed = Vec::new();
    let (mut nt, mut ni) = (0u64, 0u64);
    let mut keep = Vec::with_capacity(idx.items.len());
    for it in idx.items.drain(..) {
        if it.pinned {
            keep.push(it);
            continue;
        }
        let (count, max) = if it.kind == "image" {
            ni += 1;
            (ni, image_max)
        } else {
            nt += 1;
            (nt, text_max)
        };
        if count <= max {
            keep.push(it);
        } else {
            removed.push(it);
        }
    }
    idx.items = keep;
    removed
}

fn commit_removed(dir: &Path, idx: &StashIndex, removed: &[StashItem]) -> Result<(), String> {
    save_index(dir, idx)?;
    for item in removed {
        if !idx.items.iter().any(|kept| kept.file == item.file && !item.file.is_empty()
            || kept.thumb == item.thumb && !item.thumb.is_empty()) {
            remove_item_files(dir, item);
        }
    }
    Ok(())
}

pub enum AddResult {
    New(StashItem),
    Existing, // 去重命中：只更新时间，调用方不弹提示（自己复制回也走这条）
}

fn touch_existing(idx: &mut StashIndex, hash: &str) -> bool {
    if let Some(pos) = idx.items.iter().position(|it| it.hash == hash) {
        let mut it = idx.items.remove(pos);
        it.ts = now_ms();
        idx.items.insert(0, it);
        true
    } else {
        false
    }
}

/// 密码本复制抑制：登记过的文本哈希不入暂存箱（防密码回流明文箱），10 分钟过期。
static SUPPRESS: OnceLock<Mutex<Vec<(String, i64)>>> = OnceLock::new();
pub fn suppress_text(text: &str) {
    let hash = hash_bytes(&[b"text:", text.trim().as_bytes()]);
    let m = SUPPRESS.get_or_init(|| Mutex::new(Vec::new()));
    if let Ok(mut v) = m.lock() {
        let now = now_ms();
        v.retain(|(_, t)| now - t < 600_000 && now >= *t);
        v.push((hash, now));
    }
}
pub fn is_suppressed(text: &str) -> bool {
    let hash = hash_bytes(&[b"text:", text.trim().as_bytes()]);
    let m = SUPPRESS.get_or_init(|| Mutex::new(Vec::new()));
    m.lock().map(|mut v| {
        let now = now_ms();
        v.retain(|(_, t)| now >= *t && now - t < 600_000);
        v.iter().any(|(h, _)| h == &hash)
    }).unwrap_or(false)
}

pub fn add_text(
    cfg_path: &Path,
    raw: &str,
    source: &str,
    text_max: u64,
    image_max: u64,
) -> Result<AddResult, String> {
    if source == "clipboard" && is_suppressed(raw) { return Ok(AddResult::Existing); }
    let text: String = raw.trim().chars().take(TEXT_LEN_CAP).collect();
    if text.is_empty() {
        return Ok(AddResult::Existing);
    }
    let hash = hash_bytes(&[b"text:", text.as_bytes()]);
    if source == "clipboard" && is_suppressed(&text) {
        return Ok(AddResult::Existing);
    }
    let _g = lock();
    let dir = leased_dir(cfg_path)?;
    let mut idx = load_index_checked(&dir)?;
    if touch_existing(&mut idx, &hash) {
        save_index(&dir, &idx)?;
        return Ok(AddResult::Existing);
    }
    let item = StashItem {
        id: format!("t{}", &hash[..16]),
        kind: "text".into(),
        hash,
        ts: now_ms(),
        pinned: false,
        source: source.into(),
        text,
        name: String::new(),
        w: 0,
        h: 0,
        file: String::new(),
        thumb: String::new(),
    };
    idx.items.insert(0, item.clone());
    let removed = evict(&mut idx, text_max, image_max);
    commit_removed(&dir, &idx, &removed)?;
    Ok(AddResult::New(item))
}

pub(crate) fn encode_png(w: u32, h: u32, rgba: &[u8]) -> Result<Vec<u8>, String> {
    let img = image::RgbaImage::from_raw(w, h, rgba.to_vec())
        .ok_or_else(|| "图片数据长度不符".to_string())?;
    let mut buf = std::io::Cursor::new(Vec::new());
    image::DynamicImage::ImageRgba8(img)
        .write_to(&mut buf, image::ImageFormat::Png)
        .map_err(|e| e.to_string())?;
    Ok(buf.into_inner())
}

fn thumb_png(w: u32, h: u32, rgba: &[u8]) -> Result<Vec<u8>, String> {
    let img = image::RgbaImage::from_raw(w, h, rgba.to_vec())
        .ok_or_else(|| "图片数据长度不符".to_string())?;
    let dyn_img = image::DynamicImage::ImageRgba8(img);
    let thumb = dyn_img.thumbnail(THUMB_MAX, THUMB_MAX);
    let mut buf = std::io::Cursor::new(Vec::new());
    thumb
        .write_to(&mut buf, image::ImageFormat::Png)
        .map_err(|e| e.to_string())?;
    Ok(buf.into_inner())
}

pub fn add_image_rgba(
    cfg_path: &Path,
    w: u32,
    h: u32,
    rgba: &[u8],
    source: &str,
    name: &str,
    text_max: u64,
    image_max: u64,
) -> Result<AddResult, String> {
    if w == 0 || h == 0 || (w as u64) * (h as u64) > IMAGE_PIXEL_CAP {
        return Err("图片尺寸异常".into());
    }
    if rgba.len() != (w as usize) * (h as usize) * 4 {
        return Err("图片数据长度不符".into());
    }
    let hash = hash_bytes(&[b"image:", &w.to_le_bytes(), &h.to_le_bytes(), rgba]);
    let _g = lock();
    let dir = leased_dir(cfg_path)?;
    let mut idx = load_index_checked(&dir)?;
    if touch_existing(&mut idx, &hash) {
        save_index(&dir, &idx)?;
        return Ok(AddResult::Existing);
    }
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let stem = format!("i{}", &hash[..16]);
    let file = format!("{stem}.png");
    let thumb = format!("{stem}.thumb.png");
    std::fs::write(dir.join(&file), encode_png(w, h, rgba)?).map_err(|e| e.to_string())?;
    if let Err(e) = std::fs::write(dir.join(&thumb), thumb_png(w, h, rgba)?) {
        let _ = std::fs::remove_file(dir.join(&file));
        return Err(e.to_string());
    }
    let item = StashItem {
        id: stem,
        kind: "image".into(),
        hash,
        ts: now_ms(),
        pinned: false,
        source: source.into(),
        text: String::new(),
        name: name.to_string(),
        w,
        h,
        file,
        thumb,
    };
    idx.items.insert(0, item.clone());
    let removed = evict(&mut idx, text_max, image_max);
    commit_removed(&dir, &idx, &removed)?;
    Ok(AddResult::New(item))
}

/// 拖入图片文件：png/jpg/bmp/gif/webp 解码后统一存 PNG（gif/webp 动画取首帧；
/// 复制回剪贴板/拖出/直达粘贴都走存好的 PNG，与其他格式同口径）。
pub fn add_image_file(
    cfg_path: &Path,
    path: &Path,
    text_max: u64,
    image_max: u64,
) -> Result<AddResult, String> {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();
    if !["png", "jpg", "jpeg", "bmp", "gif", "webp"].contains(&ext.as_str()) {
        return Err(format!("不支持的图片格式 .{ext}（支持 png/jpg/bmp/gif/webp）"));
    }
    let meta = std::fs::metadata(path).map_err(|e| e.to_string())?;
    if meta.len() > 32 * 1024 * 1024 {
        return Err("图片文件过大（>32MB）".into());
    }
    let img = image::open(path).map_err(|e| format!("图片读取失败: {e}"))?;
    let rgba = img.to_rgba8();
    let (w, h) = rgba.dimensions();
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();
    add_image_rgba(cfg_path, w, h, rgba.as_raw(), "drop", &name, text_max, image_max)
}

pub(crate) fn b64_encode(data: &[u8]) -> String {
    const T: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(data.len().div_ceil(3) * 4);
    for chunk in data.chunks(3) {
        let b = [chunk[0], *chunk.get(1).unwrap_or(&0), *chunk.get(2).unwrap_or(&0)];
        out.push(T[(b[0] >> 2) as usize] as char);
        out.push(T[(((b[0] & 3) << 4) | (b[1] >> 4)) as usize] as char);
        out.push(if chunk.len() > 1 {
            T[(((b[1] & 15) << 2) | (b[2] >> 6)) as usize] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            T[(b[2] & 63) as usize] as char
        } else {
            '='
        });
    }
    out
}

/// 列表：图片只带缩略图 data URL（原图不进内存/不进 IPC），文字带全文。
pub fn list_json(cfg_path: &Path) -> serde_json::Value {
    let _g = lock();
    let dir = match leased_dir(cfg_path) {
        Ok(d) => d,
        Err(err) => return serde_json::json!({"items": [], "dir": stash_dir(cfg_path), "error": err}),
    };
    let idx = match load_index_checked(&dir) {
        Ok(index) => index,
        Err(err) => return serde_json::json!({"items": [], "dir": dir, "error": err}),
    };
    let items: Vec<serde_json::Value> = idx
        .items
        .iter()
        .map(|it| {
            let thumb_url = if it.kind == "image" && !it.thumb.is_empty() {
                std::fs::read(dir.join(&it.thumb))
                    .map(|b| format!("data:image/png;base64,{}", b64_encode(&b)))
                    .unwrap_or_default()
            } else {
                String::new()
            };
            serde_json::json!({
                "id": it.id, "kind": it.kind, "ts": it.ts, "pinned": it.pinned,
                "source": it.source, "text": it.text, "name": it.name,
                "w": it.w, "h": it.h, "thumb": thumb_url,
            })
        })
        .collect();
    serde_json::json!({ "items": items, "dir": dir.to_string_lossy() })
}

fn get_item(dir: &Path, id: &str) -> Result<StashItem, String> {
    load_index_checked(dir)?.items.into_iter().find(|it| it.id == id)
        .ok_or_else(|| "条目不存在".to_string())
}

/// 抽屉内放大预览（stash22）：按 id 读原图 PNG 转 data URL。
/// 只读单张、设上限防超大图把 IPC/内存撑爆；列表仍只带缩略图。
pub fn image_data_url(cfg_path: &Path, id: &str) -> Result<String, String> {
    const CAP: u64 = 32 * 1024 * 1024;
    let _g = lock();
    let dir = leased_dir(cfg_path)?;
    let it = get_item(&dir, id)?;
    if it.kind != "image" || it.file.is_empty() {
        return Err("不是图片条目".into());
    }
    let path = dir.join(&it.file);
    let meta = std::fs::metadata(&path).map_err(|e| e.to_string())?;
    if meta.len() > CAP {
        return Err("图片太大，无法预览".into());
    }
    let bytes = std::fs::read(&path).map_err(|e| e.to_string())?;
    Ok(format!("data:image/png;base64,{}", b64_encode(&bytes)))
}

/// 复制回剪贴板。自己复制回触发的监听靠哈希去重，不会重复入箱/弹提示。
pub fn copy_item(cfg_path: &Path, id: &str) -> Result<Option<u32>, String> {
    let _g = lock();
    let dir = leased_dir(cfg_path)?;
    let it = get_item(&dir, id)?;
    let mut cb = arboard::Clipboard::new().map_err(|e| e.to_string())?;
    if it.kind == "text" {
        cb.set_text(it.text.clone()).map_err(|e| e.to_string())?;
        #[cfg(windows)] {
            let sequence = crate::platform::clipboard_sequence();
            let same = cb.get_text().map(|text| text == it.text).unwrap_or(false);
            return Ok((same && sequence != 0 && sequence == crate::platform::clipboard_sequence()).then_some(sequence));
        }
    } else {
        let img = image::open(dir.join(&it.file)).map_err(|e| e.to_string())?;
        let rgba = img.to_rgba8();
        let (w, h) = rgba.dimensions();
        let bytes = rgba.into_raw();
        cb.set_image(arboard::ImageData { width: w as usize, height: h as usize,
            bytes: std::borrow::Cow::Borrowed(&bytes) }).map_err(|e| e.to_string())?;
        #[cfg(windows)] {
            let sequence = crate::platform::clipboard_sequence();
            let same = cb.get_image().map(|img| img.width == w as usize && img.height == h as usize
                && img.bytes.as_ref() == bytes.as_slice()).unwrap_or(false);
            return Ok((same && sequence != 0 && sequence == crate::platform::clipboard_sequence()).then_some(sequence));
        }
    }
    #[allow(unreachable_code)]
    Ok(None)
}

pub fn set_pinned(cfg_path: &Path, id: &str, pinned: bool) -> Result<(), String> {
    let _g = lock();
    let dir = leased_dir(cfg_path)?;
    let mut idx = load_index_checked(&dir)?;
    if let Some(it) = idx.items.iter_mut().find(|it| it.id == id) {
        it.pinned = pinned;
    }
    save_index(&dir, &idx)
}

pub fn delete_item(cfg_path: &Path, id: &str) -> Result<(), String> {
    let _g = lock();
    let dir = leased_dir(cfg_path)?;
    let mut idx = load_index_checked(&dir)?;
    if let Some(pos) = idx.items.iter().position(|it| it.id == id) {
        let it = idx.items.remove(pos);
        commit_removed(&dir, &idx, &[it])
    } else { Ok(()) }
}

/// 清空（keep_pinned=true 时保留置顶）。
pub fn clear(cfg_path: &Path, keep_pinned: bool) -> Result<(), String> {
    let _g = lock();
    let dir = leased_dir(cfg_path)?;
    let mut idx = load_index_checked(&dir)?;
    let mut keep = Vec::new();
    let mut removed = Vec::new();
    for it in idx.items.drain(..) {
        if keep_pinned && it.pinned {
            keep.push(it);
        } else {
            removed.push(it);
        }
    }
    idx.items = keep;
    if removed.is_empty() { Ok(()) } else { commit_removed(&dir, &idx, &removed) }
}

/// 上限变更后立即按新上限淘汰（面板改小上限时调用）。
pub fn apply_limits(cfg_path: &Path, text_max: u64, image_max: u64) {
    let _g = lock();
    let Ok(dir) = leased_dir(cfg_path) else { return; };
    let Ok(mut idx) = load_index_checked(&dir) else { return; };
    let removed = evict(&mut idx, text_max, image_max);
    if !removed.is_empty() { let _ = commit_removed(&dir, &idx, &removed); }
}

/// 拖出文件清单（stash9）：图片给 stash 目录内原文件真实路径；文字拼一个临时 txt
/// （stash/dragout/，多条以空行分隔）与图片一起按 CF_HDROP 文件列表拖出。
/// 只读条目、不删除不改索引；id 不存在/文件缺失的跳过，全空报错。
pub fn drag_out_files(cfg_path: &Path, ids: &[String]) -> Result<Vec<PathBuf>, String> {
    let _g = lock();
    let dir = leased_dir(cfg_path)?;
    let idx = load_index_checked(&dir)?;
    let mut files: Vec<PathBuf> = Vec::new();
    let mut texts: Vec<String> = Vec::new();
    for id in ids {
        let Some(it) = idx.items.iter().find(|it| &it.id == id) else { continue };
        if it.kind == "image" {
            // 只认 stash 目录内纯文件名，防索引被篡改后拖出外部文件
            if !it.file.is_empty()
                && Path::new(&it.file).file_name().map(|n| n == it.file.as_str()).unwrap_or(false)
            {
                let p = dir.join(&it.file);
                if p.is_file() { files.push(p); }
            }
        } else if !it.text.is_empty() {
            texts.push(it.text.clone());
        }
    }
    if !texts.is_empty() {
        let out_dir = dir.join("dragout");
        std::fs::create_dir_all(&out_dir).map_err(|e| e.to_string())?;
        // 旧临时 txt 只保留最近 20 个，防无限堆积
        if let Ok(rd) = std::fs::read_dir(&out_dir) {
            let mut old: Vec<PathBuf> = rd.flatten().map(|e| e.path())
                .filter(|p| p.extension().map(|e| e == "txt").unwrap_or(false)).collect();
            old.sort();
            while old.len() >= 20 {
                let _ = std::fs::remove_file(old.remove(0));
            }
        }
        let p = out_dir.join(format!("暂存文字-{}.txt", now_ms()));
        std::fs::write(&p, texts.join("\n\n")).map_err(|e| e.to_string())?;
        files.push(p);
    }
    if files.is_empty() {
        return Err("没有可拖出的条目（可能已被删除）".into());
    }
    // CF_HDROP 必须是绝对路径：相对路径到目标进程按其 cwd 解析会丢文件（stash10）
    let files = files.into_iter()
        .map(|p| std::path::absolute(&p).unwrap_or(p))
        .collect();
    Ok(files)
}


#[cfg(test)]
mod audit_regression {
    use super::*;
    #[test]
    fn expired_suppression_and_recoverable_index() {
        let dummy = "test-only-never-a-real-password";
        SUPPRESS.get_or_init(|| Mutex::new(Vec::new())).lock().unwrap()
            .push((hash_bytes(&[b"text:", dummy.as_bytes()]), now_ms() - 600_001));
        assert!(!is_suppressed(dummy));
        suppress_text(dummy);
        assert!(is_suppressed(dummy));

        let dir = std::env::temp_dir().join(format!("deskboy-audit-index-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let empty = StashIndex::default();
        save_index(&dir, &empty).unwrap();
        assert!(load_index_checked(&dir).unwrap().items.is_empty());
        std::fs::write(dir.join("index.json"), b"broken").unwrap();
        assert!(load_index_checked(&dir).unwrap().items.is_empty());
        std::fs::write(dir.join("index.json.bak"), b"broken").unwrap();
        assert!(load_index_checked(&dir).is_err());
        // One missing image file must not lock text items out of the stash.
        let mut idx = StashIndex::default();
        idx.items.push(serde_json::from_value(serde_json::json!({
            "id": "t1", "kind": "text", "hash": "h1", "ts": 1, "text": "keep me"
        })).unwrap());
        idx.items.push(serde_json::from_value(serde_json::json!({
            "id": "i1", "kind": "image", "hash": "h2", "ts": 2,
            "file": "i0123456789abcdef.png",
            "thumb": "i0123456789abcdef.thumb.png"
        })).unwrap());
        save_index(&dir, &idx).unwrap();
        let loaded = load_index_checked(&dir).unwrap();
        assert_eq!(loaded.items.len(), 2);
        assert!(validate_index_files(&dir, &loaded).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn migration_refuses_unrelated_names_and_incomplete_images() {
        let dir = std::env::temp_dir().join(format!("deskboy-audit-copy-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let a = dir.join("a");
        let b = dir.join("b");
        std::fs::write(&a, "wanted").unwrap();
        std::fs::write(&b, "unrelated").unwrap();
        assert!(copy_new_or_identical(&a, &b).is_err());
        assert_eq!(std::fs::read_to_string(&b).unwrap(), "unrelated");
        assert!(!valid_image_filename("../unrelated.png"));
        assert!(valid_image_filename("i0123456789abcdef.thumb.png"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
