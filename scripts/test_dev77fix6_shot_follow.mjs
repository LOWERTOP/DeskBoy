// Dev.77-fix6 回归（自包含）：截图工具栏跟随选区下方。
// kaiwen 纠正 fix3：「截图工具栏没有跟随我选区的下方啊，一直固定在屏幕下方」。
// 规则：无选区屏幕下方居中避任务栏；开始框选后（拖动中/结束同一公式）
// 吸附选区下方跟随（top=bottom+gap、右缘对齐选区并钳制工作区），
// 鼠标位置不参与定位；选区下方放不下（贴任务栏/屏底）才改选区上方，
// 上下都放不下钳制工作区底部。
import { computeToolbarPosition } from '../src/js/shared/shot_selection.js';

import { harness } from './test_harness.mjs';
const { ok, eq, read, count } = harness();

const sel = (left, top, right, bottom) =>
  ({ left, top, right, bottom, width: right - left, height: bottom - top });

const bar = { width: 560, height: 42 };
const GAP = 10;
// 1920x1080，底部任务栏 48 → 工作区 1920x1032；maxY=982, maxX=1352
const mon = { left: 0, top: 0, width: 1920, height: 1080, work: { left: 0, top: 0, width: 1920, height: 1032 } };
const pos = (s, pt = null, m = mon) => computeToolbarPosition(s, bar, m, pt, GAP);

// ---------- 无选区：屏幕下方居中避任务栏 ----------
const home = pos(null);
eq(home.slot, 'default-bottom', '无选区槽位');
eq(home.left, (1920 - 560) / 2, '无选区水平居中');
eq(home.top, 1032 - 42 - 12, '无选区贴工作区下方');
ok(home.top + bar.height <= 1032, '无选区不压任务栏');
eq(pos(sel(100, 100, 100, 300)).slot, 'default-bottom', '退化选区（宽 0）按无选区');
eq(pos(undefined).slot, 'default-bottom', 'undefined 选区按无选区');

// ---------- 拖动中跟随：框选从小到大每一步都在选区下方 ----------
const dragSteps = [
  sel(400, 100, 460, 160),   // 刚开始框选的小选区
  sel(400, 100, 700, 320),
  sel(400, 100, 1000, 540),
  sel(400, 100, 1300, 760),
  sel(400, 100, 900, 420),   // 回缩
  sel(200, 80, 900, 420),    // 左上扩展，bottom/right 不变
];
let prevTop = -Infinity;
for (const [i, s] of dragSteps.entries()) {
  // 鼠标在选区右下角（拖动点）、逼近工具栏、或无鼠标，位置必须一致
  for (const pt of [null, { x: s.right, y: s.bottom }, { x: s.right - 100, y: s.bottom + GAP + 5 }]) {
    const p = pos(s, pt);
    eq(p.slot, 'sel-bottom', `拖动步${i} 吸附选区下方`);
    eq(p.top, s.bottom + GAP, `拖动步${i} top 跟随选区 bottom`);
    eq(p.left, Math.max(8, Math.min(1352, s.right - bar.width)), `拖动步${i} 右缘对齐选区并钳制`);
    ok(p.top >= s.bottom, `拖动步${i} 不跑到选区上方`);
    ok(p.top + bar.height <= 1032, `拖动步${i} 不压任务栏`);
  }
  if (i < 4) { ok(pos(s).top > prevTop, `拖动步${i} 选区变高工具栏下移跟随`); prevTop = pos(s).top; }
}
// 平移整个选区（move 拖动）：工具栏等量跟随
const moved = pos(sel(500, 200, 1200, 620));
eq(moved.top, 620 + GAP, '平移选区工具栏 top 跟随');
eq(moved.left, 1200 - bar.width, '平移选区工具栏 left 跟随');
// 向上框选（bottom 是起点边）：工具栏仍在选区下方
const upDrag = pos(sel(600, 150, 1100, 500));
eq(upDrag.slot, 'sel-bottom', '向上框选仍吸附下方');
eq(upDrag.top, 500 + GAP, '向上框选 top = 选区 bottom + gap');
// 框选结束（无 avoidPt）与最后一帧拖动中同位置，不跳回屏幕下方
const lastDrag = dragSteps[3];
eq(pos(lastDrag).left, pos(lastDrag, { x: lastDrag.right, y: lastDrag.bottom }).left, '结束 left 同拖动中');
eq(pos(lastDrag).top, pos(lastDrag, { x: lastDrag.right, y: lastDrag.bottom }).top, '结束 top 同拖动中');
ok(pos(lastDrag).top !== home.top, '结束不回屏幕下方恒定位');

// ---------- 水平对齐与钳制 ----------
eq(pos(sel(20, 100, 300, 300)).left, 8, '窄选区贴左：钳制工作区左缘不出屏');
eq(pos(sel(1600, 100, 1920, 300)).left, 1352, '选区贴右屏边：钳制工作区右缘');
eq(pos(sel(100, 100, 1800, 300)).left, 1800 - bar.width, '宽选区右缘对齐');
eq(pos(sel(700, 100, 900, 300)).left, 900 - bar.width, '窄选区右缘对齐（工具栏向左展开）');
// 负坐标副屏：跟随与钳制都在该屏工作区内
const monNeg = { left: -1920, top: 0, width: 1920, height: 1080, work: { left: -1920, top: 0, width: 1920, height: 1032 } };
const negPos = pos(sel(-1500, 100, -900, 400), null, monNeg);
eq(negPos.slot, 'sel-bottom', '负坐标副屏吸附选区下方');
eq(negPos.top, 400 + GAP, '负坐标副屏 top 跟随');
eq(negPos.left, -900 - bar.width, '负坐标副屏右缘对齐');
eq(pos(null, null, monNeg).left, -1920 + (1920 - 560) / 2, '负坐标副屏无选区居中');
// 左侧任务栏：工作区 left=64，钳制不进任务栏
const monLeftBar = { left: 0, top: 0, width: 1920, height: 1080, work: { left: 64, top: 0, width: 1856, height: 1080 } };
eq(pos(sel(70, 100, 300, 300), null, monLeftBar).left, 72, '左侧任务栏钳制在工作区内');

