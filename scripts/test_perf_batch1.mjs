import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

function mkCanvas(w = 100, h = 100) {
  const ops = [];
  const ctx = {
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    imageSmoothingEnabled: true,
    imageSmoothingQuality: 'high',
    save() { ops.push({ op: 'save' }); },
    restore() { ops.push({ op: 'restore' }); },
    translate(x, y) { ops.push({ op: 'translate', x, y }); },
    scale(x, y) { ops.push({ op: 'scale', x, y }); },
    rotate(a) { ops.push({ op: 'rotate', a }); },
    clearRect(x, y, rw, rh) { ops.push({ op: 'clearRect', x, y, rw, rh }); },
    drawImage(src, ...args) { ops.push({ op: 'drawImage', src, args }); },
    getImageData(x, y, rw, rh) { return { data: new Uint8ClampedArray(Math.max(1, rw * rh * 4)) }; },
    putImageData() {},
  };
  return {
    width: w,
    height: h,
    style: {},
    _ops: ops,
    getContext() { return ctx; },
  };
}

globalThis.window = globalThis.window || { devicePixelRatio: 1 };
globalThis.document = globalThis.document || { createElement: () => mkCanvas(100, 100) };

const { Engine } = await import('../src/js/engine/engine.js');
const { releaseCanvas } = await import('../src/js/shared/math.js');

let passed = 0;
function ok(cond, msg) { assert.ok(cond, msg); passed++; }

// 1. hasActiveMicroMotion 排除未触发 overlay 特效选区
{
  const eng = new Engine(mkCanvas(200, 200));
  eng.act = 'idle';
  eng.charSpec = {
    actions: [{
      id: 'idle',
      effects: {
        microMotion: {
          enabled: true,
          regions: [{ enabled: true, mode: 'blush', trigger: 'pet', box: [0.2, 0.2, 0.8, 0.5] }]
        }
      }
    }]
  };
  eng.charSpec.actionMap = new Map([['idle', eng.charSpec.actions[0]]]);
  eng.fxEvents = {};
  eng.fxState = {};
  eng.fxSwitches = { fxEmotion: true, fxAmbient: true, fxFeedback: true };
  ok(eng.hasActiveMicroMotion(10) === false, '未触发的 overlay 特效不应使 hasActiveMicroMotion 返回 true');
  eng.fxEvents = { pet: 20 };
  ok(eng.hasActiveMicroMotion(10) === true, '触发后的 overlay 特效应使 hasActiveMicroMotion 返回 true');
  eng.charSpec.actions[0].effects.microMotion.regions = [
    { enabled: true, mode: 'sway', box: [0.2, 0.7, 0.8, 0.98] }
  ];
  ok(eng.hasActiveMicroMotion(10) === true, '常规形变微动应使 hasActiveMicroMotion 返回 true');
}

// 2. 多帧动作 needsRender 仅在切帧时唤醒，不在同帧内空转
{
  const eng = new Engine(mkCanvas(200, 200));
  eng.W = 200; eng.petH = 200; eng.CW = 600; eng.CH = 712;
  eng.dpr = 1; eng._webDpr = 1;
  eng.act = 'anim';
  eng.actT0 = 100;
  eng.nextBlink = 9999;
  const f0 = { idx: 0, canvas: mkCanvas(600, 712), closedCanvas: null, closedPatch: null, closedGroups: null, dur: 0.24 };
  const f1 = { idx: 1, canvas: mkCanvas(600, 712), closedCanvas: null, closedPatch: null, closedGroups: null, dur: 0.24 };
  eng.actionFrames = new Map([['anim', [f0, f1]]]);
  eng.charSpec = { actions: [{ id: 'anim', effects: {} }] };
  eng.stage = mkCanvas(200, 200);
  eng.stageCtx = eng.stage.getContext('2d');
  eng.render(100.01);
  ok(eng._lastRenderedFrameIdx === 0, 'render 后应记录当前帧 idx=0');
  ok(eng.needsRender(100.05) === false, '同一多帧周期内静止待机 needsRender 应为 false');
  ok(eng.needsRender(100.20) === false, '未到下一帧切换时刻 needsRender 仍应为 false');
  ok(eng.needsRender(100.25) === true, '跨过 0.24s 切到第 1 帧时 needsRender 应为 true');
}

