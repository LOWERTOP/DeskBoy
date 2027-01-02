// Dev.77-fix3 回归：
// ①截图工具栏：无选区屏幕下方居中；框选拖动中/结束吸附选区下方跟随，
//   下方放不下才去选区上方，上下都不够钳制工作区底部（fix6 纠正 fix3 恒下方）。
// ②打字结束保持时长可调（默认 3 秒，旧写死 1.2；上限不钳制，pet.ini 往返）。
// ③默认流泪：助手虚拟泪珠选区可编辑；自定义 warn/cry 特效覆盖默认粒子。
// ④泪珠只属于勾选连戳哭泣(cry binding)的动作：其他动作不出现/不实化，
//   已实化未编辑的默认泪珠清理、真编辑过的保留。
import { computeToolbarPosition } from '../src/js/shared/shot_selection.js';
import { loadConfig, serializeConfig, normalizeTypingHold } from '../src/js/config.js';
import {
  defaultTearsRegion, defaultTearParticlesSuppressed, withDefaultTearsRegion,
  isUneditedDefaultTearsRegion, cleanUneditedDefaultTearsCfg,
} from '../src/js/shared/micro_fx.js';

import { harness } from './test_harness.mjs';
const { ok, eq, read, count } = harness();

// ---------- ① 工具栏跟随选区下方 ----------
const bar = { width: 560, height: 42 };
const mon = { left: 0, top: 0, width: 1920, height: 1080, work: { left: 0, top: 0, width: 1920, height: 1032 } };
const home = computeToolbarPosition(null, bar, mon, null, 10);
eq(home.slot, 'default-bottom', '无选区下方居中');
eq(home.left, (1920 - 560) / 2, '无选区水平居中');
eq(home.top, 1032 - 42 - 12, '无选区贴工作区下方避任务栏');
// 框选拖动中：选区从小到大，工具栏始终在选区下方 gap 处、右缘对齐选区，
// 鼠标位置（avoidPt）不影响位置、不跳上方、不回屏幕下方
for (const sel of [
  { left: 400, top: 100, right: 900, bottom: 300, width: 500, height: 200 },
  { left: 400, top: 100, right: 1200, bottom: 700, width: 800, height: 600 },
  { left: 100, top: 50, right: 1800, bottom: 900, width: 1700, height: 850 },
]) {
  for (const pt of [null, { x: sel.right, y: sel.bottom }, { x: 960, y: 990 }]) {
    const pos = computeToolbarPosition(sel, bar, mon, pt, 10);
    eq(pos.slot, 'sel-bottom', '框选拖动中吸附选区下方');
    eq(pos.top, sel.bottom + 10, '拖动中 top = 选区 bottom + gap（跟随）');
    eq(pos.left, sel.right - bar.width, '拖动中右缘对齐选区');
    ok(pos.top !== home.top || pos.left !== home.left, '拖动中不恒定屏幕下方');
  }
}
// 选区贴任务栏、下方放不下：改选区上方（仍右缘对齐），不压任务栏
const selCoverCenter = { left: 600, top: 600, right: 1320, bottom: 1032, width: 720, height: 432 };
const above = computeToolbarPosition(selCoverCenter, bar, mon, { x: 960, y: 1000 }, 10);
eq(above.slot, 'sel-top', '下方放不下才去选区上方');
eq(above.top, 600 - 10 - 42, '上方 top = 选区 top - gap - 栏高');
eq(above.left, 1320 - bar.width, '上方仍右缘对齐选区');
ok(above.top + bar.height <= 600, '上方不压选区');
// 选区覆盖整个下方行：同样去选区上方，水平钳制在屏内
const selCoverBottom = { left: 0, top: 700, right: 1920, bottom: 1032, width: 1920, height: 332 };
const up = computeToolbarPosition(selCoverBottom, bar, mon, null, 10);
eq(up.slot, 'sel-top', '下方整行被覆盖去选区上方');
eq(up.top, 700 - 10 - 42, '上方位置随选区 top');
ok(up.left + bar.width <= 1920 - 8, '右缘对齐钳制不出屏');
// 近全屏选区上下都放不下：钳制工作区底部（屏内可点、不压任务栏）
const selFull = { left: 0, top: 0, right: 1920, bottom: 1032, width: 1920, height: 1032 };
const clamped = computeToolbarPosition(selFull, bar, mon, null, 10);
eq(clamped.slot, 'sel-clamped', '近全屏钳制工作区底部');
eq(clamped.top, 1032 - 42 - 8, '钳制 top 在工作区内');
ok(clamped.top + bar.height <= 1032, '钳制不压任务栏');
// 框选结束（无 avoidPt）与拖动中同位置，保持选区下方不跳回屏幕下方
const selMid = { left: 400, top: 100, right: 1200, bottom: 700, width: 800, height: 600 };
const dragPos = computeToolbarPosition(selMid, bar, mon, { x: 1200, y: 700 }, 10);
const endPos = computeToolbarPosition(selMid, bar, mon, null, 10);
eq(endPos.left, dragPos.left, '结束与拖动中 left 一致');
eq(endPos.top, dragPos.top, '结束与拖动中 top 一致（保持选区下方）');
eq(endPos.slot, 'sel-bottom', '结束保持选区下方槽位');

