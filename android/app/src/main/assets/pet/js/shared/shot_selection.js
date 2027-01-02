// 截图选区几何与拖拽调整、橡皮擦标记命中检测、工具栏跟随选区下方吸附定位

export function normalizeSelection(sel, minSize = 4) {
  if (!sel) return null;
  const x0 = Math.min(sel.x0, sel.x1);
  const y0 = Math.min(sel.y0, sel.y1);
  const x1 = Math.max(sel.x0, sel.x1);
  const y1 = Math.max(sel.y0, sel.y1);
  if (x1 - x0 < minSize || y1 - y0 < minSize) return null;
  return { x0: Math.round(x0), y0: Math.round(y0), x1: Math.round(x1), y1: Math.round(y1) };
}

export function selectionHandles(r) {
  const mx = (r.x0 + r.x1) * 0.5;
  const my = (r.y0 + r.y1) * 0.5;
  return [
    { id: 'nw', x: r.x0, y: r.y0 },
    { id: 'n', x: mx, y: r.y0 },
    { id: 'ne', x: r.x1, y: r.y0 },
    { id: 'e', x: r.x1, y: my },
    { id: 'se', x: r.x1, y: r.y1 },
    { id: 's', x: mx, y: r.y1 },
    { id: 'sw', x: r.x0, y: r.y1 },
    { id: 'w', x: r.x0, y: my }
  ];
}

export function hitSelectionHandle(px, py, sel, hitR = 10) {
  const r = normalizeSelection(sel);
  if (!r) return null;
  const tol = Math.max(6, Number(hitR) || 10);
  // 1. 优先命中四角控制点
  const corners = [
    ['nw', r.x0, r.y0],
    ['ne', r.x1, r.y0],
    ['sw', r.x0, r.y1],
    ['se', r.x1, r.y1]
  ];
  for (const [id, cx, cy] of corners) {
    if (Math.abs(px - cx) <= tol && Math.abs(py - cy) <= tol) return id;
  }
  // 2. 命中四条边（整条边均可拖拽调整大小）
  if (px >= r.x0 - tol && px <= r.x1 + tol) {
    if (Math.abs(py - r.y0) <= tol) return 'n';
    if (Math.abs(py - r.y1) <= tol) return 's';
  }
  if (py >= r.y0 - tol && py <= r.y1 + tol) {
    if (Math.abs(px - r.x0) <= tol) return 'w';
    if (Math.abs(px - r.x1) <= tol) return 'e';
  }
  // 3. 命中选区内部：平移整个选区
  if (px > r.x0 && px < r.x1 && py > r.y0 && py < r.y1) return 'move';
  return null;
}

export function selectionCursor(hit) {
  switch (hit) {
    case 'nw':
    case 'se':
      return 'nwse-resize';
    case 'ne':
    case 'sw':
      return 'nesw-resize';
    case 'n':
    case 's':
      return 'ns-resize';
    case 'w':
    case 'e':
      return 'ew-resize';
    case 'move':
      return 'move';
    default:
      return 'crosshair';
  }
}

export function applySelectionDrag(drag, px, py, maxW, maxH) {
  const clampX = v => Math.max(0, Math.min(maxW, v));
  const clampY = v => Math.max(0, Math.min(maxH, v));
  const cx = clampX(px);
  const cy = clampY(py);
  if (!drag || drag.mode === 'new') {
    return { x0: drag ? drag.x0 : cx, y0: drag ? drag.y0 : cy, x1: cx, y1: cy };
  }
  const b = drag.orig;
  if (drag.mode === 'move') {
    const w = b.x1 - b.x0;
    const h = b.y1 - b.y0;
    const dx = cx - drag.startX;
    const dy = cy - drag.startY;
    const nx0 = Math.max(0, Math.min(maxW - w, b.x0 + dx));
    const ny0 = Math.max(0, Math.min(maxH - h, b.y0 + dy));
    return { x0: nx0, y0: ny0, x1: nx0 + w, y1: ny0 + h };
  }
  let { x0, y0, x1, y1 } = b;
  if (drag.mode.includes('w')) x0 = cx;
  if (drag.mode.includes('e')) x1 = cx;
  if (drag.mode.includes('n')) y0 = cy;
  if (drag.mode.includes('s')) y1 = cy;
  return { x0, y0, x1, y1 };
}

