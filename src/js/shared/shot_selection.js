// 截图选区几何与拖拽调整（8 方向缩放手柄 + 边框拖拽 + 选区内部平移）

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
