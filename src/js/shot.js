// 截图编辑器：整屏抓图 → 框选 + 简单标注（矩形/箭头/画笔/文字/马赛克）→ 保存 PNG / 复制
import { bridge } from './bridge.js';
import {
  normalizeSelection,
  selectionHandles,
  hitSelectionHandle,
  selectionCursor,
  applySelectionDrag,
  shapeBounds,
  findTopHitShapeIndex,
  textFontPx,
  snapshotShape,
  shapesEqual,
  shapeSelectHandles,
  hitShapeHandle,
  computeShapeDragBounds,
  transformShape,
  mosaicRegion,
  TEXT_FONT_MIN,
  TEXT_FONT_MAX,
  computeToolbarPosition,
  pickActiveMonitorRect,
  computeOverlayHintPosition,
  computeTipPosition,
  resolveShotPointerAction,
  resolveShotCursor,
  shapeSliderValue,
  withShapeSize
} from './shared/shot_selection.js';

const view = document.getElementById('view');
const ctx = view.getContext('2d');
const FONT = '"Microsoft YaHei UI","Microsoft YaHei","PingFang SC",sans-serif';

let shot = null;          // { w, h, x, y, monX, monY, monW, monH } 物理像素
let base = null;          // 原始截图 canvas（物理像素）
let dpr = 1;
let tool = 'select';
let color = '#ff3b30';
let size = 4;
let sel = null;           // 框选区域（物理像素）
let selDrag = null;
let shape = null;         // 正在绘制的标注
let shapes = [];          // 已完成标注
let undoStack = [];       // 撤销历史（新增/删除/移动缩放）
let redoStack = [];       // 重做历史（新操作清空）
let selectedShape = null; // 当前选中标注（对象引用；框选工具下可拖动/拖角，Delete 删除）
let shapeDrag = null;     // 选中标注拖拽中 { shape, handle, startX, startY, orig, bounds0 }
let erasing = false;      // 橡皮擦按住划过逐个删除
let eraserHoverIdx = -1;  // 橡皮擦悬停高亮的标记索引
let sizeDragging = false; // 是否正在拖动粗细滑块
let sizeEdit = null;      // 选中标注滑块调大小会话 { shape, before }，松手记一条撤销
let loadingShot = false;
let reloadQueued = false;
let ioBusy = false;
let closeTimer = 0;
let redrawRaf = 0;
let activeTextCancel = null;
let lastShotSeq = 0;

function scheduleRedraw() {
  if (!redrawRaf) {
    redrawRaf = requestAnimationFrame(() => {
      redrawRaf = 0;
      redraw();
    });
  }
}

function toast(msg, isErr = false) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.toggle('err', !!isErr);
  el.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove('show'), 2200);
}

function logShot(msg) { bridge.debugLog('shot: ' + String(msg)); }

function activeMonCssRect(selRectCss = null, avoidPt = null) {
  if (!shot) return { left: 0, top: 0, width: window.innerWidth || 800, height: window.innerHeight || 600 };
  const r = view.getBoundingClientRect();
  const sx = (r.width || 1) / Math.max(1, shot.w);
  const sy = (r.height || 1) / Math.max(1, shot.h);
  const fallbackMon = {
    left: (shot.monX - shot.x) * sx,
    top: (shot.monY - shot.y) * sy,
    width: shot.monW * sx,
    height: shot.monH * sy
  };
  const mons = Array.isArray(shot.monitors) && shot.monitors.length
    ? shot.monitors.map(m => {
        const mon = {
          left: (m.x - shot.x) * sx,
          top: (m.y - shot.y) * sy,
          width: m.w * sx,
          height: m.h * sy
        };
        // 工作区（避开任务栏）：旧数据无 work_* 时不带 work，定位层回退整屏
        if (Number.isFinite(m.work_x) && Number.isFinite(m.work_y) && m.work_w > 0 && m.work_h > 0) {
          mon.work = {
            left: (m.work_x - shot.x) * sx,
            top: (m.work_y - shot.y) * sy,
            width: m.work_w * sx,
            height: m.work_h * sy
          };
        }
        return mon;
      })
    : [fallbackMon];
  // fallbackMon 本身不带 work：与 monitors 中同矩形的那块对上时借它的工作区，
  // 免得光标/选区落在所有屏外回退时工具栏又压到任务栏上
  if (!fallbackMon.work) {
    const same = mons.find(m => m.work
      && Math.abs(m.left - fallbackMon.left) < 1 && Math.abs(m.top - fallbackMon.top) < 1
      && Math.abs(m.width - fallbackMon.width) < 1 && Math.abs(m.height - fallbackMon.height) < 1);
    if (same) fallbackMon.work = same.work;
  }
  return pickActiveMonitorRect(mons, selRectCss, avoidPt, fallbackMon);
}

function selCssRect() {
  const r = normSel();
  if (!r || !shot) return null;
  const vr = view.getBoundingClientRect();
  const sx = (vr.width || 1) / Math.max(1, shot.w);
  const sy = (vr.height || 1) / Math.max(1, shot.h);
  const left = vr.left + r.x0 * sx;
  const top = vr.top + r.y0 * sy;
  const right = vr.left + r.x1 * sx;
  const bottom = vr.top + r.y1 * sy;
  return { left, top, right, bottom, width: right - left, height: bottom - top };
}