function pointToSegmentDist(px, py, x0, y0, x1, y1) {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-6) return Math.hypot(px - x0, py - y0);
  const t = Math.max(0, Math.min(1, ((px - x0) * dx + (py - y0) * dy) / lenSq));
  return Math.hypot(px - (x0 + t * dx), py - (y0 + t * dy));
}

// 文字标注的实际字号（物理像素）：拖角缩放后写 s.fontPx（未乘 dpr 的基准字号），
// 未缩放过的旧标注按 size 推导。绘制/包围盒/命中统一走这里，导出与所见一致。
export function textFontPx(s, fallbackDpr = 1) {
  const k = s.dpr || fallbackDpr || 1;
  const base = Number.isFinite(s.fontPx) && s.fontPx > 0
    ? s.fontPx
    : Math.max(14, (s.size || 4) * 5);
  return Math.round(base * k);
}

export function shapeBounds(s, fallbackDpr = 1, measureTextFn = null) {
  const k = s.dpr || fallbackDpr || 1;
  const pad = Math.max(4, (s.size || 4) * k * 0.5);
  if (s.type === 'rect' || s.type === 'mosaic') {
    return {
      x0: Math.min(s.x0, s.x1) - pad,
      y0: Math.min(s.y0, s.y1) - pad,
      x1: Math.max(s.x0, s.x1) + pad,
      y1: Math.max(s.y0, s.y1) + pad
    };
  }
  if (s.type === 'arrow') {
    const head = Math.max(10, (s.size || 4) * 4) * k;
    return {
      x0: Math.min(s.x0, s.x1) - head * 0.5,
      y0: Math.min(s.y0, s.y1) - head * 0.5,
      x1: Math.max(s.x0, s.x1) + head * 0.5,
      y1: Math.max(s.y0, s.y1) + head * 0.5
    };
  }
  if (s.type === 'pen' && Array.isArray(s.points) && s.points.length) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const pt of s.points) {
      if (pt[0] < x0) x0 = pt[0];
      if (pt[1] < y0) y0 = pt[1];
      if (pt[0] > x1) x1 = pt[0];
      if (pt[1] > y1) y1 = pt[1];
    }
    return { x0: x0 - pad, y0: y0 - pad, x1: x1 + pad, y1: y1 + pad };
  }
  if (s.type === 'text') {
    const fs = textFontPx(s, fallbackDpr);
    const w = typeof measureTextFn === 'function'
      ? Math.max(fs, measureTextFn(s, fs))
      : Math.max(fs, String(s.text || '').length * fs * 0.72);
    // 边距随字号等比，拖角缩放时选中框与手柄不漂移
    const padT = Math.max(2 * k, fs * 0.08);
    return { x0: s.x0 - padT, y0: s.y0 - padT, x1: s.x0 + w + padT, y1: s.y0 + fs * 1.25 + padT };
  }
  return null;
}

