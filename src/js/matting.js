// 智能抠图、透明包围盒计算、自动适配缩放与零依赖 ZIP 打包工具

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

function getImageDataFromSource(source) {
  if (source && source.data && Number.isFinite(source.width) && Number.isFinite(source.height)) {
    return source;
  }
  const w = source.naturalWidth || source.videoWidth || source.width || 1;
  const h = source.naturalHeight || source.videoHeight || source.height || 1;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(source, 0, 0, w, h);
  return ctx.getImageData(0, 0, w, h);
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
  const img = getImageDataFromSource(source);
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
 * 从图像四角与四边采样主导背景色
 */
export function sampleCornerBgColor(source) {
  const img = getImageDataFromSource(source);
  const { data, width: w, height: h } = img;
  const pts = [
    [0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1],
    [Math.floor(w / 2), 0], [Math.floor(w / 2), h - 1],
    [0, Math.floor(h / 2)], [w - 1, Math.floor(h / 2)],
    [Math.min(w - 1, 2), Math.min(h - 1, 2)],
    [Math.max(0, w - 3), Math.min(h - 1, 2)]
  ];
  const buckets = new Map();
  for (const [x, y] of pts) {
    const i = (y * w + x) * 4;
    if (data[i + 3] < 128) continue;
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const key = `${r >> 4},${g >> 4},${b >> 4}`;
    const entry = buckets.get(key) || { count: 0, sr: 0, sg: 0, sb: 0 };
    entry.count++;
    entry.sr += r; entry.sg += g; entry.sb += b;
    buckets.set(key, entry);
  }
  let best = null;
  for (const e of buckets.values()) {
    if (!best || e.count > best.count) best = e;
  }
  if (!best) return [255, 255, 255];
  return [
    Math.round(best.sr / best.count),
    Math.round(best.sg / best.count),
    Math.round(best.sb / best.count)
  ];
}

function colorDist(r, g, b, tr, tg, tb) {
  const dr = r - tr, dg = g - tg, db = b - tb;
  return Math.sqrt(2 * dr * dr + 4 * dg * dg + 3 * db * db) / 3;
}

function separableErode(alpha, w, h, radius) {
  if (radius <= 0) return alpha;
  const tmp = new Uint8Array(w * h);
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let m = 255;
      const x0 = Math.max(0, x - radius), x1 = Math.min(w - 1, x + radius);
      for (let xx = x0; xx <= x1; xx++) {
        const v = alpha[row + xx];
        if (v < m) m = v;
      }
      tmp[row + x] = m;
    }
  }
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let m = 255;
      const y0 = Math.max(0, y - radius), y1 = Math.min(h - 1, y + radius);
      for (let yy = y0; yy <= y1; yy++) {
        const v = tmp[yy * w + x];
        if (v < m) m = v;
      }
      out[row + x] = m;
    }
  }
  return out;
}

function boxBlurPass(src, dst, w, h, r) {
  const horiz = new Float32Array(w * h);
  const win = r * 2 + 1;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let sum = 0;
    for (let k = -r; k <= r; k++) {
      sum += src[row + clamp(k, 0, w - 1)];
    }
    for (let x = 0; x < w; x++) {
      horiz[row + x] = sum / win;
      sum += src[row + clamp(x + r + 1, 0, w - 1)] - src[row + clamp(x - r, 0, w - 1)];
    }
  }
  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let k = -r; k <= r; k++) {
      sum += horiz[clamp(k, 0, h - 1) * w + x];
    }
    for (let y = 0; y < h; y++) {
      dst[y * w + x] = sum / win;
      sum += horiz[clamp(y + r + 1, 0, h - 1) * w + x] - horiz[clamp(y - r, 0, h - 1) * w + x];
    }
  }
}

/**
 * 对 ImageData（或兼容对象）执行非破坏性智能抠图与边缘羽化
 */
