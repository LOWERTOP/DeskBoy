// 共享基础数学、颜色与参考画布归一化工具（Windows / macOS / Android 通用）

export const nowSec = () => performance.now() / 1000;
export const rand = (a, b) => a + Math.random() * (b - a);
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const ease = t => t * t * (3 - 2 * t);

export function normDeg(deg) {
  let d = Number(deg) || 0;
  d = ((d + 180) % 360 + 360) % 360 - 180;
  return Math.round(d * 10) / 10;
}

export function rgbToHex([r, g, b]) {
  return '#' + [r, g, b].map(v => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('');
}

export function hexToRgb(hex) {
  const m = String(hex || '').replace('#', '').match(/^([0-9a-f]{6})$/i);
  if (!m) return [255, 255, 255];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

export function sourceWidth(src) {
  return (src && (src.naturalWidth || src.videoWidth || src.width)) || 1;
}

export function sourceHeight(src) {
  return (src && (src.naturalHeight || src.videoHeight || src.height)) || 1;
}

/**
 * 将素材规范到标定参考画布尺寸（宽高比不一致时 letterbox 居中），
 * 并在结果 canvas._norm 上记录映射参数，供锚点/眼位/微动框同变换映射。
 */
export function normalizeRefCanvas(src, refSize) {
  if (!Array.isArray(refSize) || refSize.length < 2) return src;
  const rw = Math.round(Number(refSize[0]) || 0);
  const rh = Math.round(Number(refSize[1]) || 0);
  if (rw <= 0 || rh <= 0) return src;
  const iw = sourceWidth(src);
  const ih = sourceHeight(src);
  if (iw === rw && ih === rh) return src;
  const k = Math.min(rw / iw, rh / ih);
  const dw = Math.max(1, Math.round(iw * k));
  const dh = Math.max(1, Math.round(ih * k));
  const c = makeCanvas(rw, rh);
  const cx = c.getContext('2d', { willReadFrequently: true });
  cx.imageSmoothingEnabled = true;
  cx.imageSmoothingQuality = 'high';
  const dx = Math.round((rw - dw) / 2);
  const dy = Math.round((rh - dh) / 2);
  cx.drawImage(src, 0, 0, iw, ih, dx, dy, dw, dh);
  c._norm = { dx, dy, dw, dh, rw, rh };
  return c;
}

export function normPt(src, x, y) {
  const n = src && src._norm;
  if (!n) return [x, y];
  return [n.dx + x * n.dw / n.rw, n.dy + y * n.dh / n.rh];
}

export function normBox(src, box) {
  if (!Array.isArray(box) || box.length < 4) return box;
  const [x0, y0] = normPt(src, box[0], box[1]);
  const [x1, y1] = normPt(src, box[2], box[3]);
  const hasDeg = box.length >= 5 && Number.isFinite(Number(box[4]));
  const hasGrp = box.length >= 6 && Number.isFinite(Number(box[5])) && Math.round(Number(box[5])) > 0;
  if (hasGrp) return [x0, y0, x1, y1, hasDeg ? Number(box[4]) : 0, Math.max(0, Math.min(3, Math.round(Number(box[5]))))];
  return hasDeg ? [x0, y0, x1, y1, Number(box[4])] : [x0, y0, x1, y1];
}

export function normBoxes(src, boxes) {
  return Array.isArray(boxes) ? boxes.map(b => normBox(src, b)) : boxes;
}
