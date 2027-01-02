// 圆环长按/命中判定纯逻辑（stash25/32，零 DOM 依赖）。
// 背景：Surface DPI 150% 下按住身体不出圆环、角色闪缩。
// 根因一（单位混用）：按下基线曾用 S.x（Windows 物理像素）+ e.clientX
// （CSS px），移动时却与 e.screenX（CSS px）比较，DPI≠100% 时差值恒
// 达数百 px，第一次 pointermove（手微动 1px）就误取消长按；DPI 100%
// 时两式恰好相等所以一直没暴露。基线与比较必须同源同单位：桌面用
// e.screenX/Y（CSS px），安卓维持原 pt 基线（rawTouch/增量兜底同口径）。
// 根因二（阈值太小）：身体长按等圆环期间拖拽起手阈值只有 6 CSS px
// （150% 下 9 物理 px），按住 0.35s 内手微抖即误判拖拽→切拎起动作+
// spinPad 扩窗，表现为角色闪缩且圆环被取消。头部按压等待期早已放宽
// 到 pressMaxDist+2，身体圆环等待期同理放宽到 14 CSS px；真正想拖
// 时移动超过 14px 照常起手，只是起手距离略增（与按压手感一致）。

export const RING_HOLD_DRAG_THRESHOLD_CSS = 14;
// 圆环到时后给 cursorPos/openRing 异步留的宽限：宽限内仍按放宽阈值，
// 超过仍没出圆环（fx 失败等）则回落 6px，用户可直接拖走不被卡住。
export const RING_HOLD_GRACE_SEC = 0.25;

/** 按下基线（与移动比较同单位）：桌面优先 e.screenX/Y，缺失才回退 pt。 */
export function holdBaseline({ desktop, screenX, screenY, ptX, ptY } = {}) {
  if (desktop && Number.isFinite(screenX) && Number.isFinite(screenY)) {
    return [screenX, screenY];
  }
  return [ptX, ptY];
}

/** 移动距离是否取消长按：桌面与拖拽放宽阈值对齐（14 CSS px），安卓不变（10）。 */
export function holdMoveCancels({ desktop, dist } = {}) {
  if (!Number.isFinite(dist)) return false;
  return dist > (desktop ? RING_HOLD_DRAG_THRESHOLD_CSS : 10);
}

/** 是否正处于「按住身体等圆环」窗口（桌面 + 圆环开 + 未超时宽限）。 */
export function ringHoldPending({ desktop, ringMenu, holdStartAt, t, ringDelay } = {}) {
  if (!desktop || !ringMenu || !holdStartAt) return false;
  const el = (Number.isFinite(t) ? t : 0) - holdStartAt;
  return el >= 0 && el <= (Number.isFinite(ringDelay) ? ringDelay : 0.35) + RING_HOLD_GRACE_SEC;
}

/** 桌面拖拽起手阈值（CSS px）：头部按压等待 > 身体圆环等待 > 普通 6。 */
export function dragThresholdCss({ headPressPending, pressMaxDist, ringPending } = {}) {
  if (headPressPending) return (Number.isFinite(pressMaxDist) ? pressMaxDist : 14) + 2;
  if (ringPending) return RING_HOLD_DRAG_THRESHOLD_CSS;
  return 6;
}

// ---------- 圆环命中几何单源（stash32） ----------
// pet/ring 的 ringHit 与 dev_overlay 判定区显示共用：d < 0.44R = 中心
// （设置），d > 1.3R = 无触发，其间按 atan2(dy,dx)+PI/2 等分扇区
// （0 号扇区在正上方）。注意与 fx 视觉环不同：视觉外圈是 R、内圈
// 0.42R，判定外半径 1.3R 比视觉环大一圈。
export const RING_HIT_INNER_K = 0.44;
export const RING_HIT_OUTER_K = 1.3;

/** 圆环命中（坐标任意同系），返回 -2 中心 / -1 无 / 扇区号。 */
export function ringSectorAt(cx, cy, r, n, x, y) {
  if (![cx, cy, r, x, y].every(v => Number.isFinite(v)) || r <= 0) return -1;
  const dx = x - cx;
  const dy = y - cy;
  const d = Math.hypot(dx, dy);
  if (d < r * RING_HIT_INNER_K) return -2;
  if (d > r * RING_HIT_OUTER_K || !Number.isInteger(n) || n <= 0) return -1;
  let a = Math.atan2(dy, dx) + Math.PI / 2;
  if (a < 0) a += Math.PI * 2;
  return Math.min(n - 1, Math.floor((a / (Math.PI * 2)) * n));
}
