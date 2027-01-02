// Dev.77 fix3+4: pet.ini 降频/跳过相同写盘 + 开发者模式摸头/身体/圆环判定区显示
import assert from 'node:assert';
import {
  STAT_SAVE_INTERVAL_SEC, CONFIG_SAVE_THROTTLE_SEC,
  statSaveDue, snapshotUnchanged, statWritesPerHour,
} from '../src/js/shared/persist_logic.js';
import {
  devOverlayRects, drawDevOverlay, devHeadOverlay, ringDevGeometry,
  ringSectorAt, RING_HIT_INNER_K, RING_HIT_OUTER_K, DEV_HEAD_FALLBACK_NY,
} from '../src/js/shared/dev_overlay.js';
import { headBoxFromEyes, pointInBox, inverseFramePoint } from '../src/js/shared/interact_logic.js';
import { projectFramePoint } from '../src/js/shared/frame_layout.js';
import { harness } from './test_harness.mjs';
const { okName: ok, deepEq: eq, read, bump, count } = harness();

const near = (a, b, name) => { assert(Math.abs(a - b) < 1e-9, `${name}: ${a} != ${b}`); bump(); };

// ---------- fix3: 统计间隔 20s -> 300s，量化写盘次数 ----------
eq(STAT_SAVE_INTERVAL_SEC, 300, '统计落盘间隔300s');
eq(statWritesPerHour(20), 180, '旧: 静置180次/小时');
eq(statWritesPerHour(), 12, '新: 静置12次/小时');
eq(CONFIG_SAVE_THROTTLE_SEC, 2, '真配置变化合并节流2s(修复C,原1.2s最高0.83次/秒)');
ok(!statSaveDue(1000, 1000), '刚落盘不重复置dirty');
ok(!statSaveDue(1300, 1000), '300s整未到(>口径)');
ok(statSaveDue(1300.1, 1000), '超300s置dirty');
ok(!statSaveDue(NaN, 0) && !statSaveDue(100, NaN), '坏时间不置dirty');

// ---------- fix3: 快照相同跳过 ----------
ok(snapshotUnchanged('[pet]\nx = 1\n', '[pet]\nx = 1\n'), '相同快照跳过');
ok(!snapshotUnchanged('[pet]\nx = 2\n', '[pet]\nx = 1\n'), '变化快照照常写');
ok(!snapshotUnchanged('[pet]\nx = 1\n', null), '首写不跳过');
ok(!snapshotUnchanged('', ''), '空快照不跳过(走原路径)');

const main = read('../src/js/pet/main.js');
ok(main.includes('statSaveDue(curWall, S.statSaveAt)'), 'main统计走300s纯函数');
ok(!main.includes('S.statSaveAt > 20'), 'main无旧20s统计写盘');
ok(main.includes('if (S.dirty) persist();'), 'main tick把dirty交给persist合并调度');
ok(main.includes('persistDelaySec(now(), lastWriteStartedAt)'), 'main合并窗口按上次实际写盘计');
ok(main.includes('snapshotUnchanged(snapshot, lastSavedSnapshot)'), 'main相同快照跳过写盘');
ok(main.includes('lastSavedSnapshot = snapshot'), 'main成功后记录快照');
const cfgRs = read('../src-tauri/src/config.rs');
const mergedAt = cfgRs.indexOf('let merged = merge_unknown');
const sameAt = cfgRs.indexOf('if merged == old');
const tmpAt = cfgRs.indexOf('ini.tmp');
ok(mergedAt >= 0 && sameAt > mergedAt && tmpAt > sameAt, 'config.rs合并后相同直接return,不写tmp不rename');