document.addEventListener('contextmenu', e => e.preventDefault()); // 拦 WebView2 原生菜单（更多工具/放大缩放，stash23）
function positionUI(avoidPt = null) {
  const sr = selCssRect();
  const mon = activeMonCssRect(sr, avoidPt);
  const bar = document.getElementById('bar');
  const tip = document.getElementById('tip');
  const toastEl = document.getElementById('toast');
  const avoidRects = [];
  let barRect = null;
  if (bar) {
    const bw = bar.offsetWidth || 540;
    const bh = bar.offsetHeight || 42;
    const tipReserve = !sr && tip ? (tip.offsetHeight || 28) + 6 : 0;
    const pos = computeToolbarPosition(sr, { width: bw, height: bh }, mon, avoidPt, 10, tipReserve);
    bar.style.left = pos.left + 'px';
    bar.style.top = pos.top + 'px';
    // CSS 初始 visibility:hidden 防左上角闪烁；首次定位完成才显示
    bar.style.visibility = 'visible';
    barRect = { left: pos.left, top: pos.top, width: bw, height: bh };
    avoidRects.push(barRect);
    const pop = document.getElementById('sizePop');
    if (pop) {
      const below = pos.top < (mon.work ? mon.work.top : mon.top) + 84;
      pop.classList.toggle('below', below);
      if (!pop.hidden) {
        const pr = pop.getBoundingClientRect();
        if (pr.width > 0 && pr.height > 0) avoidRects.push({ left: pr.left, top: pr.top, width: pr.width, height: pr.height });
      }
    }
  }
  if (tip && barRect) {
    // stash22：帮助栏紧贴工具栏下方跟随（下方放不下翻上方），不再固定屏幕底部
    const tipPos = computeTipPosition(
      { width: tip.offsetWidth || 320, height: tip.offsetHeight || 28 },
      barRect, mon, 6
    );
    tip.style.left = tipPos.left + 'px';
    tip.style.bottom = 'auto';
    tip.style.top = tipPos.top + 'px';
    tip.style.visibility = '';
  }
  if (toastEl) {
    const toastPos = computeOverlayHintPosition(
      { width: toastEl.offsetWidth || 200, height: toastEl.offsetHeight || 34 },
      mon, avoidRects, 'top', 8
    );
    toastEl.style.left = toastPos.left + 'px';
    toastEl.style.top = toastPos.top + 'px';
  }
}

function setBarPassThrough(active) {
  const bar = document.getElementById('bar');
  if (bar) bar.classList.toggle('dragging-pass', !!active);
  const tip = document.getElementById('tip');
  if (tip) tip.classList.toggle('dragging-pass', !!active);
}

function measureTextWidth(s, fs) {
  ctx.save();
  ctx.font = `600 ${fs}px ${FONT}`;
  const w = ctx.measureText(s.text || '').width;
  ctx.restore();
  return w;
}

function setSelected(s) {
  selectedShape = s && shapes.includes(s) ? s : null;
  const btn = document.getElementById('delShape');
  if (btn) btn.disabled = !selectedShape;
  syncSizeSlider(); // 滑块位置同步到选中元素当前大小；取消选中回到新建默认值
}

// 选中标注仍在列表中才有效（撤销/橡皮擦删掉后自动失效）
function selShape() {
  if (selectedShape && !shapes.includes(selectedShape)) setSelected(null);
  return selectedShape;
}

function commitShape(s) {
  shapes.push(s);
  undoStack.push({ op: 'add', shape: s });
  redoStack = [];
  // 刚确认的标注自动选中：切到框选工具即可拖动/拖角，Delete 可直接删；
  // 继续用绘制工具画下一笔不受影响（落笔即取消选中，见 pointerdown）
  setSelected(s);
}

function eraseAt(px, py) {
  const idx = findTopHitShapeIndex(shapes, px, py, dpr, measureTextWidth);
  if (idx < 0) return false;
  const [removed] = shapes.splice(idx, 1);
  undoStack.push({ op: 'erase', shape: removed, index: idx });
  redoStack = [];
  if (removed === selectedShape) setSelected(null);
  eraserHoverIdx = findTopHitShapeIndex(shapes, px, py, dpr, measureTextWidth);
  scheduleRedraw();
  return true;
}

function deleteSelected() {
  const s = selShape();
  if (!s) return;
  const idx = shapes.indexOf(s);
  shapes.splice(idx, 1);
  undoStack.push({ op: 'erase', shape: s, index: idx });
  redoStack = [];
  setSelected(null);
  redraw();
}

function applyHistory(rec, dir) {
  // dir: 'undo' | 'redo'，两种方向互为逆操作
  if (rec.op === 'add') {
    if (dir === 'undo') {
      const idx = shapes.lastIndexOf(rec.shape);
      if (idx >= 0) shapes.splice(idx, 1);
      else if (shapes.length) shapes.pop();
    } else if (!shapes.includes(rec.shape)) {
      shapes.push(rec.shape);
    }
  } else if (rec.op === 'erase') {
    if (dir === 'undo') {
      const at = Math.max(0, Math.min(rec.index, shapes.length));
      if (!shapes.includes(rec.shape)) shapes.splice(at, 0, rec.shape);
    } else {
      const idx = shapes.indexOf(rec.shape);
      if (idx >= 0) shapes.splice(idx, 1);
    }
  } else if (rec.op === 'transform') {
    // 原地恢复几何，保持对象引用（选中态不失效，马赛克缓存按坐标键自动重算）；
    // 先删快照里没有的字段（如缩放后新增的 fontPx），免得撤销残留
    const snap = snapshotShape(dir === 'undo' ? rec.before : rec.after);
    for (const k of Object.keys(rec.shape)) if (!(k in snap)) delete rec.shape[k];
    Object.assign(rec.shape, snap);
  }
}

