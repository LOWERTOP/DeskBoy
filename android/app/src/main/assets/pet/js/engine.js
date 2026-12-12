// 渲染引擎：动作合成、眨眼、腿部/手部微动、举牌、气泡、音符、特效
import {
  FILES, ACTIONS, NO_LOOP, ONESHOT, HIP_RATIO, SCALE_MIN, SCALE_MAX,
  DWELL, SKIN_DIRS
} from './config.js';
import { recolorCanvas } from './color.js';
import { buildClosedMap } from './eyes.js';

const BLEND_DUR = 0.6;
const MUSIC_FRAMES = ['music', 'music2', 'music3', 'music2'];
const MUSIC_FRAME_DUR = 0.24;
const LEG_PERIOD = 3.4;
const LEG_SWING = 0.06;
const HAND_TAP_DUR = 0.18;
const HAND_BOX_L = [0.205, 0.44, 0.440, 0.605];
const HAND_BOX_R = [0.590, 0.43, 0.855, 0.605];
const SHY_HAND_BOX = [0.300, 0.095, 0.475, 0.215];
const SHY_CHEEK = [[0.545, 0.325, 0.060], [0.735, 0.318, 0.055]];
const SCRATCH_GAP = [1.8, 3.2];
const SCRATCH_DUR = 1.0;
const KEY_ROWS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'];
const KEY_INDENT = [0.0, 0.28, 0.72];
const MAX_BUBBLES = 6;
const BUBBLE_LIFE = 1.15;
const NOTE_LIFE = 2.1;
const NOTE_GLYPHS = ['♪', '♫', '♩', '♬'];
const NOTE_COLORS = ['#ffbe54', '#ff9478', '#74c0ff'];
const NOTE_SPOTS = [[0.250, 0.200], [0.195, 0.100], [0.325, 0.045],
  [0.675, 0.045], [0.805, 0.100], [0.750, 0.200]];

const FONT_STACK = '"Microsoft YaHei UI","Microsoft YaHei","PingFang SC","Hiragino Sans GB","Noto Sans SC",sans-serif';

export function blinkCurve(p) {
  if (p < 0.30) return p / 0.30;
  if (p < 0.46) return 1;
  return Math.max(0, 1 - (p - 0.46) / 0.54);
}

export function keyPos(ch) {
  if (ch.length === 1 && ch >= '0' && ch <= '9') {
    return [0, 0.05 + 0.075 * Number(ch)];
  }
  const low = ch.toLowerCase();
  for (let r = 0; r < KEY_ROWS.length; r++) {
    const i = KEY_ROWS[r].indexOf(low);
    if (i >= 0) return [r, (KEY_INDENT[r] + i + 0.5) / 10.6];
  }
  return [1, 0.5];
}

const nowSec = () => performance.now() / 1000;
const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const ease = t => t * t * (3 - 2 * t);

function loadImage(urls) {
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => {
      urls.shift();
      if (!urls.length) return resolve(null);
      img.src = urls[0];
    };
    img.src = urls[0];
  });
}

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

