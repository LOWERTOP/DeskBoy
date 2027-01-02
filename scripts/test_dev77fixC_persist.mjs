// 修复C: pet.ini 合并节流(至少2秒批量落盘,退出强制flush)。
// 原懒帧暂停接线部分已随 fix4 帧懒加载整体回退删除,此处只保留 persist 并断言懒钩子无残留。
import {
  CONFIG_SAVE_THROTTLE_SEC, persistDelaySec, maxConfigWritesPerHour,
  snapshotUnchanged,
} from '../src/js/shared/persist_logic.js';
import { harness } from './test_harness.mjs';
const { okName: ok, deepEq: eq, read, count } = harness();

// ---------- 合并节流纯逻辑 ----------
eq(CONFIG_SAVE_THROTTLE_SEC, 2, '合并节流间隔2s');
eq(persistDelaySec(100, -Infinity), 0, '从未写过立即写(首写不等窗口)');
eq(persistDelaySec(100, null), 0, 'lastWrite为空立即写');
eq(persistDelaySec(102, 100), 0, '满2s立即写');
eq(persistDelaySec(103, 100), 0, '超2s立即写');
eq(persistDelaySec(101, 100), 1, '差1s等1s');
eq(persistDelaySec(100.5, 100), 1.5, '差0.5s等1.5s');
eq(persistDelaySec(99, 100), 2, '时钟回拨等待钳制到一个间隔');
eq(persistDelaySec(NaN, 100), 0, '坏now不推迟');
eq(persistDelaySec(101, 100, 0), 0, '坏间隔不推迟');
eq(persistDelaySec(101, 100, 1.2), 0.19999999999999996, '旧1.2s口径可复现');

// ---------- 量化: 连续真变化最高写盘频率 ----------
eq(maxConfigWritesPerHour(1.2), 3000, '旧: 最高3000次/小时(0.83次/秒)');
eq(maxConfigWritesPerHour(), 1800, '新: 最高1800次/小时(0.5次/秒)');
ok(Math.abs(1 / CONFIG_SAVE_THROTTLE_SEC - 0.5) < 1e-9, '新最高0.5次/秒');

// 模拟调度器: 变化每0.1s一次持续60s,窗口内变化并入同一次落盘
function simulateWrites(intervalSec, seconds = 60) {
  const writes = [];
  let lastWrite = -Infinity;
  let pendingFlushAt = null;
  for (let i = 0; i < seconds * 10; i++) {
    const t = i / 10;
    if (pendingFlushAt !== null && t >= pendingFlushAt - 1e-9) {
      writes.push(pendingFlushAt);
      lastWrite = pendingFlushAt;
      pendingFlushAt = null;
    }
    const delay = persistDelaySec(t, lastWrite, intervalSec);
    if (delay <= 0) { writes.push(t); lastWrite = t; }
    else if (pendingFlushAt === null) pendingFlushAt = t + delay;
  }
  return writes;
}
const oldWrites = simulateWrites(1.2);
const newWrites = simulateWrites(CONFIG_SAVE_THROTTLE_SEC);
ok(oldWrites.length >= 49 && oldWrites.length <= 51,
  `旧1.2s: 60s连续变化约50次写盘(实际${oldWrites.length})`);
ok(newWrites.length >= 29 && newWrites.length <= 31,
  `新2s: 60s连续变化约30次写盘(实际${newWrites.length})`);
ok(newWrites.length < oldWrites.length * 0.65, '合并后写盘次数降到旧的六成左右');
for (let i = 1; i < newWrites.length; i++) {
  ok(newWrites[i] - newWrites[i - 1] >= 2 - 1e-9,
    `相邻写盘间隔>=2s(${newWrites[i - 1]}->${newWrites[i]})`);
}
// 无变化不写(快照相同跳过,双层: JS快照 + Rust merged==old)
ok(snapshotUnchanged('[pet]\nx = 1\n', '[pet]\nx = 1\n'), '无变化快照跳过写盘=0次');

// ---------- main 调度接线 ----------
const main = read('../src/js/pet/main.js');
ok(main.includes('export function persist(force = false)'), 'persist带force参数');
ok(main.includes('persistDelaySec(now(), lastWriteStartedAt)'), '合并窗口按上次实际写盘时刻计');
ok(main.includes('clearTimeout(persistTimer)'), 'force取消合并窗口定时器');
ok(main.includes('if (S.dirty) persist();'), 'tick只把dirty交给调度器');
ok(!main.includes('await persist();'), 'apply不再await落盘(不堵面板串行队列)');
const quitAt = main.indexOf('await persist(true);');
ok(quitAt >= 0 && quitAt < main.indexOf('await bridge.quit();'),
  '退出先强制落盘再quit,不丢合并窗口内配置');
const onceSlice = main.slice(main.indexOf('export async function persistOnce()'));
ok(onceSlice.indexOf('snapshotUnchanged(snapshot, lastSavedSnapshot)')
  < onceSlice.indexOf('bridge.saveConfig(snapshot)'), '相同快照在saveConfig前跳过');
ok(onceSlice.indexOf('lastWriteStartedAt = now();')
  < onceSlice.indexOf('bridge.saveConfig(snapshot)'), '实际写盘才占合并窗口');
const cfgRs = read('../src-tauri/src/config.rs');
ok(cfgRs.indexOf('if merged == old') < cfgRs.indexOf('ini.tmp'),
  'config.rs合并后相同不写tmp不rename');
ok(cfgRs.includes('跨卷'), 'config.rs记录tmp保留同目录原因(跨卷rename失败)');

// ---------- 懒加载回退: 暂停钩子无残留 ----------
for (const f of ['../src/js/pet/state.js', '../src/js/pet/seat.js', '../src/js/pet/main.js',
  '../src/js/engine/engine.js', '../src/js/anim_decoder.js']) {
  const src = read(f);
  ok(!src.includes('syncLazyPause') && !src.includes('setLazyPaused')
    && !src.includes('lazy_frames') && !src.includes('_lazyQueue')
    && !src.includes('decodeRest'), `${f} 无懒加载残留`);
}

console.log(`test_dev77fixC_persist: ${count()} passed`);
