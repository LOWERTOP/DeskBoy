// 角色助手：OBB 旋转框几何计算、命中测试与微动/眼眶覆盖层绘制
import { EYE_FIXED, EYE_FIXED_BY_SKIN, MICRO_MOTION, MICRO_MOTION_BY_SKIN } from '../config.js';
import { normDeg } from '../shared/math.js';
import { ALL_MICRO_MODES, MICRO_DEFORM_MODES, MICRO_MODE_LABELS, defaultFxTrigger, drawMicroFxRegion, isFxTrigger, isMicroFxMode, isMicroOverlayFxMode, isMicroScratchMode, isMicroTriggeredFxMode, resolveFxTrigger, withDefaultTearsRegion, isDefaultTearsCompatCfg, withDefaultBoardRegion } from '../shared/micro_fx.js';
import { MAX_EYE_GROUPS, eyeBoxGroup, resolveBlinkGroupTiming } from '../eyes.js';
import { CS, clamp, isBuiltinDazhuang, isFirstVariant, isLegacySharedEdit, legacySharedApplies, variantOverride , $ } from './state.js';
import { markDirtyAndScheduleAutoSave, updateExportBox } from './history.js';
import { canvasToImgPt, drawEditor, drawPreviews, editorK, imgToCanvasPt } from './renderer.js';


export function currentFrameKey(act, frameIdx = CS.curFrameIdx) {
  if (!act) return null;
  const fk = act.blink && Array.isArray(act.blink.frameKeys) ? act.blink.frameKeys[frameIdx] : null;
  if (fk) return fk;
  const mm = act.effects && act.effects.microMotion;
  if (mm && Array.isArray(mm.frameKeys) && mm.frameKeys[frameIdx]) return mm.frameKeys[frameIdx];
  return act.id;
}

export function effectiveBlinkCfg(act) {
  const ov = variantOverride(act);
  if (ov && ov.blink && typeof ov.blink === 'object') {
    return { ...(act.blink || {}), ...ov.blink };
  }
  if (isBuiltinDazhuang() && act && isLegacySharedEdit(act) && !isFirstVariant()) {
    // 旧版共享眨眼设定归首个变体,其余变体用默认时序+各自眼框表
    const b = act.blink || {};
    return { mode: b.mode === 'frame' ? 'frame' : 'auto', frameKeys: b.frameKeys, closedFile: b.closedFile };
  }
  return act.blink || {};
}

export function effectiveEyeFixedList(act, frameIdx = CS.curFrameIdx) {
  if (!act || !act.blink) return null;
  const ov = variantOverride(act);
  const ovBlink = ov && ov.blink && typeof ov.blink === 'object' ? ov.blink : null;
  if (ovBlink && ovBlink.mode === 'off') return null;
  if (ovBlink) {
    if (Array.isArray(ovBlink.eyeFixedList) && ovBlink.eyeFixedList[frameIdx]) {
      return ovBlink.eyeFixedList[frameIdx];
    }
    if (Array.isArray(ovBlink.eyeFixed)) return ovBlink.eyeFixed;
  }
  const fk = currentFrameKey(act, frameIdx);
  const table = (isBuiltinDazhuang() && fk && EYE_FIXED_BY_SKIN[fk])
    ? EYE_FIXED_BY_SKIN[fk][CS.curVariant] : null;
  if (!legacySharedApplies(act)) return table || (fk ? EYE_FIXED[fk] : null) || null;
  if (table && !isLegacySharedEdit(act)) return table;
  if (act.blink.mode === 'off') return null;
  if (Array.isArray(act.blink.eyeFixedList) && act.blink.eyeFixedList[frameIdx]) {
    return act.blink.eyeFixedList[frameIdx];
  }
  return Array.isArray(act.blink.eyeFixed) ? act.blink.eyeFixed : null;
}

export function effectiveMicroMotionCfg(act, frameIdx = CS.curFrameIdx) {
  const ov = variantOverride(act);
  const ovMicro = ov && ov.microMotion && typeof ov.microMotion === 'object' ? ov.microMotion : null;
  if (ovMicro) {
    if (Array.isArray(ovMicro.list) && ovMicro.list[frameIdx]) return ovMicro.list[frameIdx];
    return ovMicro;
  }
  const mm = act && act.effects && act.effects.microMotion;
  if (mm && Array.isArray(mm.regions) && mm.regions.length) {
    return mm;
  }
  if (isBuiltinDazhuang()) {
    const fk = currentFrameKey(act, frameIdx);
    const table = (fk && MICRO_MOTION_BY_SKIN[fk]) ? MICRO_MOTION_BY_SKIN[fk][CS.curVariant] : null;
    if (!legacySharedApplies(act)) return table || (fk ? MICRO_MOTION[fk] : null) || null;
    if (table && !isLegacySharedEdit(act)) return table;
  }
  if (!mm) return null;
  if (Array.isArray(mm.list) && mm.list[frameIdx]) return mm.list[frameIdx];
  return mm;
}

