// 开发者模式：覆盖范围可视化（纯函数+绘制，零 DOM 事件，不吃点击）
// 红框/红斜纹 = 窗口（安卓为裁切后实际窗口）覆盖范围，即会挡点击的范围；
// 绿框 = 当前动作人物可见像素包围盒；橙色填充 = 摸头判定区（眼框推导，
// 无眼框按上半身降级并标注），蓝虚线框 = 身体区（可见盒，头部填充区分）；
// 圆环打开时另画扇区边界/中心圆/触发半径（判定口径，非视觉环口径）。
// 只画在桌宠画布上，不改裁切/穿透/拖拽/判定。默认关，关时 main 不调用本模块。
import { mapVisibleBox } from './android_crop.js';
import { RING_HIT_INNER_K, RING_HIT_OUTER_K, ringSectorAt } from './ring_hold.js';
export { RING_HIT_INNER_K, RING_HIT_OUTER_K, ringSectorAt };

export function devOverlayOn(pet) {
  return !!(pet && pet.dev_overlay);
}

const fin = v => Number.isFinite(v);

// crop: 安卓裁切矩形（画布逻辑坐标）或 null（整窗）；lay: engine.layout()；
// box: actionContentBox 画布比例盒或 null。返回逻辑坐标矩形，坏数据回退整窗/无可见框，绝不抛错。
export function devOverlayRects({ crop = null, lay = null, box = null } = {}) {
  const W = lay && fin(lay.W) && lay.W > 0 ? lay.W : 0;
  const H = lay && fin(lay.H) && lay.H > 0 ? lay.H : 0;
  if (!W || !H) return null;
  let win = { x: 0, y: 0, w: W, h: H };
  if (crop && [crop.x, crop.y, crop.w, crop.h].every(fin) && crop.w > 0 && crop.h > 0) {
    const x = Math.max(0, Math.min(W, crop.x));
    const y = Math.max(0, Math.min(H, crop.y));
    win = {
      x, y,
      w: Math.max(1, Math.min(W - x, crop.w)),
      h: Math.max(1, Math.min(H - y, crop.h)),
    };
  }
  let visible = null;
  const mapped = mapVisibleBox(lay, box);
  if (mapped) {
    // 绿框口径：左上钳进画布，宽高只钳到画布尺寸（可伸出右/下界，绘制自然裁剪）
    visible = {
      x: Math.max(0, Math.min(W, mapped.x)),
      y: Math.max(0, Math.min(H, mapped.y)),
      w: Math.max(1, Math.min(W, mapped.w)),
      h: Math.max(1, Math.min(H, mapped.h)),
    };
  }
  return { window: win, visible };
}

// ---------- 摸头/身体判定区（Dev.77 fix4） ----------
// 无眼框降级口径与 pet/interact 一致：stage 归一化 ny <= 0.45 算头部。
export const DEV_HEAD_FALLBACK_NY = 0.45;

/**
 * 头部/身体显示几何（画布逻辑坐标，纯函数）。
 * headNorm: engine.headRegionNorm() 给出的头部框四角 stage 归一化坐标
 *   [[nx,ny]×4]（已含 flip/rot/scale/锚点正向投影，与 headHitAtClient
 *   逆变换判定同口径）；null/坏数据 = 无眼框，走上半身降级矩形。
 * visible: devOverlayRects 的可见盒（身体区描边范围），可为 null。
 * 返回 { fallback, poly|null, rect|null, body|null }，绝不抛错。
 */
export function devHeadOverlay({ lay = null, visible = null, headNorm = null } = {}) {
  const W = lay && fin(lay.W) && lay.W > 0 ? lay.W : 0;
  const H = lay && fin(lay.H) && lay.H > 0 ? lay.H : 0;
  if (!W || !H) return null;
  const baseW = fin(lay.baseW) && lay.baseW > 0 ? lay.baseW : W;
  const petH = fin(lay.petH) && lay.petH > 0 ? lay.petH : H;
  const ox = lay.padL || 0;
  const oy = (lay.padT || 0) + (lay.headroom || 0);
  const body = (visible && [visible.x, visible.y, visible.w, visible.h].every(fin)
    && visible.w > 0 && visible.h > 0) ? { ...visible } : null;
  if (Array.isArray(headNorm) && headNorm.length >= 3
    && headNorm.every(p => Array.isArray(p) && fin(p[0]) && fin(p[1]))) {
    return {
      fallback: false,
      // 不钳制：判定区本就可能超出可见像素/画布，画布自然裁剪，显示才真实
      poly: headNorm.map(p => [ox + p[0] * baseW, oy + p[1] * petH]),
      rect: null,
      body,
    };
  }
  // 降级：判定只看 ny<=0.45（横向不限），显示矩形横向取可见盒（无则整 stage 宽）
  const x = body ? body.x : ox;
  const w = body ? body.w : baseW;
  return {
    fallback: true,
    poly: null,
    rect: { x, y: oy, w, h: DEV_HEAD_FALLBACK_NY * petH },
    body,
  };
}

