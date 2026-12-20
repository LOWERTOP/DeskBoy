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
  if (typeof globalThis.window === 'undefined') globalThis.window = { addEventListener() {}, location: { search: '' } };
  const charMod = await import('../src/js/character.js');
  assert.equal(charMod.BUILTIN_DAZHUANG.version, '3.0.0-0-Dev.01');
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

// 10. Pre-release CI 规则校验
await test('CI 预发布工作流自动识别 pre-release 标签（无硬编码 --prerelease=false）', () => {
  const winYml = fs.readFileSync(path.join(root, '.github/workflows/build-windows.yml'), 'utf8');
  assert.ok(!winYml.includes('--prerelease=false'), 'build-windows.yml 仍包含硬编码 --prerelease=false');
  assert.ok(winYml.includes('PRERELEASE="true"'), 'build-windows.yml 缺少 pre-release 自动判定');
});

console.log(`\n共通过 ${passed} 项验证。`);
if (process.exitCode) process.exit(process.exitCode);