// 虚拟默认泪珠只属于勾选「连戳哭泣」(bindings.cry) 的动作；其余动作不出现、
// 已实化未编辑的默认泪珠在读入时剔除，下次保存/导出不再进包（见 micro_fx）。
export function isCryBoundAction(actId = CS.curActId) {
  return !!(actId && CS.curSpec && CS.curSpec.bindings && CS.curSpec.bindings.cry === actId);
}
export function isRemindBoardBoundAction(actId = CS.curActId) {
  return !!(actId && CS.curSpec && CS.curSpec.bindings && CS.curSpec.bindings.remindBoard === actId);
}
export function microRegionsOf(cfg, actId = CS.curActId) {
  const cryBound = isCryBoundAction(actId);
  // 非 cry 动作 regions 已空但顶层 compat 字段残留默认泪珠时不按单框复活
  if (!cryBound && cfg && Array.isArray(cfg.regions) && !cfg.regions.length
    && isDefaultTearsCompatCfg(cfg)) return [];
  const regs = withDefaultTearsRegion(microRegionsOfRaw(cfg), cryBound);
  // 提醒举牌绑定动作无 board 选区时补虚拟提醒牌，助手预览常显例牌可调位置
  return withDefaultBoardRegion(regs, isRemindBoardBoundAction(actId),
    !!(cfg && typeof cfg === 'object' && cfg.noDefaultBoard === true));
}
function microRegionsOfRaw(cfg) {
  if (!cfg || typeof cfg !== 'object') return [];
  const clampAmp = v => Math.min(200, Math.max(0.5, Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : 6));
  const clampPeriod = v => Math.min(30, Math.max(0.3, Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : 3));
  const finiteBox = b => Array.isArray(b) && b.length >= 4 && b.slice(0, 4).every(v => Number.isFinite(Number(v)));
  if (Array.isArray(cfg.regions) && cfg.regions.length) {
    return cfg.regions.filter(r => r && finiteBox(r.box)).slice(0, 16)
      .map(r => {
        const mode = r.mode || cfg.mode || 'sway';
        const out = { enabled: r.enabled !== false, mode,
          amp: clampAmp(Number.isFinite(r.amp) ? r.amp : cfg.amp),
          period: clampPeriod(Number.isFinite(r.period) ? r.period : cfg.period),
          angle: Number.isFinite(Number(r.angle)) ? Number(r.angle) : 0, box: r.box.slice() };
        if (isMicroFxMode(mode) && typeof r.alwaysOn === 'boolean') out.alwaysOn = r.alwaysOn;
        // 已知触发原样保留；未知触发值（新版/手改包）不清掉，往返保存不丢（stash16）
        if (isMicroFxMode(mode) && typeof r.trigger === 'string' && r.trigger) out.trigger = r.trigger;
        if (r.defaultFx === true) out.defaultFx = true; // 默认泪珠实化标记须往返保留，才能区分未编辑默认与用户真配置
        return out;
      });
  }
  if (finiteBox(cfg.box)) {
    return [{ enabled: cfg.enabled !== false, mode: cfg.mode || 'sway',
      amp: clampAmp(cfg.amp), period: clampPeriod(cfg.period),
      angle: Number.isFinite(Number(cfg.angle)) ? Number(cfg.angle) : 0, box: cfg.box.slice() }];
  }
  return [];
}
export function syncMicroCompat(slot, actId = CS.curActId) {
  const regs = microRegionsOf(slot, actId);
  if (regs.length) {
    slot.regions = regs;
    slot.box = regs[0].box.slice(); slot.angle = regs[0].angle;
    slot.mode = regs[0].mode; slot.amp = regs[0].amp; slot.period = regs[0].period;
  }
  return slot;
}
export function isMicroPerFrameMode(act) {
  if (!act || !Array.isArray(act.frames) || act.frames.length <= 1) return false;
  const ov = variantOverride(act);
  const ovMicro = ov && ov.microMotion && typeof ov.microMotion === 'object' ? ov.microMotion : null;
  if (ovMicro && Array.isArray(ovMicro.list)) return true;
  const shared = act.effects && act.effects.microMotion;
  if (shared && Array.isArray(shared.list)) return true;
  return false;
}

export function setMicroPerFrameMode(act, enabled, frameIdx = CS.curFrameIdx) {
  if (!act) return null;
  act.userEdited = true;
  return ensureEditableMicroCfg(act, frameIdx, !!enabled);
}

