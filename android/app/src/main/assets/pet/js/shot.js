// 截图编辑器：整屏抓图 → 框选 + 简单标注（矩形/箭头/画笔/文字/马赛克）→ 保存 PNG / 复制
import { bridge } from './bridge.js';

const view = document.getElementById('view');
const ctx = view.getContext('2d');
const FONT = '"Microsoft YaHei UI","Microsoft YaHei","PingFang SC",sans-serif';

let shot = null;          // { w, h, x, y } 物理像素
let base = null;          // 原始截图 canvas（物理像素）
let dpr = 1;
let tool = 'select';
let color = '#ff3b30';
let size = 4;
let sel = null;           // 框选区域（物理像素）
let selDrag = null;
let shape = null;         // 正在绘制的标注
let shapes = [];          // 已完成标注

function toast(msg, isErr = false) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.toggle('err', !!isErr);
  el.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove('show'), 2200);
}

function b64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function logShot(msg) {
  try {
    if (window.__TAURI__ && window.__TAURI__.core) {
      window.__TAURI__.core.invoke('debug_log', { msg: 'shot: ' + String(msg) });
    }
  } catch (e) { /* 忽略 */ }
}

async function loadShot() {
  const data = await bridge.takeShotData();
  logShot('data ' + (data ? `${data.w}x${data.h} bmp=${(data.bmp || '').length}` : 'null'));
  if (!data || !data.bmp) {
    toast('没有可用的截图数据', true);
    setTimeout(() => bridge.closeShot(), 800);
    return;
  }
  shot = { w: data.w, h: data.h, x: data.x, y: data.y };
  const blob = new Blob([b64ToBytes(data.bmp)], { type: 'image/bmp' });
  const url = URL.createObjectURL(blob);
  const img = new Image();
  await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
  URL.revokeObjectURL(url);
  base = document.createElement('canvas');
  base.width = shot.w;
  base.height = shot.h;
  base.getContext('2d').drawImage(img, 0, 0);
  layout();
  redraw();
}

function layout() {
  dpr = window.devicePixelRatio || 1;
  const vw = window.innerWidth || shot.w;
  const vh = window.innerHeight || shot.h;
  view.width = shot.w;
  view.height = shot.h;
  view.style.width = (shot.w / dpr) + 'px';
  view.style.height = (shot.h / dpr) + 'px';
  // 画布铺满窗口（抓屏尺寸与虚拟屏幕一致），尺寸不同则等比缩放显示
  const k = Math.min(1, vw / (shot.w / dpr), vh / (shot.h / dpr));
  view.style.transformOrigin = '0 0';
  view.style.transform = k < 1 ? `scale(${k})` : '';
  view._k = k;
}

function toImg(ev) {
  const r = view.getBoundingClientRect();
  const k = view._k || 1;
  return [
    (ev.clientX - r.left) / k * dpr,
    (ev.clientY - r.top) / k * dpr
  ];
}

function clampPt(p) {
  return [Math.max(0, Math.min(shot.w, p[0])), Math.max(0, Math.min(shot.h, p[1]))];
}

// 马赛克结果缓存：redraw 每帧重算 getImageData+逐像素循环会卡（M13）
const mosaicCache = new WeakMap();
function mosaicCanvas(s) {
  const x = Math.round(Math.min(s.x0, s.x1)), y = Math.round(Math.min(s.y0, s.y1));
  const w = Math.round(Math.abs(s.x1 - s.x0)), h = Math.round(Math.abs(s.y1 - s.y0));
  if (w <= 2 || h <= 2) return null;
  const cell = Math.max(8, s.size * 3);
  const key = `${x},${y},${w},${h},${cell}`;
  const hit = mosaicCache.get(s);
  if (hit && hit.key === key) return hit;
  const src = base.getContext('2d').getImageData(x, y, w, h);
  const out = ctx.createImageData(w, h);
  for (let by = 0; by < h; by += cell) {
    for (let bx = 0; bx < w; bx += cell) {
      const i = (Math.min(h - 1, by) * w + Math.min(w - 1, bx)) * 4;
      for (let yy = by; yy < Math.min(h, by + cell); yy++) {
        for (let xx = bx; xx < Math.min(w, bx + cell); xx++) {
          const o = (yy * w + xx) * 4;
          out.data[o] = src.data[i];
          out.data[o + 1] = src.data[i + 1];
          out.data[o + 2] = src.data[i + 2];
          out.data[o + 3] = 255;
        }
      }
    }
  }
  const cvs = document.createElement('canvas');
  cvs.width = w; cvs.height = h;
  cvs.getContext('2d').putImageData(out, 0, 0);
  const entry = { key, x, y, canvas: cvs };
  mosaicCache.set(s, entry);
  return entry;
}

