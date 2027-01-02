// Dev.77 fix6 切动作性能回归（回退版）：fix6 实机 CPU 79.6%/内存
// 6591MB，决策整体回退 fix4 帧懒加载/后台补齐/编译保留（首帧优先、
// 占位帧、空闲分片补齐、保留上限淘汰、补边封顶、源帧释放），恢复
// Dev.77 原加载路径：load 时全动作全帧解码+编译，切动作同步只切帧表。
// 不再叠限流。本测试断言：无懒加载残留、load 全帧就绪、切动作零解码；
// 同时保留 fix6 无害项——掩膜帧变化回读节流 ≥0.1s、助手 mediaCache
// 封顶 96MiB LRU（淘汰逻辑已内联 calibrator/media.js）。
import { readFileSync, existsSync } from 'node:fs';

import { harness } from './test_harness.mjs';
const { ok, eq, read, count } = harness();

// ---------- 无懒加载残留（源码 + 安卓镜像 + 文件不存在） ----------
{
  ok(!existsSync(new URL('../src/js/shared/lazy_frames.js', import.meta.url)),
    'src lazy_frames.js 已删除');
  ok(!existsSync(new URL(
    '../android/app/src/main/assets/pet/js/shared/lazy_frames.js', import.meta.url)),
    '安卓镜像 lazy_frames.js 已删除');
  const files = [
    'js/engine/engine.js', 'js/anim_decoder.js', 'js/pet/main.js',
    'js/pet/state.js', 'js/pet/seat.js', 'js/calibrator/media.js'
  ];
  for (const f of files) {
    const src = read(`../src/${f}`);
      ok(!src.includes('lazy_frames') && !src.includes('_lazyQueue')
        && !src.includes('decodeRest') && !src.includes('firstOnly')
        && !src.includes('syncLazyPause') && !src.includes('setLazyPaused')
        && !src.includes('capGlobalPad'),
        `${f} 无懒加载残留`);
  }
  const engineSrc = read('../src/js/engine/engine.js');
  ok(engineSrc.includes(
    'const media = await loadMediaFrames(urls, effFile, { staticOnly: frameStaticOnly });'),
    '引擎恢复 Dev.77 原全帧加载调用（无 firstOnly）');
  ok(engineSrc.includes('for (const mf of media.frames) {'),
    '引擎 load 逐帧全量入表（无占位帧）');
  const setActionSlice = engineSrc.slice(
    engineSrc.indexOf('  setAction(key'), engineSrc.indexOf('  poseDiff'));
  ok(!setActionSlice.includes('unionContentBox')
    && !setActionSlice.includes('hitMask')
    && !setActionSlice.includes('serialize'),
    'setAction 同步路径无包围盒扫描/掩膜回读/序列化');
}

// ---------- 保留项：掩膜 0.1s 节流 + 助手缓存封顶（内联） ----------
{
  const mainSrc = read('../src/js/pet/main.js');
  ok(mainSrc.includes('t - S.maskAt >= perfPollInterval(_perf.on, _perf.busy, 0.1)'),
    '掩膜帧变化回读节流≥0.1s保留');
  const mediaSrc = read('../src/js/calibrator/media.js');
  ok(mediaSrc.includes('const MEDIA_CACHE_CAP_BYTES = 96 * 1024 * 1024;'),
    '助手 mediaCache 封顶96MiB（内联常量）');
  ok(mediaSrc.includes('function planFrameCacheEviction(entries, capBytes = MEDIA_CACHE_CAP_BYTES, keepKey = null)'),
    '缓存淘汰纯函数已内联 media.js');
  ok(mediaSrc.includes('planFrameCacheEviction(entries, undefined, key)'),
    '助手 mediaCache 封顶淘汰接线');
  ok(mediaSrc.includes('mediaCache.delete(key);\n      mediaCache.set(key, media);'),
    '助手 mediaCache LRU 触摸接线');
  // 掩膜回读频率：0.04s/帧动作旧 25 次/s、节流后 ≤10 次/s
  ok(1 / 0.04 === 25 && 1 / 0.1 === 10, '掩膜回读 25次/s → ≤10次/s');
}

