// 智能抠图、透明包围盒计算、自动适配缩放与零依赖 ZIP 打包工具

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

function getImageDataFromSource(source) {
  if (source && source.data && Number.isFinite(source.width) && Number.isFinite(source.height)) {
    return source;
  }
  const w = Math.max(1, source ? (source.naturalWidth || source.videoWidth || source.width || 1) : 1);
  const h = Math.max(1, source ? (source.naturalHeight || source.videoHeight || source.height || 1) : 1);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(source, 0, 0, w, h);
  try {
    return ctx.getImageData(0, 0, w, h);
  } catch (err) {
    if (err && (err.name === 'SecurityError' || /tainted|cross-origin/i.test(err.message || ''))) {
      throw new Error('TAINTED_CANVAS: 当前图片受跨域或 file:// 限制，无法读取像素，请通过导入本地文件夹/ZIP/追加图片或本地服务打开');
    }
    throw err;
  }
}

export function sourceToCanvas(source) {
  const w = source.naturalWidth || source.videoWidth || source.width || 1;
  const h = source.naturalHeight || source.videoHeight || source.height || 1;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  c.getContext('2d', { willReadFrequently: true }).drawImage(source, 0, 0, w, h);
  return c;
}

/**
 * 计算非透明像素包围盒与默认落脚锚点
 */
