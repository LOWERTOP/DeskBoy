// Windows 原生分层窗飞袜辅助：在主宠进程复用已解码贴图，导出紧凑 RGBA + 「啪!」字形一次缓存，
// 避免为扔袜子单独拉起 25MB+ 的 WebView2 进程；多帧动图道具自动返回 null 回退到 sock.js。
import { SKIN_DIRS, DEFAULT_SKIN } from '../config.js';
import { loadMediaFrames } from '../anim_decoder.js';

const BOX = 180;
const spritePayloadCache = new Map();
let paGlyphCache = null;

function uint8ToBase64(bytes) {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function renderPaGlyph(dpr) {
  const d = Math.max(1, Math.min(2, Math.round((dpr || 1) * 4) / 4));
  if (paGlyphCache && paGlyphCache.dpr === d) return paGlyphCache.payload;
  const w = Math.round(96 * d);
  const h = Math.round(72 * d);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  ctx.scale(d, d);
  ctx.font = '900 44px "Microsoft YaHei","PingFang SC",sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 8;
  ctx.strokeStyle = '#c22e00';
  ctx.strokeText('啪!', 48, 36);
  ctx.fillStyle = '#fff3b0';
  ctx.fillText('啪!', 48, 36);
  const imgData = ctx.getImageData(0, 0, w, h);
  const payload = { w, h, rgbaBase64: uint8ToBase64(imgData.data) };
  paGlyphCache = { dpr: d, payload };
  return payload;
}

export async function buildNativeSockPayload(skin, spriteOrUrls, scale) {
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
    sprite = { w: dw, h: dh, rgbaBase64: uint8ToBase64(imgData.data), key };
    if (spritePayloadCache.size >= 8) {
      const oldest = spritePayloadCache.keys().next().value;
      spritePayloadCache.delete(oldest);
    }
    spritePayloadCache.set(key, sprite);
  }
  return {
    sprite,
    paGlyph: renderPaGlyph(dpr),
  };
}
