// Dev.77-fix6 回归：提醒牌特效助手预览与运行时
// 真实包 char-default.zip（小黄人）：大笑 50 帧绑 remindBoard，microMotion 只有
// 挠头选区、无 board 选区 -> 助手看不到牌、运行时提醒切大笑也无牌可举。
// 修复口径：remindBoard 绑定动作无 board 时助手补虚拟提醒牌（触发=提醒时，
// 预览常显例牌可调位置，编辑实化）；运行时提醒有文字且无 board 选区时
// 按同一默认框兜底；删牌/清特效 noDefaultBoard、关掉的 board 均真关不复活。
// 手动新增 board 默认触发仍 always（既有口径）；其他特效添加即预览同口径。
import {
  MICRO_OVERLAY_FX_MODES, defaultBoardRegion, withDefaultBoardRegion,
  fallbackBoardRegion, fxRegionActive, resolveFxTrigger, defaultFxTrigger,
  drawMicroFxRegion,
} from '../src/js/shared/micro_fx.js';

import { harness } from './test_harness.mjs';
const { ok, eq, read, count } = harness();

// 真实包大笑动作的 microMotion（skinOverrides.default，effects 为空）
const laughRegs = [{ alwaysOn: true, amp: 6, angle: 0, box: [0.285, 0.137, 0.731, 0.369], enabled: true, mode: 'scratch', period: 3, trigger: 'always' }];

// ① 助手：remindBoard 绑定 + 无 board -> 补虚拟提醒牌，原选区不动
const withBoard = withDefaultBoardRegion(laughRegs, true, false);
eq(withBoard.length, 2, '大笑补虚拟提醒牌');
eq(withBoard[0].mode, 'scratch', '原挠头选区保留在前');
const vb = withBoard[1];
eq(vb.mode, 'board', '虚拟选区为提醒牌');
eq(vb.trigger, 'remind', '虚拟提醒牌触发=提醒时（日常轮换不常显）');
eq(vb.alwaysOn, false, '虚拟提醒牌非常开');
eq(vb.enabled, true, '虚拟提醒牌默认开');
ok(vb.box[1] >= 0 && vb.box[3] <= 0.3 && vb.box[2] > vb.box[0], '默认框在头顶上方');
eq(laughRegs.length, 1, '不改原数组');
// 非绑定动作不补；已有 board（含关掉的）不补；opt-out 不补；满 16 不补
eq(withDefaultBoardRegion(laughRegs, false, false).length, 1, '非 remindBoard 动作不补牌');
eq(withDefaultBoardRegion([...laughRegs, { mode: 'board', enabled: true, box: [0, 0, 1, 0.2] }], true, false).length, 2, '已有 board 不重复补');
eq(withDefaultBoardRegion([...laughRegs, { mode: 'board', enabled: false, box: [0, 0, 1, 0.2] }], true, false).length, 2, '关掉的 board 不复活');
eq(withDefaultBoardRegion(laughRegs, true, true).length, 1, 'noDefaultBoard opt-out 不补');
eq(withDefaultBoardRegion(Array.from({ length: 16 }, () => ({ mode: 'snow' })), true, false).length, 16, '满 16 选区不补');

// ② 运行时兜底：无 board -> 默认牌；有 board/关掉/opt-out/整组关 -> 不兜底
ok(fallbackBoardRegion(laughRegs, { enabled: true }), '大笑无 board 时运行时兜底举牌');
ok(fallbackBoardRegion([], null), '无 micro 配置也兜底');
ok(fallbackBoardRegion([{ mode: 'scratch', box: [0, 0, 1, 1] }], { mode: 'scratch', box: [0, 0, 1, 1] }), '单框 compat 无 board 兜底');
eq(fallbackBoardRegion([{ mode: 'board', enabled: true }], { enabled: true }), null, '已有 board 用用户选区');
eq(fallbackBoardRegion([{ mode: 'board', enabled: false }], { enabled: true }), null, '关掉 board 真关');
eq(fallbackBoardRegion(laughRegs, { enabled: true, noDefaultBoard: true }), null, '删牌 opt-out 真关');
eq(fallbackBoardRegion(laughRegs, { enabled: false }), null, '整组关闭不兜底');
// 兜底/虚拟牌触发判定：提醒时显示、日常不显示
eq(fxRegionActive(defaultBoardRegion(), { remind: true, board: true }), true, '提醒时举牌');
eq(fxRegionActive(defaultBoardRegion(), {}), false, '日常不举牌');
eq(resolveFxTrigger(defaultBoardRegion()), 'remind', '助手下拉回填提醒时');
// 手动新增 board 默认仍 always（既有口径不回退）；老包无 trigger board 按旧信号
eq(defaultFxTrigger('board'), 'always', '手动新增提醒牌默认常开不变');
eq(fxRegionActive({ mode: 'board' }, { board: true }), true, '老包 board 提醒信号显示');
eq(fxRegionActive({ mode: 'board', trigger: 'remind' }, { remind: true }), true, '疑问已有 remind 触发牌显示');