// ox/oy 为合成偏移（选区裁剪）：马赛克用 drawImage 绘制以服从偏移，
// 不能用 putImageData（不受 transform 影响，选区不在原点时错位，M13）
function drawShape(c, s, ox = 0, oy = 0) {
  c.save();
  c.strokeStyle = s.color;
  c.fillStyle = s.color;
  c.lineWidth = s.size;
  c.lineCap = 'round';
  c.lineJoin = 'round';
  if (s.type === 'rect') {
    c.strokeRect(s.x0, s.y0, s.x1 - s.x0, s.y1 - s.y0);
  } else if (s.type === 'arrow') {
    const ang = Math.atan2(s.y1 - s.y0, s.x1 - s.x0);
    const head = Math.max(10, s.size * 4);
    c.beginPath();
    c.moveTo(s.x0, s.y0);
    c.lineTo(s.x1, s.y1);
    c.stroke();
    c.beginPath();
    c.moveTo(s.x1, s.y1);
    c.lineTo(s.x1 - head * Math.cos(ang - 0.45), s.y1 - head * Math.sin(ang - 0.45));
    c.lineTo(s.x1 - head * Math.cos(ang + 0.45), s.y1 - head * Math.sin(ang + 0.45));
    c.closePath();
    c.fill();
  } else if (s.type === 'pen') {
    c.beginPath();
    s.points.forEach((p, i) => (i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1])));
    c.stroke();
  } else if (s.type === 'text') {
    c.font = `600 ${Math.max(14, s.size * 5)}px ${FONT}`;
    c.textBaseline = 'top';
    c.fillText(s.text, s.x0, s.y0);
  } else if (s.type === 'mosaic') {
    const m = mosaicCanvas(s);
    if (m) c.drawImage(m.canvas, m.x + ox, m.y + oy);
  }
  c.restore();
}

function redraw() {
  if (!base) return;
  ctx.clearRect(0, 0, view.width, view.height);
  ctx.drawImage(base, 0, 0);
  for (const s of shapes) drawShape(ctx, s);
  if (shape) drawShape(ctx, shape);
  // 选区以外压暗
  ctx.save();
  ctx.fillStyle = 'rgba(8,10,16,0.52)';
  ctx.beginPath();
  ctx.rect(0, 0, view.width, view.height);
  if (sel) ctx.rect(sel.x0, sel.y0, sel.x1 - sel.x0, sel.y1 - sel.y0);
  ctx.fill('evenodd');
  ctx.restore();
  if (sel) {
    ctx.save();
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2 * dpr;
    ctx.setLineDash([6 * dpr, 4 * dpr]);
    ctx.strokeRect(sel.x0, sel.y0, sel.x1 - sel.x0, sel.y1 - sel.y0);
    ctx.restore();
  }
}

function normSel() {
  if (!sel) return null;
  const x0 = Math.min(sel.x0, sel.x1), y0 = Math.min(sel.y0, sel.y1);
  const x1 = Math.max(sel.x0, sel.x1), y1 = Math.max(sel.y0, sel.y1);
  if (x1 - x0 < 4 || y1 - y0 < 4) return null;
  return { x0: Math.round(x0), y0: Math.round(y0), x1: Math.round(x1), y1: Math.round(y1) };
}

function compose() {
  const r = normSel() || { x0: 0, y0: 0, x1: shot.w, y1: shot.h };
  const out = document.createElement('canvas');
  out.width = r.x1 - r.x0;
  out.height = r.y1 - r.y0;
  const c = out.getContext('2d');
  c.drawImage(base, -r.x0, -r.y0);
  c.save();
  c.translate(-r.x0, -r.y0);
  for (const s of shapes) {
    if (s.type === 'mosaic') {
      // 马赛克在 translate 之外按裁剪坐标直接合成，与预览位置一致（M13）
      c.save();
      c.setTransform(1, 0, 0, 1, 0, 0);
      drawShape(c, s, -r.x0, -r.y0);
      c.restore();
    } else {
      drawShape(c, s);
    }
  }
  c.restore();
  return out;
}

// 截图里的文字标注输入：用页面内浮层取代 window.prompt
// （window.prompt 在部分 WebView 平台直接返回空，点了没反应）
function askTextInline() {
  return new Promise(resolve => {
    let settled = false;
    const wrap = document.createElement('div');
    wrap.style.cssText = 'position:fixed;left:50%;top:16%;transform:translateX(-50%);z-index:9999;'
      + 'display:flex;gap:8px;align-items:center;background:#fff;border:1px solid #cbd5e1;'
      + 'border-radius:10px;padding:10px 12px;box-shadow:0 8px 24px rgba(0,0,0,.18)';
    const input = document.createElement('input');
    input.type = 'text';
    input.placeholder = '输入标注文字，回车确认';
    input.style.cssText = 'width:260px;font-size:13px;padding:6px 8px;border:1px solid #cbd5e1;'
      + 'border-radius:8px;outline:none';
    const ok = document.createElement('button');
    ok.textContent = '确定';
    ok.style.cssText = 'font-size:13px;padding:6px 12px;border-radius:8px;border:0;'
      + 'background:#2563eb;color:#fff;cursor:pointer';
    const cancel = document.createElement('button');
    cancel.textContent = '取消';
    cancel.style.cssText = 'font-size:13px;padding:6px 12px;border-radius:8px;'
      + 'border:1px solid #cbd5e1;background:#fff;cursor:pointer';
    const finish = v => {
      if (settled) return;
      settled = true;
      wrap.remove();
      resolve(v);
    };
    ok.addEventListener('click', () => finish(input.value));
    cancel.addEventListener('click', () => finish(''));
    input.addEventListener('keydown', e => {
      e.stopPropagation(); // 输入框内的 Esc/Ctrl+C 不触发截图全局快捷键（M13）
      if (e.key === 'Enter') { e.preventDefault(); finish(input.value); }
      else if (e.key === 'Escape') { e.preventDefault(); finish(''); }
    });
    wrap.appendChild(input);
    wrap.appendChild(ok);
    wrap.appendChild(cancel);
    document.body.appendChild(wrap);
    input.focus();
  });
}

