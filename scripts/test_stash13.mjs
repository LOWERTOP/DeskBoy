// stash13 冒烟：拖图提示去虚线框改脑袋上方气泡 + 单张拖不进去回归修复。
// 按 kaiwen 真实操作顺序模拟状态序列；OLE 真实注册只能实机确认。
import { dropInAccept, dropBadgePos } from '../src/js/shared/stash_logic.js';

import { harness } from './test_harness.mjs';
const { ok, read, count } = harness();
const lib = read('src-tauri/src/lib.rs');
const petMain = read('src/js/pet/main.js');

// ── 1. 无虚线框，提示在脑袋上方 ──
ok(!petMain.includes("document.body.style.outline"), '拖图不再画虚线框');
ok(petMain.includes('松开存到暂存区') && petMain.includes('dropBadgePos'),
  '提示气泡保留并按脑袋锚点定位');
ok(petMain.includes('visibleAnchorRect') && petMain.includes('currentVisibleBox()'), '气泡贴可见像素盒（stash14 口径）');
ok(/dropBadgeTimer = setInterval\(\(\) => \{\s*\n\s*placeDropBadge\(\);/.test(petMain)
  && petMain.includes('}, 120);'),
  '提示期间低频跟随头部（feed5 同 tick 保持 catch 接住动作），关提示清定时器');
{
  // stash14 口径：气泡紧贴可见盒顶边上方、居中于可见盒
  const pos = dropBadgePos({
    rect: { x: 120, y: 380, w: 90, h: 70 }, layW: 226, layH: 460,
    badgeW: 110, badgeH: 24, winW: 226, winH: 460,
  });
  ok(Math.abs(pos.top - (380 - 24 - 4)) < 0.01, '气泡底边紧贴可见盒顶边上方 4px');
  ok(pos.left + 110 <= 226 && pos.left >= 2, '气泡水平钳制在窗口内');
}

// ── 2. 取消穿透提前到窗口矩形，提示仍只认可见像素 ──
ok(/let drop_hover = lbtn\s*\n\s*&& !held_inside\s*\n\s*&& opaque/.test(lib),
  '提示只在可见像素（stash12 口径不变）');
ok(/let drop_arm = lbtn\s*\n\s*&& !held_inside\s*\n\s*&& inside/.test(lib),
  '取消穿透提前到进入窗口矩形，给 OLE 注册留移动距离（stash13 根因修复）');
ok(lib.includes('} else if drop_arm {'), 'drop_arm 期间不穿透，OLE 能选中桌宠');
ok(petMain.includes('dropInAccept({'), '落点按提示状态把关');

// ── 3. 真实顺序序列：进入可见区→提示→松手→入箱；透明区→无提示→松手不入 ──
{
  // 模拟前端提示状态机（与 pet/main.js showDropBadge 同口径）
  let badgeOn = false; let offAt = 0; let added = 0;
  const show = (on, t) => { if (on && !badgeOn) badgeOn = true; else if (!on && badgeOn) { badgeOn = false; offAt = t; } };
  const drop = (t, files) => {
    const accept = dropInAccept({ badgeOn, badgeOffAtMs: offAt, nowMs: t });
    show(false, t); offAt = 0;
    if (accept) added += files;
    return accept;
  };
  // 序列 A：拖入透明区（无提示）→ 移到人物身上（提示亮）→ 松手，单张入箱
  show(false, 1000);
  show(true, 1400);
  ok(drop(1800, 1) === true && added === 1, '可见像素上松手单张入箱，计数+1');
  // 序列 B：多张同理整批
  show(true, 3000);
  ok(drop(3400, 4) === true && added === 5, '可见像素上松手多张整批入箱');
  // 序列 C：全程透明区，无提示松手不入
  show(false, 5000);
  ok(drop(5400, 1) === false && added === 5, '透明区松手不入箱');
  // 序列 D：提示亮过、拖回透明区停住再松手（超宽限）不入
  show(true, 7000); show(false, 7300);
  ok(drop(7900, 1) === false && added === 5, '拖离人物停住再松手不入箱');
  // 序列 E：松手竞态——轮询先报提示熄灭、drag-drop 随后到，宽限内仍入
  show(true, 9000); show(false, 9400);
  ok(drop(9450, 1) === true && added === 6, '松手竞态宽限内入箱，不吞落点');
  // 序列 F：上一拖的熄灭时间不串到下一拖（drop 后已清零）
  ok(drop(20000, 1) === false && added === 6, '无提示的后续落点不借旧状态入箱');
}

console.log(`test_stash13 ok (${count()} assertions)`);
