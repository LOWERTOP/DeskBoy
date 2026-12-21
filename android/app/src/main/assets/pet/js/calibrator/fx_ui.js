// 角色助手：内置纯叠加层特效（zzz / dizzy / typingBubbles / notes / dust）预览与拖拽编辑
import { clamp } from '../shared/math.js';
import { FX_DEFAULTS, resolveFxConfig } from '../shared/frame_layout.js';
import { FONT_STACK, NOTE_COLORS, NOTE_GLYPHS } from '../engine/constants.js';
import { CS, $ } from './state.js';
import { markDirtyAndScheduleAutoSave } from './history.js';
import { drawEditor } from './renderer.js';

export const FX_IDS = ['zzz', 'dizzy', 'typingBubbles', 'notes', 'dust'];
const FX_LABELS = {
  zzz: '犯困 Zzz',
  dizzy: '头晕星星',
  typingBubbles: '打字气泡',
  notes: '音乐符号',
  dust: '落地灰尘',
};

const FX_FRAME_MIN_MS = 33; // ~30fps 预览节流，避免高频异步 drawEditor 重入
let _fxRaf = 0;
let _fxLastTickMs = 0;
let _fxFramePending = false;
let _fxActiveNoteIdx = 0;
let _fxDragging = false;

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
 * 纯函数：根据编辑器当前视图（CSS 像素坐标系）与角色画布规格，
 * 计算角色画布左上角与缩放因子 k。
 * 与 renderer.js computeEditorView / ctx.setTransform(dpr, ...) 完全对齐。
 */