function performUndo() {
  if (undoStack.length) {
    const rec = undoStack.pop();
    applyHistory(rec, 'undo');
    redoStack.push(rec);
  } else if (shapes.length) {
    shapes.pop();
    redoStack = [];
  }
  eraserHoverIdx = -1;
  selShape();
  syncSizeSlider();
  redraw();
}

function performRedo() {
  if (!redoStack.length) return;
  const rec = redoStack.pop();
  applyHistory(rec, 'redo');
  undoStack.push(rec);
  eraserHoverIdx = -1;
  selShape();
  syncSizeSlider();
  redraw();
}

// 滑块当前应显示的值：选中标注显示其大小，未选中显示新建默认值（stash24）
function displaySize() {
  return selectedShape && shapes.includes(selectedShape)
    ? shapeSliderValue(selectedShape)
    : size;
}

function syncSizeSlider(showPop = false) {
  const input = document.getElementById('size');
  if (input) input.value = String(displaySize());
  updateSizePreview(showPop);
}

// 一次滑块拖动（或键盘一格）结束：大小真变了才记一条撤销，可 Ctrl+Z 回退
function commitSizeEdit() {
  if (!sizeEdit) return;
  const { shape: s, before } = sizeEdit;
  sizeEdit = null;
  if (shapes.includes(s) && !shapesEqual(before, s)) {
    undoStack.push({ op: 'transform', shape: s, before, after: snapshotShape(s) });
    redoStack = [];
  }
  scheduleRedraw(); // 马赛克精确重采样
}

function updateSizePreview(showPop = false, dispVal = displaySize()) {
  const dot = document.getElementById('sizeDot');
  const val = document.getElementById('sizeVal');
  const pop = document.getElementById('sizePop');
  const popDot = document.getElementById('sizePopDot');
  const popVal = document.getElementById('sizePopVal');
  const inlineDia = Math.max(4, Math.min(16, Math.round(dispVal * 0.7 + 2)));
  const realDia = Math.max(2, Math.min(24, Math.round(dispVal)));
  if (dot) {
    dot.style.width = inlineDia + 'px';
    dot.style.height = inlineDia + 'px';
    dot.style.background = color;
  }
  if (val) val.textContent = `${realDia}px`;
  if (popDot) {
    popDot.style.width = realDia + 'px';
    popDot.style.height = realDia + 'px';
    popDot.style.background = color;
  }
  if (popVal) popVal.textContent = `${realDia}px`;
  if (pop) pop.hidden = !showPop;
}

async function loadShot() {
  if (loadingShot) {
    reloadQueued = true;
    return;
  }
  loadingShot = true;
  try {
    do {
      reloadQueued = false;
      const data = await bridge.takeShotData();
      logShot('data ' + (data ? `${data.w}x${data.h}` : 'null'));
      if (!data || !data.w || !data.h) {
        toast('没有可用的截图数据', true);
        clearTimeout(closeTimer);
        closeTimer = setTimeout(() => bridge.closeShot(lastShotSeq), 800);
        return;
      }
      if (data.seq && data.seq === lastShotSeq) {
        continue;
      }
      if (data.seq) lastShotSeq = data.seq;
      const barEl = document.getElementById('bar');
      if (barEl) barEl.style.visibility = 'hidden';
      if (activeTextCancel) activeTextCancel();
      shapes = [];
      undoStack = [];
      redoStack = [];
      selectedShape = null;
      shapeDrag = null;
      sizeEdit = null;
      syncSizeSlider();
      const delBtn = document.getElementById('delShape');
      if (delBtn) delBtn.disabled = true;
      sel = null;
      selDrag = null;
      shape = null;
      erasing = false;
      eraserHoverIdx = -1;
      setBarPassThrough(false);
      shot = {
        w: data.w, h: data.h, x: data.x || 0, y: data.y || 0,
        monX: Number.isFinite(data.monX) ? data.monX : (data.x || 0),
        monY: Number.isFinite(data.monY) ? data.monY : (data.y || 0),
        monW: Number.isFinite(data.monW) ? data.monW : data.w,
        monH: Number.isFinite(data.monH) ? data.monH : data.h,
        monitors: Array.isArray(data.monitors) ? data.monitors.filter(m => m && Number.isFinite(m.x) && Number.isFinite(m.y) && m.w > 0 && m.h > 0) : []
      };
      const protoBase = (bridge.info && bridge.info.shot_protocol_base) || 'http://petshot.localhost';
      const url = `${protoBase}/current.bmp?t=${Date.now()}`;
      const img = new Image();
      img.crossOrigin = 'anonymous';
      await new Promise((res, rej) => {
        img.onload = res;
        img.onerror = () => rej(new Error('load current.bmp failed'));
        img.src = url;
      });
      base = document.createElement('canvas');
      base.width = shot.w;
      base.height = shot.h;
      base.getContext('2d', { willReadFrequently: true }).drawImage(img, 0, 0);
      bridge.releaseShotRaw();
      layout();
      positionUI();
      redraw();
    } while (reloadQueued);
  } finally {
    loadingShot = false;
  }
}

