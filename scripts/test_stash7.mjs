// stash7：钉图后抽屉反复弹出/右键打不开/信息窗首次采样失败/互动关长按脑袋开设置
import assert from 'node:assert'; import fs from 'node:fs'; import path from 'node:path';
import { drawerToggleDecision, drawerBlurShouldClose } from '../src/js/shared/stash_logic.js';
import { sysinfoSampleView, headHoldAction } from '../src/js/shared/hover_info.js';
import { harness } from './test_harness.mjs';
const { ok, rd, count } = harness();

const lib = rd('src-tauri/src/lib.rs'); const win = rd('src-tauri/src/win.rs');
const shot = rd('src/js/shot.js'); const sys = rd('src/js/sysinfo.js'); const main = rd('src/js/pet/main.js');

// 1 钉图只入箱不弹抽屉；自动入箱不弹
const pinHandler = shot.slice(shot.indexOf("getElementById('pin')"), shot.indexOf("window.addEventListener('keydown'"));
ok(pinHandler.includes('stashShot(out)'), '钉图入暂存一条');
ok(!/stashOpenDrawer|stashToggleDrawer/.test(pinHandler), '钉图不弹抽屉');
ok(!/stashOpenDrawer|stashToggleDrawer/.test(shot), '截图全流程不弹抽屉');
// 延迟重申不复活已关抽屉
ok(lib.includes('reassert_topmost_no_show'), '重申走不复活路径');
ok(win.includes('pub fn reassert_topmost_no_show'), 'win 提供 no_show 重申');
const reassert = win.slice(win.indexOf('pub fn reassert_topmost_no_show'), win.indexOf('pub fn bring_topmost_no_activate'));
ok(!reassert.includes('SWP_SHOWWINDOW'), '重申不带 SHOWWINDOW');
ok(lib.includes('stash_drawer_open.load'), '重申查期望状态');

// 2 toggle 状态序列：期望开+可见→关；其余→开（被压掉重开不反关）
ok(drawerToggleDecision(true, true) === 'close', '开着右键关');
ok(drawerToggleDecision(true, false) === 'open', '期望开但被压掉右键重开');
ok(drawerToggleDecision(false, false) === 'open', '关着右键开');
ok(drawerToggleDecision(false, true) === 'open', '期望关但残留可见右键开（状态归一）');
ok(lib.includes('if desired && visible'), 'Rust toggle 同口径');
// 失焦宽限序列
ok(!drawerBlurShouldClose({ desiredOpen: true, openedAgoMs: 100, dragging: false, dragEndedAgoMs: 9999 }), '打开800ms内失焦不关（钉图焦点洗牌）');
ok(drawerBlurShouldClose({ desiredOpen: true, openedAgoMs: 900, dragging: false, dragEndedAgoMs: 9999 }), '宽限后失焦关');
ok(!drawerBlurShouldClose({ desiredOpen: true, openedAgoMs: 900, dragging: true, dragEndedAgoMs: 9999 }), '拖拽中不关');
ok(!drawerBlurShouldClose({ desiredOpen: false, openedAgoMs: 900, dragging: false, dragEndedAgoMs: 9999 }), '已关不重复关');
ok(lib.includes('saturating_sub(opened) >= 800'), 'Rust 失焦宽限800ms');

// 3 信息窗首次：计算中，连续失败>=3才失败；自启动不等事件
ok(sysinfoSampleView(0, false) === 'loading', '首次计算中');
ok(sysinfoSampleView(2, false) === 'loading', '两次失败仍计算中');
ok(sysinfoSampleView(3, false) === 'failed', '连续三次才报失败');
ok(sysinfoSampleView(9, true) === 'data', '有数据不报失败');
ok(sys.includes('计算中…') && sys.includes('failCount'), '前端计算中文案+失败计数');
ok(/render\(null\);\n\/\/ 首开竞态/.test(sys) && sys.trimEnd().endsWith('start();'), '首开自启动采样不等事件');

// 4 互动关长按脑袋开设置；互动开走按压；安卓不变
ok(headHoldAction({ desktop: true, interactEnabled: false, pressEnabled: true }) === 'ring', '互动总开关关长按脑袋出圆环（stash10 纠正）');
ok(headHoldAction({ desktop: true, interactEnabled: true, pressEnabled: false }) === 'ring', '按压关长按脑袋出圆环（stash10 纠正）');
ok(headHoldAction({ desktop: true, interactEnabled: true, pressEnabled: true }) === 'press', '互动开长按脑袋按压不冲突');
ok(headHoldAction({ desktop: false, interactEnabled: false, pressEnabled: false }) === null, '安卓长按不变');
ok(main.includes("headHoldAction({") && main.includes("_headHold === 'ring'"), 'pet 主循环接入圆环');

console.log(`PASS test_stash7 (${count()} assertions)`);
