// stash20 第2项：截图编辑所有标注（马赛克/文字/箭头/矩形/画笔）确定后
// 可选中移动、拖角改大小。统一模型：参考框 b0=shapeBounds，手柄拖动得目标框
// b1=computeShapeDragBounds，几何仿射映射 transformShape；文字四角等比、
// 字号随框缩放（fontPx），线宽/马赛克格子不随缩放。框选工具负责选中编辑，
// 绘制工具落笔永远新建（取消选中），选中态不挡新建。
import assert from 'node:assert'; import fs from 'node:fs'; import path from 'node:path';
import {
  shapeBounds, findTopHitShapeIndex, textFontPx, snapshotShape, shapesEqual,
  shapeSelectHandles, hitShapeHandle, computeShapeDragBounds, transformShape,
  mosaicRegion, TEXT_FONT_MIN, TEXT_FONT_MAX
} from '../src/js/shared/shot_selection.js';
import { harness } from './test_harness.mjs';
const { ok, eq, rd, bump, count } = harness();

const near = (a, b, eps, m) => { assert.ok(Math.abs(a - b) <= eps, `${m}: ${a} vs ${b}`); bump(); };

const W = 1920, H = 1080;
// 文字测量桩：每字宽 = 字号（全角近似），与 shot.js measureTextWidth 同签名
const measure = (s, fs) => String(s.text || '').length * fs;
const drag = (s, handle, sx, sy, cx, cy, opts) => {
  const b0 = shapeBounds(s, s.dpr || 1, measure);
  const b1 = computeShapeDragBounds(b0, handle, sx, sy, cx, cy, W, H, opts);
  return { b0, b1, out: transformShape(s, b0, b1) };
};

// ---------- 马赛克：移动 / 缩放 / 钳制 / 采样区域随动 ----------
const mos = { type: 'mosaic', x0: 100, y0: 100, x1: 300, y1: 200, size: 4, dpr: 1 };
{
  const { b0, out } = drag(mos, 'move', 200, 150, 260, 190);
  eq(b0.x0, 96, '马赛克参考框含边距');
  eq(out.x0, 160, '马赛克移动 x0'); eq(out.y0, 140, '马赛克移动 y0');
  eq(out.x1, 360, '马赛克移动 x1'); eq(out.y1, 240, '马赛克移动 y1');
  const r = mosaicRegion(out, W, H);
  eq(r.x0, 160, '采样区域随移动 x0'); eq(r.y0, 140, '采样区域随移动 y0');
  eq(r.w, 200, '采样区域宽不变'); eq(r.h, 100, '采样区域高不变');
  eq(mos.x0, 100, 'transformShape 不改原对象');
}
{
  // 移动钳制在画布内
  const { out } = drag(mos, 'move', 200, 150, 99999, -99999);
  ok(out.x1 <= W && out.y0 >= 0, '马赛克移动不越画布');
  near(out.x1 - out.x0, 200, 0.001, '钳制后宽不变');
}
{
  // se 角放大：内容角在目标框内按边距内缩，采样区域随之扩大
  const { b1, out } = drag(mos, 'se', 304, 204, 404, 304);
  eq(b1.x1, 404, 'se 目标框右缘跟随增量'); eq(b1.y1, 304, 'se 目标框下缘跟随增量');
  ok(out.x1 > 300 && out.x1 < 404, '马赛克内容右缘放大且不越手柄');
  ok(mosaicRegion(out, W, H).w > 200, '采样区域随缩放扩大');
  eq(out.size, 4, '马赛克格子大小不随缩放');
}
{
  // 缩到极小不翻转；nw 角拖动时 se 对边固定；e 边不越画布
  const tiny = drag(mos, 'se', 304, 204, 0, 0).out;
  ok(tiny.x1 > tiny.x0 && tiny.y1 > tiny.y0, '马赛克极小缩放不翻转');
  const nw = drag(mos, 'nw', 96, 96, 46, 46);
  eq(nw.b1.x1, nw.b0.x1, 'nw 拖动右缘固定'); eq(nw.b1.y1, nw.b0.y1, 'nw 拖动下缘固定');
  ok(nw.out.x0 < 100 && nw.out.y0 < 100, 'nw 拖动内容左上扩展');
  eq(drag(mos, 'e', 304, 150, 99999, 150).b1.x1, W, 'e 边钳制画布右缘');
  eq(mosaicRegion({ ...mos, x0: -50, x1: 99999 }, W, H).x1, W, '采样区域钳制画布');
}

