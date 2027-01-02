// Windows 原生分层窗飞袜辅助：在主宠进程复用已解码贴图，并用与 sock.js 完全一致的 Canvas 2D
// 烘焙星爆帧表（WebP 压缩一次上传、后续仅传 key 零传输），彻底不拉起 25MB+ WebView2 进程；
// 多帧动图道具自动返回 null 回退到 sock.js。
import { SKIN_DIRS, DEFAULT_SKIN } from '../config.js';
import { loadMediaFrames } from '../anim_decoder.js';
import { SOCK_BOX, impactBucket, renderImpactLayerTo } from '../shared/sock_impact.js';

const BOX = SOCK_BOX;
const spritePayloadCache = new Map();
const uploadedImpactKeys = new Set();
const encodedImpactSheets = new Map();
export function cachedNativeImpactSheet(key) {
  return encodedImpactSheets.get(key) || null;
}

function uint8ToBase64(bytes) {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

export function markNativeImpactUploaded(key) {
  if (!key) return;
  if (uploadedImpactKeys.size >= 4) {
    const oldest = uploadedImpactKeys.values().next().value;
    uploadedImpactKeys.delete(oldest);
  }
  uploadedImpactKeys.add(key);
}

export function buildNativeImpactSheet(scale, perfMode = false) {
  if (typeof document === 'undefined') return null;
  const dpr = Math.max(1, Math.min(2, Math.round((window.devicePixelRatio || 1) * 4) / 4));
  const kBucket = impactBucket(scale);
  const steps = perfMode ? 18 : 28;
  const cellPx = Math.round(BOX * dpr);
  const key = `${kBucket.toFixed(2)}|${cellPx}|${steps}`;
  if (uploadedImpactKeys.has(key) && encodedImpactSheets.has(key)) {
    return { key, sheet: null };
  }
  if (encodedImpactSheets.has(key)) {
    return { key, sheet: encodedImpactSheets.get(key) };
  }
  const cols = 6;
  const rows = Math.ceil(steps / cols);
  const c = document.createElement('canvas');
  c.width = cols * cellPx;
  c.height = rows * cellPx;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  for (let i = 0; i < steps; i++) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    ctx.save();
    ctx.translate(col * cellPx, row * cellPx);
    ctx.scale(dpr, dpr);
    renderImpactLayerTo(ctx, i / steps, kBucket);
    ctx.restore();
  }
  let dataUrl = '';
  try {
    dataUrl = c.toDataURL('image/webp', 0.92);
  } catch (_) {
    dataUrl = '';
  }
  if (!dataUrl || !dataUrl.startsWith('data:image/webp;base64,')) {
    try {
      dataUrl = c.toDataURL('image/png');
    } catch (_) {
      dataUrl = '';
    }
  }
  c.width = 0;
  c.height = 0;
  const comma = dataUrl.indexOf(',');
  if (comma < 0) return null;
  const imageBase64 = dataUrl.slice(comma + 1);
  if (!imageBase64) return null;
  const sheet = { key, cols, frames: steps, cellPx, imageBase64 };
  if (encodedImpactSheets.size >= 4) {
    const oldest = encodedImpactSheets.keys().next().value;
    encodedImpactSheets.delete(oldest);
    uploadedImpactKeys.delete(oldest);
  }
  encodedImpactSheets.set(key, sheet);
  return { key, sheet };
}

export async function buildNativeSockPayload(skin, spriteOrUrls, scale, perfMode = false) {
  if (typeof document === 'undefined' || typeof btoa !== 'function') return null;
  const dpr = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
  const dir = SKIN_DIRS[skin] || SKIN_DIRS[DEFAULT_SKIN];
  const cand = (Array.isArray(spriteOrUrls) ? spriteOrUrls : [spriteOrUrls]).filter(Boolean);
  const key = `${cand.length ? cand.join('|') : dir}|${Math.round((scale || 0.4) * 100)}|${Math.round(dpr * 100)}`;

  let sprite = spritePayloadCache.get(key);
  if (sprite === undefined) {
    const urls = cand.length
      ? [...cand, `assets/${dir}/sockfly.webp`, `assets/${SKIN_DIRS[DEFAULT_SKIN]}/sockfly.webp`]
      : [`assets/${dir}/sockfly.webp`, `assets/${SKIN_DIRS[DEFAULT_SKIN]}/sockfly.webp`];
    const allBundledStatic = cand.length
      ? cand.every(u => /(^|\/)assets\/[^/]+\/.+\.webp(\?|$)/i.test(u))
      : true;
    const media = await loadMediaFrames(urls, '', { staticOnly: allBundledStatic }).catch(() => null);
    if (!media || !media.frames || media.frames.length !== 1) {
      // 多帧动态道具（GIF/APNG/动态WebP）回退到 WebView2 sock.js
      return null;
    }
    const src = media.frames[0].source;
    const sw = src.naturalWidth || src.width || 64;
    const sh = src.naturalHeight || src.height || 64;
    const sc = scale || 0.4;
    const fit = Math.min(1, (BOX * 0.88) / Math.max(1, sw * sc, sh * sc));
    const dw = Math.max(2, Math.round(sw * sc * fit * dpr));
    const dh = Math.max(2, Math.round(sh * sc * fit * dpr));
    const c = document.createElement('canvas');
    c.width = dw;
    c.height = dh;
    const ctx = c.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, 0, 0, dw, dh);
    const imgData = ctx.getImageData(0, 0, dw, dh);
    c.width = 0;
    c.height = 0;
    sprite = { w: dw, h: dh, rgbaBase64: uint8ToBase64(imgData.data), key };
    if (spritePayloadCache.size >= 8) {
      const oldest = spritePayloadCache.keys().next().value;
      spritePayloadCache.delete(oldest);
    }
    spritePayloadCache.set(key, sprite);
  }
  const impact = buildNativeImpactSheet(scale, perfMode);
  if (!impact) return null;
  return {
    sprite,
    impactKey: impact.key,
    impactSheet: impact.sheet,
  };
}