// ③ 预览绘制：board 无 boardText 时常显例牌文字；全部 overlay 特效添加即有绘制
function mockCtx() {
  const texts = [];
  return { texts, globalAlpha: 1, font: '', fillStyle: '', strokeStyle: '', lineWidth: 1,
    textAlign: '', textBaseline: '',
    save() {}, restore() {}, translate() {}, rotate() {}, beginPath() {}, closePath() {},
    moveTo() {}, lineTo() {}, ellipse() {}, rect() {}, roundRect() {}, clip() {},
    fill() {}, stroke() {}, strokeText() {},
    fillText(s) { texts.push(String(s)); },
    measureText(s) { return { width: String(s).length * 10 }; },
    createRadialGradient() { return { addColorStop() {} }; } };
}
const ctx1 = mockCtx();
eq(drawMicroFxRegion(ctx1, defaultBoardRegion(), { x: 10, y: 10, w: 220, h: 70 }, 1.0), true, '例牌绘制');
ok(ctx1.texts.some(t => t.includes('提醒')), '预览常显例牌文字');
const ctx2 = mockCtx();
drawMicroFxRegion(ctx2, defaultBoardRegion(), { x: 10, y: 10, w: 220, h: 70 }, 1.0, { boardText: '开会了' });
ok(ctx2.texts.includes('开会了'), '运行时文字来源=提醒文本');
for (const mode of MICRO_OVERLAY_FX_MODES) {
  const c = mockCtx();
  eq(drawMicroFxRegion(c, { mode, enabled: true, amp: 6, period: 3, angle: 0 },
    { x: 0, y: 0, w: 200, h: 120 }, 0.7), true, `${mode} 预览可绘制`);
}

// ④ 接线：助手补牌/预览不依赖触发与动画开关，运行时兜底，删/清 opt-out
const geo = read('../src/js/calibrator/geometry.js');
ok(geo.includes('withDefaultBoardRegion(regs, isRemindBoardBoundAction(actId)'), 'microRegionsOf 按 remindBoard 绑定补牌');
ok(geo.includes("cfg.noDefaultBoard === true"), 'opt-out 读入');
ok(geo.includes('noDefaultBoard: true } : {})'), 'ensureEditable 保留 opt-out');
ok(geo.includes("if (reg.mode === 'board') delete slot.noDefaultBoard;"), '改类型为牌重新启用');
ok(geo.includes('isMicroOverlayFxMode(item.reg.mode)'), '编辑器覆盖层无条件绘制 overlay 特效预览');
const renderer = read('../src/js/calibrator/renderer.js');
ok(renderer.includes('const allRegs=microRegionsOf(effectiveMicroMotionCfg(act,cur.idx))'), '坐姿预览特效不依赖 animOn');
ok(renderer.includes('const deformRegs=CS.animOn?'), '仅形变预览随动画开关');
const engine = read('../src/js/engine/engine.js');
ok(engine.includes('fallbackBoardRegion(_mFxRawRegs, _mFxCfg)'), '运行时无 board 兜底举牌');
ok(engine.includes('this.board && this.board.text'), '兜底仅提醒有文字时');
const main = read('../src/js/calibrator/main.js');
ok(main.includes("if (removed && removed.mode === 'board') slot.noDefaultBoard = true;"), '删牌写入 opt-out');
ok(main.includes('if (clearFx) slot.noDefaultBoard = true;'), '清特效写入 opt-out');
ok(main.includes("if (newMode === 'board') delete slot.noDefaultBoard;"), '重新添加牌清除 opt-out');
ok(main.includes("? 'remind' : 'pet'"), '取消常开时提醒牌回提醒时而非摸头');

console.log(`test_dev77fix6_sign_preview: ${count()} assertions passed`);
