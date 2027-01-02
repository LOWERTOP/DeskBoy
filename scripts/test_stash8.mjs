// stash8：截图互动 + 接通电源/电量低互动 + 信息窗电池电量/电源状态
import assert from 'node:assert'; import fs from 'node:fs'; import path from 'node:path';
import { createShotReactState, shotReactEvent, shotReactExpired, shotReactAllowed, resolveShotAction, normalizeShotHold } from '../src/js/shared/shot_react.js';
import { createPowerState, stepPower, normalizeLowbattPct } from '../src/js/shared/power_react.js';
import { batteryLabel } from '../src/js/shared/hover_info.js';
import { normalizeInteractConfig, interactAllowed, mergeStatSnapshot } from '../src/js/shared/interact_logic.js';
import { loadConfig, serializeConfig } from '../src/js/config.js';
import { FX_TRIGGERS, fxRegionActive } from '../src/js/shared/micro_fx.js';
import { harness } from './test_harness.mjs';
const { ok, rd, count } = harness();

const lib = rd('src-tauri/src/lib.rs'); const win = rd('src-tauri/src/win.rs');
const main = rd('src/js/pet/main.js'); const reactions = rd('src/js/pet/reactions.js');
const panel = rd('src/js/panel/page_interact.js'); const sys = rd('src/js/sysinfo.js');

// 1 截图状态序列：start 编辑保持不到期，end 后 hold 到期，重复 start 续保持
const st = createShotReactState();
shotReactEvent(st, 'start', 100, 3);
ok(st.active && st.editing && !shotReactExpired(st, 9999), '编辑期间保持不到期');
shotReactEvent(st, 'end', 110, 3);
ok(!st.editing && st.until === 113 && !shotReactExpired(st, 112.9) && shotReactExpired(st, 113), '关窗后保持3秒到期');
shotReactEvent(st, 'end', 111, 3);
ok(st.until === 113, '迟到 end 不延长');
shotReactEvent(st, 'start', 112, 3);
ok(st.editing && !shotReactExpired(st, 9999), '重开截图续编辑保持');
shotReactEvent(st, 'cancel', 120, 3);
ok(!st.active && !st.editing, 'cancel 清零');
ok(normalizeShotHold(999) === 999 && normalizeShotHold(0) === 3 && normalizeShotHold('x') === 3, '保持时长不钳制只防无效');

// 2 未绑不切、覆盖优先、开关关不触发、硬状态抑制
const has = id => ['surprise', 'laugh'].includes(id);
ok(resolveShotAction('', { shot: 'surprise' }, has) === 'surprise', '跟随角色绑定');
ok(resolveShotAction('laugh', { shot: 'surprise' }, has) === 'laugh', '用户覆盖优先');
ok(resolveShotAction('', {}, has) === null, '未绑不切不回退默认');
ok(resolveShotAction('gone', { shot: 'gone' }, has) === null, '绑定动作不存在不切');
const baseFlags = { isMain: true, ready: true };
ok(shotReactAllowed({ enabled: 1, shot: 1 }, baseFlags, 'shot'), '开关开允许');
ok(!shotReactAllowed({ enabled: 1, shot: 0 }, baseFlags, 'shot'), '截图开关关不触发');
ok(!shotReactAllowed({ enabled: 0, shot: 1 }, baseFlags, 'shot'), '总开关关不触发');
ok(!shotReactAllowed({ enabled: 1, power: 1, shot: 0 }, baseFlags, 'power') === false, '电源开关独立于截图开关');
ok(!shotReactAllowed({ enabled: 1, shot: 1 }, { ...baseFlags, remind: true }, 'shot'), '提醒抑制');
ok(!shotReactAllowed({ enabled: 1, shot: 1 }, { ...baseFlags, dragging: true }, 'shot'), '拖拽抑制');
ok(!shotReactAllowed({ enabled: 1, shot: 1 }, { isMain: false, ready: true }, 'shot'), '额外大壮不响应');
ok(!interactAllowed({ enabled: 1, shot: 0 }, 'shot', { isMain: true, ready: true }), 'interactAllowed 截图开关');
ok(normalizeInteractConfig(null).unplug === 0, '拔电源默认关');
ok(normalizeInteractConfig(null).shot === 1 && normalizeInteractConfig(null).power === 1
  && normalizeInteractConfig(null).lowbatt === 1, '截图/电源/低电量默认开');