// 3. 微动与眨眼局部 Patch 解耦判定（不重叠解耦、重叠回退）
{
  const eng = new Engine(mkCanvas(200, 200));
  eng.W = 200; eng.petH = 240; eng.CW = 600; eng.CH = 720;
  eng.act = 'idle';
  const frame = {
    idx: 0,
    closedPatch: { canvas: mkCanvas(120, 60), x: 200, y: 120, w: 120, h: 60 },
    transform: { dx: 0, dy: 0, s: 1, effS: 1, rawOffX: 0, rawOffY: 0, rawCW: 600, rawCH: 720, CW: 600, CH: 720, iw: 600, ih: 720, ax: 300, ay: 600, rot: 0, flipX: false, flipY: false },
  };
  const legMicro = { enabled: true, mode: 'sway', box: [0.2, 0.72, 0.85, 0.98] };
  ok(eng._canDecoupleBlinkFromMicro(frame, legMicro, 200, 240, 10) === true, '腿部微动与眼部 Patch 不重叠时应解耦');
  const headMicro = { enabled: true, mode: 'nod', box: [0.2, 0.1, 0.8, 0.4] };
  ok(eng._canDecoupleBlinkFromMicro(frame, headMicro, 200, 240, 10) === false, '头部微动与眼部 Patch 重叠时必须安全回退耦合路径');
}

// 4. 懒创建缓冲 + 显存归零释放 + 无 _hitSrc
{
  const eng = new Engine(mkCanvas(200, 200));
  eng.W = 200; eng.petH = 200; eng.CW = 600; eng.CH = 712;
  const oldBlend = mkCanvas(200, 200);
  const oldBlink = mkCanvas(200, 200);
  const oldScratch = mkCanvas(200, 200);
  eng.blendBuf = oldBlend; eng.blendBufCtx = oldBlend.getContext('2d');
  eng.blinkBuf = oldBlink; eng.blinkBufCtx = oldBlink.getContext('2d');
  eng.scratch = oldScratch; eng.scratchCtx = oldScratch.getContext('2d');
  eng.resize();
  ok(eng.blendBuf === null && eng.blinkBuf === null && eng.scratch === null, 'resize 后临时缓冲应懒创建保持 null');
  ok(oldBlend.width === 0 && oldBlink.width === 0 && oldScratch.width === 0, 'resize 应将旧离屏画布宽高归零释放显存');

  // LRU 淘汰归零释放
  const cache = new Map();
  const c1 = mkCanvas(50, 50), c2 = mkCanvas(50, 50);
  eng._lruPut(cache, 'k1', { tile: c1 }, 100, 1, 1000);
  eng._lruPut(cache, 'k2', { tile: c2 }, 100, 1, 1000);
  ok(c1.width === 0 && c1.height === 0, 'LRU 淘汰旧画布时应置 width=height=0');
  ok(c2.width === 50 && c2.height === 50, 'LRU 保留画布尺寸应保持不变');
  releaseCanvas(c2);
  ok(c2.width === 0 && c2.height === 0, 'releaseCanvas 应安全归零');

  // hitMask 不再使用 _hitSrc
  const engSrc = fs.readFileSync(path.join(root, 'src/js/engine/engine.js'), 'utf8');
  ok(!engSrc.includes('_hitSrc'), 'engine.js 不应再保留冗余的 _hitSrc 全尺寸画布');
  const eyesSrc = fs.readFileSync(path.join(root, 'src/js/eyes.js'), 'utf8');
  ok(eyesSrc.includes('if (eyeFixed && eyeFixed[key]) continue;'), 'buildClosedMap 应对已有 eyeFixed 的动作跳过 eyeCoarse 避免双重合成');
}

console.log(`test_perf_batch1: ${passed} passed`);
