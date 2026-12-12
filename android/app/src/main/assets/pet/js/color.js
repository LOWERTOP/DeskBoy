// 袜子 / 内裤运行时换色（移植自桌面版 Python 算法，结果逐像素一致）
// 所有掩膜都基于原图像素判定，处理结果写回新的 ImageData

function dilate(bin, w, h, r) {
  // 方形核最大值滤波（等价 PIL MaxFilter(2r+1)，边界按边缘像素延展）
  const tmp = new Uint8Array(w * h);
  const out = new Uint8Array(w * h);
  if (r <= 0) { out.set(bin); return out; }
  const dq = new Int32Array(Math.max(w, h) + 1);
  for (let y = 0; y < h; y++) {
    const off = y * w;
    let head = 0, tail = 0;
    for (let x = 0; x < w + r; x++) {
      if (x < w) {
        const v = bin[off + x];
        while (tail > head && bin[off + dq[tail - 1]] <= v) tail--;
        dq[tail++] = x;
      }
      const p = x - r;
      if (p >= 0 && p < w) {
        while (dq[head] < p - r) head++;
        tmp[off + p] = bin[off + dq[head]];
      }
    }
  }
  for (let x = 0; x < w; x++) {
    let head = 0, tail = 0;
    for (let y = 0; y < h + r; y++) {
      if (y < h) {
        const v = tmp[y * w + x];
        while (tail > head && tmp[dq[tail - 1] * w + x] <= v) tail--;
        dq[tail++] = y;
      }
      const p = y - r;
      if (p >= 0 && p < h) {
        while (dq[head] < p - r) head++;
        out[p * w + x] = tmp[dq[head] * w + x];
      }
    }
  }
  return out;
}

function erode(bin, w, h, r) {
  const inv = new Uint8Array(w * h);
  for (let i = 0; i < bin.length; i++) inv[i] = bin[i] ? 0 : 1;
  const d = dilate(inv, w, h, r);
  for (let i = 0; i < d.length; i++) d[i] = d[i] ? 0 : 1;
  return d;
}

function closeBin(bin, w, h, r) {
  return erode(dilate(bin, w, h, r), w, h, r);
}

function openBin(bin, w, h, r) {
  return dilate(erode(bin, w, h, r), w, h, r);
}

function labelRuns(mask, w, h) {
  // 游程 + 并查集的 8 邻域连通标记
  const parent = [0];
  const find = x => {
    let r = x;
    while (parent[r] !== r) r = parent[r];
    let c = x;
    while (parent[c] !== r) { const n = parent[c]; parent[c] = r; c = n; }
    return r;
  };
  const runs = [];
  for (let y = 0; y < h; y++) {
    const rowRuns = [];
    let x = 0;
    const off = y * w;
    while (x < w) {
      if (mask[off + x]) {
        const s = x;
        while (x < w && mask[off + x]) x++;
        const e = x - 1;
        const lab = parent.length;
        parent.push(lab);
        if (y > 0) {
          for (const [ps, pe, pl] of runs[y - 1]) {
            if (ps <= e && pe >= s) {
              const ra = find(lab), rb = find(pl);
              if (ra !== rb) parent[rb] = ra;
            }
          }
        }
        rowRuns.push([s, e, lab]);
      } else x++;
    }
    runs.push(rowRuns);
  }
  const labels = new Int32Array(w * h).fill(-1);
  const areas = new Map();
  const ext = new Map();
  for (let y = 0; y < h; y++) {
    const off = y * w;
    for (const [s, e, lab] of runs[y]) {
      const r = find(lab);
      areas.set(r, (areas.get(r) || 0) + (e - s + 1));
      const ex = ext.get(r);
      if (ex) {
        ex[1] = y;
        if (s < ex[2]) ex[2] = s;
        if (e > ex[3]) ex[3] = e;
      } else ext.set(r, [y, y, s, e]);
      labels.fill(r, off + s, off + e + 1);
    }
  }
  return { labels, areas, ext };
}