// ---------- 圆环判定几何（单源在 ring_hold.js，stash32） ----------
/**
 * 圆环开发者显示几何（画布逻辑坐标，纯函数）。
 * items: [{label}]，active: ringHit 结果（-2/-1/扇区号）。
 * sectors[i] = { i, a0, a1, am, label, active }，角度为 atan2 口径，
 * a0=-PI/2+i*step，与 ringSectorAt 的扇区分界逐点一致。
 */
export function ringDevGeometry({ cx, cy, r, items = [], active = -1 } = {}) {
  if (![cx, cy, r].every(fin) || r <= 0) return null;
  const list = Array.isArray(items) ? items : [];
  const n = list.length;
  const step = n > 0 ? (Math.PI * 2) / n : 0;
  const sectors = list.map((it, i) => {
    const a0 = -Math.PI / 2 + i * step;
    return {
      i, a0, a1: a0 + step, am: a0 + step / 2,
      label: String((it && it.label) == null ? '' : it.label),
      active: active === i,
    };
  });
  return {
    cx, cy, r,
    rInner: r * RING_HIT_INNER_K,
    rOuter: r * RING_HIT_OUTER_K,
    active,
    sectors,
  };
}

function label(ctx, text, x, y, bg, s) {
  const fs = Math.max(10, 11 * s);
  ctx.font = `bold ${fs}px sans-serif`;
  const tw = ctx.measureText(text).width;
  const pad = 3 * s;
  ctx.fillStyle = bg;
  ctx.fillRect(x, y, tw + pad * 2, fs + pad * 2);
  ctx.fillStyle = '#fff';
  ctx.textBaseline = 'top';
  ctx.fillText(text, x + pad, y + pad);
}

function drawHeadBody(ctx, head) {
  if (!head) return;
  // 身体区：可见盒蓝虚线描边（头部橙色填充盖在其上区分，不做布尔挖空）
  if (head.body) {
    const b = head.body;
    ctx.save();
    if (ctx.setLineDash) ctx.setLineDash([6, 4]);
    ctx.strokeStyle = '#2f7bff';
    ctx.lineWidth = 2;
    ctx.strokeRect(b.x + 3, b.y + 3, Math.max(1, b.w - 6), Math.max(1, b.h - 6));
    ctx.restore();
    label(ctx, '身体区', b.x + 2, Math.max(b.y + 2, b.y + b.h - 20), 'rgba(30,90,200,0.9)', 1);
  }
  if (head.poly && head.poly.length >= 3) {
    ctx.beginPath();
    head.poly.forEach((p, i) => { if (i === 0) ctx.moveTo(p[0], p[1]); else ctx.lineTo(p[0], p[1]); });
    ctx.closePath();
    ctx.fillStyle = 'rgba(255,160,0,0.32)';
    ctx.fill();
    ctx.strokeStyle = '#ff9500';
    ctx.lineWidth = 2;
    ctx.stroke();
    const xs = head.poly.map(p => p[0]);
    const ys = head.poly.map(p => p[1]);
    label(ctx, '摸头区', Math.min(...xs) + 2, Math.min(...ys) + 2, 'rgba(200,110,0,0.92)', 1);
  } else if (head.rect) {
    const r = head.rect;
    ctx.fillStyle = 'rgba(255,160,0,0.22)';
    ctx.fillRect(r.x, r.y, r.w, r.h);
    ctx.save();
    if (ctx.setLineDash) ctx.setLineDash([5, 4]);
    ctx.strokeStyle = '#ff9500';
    ctx.lineWidth = 2;
    ctx.strokeRect(r.x + 1, r.y + 1, Math.max(1, r.w - 2), Math.max(1, r.h - 2));
    ctx.restore();
    label(ctx, '无眼框·上半身降级', r.x + 2, r.y + 2, 'rgba(200,110,0,0.92)', 1);
  }
}