export class Engine {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.scale = 0.4;
    this.hip = HIP_RATIO;
    this.skin = 'base';
    this.sockBlack = true;
    this.underwearWhite = false;
    this.CW = 512;
    this.CH = 518;
    this.W = 205;
    this.H = 500;
    this.petH = 207;
    this.headroom = 190;
    this.stage = null;
    this.stageCtx = null;
    this.scratch = null;
    this.scratchCtx = null;
    this.blend = null;
    this.sprites = new Map();
    this.closed = new Map();
    this.sig = new Map();
    this.legBoxCache = new Map();
    this.history = [];
    this.seqMode = false;
    this.loopOrder = [];
    this.actionOrder = [];
    this.dragging = false;
    this.phys = false;
    this.remind = false;
    this.handT0 = -10;
    this.handSide = 1;
    this.scratchT0 = -10;
    this.scratchNext = 0;
    this.bubbles = [];
    this.notes = [];
    this.fx = [];
    this.board = null;
    this.osd = null;
    this.squashK = 1;
    this.act = 'glance';
    this.prevAct = 'glance';
    this.dwellUntil = 0;
    this.blinkT0 = 0;
    this.blinkDur = 0.2;
    this.nextBlink = nowSec() + rand(2.2, 6.2);
  }

  async load(skin, sockBlack, underwearWhite) {
    const sub = SKIN_DIRS[skin] || '';
    const entries = await Promise.all(FILES.map(async ([key, prefix]) => {
      const urls = [];
      if (sub) urls.push(`assets/${sub}/${prefix}.png`);
      urls.push(`assets/${prefix}.png`);
      const img = await loadImage(urls);
      return img ? [key, img] : null;
    }));
    const imgs = entries.filter(Boolean);
    if (!imgs.length) throw new Error('assets 目录缺少素材');
    this.CW = Math.max(...imgs.map(([, im]) => im.width));
    this.CH = Math.max(...imgs.map(([, im]) => im.height));
    this.skin = skin;
    this.sockBlack = !!sockBlack;
    this.underwearWhite = !!underwearWhite;
    this.sprites = new Map();
    for (const [key, img] of imgs) {
      const c = makeCanvas(this.CW, this.CH);
      const cx = c.getContext('2d', { willReadFrequently: true });
      cx.drawImage(img, Math.floor((this.CW - img.width) / 2),
        this.CH - img.height);
      if (this.sockBlack || (this.underwearWhite && skin === 'summer')) {
        try { recolorCanvas(c, key, this.sockBlack, this.underwearWhite, skin); }
        catch (e) { /* 单帧换色失败不影响启动 */ }
      }
      this.sprites.set(key, c);
    }
    this.closed = buildClosedMap(this.sprites);
    this._buildSig();
    this.legBoxCache.clear();
    this.resize();
  }

  async reload(skin, sockBlack, underwearWhite) {
    const snapshot = this._snapshotPet();
    await this.load(skin, sockBlack, underwearWhite);
    if (snapshot) this.blend = { snap: snapshot, t0: nowSec(), dur: 0.3 };
  }

  _buildSig() {
    this.sig.clear();
    for (const [key, src] of this.sprites) {
      const c = makeCanvas(16, 16);
      const cx = c.getContext('2d', { willReadFrequently: true });
      cx.drawImage(src, 0, 0, 16, 16);
      const d = cx.getImageData(0, 0, 16, 16).data;
      const alpha = new Float32Array(256);
      for (let i = 0; i < 256; i++) alpha[i] = d[i * 4 + 3] / 255;
      this.sig.set(key, alpha);
    }
  }

  setScale(scale) {
    this.scale = clamp(scale, SCALE_MIN, SCALE_MAX);
    this.resize();
  }

  setHip(hip) {
    this.hip = clamp(hip, 0.3, 0.9);
    this.legBoxCache.clear();
    this.resize();
  }

  resize() {
    const W = Math.max(1, Math.round(this.CW * this.scale));
    const petH = Math.max(1, Math.round(this.CH * this.scale));
    const headroom = Math.round(clamp(120 + 120 * this.scale, 120, 260));
    this.W = W;
    this.petH = petH;
    this.headroom = headroom;
    this.H = petH + headroom;
    this.canvas.width = W;
    this.canvas.height = this.H;
    this.canvas.style.width = W + 'px';
    this.canvas.style.height = this.H + 'px';
    this.stage = makeCanvas(W, petH);
    this.stageCtx = this.stage.getContext('2d');
    this.scratch = makeCanvas(W, petH);
    this.scratchCtx = this.scratch.getContext('2d');
    this.blend = null;
    this.bubbles = [];
    this.notes = [];
    this.fx = [];
  }

  layout() {
    return {
      W: this.W, H: this.H, petH: this.petH, headroom: this.headroom,
      anchorY: this.headroom + this.hip * this.petH,
      scale: this.scale
    };
  }

  _snapshotPet() {
    if (!this.canvas || !this.W) return null;
    const c = makeCanvas(this.W, this.petH);
    const cx = c.getContext('2d');
    cx.drawImage(this.canvas, 0, this.headroom, this.W, this.petH, 0, 0, this.W, this.petH);
    return c;
  }

  // ---------- 动作 ----------
  currentKey(now) {
    if (this.act === 'music') {
      const idx = Math.floor(now / MUSIC_FRAME_DUR) % MUSIC_FRAMES.length;
      const key = MUSIC_FRAMES[idx];
      if (this.sprites.has(key)) return key;
      return 'music';
    }
    return this.act;
  }

  setAction(key, now = nowSec(), opts = {}) {
    if (!this.sprites.has(key)) return false;
    if (key === this.act) return false;
    const snapshot = this._snapshotPet() || this.blend?.snap || null;
    this.prevAct = this.act;
    this.act = key;
    this.history.push(key);
    if (this.history.length > 8) this.history = this.history.slice(-8);
    this.blend = snapshot ? { snap: snapshot, t0: now, dur: opts.dur || BLEND_DUR } : null;
    this.dwellUntil = now + (opts.dwell !== undefined ? opts.dwell :
      Math.max(3.5, rand(DWELL[0], DWELL[1]) * (ONESHOT.includes(key) ? 0.4 : 1)));
    this.handT0 = -10;
    return true;
  }

  poseDiff(a, b) {
    const sa = this.sig.get(a), sb = this.sig.get(b);
    if (!sa || !sb) return 0.5;
    let s = 0;
    for (let i = 0; i < sa.length; i++) s += Math.abs(sa[i] - sb[i]);
    return s / sa.length;
  }

  pickNext() {
    const avail = this.actionOrder.filter(k => this.sprites.has(k) && !NO_LOOP.includes(k));
    const enabled = this.loopOrder.filter(k => this.sprites.has(k) && !NO_LOOP.includes(k));
    const poolAll = enabled.length ? enabled : avail;
    if (!poolAll.length) return this.act;
    if (poolAll.length === 1) return poolAll[0];
    if (this.seqMode) {
      const i = poolAll.indexOf(this.act);
      return poolAll[(i + 1) % poolAll.length];
    }
    const recent = this.history.slice(-Math.min(3, poolAll.length - 1));
    let pool = poolAll.filter(k => !recent.includes(k) && k !== this.act);
    if (!pool.length) pool = poolAll.filter(k => k !== this.act);
    if (!pool.length) pool = poolAll.slice();
    const ones = pool.filter(k => ONESHOT.includes(k));
    if (ones.length && Math.random() < 0.18) {
      return ones[Math.floor(Math.random() * ones.length)];
    }
    const calm = pool.filter(k => !ONESHOT.includes(k));
    if (calm.length) pool = calm;
    let best = pool[0], bestScore = 1e9;
    for (const k of pool) {
      const score = this.poseDiff(this.act, k) + Math.random() * 0.22;
      if (score < bestScore) { best = k; bestScore = score; }
    }
    return best;
  }

  setLoop(loop, order, seqMode) {
    this.loopOrder = loop.slice();
    this.actionOrder = order.slice();
    this.seqMode = !!seqMode;
  }

  legBox(key) {
    const cacheKey = key + '@' + this.scale.toFixed(3) + '@' + this.hip;
    if (this.legBoxCache.has(cacheKey)) return this.legBoxCache.get(cacheKey);
    const src = this.sprites.get(key) || this.sprites.get('glance');
    let box = null;
    if (src) {
      const w = src.width, h = src.height;
      const cx = src.getContext('2d', { willReadFrequently: true });
      const d = cx.getImageData(0, 0, w, h).data;
      const y0 = Math.min(h, Math.round(this.hip * h));
      let minX = w, maxX = -1, maxY = y0 - 1;
      for (let y = y0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          if (d[(y * w + x) * 4 + 3] > 8) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y > maxY) maxY = y;
          }
        }
      }
      if (maxX >= minX) {
        const sx = this.W / w, sy = this.petH / h;
        box = {
          x0: Math.round(minX * sx), x1: Math.round((maxX + 1) * sx),
          y0: Math.round(y0 * sy), heff: Math.round((maxY + 1 - y0) * sy)
        };
      }
    }
    this.legBoxCache.set(cacheKey, box);
    return box;
  }

  // ---------- 微动 ----------
  _legSwing(now) {
    const key = this.act;
    const y0 = Math.min(this.petH, Math.round(this.hip * this.petH));
    if (this.petH - y0 <= 4) return;
    const box = this.legBox(key);
    if (!box || box.heff <= 4 || box.x1 - box.x0 <= 2) return;
    const bx0 = box.x0, bx1 = box.x1, heff = box.heff;
    const ph = (now / LEG_PERIOD) * Math.PI * 2;
    const half = 0.5 + 0.5 * Math.sin(ph);
    const kL = 1 - LEG_SWING * half;
    const kR = 1 - LEG_SWING * (1 - half);
    const cx = this.W * 0.5;
    const band = Math.max(2, this.W * 0.09);
    const xl = Math.max(bx0, Math.round(cx - band));
    const xr = Math.min(bx1, Math.round(cx + band));
    const bw = bx1 - bx0;
    const ctx = this.stageCtx;
    const src = ctx.getImageData(bx0, y0, bw, heff).data;
    const out = new Uint8ClampedArray(bw * heff * 4);
    const tmp = new Float32Array(4), tmp2 = new Float32Array(4);

    // 单像素纵向双线性重采样 + 轮廓锐化（与桌面版逐像素一致）
    const sample = (cy, x, k, dst) => {
      const sy = cy / k;
      if (sy > heff - 1) { dst[0] = dst[1] = dst[2] = dst[3] = 0; return; }
      const i0 = Math.floor(sy);
      const fr = sy - i0;
      const y0i = Math.min(i0, heff - 1);
      const y1i = Math.min(i0 + 1, heff - 1);
      const o0 = (y0i * bw + x) * 4, o1 = (y1i * bw + x) * 4;
      const al = (src[o0 + 3] + (src[o1 + 3] - src[o0 + 3]) * fr) / 255;
      let al2 = 0.5 + (al - 0.5) * 2.2;
      al2 = al2 < 0 ? 0 : al2 > 1 ? 1 : al2;
      dst[0] = src[o0] + (src[o1] - src[o0]) * fr;
      dst[1] = src[o0 + 1] + (src[o1 + 1] - src[o0 + 1]) * fr;
      dst[2] = src[o0 + 2] + (src[o1 + 2] - src[o0 + 2]) * fr;
      dst[3] = al2 * 255;
    };

    const midL = xl - bx0, midR = xr - bx0;
    for (let cy = 0; cy < heff; cy++) {
      if (xr <= xl) {
        const k = (kL + kR) * 0.5;
        for (let x = 0; x < bw; x++) {
          sample(cy, x, k, tmp);
          const idx = (cy * bw + x) * 4;
          out[idx] = tmp[0]; out[idx + 1] = tmp[1];
          out[idx + 2] = tmp[2]; out[idx + 3] = tmp[3];
        }
        continue;
      }
      for (let x = 0; x < bw; x++) {
        const idx = (cy * bw + x) * 4;
        if (x < midL) {
          sample(cy, x, kL, tmp);
          out[idx] = tmp[0]; out[idx + 1] = tmp[1];
          out[idx + 2] = tmp[2]; out[idx + 3] = tmp[3];
        } else if (x >= midR) {
          sample(cy, x, kR, tmp);
          out[idx] = tmp[0]; out[idx + 1] = tmp[1];
          out[idx + 2] = tmp[2]; out[idx + 3] = tmp[3];
        } else {
          let v = (bx0 + x - (cx - band)) / (2 * band);
          v = v < 0 ? 0 : v > 1 ? 1 : v;
          sample(cy, x, kL, tmp);
          sample(cy, x, kR, tmp2);
          out[idx] = tmp[0] * (1 - v) + tmp2[0] * v;
          out[idx + 1] = tmp[1] * (1 - v) + tmp2[1] * v;
          out[idx + 2] = tmp[2] * (1 - v) + tmp2[2] * v;
          out[idx + 3] = tmp[3] * (1 - v) + tmp2[3] * v;
        }
      }
    }
    ctx.putImageData(new ImageData(out, bw, heff), bx0, y0);
  }

  _handTap(now) {
    if (now - this.handT0 >= HAND_TAP_DUR || now < this.handT0) return;
    const p = (now - this.handT0) / HAND_TAP_DUR;
    const amt = Math.sin(Math.PI * clamp(p, 0, 1));
    const dy = Math.round(Math.max(1, 3 * this.scale) * amt);
    if (dy <= 0) return;
    const box = this.handSide > 0 ? HAND_BOX_R : HAND_BOX_L;
    const x0 = Math.round(box[0] * this.W);
    const x1 = Math.round(box[2] * this.W);
    const y0 = Math.round(box[1] * this.petH);
    let y1 = Math.min(Math.round(box[3] * this.petH), this.petH - dy);
    if (x1 <= x0 || y1 <= y0 + dy) return;
    const w = x1 - x0, h = y1 - y0;
    const sx = this.scratchCtx;
    sx.clearRect(0, 0, this.W, this.petH);
    sx.drawImage(this.stage, 0, 0);
    const ctx = this.stageCtx;
    ctx.clearRect(x0, y0, w, h + dy);
    ctx.drawImage(this.scratch, x0, y0, w, h, x0, y0 + dy, w, h);
    ctx.drawImage(this.scratch, x0, y0, w, dy, x0, y0, w, dy);
  }

  _shyExtras(now) {
    if (now >= this.scratchNext && now >= this.scratchT0 + SCRATCH_DUR) {
      this.scratchT0 = now;
      this.scratchNext = now + SCRATCH_DUR + rand(SCRATCH_GAP[0], SCRATCH_GAP[1]);
    }
    const p = this.scratchT0 > 0 ? (now - this.scratchT0) / SCRATCH_DUR : 2;
    if (p >= 0 && p <= 1) {
      const env = Math.sin(Math.PI * p);
      const amp = Math.max(1.5, 3 * this.scale) * env;
      const ph = now * Math.PI * 2 * 5;
      const dx = Math.round(amp * Math.sin(ph));
      const dy = Math.round(amp * 0.8 * (Math.cos(ph) - 1));
      if (dx || dy) {
        const x0 = Math.max(0, Math.floor(SHY_HAND_BOX[0] * this.W));
        const y0 = Math.max(0, Math.floor(SHY_HAND_BOX[1] * this.petH));
        const x1 = Math.min(this.W, Math.floor(SHY_HAND_BOX[2] * this.W));
        const y1 = Math.min(this.petH, Math.floor(SHY_HAND_BOX[3] * this.petH));
        const w = x1 - x0, h = y1 - y0;
        if (w >= 4 && h >= 4) {
          // 羽化位移：中心位移最大、边缘为 0，直接对原图重采样。
          // 不做透明混合，alpha 原样保留，避免轮廓变半透明透出白边。
          const ctx = this.stageCtx;
          const src = ctx.getImageData(x0, y0, w, h).data;
          const out = new Uint8ClampedArray(src);
          const wxArr = new Float32Array(w);
          const wyArr = new Float32Array(h);
          for (let x = 0; x < w; x++) {
            wxArr[x] = w > 1 ? (1 - Math.cos((x / (w - 1)) * Math.PI)) * 0.5 : 0;
          }
          for (let y = 0; y < h; y++) {
            wyArr[y] = h > 1 ? (1 - Math.cos((y / (h - 1)) * Math.PI)) * 0.5 : 0;
          }
          for (let y = 0; y < h; y++) {
            const wy = wyArr[y];
            for (let x = 0; x < w; x++) {
              const wgt = wy * wxArr[x];
              let sx = Math.round(x - dx * wgt);
              let sy = Math.round(y - dy * wgt);
              sx = sx < 0 ? 0 : sx > w - 1 ? w - 1 : sx;
              sy = sy < 0 ? 0 : sy > h - 1 ? h - 1 : sy;
              const si = (sy * w + sx) * 4, di = (y * w + x) * 4;
              out[di] = src[si];
              out[di + 1] = src[si + 1];
              out[di + 2] = src[si + 2];
              out[di + 3] = src[si + 3];
            }
          }
          ctx.putImageData(new ImageData(out, w, h), x0, y0);
        }
      }
    }
  }

  _blush(now) {
    const pulse = 0.55 + 0.45 * Math.sin(now * 1.9);
    const ctx = this.stageCtx;
    for (const [cxr, cyr, rr] of SHY_CHEEK) {
      const r = Math.max(3, rr * this.W * (1 + 0.06 * pulse));
      const x = cxr * this.W, y = cyr * this.petH;
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, `rgba(255,120,130,${0.30 * pulse * 0.6})`);
      g.addColorStop(1, 'rgba(255,120,130,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // ---------- 气泡 / 音符 / 特效 ----------
  addBubble(ch, now = nowSec()) {
    if (this.bubbles.length >= MAX_BUBBLES) this.bubbles.shift();
    const [row, frac] = keyPos(ch);
    const size = Math.max(16, 46 * this.scale);
    const x = this.W * (0.10 + 0.80 * frac);
    const y = this.headroom - size - 6 + row * size * 0.22;
    this.bubbles.push({
      ch, x: x + rand(-this.W * 0.03, this.W * 0.03),
      y: y + rand(-this.petH * 0.01, this.petH * 0.01), t0: now
    });
    this.handT0 = now;
    this.handSide = -this.handSide;
  }

  addNote(now = nowSec()) {
    const spot = NOTE_SPOTS[Math.floor(Math.random() * NOTE_SPOTS.length)];
    this.notes.push({
      glyph: NOTE_GLYPHS[Math.floor(Math.random() * NOTE_GLYPHS.length)],
      color: NOTE_COLORS[Math.floor(Math.random() * NOTE_COLORS.length)],
      x: this.W * spot[0], y: this.headroom + this.petH * spot[1],
      t0: now, life: NOTE_LIFE
    });
  }

  addFx(kind, x, y, now = nowSec()) {
    this.fx.push({ kind, x, y, t0: now });
  }

  setBoard(text, dur = 10) {
    this.board = { text, t0: nowSec(), dur };
  }

  clearBoard() { this.board = null; }

  clearOSD() { this.osd = null; }

  setOSD(kind, text, pct = 0, dur = 1.8) {
    this.osd = { kind, text, pct, t0: nowSec(), dur };
  }

  _wrapText(ctx, text, maxw) {
    const out = [];
    for (const para of String(text).split('\n')) {
      let line = '';
      for (const ch of para) {
        const trial = line + ch;
        if (ctx.measureText(trial).width > maxw && line) {
          out.push(line);
          line = ch;
        } else line = trial;
      }
      out.push(line);
    }
    return out;
  }

  // ---------- 每帧合成 ----------
  render(now) {
    const ctx = this.ctx;
    const { W, petH, headroom } = this;
    ctx.clearRect(0, 0, W, this.H);
    if (!this.sprites.size) return;

    // 眨眼调度（只在动作完全进入后叠加，避免切换途中眼型跳变）
    if (this.blinkT0) {
      if (now - this.blinkT0 >= this.blinkDur) this.blinkT0 = 0;
    } else if (!this.dragging && !this.phys && !this.remind && !this.blend &&
      now >= this.nextBlink && this.closed.has(this.act)) {
      this.blinkT0 = now;
      this.blinkDur = rand(0.16, 0.24);
      this.nextBlink = now + (Math.random() < 0.18 ? 0.32 : rand(2.2, 6.2));
    }

    const key = this.currentKey(now);
    let img = this.sprites.get(key) || this.sprites.values().next().value;
    if (this.blinkT0 && !this.blend && this.closed.has(this.act)) {
      const c = blinkCurve(clamp((now - this.blinkT0) / this.blinkDur, 0, 1));
      if (c >= 0.5) img = this.closed.get(this.act) || img;
    }
    const st = this.stageCtx;
    st.clearRect(0, 0, W, petH);

    if (this.dragging) {
      const amp = Math.max(1.6, 4.5 * this.scale);
      const shear = (amp * Math.sin(now * Math.PI * 2 * 0.95)) / petH;
      st.save();
      st.setTransform(1, 0, shear, 1, 0, 0);
      st.drawImage(img, 0, 0, W, petH);
      st.restore();
    } else if (this.squashK < 0.995) {
      st.save();
      st.translate(0, petH);
      st.scale(1, this.squashK);
      st.drawImage(img, 0, -petH, W, petH);
      st.restore();
    } else {
      st.drawImage(img, 0, 0, W, petH);
    }
    if (!this.dragging && !this.phys && !this.remind) this._legSwing(now);
    if (this.act === 'typing') this._handTap(now);
    if (this.act === 'shy') this._shyExtras(now);
    if (this.act === 'shy') this._blush(now);

    // 动作交叉淡化
    if (this.blend) {
      const t = ease(clamp((now - this.blend.t0) / this.blend.dur, 0, 1));
      ctx.drawImage(this.blend.snap, 0, headroom);
      ctx.globalAlpha = t;
      ctx.drawImage(this.stage, 0, headroom);
      ctx.globalAlpha = 1;
      if (t >= 1) this.blend = null;
    } else {
      ctx.drawImage(this.stage, 0, headroom);
    }

    this._drawFx(ctx, now);
    this._drawNotes(ctx, now);
    this._drawBubbles(ctx, now);
    this._drawBoard(ctx, now);
    this._drawOSD(ctx, now);
  }

  _drawBubbles(ctx, now) {
    if (!this.bubbles.length) return;
    this.bubbles = this.bubbles.filter(b => now - b.t0 < BUBBLE_LIFE);
    const size = Math.max(16, 46 * this.scale);
    for (const b of this.bubbles) {
      const age = (now - b.t0) / BUBBLE_LIFE;
      const alpha = age < 0.18 ? age / 0.18 : 1 - (age - 0.18) / 0.82;
      const symbol = [...b.ch].every(c => c.charCodeAt(0) > 127);
      const px = Math.max(9, Math.round(size * (symbol ? 0.72 : 0.60)));
      ctx.save();
      ctx.globalAlpha = clamp(alpha, 0, 1);
      ctx.font = `600 ${px}px ${FONT_STACK}`;
      const tw = ctx.measureText(b.ch).width;
      const pad = Math.max(2, size * 0.20);
      const w = Math.max(size, tw + pad * 2);
      const h = size;
      const x = clamp(b.x - w / 2, 2, this.W - w - 2);
      const y = clamp(b.y - (age > 0.5 ? (age - 0.5) * 14 * this.scale : 0),
        2, this.H - h - 2);
      ctx.fillStyle = 'rgba(252,253,255,0.94)';
      ctx.strokeStyle = 'rgba(64,78,104,1)';
      ctx.lineWidth = Math.max(1, h * 0.055);
      this._roundRect(ctx, x, y, w, h, h * 0.34);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = 'rgba(38,52,78,1)';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(b.ch, x + w / 2, y + h / 2 + 1);
      ctx.restore();
    }
  }

  _drawNotes(ctx, now) {
    if (!this.notes.length) return;
    this.notes = this.notes.filter(n => now - n.t0 < n.life);
    for (const n of this.notes) {
      const p = (now - n.t0) / n.life;
      const alpha = p < 0.15 ? p / 0.15 : 1 - (p - 0.15) / 0.85;
      const px = Math.max(12, 44 * this.scale * (1 + 0.15 * Math.sin(p * Math.PI * 3)));
      ctx.save();
      ctx.globalAlpha = clamp(alpha, 0, 1);
      ctx.font = `600 ${px}px ${FONT_STACK}`;
      ctx.fillStyle = n.color;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(n.glyph, n.x + Math.sin(p * Math.PI * 3.2) * 6 * this.scale,
        n.y - p * 46 * this.scale);
      ctx.restore();
    }
  }

  _drawFx(ctx, now) {
    if (!this.fx.length) return;
    this.fx = this.fx.filter(f => now - f.t0 < 0.55);
    for (const f of this.fx) {
      const p = (now - f.t0) / 0.55;
      const r = Math.max(2, (6 + 16 * p) * this.scale);
      ctx.save();
      ctx.globalAlpha = clamp(1 - p, 0, 1) * 0.85;
      ctx.fillStyle = f.kind === 'dust' ? '#d9c9b0' : '#ffd76a';
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + p * 1.4;
        const d = r * (1.1 + p);
        ctx.beginPath();
        ctx.arc(f.x + Math.cos(a) * d, f.y + Math.sin(a) * d * 0.55,
          Math.max(1.2, r * 0.25), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  _roundRect(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  _drawBoard(ctx, now) {
    const b = this.board;
    if (!b) return;
    if (now - b.t0 > b.dur) { this.board = null; return; }
    const px = Math.round(clamp(34 * this.scale, 13, 26));
    ctx.save();
    ctx.font = `600 ${px}px ${FONT_STACK}`;
    const maxLines = Math.max(1, Math.floor((this.headroom - 24) / (px * 1.55)));
    let lines = this._wrapText(ctx, b.text, 260);
    if (lines.length > maxLines) {
      lines = lines.slice(0, maxLines);
      lines[maxLines - 1] = lines[maxLines - 1].slice(0, -1) + '…';
    }
    const tw = Math.max(...lines.map(l => ctx.measureText(l).width), 0);
    const pad = Math.max(8, px * 0.8);
    const bw = Math.min(this.W - 8, Math.max(120, Math.min(300, tw) + pad * 2));
    const lh = Math.round(px * 1.55);
    const bh = Math.round(lines.length * lh + pad * 1.6);
    const amp = Math.max(2, 3.2 * this.scale);
    const dx = amp * Math.sin(now * Math.PI * 2 * 1.2) * 0.85;
    const x = clamp((this.W - bw) / 2 + dx, 4, Math.max(4, this.W - bw - 4));
    const y = Math.max(4, this.headroom - 8 - bh);
    ctx.fillStyle = 'rgba(253,254,255,0.98)';
    ctx.strokeStyle = 'rgba(70,84,110,1)';
    ctx.lineWidth = Math.max(1, px * 0.14);
    this._roundRect(ctx, x, y, bw, bh, Math.max(6, px * 0.7));
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = 'rgb(38,48,66)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const ty = y + (bh - lines.length * lh) / 2 + lh / 2;
    lines.forEach((line, i) => {
      ctx.fillText(line, x + bw / 2, ty + i * lh);
    });
    ctx.restore();
  }

  _drawOSD(ctx, now) {
    const o = this.osd;
    if (!o) return;
    if (now - o.t0 > o.dur) { this.osd = null; return; }
    const p = (now - o.t0) / o.dur;
    const alpha = p < 0.1 ? p / 0.1 : p > 0.75 ? (1 - p) / 0.25 : 1;
    const px = Math.round(clamp(30 * this.scale, 12, 22));
    ctx.save();
    ctx.globalAlpha = clamp(alpha, 0, 1);
    ctx.font = `600 ${px}px ${FONT_STACK}`;
    const label = o.text;
    const tw = ctx.measureText(label).width;
    const barW = o.kind === 'vol' ? Math.max(40, this.W * 0.5) : 0;
    const w = Math.min(this.W - 12, Math.max(tw + 28, barW + 28));
    const h = o.kind === 'vol' ? px * 3.2 : px * 2.2;
    const x = (this.W - w) / 2;
    const y = Math.max(6, this.headroom - h - 8);
    ctx.fillStyle = 'rgba(30,40,58,0.86)';
    this._roundRect(ctx, x, y, w, h, h * 0.3);
    ctx.fill();
    ctx.fillStyle = '#f2f6ff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (o.kind === 'vol') {
      ctx.fillText(label, x + w / 2, y + h * 0.32);
      const bx = x + 14, by = y + h * 0.62, bw = w - 28, bh = Math.max(4, px * 0.35);
      ctx.fillStyle = 'rgba(255,255,255,0.22)';
      this._roundRect(ctx, bx, by, bw, bh, bh / 2);
      ctx.fill();
      ctx.fillStyle = '#8fd0ff';
      this._roundRect(ctx, bx, by, Math.max(bh, bw * clamp(o.pct / 100, 0, 1)), bh, bh / 2);
      ctx.fill();
    } else {
      ctx.fillText(label, x + w / 2, y + h / 2);
    }
    ctx.restore();
  }

  hitMask(cols = 64, rows = 96) {
    // 返回降采样后的不透明掩膜，供原生层做透明区域穿透
    const m = new Uint8Array(cols * rows);
    if (!this.canvas.width) return { w: cols, h: rows, data: m };
    const small = makeCanvas(cols, rows);
    const sx = small.getContext('2d', { willReadFrequently: true });
    sx.drawImage(this.canvas, 0, 0, cols, rows);
    const d = sx.getImageData(0, 0, cols, rows).data;
    for (let i = 0; i < m.length; i++) m[i] = d[i * 4 + 3] > 20 ? 1 : 0;
    return { w: cols, h: rows, data: m };
  }
}
