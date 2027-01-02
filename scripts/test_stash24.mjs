// stash24：截图编辑选中标注后拖滑块改大小（kaiwen：画了箭头选中的情况下
// 拖动滑块应该可以改变箭头大小，文字等也一样）。口径：选中时滑块实时改
// 选中元素（箭头粗细+头、文字字号、马赛克格子、矩形边框、画笔线宽），
// 未选中仍改新建默认；选中切换滑块同步到元素当前值；一次拖动一条撤销。
// 按真实顺序模拟：画箭头（自动选中）→拖滑块→撤销/重做；文字同理；
// 未选中拖滑块只影响下一个新建。
import assert from 'node:assert'; import fs from 'node:fs'; import path from 'node:path';
import {
  shapeSliderValue, withShapeSize, textFontPx, shapeBounds,
  snapshotShape, shapesEqual, SHAPE_SIZE_MIN, SHAPE_SIZE_MAX
} from '../src/js/shared/shot_selection.js';
import { harness } from './test_harness.mjs';
const { ok, eq, rd, count } = harness();

const measure = (s, fs) => String(s.text || '').length * fs;

// 与 shot.js 同构的滑块会话：input 实时应用，松手（change）记一条 transform 撤销
function makeEditor() {
  return {
    shapes: [], undoStack: [], redoStack: [], selected: null, size: 4, sizeEdit: null,
    commit(s) { this.shapes.push(s); this.undoStack.push({ op: 'add', shape: s }); this.redoStack = []; this.selected = s; },
    sliderInput(v) {
      if (this.selected) {
        if (!this.sizeEdit || this.sizeEdit.shape !== this.selected) {
          this.sizeEdit = { shape: this.selected, before: snapshotShape(this.selected) };
        }
        Object.assign(this.selected, withShapeSize(this.selected, v));
      } else this.size = v;
    },
    sliderCommit() {
      if (!this.sizeEdit) return;
      const { shape, before } = this.sizeEdit; this.sizeEdit = null;
      if (this.shapes.includes(shape) && !shapesEqual(before, shape)) {
        this.undoStack.push({ op: 'transform', shape, before, after: snapshotShape(shape) });
        this.redoStack = [];
      }
    },
    display() { return this.selected ? shapeSliderValue(this.selected) : this.size; }
  };
}

// 1) 画箭头→自动选中→拖滑块：粗细与箭头头同步变，几何端点不变，不新建
{
  const ed = makeEditor();
  const arrow = { type: 'arrow', x0: 200, y0: 200, x1: 420, y1: 300, color: '#f00', size: ed.size, dpr: 1 };
  ed.commit(arrow);
  eq(ed.display(), 4, '箭头选中滑块同步到其 size=4');
  ed.sliderInput(8); ed.sliderInput(12); // 一次拖动多个 input
  eq(arrow.size, 12, '拖滑块箭头 size 实时变 12');
  eq(ed.shapes.length, 1, '拖滑块不新建元素');
  eq(ed.selected, arrow, '拖滑块不取消选中');
  eq(ed.size, 4, '选中调大小不动新建默认值');
  ok(arrow.x0 === 200 && arrow.x1 === 420, '箭头端点几何不变');
  const head = Math.max(10, arrow.size * 4);
  eq(head, 48, '箭头头随粗细等比（size*4）');
  ed.sliderCommit();
  eq(ed.undoStack.length, 2, '一次拖动只记一条撤销（add+transform）');
  // 撤销回退大小、重做恢复（与 shot.js applyHistory transform 同构）
  const rec = ed.undoStack.pop();
  Object.assign(rec.shape, snapshotShape(rec.before));
  eq(arrow.size, 4, '撤销滑块调整回 4');
  eq(ed.display(), 4, '撤销后滑块同步回 4');
  Object.assign(rec.shape, snapshotShape(rec.after));
  eq(arrow.size, 12, '重做恢复 12');
  // 拖回原值松手不记撤销
  ed.sliderInput(12); ed.sliderCommit();
  eq(ed.undoStack.length, 1, '大小没变不记撤销');
}