export function computeOpaqueBounds(source, alphaThreshold = 10) {
  let img;
  try {
    img = getImageDataFromSource(source);
  } catch (err) {
    if (/TAINTED_CANVAS/.test(err && err.message)) {
      const w = source.naturalWidth || source.videoWidth || source.width || 1;
      const h = source.naturalHeight || source.videoHeight || source.height || 1;
      return {
        minX: 0, minY: 0, maxX: w - 1, maxY: h - 1,
        w, h, cx: w * 0.5, bottomY: h * 0.85, empty: false, tainted: true
      };
    }
    throw err;
  }
  const { data, width: w, height: h } = img;
  let minX = w, minY = h, maxX = -1, maxY = -1;
  for (let y = 0; y < h; y++) {
    const rowOff = y * w * 4;
    for (let x = 0; x < w; x++) {
      if (data[rowOff + x * 4 + 3] > alphaThreshold) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) {
    return {
      minX: 0, minY: 0, maxX: w - 1, maxY: h - 1,
      w, h, cx: w * 0.5, bottomY: h * 0.85, empty: true
    };
  }
  const bw = maxX - minX + 1;
  const bh = maxY - minY + 1;
  return {
    minX, minY, maxX, maxY,
    w: bw, h: bh,
    cx: minX + bw * 0.5,
    bottomY: maxY,
    empty: false
  };
}

/**
 * 根据不透明包围盒自动推算适合画布的体型倍率 s 与着地锚点 (ax, ay)
 */
export function computeAutoFit(source, canvasCfg = {}) {
  const b = computeOpaqueBounds(source);
  const cw = Math.max(64, Number(canvasCfg.width) || 600);
  const ch = Math.max(64, Number(canvasCfg.height) || 600);
  const anchorY = Number.isFinite(Number(canvasCfg.anchorY)) ? Number(canvasCfg.anchorY) : ch * 0.8;
  const targetW = cw * 0.76;
  const targetH = Math.min(ch * 0.72, Math.max(ch * 0.45, anchorY * 0.90));
  const rawS = Math.min(targetW / Math.max(1, b.w), targetH / Math.max(1, b.h));
  const s = Math.max(0.01, Math.min(20, Math.round(rawS * 100) / 100));
  return {
    s,
    ax: Math.round(b.cx),
    ay: Math.round(b.bottomY),
    bounds: b
  };
}

/**
 * 分析四周与边角是否已有透明底，并提取主导背景色
 */
export function analyzeBackground(source) {
  let img;
  try {
    img = getImageDataFromSource(source);
  } catch (err) {
    if (/TAINTED_CANVAS/.test(err && err.message)) {
      return { hasOpaqueBg: true, opaqueEdgeRatio: 1, color: [255, 255, 255], tainted: true };
    }
    throw err;
  }
  const { data, width: w, height: h } = img;
  const pts = [
    [0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1],
    [Math.min(w - 1, 2), Math.min(h - 1, 2)],
    [Math.max(0, w - 3), Math.min(h - 1, 2)],
    [Math.min(w - 1, 2), Math.max(0, h - 3)],
    [Math.max(0, w - 3), Math.max(0, h - 3)]
  ];
  for (let i = 1; i <= 7; i++) {
    const x = Math.min(w - 1, Math.floor((w - 1) * i / 8));
    const y = Math.min(h - 1, Math.floor((h - 1) * i / 8));
    pts.push([x, 0], [x, h - 1], [0, y], [w - 1, y]);
  }
  const buckets = new Map();
  let opaqueCount = 0;
  for (const [x, y] of pts) {
    const i = (y * w + x) * 4;
    if (data[i + 3] < 128) continue;
    opaqueCount++;
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const key = `${r >> 4},${g >> 4},${b >> 4}`;
    const entry = buckets.get(key) || { count: 0, sr: 0, sg: 0, sb: 0 };
    entry.count++;
    entry.sr += r; entry.sg += g; entry.sb += b;
    buckets.set(key, entry);
  }
  const opaqueEdgeRatio = pts.length ? opaqueCount / pts.length : 0;
  let best = null;
  for (const e of buckets.values()) {
    if (!best || e.count > best.count) best = e;
  }
  const color = best
    ? [Math.round(best.sr / best.count), Math.round(best.sg / best.count), Math.round(best.sb / best.count)]
    : [255, 255, 255];
  return {
    hasOpaqueBg: opaqueEdgeRatio >= 0.25,
    opaqueEdgeRatio,
    color
  };
}

/**
 * 从图像四角与四边采样主导背景色
 */
export function sampleCornerBgColor(source) {
  return analyzeBackground(source).color;
}

function colorDist(r, g, b, tr, tg, tb) {
  const dr = r - tr, dg = g - tg, db = b - tb;
  return Math.sqrt(2 * dr * dr + 4 * dg * dg + 3 * db * db) / 3;
}

/**
 * O(W*H) 精确二维欧氏距离变换（Meijster 2-Pass EDT），返回到最近 alpha===0 像素的平方距离
 */
function computeDistanceSqToZero(alpha, w, h) {
  if (w <= 0 || h <= 0) return null;
  const n = w * h;
  let hasZero = false;
  for (let i = 0; i < n; i++) {
    if (alpha[i] === 0) { hasZero = true; break; }
  }
  if (!hasZero) return null;

  const INF = w + h + 4;
  const g = new Int32Array(n);
  for (let x = 0; x < w; x++) {
    g[x] = alpha[x] === 0 ? 0 : INF;
    for (let y = 1; y < h; y++) {
      const idx = y * w + x;
      g[idx] = alpha[idx] === 0 ? 0 : g[idx - w] + 1;
    }
    for (let y = h - 2; y >= 0; y--) {
      const idx = y * w + x;
      const below = g[idx + w] + 1;
      if (below < g[idx]) g[idx] = below;
    }
  }

  const distSq = new Float32Array(n);
  const s = new Int32Array(w);
  const t = new Int32Array(w);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let q = -1;
    for (let u = 0; u < w; u++) {
      const gu = g[row + u];
      if (gu >= INF) continue;
      if (q < 0) {
        q = 0;
        s[0] = u;
        t[0] = 0;
        continue;
      }
      const fu = gu * gu;
      while (q >= 0) {
        const sq = s[q];
        const x = t[q];
        const fsq = g[row + sq] * g[row + sq];
        const ds = (x - sq) * (x - sq) + fsq;
        const du = (x - u) * (x - u) + fu;
        if (ds > du) q--;
        else break;
      }
      if (q < 0) {
        q = 0;
        s[0] = u;
        t[0] = 0;
      } else {
        const sq = s[q];
        const fsq = g[row + sq] * g[row + sq];
        const sep = Math.floor((u * u - sq * sq + fu - fsq) / (2 * (u - sq)));
        const nw = sep + 1;
        if (nw < w) {
          q++;
          s[q] = u;
          t[q] = nw;
        }
      }
    }
    for (let u = w - 1; u >= 0; u--) {
      if (q < 0) continue;
      const sq = s[q];
      const dx = u - sq;
      const dy = g[row + sq];
      distSq[row + u] = dx * dx + dy * dy;
      if (u === t[q] && q > 0) q--;
    }
  }
  return distSq;
}

