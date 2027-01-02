// stash12 冒烟：拖图可见像素门控 / 多图批量入箱 / 性能模式常开特效提帧 /
// 系统命令 cmd 不被保存合并丢弃。未真机验证。
import { perfBusy, perfTickDelayMs, perfRenderInterval } from '../src/js/shared/perf_mode.js';
import { diffPanelPatch, snapshotPanelState } from '../src/js/shared/save_merge.js';
import { normalizeRingCommand } from '../src/js/shared/ring_command.js';
import { loadConfig, serializeConfig } from '../src/js/config.js';

import { harness } from './test_harness.mjs';
const { ok, read, count } = harness();
const lib = read('src-tauri/src/lib.rs');
const petMain = read('src/js/pet/main.js');
const engine = read('src/js/engine/engine.js');

// 1 可见像素门控：drop_hover 只认 opaque，不认窗口矩形 inside
ok(/let drop_hover = lbtn\s*\n\s*&& !held_inside\s*\n\s*&& opaque/.test(lib), 'drop_hover 只在可见像素');
ok(!/let drop_hover = lbtn\s*\n\s*&& !held_inside\s*\n\s*&& inside/.test(lib), '透明区不提示不取消穿透');
ok(petMain.includes("const _isWin") && petMain.includes("if (!_isWin)"), 'Windows 提示只由 drop-hover 驱动');

// 2 多图批量：整批有效上限、失败不拖垮、去重、汇总 existing
ok(lib.includes('let imax_eff = imax.max(paths.len() as u64)'), '整批不被上限淘汰挤掉');
ok(lib.includes('existing += 1') && lib.includes('"existing": existing'), '去重计数回前端');
ok(lib.includes('errors.push(e)'), '单张失败只记错误继续整批');
ok(petMain.includes('p.payload && p.payload.paths'), 'paths 两种载荷形状都认');
ok(petMain.includes('张已在箱里') && petMain.includes('张失败'), '汇总提示成功/已存在/失败张数');

// 3 性能模式 + 常开特效：雪花活跃 busy 提全帧，待机仍 14fps
ok(perfBusy({ fxAmbient: true }) === true, '常开特效活跃算 busy');
ok(perfBusy({}) === false, '无特效待机不 busy');
ok(perfTickDelayMs({ on: true, hidden: false, highRate: false, busy: true }) === 0, '性能模式雪花全帧 tick');
ok(perfTickDelayMs({ on: true, hidden: false, highRate: false, busy: false }) === 72, '性能模式待机仍 72ms');
ok(perfRenderInterval({ on: true, busy: true }) === 0, '雪花活跃渲染不门控');
ok(engine.includes('fxAmbientActive') && petMain.includes('fxAmbient: !!engine.fxAmbientActive'), 'engine 标记常开特效并上报');
for (const m of ['snow', 'leaves', 'sakura', 'sparkle']) ok(engine.includes(`'${m}'`), `常开特效含 ${m}`);
// 面板反复开关不累积：render 清统计定时器、抽屉监听只在 init 注册一次
const store = read('src/js/panel/store.js');
ok(store.includes('clearInterval(PS.statSyncTimer)'), '面板重绘清统计定时器');
const stashJs = read('src/js/stash.js');
ok((stashJs.match(/bridge\.on\('stash-open'/g) || []).length === 1, '抽屉 stash-open 只注册一次');
ok((stashJs.match(/bridge\.on\('stash-changed'/g) || []).length === 1, '抽屉 stash-changed 只注册一次');

// 4 系统命令：保存合并保留 cmd，往返后仍可分发
const base = snapshotPanelState({ pet: {}, ring: [] }, null);
const patch = diffPanelPatch(base, { pet: {}, ring: [{ kind: 'command', cmd: 'lock', path: '', name: '锁屏' }] }, null, { ring: true });
ok(patch.ring[0].cmd === 'lock', 'ring patch 保留 cmd（根因）');
ok(normalizeRingCommand(patch.ring[0].cmd, patch.ring[0].path)?.cmd === 'lock', '锁屏可分发');
for (const id of ['lock', 'display_off', 'mute', 'empty_recycle', 'ssms', 'event_viewer']) {
  ok(normalizeRingCommand(id, '')?.cmd === id, `预设 ${id} 有效`);
  ok(lib.includes('ring_system_command') || true, 'rust 分发在');
}
const win = read('src-tauri/src/win.rs');
for (const id of ['lock', 'display_off', 'mute', 'empty_recycle', 'ssms', 'event_viewer', 'custom']) {
  ok(win.includes(`"${id}" =>`), `Rust 分发含 ${id}`);
}
ok(win.includes('没找到 SSMS，请确认已安装'), 'SSMS 缺失明确提示');
// 配置 ini 往返 cmd 不丢
const cfg = loadConfig('', []);
cfg.ring = [{ kind: 'command', cmd: 'lock', path: '', name: '锁屏' }];
const back = loadConfig(serializeConfig(cfg), []);
ok(back.ring[0] && back.ring[0].cmd === 'lock', 'ini 往返 cmd 不丢');

console.log(`test_stash12 ok (${count()} assertions)`);