export function ensureEditableMicroCfg(act, frameIdx = CS.curFrameIdx, forcePerFrame = null) {
  const eff = effectiveMicroMotionCfg(act, frameIdx) || {};
  const ov = variantOverride(act, true);
  const next = {
    enabled: eff.enabled !== undefined ? eff.enabled : true,
    mode: eff.mode || 'sway',
    amp: Number.isFinite(eff.amp) ? eff.amp : 6,
    period: Number.isFinite(eff.period) ? eff.period : 3,
    angle: Number.isFinite(Number(eff.angle)) ? Number(eff.angle) : 0,
    box: Array.isArray(eff.box) ? eff.box.slice() : [0.30, 0.55, 0.70, 0.98],
    regions: microRegionsOf(eff, act && act.id),
    ...(eff.noDefaultBoard === true ? { noDefaultBoard: true } : {})
  };
  const perFrame = (forcePerFrame === null)
    ? isMicroPerFrameMode(act)
    : (!!forcePerFrame && Array.isArray(act.frames) && act.frames.length > 1);
  if (perFrame && Array.isArray(act.frames) && act.frames.length > 1) {
    const list = act.frames.map((_, i) => {
      if (i === frameIdx) return next;
      const e = effectiveMicroMotionCfg(act, i);
      if (!e) return null;
      return {
        enabled: e.enabled !== undefined ? e.enabled : true,
        mode: e.mode || 'sway',
        amp: Number.isFinite(e.amp) ? e.amp : 6,
        period: Number.isFinite(e.period) ? e.period : 3,
        angle: Number.isFinite(Number(e.angle)) ? Number(e.angle) : 0,
        box: Array.isArray(e.box) ? e.box.slice() : [0.30, 0.55, 0.70, 0.98],
        regions: microRegionsOf(e, act && act.id),
        ...(e.noDefaultBoard === true ? { noDefaultBoard: true } : {})
      };
    });
    ov.microMotion = { ...next, list };
    return list[frameIdx];
  }
  delete next.list;
  ov.microMotion = next;
  return ov.microMotion;
}

export function ensureEditableEyeList(act, frameIdx = CS.curFrameIdx) {
  const curEff = effectiveEyeFixedList(act, frameIdx);
  const baseList = Array.isArray(curEff) ? curEff.map(it => it.slice()) : [];
  const ov = variantOverride(act, true);
  const prev = ov.blink && typeof ov.blink === 'object' ? ov.blink : {};
  const settings = effectiveBlinkCfg(act);
  const perFrame = Array.isArray(prev.eyeFixedList)
    || (act.blink && Array.isArray(act.blink.eyeFixedList))
    || (act.blink && Array.isArray(act.blink.frameKeys));
  if (perFrame && act.frames.length > 1) {
    const nextList = act.frames.map((_, i) => {
      if (i === frameIdx) return baseList;
      const e = effectiveEyeFixedList(act, i);
      return Array.isArray(e) ? e.map(it => it.slice()) : null;
    });
    ov.blink = {
      ...prev, mode: 'auto', userEdited: true, eyeFixedList: nextList,
      ...(Array.isArray(settings.gap) ? { gap: settings.gap.slice() } : {}),
      ...(Array.isArray(settings.dur) ? { dur: settings.dur.slice() } : {})
    };
    delete ov.blink.eyeFixed;
    return nextList[frameIdx];
  }
  ov.blink = {
    ...prev, mode: 'auto', userEdited: true, eyeFixed: baseList,
    ...(Array.isArray(settings.gap) ? { gap: settings.gap.slice() } : {}),
    ...(Array.isArray(settings.dur) ? { dur: settings.dur.slice() } : {})
  };
  delete ov.blink.eyeFixedList;
  return ov.blink.eyeFixed;
}

export function getSelectedBoxOBB(act, mf, target = CS.selectedBox) {
  if (!act || !mf || !target) return null;
  if (target.kind === 'micro') {
    const mm = effectiveMicroMotionCfg(act, CS.curFrameIdx);
    const regs = microRegionsOf(mm, act.id);
    const reg = regs[target.index || 0];
    if (!reg) return null;
    const x0 = reg.box[0] * mf.w, y0 = reg.box[1] * mf.h;
    const x1 = reg.box[2] * mf.w, y1 = reg.box[3] * mf.h;
    const deg = Number(reg.angle) || 0;
    return { cx: (x0 + x1) * 0.5, cy: (y0 + y1) * 0.5, w: Math.max(4, x1 - x0), h: Math.max(4, y1 - y0), deg: normDeg(deg) };
  }
  if (target.kind === 'eye') {
    const fixed = effectiveEyeFixedList(act, CS.curFrameIdx);
    const b = Array.isArray(fixed) ? fixed[target.index] : null;
    if (!Array.isArray(b) || b.length < 4) return null;
    const deg = b.length >= 5 && Number.isFinite(Number(b[4])) ? Number(b[4]) : 0;
    return { cx: (b[0] + b[2]) * 0.5, cy: (b[1] + b[3]) * 0.5, w: Math.max(4, b[2] - b[0]), h: Math.max(4, b[3] - b[1]), deg: normDeg(deg) };
  }
  return null;
}