function pointSegDistSq(px, py, ax, ay, bx, by) {
  const vx = bx - ax, vy = by - ay;
  const wx = px - ax, wy = py - ay;
  const lenSq = vx * vx + vy * vy;
  const t = lenSq > 1e-6 ? clamp((wx * vx + wy * vy) / lenSq, 0, 1) : 0;
  const dx = px - (ax + vx * t);
  const dy = py - (ay + vy * t);
  return dx * dx + dy * dy;
}

function strokeMaskEval(stroke, x, y) {
  const pts = stroke.points || [];
  if (!pts.length) return 0;
  const r = Math.max(1, Number(stroke.radius) || 12);
  const rSq = r * r;
  let minDistSq = Infinity;
  if (pts.length === 1) {
    const dx = x - pts[0][0], dy = y - pts[0][1];
    minDistSq = dx * dx + dy * dy;
  } else {
    for (let i = 1; i < pts.length; i++) {
      const d = pointSegDistSq(x, y, pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]);
      if (d < minDistSq) minDistSq = d;
    }
  }
  if (minDistSq >= rSq) return 0;
  const d = Math.sqrt(minDistSq);
  const soft = clamp(Number(stroke.softness ?? 0.35), 0.05, 0.9);
  const inner = r * (1 - soft);
  if (d <= inner) return 1;
  const t = clamp((r - d) / Math.max(0.5, r - inner), 0, 1);
  return t * t * (3 - 2 * t);
}

function applyStrokeBounds(strokes, w, h, fn) {
  for (const st of strokes) {
    const pts = st && Array.isArray(st.points) ? st.points : [];
    if (!pts.length) continue;
    const r = Math.max(1, Number(st.radius) || 12);
    let minX = w, minY = h, maxX = -1, maxY = -1;
    for (const pt of pts) {
      if (pt[0] < minX) minX = pt[0];
      if (pt[0] > maxX) maxX = pt[0];
      if (pt[1] < minY) minY = pt[1];
      if (pt[1] > maxY) maxY = pt[1];
    }
    const x0 = clamp(Math.floor(minX - r - 1), 0, w - 1);
    const y0 = clamp(Math.floor(minY - r - 1), 0, h - 1);
    const x1 = clamp(Math.ceil(maxX + r + 1), 0, w - 1);
    const y1 = clamp(Math.ceil(maxY + r + 1), 0, h - 1);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const wgt = strokeMaskEval(st, x, y);
        if (wgt > 0) fn(y * w + x, wgt);
      }
    }
  }
}

