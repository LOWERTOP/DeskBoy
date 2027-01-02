// stash21：截图编辑标注仍无法编辑（kaiwen 实机：拖完矩形框光标还是十字、
// 无法编辑已添加元素）。根因：stash20 编辑只认框选工具，画完停在绘制工具
// 点元素只会新建。修复口径：除橡皮擦外任意工具下点中已添加标注直接编辑，
// 光标随命中变（移动/缩放），空白才新建。按真实操作顺序模拟：
// 框选→选绘制工具画标注→不切工具悬停/点选/拖动/拖角→删除→导出对位。
import assert from 'node:assert'; import fs from 'node:fs'; import path from 'node:path';
import {
  shapeBounds, findTopHitShapeIndex, hitShapeHandle, computeShapeDragBounds,
  transformShape, resolveShotPointerAction, resolveShotCursor, hitSelectionHandle
} from '../src/js/shared/shot_selection.js';
import { harness } from './test_harness.mjs';
const { ok, eq, rd, count } = harness();

const W = 1920, H = 1080;
const measure = (s, fs) => String(s.text || '').length * fs;
const sel = { x0: 50, y0: 50, x1: 900, y1: 700 }; // 已框选的裁剪区

// 与 shot.js pointerContext 同构的命中上下文（同一共享函数，防分叉）
function ctxAt(tool, shapes, picked, px, py) {
  const pb = picked ? shapeBounds(picked, 1, measure) : null;
  return {
    tool,
    cropHit: hitSelectionHandle(px, py, sel, 10),
    shapeHandle: pb ? hitShapeHandle(px, py, pb, 10, picked.type === 'text') : null,
    shapeIdx: findTopHitShapeIndex(shapes, px, py, 1, measure,
      tool === 'eraser' ? {} : { filled: true }),
    inPickedBounds: !!(pb && px >= pb.x0 && px <= pb.x1 && py >= pb.y0 && py <= pb.y1)
  };
}

// 五种标注：画完停在各自绘制工具（kaiwen 的自然路径），不切工具直接编辑
const cases = [
  { tool: 'rect', shape: { type: 'rect', x0: 200, y0: 200, x1: 400, y1: 320, color: '#f00', size: 4, dpr: 1 }, grab: [300, 260] }, // 矩形内部
  { tool: 'arrow', shape: { type: 'arrow', x0: 200, y0: 200, x1: 420, y1: 300, color: '#f00', size: 4, dpr: 1 }, grab: [310, 250] },
  { tool: 'pen', shape: { type: 'pen', points: [[200, 200], [300, 260], [400, 220]], color: '#f00', size: 4, dpr: 1 }, grab: [250, 230] },
  { tool: 'mosaic', shape: { type: 'mosaic', x0: 200, y0: 200, x1: 400, y1: 320, size: 4, dpr: 1 }, grab: [250, 230] },
  { tool: 'text', shape: { type: 'text', x0: 200, y0: 200, text: '标注', color: '#f00', size: 4, dpr: 1 }, grab: [220, 210] }
];
for (const { tool, shape, grab } of cases) {
  const shapes = [shape];
  const picked = shape; // commitShape 自动选中
  // 悬停已添加元素：光标必须变移动，不能还是十字
  eq(resolveShotCursor(ctxAt(tool, shapes, picked, grab[0], grab[1])), 'move',
    `${tool} 画完悬停元素光标=move（非十字）`);
  // 点下：进入移动编辑，不是新建
  eq(resolveShotPointerAction(ctxAt(tool, shapes, picked, grab[0], grab[1])), 'shape-move',
    `${tool} 画完点元素=shape-move（非新建）`);
  // 拖动 60,40：几何真移动
  const b0 = shapeBounds(shape, 1, measure);
  const moved = transformShape(shape, b0,
    computeShapeDragBounds(b0, 'move', grab[0], grab[1], grab[0] + 60, grab[1] + 40, W, H));
  const mb = shapeBounds(moved, 1, measure);
  ok(Math.abs(mb.x0 - b0.x0 - 60) < 0.01 && Math.abs(mb.y0 - b0.y0 - 40) < 0.01,
    `${tool} 拖动后包围盒平移 60,40`);
  // 选中框 se 角：悬停缩放光标、点下进 resize、拖大生效
  const se = { x: b0.x1, y: b0.y1 };
  eq(resolveShotCursor(ctxAt(tool, shapes, picked, se.x, se.y)), 'nwse-resize',
    `${tool} 悬停 se 角光标=nwse-resize`);
  eq(resolveShotPointerAction(ctxAt(tool, shapes, picked, se.x, se.y)), 'shape-resize',
    `${tool} 点 se 角=shape-resize`);
  const grown = transformShape(shape, b0,
    computeShapeDragBounds(b0, 'se', se.x, se.y, se.x + 80, se.y + 60, W, H,
      shape.type === 'text' ? { uniform: true } : {}));
  const gb = shapeBounds(grown, 1, measure);
  ok(gb.x1 - gb.x0 > b0.x1 - b0.x0, `${tool} 拖角后变大`);
  // 空白处（裁剪区内无标注）：仍按当前工具新建，光标十字
  eq(resolveShotPointerAction(ctxAt(tool, shapes, picked, 700, 600)),
    tool === 'text' ? 'text' : 'draw', `${tool} 空白处仍新建`);
  eq(resolveShotCursor(ctxAt(tool, shapes, picked, 700, 600)), 'crosshair',
    `${tool} 空白处光标十字`);
}