export function writeBoxOBB(act, mf, target, obb) {
  if (!act || !mf || !target || !obb) return;
  act.userEdited = true;
  // 允许微动与眨眼选区超出原图边界，方便贴边或斜向旋转完整包住目标区域
  const minX = -mf.w * 3, maxX = mf.w * 4;
  const minY = -mf.h * 3, maxY = mf.h * 4;
  const w = clamp(obb.w, 4, mf.w * 8);
  const h = clamp(obb.h, 4, mf.h * 8);
  const hw = w * 0.5, hh = h * 0.5;
  const cx = clamp(obb.cx, minX, maxX);
  const cy = clamp(obb.cy, minY, maxY);
  const deg = normDeg(obb.deg);
  const x0 = cx - hw, y0 = cy - hh, x1 = cx + hw, y1 = cy + hh;
  if (target.kind === 'micro') {
    const slot = ensureEditableMicroCfg(act, CS.curFrameIdx);
    if (!slot.regions.length) slot.regions = microRegionsOf(slot, act.id);
    const idx = clamp(target.index || 0, 0, Math.max(0, slot.regions.length - 1));
    if (!slot.regions[idx]) slot.regions[idx] = { enabled: true, mode: slot.mode || 'sway', amp: slot.amp || 6, period: slot.period || 3, angle: 0, box: [0.3,0.55,0.7,0.98] };
    slot.regions[idx].angle = deg;
    slot.regions[idx].box = [
      Math.round((clamp(x0, minX, maxX) / mf.w) * 1000) / 1000,
      Math.round((clamp(y0, minY, maxY) / mf.h) * 1000) / 1000,
      Math.round((clamp(x1, minX, maxX) / mf.w) * 1000) / 1000,
      Math.round((clamp(y1, minY, maxY) / mf.h) * 1000) / 1000
    ];
    syncMicroCompat(slot, act.id);
  } else if (target.kind === 'eye') {
    const list = ensureEditableEyeList(act, CS.curFrameIdx);
    if (target.index < 0 || target.index >= list.length) return;
    const grp = eyeBoxGroup(list[target.index]);
    const rect = [Math.round(clamp(x0, minX, maxX)), Math.round(clamp(y0, minY, maxY)), Math.round(clamp(x1, minX, maxX)), Math.round(clamp(y1, minY, maxY))];
    if (grp > 0) {
      rect.push(Math.abs(deg) >= 0.1 ? deg : 0, grp);
    } else if (Math.abs(deg) >= 0.1) {
      rect.push(deg);
    }
    list[target.index] = rect;
  }
}

export const MICRO_MODE_CN = { ...MICRO_MODE_LABELS };

export function listVisibleBoxes(act, mf) {
  const out = [];
  if (!act || !mf) return out;
  const EYE_GROUP_COLORS = ['#f472b6', '#38bdf8', '#a78bfa', '#34d399'];
  const fixed = effectiveEyeFixedList(act, CS.curFrameIdx);
  if (Array.isArray(fixed)) {
    const hasMultiGroup = fixed.some(b => eyeBoxGroup(b) > 0);
    fixed.forEach((b, idx) => {
      const target = { kind: 'eye', index: idx };
      const obb = getSelectedBoxOBB(act, mf, target);
      const grp = eyeBoxGroup(b);
      const color = EYE_GROUP_COLORS[grp % EYE_GROUP_COLORS.length];
      const label = hasMultiGroup ? `眼${idx + 1}·组${grp + 1}` : `眼 ${idx + 1}`;
      if (obb) out.push({ target, obb, color, label });
    });
  }
  const mm = effectiveMicroMotionCfg(act, CS.curFrameIdx);
  microRegionsOf(mm, act.id).forEach((reg, idx) => {
    const target = { kind: 'micro', index: idx };
    const obb = getSelectedBoxOBB(act, mf, target);
    const mode = reg.mode || 'sway';
    const modeCn = MICRO_MODE_CN[mode] || mode;
    const color = isMicroOverlayFxMode(mode) ? '#38bdf8' : (isMicroScratchMode(mode) ? '#c084fc' : '#fbbf24');
    if (obb) out.push({ target, obb, color, label: `微动${idx + 1} ${modeCn}`, reg });
  });
  // 把当前选中或当前模式的选区放后面优先绘制与命中
  out.sort((a, b) => {
    // 虚拟默认泪珠选区（fix3）命中优先级最低：框盖头部区域，不能抢已有选区/眼框的点击；
    // 被选中后按选中优先级正常拖动编辑
    const score = it => (CS.selectedBox && it.target.kind === CS.selectedBox.kind && it.target.index === CS.selectedBox.index ? 2
      : (it.reg && it.reg.defaultFx ? -1
        : (((CS.editMode === 'micro' || CS.editMode === 'fx') && it.target.kind === 'micro') || (CS.editMode === 'eyes' && it.target.kind === 'eye') ? 1 : 0)));
    return score(a) - score(b);
  });
  return out;
}

export const BOX_HANDLES = [
  ['nw', -1, -1, 'nwse-resize'], ['n', 0, -1, 'ns-resize'], ['ne', 1, -1, 'nesw-resize'],
  ['e', 1, 0, 'ew-resize'], ['se', 1, 1, 'nwse-resize'], ['s', 0, 1, 'ns-resize'],
  ['sw', -1, 1, 'nesw-resize'], ['w', -1, 0, 'ew-resize']
];

export function rotatedResizeCursor(hx, hy, deg) {
  const ang = ((Math.atan2(hy, hx) * 180 / Math.PI) + (deg || 0) + 360) % 180;
  const sector = Math.round(ang / 45) % 4;
  return ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'][sector];
}

export function toBoxLocal(obb, px, py) {
  const rad = (obb.deg || 0) * Math.PI / 180;
  const c = Math.cos(rad), s = Math.sin(rad);
  const dx = px - obb.cx, dy = py - obb.cy;
  return [dx * c + dy * s, -dx * s + dy * c];
}

