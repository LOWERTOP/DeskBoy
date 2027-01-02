// 电源互动（stash8）：接通电源 / 拔电源 / 电量低的纯跃迁判定。
// Rust 侧 30 秒低频采样发 power-state（无高频轮询），JS 在此判定只触发一次：
// - 插电（电池->交流电）触发 power；拔电触发 unplug（开关默认关，避免吵）；
// - 电量跌破阈值且未接电源触发 lowbatt，同一放电周期不重复，
//   充电回升到阈值以上（或接通电源）后重置，下次跌破再提醒；
// - 首次采样不报插/拔（启动时已插电不算事件），但已低电量会提醒一次；
// - 无电池台式机（present=false / 数据缺失）永不触发、不报错。

export const LOWBATT_PCT_DEFAULT = 20;
/** 低电量阈值（%）：只防无效值，上限用户自设不钳制。 */
export function normalizeLowbattPct(v) {
  const n = Number(v);
  return (Number.isFinite(n) && n > 0) ? n : LOWBATT_PCT_DEFAULT;
}

export function createPowerState() {
  return { known: false, ac: false, lowFired: false };
}

/**
 * 输入一次采样 {present, ac, pct}，返回事件数组（'power'|'unplug'|'lowbatt'），
 * 原地更新 state。opts: {threshold, unplugEnabled}。
 */
export function stepPower(state, sample, opts = {}) {
  const events = [];
  const s = sample && typeof sample === 'object' ? sample : {};
  const pct = Number(s.pct);
  if (!s.present || typeof s.ac !== 'boolean' || !Number.isFinite(pct)) {
    state.known = false;
    state.lowFired = false;
    return events;
  }
  const thr = normalizeLowbattPct(opts.threshold);
  const ac = s.ac;
  if (!state.known) {
    state.known = true;
    state.ac = ac;
    if (!ac && pct < thr && !state.lowFired) {
      state.lowFired = true;
      events.push('lowbatt');
    }
    return events;
  }
  if (ac && !state.ac) {
    events.push('power');
    state.lowFired = false; // 接通电源重置低电量周期
  } else if (!ac && state.ac) {
    if (opts.unplugEnabled) events.push('unplug');
    else if (pct < thr && !state.lowFired) {
      state.lowFired = true;
      events.push('lowbatt');
    }
  }
  state.ac = ac;
  if (pct >= thr) {
    state.lowFired = false; // 回升过阈值重置
  } else if (!ac && !state.lowFired && !events.includes('unplug')) {
    state.lowFired = true;
    events.push('lowbatt');
  }
  return events;
}
