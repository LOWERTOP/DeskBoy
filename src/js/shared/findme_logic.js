// 双击 Ctrl 找我（stash31）：纯判定。连按两次 Ctrl（左右都算，Rust 只报
// Ctrl 的 down/up 与「期间按了别的键」的 cancel，不记录其他按键内容）：
// down->up->down 且两次 down 间隔 <= gapMs 触发；按住不放的重复 down、
// Ctrl+其他键组合、间隔超时都不触发。触发后清状态，第三下重新计数。
export const FINDME_GAP_MS_DEFAULT = 400;
export function normalizeFindmeGapMs(v) {
  const n = Number(v);
  return (Number.isFinite(n) && n > 0) ? n : FINDME_GAP_MS_DEFAULT;
}
export function createFindmeState() {
  return { down: false, lastDownAt: 0, armed: false };
}
/** ev: 'down'|'up'|'cancel'；返回 true 表示双击成立。 */
export function stepFindme(state, ev, gapMs, nowMs) {
  const gap = normalizeFindmeGapMs(gapMs);
  if (ev === 'cancel') {
    state.armed = false; state.lastDownAt = 0;
    return false;
  }
  if (ev === 'up') {
    state.down = false;
    return false;
  }
  if (ev !== 'down' || state.down) return false; // 按住重复 down 不算第二下
  state.down = true;
  if (state.armed && nowMs - state.lastDownAt <= gap) {
    state.armed = false; state.lastDownAt = 0;
    return true;
  }
  state.armed = true;
  state.lastDownAt = nowMs;
  return false;
}
