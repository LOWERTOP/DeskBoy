// 回归测试（Batch 2 性能优化）：
// 验证角色助手触发保存/导出时自动烘焙局部闭眼贴片、增量签名缓存、变更失效清理，
// 以及前台引擎零 CPU 加载预烘焙贴片与向后兼容回退机制。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

// 在无 DOM 环境下导入纯工具与自动烘焙模块前，提供最小 document/window/location 桩
if (typeof globalThis.window === 'undefined') {
  globalThis.window = {
    addEventListener() {},
    removeEventListener() {},
    screen: { width: 1920, height: 1080, availHeight: 1032 },
    devicePixelRatio: 1
  };
}
if (typeof globalThis.location === 'undefined') {
  globalThis.location = { pathname: '/src/calibrator.html', search: '', href: 'http://localhost/src/calibrator.html' };
}
if (typeof globalThis.document === 'undefined') {
  globalThis.document = {
    getElementById() { return null; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    createElement() {
      return {
        width: 0,
        height: 0,
        getContext() {
          return {
            drawImage() {},
            clearRect() {},
            save() {},
            restore() {},
            translate() {},
            rotate() {},
            scale() {}
          };
        }
      };
    }
  };
}

const { computeEyePatchRect, computeBlinkBakeSignature } = await import('../src/js/eyes.js');
const { rewriteManifestExportPaths } = await import('../src/js/calibrator/webp_utils.js');
const { autoBakeBlinkPatchesForSave, collectActionBlinkPatchFiles } = await import('../src/js/calibrator/blink_bake.js');

let passed = 0;
async function test(name, fn) {
  await fn();
  console.log(`  [PASS] ${name}`);
  passed++;
}

console.log('[test_perf_batch2_bake] 开始验证 Batch 2 自动烘焙局部闭眼贴片...');

// 1. computeEyePatchRect 几何与边界裁剪
await test('computeEyePatchRect 正确计算旋转眼框外接矩形并钳制边界', () => {
  const r = computeEyePatchRect([[200, 120, 260, 150], [290, 122, 350, 152]], 600, 712, 10);
  assert.deepEqual(r, { x: 190, y: 110, w: 170, h: 52 });

  const rClamp = computeEyePatchRect([[2, 3, 20, 18]], 100, 100, 10);
  assert.equal(rClamp.x, 0);
  assert.equal(rClamp.y, 0);
  assert.ok(rClamp.w <= 100 && rClamp.h <= 100);

  const rRot = computeEyePatchRect([[100, 100, 160, 120, 45]], 400, 400, 6);
  assert.ok(rRot && rRot.w > 40 && rRot.h > 40, '旋转眼框外接矩形应扩展高度');
  assert.equal(computeEyePatchRect([], 600, 712, 10), null);
});

// 2. computeBlinkBakeSignature 确定性与失效灵敏度
await test('computeBlinkBakeSignature 对微小浮点抖动稳定、对眼框/分组/素材变更敏感', () => {
  const s1 = computeBlinkBakeSignature({
    frameFile: 'idle.webp', iw: 600, ih: 712,
    boxes: [[200.01, 120.02, 260.04, 150.01]], fixed: true, refined: false, editedStamp: 0
  });
  const s2 = computeBlinkBakeSignature({
    frameFile: 'idle.webp', iw: 600, ih: 712,
    boxes: [[200.02, 120.01, 260.02, 150.02]], fixed: true, refined: false, editedStamp: 0
  });
  assert.equal(s1, s2, '0.03px 以内浮点噪声不应触发重烘焙');

  const sMoved = computeBlinkBakeSignature({
    frameFile: 'idle.webp', iw: 600, ih: 712,
    boxes: [[205, 120, 265, 150]], fixed: true, refined: false, editedStamp: 0
  });
  assert.notEqual(s1, sMoved, '移动眼框后签名必须变化');

  const sGrouped = computeBlinkBakeSignature({
    frameFile: 'idle.webp', iw: 600, ih: 712,
    boxes: [[200, 120, 260, 150, 0, 1]], fixed: true, refined: false, editedStamp: 0
  });
  assert.notEqual(s1, sGrouped, '更改眼组后签名必须变化');

  const sEdited = computeBlinkBakeSignature({
    frameFile: 'idle.webp', iw: 600, ih: 712,
    boxes: [[200, 120, 260, 150]], fixed: true, refined: false, editedStamp: 12345
  });
  assert.notEqual(s1, sEdited, '抠图修改素材后签名必须变化');
});

// 3. autoBakeBlinkPatchesForSave：单组烘焙、增量跳过、多组切换清理、关闭清理
await test('autoBakeBlinkPatchesForSave 支持自动烘焙、增量缓存命中、多组切换与关闭清理', async () => {
  const makeFakeCanvas = (w, h) => ({
    width: w,
    height: h,
    getContext() { return { drawImage() {} }; }
  });
  const spec = {
    id: 'test_char',
    installed: true,
    builtin: false,
    variants: [{ id: 'v0', name: '默认', dir: '' }],
    actions: [
      {
        id: 'idle',
        frames: [{ file: 'idle.webp' }],
        blink: { mode: 'auto', eyeFixed: [[200, 120, 260, 150], [290, 120, 350, 150]] },
        skinOverrides: {}
      },
      {
        id: 'dual',
        frames: [{ file: 'dual.webp' }],
        blink: {
          mode: 'auto',
          eyeFixed: [
            [100, 100, 140, 120, 0, 0],
            [150, 100, 190, 120, 0, 0],
            [300, 100, 340, 120, 0, 1],
            [350, 100, 390, 120, 0, 1]
          ]
        },
        skinOverrides: {}
      }
    ]
  };

  const editedMap = new Map();
  const pendingBlobs = new Map();
  const pendingDeletes = new Set();
  let encodeCalls = 0;

  const deps = {
    spec,
    variantIds: ['v0'],
    getActionMediaFn: async (_s, _v, act) => [{
      source: makeFakeCanvas(600, 712),
      w: 600,
      h: 712,
      relFile: act.frames[0].file
    }],
    encodePatchCanvasFn: async (canvas) => {
      encodeCalls++;
      return { bytes: new Uint8Array([0x52, 0x49, 0x46, 0x46, canvas.width & 0xff]), ext: 'webp', mime: 'image/webp' };
    },
    editedAssetsMap: editedMap,
    pendingRawBlobsMap: pendingBlobs,
    pendingDeleteAssetsSet: pendingDeletes,
    resolveDiskRelPathFn: (_s, _v, rel) => rel,
    assetKeyFn: (v, rel) => `${v}::${rel}`,
    normBoxesFn: (_src, b) => b,
    bakeSingleFn: (_src, boxes) => {
      const r = computeEyePatchRect(boxes, 600, 712, 10);
      return { canvas: makeFakeCanvas(r.w, r.h), ...r, iw: 600, ih: 712 };
    },
    bakeGroupsFn: (_src, boxes) => [
      { group: 0, canvas: makeFakeCanvas(110, 40), x: 92, y: 92, w: 110, h: 40, iw: 600, ih: 712 },
      { group: 1, canvas: makeFakeCanvas(110, 40), x: 292, y: 92, w: 110, h: 40, iw: 600, ih: 712 }
    ]
  };

  // 第一次保存：应自动烘焙单组 + 双组
  const st1 = await autoBakeBlinkPatchesForSave(deps);
  assert.equal(st1.baked, 2);
  assert.equal(st1.reused, 0);
  assert.equal(encodeCalls, 3, '单组 1 张 + 双组 2 张 = 3 次 WebP 编码');
  assert.ok(pendingBlobs.has('blink_patch_idle_0.webp'));
  assert.ok(pendingBlobs.has('blink_patch_dual_0_g0.webp'));
  assert.ok(pendingBlobs.has('blink_patch_dual_0_g1.webp'));
  assert.equal(spec.actions[0].skinOverrides.v0.userEdited, undefined, '自动烘焙不得误置 ov.userEdited');
  assert.equal(spec.actions[0].skinOverrides.v0.blink.userEdited, undefined, '自动烘焙不得误置 ov.blink.userEdited');
  assert.equal(spec.actions[0].skinOverrides.v0.blink.bakedPatches[0].file, 'blink_patch_idle_0.webp');
  assert.equal(spec.actions[1].skinOverrides.v0.blink.bakedPatches[0].groups.length, 2);

  // 第二次保存（无变动）：应全部命中 sig 缓存，零重烘焙
  const st2 = await autoBakeBlinkPatchesForSave(deps);
  assert.equal(st2.baked, 0);
  assert.equal(st2.reused, 2);
  assert.equal(encodeCalls, 3, '未改动时不应再次编码');

  // 将 dual 改为单组眼框：应重烘焙单文件，并将废弃的 _g0/_g1 加入 pendingDeleteAssets
  spec.actions[1].blink.eyeFixed = [[100, 100, 190, 120]];
  const st3 = await autoBakeBlinkPatchesForSave(deps);
  assert.equal(st3.baked, 1);
  assert.equal(st3.reused, 1);
  assert.ok(pendingBlobs.has('blink_patch_dual_0.webp'));
  assert.ok(pendingDeletes.has('blink_patch_dual_0_g0.webp'), '废弃的分组贴片 g0 应排队删除');
  assert.ok(pendingDeletes.has('blink_patch_dual_0_g1.webp'), '废弃的分组贴片 g1 应排队删除');

  // 字节数相同的替换图也应重烘焙，重复保存复用新图。
  editedMap.set('v0::idle.webp', { pngBytes: new Uint8Array([1, 2, 3]) });
  assert.equal((await autoBakeBlinkPatchesForSave(deps)).baked, 1);
  assert.equal((await autoBakeBlinkPatchesForSave(deps)).baked, 0);
  editedMap.set('v0::idle.webp', { pngBytes: new Uint8Array([1, 2, 4]) });
  assert.equal((await autoBakeBlinkPatchesForSave(deps)).baked, 1);

  // 将 idle 眨眼关闭：应清除 bakedPatches 并将贴片加入 pendingDeleteAssets
  spec.actions[0].blink.mode = 'off';
  const st4 = await autoBakeBlinkPatchesForSave(deps);
  assert.equal(st4.cleared, 1);
  assert.equal(spec.actions[0].skinOverrides.v0.blink.bakedPatches, undefined);
  assert.ok(pendingDeletes.has('blink_patch_idle_0.webp'), '关闭眨眼后旧贴片应排队删除');
});

// 4. collectActionBlinkPatchFiles & rewriteManifestExportPaths
await test('collectActionBlinkPatchFiles 与 rewriteManifestExportPaths 覆盖单组与多组贴片路径', () => {
  const blink = {
    mode: 'auto',
    bakedPatches: [
      { sig: 'a', file: 'blink_patch_idle_0.png', x: 10, y: 20, w: 80, h: 40 },
      { sig: 'b', groups: [{ group: 0, file: 'blink_patch_dual_1_g0.png', x: 10, y: 20, w: 50, h: 30 }] }
    ]
  };
  assert.deepEqual(collectActionBlinkPatchFiles(blink), [
    'blink_patch_idle_0.png',
    'blink_patch_dual_1_g0.png'
  ]);

  const manifest = {
    variants: [{ id: 'v0', dir: '' }],
    actions: [{
      id: 'idle',
      frames: [{ file: 'idle.png' }],
      blink: JSON.parse(JSON.stringify(blink)),
      skinOverrides: {
        v0: { blink: JSON.parse(JSON.stringify(blink)) }
      }
    }]
  };
  const remap = new Map([
    ['blink_patch_idle_0.png', 'blink_patch_idle_0.webp'],
    ['blink_patch_dual_1_g0.png', 'blink_patch_dual_1_g0.webp']
  ]);
  rewriteManifestExportPaths(manifest, remap);
  assert.equal(manifest.actions[0].blink.bakedPatches[0].file, 'blink_patch_idle_0.webp');
  assert.equal(manifest.actions[0].blink.bakedPatches[1].groups[0].file, 'blink_patch_dual_1_g0.webp');
  assert.equal(manifest.actions[0].skinOverrides.v0.blink.bakedPatches[0].file, 'blink_patch_idle_0.webp');
  assert.equal(manifest.actions[0].skinOverrides.v0.blink.bakedPatches[1].groups[0].file, 'blink_patch_dual_1_g0.webp');
});

// 5. 关键源码接线验证（history.js / io.js / engine.js / character.js）
await test('history.js 与 io.js 在保存和导出 ZIP 前自动触发烘焙并纳入资产同步', () => {
  const histSrc = fs.readFileSync(path.join(root, 'src/js/calibrator/history.js'), 'utf8');
  assert.ok(histSrc.includes('autoBakeBlinkPatchesForSave'), 'history.js 必须调用 autoBakeBlinkPatchesForSave');
  assert.ok(histSrc.indexOf('autoBakeBlinkPatchesForSave') < histSrc.indexOf('const manifest = buildExportManifest();'),
    '保存前必须先烘焙再构建 manifest');
  assert.ok(histSrc.includes('collectActionBlinkPatchFiles'), '新角色上传循环必须包含 bakedPatches 文件');

  const ioSrc = fs.readFileSync(path.join(root, 'src/js/calibrator/io.js'), 'utf8');
  assert.ok(ioSrc.includes('autoBakeBlinkPatchesForSave'), 'io.js 导出 ZIP 前必须调用 autoBakeBlinkPatchesForSave');
  assert.ok(ioSrc.includes('collectActionBlinkPatchFiles'), 'io.js 导出 ZIP 必须打包 bakedPatches 文件');
});

await test('engine.js 支持零 CPU 加载预烘焙贴片并在缺失时回退运行时合成', () => {
  const engSrc = fs.readFileSync(path.join(root, 'src/js/engine/engine.js'), 'utf8');
  assert.ok(engSrc.includes('bakedPatches'), 'engine.js 应读取 bakedPatches');
  assert.ok(engSrc.includes('bakedBlinkStats'), 'engine.js 应记录 bakedBlinkStats');
  assert.ok(engSrc.includes('drawTransformedSubRect'), 'engine.js 应使用 drawTransformedSubRect 直接贴回局部贴片');
  const skipIdx = engSrc.indexOf('bakedBlinkStats.loaded++');
  const synthPushIdx = engSrc.indexOf('autoBlinkSprites.set(key, rc)');
  assert.ok(skipIdx > 0 && synthPushIdx > skipIdx, '命中预烘焙贴片时必须跳过 autoBlinkSprites 收集');

  const charSrc = fs.readFileSync(path.join(root, 'src/js/character.js'), 'utf8');
  assert.ok(charSrc.includes('delete blink.bakedPatches;'), 'character.js 禁用眨眼派生时应清理 bakedPatches');
});

console.log(`[test_perf_batch2_bake] 全部 ${passed} 项检查通过`);
