// 全屏穿透特效层：圆环快捷菜单、纸飞机、废纸团
// 所有坐标与尺寸都是桌面物理像素（画布后备尺寸 = 虚拟屏幕物理尺寸）
import { fallbackIconKind, pathIconCacheKey, decodePathIcon } from './shared/ring_icon.js';
import { bridge } from './bridge.js';
import { FEED_BUILTIN_SVG } from './shared/feed_icons.js';
import { FEED_CUSTOM_PREFIX } from './shared/feed_logic.js';

const canvas = document.getElementById('fx');
const ctx = canvas.getContext('2d');

let origin = { x: 0, y: 0 };
// 分层 scene（M11）：圆环与纸飞机/废纸团互不覆盖，clear 只清指定层；
// 每层自带 t0，plane-ball 的 ball 阶段单独计时不跳变
const scenes = { ring: null, fx: null, feed: null };
let rafId = 0;

const FONT = '"Microsoft YaHei UI","Microsoft YaHei","PingFang SC",sans-serif';

function resize(w, h) {
  const dpr = window.devicePixelRatio || 1;
  const vw = window.innerWidth || 1;
  const vh = window.innerHeight || 1;
  const pw = Math.max(1, Math.round(w || vw * dpr));
  const ph = Math.max(1, Math.round(h || vh * dpr));
  if (canvas.width !== pw) canvas.width = pw;
  if (canvas.height !== ph) canvas.height = ph;
  canvas.style.width = (pw / dpr) + 'px';
  canvas.style.height = (ph / dpr) + 'px';
}

function toLocal(px, py) {
  return [px - origin.x, py - origin.y];
}

// ---------- 圆环图标：真图标（Rust 提取）优先，矢量兜底永不空白 ----------
// 不再用 emoji：白纸图标在深色底上像空白，且缺 Segoe UI Emoji 时直接变豆腐块。
const iconCache = new Map(); // path -> { state: 'loading'|'ready'|'failed', canvas, failedAt }
const ICON_RETRY_MS = 30000;

function ensurePathIcon(it) {
  const key = pathIconCacheKey(it && it.kind, it && it.path);
  if (!key) return null;
  let entry = iconCache.get(key);
  if (entry) {
    if (entry.state === 'ready') return entry.canvas;
    if (entry.state === 'loading') return null;
    if (Date.now() - (entry.failedAt || 0) < ICON_RETRY_MS) return null;
    // 失败冷却到期允许重试（文件被移回/网络盘恢复后能拿到真图标）
  }
  entry = { state: 'loading', canvas: null, failedAt: 0 };
  iconCache.set(key, entry);
  if (iconCache.size > 64) {
    for (const k of iconCache.keys()) {
      if (k !== key && iconCache.get(k).state !== 'loading') { iconCache.delete(k); break; }
    }
  }
  const finish = canvasEl => {
    if (canvasEl) {
      entry.state = 'ready';
      entry.canvas = canvasEl;
    } else {
      entry.state = 'failed';
      entry.failedAt = Date.now();
    }
    if (scenes.ring) {
      scheduleFrame();
      // fx 窗刚显示时 rAF 可能被节流，图标到达后兜底直绘一帧（重复绘无害）
      setTimeout(() => { if (scenes.ring) frame(); }, 60);
    }
  };
  // 超时只决定本轮先画矢量兜底；迟到的真图标仍入缓存并触发重绘
  const timeout = new Promise(res => setTimeout(() => res('__timeout__'), 2000));
  const req = bridge.getPathIcon(key);
  Promise.race([req, timeout]).then(v => {
    if (v === '__timeout__') {
      entry.state = 'failed';
      entry.failedAt = Date.now();
      if (scenes.ring) scheduleFrame();
      req.then(late => {
        const dec = decodePathIcon(late);
        if (dec) finish(iconCanvasOf(dec));
      });
      return;
    }
    const dec = decodePathIcon(v);
    finish(dec ? iconCanvasOf(dec) : null);
  });
  return null;
}

function iconCanvasOf(dec) {
  try {
    const c = document.createElement('canvas');
    c.width = dec.w;
    c.height = dec.h;
    c.getContext('2d').putImageData(new ImageData(dec.data, dec.w, dec.h), 0, 0);
    return c;
  } catch (_) {
    return null;
  }
}

