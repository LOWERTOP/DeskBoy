// 每帧只常驻显示像素内的非透明区域，原始编译图保留无损压缩副本供跨屏、放大恢复。
// 不修改角色素材或逻辑画布，点击、抓取和微动仍共享原坐标系。
import { makeCanvas, releaseCanvas } from '../shared/math.js';
import { computeOpaqueBounds } from '../matting.js';
import { releaseMotionJob } from './motion_bake.js';

export function drawFrame(ctx, source, width, height) {
  const crop = source._crop;
  if (!crop) {
    ctx.drawImage(source, 0, 0, width, height);
    return;
  }
  const sx = width / crop.width, sy = height / crop.height;
  ctx.drawImage(source, crop.x * sx, crop.y * sy, source.width * sx, source.height * sy);
}

export function idleTurn() {
  return new Promise(resolve => {
    if (typeof requestIdleCallback === 'function') requestIdleCallback(resolve, { timeout: 150 });
    else setTimeout(resolve, 16);
  });
}

async function compactFrame(engine, canvas, valid) {
  const width = engine.W, height = engine.petH;
  if ((canvas._targetW === width && canvas._targetH === height)
      || (canvas._crop?.width === width && canvas._crop.height === height)) return;
  // 尺寸达到原图时不再额外保存更大的解码图。
  if (!canvas._master && width * height >= canvas.width * canvas.height) return;
  const master = canvas._master || await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  if (!master || !valid()) return;
  const bitmap = canvas._master ? await createImageBitmap(master) : null;
  let scaled;
  try {
    if (!valid()) return;
    const source = bitmap || canvas;
    const w = Math.min(source.width, width), h = Math.min(source.height, height);
    scaled = engine._scaleTo(source, w, h);
    const ctx = scaled.getContext('2d');
    const { empty, minX: x, minY: y, w: cw, h: ch } = computeOpaqueBounds(ctx.getImageData(0, 0, w, h), 0);
    if (empty || cw < 1 || ch < 1) return;
    const packed = makeCanvas(cw, ch);
    packed.getContext('2d').drawImage(scaled, x, y, cw, ch, 0, 0, cw, ch);
    packed._crop = { x, y, width: w, height: h };
    packed._targetW = width;
    packed._targetH = height;
    packed._master = master;
    return packed;
  } finally {
    bitmap?.close();
    releaseCanvas(scaled);
  }
}

export function scheduleFramePacking(engine) {
  clearTimeout(engine._packTimer);
  const stage = engine.stage;
  const frames = engine.actionFrames;
  const valid = () => stage === engine.stage && frames === engine.actionFrames;
  if (!stage?.toBlob || globalThis.window?.PetBridge || !frames.size || typeof createImageBitmap !== 'function') return;
  engine._packTimer = setTimeout(async () => {
    // 连续滚轮缩放合并为一次，先恢复当前动作。旧任务在每个异步边界检查代次。
    const order = new Set([engine.act, nextAction(engine), ...frames.keys()]);
    for (const key of order) {
      for (const frame of frames.get(key) || []) {
        const slots = [[frame, 'canvas'], [frame, 'closedCanvas']];
        for (const group of frame.closedGroups || []) slots.push([group, 'canvas']);
        for (const [owner, field] of slots) {
          const source = owner[field];
          if (!source || !source.width) continue;
          if (!valid()) return;
          await idleTurn();
          if (!valid()) return;
          let packed;
          try {
            packed = await compactFrame(engine, source, valid);
          } catch (_) {
            // 解码器、画布导出或跨域读取不可用时保留原图。
            continue;
          }
          if (!valid()) { releaseCanvas(packed); return; }
          if (!packed) continue;
          owner[field] = packed;
          if (engine.sprites.get(key) === source) engine.sprites.set(key, packed);
          if (engine.closed.get(key) === source) engine.closed.set(key, packed);
          const restored = !!source._master;
          releaseCanvas(source);
          source._master = null;
          // 快速缩放时允许暂用小图。原图恢复后，不能再复用过渡期的变形图块。
          if (restored && field === 'canvas' && owner === frame) {
            frame.rasterRevision = (frame.rasterRevision || 0) + 1;
            if (key === engine.act) releaseMotionJob(engine);
          }
          if (restored && key === engine.act) engine._dirty = true;
        }
      }
    }
  }, 220);
}

// 只预取可预测的动作，不提前消费随机数或修改轮播顺序。
export function nextAction(engine) {
  if (engine.seqMode && engine.loopOrder.length) {
    const index = engine.loopOrder.indexOf(engine.act);
    return engine.loopOrder[(index + 1) % engine.loopOrder.length];
  }
  if (engine.loopOrder.some(id => {
    const weight = Number(engine.actionWeightOverrides?.[id]);
    return Number.isFinite(weight) && weight > 0 && Math.abs(weight - 1) > 1e-6;
  })) return;
  const recent = engine.history.slice(-Math.min(3, Math.max(0, engine.loopOrder.length - 1)));
  return engine.shuffleBag.find(id => id !== engine.act && !recent.includes(id))
    ?? engine.shuffleBag.find(id => id !== engine.act);
}