function layout() {
  dpr = window.devicePixelRatio || 1;
  const vw = window.innerWidth || shot.w;
  const vh = window.innerHeight || shot.h;
  view.width = shot.w;
  view.height = shot.h;
  view.style.width = (shot.w / dpr) + 'px';
  view.style.height = (shot.h / dpr) + 'px';
  // 画布铺满窗口（抓屏尺寸与虚拟屏幕一致），仅实际缩小时等比缩放，避免 subpixel 触发轻微模糊
  const k = Math.min(1, vw / (shot.w / dpr), vh / (shot.h / dpr));
  view.style.transformOrigin = '0 0';
  view.style.transform = k < 0.995 ? `scale(${k})` : '';
  view._k = k;
}

function toImg(ev) {
  const r = view.getBoundingClientRect();
  return [
    (ev.clientX - r.left) * (shot.w / Math.max(1, r.width)),
    (ev.clientY - r.top) * (shot.h / Math.max(1, r.height))
  ];
}

function clampPt(p) {
  return [Math.max(0, Math.min(shot.w, p[0])), Math.max(0, Math.min(shot.h, p[1]))];
}

function uiScale() {
  return (dpr || 1) / Math.max(0.25, view._k || 1);
}

function hitRadius() {
  return Math.max(8, 10 * uiScale());
}

// 马赛克结果缓存：redraw 每帧重算 getImageData+逐像素循环会卡（M13）
const mosaicCache = new WeakMap();
function mosaicCanvas(s, isPreview = false) {
  const { x0, y0, w, h } = mosaicRegion(s, shot.w, shot.h);
  if (w <= 2 || h <= 2) return null;
  const scaleK = s.dpr || dpr || 1;
  const cell = Math.max(8, Math.round(s.size * 3 * scaleK));
  const key = `${x0},${y0},${w},${h},${cell}`;
  const hit = mosaicCache.get(s);
  if (hit && hit.key === key) return hit;
  if (isPreview && hit && performance.now() - (hit.at || 0) < 60) {
    return hit;
  }
  const src = base.getContext('2d', { willReadFrequently: true }).getImageData(x0, y0, w, h);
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
  const entry = { key, x: x0, y: y0, canvas: cvs, at: performance.now() };
  mosaicCache.set(s, entry);
  return entry;
}

// ox/oy 为合成偏移（选区裁剪）：马赛克用 drawImage 绘制以服从偏移，
// 不能用 putImageData（不受 transform 影响，选区不在原点时错位，M13）
function drawShape(c, s, ox = 0, oy = 0, isPreview = false) {
  const k = s.dpr || dpr || 1;
  c.save();
  c.strokeStyle = s.color;
  c.fillStyle = s.color;
  c.lineWidth = s.size * k;
  c.lineCap = 'round';
  c.lineJoin = 'round';
  if (s.type === 'rect') {
    c.strokeRect(s.x0, s.y0, s.x1 - s.x0, s.y1 - s.y0);
  } else if (s.type === 'arrow') {
    const dx = s.x1 - s.x0;
    const dy = s.y1 - s.y0;
    const dist = Math.hypot(dx, dy);
    if (dist < 1) { c.restore(); return; }
    const ang = Math.atan2(dy, dx);
    const head = Math.max(10, s.size * 4) * k;
    // 线段终点回缩到箭头底边内侧，避免粗线圆帽盖住箭头尖端
    const shaftBack = head * Math.cos(0.45) * 0.85;
    if (dist > shaftBack) {
      const sx = s.x1 - shaftBack * Math.cos(ang);
      const sy = s.y1 - shaftBack * Math.sin(ang);
      c.beginPath();
      c.moveTo(s.x0, s.y0);
      c.lineTo(sx, sy);
      c.stroke();
    }
    c.beginPath();
    c.moveTo(s.x1, s.y1);
    c.lineTo(s.x1 - head * Math.cos(ang - 0.45), s.y1 - head * Math.sin(ang - 0.45));
    c.lineTo(s.x1 - head * Math.cos(ang + 0.45), s.y1 - head * Math.sin(ang + 0.45));
    c.closePath();
    c.fill();
  } else if (s.type === 'pen') {
    if (s.points.length === 1) {
      c.fillStyle = s.color;
      c.beginPath();
      c.arc(s.points[0][0], s.points[0][1], Math.max(1, s.size * 0.5), 0, Math.PI * 2);
      c.fill();
    } else if (s.points.length > 1) {
      c.beginPath();
      s.points.forEach((p, i) => (i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1])));
      c.stroke();
    }
  } else if (s.type === 'text') {
    c.font = `600 ${textFontPx(s, dpr)}px ${FONT}`;
    c.textBaseline = 'top';
    c.fillText(s.text, s.x0, s.y0);
  } else if (s.type === 'mosaic') {
    const m = mosaicCanvas(s, isPreview);
    if (m) c.drawImage(m.canvas, m.x + ox, m.y + oy);
  }
  c.restore();
}