// ---------- 下方放不下才改上方 / 钳制 ----------
eq(pos(sel(400, 100, 1200, 972)).slot, 'sel-bottom', '下方恰好放下（bottom=972）仍在下方');
eq(pos(sel(400, 100, 1200, 972)).top, 982, '恰好放下 top=maxY');
const justOver = pos(sel(400, 100, 1200, 973));
eq(justOver.slot, 'sel-top', '下方差 1px 放不下才改上方');
eq(justOver.top, 100 - GAP - 42, '上方 top = 选区 top - gap - 栏高');
eq(justOver.left, 1200 - bar.width, '上方仍右缘对齐');
// 选区贴任务栏 / 伸进任务栏区域
const atTaskbar = pos(sel(600, 600, 1320, 1032));
eq(atTaskbar.slot, 'sel-top', '选区贴任务栏改上方');
ok(atTaskbar.top + bar.height <= 600, '上方不压选区');
eq(pos(sel(400, 800, 1200, 1080)).slot, 'sel-top', '选区伸进任务栏区改上方');
eq(pos(sel(400, 800, 1200, 1080)).top, 800 - GAP - 42, '伸进任务栏区上方位置随选区 top');
// 拖动中越过临界：bottom 跨过 972 时才切上方，之前全程下方
for (const bottom of [900, 950, 972]) {
  eq(pos(sel(400, 100, 1200, bottom), { x: 1200, y: bottom }).slot, 'sel-bottom',
    `拖动 bottom=${bottom} 仍在选区下方`);
}
eq(pos(sel(400, 100, 1200, 1000), { x: 1200, y: 1000 }).slot, 'sel-top', '拖动 bottom=1000 放不下切上方');
// 上方恰好放下 / 上下都放不下钳制
eq(pos(sel(400, 60, 1200, 1032)).slot, 'sel-top', '上方恰好放下（top=60）用上方');
eq(pos(sel(400, 60, 1200, 1032)).top, 8, '上方恰好放下 top=minY');
const clamped = pos(sel(400, 59, 1200, 1032));
eq(clamped.slot, 'sel-clamped', '上下都放不下钳制工作区底部');
eq(clamped.top, 982, '钳制 top=maxY 在工作区内');
eq(clamped.left, 1200 - bar.width, '钳制仍右缘对齐选区');
const full = pos(sel(0, 0, 1920, 1032));
eq(full.slot, 'sel-clamped', '近全屏钳制');
ok(full.top + bar.height <= 1032 && full.left + bar.width <= 1912, '钳制不出屏不压任务栏');
// 顶部任务栏：工作区 top=48，上方钳制不进任务栏
const monTopBar = { left: 0, top: 0, width: 1920, height: 1080, work: { left: 0, top: 48, width: 1920, height: 1032 } };
eq(pos(sel(400, 48, 1200, 200), null, monTopBar).top, 200 + GAP, '顶部任务栏选区下方跟随');
eq(pos(sel(400, 108, 1200, 1080), null, monTopBar).slot, 'sel-top', '顶部任务栏上方恰好放下');
eq(pos(sel(400, 108, 1200, 1080), null, monTopBar).top, 56, '上方 top 不进顶部任务栏');
eq(pos(sel(400, 100, 1200, 1080), null, monTopBar).slot, 'sel-clamped', '顶部任务栏上下都不够钳制');

// ---------- 参数健壮性 ----------
eq(pos({ left: 400, top: 100, width: 800, height: 600 }).top, 700 + GAP, '缺 right/bottom 由 width/height 推导');
eq(computeToolbarPosition(sel(400, 100, 1200, 700), bar, mon, null, 0).top, 700, 'gap=0 贴选区下方');
eq(computeToolbarPosition(sel(400, 100, 1200, 700), bar, mon, null, NaN).top, 710, '坏 gap 回默认 10');

// ---------- 接线与镜像 ----------
const shotJs = read('../src/js/shot.js');
ok(/if \(selDrag\) \{[^}]*positionUI\(/.test(shotJs), 'shot.js 框选拖动中每帧 positionUI 跟随');
ok(/function finishPointer\(\) \{[\s\S]*?sel = normSel\(\);\s*positionUI\(\)/.test(shotJs),
  'shot.js 框选结束 positionUI 保持选区下方');
ok(shotJs.includes('setBarPassThrough(true)'), '拖动中工具栏穿透不挡框选');
const shotCss = read('../src/css/shot.css');
ok(/#bar\.dragging-pass \{[^}]*transition: opacity/.test(shotCss)
  && !/#bar\.dragging-pass \{[^}]*transition:[^}]*\bleft\b/.test(shotCss),
  '拖动中 left/top 无过渡，工具栏紧跟选区不拖尾');

console.log(`test_dev77fix6_shot_follow: ${count()} assertions passed`);