// ---------- 矩形：反向绘制方向保持、移动/缩放 ----------
const rect = { type: 'rect', x0: 300, y0: 200, x1: 100, y1: 100, color: '#f00', size: 4, dpr: 1 };
{
  const { out } = drag(rect, 'move', 200, 150, 250, 180);
  eq(out.x0, 350, '矩形移动保持反向 x0'); eq(out.x1, 150, '矩形移动保持反向 x1');
  const b = shapeBounds(out, 1, measure);
  ok(b.x0 < b.x1 && b.y0 < b.y1, '矩形包围盒归一化');
  const big = drag(rect, 'se', 304, 204, 504, 404).out;
  ok(Math.abs(big.x1 - big.x0) > 200, '矩形拖角放大');
  eq(big.size, 4, '矩形线宽不随缩放');
}

// ---------- 箭头：端点映射、竖直箭头拉长 ----------
const arrow = { type: 'arrow', x0: 100, y0: 300, x1: 300, y1: 200, color: '#f00', size: 4, dpr: 1 };
{
  const { out } = drag(arrow, 'move', 200, 250, 210, 270);
  eq(out.x0, 110, '箭头移动尾 x'); eq(out.y1, 220, '箭头移动尖 y');
  const e = drag(arrow, 'e', 308, 250, 416, 250).out; // 框宽 216→324，rx=1.5
  near(e.x1, 92 + (300 - 92) * 1.5, 0.001, '箭头 e 边缩放尖端映射');
  near(e.y0, 300, 0.001, '箭头 e 边缩放 y 不变');
  eq(e.size, 4, '箭头线宽/箭头大小不随缩放');
  const vert = { type: 'arrow', x0: 500, y0: 100, x1: 500, y1: 300, size: 4, dpr: 1 };
  const longer = drag(vert, 's', 500, 308, 500, 416).out;
  ok(longer.y1 - longer.y0 > 200, '竖直箭头 s 边拉长');
  near(longer.x0, 500, 0.001, '竖直箭头拉长 x 不变');
}

// ---------- 画笔：全部点映射、快照独立 ----------
const pen = { type: 'pen', points: [[100, 100], [200, 150], [300, 100]], color: '#f00', size: 4, dpr: 1 };
{
  const moved = drag(pen, 'move', 200, 120, 230, 90).out;
  eq(moved.points[1][0], 230, '画笔移动中点 x'); eq(moved.points[1][1], 120, '画笔移动中点 y');
  const big = drag(pen, 'se', 304, 154, 512, 212).out; // rx=ry=2
  near(big.points[1][0], 96 + (200 - 96) * 2, 0.001, '画笔缩放中点 x');
  near(big.points[1][1], 96 + (150 - 96) * 2, 0.001, '画笔缩放中点 y');
  big.points[0][0] = -999;
  eq(pen.points[0][0], 100, '画笔变换结果与原对象独立');
  const snap = snapshotShape(pen);
  snap.points[0][0] = -1;
  eq(pen.points[0][0], 100, 'snapshotShape 深拷贝点数组');
  ok(shapesEqual(pen, snapshotShape(pen)), 'shapesEqual 快照相等');
  ok(!shapesEqual(pen, moved), 'shapesEqual 移动后不等（纯点选不记撤销的判据）');
}

