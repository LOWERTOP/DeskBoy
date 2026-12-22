// 角色助手：内置纯叠加层特效（zzz / dizzy / typingBubbles / notes / dust）浮层编辑与双画布实时预览
import { clamp } from '../shared/math.js';
import { FX_DEFAULTS, notesGroupCentroid, resolveFxConfig } from '../shared/frame_layout.js';
import { FONT_STACK, NOTE_COLORS, NOTE_GLYPHS } from '../engine/constants.js';
import { CS, $ } from './state.js';
import { markDirtyAndScheduleAutoSave } from './history.js';
import { drawEditor, drawSeatPreview } from './renderer.js';

export const FX_IDS = ['zzz', 'dizzy', 'typingBubbles', 'notes', 'dust', 'board', 'scratch'];
const FX_LABELS = {
  zzz: '犯困 Zzz',
  dizzy: '头晕星星',
  typingBubbles: '打字气泡',
  notes: '音乐符号',
  dust: '落地灰尘',
  board: '提醒牌',
  scratch: '挠头',
};

const FX_FRAME_MIN_MS = 33; // ~30fps 预览节流，避免高频异步 drawEditor 重入
let _fxRaf = 0;
let _fxLastTickMs = 0;
let _fxFramePending = false;
let _fxDragging = false;
let _fxDragStart = null;

export function getSelectedFxId() {
  if (!CS.selectedFxId || !FX_DEFAULTS[CS.selectedFxId]) CS.selectedFxId = 'zzz';
  return CS.selectedFxId;
}

function getActiveAction() {
  return CS.curSpec && CS.curSpec.actionMap ? CS.curSpec.actionMap.get(CS.curActId) : null;
}

function ensureActionEffects(act) {
  if (!act.effects || typeof act.effects !== 'object') act.effects = {};
  return act.effects;
}

/**
 * 返回某特效在当前动作上的显式配置状态：
 * 'on'      = 当前动作已显式启用
 * 'off'     = 当前动作已显式关闭
 * 'default' = 当前动作未配置，继承默认
 */
export function getFxActionStatus(act, fxId) {
  if (act && act.effects && typeof act.effects === 'object' && Object.prototype.hasOwnProperty.call(act.effects, fxId)) {
    const entry = act.effects[fxId];
    if (entry && typeof entry === 'object' && entry.enabled === false) return 'off';
    return 'on';
  }
  return 'default';
}

export function actionHasEnabledFx(act) {
  if (!act || !act.effects || typeof act.effects !== 'object') return false;
  return FX_IDS.some(id => id !== 'scratch' && getFxActionStatus(act, id) === 'on');
}

/**
 * 纯函数：根据编辑器当前视图（CSS 像素坐标系）与角色画布规格，
 * 计算角色画布左上角与缩放因子 k（严格使用 rawK，与 ctx.setTransform(dpr, ...) 对齐）。
 */
export function getFxViewportTransform(editorView, editorCam, cv) {
  const cw = Math.max(1, (cv && cv.width) || 472);
  const ch = Math.max(1, (cv && cv.height) || 525);
  const anchorX = Number.isFinite(cv && cv.anchorX) ? Number(cv.anchorX) : cw * 0.5;
  const anchorY = Number.isFinite(cv && cv.anchorY) ? Number(cv.anchorY) : ch * 0.85;
  const rawK = (editorView && Number.isFinite(editorView.rawK))
    ? editorView.rawK
    : ((editorView && Number.isFinite(editorView.k))
      ? editorView.k / Math.max(0.5, (editorView && Number.isFinite(editorView.dpr)) ? editorView.dpr : 1)
      : 1);
  const fs = (editorView && Number.isFinite(editorView.fs) && editorView.fs > 0) ? editorView.fs : 1;
  // 角色画布缩放因子 = rawK / fs (= zoomVal)，与运行时 CW×CH 锚点空间严格 1:1 对齐
  const k = Math.max(0.01, rawK / fs);
  const vw = (editorCam && Number.isFinite(editorCam.vw)) ? editorCam.vw : cw;
  const vh = (editorCam && Number.isFinite(editorCam.vh)) ? editorCam.vh : ch;
  const panX = (editorCam && Number.isFinite(editorCam.panX)) ? editorCam.panX : 0;
  const panY = (editorCam && Number.isFinite(editorCam.panY)) ? editorCam.panY : 0;
  const ox = (editorView && Number.isFinite(editorView.ox)) ? editorView.ox : (vw * 0.5 + panX);
  const oy = (editorView && Number.isFinite(editorView.oy)) ? editorView.oy : (vh * 0.5 + panY);
  return {
    k,
    rawK,
    fs,
    cw,
    ch,
    anchorX,
    anchorY,
    ox,
    oy,
    left: ox - anchorX * k,
    top: oy - anchorY * k,
  };
}

