// 回归测试：sock_prepare 90 秒空闲回收 + overlay_bake spinPad 生效 + overlay/motionJob 显式释放 + frame_cache 边界修复
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function readText(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
}

// 1. Rust sock 生命周期状态机仿真（对应 lib.rs 中 SOCK_IDLE_DESTROY_SECS / should_destroy_idle_sock / schedule_sock_destroy）
class MockSockLifecycle {
  constructor() {
    this.now = 0;
    this.sockHideGen = 0;
    this.sockGen = 0;
    this.windowExists = false;
    this.visible = false;
    this.sockReady = false;
    this.sockHwnd = 0;
    this.pendingSock = null;
    this.pendingPreload = null;
    this.owner = null;
    this.timers = [];
    this.destroyCount = 0;
  }

  shouldDestroyIdleSock(currentGen, scheduledGen, isVisible) {
    return currentGen === scheduledGen && !isVisible;
  }

  scheduleDestroy() {
    this.sockHideGen += 1;
    const hideGen = this.sockHideGen;
    this.timers.push({ fireAt: this.now + 15, hideGen, fired: false });
    return hideGen;
  }

  destroyWindow() {
    this.sockReady = false;
    this.sockHwnd = 0;
    this.pendingSock = null;
    this.pendingPreload = null;
    this.owner = null;
    if (this.windowExists) {
      this.windowExists = false;
      this.visible = false;
      this.destroyCount += 1;
    }
  }

  sockPrepare() {
    this.sockHideGen += 1;
    if (!this.windowExists) {
      this.windowExists = true;
      this.visible = false;
      this.sockReady = false;
    }
    this.pendingPreload = { skin: 'base' };
    this.scheduleDestroy();
  }

  sockStart(owner = 'pet') {
    this.sockGen += 1;
    this.sockHideGen += 1;
    this.owner = { owner, gen: this.sockGen };
    this.pendingPreload = null;
    this.pendingSock = { gen: this.sockGen };
    if (!this.windowExists) {
      this.windowExists = true;
      this.sockReady = false;
    }
    this.visible = true;
    this.sockHwnd = 1001;
    return this.sockGen;
  }

  sockHide(owner = 'sock', gen = null, immediate = false) {
    if (immediate) {
      if (this.owner && owner !== 'sock' && owner !== this.owner.owner) return;
      this.owner = null;
      this.sockHideGen += 1;
      this.destroyWindow();
      return;
    }
    if (this.owner) {
      if (gen !== null && gen !== this.owner.gen) return;
      if (owner !== 'sock' && owner !== this.owner.owner) return;
      this.owner = null;
    }
    this.pendingSock = null;
    if (this.windowExists) {
      this.visible = false;
      this.sockHwnd = 0;
      this.scheduleDestroy();
    }
  }

  advanceTo(t) {
    this.now = t;
    for (const timer of this.timers) {
      if (timer.fired || timer.fireAt > this.now) continue;
      timer.fired = true;
      if (this.windowExists && this.shouldDestroyIdleSock(this.sockHideGen, timer.hideGen, this.visible)) {
        this.destroyWindow();
      }
    }
  }
}

// 场景 A：刚预热即切走动作，未触发 sock_start -> 15 秒后自动销毁并清空状态
{
  const sim = new MockSockLifecycle();
  sim.sockPrepare();
  assert.equal(sim.windowExists, true);
  assert.equal(sim.visible, false);
  sim.advanceTo(14);
  assert.equal(sim.windowExists, true);
  sim.advanceTo(15);
  assert.equal(sim.windowExists, false);
  assert.equal(sim.pendingPreload, null);
  assert.equal(sim.sockHwnd, 0);
  assert.equal(sim.destroyCount, 1);
}

// 场景 B：热缓存期第 8 秒重新预热，第 15 秒不误毁，延后到第 23 秒销毁
{
  const sim = new MockSockLifecycle();
  sim.sockPrepare();
  sim.advanceTo(8);
  sim.sockPrepare();
  sim.advanceTo(15);
  assert.equal(sim.windowExists, true);
  assert.equal(sim.destroyCount, 0);
  sim.advanceTo(23);
  assert.equal(sim.windowExists, false);
  assert.equal(sim.destroyCount, 1);
}

