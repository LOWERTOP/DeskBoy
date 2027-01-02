// 暂存箱纯逻辑（零 DOM 依赖）：上限归一、淘汰、去重、入口分发、抽屉定位。
// Rust 侧 stash.rs 按同一口径实现存储；这里供前端与回归测试共用。
import { mapVisibleBox } from './android_crop.js';

export const STASH_TEXT_MAX_DEFAULT = 20;
export const STASH_IMAGE_MAX_DEFAULT = 10;

/** 上限用户自设、全链不钳制：只防无效值（非有限/负数回默认），0 合法（该类不保留未置顶）。 */
export function normalizeStashMax(v, dflt) {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return dflt;
  return Math.floor(n);
}

export function stashLimits(pet) {
  const p = pet || {};
  return {
    text: normalizeStashMax(p.stash_text_max, STASH_TEXT_MAX_DEFAULT),
    image: normalizeStashMax(p.stash_image_max, STASH_IMAGE_MAX_DEFAULT),
  };
}

/** 右键动作三选一；老配置无 right_action 时由 right_click 迁移（开→panel，关→off）。 */
export function resolveRightAction(pet) {
  const p = pet || {};
  if (p.right_action === 'panel' || p.right_action === 'stash' || p.right_action === 'off') {
    return p.right_action;
  }
  return p.right_click === 0 || p.right_click === false ? 'off' : 'panel';
}

/** 中键动作三选一；老配置无 middle_action 时由 stash_middle 迁移（开→stash，关→off）。 */
export function resolveMiddleAction(pet) {
  const p = pet || {};
  if (p.middle_action === 'stash' || p.middle_action === 'panel' || p.middle_action === 'off') {
    return p.middle_action;
  }
  return p.stash_middle === 0 || p.stash_middle === false ? 'off' : 'stash';
}

/**
 * 入口分发：给定触发方式与配置，返回要执行的动作或 null。
 * trigger: 'right' | 'middle' | 'hotkey' | 'ring' | 'tray-stash' | 'badge'
 */
export function stashEntryAction(trigger, pet) {
  const p = pet || {};
  const enabled = p.stash_enabled !== 0 && p.stash_enabled !== false;
  switch (trigger) {
    case 'right': {
      const a = resolveRightAction(p);
      if (a === 'panel') return 'open-panel';
      if (a === 'stash') return enabled ? 'open-stash' : null;
      return null;
    }
    case 'middle': {
      const a = resolveMiddleAction(p);
      if (a === 'panel') return 'open-panel';
      if (a === 'stash') return enabled ? 'open-stash' : null;
      return null;
    }
    case 'hotkey':
      return enabled && String(p.stash_key || '').trim() ? 'open-stash' : null;
    case 'ring':
      return enabled && (p.stash_ring === 1 || p.stash_ring === true) ? 'open-stash' : null;
    case 'tray-stash':
    case 'badge':
      return enabled ? 'open-stash' : null;
    default:
      return null;
  }
}

/** 抽屉开关状态机（stash7）：以期望状态为准，不以 is_visible 猜。
 * 期望开但实际不可见（被钉图/失焦竞态压掉）时 toggle 必须重开而不是反关。 */
export function drawerToggleDecision(desiredOpen, visible) {
  return desiredOpen && visible ? 'close' : 'open';
}

/**
 * 淘汰：items 按时间倒序（新→旧）。每类保留 max 条，置顶不计入淘汰且永不删
 * （置顶数可超过 max，用户自己置顶的不该被上限吃掉）。
 * 返回 { keep, evicted }，keep 保持原顺序。
 */
export function evictStashItems(items, limits) {
  const lim = {
    text: normalizeStashMax(limits && limits.text, STASH_TEXT_MAX_DEFAULT),
    image: normalizeStashMax(limits && limits.image, STASH_IMAGE_MAX_DEFAULT),
  };
  const seen = { text: 0, image: 0 };
  const keep = [];
  const evicted = [];
  for (const it of items || []) {
    if (!it || (it.kind !== 'text' && it.kind !== 'image')) continue;
    if (it.pinned) { keep.push(it); continue; }
    seen[it.kind] += 1;
    if (seen[it.kind] <= lim[it.kind]) keep.push(it);
    else evicted.push(it);
  }
  return { keep, evicted };
}