function decontaminateForeground(src, out, alpha, preFeatherAlpha, preDistSq, w, h, defringe) {
  const n = w * h;
  let hasFringe = false;
  for (let i = 0; i < n; i++) {
    if (alpha[i] > 0 && (preFeatherAlpha[i] < 245 || (preDistSq && preDistSq[i] <= 6.25))) {
      hasFringe = true;
      break;
    }
  }
  if (!hasFringe) return;

  let fgR = new Float32Array(n);
  let fgG = new Float32Array(n);
  let fgB = new Float32Array(n);
  let fgW = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const inside = preFeatherAlpha[i] >= 240 && (!preDistSq || preDistSq[i] >= 4.0);
    if (inside) {
      const p = i * 4;
      fgR[i] = src[p];
      fgG[i] = src[p + 1];
      fgB[i] = src[p + 2];
      fgW[i] = 1;
    }
  }

  let nxR = new Float32Array(n);
  let nxG = new Float32Array(n);
  let nxB = new Float32Array(n);
  let nxW = new Float32Array(n);
  for (let pass = 0; pass < 4; pass++) {
    nxR.set(fgR); nxG.set(fgG); nxB.set(fgB); nxW.set(fgW);
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const idx = row + x;
        if (fgW[idx] > 0) continue;
        let sr = 0, sg = 0, sb = 0, sw = 0;
        const y0 = Math.max(0, y - 1), y1 = Math.min(h - 1, y + 1);
        const x0 = Math.max(0, x - 1), x1 = Math.min(w - 1, x + 1);
        for (let yy = y0; yy <= y1; yy++) {
          const rOff = yy * w;
          for (let xx = x0; xx <= x1; xx++) {
            const ni = rOff + xx;
            const wgt = fgW[ni];
            if (wgt > 0) {
              sr += fgR[ni] * wgt;
              sg += fgG[ni] * wgt;
              sb += fgB[ni] * wgt;
              sw += wgt;
            }
          }
        }
        if (sw > 0) {
          nxR[idx] = sr / sw;
          nxG[idx] = sg / sw;
          nxB[idx] = sb / sw;
          nxW[idx] = 1;
        }
      }
    }
    [fgR, nxR] = [nxR, fgR];
    [fgG, nxG] = [nxG, fgG];
    [fgB, nxB] = [nxB, fgB];
    [fgW, nxW] = [nxW, fgW];
  }

  for (let i = 0; i < n; i++) {
    const a = alpha[i];
    if (a <= 0 || fgW[i] <= 0) continue;
    const preA = preFeatherAlpha[i];
    const dist = preDistSq ? Math.sqrt(preDistSq[i]) : 99;
    if (preA < 245 || dist <= 2.5) {
      const spill = preA < 245
        ? (1 - preA / 255)
        : clamp(1 - (dist - 1) / 1.5, 0, 1);
      const mix = clamp(spill * defringe, 0, 0.95);
      const inv = 1 - mix;
      const p = i * 4;
      out[p] = clamp(Math.round(src[p] * inv + fgR[i] * mix), 0, 255);
      out[p + 1] = clamp(Math.round(src[p + 1] * inv + fgG[i] * mix), 0, 255);
      out[p + 2] = clamp(Math.round(src[p + 2] * inv + fgB[i] * mix), 0, 255);
    }
  }
}

/**
 * 对 ImageData（或兼容对象）执行非破坏性智能抠图与边缘羽化
 */
