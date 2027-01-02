// 常开的循环特效只依赖选框与相位。动态文字、拖拽残影和事件触发效果走原绘制路径。
import { drawMicroFxRegion, fxRegionActive, isMicroOverlayFxMode, resolveFxTrigger } from '../shared/micro_fx.js';
import { makeCanvas, releaseCanvas, clamp } from '../shared/math.js';
import { perfParticleDensity } from '../shared/perf_mode.js';
import { computeOpaqueBounds } from '../matting.js';
import { factoryTile, drawFactoryCell } from './factory_motion.js';
import { idleTurn } from './frame_cache.js';

const MAX_BYTES = 4 * 1024 * 1024;

export function releaseOverlayMap(overlays) {
  if (!overlays || typeof overlays.values !== 'function') return;
  for (const byFrame of overlays.values()) {
    if (!byFrame || typeof byFrame.values !== 'function') continue;
    for (const loop of byFrame.values()) {
      for (const t of loop?.tiles || []) releaseCanvas(t?.image);
    }
    byFrame.clear();
  }
  overlays.clear();
}

function overlaySheet(engine, region, idx) {
  if (!engine._factory?.size || (engine.perfMode && !['notes','zzz'].includes(region.mode))) return;
  const meta = engine.getActionMeta(engine.act);
  const cfg = engine._effMicroCfg(meta, meta.effects?.microMotion, idx);
  const index = cfg?.regions?.length ? cfg.regions.indexOf(region) : -1;
  const sheet = factoryTile(engine, engine.act, idx, index);
  return sheet?.overlay && sheet.mode === region.mode ? sheet : null;
}

export function drawBakedOverlay(engine, ctx, region, idx, now) {
  const sheet = overlaySheet(engine, region, idx);
  if (sheet) {
    const period = clamp(Number(region.period) > 0 ? Number(region.period) : 2.4, 0.3, 30);
    const k = engine._microQuantizedStep(now, period) * 60 / engine._microQuantSteps();
    if (drawFactoryCell(engine, ctx, sheet, k)) return true;
  }
  const loop = engine._motionJob?.overlays?.get(region)?.get(idx);
  if (!loop) return false;
  const tile = loop.tiles[engine._microQuantizedStep(now, loop.period)];
  if (tile) ctx.drawImage(tile.image, tile.x, tile.y);
  return true;
}

export async function bakeOverlays(engine, frame, cfg, valid) {
  if (!cfg || cfg.enabled === false || engine.W * engine.H > 160000) return;
  const job = engine._motionJob;
  const regions = Array.isArray(cfg.regions) && cfg.regions.length ? cfg.regions : [cfg];
  for (const r of regions.slice(0, 16)) {
    if (!r || !Array.isArray(r.box) || !isMicroOverlayFxMode(r.mode) || r.mode === 'board' || r.mode === 'ghost'
        || resolveFxTrigger(r) !== 'always' || !fxRegionActive(r, {}, engine.fxSwitches)) continue;
    if (overlaySheet(engine, r, frame.idx)) continue;
    if (!valid() || job.overlayBytes >= MAX_BYTES) return;
    const { W, H, headroom, petH } = engine;
    const b = engine._mapImageNormBox(engine.act, frame.idx, r.box, true);
    const rect = { x: b[0] * W, y: headroom + b[1] * petH, w: (b[2] - b[0]) * W, h: (b[3] - b[1]) * petH };
    const period = clamp(Number(r.period) > 0 ? Number(r.period) : 2.4, 0.3, 30);
    const steps = engine._microQuantSteps();
    const surface = makeCanvas(W, H);
    const ctx = surface.getContext('2d', { willReadFrequently: true });
    const tiles = [];
    let start = performance.now();
    try {
      for (let k = 0; k < steps; k++) {
        if (performance.now() - start >= 3) {
          await idleTurn();
          start = performance.now();
        }
        if (!valid() || engine.dragging || engine.phys) return;
        ctx.clearRect(0, 0, W, H);
        drawMicroFxRegion(ctx, r, rect, k * period / steps, { density: perfParticleDensity(engine.perfMode) });
        const { empty, minX: x, minY: y, w, h } = computeOpaqueBounds(ctx.getImageData(0, 0, W, H), 0);
        if (empty) { tiles.push(null); continue; }
        if (job.overlayBytes + w * h * 4 > MAX_BYTES) return;
        const image = makeCanvas(w, h);
        image.getContext('2d').drawImage(surface, x, y, w, h, 0, 0, w, h);
        job.overlayBytes += w * h * 4;
        tiles.push({ image, x, y });
      }
      if (!job.overlays.has(r)) job.overlays.set(r, new Map());
      const prev = job.overlays.get(r).get(frame.idx);
      if (prev) for (const t of prev.tiles || []) releaseCanvas(t?.image);
      job.overlays.get(r).set(frame.idx, { period, tiles });
    } finally {
      releaseCanvas(surface);
      if (tiles.length !== steps) for (const t of tiles) releaseCanvas(t?.image);
    }
  }
}