/** 去重：同 hash 已存在返回该条（调用方只更新时间、不新增、不弹提示）。 */
export function findStashDuplicate(items, hash) {
  if (!hash) return null;
  return (items || []).find(it => it && it.hash === hash) || null;
}

/** 当前动作可见像素盒 -> 屏幕锚点矩形（与开发者绿框 devOverlayRects 同口径）。
 * win: 窗口左上（屏幕单位）；lay: engine.layout()；box: actionContentBox 比例盒；
 * unit: 逻辑->屏幕单位倍率（Windows 物理像素=coordScale，macOS 逻辑点=1）。
 * 坏数据回退整窗矩形，绝不抛错。 */
export function visibleAnchorRect({ win = null, lay = null, box = null, unit = 1 } = {}) {
  const fin = v => Number.isFinite(v);
  const u = fin(unit) && unit > 0 ? unit : 1;
  const wx = win && fin(win.x) ? win.x : 0;
  const wy = win && fin(win.y) ? win.y : 0;
  const W = lay && fin(lay.W) && lay.W > 0 ? lay.W : 0;
  const H = lay && fin(lay.H) && lay.H > 0 ? lay.H : 0;
  const mapped = (W && H) ? mapVisibleBox(lay, box) : null;
  if (mapped) {
    const vx = Math.max(0, Math.min(W, mapped.x));
    const vy = Math.max(0, Math.min(H, mapped.y));
    const vw = Math.max(1, Math.min(W - vx, mapped.w));
    const vh = Math.max(1, Math.min(H - vy, mapped.h));
    return { x: wx + vx * u, y: wy + vy * u, w: vw * u, h: vh * u };
  }
  return { x: wx, y: wy, w: W * u, h: H * u };
}

/** 抽屉失焦是否关闭：拖动中/刚拖完宽限内不关（原生拖拽会短暂失焦）。 */
export function drawerBlurShouldClose({ dragging = false, draggingOut = false, dragEndedAt = 0, nowMs = 0, graceMs = 500,
  desiredOpen = true, openedAgoMs = Infinity, dragEndedAgoMs = Infinity } = {}) {
  if (!desiredOpen || dragging || draggingOut) return false; // 拖出期间不失焦秒关（stash9）
  if (openedAgoMs < 800) return false; // 打开后宽限：钉图/截图窗焦点洗牌不秒关（stash7）
  if (dragEndedAgoMs < 500) return false;
  if (dragEndedAt && nowMs - dragEndedAt < graceMs) return false;
  return true;
}

/** 抽屉定位（stash33 按入口分流）：source='hotkey' 且有 cursor 时出现在光标右下
 * （溢出翻左/上，钳制工作区）；其余紧贴锚点左右外侧，优先右、不足翻左。 */
export function stashDrawerPlacement(pet, drawer, work, gap = 6, source = null, cursor = null) {
  if (source === 'hotkey' && cursor && Number.isFinite(cursor.x) && Number.isFinite(cursor.y)) {
    const dw = Math.max(0, drawer.w || 0);
    const dh = Math.max(0, drawer.h || 0);
    let x = cursor.x + 12;
    if (x + dw > work.x + work.w) x = cursor.x - 12 - dw;
    let y = cursor.y + 12;
    if (y + dh > work.y + work.h) y = cursor.y - 12 - dh;
    return {
      x: Math.round(Math.min(Math.max(work.x, x), Math.max(work.x, work.x + work.w - dw))),
      y: Math.round(Math.min(Math.max(work.y, y), Math.max(work.y, work.y + work.h - dh))),
    };
  }
  const pw = Math.max(0, pet.w || 0);
  const dw = Math.max(0, drawer.w || 0);
  const dh = Math.max(0, drawer.h || 0);
  const rightX = pet.x + pw + gap;
  const leftX = pet.x - gap - dw;
  let x;
  if (rightX + dw <= work.x + work.w) x = rightX;
  else if (leftX >= work.x) x = leftX;
  else x = Math.min(Math.max(work.x, rightX), Math.max(work.x, work.x + work.w - dw));
  // 纵向与桌宠中心对齐后钳制
  const cy = pet.y + (pet.h || 0) / 2;
  let y = cy - dh / 2;
  y = Math.min(Math.max(work.y, y), Math.max(work.y, work.y + work.h - dh));
  return { x: Math.round(x), y: Math.round(y) };
}