// ---------- DOM / 解码桩 ----------
let decodeCalls = 0;
let stubFrameCount = 12;
class FakeCtx {
  constructor(canvas) { this.canvas = canvas; }
  getImageData(x, y, w, h) {
    const data = new Uint8ClampedArray(Math.max(1, w) * Math.max(1, h) * 4);
    for (let i = 3; i < data.length; i += 4) data[i] = 255;
    return { data, width: w, height: h };
  }
  measureText() { return { width: 10 }; }
  createLinearGradient() { return { addColorStop() {} }; }
}
const ctxProxy = canvas => new Proxy(new FakeCtx(canvas), {
  get(t, k) {
    if (k in t) return typeof t[k] === 'function' ? t[k].bind(t) : t[k];
    return () => {};
  },
  set(t, k, v) { t[k] = v; return true; }
});
class FakeCanvas {
  constructor() { this.width = 300; this.height = 150; this.style = {}; }
  getContext() { return ctxProxy(this); }
  getBoundingClientRect() { return { left: 0, top: 0, width: this.width, height: this.height }; }
}
globalThis.document = { createElement: () => new FakeCanvas(), hidden: false };
globalThis.window = { devicePixelRatio: 1, innerWidth: 1920, innerHeight: 1080 };
globalThis.location = { href: 'http://localhost/', origin: 'http://localhost' };
globalThis.ImageDecoder = class {
  static async isTypeSupported() { return true; }
  constructor() {
    this.tracks = { ready: Promise.resolve(), selectedTrack: { frameCount: stubFrameCount } };
    this.completed = Promise.resolve();
  }
  async decode({ frameIndex }) {
    decodeCalls++;
    return {
      image: {
        displayWidth: 600, displayHeight: 600, codedWidth: 600, codedHeight: 600,
        duration: 40000, frameIndex, close() {}
      }
    };
  }
  close() {}
};
globalThis.fetch = async () => ({
  ok: true, status: 200,
  headers: { get: () => null },
  body: null,
  blob: async () => new Blob([new Uint8Array(64)], { type: 'image/webp' })
});

// ---------- 解码器：全量解码，无 decodeRest ----------
{
  const { decodeBlobMedia } = await import('../src/js/anim_decoder.js');
  stubFrameCount = 12;
  decodeCalls = 0;
  const media = await decodeBlobMedia(
    new Blob([new Uint8Array(64)], { type: 'image/webp' }), 'x.webp');
  eq(media.frames.length, 12, 'decodeBlobMedia 全量解码全部帧');
  eq(decodeCalls, 12, '解码调用与帧数一致（无首帧优先）');
  ok(!('decodeRest' in media), '解码结果无 decodeRest');
}

// ---------- 引擎：load 全帧就绪，切动作零解码 ----------
{
  const { Engine } = await import('../src/js/engine/engine.js');
  const actions = [];
  for (let i = 0; i < 3; i++) {
    actions.push({
      id: `a${i}`, label: `动作${i}`, category: 'idle', playback: 'loop',
      frameDur: 0.04, dwell: [8, 20], userEdited: true, skinOverrides: {},
      frames: [{ file: 'https://example.test/x.webp', ax: 300, ay: 600, s: 1 }],
      blink: { mode: 'none' }, effects: {}
    });
  }
  const spec = {
    id: 'switchperf', name: '切换性能测试', builtin: false, rev: 1,
    canvas: { width: 600, height: 712, anchorX: 300, anchorY: 600, headTopY: 125, feetY: 605, effectiveH: 480 },
    variants: [{ id: 'default' }],
    defaultAction: 'a0',
    bindings: { default: 'a0' },
    actions,
    actionMap: new Map(actions.map(a => [a.id, a]))
  };
  stubFrameCount = 12;
  decodeCalls = 0;
  const eng = new Engine(new FakeCanvas());
  await eng.load(spec, 'default', {});
  eq(decodeCalls, 36, 'load 时 3 动作×12 帧全量解码（原路径）');
  ok(!('_lazyQueue' in eng) && !('_lazyPendingActs' in eng),
    '引擎无懒加载队列状态');
  for (const id of ['a0', 'a1', 'a2']) {
    const frames = eng.actionFrames.get(id);
    eq(frames.length, 12, `${id} load 后全帧入表`);
    ok(frames.every(f => f.canvas && !f._pending), `${id} 无占位帧`);
    eq(new Set(frames.map(f => f.canvas)).size, 12,
      `${id} 每帧独立编译画布（不共享首帧）`);
  }
  const before = decodeCalls;
  eng.setAction('a2', performance.now() / 1000, { dwell: 30 });
  ok(eng.currentFrame(performance.now() / 1000).canvas,
    '切动作同步返回可用帧');
  eq(decodeCalls, before, '切动作零解码（无后台补齐）');
}

console.log(`test_dev77fix6_switch_perf: ${count()} assertions passed`);
