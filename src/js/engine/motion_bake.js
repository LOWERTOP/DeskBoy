import { factoryTile, primeFactoryMotion } from './factory_motion.js';
import { bakeOverlays, releaseOverlayMap } from './overlay_bake.js';
// 角色助手热保存、换肤、跨屏后共享这条路径。按实际显示像素烘焙，避免角色包
// 携带每种缩放比例的图集。只为当前动作和即将播放的动作解码，优先响应输入。
import { openLoopStore, saveLoopStore } from './loop_store.js';
import { idleTurn, nextAction } from './frame_cache.js';
import { makeCanvas, releaseCanvas } from '../shared/math.js';
import { LEG_PERIOD } from './constants.js';
import { LEG_SWING_STEPS, motionPhase } from '../shared/motion_plan.js';
import { isMicroOverlayFxMode, resolveFxTrigger } from '../shared/micro_fx.js';

const LOOP_BYTES = 8 * 1024 * 1024;
const MAX_BAKE_PIXELS = 65536;

export function swingStep(now) {
  const phase = ((now / LEG_PERIOD) % 1 + 1) % 1;
  return Math.floor(phase * LEG_SWING_STEPS) % LEG_SWING_STEPS;
}

export function intersects(a, b) {
  return a.ax0 < b.ax0 + b.aw && b.ax0 < a.ax0 + a.aw &&
    a.ay0 < b.ay0 + b.ah && b.ay0 < a.ay0 + a.ah;
}

// 每个互不依赖的选区各存一张图集，叠加处继续读取前一层的实时输出。
function* loopsFor(frame, view, meta) {
  const effects = meta.effects || {};
  const cfg = view._effMicroCfg(meta, effects.microMotion, frame.idx);
  const previous = [];
  if (effects.legSwing) {
    const leg = view.legBox(view.act, frame.idx, frame.canvas);
    if (leg) {
      previous.push({ ax0: leg.x0, ay0: leg.y0, aw: leg.x1 - leg.x0, ah: leg.heff });
      if ((leg.x1 - leg.x0) * leg.heff * 4 * LEG_SWING_STEPS <= LOOP_BYTES) {
        yield { params: ['legs', leg], draws: Array.from({ length: LEG_SWING_STEPS }, (_, k) =>
          () => view._legSwing((k + 0.5) * LEG_PERIOD / LEG_SWING_STEPS, frame)) };
      }
    }
  }
  if (!cfg || cfg.enabled === false) return;
  const steps = view._microQuantSteps();
  const multi = Array.isArray(cfg.regions) && cfg.regions.length;
  const regions = multi ? cfg.regions.slice(0, 16) : [cfg];
  for (const [i, r] of regions.entries()) {
    if (!r || r.enabled === false || isMicroOverlayFxMode(r.mode) || (multi && !Array.isArray(r.box))) continue;
    const g = view._microGeometry({ ...cfg, ...r }, frame.idx);
    if (!g) continue;
    const overlap = previous.some(b => intersects(g, b));
    previous.push(g);
    if (overlap || view._touchesBlush(g, effects.blush) || g.aw * g.ah > view.bakePixelLimit ||
        (r.mode === 'scratch' && resolveFxTrigger(r) !== 'always')) continue;
    const sheet = factoryTile(view, view.act, frame.idx, multi ? i : -1);
    if (sheet && !sheet.overlay && sheet.mode === r.mode) continue;
    const seconds = Number(r.period ?? cfg.period);
    const period = Math.max(0.3, seconds > 0 ? seconds : 3);
    const seen = new Set();
    const draws = [];
    for (let k = 1; k < steps; k++) {
      const phase = motionPhase(k, steps);
      if (!phase || seen.has(phase)) continue;
      // 挠头在正负峰处也恰好回到原位，无需写入贴片，继续烘焙后半圈。
      if (r.mode === 'scratch' && (phase * 4) % steps === 0) continue;
      seen.add(phase);
      draws.push(() => view._microMotionOne(k * period / steps, effects.microMotion, frame,
        multi ? r : null, multi ? i : -1, true));
    }
    // 播放速度不改变形变，不让周期或旁边的其他选区影响复用。
    yield { params: [r.mode ?? cfg.mode, r.amp ?? cfg.amp, g], draws };
  }
}