// ---------- ② 打字保持时长 ----------
eq(normalizeTypingHold(undefined), 3, '默认 3 秒');
eq(normalizeTypingHold(0), 3, '0 回默认');
eq(normalizeTypingHold(-5), 3, '负数回默认');
eq(normalizeTypingHold('abc'), 3, '非数回默认');
eq(normalizeTypingHold(1.2), 1.2, '可调回旧值');
eq(normalizeTypingHold(600), 600, '上限不钳制');
eq(loadConfig('', []).pet.typing_hold, 3, '旧配置无字段默认 3');
eq(loadConfig('[pet]\ntyping_hold = 7.5\n', []).pet.typing_hold, 7.5, 'ini 读取');
eq(loadConfig('[pet]\ntyping_hold = -2\n', []).pet.typing_hold, 3, 'ini 坏值回默认');
const cfg = loadConfig('[pet]\ntyping_hold = 12\n', []);
ok(serializeConfig(cfg).includes('typing_hold = 12'), 'ini 写回往返');
const reactions = read('../src/js/pet/reactions.js');
ok(reactions.includes('normalizeTypingHold'), '运行时读配置时长');
ok(!reactions.includes('TYPING_HOLD'), '写死 1.2 常量已移除');
ok(read('../src/js/panel/page_interact.js').includes('typing-hold'), '互动页有可调输入（stash4 挪位）');

// ---------- ③ 默认流泪 ----------
const def = defaultTearsRegion();
eq(def.mode, 'tears', '默认流泪是泪珠选区');
eq(def.trigger, 'cry', '默认触发哭时');
eq(defaultTearParticlesSuppressed([]), false, '无选区不抑制（老行为）');
eq(defaultTearParticlesSuppressed([{ mode: 'sway', box: [0, 0, 1, 1] }]), false, '微动不抑制');
eq(defaultTearParticlesSuppressed([{ mode: 'hearts', trigger: 'pet' }]), false, '摸头特效不抑制');
eq(defaultTearParticlesSuppressed([{ mode: 'vein', trigger: 'warn' }]), true, '警告自定义覆盖默认流泪');
eq(defaultTearParticlesSuppressed([{ mode: 'steam' }]), true, '怒气蒸汽默认 warn 触发也覆盖');
eq(defaultTearParticlesSuppressed([{ mode: 'snow', trigger: 'cry' }]), true, '哭时自定义覆盖');
eq(defaultTearParticlesSuppressed([{ mode: 'tears', trigger: 'cry', enabled: false }]), true, '关掉默认泪珠即真关');
eq(defaultTearParticlesSuppressed([{ mode: 'tears', trigger: 'always' }]), true, '已有泪珠选区不叠粒子');
const withDef = withDefaultTearsRegion([{ mode: 'sway', box: [0, 0, 1, 1] }], true);
eq(withDef.length, 2, 'cry 动作助手补虚拟默认泪珠');
eq(withDef[1].mode, 'tears', '虚拟选区在末尾可选中');
eq(withDefaultTearsRegion([{ mode: 'vein', trigger: 'warn' }], true).length, 1, 'cry 动作已自定义不再补默认');
eq(withDefaultTearsRegion(Array.from({ length: 16 }, () => ({ mode: 'sway' })), true).length, 16, '选区满 16 不超限');
ok(read('../src/js/calibrator/geometry.js').includes('withDefaultTearsRegion'), '助手选区列表含默认泪珠');
ok(read('../src/js/pet/interact.js').includes('hasCustomWarnCryFx'), '粒子路径查自定义抑制');