export function hitTestShape(px, py, s, fallbackDpr = 1, measureTextFn = null, opts = {}) {
  if (!s) return false;
  const k = s.dpr || fallbackDpr || 1;
  const tol = Math.max(8 * k, (s.size || 4) * k * 0.65 + 6 * k);
  if (s.type === 'rect') {
    const x0 = Math.min(s.x0, s.x1), x1 = Math.max(s.x0, s.x1);
    const y0 = Math.min(s.y0, s.y1), y1 = Math.max(s.y0, s.y1);
    if (px < x0 - tol || px > x1 + tol || py < y0 - tol || py > y1 + tol) return false;
    // filled（编辑点选）：矩形内部整块可抓，用户拖框内就是想挪它；
    // 橡皮擦不带 filled，仍只认边框，免得点框内误删
    if (opts.filled) return true;
    return Math.abs(px - x0) <= tol || Math.abs(px - x1) <= tol
      || Math.abs(py - y0) <= tol || Math.abs(py - y1) <= tol;
  }
  if (s.type === 'mosaic') {
    const x0 = Math.min(s.x0, s.x1), x1 = Math.max(s.x0, s.x1);
    const y0 = Math.min(s.y0, s.y1), y1 = Math.max(s.y0, s.y1);
    return px >= x0 - tol * 0.5 && px <= x1 + tol * 0.5 && py >= y0 - tol * 0.5 && py <= y1 + tol * 0.5;
  }
  if (s.type === 'arrow') {
    const head = Math.max(10, (s.size || 4) * 4) * k;
    if (pointToSegmentDist(px, py, s.x0, s.y0, s.x1, s.y1) <= Math.max(tol, head * 0.35)) return true;
    return Math.hypot(px - s.x1, py - s.y1) <= head * 0.75;
  }
  if (s.type === 'pen' && Array.isArray(s.points) && s.points.length) {
    if (s.points.length === 1) {
      return Math.hypot(px - s.points[0][0], py - s.points[0][1]) <= tol;
    }
    for (let i = 1; i < s.points.length; i++) {
      if (pointToSegmentDist(px, py, s.points[i - 1][0], s.points[i - 1][1], s.points[i][0], s.points[i][1]) <= tol) {
        return true;
      }
    }
    return false;
  }
  if (s.type === 'text') {
    const b = shapeBounds(s, fallbackDpr, measureTextFn);
    if (!b) return false;
    return px >= b.x0 && px <= b.x1 && py >= b.y0 && py <= b.y1;
  }
  return false;
}

export function findTopHitShapeIndex(shapes, px, py, fallbackDpr = 1, measureTextFn = null, opts = {}) {
  if (!Array.isArray(shapes) || !shapes.length) return -1;
  for (let i = shapes.length - 1; i >= 0; i--) {
    if (hitTestShape(px, py, shapes[i], fallbackDpr, measureTextFn, opts)) return i;
  }
  return -1;
}

// ---- 截图指针动作/光标决策（stash21）----
// stash20 编辑只认框选工具：画完矩形仍停在矩形工具，光标十字，
// 点已添加元素只会新建，用户无从下手。现口径：除橡皮擦外任意工具下，
// 点中已添加标注（或选中框手柄/框内）直接进入编辑拖拽，空白处才新建/框选。
// 纯函数供 shot.js 真实事件与冒烟测试共用同一决策，防断言与实机分叉。
// 入参：tool 当前工具；cropHit 裁剪选区命中；shapeHandle 选中标注手柄命中；
// shapeIdx 标注本体命中索引（filled 口径）；inPickedBounds 点在选中框内。
export function resolveShotPointerAction({ tool, cropHit = null, shapeHandle = null, shapeIdx = -1, inPickedBounds = false } = {}) {
  if (tool === 'eraser') {
    return cropHit && cropHit !== 'move' ? 'crop-resize' : 'erase';
  }
  if (shapeHandle) return 'shape-resize';
  if (cropHit && cropHit !== 'move') return 'crop-resize';
  if (shapeIdx >= 0 || inPickedBounds) return 'shape-move';
  if (tool === 'select') return cropHit === 'move' ? 'crop-move' : 'crop-new';
  if (tool === 'text') return 'text';
  return 'draw';
}

export function resolveShotCursor({ tool, cropHit = null, shapeHandle = null, shapeIdx = -1, inPickedBounds = false } = {}) {
  if (tool === 'eraser') {
    if (cropHit && cropHit !== 'move') return selectionCursor(cropHit);
    return shapeIdx >= 0 ? 'pointer' : 'cell';
  }
  if (shapeHandle) return selectionCursor(shapeHandle);
  if (cropHit && cropHit !== 'move') return selectionCursor(cropHit);
  if (shapeIdx >= 0 || inPickedBounds) return 'move';
  if (tool === 'select' && cropHit === 'move') return 'move';
  return 'crosshair';
}

// ---- 已确认标注的选中编辑（stash20）：移动 / 拖角改大小 ----
// 统一模型：以拖拽开始时的 shapeBounds 为参考框 b0，手柄拖动得到目标框 b1，
// 再把标注几何从 b0 仿射映射到 b1（transformShape）。矩形/马赛克映射两角、
// 箭头映射两端点、画笔映射全部点、文字映射原点且字号随框高缩放。
// 线宽/马赛克格子大小不随缩放（只改几何范围），文字字号是唯一例外。

