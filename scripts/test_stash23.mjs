// stash23：①无选区帮助栏紧贴工具栏下方（工具栏上移留位）
// ②右键图片=抽屉内放大，拦 WebView2 原生菜单（更多工具→放大缩放 bug）
// ③置顶非全屏任何情况居首、全屏仍让位、周期自愈、抽屉关闭重申
import assert from 'node:assert'; import fs from 'node:fs'; import path from 'node:path';
import { computeToolbarPosition, computeTipPosition } from '../src/js/shared/shot_selection.js';
import { harness, root } from './test_harness.mjs';
const { ok, eq, rd, count } = harness();

const mon = { left: 0, top: 0, width: 1920, height: 1080, work: { left: 0, top: 0, width: 1920, height: 1040 } };
const barSize = { width: 700, height: 44 }; const tipSize = { width: 760, height: 28 };

// ① 真实顺序：无选区（reserve 34）→ 帮助栏下方紧贴；框选后同效果
{
  const bar = computeToolbarPosition(null, barSize, mon, null, 10, tipSize.height + 6);
  const tip = computeTipPosition(tipSize, { ...bar, ...barSize }, mon, 6);
  eq(tip.slot, 'bar-below', '无选区帮助栏在工具栏下方（不再上方）');
  eq(tip.top, bar.top + barSize.height + 6, '紧贴间隔 6');
  ok(tip.top + tipSize.height <= mon.work.height - 8, '帮助栏不进任务栏/不出工作区');
  const barOld = computeToolbarPosition(null, barSize, mon, null, 10);
  eq(bar.top, barOld.top - 34, '工具栏上移恰好留出帮助栏位');
  const sel = { left: 400, top: 200, right: 1200, bottom: 600, width: 800, height: 400 };
  const bar2 = computeToolbarPosition(sel, barSize, mon, null, 10, 0);
  eq(computeTipPosition(tipSize, { ...bar2, ...barSize }, mon, 6).slot, 'bar-below', '有选区效果不变');
}
const shot = rd('src/js/shot.js');
ok(shot.includes('tipReserve'), 'shot.js 无选区传帮助栏预留位');
ok(shot.includes("addEventListener('contextmenu'"), '截图窗拦原生右键菜单');

// ② 右键放大接线
const stash = rd('src/js/stash.js');
ok(stash.includes("root.addEventListener('contextmenu'"), '抽屉拦原生右键菜单');
ok(stash.includes("if (it && it.kind === 'image') openPreview(it);"), '右键图片=抽屉内放大与🔍同口径');
ok(rd('src/js/sysinfo.js').includes("addEventListener('contextmenu'"), '系统信息窗拦原生菜单');

// ③ 置顶口径（源码断言，Windows 实机待验）
const win = rd('src-tauri/src/win.rs');
ok(win.includes('is_native_menu_class(&cls)'), 'stash31 置顶恢复LOWERTOP菜单让位（stash23居首已回退、is_native_menu_class 单源）');
ok(win.includes('pub fn reassert_pet_layers()'), '主动重申层级入口');
ok(win.includes('from_millis(700)'), '周期自愈守护');
ok(win.includes('is_pet_monitor_fullscreen(pet_hwnd)'), '全屏仍让位');
ok(win.includes('yield_below_fullscreen(pet_hwnd)'), '全屏窗压住主动让位（stash31同步判定）');
const lib = rd('src-tauri/src/lib.rs');
ok(lib.includes('platform::reassert_pet_layers();'), '抽屉关闭重申桌宠置顶');
ok(rd('src/js/panel/page_setup.js').includes('全屏应用仍自动让位'), '面板文案写清全屏让位');

console.log(`test_stash23: ${count()} assertions passed`);
