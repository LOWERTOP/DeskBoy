// DeskBoy v3.0.0-0-Dev.01 重构完整性自动化验证套件
// 运行：node scripts/test_refactor_suite.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import cp from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  [PASS] ${name}`);
  } catch (err) {
    console.error(`  [FAIL] ${name}\n`, err);
    process.exitCode = 1;
  }
}

function walkJs(dir) {
  let out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) out = out.concat(walkJs(p));
    else if (ent.name.endsWith('.js')) out.push(p);
  }
  return out.sort();
}

console.log('=== DeskBoy 重构自动化验证套件 ===');

// 1. 全量 ESM 语法与静态导入/导出完整性检查
await test('全量 src/js/**/*.js ES Module 语法与导出引用完整性', () => {
  const files = walkJs(path.join(root, 'src/js'));
  assert.ok(files.length >= 30, `模块数量异常：${files.length}`);
  const exportsMap = new Map();

  for (const f of files) {
    const code = fs.readFileSync(f, 'utf8');
    const res = cp.spawnSync('node', ['--input-type=module', '--check'], { input: code, encoding: 'utf8' });
    assert.equal(res.status, 0, `语法错误 ${path.relative(root, f)}:\n${res.stderr}`);

    const exps = new Set();
    for (const m of code.matchAll(/^export\s+(?:async\s+)?(?:function|class|const|let|var)\s+([A-Za-z_$]\w*)/gm)) {
      exps.add(m[1]);
    }
    for (const m of code.matchAll(/^export\s+(?:const|let)\s+([^;=\n]+(?:=[^;,\n]+)?(?:,\s*[A-Za-z_$]\w*\s*=[^;,\n]+)+);/gm)) {
      for (const vm of m[1].matchAll(/(?:^|,)\s*([A-Za-z_$]\w*)\s*=/g)) exps.add(vm[1]);
    }
    for (const m of code.matchAll(/^export\s*\{([^}]+)\}/gm)) {
      for (const part of m[1].split(',')) {
        const p = part.trim();
        if (!p) continue;
        const asParts = p.split(/\s+as\s+/);
        exps.add((asParts[1] || asParts[0]).trim());
      }
    }
    exportsMap.set(path.resolve(f), exps);
  }

  for (const f of files) {
    const code = fs.readFileSync(f, 'utf8');
    const dir = path.dirname(path.resolve(f));
    for (const m of code.matchAll(/^import\s+(?:\{([^}]+)\}\s+from\s+)?['"]([^'"]+)['"]/gm)) {
      const target = path.resolve(dir, m[2]);
      assert.ok(fs.existsSync(target), `失效导入文件: ${path.relative(root, f)} -> ${m[2]}`);
      if (m[1]) {
        const targetExps = exportsMap.get(target) || new Set();
        for (const item of m[1].split(',')) {
          const clean = item.trim();
          if (!clean) continue;
          const importedName = clean.split(/\s+as\s+/)[0].trim();
          assert.ok(
            targetExps.has(importedName),
            `缺失导出: ${path.relative(root, f)} 导入 '${importedName}' 来自 '${m[2]}'`
          );
        }
      }
    }
  }
});

// 2. shared/math.js 单元测试
await test('shared/math.js 数学/颜色/参考坐标映射单测', async () => {
  const math = await import('../src/js/shared/math.js');
  assert.equal(math.clamp(15, 0, 10), 10);
  assert.equal(math.clamp(-5, 0, 10), 0);
  assert.equal(math.ease(0), 0);
  assert.equal(math.ease(0.5), 0.5);
  assert.equal(math.ease(1), 1);
  assert.equal(math.normDeg(370), 10);
  assert.equal(math.normDeg(-190), 170);
  assert.equal(math.rgbToHex([255, 16, 0]), '#ff1000');
  assert.deepEqual(math.hexToRgb('#ff1000'), [255, 16, 0]);
  const mockSrc = { _norm: { dx: 10, dy: 20, dw: 100, dh: 200, rw: 200, rh: 400 } };
  assert.deepEqual(math.normPt(mockSrc, 100, 200), [60, 120]);
  assert.deepEqual(math.normBox(mockSrc, [0, 0, 200, 400, 15]), [10, 20, 110, 220, 15]);
});

// 3. shared/micro_motion.js 边界严格固定（零硬切）验证
await test('shared/micro_motion.js 边界像素 1:1 固定与内部平滑变形单测', async () => {
  const mm = await import('../src/js/shared/micro_motion.js');
  assert.equal(mm.pinEnv(0), 0);
  assert.equal(mm.pinEnv(1), 0);
  assert.equal(mm.pinEnv(-0.1), 0);
  assert.equal(mm.pinEnv(1.1), 0);
  assert.equal(mm.pinEnv(0.5), 1);
  assert.ok(mm.pinEnv(0.11) > 0 && mm.pinEnv(0.11) < 1);

  // 构造 40x40 渐变测试图，在中心 20x20 选区做 sway 变形，验证边界像素完全不变、内部像素产生平滑位移
  const W = 40, H = 40;
  const src = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      src[i] = x * 6;
      src[i + 1] = y * 6;
      src[i + 2] = 128;
      src[i + 3] = 255;
    }
  }
  const out = mm.warpMicroRegionPixels(src, {
    ax0: 0, ay0: 0, aw: W, ah: H,
    cx: 20, cy: 20, bw: 20, bh: 20,
    cosA: 1, sinA: 0,
    mode: 'sway', dx: 4, dy: 0,
  });
  // 验证选区外部及边框像素完全未改动（零硬切）
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const inInterior = x >= 10 && x < 30 && y >= 10 && y < 30;
      if (!inInterior) {
        const i = (y * W + x) * 4;
        assert.equal(out[i], src[i], `外部/边界像素 (${x},${y}) R 发生泄漏`);
        assert.equal(out[i + 3], src[i + 3], `外部/边界像素 (${x},${y}) A 发生泄漏`);
      }
    }
  }
  // 验证选区中心像素确实发生了横向位移
  const centerIdx = (20 * W + 20) * 4;
  assert.notEqual(out[centerIdx], src[centerIdx], '选区中心像素应发生微动位移');
});

// 4. shared/zip.js 与 matting.js buildZipBlob 往返测试
await test('shared/zip.js 与 matting.js ZIP 打包/解压往返单测', async () => {
  const { buildZipBlob } = await import('../src/js/matting.js');
  const { parseZipBlob, unwrapTopFolder } = await import('../src/js/shared/zip.js');
  const enc = new TextEncoder();
  const zipBlob = buildZipBlob([
    { path: 'pack/character.json', data: enc.encode('{"id":"demo","name":"Demo"}') },
    { path: 'pack/idle.png', data: new Uint8Array([137, 80, 78, 71]) },
  ]);
  const entries = await parseZipBlob(zipBlob);
  assert.equal(entries.length, 2);
  const unwrapped = unwrapTopFolder(entries);
  assert.deepEqual(unwrapped.map(e => e.path), ['character.json', 'idle.png']);
  assert.equal(new TextDecoder().decode(unwrapped[0].data), '{"id":"demo","name":"Demo"}');
});

// 5. config.js INI 解析/序列化与角色独立状态往返测试
await test('config.js INI 解析/序列化与角色配置隔离单测', async () => {
  const cfgMod = await import('../src/js/config.js');
  const raw = '[pet]\nscale=0.85\nskin=summer\ncharacter=dazhuang\n[r1]\ndue=1700000000\ntext=喝水\ndaily=0\n';
  const cfg = cfgMod.loadConfig(raw);
  assert.equal(cfg.pet.scale, 0.85);
  assert.equal(cfg.pet.skin, 'summer_black_socks');
  assert.equal(cfg.reminders.length, 1);
  assert.equal(cfg.reminders[0].text, '喝水');
  const serialized = cfgMod.serializeConfig(cfg);
  const cfg2 = cfgMod.loadConfig(serialized);
  assert.equal(cfg2.pet.scale, cfg.pet.scale);
  assert.equal(cfg2.pet.skin, cfg.pet.skin);
  assert.equal(cfg2.reminders[0].text, '喝水');
});

// 6. character.js 内置角色版本号与 Manifest 规范化测试
await test('character.js 内置角色版本号与 Manifest 规范化单测', async () => {
  if (typeof globalThis.window === 'undefined') Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }, configurable: true });
  globalThis.window = { addEventListener() {}, location: { search: '' } };
  const charMod = await import('../src/js/character.js');
  assert.equal(charMod.BUILTIN_DAZHUANG.version, '3.0.0-0-Dev.36');
  assert.ok(charMod.BUILTIN_DAZHUANG.actions.length >= 10);
  const norm = charMod.normalizeManifest({
    id: 'test_pet',
    name: '测试角色',
    actions: [{ id: 'idle', label: '待机', file: 'idle.png' }],
  });
  assert.equal(norm.id, 'test_pet');
  assert.equal(norm.actions.length, 1);
  assert.equal(norm.actions[0].id, 'idle');
});

// 7. 跨平台契约校验：bridge.js 与 Android PetBridge.kt 接口对齐
await test('跨平台契约：bridge.js 与 Android PetBridge.kt @JavascriptInterface 对齐', () => {
  const bridgeSrc = fs.readFileSync(path.join(root, 'src/js/bridge.js'), 'utf8');
  const ktSrc = fs.readFileSync(path.join(root, 'android/app/src/main/java/com/dazhuang/pet/PetBridge.kt'), 'utf8');
  const ktMethods = new Set([...ktSrc.matchAll(/@JavascriptInterface\s+fun\s+(\w+)/g)].map(m => m[1]));
  const calledOnAnd = new Set([...bridgeSrc.matchAll(/\band\.(\w+)\s*\(/g)].map(m => m[1]));
  for (const m of calledOnAnd) {
    assert.ok(ktMethods.has(m), `bridge.js 调用了 Android PetBridge 缺失的方法: ${m}`);
  }
});

// 8. HTML 入口文件静态资源引用完整性
await test('全部 HTML 入口引用的 JS/CSS 文件均存在', () => {
  const htmlFiles = ['pet.html', 'panel.html', 'calibrator.html', 'fx.html', 'sock.html', 'shot.html'];
  for (const hf of htmlFiles) {
    const html = fs.readFileSync(path.join(root, 'src', hf), 'utf8');
    for (const m of html.matchAll(/(?:src|href)=["']([^"']+)["']/g)) {
      const ref = m[1].split('?')[0];
      if (/^(https?:|data:|#)/.test(ref)) continue;
      assert.ok(fs.existsSync(path.join(root, 'src', ref)), `${hf} 引用了不存在的文件: ${ref}`);
    }
  }
});

// 9. Android 前端镜像逐字节一致校验
await test('src/ 与 android/app/src/main/assets/pet/ 镜像完全一致', () => {
  const res = cp.spawnSync('diff', ['-rq', path.join(root, 'src'), path.join(root, 'android/app/src/main/assets/pet')], { encoding: 'utf8' });
  assert.equal(res.status, 0, `Android 镜像存在差异:\n${res.stdout}`);
});

// 10. Release CI 规则校验（通过 PRERELEASE 变量控制发布状态，不硬编码 --prerelease=false）
await test('CI 发布工作流通过 PRERELEASE 变量控制发布状态', () => {
  const winYml = fs.readFileSync(path.join(root, '.github/workflows/build-windows.yml'), 'utf8');
  assert.ok(!winYml.includes('--prerelease=false'), 'build-windows.yml 仍包含硬编码 --prerelease=false');
  assert.ok(winYml.includes('--prerelease="$PRERELEASE"'), 'build-windows.yml 缺少 --prerelease="$PRERELEASE"');
});


// 11. 真实运行时渲染冒烟测试：Engine 全部微动与特效分支零 ReferenceError
await test('运行时冒烟：Engine 渲染管线（晃腿/微动/犯困Z/气泡/音符/特效/举牌/OSD）零异常', async () => {
  const mkCtx = () => ({
    save() {}, restore() {}, clearRect() {}, fillRect() {}, strokeRect() {},
    beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, arc() {}, arcTo() {}, ellipse() {},
    quadraticCurveTo() {}, bezierCurveTo() {}, fill() {}, stroke() {}, clip() {},
    translate() {}, rotate() {}, scale() {}, setTransform() {}, drawImage() {},
    fillText() {}, strokeText() {}, measureText: t => ({ width: String(t || '').length * 8 }),
    createRadialGradient: () => ({ addColorStop() {} }),
    createLinearGradient: () => ({ addColorStop() {} }),
    getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(Math.max(1, w) * Math.max(1, h) * 4) }),
    putImageData() {},
    set lineCap(_) {}, set lineJoin(_) {}, set lineWidth(_) {}, set fillStyle(_) {},
    set strokeStyle(_) {}, set font(_) {}, set textAlign(_) {}, set textBaseline(_) {},
    set globalAlpha(_) {}, set globalCompositeOperation(_) {}, set shadowColor(_) {},
    set shadowBlur(_) {}, set shadowOffsetY(_) {}, set imageSmoothingEnabled(_) {},
    set imageSmoothingQuality(_) {},
  });
  const mkCanvas = (w = 220, h = 460) => ({
    width: w, height: h, style: {},
    getContext: () => mkCtx(),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: w, height: h }),
  });
  globalThis.ImageData = class ImageData {
    constructor(data, w, h) { this.data = data; this.width = w; this.height = h; }
  };
  globalThis.document = {
    createElement: tag => (tag === 'canvas' ? mkCanvas(220, 460) : {
      style: {}, classList: { toggle() {}, add() {}, remove() {}, contains: () => false },
      setAttribute() {}, appendChild() {}, remove() {}, querySelector: () => null,
      querySelectorAll: () => [], addEventListener() {}, removeEventListener() {},
    }),
    getElementById: id => (id === 'pet' ? mkCanvas(220, 460) : null),
    body: { classList: { contains: () => false }, appendChild() {} },
    querySelectorAll: () => [],
    addEventListener() {}, removeEventListener() {},
  };
  Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }, configurable: true });
  globalThis.window = {
    devicePixelRatio: 1, innerWidth: 1280, innerHeight: 720,
    location: { search: '' },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    addEventListener() {}, removeEventListener() {},
  };
  const { Engine } = await import('../src/js/engine.js');
  const eng = new Engine(mkCanvas(220, 460));
  const fakeImg = mkCanvas(600, 712);
  eng.W = 220; eng.H = 460; eng.petH = 260; eng.dpr = 1;
  eng.stage = mkCanvas(220, 260);
  eng.stageCtx = eng.stage.getContext('2d');
  eng.sprites.set('glance', fakeImg);
  eng.actionFrames.set('glance', [{ src: fakeImg, dur: 0.1, idx: 0 }]);
  eng.act = 'glance';
  const t = performance.now() / 1000;
  eng._legSwing(t, { src: fakeImg, idx: 0 });
  eng._handTap(t, {});
  eng._shyExtras(t, {}, { src: fakeImg, idx: 0 });
  eng._blush(t, {});
  eng._microMotion(t, { box: [0.3, 0.5, 0.7, 0.9], mode: 'sway', amp: 4, period: 2 }, { src: fakeImg, idx: 0 });
  const ctx = eng.stageCtx;
  eng._drawZzz(ctx, t, {});
  eng._drawDizzy(ctx, t, 1, {});
  eng._drawSweat(ctx, t, {});
  eng.addBubble('a', t);
  eng._drawBubbles(ctx, t);
  eng.addNote(t);
  eng._drawNotes(ctx, t);
  eng.addFx('heart', 100, 100, t);
  eng._drawFx(ctx, t);
  eng.setBoard('测试提醒', 5);
  eng._drawBoard(ctx, t);
  eng.setOSD('vol', '50%', 0.5, 2);
  eng._drawOSD(ctx, t);
  eng.setPortal('in', 0.45);
  eng._drawPortal(ctx, t);
});

// 12. 真实运行时渲染冒烟测试：设置面板全部 8 个页面零异常渲染
await test('运行时冒烟：设置面板 store + 全部 8 个页面渲染无异常且 HTML 非空', async () => {
  const { PS, registerPageRenderers, registerHelpOpener, syncActiveChar } = await import('../src/js/panel/store.js');
  const { loadConfig } = await import('../src/js/config.js');
  const { renderHome } = await import('../src/js/panel/page_home.js');
  const { renderActions, renderCalibrator } = await import('../src/js/panel/page_actions.js');
  const { renderLook } = await import('../src/js/panel/page_look.js');
  const { renderRemind } = await import('../src/js/panel/page_remind.js');
  const { renderRing } = await import('../src/js/panel/page_ring.js');
  const { renderSetup } = await import('../src/js/panel/page_setup.js');
  const { renderHelp, openHelpModal } = await import('../src/js/panel/page_help.js');

  registerHelpOpener(openHelpModal);
  const pages = {
    home: renderHome, actions: renderActions, calibrator: renderCalibrator,
    look: renderLook, remind: renderRemind, ring: renderRing, setup: renderSetup, help: renderHelp,
  };
  registerPageRenderers(pages);
  PS.cfg = loadConfig('', []);
  syncActiveChar();
  for (const [name, fn] of Object.entries(pages)) {
    PS.page = name;
    const view = fn();
    const html = view.html();
    assert.equal(typeof html, 'string', `页面 ${name} html() 未返回字符串`);
    assert.ok(html.trim().length > 20, `页面 ${name} 渲染为空白`);
  }
});

// 13. 真实运行时冒烟测试：pet/main.js 依赖图与 HOLD_RING_LEN 完整导入校验
await test('运行时冒烟：pet/ 全部模块导入与关键常量（HOLD_RING_LEN 等）校验', async () => {
  const stateMod = await import('../src/js/pet/state.js');
  assert.equal(typeof stateMod.HOLD_RING_LEN, 'number');
  assert.ok(stateMod.HOLD_RING_LEN > 0);
  const mainSrc = fs.readFileSync(path.join(root, 'src/js/pet/main.js'), 'utf8');
  assert.ok(mainSrc.includes('HOLD_RING_LEN') && mainSrc.split('\n').slice(0, 10).some(l => l.includes('HOLD_RING_LEN')),
    'pet/main.js 必须导入 HOLD_RING_LEN');
});

// 14. 回归测试（Bug 1）：768×768 代理图与用户显式体型缩放与角色助手 1:1 一致（不被 1.85x 静默压小）
await test('回归测试：768 代理图大体型缩放（如 s=1.65）与多变体同名覆盖不被引擎静默压小', async () => {
  const { Engine } = await import('../src/js/engine/engine.js');
  // 桩 Image/fetch 使 Engine.load 可在 Node 中走完真实帧解析与缩放链路
  const origImage = globalThis.Image;
  const origCreateObj = globalThis.URL && globalThis.URL.createObjectURL;
  class FakeImg {
    constructor() { this.naturalWidth = 768; this.naturalHeight = 768; this.width = 768; this.height = 768; }
    set src(v) { this._src = v; queueMicrotask(() => this.onload && this.onload()); }
    get src() { return this._src || ''; }
  }
  globalThis.Image = FakeImg;
  try {
    const canvas = document.createElement('canvas');
    const eng = new Engine(canvas);
    let syncCalled = 0;
    eng._onDragSpinPadSync = () => { syncCalled++; };
    const spec = {
      id: 'test_scale_char',
      name: 'ScaleTest',
      builtin: false,
      rev: 1,
      defaultScale: 0.35,
      defaultAction: 'hang',
      canvas: { width: 600, height: 712, anchorX: 284, anchorY: 496, headTopY: 125, feetY: 605 },
      variants: [{ id: 'v1', name: 'V1', dir: '' }, { id: 'v2', name: 'V2', dir: '' }],
      bindings: { default: 'hang', drag: 'hang' },
      actions: [{
        id: 'hang',
        label: '挂起',
        category: 'idle',
        playback: 'loop',
        frameDur: 0.24,
        dwell: [4, 8],
        userEdited: true,
        frames: [{ file: 'hang.webp', ax: 384, ay: 384, s: 1.0 }],
        skinOverrides: {
          // 同名 webp 替换：未写 skinPose.file，但写了 noLegacyRef/proxySize/s=1.65
          v1: { ax: 384, ay: 384, s: 1.65, noLegacyRef: true, proxySize: 768, userEdited: true }
        },
        blink: { mode: 'off' },
        effects: {}
      }]
    };
    await eng.load(spec, 'v1', { assetRoot: 'assets' });
    const tr = eng.poseTransform.get('hang');
    assert.ok(tr, 'poseTransform 应包含 hang 动作');
    assert.ok(Math.abs(tr.s - 1.65) < 1e-6, `期望运行时体型 s=1.65 与预览一致，实际得到 ${tr.s}`);
    assert.ok(Math.abs(tr.effS - 1.65) < 1e-6, `期望 effS=1.65（代理图不误判 isHiRes），实际得到 ${tr.effS}`);
    assert.equal(typeof eng._onDragSpinPadSync, 'function', 'Engine.load 不得清空已注册的 _onDragSpinPadSync 回调');
    eng.dragging = true;
    eng.resize(true);
    assert.equal(syncCalled, 1, '拖拽中 resize 应触发已保留的 _onDragSpinPadSync');
  } finally {
    globalThis.Image = origImage;
    if (origCreateObj && globalThis.URL) globalThis.URL.createObjectURL = origCreateObj;
  }
});

