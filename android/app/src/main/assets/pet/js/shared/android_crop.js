// 安卓悬浮窗裁切：窗口收缩到当前动作可见像素包围盒（开发者模式绿框同源同映射），
// 红框（实际挡点击范围）只比绿框多少量边距；气泡/音符/举牌/粒子/特效活跃时临时扩窗。
// 纯函数，坏数据返回 null（调用方回退整窗一轮、下一轮重试），绝不抛错。

const fin = v => Number.isFinite(v);
export const CROP_MARGIN = 4;

// 可见盒原始映射单源（stash32）：box 为 actionContentBox 画布比例盒，
// lay 为 engine.layout()。只做比例->逻辑像素映射、不钳制；各调用方
// （安卓裁切/dev 绿框/抽屉锚点/抛飞墙）钳制口径不同，保留各自钳制。
// 坏数据返回 null，绝不抛错。
export function mapVisibleBox(lay, box) {
  if (!lay || !fin(lay.W) || !fin(lay.H) || lay.W <= 0 || lay.H <= 0) return null;
  if (!box || ![box.x, box.y, box.w, box.h].every(fin) || box.w <= 0 || box.h <= 0) return null;
  const baseW = fin(lay.baseW) && lay.baseW > 0 ? lay.baseW : lay.W;
  const petH = fin(lay.petH) && lay.petH > 0 ? lay.petH : lay.H;
  return {
    x: (lay.padL || 0) + box.x * baseW,
    y: (lay.padT || 0) + (lay.headroom || 0) + box.y * petH,
    w: box.w * baseW, h: box.h * petH, W: lay.W, H: lay.H,
  };
}

// 横向可见边缘原始映射（抛飞墙只有 padL/baseW、无完整 lay 时用）。
export function visibleBoxSpanX(box, padL, baseW) {
  if (!box || ![box.x, box.w, padL, baseW].every(fin) || !(baseW > 0) || !(box.w > 0)) return null;
  return { left: padL + box.x * baseW, right: padL + (box.x + box.w) * baseW };
}

export function visibleBoxRect(lay, box) {
  const m = mapVisibleBox(lay, box);
  if (!m) return null;
  const cx = Math.max(0, Math.min(m.W, m.x));
  const cy = Math.max(0, Math.min(m.H, m.y));
  let w = Math.max(1, Math.min(m.W, m.w));
  let h = Math.max(1, Math.min(m.H, m.h));
  if (cx + w > m.W) w = m.W - cx;
  if (cy + h > m.H) h = m.H - cy;
  if (w < 1 || h < 1) return null;
  return { x: cx, y: cy, w, h };
}

export function unionBoxes(a, b) {
  const ok = v => v && [v.x, v.y, v.w, v.h].every(fin) && v.w > 0 && v.h > 0;
  if (!ok(a)) return ok(b) ? b : null;
  if (!ok(b)) return a;
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  const x2 = Math.max(a.x + a.w, b.x + b.w);
  const y2 = Math.max(a.y + a.h, b.y + b.h);
  return { x, y, w: x2 - x, h: y2 - y };
}

// expand: 气泡/音符/举牌/粒子/特效活跃，临时扩到画布顶+全宽（底部仍贴可见盒），结束收缩。
export function androidCropRect({ lay = null, box = null, expand = false, margin = CROP_MARGIN } = {}) {
  const v = visibleBoxRect(lay, box);
  if (!v) return null;
  const m = fin(margin) && margin >= 0 ? margin : CROP_MARGIN;
  let x = Math.max(0, Math.floor(v.x) - m);
  let y = Math.max(0, Math.floor(v.y) - m);
  let x2 = Math.min(lay.W, Math.ceil(v.x + v.w) + m);
  const y2 = Math.min(lay.H, Math.ceil(v.y + v.h) + m);
  if (expand) { x = 0; y = 0; x2 = lay.W; }
  if (x2 - x < 1 || y2 - y < 1) return null;
  return { x, y, w: x2 - x, h: y2 - y };
}

// 临时扩窗判定：任一画布外溢元素活跃即扩，全部结束自动收缩。
export function cropExpandActive(engine, remind) {
  if (!engine) return false;
  const len = a => Array.isArray(a) && a.length > 0;
  return !!(remind || engine.say || engine.board || engine.osd || engine.portal
    || len(engine.bubbles) || len(engine.notes) || len(engine.particles) || len(engine.fx));
}

// 台词气泡可见横向边界（设备像素，气泡绘制坐标系）：安卓窗口是静态并集裁切，
// 比全画布窄，气泡只钳制在 this.W 内会画进裁掉区被窗口切掉（侧卧头在右侧最明显）。
// crop 为逻辑 dp（layoutNow 口径），乘 dpr 换到绘制坐标；padL 为外层 translate 的
// 设备像素偏移。无裁切（桌面/整窗回退）返回全画布，行为与旧版一致。坏数据回退全画布。
export function sayBubbleBounds({ W = 0, crop = null, dpr = 1, padL = 0 } = {}) {
  const full = { left: 0, right: fin(W) && W > 0 ? W : 0 };
  if (!crop || ![crop.x, crop.w].every(fin) || crop.w <= 0 || full.right <= 0) return full;
  const k = fin(dpr) && dpr > 0 ? dpr : 1;
  const pad = fin(padL) ? padL : 0;
  const left = Math.max(0, Math.min(full.right, crop.x * k - pad));
  const right = Math.max(left, Math.min(full.right, (crop.x + crop.w) * k - pad));
  return right - left >= 1 ? { left, right } : full;
}