/** 列表筛选：tab all/text/image + 搜索词（文字内容/图片名），置顶在前、其余时间倒序。 */
export function filterStashItems(items, tab = 'all', query = '') {
  const q = String(query || '').trim().toLowerCase();
  const list = (items || []).filter(it => {
    if (!it) return false;
    if (tab === 'text' && it.kind !== 'text') return false;
    if (tab === 'image' && it.kind !== 'image') return false;
    if (q) {
      const hay = it.kind === 'text' ? String(it.text || '') : String(it.name || '');
      if (!hay.toLowerCase().includes(q)) return false;
    }
    return true;
  });
  return list.sort((a, b) => {
    if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
    return (b.ts || 0) - (a.ts || 0);
  });
}

export function stashTimeLabel(ts, nowMs) {
  const t = Number(ts) || 0;
  if (!t) return '';
  const d = new Date(t);
  const now = new Date(nowMs || Date.now());
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  if (d.toDateString() === now.toDateString()) return `${hh}:${mm}`;
  const yest = new Date(now); yest.setDate(now.getDate() - 1);
  if (d.toDateString() === yest.toDateString()) return `昨天 ${hh}:${mm}`;
  return `${d.getMonth() + 1}/${d.getDate()} ${hh}:${mm}`;
}

/** 条目标题（抽屉/管理页共用）：图片取文件名，文字取正文。 */
export function stashItemTitle(it) {
  return it && it.kind === 'image' ? (it.name || '图片') : ((it && it.text) || '');
}
/** 条目来源标签（管理页 meta 用）：截图/拖入，其余不标。 */
export function stashSourceLabel(it) {
  return it && it.source === 'shot' ? '截图' : it && it.source === 'drop' ? '拖入' : '';
}

/** 多选状态机（stash9）：selected 为 id 数组（保持可见顺序由调用方渲染），anchor 为 Shift 锚点下标。
 * Ctrl 点选切换单个；Shift 连选锚点到当前（含两端，Ctrl+Shift 追加不清空）；
 * 普通点击不走这里（保持复制行为）。ids 为当前筛选可见 id 顺序。 */
export function applyStashSelect(state, ids, index, { ctrl = false, shift = false } = {}) {
  const list = ids || [];
  const id = list[index];
  if (id === undefined) return state;
  let selected = [...(state.selected || [])];
  let anchor = state.anchor;
  if (shift && anchor !== null && anchor !== undefined && list[anchor] !== undefined) {
    const [a, b] = anchor <= index ? [anchor, index] : [index, anchor];
    const range = list.slice(a, b + 1);
    selected = ctrl ? [...new Set([...selected, ...range])] : range;
  } else if (ctrl) {
    selected = selected.includes(id) ? selected.filter(x => x !== id) : [...selected, id];
    anchor = index;
  } else {
    selected = [id];
    anchor = index;
  }
  // 按可见顺序归一，拖出顺序与列表一致；已不在筛选内的旧选中保留在末尾
  const order = new Map(list.map((x, i) => [x, i]));
  selected.sort((x, y) => (order.get(x) ?? 1e9) - (order.get(y) ?? 1e9));
  return { selected, anchor };
}