function redraw() {
  if (!base) return;
  ctx.clearRect(0, 0, view.width, view.height);
  ctx.drawImage(base, 0, 0);
  for (let i = 0; i < shapes.length; i++) {
    // 拖拽中的马赛克按预览节流重采样（60ms），松手后 redraw 精确重算
    drawShape(ctx, shapes[i], 0, 0, !!((shapeDrag && shapes[i] === shapeDrag.shape)
      || (sizeDragging && shapes[i] === selectedShape)));
    if (tool === 'eraser' && i === eraserHoverIdx) {
      const b = shapeBounds(shapes[i], dpr, measureTextWidth);
      if (b) {
        const sc = uiScale();
        ctx.save();
        ctx.strokeStyle = '#f87171';
        ctx.lineWidth = Math.max(2, 2 * sc);
        ctx.setLineDash([5 * sc, 3 * sc]);
        ctx.strokeRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
        ctx.restore();
      }
    }
  }
  if (shape) drawShape(ctx, shape, 0, 0, true);
  // 选区以外压暗
  ctx.save();
  ctx.fillStyle = 'rgba(8,10,16,0.52)';
  ctx.beginPath();
  ctx.rect(0, 0, view.width, view.height);
  if (sel) ctx.rect(sel.x0, sel.y0, sel.x1 - sel.x0, sel.y1 - sel.y0);
  ctx.fill('evenodd');
  ctx.restore();
  if (sel) {
    const sc = uiScale();
    ctx.save();
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2 * sc;
    ctx.setLineDash([6 * sc, 4 * sc]);
    ctx.strokeRect(sel.x0, sel.y0, sel.x1 - sel.x0, sel.y1 - sel.y0);
    ctx.restore();
    const r = normSel();
    if (r) {
      // 选区 8 个缩放控制点在任意工具下始终显示，随时可拖拽调整截取范围
      const hs = Math.max(4, 4.5 * sc);
      ctx.save();
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#0284c7';
      ctx.lineWidth = Math.max(1.5, 1.8 * sc);
      for (const h of selectionHandles(r)) {
        ctx.fillRect(h.x - hs, h.y - hs, hs * 2, hs * 2);
        ctx.strokeRect(h.x - hs, h.y - hs, hs * 2, hs * 2);
      }
      ctx.restore();
      // 实时显示选区宽高（物理像素）
      const label = `${r.x1 - r.x0} × ${r.y1 - r.y0}`;
      const fs = Math.round(12 * sc);
      ctx.save();
      ctx.font = `600 ${fs}px ${FONT}`;
      const tw = ctx.measureText(label).width;
      const padX = Math.round(7 * sc);
      const padY = Math.round(4 * sc);
      const bw = Math.round(tw + padX * 2);
      const bh = Math.round(fs + padY * 2);
      const bx = Math.max(4, Math.min(view.width - bw - 4, r.x0));
      const by = r.y0 >= bh + 6 * sc ? Math.round(r.y0 - bh - 6 * sc) : Math.round(r.y0 + 6 * sc);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.86)';
      ctx.fillRect(bx, by, bw, bh);
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.65)';
      ctx.lineWidth = Math.max(1, sc);
      ctx.strokeRect(bx, by, bw, bh);
      ctx.fillStyle = '#f8fafc';
      ctx.textBaseline = 'top';
      ctx.fillText(label, bx + padX, by + padY);
      ctx.restore();
    }
  }
  // 选中标注框+手柄：画在压暗层与裁剪选区之上（标注在选区外也看得见），
  // 只在编辑视图出现，compose 导出不画。橡皮擦工具下不画，免得与悬停框混淆。
  const picked = tool !== 'eraser' ? selShape() : null;
  if (picked) {
    const b = shapeBounds(picked, dpr, measureTextWidth);
    if (b) {
      const sc = uiScale();
      ctx.save();
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = Math.max(1.5, 1.8 * sc);
      ctx.setLineDash([5 * sc, 3 * sc]);
      ctx.strokeRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
      ctx.setLineDash([]);
      const hs = Math.max(4, 4.5 * sc);
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#d97706';
      for (const h of shapeSelectHandles(b, picked.type === 'text')) {
        ctx.fillRect(h.x - hs, h.y - hs, hs * 2, hs * 2);
        ctx.strokeRect(h.x - hs, h.y - hs, hs * 2, hs * 2);
      }
      ctx.restore();
    }
  }
}

function normSel() {
  return normalizeSelection(sel, 4);
}

function compose() {
  if (shape) {
    commitShape(shape);
    shape = null;
  }
  const r = normSel() || { x0: 0, y0: 0, x1: shot.w, y1: shot.h };
  const out = document.createElement('canvas');
  out.width = r.x1 - r.x0;
  out.height = r.y1 - r.y0;
  const c = out.getContext('2d');
  c.drawImage(base, -r.x0, -r.y0);
  c.save();
  c.translate(-r.x0, -r.y0);
  for (const s of shapes) {
    drawShape(c, s);
  }
  c.restore();
  return out;
}

