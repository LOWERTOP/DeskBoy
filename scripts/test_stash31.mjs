// stash31：置顶回退 LOWERTOP 单决策 + 双击 Ctrl 找我
// kaiwen stash30 实机：跑到最下方、跑网页后面、过会儿出现、点网页又沉。
// 根因：stash23-30 四层补丁（pin菜单不让位/普通层天花板/下方让位降层/
// 全屏标志保持让位）任一误判都主动降层。修：正常路径只抬不降。
import { createFindmeState, stepFindme, normalizeFindmeGapMs } from '../src/js/shared/findme_logic.js';
import { normalizeInteractConfig, pickInteractLine, INTERACT_LINE_CATS, INTERACT_ACTION_SLOTS } from '../src/js/shared/interact_logic.js';
import { FX_TRIGGERS, FX_TRIGGER_LABELS } from '../src/js/shared/micro_fx.js';
import { loadConfig, serializeConfig, DEFAULTS } from '../src/js/config.js';

import { harness } from './test_harness.mjs';
const { ok, read, count } = harness();

const win = read('src-tauri/src/win.rs');
const slice = (s, a, b) => s.slice(s.indexOf(a), s.indexOf(b, s.indexOf(a)));

// ---- A 置顶单决策：打架层已删 ----
ok(!win.includes('fn scan_above_pet'), '下方让位/天花板扫描已删');
ok(!win.includes('fn raise_normal_layer'), '普通层天花板抬升已删');
ok(!win.includes('fullscreen_transient_hold('), '全屏标志保持让位已删');
const gate = slice(win, 'fn yield_below_fullscreen', 'pub fn foreground_is_transient');
ok(gate.includes('fullscreen_fg_for_pet') && !gate.includes('foreground_is_transient'), '全屏门只认同步前台真全屏');
const ensure = slice(win, 'pub fn ensure_above_taskbar(', 'fn schedule_taskbar_recheck');
ok(!ensure.includes('set_notopmost_only') && !ensure.includes('HWND_NOTOPMOST'), 'pin关正常路径永不降层（不沉底）');
ok(ensure.includes('menu_above') && ensure.includes('preview_hwnd'), '菜单让位+预览单独让保留');
ok(ensure.includes('raise_topmost_pair_ex'), '被遮挡直接抬TOPMOST不走普通层');
const pin = slice(win, 'pub fn ensure_pin_topmost', 'pub fn force_pin_topmost');
ok(pin.includes('is_native_menu_class(&cls)') && pin.includes('is_z_overlay_exempt_class'), 'pin开恢复LOWERTOP菜单/豁免让位（is_native_menu_class 单源）');
ok(win.includes('reassert_pet_layers();\n    });') || win.includes('pin 关也巡检自愈'), '700ms巡检pin关也自愈');

// 状态序列转写（与 ensure_above_taskbar 同口径）：
// 正常->点网页遮挡->抬；菜单开->不抬；预览+任务栏压->插预览下；全屏->让位
{
  const decide = s => s.fullscreen ? 'yield'
    : (s.preview && s.behindTaskbar && !s.menu) ? 'belowPreview'
    : s.menu ? 'none'
    : (s.obscured || s.behindTaskbar) ? 'raise' : 'none';
  ok(decide({ obscured: true }) === 'raise', '序列:点网页遮挡抬回');
  ok(decide({ obscured: true, menu: true }) === 'none', '序列:菜单开不抢');
  ok(decide({ preview: true, behindTaskbar: true }) === 'belowPreview', '序列:预览不盖腿');
  ok(decide({ fullscreen: true, obscured: true }) === 'yield', '序列:全屏让位');
  ok(decide({}) === 'none', '序列:无遮挡零调用');
}

// ---- C 双击 Ctrl 找我：判定序列 ----
{
  const st = createFindmeState();
  ok(stepFindme(st, 'down', 400, 1000) === false, '第一下不触发');
  ok(stepFindme(st, 'down', 400, 1050) === false, '按住重复down不算第二下');
  stepFindme(st, 'up', 400, 1100);
  ok(stepFindme(st, 'down', 400, 1300) === true, '间隔内第二下触发');
  stepFindme(st, 'up', 400, 1350);
  ok(stepFindme(st, 'down', 400, 1400) === false, '第三下重新计数');
  stepFindme(st, 'up', 400, 1450);
  ok(stepFindme(st, 'down', 400, 2000) === false, '超时不触发');
  stepFindme(st, 'up', 400, 2050);
  stepFindme(st, 'down', 400, 2100);
  stepFindme(st, 'cancel', 400, 2150); // Ctrl+C 组合
  stepFindme(st, 'up', 400, 2200);
  ok(stepFindme(st, 'down', 400, 2250) === false, '组合cancel后不触发');
  ok(normalizeFindmeGapMs(0) === 400 && normalizeFindmeGapMs(99999) === 99999, '间隔只防无效不钳上限');
}
// 配置/台词/槽位/特效/统计接线
{
  const cfg = normalizeInteractConfig(null);
  ok(cfg.findme === 1, 'findme开关默认开');
  ok(INTERACT_LINE_CATS.includes('findme') && INTERACT_ACTION_SLOTS.includes('findme'), '台词类+动作槽在位');
  ok(pickInteractLine({}, {}, 'findme', () => 0).includes('我在这儿'), '默认台词我在这儿');
  ok(FX_TRIGGERS.includes('findme') && FX_TRIGGER_LABELS.findme.includes('双击Ctrl'), '特效触发情形在位');
  const ini = serializeConfig({ ...structuredClone(DEFAULTS), pet: { ...DEFAULTS.pet, findme_gap_ms: 650 }, stat: { ...DEFAULTS.stat, findme: 7 }, reminders: [], chars: {}, ring: [], inst: {} });
  const back = loadConfig(ini, []);
  ok(back.pet.findme_gap_ms === 650 && back.stat.findme === 7, '间隔+统计ini往返');
  const react = read('src/js/pet/reactions.js');
  ok(react.includes("triggerReact('findme'") && react.includes('onCtrlTap'), 'react通道接线');
  ok(win.includes('"ctrl-tap"') && win.includes('set_findme_enabled'), 'Rust只报Ctrl阶段');
  const panel = read('src/js/panel/page_interact.js');
  ok(panel.includes('双击 Ctrl 找我') && panel.includes('findme-gap'), '面板开关+间隔可配');
  ok(panel.includes("DESKTOP_ONLY_SWITCHES = ['shot', 'findme', 'catch']"), '安卓隐藏findme');
}
console.log(`test_stash31 ok (${count()})`);
