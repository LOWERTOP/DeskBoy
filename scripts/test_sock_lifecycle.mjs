// 回归测试：sock 窗口生命周期（预热后切走仍安排 90s 回收、连续/重叠投掷不误关窗口、动画结束停帧）
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = p => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };
const eq = (a, b, m) => { assert.deepEqual(a, b, m); n++; };

const libRs = read('src-tauri/src/lib.rs');
const sockJs = read('src/js/sock.js');

// 1. Rust 源码静态守卫：sock_prepare 与 sock_hide 共用 15s 回收调度
ok(libRs.includes('const SOCK_IDLE_DESTROY_SECS: u64 = 15;'), '应定义 15 秒 sock 空闲回收常量');
ok(
  libRs.includes('fn should_destroy_idle_sock(current_gen: u64, scheduled_gen: u64, is_visible: bool) -> bool')
  && libRs.includes('current_gen == scheduled_gen && !is_visible'),
  '空闲销毁判定必须同时满足代次一致且窗口不可见'
);
ok(libRs.includes('fn schedule_sock_destroy(app: &AppHandle, state: &AppState) -> u64'),
  '应抽离统一的 schedule_sock_destroy');

const prepareBlock = libRs.slice(libRs.indexOf('async fn sock_prepare('), libRs.indexOf('async fn sock_start('));
ok(prepareBlock.includes('state.sock_hide_gen.fetch_add(1, Ordering::SeqCst);'),
  'sock_prepare 必须先递增 sock_hide_gen 让旧回收计时失效');
ok(prepareBlock.includes('schedule_sock_destroy(&app, &state);'),
  'sock_prepare 预热完成后必须安排新的 15s 回收计时');

const startBlock = libRs.slice(libRs.indexOf('async fn sock_start('), libRs.indexOf('fn sock_take_pending('));
ok(startBlock.includes('state.sock_hide_gen.fetch_add(1, Ordering::SeqCst);'),
  'sock_start 必须递增 sock_hide_gen 取消所有预热/隐藏回收计时');

const hideBlock = libRs.slice(libRs.indexOf('async fn sock_hide('), libRs.indexOf('fn hide_pets_for_shot('));
ok(hideBlock.includes('schedule_sock_destroy(&app, &state);'),
  'sock_hide 必须复用 schedule_sock_destroy');
ok(!hideBlock.includes('std::thread::spawn'),
  'sock_hide 不得保留重复的内联销毁线程');

const resetHelperBlock = libRs.slice(libRs.indexOf('fn reset_sock_state('), libRs.indexOf('fn destroy_sock_window('));
const destroyHelperBlock = libRs.slice(libRs.indexOf('fn destroy_sock_window('), libRs.indexOf('async fn sock_prepare('));
ok(
  resetHelperBlock.includes('state.sock_ready.store(false, Ordering::SeqCst);')
  && resetHelperBlock.includes('platform::set_sock_hwnd(0);')
  && resetHelperBlock.includes('state.pending_sock.lock()')
  && resetHelperBlock.includes('state.pending_sock_preload.lock()')
  && resetHelperBlock.includes('state.sock_owner.lock()')
  && destroyHelperBlock.includes('reset_sock_state(state);')
  && destroyHelperBlock.includes('w.destroy()')
  && destroyHelperBlock.includes('destroy_sock_window(&h, &st, "idle")'),
  '空闲销毁前必须通过 reset_sock_state 清理 ready/hwnd/pending/preload/owner 并调用 destroy'
);

// 2. sock.js 动画结束后停帧且无常驻定时器
ok(!/\bsetInterval\b|\bsetTimeout\b/.test(sockJs), 'sock.js 不应有常驻 setInterval/setTimeout');
const fxDoneBlock = sockJs.slice(sockJs.indexOf('if (age >= FX_DUR)'), sockJs.indexOf('// 震屏:'));
ok(
  fxDoneBlock.includes('fx = null;')
  && fxDoneBlock.includes('ctx.clearRect(0, 0, BOX, BOX);')
  && fxDoneBlock.includes('sockHide();')
  && fxDoneBlock.includes('return;')
  && !fxDoneBlock.includes('scheduleFrame('),
  'sock.js 播放结束后必须清空画布、调用 sockHide 且不再调度下一帧 rAF'
);