// ---------- fix4: 头部框投影与判定同口径（flip/rot/scale/锚点往返） ----------
const boxes = [[178, 121, 210, 148], [231, 121, 248, 144]];
const headBox = headBoxFromEyes(boxes, 356, 518);
for (const tr of [
  { iw: 356, ih: 518, ax: 178, ay: 440, s: 1.4, rot: 0, flipX: false, flipY: false, anchorX: 300, anchorY: 600 },
  { iw: 356, ih: 518, ax: 178, ay: 440, s: 0.8, rot: 0, flipX: true, flipY: false, anchorX: 300, anchorY: 600 },
  { iw: 356, ih: 518, ax: 178, ay: 440, s: 1.1, rot: 180, flipX: false, flipY: true, anchorX: 300, anchorY: 600 },
  { iw: 356, ih: 518, ax: 178, ay: 440, s: 2, rot: 35, flipX: true, flipY: false, anchorX: 300, anchorY: 600 },
]) {
  // 显示多边形四角 = 头部框四角正向投影（engine.headRegionNorm 同式，CW/CH 归一化前）
  const poly = [[headBox.x0, headBox.y0], [headBox.x1, headBox.y0],
    [headBox.x1, headBox.y1], [headBox.x0, headBox.y1]]
    .map(([x, y]) => projectFramePoint(tr, x, y));
  // 判定口径：画布点逆变换回原图后 pointInBox。中心必中、远点必不中，
  // 且多边形每角逆变换恰回头部框对应角（显示边界=判定边界）
  const center = projectFramePoint(tr, headBox.cx, headBox.cy);
  const [csx, csy] = inverseFramePoint(tr, center[0], center[1]);
  ok(pointInBox(headBox, csx, csy), `flip=${tr.flipX} rot=${tr.rot} 头中心判定命中`);
  const far = projectFramePoint(tr, headBox.cx, headBox.y1 + 300);
  const [fsx, fsy] = inverseFramePoint(tr, far[0], far[1]);
  ok(!pointInBox(headBox, fsx, fsy), `flip=${tr.flipX} rot=${tr.rot} 头外判定不命中`);
  poly.forEach((p, i) => {
    const [bx, by] = inverseFramePoint(tr, p[0], p[1]);
    near(bx, [headBox.x0, headBox.x1, headBox.x1, headBox.x0][i], '显示角逆变换回判定框x');
    near(by, [headBox.y0, headBox.y0, headBox.y1, headBox.y1][i], '显示角逆变换回判定框y');
  });
}

// devHeadOverlay: stage 归一化 -> 画布逻辑坐标映射（padL/headroom/baseW/petH）
const lay = { W: 340, H: 460, baseW: 300, petH: 340, padL: 20, padT: 10, headroom: 60 };
const visible = { x: 80, y: 170, w: 150, h: 204 };
const head = devHeadOverlay({ lay, visible, headNorm: [[0.3, 0.1], [0.7, 0.1], [0.7, 0.4], [0.3, 0.4]] });
eq(head.fallback, false, '有眼框非降级');
eq(head.poly, [[110, 104], [230, 104], [230, 206], [110, 206]], '头部多边形映射');
eq(head.body, visible, '身体区=可见盒');
// 无眼框降级: ny<=0.45（与 interact 判定一致），横向取可见盒
eq(DEV_HEAD_FALLBACK_NY, 0.45, '降级阈值与interact一致');
const fb = devHeadOverlay({ lay, visible, headNorm: null });
eq(fb.fallback, true, '无眼框降级标记');
eq(fb.rect, { x: 80, y: 70, w: 150, h: 0.45 * 340 }, '降级矩形=stage上45%');
eq(devHeadOverlay({ lay, visible: null, headNorm: 'bad' }).rect,
  { x: 20, y: 70, w: 300, h: 0.45 * 340 }, '无可见盒降级整stage宽');
eq(devHeadOverlay({ lay: null }), null, '无布局返回null不抛错');
const interact = read('../src/js/pet/interact.js');
ok(interact.includes('hit.ny <= 0.45'), 'interact降级口径仍0.45(改判定须同步显示)');