export const TEXT_FONT_MIN = 8;
export const TEXT_FONT_MAX = 512;

// 标注深拷贝快照（拖拽起点 / 撤销记录用，与原对象互不影响）
export function snapshotShape(s) {
  if (!s) return null;
  const c = { ...s };
  if (Array.isArray(s.points)) c.points = s.points.map(p => [p[0], p[1]]);
  return c;
}

export function shapesEqual(a, b) {
  if (!a || !b) return a === b;
  return JSON.stringify(snapshotShape(a)) === JSON.stringify(snapshotShape(b));
}

// 选中框手柄：普通标注 8 个；文字只给四角（等比缩放，字号随框走，
// 边中点手柄对文字无意义）。坐标与 selectionHandles 一致。
export function shapeSelectHandles(bounds, cornerOnly = false) {
  const all = selectionHandles(bounds);
  return cornerOnly ? all.filter(h => h.id.length === 2) : all;
}

export function hitShapeHandle(px, py, bounds, hitR = 10, cornerOnly = false) {
  if (!bounds) return null;
  const tol = Math.max(6, Number(hitR) || 10);
  // 四角优先于边中点，避免小框时边手柄抢角
  const hs = shapeSelectHandles(bounds, cornerOnly)
    .sort((a, b) => b.id.length - a.id.length);
  for (const h of hs) {
    if (Math.abs(px - h.x) <= tol && Math.abs(py - h.y) <= tol) return h.id;
  }
  return null;
}

/**
 * 由手柄拖动计算目标框 b1（物理像素）。
 * handle: 'move' | 'nw'|'n'|'ne'|'e'|'se'|'s'|'sw'|'w'
 * opts: { minSize=8, uniform=false, minScale, maxScale }
 * - move：整体平移，钳制在画布内（框比画布大时贴左上）
 * - 普通 resize：对应边跟随拖动增量，对边固定；不翻转（边停在对边-minSize），
 *   且不越画布
 * - uniform（文字四角）：以对角为锚、按指针到锚的距离比等比缩放，
 *   scale 再钳制到 [minScale, maxScale] 与画布可容纳范围
 */
export function computeShapeDragBounds(b0, handle, startX, startY, curX, curY, maxW, maxH, opts = {}) {
  const minSize = Math.max(2, Number(opts.minSize) || 8);
  const dx = curX - startX;
  const dy = curY - startY;
  const w0 = b0.x1 - b0.x0;
  const h0 = b0.y1 - b0.y0;
  if (handle === 'move') {
    const nx0 = Math.max(0, Math.min(Math.max(0, maxW - w0), b0.x0 + dx));
    const ny0 = Math.max(0, Math.min(Math.max(0, maxH - h0), b0.y0 + dy));
    return { x0: nx0, y0: ny0, x1: nx0 + w0, y1: ny0 + h0 };
  }
  if (opts.uniform) {
    const ax = handle.includes('w') ? b0.x1 : b0.x0; // 锚 = 对角
    const ay = handle.includes('n') ? b0.y1 : b0.y0;
    const hx = handle.includes('w') ? b0.x0 : b0.x1; // 手柄起始位置
    const hy = handle.includes('n') ? b0.y0 : b0.y1;
    const d0 = Math.hypot(hx - ax, hy - ay) || 1;
    let scale = Math.hypot(curX - ax, curY - ay) / d0;
    const minScale = Number.isFinite(opts.minScale) ? opts.minScale : 0.05;
    let maxScale = Number.isFinite(opts.maxScale) ? opts.maxScale : 20;
    // 画布容纳上限：缩放后框不越界（锚在画布内时）
    if (hx !== ax) maxScale = Math.min(maxScale, ((hx > ax ? maxW : 0) - ax) / (hx - ax));
    if (hy !== ay) maxScale = Math.min(maxScale, ((hy > ay ? maxH : 0) - ay) / (hy - ay));
    scale = Math.max(Math.min(minScale, maxScale), Math.min(maxScale, scale));
    return {
      x0: ax + (b0.x0 - ax) * scale,
      y0: ay + (b0.y0 - ay) * scale,
      x1: ax + (b0.x1 - ax) * scale,
      y1: ay + (b0.y1 - ay) * scale
    };
  }
  let { x0, y0, x1, y1 } = b0;
  if (handle.includes('w')) x0 = Math.max(0, Math.min(b0.x1 - minSize, b0.x0 + dx));
  if (handle.includes('e')) x1 = Math.min(maxW, Math.max(b0.x0 + minSize, b0.x1 + dx));
  if (handle.includes('n')) y0 = Math.max(0, Math.min(b0.y1 - minSize, b0.y0 + dy));
  if (handle.includes('s')) y1 = Math.min(maxH, Math.max(b0.y0 + minSize, b0.y1 + dy));
  return { x0, y0, x1, y1 };
}