/** Ctrl+A：全选当前筛选（替换旧选中），锚点归零。 */
export function selectAllStash(ids) {
  return { selected: [...(ids || [])], anchor: (ids || []).length ? 0 : null };
}

/** 拖出后误复制抑制（stash10）：只抑制拖出结束后的短窗口点击，带过期时间戳。
 * 旧版布尔标志靠 invoke 返回后 setTimeout 清除，DoDragDrop 不返回时永久吞点击/多选。 */
export function dragOutSuppressUntil(endMs, windowMs = 350) {
  const t = Number(endMs);
  return (Number.isFinite(t) ? t : 0) + windowMs;
}
export function isDragOutClickSuppressed(suppressUntil, nowMs) {
  return Number(nowMs) < Number(suppressUntil || 0);
}

/** 入箱提示门控（stash10）：剪贴板复制入箱的「已暂存」提示受剪贴板提醒开关管，
 * 关时只入箱不弹；截图/拖入等显式操作提示不受影响。 */
export function shouldShowStashOsd(source, clipEnabled) {
  return source !== 'clipboard' || !!clipEnabled;
}

/** 拖出清单：拖的条目在选中集内→拖全部选中（可见顺序）；不在→只拖它自己（单张未选直接拖）。
 * 返回 { ids, imageIds, textIds }，文字由 Rust 拼临时 txt 与图片一起按文件拖出。 */
export function stashDragPayload(items, selected, dragId) {
  const list = items || [];
  const sel = new Set(selected || []);
  const chosen = sel.has(dragId) && sel.size > 1
    ? list.filter(it => sel.has(it.id))
    : list.filter(it => it.id === dragId);
  return {
    ids: chosen.map(it => it.id),
    imageIds: chosen.filter(it => it.kind === 'image').map(it => it.id),
    textIds: chosen.filter(it => it.kind === 'text').map(it => it.id),
  };
}

/** 外部拖图落点接受判定（stash13）：提示（可见像素命中）亮着松手才入箱；
 * 提示刚熄灭的短宽限内也接受——松手瞬间轮询先报熄灭、drag-drop 事件
 * 随后才到的竞态不能把已对准人物的落点吞掉。从未亮过（全程透明区）
 * 或熄灭已久（拖到透明区停住再松手）不接受。 */
export function dropInAccept({ badgeOn, badgeOffAtMs, nowMs, graceMs = 350 } = {}) {
  if (badgeOn) return true;
  const off = Number(badgeOffAtMs);
  const now = Number(nowMs);
  if (!Number.isFinite(off) || off <= 0 || !Number.isFinite(now)) return false;
  return now - off >= 0 && now - off <= graceMs;
}

/** 拖图提示气泡定位（stash14）：紧贴人物可见像素盒正上方几像素。
 * rect 为可见盒在窗口逻辑坐标的矩形（visibleAnchorRect win=0 同口径），
 * layW/layH 为逻辑窗口尺寸，winW/winH 为 CSS 视口尺寸（换算 cssK 补偿）。
 * 气泡底边贴可见盒顶边上方 gap 像素、水平居中于可见盒，钳制窗口内。 */
export function dropBadgePos({ rect, layW, layH, badgeW, badgeH, winW, winH, gap = 4 } = {}) {
  const bw = Math.max(0, Number(badgeW) || 0);
  const bh = Math.max(0, Number(badgeH) || 0);
  const sx = layW > 0 && winW > 0 ? winW / layW : 1;
  const sy = layH > 0 && winH > 0 ? winH / layH : 1;
  const cx = rect ? (rect.x + rect.w / 2) * sx : (winW || 0) / 2;
  const topEdge = rect ? rect.y * sy : bh + gap + 2;
  const maxLeft = Math.max(2, (Number(winW) || 0) - bw - 2);
  const maxTop = Math.max(2, (Number(winH) || 0) - bh - 2);
  return {
    left: Math.min(maxLeft, Math.max(2, cx - bw / 2)),
    top: Math.min(maxTop, Math.max(2, topEdge - bh - gap)),
  };
}