// 3. 状态机仿真：验证预热后切走回收 + 连续/重叠投掷不误关窗口
function createSim() {
  const st = {
    now: 0,
    exists: false,
    visible: false,
    ready: false,
    sockGen: 0,
    hideGen: 0,
    owner: null,
    pending: null,
    preload: null,
    timers: [],
    destroyedCount: 0,
  };
  const shouldDestroy = (curGen, schedGen, visible) => curGen === schedGen && !visible;
  const scheduleDestroy = () => {
    const gen = ++st.hideGen;
    st.timers.push({ at: st.now + 15, gen, fired: false });
    return gen;
  };
  return {
    st,
    prepare(skin = 'default') {
      st.hideGen++;
      if (!st.exists) {
        st.exists = true;
        st.visible = false;
        st.ready = false;
      }
      if (!st.ready) st.preload = { skin };
      scheduleDestroy();
    },
    start(label = 'pet') {
      const gen = ++st.sockGen;
      st.hideGen++;
      st.owner = { label, gen };
      st.preload = null;
      st.pending = { gen };
      if (!st.exists) {
        st.exists = true;
        st.ready = false;
      }
      st.visible = true;
      if (st.ready) st.pending = null;
      return gen;
    },
    hide(label = 'pet', gen = null) {
      if (st.owner) {
        if (gen !== null && gen !== st.owner.gen) return false;
        if (label !== 'sock' && label !== st.owner.label) return false;
        st.owner = null;
      }
      st.pending = null;
      if (st.exists) {
        st.visible = false;
        scheduleDestroy();
      }
      return true;
    },
    advanceTo(targetSec) {
      st.now = targetSec;
      for (const tm of st.timers) {
        if (!tm.fired && tm.at <= st.now) {
          tm.fired = true;
          if (st.exists && shouldDestroy(st.hideGen, tm.gen, st.visible)) {
            st.ready = false;
            st.pending = null;
            st.preload = null;
            st.owner = null;
            st.exists = false;
            st.visible = false;
            st.destroyedCount++;
          }
        }
      }
    },
  };
}

// 场景 A：刚预热就切走（未进 start/hide）-> 15s 后应自动销毁隐藏窗
{
  const sim = createSim();
  sim.prepare('std_black');
  eq(sim.st.exists, true, '预热应创建隐藏 sock 窗口');
  eq(sim.st.visible, false, '预热创建的 sock 应保持隐藏');
  sim.advanceTo(14);
  eq(sim.st.exists, true, '15s 未到前保留热缓存');
  sim.advanceTo(15);
  eq(sim.st.exists, false, '预热后切走 15s 必须销毁隐藏 sock 窗口');
  eq(sim.st.preload, null, '销毁时必须清理 pending_sock_preload');
  eq(sim.st.destroyedCount, 1, '应触发一次销毁');
}

// 场景 B：隐藏热缓存期内再次预热后切走 -> 旧 15s 计时失效，新 15s 计时接管回收
{
  const sim = createSim();
  sim.prepare();
  const g1 = sim.start();
  sim.st.ready = true;
  sim.st.now = 2;
  sim.hide('sock', g1); // 旧回收点在 t=17
  sim.st.now = 8;
  sim.prepare(); // 使旧 t=17 失效，并安排新的 t=23 回收
  sim.advanceTo(17);
  eq(sim.st.exists, true, '旧回收计时失效后 t=17 不应提前销毁');
  sim.advanceTo(22);
  eq(sim.st.exists, true, '新回收点 t=23 前仍保留热缓存');
  sim.advanceTo(23);
  eq(sim.st.exists, false, '新回收点 t=23 必须销毁隐藏 sock 窗口');
}

// 场景 C：连续投掷跨 15s 边界 -> 任何旧计时都不得误关窗口
{
  const sim = createSim();
  sim.prepare(); // 旧 timer t=15
  const g1 = sim.start();
  sim.st.now = 2;
  sim.hide('sock', g1); // 旧 timer t=17
  sim.st.now = 12;
  sim.prepare(); // 旧 timer t=27
  sim.st.now = 12.5;
  const g2 = sim.start(); // 取消 t=15/17/27
  sim.advanceTo(15.1);
  eq(sim.st.exists && sim.st.visible, true, '第二次投掷飞行中 t=15.1 不得被误关');
  sim.hide('sock', g2); // 新 timer t=30.1
  sim.advanceTo(27);
  eq(sim.st.exists, true, '第二次预热的旧计时 t=27 不得误关热缓存');
  sim.advanceTo(30.1);
  eq(sim.st.exists, false, '最后一次投掷隐藏满 15s 后应正常销毁');
}

// 场景 D：上次仍在飞行时提前预热下一轮，且旧 hide 迟到 -> 不误关接管者且仍保证最终回收
{
  const sim = createSim();
  const g1 = sim.start('pet');
  sim.st.now = 0.5;
  sim.prepare(); // 前一次仍 visible
  sim.advanceTo(16);
  eq(sim.st.exists && sim.st.visible, true, '窗口可见期间即使定时器到期也不得销毁');
  const g2 = sim.start('pet');
  eq(sim.hide('sock', g1), false, '旧代次 hide 必须被拒绝');
  eq(sim.st.exists && sim.st.visible, true, '旧代次 hide 不得关闭第二次飞行');
  sim.st.now = 18;
  eq(sim.hide('sock', g2), true, '当前代次 hide 应正常隐藏');
  sim.advanceTo(33);
  eq(sim.st.exists, false, '第二次隐藏满 15s 后正常回收');
}

console.log(`test_sock_lifecycle: ${n} assertions passed`);