/**
 * 把标注几何从参考框 b0 映射到目标框 b1，返回新对象（不改 orig）。
 * 退化轴（b0 宽/高为 0，如竖直箭头的包围盒本有边距故罕见）按平移处理。
 */
export function transformShape(orig, b0, b1) {
  const s = snapshotShape(orig);
  const w0 = b0.x1 - b0.x0;
  const h0 = b0.y1 - b0.y0;
  const rx = w0 > 1e-6 ? (b1.x1 - b1.x0) / w0 : 1;
  const ry = h0 > 1e-6 ? (b1.y1 - b1.y0) / h0 : 1;
  const mx = x => (w0 > 1e-6 ? b1.x0 + (x - b0.x0) * rx : x + (b1.x0 - b0.x0));
  const my = y => (h0 > 1e-6 ? b1.y0 + (y - b0.y0) * ry : y + (b1.y0 - b0.y0));
  if (s.type === 'pen' && Array.isArray(s.points)) {
    s.points = s.points.map(p => [mx(p[0]), my(p[1])]);
  } else if (s.type === 'text') {
    s.x0 = mx(s.x0);
    s.y0 = my(s.y0);
    if (ry !== 1) {
      const base = Number.isFinite(s.fontPx) && s.fontPx > 0
        ? s.fontPx
        : Math.max(14, (s.size || 4) * 5);
      s.fontPx = Math.max(TEXT_FONT_MIN, Math.min(TEXT_FONT_MAX, base * ry));
    }
  } else if (Number.isFinite(s.x0) && Number.isFinite(s.x1)) {
    // rect / mosaic / arrow：两角（箭头为两端点）分别映射，方向保持
    s.x0 = mx(s.x0); s.y0 = my(s.y0);
    s.x1 = mx(s.x1); s.y1 = my(s.y1);
  }
  return s;
}

// ---- 选中标注滑块调大小（stash24）----
// 工具栏滑块（2~24）语义：未选中时是新建标注默认粗细；选中标注时实时改
// 选中元素大小——箭头/矩形/画笔改线宽（箭头头随 size 等比，见 drawShape
// head=max(10,size*4)），马赛克改格子大小（cell=size*3），文字改字号
// （fontPx=max(14,size*5)，与新建文字推导一致）。几何范围不变，改范围仍拖角。
export const SHAPE_SIZE_MIN = 2;
export const SHAPE_SIZE_MAX = 24;

function clampShapeSize(v) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return 4;
  return Math.max(SHAPE_SIZE_MIN, Math.min(SHAPE_SIZE_MAX, n));
}

// 选中标注时滑块应显示的值：文字按当前字号反推（拖角缩放过的也对得上，
// 超出滑块范围钳到端点），其余取 size 本身。
export function shapeSliderValue(s) {
  if (!s) return 4;
  if (s.type === 'text') {
    const base = Number.isFinite(s.fontPx) && s.fontPx > 0
      ? s.fontPx
      : Math.max(14, (s.size || 4) * 5);
    return clampShapeSize(base <= 14 ? SHAPE_SIZE_MIN : base / 5);
  }
  return clampShapeSize(s.size || 4);
}