// 未选中（点空白取消后）也能点选任意已添加元素
{
  const rect = cases[0].shape;
  eq(resolveShotPointerAction(ctxAt('rect', [rect], null, 300, 260)), 'shape-move',
    '未选中时矩形内部点选移动');
  // 橡皮擦口径不变：矩形内部不命中（只认边框），边框命中删除
  eq(ctxAt('eraser', [rect], null, 300, 260).shapeIdx, -1, '橡皮擦矩形内部不误删');
  eq(resolveShotPointerAction(ctxAt('eraser', [rect], null, 200, 260)), 'erase',
    '橡皮擦点边框删除');
  eq(resolveShotCursor(ctxAt('eraser', [rect], null, 200, 260)), 'pointer',
    '橡皮擦悬停边框光标 pointer');
}
// 框选工具原口径不回归：空白重画、选区内平移、边框调大小、点标注移动
{
  const rect = cases[0].shape;
  eq(resolveShotPointerAction(ctxAt('select', [], null, 1000, 800)), 'crop-new', '框选空白重画');
  eq(resolveShotPointerAction(ctxAt('select', [], null, 700, 600)), 'crop-move', '框选区内平移');
  eq(resolveShotPointerAction(ctxAt('select', [], null, 50, 300)), 'crop-resize', '框选边框调大小');
  eq(resolveShotPointerAction(ctxAt('select', [rect], rect, 300, 260)), 'shape-move', '框选工具点标注移动');
  eq(resolveShotCursor(ctxAt('select', [], null, 700, 600)), 'move', '框选区内光标 move');
}
// 源码接线：shot.js 真实事件走共享决策、切框选重置光标、退化标注不入列
{
  const js = rd('src/js/shot.js');
  ok(js.includes('resolveShotPointerAction(cx)'), 'pointerdown 走共享决策');
  ok(js.includes('resolveShotCursor(cx)'), 'hover 走共享光标决策');
  ok(js.includes("tool === 'select') view.style.cursor = 'default'"), '切框选重置光标');
  ok(js.includes('degenerate'), '退化标注不入列');
  ok(!js.includes("if (tool === 'select') {\n    const picked"), '旧的仅框选编辑分支已移除');
  const html = rd('src/shot.html');
  ok(html.includes('不用切工具'), '提示文案写清不用切工具');
}
console.log(`test_stash21 OK (${count()} assertions)`);
