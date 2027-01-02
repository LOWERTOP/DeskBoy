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
    let _g = lock();
    let cur = stash_dir(cfg_path);
    let dest = target.clone().unwrap_or_else(|| default_stash_dir(cfg_path));
    if dest == cur {
        set_dir_override(target);
        return Ok((dest, "存储位置未变化".into()));
    }
    std::fs::create_dir_all(&dest).map_err(|e| format!("无法创建目录 {}：{e}", dest.display()))?;
    // 可写性探针：桌面等位置可能被安全软件拦，先确认能写再迁移/切换
    let probe = dest.join(".dazhuang-write-probe");
    std::fs::write(&probe, b"ok").map_err(|e| format!("目录不可写 {}：{e}", dest.display()))?;
    let _ = std::fs::remove_file(&probe);
    let note = if dest.join("index.json").is_file() {
        "目标目录已有暂存数据，已切换到该目录（原目录文件保留）".to_string()
    } else {
        let mut copied = 0usize;
        if cur.is_dir() {
            let rd = std::fs::read_dir(&cur).map_err(|e| e.to_string())?;
            for entry in rd.flatten() {
                let p = entry.path();
                if !p.is_file() {
                    continue; // dragout/ 等子目录不迁
                }
                let name = entry.file_name();
                std::fs::copy(&p, dest.join(&name))
                    .map_err(|e| format!("迁移 {} 失败：{e}（未切换，原数据完好）", name.to_string_lossy()))?;
                copied += 1;
            }
        }
        if copied > 0 {
            format!("现有条目已迁移到新位置（{copied} 个文件，原目录保留作备份）")
        } else {
            "已切换到新位置，新入箱条目存到这里".to_string()
        }
    };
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

fn load_index(dir: &Path) -> StashIndex {
    // 崩溃恢复：主索引缺失/损坏时依次回退 tmp、bak，整箱不消失
    for name in ["index.json", "index.json.tmp", "index.json.bak"] {
        if let Ok(text) = std::fs::read_to_string(dir.join(name)) {
            if let Ok(idx) = serde_json::from_str(&text) { return idx; }
        }
    }
    StashIndex::default()
}

fn save_index(dir: &Path, idx: &StashIndex) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let tmp = dir.join("index.json.tmp");
    let text = serde_json::to_string(idx).map_err(|e| e.to_string())?;
    std::fs::write(&tmp, text).map_err(|e| e.to_string())?;
    // 先把旧索引转 bak 再换新：任一步崩溃 load_index 都能回退，不丢整箱
    let dst = dir.join("index.json");
    let bak = dir.join("index.json.bak");
    let _ = std::fs::remove_file(&bak);
    let _ = std::fs::rename(&dst, &bak);
    std::fs::rename(&tmp, &dst).map_err(|e| e.to_string())
}

fn remove_item_files(dir: &Path, it: &StashItem) {
    for f in [&it.file, &it.thumb] {
        if !f.is_empty() {
            // 只删 stash 目录内纯文件名，防索引被篡改后误删外部文件
            if Path::new(f).file_name().map(|n| n == f.as_str()).unwrap_or(false) {
                let _ = std::fs::remove_file(dir.join(f));
            }
        }
    }
}

/// 淘汰：与 shared/stash_logic.js evictStashItems 同口径。
fn evict(dir: &Path, idx: &mut StashIndex, text_max: u64, image_max: u64) {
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
            remove_item_files(dir, &it);
        }
    }
    idx.items = keep;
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
        v.retain(|(_, t)| now - t < 600_000);
        v.push((hash, now));
    }
}
pub fn is_suppressed(text: &str) -> bool {
    let hash = hash_bytes(&[b"text:", text.trim().as_bytes()]);
    let m = SUPPRESS.get_or_init(|| Mutex::new(Vec::new()));
    m.lock().map(|v| v.iter().any(|(h, _)| h == &hash)).unwrap_or(false)
}