// 把滑块值应用到标注，返回新对象（不改 orig）；文字同步写 fontPx，
// 绘制/包围盒/导出统一走 textFontPx，所见与导出一致。
export function withShapeSize(s, v) {
  const c = snapshotShape(s);
  if (!c) return c;
  c.size = clampShapeSize(v);
  if (c.type === 'text') c.fontPx = Math.max(14, c.size * 5);
  return c;
}

// 马赛克采样区域（物理像素，取整并钳制到画布）：编辑渲染与导出合成共用，
// 移动/缩放后采样区域随标注几何走，不残留旧位置像素。
export function mosaicRegion(s, maxW, maxH) {
  const x0 = Math.max(0, Math.min(maxW - 1, Math.round(Math.min(s.x0, s.x1))));
  const y0 = Math.max(0, Math.min(maxH - 1, Math.round(Math.min(s.y0, s.y1))));
  const x1 = Math.max(0, Math.min(maxW, Math.round(Math.max(s.x0, s.x1))));
  const y1 = Math.max(0, Math.min(maxH, Math.round(Math.max(s.y0, s.y1))));
  return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 };
}

/**
 * 当前屏可用边界：优先工作区（避开任务栏），无 work 数据（旧数据/非 Windows）
 * 或 work 矩形不合法时回退整屏。work 与 monRectCss 同为 CSS 坐标。
 */
export function monitorWorkRect(monRectCss) {
  const w = monRectCss && monRectCss.work;
  if (w && Number.isFinite(w.left) && Number.isFinite(w.top) && w.width > 0 && w.height > 0) {
    return { left: w.left, top: w.top, width: w.width, height: w.height };
  }
  return {
    left: monRectCss.left, top: monRectCss.top,
    width: monRectCss.width, height: monRectCss.height
  };
}

/**
 * 截图工具栏定位（fix6，纠正 fix3「恒屏幕下方」）：
 * - 无选区：当前屏工作区下方居中（避开任务栏）；
 * - 有选区（框选拖动中与框选结束同一公式）：吸附选区下方跟随，
 *   top = 选区 bottom + gap，水平与选区右缘对齐并钳制在工作区内
 *   （选区贴左/右屏边、或比工具栏窄时靠钳制，不出屏、不进任务栏）；
 * - 仅当选区下方放不下（bottom + gap + 工具栏高超出工作区下界，
 *   即贴任务栏/屏底）才改到选区上方；上下都放不下（选区近全屏）
 *   钳制在工作区底部、仍与选区右缘对齐（拖动中 pointer-events
 *   穿透不挡框选，结束后在屏内可点）；
 * - avoidPt（鼠标位置）不参与定位：鼠标逼近工具栏不触发跳上方，
 *   拖动中位置只由选区矩形决定。参数保留兼容调用方。
 */
export function computeToolbarPosition(selRectCss, barSize, monRectCss, avoidPt = null, gap = 10, reserveBelow = 0) {
  const margin = 8;
  const bw = Math.max(1, Number(barSize && barSize.width) || 460);
  const bh = Math.max(1, Number(barSize && barSize.height) || 44);
  const g = Number.isFinite(gap) ? Math.max(0, gap) : 10;
  const bounds = monitorWorkRect(monRectCss);
  const minX = bounds.left + margin;
  const maxX = Math.max(minX, bounds.left + bounds.width - bw - margin);
  const minY = bounds.top + margin;
  const maxY = Math.max(minY, bounds.top + bounds.height - bh - margin);
  const clampX = x => Math.round(Math.max(minX, Math.min(maxX, x)));
  const clampY = y => Math.round(Math.max(minY, Math.min(maxY, y)));
  if (!selRectCss || !(selRectCss.width > 0) || !(selRectCss.height > 0)) {
    // stash23：无选区时工具栏上移给帮助栏留位（reserveBelow=帮助栏高+间隔），
    // 帮助栏始终紧贴工具栏下方，与有选区时同效果，不再翻到工具栏上方
    const reserve = Number.isFinite(reserveBelow) ? Math.max(0, reserveBelow) : 0;
    return {
      left: clampX(bounds.left + (bounds.width - bw) * 0.5),
      top: clampY(bounds.top + bounds.height - bh - 12 - reserve),
      slot: 'default-bottom'
    };
  }
  const selRight = Number.isFinite(selRectCss.right)
    ? selRectCss.right : selRectCss.left + selRectCss.width;
  const selBottom = Number.isFinite(selRectCss.bottom)
    ? selRectCss.bottom : selRectCss.top + selRectCss.height;
  // 水平与选区右缘对齐，钳制在当前屏工作区内（多屏/负坐标同理）
  const alignedX = clampX(selRight - bw);
  const belowY = selBottom + g;
  if (belowY <= maxY) {
    return { left: alignedX, top: clampY(belowY), slot: 'sel-bottom' };
  }
  const aboveY = selRectCss.top - g - bh;
  if (aboveY >= minY) {
    return { left: alignedX, top: clampY(aboveY), slot: 'sel-top' };
  }
  return { left: alignedX, top: maxY, slot: 'sel-clamped' };
}