export function removeBackgroundData(imgData, opts = {}) {
  const w = imgData.width, h = imgData.height;
  const src = imgData.data;
  const out = new Uint8ClampedArray(src);
  const n = w * h;

  const mode = opts.mode === 'global' ? 'global' : 'flood';
  const color = Array.isArray(opts.color) && opts.color.length >= 3
    ? opts.color : sampleCornerBgColor(imgData);
  const [tr, tg, tb] = color;
  const tolerance = clamp(Number(opts.tolerance) || 32, 0, 160);
  const feather = clamp(Number(opts.feather) || 0, 0, 20);
  const erode = clamp(Math.round(Number(opts.erode) || 0), 0, 6);
  const defringe = clamp(Number(opts.defringe ?? 0.7), 0, 1);
  const includeEdges = opts.includeEdges !== false;
  const seeds = Array.isArray(opts.seeds) ? opts.seeds : [];
  const softBand = Math.max(6, tolerance * 0.35);
  const maxDist = tolerance + softBand;

  const origAlpha = new Uint8Array(n);
  for (let i = 0; i < n; i++) origAlpha[i] = src[i * 4 + 3];

  let alpha = new Uint8Array(n);

  if (mode === 'flood') {
    const visited = new Uint8Array(n);
    const queue = new Int32Array(n);
    let head = 0, tail = 0;
    const tryPush = idx => {
      if (visited[idx]) return;
      const p = idx * 4;
      if (origAlpha[idx] < 16 || colorDist(src[p], src[p + 1], src[p + 2], tr, tg, tb) <= maxDist) {
        visited[idx] = 1;
        queue[tail++] = idx;
      }
    };
    if (includeEdges) {
      for (let x = 0; x < w; x++) {
        tryPush(x);
        tryPush((h - 1) * w + x);
      }
      for (let y = 1; y < h - 1; y++) {
        tryPush(y * w);
        tryPush(y * w + (w - 1));
      }
    }
    for (const s of seeds) {
      if (!Array.isArray(s) || s.length < 2) continue;
      const sx = clamp(Math.round(s[0]), 0, w - 1);
      const sy = clamp(Math.round(s[1]), 0, h - 1);
      tryPush(sy * w + sx);
    }
    while (head < tail) {
      const idx = queue[head++];
      const x = idx % w, y = (idx / w) | 0;
      if (x > 0) tryPush(idx - 1);
      if (x + 1 < w) tryPush(idx + 1);
      if (y > 0) tryPush(idx - w);
      if (y + 1 < h) tryPush(idx + w);
    }
    for (let i = 0; i < n; i++) {
      if (!visited[i]) {
        alpha[i] = origAlpha[i];
      } else {
        const p = i * 4;
        const d = colorDist(src[p], src[p + 1], src[p + 2], tr, tg, tb);
        const k = clamp((d - tolerance) / softBand, 0, 1);
        alpha[i] = Math.round(origAlpha[i] * k);
      }
    }
  } else {
    for (let i = 0; i < n; i++) {
      const p = i * 4;
      const d = colorDist(src[p], src[p + 1], src[p + 2], tr, tg, tb);
      const k = clamp((d - tolerance) / softBand, 0, 1);
      alpha[i] = Math.round(origAlpha[i] * k);
    }
  }

  if (erode > 0) {
    alpha = separableErode(alpha, w, h, erode);
  }

  if (feather > 0.05) {
    const r = Math.max(1, Math.round(feather));
    const fSrc = new Float32Array(n);
    const fDst = new Float32Array(n);
    for (let i = 0; i < n; i++) fSrc[i] = alpha[i];
    boxBlurPass(fSrc, fDst, w, h, r);
    boxBlurPass(fDst, fSrc, w, h, Math.max(1, Math.round(r * 0.6)));
    for (let i = 0; i < n; i++) {
      // 单向内收羽化：保证已抠除的透明背景不会反渗半透明白边
      alpha[i] = Math.min(alpha[i], clamp(Math.round(fSrc[i]), 0, 255));
    }
  }

  for (let i = 0; i < n; i++) {
    const a = alpha[i];
    const p = i * 4;
    out[p + 3] = a;
    if (defringe > 0 && a > 0 && a < 245) {
      const mix = clamp((1 - a / 255) * defringe, 0, 0.90);
      const inv = 1 - mix;
      out[p] = clamp(Math.round((out[p] - tr * mix) / inv), 0, 255);
      out[p + 1] = clamp(Math.round((out[p + 1] - tg * mix) / inv), 0, 255);
      out[p + 2] = clamp(Math.round((out[p + 2] - tb * mix) / inv), 0, 255);
    }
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
  const enc = new TextEncoder();
  const parts = [];
  const centrals = [];
  let offset = 0;

  for (const item of entries) {
    const nameBytes = enc.encode(String(item.path).replace(/^\/+/, ''));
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