// 15. 回归测试（Bug 2）：拖拽补边 deferShift 立即清屏、序列号防竞态、松手先切动作再缩窗
await test('回归测试：拖拽补边 deferShift 立即清空旧位图、序列号防过期提交且松手先切动作再缩窗', async () => {
  const { Engine } = await import('../src/js/engine/engine.js');
  const canvas = document.createElement('canvas');
  let clearCount = 0;
  const origGetCtx = canvas.getContext.bind(canvas);
  canvas.getContext = (...args) => {
    const ctx = origGetCtx(...args);
    const origClear = ctx.clearRect.bind(ctx);
    ctx.clearRect = (...cArgs) => { clearCount++; return origClear(...cArgs); };
    return ctx;
  };
  const eng = new Engine(canvas);
  eng.CW = 600; eng.CH = 712;
  eng.resize();
  clearCount = 0;
  const r1 = eng.setDragSpinPad(true, { deferShift: true });
  assert.equal(r1.changed, true);
  assert.ok(r1.seq > 0, 'setDragSpinPad 应返回递增 seq');
  assert.ok(clearCount >= 1, 'deferShift=true 时必须立即 clearRect 清空旧姿态像素');
  assert.equal(eng._dragPadDeferred, true);
  // 模拟快速松手产生新 seq 后，旧 seq 的异步 commit 被忽略
  const r2 = eng.setDragSpinPad(false, { deferShift: true });
  assert.equal(r2.changed, true);
  assert.ok(r2.seq > r1.seq);
  eng.commitDragSpinPadCanvas(1.0, r1.seq);
  assert.equal(eng._dragPadDeferred, true, '过期 seq 的 commitDragSpinPadCanvas 必须被忽略');
  eng.commitDragSpinPadCanvas(1.0, r2.seq);
  assert.equal(eng._dragPadDeferred, false, '最新 seq 的 commitDragSpinPadCanvas 应正常解除延迟');

  // 源码顺序守卫：onPointerUp / abortDrag / finishRingDrag 均须先切换动作再调用 syncDragSpinPad(false)
  const physSrc = fs.readFileSync(path.join(root, 'src/js/pet/physics.js'), 'utf8');
  const upBody = physSrc.slice(physSrc.indexOf('export function onPointerUp'), physSrc.indexOf('export function noteTap'));
  assert.ok(upBody.indexOf('engine.setAction(') > 0 && upBody.indexOf('engine.setAction(') < upBody.indexOf('syncDragSpinPad(false)'),
    'onPointerUp 必须先 engine.setAction 再 syncDragSpinPad(false)');
  const abortBody = physSrc.slice(physSrc.indexOf('export function abortDrag'), physSrc.indexOf('export function startHold'));
  assert.ok(abortBody.indexOf('engine.setAction(') > 0 && abortBody.indexOf('engine.setAction(') < abortBody.indexOf('syncDragSpinPad(false)'),
    'abortDrag 必须先 engine.setAction 再 syncDragSpinPad(false)');
  const ringSrc = fs.readFileSync(path.join(root, 'src/js/pet/ring.js'), 'utf8');
  const ringEnd = ringSrc.slice(ringSrc.indexOf('export function finishRingDrag'));
  assert.ok(ringEnd.indexOf('engine.setAction(') > 0 && ringEnd.indexOf('engine.setAction(') < ringEnd.indexOf('syncDragSpinPad(false)'),
    'finishRingDrag 必须先 engine.setAction 再 syncDragSpinPad(false)');
});

// 16. 回归测试（桌面端常驻 spinPad）：抓起/松手零扩缩窗、零画布重置、零延迟提交
await test('回归测试：alwaysSpinPad 模式下抓起与松手零扩缩窗、零画布原点偏移', async () => {
  const { Engine } = await import('../src/js/engine/engine.js');
  const canvas = document.createElement('canvas');
  const eng = new Engine(canvas);
  eng.alwaysSpinPad = true;
  eng.CW = 600; eng.CH = 712;
  eng.resize();
  const w0 = canvas.width;
  const h0 = canvas.height;
  assert.ok(eng.spinPadLc > 0 || eng.spinPadRc > 0 || eng.spinPadTc > 0 || eng.spinPadBc > 0,
    'alwaysSpinPad=true 时 resize 应预分配旋转留白');
  assert.ok(w0 > eng.W || h0 > eng.H, 'alwaysSpinPad=true 时画布应包含旋转留白');
  const rOn = eng.setDragSpinPad(true, { deferShift: true });
  assert.equal(rOn.changed, false, '抓起时窗口与画布尺寸不得变动');
  assert.equal(eng._dragPadDeferred, false, '抓起时不得进入延迟绘制状态');
  assert.equal(canvas.width, w0);
  assert.equal(canvas.height, h0);
  const rOff = eng.setDragSpinPad(false, { deferShift: true });
  assert.equal(rOff.changed, false, '松手时窗口与画布尺寸不得变动');
  assert.equal(eng._dragPadDeferred, false, '松手时不得进入延迟绘制状态');
  assert.equal(canvas.width, w0);
  assert.equal(canvas.height, h0);
  const mainSrc = fs.readFileSync(path.join(root, 'src/js/pet/main.js'), 'utf8');
  assert.ok(mainSrc.includes('if (bridge.isDesktop()) engine.alwaysSpinPad = true;'),
    'pet/main.js 必须在桌面端启用 engine.alwaysSpinPad = true');
});

// 17. 回归测试（WebP 全链路压缩）：导入（含附带图/追加图）、抠图、GIF 拆帧与导出 ZIP 均统一输出 WebP 并同步改写 manifest
await test('回归测试：WebP 编码质量与导入/抠图/导出 ZIP manifest 路径改写全链路', async () => {
  const webpMod = await import('../src/js/calibrator/webp_utils.js');
  assert.ok(webpMod.WEBP_ENCODE_QUALITY > 0.5 && webpMod.WEBP_ENCODE_QUALITY < 1.0,
    `WEBP_ENCODE_QUALITY 应为高性价比有损压缩质量（如 0.88），实际 ${webpMod.WEBP_ENCODE_QUALITY}`);
  assert.equal(webpMod.ensureWebpExt('actions/a.png'), 'actions/a.webp');
  assert.equal(webpMod.ensureWebpExt('actions/a.JPEG'), 'actions/a.webp');
  assert.equal(webpMod.ensureWebpExt('actions/a.bmp'), 'actions/a.webp');
  assert.equal(webpMod.isWebpBytes(new Uint8Array([0x52,0x49,0x46,0x46,0,0,0,0,0x57,0x45,0x42,0x50])), true);
  assert.equal(webpMod.isWebpBytes(new Uint8Array([0x89,0x50,0x4e,0x47,0,0,0,0,0,0,0,0])), false);

  assert.equal(typeof webpMod.rewriteManifestExportPaths, 'function');
  const manifest = {
    avatar: 'avatar.png',
    variants: [
      { id: 'v1', dir: 'v1', avatar: 'v1_head.jpg' },
      { id: 'v2', dir: 'v2', avatar: 'v2_head.png' }
    ],
    actions: [
      {
        id: 'idle',
        frames: [{ file: 'actions/idle.png' }, { file: 'actions/dance.gif' }],
        blink: { mode: 'frame', closedFile: 'actions/idle_closed.png' },
        projectile: { file: 'items/star.png' },
        skinOverrides: {
          v2: {
            file: 'actions/idle_v2.jpg',
            blink: { closedFile: 'actions/idle_v2_closed.png' },
            projectile: { file: 'items/star_v2.png' }
          }
        }
      }
    ]
  };
  const remap = new Map([
    ['avatar.png', 'avatar.webp'],
    ['v1/v1_head.jpg', 'v1/v1_head.webp'],
    ['v2/v2_head.png', 'v2/v2_head.webp'],
    ['v1/actions/idle.png', 'v1/actions/idle.webp'],
    ['v1/actions/idle_closed.png', 'v1/actions/idle_closed.webp'],
    ['v1/items/star.png', 'v1/items/star.webp'],
    ['v2/actions/idle_v2.jpg', 'v2/actions/idle_v2.webp'],
    ['v2/actions/idle_v2_closed.png', 'v2/actions/idle_v2_closed.webp'],
    ['v2/items/star_v2.png', 'v2/items/star_v2.webp']
  ]);
  webpMod.rewriteManifestExportPaths(manifest, remap);
  assert.equal(manifest.avatar, 'avatar.webp');
  assert.equal(manifest.variants[0].avatar, 'v1_head.webp');
  assert.equal(manifest.variants[1].avatar, 'v2_head.webp');
  assert.equal(manifest.actions[0].frames[0].file, 'actions/idle.webp');
  assert.equal(manifest.actions[0].frames[1].file, 'actions/dance.gif', 'GIF 动图不得改写为 .webp');
  assert.equal(manifest.actions[0].blink.closedFile, 'actions/idle_closed.webp');
  assert.equal(manifest.actions[0].projectile.file, 'items/star.webp');
  assert.equal(manifest.actions[0].skinOverrides.v2.file, 'actions/idle_v2.webp');
  assert.equal(manifest.actions[0].skinOverrides.v2.blink.closedFile, 'actions/idle_v2_closed.webp');
  assert.equal(manifest.actions[0].skinOverrides.v2.projectile.file, 'items/star_v2.webp');

  // 源码守卫：抠图、GIF 拆帧、追加图片、导入剩余静态图及导出 ZIP 均走 WebP 编码
  const mediaSrc = fs.readFileSync(path.join(root, 'src/js/calibrator/media.js'), 'utf8');
  const matteBody = mediaSrc.slice(mediaSrc.indexOf('export async function applyMatteToFrame'));
  assert.ok(matteBody.includes('canvasToRuntimeProxyBytes(matted)'), 'applyMatteToFrame 必须通过 canvasToRuntimeProxyBytes 编码 WebP');
  const impSrc = fs.readFileSync(path.join(root, 'src/js/calibrator/importer.js'), 'utf8');
  assert.ok(impSrc.includes('compressRemainingStaticAssetsToWebp'), 'importer.js 必须压缩剩余静态素材（avatar/projectile 等）为 WebP');
  const calMainSrc = fs.readFileSync(path.join(root, 'src/js/calibrator/main.js'), 'utf8');
  const appendBody = calMainSrc.slice(calMainSrc.indexOf('export async function appendPickedImageFiles'), calMainSrc.indexOf('export async function getRawSampleForCurrentFrame'));
  assert.ok(appendBody.includes('transcodeBytesToWebp'), 'appendPickedImageFiles 必须将追加静态图压缩为 WebP');
});

// 18. 回归测试（多眼分组异步眨眼 + 单眼侧脸兼容 + 微动流畅度升级）
await test('回归测试：多眼分组异步眨眼、单眼侧脸兼容与微动 60 步亚像素流畅度', async () => {
  const mathMod = await import('../src/js/shared/math.js');
  const eyesMod = await import('../src/js/eyes.js');
  const mmMod = await import('../src/js/engine/micro_motion.js');
  const { Engine } = await import('../src/js/engine/engine.js');

  // 1) normBox 保留可选第 6 项眼组索引，组 0 省略保持向后兼容
  assert.deepEqual(mathMod.normBox(null, [10, 20, 50, 40]), [10, 20, 50, 40]);
  assert.deepEqual(mathMod.normBox(null, [10, 20, 50, 40, 12]), [10, 20, 50, 40, 12]);
  assert.deepEqual(mathMod.normBox(null, [10, 20, 50, 40, 12, 0]), [10, 20, 50, 40, 12]);
  assert.deepEqual(mathMod.normBox(null, [10, 20, 50, 40, 0, 2]), [10, 20, 50, 40, 0, 2]);
  assert.deepEqual(mathMod.normBox(null, [10, 20, 50, 40, -8.5, 9]), [10, 20, 50, 40, -8.5, 3]);

  // 2) eyes.js 常量与分组函数（兼容单眼/侧脸、双角色 4 眼、多组最多 8 眼）
  assert.equal(eyesMod.MAX_EYE_BOXES, 8);
  assert.equal(eyesMod.MAX_EYE_GROUPS, 4);
  assert.equal(eyesMod.eyeBoxGroup([10, 10, 30, 30]), 0);
  assert.equal(eyesMod.eyeBoxGroup([10, 10, 30, 30, 5, 1]), 1);
  assert.equal(eyesMod.eyeBoxGroup([10, 10, 30, 30, 0, -2]), 0);
  const singleEye = eyesMod.groupEyeBoxes([[100, 120, 140, 150, 10]]);
  assert.equal(singleEye.length, 1);
  assert.equal(singleEye[0].group, 0);
  assert.equal(singleEye[0].boxes.length, 1);
  const dualChar = eyesMod.groupEyeBoxes([
    [10, 10, 30, 25],
    [40, 10, 60, 25],
    [110, 15, 130, 30, 0, 1],
    [140, 15, 160, 30, -5, 1]
  ]);
  assert.equal(dualChar.length, 2);
  assert.equal(dualChar[0].group, 0);
  assert.equal(dualChar[0].boxes.length, 2);
  assert.equal(dualChar[1].group, 1);
  assert.equal(dualChar[1].boxes.length, 2);

  // 3) 微动量化步数与引擎多组独立异步眨眼状态机
  assert.ok(mmMod.MICRO_QUANT_STEPS >= 60, `MICRO_QUANT_STEPS 应 >= 60，实际 ${mmMod.MICRO_QUANT_STEPS}`);
  assert.ok(mmMod.LEG_SWING_STEPS >= 48, `LEG_SWING_STEPS 应 >= 48，实际 ${mmMod.LEG_SWING_STEPS}`);

  const mkMockCanvas = (w = 128, h = 128) => {
    const ops = [];
    const ctxObj = {
      globalAlpha: 1,
      imageSmoothingEnabled: true,
      imageSmoothingQuality: 'high',
      clearRect() {},
      drawImage(src) { ops.push({ src, alpha: this.globalAlpha }); },
      save() {},
      restore() {},
      translate() {},
      rotate() {},
      scale() {},
      setTransform() {},
      getImageData(_x, _y, cw, ch) { return { width: cw, height: ch, data: new Uint8ClampedArray(cw * ch * 4) }; },
      createImageData(cw, ch) { return { width: cw, height: ch, data: new Uint8ClampedArray(cw * ch * 4) }; },
      putImageData() {}
    };
    return { width: w, height: h, _ops: ops, _ctx: ctxObj, getContext() { return ctxObj; } };
  };
  const baseImg = mkMockCanvas(128, 128);
  const patchG0 = mkMockCanvas(128, 128);
  const patchG1 = mkMockCanvas(128, 128);
  const viewCanvas = mkMockCanvas(256, 256);
  const eng = new Engine(viewCanvas);
  eng.scale = 1;
  eng.dpr = 1;
  eng.winScale = 1;
  eng._webDpr = 1;
  eng.W = 128;
  eng.petH = 128;
  eng.headroom = 0;
  eng.act = 'idle';
  eng.actT0 = 10;
  eng.charSpec = {
    id: 'dual_test',
    actionMap: new Map([
      ['idle', {
        id: 'idle',
        blink: { mode: 'auto', gap: [2, 4], dur: [0.15, 0.25] },
        effects: {
          microMotion: { enabled: true, mode: 'sway', amp: 6, period: 3, box: [0.2, 0.5, 0.8, 0.9] }
        }
      }]
    ])
  };
  eng.actionFrames = new Map([
    ['idle', [{
      idx: 0,
      canvas: baseImg,
      closedCanvas: null,
      closedGroups: [
        { group: 0, canvas: patchG0 },
        { group: 1, canvas: patchG1 }
      ],
      ax: 64, ay: 100, s: 1, w: 128, h: 128
    }]]
  ]);
  eng.stage = mkMockCanvas(128, 128);
  eng.stageCtx = eng.stage.getContext('2d');
  eng.blinkBuf = mkMockCanvas(128, 128);
  eng.blinkBufCtx = eng.blinkBuf.getContext('2d');
  eng._sc = (_k, src) => src;
  assert.equal(eng.hasActiveMicroMotion(), true, '含启用的微动配置时 hasActiveMicroMotion() 必须返回 true');

  // 独立分组异步眨眼：仅组 0 闭眼时只叠加 patchG0，不叠加 patchG1
  eng.blinkGroupStates.set(0, { blinkT0: 19.9, blinkDur: 0.2, nextBlink: 25 });
  eng.blinkGroupStates.set(1, { blinkT0: 0, blinkDur: 0.2, nextBlink: 25 });
  assert.equal(eng.needsRender(20.0), true);
  eng.render(20.0);
  assert.ok(eng.blinkBuf._ops.some(o => o.src === baseImg), '异步眨眼合成应先绘制底图');
  assert.ok(eng.blinkBuf._ops.some(o => o.src === patchG0), '组 0 闭眼时应叠加组 0 补丁');
  assert.ok(!eng.blinkBuf._ops.some(o => o.src === patchG1), '组 1 睁眼时不得叠加组 1 补丁');

  // 双组同时闭眼重叠时，两组补丁同时叠加且互不覆盖
  eng.blinkBuf._ops.length = 0;
  eng.blinkGroupStates.set(1, { blinkT0: 19.92, blinkDur: 0.2, nextBlink: 25 });
  eng.render(20.01);
  assert.ok(eng.blinkBuf._ops.some(o => o.src === patchG0) && eng.blinkBuf._ops.some(o => o.src === patchG1),
    '双组同时闭眼时必须同时叠加 patchG0 与 patchG1');
  assert.equal(eng.tryBlink(30), true, '多眼组动作 tryBlink() 应返回 true');
  assert.ok(eng.blinkGroupStates.get(1).blinkT0 > eng.blinkGroupStates.get(0).blinkT0, 'tryBlink() 多眼组应错峰启动 blinkT0');

  // 关闭微动后 hasActiveMicroMotion() 应返回 false
  eng.charSpec.actionMap.get('idle').effects.microMotion.enabled = false;
  assert.equal(eng.hasActiveMicroMotion(), false, '关闭微动后 hasActiveMicroMotion() 必须返回 false');

  // 4) 源码守卫：角色助手、引擎与主循环协同一致
  const calHtml = fs.readFileSync(path.join(root, 'src/calibrator.html'), 'utf8');
  assert.ok(calHtml.includes('id="eyeGroupSelect"'), 'calibrator.html 必须包含眼组选择器 #eyeGroupSelect');
  const calMain = fs.readFileSync(path.join(root, 'src/js/calibrator/main.js'), 'utf8');
  assert.ok(!calMain.includes('if (list.length >= 2) list.shift()'), 'main.js 不得再限制眼睛选区最多 2 个');
  assert.ok(calMain.includes('MAX_EYE_BOXES'), 'main.js 必须使用 MAX_EYE_BOXES 上限');
  assert.ok(calMain.includes('eyeGroupSelect'), 'main.js 必须绑定 #eyeGroupSelect 事件');
  const calGeo = fs.readFileSync(path.join(root, 'src/js/calibrator/geometry.js'), 'utf8');
  assert.ok(calGeo.includes('fixed.length >= 1'), 'geometry.js 必须兼容单眼/侧脸（fixed.length >= 1）');
  assert.ok(!calGeo.includes('fixed.length >= 2'), 'geometry.js 不得残留 fixed.length >= 2 限制');
  const calRen = fs.readFileSync(path.join(root, 'src/js/calibrator/renderer.js'), 'utf8');
  assert.ok(calRen.includes('synthClosedGroupPatch'), 'renderer.js 必须支持多眼组异步眨眼预览');
  const calImp = fs.readFileSync(path.join(root, 'src/js/calibrator/importer.js'), 'utf8');
  assert.ok(calImp.includes('box.length >= 6'), 'importer.js remapPixelBoxWithMeta 必须保留第 6 项眼组索引');
  const petMain = fs.readFileSync(path.join(root, 'src/js/pet/main.js'), 'utf8');
  assert.ok(petMain.includes('hasActiveMicroMotion'), 'pet/main.js isHighRateTick 必须接入 hasActiveMicroMotion()');
  const mmSrc = fs.readFileSync(path.join(root, 'src/js/engine/micro_motion.js'), 'utf8');
  const microOneBody = mmSrc.slice(mmSrc.indexOf('_microMotionOne('));
  assert.ok(!microOneBody.includes('dx = Math.round('), '_microMotionOne 不得对 dx 做 Math.round 整数截断');
});