export function getFxViewportTransform(editorView, editorCam, cv) {
  const cw = Math.max(1, (cv && cv.width) || 472);
  const ch = Math.max(1, (cv && cv.height) || 525);
  const anchorX = Number.isFinite(cv && cv.anchorX) ? Number(cv.anchorX) : cw * 0.5;
  const anchorY = Number.isFinite(cv && cv.anchorY) ? Number(cv.anchorY) : ch * 0.85;
  const k = Math.max(0.05, (editorView && Number.isFinite(editorView.rawK)) ? editorView.rawK : ((editorView && Number.isFinite(editorView.k)) ? editorView.k : 1));
  const vw = (editorCam && Number.isFinite(editorCam.vw)) ? editorCam.vw : cw;
  const vh = (editorCam && Number.isFinite(editorCam.vh)) ? editorCam.vh : ch;
  const panX = (editorCam && Number.isFinite(editorCam.panX)) ? editorCam.panX : 0;
  const panY = (editorCam && Number.isFinite(editorCam.panY)) ? editorCam.panY : 0;
  const ox = (editorView && Number.isFinite(editorView.ox)) ? editorView.ox : (vw * 0.5 + panX);
  const oy = (editorView && Number.isFinite(editorView.oy)) ? editorView.oy : (vh * 0.5 + panY);
  return {
    k,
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

/**
 * 纯函数：角色画布归一化坐标 (nx, ny) -> 编辑器 CSS 像素坐标 [px, py, k]
 */
export function fxNormToCanvasPt(nx, ny, editorView, editorCam, cv) {
  const t = getFxViewportTransform(editorView, editorCam, cv);
  return [t.left + nx * t.cw * t.k, t.top + ny * t.ch * t.k, t.k, t.cw, t.ch];
}

/**
 * 纯函数：编辑器 CSS 像素坐标 (px, py) -> 角色画布归一化坐标 [nx, ny]
 */
export function fxCanvasPtToNorm(px, py, editorView, editorCam, cv) {
  const t = getFxViewportTransform(editorView, editorCam, cv);
  const nx = clamp((px - t.left) / (t.cw * t.k), 0, 1);
  const ny = clamp((py - t.top) / (t.ch * t.k), 0, 1);
  return [Number(nx.toFixed(3)), Number(ny.toFixed(3))];
}

/**
 * 纯函数：dust（落地灰尘）以编辑器锚点原点 (v.ox, v.oy) 为基准计算偏移 offset=[dx, dy]
 */
export function fxDustOffsetFromCanvasPt(px, py, editorView, editorCam, cv) {
  const t = getFxViewportTransform(editorView, editorCam, cv);
  const dx = Math.round(clamp((px - t.ox) / t.k, -400, 400));
  const dy = Math.round(clamp((py - t.oy) / t.k, -400, 400));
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

export function syncFxPanel() {
  const panel = $('fxPanel');
  if (!panel) return;
  const visible = CS.editMode === 'fx';
  panel.style.display = visible ? 'flex' : 'none';
  if (!visible) return;
  const fxId = getSelectedFxId();
  const act = getActiveAction();
  const cfg = resolveFxConfig(act && act.effects, fxId);
  if ($('fxSelect')) $('fxSelect').value = fxId;
  if ($('fxEnabled')) $('fxEnabled').checked = cfg.enabled !== false;
  if ($('fxScale')) $('fxScale').value = String(Number(cfg.scale.toFixed(2)));
  if ($('fxSpeed')) $('fxSpeed').value = String(Number(cfg.speed.toFixed(2)));
  const fontWrap = $('fxFontScaleWrap');
  if (fontWrap) fontWrap.style.display = fxId === 'dust' ? 'none' : 'inline-flex';
  if ($('fxFontScale') && fxId !== 'dust') {
    $('fxFontScale').value = String(Number((cfg.fontScale || 1).toFixed(2)));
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
      Promise.resolve(drawEditor()).finally(() => {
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
}

export function handleFxPointerDown(px, py) {
  if (CS.editMode !== 'fx') return false;
  const act = getActiveAction();
  const cv = CS.curSpec && CS.curSpec.canvas;
  if (!act || !cv) return false;
  const fxId = getSelectedFxId();
  const cfg = resolveFxConfig(act.effects, fxId);
  if (fxId === 'notes') {
    let bestIdx = 0;
    let bestDist = Infinity;
    cfg.spots.forEach((sp, i) => {
      const [sx, sy] = fxNormToCanvasPt(sp[0], sp[1], CS.editorView, CS.editorCam, cv);
      const d = Math.hypot(px - sx, py - sy);
      if (d < bestDist) { bestDist = d; bestIdx = i; }
    });
    _fxActiveNoteIdx = bestIdx;
  }
  _fxDragging = true;
  handleFxPointerMove(px, py);
  return true;
}

export function handleFxPointerMove(px, py) {
  if (!_fxDragging || CS.editMode !== 'fx') return false;
  const act = getActiveAction();
  const cv = CS.curSpec && CS.curSpec.canvas;
  if (!act || !cv) return false;
  const fxId = getSelectedFxId();
  const effects = ensureActionEffects(act);
  const cur = resolveFxConfig(effects, fxId);

  if (fxId === 'dust') {
    const [dx, dy] = fxDustOffsetFromCanvasPt(px, py, CS.editorView, CS.editorCam, cv);
    effects.dust = { enabled: cur.enabled, offset: [dx, dy], scale: cur.scale, speed: cur.speed };
  } else if (fxId === 'notes') {
    const [nx, ny] = fxCanvasPtToNorm(px, py, CS.editorView, CS.editorCam, cv);
    const nextSpots = cur.spots.map(p => [p[0], p[1]]);
    const idx = Math.max(0, Math.min(nextSpots.length - 1, _fxActiveNoteIdx));
    nextSpots[idx] = [nx, ny];
    effects.notes = {
      enabled: cur.enabled,
      spots: nextSpots,
      scale: cur.scale,
      speed: cur.speed,
      fontScale: cur.fontScale,
    };
  } else {
    const [nx, ny] = fxCanvasPtToNorm(px, py, CS.editorView, CS.editorCam, cv);
    effects[fxId] = {
      enabled: cur.enabled,
      origin: [nx, ny],
      scale: cur.scale,
      speed: cur.speed,
      fontScale: cur.fontScale,
    };
  }
  markDirtyAndScheduleAutoSave({ historyKey: `fx_drag_${fxId}` });
  drawEditor();
  return true;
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
  if (fxId === 'zzz') {
    const [bx, by, k] = fxNormToCanvasPt(cfg.origin[0], cfg.origin[1], CS.editorView, CS.editorCam, cv);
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
    drawFxHandle(ctx, bx, by, FX_LABELS[fxId]);
  } else if (fxId === 'dizzy') {
    const [cx, cy, k] = fxNormToCanvasPt(cfg.origin[0], cfg.origin[1], CS.editorView, CS.editorCam, cv);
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
    drawFxHandle(ctx, cx, cy, FX_LABELS[fxId]);
  } else if (fxId === 'typingBubbles') {
    const [bx, by, k] = fxNormToCanvasPt(cfg.origin[0], cfg.origin[1], CS.editorView, CS.editorCam, cv);
    const life = 1.15 / cfg.speed;
    const sample = ['A', 'S', 'D', 'K'];
    if (cfg.enabled) {
      sample.forEach((ch, idx) => {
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
        ctx.fillText(ch, x + size / 2, y + size / 2 + 1);
      });
    }
    drawFxHandle(ctx, bx, by, FX_LABELS[fxId]);
  } else if (fxId === 'notes') {
    const life = 2.1 / cfg.speed;
    cfg.spots.forEach((sp, i) => {
      const [nx, ny, k] = fxNormToCanvasPt(sp[0], sp[1], CS.editorView, CS.editorCam, cv);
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
      drawFxHandle(ctx, nx, ny, i === _fxActiveNoteIdx ? `音符#${i + 1}` : `#${i + 1}`, i === _fxActiveNoteIdx);
    });
  } else if (fxId === 'dust') {
    // 以编辑器锚点原点 (vt.ox, vt.oy) 为基准叠加偏移，严格对齐运行时 feetPoint()
    const k = vt.k;
    const fx = vt.ox + cfg.offset[0] * k;
    const fy = vt.oy + cfg.offset[1] * k;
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
    drawFxHandle(ctx, fx, fy, FX_LABELS[fxId]);
  }
  ctx.restore();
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

export function bindFxPanelControls() {
  if ($('fxSelect')) {
    $('fxSelect').onchange = () => {
      CS.selectedFxId = $('fxSelect').value;
      _fxActiveNoteIdx = 0;
      syncFxPanel();
      drawEditor();
    };
  }
  const applyField = () => {
    const act = getActiveAction();
    if (!act) return;
    const fxId = getSelectedFxId();
    const effects = ensureActionEffects(act);
    const cur = resolveFxConfig(effects, fxId);
    const next = {
      enabled: $('fxEnabled') ? $('fxEnabled').checked : true,
      scale: clamp(parseFloat($('fxScale')?.value) || 1, 0.2, 4.0),
      speed: clamp(parseFloat($('fxSpeed')?.value) || 1, 0.2, 4.0),
    };
    if (fxId === 'dust') {
      next.offset = cur.offset;
    } else if (fxId === 'notes') {
      next.spots = cur.spots;
      next.fontScale = clamp(parseFloat($('fxFontScale')?.value) || 1, 0.4, 3.0);
    } else {
      next.origin = cur.origin;
      next.fontScale = clamp(parseFloat($('fxFontScale')?.value) || 1, 0.4, 3.0);
    }
    effects[fxId] = next;
    markDirtyAndScheduleAutoSave({ historyKey: `fx_param_${fxId}` });
    drawEditor();
  };
  for (const id of ['fxEnabled', 'fxScale', 'fxSpeed', 'fxFontScale']) {
    const el = $(id);
    if (!el) continue;
    el.addEventListener('change', applyField);
    el.addEventListener('input', applyField);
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
    };
  }
}