// 矢量通用图标（folder/file/globe/plus）：纯 canvas 路径，不依赖任何字体
function drawVectorIcon(kind, cx, cy, size, u) {
  const s = size;
  const x = cx - s / 2;
  const y = cy - s / 2;
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  if (kind === 'folder') {
    ctx.beginPath();
    ctx.moveTo(x, y + s * 0.30);
    ctx.lineTo(x + s * 0.36, y + s * 0.30);
    ctx.lineTo(x + s * 0.46, y + s * 0.16);
    ctx.lineTo(x + s * 0.94, y + s * 0.16);
    ctx.quadraticCurveTo(x + s, y + s * 0.16, x + s, y + s * 0.24);
    ctx.lineTo(x + s, y + s * 0.84);
    ctx.quadraticCurveTo(x + s, y + s * 0.94, x + s * 0.90, y + s * 0.94);
    ctx.lineTo(x + s * 0.10, y + s * 0.94);
    ctx.quadraticCurveTo(x, y + s * 0.94, x, y + s * 0.84);
    ctx.closePath();
    ctx.fillStyle = '#fbbf24';
    ctx.fill();
    ctx.lineWidth = 1.4 * u;
    ctx.strokeStyle = '#b45309';
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x, y + s * 0.42);
    ctx.lineTo(x + s, y + s * 0.42);
    ctx.lineWidth = 1.2 * u;
    ctx.strokeStyle = 'rgba(180, 83, 9, 0.55)';
    ctx.stroke();
  } else if (kind === 'globe') {
    const r = s * 0.44;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(56, 189, 248, 0.30)';
    ctx.fill();
    ctx.lineWidth = 2 * u;
    ctx.strokeStyle = '#7dd3fc';
    ctx.stroke();
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.clip();
    ctx.lineWidth = 1.4 * u;
    ctx.strokeStyle = 'rgba(224, 242, 254, 0.9)';
    ctx.beginPath();
    ctx.ellipse(cx, cy, r * 0.45, r, 0, 0, Math.PI * 2);
    ctx.stroke();
    for (const fy of [-0.45, 0, 0.45]) {
      ctx.beginPath();
      ctx.moveTo(cx - r, cy + r * fy);
      ctx.lineTo(cx + r, cy + r * fy);
      ctx.stroke();
    }
    ctx.restore();
  } else if (kind === 'box') {
    // 暂存箱：盒体 + 盒盖线 + 把手
    ctx.beginPath();
    ctx.moveTo(x + s * 0.08, y + s * 0.34);
    ctx.lineTo(x + s * 0.92, y + s * 0.34);
    ctx.lineTo(x + s * 0.86, y + s * 0.92);
    ctx.quadraticCurveTo(x + s * 0.85, y + s * 0.98, x + s * 0.78, y + s * 0.98);
    ctx.lineTo(x + s * 0.22, y + s * 0.98);
    ctx.quadraticCurveTo(x + s * 0.15, y + s * 0.98, x + s * 0.14, y + s * 0.92);
    ctx.closePath();
    ctx.fillStyle = '#38bdf8';
    ctx.fill();
    ctx.lineWidth = 1.6 * u;
    ctx.strokeStyle = '#0369a1';
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x + s * 0.04, y + s * 0.34);
    ctx.lineTo(x + s * 0.96, y + s * 0.34);
    ctx.lineWidth = s * 0.10;
    ctx.strokeStyle = '#0369a1';
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - s * 0.16, y + s * 0.58);
    ctx.lineTo(cx + s * 0.16, y + s * 0.58);
    ctx.lineWidth = s * 0.09;
    ctx.strokeStyle = 'rgba(255,255,255,0.92)';
    ctx.stroke();
  } else if (kind === 'gear') {
    // 系统命令：齿轮（8 齿 + 中心孔），深底/高亮底都看得清
    ctx.fillStyle = '#fbbf24';
    ctx.strokeStyle = '#b45309';
    ctx.lineWidth = 1.4 * u;
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const tx = cx + Math.cos(a) * s * 0.40, ty = cy + Math.sin(a) * s * 0.40;
      ctx.save(); ctx.translate(tx, ty); ctx.rotate(a);
      ctx.rect(-s * 0.09, -s * 0.11, s * 0.18, s * 0.22);
      ctx.restore();
    }
    ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.arc(cx, cy, s * 0.34, 0, Math.PI * 2);
    ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.arc(cx, cy, s * 0.15, 0, Math.PI * 2);
    ctx.fillStyle = '#78350f'; ctx.fill();
  } else if (kind === 'plus') {
    ctx.strokeStyle = '#7dd3fc';
    ctx.lineWidth = s * 0.20;
    ctx.beginPath();
    ctx.moveTo(cx - s * 0.30, cy);
    ctx.lineTo(cx + s * 0.30, cy);
    ctx.moveTo(cx, cy - s * 0.30);
    ctx.lineTo(cx, cy + s * 0.30);
    ctx.stroke();
  } else {
    // file：白页 + 折角 + 文字线（描边与线条保证深底/高亮底都看得清，不是空白）
    const fx = x + s * 0.16;
    const fw = s * 0.68;
    const fold = s * 0.24;
    ctx.beginPath();
    ctx.moveTo(fx, y + s * 0.04);
    ctx.lineTo(fx + fw - fold, y + s * 0.04);
    ctx.lineTo(fx + fw, y + s * 0.04 + fold);
    ctx.lineTo(fx + fw, y + s * 0.96);
    ctx.quadraticCurveTo(fx + fw, y + s, fx + fw - s * 0.06, y + s);
    ctx.lineTo(fx + s * 0.06, y + s);
    ctx.quadraticCurveTo(fx, y + s, fx, y + s * 0.96);
    ctx.closePath();
    ctx.fillStyle = '#f1f5f9';
    ctx.fill();
    ctx.lineWidth = 1.4 * u;
    ctx.strokeStyle = '#64748b';
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(fx + fw - fold, y + s * 0.04);
    ctx.lineTo(fx + fw - fold, y + s * 0.04 + fold);
    ctx.lineTo(fx + fw, y + s * 0.04 + fold);
    ctx.closePath();
    ctx.fillStyle = '#cbd5e1';
    ctx.fill();
    ctx.stroke();
    ctx.lineWidth = 1.8 * u;
    ctx.strokeStyle = '#38bdf8';
    for (const fy of [0.52, 0.68, 0.84]) {
      ctx.beginPath();
      ctx.moveTo(fx + s * 0.14, y + s * fy);
      ctx.lineTo(fx + fw - s * 0.14, y + s * fy);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawRingIcon(it, cx, cy, u) {
  const size = 25 * u;
  const img = ensurePathIcon(it);
  if (img) {
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, cx - size / 2, cy - size / 2, size, size);
    ctx.restore();
  } else {
    drawVectorIcon(fallbackIconKind(it && it.kind, it && it.path), cx, cy, size, u);
  }
}

// 圆环扇区内的文字排版：名字过长时先缩字号，缩到最小还放不下就截断加省略号。
// 返回最终字号，保证文字宽度永远不超过 maxW（不会被撑到相邻扇区或圆环外）。
function fitLabel(c, text, maxW, maxFont = 12, minFont = 9) {
  let font = maxFont;
  const setFont = f => { c.font = `500 ${f}px ${FONT}`; };
  setFont(font);
  let str = String(text == null ? '' : text);
  while (font > minFont && c.measureText(str).width > maxW) {
    font = Math.max(minFont, Math.round((font - 0.5) * 10) / 10);
    setFont(font);
  }
  if (c.measureText(str).width > maxW) {
    let cut = str;
    while (cut.length > 1 && c.measureText(cut + '…').width > maxW) cut = cut.slice(0, -1);
    if (cut.length < str.length) str = cut.replace(/\s+$/, '') + '…';
  }
  return { str, font };
}

function drawRing(s, t) {
  const [cx, cy] = toLocal(s.cx, s.cy);
  const R = s.r || 112;
  const u = R / 112;
  const r0 = R * 0.42;
  const items = Array.isArray(s.items) ? s.items : [];
  const n = items.length;
  const appear = Math.min(1, (t - s.t0) / 170);
  const ease = 1 - Math.pow(1 - appear, 3);
  const k = 0.78 + 0.22 * ease;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(k, k);
  ctx.globalAlpha = ease;

  // 外圈柔和投影 + 深色玻璃渐变底盘
  ctx.save();
  ctx.shadowColor = 'rgba(8, 15, 32, 0.55)';
  ctx.shadowBlur = 22 * u;
  ctx.shadowOffsetY = 6 * u;
  ctx.beginPath();
  ctx.arc(0, 0, R, 0, Math.PI * 2);
  ctx.arc(0, 0, r0, 0, Math.PI * 2, true);
  const baseGrad = ctx.createRadialGradient(0, -R * 0.35, r0 * 0.4, 0, 0, R);
  baseGrad.addColorStop(0, 'rgba(38, 49, 74, 0.90)');
  baseGrad.addColorStop(1, 'rgba(17, 24, 39, 0.92)');
  ctx.fillStyle = baseGrad;
  ctx.fill('evenodd');
  ctx.restore();

  // 扇区高光、分隔线与文字
  if (n > 0) {
    const step = (Math.PI * 2) / n;
    for (let i = 0; i < n; i++) {
      const a0 = -Math.PI / 2 + i * step;
      const a1 = a0 + step;
      const isAct = s.active === i;
      if (isAct) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(0, 0, R - 1.5 * u, a0 + 0.018, a1 - 0.018);
        ctx.arc(0, 0, r0 + 1.5 * u, a1 - 0.018, a0 + 0.018, true);
        ctx.closePath();
        const hi = ctx.createRadialGradient(0, 0, r0, 0, 0, R);
        hi.addColorStop(0, 'rgba(37, 99, 235, 0.92)');
        hi.addColorStop(1, 'rgba(56, 189, 248, 0.96)');
        ctx.fillStyle = hi;
        ctx.fill();
        ctx.lineWidth = 1.6 * u;
        ctx.strokeStyle = 'rgba(224, 242, 254, 0.85)';
        ctx.stroke();
        ctx.restore();
      }
      ctx.beginPath();
      ctx.moveTo(Math.cos(a0) * (r0 + 2 * u), Math.sin(a0) * (r0 + 2 * u));
      ctx.lineTo(Math.cos(a0) * (R - 2 * u), Math.sin(a0) * (R - 2 * u));
      ctx.lineWidth = 1 * u;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.11)';
      ctx.stroke();
      const am = a0 + step / 2;
      const rm = (R + r0) / 2;
      const it = items[i];
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(Math.cos(a0) * r0, Math.sin(a0) * r0);
      ctx.arc(0, 0, R, a0, a1);
      ctx.lineTo(Math.cos(a1) * r0, Math.sin(a1) * r0);
      ctx.arc(0, 0, r0, a1, a0, true);
      ctx.closePath();
      ctx.clip();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
      ctx.shadowBlur = 4 * u;
      drawRingIcon(it, Math.cos(am) * rm, Math.sin(am) * rm - 10 * u, u);
      const chord = Math.max(26 * u, 2 * rm * Math.sin(Math.min(step, Math.PI) / 2) - 10 * u);
      const fitted = fitLabel(ctx, it.label, Math.min(chord, 84 * u), 11.5 * u, 8.5 * u);
      ctx.fillStyle = isAct ? '#ffffff' : (it.kind === 'add' ? 'rgba(186, 230, 253, 0.96)' : 'rgba(241, 245, 249, 0.95)');
      ctx.fillText(fitted.str, Math.cos(am) * rm, Math.sin(am) * rm + 12.5 * u);
      ctx.restore();
    }
  }

  // 外缘 / 内缘细高光环
  ctx.beginPath();
  ctx.arc(0, 0, R, 0, Math.PI * 2);
  ctx.lineWidth = 1.6 * u;
  ctx.strokeStyle = 'rgba(148, 210, 255, 0.36)';
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(0, 0, r0, 0, Math.PI * 2);
  ctx.lineWidth = 1.2 * u;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.stroke();

  // 中心设置圆钮
  const hubR = r0 - 4 * u;
  ctx.beginPath();
  ctx.arc(0, 0, hubR, 0, Math.PI * 2);
  if (s.active === -2) {
    const hg = ctx.createRadialGradient(0, -hubR * 0.2, 2, 0, 0, hubR);
    hg.addColorStop(0, 'rgba(56, 189, 248, 0.98)');
    hg.addColorStop(1, 'rgba(37, 99, 235, 0.94)');
    ctx.fillStyle = hg;
  } else {
    ctx.fillStyle = 'rgba(25, 34, 52, 0.94)';
  }
  ctx.fill();
  ctx.lineWidth = 1.4 * u;
  ctx.strokeStyle = s.active === -2 ? 'rgba(224, 242, 254, 0.9)' : 'rgba(148, 210, 255, 0.28)';
  ctx.stroke();
  ctx.fillStyle = '#f8fafc';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `600 ${13 * u}px ${FONT}`;
  ctx.fillText('设置', 0, 1 * u);
  ctx.restore();
}

