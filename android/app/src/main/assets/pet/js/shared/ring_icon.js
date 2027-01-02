// 圆环快捷菜单图标：真图标数据校验/解码 + 矢量兜底种类选择（纯函数，可单测）
// 真图标由 Rust get_path_icon 提取（Windows SHGetFileInfoW），返回 { w, h, rgba }
// 其中 rgba 为 base64 字符串（也兼容 number[]）；失败/未加载/超时一律走矢量兜底，
// 不依赖 emoji 字体，绝不空白。

/** 矢量兜底图标种类：folder / file / globe / plus，任何输入都有结果。 */
export function fallbackIconKind(kind, path) {
  const k = String(kind == null ? '' : kind).toLowerCase();
  const p = String(path == null ? '' : path).trim();
  if (k === 'add') return 'plus';
  if (k === 'stash') return 'box';
  if (k === 'command') return 'gear';
  if (k === 'dir' || k === 'folder') return 'folder';
  if (k === 'url' || /^https?:\/\//i.test(p)) return 'globe';
  // .url 快捷方式文件本身是网址入口，兜底画地球比白纸好认
  if (/\.url$/i.test(p)) return 'globe';
  return 'file';
}

/** 是否值得向 Rust 要真图标：网址/添加/暂存扇区没有本地图标，直接矢量。 */
export function shouldFetchPathIcon(kind, path) {
  const k = String(kind == null ? '' : kind).toLowerCase();
  const p = String(path == null ? '' : path).trim();
  if (!p || k === 'add' || k === 'url' || k === 'stash') return false;
  if (/^https?:\/\//i.test(p)) return false;
  return true;
}

/** 图标缓存键：按路径（同一路径图标不变）；不取图标的返回 null。 */
export function pathIconCacheKey(kind, path) {
  if (!shouldFetchPathIcon(kind, path)) return null;
  return String(path).trim();
}

function validDims(data) {
  if (!data || typeof data !== 'object') return null;
  const w = Number(data.w);
  const h = Number(data.h);
  if (!Number.isInteger(w) || !Number.isInteger(h)) return null;
  if (w < 1 || h < 1 || w > 256 || h > 256) return null;
  return { w, h };
}

/**
 * 校验并解码图标数据为 { w, h, data: Uint8ClampedArray(RGBA) }，不合法返回 null。
 * rgba 支持 base64 字符串或 number[]/Uint8Array；长度必须恰好 w*h*4，
 * 且不能整张全透明（全透明等于空白，宁可走矢量兜底）。
 */
export function decodePathIcon(data) {
  const dims = validDims(data);
  if (!dims) return null;
  const need = dims.w * dims.h * 4;
  let bytes = null;
  const rgba = data.rgba;
  if (typeof rgba === 'string') {
    if (!rgba || rgba.length > need * 2) return null;
    try {
      const bin = atob(rgba);
      if (bin.length !== need) return null;
      bytes = new Uint8ClampedArray(need);
      for (let i = 0; i < need; i++) bytes[i] = bin.charCodeAt(i);
    } catch (_) {
      return null;
    }
  } else if (Array.isArray(rgba) || rgba instanceof Uint8Array || rgba instanceof Uint8ClampedArray) {
    if (rgba.length !== need) return null;
    bytes = new Uint8ClampedArray(need);
    for (let i = 0; i < need; i++) {
      const v = Number(rgba[i]);
      if (!Number.isFinite(v) || v < 0 || v > 255) return null;
      bytes[i] = v;
    }
  } else {
    return null;
  }
  let anyOpaque = false;
  for (let i = 3; i < need; i += 4) {
    if (bytes[i] > 0) { anyOpaque = true; break; }
  }
  if (!anyOpaque) return null;
  return { w: dims.w, h: dims.h, data: bytes };
}

export function isValidPathIcon(data) {
  return decodePathIcon(data) !== null;
}
