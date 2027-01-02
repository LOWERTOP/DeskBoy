// Dev.77-fix1 回归：安卓侧卧（头在右侧）戳身体/连戳气泡右侧被悬浮窗截断。
// 根因：气泡 x 只钳制在全画布 this.W 内，安卓窗口是静态并集裁切、比画布窄，
// 气泡画进裁掉区被窗口切。修复：气泡钳制到裁切可见区（sayBubbleBounds），桌面不变。
import { sayBubbleBounds } from '../src/js/shared/android_crop.js';

import { harness } from './test_harness.mjs';
const { ok, eq, read, count } = harness();

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

// 侧卧场景：画布逻辑宽 300dp、dpr=2 → 绘制宽 600；裁切区 x=40dp,w=220dp（窄于画布）
// 头在右侧 ax=0.9*600=540，气泡宽 180（「不许连戳！」量级）
const W = 600, dpr = 2, crop = { x: 40, y: 0, w: 220, h: 400 };
const bounds = sayBubbleBounds({ W, crop, dpr, padL: 0 });
eq(bounds.left, 80, '裁切左界换算到设备像素');
eq(bounds.right, 520, '裁切右界换算到设备像素');
const ax = 540, w = 180;
// 旧钳制（全画布）：右边缘 596 > 裁切右界 520 → 被窗口切（复现截断）
const oldX = clamp(ax - w / 2, 4, Math.max(4, W - w - 4));
ok(oldX + w > bounds.right, '旧钳制气泡右边缘越出裁切区（截断复现）');
// 新钳制（与 effects.js 同式）：气泡完整落在裁切区内
const x = clamp(ax - w / 2, bounds.left + 4, Math.max(bounds.left + 4, bounds.right - w - 4));
ok(x >= bounds.left + 4 && x + w <= bounds.right - 4, '新钳制气泡不越裁切区');
// 尾巴仍指向头部方向：尾巴 x 钳在气泡内且尽量靠右（朝头）
const px = 40, tailInset = Math.min(px * 0.7, Math.max(0, w / 2 - 1));
const tailX = clamp(ax, x + tailInset, x + w - tailInset);
ok(tailX > x + w / 2 && tailX <= x + w - tailInset, '尾巴在气泡内且偏向头部一侧');

// 头贴左界：气泡不越左界
const axL = 90;
const xL = clamp(axL - w / 2, bounds.left + 4, Math.max(bounds.left + 4, bounds.right - w - 4));
eq(xL, bounds.left + 4, '头贴左界时气泡贴裁切左界内侧');

// 气泡比裁切区还宽：宽度先被 availW-8 钳住（effects 同式），再钳 x 不越界
const availW = bounds.right - bounds.left;
const wBig = Math.max(1, Math.min(availW - 8, 900));
const xBig = clamp(ax - wBig / 2, bounds.left + 4, Math.max(bounds.left + 4, bounds.right - wBig - 4));
ok(xBig >= bounds.left && xBig + wBig <= bounds.right, '超宽气泡钳宽后不越裁切区');
// 长台词换行宽度同理不超可见区
const padX = 28;
ok(Math.max(16, availW - padX * 2 - 8) + padX * 2 + 8 <= availW, '长台词换行宽不超可见区');

// 桌面/整窗回退：无裁切返回全画布，钳制与旧版一致
const full = sayBubbleBounds({ W, crop: null, dpr, padL: 0 });
eq(full.left, 0, '无裁切左界=0');
eq(full.right, W, '无裁切右界=全画布');
eq(clamp(ax - w / 2, full.left + 4, Math.max(full.left + 4, full.right - w - 4)), oldX,
  '桌面气泡位置与旧版一致');
// 坏数据回退全画布，不抛错
eq(sayBubbleBounds({ W, crop: { x: NaN, w: 10 }, dpr }).right, W, '坏裁切回退全画布');
eq(sayBubbleBounds({}).right, 0, '空参数不抛错');
// padL 偏移：外层 translate 后边界相应左移
eq(sayBubbleBounds({ W, crop, dpr, padL: 20 }).left, 60, 'padL 偏移扣除');

const fx = read('../src/js/engine/effects.js');
ok(fx.includes('sayBubbleBounds({'), 'effects 调用 sayBubbleBounds');
ok(fx.includes('bounds.right - w - 4'), 'effects 气泡 x 钳制到裁切右界');
ok(!fx.includes('this.W - w - 4'), 'effects 不再只钳制全画布');
const main = read('../src/js/pet/main.js');
ok(main.includes('engine.androidCrop = next'), 'main applyCrop 下发裁切给 engine');

console.log(`test_dev77fix1_say_bubble_crop: ${count()} assertions passed`);