function bezier(p0, c, p1, e) {
  const u = 1 - e;
  return [
    u * u * p0[0] + 2 * u * e * c[0] + e * e * p1[0],
    u * u * p0[1] + 2 * u * e * c[1] + e * e * p1[1]
  ];
}

function drawPlaneAt(x, y, ang, size) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(ang);
  ctx.beginPath();
  ctx.moveTo(size, 0);
  ctx.lineTo(-size * 0.8, -size * 0.55);
  ctx.lineTo(-size * 0.35, 0);
  ctx.lineTo(-size * 0.8, size * 0.55);
  ctx.closePath();
  ctx.fillStyle = 'rgba(255,255,255,0.96)';
  ctx.fill();
  ctx.lineWidth = 1.4;
  ctx.strokeStyle = 'rgba(60,78,110,0.9)';
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(-size * 0.35, 0);
  ctx.lineTo(size, 0);
  ctx.stroke();
  ctx.restore();
}

function drawBallAt(x, y, r, rot) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.beginPath();
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2;
    const rr = r * (0.82 + (0.18 * ((i * 7) % 3)) / 2);
    const px = Math.cos(a) * rr;
    const py = Math.sin(a) * rr;
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fillStyle = 'rgba(248,249,252,0.97)';
  ctx.fill();
  ctx.lineWidth = 1.3;
  ctx.strokeStyle = 'rgba(70,84,110,0.95)';
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(-r * 0.5, -r * 0.2);
  ctx.lineTo(r * 0.1, r * 0.1);
  ctx.lineTo(r * 0.5, -r * 0.35);
  ctx.moveTo(-r * 0.2, r * 0.5);
  ctx.lineTo(r * 0.35, r * 0.35);
  ctx.stroke();
  ctx.restore();
}

