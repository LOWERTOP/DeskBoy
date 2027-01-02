// stash10：多选拖出只剩一张/拖完点击多选失效/拖拽中桌宠沉底/互动关长按脑袋出圆环
import assert from 'node:assert'; import fs from 'node:fs'; import path from 'node:path';
import { applyStashSelect, stashDragPayload, dragOutSuppressUntil, isDragOutClickSuppressed, shouldShowStashOsd } from '../src/js/shared/stash_logic.js';
import { headHoldAction } from '../src/js/shared/hover_info.js';
import { harness } from './test_harness.mjs';
const { ok, rd, count } = harness();

// 1 真实顺序：Ctrl 选三张 -> 从选中一张拖出，清单=全部选中
const items = ['a','b','c','d'].map(id => ({ id, kind: 'image' }));
let st = { selected: [], anchor: null };
for (const i of [0,1,2]) st = applyStashSelect(st, ['a','b','c','d'], i, { ctrl: true });
ok(st.selected.join() === 'a,b,c', 'Ctrl 选三张');
ok(stashDragPayload(items, st.selected, 'b').ids.join() === 'a,b,c', '拖选中一张=全部三张');
ok(stashDragPayload(items, st.selected, 'd').ids.join() === 'd', '拖未选=只拖自己');

// 2 抑制带过期：拖完短窗口抑制误复制，过期后点击/多选恢复（不永久吞）
const until = dragOutSuppressUntil(10000);
ok(isDragOutClickSuppressed(until, 10100), '拖完 100ms 内抑制误复制');
ok(!isDragOutClickSuppressed(until, 11000), '过期后点击恢复');
ok(!isDragOutClickSuppressed(0, 11000), '无拖出不抑制');

// 3 互动关长按脑袋出圆环，互动开按压，安卓不变
ok(headHoldAction({ desktop: true, interactEnabled: false, pressEnabled: true }) === 'ring', '互动关长按脑袋圆环');
ok(headHoldAction({ desktop: true, interactEnabled: true, pressEnabled: false }) === 'ring', '按压关长按脑袋圆环');
ok(headHoldAction({ desktop: true, interactEnabled: true, pressEnabled: true }) === 'press', '互动开长按脑袋按压');
ok(headHoldAction({ desktop: false, interactEnabled: false, pressEnabled: false }) === null, '安卓不变');

// 3b 剪贴板提醒关：复制入箱不弹提示，入箱照常；开才提示；截图/拖入不受影响
ok(!shouldShowStashOsd('clipboard', false), '提醒关复制入箱不弹');
ok(shouldShowStashOsd('clipboard', true), '提醒开复制入箱提示');
ok(shouldShowStashOsd('shot', false) && shouldShowStashOsd('drop', false), '截图/拖入提示保留');

// 4 静态接线：原生拖拽关、主线程 DoDragDrop、保层、finally 复位、绝对路径
const drawer = rd('src/js/stash.js'); const page = rd('src/js/panel/page_stash.js');
const lib = rd('src-tauri/src/lib.rs'); const win = rd('src-tauri/src/win.rs');
const stashRs = rd('src-tauri/src/stash.rs'); const main = rd('src/js/pet/main.js');
ok((drawer.match(/draggable="false"/g) || []).length >= 2, '抽屉图片关原生拖拽');
ok(page.includes('draggable="false"'), '面板图片关原生拖拽');
const stashDom = rd('src/js/shared/stash_dom.js');
ok(stashDom.includes("el.addEventListener('dragstart', e => e.preventDefault())") && drawer.includes('bindStashDragOut') && page.includes('bindStashDragOut'), 'dragstart 拦截（stash_dom 单源、抽屉/面板共用）');
ok(rd('src/css/stash.css').includes('-webkit-user-drag: none'), '抽屉 CSS 禁原生拖图');
ok(stashDom.includes('finally') && stashDom.includes('state.cleanup') && stashDom.includes('state.suppressUntil = dragOutSuppressUntil(Date.now())') && !drawer.includes('dragOutSuppressClick'), 'finally 复位无布尔抑制（stash_dom state.cleanup 单源）');
ok(drawer.includes('createStashDragState') && page.includes('createStashDragState'), '抽屉/面板各自拖出状态');
ok(lib.includes('run_on_main_thread') && lib.includes('set_drag_out_active(true)') && lib.includes('set_drag_out_active(false)'), 'DoDragDrop 主线程+保层开关');
ok(!lib.includes('spawn_blocking(move || platform::drag_out_files'), '不再阻塞线程跑 DoDragDrop');
ok(win.includes('DRAG_OUT_ACTIVE') && win.includes('raise_drag_out_layer') && win.includes('is_pet_monitor_fullscreen'), '拖出保层且全屏让位');
ok(stashRs.includes('std::path::absolute'), 'CF_HDROP 绝对路径');
ok(main.includes('shouldShowStashOsd(p.source,') && lib.includes('emit_stash_changed_source') && lib.includes('"source": source') && lib.includes('emit_stash_changed_source(app, "text", "clipboard")'), '提示门控接线（emit_stash_changed_source 单源）');
ok(main.includes("_headHold === 'ring'") && !main.includes("_headHold === 'open-panel'"), '头部长按走圆环不直开设置');
console.log(`test_stash10 ok (${count()} assertions)`);
