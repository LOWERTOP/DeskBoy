// stash16：截图互动编辑期间保持不住 + 角色助手特效触发条件缺新事件。
// 根因：截图窗是全屏前台窗，触发全屏自动隐藏/吸附判定，守护被 hidden 挡住；
// 打字/听歌到期、互动恢复、提醒结束等未守卫路径也会在保持期切走动作。
// 特效触发：注册表已有 shot/power/lowbatt，但助手下拉硬编码旧清单漏了它们
// （及互动页已有的 unplug），选不到就等于没有。
import assert from 'node:assert'; import fs from 'node:fs'; import path from 'node:path';
import { createShotReactState, shotReactEvent, shotReactExpired, shotReactAllowed } from '../src/js/shared/shot_react.js';
import { FX_TRIGGERS, FX_TRIGGER_LABELS, fxRegionActive, isFxTrigger } from '../src/js/shared/micro_fx.js';
import { INTERACT_SWITCHES, INTERACT_ACTION_SLOTS, interactReturnStep, planInteractReturn } from '../src/js/shared/interact_logic.js';
import { harness } from './test_harness.mjs';
const { ok, rd, count } = harness();

const main = rd('src/js/pet/main.js'); const reactions = rd('src/js/pet/reactions.js');
const interact = rd('src/js/pet/interact.js'); const engine = rd('src/js/engine/engine.js');
const geometry = rd('src/js/calibrator/geometry.js'); const calib = rd('src/calibrator.html');
const lib = rd('src-tauri/src/lib.rs'); const win = rd('src-tauri/src/win.rs'); const mac = rd('src-tauri/src/mac.rs');

// 1 截图保持状态序列：开编辑不切回（自动隐藏不挡）、关窗保持再切回
const st = createShotReactState();
shotReactEvent(st, 'start', 100, 3);
ok(st.active && st.editing && !shotReactExpired(st, 99999), '编辑期间永不到期');
const cfg = { enabled: 1, shot: 1, power: 1, unplug: 1, lowbatt: 1 };
const base = { isMain: true, ready: true, editing: true };
ok(shotReactAllowed(cfg, { ...base, hidden: true, autoHidden: true }, 'shot'),
  '编辑期全屏自动隐藏不挡守护（stash16 根因）');
ok(!shotReactAllowed(cfg, { ...base, hidden: true, autoHidden: true, editing: false }, 'shot'),
  '非编辑期隐藏仍挡');
ok(!shotReactAllowed(cfg, { ...base, remind: true }, 'shot'), '提醒优先级不回归');
ok(!shotReactAllowed(cfg, { ...base, dragging: true }, 'shot'), '拖拽优先级不回归');
ok(!shotReactAllowed(cfg, { ...base, phys: true }, 'shot'), '抛飞优先级不回归');
shotReactEvent(st, 'end', 200, 3);
ok(!st.editing && st.until === 203 && !shotReactExpired(st, 202.9) && shotReactExpired(st, 203),
  '关窗后按阈值保持 3 秒再切回');
shotReactEvent(st, 'start', 201, 3);
ok(st.editing && !shotReactExpired(st, 99999), '保持期内重开截图续编辑保持');
// 电源/低电/拔电按本类开关判，不被截图开关误挡（updateReact 传 kind）
ok(shotReactAllowed({ enabled: 1, shot: 0, power: 1 }, { isMain: true, ready: true }, 'power'),
  '截图开关关不挡接通电源保持');
ok(shotReactAllowed({ enabled: 1, shot: 0, lowbatt: 1 }, { isMain: true, ready: true }, 'lowbatt'),
  '截图开关关不挡电量低保持');
ok(!shotReactAllowed({ enabled: 1, unplug: 0 }, { isMain: true, ready: true }, 'unplug'),
  '拔电开关关不保持');
ok(reactions.includes('shotReactAllowed(reactCfg(), reactFlags(), r.kind)'), '守护按本类开关判定');
ok(reactions.includes("kind === 'shot' && S.autoHidden"), '自动隐藏不挡截图触发');
ok(main.includes('shotEditing') && main.includes('!shotEditing'), '编辑期不因截图窗自动隐藏');

// 2 抢占不夺：打字/听歌到期、互动恢复、提醒结束在保持期不切走
ok(main.includes("typingAct && engine.act === typingAct && !(S.react && S.react.active)"),
  '打字到期保持期不切走');
ok(main.includes("hoverAct && engine.act === hoverAct && !(S.react && S.react.active)"),
  '害羞到期保持期不切走');
ok(reactions.includes("engine.act === musicAct && !S.hoverPreview && !(S.react && S.react.active)"),
  '听歌停止保持期不切走');