function drawPlane(s, t) {
  const p = Math.min(1, (t - s.t0) / (s.dur || 900));
  const e = p * p * (3 - 2 * p);
  const sc = Math.max(1, s.scale || window.devicePixelRatio || 1);
  const a = toLocal(s.x0, s.y0);
  const b = toLocal(s.x1, s.y1);
  const c = [(a[0] + b[0]) / 2, Math.min(a[1], b[1]) - 90 * sc];
  const [x, y] = bezier(a, c, b, e);
  const [x2, y2] = bezier(a, c, b, Math.min(1, e + 0.02));
  drawPlaneAt(x, y, Math.atan2(y2 - y, x2 - x), (s.size || 26) * sc);
  return p >= 1;
}

function drawBall(s, t) {
  const p = Math.min(1, (t - (s.ballT0 || s.t0)) / (s.dur || 420));
  const sc = Math.max(1, s.scale || window.devicePixelRatio || 1);
  const [x, y] = toLocal(s.x, s.y);
  drawBallAt(x, y, (s.size || 22) * sc * (0.55 + 0.45 * p), p * 3.2);
  return p >= 1;
}

function drawBallFly(s, t) {
  const p = Math.min(1, (t - s.t0) / (s.dur || 600));
  const e = p * p;
  const sc = Math.max(1, s.scale || window.devicePixelRatio || 1);
  const a = toLocal(s.x0, s.y0);
  const b = toLocal(s.x1, s.y1);
  const c = [(a[0] + b[0]) / 2, Math.min(a[1], b[1]) - 120 * sc];
  const [x, y] = bezier(a, c, b, e);
  drawBallAt(x, y, (s.size || 20) * sc, p * 9);
  return p >= 1;
}

