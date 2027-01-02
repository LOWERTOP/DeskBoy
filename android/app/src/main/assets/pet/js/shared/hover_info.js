// 悬停系统信息窗：静止悬停计时状态机（纯函数，可单测）
// 规则：悬停静止达到阈值才打开；移动/拖拽/互动/全屏/隐藏/圆环重置或关闭；
// 移开大壮且不在信息窗上、或点击大壮关闭。采样只在窗口显示期间（窗口 JS 控制）。
export function normalizeHoverSecs(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 3;
}
export function createHoverInfoState() {
  return { stillSince: 0, lastX: null, lastY: null, open: false };
}
// 输入一帧观测，返回 'open' | 'close' | null，并原地更新 state
export function stepHoverInfo(state, obs) {
  const { t, inside, x, y, enabled, blocked, clicked, overInfo, threshold } = obs;
  if (state.open) {
    if (!enabled || blocked || clicked || (!inside && !overInfo)) {
      state.open = false; state.stillSince = 0; state.lastX = null; state.lastY = null;
      return 'close';
    }
    return null;
  }
  if (!enabled || blocked || clicked || !inside) {
    state.stillSince = 0; state.lastX = null; state.lastY = null;
    return null;
  }
  if (state.lastX === null || Math.hypot(x - state.lastX, y - state.lastY) > 8) {
    state.lastX = x; state.lastY = y; state.stillSince = t;
    return null;
  }
  if (t - state.stillSince >= normalizeHoverSecs(threshold)) {
    state.open = true;
    return 'open';
  }
  return null;
}
/** 系统信息采样视图：首次无基线/事件竞态显示计算中，连续失败>=3 才报失败。 */
export function sysinfoSampleView(failCount, hasData) {
  if (hasData) return 'data';
  return failCount >= 3 ? 'failed' : 'loading';
}
/** 长按脑袋分发：互动开走按压互动；互动关（总开关或按压关）桌面长按与身体一致出圆环
 * （设置从圆环中心进，kaiwen 2026-12-30 纠正，不再直接开设置），安卓不变。 */
export function headHoldAction({ desktop, interactEnabled, pressEnabled }) {
  if (!desktop) return null;
  return interactEnabled && pressEnabled ? 'press' : 'ring';
}
/** 电池行文案：电量% + 是否接通电源；无电池台式机显示无电池/交流电不报错。 */
export function batteryLabel(d) {
  const s = d && typeof d === 'object' ? d : {};
  const pct = Number(s.battery_pct);
  if (!s.battery_present || !Number.isFinite(pct)) {
    return s.battery_ac ? '无电池 · 交流电' : '无电池';
  }
  const p = `${Math.round(pct)}%`;
  if (s.battery_charging) return `${p} · 充电中（已接通电源）`;
  if (s.battery_ac) return `${p} · 已接通电源（未充电）`;
  return `${p} · 电池供电（未接电源）`;
}
export function formatBytes(n) {
  if (n === null || n === undefined) return '--';
  const v = Number(n);
  if (!Number.isFinite(v) || v < 0) return '--';
  if (v < 1024) return `${Math.round(v)} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let u = -1; let x = v;
  while (x >= 1024 && u < units.length - 1) { x /= 1024; u++; }
  return `${x >= 100 ? x.toFixed(0) : x.toFixed(1)} ${units[u]}`;
}
export function formatRate(n) {
  if (n === null || n === undefined) return '--';
  const v = Number(n);
  return Number.isFinite(v) && v >= 0 ? `${formatBytes(v)}/s` : '--';
}
/** 网络速率口径（stash20，与 win.rs net_octets 同规则，改一处同步另一处）：
 * 汇总所有活动物理网卡。数据源 GetIfTable2/MIB_IF_ROW2：operStatus=1 为
 * IfOperStatusUp（注意旧 GetIfTable/MIB_IFROW 的 dwOperStatus 是另一套枚举，
 * Connected=4/Operational=5、1=Unreachable，误用 ==1 会把真实网卡全过滤掉，
 * 这正是此前发送/接收恒 0 的根因）。排除回环（type=24）与虚拟/隧道/过滤接口
 * （hardware=false 或 filter=true，如 Clash TUN/VPN/WSL/Hyper-V 虚拟交换机，
 * 否则与物理网卡重复计数）；若无任何硬件网卡合格（个别虚拟化环境），退回
 * 汇总活动非回环非过滤接口，避免再次恒 0。计数器为 64 位累计字节。 */
export function isCountedInterface(r, fallback = false) {
  if (!r || Number(r.operStatus) !== 1 || Number(r.type) === 24 || r.filter) return false;
  return !!r.hardware || !!fallback;
}
export function selectCountedInterfaces(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const hw = list.filter(r => isCountedInterface(r, false));
  return hw.length ? hw : list.filter(r => isCountedInterface(r, true));
}
/** 汇总累计收/发字节；无合格网卡返回 null（无速率），不返回 0 冒充无流量。 */
export function sumInterfaceOctets(rows) {
  const sel = selectCountedInterfaces(rows);
  if (!sel.length) return null;
  let inn = 0; let out = 0;
  for (const r of sel) { inn += Number(r.inOctets) || 0; out += Number(r.outOctets) || 0; }
  return { inn, out };
}
/** 两样本差分速率（字节/秒）：无基线/计数器回退（网卡重置）/间隔异常返回 null。
 * dt<=0.2 太密差分噪声大；dt>5 说明窗口关闭或休眠后基线过期，只重建基线，
 * 不拿长间隔把速率摊薄成近 0。 */
export function netRate(prev, cur, dtSecs) {
  if (prev == null || cur == null || dtSecs == null) return null;
  const p = Number(prev); const c = Number(cur); const dt = Number(dtSecs);
  if (!Number.isFinite(p) || !Number.isFinite(c) || !Number.isFinite(dt)) return null;
  if (dt <= 0.2 || dt > 5 || c < p) return null;
  return (c - p) / dt;
}
/** 网络行文案：首帧/重开窗无基线（null）先显示计算中，连续多帧仍无数据才 --。 */
export function formatNetRate(n, nullStreak = 0) {
  if (n === null || n === undefined || !Number.isFinite(Number(n)) || Number(n) < 0) {
    return nullStreak <= 2 ? '计算中…' : '--';
  }
  return formatRate(n);
}