ok(reactions.includes('if (!(S.react && S.react.active)) engine.setAction(pickUserLoopAction()'),
  '提醒结束保持期不切日常轮换');
const plan = planInteractReturn(null, 'idle-act', 'poke-act', 5);
ok(interactReturnStep(plan, 'shot-act', { waitOnly: true }) === 'wait',
  '保持期互动恢复延后不丢弃');
ok(interactReturnStep(plan, 'poke-act', {}) === 'restore', '保持结束互动恢复回原动作');
ok(interact.includes('S.react && S.react.active'), '互动恢复等待含截图/电源保持');
// Rust：自家截图窗不算全屏前台、不做吸附跟随
ok(!win.includes('is_shot_hwnd') && !mac.includes('is_shot_hwnd') && !lib.includes('is_shot_hwnd'),
  'stash32 is_shot_hwnd 已删（编辑期判定单源 shot_editing）');
ok(win.includes('pub fn shot_editing()') && lib.includes('pub fn shot_editing()'), 'shot_editing win+桩齐');
ok(lib.includes('if platform::shot_editing() {\n                continue;'), '吸附/全屏轮询编辑期整轮跳过截图窗');
// 抓屏后才切的既有口径保留（不污染截图）
ok(lib.indexOf('capture_screen') < lib.indexOf('"phase": "start"'), '抓屏完成后才发截图互动 start');

// 3 特效触发清单与事件注册表对账（防再漏）：助手下拉 == FX_TRIGGERS 全集
const selBlock = calib.match(/<select id="fxTrigger"[\s\S]*?<\/select>/);
ok(!!selBlock, '助手特效触发下拉存在');
const opts = [...selBlock[0].matchAll(/<option value="([^"]+)">/g)].map(m => m[1]);
ok(JSON.stringify([...opts].sort()) === JSON.stringify([...FX_TRIGGERS].sort()),
  `下拉选项与触发注册表一致（下拉 ${opts.length} / 注册表 ${FX_TRIGGERS.length}）`);
ok(JSON.stringify(Object.keys(FX_TRIGGER_LABELS).sort()) === JSON.stringify([...FX_TRIGGERS].sort()),
  '触发标签与注册表一致');
// 互动页全部事件都在触发清单里（开关类事件 + 动作槽位，angry 对应 warn）
const switchEvents = INTERACT_SWITCHES.filter(k => !['enabled', 'escalate', 'bubble',
  'particles', 'fxEmotion', 'fxAmbient', 'fxFeedback'].includes(k));
for (const ev of switchEvents) ok(FX_TRIGGERS.includes(ev), `互动事件 ${ev} 可选为特效触发`);
for (const slot of INTERACT_ACTION_SLOTS) {
  const trig = slot === 'angry' ? 'warn' : slot;
  ok(FX_TRIGGERS.includes(trig), `互动槽位 ${slot} 对应触发 ${trig}`);
}
const bindingKeys = [...rd('src/js/character.js').matchAll(/\{ key: '([^']+)', label:/g)].map(m => m[1]);
for (const key of ['shot', 'power', 'lowbatt', 'typing', 'music']) {
  ok(bindingKeys.includes(key) && FX_TRIGGERS.includes(key),
    `绑定槽位 ${key} 在触发清单`);
}
// 旧触发值不丢
for (const old of ['always', 'pet', 'poke', 'press', 'warn', 'cry', 'body', 'click',
  'land', 'drag', 'remind', 'doze', 'music', 'typing']) {
  ok(isFxTrigger(old), `旧触发值 ${old} 保留`);
}
// 运行时选了新触发就真触发
for (const t of ['shot', 'power', 'unplug', 'lowbatt']) {
  ok(fxRegionActive({ enabled: true, mode: 'hearts', trigger: t }, { [t]: true }) === true,
    `${t} 触发特效显示`);
  ok(fxRegionActive({ enabled: true, mode: 'hearts', trigger: t }, { [t]: false }) === false,
    `非 ${t} 不显示`);
}
ok(engine.includes("unplug: st.unplug === true || on('unplug')"), '引擎触发信号含拔电');
ok(main.includes("unplug: !!(S.react && S.react.active && S.react.kind === 'unplug')"),
  '主循环同步拔电触发状态');
ok(reactions.includes("unplug: 'unplug'"), '拔电事件发拔电特效信号');
// 未知触发值不清（往返保存保留）
ok(geometry.includes("typeof r.trigger === 'string' && r.trigger) out.trigger = r.trigger"),
  '未知触发值读入保留');
ok(geometry.includes("!(typeof reg.trigger === 'string' && reg.trigger)"),
  '未知触发值编辑保存不覆盖');

console.log(`PASS test_stash16 (${count()} assertions)`);