export function removeBackgroundData(imgData, opts = {}) {
  const w = imgData ? (imgData.width | 0) : 0;
  const h = imgData ? (imgData.height | 0) : 0;
  const src = imgData && imgData.data;
  if (w <= 0 || h <= 0 || !src || src.length < w * h * 4) return imgData;
  const out = new Uint8ClampedArray(src);
  const n = w * h;

  const mode = opts.mode === 'global' ? 'global' : 'flood';
  const color = Array.isArray(opts.color) && opts.color.length >= 3
    ? opts.color : sampleCornerBgColor(imgData);
  const [tr, tg, tb] = color;
  const tolerance = Number.isFinite(Number(opts.tolerance))
    ? clamp(Number(opts.tolerance), 0, 160) : 32;
  const feather = Number.isFinite(Number(opts.feather))
    ? clamp(Number(opts.feather), 0, 20) : 0;
  const erode = Number.isFinite(Number(opts.erode))
    ? clamp(Math.round(Number(opts.erode)), 0, 6) : 0;
  const defringe = Number.isFinite(Number(opts.defringe))
    ? clamp(Number(opts.defringe), 0, 1) : 0.7;
  const includeEdges = opts.includeEdges !== false;
  const seeds = Array.isArray(opts.seeds) ? opts.seeds : [];
  const strokes = Array.isArray(opts.strokes) ? opts.strokes : [];
  const softBand = tolerance <= 0 ? 0 : Math.max(5, tolerance * 0.35);
  const maxDist = tolerance + softBand;

  const origAlpha = new Uint8Array(n);
  for (let i = 0; i < n; i++) origAlpha[i] = src[i * 4 + 3];
  const alpha = new Uint8Array(origAlpha);

  if (mode === 'flood') {
    const visited = new Uint8Array(n);
    const queue = new Int32Array(n);

    const floodRemove = (startList, targetColor) => {
      const [cr, cg, cb] = targetColor;
      visited.fill(0);
      let head = 0, tail = 0;
      const tryPush = idx => {
        if (visited[idx]) return;
        const p = idx * 4;
        if (origAlpha[idx] < 16 || colorDist(src[p], src[p + 1], src[p + 2], cr, cg, cb) <= tolerance) {
          visited[idx] = 1;
          queue[tail++] = idx;
        }
      };
      for (const sIdx of startList) tryPush(sIdx);
      while (head < tail) {
        const idx = queue[head++];
        const x = idx % w, y = (idx / w) | 0;
        if (x > 0) tryPush(idx - 1);
        if (x + 1 < w) tryPush(idx + 1);
        if (y > 0) tryPush(idx - w);
        if (y + 1 < h) tryPush(idx + w);
      }
      const checkSoftNb = (nb, cr, cg, cb) => {
        if (visited[nb] || alpha[nb] === 0) return;
        const p = nb * 4;
        const d = colorDist(src[p], src[p + 1], src[p + 2], cr, cg, cb);
        if (d <= maxDist) {
          const ka = clamp((d - tolerance) / softBand, 0, 1);
          alpha[nb] = Math.min(alpha[nb], Math.round(origAlpha[nb] * ka));
        }
      };
      for (let k = 0; k < tail; k++) {
        const idx = queue[k];
        alpha[idx] = 0;
        if (softBand > 0) {
          const x = idx % w, y = (idx / w) | 0;
          if (x > 0) checkSoftNb(idx - 1, cr, cg, cb);
          if (x + 1 < w) checkSoftNb(idx + 1, cr, cg, cb);
          if (y > 0) checkSoftNb(idx - w, cr, cg, cb);
          if (y + 1 < h) checkSoftNb(idx + w, cr, cg, cb);
        }
      }
    };

    if (includeEdges) {
      const border = [];
      for (let x = 0; x < w; x++) {
        border.push(x);
        if (h > 1) border.push((h - 1) * w + x);
      }
      for (let y = 1; y < h - 1; y++) {
        border.push(y * w);
        if (w > 1) border.push(y * w + (w - 1));
      }
      floodRemove(border, color);
    }
    for (const s of seeds) {
      let sx, sy, sc = color;
      if (Array.isArray(s) && s.length >= 2) {
        sx = clamp(Math.round(s[0]), 0, w - 1);
        sy = clamp(Math.round(s[1]), 0, h - 1);
      } else if (s && Number.isFinite(s.x) && Number.isFinite(s.y)) {
        sx = clamp(Math.round(s.x), 0, w - 1);
        sy = clamp(Math.round(s.y), 0, h - 1);
        if (Array.isArray(s.color) && s.color.length >= 3) sc = s.color;
      } else continue;
      floodRemove([sy * w + sx], sc);
    }
  } else {
    const applyGlobalColor = (cr, cg, cb) => {
      for (let i = 0; i < n; i++) {
        const p = i * 4;
        const d = colorDist(src[p], src[p + 1], src[p + 2], cr, cg, cb);
        const k = softBand <= 0 ? (d <= 0.5 ? 0 : 1) : clamp((d - tolerance) / softBand, 0, 1);
        alpha[i] = Math.min(alpha[i], Math.round(origAlpha[i] * k));
      }
    };
    if (includeEdges || !seeds.length) {
      applyGlobalColor(tr, tg, tb);
    }
    for (const s of seeds) {
      let sc = [tr, tg, tb];
      if (s && Array.isArray(s.color) && s.color.length >= 3) {
        sc = s.color;
      } else if (Array.isArray(s) && s.length >= 2) {
        const sx = clamp(Math.round(s[0]), 0, w - 1);
        const sy = clamp(Math.round(s[1]), 0, h - 1);
        const idx = (sy * w + sx) * 4;
        sc = [src[idx], src[idx + 1], src[idx + 2]];
      } else if (s && Number.isFinite(s.x) && Number.isFinite(s.y)) {
        const sx = clamp(Math.round(s.x), 0, w - 1);
        const sy = clamp(Math.round(s.y), 0, h - 1);
        const idx = (sy * w + sx) * 4;
        sc = [src[idx], src[idx + 1], src[idx + 2]];
      } else continue;
      applyGlobalColor(sc[0], sc[1], sc[2]);
    }
  }

  // 手动擦除笔先于腐蚀和羽化生效
  const eraseStrokes = strokes.filter(s => s && s.type === 'erase');
  if (eraseStrokes.length) {
    applyStrokeBounds(eraseStrokes, w, h, (idx, wgt) => {
      alpha[idx] = Math.min(alpha[idx], Math.round(alpha[idx] * (1 - wgt)));
    });
  }

  const preFeatherAlpha = new Uint8Array(alpha);
  let distSq = computeDistanceSqToZero(alpha, w, h);

  if (erode > 0 && distSq) {
    const erodeSq = erode * erode;
    for (let i = 0; i < n; i++) {
      if (distSq[i] <= erodeSq) alpha[i] = 0;
    }
    if (feather > 0.05) distSq = computeDistanceSqToZero(alpha, w, h);
  }

  const preDistSq = erode > 0 ? computeDistanceSqToZero(preFeatherAlpha, w, h) : distSq;

  if (feather > 0.05 && distSq) {
    const denom = feather + 0.5;
    const minDist = erode > 0 ? 0.0 : 0.5;
    for (let i = 0; i < n; i++) {
      const a = alpha[i];
      if (a === 0) continue;
      const d = Math.sqrt(distSq[i]);
      if (d < feather + 1.0) {
        const t = clamp((d - minDist) / denom, 0, 1);
        const wgt = t * t * (3 - 2 * t);
        alpha[i] = Math.round(a * wgt);
      }
    }
  }

  if (defringe > 0 && preDistSq) {
    decontaminateForeground(src, out, alpha, preFeatherAlpha, preDistSq, w, h, defringe);
  }

  // 手动恢复笔在最后生效，直接还原原始颜色与透明度
  const restoreStrokes = strokes.filter(s => s && s.type === 'restore');
  if (restoreStrokes.length) {
    applyStrokeBounds(restoreStrokes, w, h, (idx, wgt) => {
      alpha[idx] = Math.max(alpha[idx], Math.round(alpha[idx] * (1 - wgt) + origAlpha[idx] * wgt));
      const p = idx * 4;
      out[p] = clamp(Math.round(out[p] * (1 - wgt) + src[p] * wgt), 0, 255);
      out[p + 1] = clamp(Math.round(out[p + 1] * (1 - wgt) + src[p + 1] * wgt), 0, 255);
      out[p + 2] = clamp(Math.round(out[p + 2] * (1 - wgt) + src[p + 2] * wgt), 0, 255);
    });
  }

  for (let i = 0; i < n; i++) {
    out[i * 4 + 3] = alpha[i];
  }
  return { width: w, height: h, data: out };
}

