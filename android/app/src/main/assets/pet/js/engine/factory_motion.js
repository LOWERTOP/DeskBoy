// 出厂图集：只解码当前动作及可预测的下一动作。自定义尺寸超出最高档时交回本机烘焙。
import { loadMediaFrames } from '../anim_decoder.js';
import { LOOP_STEPS } from '../shared/motion_plan.js';

const MAX_BYTES = 25 * 1024 * 1024;
const PREFETCH_BYTES = 4 * 1024 * 1024;
const COLUMNS = 6;

// 正负半波各 15 个非零姿态。性能模式的 30 个采样点直接取同一张表的偶数项。
export function warpCell(index) {
  if (index >= 1 && index <= 15) return index - 1;
  if (index >= 31 && index <= 45) return index - 16;
  return -1;
}

function validPieces(s) {
  if (s.pieces == null) return true;
  if (!s.overlay || !Array.isArray(s.pieces) || s.pieces.length > 12) return false;
  let width = 0;
  for (const p of s.pieces) {
    if (!Array.isArray(p) || p.length !== 4 || !p.every(Number.isInteger)
        || p[0] < 0 || p[1] < 0 || p[2] <= 0 || p[3] <= 0 || p[3] > s.h) return false;
    width += p[2];
  }
  return width === s.w;
}

export function selectFactorySheets(entries, width, height) {
  if (!Array.isArray(entries)) return [];
  let best = Infinity;
  for (const s of entries) {
    if (s?.width >= width && s.height >= height && Math.abs(width / s.width - height / s.height) < 0.015) {
      best = Math.min(best, s.width);
    }
  }
  if (!Number.isFinite(best)) return [];
  return entries.filter(s => s?.width === best && Number.isInteger(s.height) && s.height >= height
    && /^motion_[a-f0-9]{20}\.webp$/.test(s.file)
    && [s.frame,s.region,s.x,s.y,s.w,s.h].every(Number.isInteger)
    && validPieces(s) && s.w > 0 && s.h > 0 && s.w * s.h * 4 * (s.overlay ? 60 : 30) <= MAX_BYTES);
}

function closeAction(entry) {
  for (const img of entry.images.values()) img.close?.();
  entry.images.clear();
  entry.tiles.clear();
}

export function releaseFactoryMotion(engine) {
  if (!engine._factory) return;
  for (const entry of engine._factory.values()) closeAction(entry);
  engine._factory.clear();
}

export function factoryTile(engine, id, frame, region) {
  return engine._factory?.get(id)?.tiles.get(frame + ':' + region);
}

export function primeFactoryMotion(engine, id) {
  if (!id || globalThis.window?.PetBridge || !engine.stage?.toBlob) return;
  const cache = engine._factory ??= new Map();
  if (cache.has(id)) return cache.get(id).ready;
  const meta = engine.getActionMeta(id);
  const sheets = selectFactorySheets(meta?.skinOverrides?.[engine.variantId]?.motionSheets, engine.W, engine.petH);
  for (const [key, old] of cache) {
    if (key !== engine.act && key !== id) {
      cache.delete(key);
      closeAction(old);
    }
  }
  if (!sheets.length) return;
  // 大型多帧音符图集只在切入时加载，不留在待机预取队列里。
  if (id !== engine.act && sheets.reduce((bytes, s) =>
    bytes + s.w * s.h * 4 * (s.overlay ? 60 : 30), 0) > PREFETCH_BYTES) return;
  const entry = { images: new Map(), tiles: new Map() };
  cache.set(id, entry);
  const valid = () => cache.get(id) === entry;
  const loading = new Map();
  let bytes = 0;
  entry.ready = Promise.all(sheets.map(async s => {
    try {
      const cols = COLUMNS, rows = s.overlay ? 10 : 5;
      if (!loading.has(s.file)) {
        const cost = cols * rows * s.w * s.h * 4;
        if (bytes + cost > MAX_BYTES) return;
        bytes += cost;
        const urls = engine._factoryUrls(s.file);
        loading.set(s.file, (async () => {
          const media = await loadMediaFrames(urls, s.file, { staticOnly: true, atlasSize: [s.w * cols, s.h * rows] });
          const source = media?.frames?.[0]?.source;
          if (!source || !valid()) return;
          if ((source.naturalWidth || source.width) !== s.w * cols ||
              (source.naturalHeight || source.height) !== s.h * rows) return;
          const image = typeof createImageBitmap === 'function' ? await createImageBitmap(source) : source;
          if (!valid()) { image.close?.(); return; }
          entry.images.set(s.file, image);
          return image;
        })());
      }
      const image = await loading.get(s.file);
      if (!image || !valid()) return;
      entry.tiles.set(s.frame + ':' + s.region, { ...s, image });
    } catch (_) {
      // 旧角色包、文件缺失或解码失败时，保留原来的本机缓存路径。
    }
  }));
  return entry.ready;
}

// 图集和底图共用同一坐标系。向内取整，避免缩放时把旁边一格画进来。
export function drawFactoryCell(engine, ctx, sheet, cell) {
  if (!sheet || cell < 0 || cell >= (sheet.overlay ? LOOP_STEPS : LOOP_STEPS / 2)) return false;
  const sx = engine.W / sheet.width, sy = engine.petH / sheet.height;
  if (sheet.pieces) {
    let left = (cell % COLUMNS) * sheet.w;
    const top = Math.floor(cell / COLUMNS) * sheet.h;
    for (const [dx,dy,w,h] of sheet.pieces) {
      ctx.drawImage(sheet.image, left, top, w,h,
        Math.round((sheet.x + dx) * sx), engine.headroom + Math.round((sheet.y + dy) * sy),
        Math.max(1, Math.round(w * sx)), Math.max(1, Math.round(h * sy)));
      left += w;
    }
    return true;
  }
  const x = Math.ceil(sheet.x * sx), y = Math.ceil(sheet.y * sy);
  const w = Math.floor((sheet.x + sheet.w) * sx) - x;
  const h = Math.floor((sheet.y + sheet.h) * sy) - y;
  if (w <= 0 || h <= 0) return false;
  const left = (cell % COLUMNS) * sheet.w + x / sx - sheet.x;
  const top = Math.floor(cell / COLUMNS) * sheet.h + y / sy - sheet.y;
  if (!sheet.overlay) ctx.clearRect(x,y,w,h);
  ctx.drawImage(sheet.image, left, top, w / sx, h / sy, x, y + (sheet.overlay ? engine.headroom : 0), w,h);
  return true;
}