// ---------- 文字：四角等比、字号随框、钳制、DPI ----------
const text = { type: 'text', x0: 100, y0: 100, text: '你好', color: '#f00', size: 4, dpr: 2 };
eq(textFontPx(text, 1), 40, '文字字号按标注 dpr（20*2）');
eq(textFontPx({ ...text, size: 2, dpr: 1 }, 1), 14, '旧文字字号下限 14');
{
  const b0 = shapeBounds(text, 2, measure);
  const opts = { uniform: true, minScale: TEXT_FONT_MIN / 20, maxScale: TEXT_FONT_MAX / 20 };
  // se 角拖到锚点距离 2 倍 → 等比 2 倍，字号 20→40（基准），物理 80
  const b1 = computeShapeDragBounds(b0, 'se', b0.x1, b0.y1,
    b0.x0 + (b0.x1 - b0.x0) * 2, b0.y0 + (b0.y1 - b0.y0) * 2, W, H, opts);
  const out = transformShape(text, b0, b1);
  near(out.fontPx, 40, 0.001, '文字字号随框等比放大');
  eq(textFontPx(out, 1), 80, '放大后物理字号');
  near(out.x0, b0.x0 + (100 - b0.x0) * 2, 0.001, '文字原点随框映射');
  const nb = shapeBounds(out, 2, measure);
  near(nb.x0, b1.x0, 3, '放大后选中框左缘贴手柄（边距等比不漂移）');
  near(nb.x1 - nb.x0, (b1.x1 - b1.x0), 4, '放大后选中框宽与目标框一致');
  // 拖到极小/极大：字号钳制
  const tinyB = computeShapeDragBounds(b0, 'se', b0.x1, b0.y1, b0.x0 + 1, b0.y0 + 1, W, H, opts);
  ok(transformShape(text, b0, tinyB).fontPx >= TEXT_FONT_MIN, '文字字号不低于下限');
  const hugeB = computeShapeDragBounds(b0, 'se', b0.x1, b0.y1, 99999, 99999, W, H, opts);
  ok(hugeB.x1 <= W && hugeB.y1 <= H, '文字等比放大不越画布');
  ok(transformShape(text, b0, { ...b0, y1: b0.y0 + (b0.y1 - b0.y0) * 100 }).fontPx <= TEXT_FONT_MAX,
    '文字字号不高于上限');
  // 移动不改字号
  const moved = drag(text, 'move', 140, 120, 190, 170).out;
  eq(moved.x0, 150, '文字移动 x'); eq(moved.fontPx, undefined, '文字移动不写 fontPx');
  eq(textFontPx(moved, 1), 40, '文字移动字号不变');
}
{
  const b = shapeBounds(text, 2, measure);
  eq(shapeSelectHandles(b, true).length, 4, '文字只有四角手柄');
  eq(shapeSelectHandles(b, false).length, 8, '普通标注八手柄');
  eq(hitShapeHandle(b.x0, b.y0, b, 10, true), 'nw', '命中文字 nw 角');
  eq(hitShapeHandle((b.x0 + b.x1) / 2, b.y0, b, 4, true), null, '文字边中点无手柄');
  eq(hitShapeHandle((b.x0 + b.x1) / 2, b.y0, b, 4, false), 'n', '普通标注边中点手柄');
  eq(hitShapeHandle(b.x0 - 100, b.y0 - 100, b, 10, false), null, '远处不命中手柄');
}

// ---------- 选中命中（与橡皮擦同一命中模型） ----------
{
  const shapes = [mos, rect, arrow, pen, text];
  eq(findTopHitShapeIndex([mos], 200, 150, 1, measure), 0, '马赛克内部可点选');
  eq(findTopHitShapeIndex([rect], 100, 150, 1, measure), 0, '矩形边框可点选');
  eq(findTopHitShapeIndex([rect], 200, 150, 1, measure), -1,
    '矩形内部不抢选（内部标注仍可点，选中后框内可拖）');
  eq(findTopHitShapeIndex([arrow], 200, 250, 1, measure), 0, '箭头杆身可点选');
  eq(findTopHitShapeIndex([pen], 200, 150, 1, measure), 0, '画笔笔画可点选');
  eq(findTopHitShapeIndex([text], 120, 120, 2, measure), 0, '文字内部可点选');
  eq(findTopHitShapeIndex(shapes, 120, 120, 2, measure), 4, '重叠时最上层（文字）优先');
  eq(findTopHitShapeIndex(shapes, 1500, 900, 1, measure), -1, '空白不命中（点空白取消选中）');
  const two = [{ ...mos }, { ...mos, x0: 150, x1: 350 }];
  eq(findTopHitShapeIndex(two, 200, 150, 1, measure), 1, '重叠标注选最上层');
}