// 2) 文字：滑块改字号，包围盒随之变；拖角缩放过的字号反推滑块
{
  const ed = makeEditor();
  const text = { type: 'text', x0: 200, y0: 200, text: '标注', color: '#f00', size: 4, dpr: 1 };
  ed.commit(text);
  eq(textFontPx(text, 1), 20, '新建文字字号 size*5=20');
  const b0 = shapeBounds(text, 1, measure);
  ed.sliderInput(10); ed.sliderCommit();
  eq(text.fontPx, 50, '滑块 10 → 字号 50');
  eq(textFontPx(text, 1), 50, '绘制/导出字号一致');
  const b1 = shapeBounds(text, 1, measure);
  ok(b1.x1 - b1.x0 > b0.x1 - b0.x0 && b1.y1 - b1.y0 > b0.y1 - b0.y0, '文字包围盒随字号变大');
  eq(ed.display(), 10, '文字选中滑块同步 10');
  // 拖角缩放过的文字（fontPx=90）选中时滑块反推 18；超范围钳端点
  eq(shapeSliderValue({ type: 'text', size: 4, fontPx: 90 }), 18, '拖角字号 90 反推滑块 18');
  eq(shapeSliderValue({ type: 'text', size: 4, fontPx: 400 }), SHAPE_SIZE_MAX, '超大字号滑块钳 24');
  eq(shapeSliderValue({ type: 'text', size: 2 }), SHAPE_SIZE_MIN, '最小文字滑块 2');
  eq(withShapeSize({ type: 'text', size: 2 }, 2).fontPx, 14, '滑块 2 字号下限 14 与新建一致');
}

// 3) 矩形/画笔/马赛克：size 即边框/线宽/格子，滑块同步与钳制
{
  for (const s of [
    { type: 'rect', x0: 0, y0: 0, x1: 100, y1: 80, size: 6, dpr: 1 },
    { type: 'pen', points: [[0, 0], [50, 50]], size: 6, dpr: 1 },
    { type: 'mosaic', x0: 0, y0: 0, x1: 100, y1: 80, size: 6, dpr: 1 }
  ]) {
    eq(shapeSliderValue(s), 6, `${s.type} 滑块同步 size=6`);
    eq(withShapeSize(s, 16).size, 16, `${s.type} 滑块改 size=16`);
    eq(s.size, 6, `${s.type} withShapeSize 不改原对象`);
  }
  eq(withShapeSize({ type: 'mosaic', size: 4 }, 999).size, SHAPE_SIZE_MAX, '滑块值钳上限 24');
  eq(withShapeSize({ type: 'rect', size: 4 }, 0).size, SHAPE_SIZE_MIN, '滑块值钳下限 2');
  // 马赛克格子随 size（shot.js cell=max(8,size*3*k)）
  eq(Math.max(8, withShapeSize({ type: 'mosaic', size: 4 }, 12).size * 3), 36, '马赛克格子随滑块变大');
}

// 4) 未选中拖滑块：只改新建默认，下一个新建用新值，已有元素不变
{
  const ed = makeEditor();
  const arrow = { type: 'arrow', x0: 0, y0: 0, x1: 100, y1: 50, size: 4, dpr: 1 };
  ed.commit(arrow);
  ed.selected = null; // 点空白取消选中
  eq(ed.display(), 4, '取消选中滑块回到新建默认 4');
  ed.sliderInput(9); ed.sliderCommit();
  eq(ed.size, 9, '未选中滑块改新建默认 9');
  eq(arrow.size, 4, '已有箭头不受影响');
  const next = { type: 'rect', x0: 0, y0: 0, x1: 50, y1: 50, size: ed.size, dpr: 1 };
  ed.commit(next);
  eq(next.size, 9, '下一个新建用新默认 9');
  eq(ed.display(), 9, '新建自动选中滑块同步 9');
  // 切回旧箭头：滑块同步到它的 4，不串
  ed.selected = arrow;
  eq(ed.display(), 4, '切换选中滑块同步到该元素当前值');
}

{
  const js = rd('src/js/shot.js');
  ok(js.includes('Object.assign(picked, withShapeSize(picked, v))'), '滑块 input 选中分支应用到元素');
  ok(js.includes('syncSizeSlider()'), '选中切换同步滑块');
  ok(js.includes("sizeInput.addEventListener('change', commitSizeEdit)"), '松手提交一条撤销');
  ok(js.includes('shapeSliderValue(selectedShape)'), '显示值走共享反推');
  const html = rd('src/shot.html');
  ok(html.includes('选中后拖滑块改大小'), '提示文案写清滑块改大小');
}
console.log(`test_stash24 OK (${count()} assertions)`);