// ---------- 喂食全屏层：食物散落整个屏幕，穿透不挡桌面 ----------
const feedImgCache = new Map();
function feedImage(kind) {
  let url = '';
  try { url = localStorage.getItem(FEED_CUSTOM_PREFIX + kind) || ''; } catch (_) { url = ''; }
  const src = url || FEED_BUILTIN_SVG[kind];
  const hit = feedImgCache.get(kind);
  if (hit && hit.src === src) return hit.img;
  const img = new Image();
  img.src = src;
  img.onload = () => scheduleFrame();
  feedImgCache.set(kind, { src, img });
  return img;
}
function drawFeed(s, t) {
  const size = s.size || 84;
  const pet = s.pet ? toLocal(s.pet.x, s.pet.y) : [canvas.width / 2, canvas.height / 2];
  let animating = false;
  for (const it of s.items || []) {
    const target = toLocal(it.x, it.y);
    const kk = Math.min(1, Math.max(0, (t - (s.t0 || t)) / 650));
    if (kk < 1) animating = true;
    const e = 1 - (1 - kk) * (1 - kk);
    const x = pet[0] + (target[0] - pet[0]) * e;
    const y = pet[1] + (target[1] - pet[1]) * e - Math.sin(e * Math.PI) * 60;
    const sc = Math.min(120, Math.max(56, (it.size || size))) * (0.45 + 0.55 * e); // 每局大小随机 56–120px
    const img = feedImage(it.kind);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(Math.sin((it.id || 0) * 2.3) * 0.3 * (1 - e));
    if (img.complete && img.naturalWidth) ctx.drawImage(img, -sc / 2, -sc / 2, sc, sc);
    else { ctx.fillStyle = '#f2a541'; ctx.beginPath(); ctx.arc(0, 0, sc / 2, 0, Math.PI * 2); ctx.fill(); }
    ctx.restore();
  }
  return animating;
}