export function hitTestBoxes(px, py, act, mf) {
  const items = listVisibleBoxes(act, mf);
  // 触摸热区放大（feed7）：粗指针手柄半径 7→16 屏幕 px，框内移动垫 3→10，桌面口径不变
  const coarse = typeof window !== 'undefined' && window.matchMedia
    && window.matchMedia('(pointer: coarse)').matches;
  const hr = (coarse ? 16 : 7) / editorK();
  const movePad = (coarse ? 10 : 3) / editorK();
  const rotDist = 22 / editorK();
  for (let i = items.length - 1; i >= 0; i--) {
    const { target, obb } = items[i];
    const [lx, ly] = toBoxLocal(obb, px, py);
    const hw = obb.w * 0.5, hh = obb.h * 0.5;
    const allowHandles = true; // 直接选取：任意模式下选框手柄均可命中
    if (allowHandles) {
      if (Math.hypot(lx, ly - (-hh - rotDist)) <= hr * 1.45) {
        return { target, obb, op: 'rotate', cursor: 'grab' };
      }
      for (const [name, hx, hy] of BOX_HANDLES) {
        if (Math.abs(lx - hx * hw) <= hr && Math.abs(ly - hy * hh) <= hr) {
          return { target, obb, op: 'resize', handle: name, hx, hy, cursor: rotatedResizeCursor(hx, hy, obb.deg) };
        }
      }
    }
    if (Math.abs(lx) <= hw + movePad && Math.abs(ly) <= hh + movePad) {
      return { target, obb, op: 'move', cursor: 'move' };
    }
  }
  return null;
}

// 微动区域（黄）与眼睛范围（品红）旋转/缩放交互覆盖层
export function drawMicroOverlays(ctx, mf) {
  const act = CS.curSpec && CS.curSpec.actionMap.get(CS.curActId);
  if (!act || !mf) return;
  const drawOBB = (obb, color, label, showHandles) => {
    // 选区在图像坐标定义，逐点经编辑器变换映射，与变换后图像对齐
    const rad = (obb.deg || 0) * Math.PI / 180;
    const cosA = Math.cos(rad), sinA = Math.sin(rad);
    const localPt = (lx, ly) => imgToCanvasPt(
      obb.cx + lx * cosA - ly * sinA, obb.cy + lx * sinA + ly * cosA);
    const hw = obb.w * 0.5, hh = obb.h * 0.5;
    const corners = [[-hw,-hh],[hw,-hh],[hw,hh],[-hw,hh]].map(([lx,ly]) => localPt(lx,ly));
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = showHandles ? 2.2 : 1.7;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    corners.forEach(([px,py], i) => i ? ctx.lineTo(px,py) : ctx.moveTo(px,py));
    ctx.closePath();
    ctx.stroke();
    ctx.setLineDash([]);
    const angText = Math.abs(obb.deg || 0) >= 0.5 ? ` ${Math.round(obb.deg)}°` : '';
    ctx.font = '600 12px "Microsoft YaHei UI", sans-serif';
    const fullLbl = label + angText;
    const lblW = ctx.measureText(fullLbl).width;
    const lx = clamp(corners[0][0] + 2, 6, Math.max(6, ctx.canvas.width - lblW - 8));
    const ly = clamp(corners[0][1] - 6, 16, Math.max(16, ctx.canvas.height - 6));
    ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
    ctx.fillRect(lx - 3, ly - 12, lblW + 6, 16);
    ctx.fillStyle = color;
    ctx.fillText(fullLbl, lx, ly);
    if (showHandles) {
      const topMid = localPt(0, -hh);
      const rotPt = localPt(0, -hh - 22 / editorK());
      ctx.beginPath();
      ctx.moveTo(topMid[0], topMid[1]);
      ctx.lineTo(rotPt[0], rotPt[1]);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(rotPt[0], rotPt[1], 5.5, 0, Math.PI * 2);
      ctx.fillStyle = '#0f172a';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.stroke();
      for (const [, hx, hy] of BOX_HANDLES) {
        const [px, py] = localPt(hx * hw, hy * hh);
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.6;
        ctx.fillRect(px - 4, py - 4, 8, 8);
        ctx.strokeRect(px - 4, py - 4, 8, 8);
      }
    }
    ctx.restore();
  };

  const nowFx = (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now()) / 1000;
  for (const item of listVisibleBoxes(act, mf)) {
    if (item.target.kind === 'micro' && item.reg && item.reg.enabled !== false && isMicroOverlayFxMode(item.reg.mode)) {
      const k = Math.max(0.05, editorK());
      const [ccx, ccy] = imgToCanvasPt(item.obb.cx, item.obb.cy);
      const cw = item.obb.w * k;
      const ch = item.obb.h * k;
      drawMicroFxRegion(ctx, { ...item.reg, angle: item.obb.deg || 0 }, { x: ccx - cw * 0.5, y: ccy - ch * 0.5, w: cw, h: ch }, nowFx);
    }
    drawOBB(item.obb, item.color, item.label, true); // 直接选取：始终显示手柄
  }
  if (CS.boxInteract && CS.boxInteract.op === 'create') {
    const v = CS.editorView;
    const rotDeg = v ? (Number(v.rot) || 0) : 0;
    if (rotDeg && Number.isFinite(CS.boxInteract.cx0) && Number.isFinite(CS.boxInteract.cx1)) {
      const ccx = (CS.boxInteract.cx0 + CS.boxInteract.cx1) * 0.5;
      const ccy = (CS.boxInteract.cy0 + CS.boxInteract.cy1) * 0.5;
      const [icx, icy] = canvasToImgPt(ccx, ccy);
      const cw = Math.abs(CS.boxInteract.cx1 - CS.boxInteract.cx0) / Math.max(1e-6, editorK());
      const ch = Math.abs(CS.boxInteract.cy1 - CS.boxInteract.cy0) / Math.max(1e-6, editorK());
      drawOBB({ cx: icx, cy: icy, w: cw, h: ch, deg: (v.flipX ^ v.flipY) ? rotDeg : -rotDeg }, '#ffffff', '拖动中', false);
    } else {
      const x0 = Math.min(CS.boxInteract.x0, CS.boxInteract.x1);
      const y0 = Math.min(CS.boxInteract.y0, CS.boxInteract.y1);
      const x1 = Math.max(CS.boxInteract.x0, CS.boxInteract.x1);
      const y1 = Math.max(CS.boxInteract.y0, CS.boxInteract.y1);
      drawOBB({ cx: (x0 + x1) * 0.5, cy: (y0 + y1) * 0.5, w: x1 - x0, h: y1 - y0, deg: 0 }, '#ffffff', '拖动中', false);
    }
  }
}