// 场景 C：连续投掷跨过 15 秒边界，不会误关复用期内的窗口
{
  const sim = new MockSockLifecycle();
  sim.sockPrepare();
  const g1 = sim.sockStart('pet');
  sim.advanceTo(2);
  sim.sockHide('sock', g1);
  sim.advanceTo(12);
  sim.sockPrepare();
  const g2 = sim.sockStart('pet');
  sim.advanceTo(18);
  assert.equal(sim.windowExists, true);
  assert.equal(sim.visible, true);
  assert.equal(sim.destroyCount, 0);
  sim.sockHide('sock', g2);
  sim.advanceTo(32);
  assert.equal(sim.windowExists, true);
  sim.advanceTo(33);
  assert.equal(sim.windowExists, false);
  assert.equal(sim.destroyCount, 1);
}

// 场景 D：飞行中另一实例提前预热 + 旧代次 hide 迟到，不会误关飞行中窗口
{
  const sim = new MockSockLifecycle();
  const g1 = sim.sockStart('pet');
  sim.advanceTo(1);
  sim.sockPrepare();
  const g2 = sim.sockStart('pet_2');
  sim.sockHide('pet', g1); // 旧代次应被忽略
  assert.equal(sim.visible, true);
  sim.advanceTo(18); // 即使超过 15s，飞行中（visible=true）也不销毁
  assert.equal(sim.windowExists, true);
  assert.equal(sim.destroyCount, 0);
  sim.sockHide('sock', g2);
  sim.advanceTo(33);
  assert.equal(sim.windowExists, false);
  assert.equal(sim.destroyCount, 1);
}

// 场景 E：切换到无投掷动作角色 -> immediate 立即销毁，但不抢其他实例正在飞的 sock
{
  const sim = new MockSockLifecycle();
  sim.sockStart('pet_2');
  sim.sockHide('pet', null, true);
  assert.equal(sim.windowExists, true, 'non-owner immediate hide must not destroy active throw');
  sim.sockHide('pet_2', null, true);
  assert.equal(sim.windowExists, false, 'owner immediate hide should destroy immediately');
  assert.equal(sim.destroyCount, 1);
}

// 2. 静态守卫：验证 lib.rs 抽离共用 helper 并在 sock_prepare / sock_hide 中调用
{
  const rs = readText('src-tauri/src/lib.rs');
  assert.match(rs, /const SOCK_IDLE_DESTROY_SECS:\s*u64\s*=\s*15;/);
  assert.match(rs, /fn should_destroy_idle_sock\(current_gen:\s*u64,\s*scheduled_gen:\s*u64,\s*is_visible:\s*bool\)\s*->\s*bool/);
  assert.match(rs, /fn schedule_sock_destroy\(app:\s*&AppHandle,\s*state:\s*&AppState\)\s*->\s*u64/);

  const prepMatch = rs.match(/async fn sock_prepare[\s\S]*?\n\}/);
  assert.ok(prepMatch, 'sock_prepare should exist');
  assert.match(prepMatch[0], /schedule_sock_destroy\(&app,\s*&state\);/);

  const hideMatch = rs.match(/async fn sock_hide[\s\S]*?\n\}/);
  assert.ok(hideMatch, 'sock_hide should exist');
  assert.match(hideMatch[0], /schedule_sock_destroy\(&app,\s*&state\);/);
}

// 3. drawBakedOverlay 不应因桌面端常驻 spinPad 被短路；releaseOverlayMap / releaseMotionJob 显式释放画布
{
  const { drawBakedOverlay, releaseOverlayMap } = await import('../src/js/engine/overlay_bake.js');
  const { releaseMotionJob } = await import('../src/js/engine/motion_bake.js');

  const region = { mode: 'blush', box: [0.1, 0.1, 0.2, 0.2] };
  const tileImg = { width: 40, height: 24 };
  const frameMap = new Map([[0, { period: 2.0, tiles: [{ image: tileImg, x: 12, y: 18 }] }]]);
  const overlays = new Map([[region, frameMap]]);
  const drawn = [];
  const ctx = { drawImage(img, x, y) { drawn.push({ img, x, y }); } };
  const engine = {
    spinPadL: 48,
    spinPadR: 48,
    spinPadT: 32,
    spinPadB: 32,
    _motionJob: { overlays },
    _motionTimer: setTimeout(() => {}, 60000),
    _microQuantizedStep: () => 0,
  };

  const ok = drawBakedOverlay(engine, ctx, region, 0, 1.0);
  assert.equal(ok, true, 'drawBakedOverlay should succeed even when spinPad > 0');
  assert.equal(drawn.length, 1);
  assert.deepEqual(drawn[0], { img: tileImg, x: 12, y: 18 });

  releaseMotionJob(engine);
  assert.equal(engine._motionJob, null);
  assert.equal(engine._motionTimer, null);
  assert.equal(tileImg.width, 0, 'overlay tile canvas width should be zeroed');
  assert.equal(tileImg.height, 0, 'overlay tile canvas height should be zeroed');
  assert.equal(overlays.size, 0);

  // 空值调用安全
  releaseOverlayMap(null);
  releaseMotionJob(null);
}