export function fxNormToCanvasPt(nx, ny, editorView, editorCam, cv) {
  const t = getFxViewportTransform(editorView, editorCam, cv);
  return [t.left + nx * t.cw * t.k, t.top + ny * t.ch * t.k, t.k, t.cw, t.ch];
}

export function fxCanvasPtToNorm(px, py, editorView, editorCam, cv) {
  const t = getFxViewportTransform(editorView, editorCam, cv);
  const nx = clamp((px - t.left) / (t.cw * t.k), -5, 5);
  const ny = clamp((py - t.top) / (t.ch * t.k), -5, 5);
  return [Number(nx.toFixed(3)), Number(ny.toFixed(3))];
}

export function fxDustOffsetFromCanvasPt(px, py, editorView, editorCam, cv) {
  const t = getFxViewportTransform(editorView, editorCam, cv);
  const dx = Math.round(clamp((px - t.ox) / t.k, -2000, 2000));
  const dy = Math.round(clamp((py - t.oy) / t.k, -2000, 2000));
  return [dx, dy];
}

function starPath(ctx, cx, cy, s) {
  const a = 0.34 * s;
  ctx.beginPath();
  ctx.moveTo(cx, cy - s); ctx.lineTo(cx + a, cy);
  ctx.lineTo(cx, cy + s); ctx.lineTo(cx - a, cy);
  ctx.closePath(); ctx.fill();
  ctx.beginPath();
  ctx.moveTo(cx - s, cy); ctx.lineTo(cx, cy + a);
  ctx.lineTo(cx + s, cy); ctx.lineTo(cx, cy - a);
  ctx.closePath(); ctx.fill();
}