/**
 * 多屏截图时动态选择工具栏/提示框所属的目标显示器（CSS 坐标）：
 * - 有选区时：优先选择包含当前光标（avoidPt，若有）的显示器，其次按选区与显示器重叠面积最大挑选；
 * - 无选区时：优先选择包含当前光标（avoidPt）的显示器；
 * - 兜底返回 fallbackMon。
 */
export function pickActiveMonitorRect(monitors, selRectCss, avoidPt, fallbackMon) {
  const valid = Array.isArray(monitors)
    ? monitors.filter(m => m && Number.isFinite(m.left) && Number.isFinite(m.top) && m.width > 0 && m.height > 0)
    : [];
  if (!valid.length) return fallbackMon;

  const containsPt = (m, pt) => (
    pt && Number.isFinite(pt.x) && Number.isFinite(pt.y)
    && pt.x >= m.left && pt.x < m.left + m.width
    && pt.y >= m.top && pt.y < m.top + m.height
  );

  if (!selRectCss || selRectCss.width <= 0 || selRectCss.height <= 0) {
    const byPt = valid.find(m => containsPt(m, avoidPt));
    return byPt || fallbackMon || valid[0];
  }

  let best = null;
  let bestArea = -1;
  for (const m of valid) {
    const ix = Math.max(0, Math.min(selRectCss.right, m.left + m.width) - Math.max(selRectCss.left, m.left));
    const iy = Math.max(0, Math.min(selRectCss.bottom, m.top + m.height) - Math.max(selRectCss.top, m.top));
    const area = ix * iy;
    if (area > bestArea) {
      bestArea = area;
      best = m;
    }
  }
  if (avoidPt && Number.isFinite(avoidPt.x) && Number.isFinite(avoidPt.y)) {
    const byPt = valid.find(m => containsPt(m, avoidPt));
    if (byPt) {
      const ix = Math.max(0, Math.min(selRectCss.right, byPt.left + byPt.width) - Math.max(selRectCss.left, byPt.left));
      const iy = Math.max(0, Math.min(selRectCss.bottom, byPt.top + byPt.height) - Math.max(selRectCss.top, byPt.top));
      if (ix * iy > 0) return byPt;
    }
  }
  return (best && bestArea > 0) ? best : (fallbackMon || valid[0]);
}

/**
 * 计算截图提示条（#tip / #toast）在当前显示器内的安全避让位置，防止与工具栏（#bar / #sizePop）重叠：
 * - preferred: 'bottom'（#tip）或 'top'（#toast）
 * - avoidRects: 需要避让的 CSS 矩形数组（如 #bar、可见的 #sizePop）
 * 返回 { left, top, hidden }（left 为中心 X 坐标，适配 CSS translateX(-50%)）
 */