// 4. frame_cache.js：stage=null 防护、放大超原图不重复重打包、全透明帧跳过、恢复原图释放 motionJob
{
  const { scheduleFramePacking } = await import('../src/js/engine/frame_cache.js');

  // stage 为 null 时不应抛 TypeError
  assert.doesNotThrow(() => {
    scheduleFramePacking({ stage: null, actionFrames: new Map() });
  });

  const fcSrc = readText('src/js/engine/frame_cache.js');
  assert.match(fcSrc, /if \(!stage\?\.toBlob/);
  assert.match(fcSrc, /canvas\._targetW === width && canvas\._targetH === height/);
  assert.match(fcSrc, /if \(empty \|\| cw < 1 \|\| ch < 1\) return;/);
  assert.match(fcSrc, /packed\._targetW = width;/);
  assert.match(fcSrc, /packed\._targetH = height;/);
  assert.match(fcSrc, /releaseMotionJob\(engine\)/);
}

// 5. motion_bake.js & engine.js 清理守卫
{
  const mbSrc = readText('src/js/engine/motion_bake.js');
  assert.doesNotMatch(mbSrc, /new WeakMap\(\)/, 'motionJob overlays should use Map so tiles can be released explicitly');
  assert.match(mbSrc, /overlays:\s*new Map\(\)/);
  assert.match(mbSrc, /releaseOverlayMap\(pending\?\.overlays\)/);

  const engSrc = readText('src/js/engine/engine.js');
  assert.match(engSrc, /import \{ scheduleMotionBake, swingStep, releaseMotionJob \} from '\.\/motion_bake\.js';/);
  assert.match(engSrc, /releaseMotionJob\(this\);\s*\n\s*releaseCanvases\(\[this\.stage,/);
  const relMatch = engSrc.match(/_releaseCompiledFrames\(\)\s*\{[\s\S]*?\n  \}/);
  assert.ok(relMatch, '_releaseCompiledFrames should exist');
  assert.match(relMatch[0], /clearTimeout\(this\._packTimer\)/);
  assert.match(relMatch[0], /releaseMotionJob\(this\)/);
  assert.match(relMatch[0], /f\.canvas\._master = null/);
  assert.match(relMatch[0], /f\.closedCanvas\._master = null/);
  assert.match(relMatch[0], /g\.canvas\._master = null/);
}

// 6. Dev.82: sock_start 超时兜底 + immediate 立即销毁 + 切角色清理守卫
{
  const rs = readText('src-tauri/src/lib.rs');
  assert.match(rs, /fn destroy_sock_window\(app:\s*&AppHandle,\s*state:\s*&AppState,\s*reason:\s*&str\)/);
  assert.match(rs, /destroy_sock_window\(&h_wd,\s*&st,\s*"watchdog"\)/);
  assert.match(rs, /destroy_sock_window\(&app,\s*&state,\s*"immediate"\)/);
  assert.match(rs, /async fn sock_hide\([\s\S]*?\)\s*->\s*Result<\(\),\s*String>/);

  const br = readText('src/js/bridge.js');
  assert.match(br, /async sockHide\(opts = null\)/);
  assert.match(br, /const immediate = !!\(opts && opts\.immediate\)/);

  const mainJs = readText('src/js/pet/main.js');
  assert.match(mainJs, /bridge\.sockHide\(\{\s*immediate:\s*!hasProjectile\s*\}\)/);
}

console.log('test_sock_and_bake_fixes: ALL PASSED');