function drawFxHandle(ctx, x, y, label, active = true) {
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.strokeStyle = active ? '#38bdf8' : 'rgba(148,163,184,0.85)';
  ctx.fillStyle = active ? 'rgba(56,189,248,0.22)' : 'rgba(15,23,42,0.5)';
  ctx.lineWidth = active ? 2 : 1.5;
  ctx.beginPath();
  ctx.arc(x, y, active ? 9 : 6, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.font = `600 11px ${FONT_STACK}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#0f172a';
  ctx.fillText(label, x + 13, y + 1);
  ctx.fillStyle = active ? '#bae6fd' : '#cbd5e1';
  ctx.fillText(label, x + 12, y);
  ctx.restore();
}

/**
 * 纯渲染核心：供左侧 #editCanvas（带拖拽手柄）与右侧 #seatCanvas（无手柄纯净动画）共用。
 */
export function renderFxEffect(ctx, fxId, cfg, now, transform, showHandles = false, activeNoteIdx = 0) {
  const { k, cw, ch, ox, oy, left, top } = transform;
  const toPt = (nx, ny) => [left + nx * cw * k, top + ny * ch * k];

  ctx.save();
  if (fxId === 'zzz') {
    const [bx, by] = toPt(cfg.origin[0], cfg.origin[1]);
    const period = 2.6 / cfg.speed;
    const sk = k * 1.35 * cfg.scale;
    if (cfg.enabled) {
      for (let i = 0; i < 3; i++) {
        const p = ((now / period) + i / 3) % 1;
        const alpha = p < 0.15 ? p / 0.15 : (p > 0.7 ? (1 - p) / 0.3 : 1);
        const size = Math.max(8, Math.round((13 + 15 * p) * sk * cfg.fontScale));
        const x = bx + (12 + 22 * p + 6 * Math.sin(p * 6 + i)) * sk;
        const y = by - p * 34 * sk;
        ctx.globalAlpha = clamp(alpha * 0.92, 0, 1);
        ctx.font = `800 ${size}px ${FONT_STACK}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineWidth = Math.max(2, size * 0.18);
        ctx.strokeStyle = 'rgba(38,48,66,0.9)';
        ctx.strokeText('Z', x, y);
        ctx.fillStyle = 'rgb(190,225,255)';
        ctx.fillText('Z', x, y);
      }
    }
    if (showHandles) drawFxHandle(ctx, bx, by, FX_LABELS[fxId]);
  } else if (fxId === 'dizzy') {
    const [cx, cy] = toPt(cfg.origin[0], cfg.origin[1]);
    const orbit = Math.max(10, 44 * k * cfg.scale);
    const speed = 2.6 * cfg.speed;
    if (cfg.enabled) {
      for (let i = 0; i < 3; i++) {
        const a = now * speed + (i * Math.PI * 2) / 3;
        const x = cx + Math.cos(a) * orbit;
        const y = cy + Math.sin(a) * orbit * 0.30;
        ctx.globalAlpha = 0.85;
        ctx.fillStyle = 'rgb(255,214,88)';
        starPath(ctx, x, y, Math.max(4, (3.4 + 1.2 * Math.sin(a * 3)) * k * 1.35 * cfg.scale * cfg.fontScale));
      }
    }
    if (showHandles) drawFxHandle(ctx, cx, cy, FX_LABELS[fxId]);
  } else if (fxId === 'typingBubbles') {
    const [bx, by] = toPt(cfg.origin[0], cfg.origin[1]);
    const life = 1.15 / cfg.speed;
    const sample = ['A', 'S', 'D', 'K'];
    if (cfg.enabled) {
      sample.forEach((chGlyph, idx) => {
        const p = ((now / life) + idx * 0.25) % 1;
        const alpha = Math.min(1, p / 0.12) * (1 - Math.pow(p, 1.6));
        const size = Math.max(16, 46 * k * cfg.scale);
        const px = Math.max(9, Math.round(size * 0.60 * cfg.fontScale));
        const x = bx + (idx - 1.5) * 42 * k - size / 2;
        const y = by - 50 * k * p - size / 2;
        ctx.globalAlpha = clamp(alpha, 0, 1);
        ctx.fillStyle = 'rgba(252,253,255,0.94)';
        ctx.strokeStyle = 'rgba(64,78,104,1)';
        ctx.lineWidth = Math.max(1, size * 0.055);
        ctx.beginPath();
        ctx.roundRect(x, y, size, size, size * 0.34);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = 'rgba(38,52,78,1)';
        ctx.font = `600 ${px}px ${FONT_STACK}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(chGlyph, x + size / 2, y + size / 2 + 1);
      });
    }
    if (showHandles) drawFxHandle(ctx, bx, by, FX_LABELS[fxId]);
  } else if (fxId === 'notes') {
    const life = 2.1 / cfg.speed;
    const center = Array.isArray(cfg.origin) ? cfg.origin : notesGroupCentroid(cfg.spots);
    const [gx, gy] = toPt(center[0], center[1]);
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    cfg.spots.forEach((sp, i) => {
      const [nx, ny] = toPt(sp[0], sp[1]);
      if (nx < minX) minX = nx;
      if (nx > maxX) maxX = nx;
      if (ny < minY) minY = ny;
      if (ny > maxY) maxY = ny;
      if (cfg.enabled) {
        const p = ((now / life) + i / cfg.spots.length) % 1;
        const alpha = p < 0.15 ? p / 0.15 : 1 - (p - 0.15) / 0.85;
        const es = k * cfg.scale;
        const px = Math.max(12, 44 * es * cfg.fontScale * (1 + 0.15 * Math.sin(p * Math.PI * 3)));
        ctx.globalAlpha = clamp(alpha, 0, 1);
        ctx.font = `600 ${px}px ${FONT_STACK}`;
        ctx.fillStyle = NOTE_COLORS[i % NOTE_COLORS.length];
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(NOTE_GLYPHS[i % NOTE_GLYPHS.length], nx + Math.sin(p * Math.PI * 3.2) * 6 * es, ny - p * 46 * es);
      }
    });
    if (showHandles) {
      if (Number.isFinite(minX) && Number.isFinite(maxX)) {
        const pad = Math.max(14, 24 * k * cfg.scale);
        ctx.save();
        ctx.globalAlpha = 0.65;
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 1.4;
        ctx.setLineDash([5, 4]);
        ctx.strokeRect(minX - pad, minY - pad, (maxX - minX) + pad * 2, (maxY - minY) + pad * 2);
        ctx.restore();
      }
      drawFxHandle(ctx, gx, gy, FX_LABELS[fxId]);
    }
  } else if (fxId === 'dust') {
    const fx = ox + cfg.offset[0] * k;
    const fy = oy + cfg.offset[1] * k;
    const dur = 0.55 / cfg.speed;
    if (cfg.enabled) {
      const t = (now / dur) % 1;
      const fade = Math.pow(1 - t, 1.5);
      const dk = k * 1.5 * cfg.scale;
      ctx.fillStyle = 'rgb(206,209,215)';
      ctx.globalAlpha = fade * 0.92;
      for (let i = 0; i < 9; i++) {
        const side = i % 2 ? -1 : 1;
        const rad = (7 + 26 * t) * dk * (0.55 + 0.65 * (i / 9));
        const cx = fx + side * rad;
        const cy = fy + 7 * dk - 9 * t * dk - (i % 3) * 2.5 * dk;
        const rr = (4 + 5.5 * t) * dk;
        ctx.beginPath();
        ctx.ellipse(cx, cy, rr, rr, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    if (showHandles) drawFxHandle(ctx, fx, fy, FX_LABELS[fxId]);
  } else if (fxId === 'board') {
    const [bx, by] = toPt(cfg.origin[0], cfg.origin[1]);
    const yOff = (cfg.offsetY || 0) * k;
    const anchorY = by + yOff;
    if (cfg.enabled) {
      const px = Math.max(10, Math.round(24 * k * cfg.fontScale));
      const pad = Math.max(6, px * 0.65);
      const text = '提醒：喝水休息';
      ctx.font = `600 ${px}px ${FONT_STACK}`;
      const tw = ctx.measureText(text).width;
      const bw = Math.max(Math.max(48, 120 * k * cfg.widthScale), tw + pad * 2);
      const bh = Math.round(px * 1.5 + pad * 1.4);
      const x = bx - bw / 2;
      const y = anchorY - bh;
      ctx.globalAlpha = 0.98;
      ctx.fillStyle = 'rgba(253,254,255,0.98)';
      ctx.strokeStyle = 'rgba(70,84,110,1)';
      ctx.lineWidth = Math.max(1, px * 0.12);
      ctx.beginPath();
      ctx.roundRect(x, y, bw, bh, Math.max(6, px * 0.55));
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = 'rgb(38,48,66)';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, x + bw / 2, y + bh / 2);
    }
    if (showHandles) {
      const refPx = Math.max(10, Math.round(24 * k * cfg.fontScale));
      const refPad = Math.max(6, refPx * 0.65);
      ctx.font = `600 ${refPx}px ${FONT_STACK}`;
      const refW = Math.max(Math.max(48, 120 * k * cfg.widthScale), ctx.measureText('提醒：喝水休息').width + refPad * 2);
      const refH = Math.round(refPx * 1.5 + refPad * 1.4);
      ctx.save();
      ctx.globalAlpha = 0.55;
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 1.4;
      ctx.setLineDash([5, 4]);
      ctx.strokeRect(bx - refW / 2, anchorY - refH, refW, refH);
      ctx.restore();
      drawFxHandle(ctx, bx, anchorY, FX_LABELS[fxId]);
    }
  } else if (fxId === 'scratch' && showHandles) {
    ctx.globalAlpha = 0.9;
    ctx.font = `600 12px ${FONT_STACK}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#0f172a';
    ctx.fillText('挠头位置复用「微动」选区，本面板调间隔与持续时间', left + cw * k * 0.5 + 1, top + 15);
    ctx.fillStyle = '#bae6fd';
    ctx.fillText('挠头位置复用「微动」选区，本面板调间隔与持续时间', left + cw * k * 0.5, top + 14);
  }
  ctx.restore();
}

export function drawFxOverlay(ctx) {
  if (CS.editMode !== 'fx') return;
  const act = getActiveAction();
  const cv = CS.curSpec && CS.curSpec.canvas;
  if (!act || !cv) return;
  const fxId = getSelectedFxId();
  const cfg = resolveFxConfig(act.effects, fxId);
  const now = performance.now() / 1000;
  const vt = getFxViewportTransform(CS.editorView, CS.editorCam, cv);
  const dpr = (CS.editorView && Number.isFinite(CS.editorView.dpr)) ? CS.editorView.dpr : ((CS.editorCam && Number.isFinite(CS.editorCam.dpr)) ? CS.editorCam.dpr : 1);

  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  renderFxEffect(ctx, fxId, cfg, now, vt, true, 0);
  ctx.restore();
}

/**
 * 右侧 #seatCanvas 模拟任务栏预览专用：纯净渲染当前动作所有已启用特效（无拖拽句柄）。
 */
export function drawSeatFxOverlay(ctx, act, cv, geom, now) {
  if (!act || !cv || !geom) return;
  const t = {
    k: geom.scale,
    cw: Math.max(1, cv.width || 472),
    ch: Math.max(1, cv.height || 525),
    ox: geom.ax,
    oy: geom.ay,
    left: geom.ox,
    top: geom.oy,
  };
  for (const fxId of FX_IDS) {
    if (fxId === 'scratch') continue;
    if (getFxActionStatus(act, fxId) !== 'on') continue;
    const cfg = resolveFxConfig(act.effects, fxId);
    if (cfg.enabled === false) continue;
    renderFxEffect(ctx, fxId, cfg, now, t, false, 0);
  }
}

export function syncFxPanel() {
  const panel = $('fxPanel');
  if (!panel) return;
  const visible = CS.editMode === 'fx';
  panel.hidden = !visible;
  if (!visible) return;
  const fxId = getSelectedFxId();
  const act = getActiveAction();
  const status = getFxActionStatus(act, fxId);
  const cfg = resolveFxConfig(act && act.effects, fxId);

  const pillsWrap = $('fxPills');
  if (pillsWrap) {
    pillsWrap.innerHTML = FX_IDS.map(id => {
      const st = getFxActionStatus(act, id);
      const cls = ['fx-pill', st === 'on' ? 'is-on' : (st === 'off' ? 'is-off' : 'is-default')];
      if (id === fxId) cls.push('is-selected');
      const tip = st === 'on' ? '当前动作已启用' : (st === 'off' ? '当前动作已显式关闭' : '未配置（继承默认）');
      return `<button type="button" class="${cls.join(' ')}" data-fx-id="${id}" title="${FX_LABELS[id]}：${tip}"><span class="fx-dot"></span><span>${FX_LABELS[id]}</span></button>`;
    }).join('');
    pillsWrap.querySelectorAll('[data-fx-id]').forEach(btn => {
      btn.addEventListener('click', () => {
        CS.selectedFxId = btn.dataset.fxId;
        syncFxPanel();
        drawEditor();
        if (CS.previewTab === 'seat') drawSeatPreview();
      });
    });
  }

  const badge = $('fxStateBadge');
  if (badge) {
    badge.textContent = status === 'on' ? '已启用' : (status === 'off' ? '已关闭' : '默认未配置');
  }

  const toggleBtn = $('btnFxToggle');
  if (toggleBtn) {
    toggleBtn.classList.toggle('is-on', status === 'on');
    toggleBtn.classList.toggle('is-off', status === 'off');
    toggleBtn.classList.toggle('is-default', status === 'default');
    toggleBtn.textContent = status === 'off' ? '已关闭（点击启用）' : (status === 'on' ? '已启用（点击关闭）' : '启用此特效');
  }

  const addBtn = $('btnFxAdd');
  if (addBtn) addBtn.style.display = 'none';

  const resetBtn = $('btnFxReset');
  if (resetBtn) resetBtn.disabled = status === 'default';

  const isBoard = fxId === 'board';
  const isScratch = fxId === 'scratch';
  if ($('fxCommonParams')) $('fxCommonParams').style.display = (isBoard || isScratch) ? 'none' : 'grid';
  if ($('fxBoardParams')) $('fxBoardParams').style.display = isBoard ? 'grid' : 'none';
  if ($('fxScratchParams')) $('fxScratchParams').style.display = isScratch ? 'flex' : 'none';

  if (isBoard) {
    if ($('fxBoardWidthScale')) $('fxBoardWidthScale').value = String(Number((cfg.widthScale || 1).toFixed(2)));
    if ($('fxBoardOffsetY')) $('fxBoardOffsetY').value = String(Math.round(cfg.offsetY || 0));
    if ($('fxBoardFontScale')) $('fxBoardFontScale').value = String(Number((cfg.fontScale || 1).toFixed(2)));
  } else if (isScratch) {
    if ($('fxScratchGapMin')) $('fxScratchGapMin').value = String(Number((cfg.gapMin ?? 1.8).toFixed(2)));
    if ($('fxScratchGapMax')) $('fxScratchGapMax').value = String(Number((cfg.gapMax ?? 3.2).toFixed(2)));
    if ($('fxScratchDur')) $('fxScratchDur').value = String(Number((cfg.dur ?? 1.0).toFixed(2)));
  } else {
    if ($('fxScale')) $('fxScale').value = String(Number(cfg.scale.toFixed(2)));
    if ($('fxSpeed')) $('fxSpeed').value = String(Number(cfg.speed.toFixed(2)));
    const fontWrap = $('fxFontScaleWrap');
    if (fontWrap) fontWrap.style.display = fxId === 'dust' ? 'none' : 'flex';
    if ($('fxFontScale') && fxId !== 'dust') {
      $('fxFontScale').value = String(Number((cfg.fontScale || 1).toFixed(2)));
    }
  }
}

export function startFxPreviewLoop() {
  if (_fxRaf) return;
  _fxLastTickMs = 0;
  const tick = ts => {
    if (CS.editMode !== 'fx' || (typeof document !== 'undefined' && document.hidden)) {
      _fxRaf = 0;
      _fxFramePending = false;
      return;
    }
    if (!_fxFramePending && (ts - _fxLastTickMs >= FX_FRAME_MIN_MS)) {
      _fxLastTickMs = ts;
      _fxFramePending = true;
      const tasks = [Promise.resolve(drawEditor())];
      if (CS.previewTab === 'seat') tasks.push(Promise.resolve(drawSeatPreview()));
      Promise.all(tasks).finally(() => {
        _fxFramePending = false;
      });
    }
    _fxRaf = requestAnimationFrame(tick);
  };
  _fxRaf = requestAnimationFrame(tick);
}

export function stopFxPreviewLoop() {
  if (_fxRaf) {
    cancelAnimationFrame(_fxRaf);
    _fxRaf = 0;
  }
  _fxFramePending = false;
  _fxDragging = false;
}

export function isFxDragging() {
  return _fxDragging;
}

export function endFxDrag() {
  _fxDragging = false;
  _fxDragStart = null;
}

function buildEffectEntry(fxId, cur, enabled) {
  if (fxId === 'scratch') {
    const gapMin = clamp(Number.isFinite(Number(cur.gapMin)) ? Number(cur.gapMin) : 1.8, 0.2, 60.0);
    const gapMax = Math.max(gapMin, clamp(Number.isFinite(Number(cur.gapMax)) ? Number(cur.gapMax) : 3.2, 0.2, 120.0));
    const dur = clamp(Number.isFinite(Number(cur.dur)) ? Number(cur.dur) : 1.0, 0.1, 10.0);
    return { enabled, gapMin, gapMax, dur };
  }
  if (fxId === 'board') {
    return {
      enabled,
      origin: cur.origin,
      widthScale: clamp(Number.isFinite(Number(cur.widthScale)) ? Number(cur.widthScale) : 1.0, 0.2, 5.0),
      offsetY: clamp(Number.isFinite(Number(cur.offsetY)) ? Number(cur.offsetY) : 0, -2000, 2000),
      fontScale: clamp(Number.isFinite(Number(cur.fontScale)) ? Number(cur.fontScale) : 1.0, 0.2, 6.0),
    };
  }
  const next = {
    enabled,
    scale: clamp(Number.isFinite(Number(cur.scale)) ? Number(cur.scale) : 1.0, 0.1, 10.0),
    speed: clamp(Number.isFinite(Number(cur.speed)) ? Number(cur.speed) : 1.0, 0.1, 8.0),
  };
  if (fxId === 'dust') {
    next.offset = cur.offset;
  } else if (fxId === 'notes') {
    next.origin = cur.origin || notesGroupCentroid(cur.spots);
    next.fontScale = clamp(Number.isFinite(Number(cur.fontScale)) ? Number(cur.fontScale) : 1.0, 0.2, 6.0);
  } else {
    next.origin = cur.origin;
    next.fontScale = clamp(Number.isFinite(Number(cur.fontScale)) ? Number(cur.fontScale) : 1.0, 0.2, 6.0);
  }
  return next;
}

function parseNumOr(val, fallback) {
  const n = parseFloat(val);
  return Number.isFinite(n) ? n : fallback;
}

export function handleFxPointerDown(px, py, ev = null) {
  if (CS.editMode !== 'fx') return false;
  const act = getActiveAction();
  const cv = CS.curSpec && CS.curSpec.canvas;
  if (!act || !cv) return false;
  const fxId = getSelectedFxId();
  if (fxId === 'scratch') return false;
  _fxDragging = true;
  _fxDragStart = { px, py };
  handleFxPointerMove(px, py, ev);
  return true;
}

export function handleFxPointerMove(px, py, ev = null) {
  if (!_fxDragging || CS.editMode !== 'fx') return false;
  const act = getActiveAction();
  const cv = CS.curSpec && CS.curSpec.canvas;
  if (!act || !cv) return false;
  const fxId = getSelectedFxId();
  const effects = ensureActionEffects(act);
  const cur = resolveFxConfig(effects, fxId);

  if (fxId === 'scratch') return false;
  let tx = px, ty = py;
  if (ev && ev.shiftKey && _fxDragStart) {
    if (Math.abs(px - _fxDragStart.px) >= Math.abs(py - _fxDragStart.py)) ty = _fxDragStart.py;
    else tx = _fxDragStart.px;
  }
  if (fxId === 'board') {
    const [nx, ny] = fxCanvasPtToNorm(tx, ty, CS.editorView, CS.editorCam, cv);
    effects.board = { enabled: cur.enabled, origin: [nx, ny], widthScale: cur.widthScale, offsetY: cur.offsetY, fontScale: cur.fontScale };
  } else if (fxId === 'dust') {
    const [dx, dy] = fxDustOffsetFromCanvasPt(tx, ty, CS.editorView, CS.editorCam, cv);
    effects.dust = { enabled: cur.enabled, offset: [dx, dy], scale: cur.scale, speed: cur.speed };
  } else if (fxId === 'notes') {
    const [nx, ny] = fxCanvasPtToNorm(tx, ty, CS.editorView, CS.editorCam, cv);
    effects.notes = {
      enabled: cur.enabled,
      origin: [nx, ny],
      scale: cur.scale,
      speed: cur.speed,
      fontScale: cur.fontScale,
    };
  } else {
    const [nx, ny] = fxCanvasPtToNorm(tx, ty, CS.editorView, CS.editorCam, cv);
    effects[fxId] = {
      enabled: cur.enabled,
      origin: [nx, ny],
      scale: cur.scale,
      speed: cur.speed,
      fontScale: cur.fontScale,
    };
  }
  // 拖拽过程中仅同步状态徽章（不重建胶囊 DOM），避免高频抖动
  const badge = $('fxStateBadge');
  if (badge) badge.textContent = getFxActionStatus(act, fxId) === 'off' ? '已关闭' : '已启用';
  markDirtyAndScheduleAutoSave({ historyKey: `fx_drag_${fxId}` });
  drawEditor();
  if (CS.previewTab === 'seat') drawSeatPreview();
  return true;
}

export function bindFxPanelControls() {
  const commitFx = (fxId, enabledOverride = null, historyKey = `fx_param_${fxId}`, syncInputs = true) => {
    const act = getActiveAction();
    if (!act) return;
    const effects = ensureActionEffects(act);
    const cur = resolveFxConfig(effects, fxId);
    const nextEnabled = enabledOverride !== null ? enabledOverride : (getFxActionStatus(act, fxId) !== 'off');
    const merged = fxId === 'board'
      ? {
          ...cur,
          widthScale: clamp(parseNumOr($('fxBoardWidthScale')?.value, cur.widthScale || 1), 0.2, 5.0),
          offsetY: clamp(parseNumOr($('fxBoardOffsetY')?.value, cur.offsetY || 0), -2000, 2000),
          fontScale: clamp(parseNumOr($('fxBoardFontScale')?.value, cur.fontScale || 1), 0.2, 6.0),
        }
      : fxId === 'scratch'
        ? {
            ...cur,
            gapMin: clamp(parseNumOr($('fxScratchGapMin')?.value, cur.gapMin ?? 1.8), 0.2, 60.0),
            gapMax: clamp(parseNumOr($('fxScratchGapMax')?.value, cur.gapMax ?? 3.2), 0.2, 120.0),
            dur: clamp(parseNumOr($('fxScratchDur')?.value, cur.dur ?? 1.0), 0.1, 10.0),
          }
        : {
            ...cur,
            scale: clamp(parseNumOr($('fxScale')?.value, cur.scale || 1), 0.1, 10.0),
            speed: clamp(parseNumOr($('fxSpeed')?.value, cur.speed || 1), 0.1, 8.0),
            fontScale: clamp(parseNumOr($('fxFontScale')?.value, cur.fontScale || 1), 0.2, 6.0),
          };
    effects[fxId] = buildEffectEntry(fxId, merged, nextEnabled);
    if (syncInputs) syncFxPanel();
    markDirtyAndScheduleAutoSave({ historyKey });
    drawEditor();
    if (CS.previewTab === 'seat') drawSeatPreview();
  };

  if ($('btnFxClose')) {
    $('btnFxClose').onclick = () => {
      const anchorBtn = $('modeAnchor');
      if (anchorBtn) anchorBtn.click();
    };
  }

  if ($('btnFxAdd')) {
    $('btnFxAdd').onclick = () => {
      const fxId = getSelectedFxId();
      commitFx(fxId, true, `fx_add_${fxId}`);
    };
  }

  if ($('btnFxToggle')) {
    $('btnFxToggle').onclick = () => {
      const act = getActiveAction();
      if (!act) return;
      const fxId = getSelectedFxId();
      const st = getFxActionStatus(act, fxId);
      const nextEnabled = st === 'on' ? false : true;
      commitFx(fxId, nextEnabled, `fx_toggle_${fxId}`);
    };
  }

  if ($('btnFxJumpMicro')) {
    $('btnFxJumpMicro').onclick = () => {
      const microBtn = $('modeMicro');
      if (microBtn) microBtn.click();
    };
  }

  for (const id of ['fxScale', 'fxSpeed', 'fxFontScale', 'fxBoardWidthScale', 'fxBoardOffsetY', 'fxBoardFontScale', 'fxScratchGapMin', 'fxScratchGapMax', 'fxScratchDur']) {
    const el = $(id);
    if (!el) continue;
    el.addEventListener('input', () => {
      if (el.value.trim() === '' || !Number.isFinite(parseFloat(el.value))) return;
      commitFx(getSelectedFxId(), null, `fx_param_${getSelectedFxId()}`, false);
    });
    el.addEventListener('change', () => commitFx(getSelectedFxId(), null, `fx_param_${getSelectedFxId()}`, true));
    el.addEventListener('blur', () => commitFx(getSelectedFxId(), null, `fx_param_${getSelectedFxId()}`, true));
    el.addEventListener('keydown', ev => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        commitFx(getSelectedFxId(), null, `fx_param_${getSelectedFxId()}`, true);
        el.blur();
      }
    });
  }

  if ($('btnFxReset')) {
    $('btnFxReset').onclick = () => {
      const act = getActiveAction();
      if (!act) return;
      const fxId = getSelectedFxId();
      if (act.effects && typeof act.effects === 'object') {
        delete act.effects[fxId];
        if (!Object.keys(act.effects).length) delete act.effects;
      }
      syncFxPanel();
      markDirtyAndScheduleAutoSave({ historyKey: `fx_reset_${fxId}` });
      drawEditor();
      if (CS.previewTab === 'seat') drawSeatPreview();
    };
  }
}