async function bakeAction(engine, id, valid) {
  const frames = engine.actionFrames.get(id);
  const meta = engine.getActionMeta(id);
  if (!frames || !meta || engine.W * engine.petH > 2048 * 2048) return;
  if (!meta.effects?.legSwing && !meta.effects?.microMotion && !meta.skinOverrides?.[engine.variantId]?.microMotion
      && !engine.charSpec?.builtin) return;
  const view = Object.create(engine);
  view.act = id;
  view.blend = null;
  view.blinkT0 = 0;
  view.baking = true;
  view.stage = null;
  view.bakePixelLimit = Math.min(MAX_BAKE_PIXELS, LOOP_BYTES / (4 * view._microQuantSteps() / 2));
  try {
    let count = 0;
    for (const frame of frames) {
      if (!valid() || count >= 96) break;
      const revision = frame.rasterRevision;
      if (id === engine.act) {
        const cfg = view._effMicroCfg(meta, meta.effects?.microMotion, frame.idx);
        await bakeOverlays(engine, frame, cfg, valid);
        if (!valid()) return;
      }
      for (const { params, draws } of loopsFor(frame, view, meta)) {
        if (!valid() || count + draws.length > 96) return;
        if (!view.stage) {
          view.stage = makeCanvas(engine.W, engine.petH);
          view.stageCtx = view.stage.getContext('2d', { willReadFrequently: true });
        }
        const image = view._sc(id + '#' + frame.idx, frame.canvas);
        const store = await openLoopStore(image, [
          id, frame.idx, view.W, view.petH, view.dpr, view.hip, view.anchorX, view.anchorY,
          view.effectScale(), view._microQuantSteps(), frame.transform, params, view.charSpec.raw?.motionPlan
        ]);
        const tiles = [];
        view.bakedSheet = store?.bitmap;
        try {
          if (!valid() || revision !== frame.rasterRevision || !image.width) return;
          view.stageCtx.clearRect(0, 0, view.W, view.petH);
          view.stageCtx.drawImage(image, 0, 0);
          let start = performance.now();
          for (const draw of draws) {
            if (performance.now() - start >= 3) {
              await idleTurn();
              start = performance.now();
            }
            if (!valid() || revision !== frame.rasterRevision || !image.width || engine.dragging || engine.phys) return;
            view.bakedIndex = tiles.length;
            const tile = draw();
            if (!tile) break;
            tiles.push(tile);
            count++;
          }
          if (tiles.length === draws.length) await saveLoopStore(store, tiles);
        } finally {
          view.bakedSheet?.close();
          view.bakedSheet = null;
        }
      }
    }
  } finally {
    releaseCanvas(view.stage);
  }
}

export function releaseMotionJob(engine) {
  if (!engine) return;
  clearTimeout(engine._motionTimer);
  engine._motionTimer = null;
  releaseOverlayMap(engine._motionJob?.overlays);
  engine._motionJob = null;
}

export function scheduleMotionBake(engine) {
  if (!engine.stage?.toBlob || globalThis.window?.PetBridge || engine.dragging || engine.phys) return;
  const stage = engine.stage, act = engine.act, perf = engine.perfMode;
  const pending = engine._motionJob;
  if (pending && pending.stage === stage && pending.act === act && pending.perf === perf) return;
  releaseOverlayMap(pending?.overlays);
  const job = { stage, act, perf, overlays: new Map(), overlayBytes: 0 };
  engine._motionJob = job;
  primeFactoryMotion(engine, act);
  const valid = () => stage === engine.stage && act === engine.act
    && engine._motionJob === job && engine.perfMode === perf;
  clearTimeout(engine._motionTimer);
  engine._motionTimer = setTimeout(async () => {
    try {
      for (const id of new Set([act, nextAction(engine)])) {
        if (!id || !valid()) return;
        await idleTurn();
        if (!valid()) return;
        await primeFactoryMotion(engine, id);
        if (valid()) await bakeAction(engine, id, valid);
      }
    } catch (error) {
      console.warn('动作预烘焙失败，继续使用实时渲染', error);
    } finally {
      if (valid() && (engine.dragging || engine.phys)) releaseMotionJob(engine);
    }
  }, 300);
}