export function removeBackground(source, opts = {}) {
  const img = getImageDataFromSource(source);
  const res = removeBackgroundData(img, opts);
  const c = document.createElement('canvas');
  c.width = res.width;
  c.height = res.height;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.putImageData(new ImageData(res.data, res.width, res.height), 0, 0);
  return c;
}

/**
 * 超大图实时编辑预览加速版（超过 maxDim 时按比例降采样计算）
 */
export function removeBackgroundPreview(source, opts = {}, maxDim = 960) {
  const w = source.naturalWidth || source.videoWidth || source.width || 1;
  const h = source.naturalHeight || source.videoHeight || source.height || 1;
  const peak = Math.max(w, h);
  if (peak <= maxDim) return removeBackground(source, opts);

  const sc = maxDim / peak;
  const pw = Math.max(1, Math.round(w * sc));
  const ph = Math.max(1, Math.round(h * sc));
  const tmp = document.createElement('canvas');
  tmp.width = pw;
  tmp.height = ph;
  const ctx = tmp.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(source, 0, 0, pw, ph);

  const scaledOpts = {
    ...opts,
    feather: (Number(opts.feather) || 0) * sc,
    erode: Math.round((Number(opts.erode) || 0) * sc),
    seeds: (opts.seeds || []).map(s => (Array.isArray(s)
      ? [s[0] * sc, s[1] * sc]
      : { ...s, x: s.x * sc, y: s.y * sc })),
    strokes: (opts.strokes || []).map(st => ({
      ...st,
      radius: Math.max(1, (Number(st.radius) || 12) * sc),
      points: (st.points || []).map(pt => [pt[0] * sc, pt[1] * sc])
    }))
  };
  return removeBackground(tmp, scaledOpts);
}