// ---------- fix4: 圆环几何与 ringHit 同口径 ----------
eq(RING_HIT_INNER_K, 0.44, '中心判定半径0.44R');
eq(RING_HIT_OUTER_K, 1.3, '触发外半径1.3R');
const items = [{ label: '甲' }, { label: '乙' }, { label: '丙' }, { label: '添加' }];
const g = ringDevGeometry({ cx: 200, cy: 200, r: 100, items, active: 1 });
near(g.rInner, 44, '中心圆半径'); near(g.rOuter, 130, '外圈半径');
eq(g.sectors.length, 4, '扇区数=items数');
near(g.sectors[0].a0, -Math.PI / 2, '0号扇区起于正上方');
near(g.sectors[1].a0, 0, '1号扇区起于正右方');
eq(g.sectors.map(s => s.active), [false, true, false, false], 'active扇区标记');
// 采样点判定: 中心/外圈外/各扇区中线/边界两侧
eq(ringSectorAt(200, 200, 100, 4, 200, 200), -2, '圆心=中心设置');
eq(ringSectorAt(200, 200, 100, 4, 200 + 43, 200), -2, '0.44R内=中心');
eq(ringSectorAt(200, 200, 100, 4, 200 + 45, 200), 1, '刚出中心圆进扇区');
eq(ringSectorAt(200, 200, 100, 4, 200, 200 - 129), 0, '正上方近外圈=0号');
eq(ringSectorAt(200, 200, 100, 4, 200, 200 - 131), -1, '超1.3R无触发');
eq(ringSectorAt(200, 200, 100, 4, 200 - 100, 200), 3, '正左方=3号');
eq(ringSectorAt(200, 200, 100, 4, 200, 200 + 100), 2, '正下方=2号');
// 显示扇区边界与判定分界逐点一致: 边界角两侧微偏落入相邻扇区
for (const s of g.sectors) {
  const rm = (g.rInner + g.rOuter) / 2;
  const before = ringSectorAt(200, 200, 100, 4,
    200 + Math.cos(s.a0 - 0.01) * rm, 200 + Math.sin(s.a0 - 0.01) * rm);
  const after = ringSectorAt(200, 200, 100, 4,
    200 + Math.cos(s.a0 + 0.01) * rm, 200 + Math.sin(s.a0 + 0.01) * rm);
  eq(after, s.i, `扇区${s.i}边界内侧判定`);
  eq(before, (s.i + 3) % 4, `扇区${s.i}边界外侧判定`);
}
eq(ringDevGeometry({ cx: NaN, cy: 0, r: 100, items }), null, '坏圆环几何返回null');

// ---------- fix4: 绘制调用（标签/半径/active） ----------
const calls = [];
const ctx = new Proxy({}, {
  get: (t, k) => {
    if (k === 'measureText') return () => ({ width: 40 });
    return (...a) => calls.push([k, ...a]);
  },
  set: () => true,
});
const rects = devOverlayRects({ crop: null, lay, box: { x: 0.2, y: 0.3, w: 0.5, h: 0.6 } });
ok(drawDevOverlay(ctx, rects, 1, { head, ring: g }) === true, '带判定区绘制成功');
const texts = calls.filter(c => c[0] === 'fillText').map(c => String(c[1]));
ok(texts.some(t => t.includes('摸头区')), '摸头区标签');
ok(texts.some(t => t.includes('身体区')), '身体区标签');
ok(texts.some(t => t.includes('扇区1') && t.includes('乙')), 'active扇区标签含名字');
ok(texts.some(t => t.includes('1.3R')), '触发外半径标签');
ok(texts.some(t => t.includes('中心')), '中心圆标签');
const arcRadii = calls.filter(c => c[0] === 'arc').map(c => c[3]);
ok(arcRadii.includes(130) && arcRadii.includes(44) && arcRadii.includes(100),
  '三圈半径=1.3R/0.44R/视觉R');
calls.length = 0;
drawDevOverlay(ctx, rects, 1, { head: fb, ring: null });
ok(calls.some(c => c[0] === 'fillText' && String(c[1]).includes('无眼框·上半身降级')), '降级标注文案');
calls.length = 0;
drawDevOverlay(ctx, rects, 1); // 无 extra 兼容旧调用
ok(!calls.some(c => c[0] === 'fillText' && String(c[1]).includes('摸头')), '无extra不画判定区');

ok(main.includes('if (_devOverlay && canvas && engine.ctx)'), 'main门控:关时不计算不绘制');
ok(main.includes('engine.headRegionNorm(t)'), 'main取头部判定区');
ok(main.includes('S.ring && bridge.isDesktop()'), '圆环判定区仅桌面有圆环时画');
const engine = read('../src/js/engine/engine.js');
ok(engine.includes('_headBoxNow(now)') && engine.includes('headRegionNorm(now'),
  'engine判定与显示共用_headBoxNow');
eq((engine.match(/eyeBoxes\.get/g) || []).length, 4, '眼框选取只在共用helper+气泡锚点(各idx/#0两处;懒加载回退后无编译缓存选取)');
const setup = read('../src/js/panel/page_setup.js');
ok((setup.match(/摸头判定区/g) || []).length >= 2, '设置文案双端说明新增显示');
ok((setup.match(/1\.3R/g) || []).length >= 2, '设置文案说明触发半径');
console.log(`test_dev77fix34_persist_devoverlay: ${count()} passed`);