// 截图里的文字标注输入：用页面内浮层取代 window.prompt
// （window.prompt 在部分 WebView 平台直接返回空，点了没反应）
function askTextInline() {
  if (activeTextCancel) activeTextCancel();
  return new Promise(resolve => {
    let settled = false;
    const mon = activeMonCssRect();
    const wrap = document.createElement('div');
    wrap.style.cssText = `position:fixed;left:${Math.round(mon.left + mon.width * 0.5)}px;top:${Math.round(mon.top + mon.height * 0.16)}px;transform:translateX(-50%);z-index:9999;`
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
      if (activeTextCancel === cancelFn) activeTextCancel = null;
      wrap.remove();
      resolve(v);
    };
    const cancelFn = () => finish('');
    activeTextCancel = cancelFn;
    ok.addEventListener('click', () => finish(input.value));
    cancel.addEventListener('click', cancelFn);
    input.addEventListener('keydown', e => {
      e.stopPropagation(); // 输入框内的 Esc/Ctrl+C 不触发截图全局快捷键（M13）
      if (e.key === 'Enter') { e.preventDefault(); finish(input.value); }
      else if (e.key === 'Escape') { e.preventDefault(); cancelFn(); }
    });
    wrap.appendChild(input);
    wrap.appendChild(ok);
    wrap.appendChild(cancel);
    document.body.appendChild(wrap);
    input.focus();
  });
}

// 选中标注拖拽口径（stash21，纠正 stash20 只认框选工具）：除橡皮擦外任意
// 工具下，点中已确认标注/选中框手柄/选中框内直接编辑拖拽，不用先切工具；
// 空白处才按当前工具新建/框选。优先级：选中手柄 > 裁剪选区边框/角 >
// 标注本体（矩形含内部）> 选中框内 > 当前工具默认动作。决策走共享纯函数
// resolveShotPointerAction/resolveShotCursor，冒烟与实机同一口径。
function beginShapeDrag(s, handle, p) {
  setSelected(s);
  shapeDrag = {
    shape: s, handle, startX: p[0], startY: p[1],
    orig: snapshotShape(s),
    bounds0: shapeBounds(s, dpr, measureTextWidth)
  };
  view.style.cursor = handle === 'move' ? 'move' : selectionCursor(handle);
  setBarPassThrough(true);
}

function beginSelDrag(hit, p, ev) {
  selDrag = { mode: hit, orig: normSel(), startX: p[0], startY: p[1] };
  view.style.cursor = selectionCursor(hit);
  setBarPassThrough(true);
  positionUI({ x: ev.clientX, y: ev.clientY });
}

// 当前指针位置的命中上下文（pointerdown/hover 共用，保证光标与落点一致）
function pointerContext(p) {
  const picked = selShape();
  const pb = picked ? shapeBounds(picked, dpr, measureTextWidth) : null;
  return {
    tool,
    cropHit: hitSelectionHandle(p[0], p[1], sel, hitRadius()),
    shapeHandle: pb ? hitShapeHandle(p[0], p[1], pb, hitRadius(), picked.type === 'text') : null,
    // 编辑点选带 filled（矩形内部整块可抓）；橡皮擦不带，只认边框/线条
    shapeIdx: findTopHitShapeIndex(shapes, p[0], p[1], dpr, measureTextWidth,
      tool === 'eraser' ? {} : { filled: true }),
    inPickedBounds: !!(pb && p[0] >= pb.x0 && p[0] <= pb.x1 && p[1] >= pb.y0 && p[1] <= pb.y1),
    picked
  };
}

view.addEventListener('pointerdown', async ev => {
  if (ev.button !== 0 || !base) return;
  view.setPointerCapture(ev.pointerId);
  const p = clampPt(toImg(ev));
  const cx = pointerContext(p);
  const action = resolveShotPointerAction(cx);
  if (action === 'shape-resize') {
    beginShapeDrag(cx.picked, cx.shapeHandle, p);
    positionUI({ x: ev.clientX, y: ev.clientY });
  } else if (action === 'shape-move') {
    beginShapeDrag(cx.shapeIdx >= 0 ? shapes[cx.shapeIdx] : cx.picked, 'move', p);
    positionUI({ x: ev.clientX, y: ev.clientY });
  } else if (action === 'crop-resize' || action === 'crop-move') {
    if (tool === 'select') setSelected(null);
    beginSelDrag(cx.cropHit, p, ev);
  } else if (action === 'crop-new') {
    setSelected(null); // 点空白取消选中，走原裁剪重画
    selDrag = { mode: 'new', x0: p[0], y0: p[1] };
    sel = { x0: p[0], y0: p[1], x1: p[0], y1: p[1] };
    view.style.cursor = 'crosshair';
    setBarPassThrough(true);
  } else if (action === 'erase') {
    erasing = true;
    setBarPassThrough(true);
    eraseAt(p[0], p[1]);
    positionUI({ x: ev.clientX, y: ev.clientY });
  } else if (action === 'text') {
    setSelected(null);
    positionUI({ x: ev.clientX, y: ev.clientY });
    const curDpr = dpr;
    const text = await askTextInline();
    if (text) {
      commitShape({ type: 'text', x0: p[0], y0: p[1], text, color, size, dpr: curDpr });
      redraw();
    }
    positionUI();
  } else if (tool === 'pen') {
    setSelected(null);
    shape = { type: 'pen', points: [p], color, size, dpr };
    setBarPassThrough(true);
    positionUI({ x: ev.clientX, y: ev.clientY });
  } else {
    setSelected(null);
    shape = { type: tool, x0: p[0], y0: p[1], x1: p[0], y1: p[1], color, size, dpr };
    setBarPassThrough(true);
    positionUI({ x: ev.clientX, y: ev.clientY });
  }
  redraw();
});

