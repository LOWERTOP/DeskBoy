// 配置落盘节流纯逻辑（零 DOM 依赖，供 pet/main 与单元测试共用）
//
// 背景（Dev.77 fix3 + 修复C）：pet.ini 在 exe 同目录（桌面上就是桌面文件夹）时，
// 每次 tmp+rename 原子写都会触发 Explorer 刷新桌面（绿条/进度条），Ctrl 多选被打断。
// 写盘源与降频：
// - 陪伴统计原每 20 秒置 dirty（静置 180 次/小时）→ 降到 300 秒（12 次/小时），
//   正常退出时强制落盘仍把累计秒数写走，崩溃/断电最多丢最近 5 分钟统计。
// - 真配置变化（位置/设置/动作）原 1.2 秒节流，连续变化时最高约 0.83 次/秒
//   （3000 次/小时）→ 合并到至少 2 秒间隔批量落盘（最高 0.5 次/秒、1800 次/小时），
//   窗口内的多次变化只写一次最新快照；退出走强制落盘，不等窗口、不丢配置。
// - 内容没变不写：序列化快照与上次成功落盘相同直接跳过（Rust 侧合并后
//   与旧文件相同同样跳过），无变化时写盘次数为 0。
export const STAT_SAVE_INTERVAL_SEC = 300;
export const CONFIG_SAVE_THROTTLE_SEC = 2;

/** 陪伴统计是否到了该置 dirty 落盘的时刻（与旧 `curWall - statSaveAt > 20` 同口径，只换间隔）。 */
export function statSaveDue(curWall, statSaveAt, intervalSec = STAT_SAVE_INTERVAL_SEC) {
  const cur = Number(curWall);
  const at = Number(statSaveAt);
  const gap = Number(intervalSec);
  if (!Number.isFinite(cur) || !Number.isFinite(at) || !Number.isFinite(gap) || gap <= 0) return false;
  return cur - at > gap;
}

/**
 * 距上次实际写盘不足节流间隔时，本次落盘还要等多久（秒，0=立即写）。
 * 窗口内后续变化共用同一个定时器，到期只写一次最新快照即为合并批量落盘；
 * 从未写过（lastWriteSec 非有限数，如 -Infinity）立即写，不让首写等窗口。
 * 时钟回拨（now < lastWrite）时等待钳制到一个完整间隔，不无限推迟。
 */
export function persistDelaySec(nowSec, lastWriteSec, intervalSec = CONFIG_SAVE_THROTTLE_SEC) {
  const now = Number(nowSec);
  const last = Number(lastWriteSec);
  const gap = Number(intervalSec);
  if (!Number.isFinite(now) || !Number.isFinite(gap) || gap <= 0) return 0;
  if (!Number.isFinite(last)) return 0;
  const delay = gap - (now - last);
  return delay <= 0 ? 0 : Math.min(delay, gap);
}

/**
 * 本次序列化快照与上次成功落盘快照完全相同则跳过写盘：
 * dirty 可能被无实际变化的触发置上（布局轮询钳制回原位、重复 persist 等），
 * 内容没变就没必要 rename 一次 pet.ini 去刷新桌面。
 * lastSaved 为 null/空（本次运行还没成功写过）时不跳过，保证首写落地。
 */
export function snapshotUnchanged(snapshot, lastSaved) {
  return typeof snapshot === 'string' && snapshot.length > 0
    && typeof lastSaved === 'string' && snapshot === lastSaved;
}

/** 静置时仅由统计触发的写盘次数/小时（量化口径，测试与报告共用）。 */
export function statWritesPerHour(intervalSec = STAT_SAVE_INTERVAL_SEC) {
  const gap = Number(intervalSec);
  return Number.isFinite(gap) && gap > 0 ? 3600 / gap : 0;
}

/** 连续真配置变化时合并节流后的最高写盘次数/小时（量化口径，测试与报告共用）。 */
export function maxConfigWritesPerHour(intervalSec = CONFIG_SAVE_THROTTLE_SEC) {
  const gap = Number(intervalSec);
  return Number.isFinite(gap) && gap > 0 ? 3600 / gap : 0;
}
