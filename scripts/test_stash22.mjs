// stash22：①截图帮助信息栏紧贴工具栏下方跟随，不再固定屏幕底部
// （kaiwen：ctrl+s 那个帮助栏紧贴工具栏下方不要在屏幕底下固定）；
// ②暂存图片放大在抽屉内打开大图预览，抽屉不退出（原点击=复制关抽屉，
// 要再右键打开才能看）。真实顺序：无选区工具栏在屏下→帮助栏翻上方紧贴；
// 框选后工具栏吸附选区下方→帮助栏贴其下方；选区贴底工具栏翻选区上方→
// 帮助栏仍贴工具栏。放大：🔍 入口不抢单击复制/多选/拖出，Esc/点空白关
// 预览回抽屉原位置。
import assert from 'node:assert'; import fs from 'node:fs'; import path from 'node:path';
import { computeToolbarPosition, computeTipPosition } from '../src/js/shared/shot_selection.js';
import { harness, root } from './test_harness.mjs';
const { ok, eq, rd, count } = harness();

const mon = { left: 0, top: 0, width: 1920, height: 1080, work: { left: 0, top: 0, width: 1920, height: 1040 } };
const barSize = { width: 700, height: 44 };
const tipSize = { width: 760, height: 28 };

// ① 无选区：工具栏在工作区下方，帮助栏下方放不下 → 翻到工具栏上方紧贴
{
  const bar = computeToolbarPosition(null, barSize, mon, null, 10);
  eq(bar.slot, 'default-bottom', '无选区工具栏在屏下');
  const tip = computeTipPosition(tipSize, { ...bar, ...barSize }, mon, 6);
  eq(tip.slot, 'bar-above', '工具栏在屏下时帮助栏翻上方');
  eq(tip.top + tipSize.height + 6, bar.top, '帮助栏紧贴工具栏上方（间隔 6）');
  eq(tip.left, bar.left + barSize.width / 2, '帮助栏中心与工具栏中心对齐');
}
// ② 有选区中部：工具栏吸附选区下方，帮助栏贴工具栏下方跟随
{
  const sel = { left: 400, top: 200, right: 1200, bottom: 600, width: 800, height: 400 };
  const bar = computeToolbarPosition(sel, barSize, mon, null, 10);
  eq(bar.slot, 'sel-bottom', '工具栏吸附选区下方');
  const tip = computeTipPosition(tipSize, { ...bar, ...barSize }, mon, 6);
  eq(tip.slot, 'bar-below', '帮助栏在工具栏下方');
  eq(tip.top, bar.top + barSize.height + 6, '帮助栏紧贴工具栏下方（间隔 6）');
  ok(tip.top > sel.bottom, '帮助栏不压选区');
}
// ③ 选区贴底：工具栏翻到选区上方，帮助栏仍紧贴工具栏（下方放得下贴下方）
{
  const sel = { left: 400, top: 700, right: 1200, bottom: 1020, width: 800, height: 320 };
  const bar = computeToolbarPosition(sel, barSize, mon, null, 10);
  eq(bar.slot, 'sel-top', '选区贴底工具栏翻上方');
  const tip = computeTipPosition(tipSize, { ...bar, ...barSize }, mon, 6);
  eq(tip.slot, 'bar-below', '帮助栏贴工具栏下方');
  eq(tip.top, bar.top + barSize.height + 6, '紧贴间隔 6');
  ok(tip.top + tipSize.height <= mon.work.height - 8, '帮助栏不出工作区');
}
// ④ 工具栏贴左/右屏边：帮助栏中心钳制不出屏
{
  const tipL = computeTipPosition(tipSize, { left: 8, top: 300, ...barSize }, mon, 6);
  ok(tipL.left - tipSize.width / 2 >= 8, '贴左时帮助栏不出左界');
  const tipR = computeTipPosition(tipSize, { left: 1920 - 708, top: 300, ...barSize }, mon, 6);
  ok(tipR.left + tipSize.width / 2 <= 1920 - 8, '贴右时帮助栏不出右界');
}
// ⑤ 极小屏上下都放不下：钳制在工作区内
{
  const tiny = { left: 0, top: 0, width: 800, height: 120, work: { left: 0, top: 0, width: 800, height: 120 } };
  const tip = computeTipPosition(tipSize, { left: 50, top: 38, ...barSize }, tiny, 6);
  ok(tip.top >= 8 && tip.top + tipSize.height <= 120 - 8 + tipSize.height, '极小屏帮助栏钳制');
}

// 接线：shot.js 用 computeTipPosition 定位 tip，不再 bottom 固定
const shot = rd('src/js/shot.js');
ok(shot.includes('computeTipPosition('), 'shot.js positionUI 必须用 computeTipPosition');
ok(!shot.includes("mon, avoidRects, 'bottom'"), 'tip 不再走屏幕底部固定定位');
ok(shot.includes("tip.classList.toggle('dragging-pass'"), '拖动中帮助栏与工具栏同步无过渡跟随');
const shotCss = rd('src/css/shot.css');
ok(!/#tip \{[^}]*bottom: 12px/.test(shotCss), '#tip CSS 不再 bottom 固定');
ok(/#tip \{[^}]*pointer-events: none/.test(shotCss), '帮助栏不挡框选拖拽');

// ② 暂存大图预览接线
const stash = rd('src/js/stash.js');
ok(stash.includes('data-op="zoom"'), '图片有 🔍 放大入口');
ok(stash.includes('async function openPreview'), 'openPreview 存在');
ok(stash.includes('bridge.stashImageData(it.id)'), '放大读原图而非缩略图');
ok(stash.includes("if (op === 'zoom') { openPreview(it); }"), '放大不走 copyItem（抽屉不退出）');
ok(stash.includes('if (preview) {\n    if (e.key === \'Escape\') closePreview();'),
  'Esc 先关预览不关抽屉');
ok(stash.includes("pv.addEventListener('click'"), '点空白关预览');
ok(stash.includes('prevScroll'), '关预览回抽屉原滚动位置');
ok(stash.includes('preview = null;\n    root.innerHTML'), '关抽屉清预览释放大图内存');
// 单击复制/多选/拖出不回归
ok(stash.includes('copyItem(it);'), '单击仍复制/直达粘贴');
ok(stash.includes('stashSelectClick'), 'Ctrl/Shift 多选保留（stash_dom 单源）');
ok(stash.includes('bindStashDragOut') && rd('src/js/shared/stash_dom.js').includes('stashDragPayload'), '拖出保留（stash_dom 单源）');
ok(rd('src/js/shared/stash_dom.js').includes("e.target.closest('[data-op]')"), '放大按钮不触发拖出');
const bridge = rd('src/js/bridge.js');
ok(bridge.includes("invoke('stash_image_data'"), 'bridge 有 stashImageData');
const lib = rd('src-tauri/src/lib.rs');
ok(lib.includes('async fn stash_image_data'), 'Rust 命令 stash_image_data');
ok(lib.includes('            stash_image_data,\n'), '命令已注册 handler');
const stashRs = rd('src-tauri/src/stash.rs');
ok(stashRs.includes('pub fn image_data_url'), 'Rust 原图 data URL');
ok(stashRs.includes('32 * 1024 * 1024'), '原图预览设大小上限');
const stashCss = rd('src/css/stash.css');
ok(stashCss.includes('.preview {'), '预览层样式');
ok(stashCss.includes('.cell .zoom'), '网格放大按钮样式');

console.log(`test_stash22: ${count()} assertions passed`);