export function syncBoxAngleUI() {
  const act = CS.curSpec && CS.curSpec.actionMap.get(CS.curActId);
  let deg = 0;
  let hasTarget = false;
  if (act) {
    const fixed = effectiveEyeFixedList(act, CS.curFrameIdx);
    const mm = effectiveMicroMotionCfg(act, CS.curFrameIdx);
    if (CS.selectedBox && CS.selectedBox.kind === 'eye') {
      const b = Array.isArray(fixed) ? fixed[CS.selectedBox.index] : null;
      if (b) { deg = b.length >= 5 ? (Number(b[4]) || 0) : 0; hasTarget = true; }
    } else if (CS.selectedBox && CS.selectedBox.kind === 'micro') {
      const reg = microRegionsOf(mm)[CS.selectedBox.index || 0];
      if (reg) { deg = Number(reg.angle) || 0; hasTarget = true; }
    } else if (CS.editMode === 'eyes' && Array.isArray(fixed) && fixed.length) {
      const b = fixed[fixed.length - 1];
      deg = b.length >= 5 ? (Number(b[4]) || 0) : 0;
      hasTarget = true;
    } else if (microRegionsOf(mm).length) {
      deg = Number(microRegionsOf(mm)[0].angle) || 0;
      hasTarget = true;
    }
  }
  if ($('inBoxAngle')) {
    $('inBoxAngle').value = String(Math.round(deg));
    $('inBoxAngle').disabled = !hasTarget;
  }
  if ($('btnBoxAngle0')) $('btnBoxAngle0').disabled = !hasTarget;
  if ($('btnDelSelBox')) $('btnDelSelBox').style.display = (CS.selectedBox && hasTarget) ? 'inline-block' : 'none';
  const showEyeGroup = !!(act && ((CS.selectedBox && CS.selectedBox.kind === 'eye') || CS.editMode === 'eyes'));
  if ($('eyeGroupLabel')) $('eyeGroupLabel').style.display = showEyeGroup ? 'inline-block' : 'none';
  if ($('eyeGroupSelect')) {
    $('eyeGroupSelect').style.display = showEyeGroup ? 'inline-block' : 'none';
    if (showEyeGroup && CS.selectedBox && CS.selectedBox.kind === 'eye') {
      const fixed = effectiveEyeFixedList(act, CS.curFrameIdx);
      const b = Array.isArray(fixed) ? fixed[CS.selectedBox.index] : null;
      if (b) $('eyeGroupSelect').value = String(eyeBoxGroup(b));
    }
  }
}