view.addEventListener('pointerdown', async ev => {
  if (ev.button !== 0 || !base) return;
  view.setPointerCapture(ev.pointerId);
  const p = clampPt(toImg(ev));
  if (tool === 'select') {
    selDrag = { x0: p[0], y0: p[1] };
    sel = { x0: p[0], y0: p[1], x1: p[0], y1: p[1] };
  } else if (tool === 'text') {
    const text = await askTextInline();
    if (text) {
      shapes.push({ type: 'text', x0: p[0], y0: p[1], text, color, size });
      redraw();
    }
  } else if (tool === 'pen') {
    shape = { type: 'pen', points: [p], color, size };
  } else {
    shape = { type: tool, x0: p[0], y0: p[1], x1: p[0], y1: p[1], color, size };
  }
  redraw();
});

view.addEventListener('pointermove', ev => {
  if (!base) return;
  const p = clampPt(toImg(ev));
  if (selDrag) {
    sel = { x0: selDrag.x0, y0: selDrag.y0, x1: p[0], y1: p[1] };
    redraw();
  } else if (shape) {
    if (shape.type === 'pen') {
      // 点数上限 + 最小间距，防全量重绘 O(n²) 卡顿（M13）
      const last = shape.points[shape.points.length - 1];
      if (shape.points.length < 5000
        && (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) >= 2)) {
        shape.points.push(p);
      }
    } else { shape.x1 = p[0]; shape.y1 = p[1]; }
    redraw();
  }
});

function finishPointer() {
  if (selDrag) {
    selDrag = null;
    if (!normSel()) sel = null;
    redraw();
  }
  if (shape) {
    shapes.push(shape);
    shape = null;
    redraw();
  }
}
view.addEventListener('pointerup', finishPointer);
view.addEventListener('pointercancel', finishPointer);

document.querySelectorAll('#tools button').forEach(btn => {
  btn.addEventListener('click', () => {
    tool = btn.dataset.tool;
    document.querySelectorAll('#tools button').forEach(b => b.classList.toggle('active', b === btn));
  });
});
document.getElementById('color').addEventListener('input', e => { color = e.target.value; });
document.getElementById('size').addEventListener('input', e => { size = Number(e.target.value) || 4; });
document.getElementById('undo').addEventListener('click', () => { shapes.pop(); redraw(); });
document.getElementById('cancel').addEventListener('click', () => bridge.closeShot());

document.getElementById('save').addEventListener('click', async () => {
  if (!base) return;
  try {
    const out = compose();
    const blob = await new Promise(r => out.toBlob(r, 'image/png'));
    if (!blob) return toast('生成图片失败', true);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const path = await bridge.saveShotFile(bytes);
    logShot('saved ' + (path || 'null') + ' bytes=' + bytes.length);
    if (path) {
      toast('已保存：' + path);
      setTimeout(() => bridge.closeShot(), 900);
    } else {
      toast('保存失败', true);
    }
  } catch (e) {
    logShot('save error ' + e);
    toast('保存失败：' + e, true);
  }
});

document.getElementById('copy').addEventListener('click', async () => {
  if (!base) return;
  const out = compose();
  const d = out.getContext('2d').getImageData(0, 0, out.width, out.height);
  const ok = await bridge.copyImage(out.width, out.height, new Uint8Array(d.data.buffer));
  toast(ok ? '已复制到剪贴板' : '复制失败', !ok);
});

window.addEventListener('keydown', ev => {
  const t = ev.target;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA'
    || t.tagName === 'SELECT' || t.isContentEditable)) return;
  if (ev.key === 'Escape') bridge.closeShot();
  else if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's') {
    ev.preventDefault();
    document.getElementById('save').click();
  } else if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z') {
    ev.preventDefault();
    shapes.pop();
    redraw();
  } else if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'c') {
    ev.preventDefault();
    document.getElementById('copy').click();
  }
});

window.addEventListener('resize', () => { if (base) { layout(); redraw(); } });

// 截图窗口常驻（隐藏）复用：每次原生抓屏后发 shot-open 再取数据
async function boot() {
  try { await bridge.init(); } catch (e) { logShot('bridge init failed ' + e); }
  bridge.on('shot-open', () => {
    shapes = [];
    sel = null;
    selDrag = null;
    shape = null;
    loadShot().catch(e => {
      logShot('init error ' + (e && (e.stack || e.message || e)));
      toast('截图初始化失败：' + e, true);
    });
  });
}

boot();