export async function canvasToPngBytes(canvas) {
  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob(b => (b ? resolve(b) : reject(new Error('PNG 编码失败'))), 'image/png');
  });
  return new Uint8Array(await blob.arrayBuffer());
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * 零依赖 ZIP (Store) 打包器：entries = [{ path, data: Uint8Array | string }]
 */
export function buildZipBlob(entries) {
  if (entries.length > 65535) throw new Error('ZIP 条目过多');
  const seen = new Set();
  let totalSize = 0;
  for (const item of entries) {
    const path = String(item.path).replace(/\\/g, '/').replace(/^\/+/, '');
    if (!path || path.split('/').includes('..') || /^[a-zA-Z]:/.test(path)) {
      throw new Error('ZIP 路径非法：' + item.path);
    }
    if (seen.has(path.toLowerCase())) throw new Error('ZIP 路径重复：' + path);
    seen.add(path.toLowerCase());
    totalSize += (item.data && item.data.length) || 0;
    if (totalSize > 0xffffffff) throw new Error('ZIP 总大小超出格式上限');
  }
  const enc = new TextEncoder();
  const parts = [];
  const centrals = [];
  let offset = 0;

  for (const item of entries) {
    const normPath = String(item.path).replace(/\\/g, '/').replace(/^\/+/, '');
    const nameBytes = enc.encode(normPath);
    const data = item.data instanceof Uint8Array
      ? item.data
      : enc.encode(typeof item.data === 'string' ? item.data : JSON.stringify(item.data, null, 2));
    const crc = crc32(data);

    const lfh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lfh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 0, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lfh.set(nameBytes, 30);
    parts.push(lfh, data);

    const cd = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    cd.set(nameBytes, 46);
    centrals.push(cd);

    offset += lfh.length + data.length;
  }

  let cdSize = 0;
  for (const cd of centrals) cdSize += cd.length;
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);

  return new Blob([...parts, ...centrals, eocd], { type: 'application/zip' });
}