// 把当前动作的微动 / 眨眼参数同步到工具栏控件
export function syncMicroInputs() {
  const act = CS.curSpec && CS.curSpec.actionMap.get(CS.curActId);
  if (!act) return;
  const mm = effectiveMicroMotionCfg(act, CS.curFrameIdx) || {};
  const regs = microRegionsOf(mm);
  const hasSelectedMicro = !!(CS.selectedBox && CS.selectedBox.kind === 'micro' && regs[CS.selectedBox.index || 0]);
  const selectedReg = hasSelectedMicro ? regs[CS.selectedBox.index || 0] : null;
  const _selGrp = selectedReg ? (MICRO_DEFORM_MODES.includes(selectedReg.mode || 'sway') ? 'micro' : 'fx') : null;
  const _curGrp = _selGrp || (CS.editMode === 'fx' ? 'fx' : 'micro');
  if (hasSelectedMicro && (CS.editMode === 'micro' || CS.editMode === 'fx')) {
    CS.editMode = _curGrp;
    for (const [id, mode] of [['modeMicro','micro'],['modeFx','fx']]) {
      const b = $(id);
      if (b) { b.classList.toggle('active', _curGrp === mode); b.setAttribute('aria-selected', _curGrp === mode ? 'true' : 'false'); }
    }
  }
  const groupRegs = regs.filter(r => (MICRO_DEFORM_MODES.includes((r && r.mode) || 'sway') ? 'micro' : 'fx') === _curGrp);
  const selReg = selectedReg || groupRegs[0] || null;
  $('chkMicroOn').checked = !!(selReg && mm.enabled !== false && selReg.enabled !== false);
  // 微动/特效分组呈现：无论是否选中选区，下拉都只暴露当前分组选项，避免初始加载 13 项混排
  const sel = $('microMode');
  if (sel && sel.options) for (const opt of sel.options) {
    const inGroup = _curGrp === 'fx' ? !MICRO_DEFORM_MODES.includes(opt.value) : MICRO_DEFORM_MODES.includes(opt.value);
    opt.hidden = !inGroup; opt.disabled = !inGroup;
  }
  const lbl = $('microOnLabel'); if (lbl) lbl.textContent = _curGrp === 'fx' ? '特效' : '微动';
  const clr = $('btnClearMicro'); if (clr) clr.textContent = _curGrp === 'fx' ? '清除特效' : '清除微动';
  const modeNow = selReg ? (selReg.mode || (_curGrp === 'fx' ? 'scratch' : 'sway')) : (_curGrp === 'fx' ? 'scratch' : 'sway');
  $('microMode').value = modeNow;
  $('microAmp').value = (selReg && Number.isFinite(selReg.amp)) ? selReg.amp : 6;
  $('microPeriod').value = (selReg && Number.isFinite(selReg.period)) ? selReg.period : 3;
  if ($('chkMicroAlwaysOn')) {
    const isTrig = isMicroFxMode(modeNow); // 含 zzz/scratch：触发下拉对全部特效开放（旧 triggered 集仅 legacy 信号）
    void isMicroTriggeredFxMode;
    const lblAlways = $('chkMicroAlwaysOn').parentElement;
    if (lblAlways && lblAlways.style) lblAlways.style.display = isTrig ? '' : 'none';
    $('chkMicroAlwaysOn').checked = isTrig ? (resolveFxTrigger(selReg) === 'always') : false;
    if ($('fxTrigger')) {
      $('fxTrigger').style.display = isTrig ? '' : 'none';
      if ($('fxTriggerLabel')) $('fxTriggerLabel').style.display = isTrig ? '' : 'none';
      if (isTrig) $('fxTrigger').value = resolveFxTrigger(selReg);
    }
  }
  if ($('chkMicroPerFrame')) {
    const isMulti = Array.isArray(act.frames) && act.frames.length > 1;
    const lbl = $('chkMicroPerFrame').parentElement;
    if (lbl && lbl.style) lbl.style.display = isMulti ? '' : 'none';
    $('chkMicroPerFrame').disabled = !isMulti;
    $('chkMicroPerFrame').checked = isMulti ? isMicroPerFrameMode(act) : false;
  }
  const b = effectiveBlinkCfg(act);
  const fixed = effectiveEyeFixedList(act, CS.curFrameIdx);
  $('chkBlinkOn').checked = (b.mode === 'auto' && Array.isArray(fixed) && fixed.length >= 1) || b.mode === 'frame';
  if ($('chkBlinkPreview')) $('chkBlinkPreview').checked = CS.blinkPreviewOn;
  if ($('blinkSrcLabel')) $('blinkSrcLabel').textContent = b.mode === 'frame' && b.closedFile
    ? `自定义：${String(b.closedFile).split('/').pop()}` : '默认眨眼素材';
  syncBoxAngleUI();
  const activeGrp = activeEyeGroup(act);
  const { gap, dur } = resolveBlinkGroupTiming(b, activeGrp, [2, 6], [0.12, 0.30]);
  $('blinkGapMin').value = gap[0];
  $('blinkGapMax').value = gap[1];
  $('blinkDurMin').value = dur[0];
  $('blinkDurMax').value = dur[1];
}

export function activeEyeGroup(act) {
  if (act && CS.selectedBox && CS.selectedBox.kind === 'eye') {
    const fixed = effectiveEyeFixedList(act, CS.curFrameIdx);
    const box = Array.isArray(fixed) ? fixed[CS.selectedBox.index] : null;
    if (box) return eyeBoxGroup(box);
  }
  if ($('eyeGroupSelect')) {
    const raw = Number($('eyeGroupSelect').value);
    if (Number.isFinite(raw)) return Math.max(0, Math.min(MAX_EYE_GROUPS - 1, Math.round(raw)));
  }
  return 0;
}