pub fn add_text(
    cfg_path: &Path,
    raw: &str,
    source: &str,
    text_max: u64,
    image_max: u64,
) -> Result<AddResult, String> {
    let text: String = raw.trim().chars().take(TEXT_LEN_CAP).collect();
    if text.is_empty() {
        return Ok(AddResult::Existing);
    }
    let hash = hash_bytes(&[b"text:", text.as_bytes()]);
    if source == "clipboard" && is_suppressed(&text) {
        return Ok(AddResult::Existing);
    }
    let _g = lock();
    let dir = stash_dir(cfg_path);
    let mut idx = load_index(&dir);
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
    evict(&dir, &mut idx, text_max, image_max);
    save_index(&dir, &idx)?;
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
    let dir = stash_dir(cfg_path);
    let mut idx = load_index(&dir);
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
    evict(&dir, &mut idx, text_max, image_max);
    save_index(&dir, &idx)?;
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
    let dir = stash_dir(cfg_path);
    let idx = load_index(&dir);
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

pub fn get_item(cfg_path: &Path, id: &str) -> Option<StashItem> {
    let _g = lock();
    load_index(&stash_dir(cfg_path))
        .items
        .into_iter()
        .find(|it| it.id == id)
}

/// 抽屉内放大预览（stash22）：按 id 读原图 PNG 转 data URL。
/// 只读单张、设上限防超大图把 IPC/内存撑爆；列表仍只带缩略图。
pub fn image_data_url(cfg_path: &Path, id: &str) -> Result<String, String> {
    const CAP: u64 = 32 * 1024 * 1024;
    let it = get_item(cfg_path, id).ok_or_else(|| "条目不存在".to_string())?;
    if it.kind != "image" || it.file.is_empty() {
        return Err("不是图片条目".into());
    }
    let path = stash_dir(cfg_path).join(&it.file);
    let meta = std::fs::metadata(&path).map_err(|e| e.to_string())?;
    if meta.len() > CAP {
        return Err("图片太大，无法预览".into());
    }
    let bytes = std::fs::read(&path).map_err(|e| e.to_string())?;
    Ok(format!("data:image/png;base64,{}", b64_encode(&bytes)))
}

/// 复制回剪贴板。自己复制回触发的监听靠哈希去重，不会重复入箱/弹提示。
pub fn copy_item(cfg_path: &Path, id: &str) -> Result<(), String> {
    let it = get_item(cfg_path, id).ok_or_else(|| "条目不存在".to_string())?;
    let mut cb = arboard::Clipboard::new().map_err(|e| e.to_string())?;
    if it.kind == "text" {
        cb.set_text(it.text).map_err(|e| e.to_string())
    } else {
        let dir = stash_dir(cfg_path);
        let img = image::open(dir.join(&it.file)).map_err(|e| e.to_string())?;
        let rgba = img.to_rgba8();
        let (w, h) = rgba.dimensions();
        cb.set_image(arboard::ImageData {
            width: w as usize,
            height: h as usize,
            bytes: rgba.into_raw().into(),
        })
        .map_err(|e| e.to_string())
    }
}

pub fn set_pinned(cfg_path: &Path, id: &str, pinned: bool) -> Result<(), String> {
    let _g = lock();
    let dir = stash_dir(cfg_path);
    let mut idx = load_index(&dir);
    if let Some(it) = idx.items.iter_mut().find(|it| it.id == id) {
        it.pinned = pinned;
    }
    save_index(&dir, &idx)
}

pub fn delete_item(cfg_path: &Path, id: &str) -> Result<(), String> {
    let _g = lock();
    let dir = stash_dir(cfg_path);
    let mut idx = load_index(&dir);
    if let Some(pos) = idx.items.iter().position(|it| it.id == id) {
        let it = idx.items.remove(pos);
        remove_item_files(&dir, &it);
    }
    save_index(&dir, &idx)
}

/// 清空（keep_pinned=true 时保留置顶）。
pub fn clear(cfg_path: &Path, keep_pinned: bool) -> Result<(), String> {
    let _g = lock();
    let dir = stash_dir(cfg_path);
    let mut idx = load_index(&dir);
    let mut keep = Vec::new();
    for it in idx.items.drain(..) {
        if keep_pinned && it.pinned {
            keep.push(it);
        } else {
            remove_item_files(&dir, &it);
        }
    }
    idx.items = keep;
    save_index(&dir, &idx)
}

/// 上限变更后立即按新上限淘汰（面板改小上限时调用）。
pub fn apply_limits(cfg_path: &Path, text_max: u64, image_max: u64) {
    let _g = lock();
    let dir = stash_dir(cfg_path);
    let mut idx = load_index(&dir);
    evict(&dir, &mut idx, text_max, image_max);
    let _ = save_index(&dir, &idx);
}

/// 拖出文件清单（stash9）：图片给 stash 目录内原文件真实路径；文字拼一个临时 txt
/// （stash/dragout/，多条以空行分隔）与图片一起按 CF_HDROP 文件列表拖出。
/// 只读条目、不删除不改索引；id 不存在/文件缺失的跳过，全空报错。
pub fn drag_out_files(cfg_path: &Path, ids: &[String]) -> Result<Vec<PathBuf>, String> {
    let _g = lock();
    let dir = stash_dir(cfg_path);
    let idx = load_index(&dir);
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