export function computeOverlayHintPosition(hintSize, monRectCss, avoidRects = [], preferred = 'bottom', pad = 8) {
  const hw = Math.max(40, Number(hintSize && hintSize.width) || 240);
  const hh = Math.max(18, Number(hintSize && hintSize.height) || 28);
  // 提示条同样钳制在工作区内（避开任务栏），无 work 数据回退整屏
  const bounds = monitorWorkRect(monRectCss);
  const cx = Math.round(bounds.left + bounds.width * 0.5);
  const minY = bounds.top + 8;
  const maxY = Math.max(minY, bounds.top + bounds.height - hh - 8);
  const clampY = y => Math.round(Math.max(minY, Math.min(maxY, y)));

  const bottomTop = clampY(bounds.top + bounds.height - hh - 12);
  const topTop = clampY(bounds.top + 12);
  const toastTop = clampY(bounds.top + 64);
  const aboveBottomTop = clampY(bounds.top + bounds.height - hh - 64);

  const candidatesY = preferred === 'top'
    ? [toastTop, topTop, bottomTop, aboveBottomTop]
    : [bottomTop, topTop, aboveBottomTop, toastTop];

  const avoids = Array.isArray(avoidRects)
    ? avoidRects.filter(r => r && Number.isFinite(r.left) && Number.isFinite(r.top) && r.width > 0 && r.height > 0)
    : [];

  const overlaps = (top) => {
    const l = cx - hw * 0.5;
    const r = cx + hw * 0.5;
    const b = top + hh;
    return avoids.some(a => !(r + pad <= a.left || l - pad >= a.left + a.width || b + pad <= a.top || top - pad >= a.top + a.height));
  };

  for (const ty of candidatesY) {
    if (!overlaps(ty)) return { left: cx, top: ty, hidden: false };
  }

  // 若所有预设位均与工具栏重叠（极小屏），挑选最小纵向重叠距离的槽位
  let bestY = candidatesY[0];
  let bestArea = Infinity;
  const l = cx - hw * 0.5;
  const r = cx + hw * 0.5;
  for (const ty of candidatesY) {
    let area = 0;
    const b = ty + hh;
    for (const a of avoids) {
      const ix = Math.max(0, Math.min(r, a.left + a.width) - Math.max(l, a.left));
      const iy = Math.max(0, Math.min(b, a.top + a.height) - Math.max(ty, a.top));
      area += ix * iy;
    }
    if (area < bestArea) {
      bestArea = area;
      bestY = ty;
    }
  }
  return { left: cx, top: bestY, hidden: preferred === 'bottom' && bestArea > 0 && bounds.height < 180 };
}

/**
 * 截图帮助信息栏定位（stash22）：紧贴工具栏，不再固定屏幕底部。
 * - 默认贴工具栏下方 gap 处，水平中心与工具栏中心对齐并钳制在工作区内
 *   （返回 left 为中心 x，调用方 CSS translateX(-50%)）；
 * - 工具栏在选区上方/屏幕下方等下方放不下帮助栏时，翻到工具栏上方紧贴；
 * - 上下都放不下（极小屏）钳制在工作区内贴工具栏一侧，不出屏。
 * 帮助栏 pointer-events:none，贴选区也不挡框选拖拽。
 */
export function computeTipPosition(tipSize, barRect, monRectCss, gap = 6) {
  const hw = Math.max(40, Number(tipSize && tipSize.width) || 320);
  const hh = Math.max(18, Number(tipSize && tipSize.height) || 28);
  const g = Number.isFinite(gap) ? Math.max(0, gap) : 6;
  const bounds = monitorWorkRect(monRectCss);
  const margin = 8;
  const barLeft = Number(barRect && barRect.left) || bounds.left;
  const barTop = Number(barRect && barRect.top) || bounds.top;
  const barW = Math.max(1, Number(barRect && barRect.width) || 460);
  const barH = Math.max(1, Number(barRect && barRect.height) || 44);
  const minCx = bounds.left + margin + hw / 2;
  const maxCx = Math.max(minCx, bounds.left + bounds.width - margin - hw / 2);
  const cx = Math.round(Math.max(minCx, Math.min(maxCx, barLeft + barW / 2)));
  const minY = bounds.top + margin;
  const maxY = Math.max(minY, bounds.top + bounds.height - hh - margin);
  const belowY = barTop + barH + g;
  if (belowY <= maxY) return { left: cx, top: Math.round(belowY), slot: 'bar-below' };
  const aboveY = barTop - g - hh;
  if (aboveY >= minY) return { left: cx, top: Math.round(aboveY), slot: 'bar-above' };
  return { left: cx, top: Math.round(Math.max(minY, Math.min(maxY, belowY))), slot: 'bar-clamped' };
}