export function applyMicroInputs(scope = 'all') {
  const act = CS.curSpec && CS.curSpec.actionMap.get(CS.curActId);
  if (!act) return;
  act.userEdited = true;
  if (scope === 'all' || scope === 'micro') {
    const slot = ensureEditableMicroCfg(act, CS.curFrameIdx);
    if (!slot.regions.length) slot.regions = microRegionsOf(slot, act.id);
    const rIdx = (CS.selectedBox && CS.selectedBox.kind === 'micro') ? clamp(CS.selectedBox.index || 0, 0, Math.max(0, slot.regions.length - 1)) : 0;
    const reg = slot.regions[rIdx] || (slot.regions[rIdx] = { box: slot.box || [0.3,0.55,0.7,0.98], angle: 0 });
    reg.enabled = $('chkMicroOn').checked;
    const prevMode = reg.mode;
    // 未知 mode 选区在下拉里无对应选项、value 为空：改幅度/周期时保留原 mode，不清空
    if (ALL_MICRO_MODES.includes($('microMode').value)) reg.mode = $('microMode').value;
    else if (!reg.mode) reg.mode = 'sway';
    const modeChanged = prevMode && prevMode !== reg.mode;
    reg.amp = clamp(Number($('microAmp').value) || 6, 0.5, 200);
    reg.period = Math.max(0.3, Math.min(30, Number($('microPeriod').value) || 3));
    if ($('chkMicroAlwaysOn')) {
      const isTrig = isMicroFxMode(reg.mode);
      const lbl = $('chkMicroAlwaysOn').parentElement;
      if (lbl && lbl.style) lbl.style.display = isTrig ? '' : 'none';
      if (isTrig) {
        // 触发下拉为正本；换特效类型时给新类型合理默认；常开勾选与下拉双向同步
        if (modeChanged) reg.trigger = defaultFxTrigger(reg.mode);
        else if ($('fxTrigger') && isFxTrigger($('fxTrigger').value)) reg.trigger = $('fxTrigger').value;
        // 未知触发值下拉无对应选项（value 为空）：改幅度/周期等不覆盖清掉（stash16）
        else if (!isFxTrigger(reg.trigger) && !(typeof reg.trigger === 'string' && reg.trigger)) reg.trigger = resolveFxTrigger(reg);
        // 常开勾选与下拉不一致只可能来自勾选切换，以勾选为准
        // 未知触发不被常开勾选的回填值覆盖（勾选切换会先把下拉设为 always 走上一分支）
        if (!modeChanged && $('chkMicroAlwaysOn').checked && reg.trigger !== 'always'
          && isFxTrigger(reg.trigger)) reg.trigger = 'always';
        reg.alwaysOn = reg.trigger === 'always';
        if ($('fxTrigger')) $('fxTrigger').value = reg.trigger;
        $('chkMicroAlwaysOn').checked = reg.alwaysOn;
      } else { delete reg.alwaysOn; delete reg.trigger; }
    }
    if (reg.mode === 'board') delete slot.noDefaultBoard;
    slot.enabled = slot.regions.some(r => r.enabled !== false);
    syncMicroCompat(slot, act.id);
  }
  if (scope === 'all' || scope === 'blink') {
    const fixed = effectiveEyeFixedList(act, CS.curFrameIdx);
    const ov = variantOverride(act, true);
    const prevBlink = ov.blink && typeof ov.blink === 'object' ? ov.blink : {};
    const gMin = Math.max(0.3, Number($('blinkGapMin').value) || 2);
    const gMax = Math.max(gMin, Number($('blinkGapMax').value) || 6);
    const dMin = Math.max(0.05, Number($('blinkDurMin').value) || 0.12);
    const dMax = Math.max(dMin, Number($('blinkDurMax').value) || 0.30);
    const gapPair = [gMin, gMax];
    const durPair = [dMin, dMax];
    const activeGrp = activeEyeGroup(act);
    const nextGroups = { ...(prevBlink.groups && typeof prevBlink.groups === 'object' ? prevBlink.groups : {}) };
    nextGroups[String(activeGrp)] = { gap: gapPair, dur: durPair };
    if ($('chkBlinkOn').checked && (prevBlink.mode === 'frame' || effectiveBlinkCfg(act).mode === 'frame')) {
      const curB = effectiveBlinkCfg(act);
      ov.blink = { ...prevBlink, mode: 'frame', closedFile: prevBlink.closedFile || curB.closedFile,
        userEdited: true, preview: CS.blinkPreviewOn,
        gap: gapPair, dur: durPair, groups: nextGroups };
    } else if ($('chkBlinkOn').checked && fixed && fixed.length >= 1) {
      ensureEditableEyeList(act, CS.curFrameIdx);
      const keepTopGap = activeGrp === 0 || !Array.isArray(prevBlink.gap) ? gapPair : prevBlink.gap;
      const keepTopDur = activeGrp === 0 || !Array.isArray(prevBlink.dur) ? durPair : prevBlink.dur;
      ov.blink = {
        ...ov.blink,
        mode: 'auto', source: prevBlink.source || 'default', preview: CS.blinkPreviewOn,
        userEdited: true,
        gap: keepTopGap,
        dur: keepTopDur,
        groups: nextGroups
      };
    } else {
      ov.blink = { ...prevBlink, mode: 'off', userEdited: true, gap: null, dur: null };
    }
    CS.previewBlinkCache = { key: '', canvas: null };
  }
  syncBoxAngleUI();
  updateExportBox();
  drawEditor();
  drawPreviews();
  markDirtyAndScheduleAutoSave({ historyKey: scope === 'blink' ? 'blink_inputs' : 'micro_inputs' });
}