// 3 电源跃迁只触发一次、低电量不重复、充电重置、拔电默认不报
const ps = createPowerState();
const S = (ac, pct) => ({ present: true, ac, pct });
ok(stepPower(ps, S(false, 80), {}).length === 0, '首次采样不报事件');
ok(stepPower(ps, S(true, 80), {}).join() === 'power', '插电触发一次');
ok(stepPower(ps, S(true, 85), {}).length === 0, '持续接通不重复');
ok(stepPower(ps, S(false, 85), {}).length === 0, '拔电默认关不报');
ok(stepPower(ps, S(false, 19), { threshold: 20 }).join() === 'lowbatt', '跌破20触发低电量');
ok(stepPower(ps, S(false, 15), { threshold: 20 }).length === 0, '同一放电周期不重复');
ok(stepPower(ps, S(true, 15), { threshold: 20 }).join() === 'power', '低电量时插电报接通');
ok(stepPower(ps, S(true, 25), { threshold: 20 }).length === 0, '充电回升过阈值重置');
ok(stepPower(ps, S(false, 25), { threshold: 20 }).length === 0, '回升后拔电未低不报');
ok(stepPower(ps, S(false, 18), { threshold: 20 }).join() === 'lowbatt', '重置后再次跌破再提醒');
const ps2 = createPowerState();
stepPower(ps2, S(true, 90), { unplugEnabled: true });
ok(stepPower(ps2, S(false, 90), { unplugEnabled: true }).join() === 'unplug', '拔电开关开才报');
const ps3 = createPowerState();
ok(stepPower(ps3, S(false, 10), { threshold: 20 }).join() === 'lowbatt', '启动已低电量提醒一次');
ok(stepPower(createPowerState(), { present: false, ac: true, pct: null }, {}).length === 0, '无电池台式机不触发');
ok(normalizeLowbattPct(150) === 150 && normalizeLowbattPct(0) === 20, '低电量阈值不钳制只防无效');

// 4 电池文案：电量+电源状态四态
ok(batteryLabel({ battery_present: true, battery_pct: 85, battery_ac: true, battery_charging: true }).includes('85%')
  && batteryLabel({ battery_present: true, battery_pct: 85, battery_ac: true, battery_charging: true }).includes('充电中'), '充电中');
ok(batteryLabel({ battery_present: true, battery_pct: 100, battery_ac: true, battery_charging: false }).includes('已接通电源（未充电）'), '满电接通未充电');
ok(batteryLabel({ battery_present: true, battery_pct: 40, battery_ac: false, battery_charging: false }).includes('电池供电'), '电池供电');
ok(batteryLabel({ battery_present: false, battery_ac: true, battery_pct: null }) === '无电池 · 交流电', '台式机无电池交流电');
ok(sys.includes('batteryLabel(d)'), '信息窗电池行常显');

// 5 特效触发可选截图/接通电源/电量低
for (const t of ['shot', 'power', 'lowbatt']) ok(FX_TRIGGERS.includes(t), `特效触发 ${t}`);
ok(fxRegionActive({ enabled: true, mode: 'hearts', trigger: 'shot' }, { shot: true }) === true, '截图触发特效生效');
ok(fxRegionActive({ enabled: true, mode: 'hearts', trigger: 'shot' }, { shot: false }) === false, '非截图不显示');
ok(fxRegionActive({ enabled: true, mode: 'hearts', trigger: 'lowbatt' }, { lowbatt: true }) === true, '电量低触发特效');

// 6 配置往返：shot_hold/power_hold/lowbatt_pct/统计不钳制不丢
const cfg = loadConfig('[pet]\nshot_hold=999\npower_hold=88\nlowbatt_pct=35\n[stat]\nshots=7\npower=2\nlowbatt=1\n', []);
ok(cfg.pet.shot_hold === 999 && cfg.pet.power_hold === 88 && cfg.pet.lowbatt_pct === 35, '阈值读入不钳制');
ok(cfg.stat.shots === 7 && cfg.stat.power === 2 && cfg.stat.lowbatt === 1, '统计读入');
const ser = serializeConfig(cfg);
ok(ser.includes('shot_hold = 999') && ser.includes('lowbatt_pct = 35') && ser.includes('shots = 7'), '序列化保留');
ok(mergeStatSnapshot({ date: 'd', shots: 5 }, { date: 'd', shots: 3 }).shots === 5, '统计合并取大不回退');

// 7 接线：Rust 统一事件/30秒采样、前端监听、冲突抑制、面板桌面专属
ok(lib.includes('"shot-react"') && lib.includes('"phase": "start"') && lib.includes('"phase": "end"'), 'Rust 截图事件 start/end');
ok(lib.includes('spawn_power_watch') && lib.includes('stash26 提速'), '电源2秒采样变化即发（stash26）');
ok(win.includes('pub fn power_state') && win.includes('battery_flag & 8'), 'Windows 充电位判定');
ok(main.includes("bridge.on('shot-react'") && main.includes("bridge.on('power-state'"), '主宠监听事件');
ok(main.includes('updateReact(t, busy)'), '主循环守护');
ok(reactions.includes("S.react.kind === 'shot' && kind !== 'shot'"), '电源事件不抢截图');
ok(reactions.includes('if (S.react && S.react.active) return; // 截图/电源互动优先'), '打字让路');
ok(panel.includes('DESKTOP_ONLY_SWITCHES') && panel.includes('id="shot-hold"')
  && panel.includes('id="lowbatt-pct"') && panel.includes('截图动作'), '面板开关/阈值/映射桌面专属');

console.log(`PASS test_stash8 (${count()} assertions)`);
