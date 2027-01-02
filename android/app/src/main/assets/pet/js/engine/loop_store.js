// 本机像素图集按内容复用。缩放、源像素、锚点或微动幅度变化时自动失效。
// 浏览器禁用缓存、配额满时仅使用内存图块，绝不影响角色保存。
import { makeCanvas, releaseCanvas } from '../shared/math.js';

const MAX_ENTRIES = 32;
const MAX_FILE_BYTES = 1024 * 1024;
const COLUMNS = 6;

export async function openLoopStore(image, params) {
  try {
    if (!globalThis.caches || !globalThis.crypto?.subtle || !/^https?:$/.test(location.protocol)) return null;
    const ctx = image.getContext('2d');
    const pixels = ctx.getImageData(0, 0, image.width, image.height).data;
    const info = new TextEncoder().encode(JSON.stringify(params));
    const data = new Uint8Array(info.length + pixels.length);
    data.set(info);
    data.set(pixels, info.length);
    const hash = await crypto.subtle.digest('SHA-256', data);
    const name = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
    const cache = await caches.open('deskboy-motion-v1');
    const key = new URL('/__motion__/' + name, location.origin).href;
    const hit = await cache.match(key);
    const bitmap = hit ? await createImageBitmap(await hit.blob()) : null;
    return { cache, key, bitmap };
  } catch (_) {
    return null;
  }
}

export function readLoopTile(bitmap, i, w, h) {
  if (!bitmap || bitmap.width !== COLUMNS * w || bitmap.height < (Math.floor(i / COLUMNS) + 1) * h) return null;
  const tile = makeCanvas(w, h);
  tile.getContext('2d').drawImage(bitmap, (i % COLUMNS) * w, Math.floor(i / COLUMNS) * h, w, h, 0, 0, w, h);
  return tile;
}

export async function saveLoopStore(store, tiles) {
  if (!store || store.bitmap || !tiles.length) return;
  const { width: w, height: h } = tiles[0];
  if (!w || !h || tiles.some(t => t.width !== w || t.height !== h)) return;
  const sheet = makeCanvas(COLUMNS * w, Math.ceil(tiles.length / COLUMNS) * h);
  try {
    const ctx = sheet.getContext('2d');
    tiles.forEach((tile, i) => ctx.drawImage(tile, (i % COLUMNS) * w, Math.floor(i / COLUMNS) * h));
    const blob = await new Promise(resolve => sheet.toBlob(resolve, 'image/png'));
    if (!blob || blob.size > MAX_FILE_BYTES) return;
    await store.cache.put(store.key, new Response(blob));
    const keys = await store.cache.keys();
    for (const key of keys.slice(0, Math.max(0, keys.length - MAX_ENTRIES))) await store.cache.delete(key);
  } catch (_) {
    // 本地缓存可随时由角色原图重建。
  } finally {
    releaseCanvas(sheet);
  }
}