// ---------- 导出合成坐标一致性 ----------
// compose 以 translate(-sel.x0,-sel.y0) 后同一 drawShape 绘制全部标注；
// 移动后标注在导出图中的位置 = 编辑坐标 - 选区原点，马赛克采样区域同理。
{
  const selOrigin = { x: 50, y: 40 };
  const moved = drag(mos, 'move', 200, 150, 260, 190).out;
  const r = mosaicRegion(moved, W, H);
  eq(r.x0 - selOrigin.x, 110, '导出图马赛克采样区 x = 编辑 x - 选区原点');
  eq(r.y0 - selOrigin.y, 100, '导出图马赛克采样区 y = 编辑 y - 选区原点');
  const tb = shapeBounds(drag(text, 'move', 140, 120, 190, 170).out, 2, measure);
  near(tb.x0 - selOrigin.x, 150 - 4 - 50, 0.001, '导出图文字框 x 与编辑所见一致');
  const shot = rd('src/js/shot.js');
  const compose = shot.slice(shot.indexOf('function compose()'), shot.indexOf('function askTextInline'));
  ok(compose.includes('c.translate(-r.x0, -r.y0)'), 'compose 平移到选区原点');
  ok(compose.includes('drawShape(c, s)'), 'compose 与编辑共用 drawShape');
  ok(!compose.includes('f59e0b') && !compose.includes('shapeSelectHandles'),
    '选中框/手柄不进导出图');
  ok(shot.includes('drawImage(m.canvas, m.x + ox, m.y + oy)'),
    '马赛克 drawImage 服从合成偏移');
}

// ---------- shot.js 状态机口径（源码断言） ----------
{
  const shot = rd('src/js/shot.js');
  // stash21 纠正：编辑不再只认框选工具，任意工具点中标注直接编辑
  ok(shot.includes('resolveShotPointerAction(cx)'), '任意工具点标注直接编辑（stash21）');
  ok(shot.includes('beginShapeDrag(cx.picked, cx.shapeHandle, p)'), '选中手柄优先拖角');
  ok(shot.includes("beginShapeDrag(cx.shapeIdx >= 0 ? shapes[cx.shapeIdx] : cx.picked, 'move', p)"), '点标注选中并移动');
  ok(shot.includes('setSelected(null); // 点空白取消选中'), '点空白取消选中');
  ok((shot.match(/setSelected\(null\);/g) || []).length >= 4,
    '绘制工具落笔取消选中（新建不被挡）');
  ok(shot.includes('setSelected(s);'), '刚确认标注自动选中');
  ok(shot.includes("ev.key === 'Delete'"), 'Delete 键删除选中');
  ok(shot.includes("getElementById('delShape')"), '删除按钮接线');
  ok(shot.includes("op: 'transform'"), '移动/缩放记撤销');
  ok(shot.includes('function performRedo()'), '重做存在');
  ok(shot.includes("ev.key.toLowerCase() === 'y'"), 'Ctrl+Y 重做');
  ok(shot.includes('redoStack = [];'), '新操作清空重做栈');
  ok(shot.includes('if (!shapesEqual(d.orig, d.shape))'), '纯点选不记撤销');
  const html = rd('src/shot.html');
  ok(html.includes('id="delShape"'), '工具栏删除按钮');
  ok(html.includes('已添加的标注不用切工具，直接点住拖动移动、拖角改大小'), '提示文案说明口径');
}

ok(rd('package.json').includes('node scripts/test_stash20_shot.mjs'), 'package.json test 链挂载');
console.log(`test_stash20_shot: ${count()} assertions passed`);