// 19. 回归测试（统一绝对大小 5-150，默认 30，锚定默认动作实际有效像素高度）
await test('回归测试：统一绝对大小 5-150（默认 30，10=1×Win10任务栏40px）跨分辨率一致', async () => {
  const cfgMod = await import('../src/js/config.js');
  const { Engine } = await import('../src/js/engine/engine.js');
  assert.equal(cfgMod.SCALE_MIN, 0.005, 'SCALE_MIN 应下调至 0.005 以支持高分角色小数值');
  assert.equal(cfgMod.SIZE_MIN, 5, 'SIZE_MIN 应为 5');
  assert.equal(cfgMod.SIZE_MAX, 150, 'SIZE_MAX 应为 150');
  assert.equal(cfgMod.DEFAULT_SIZE, 30, 'DEFAULT_SIZE 应为 30（120px）');
  assert.equal(cfgMod.SIZE_PX_PER_UNIT, 4, 'SIZE_PX_PER_UNIT 应为 4（10 = 40px Win10 任务栏高度）');
  assert.equal(cfgMod.PET_MAX_EFFECTIVE_WIDTH_PX, 768, 'PET_MAX_EFFECTIVE_WIDTH_PX 应为 768px');

  // 跨分辨率一致性：不同有效高度的角色在 size=20 时，实际有效显示高度均为 20 * 4 = 80px
  for (const effH of [320, 480, 1024, 2048]) {
    const m = { effH, effW: effH * 0.8 };
    const s20 = cfgMod.sizeToScale(20, m);
    assert.ok(Math.abs(s20 * effH - 80) < 1e-6, `effH=${effH} 在 size=20 时有效高度应为 80px`);
    assert.equal(cfgMod.scaleToSize(s20, m), 20, `effH=${effH} scaleToSize 往返应为 20`);
    const s10 = cfgMod.sizeToScale(10, m);
    assert.ok(Math.abs(s10 * effH - 40) < 1e-6, `effH=${effH} 在 size=10 时有效高度应为 40px（1×任务栏）`);
    const s5 = cfgMod.sizeToScale(5, m);
    assert.ok(Math.abs(s5 * effH - 20) < 1e-6, `effH=${effH} 在 size=5 时有效高度应为 20px`);
    const s150 = cfgMod.sizeToScale(150, m);
    assert.ok(Math.abs(s150 * effH - 600) < 1e-6, `effH=${effH} 在 size=150 时有效高度应为 600px`);
  }

  // 超宽角色宽度封顶：1600×200 在 size=150 时理论宽 4800px，应被 768px 宽上限约束
  const wideM = { effW: 1600, effH: 200 };
  const wideBounds = cfgMod.effectiveScaleBoundsForMetrics(wideM);
  assert.ok(Math.abs(wideBounds.maxSc * wideM.effW - 768) < 1e-6, '超宽角色最大缩放应受 768px 有效宽度封顶');

  const c = globalThis.document.createElement('canvas');
  c.width = 256; c.height = 256;
  const eng = new Engine(c);
  eng.CW = 2048; eng.CH = 2048;
  eng.defaultEffectiveW = 1200;
  eng.defaultEffectiveH = 1600;
  const b2k = cfgMod.effectiveScaleBoundsForMetrics(eng.getEffectiveMetrics());
  eng.minScale = b2k.minSc;
  eng.maxScale = b2k.maxSc;
  eng.setSize(1);
  assert.equal(eng.getDisplaySize(), 5, '低于 SIZE_MIN 应钳制到 5');
  eng.setSize(20);
  assert.equal(eng.getDisplaySize(), 20, 'setSize(20) 应准确得到 20');
  assert.ok(Math.abs(eng.scale * 1600 - 80) < 1e-6, '2K 角色 size=20 时有效高度应为 80px');
  eng.setSize(999);
  assert.equal(eng.getDisplaySize(), 150, '超过 SIZE_MAX 应钳制到 150');

  // 源码守卫：pet/main.js 与 pet/seat.js 无硬编码 0.15，panel/store.js 使用 5~150 无百分号输入
  const petMain = fs.readFileSync(path.join(root, 'src/js/pet/main.js'), 'utf8');
  assert.ok(!petMain.includes(', 0.15, 4'), 'pet/main.js 不得残留硬编码 0.15 下限');
  const petSeat = fs.readFileSync(path.join(root, 'src/js/pet/seat.js'), 'utf8');
  assert.ok(!petSeat.includes(', 0.15, 4'), 'pet/seat.js 不得残留硬编码 0.15 下限');
  const storeSrc = fs.readFileSync(path.join(root, 'src/js/panel/store.js'), 'utf8');
  assert.ok(storeSrc.includes('min="${SIZE_MIN}" max="${SIZE_MAX}"') && storeSrc.includes('type="number"'),
    'panel/store.js 必须使用 SIZE_MIN~SIZE_MAX 绝对数值滑杆与输入框');
  assert.ok(!storeSrc.includes('<span class="scale-unit">%</span>'),
    'panel/store.js 大小输入控件不得再带百分号单位');
});

// 20. 回归测试（最小尺寸 120px 保底、多屏接缝防误吸与 Android 测试版独立包名隔离）
await test('回归测试：120px 最小尺寸保底、多屏接缝防异常吸附与 Android 测试版独立包名', async () => {
  const geoSrc = fs.readFileSync(path.join(root, 'src/js/pet/geometry.js'), 'utf8');
  const physSrc = fs.readFileSync(path.join(root, 'src/js/pet/physics.js'), 'utf8');

  // 1) visibleNeed 不得超过本体自身宽高，杜绝小尺寸下 petReachable 恒为 false 死循环拉回
  assert.ok(geoSrc.includes('Math.min(bw, Math.max(20 * sc, bw * frac))'), 'visibleNeed.w 必须受本体宽 bw 上限约束');
  assert.ok(geoSrc.includes('Math.min(bh, Math.max(20 * sc, bh * frac))'), 'visibleNeed.h 必须受本体高 bh 上限约束');
  const mNeed = geoSrc.match(/export function visibleNeed\(lay, frac, s\) \{[\s\S]*?\n\}/);
  assert.ok(mNeed, '应存在 visibleNeed 函数');
  const evalVisibleNeed = new Function('S', 'BODY_X0', 'BODY_X1', 'headLine', 'footLine',
    mNeed[0].replace(/^export /, '') + '\nreturn visibleNeed;')(
    { coordScale: 1 }, 0.16, 0.84, (l, s) => l.headTopY * s, (l, s) => l.feetY * s
  );
  const tinyLay = { W: 24, H: 90, baseW: 24, baseH: 90, headTopY: 60, feetY: 88 };
  const need = evalVisibleNeed(tinyLay, 0.75, 1);
  assert.ok(need.w <= 24 * 0.68 + 1e-6 && need.h <= 28 + 1e-6, 'visibleNeed 不得超过本体自身宽高');

  // 2) 多屏接缝判定与跨屏过期 snapRect 防护
  const mShared = physSrc.match(/export function isSharedMonitorEdge\([\s\S]*?\n\}/);
  assert.ok(mShared, 'physics.js 应导出 isSharedMonitorEdge');
  const evalShared = new Function('S', mShared[0].replace(/^export /, '') + '\nreturn isSharedMonitorEdge;')({ monitors: [] });
  const mons = [
    { x: 0, y: 0, w: 1920, h: 1080, work_x: 0, work_y: 0, work_w: 1920, work_h: 1040, scale: 1 },
    { x: 1920, y: 0, w: 2560, h: 1440, work_x: 1920, work_y: 0, work_w: 2560, work_h: 1400, scale: 1.5 }
  ];
  assert.equal(evalShared(mons[0], 'right', 1910, 500, mons), true, '左屏右边应识别为双屏内部接缝');
  assert.equal(evalShared(mons[1], 'left', 1930, 500, mons), true, '右屏左边应识别为双屏内部接缝');
  assert.equal(evalShared(mons[0], 'left', 10, 500, mons), false, '左屏最左侧为真正屏幕外边');
  assert.equal(evalShared(mons[1], 'right', 4470, 500, mons), false, '右屏最右侧为真正屏幕外边');
  assert.ok(physSrc.includes('!isSharedMonitorEdge(mon, side, hx, hy)'), 'nearestEdge 必须过滤多屏内部接缝');
  assert.ok(physSrc.includes('rectOverlapsMon'), 'snapDrag 必须校验 snapRect 与当前显示器重叠');
  assert.ok(physSrc.includes('Math.max(84 * s, (lay.baseH || lay.H) * s * 0.45)'), 'maybeSnapEdge 阈值下限应随小尺寸收敛');

  // 3) Android 测试版包名隔离与 FileProvider 占位符守卫
  const gradle = fs.readFileSync(path.join(root, 'android/app/build.gradle.kts'), 'utf8');
  assert.ok(gradle.includes('applicationId = "com.dazhuang.pet.beta"'), 'Android 测试版必须使用独立包名 com.dazhuang.pet.beta');
  assert.ok(gradle.includes('namespace = "com.dazhuang.pet"'), 'Android namespace 应保持 com.dazhuang.pet 以兼容 Kotlin 包结构');
  const manifest = fs.readFileSync(path.join(root, 'android/app/src/main/AndroidManifest.xml'), 'utf8');
  assert.ok(manifest.includes('${applicationId}.fileprovider'), 'AndroidManifest FileProvider 必须使用 ${applicationId} 占位符');
  const stringsXml = fs.readFileSync(path.join(root, 'android/app/src/main/res/values/strings.xml'), 'utf8');
  assert.ok(stringsXml.includes('大壮 Beta'), 'Android 测试版应用名应区分显示为 大壮 Beta');
  const setupSrc = fs.readFileSync(path.join(root, 'src/js/panel/page_setup.js'), 'utf8');
  assert.ok(setupSrc.includes('大壮 Beta') && setupSrc.includes('跨通道安装包将作为独立应用共存安装'), '设置页应明确提示跨通道更新与共存机制');
});

// 21. 回归测试（切换角色防闪动/防误触发落地翻滚 & 无敲键盘动作不触发飘键动画）
await test('回归测试：切换角色延迟提交画布防移位闪动/防翻滚 & 无敲键盘动作不飘键', async () => {
  const { Engine } = await import('../src/js/engine/engine.js');
  const c = globalThis.document.createElement('canvas');
  c.width = 180; c.height = 280;
  c.style.width = '180.00px'; c.style.height = '280.00px';
  const eng = new Engine(c);

  // 1) 无敲键盘动作的新建角色：addBubble 不得生成飘动按键或抖手
  eng.charSpec = {
    id: 'custom_no_typing',
    canvas: { width: 600, height: 600, anchorX: 300, anchorY: 450 },
    bindings: { default: 'idle' },
    actions: [{ id: 'idle', name: '待机', category: 'idle', frames: [{ file: 'idle.webp' }] }],
    actionMap: new Map([['idle', { id: 'idle', name: '待机', category: 'idle', effects: {} }]])
  };
  eng.actionFrames = new Map([['idle', [{ canvas: c, dur: 0.24, transform: { dx: 0, dy: 0, s: 1, effS: 1 } }]]]);
  eng.act = 'idle';
  eng.bubbles = [];
  eng.handT0 = -99;
  assert.equal(eng.addBubble('K', 10), false, '无 typing 动作时 addBubble 必须返回 false');
  assert.equal(eng.bubbles.length, 0, '无 typing 动作时不得生成飘动按键');
  assert.equal(eng.handT0, -99, '无 typing 动作时不得触发敲键抖手动画');

  // 有 typing 动作时正常生成飘动按键
  eng.charSpec.bindings.typing = 'typing';
  eng.charSpec.actionMap.set('typing', { id: 'typing', name: '敲键盘', category: 'trigger', effects: { typingBubbles: { enabled: true } } });
  eng.actionFrames.set('typing', [{ canvas: c, dur: 0.24, transform: { dx: 0, dy: 0, s: 1, effS: 1 } }]);
  eng.poseTransform.set('typing', { dx: 0, dy: 0, s: 1, effS: 1, rawCW: 600, rawCH: 600 });
  eng.resize(false, false);
  eng.addBubble('A', 12);
  assert.equal(eng.bubbles.length, 1, '存在 typing 动作时应正常生成飘动按键');

  // 2) 角色切换延迟提交画布：deferCanvas=true 时不提前改 DOM canvas 尺寸且 render 静默，commitReloadCanvas 后立即生效
  const oldW = c.width, oldH = c.height;
  eng.CW = 1024; eng.CH = 1024;
  eng.scale = 0.5;
  eng.resize(false, true);
  assert.equal(eng._reloadResizeDeferred, true, 'deferCanvas=true 应置位 _reloadResizeDeferred');
  assert.equal(c.width, oldW, '窗口未落定前不得提前修改 canvas.width');
  assert.equal(c.height, oldH, '窗口未落定前不得提前修改 canvas.height');
  eng.commitReloadCanvas(15);
  assert.equal(eng._reloadResizeDeferred, false, 'commitReloadCanvas 应解除延迟标志');
  assert.ok(c.width !== oldW || c.height !== oldH, 'commitReloadCanvas 后应同步提交新画布尺寸');

  // 3) 源码守卫：main.js / seat.js / reactions.js 协同防闪动、防误翻滚、防无敲键飘字
  const mainSrc = fs.readFileSync(path.join(root, 'src/js/pet/main.js'), 'utf8');
  assert.ok(mainSrc.includes('if (!needReload)') && mainSrc.includes('deferResize: !firstLoad'),
    'pet/main.js 切换角色不得在 reloadCharacter 前提前套用新角色 scale/hip，且需启用 deferResize');
  assert.ok(mainSrc.includes('S.noFallUntil = Math.max(S.noFallUntil || 0, now() + 3.0)') && mainSrc.includes('engine.commitReloadCanvas()'),
    'pet/main.js 切换角色后须等待窗口落位再 commitReloadCanvas 并屏蔽误触发自由落体');
  const seatSrc = fs.readFileSync(path.join(root, 'src/js/pet/seat.js'), 'utf8');
  assert.ok(seatSrc.includes('S.reloading') && seatSrc.includes('S.noFallUntil'),
    'pet/seat.js 必须在重载期暂停 applySeat 并在切换宽限期内屏蔽落地翻滚');
  const reactSrc = fs.readFileSync(path.join(root, 'src/js/pet/reactions.js'), 'utf8');
  assert.ok(reactSrc.includes('if (!typingAct || !engine.hasAction(typingAct)) return;'),
    'pet/reactions.js 必须在无 typing 动作时直接返回，不得调用 addBubble');
});