view.addEventListener('pointermove', ev => {
  if (!base) return;
  const p = clampPt(toImg(ev));
  if (!selDrag && !shape && !erasing && !shapeDrag) {
    const cx = pointerContext(p);
    view.style.cursor = resolveShotCursor(cx);
    const hoverIdx = tool === 'eraser' ? cx.shapeIdx : -1;
    if (hoverIdx !== eraserHoverIdx) { eraserHoverIdx = hoverIdx; scheduleRedraw(); }
    return;
  }
  if (shapeDrag) {
    const d = shapeDrag;
    const opts = { minSize: Math.max(8, 8 * uiScale()) };
    if (d.shape.type === 'text' && d.handle !== 'move') {
      // 文字四角等比缩放，字号钳制在 [TEXT_FONT_MIN, TEXT_FONT_MAX]
      const base = Number.isFinite(d.orig.fontPx) && d.orig.fontPx > 0
        ? d.orig.fontPx
        : Math.max(14, (d.orig.size || 4) * 5);
      opts.uniform = true;
      opts.minScale = TEXT_FONT_MIN / base;
      opts.maxScale = TEXT_FONT_MAX / base;
    }
    const b1 = computeShapeDragBounds(
      d.bounds0, d.handle, d.startX, d.startY, p[0], p[1], shot.w, shot.h, opts);
    // 每次都从拖拽起点快照映射，不增量累积误差；原地写回保持对象引用
    Object.assign(d.shape, transformShape(d.orig, d.bounds0, b1));
    positionUI({ x: ev.clientX, y: ev.clientY });
    scheduleRedraw();
  } else if (selDrag) {
    sel = applySelectionDrag(selDrag, p[0], p[1], shot.w, shot.h);
    positionUI({ x: ev.clientX, y: ev.clientY });
    scheduleRedraw();
  } else if (erasing) {
    eraseAt(p[0], p[1]);
    positionUI({ x: ev.clientX, y: ev.clientY });
  } else if (shape) {
    if (shape.type === 'pen') {
      // 点数上限 + 最小间距，防全量重绘 O(n²) 卡顿（M13）
      const last = shape.points[shape.points.length - 1];
      if (shape.points.length < 5000
        && (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) >= 2)) {
        shape.points.push(p);
      }
    } else { shape.x1 = p[0]; shape.y1 = p[1]; }
    positionUI({ x: ev.clientX, y: ev.clientY });
    scheduleRedraw();
  }
});

function finishPointer() {
  setBarPassThrough(false);
  if (shapeDrag) {
    const d = shapeDrag;
    shapeDrag = null;
    // 几何真变了才记一条撤销（纯点选不记）；redraw 让马赛克精确重采样
    if (!shapesEqual(d.orig, d.shape)) {
      undoStack.push({
        op: 'transform', shape: d.shape,
        before: d.orig, after: snapshotShape(d.shape)
      });
      redoStack = [];
    }
    positionUI();
    redraw();
  }
  if (selDrag) {
    selDrag = null;
    sel = normSel();
    positionUI();
    redraw();
  }
  if (erasing) {
    erasing = false;
    positionUI();
    redraw();
  }
  if (shape) {
    const degenerate = shape.type !== 'pen'
      && Math.abs(shape.x1 - shape.x0) < 4 && Math.abs(shape.y1 - shape.y0) < 4;
    if (!degenerate) commitShape(shape);
    shape = null;
    positionUI();
    redraw();
  }
}
view.addEventListener('pointerup', finishPointer);
view.addEventListener('pointercancel', finishPointer);

document.querySelectorAll('#tools button').forEach(btn => {
  btn.addEventListener('click', () => {
    tool = btn.dataset.tool;
    eraserHoverIdx = -1;
    document.querySelectorAll('#tools button').forEach(b => b.classList.toggle('active', b === btn));
    if (tool === 'eraser') view.style.cursor = 'cell';
    else if (tool === 'select') view.style.cursor = 'default';
    else view.style.cursor = 'crosshair';
    redraw();
  });
});
document.getElementById('color').addEventListener('input', e => {
  color = e.target.value;
  updateSizePreview(sizeDragging);
});
const sizeInput = document.getElementById('size');
if (sizeInput) {
  sizeInput.addEventListener('input', e => {
    const v = Number(e.target.value) || 4;
    const picked = selShape();
    if (picked) {
      // 选中标注：实时改选中元素大小（箭头粗细+头、文字字号、马赛克格子、
      // 矩形边框、画笔线宽），不取消选中、不新建、不动新建默认值
      if (!sizeEdit || sizeEdit.shape !== picked) {
        sizeEdit = { shape: picked, before: snapshotShape(picked) };
      }
      Object.assign(picked, withShapeSize(picked, v));
      updateSizePreview(true, v);
      scheduleRedraw();
    } else {
      size = v; // 未选中：仍调新建标注默认大小
      updateSizePreview(true, v);
    }
  });
  sizeInput.addEventListener('change', commitSizeEdit);
  sizeInput.addEventListener('pointerenter', () => updateSizePreview(true));
  sizeInput.addEventListener('pointerdown', () => { sizeDragging = true; updateSizePreview(true); });
  sizeInput.addEventListener('pointerleave', () => { if (!sizeDragging) updateSizePreview(false); });
  sizeInput.addEventListener('blur', () => { sizeDragging = false; commitSizeEdit(); updateSizePreview(false); });
  window.addEventListener('pointerup', () => {
    if (sizeDragging) { sizeDragging = false; commitSizeEdit(); updateSizePreview(false); }
  });
}
updateSizePreview(false);
document.getElementById('undo').addEventListener('click', performUndo);
const delShapeBtn = document.getElementById('delShape');
if (delShapeBtn) delShapeBtn.addEventListener('click', deleteSelected);
document.getElementById('cancel').addEventListener('click', () => bridge.closeShot(lastShotSeq));

