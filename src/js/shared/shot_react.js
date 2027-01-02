// 截图互动（stash8）：按下截图与打字/听歌同级切换动作的纯状态机。
// 阶段：idle -> editing（截图编辑期间保持）-> hold（结束后保持 shot_hold 秒）-> idle。
// 触发由 Rust start_shot 成功后统一发 shot-react 事件（快捷键/立即截图/圆环入口
// 都走 start_shot，抓屏完成才发，不污染截图本身）；close_shot 发 end
// （保存/复制/钉图/取消都走 close_shot）。

/** 截图结束保持时长（秒）：只防无效值，上限用户自设不钳制。 */
export const SHOT_HOLD_DEFAULT = 3;
export function normalizeShotHold(v) {
  const n = Number(v);
  return (Number.isFinite(n) && n > 0) ? n : SHOT_HOLD_DEFAULT;
}

export function createShotReactState() {
  return { active: false, editing: false, until: 0, actId: '' };
}

/**
 * 事件推进（原地更新并返回 state）：
 * start：进入编辑保持（重复 start=重开截图，继续保持不清 actId）；
 * end：编辑结束进入 hold，until = t + hold；非 editing 时 end 忽略（防迟到事件）；
 * cancel：开关关/隐藏等直接清零。
 */
export function shotReactEvent(state, event, t, hold) {
  if (event === 'start') {
    state.active = true;
    state.editing = true;
    state.until = 0;
  } else if (event === 'end') {
    if (state.active && state.editing) {
      state.editing = false;
      state.until = t + normalizeShotHold(hold);
    }
  } else if (event === 'cancel') {
    state.active = false;
    state.editing = false;
    state.until = 0;
    state.actId = '';
  }
  return state;
}

/** hold 到期判定：editing 期间永不到期。 */
export function shotReactExpired(state, t) {
  return !!(state && state.active && !state.editing && t >= state.until);
}

/**
 * 是否允许截图互动切动作（纯函数）：互动总开关+截图分项开关开、主宠、
 * 非隐藏/提醒/拖拽/抛飞/演出/偷看/预览。打字/听歌不抑制截图（截图优先，
 * 编辑期间键盘是标注快捷键）；提醒/拖拽等硬状态抑制，状态解除后 tick 补切。
 * 例外：截图编辑期（flags.editing）不被 hidden/autoHidden 挡——截图窗本身
 * 是全屏前台窗，会触发全屏自动隐藏，挡住守护就会在编辑中途丢保持（stash16）。
 */
export function shotReactAllowed(interact, flags = {}, kind = 'shot') {
  const c = interact && typeof interact === 'object' ? interact : {};
  if (!c.enabled || !c[kind]) return false;
  if (!flags.isMain || !flags.ready) return false;
  if ((flags.hidden || flags.autoHidden) && !(kind === 'shot' && flags.editing)) return false;
  if (flags.remind || flags.dragging || flags.phys || flags.show || flags.peek
    || flags.hoverPreview || flags.reloading) return false;
  return true;
}

/**
 * 截图动作解析：用户在互动页选的覆盖 > 角色 bindings.shot > null（未绑不切，
 * 只弹台词/特效/计数，绝不回退默认动作）。借用规则与头部互动槽位一致。
 */
export function resolveShotAction(override, bindings, hasAction) {
  const has = typeof hasAction === 'function' ? hasAction : () => false;
  if (override && has(override)) return override;
  const b = bindings && typeof bindings === 'object' ? bindings : {};
  if (b.shot && has(b.shot)) return b.shot;
  return null;
}