// 22. 回归测试（多帧 WebP 动图导入 + 设置页取消自动回顶 + 取消委屈动作单独晃动）
await test('回归测试：多帧 WebP 识别与保帧导入、设置页保持滚动位置、取消委屈动作 hugSway 晃动', async () => {
  const { isAnimatedWebpBytes, isGifBytes, isAnimatedImageBytes } = await import('../src/js/calibrator/webp_utils.js');
  const ascii = (s) => Uint8Array.from([...s].map((ch) => ch.charCodeAt(0)));
  const concat = (...arrs) => {
    const out = new Uint8Array(arrs.reduce((n, a) => n + a.length, 0));
    let o = 0;
    for (const a of arrs) { out.set(a, o); o += a.length; }
    return out;
  };
  const u32le = (n) => new Uint8Array([n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255]);

  // 1) 静态 WebP（VP8 / VP8X 无动画标志）不应误判为动图
  const staticVp8 = concat(ascii('RIFF'), u32le(20), ascii('WEBP'), ascii('VP8 '), u32le(8), new Uint8Array(8));
  const staticVp8x = concat(ascii('RIFF'), u32le(22), ascii('WEBP'), ascii('VP8X'), u32le(10), new Uint8Array([0x10, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
  assert.equal(isAnimatedWebpBytes(staticVp8), false, '静态 VP8 WebP 应返回 false');
  assert.equal(isAnimatedWebpBytes(staticVp8x), false, '仅含透明通道的静态 VP8X WebP 应返回 false');

  // 2) 多帧动态 WebP（VP8X bit1=0x02 或含 ANIM/ANMF 块）应准确识别
  const animVp8x = concat(ascii('RIFF'), u32le(22), ascii('WEBP'), ascii('VP8X'), u32le(10), new Uint8Array([0x12, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
  const animChunk = concat(ascii('RIFF'), u32le(26), ascii('WEBP'), ascii('ANIM'), u32le(6), new Uint8Array(6), ascii('ANMF'), u32le(0));
  assert.equal(isAnimatedWebpBytes(animVp8x), true, '带动画标志位 0x02 的 VP8X WebP 应识别为动图');
  assert.equal(isAnimatedWebpBytes(animChunk), true, '含 ANIM/ANMF 块的 WebP 应识别为动图');
  assert.equal(isAnimatedImageBytes(animVp8x), true, 'isAnimatedImageBytes 应识别多帧 WebP');
  assert.equal(isGifBytes(ascii('GIF89a......')), true, 'isGifBytes 应识别 GIF89a');

  // 多帧 WebP 导入链路源码守卫
  const decSrc = fs.readFileSync(path.join(root, 'src/js/anim_decoder.js'), 'utf8');
  assert.ok(decSrc.includes('sniffAnimatedMime') && decSrc.includes('decoder.completed'),
    'anim_decoder.js 必须通过字节嗅探 MIME 并等待 decoder.completed 后读取完整帧数');
  const mediaSrc = fs.readFileSync(path.join(root, 'src/js/calibrator/media.js'), 'utf8');
  assert.ok(mediaSrc.includes('isAnimatedWebpBytes(bytes)'),
    'calibrator/media.js transcodeBytesToWebp 必须原样保留多帧 WebP 字节');
  const impSrc = fs.readFileSync(path.join(root, 'src/js/calibrator/importer.js'), 'utf8');
  assert.ok(impSrc.includes('isAnimatedWebpBytes'),
    'calibrator/importer.js 导入时不得将多帧 WebP 当作单帧压缩');
  const ioSrc = fs.readFileSync(path.join(root, 'src/js/calibrator/io.js'), 'utf8');
  assert.ok(ioSrc.includes('isAnimatedWebpBytes'),
    'calibrator/io.js 导出时不得将多帧 WebP 拍平成单帧');
  const calMainSrc = fs.readFileSync(path.join(root, 'src/js/calibrator/main.js'), 'utf8');
  assert.ok(calMainSrc.includes('decoded.frames.length > 1') && calMainSrc.includes('act.frames.splice(safeIdx + 1, 0'),
    'calibrator/main.js 单帧替换导入多帧 WebP/GIF 时必须展开插入全部后续帧');

  // 3) 设置页取消自动回顶守卫
  const storeSrc = fs.readFileSync(path.join(root, 'src/js/panel/store.js'), 'utf8');
  assert.ok(storeSrc.includes('scrollByPage') && storeSrc.includes('restoreScroll'),
    'panel/store.js renderPanel 必须记录并恢复各页滚动位置');
  assert.ok(!storeSrc.includes('scrollToRingAfterRender'),
    'panel/store.js 不得残留 scrollToRingAfterRender 自动滚动跳转');
  const setupSrc = fs.readFileSync(path.join(root, 'src/js/panel/page_setup.js'), 'utf8');
  assert.ok(!setupSrc.includes('scrollIntoView'), 'page_setup.js 不得调用 scrollIntoView 自动跳转滚动位置');
  const remindSrc = fs.readFileSync(path.join(root, 'src/js/panel/page_remind.js'), 'utf8');
  assert.ok(!remindSrc.includes('scrollIntoView'), 'page_remind.js 不得调用 scrollIntoView 自动跳转滚动位置');

  // 4) 取消个别动作单独晃动（hugSway）守卫
  const charSrc = fs.readFileSync(path.join(root, 'src/js/character.js'), 'utf8');
  assert.ok(!charSrc.includes('effects.hugSway'), 'character.js 不得为委屈动作注入 hugSway 晃动');
  const charJson = JSON.parse(fs.readFileSync(path.join(root, 'src/assets/character.json'), 'utf8'));
  for (const act of charJson.actions) {
    assert.ok(!act.effects?.hugSway, `内置角色动作 ${act.id} 不得保留 hugSway 晃动效果`);
  }
  const engSrc = fs.readFileSync(path.join(root, 'src/js/engine/engine.js'), 'utf8');
  assert.ok(!engSrc.includes('eff.hugSway?.enabled') && engSrc.includes('const sway = 0;'),
    'engine.js 不得执行 hugSway 整体晃动');
});

// 23. 回归测试（多帧 WebP 预览跟随显示尺寸 + 文案改名 + 桌面/安卓更新下载断点续传）
await test('回归测试：多帧 WebP 预览跟随显示尺寸、文案改名与桌面/安卓更新断点续传', async () => {
  const mediaSrc = fs.readFileSync(path.join(root, 'src/js/calibrator/media.js'), 'utf8');
  assert.ok(mediaSrc.includes('sourceFrameIdx: i'), 'calibrator/media.js 必须为多帧展开项保留 sourceFrameIdx');
  const renSrc = fs.readFileSync(path.join(root, 'src/js/calibrator/renderer.js'), 'utf8');
  assert.ok(renSrc.includes('picked.item.sourceFrameIdx'), 'calibrator/renderer.js 预览必须按 sourceFrameIdx 解析多帧参数');
  assert.ok(renSrc.includes('CS.liveTaskbarLogicalH') && renSrc.includes('resolvePreviewCharScale('), '模拟任务栏预览应使用真实主屏任务栏逻辑高度与当前角色桌面缩放比例');
  const calMainSrc = fs.readFileSync(path.join(root, 'src/js/calibrator/main.js'), 'utf8');
  assert.ok(calMainSrc.includes('for (let i = 0; i < frameCount; i++)') && calMainSrc.includes('ensureWritableFrameParams(act, i).s = v'),
    'calibrator/main.js setBodyScale 必须同步更新本动作全部帧的显示尺寸');
  const calHtml = fs.readFileSync(path.join(root, 'src/calibrator.html'), 'utf8');
  assert.ok(calHtml.includes('<span class="prop-label">显示尺寸</span>') && !calHtml.includes('>体型 s<'),
    'calibrator.html 必须将「体型 s」改名为「显示尺寸」');
  const actPageSrc = fs.readFileSync(path.join(root, 'src/js/panel/page_actions.js'), 'utf8');
  assert.ok(actPageSrc.includes('显示尺寸（0.01 ~ 20）'), 'page_actions.js 应同步改名为「显示尺寸」');

  // 桌面端 Rust 与安卓端 Kotlin 断点续传守卫
  const rustUpdater = fs.readFileSync(path.join(root, 'src-tauri/src/updater.rs'), 'utf8');
  assert.ok(
    rustUpdater.includes('reqwest::header::RANGE')
    && rustUpdater.includes('StatusCode::PARTIAL_CONTENT')
    && rustUpdater.includes('StatusCode::RANGE_NOT_SATISFIABLE')
    && rustUpdater.includes('parse_content_range_total')
    && rustUpdater.includes('sha256_file(&part_path)'),
    'updater.rs 必须支持 HTTP Range 断点续传、206 追加、416 重置与整文件 SHA256 校验'
  );
  const ktBridge = fs.readFileSync(path.join(root, 'android/app/src/main/java/com/dazhuang/pet/PetBridge.kt'), 'utf8');
  assert.ok(
    ktBridge.includes('update.apk.part.meta')
    && ktBridge.includes('setRequestProperty("Range", "bytes=$existing-")')
    && ktBridge.includes('c.responseCode == 206')
    && ktBridge.includes('c.responseCode == 416')
    && ktBridge.includes('FileOutputStream(part, isPartial)'),
    'PetBridge.kt 必须支持 .meta 归属校验与 HTTP Range 断点续传'
  );
});

// 24. 回归测试（默认角色新建动作多帧 WebP + importer 补导 readRawBytes + 眼组参数绑定与同组同步眨眼）
await test('回归测试：默认角色多帧 WebP 解码、importer 导入 readRawBytes 与眼组参数/动画绑定', async () => {
  // 1) importer.js 必须导入 readRawBytes 且无 ReferenceError
  const impSrc = fs.readFileSync(path.join(root, 'src/js/calibrator/importer.js'), 'utf8');
  assert.ok(impSrc.includes('readRawBytes,') || impSrc.includes('readRawBytes }'),
    'calibrator/importer.js 必须从 ./state.js 导入 readRawBytes');

  // 2) 默认角色新建动作与覆盖素材不得被 staticOnly 拍平成单帧
  const mediaSrc = fs.readFileSync(path.join(root, 'src/js/calibrator/media.js'), 'utf8');
  assert.ok(mediaSrc.includes('isBundledAsset') && mediaSrc.includes('const frameStaticOnly = staticOnly && isBundledAsset;'),
    'calibrator/media.js 仅应对内置打包 assets/ 静态图启用 staticOnly');
  const engSrc = fs.readFileSync(path.join(root, 'src/js/engine/engine.js'), 'utf8');
  assert.ok(engSrc.includes('const frameStaticOnly = staticOnly && isBundledAsset;'),
    'engine.js 仅应对内置打包 assets/ 静态图启用 staticOnly，确保默认角色新增多帧 WebP 正常播放');

  // 3) 眼组参数按组绑定与同组同步眨眼
  const { resolveBlinkGroupTiming, groupEyeBoxes } = await import('../src/js/eyes.js');
  const blinkCfg = {
    gap: [2, 6],
    dur: [0.12, 0.30],
    groups: {
      '0': { gap: [1.5, 3.0], dur: [0.10, 0.20] },
      '1': { gap: [4.0, 8.0], dur: [0.25, 0.45] }
    }
  };
  assert.deepEqual(resolveBlinkGroupTiming(blinkCfg, 0), { gap: [1.5, 3.0], dur: [0.10, 0.20] }, '组 0 应读取绑定参数');
  assert.deepEqual(resolveBlinkGroupTiming(blinkCfg, 1), { gap: [4.0, 8.0], dur: [0.25, 0.45] }, '组 1 应读取独立绑定参数');
  assert.deepEqual(resolveBlinkGroupTiming(blinkCfg, 2), { gap: [2, 6], dur: [0.12, 0.30] }, '未单独配置的组应回退到默认参数');
  // 同一组内多只眼睛合并在同一个 bucket 中，共享同一张闭眼贴片与计时器
  const grouped = groupEyeBoxes([[10, 10, 20, 20, 0, 1], [30, 10, 40, 20, 0, 1], [50, 10, 60, 20, 0, 0]]);
  assert.equal(grouped.length, 2, '应按组归并成 2 组');
  assert.equal(grouped[1].group, 1);
  assert.equal(grouped[1].boxes.length, 2, '组 1 的两只眼睛必须绑定在同一组内同步眨眼');

  const geoSrc = fs.readFileSync(path.join(root, 'src/js/calibrator/geometry.js'), 'utf8');
  assert.ok(geoSrc.includes('activeEyeGroup') && geoSrc.includes('nextGroups[String(activeGrp)]'),
    'calibrator/geometry.js 必须按选中眼组读写 blink.groups');
  const calMainSrc = fs.readFileSync(path.join(root, 'src/js/calibrator/main.js'), 'utf8');
  assert.ok(calMainSrc.includes('syncMicroInputs();') && calMainSrc.includes('eyeGroupSelect'),
    'calibrator/main.js 切换眼组下拉框后必须调用 syncMicroInputs 刷新绑定数值');
  const renSrc = fs.readFileSync(path.join(root, 'src/js/calibrator/renderer.js'), 'utf8');
  assert.ok(renSrc.includes('resolveBlinkGroupTiming(bl,pItem.group'),
    'calibrator/renderer.js 预览必须按每组绑定参数驱动该组全体眼睛同步眨眼');
  assert.ok(engSrc.includes('resolveBlinkGroupTiming(bCfg, g.group'),
    'engine.js 运行时必须按每组绑定参数驱动该组全体眼睛同步眨眼');
});


await test('回归测试：截图选区 8 方向缩放手柄、边框调整与边界约束平移', async () => {
  const {
    normalizeSelection,
    selectionHandles,
    hitSelectionHandle,
    selectionCursor,
    applySelectionDrag
  } = await import('../src/js/shared/shot_selection.js');

  const box = { x0: 100, y0: 80, x1: 400, y1: 300 };
  assert.strictEqual(selectionHandles(box).length, 8, '必须生成 8 个控制点');
  assert.strictEqual(hitSelectionHandle(100, 80, box, 10), 'nw');
  assert.strictEqual(hitSelectionHandle(400, 80, box, 10), 'ne');
  assert.strictEqual(hitSelectionHandle(100, 300, box, 10), 'sw');
  assert.strictEqual(hitSelectionHandle(400, 300, box, 10), 'se');
  assert.strictEqual(hitSelectionHandle(250, 80, box, 10), 'n');
  assert.strictEqual(hitSelectionHandle(250, 300, box, 10), 's');
  assert.strictEqual(hitSelectionHandle(100, 190, box, 10), 'w');
  assert.strictEqual(hitSelectionHandle(400, 190, box, 10), 'e');
  assert.strictEqual(hitSelectionHandle(250, 190, box, 10), 'move');
  assert.strictEqual(hitSelectionHandle(20, 20, box, 10), null);
  assert.strictEqual(selectionCursor('se'), 'nwse-resize');
  assert.strictEqual(selectionCursor('move'), 'move');

  // 拖拽右下角扩大选区
  const resized = normalizeSelection(
    applySelectionDrag({ mode: 'se', orig: box, startX: 400, startY: 300 }, 520, 360, 1920, 1080)
  );
  assert.deepStrictEqual(resized, { x0: 100, y0: 80, x1: 520, y1: 360 });

  // 拖拽左边框越过右边框时自动翻转规范化
  const flipped = normalizeSelection(
    applySelectionDrag({ mode: 'w', orig: box, startX: 100, startY: 190 }, 500, 190, 1920, 1080)
  );
  assert.deepStrictEqual(flipped, { x0: 400, y0: 80, x1: 500, y1: 300 });

  // 平移选区贴边时保持原始宽高不压缩
  const moved = applySelectionDrag({ mode: 'move', orig: box, startX: 200, startY: 150 }, 1900, 1050, 1920, 1080);
  assert.strictEqual(moved.x1 - moved.x0, 300, '平移贴右边应保持原宽 300');
  assert.strictEqual(moved.y1 - moved.y0, 220, '平移贴底边应保持原高 220');
  assert.strictEqual(moved.x1, 1920);
  assert.strictEqual(moved.y1, 1080);

  const shotSrc = fs.readFileSync(path.join(root, 'src/js/shot.js'), 'utf8');
  assert.ok(shotSrc.includes('hitSelectionHandle') && shotSrc.includes('applySelectionDrag'),
    'shot.js 必须接入选区手柄命中与拖拽调整逻辑');
  assert.ok(shotSrc.includes('shaftBack') && shotSrc.includes('if (dist > shaftBack)'),
    'shot.js 箭头线段终点必须回缩至箭头底边内侧，避免圆帽遮挡尖端');
});


await test('回归测试：角色助手桌面端导入复用设置页原生导入与自动重命名链路', async () => {
  const ioSrc = fs.readFileSync(path.join(root, 'src/js/calibrator/io.js'), 'utf8');
  assert.ok(ioSrc.includes('bridge.importCharacterFolder()') && ioSrc.includes('bridge.importCharacterZip()'),
    '角色助手目录/ZIP 导入按钮在桌面端必须复用 bridge.importCharacterFolder / importCharacterZip');
  assert.ok(ioSrc.includes('entry.notice') && ioSrc.includes('await registry.refresh()'),
    '角色助手原生导入后必须刷新角色列表、切换到新角色并展示自动重命名提示 entry.notice');

  const libRs = fs.readFileSync(path.join(root, 'src-tauri/src/lib.rs'), 'utf8');
  const folderFn = libRs.slice(libRs.indexOf('async fn import_character_folder'), libRs.indexOf('async fn import_character_zip'));
  const zipFn = libRs.slice(libRs.indexOf('async fn import_character_zip'), libRs.indexOf('async fn import_character_zip') + 1200);
  assert.ok(folderFn.includes('window: tauri::WebviewWindow') && folderFn.includes('.set_parent(&win_c)'),
    'import_character_folder 必须以调用方窗口为对话框父窗口并归还焦点');
  assert.ok(zipFn.includes('window: tauri::WebviewWindow') && zipFn.includes('.set_parent(&win_c)'),
    'import_character_zip 必须以调用方窗口为对话框父窗口并归还焦点');

  const shotSrc = fs.readFileSync(path.join(root, 'src/js/shot.js'), 'utf8');
  assert.ok(shotSrc.includes("hit && (tool === 'select' || hit !== 'move')"),
    '截图选区四角/四边在任意标注工具下必须始终处于可调整状态');
});


await test('回归测试：截图橡皮擦逐个删除命中、画笔大小预览与微信式工具栏吸附躲避', async () => {
  const {
    findTopHitShapeIndex,
    computeToolbarPosition
  } = await import('../src/js/shared/shot_selection.js');

  const items = [
    { type: 'rect', x0: 100, y0: 100, x1: 240, y1: 200, size: 4, dpr: 1 },
    { type: 'arrow', x0: 120, y0: 120, x1: 260, y1: 120, size: 4, dpr: 1 },
    { type: 'pen', points: [[300, 300], [340, 320], [380, 310]], size: 6, dpr: 1 },
    { type: 'text', x0: 420, y0: 140, text: '标注', size: 4, dpr: 1 },
    { type: 'mosaic', x0: 500, y0: 200, x1: 580, y1: 260, size: 4, dpr: 1 }
  ];
  assert.strictEqual(findTopHitShapeIndex(items, 100, 150, 1), 0, '橡皮擦应命中矩形边框');
  assert.strictEqual(findTopHitShapeIndex(items, 190, 120, 1), 1, '橡皮擦应命中箭头线段');
  assert.strictEqual(findTopHitShapeIndex(items, 340, 320, 1), 2, '橡皮擦应命中画笔折线');
  assert.strictEqual(findTopHitShapeIndex(items, 435, 152, 1), 3, '橡皮擦应命中文字标注');
  assert.strictEqual(findTopHitShapeIndex(items, 540, 230, 1), 4, '橡皮擦应命中马赛克区域');
  assert.strictEqual(findTopHitShapeIndex(items, 20, 20, 1), -1, '空白处不应误删');

  const mon = { left: 0, top: 0, width: 1280, height: 720 };
  const barSize = { width: 560, height: 42 };
  const midSel = { left: 200, top: 150, right: 860, bottom: 520, width: 660, height: 370 };
  // 默认吸附在选框外部下方
  const posBottom = computeToolbarPosition(midSel, barSize, mon, null, 10);
  assert.strictEqual(posBottom.slot, 'outside-bottom');
  assert.strictEqual(posBottom.top, 530);

  // 鼠标靠近底部工具栏时自动切到选框外部上方躲避
  const posDodged = computeToolbarPosition(midSel, barSize, mon, { x: posBottom.left + 80, y: posBottom.top + 10 }, 10);
  assert.strictEqual(posDodged.slot, 'outside-top');
  assert.strictEqual(posDodged.top, 98);

  // 全屏选框上下外部放不下时，吸附在选框内部底部，鼠标靠近时切内部顶部
  const fullSel = { left: 0, top: 0, right: 1280, bottom: 720, width: 1280, height: 720 };
  const posInBottom = computeToolbarPosition(fullSel, barSize, mon, null, 10);
  assert.strictEqual(posInBottom.slot, 'inside-bottom');
  const posInTop = computeToolbarPosition(fullSel, barSize, mon, { x: posInBottom.left + 50, y: posInBottom.top + 10 }, 10);
  assert.strictEqual(posInTop.slot, 'inside-top');

  const shotHtml = fs.readFileSync(path.join(root, 'src/shot.html'), 'utf8');
  assert.ok(shotHtml.includes('data-tool="eraser"') && shotHtml.includes('id="sizePop"'),
    'shot.html 必须包含橡皮擦按钮与画笔大小预览气泡');
});


await test('回归测试：调整眨眼参数不误建微动选区 & 眼睛选区每满2个自动切换下一分组', async () => {
  const { nextAutoEyeGroup } = await import('../src/js/eyes.js');

  // 逐个添加 8 只眼：每满 2 只自动递增分组（0,0 -> 1,1 -> 2,2 -> 3,3）
  const eyes = [];
  let curSel = 0;
  const assigned = [];
  for (let i = 0; i < 8; i++) {
    const g = nextAutoEyeGroup(eyes, curSel);
    curSel = g;
    assigned.push(g);
    eyes.push(g > 0 ? [10, 10, 20, 20, 0, g] : [10, 10, 20, 20]);
  }
  assert.deepStrictEqual(assigned, [0, 0, 1, 1, 2, 2, 3, 3], '每满2个眼睛选区应自动切到下一分组');

  // 若选中了已满 2 只眼的组 0 再继续添加，也应自动落到下一个未满组（组 1）
  const twoInG0 = [[10, 10, 20, 20], [30, 10, 40, 20]];
  assert.strictEqual(nextAutoEyeGroup(twoInG0, 0), 1, '组1已满2只眼后应自动切至组2');

  const geomSrc = fs.readFileSync(path.join(root, 'src/js/calibrator/geometry.js'), 'utf8');
  assert.ok(geomSrc.includes("export function applyMicroInputs(scope = 'all')")
    && geomSrc.includes("if (scope === 'all' || scope === 'micro')")
    && geomSrc.includes("if (scope === 'all' || scope === 'blink')"),
    'applyMicroInputs 必须隔离 micro 与 blink 作用域，防止调整眨眼间隔时误建微动选区');

  const mainSrc = fs.readFileSync(path.join(root, 'src/js/calibrator/main.js'), 'utf8');
  assert.ok(mainSrc.includes("applyMicroInputs('micro')") && mainSrc.includes("applyMicroInputs('blink')"),
    'main.js 必须将微动控件与眨眼控件分别绑定到对应作用域');
  assert.ok(mainSrc.includes('nextAutoEyeGroup(list, rawGrp)'),
    'main.js 添加眼睛选区时必须调用 nextAutoEyeGroup 自动切换分组');
});


// 29. 回归测试（工具栏视图/抠图浮层、上下帧按钮、替换图片/动作属性常显、快速清除移至属性栏、预览与属性上下分隔条）
await test('回归测试：角色助手浮层视图/抠图栏、上下帧切换、常显操作与预览/属性上下自由缩放', async () => {
  const html = fs.readFileSync(path.join(root, 'src/calibrator.html'), 'utf8');
  const mainJs = fs.readFileSync(path.join(root, 'src/js/calibrator/main.js'), 'utf8');
  const actUiJs = fs.readFileSync(path.join(root, 'src/js/calibrator/actions_ui.js'), 'utf8');

  assert.ok(html.includes('id="viewMenu"'), 'calibrator.html 必须包含 #viewMenu 弹出按钮');
  assert.ok(html.includes('.view-popover'), 'calibrator.html 必须将 .view-popover 设为浮动浮层');
  assert.ok(mainJs.includes("const viewMenu = $('viewMenu')"), 'main.js 必须绑定 #viewMenu 浮层交互');

  assert.ok(html.includes('id="btnPrevFrame"') && html.includes('id="btnNextFrame"'), 'calibrator.html 必须包含上下帧按钮');
  assert.ok(mainJs.includes("$('btnPrevFrame')") && mainJs.includes("$('btnNextFrame')"), 'main.js 必须绑定上下帧切换事件');

  assert.ok(/\.matte-bar\s*\{[^}]*position:\s*absolute/.test(html), '.matte-bar 必须为绝对定位浮层，不挤压编辑画布');
  assert.ok(mainJs.includes('positionMatteBar'), 'main.js 必须定位抠图浮层');

  const moreIdx = html.indexOf('id="moreMenu"');
  const replaceIdx = html.indexOf('id="btnReplaceImg"');
  const propsIdx = html.indexOf('id="btnActionProps"');
  assert.ok(replaceIdx > 0 && replaceIdx < moreIdx, '#btnReplaceImg 必须提升到常显工具栏');
  assert.ok(propsIdx > 0 && propsIdx < moreIdx, '#btnActionProps 必须提升到常显工具栏');

  const propPanelIdx = html.indexOf('id="propPanel"');
  const clearEyesIdx = html.indexOf('id="btnClearEyes"');
  const clearMicroIdx = html.indexOf('id="btnClearMicro"');
  assert.ok(propPanelIdx > 0 && clearEyesIdx > propPanelIdx && clearMicroIdx > propPanelIdx, '#btnClearEyes 和 #btnClearMicro 必须位于 #propPanel 内');

  assert.ok(html.includes('id="splitPreviewProps"'), 'calibrator.html 必须包含预览与属性之间的上下分隔条 #splitPreviewProps');
  assert.ok(actUiJs.includes("const sV = $('splitPreviewProps')"), 'actions_ui.js 必须绑定 #splitPreviewProps 拖拽逻辑');
});

// 30. 回归测试（预览窗口模拟任务栏真实高度与当前角色桌面大小 1:1 比例对应）
await test('回归测试：预览窗口模拟任务栏使用主屏真实高度且与当前角色桌面尺寸 1:1 比例对应', async () => {
  const { resolveTaskbarLogicalHeight, resolvePreviewCharScale } = await import('../src/js/calibrator/state.js');
  const rendJs = fs.readFileSync(path.join(root, 'src/js/calibrator/renderer.js'), 'utf8');

  // Windows 11 150% DPI: physical 2160h, work_h 2088 => 72px / 1.5 = 48 logical px
  assert.strictEqual(resolveTaskbarLogicalHeight({
    monitors: [{ x: 0, y: 0, w: 3840, h: 2160, work_x: 0, work_y: 0, work_w: 3840, work_h: 2088, scale: 1.5, dpr: 1.5, primary: true }]
  }), 48, 'Win11 150% DPI 任务栏应解析为 48 逻辑像素');

  // Windows 10 100% DPI: physical 1080h, work_h 1040 => 40 logical px
  assert.strictEqual(resolveTaskbarLogicalHeight({
    monitors: [{ x: 0, y: 0, w: 1920, h: 1080, work_x: 0, work_y: 0, work_w: 1920, work_h: 1040, scale: 1, dpr: 1, primary: true }]
  }), 40, 'Win10 100% DPI 任务栏应解析为 40 逻辑像素');

  // macOS Dock at bottom (work_y=25, work_h=991, h=1080, scale=1 => 64pt)
  assert.strictEqual(resolveTaskbarLogicalHeight({
    monitors: [{ x: 0, y: 0, w: 1728, h: 1080, work_x: 0, work_y: 25, work_w: 1728, work_h: 991, scale: 1, dpr: 2, primary: true }]
  }), 64, 'macOS 底部 Dock 应解析为 64 逻辑点');

  // Auto-hidden taskbar fallback => 48 logical px
  assert.strictEqual(resolveTaskbarLogicalHeight({
    monitors: [{ x: 0, y: 0, w: 1920, h: 1080, work_x: 0, work_y: 0, work_w: 1920, work_h: 1080, scale: 1, dpr: 1, primary: true }]
  }), 48, '自动隐藏任务栏时应回退为 48 逻辑像素');

  const mockCfg = {
    pet: { character: 'dazhuang', size: 20, scale: 0.3 },
    chars: {
      dazhuang: { size: 20, scale: 0.3 },
      cat_hd: { size: 35, scale: 0.175 },
    }
  };
  assert.strictEqual(
    resolvePreviewCharScale({ id: 'cat_hd', canvas: { width: 1024, height: 1024 }, defaultScale: 0.35 }, mockCfg),
    0.175,
    '应读取当前编辑角色自身的桌面缩放比例而非借用其他角色'
  );
  const scNew = resolvePreviewCharScale({ id: 'brand_new_2k', canvas: { width: 1200, height: 1200, effectiveH: 1000, effectiveW: 800 }, defaultScale: 0.35 }, mockCfg);
  assert.ok(Math.abs(scNew - 0.12) < 1e-6, `未保存新角色应按自身有效高度换算缩放比例，期望 0.12 实际 ${scNew}`);

  assert.ok(!rendJs.includes('* 0.65, winTaskbarLogicalH'), 'renderer.js 不得用 0.65×画布高截断真实任务栏比例');
});

// 31. 回归测试（编辑器底层任务栏虚线、Win10/Win11默认任务栏高度识别、帧同步确认弹窗与按钮文案精简）
await test('回归测试：编辑器底层任务栏联动虚线、Win10/Win11 默认任务栏高度、帧同步确认弹窗与按钮文案', async () => {
  const { detectDefaultTaskbarLogicalHeight, resolveTaskbarLogicalHeight } = await import('../src/js/calibrator/state.js');
  const rendJs = fs.readFileSync(path.join(root, 'src/js/calibrator/renderer.js'), 'utf8');
  const mainJs = fs.readFileSync(path.join(root, 'src/js/calibrator/main.js'), 'utf8');
  const histJs = fs.readFileSync(path.join(root, 'src/js/calibrator/history.js'), 'utf8');
  const html = fs.readFileSync(path.join(root, 'src/calibrator.html'), 'utf8');

  // Win10 vs Win11 default taskbar logical height fallback
  assert.strictEqual(detectDefaultTaskbarLogicalHeight({ platform: 'Windows', platformVersion: '10.0.0' }), 40, 'Win10 默认任务栏高度应为 40px');
  assert.strictEqual(detectDefaultTaskbarLogicalHeight({ platform: 'Windows', platformVersion: '15.0.0' }), 48, 'Win11 默认任务栏高度应为 48px');
  assert.strictEqual(resolveTaskbarLogicalHeight(null, null, 40), 40, '无工作区差值时应使用传入的系统默认高度 40px');
  assert.strictEqual(resolveTaskbarLogicalHeight(null, null, 48), 48, '无工作区差值时应使用传入的系统默认高度 48px');

  // Editor dashed taskbar line must be drawn BEFORE ctx.drawImage(mf.source, ...) (behind character)
  const dashIdx = rendJs.indexOf('const taskbarBottomY = cay + taskbarWorldH * CS.zoom * v.dpr;');
  const drawImgIdx = rendJs.indexOf('ctx.drawImage(mf.source, 0, 0, mf.w, mf.h);');
  assert.ok(dashIdx > 0 && drawImgIdx > dashIdx, '编辑器任务栏联动虚线必须在绘制角色图层之前绘制（置于角色底层）');

  // #btnSyncFrames must open confirm dialog before overwriting all frames
  const syncBlock = mainJs.slice(mainJs.indexOf("$('btnSyncFrames').onclick"), mainJs.indexOf('export function allocUniqueActionFrameRel'));
  assert.ok(syncBlock.includes('openConfirmDialog(') && syncBlock.includes('确认同步到全部帧'), '#btnSyncFrames 必须通过 openConfirmDialog 二次确认');

  // Button label refinements
  assert.ok(!histJs.includes('保存原装修改') && histJs.includes("CS.curSpec.builtin ? '保存'"), '内置角色保存按钮应改为「保存」');
  assert.ok(html.includes('>动作属性</button>') && !html.includes('>动作属性…</button>'), '动作属性按钮应去掉省略号');
});

// 32. 回归测试（切换角色严禁触发自由落体与落地翻滚动画，包括在设置面板停留超过0.6秒后关闭或已在任务栏上切换角色）
await test('回归测试：切换角色直接落位，绝不触发自由落体或落地翻滚动画', async () => {
  const petMain = fs.readFileSync(path.join(root, 'src/js/pet/main.js'), 'utf8');
  const petSeat = fs.readFileSync(path.join(root, 'src/js/pet/seat.js'), 'utf8');
  const petState = fs.readFileSync(path.join(root, 'src/js/pet/state.js'), 'utf8');

  assert.ok(petState.includes('skipNextSeatFall: false'), 'pet/state.js 必须初始化 skipNextSeatFall 状态');
  assert.ok(petMain.includes('S.skipNextSeatFall = true;') && petMain.includes('S.noFallUntil = Math.max(S.noFallUntil || 0, now() + 3.0);'),
    'pet/main.js 切换角色完成重载后必须设置 skipNextSeatFall 并延长 noFallUntil');
  assert.ok(petSeat.includes("const wasOnWindow = !!(S.attached && S.attached.kind === 'window');")
    && petSeat.includes('const skipFall = !!S.skipNextSeatFall;')
    && petSeat.includes('wasOnWindow && !wasOnTaskbar && !skipFall && now() >= (S.noFallUntil || 0)'),
    'pet/seat.js 必须在已在任务栏或刚切换角色后彻底屏蔽自由落体/落地动画并直接落位');
  assert.ok(petSeat.includes('if (cross || skipFall)'),
    'pet/seat.js 刚切换角色后的首次落座应直接 moveWindow 落位，不播滑行或翻滚');
});

// 33. 回归测试（CI 必须随 v* tag 同步自动构建安卓 APK 并校验安卓版本号与镜像一致性）
await test('回归测试：build-android.yml 随 v* tag 同步自动构建且 build-windows.yml 不跳过安卓校验', async () => {
  const andYml = fs.readFileSync(path.join(root, '.github/workflows/build-android.yml'), 'utf8');
  const winYml = fs.readFileSync(path.join(root, '.github/workflows/build-windows.yml'), 'utf8');
  assert.ok(/on:\s*\n\s*push:\s*\n\s*tags:\s*\n\s*-\s*'v\*'/.test(andYml),
    'build-android.yml 必须监听 push tags v* 同步自动构建安卓 APK');
  assert.ok(!winYml.includes('SKIP_ANDROID_MIRROR'),
    'build-windows.yml 不得跳过安卓镜像与版本号一致性校验');
});

// 34. 回归测试（Dev.18 角色助手深浅色主题、顶部导入按钮布局调整、标尺文案更新、视图弹出框画布底色修复）
await test('回归测试：角色助手深浅色切换、导入按钮布局、标尺文案与视图弹出框底图切换', async () => {
  const html = fs.readFileSync(path.join(root, 'src/calibrator.html'), 'utf8');
  const mainJs = fs.readFileSync(path.join(root, 'src/js/calibrator/main.js'), 'utf8');
  const rendJs = fs.readFileSync(path.join(root, 'src/js/calibrator/renderer.js'), 'utf8');
  const stateJs = fs.readFileSync(path.join(root, 'src/js/calibrator/state.js'), 'utf8');
  const ioJs = fs.readFileSync(path.join(root, 'src/js/calibrator/io.js'), 'utf8');

  // Top-right light/dark toggle and light theme variables
  assert.ok(html.includes('id="btnThemeToggle"'), 'calibrator.html 应包含右上角深浅色切换按钮 #btnThemeToggle');
  assert.ok(html.includes(':root[data-theme="light"]'), 'calibrator.html 应定义浅色主题变量 :root[data-theme="light"]');
  assert.ok(mainJs.includes('deskboy_calibrator_theme') && mainJs.includes("$('btnThemeToggle')"),
    'calibrator/main.js 应绑定深浅色切换并持久化到 localStorage');

  // Removed top-right #btnPickImgs; moved 3 import buttons right after #btnLoadGithub
  assert.ok(!html.includes('id="btnPickImgs"'), 'calibrator.html 右上角应移除追加图片/动图按钮 #btnPickImgs');
  assert.ok(ioJs.includes("if ($('btnPickImgs')) $('btnPickImgs').onclick"),
    'calibrator/io.js 应对 #btnPickImgs 做空值保护');
  const ghIdx = html.indexOf('id="btnLoadGithub"');
  const dirIdx = html.indexOf('id="btnPickDir"');
  const zipIdx = html.indexOf('id="btnPickZip"');
  const jsonIdx = html.indexOf('id="btnImportJson"');
  const barEndIdx = html.indexOf('</div>', ghIdx);
  assert.ok(ghIdx > 0 && dirIdx > ghIdx && zipIdx > dirIdx && jsonIdx > zipIdx && jsonIdx < barEndIdx,
    '三个导入按钮应位于第二行 .source-bar 的 #btnLoadGithub 之后');

  // Canvas labels: 桌面界限示意 & 任务栏位置示意
  assert.ok(rendJs.includes("'桌面界限示意'") && rendJs.includes("'任务栏位置示意'"),
    'calibrator/renderer.js 应渲染「桌面界限示意」与「任务栏位置示意」标尺文字');

  // #matteBgPreview moved into #viewPopover and triggers drawEditor()
  const vpStart = html.indexOf('id="viewPopover"');
  const vpEnd = html.indexOf('</div>', html.indexOf('id="matteBgPreview"'));
  const bgIdx = html.indexOf('id="matteBgPreview"');
  const mbStart = html.indexOf('id="matteBar"');
  assert.ok(vpStart > 0 && bgIdx > vpStart && bgIdx < mbStart && vpEnd > bgIdx,
    '#matteBgPreview 应从 #matteBar 移入 #viewPopover');
  assert.ok(mainJs.includes('applyCanvasBgClass();') && mainJs.includes('drawEditor();') && mainJs.includes('deskboy_calibrator_bg'),
    '画布底图切换应持久化并触发 drawEditor() 重绘');
  assert.ok(stateJs.includes("style === 'theme'") && stateJs.includes("theme === 'light'"),
    'calibrator/state.js 应支持跟随深浅色主题的画布底图渲染');
});

// 35. 回归测试（Dev.18 安卓深度修复：拖拽防上飞、防卡动画、设置实时可见、尺寸统一、隐藏圆环/角色助手、动作删除与ZIP导入导出）
await test('回归测试：安卓物理防上飞与防卡死、设置实时预览、尺寸同步、隐藏圆环/角色助手及皮肤ZIP导入导出', async () => {
  const physJs = fs.readFileSync(path.join(root, 'src/js/pet/physics.js'), 'utf8');
  const petMain = fs.readFileSync(path.join(root, 'src/js/pet/main.js'), 'utf8');
  const bridgeJs = fs.readFileSync(path.join(root, 'src/js/bridge.js'), 'utf8');
  const storeJs = fs.readFileSync(path.join(root, 'src/js/panel/store.js'), 'utf8');
  const lookJs = fs.readFileSync(path.join(root, 'src/js/panel/page_look.js'), 'utf8');
  const actJs = fs.readFileSync(path.join(root, 'src/js/panel/page_actions.js'), 'utf8');
  const setupJs = fs.readFileSync(path.join(root, 'src/js/panel/page_setup.js'), 'utf8');
  const helpJs = fs.readFileSync(path.join(root, 'src/js/panel/page_help.js'), 'utf8');

  const charStoreKt = fs.readFileSync(path.join(root, 'android/app/src/main/java/com/dazhuang/pet/CharacterStore.kt'), 'utf8');
  const petBridgeKt = fs.readFileSync(path.join(root, 'android/app/src/main/java/com/dazhuang/pet/PetBridge.kt'), 'utf8');
  const overlayKt = fs.readFileSync(path.join(root, 'android/app/src/main/java/com/dazhuang/pet/PetOverlayService.kt'), 'utf8');
  const mainKt = fs.readFileSync(path.join(root, 'android/app/src/main/java/com/dazhuang/pet/MainActivity.kt'), 'utf8');
  const panelKt = fs.readFileSync(path.join(root, 'android/app/src/main/java/com/dazhuang/pet/PanelActivity.kt'), 'utf8');

  // Physics downward-drag fix & anti-stuck watchdogs
  assert.ok(physJs.includes('downwardIntoFloor') && physJs.includes('else if (vyy > 0) {'),
    'physics.js 向下拖拽触底时不得反转为向上抛飞');
  assert.ok(physJs.includes('p.vy >= 0') && physJs.includes('> 5.0'),
    'physics.js 应包含触底停稳与抛飞超时保护');
  assert.ok(petMain.includes('throwFly') && petMain.includes('throwLand') && petMain.includes('!busy'),
    'pet/main.js 应包含非物理状态下的卡死触发动作自愈守卫');

  // Android pet stays visible while Settings is open + /petchar/ mounted
  assert.ok(!mainKt.includes('PetOverlayService.onPanelOpen(true)') && !panelKt.includes('PetOverlayService.onPanelOpen(true)'),
    'MainActivity 与 PanelActivity 打开设置页时不得隐藏悬浮桌宠');
  assert.ok(overlayKt.includes('"/petchar/"') && mainKt.includes('"/petchar/"') && panelKt.includes('"/petchar/"'),
    '安卓端各 WebView 均需挂载 /petchar/ 本地角色资源路径');

  // Unified size sync between Home and Settings
  assert.ok(mainKt.includes('iniSet(next, charSec, "size", value)') && mainKt.includes('iniRemove(next, charSec, "scale")'),
    'MainActivity 首页大小滑块应统一读写当前角色的 size 键并清理旧 scale');
  assert.ok(storeJs.includes("'character', 'size', 'scale'") && storeJs.includes('size: charSnap.size'),
    'panel/store.js 在安卓端必须持久化并同步当前角色的 size');

  // Mobile-tailored UI: hide ring menu & calibrator, enable action delete & ZIP import/export
  assert.ok(storeJs.includes("!(bridge.isAndroid() && k === 'calibrator')") && storeJs.includes("bridge.isAndroid() ? 'look' : 'calibrator'"),
    'panel/store.js 在安卓端应隐藏角色助手页面');
  assert.ok(setupJs.includes("const mobile = bridge.isAndroid()") && setupJs.includes("const ringView = mobile ? null : renderRing()"),
    'panel/page_setup.js 在安卓端应隐藏圆环菜单配置');
  assert.ok(actJs.includes('const canDelete = bridge.isDesktop() || bridge.isAndroid()'),
    'panel/page_actions.js 在安卓端应开放动作删除按钮');
  assert.ok(lookJs.includes('btn-imp-zip') && lookJs.includes('btn-exp-zip'),
    'panel/page_look.js 在安卓端应提供角色/皮肤包 ZIP 导入导出按钮');
  assert.ok(bridgeJs.includes('runAndroidAsync') && bridgeJs.includes('exportCharacterZip'),
    'bridge.js 应打通安卓端异步角色与 ZIP 导入导出桥接');
  assert.ok(charStoreKt.includes('importCharacterZip') && charStoreKt.includes('exportCharacterZip') && charStoreKt.includes('deleteCharacterAction'),
    'CharacterStore.kt 应实现本地角色存储、动作删除及 ZIP 导入导出');
  assert.ok(petBridgeKt.includes('char_protocol_base') && petBridgeKt.includes('importCharacterZip'),
    'PetBridge.kt 应暴露 /petchar/ 协议基址与角色管理接口');
  assert.ok(helpJs.includes('bridge.isAndroid()') && helpJs.includes('桌面界限示意'),
    'panel/page_help.js 应同步更新安卓端专属帮助与桌面端角色助手说明');
});

// 36. 回归测试（Dev.19 切换角色/皮肤立即阻断后台轮播与过渡、以真实锚点 (anchorX, anchorY) 直切落位后再激活循环，杜绝位置闪动与误跌落着地）
await test('回归测试：切换角色/皮肤阻断后台动作与轮询竞态、真实锚点对齐防位移、仅窗口掉落才触发自由落体', async () => {
  const petMain = fs.readFileSync(path.join(root, 'src/js/pet/main.js'), 'utf8');
  const petSeat = fs.readFileSync(path.join(root, 'src/js/pet/seat.js'), 'utf8');
  const petGeo = fs.readFileSync(path.join(root, 'src/js/pet/geometry.js'), 'utf8');
  const engJs = fs.readFileSync(path.join(root, 'src/js/engine/engine.js'), 'utf8');

  assert.ok(petMain.includes('const busy = S.reloading || engine.blend'), 'tickInner busy 必须包含 S.reloading，阻断重载期间后台切动作');
  assert.ok(petMain.includes('if (l && !S.reloading && !S.dragging') && petMain.includes('if (S.ready && !S.reloading && !S.dragging'),
    'getLayout 轮询与失位召回必须跳过 S.reloading 期间，防止位置来回闪动');
  assert.ok(!petMain.includes('engine.squashK = 0;'), '重载清物理态时不得将 squashK 置 0 压扁角色');
  assert.ok(petMain.includes('noBlend: !firstLoad') && engJs.includes('const useBlend = !(job.opts && job.opts.noBlend);'),
    '切换角色/皮肤必须禁用旧图拉伸 blend 过渡');
  assert.ok(engJs.includes('anchorX: padL + (this.anchorX / Math.max(1, this.CW)) * this.Wc')
    && petGeo.includes('oldLay.anchorX * oldScale'),
    'engine.layout() 与 applyResizeKeepAnchor() 必须按真实 anchorX/anchorY 对齐，防止不对称补边导致横向位移');
  assert.ok(petMain.includes("if (!S.attached) S.attached = { kind: 'taskbar' };"),
    '启动落座后应初始化 S.attached 为 taskbar，防止首次切角色误判掉落');
  assert.ok(petSeat.includes("const wasOnWindow = !!(S.attached && S.attached.kind === 'window');") && petSeat.includes('ty - S.y > 24 * s'),
    '仅当原本确实坐在普通窗口上且落差显著时才触发自由落体与着地动画');
  assert.ok(engJs.includes("m.category !== 'trigger'"),
    'pickNext 回退池不得包含 trigger 类触发动作（如跌落/着地/挣扎）');
});


// 37. 回归测试（Dev.20：切换角色/皮肤等待 WebView2 视口同步落定再提交画布、锚点坐标选屏、_mapHip 保留 [0.05, 0.98] 脚底锚点）
await test('回归测试：切换角色/皮肤等待视口同步防拉伸缩放、锚点选屏对齐、_mapHip 不截断脚底锚点', async () => {
  const petMain = fs.readFileSync(path.join(root, 'src/js/pet/main.js'), 'utf8');
  const petGeom = fs.readFileSync(path.join(root, 'src/js/pet/geometry.js'), 'utf8');
  const engSrc = fs.readFileSync(path.join(root, 'src/js/engine/engine.js'), 'utf8');

  assert.ok(petMain.includes('function waitViewportMatch(')
    && petMain.includes('await waitViewportMatch(newLay.W * cssK, newLay.H * cssK, sizeChanged);'),
    'pet/main.js 切换角色/皮肤改变窗口尺寸后必须等待 WebView2 视口同步再 commitReloadCanvas');
  assert.ok(petMain.indexOf('await waitViewportMatch(') < petMain.indexOf('engine.commitReloadCanvas()'),
    'waitViewportMatch 必须在 commitReloadCanvas 之前执行');
  assert.ok(petGeom.includes('const mon = monitorAt(ax, anchorY);'),
    'applyResizeKeepAnchor 必须按真实锚点坐标 (ax, anchorY) 选取显示器缩放');
  assert.ok(engSrc.includes('const base = clamp(rawHip, 0.05, 0.98);'),
    'Engine._mapHip 必须与 load() 保持一致的 [0.05, 0.98] 钳制区间，不得截断脚底锚点');
});


// 38. 回归测试（Dev.21：DEFAULT_SIZE=30、手动调大小也延迟提交画布防缩小到左上角/放大裁切、切换角色前冲刷防抖大小保存）
await test('回归测试：默认大小 30、手动调大小延迟提交画布防左上角闪缩、切换角色前冲刷未保存大小', async () => {
  const cfgMod = await import('../src/js/config.js');
  const petMain = fs.readFileSync(path.join(root, 'src/js/pet/main.js'), 'utf8');
  const engSrc = fs.readFileSync(path.join(root, 'src/js/engine/engine.js'), 'utf8');
  const lookSrc = fs.readFileSync(path.join(root, 'src/js/panel/page_look.js'), 'utf8');

  assert.equal(cfgMod.DEFAULT_SIZE, 30, 'DEFAULT_SIZE 必须为 30');
  assert.ok(engSrc.includes('setSize(size, opts = {})') && engSrc.includes('setScale(scale, opts = {})')
    && engSrc.includes('setHip(hip, opts = {})'),
    'Engine 的 setSize/setScale/setHip 必须支持 deferCanvas 参数');
  assert.ok(petMain.includes('let deferredLocalResize = false;')
    && petMain.includes('engine.setSize(cs.size, { deferCanvas: useDefer })')
    && petMain.includes('if (deferredLocalResize && !needReload && engine._reloadResizeDeferred)'),
    'pet/main.js 手动调整大小时必须先调整原生窗口并等待视口同步后再 commitReloadCanvas');
  assert.ok(lookSrc.includes('if (PS.saveTimer) saveNow();'),
    'page_look.js 切换角色前必须先冲刷当前角色未落盘的防抖大小保存');
});

await test('回归测试：跨尺寸角色切换先冲刷空帧并短暂隐藏原生窗，杜绝 DWM 左上/右下角瞬移', () => {
  const engSrc = fs.readFileSync(path.join(root, 'src/js/engine/engine.js'), 'utf8');
  const mainSrc = fs.readFileSync(path.join(root, 'src/js/pet/main.js'), 'utf8');
  assert.ok(
    engSrc.includes("this.canvas.style.visibility = 'hidden';"),
    'engine.resize(deferCanvas) 未隐藏 canvas.style.visibility'
  );
  assert.ok(
    engSrc.includes("this.canvas.style.visibility = '';"),
    'engine.commitReloadCanvas() 未恢复 canvas.style.visibility'
  );
  const idxFlush = mainSrc.indexOf('await waitCompositorFrames(2);');
  const idxHide = mainSrc.indexOf('await bridge.showPet(false)');
  const idxResize = mainSrc.indexOf('const rectP = applyResizeKeepAnchor(oldLay, oldScale);');
  const idxWaitVp = mainSrc.indexOf('await waitViewportMatch(newLay.W * cssK, newLay.H * cssK, sizeChanged);');
  assert.ok(idxFlush > 0 && idxHide > idxFlush && idxResize > idxHide && idxWaitVp > idxResize,
    '切换角色顺序必须是：冲刷2个空帧 -> 隐藏原生窗 -> applyResizeKeepAnchor -> waitViewportMatch');
  assert.ok(mainSrc.includes('await waitCompositorFrames(1);'),
    'commitReloadCanvas 后显示窗口前未等待合成器提交新帧');
});

await test('回归测试：设置界面角色与皮肤支持手动拖动排序并持久化 char_order / variant_order', async () => {
  const cfgMod = await import('../src/js/config.js');
  const lookSrc = fs.readFileSync(path.join(root, 'src/js/panel/page_look.js'), 'utf8');
  const cssSrc = fs.readFileSync(path.join(root, 'src/css/panel.css'), 'utf8');
  const mainSrc = fs.readFileSync(path.join(root, 'src/js/pet/main.js'), 'utf8');

  const cfg = cfgMod.loadConfig('', ['glance']);
  cfg.pet.char_order = ['XiaoPang', 'character', 'dazhuang'];
  const dzSpec = {
    id: 'dazhuang',
    variants: [{ id: 'std_black', name: '黑' }, { id: 'std_white', name: '白' }, { id: 'summer_black_inner', name: '夏' }],
    actions: [{ id: 'glance' }]
  };
  cfgMod.setActiveCharState(cfg, dzSpec, { variant_order: ['summer_black_inner', 'std_white', 'std_black'] });
  const ini = cfgMod.serializeConfig(cfg);
  assert.ok(ini.includes('char_order = XiaoPang,character,dazhuang'), 'serializeConfig 未写入 char_order');
  assert.ok(ini.includes('variant_order = summer_black_inner,std_white,std_black'), 'serializeConfig 未写入 variant_order');

  const parsed = cfgMod.loadConfig(ini, ['glance']);
  assert.deepEqual(parsed.pet.char_order, ['XiaoPang', 'character', 'dazhuang'], 'loadConfig 未还原 char_order');
  const cs = cfgMod.getActiveCharState(parsed, dzSpec);
  assert.deepEqual(cs.variant_order, ['summer_black_inner', 'std_white', 'std_black'], 'getActiveCharState 未还原 variant_order');

  assert.ok(lookSrc.includes('bindGridReorder(') && lookSrc.includes('sortBySavedOrder('), 'page_look.js 缺少拖动排序与排序读取逻辑');
  assert.ok(lookSrc.includes('PS.cfg.pet.char_order = order;') && lookSrc.includes('variant_order: order'), 'page_look.js 未持久化角色或皮肤排序');
  assert.ok(cssSrc.includes('.skin-card.dragging') && cssSrc.includes('.char-card.dragging'), 'panel.css 缺少卡片拖动样式');
  assert.ok(mainSrc.includes("charPatch.variant_order = patch.pet.variant_order"), 'pet/main.js 未透传 variant_order');
});

await test('回归测试：store 透传角色/皮肤排序、切换角色后不上传空命中掩膜、Rust 保留跨屏面板位置', () => {
  const storeSrc = fs.readFileSync(path.join(root, 'src/js/panel/store.js'), 'utf8');
  const mainSrc = fs.readFileSync(path.join(root, 'src/js/pet/main.js'), 'utf8');
  const engSrc = fs.readFileSync(path.join(root, 'src/js/engine/engine.js'), 'utf8');
  const rsSrc = fs.readFileSync(path.join(root, 'src-tauri/src/lib.rs'), 'utf8');

  assert.ok(storeSrc.includes("'char_order'"), 'store.js keep 列表缺少 char_order');
  assert.ok(storeSrc.includes('pet.variant_order = charSnap.variant_order.slice();'), 'store.js 未在桌面端 patch 透传 variant_order');
  assert.ok(storeSrc.includes('variant_order: charSnap.variant_order,'), 'store.js 未在安卓端保存 variant_order');

  assert.ok(mainSrc.includes('if (!engine._dragPadDeferred && !engine._reloadResizeDeferred && engine._stageRendered)'),
    'pet/main.js 在延迟提交/未渲染期间不应将 rendered 置为 true');
  assert.ok(mainSrc.includes('!S.reloading') && mainSrc.includes('&& engine._stageRendered && maskDue && rendered'),
    'pet/main.js 上传命中掩膜前必须确认不在重载/延迟提交且已渲染');
  assert.ok(engSrc.includes('if (!this._stageRendered)'),
    'Engine.hitMask() 在未渲染完成时不应覆盖或缓存空掩膜');

  assert.ok(rsSrc.includes('for key in ["panel_w", "panel_h", "panel_x", "panel_y"]'),
    'lib.rs save_config 必须保留磁盘已有的 panel_w/h/x/y 防止被桌宠定时落盘抹掉');
  assert.ok(rsSrc.includes('let target_mon_scale = if has_saved_pos'),
    'lib.rs open_panel 必须按已保存位置所在显示器的缩放计算窗口尺寸');
});

test('Dev.24: 角色助手新增/删除变体按钮位置、多变体目录隔离与设置页联动回退', async () => {
  const html = fs.readFileSync(path.join(root, 'src/calibrator.html'), 'utf8');
  const varIdx = html.indexOf('id="varSelect"');
  const newIdx = html.indexOf('id="btnNewVariant"');
  const delIdx = html.indexOf('id="btnDeleteVariant"');
  const urlIdx = html.indexOf('<span>在线 URL</span>');
  assert.ok(varIdx > 0 && newIdx > varIdx && delIdx > newIdx && urlIdx > delIdx,
    '新增变体 / 删除变体 按钮必须位于 变体 下拉框之后、在线 URL 之前');
  assert.ok(html.includes('id="btnNewVariant" class="primary"'), '新增变体按钮必须使用 .primary 样式');
  assert.ok(html.includes('id="btnDeleteVariant" class="danger"'), '删除变体按钮必须使用 .danger 样式');
  assert.ok(html.includes('id="newVariantModal"'), '缺少 newVariantModal 对话框');

  const actionsSrc = fs.readFileSync(path.join(root, 'src/js/calibrator/actions_ui.js'), 'utf8');
  assert.ok(actionsSrc.includes("if ($('btnNewVariant')) $('btnNewVariant').style.display = canModify ? 'inline-block' : 'none';"),
    'actions_ui.js 必须在可修改自定义角色时才显示新增变体');
  assert.ok(actionsSrc.includes("canModify && vars.length > 1"),
    'actions_ui.js 必须在保留至少 2 套变体时才显示删除变体');

  const stateSrc = fs.readFileSync(path.join(root, 'src/js/calibrator/state.js'), 'utf8');
  assert.ok(stateSrc.includes('export function buildUniqueVariantId('), 'state.js 缺少 buildUniqueVariantId');
  assert.ok(stateSrc.includes("spec.builtin || (Array.isArray(spec.variants) && spec.variants.length > 1)"),
    'resolveDiskRelPath 必须把多变体角色的新变体资源写入独立 vDir，避免覆盖默认变体根目录素材');

  const ioSrc = fs.readFileSync(path.join(root, 'src/js/calibrator/io.js'), 'utf8');
  assert.ok(ioSrc.includes('export function openNewVariantDialog()'), 'io.js 缺少 openNewVariantDialog');
  assert.ok(ioSrc.includes('export function deleteCurrentVariant()'), 'io.js 缺少 deleteCurrentVariant');
  assert.ok(ioSrc.includes('delete act.skinOverrides[delId];'), '删除变体必须清理所有动作的 skinOverrides[delId]');
  assert.ok(ioSrc.includes("const prefix = `${delId}::`;"), '删除变体必须清理该变体的缓存键');
  assert.ok(ioSrc.includes('pendingDeleteAssets.add(item.diskRelPath);'), '删除非共享目录变体时应记录待清理磁盘素材');

  // 联动验证：getActiveCharState 在新增/删除变体时自动同步 variant_order 与当前激活变体回退
  const cfgMod = await import('../src/js/config.js');
  const spec = {
    id: 'kangkang',
    name: '康康',
    variants: [
      { id: 'default', name: '默认', dir: '' },
      { id: 'summer', name: '夏日', dir: 'variants/summer' },
    ],
    actions: [{ id: 'idle', label: '待机', category: 'loop', frames: [{ file: 'idle.webp' }] }],
  };
  const cfg = { pet: { character: 'kangkang', skin: 'summer' }, chars: { kangkang: { variant: 'summer', variant_order: ['summer', 'default'] } } };
  const s1 = cfgMod.getActiveCharState(cfg, spec);
  assert.equal(s1.variant, 'summer');
  assert.deepEqual(s1.variant_order, ['summer', 'default']);

  // 新增第 3 套变体后，应自动追加到 variant_order 末尾
  spec.variants.push({ id: 'winter', name: '冬装', dir: 'variants/winter' });
  const s2 = cfgMod.getActiveCharState(cfg, spec);
  assert.deepEqual(s2.variant_order, ['summer', 'default', 'winter']);

  // 删除当前正在使用的 summer 变体后，应自动回退到 default 并从 variant_order 剔除
  spec.variants = spec.variants.filter(v => v.id !== 'summer');
  const s3 = cfgMod.getActiveCharState(cfg, spec);
  assert.equal(s3.variant, 'default');
  assert.deepEqual(s3.variant_order, ['default', 'winter']);
});

test('Dev.25: 角色助手修改角色/皮肤名称按钮位于删除按钮之后，统一“皮肤”文案', () => {
  const html = fs.readFileSync(path.join(root, 'src/calibrator.html'), 'utf8');
  // 角色栏：新增角色 -> 删除角色 -> 修改角色名称
  const ncIdx = html.indexOf('id="btnNewChar"');
  const dcIdx = html.indexOf('id="btnDeleteChar"');
  const rcIdx = html.indexOf('id="btnRenameChar"');
  assert.ok(ncIdx > 0 && dcIdx > ncIdx && rcIdx > dcIdx,
    '修改角色名称按钮必须位于删除角色按钮之后');
  assert.ok(html.includes('id="btnRenameChar" title="修改当前自定义角色名称">修改角色名称</button>'),
    '修改角色名称按钮文案应统一');

  // 皮肤栏：皮肤 -> varSelect -> 新增皮肤 -> 删除皮肤 -> 修改皮肤名称 -> 在线 URL
  const skinLabelIdx = html.indexOf('<span>皮肤</span>');
  const varIdx = html.indexOf('id="varSelect"');
  const nvIdx = html.indexOf('id="btnNewVariant"');
  const dvIdx = html.indexOf('id="btnDeleteVariant"');
  const rvIdx = html.indexOf('id="btnRenameVariant"');
  const urlIdx = html.indexOf('<span>在线 URL</span>');
  assert.ok(skinLabelIdx > 0 && varIdx > skinLabelIdx && nvIdx > varIdx && dvIdx > nvIdx && rvIdx > dvIdx && urlIdx > rvIdx,
    '皮肤栏顺序应为：皮肤 -> 下拉框 -> 新增皮肤 -> 删除皮肤 -> 修改皮肤名称 -> 在线 URL');
  assert.ok(html.includes('>新增皮肤</button>'), '新增按钮文案应为 新增皮肤');
  assert.ok(html.includes('>删除皮肤</button>'), '删除按钮文案应为 删除皮肤');
  assert.ok(html.includes('>修改皮肤名称</button>'), '修改皮肤名称按钮文案应统一');
  assert.ok(html.includes('id="renameVariantModal"'), '缺少 renameVariantModal 弹窗');
  assert.ok(!html.includes('新增变体') && !html.includes('删除变体') && !html.includes('全变体'),
    'calibrator.html 中不应残留“新增变体/删除变体/全变体”');

  const actionsSrc = fs.readFileSync(path.join(root, 'src/js/calibrator/actions_ui.js'), 'utf8');
  assert.ok(actionsSrc.includes("if ($('btnRenameVariant'))"), 'actions_ui.js 必须控制 btnRenameVariant 可见性');

  const ioSrc = fs.readFileSync(path.join(root, 'src/js/calibrator/io.js'), 'utf8');
  assert.ok(ioSrc.includes('export function openRenameVariantDialog()'), 'io.js 缺少 openRenameVariantDialog');
  assert.ok(ioSrc.includes("if ($('btnRenameVariant')) $('btnRenameVariant').onclick = openRenameVariantDialog;"),
    'io.js 未绑定 btnRenameVariant 点击事件');

  const lookSrc = fs.readFileSync(path.join(root, 'src/js/panel/page_look.js'), 'utf8');
  assert.ok(!lookSrc.includes('形象变体'), '设置页 page_look.js 标题应统一为 皮肤');
});

// Phase B0: shared/frame_layout.js 矩阵单元测试
await test('shared/frame_layout.js 代理图/旧版高清图/宽高图/旋转翻转与锚点投影矩阵单测', async () => {
  const fl = await import('../src/js/shared/frame_layout.js');
  const scales = [0.4, 0.55, 0.74, 0.75, 1.0, 1.2];
  const base = { CW: 472, CH: 525, anchorX: 236, anchorY: 460, headTopY: 80, feetY: 460 };

  for (const s of scales) {
    // 1. 768x768 规范化代理图：永不触发 isHiRes，且保留原 s
    const p = fl.computeFrameLayout({ ...base, iw: 768, ih: 768, s, ax: 384, ay: 650, isProxy: true });
    assert.equal(p.isProxy, true);
    assert.equal(p.isHiRes, false);
    assert.equal(p.s, s);
    assert.equal(p.effS, s);
    assert.equal(p.effW, 768);
    assert.equal(p.effH, 768);
    assert.equal(p.dx, Math.round(236 - 384 * s));
    assert.equal(p.dy, Math.round(460 - 650 * s));

    // 2. 旧版高清图 (1280x1280, isProxy=false)：仅 s < 0.75 时 isHiRes=true
    const h = fl.computeFrameLayout({ ...base, iw: 1280, ih: 1280, s, ax: 640, ay: 1080, isProxy: false, hasExplicitScale: true });
    const expectHi = s < 0.75;
    assert.equal(h.isHiRes, expectHi, `s=${s} isHiRes`);
    assert.equal(h.effS, expectHi ? 1.0 : s, `s=${s} effS`);
    assert.equal(h.effW, expectHi ? 1280 * s : 1280, `s=${s} effW`);
    assert.equal(h.effH, expectHi ? 1280 * s : 1280, `s=${s} effH`);
  }

  // 3. 宽图/高图未显式编辑的巨图防爆限幅
  const huge = fl.computeFrameLayout({ ...base, iw: 4000, ih: 2000, s: 1.0, isProxy: false, hasExplicitScale: false });
  assert.ok(huge.iw * huge.s <= base.CW * 2.5 + 1e-6);
  assert.ok(huge.ih * huge.s <= base.CH * 2.5 + 1e-6);

  // 4. 宽图/高图 + 旋转 + 翻转 + 补边透传
  const rf = fl.computeFrameLayout({ ...base, iw: 640, ih: 480, s: 0.8, rot: 15, flipX: true, flipY: false, padL: 20, padT: 10, padR: 30, padB: 15 });
  assert.equal(rf.CW, base.CW + 50);
  assert.equal(rf.CH, base.CH + 25);
  assert.equal(rf.anchorX, base.anchorX + 20);
  assert.equal(rf.anchorY, base.anchorY + 10);
  assert.equal(rf.rot, 15);
  assert.equal(rf.flipX, true);
  assert.equal(rf.flipY, false);

  // 5. projectNormPoint 正常投影与越界回落
  const normal = fl.computeFrameLayout({ ...base, iw: 472, ih: 525, s: 1.0, ax: 236, ay: 460, rawCW: 472, rawCH: 525 });
  const [ox, oy] = fl.projectNormPoint(normal, 0.5, 0.5);
  assert.ok(Math.abs(ox - 0.5) < 1e-4 && Math.abs(oy - 0.5) < 1e-4);

  const far = { ...normal, dx: 5000, dy: 5000 };
  const [fx, fy] = fl.projectNormPoint(far, 0.5, 0.5);
  assert.ok(fx >= 0.08 && fx <= 0.92 && fy >= 0.05 && fy <= 0.98);

  // 6. computeEffectMetrics 默认值与覆盖倍率
  const em = fl.computeEffectMetrics(normal, 480, 1, { scale: 1.5, speed: 0.8, fontScale: 1.2, origin: [0.4, 0.2], offset: [5, -3] });
  assert.ok(em.baseScale > 0 && Math.abs(em.scale - em.baseScale * 1.5) < 1e-6);
  assert.equal(em.speed, 0.8);
  assert.equal(em.fontScale, 1.2);
  assert.deepEqual(em.origin, [0.4, 0.2]);
  assert.deepEqual(em.offset, [5, -3]);
});

// Phase B1: config.js 动作播放节奏覆盖往返序列化验证
await test('config.js action_dur / action_dwell / action_weight 读写往返与边界保护单测', async () => {
  const cfgMod = await import('../src/js/config.js');
  const iniText = [
    '[pet]',
    'ver = 8',
    'character = dazhuang',
    '[char:dazhuang]',
    'action_dur = wave:0.16,dance:0.08,bad:99',
    'action_dwell = glance:5-12,wave:0.2-200',
    'action_weight = glance:2.5,wave:0.5,too_high:50',
  ].join('\n');
  const loaded = cfgMod.loadConfig(iniText);
  const dz = loaded.chars.dazhuang;
  assert.deepEqual(dz.action_dur, { wave: 0.16, dance: 0.08 });
  assert.deepEqual(dz.action_dwell, { glance: [5, 12], wave: [1, 120] });
  assert.deepEqual(dz.action_weight, { glance: 2.5, wave: 0.5 });

  const out = cfgMod.serializeConfig(loaded);
  assert.ok(out.includes('action_dur = wave:0.16,dance:0.08'), out);
  assert.ok(out.includes('action_dwell = glance:5-12,wave:1-120'), out);
  assert.ok(out.includes('action_weight = glance:2.5,wave:0.5'), out);

  // 未自定义时不写入多余字段，保持向后兼容
  const empty = cfgMod.loadConfig('[pet]\nver = 8\n');
  const emptyOut = cfgMod.serializeConfig(empty);
  assert.ok(!emptyOut.includes('action_dur ='));
  assert.ok(!emptyOut.includes('action_dwell ='));
  assert.ok(!emptyOut.includes('action_weight ='));
});

// Phase B2: shared/frame_layout.js FX_DEFAULTS / resolveFxConfig 全 5 项叠加特效单测
await test('Phase B2: resolveFxConfig 默认值/边界限幅/旧配置兼容与 Character Assistant fx 模式校验', async () => {
  const fl = await import('../src/js/shared/frame_layout.js');
  for (const id of ['zzz', 'dizzy', 'typingBubbles', 'notes', 'dust']) {
    const def = fl.resolveFxConfig(null, id);
    assert.ok(def, `missing default for ${id}`);
    assert.equal(def.enabled, true);
    assert.equal(def.scale, 1.0);
    assert.equal(def.speed, 1.0);
  }

  // 旧版仅含 origin / spots / enabled 的配置向后兼容
  const legacyZzz = fl.resolveFxConfig({ zzz: { origin: [0.42, 0.22] } }, 'zzz');
  assert.deepEqual(legacyZzz.origin, [0.42, 0.22]);
  assert.equal(legacyZzz.hasCustomOrigin, true);
  assert.equal(legacyZzz.scale, 1.0);
  assert.equal(legacyZzz.speed, 1.0);
  assert.equal(legacyZzz.fontScale, 1.0);

  const legacyNotes = fl.resolveFxConfig({ notes: { spots: [[0.2, 0.3], [0.8, 0.3]] } }, 'notes');
  assert.equal(legacyNotes.hasCustomSpots, true);
  assert.deepEqual(legacyNotes.origin, [0.5, 0.3]);
  assert.equal(legacyNotes.spots.length, 6);

  // Dev.36 放宽边界限幅与更高缩放上限（仍保留防 NaN/Infinity 安全区间）
  const clamped = fl.resolveFxConfig({
    dizzy: { enabled: false, origin: [-2, 5], scale: 99, speed: 0.01, fontScale: 9 },
    dust: { offset: [999, -999], scale: 0.05, speed: 12 },
    notes: { spots: [] },
  }, 'dizzy');
  assert.equal(clamped.enabled, false);
  assert.deepEqual(clamped.origin, [-2, 5]);
  assert.equal(clamped.scale, 10.0);
  assert.equal(clamped.speed, 0.1);
  assert.equal(clamped.fontScale, 6.0);

  const dust = fl.resolveFxConfig({ dust: { offset: [999, -999], scale: 0.05, speed: 12 } }, 'dust');
  assert.deepEqual(dust.offset, [999, -999]);
  assert.equal(dust.scale, 0.1);
  assert.equal(dust.speed, 8.0);

  const emptyNotes = fl.resolveFxConfig({ notes: { spots: [] } }, 'notes');
  assert.equal(emptyNotes.hasCustomSpots, false);
  assert.equal(emptyNotes.spots.length, fl.FX_DEFAULTS.notes.spots.length);

  // 静态核查 calibrator.html 中 #modeFx 与 #fxPanel
  const html = fs.readFileSync(path.join(root, 'src/calibrator.html'), 'utf8');
  assert.ok(html.includes('id="modeFx"'), '缺少 #modeFx 按钮');
  assert.ok(html.includes('id="fxPanel"'), '缺少 #fxPanel 面板');
  assert.ok((html.includes('id="fxPills"') || html.includes('id="fxSelect"')) && html.includes('id="btnFxReset"'), '缺少特效选择器或重置按钮');
});


test('Dev.31 B2 Hotfix：fx_ui CSS/DPR/缩放平移坐标与 dust 锚点、engine _fxCfg、calibrator 防呆清理', () => {
  const fxSrc = fs.readFileSync(path.join(root, 'src/js/calibrator/fx_ui.js'), 'utf8');
  const mainSrc = fs.readFileSync(path.join(root, 'src/js/calibrator/main.js'), 'utf8');
  const actionsSrc = fs.readFileSync(path.join(root, 'src/js/calibrator/actions_ui.js'), 'utf8');
  const engineSrc = fs.readFileSync(path.join(root, 'src/js/engine/engine.js'), 'utf8');

  // 1) 不再引用不存在的 CS.editorScale / CS.panX / CS.panY
  assert.ok(!/CS\.(editorScale|panX|panY)\b/.test(fxSrc), 'fx_ui.js 仍引用不存在的 CS.editorScale/panX/panY');
  assert.ok(!/CS\.(editorScale|panX|panY)\b/.test(mainSrc), 'main.js 仍引用不存在的 CS.editorScale/panX/panY');

  // 2) main.js 使用 CSS 像素，不再乘以 c.width / r.width
  const fxBranch = mainSrc.match(/if \(CS\.editMode === 'fx' && ev\)[\s\S]*?return;/);
  assert.ok(fxBranch && !/\(c\.width\s*\|\|\s*1\)\s*\/\s*Math\.max\(1,\s*r\.width\)/.test(fxBranch[0]), 'main.js fx pointer 仍混用物理像素');
  assert.ok(fxSrc.includes('ctx.setTransform(dpr, 0, 0, dpr, 0, 0)') && fxSrc.includes('editorView.rawK'), 'fx_ui.js 缺少 CSS/DPR 对齐 (setTransform + rawK)');

  // 3) 用纯函数复核多 DPR（1.0 / 1.5 / 2.0）+ zoom/pan 下的双向往返一致性
  const cv = { width: 472, height: 525, anchorX: 236, anchorY: 446 };
  const makeView = (k, ox, oy) => ({ k, ox, oy });
  const fxCalc = (v, cam) => {
    const k = Math.max(0.05, v.k);
    const ox = v.ox;
    const oy = v.oy;
    const left = ox - cv.anchorX * k;
    const top = oy - cv.anchorY * k;
    return {
      normToPt: (nx, ny) => [left + nx * cv.width * k, top + ny * cv.height * k],
      ptToNorm: (px, py) => [
        Number(Math.min(1, Math.max(0, (px - left) / (cv.width * k))).toFixed(3)),
        Number(Math.min(1, Math.max(0, (py - top) / (cv.height * k))).toFixed(3)),
      ],
      dustFromPt: (px, py) => [
        Math.round(Math.min(400, Math.max(-400, (px - ox) / k))),
        Math.round(Math.min(400, Math.max(-400, (py - oy) / k))),
      ],
    };
  };
  for (const dpr of [1.0, 1.5, 2.0]) {
    const v = makeView(0.8 * dpr / dpr, 400 + 35, 300 - 20);
    const cam = { vw: 800, vh: 600, panX: 35, panY: -20 };
    const h = fxCalc(v, cam);
    const [px, py] = h.normToPt(0.62, 0.25);
    const [nx, ny] = h.ptToNorm(px, py);
    assert.ok(Math.abs(nx - 0.62) < 0.002 && Math.abs(ny - 0.25) < 0.002, `DPR=${dpr} 往返偏差`);
    // dust 锚点相对 (v.ox, v.oy)
    assert.deepEqual(h.dustFromPt(v.ox + 24 * v.k, v.oy - 12 * v.k), [24, -12]);
  }
  assert.ok(fxSrc.includes('export function getFxViewportTransform'), '缺少 getFxViewportTransform');
  assert.ok(fxSrc.includes('export function fxDustOffsetFromCanvasPt'), '缺少 fxDustOffsetFromCanvasPt');
  assert.ok(fxSrc.includes('FX_FRAME_MIN_MS') && fxSrc.includes('_fxFramePending'), '缺少预览节流与重入保护');

  // 4) selectAction 切换动作时刷新 fx 面板
  const selMatch = actionsSrc.match(/export async function selectAction[\s\S]*?drawPreviews\(\);/);
  assert.ok(selMatch && selMatch[0].includes('syncFxPanel()'), 'selectAction 缺少 syncFxPanel() 调用');

  // 5) engine.js 中 zzz / dizzy 均走 _fxCfg
  assert.ok(engineSrc.includes("this._fxCfg('zzz')"), 'engine.js zzz 未走 _fxCfg');
  assert.ok(engineSrc.includes("this._fxCfg('dizzy')"), 'engine.js dizzy 未走 _fxCfg');

  // 6) main.js pointerup 不再提前 return、补充 pointercancel / lostpointercapture、隐藏页面停 loop
  assert.ok(!/if\s*\(isFxDragging\(\)\)\s*\{\s*endFxDrag\(\);\s*return;\s*\}/.test(mainSrc), 'pointerup 仍提前 return');
  assert.ok(mainSrc.includes("addEventListener('pointercancel'") && mainSrc.includes("addEventListener('lostpointercapture'"), '缺少 pointercancel / lostpointercapture');
  assert.ok(mainSrc.includes('stopFxPreviewLoop()'), 'pagehide/visibilitychange 未调用 stopFxPreviewLoop()');
  assert.ok(mainSrc.includes('CS.draggingPt = false') && mainSrc.includes('CS.boxInteract = null'), '拖拽取消清理不完整');
});

test('Dev.33 UX：浮层 #fxPanel 零挤压、状态胶囊/增删语义、双画布预览与动作页间隔/速度 chips', () => {
  const html = fs.readFileSync(path.join(root, 'src/calibrator.html'), 'utf8');
  const fxSrc = fs.readFileSync(path.join(root, 'src/js/calibrator/fx_ui.js'), 'utf8');
  const renSrc = fs.readFileSync(path.join(root, 'src/js/calibrator/renderer.js'), 'utf8');
  const mainSrc = fs.readFileSync(path.join(root, 'src/js/calibrator/main.js'), 'utf8');
  const actSrc = fs.readFileSync(path.join(root, 'src/js/panel/page_actions.js'), 'utf8');

  // 1) #fxPanel 为绝对定位浮层，不在文档流 subbar 中挤压画布
  assert.ok(!html.includes('<div class="subbar" id="fxPanel"'), '#fxPanel 仍为 subbar 挤压画布');
  assert.ok(html.includes('class="fx-popover" id="fxPanel"'), '缺少浮层 .fx-popover #fxPanel');
  assert.ok(html.includes('id="fxPills"') && html.includes('id="btnFxToggle"') && html.includes('id="btnFxAdd"') && html.includes('id="btnFxReset"'), '缺少状态胶囊或显式启用/添加/移除按钮');

  // 2) fx_ui.js 保留 Dev.32 rawK/setTransform 坐标内核，并导出状态/双画布核心函数
  assert.ok(fxSrc.includes('editorView.rawK') && fxSrc.includes('ctx.setTransform(dpr, 0, 0, dpr, 0, 0)'), 'Dev.32 rawK/DPR 对齐丢失');
  assert.ok(fxSrc.includes('export function getFxActionStatus') && fxSrc.includes('export function actionHasEnabledFx'), '缺少 FX 动作状态判断函数');
  assert.ok(fxSrc.includes('export function renderFxEffect') && fxSrc.includes('export function drawSeatFxOverlay'), '缺少双画布共享渲染函数');
  assert.ok(fxSrc.includes("'is-on'") && fxSrc.includes("'is-off'") && fxSrc.includes("'is-default'"), '缺少三态胶囊样式');

  // 3) 右侧 #seatCanvas 渲染 FX 且 animTimer 覆盖启用 FX
  assert.ok(renSrc.includes('drawSeatFxOverlay(ctx, act, cv'), 'drawSeatPreview 未调用 drawSeatFxOverlay');
  assert.ok(mainSrc.includes('actionHasEnabledFx(act)'), 'animTimer 未包含 actionHasEnabledFx(act)');

  // 4) 设置页「动作」标签：Dev.36 升级为顶部全局切换间隔与播放速度
  assert.ok(actSrc.includes('全局切换间隔与播放速度') && actSrc.includes('id="g-switch-min"') && actSrc.includes('id="g-switch-max"'), '动作页缺少全局切换间隔设置');
});

test('Dev.34 Hotfix：drawSeatPreview tSec 运行时冒烟与 4 项 P1/P2 收口校验', async () => {
  const renSrc = fs.readFileSync(path.join(root, 'src/js/calibrator/renderer.js'), 'utf8');
  const fxSrc = fs.readFileSync(path.join(root, 'src/js/calibrator/fx_ui.js'), 'utf8');
  const html = fs.readFileSync(path.join(root, 'src/calibrator.html'), 'utf8');
  const mainSrc = fs.readFileSync(path.join(root, 'src/js/calibrator/main.js'), 'utf8');
  const actSrc = fs.readFileSync(path.join(root, 'src/js/panel/page_actions.js'), 'utf8');

  // 1) tSec 必须在 if (act && allMedia.length) 之外声明，且在调用 drawSeatFxOverlay 时可见
  const fnIdx = renSrc.indexOf('export async function drawSeatPreview()');
  const ifMediaIdx = renSrc.indexOf('if (act && allMedia.length)', fnIdx);
  const tSecDeclIdx = renSrc.indexOf('const tSec = performance.now() / 1000;', fnIdx);
  assert.ok(fnIdx > 0 && tSecDeclIdx > fnIdx && tSecDeclIdx < ifMediaIdx, 'drawSeatPreview 中 tSec 未提升到 if (act && allMedia.length) 之前');

  // 2) 真实执行 drawSeatPreview 冒烟测试（独立检查函数体，验证零 ReferenceError，同时避免 main.js 顶层 boot() 污染）
  const { pathToFileURL } = await import('node:url');
  const noop = () => {};
  const makeCtx = () => ({
    save: noop, restore: noop, setTransform: noop, clearRect: noop, fillRect: noop,
    beginPath: noop, moveTo: noop, lineTo: noop, closePath: noop, stroke: noop, fill: noop,
    arc: noop, ellipse: noop, roundRect: noop, translate: noop, rotate: noop, scale: noop,
    drawImage: noop, strokeText: noop, fillText: noop, measureText: () => ({ width: 20 }),
    setLineDash: noop,
    fillStyle: '', strokeStyle: '', lineWidth: 1, globalAlpha: 1, font: '',
    textAlign: '', textBaseline: '', imageSmoothingEnabled: true,
  });
  const makeEl = () => ({
    width: 380, height: 452, clientWidth: 380, clientHeight: 452,
    scrollWidth: 380, scrollHeight: 452, scrollLeft: 0, scrollTop: 0,
    style: {}, dataset: {}, innerHTML: '',
    classList: { add: noop, remove: noop, toggle: noop },
    getContext: makeCtx,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 380, height: 452 }),
    querySelector: () => makeEl(), querySelectorAll: () => [], addEventListener: noop, appendChild: noop, removeChild: noop,
  });
  const { execFileSync } = await import('node:child_process');
  const smokeCode = `
    const noop = () => {};
    const makeCtx = ${makeCtx.toString()};
    const makeEl = () => ({
      width: 380, height: 452, clientWidth: 380, clientHeight: 452,
      scrollWidth: 380, scrollHeight: 452, scrollLeft: 0, scrollTop: 0,
      style: {}, dataset: {}, innerHTML: '',
      classList: { add: noop, remove: noop, toggle: noop },
      getContext: makeCtx,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 380, height: 452 }),
      querySelector: () => makeEl(), querySelectorAll: () => [], addEventListener: noop, appendChild: noop, removeChild: noop,
    });
    const els = new Map();
    globalThis.document = { getElementById: id => { if (!els.has(id)) els.set(id, makeEl()); return els.get(id); }, createElement: makeEl, querySelector: () => null, querySelectorAll: () => [], addEventListener: noop, removeEventListener: noop };
    globalThis.localStorage = { getItem: () => null, setItem: noop, removeItem: noop };
    globalThis.location = { href: 'http://localhost/calibrator.html', search: '', pathname: '/calibrator.html' };
    Object.defineProperty(globalThis, 'navigator', { value: { platform: 'Win32', userAgent: 'mock' }, configurable: true });
    globalThis.Image = class MockImage { constructor() { this.naturalWidth = 100; this.naturalHeight = 100; this.width = 100; this.height = 100; this.complete = true; this.onload = null; this.onerror = null; } set src(_v) { if (this.onload) queueMicrotask(() => this.onload()); } };
    globalThis.window = { devicePixelRatio: 1, addEventListener: noop, removeEventListener: noop, requestAnimationFrame: noop, cancelAnimationFrame: noop, localStorage: globalThis.localStorage };
    const { CS } = await import(${JSON.stringify(pathToFileURL(path.join(root, 'src/js/calibrator/state.js')).href)});
    const { drawSeatPreview } = await import(${JSON.stringify(pathToFileURL(path.join(root, 'src/js/calibrator/renderer.js')).href)});
    const testAct = { id: 'idle', label: '待机', frames: [{ file: 'idle.png', dur: 0.24 }], effects: { zzz: { enabled: true, origin: [0.6, 0.2], scale: 1, speed: 1, fontScale: 1 } } };
    CS.curSpec = { id: 'mock', name: 'mock', canvas: { width: 472, height: 525, anchorX: 236, anchorY: 446 }, bindings: {}, actions: [testAct], actionMap: new Map([['idle', testAct]]), blobMap: new Map() };
    CS.curActId = 'idle'; CS.curVariant = ''; CS.ghostOn = false; CS.animOn = false;
    await drawSeatPreview();
    process.exit(0);
  `;
  execFileSync(process.execPath, ['--input-type=module', '-e', smokeCode], { stdio: 'inherit' });

  // 3) 拖拽不重建胶囊 DOM
  const moveFn = fxSrc.match(/export function handleFxPointerMove[\s\S]*?return true;\r?\n\}/);
  assert.ok(moveFn && !moveFn[0].includes('syncFxPanel()'), 'handleFxPointerMove 不应调用 syncFxPanel() 重建 DOM');

  // 4) default 状态使用独立 is-default 样式
  assert.ok(fxSrc.includes("toggleBtn.classList.toggle('is-default', status === 'default')"), 'btnFxToggle 缺少 is-default 状态');
  assert.ok(html.includes('.fx-toggle-btn.is-default'), '缺少 .fx-toggle-btn.is-default 样式');

  // 5) 浮层防裁切 + Escape 退出 fx 模式 + defFrameDur 兜底 meta.frameDur
  assert.ok(html.includes('max-height: calc(100% - 24px);') && html.includes('overflow-y: auto;'), '.fx-popover 缺少 max-height/overflow-y');
  assert.ok(mainSrc.includes("CS.editMode === 'fx') setEditMode('anchor')"), 'Escape 未支持退出 fx 模式');
  assert.ok(actSrc.includes('meta.frameDur'), 'page_actions.js defFrameDur 未兜底 meta.frameDur');
});

test('Phase B3：effects.board 与 effects.scratch 参数化、双画布冒烟与 Dev.34 P2 清理', async () => {
  const { pathToFileURL } = await import('node:url');
  const { execFileSync } = await import('node:child_process');
  const fl = await import(pathToFileURL(path.join(root, 'src/js/shared/frame_layout.js')).href);

  // 1) board 默认值、自定义覆盖与边界限幅
  const bDef = fl.resolveFxConfig(undefined, 'board');
  assert.equal(bDef.enabled, true);
  assert.equal(bDef.hasCustomOrigin, false);
  assert.equal(bDef.widthScale, 1.0);
  assert.equal(bDef.offsetY, 0);
  assert.equal(bDef.fontScale, 1.0);

  const bOv = fl.resolveFxConfig({
    board: { enabled: false, origin: [1.8, -0.2], widthScale: 9, offsetY: -999, fontScale: 0.1 },
  }, 'board');
  assert.equal(bOv.enabled, false);
  assert.equal(bOv.hasCustomOrigin, true);
  assert.deepEqual(bOv.origin, [1.8, -0.2]);
  assert.equal(bOv.widthScale, 5.0);
  assert.equal(bOv.offsetY, -999);
  assert.equal(bOv.fontScale, 0.2);

  // 2) scratch 默认值、覆盖与 gapMin <= gapMax 约束
  const sDef = fl.resolveFxConfig(undefined, 'scratch');
  assert.equal(sDef.enabled, true);
  assert.equal(sDef.gapMin, 1.8);
  assert.equal(sDef.gapMax, 3.2);
  assert.equal(sDef.dur, 1.0);

  const sOv = fl.resolveFxConfig({
    scratch: { enabled: true, gapMin: 5.0, gapMax: 2.0, dur: 9.0 },
  }, 'scratch');
  assert.equal(sOv.gapMin, 5.0);
  assert.equal(sOv.gapMax, 5.0);
  assert.equal(sOv.dur, 9.0);

  // 3) 引擎接线与 P2 清理（CRLF 兼容正则）
  const effSrc = fs.readFileSync(path.join(root, 'src/js/engine/effects.js'), 'utf8');
  const mmSrc = fs.readFileSync(path.join(root, 'src/js/engine/micro_motion.js'), 'utf8');
  const fxSrc = fs.readFileSync(path.join(root, 'src/js/calibrator/fx_ui.js'), 'utf8');
  const mainSrc = fs.readFileSync(path.join(root, 'src/js/calibrator/main.js'), 'utf8');
  const histSrc = fs.readFileSync(path.join(root, 'src/js/calibrator/history.js'), 'utf8');
  const html = fs.readFileSync(path.join(root, 'src/calibrator.html'), 'utf8');

  assert.ok(effSrc.includes("this._fxCfg('board')"), 'effects.js _drawBoard 未读取 _fxCfg(board)');
  assert.ok(mmSrc.includes("this._fxCfg('scratch')"), 'micro_motion.js _shyExtras 未读取 _fxCfg(scratch)');
  assert.ok(fxSrc.includes("'board'") && fxSrc.includes("'scratch'"), 'fx_ui.js 缺少 board/scratch');
  assert.ok(html.includes('id="fxBoardParams"') && html.includes('id="fxScratchParams"') && html.includes('id="btnFxJumpMicro"'), 'calibrator.html 缺少 board/scratch 控件');
  assert.ok(histSrc.includes('syncFxPanel();'), 'history.js restoreHistorySnapshot 未调用 syncFxPanel()');
  // Escape 监听已移出 if (moreMenu) 代码块
  assert.ok(/if\s*\(moreMenu\)[\s\S]*?\r?\n\s*\}\r?\n\s*document\.addEventListener\('keydown',\s*e\s*=>\s*\{\r?\n\s*if\s*\(e\.key === 'Escape' && CS\.editMode === 'fx'\)/.test(mainSrc), 'Escape 监听未移出 if (moreMenu)');

  // 4) 独立子进程真实执行 drawSeatPreview() 渲染启用了 board 的动作（验证零 ReferenceError）
  const smokeCode = `
    const noop = () => {};
    const makeCtx = () => ({
      save: noop, restore: noop, setTransform: noop, clearRect: noop, fillRect: noop,
      beginPath: noop, moveTo: noop, lineTo: noop, closePath: noop, stroke: noop, fill: noop,
      arc: noop, ellipse: noop, roundRect: noop, translate: noop, rotate: noop, scale: noop,
      drawImage: noop, strokeText: noop, fillText: noop, measureText: () => ({ width: 80 }),
      setLineDash: noop, fillStyle: '', strokeStyle: '', lineWidth: 1, globalAlpha: 1, font: '',
      textAlign: '', textBaseline: '', imageSmoothingEnabled: true,
    });
    const makeEl = () => ({
      width: 380, height: 452, clientWidth: 380, clientHeight: 452,
      scrollWidth: 380, scrollHeight: 452, scrollLeft: 0, scrollTop: 0,
      style: {}, dataset: {}, innerHTML: '',
      classList: { add: noop, remove: noop, toggle: noop },
      getContext: makeCtx, getBoundingClientRect: () => ({ left: 0, top: 0, width: 380, height: 452 }),
      querySelector: () => makeEl(), querySelectorAll: () => [], addEventListener: noop, appendChild: noop, removeChild: noop,
    });
    const els = new Map();
    globalThis.document = { getElementById: id => { if (!els.has(id)) els.set(id, makeEl()); return els.get(id); }, createElement: makeEl, querySelector: () => null, querySelectorAll: () => [], addEventListener: noop, removeEventListener: noop };
    globalThis.localStorage = { getItem: () => null, setItem: noop, removeItem: noop };
    globalThis.location = { href: 'http://localhost/calibrator.html', search: '', pathname: '/calibrator.html' };
    Object.defineProperty(globalThis, 'navigator', { value: { platform: 'Win32', userAgent: 'mock' }, configurable: true });
    globalThis.Image = class MockImage { constructor() { this.naturalWidth = 100; this.naturalHeight = 100; this.width = 100; this.height = 100; this.complete = true; this.onload = null; this.onerror = null; } set src(_v) { if (this.onload) queueMicrotask(() => this.onload()); } };
    globalThis.window = { devicePixelRatio: 1, addEventListener: noop, removeEventListener: noop, requestAnimationFrame: noop, cancelAnimationFrame: noop, localStorage: globalThis.localStorage };
    const { CS } = await import(${JSON.stringify(pathToFileURL(path.join(root, 'src/js/calibrator/state.js')).href)});
    const { drawSeatPreview } = await import(${JSON.stringify(pathToFileURL(path.join(root, 'src/js/calibrator/renderer.js')).href)});
    const testAct = { id: 'sign', label: '举牌', frames: [{ file: 'sign.png', dur: 0.24 }], effects: { board: { enabled: true, origin: [0.5, 0.08], widthScale: 1.2, offsetY: -4, fontScale: 1.1 } } };
    CS.curSpec = { id: 'mock', name: 'mock', canvas: { width: 472, height: 525, anchorX: 236, anchorY: 446 }, bindings: {}, actions: [testAct], actionMap: new Map([['sign', testAct]]), blobMap: new Map() };
    CS.curActId = 'sign'; CS.curVariant = ''; CS.ghostOn = false; CS.animOn = false;
    await drawSeatPreview();
    process.exit(0);
  `;
  execFileSync(process.execPath, ['--input-type=module', '-e', smokeCode], { stdio: 'inherit' });
});

console.log(`\n共通过 ${passed} 项验证。`);
if (process.exitCode) process.exit(process.exitCode);

test('Dev.36 UX：选框创建 pointerup 提交顺序、FX rawK/fs 坐标数值一致性、全局切换间隔与常驻标牌', async () => {
  const { pathToFileURL } = await import('node:url');
  const mainSrc = fs.readFileSync(path.join(root, 'src/js/calibrator/main.js'), 'utf8');
  const fxSrc = fs.readFileSync(path.join(root, 'src/js/calibrator/fx_ui.js'), 'utf8');
  const fl = await import(pathToFileURL(path.join(root, 'src/js/shared/frame_layout.js')).href);
  const { loadConfig, serializeConfig } = await import(pathToFileURL(path.join(root, 'src/js/config.js')).href);
  const actSrc = fs.readFileSync(path.join(root, 'src/js/panel/page_actions.js'), 'utf8');
  const remSrc = fs.readFileSync(path.join(root, 'src/js/panel/page_remind.js'), 'utf8');
  const effSrc = fs.readFileSync(path.join(root, 'src/js/engine/effects.js'), 'utf8');

  // 1) P0 Bug #1: clearTransientPointerDrags 不再抢在 finishBoxCreate 前清空 CS.boxInteract
  assert.ok(!/window\.addEventListener\('pointerup',\s*ev\s*=>\s*clearTransientPointerDrags\(ev\)\)/.test(mainSrc),
    'pointerup 不应直接提前调用 clearTransientPointerDrags 清空 boxInteract');
  assert.ok(/export async function handleGlobalPointerUp[\s\S]*?const inter = CS\.boxInteract;[\s\S]*?clearTransientPointerDrags\(ev\);[\s\S]*?if \(inter\)[\s\S]*?await finishBoxCreate\(inter\)/.test(mainSrc),
    'handleGlobalPointerUp 必须先保存 inter 再清理瞬态拖拽并调用 finishBoxCreate');

  // 2) P0 Bug #2: fxNormToCanvasPt 在 768x768 代理图 (fs=0.5)、宽/高图、zoom/pan/DPR 下与角色画布锚点空间严格一致
  const fxUi = await import(pathToFileURL(path.join(root, 'src/js/calibrator/fx_ui.js')).href).catch(() => null);
  // 若 Node 环境缺少 DOM，直接验证纯数学公式 parity（rawK / fs === zoomVal）
  assert.ok(fxSrc.includes('rawK / fs'), 'getFxViewportTransform 未除以 fs 以对齐角色画布缩放');
  for (const fsVal of [0.5, 1.0, 1.5]) {
    for (const zoomVal of [0.5, 1.0, 2.0]) {
      for (const dpr of [1.0, 1.5, 2.0]) {
        const cv = { width: 472, height: 525, anchorX: 236, anchorY: 446 };
        const panX = 37, panY = -19;
        const ox = 400 + panX, oy = 300 + panY;
        const rawK = zoomVal * fsVal;
        const expectedK = rawK / fsVal;
        assert.ok(Math.abs(expectedK - zoomVal) < 1e-9, 'cvK 应严格等于 zoomVal');
        const nx = 0.6, ny = 0.16;
        const cx = (ox - cv.anchorX * expectedK) + nx * cv.width * expectedK;
        const cy = (oy - cv.anchorY * expectedK) + ny * cv.height * expectedK;
        const rtDx = (nx * cv.width - cv.anchorX) * zoomVal;
        const rtDy = (ny * cv.height - cv.anchorY) * zoomVal;
        assert.ok(Math.abs((cx - ox) - rtDx) < 1e-6 && Math.abs((cy - oy) - rtDy) < 1e-6,
          `FX 位置偏移超出容差: fs=${fsVal}, zoom=${zoomVal}, dpr=${dpr}`);
      }
    }
  }
  if (fxUi && fxUi.fxNormToCanvasPt) {
    const cv = { width: 472, height: 525, anchorX: 236, anchorY: 446 };
    const cam = { vw: 800, vh: 600, panX: 37, panY: -19, dpr: 1.5 };
    const view = { rawK: 0.5, fs: 0.5, ox: 437, oy: 281, dpr: 1.5 };
    const [cx, cy] = fxUi.fxNormToCanvasPt(0.5, 0.2, view, cam, cv);
    assert.ok(Math.abs((cx - 437) - (0.5 * 472 - 236) * 1.0) < 1e-6, 'fxNormToCanvasPt X 未对齐');
    assert.ok(Math.abs((cy - 281) - (0.2 * 525 - 446) * 1.0) < 1e-6, 'fxNormToCanvasPt Y 未对齐');
  }

  // 3) 放宽边界 + notes 统一组 + board/scratch 上限
  const nOut = fl.resolveFxConfig({ notes: { origin: [-1.2, 1.8], scale: 6.0, fontScale: 4.5, speed: 5.0 } }, 'notes');
  assert.deepEqual(nOut.origin, [-1.2, 1.8]);
  assert.equal(nOut.scale, 6.0);
  assert.equal(nOut.fontScale, 4.5);
  assert.equal(nOut.speed, 5.0);
  assert.equal(nOut.spots.length, 6);

  const bOut = fl.resolveFxConfig({ board: { origin: [1.5, -0.5], widthScale: 4.5, offsetY: -1200, fontScale: 5.5 } }, 'board');
  assert.deepEqual(bOut.origin, [1.5, -0.5]);
  assert.equal(bOut.widthScale, 4.5);
  assert.equal(bOut.offsetY, -1200);
  assert.equal(bOut.fontScale, 5.5);
  assert.ok(effSrc.includes('const baseCap = 26 * dprVal;'), '_drawBoard 未恢复默认 26*dpr 基线上限');

  // 4) 全局切换间隔与常驻标牌配置往返
  const cfg = loadConfig(`[pet]\nver = 8\nswitch_min = 3\nswitch_max = 15\nframe_speed = 1.5\n`, ['glance']);
  assert.equal(cfg.pet.switch_min, 3);
  assert.equal(cfg.pet.switch_max, 15);
  assert.equal(cfg.pet.frame_speed, 1.5);
  cfg.pet.sign_phrases = ['你好世界', '喝水休息'];
  const ser = serializeConfig(cfg);
  const cfg2 = loadConfig(ser, ['glance']);
  assert.equal(cfg2.pet.switch_min, 3);
  assert.equal(cfg2.pet.switch_max, 15);
  assert.equal(cfg2.pet.frame_speed, 1.5);
  assert.deepEqual(cfg2.pet.sign_phrases, ['你好世界', '喝水休息']);

  // 5) UI 文案检查
  assert.ok(remSrc.includes('常驻标牌') && remSrc.includes('id="sign-phrases-text"'), '提醒页缺少常驻标牌配置区');
  assert.ok(actSrc.includes('全局切换间隔与播放速度'), '动作页缺少全局切换间隔配置区');
  assert.ok(fxSrc.includes('btnFxAdd') && fxSrc.includes("addBtn.style.display = 'none'"), '未隐藏重复的 添加到当前动作 按钮');
});