// ---------- ④ 泪珠仅 cry 绑定动作 ----------
// 非 cry 动作不补虚拟选区（省略参数也按非 cry，fail-closed）
eq(withDefaultTearsRegion([{ mode: 'sway', box: [0, 0, 1, 1] }], false).length, 1, '非 cry 不补虚拟泪珠');
eq(withDefaultTearsRegion([]).length, 0, '未声明 cry 不补虚拟泪珠');
eq(withDefaultTearsRegion([], true).length, 1, 'cry 空选区补虚拟泪珠');
// 已实化未编辑默认泪珠的识别：标记+全默认才算，任一真编辑即保留
ok(isUneditedDefaultTearsRegion(defaultTearsRegion()), '默认泪珠识别为未编辑');
ok(!isUneditedDefaultTearsRegion({ ...defaultTearsRegion(), defaultFx: undefined }), '无标记不算默认实化（用户真配置）');
ok(!isUneditedDefaultTearsRegion({ ...defaultTearsRegion(), box: [0.1, 0.1, 0.5, 0.5] }), '改过位置算真编辑');
ok(!isUneditedDefaultTearsRegion({ ...defaultTearsRegion(), enabled: false }), '关掉算真编辑');
ok(!isUneditedDefaultTearsRegion({ ...defaultTearsRegion(), trigger: 'always', alwaysOn: true }), '改触发算真编辑');
ok(!isUneditedDefaultTearsRegion({ ...defaultTearsRegion(), amp: 9 }), '改幅值算真编辑');
ok(!isUneditedDefaultTearsRegion({ ...defaultTearsRegion(), period: 2.5 }), '改周期算真编辑');
ok(!isUneditedDefaultTearsRegion({ ...defaultTearsRegion(), angle: 15 }), '改角度算真编辑');
// 非 cry 列表剔除未编辑默认、保留真编辑与无标记泪珠
const sway = { mode: 'sway', box: [0, 0, 1, 1] };
eq(withDefaultTearsRegion([sway, defaultTearsRegion()], false).length, 1, '非 cry 剔除未编辑默认实化');
eq(withDefaultTearsRegion([sway, { ...defaultTearsRegion(), box: [0.1, 0.1, 0.5, 0.5] }], false).length, 2, '非 cry 保留真编辑泪珠');
eq(withDefaultTearsRegion([sway, { mode: 'tears', trigger: 'cry', box: [0.28, 0.06, 0.72, 0.38] }], false).length, 2, '非 cry 保留无标记泪珠');
eq(withDefaultTearsRegion([sway, { ...defaultTearsRegion(), enabled: false }], false).length, 2, '非 cry 保留关掉的泪珠');
// cry 动作已实化未编辑泪珠不重复补、仍可编辑（原样保留在列表）
const cryRegs = withDefaultTearsRegion([sway, defaultTearsRegion()], true);
eq(cryRegs.length, 2, 'cry 已实化不重复补虚拟');
eq(cryRegs[1].mode, 'tears', 'cry 实化泪珠仍在列表可编辑');
// 抑制判定：非 cry 未编辑默认不接管（默认粒子照常），cry 上算接管；自定义覆盖保留
eq(defaultTearParticlesSuppressed([defaultTearsRegion()], false), false, '非 cry 未编辑默认不抑制粒子');
eq(defaultTearParticlesSuppressed([defaultTearsRegion()]), false, '未声明 cry 未编辑默认不抑制');
eq(defaultTearParticlesSuppressed([defaultTearsRegion()], true), true, 'cry 未编辑默认接管（选区渲染）');
eq(defaultTearParticlesSuppressed([{ mode: 'vein', trigger: 'warn' }], false), true, '非 cry 自定义 warn 仍覆盖默认');
eq(defaultTearParticlesSuppressed([{ mode: 'snow', trigger: 'cry' }], false), true, '非 cry 自定义 cry 仍覆盖默认');
eq(defaultTearParticlesSuppressed([{ ...defaultTearsRegion(), enabled: false }], false), true, '非 cry 关掉的真泪珠仍抑制');
// 导出清理：未编辑默认剔除且 compat 字段同步，真编辑保留，无可清理原样返回
const cfgOnly = { enabled: true, mode: 'tears', amp: 6, period: 1.6, angle: 0, box: [0.28, 0.06, 0.72, 0.38], regions: [defaultTearsRegion()] };
const cleanedOnly = cleanUneditedDefaultTearsCfg(cfgOnly);
eq(cleanedOnly.regions.length, 0, '导出清理唯一未编辑默认泪珠');
eq(cleanedOnly.mode, undefined, '清理后 compat mode 不残留泪珠');
eq(cleanedOnly.box, undefined, '清理后 compat box 不残留');
eq(cleanedOnly.enabled, false, '清理后无选区配置关闭');
const cfgMixed = { enabled: true, mode: 'sway', box: [0.3, 0.55, 0.7, 0.98], regions: [sway, defaultTearsRegion()] };
const cleanedMixed = cleanUneditedDefaultTearsCfg(cfgMixed);
eq(cleanedMixed.regions.length, 1, '导出清理混合选区中的默认泪珠');
eq(cleanedMixed.mode, 'sway', '清理后 compat 同步剩余首选区');
const cfgEdited = { enabled: true, regions: [{ ...defaultTearsRegion(), box: [0.1, 0.1, 0.5, 0.5] }] };
eq(cleanUneditedDefaultTearsCfg(cfgEdited), cfgEdited, '真编辑泪珠导出原样保留');
const cfgList = { enabled: true, regions: [sway], list: [{ regions: [defaultTearsRegion()] }, { regions: [sway] }] };
eq(cleanUneditedDefaultTearsCfg(cfgList).list[0].regions.length, 0, '逐帧 list 内默认泪珠一并清理');
const cfgCompat = { enabled: true, mode: 'tears', amp: 6, period: 1.6, angle: 0, box: [0.28, 0.06, 0.72, 0.38], regions: [] };
eq(cleanUneditedDefaultTearsCfg(cfgCompat).mode, undefined, 'compat 单框默认残留清理');
// 接线静态断言：助手按 bindings.cry 判定、导出清理、运行时忽略非 cry 未编辑默认
const geometry = read('../src/js/calibrator/geometry.js');
ok(geometry.includes('bindings.cry === actId'), '助手以 cry binding 判定虚拟泪珠');
ok(geometry.includes('out.defaultFx = true'), '实化标记读入往返保留');
ok(read('../src/js/calibrator/history.js').includes('cleanUneditedDefaultTearsCfg'), '保存/导出清理非 cry 默认泪珠');
const engine = read('../src/js/engine/engine.js');
ok(engine.includes('renderableFxRegions(_mFxCfg, _cryBound)'), '运行时渲染忽略非 cry 未编辑默认泪珠（renderableFxRegions 单源）');
ok(engine.includes('bindings.cry'), '运行时抑制判定按 cry binding');

console.log(`test_dev77fix3_shot_typing_tears: ${count()} assertions passed`);