// 截图完成自动入暂存箱（Rust 侧按 stash_shot/暂停开关门控；与复制入箱哈希去重，只存一条）
async function stashShot(out) {
  try {
    const d = out.getContext('2d').getImageData(0, 0, out.width, out.height);
    await bridge.stashAddImage(out.width, out.height, new Uint8Array(d.data.buffer), 'shot');
  } catch (_) { /* 入箱失败不影响截图本身 */ }
}

document.getElementById('save').addEventListener('click', async () => {
  if (!base || ioBusy) return;
  ioBusy = true;
  try {
    const out = compose();
    const blob = await new Promise(r => out.toBlob(r, 'image/png'));
    if (!blob) return toast('生成图片失败', true);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const path = await bridge.saveShotFile(bytes);
    logShot('saved ' + (path || 'null') + ' bytes=' + bytes.length);
    if (path) {
      stashShot(out);
      toast('已保存：' + path);
      clearTimeout(closeTimer);
      closeTimer = setTimeout(() => bridge.closeShot(lastShotSeq), 900);
    }
    // path === null 表示用户在文件对话框点了取消，保留当前编辑状态不退出
  } catch (e) {
    logShot('save error ' + e);
    toast('保存失败：' + e, true);
  } finally {
    ioBusy = false;
  }
});

document.getElementById('copy').addEventListener('click', async () => {
  if (!base || ioBusy) return;
  ioBusy = true;
  try {
    const out = compose();
    const d = out.getContext('2d').getImageData(0, 0, out.width, out.height);
    const res = await bridge.copyImage(out.width, out.height, new Uint8Array(d.data.buffer));
    if (res && res.ok) {
      stashShot(out);
      toast('已复制到剪贴板');
      clearTimeout(closeTimer);
      closeTimer = setTimeout(() => bridge.closeShot(lastShotSeq), 650);
    } else {
      toast('复制失败：' + ((res && res.error) || ''), true);
    }
  } catch (e) {
    logShot('copy error ' + e);
    toast('复制失败：' + e, true);
  } finally {
    ioBusy = false;
  }
});


document.getElementById('pin').addEventListener('click', async () => {
  if (!base || ioBusy) return;
  ioBusy = true;
  try {
    const out = compose();
    const r = normSel() || { x0: 0, y0: 0, x1: shot.w, y1: shot.h };
    const d = out.getContext('2d').getImageData(0, 0, out.width, out.height);
    // 钉在选区原位置（物理像素屏幕坐标）；钉图窗异步创建不抢焦点
    const ok = await bridge.pinShot(out.width, out.height,
      new Uint8Array(d.data.buffer), shot.x + Math.round(r.x0), shot.y + Math.round(r.y0));
    if (ok) {
      stashShot(out); // 入暂存一条（哈希去重，不重复计数）
      toast('已钉在屏幕上，拖动可挪，双击关闭');
      clearTimeout(closeTimer);
      closeTimer = setTimeout(() => bridge.closeShot(lastShotSeq), 500);
    } else {
      toast('钉图失败', true);
    }
  } catch (e) {
    logShot('pin error ' + e);
    toast('钉图失败：' + e, true);
  } finally {
    ioBusy = false;
  }
});

window.addEventListener('keydown', ev => {
  const t = ev.target;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA'
    || t.tagName === 'SELECT' || t.isContentEditable)) return;
  if (ev.key === 'Escape') bridge.closeShot(lastShotSeq);
  else if ((ev.key === 'Delete' || ev.key === 'Backspace') && selShape()) {
    ev.preventDefault();
    deleteSelected();
  } else if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's') {
    ev.preventDefault();
    document.getElementById('save').click();
  } else if ((ev.ctrlKey || ev.metaKey) && ev.shiftKey && ev.key.toLowerCase() === 'z') {
    ev.preventDefault();
    performRedo();
  } else if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'y') {
    ev.preventDefault();
    performRedo();
  } else if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z') {
    ev.preventDefault();
    performUndo();
  } else if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'p') {
    ev.preventDefault();
    document.getElementById('pin').click();
  } else if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'c') {
    ev.preventDefault();
    document.getElementById('copy').click();
  }
});

window.addEventListener('resize', () => { if (base) { layout(); positionUI(); redraw(); } });

// 懒加载窗口：启动时直接取本次抓图数据，同时也兼容 shot-open 事件复用
async function boot() {
  try { await bridge.init(); } catch (e) { logShot('bridge init failed ' + e); }
  const openLoad = () => {
    clearTimeout(closeTimer);
    closeTimer = 0;
    loadShot().catch(e => {
      logShot('init error ' + (e && (e.stack || e.message || e)));
      toast('截图初始化失败：' + e, true);
    });
  };
  bridge.on('shot-open', openLoad);
  openLoad();
}

boot();
