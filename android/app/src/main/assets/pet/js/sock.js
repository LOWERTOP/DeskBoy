// 飞向鼠标的袜子：独立小窗自己沿抛物线飞行，命中后炸星星
const TAURI = window.__TAURI__;
const invoke = (cmd, args = {}) => TAURI.core.invoke(cmd, args);

const BOX = 120;
const SOCK_FLY_DUR = 0.5;
const FX_DUR = 0.55;

const canvas = document.getElementById('sock');
const ctx = canvas.getContext('2d');
let dpr = window.devicePixelRatio || 1;

function setupCanvas() {
  dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(BOX * dpr);
  canvas.height = Math.round(BOX * dpr);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.scale(dpr, dpr);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
}

setupCanvas();

let sprite = null;
let spriteKey = '';
let fly = null;
let fx = null;

invoke('debug_log', { msg: 'sock boot ' + (TAURI ? 'tauri' : 'no-tauri') }).catch(() => {});
window.addEventListener('error', e => {
  invoke('debug_log', { msg: 'sock ERROR ' + e.message + ' @' + e.lineno }).catch(() => {});
});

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

async function getSprite(skin, sockBlack) {
  const useBlack = !!sockBlack && skin !== 'white';
  const key = skin + '|' + (useBlack ? 1 : 0);
  if (sprite && spriteKey === key) return sprite;
  const sub = skin && skin !== 'base' ? skin : '';
  const urls = [];
  if (sub && useBlack) urls.push(`assets/${sub}/black_socks/sockfly.png`);
  if (useBlack) urls.push('assets/black_socks/sockfly.png');
  if (sub) urls.push(`assets/${sub}/sockfly.png`);
  urls.push('assets/sockfly.png');
  const img = await loadImage(urls);
  if (!img) return null;
  const c = document.createElement('canvas');
  c.width = img.width;
  c.height = img.height;
  const cx = c.getContext('2d');
  cx.drawImage(img, 0, 0);
  sprite = c;
  spriteKey = key;
  return c;
}

function drawSock(scale) {
  ctx.clearRect(0, 0, BOX, BOX);
  if (!sprite) return;
  const w = Math.max(2, sprite.width * scale);
  const h = Math.max(2, sprite.height * scale);
  ctx.drawImage(sprite, (BOX - w) / 2, (BOX - h) / 2, w, h);
}

function drawStar(t) {
  ctx.clearRect(0, 0, BOX, BOX);
  const k = Math.max(0.7, fx.scale);
  const fade = Math.pow(1 - t, 1.5);
  ctx.fillStyle = `rgba(255,226,120,${fade.toFixed(3)})`;
  const cx0 = BOX / 2, cy0 = BOX / 2;
  for (let i = 0; i < 6; i++) {
    const ang = -Math.PI / 2 + i * Math.PI / 3;
    const rad = (5 + 28 * t) * k;
    const cx = cx0 + Math.cos(ang) * rad;
    const cy = cy0 + Math.sin(ang) * rad;
    const s = (5 - 3 * t) * k;
    ctx.beginPath();
    ctx.moveTo(cx, cy - s);
    ctx.lineTo(cx + s * 0.34, cy);
    ctx.lineTo(cx, cy + s);
    ctx.lineTo(cx - s * 0.34, cy);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(cx - s, cy);
    ctx.lineTo(cx, cy + s * 0.34);
    ctx.lineTo(cx + s, cy);
    ctx.lineTo(cx, cy - s * 0.34);
    ctx.closePath();
    ctx.fill();
  }
}

function frame() {
  const t = performance.now() / 1000;
  if (fly) {
    const p = (t - fly.t0) / SOCK_FLY_DUR;
    if (p < 1) {
      const x = fly.x0 + (fly.tx - fly.x0) * p;
      const y = fly.y0 + (fly.ty - fly.y0) * p - 4 * fly.arc * p * (1 - p);
      drawSock(fly.scale);
      invoke('sock_move', { cx: x, cy: y });
      requestAnimationFrame(frame);
      return;
    }
    const { tx, ty, scale } = fly;
    fly = null;
    invoke('sock_move', { cx: tx, cy: ty });
    fx = { t0: t, scale };
  }
  if (fx) {
    const age = t - fx.t0;
    if (age >= FX_DUR) {
      fx = null;
      ctx.clearRect(0, 0, BOX, BOX);
      invoke('sock_hide');
      return;
    }
    drawStar(age / FX_DUR);
    requestAnimationFrame(frame);
  }
}

async function onFly(p) {
  // 袜子窗口可能在另一块缩放比例不同的屏幕上，每次飞行前对齐一次 DPR
  if (Math.abs((window.devicePixelRatio || 1) - dpr) > 0.01) setupCanvas();
  const sp = await getSprite(p.skin || 'base', !!p.sock_black);
  if (!sp) return;
  const y0 = p.y0, ty = p.ty;
  fly = {
    t0: performance.now() / 1000,
    x0: p.x0, y0, tx: p.tx, ty,
    scale: p.scale || 0.4,
    arc: Math.max(40, 90 * (p.scale || 0.4)) * dpr
  };
  fx = null;
  requestAnimationFrame(frame);
}

if (TAURI && TAURI.event) {
  TAURI.event.listen('sock-fly', e => onFly(e.payload || {}))
    .catch(e => invoke('debug_log', { msg: 'sock listen fail ' + e }).catch(() => {}));
}