function drawRingDev(ctx, g) {
  if (!g) return;
  const { cx, cy, r, rInner, rOuter } = g;
  const circle = (rad, style, width, dash) => {
    ctx.save();
    if (dash && ctx.setLineDash) ctx.setLineDash(dash);
    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.strokeStyle = style;
    ctx.lineWidth = width;
    ctx.stroke();
    ctx.restore();
  };
  // 扇区边界：从中心圆边延到触发外半径（判定范围），不止视觉环内
  ctx.strokeStyle = 'rgba(255,0,200,0.75)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  for (const s of g.sectors) {
    ctx.moveTo(cx + Math.cos(s.a0) * rInner, cy + Math.sin(s.a0) * rInner);
    ctx.lineTo(cx + Math.cos(s.a0) * rOuter, cy + Math.sin(s.a0) * rOuter);
  }
  ctx.stroke();
  // active 扇区：判定环带内高亮描边 + 标签；中心 active 时高亮中心圆
  const act = g.sectors.find(s => s.active);
  if (act) {
    ctx.beginPath();
    ctx.arc(cx, cy, rOuter, act.a0, act.a1);
    ctx.arc(cx, cy, rInner, act.a1, act.a0, true);
    ctx.closePath();
    ctx.fillStyle = 'rgba(255,220,0,0.20)';
    ctx.fill();
    ctx.strokeStyle = '#ffd400';
    ctx.lineWidth = 3;
    ctx.stroke();
    const rm = (rInner + rOuter) / 2;
    label(ctx, `扇区${act.i}${act.label ? ' ' + act.label : ''}`,
      cx + Math.cos(act.am) * rm - 18, cy + Math.sin(act.am) * rm - 9,
      'rgba(160,120,0,0.95)', 1);
  }
  circle(r, 'rgba(160,160,160,0.8)', 1, [4, 4]); // 视觉外圈 R（对照）
  circle(rOuter, '#ff00c8', 2); // 触发外半径 1.3R
  circle(rInner, g.active === -2 ? '#ffd400' : '#00c8ff', g.active === -2 ? 3 : 2); // 中心圆 0.44R
  ctx.beginPath();
  ctx.moveTo(cx - 6, cy); ctx.lineTo(cx + 6, cy);
  ctx.moveTo(cx, cy - 6); ctx.lineTo(cx, cy + 6);
  ctx.strokeStyle = '#00c8ff';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  label(ctx, '触发外半径1.3R', cx + rOuter * 0.72, cy - rOuter * 0.72 - 18, 'rgba(180,0,140,0.92)', 1);
  label(ctx, g.active === -2 ? '中心·设置(判定中)' : '中心·设置', cx - rInner, cy + rInner + 2, 'rgba(0,120,160,0.92)', 1);
}

// scale: 画布位图/逻辑坐标比（dpr）。extra: { head, ring } 判定区几何（可缺省）。
// 绘制不拦截任何指针事件（无 DOM 叠加层）。
export function drawDevOverlay(ctx, rects, scale = 1, extra = null) {
  if (!ctx || !rects || !rects.window) return false;
  const s = fin(scale) && scale > 0 ? scale : 1;
  const w = rects.window;
  const v = rects.visible;
  // 可见框与窗口的交集：红底/斜纹只铺在"窗口内、可见框外"，人物本体不被半透明色覆盖
  let vv = null;
  if (v) {
    const x0 = Math.max(w.x, v.x), y0 = Math.max(w.y, v.y);
    const x1 = Math.min(w.x + w.w, v.x + v.w), y1 = Math.min(w.y + w.h, v.y + v.h);
    if (x1 > x0 && y1 > y0) vv = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }
  ctx.save();
  ctx.scale(s, s);
  // 窗口覆盖：半透明红底 + 红斜纹，只画在可见框外的挡点击区域（evenodd 挖空人物本体）
  ctx.beginPath();
  ctx.rect(w.x, w.y, w.w, w.h);
  if (vv) ctx.rect(vv.x, vv.y, vv.w, vv.h);
  ctx.clip('evenodd');
  ctx.fillStyle = 'rgba(255,48,48,0.16)';
  ctx.fillRect(w.x, w.y, w.w, w.h);
  ctx.beginPath();
  ctx.rect(w.x, w.y, w.w, w.h);
  ctx.clip();
  ctx.strokeStyle = 'rgba(255,48,48,0.45)';
  ctx.lineWidth = 1;
  const step = 14;
  ctx.beginPath();
  for (let d = -w.h; d < w.w + w.h; d += step) {
    ctx.moveTo(w.x + d, w.y + w.h);
    ctx.lineTo(w.x + d + w.h, w.y);
  }
  ctx.stroke();
  ctx.restore();
  ctx.save();
  ctx.scale(s, s);
  // 可见像素包围盒：只描边不填充，人物本体保持原色不被染绿
  if (v) {
    ctx.strokeStyle = '#00c878';
    ctx.lineWidth = 2;
    ctx.strokeRect(v.x + 1, v.y + 1, Math.max(1, v.w - 2), Math.max(1, v.h - 2));
  }
  ctx.strokeStyle = '#ff3030';
  ctx.lineWidth = 2;
  ctx.strokeRect(w.x + 1, w.y + 1, Math.max(1, w.w - 2), Math.max(1, w.h - 2));
  label(ctx, '窗口/挡点击', w.x + 2, w.y + 2, 'rgba(200,30,30,0.9)', 1);
  if (v) label(ctx, '可见', v.x + 2, Math.max(w.y + 2, v.y + 2), 'rgba(0,140,85,0.9)', 1);
  if (extra) {
    drawHeadBody(ctx, extra.head || null);
    drawRingDev(ctx, extra.ring || null);
  }
  ctx.restore();
  return true;
}