function frame() {
  rafId = 0;
  const t = performance.now();
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  // 先画特效层再画圆环，圆环永远在最上
  const fxScene = scenes.fx;
  if (fxScene) {
    let done = false;
    if (fxScene.type === 'plane') done = drawPlane(fxScene, t);
    else if (fxScene.type === 'ball') done = drawBall(fxScene, t);
    else if (fxScene.type === 'ball-fly') done = drawBallFly(fxScene, t);
    else if (fxScene.type === 'plane-ball') {
      if (!fxScene.planeDone) {
        fxScene.planeDone = drawPlane(fxScene, t);
      }
      if (fxScene.planeDone) {
        // ball 阶段从纸飞机结束时单独计时，进度不跳变（M11）
        if (!fxScene.ballT0) fxScene.ballT0 = t;
        done = drawBall({ ...fxScene, x: fxScene.x1, y: fxScene.y1, dur: 420 }, t);
      }
    }
    if (done) {
      if (fxScene.keep) {
        fxScene.ballDone = true;
      } else {
        scenes.fx = null;
      }
    }
  }
  const feedAnimating = scenes.feed ? drawFeed(scenes.feed, t) : false;
  if (scenes.ring) drawRing(scenes.ring, t);
  // 圆环入场展开后处于静止态时不空转 rAF；有鼠标/指令变化时再由 apply() 触发单帧重绘
  const ringAnimating = !!(scenes.ring && (t - scenes.ring.t0 < 200));
  const fxAnimating = !!(scenes.fx && !(scenes.fx.keep && scenes.fx.ballDone));
  if (ringAnimating || fxAnimating || feedAnimating) scheduleFrame();
}

function scheduleFrame() {
  if (!rafId) rafId = requestAnimationFrame(frame);
}

function apply(payload) {
  if (!payload) return;
  if (payload.ox !== undefined) origin = { x: payload.ox || 0, y: payload.oy || 0 };
  if (payload.w && payload.h) resize(payload.w, payload.h);
  if (payload.type === 'clear') {
    // 只清指定层；旧调用无 layer 时两层都清（兼容）
    if (payload.layer === 'ring' || payload.layer === 'fx' || payload.layer === 'feed') scenes[payload.layer] = null;
    else { scenes.ring = null; scenes.fx = null; scenes.feed = null; }
    scheduleFrame();
    return;
  }
  const layer = payload.type === 'ring' ? 'ring' : payload.type === 'feed' ? 'feed' : 'fx';
  const prev = scenes[layer];
  const same = prev && prev.type === payload.type && prev.id === payload.id;
  scenes[layer] = { ...payload, t0: same ? prev.t0 : performance.now(), ballT0: same ? prev.ballT0 : 0 };
  if (layer === 'ring' && Array.isArray(payload.items)) {
    for (const it of payload.items) ensurePathIcon(it);
  }
  scheduleFrame();
}

async function boot() {
  resize();
  window.addEventListener('resize', () => resize());
  await bridge.onReady('fx-cmd', apply);
  const pending = await bridge.fxTakePending();
  if (Array.isArray(pending)) pending.forEach(apply);
}

boot().catch(e => console.error(e));