function growFill(keep, cand, w, h, grow = 21) {
  let minX = w, minY = h, maxX = 0, maxY = 0, any = false;
  for (let y = 0; y < h; y++) {
    const off = y * w;
    for (let x = 0; x < w; x++) {
      if (keep[off + x]) {
        any = true;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (!any) return null;
  const y0 = Math.max(0, minY - 2), y1 = Math.min(h, maxY + 3);
  const x0 = Math.max(0, minX - 2), x1 = Math.min(w, maxX + 3);
  const rw = x1 - x0, rh = y1 - y0;
  let roi = new Uint8Array(rw * rh);
  for (let y = 0; y < rh; y++) {
    for (let x = 0; x < rw; x++) roi[y * rw + x] = keep[(y + y0) * w + x + x0] ? 1 : 0;
  }
  if (grow) {
    const near = dilate(roi, rw, rh, Math.floor((grow - 1) / 2));
    for (let y = 0; y < rh; y++) {
      for (let x = 0; x < rw; x++) {
        const gi = (y + y0) * w + x + x0;
        roi[y * rw + x] = roi[y * rw + x] || (cand[gi] && near[y * rw + x]) ? 1 : 0;
      }
    }
  }
  for (let i = 0; i < 3; i++) roi = closeBin(roi, rw, rh, 4);
  const mask = new Uint8Array(w * h);
  for (let y = 0; y < rh; y++) {
    for (let x = 0; x < rw; x++) mask[(y + y0) * w + x + x0] = roi[y * rw + x] ? 1 : 0;
  }
  // 外扩 2px 吃掉袜口抗锯齿白边（在整幅掩膜上做，边界可继续外扩）
  return dilate(mask, w, h, 2);
}

function whiteCand(a, w, h, alphaMin, neutral) {
  const cand = new Uint8Array(w * h);
  for (let i = 0, p = 0; i < a.length; i += 4, p++) {
    if (a[i + 3] <= alphaMin) continue;
    const r = a[i], g = a[i + 1], b = a[i + 2];
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    if (mx >= 120 && mx - mn <= neutral) cand[p] = 1;
  }
  return cand;
}

function sockMask(a, w, h, key) {
  let cand = whiteCand(a, w, h, 8, 40);
  if (key === 'struggle') {
    const lim = Math.floor(h * 0.42);
    for (let y = 0; y < lim; y++) cand.fill(0, y * w, y * w + w);
  }
  if (key === 'typing') {
    // 敲键盘帧：键盘本身也是浅色大块，会被面积阈值当成袜子；只保留下半区的袜子
    const lim = Math.floor(h * 0.68);
    for (let y = 0; y < lim; y++) cand.fill(0, y * w, y * w + w);
  }
  let any = false;
  for (let i = 0; i < cand.length; i++) if (cand[i]) { any = true; break; }
  if (!any) return null;
  let thr = 1000;
  if (key === 'sock4') {
    cand = closeBin(cand, w, h, 4);
    thr = 500;
  }
  const { labels, areas } = labelRuns(cand, w, h);
  const keep = new Uint8Array(w * h);
  for (const [lab, area] of areas) {
    if (area >= thr) {
      for (let i = 0; i < labels.length; i++) if (labels[i] === lab) keep[i] = 1;
    }
  }
  let k = false;
  for (let i = 0; i < keep.length; i++) if (keep[i]) { k = true; break; }
  return k ? growFill(keep, cand, w, h) : null;
}

function underwearMask(a, w, h, key) {
  const dark = new Uint8Array(w * h);
  for (let i = 0, p = 0; i < a.length; i += 4, p++) {
    if (a[i + 3] <= 200) continue;
    const r = a[i], g = a[i + 1], b = a[i + 2];
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    if (mx < 105 && mx - mn < 50) dark[p] = 1;
  }
  const ex = {
    blank: [0, 130, 0, 9999], phone: [0, 150, 0, 305],
    yawn: [0, 100, 0, 322]
  }[key];
  if (ex) {
    const [c0, c1, r0, r1] = ex;
    const ya = Math.max(0, r0), yb = Math.min(h, r1);
    const xa = Math.max(0, c0), xb = Math.min(w, c1);
    for (let y = ya; y < yb; y++) dark.fill(0, y * w + xa, y * w + xb);
  }
  let any = false;
  for (let i = 0; i < dark.length; i++) if (dark[i]) { any = true; break; }
  if (!any) return null;
  const opened = openBin(dark, w, h, 1);
  const { labels, areas, ext } = labelRuns(opened, w, h);
  let bestCy = -1;
  const cands = [];
  for (const [lab, area] of areas) {
    if (area < 600) continue;
    const e = ext.get(lab);
    const cy = (e[0] + e[1]) * 0.5;
    cands.push([cy, lab]);
    if (cy > bestCy) bestCy = cy;
  }
  if (!cands.length) return null;
  const keep = new Uint8Array(w * h);
  for (const [cy, lab] of cands) {
    if (cy >= bestCy - 55) {
      for (let i = 0; i < labels.length; i++) if (labels[i] === lab) keep[i] = 1;
    }
  }
  if (key === 'typing') {
    let seen = 0;
    for (let y = 0; y < h && seen < 40; y++) {
      let cnt = 0;
      const off = y * w;
      for (let x = 0; x < w; x++) if (keep[off + x]) cnt++;
      if (!cnt) continue;
      seen++;
      if (cnt >= 60) break;
      keep.fill(0, off, off + w);
    }
  }
  const box = new Uint8Array(w * h);
  let minX = w, minY = h, maxX = -1, maxY = -1;
  for (let y = 0; y < h; y++) {
    const off = y * w;
    for (let x = 0; x < w; x++) {
      if (keep[off + x]) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return null;
  const rowsOk = new Uint8Array(h);
  for (let y = 0; y < h; y++) {
    let cnt = 0;
    const off = y * w;
    for (let x = 0; x < w; x++) if (keep[off + x]) cnt++;
    if (cnt) rowsOk[y] = 1;
  }
  const raw = new Uint8Array(w * h);
  for (let y = minY; y <= maxY; y++) {
    if (!rowsOk[y]) continue;
    const off = y * w;
    for (let x = minX; x <= maxX; x++) {
      if (dark[off + x]) { raw[off + x] = 1; box[off + x] = 1; }
    }
  }
  // 被大腿/手臂切开的裤腰碎片（面积很小、落在内裤带内且紧邻主体）也要一起刷白，
  // 否则这些残片会留在腿根两侧显示成黑边
  for (const [lab, area] of areas) {
    if (area < 12 || area >= 600) continue;
    const e = ext.get(lab);
    const cy = (e[0] + e[1]) * 0.5;
    const cx = (e[2] + e[3]) * 0.5;
    if (cy < bestCy - 55) continue;
    if (cx < minX - 90 || cx > maxX + 90) continue;
    for (let i = 0; i < labels.length; i++) if (labels[i] === lab) raw[i] = 1;
  }
  // 内裤两侧贴边的那条深色裤边常被轮廓线隔开、又细到过不了开运算，
  // 直接在外接框左右各放宽 28px、上下 4px 的范围内，把不透明深色像素一并刷白
  const ex0 = Math.max(0, minX - 28), ex1 = Math.min(w - 1, maxX + 28);
  const ey0 = Math.max(0, minY - 4), ey1 = Math.min(h - 1, maxY + 4);
  for (let y = ey0; y <= ey1; y++) {
    const off = y * w;
    for (let x = ex0; x <= ex1; x++) {
      if (dark[off + x]) raw[off + x] = 1;
    }
  }
  let m = dilate(raw, w, h, 1);  // 只做 1px 外扩：新素材的裤边常常只有 1px 宽，开运算会整条抹掉
  // 裤边最外一圈是半透明的深色抗锯齿像素，会被漏掉并在腿根显出一条黑边；
  // 贴着掩膜 2px、仍是深色的像素一起刷白（只改 RGB，alpha 保持原样）
  const ring = dilate(m, w, h, 2);
  for (let i = 0, p = 0; p < w * h; i += 4, p++) {
    if (m[p] || !ring[p]) continue;
    if (a[i + 3] <= 8) continue;
    const mx = Math.max(a[i], a[i + 1], a[i + 2]);
    const mn = Math.min(a[i], a[i + 1], a[i + 2]);
    if (mx < 135 && mx - mn < 60) m[p] = 1;
  }
  return m;
}

function sockMaskBase(a, w, h, key) {
  const cand = whiteCand(a, w, h, 8, 40);
  if (key === 'typing') {
    // 敲键盘帧的键盘也是浅色块，左端被手挡住后面积变小巧好落进袜子阈值，先切掉上半区
    const lim = Math.floor(h * 0.68);
    for (let y = 0; y < lim; y++) cand.fill(0, y * w, y * w + w);
  }
  let any = false;
  for (let i = 0; i < cand.length; i++) if (cand[i]) { any = true; break; }
  if (!any) return null;
  const { labels, areas, ext } = labelRuns(cand, w, h);
  const items = [];
  for (const [lab, area] of areas) {
    if (area >= 60 && area <= 7000) items.push([area, lab]);
  }
  if (!items.length) return null;
  items.sort((p, q) => {
    const ep = ext.get(p[1]), eq = ext.get(q[1]);
    return (eq[0] + eq[1]) - (ep[0] + ep[1]);
  });
  const first = ext.get(items[0][1]);
  const best = (first[0] + first[1]) * 0.5;
  const keep = new Uint8Array(w * h);
  for (const [, lab] of items) {
    const e = ext.get(lab);
    const cy = (e[0] + e[1]) * 0.5;
    if (cy >= best - 100) {
      for (let i = 0; i < labels.length; i++) if (labels[i] === lab) keep[i] = 1;
    }
  }
  for (const [, lab] of items) {
    const e = ext.get(lab);
    const cx = (e[2] + e[3]) * 0.5;
    const cy = (e[0] + e[1]) * 0.5;
    if (cx < 130 && cy > 200 && cy < 360) {
      for (let i = 0; i < labels.length; i++) if (labels[i] === lab) keep[i] = 1;
    } else if (key === 'sock4' && cy < 150 && cx > 260) {
      for (let i = 0; i < labels.length; i++) if (labels[i] === lab) keep[i] = 1;
    }
  }
  let k = false;
  for (let i = 0; i < keep.length; i++) if (keep[i]) { k = true; break; }
  return k ? growFill(keep, cand, w, h) : null;
}

export function recolorCanvas(canvas, key, sockBlack, underwearWhite, skin) {
  const w = canvas.width, h = canvas.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const img = ctx.getImageData(0, 0, w, h);
  const a = img.data;
  const n = w * h;
  const lum = new Float32Array(n);
  for (let i = 0, p = 0; i < a.length; i += 4, p++) {
    lum[p] = (a[i] + a[i + 1] + a[i + 2]) / 3;
  }
  const out = new Uint8ClampedArray(a);
  let changed = false;
  if (sockBlack) {
    const m = skin === 'summer' ? sockMask(a, w, h, key) : sockMaskBase(a, w, h, key);
    if (m) {
      for (let i = 0, p = 0; p < n; i += 4, p++) {
        if (!m[p]) continue;
        const shade = Math.max(0, Math.min(60, lum[p] * 0.13 + 3));
        out[i] = out[i + 1] = out[i + 2] = shade;
      }
      const ring = dilate(m, w, h, 5);
      for (let i = 0, p = 0; p < n; i += 4, p++) {
        if (!ring[p] || m[p]) continue;
        if (a[i + 3] <= 8) continue;
        const mx = Math.max(a[i], a[i + 1], a[i + 2]);
        const mn = Math.min(a[i], a[i + 1], a[i + 2]);
        if (mx - mn <= 55) {
          out[i] = a[i] * 0.3;
          out[i + 1] = a[i + 1] * 0.3;
          out[i + 2] = a[i + 2] * 0.3;
        }
      }
      changed = true;
    }
  }
  if (underwearWhite && skin === 'summer') {
    const m = underwearMask(a, w, h, key);
    if (m) {
      for (let i = 0, p = 0; p < n; i += 4, p++) {
        if (!m[p]) continue;
        const shade = Math.max(0, Math.min(255, 224 + lum[p] * 0.14));
        out[i] = out[i + 1] = out[i + 2] = shade;
      }
      changed = true;
    }
  }
  if (changed) {
    img.data.set(out);
    ctx.putImageData(img, 0, 0);
  }
  return changed;
}
