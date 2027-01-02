// stash25：Surface DPI 150% 鼠标按住身体不出圆环、角色闪缩。
// 按 kaiwen 真实配置组合模拟真实顺序：ring_menu=1、interact press=1
// pressDur=0.6、perf_mode=1、size=35、DPI s=1.5、窗口物理坐标
// (1502,919)。顺序：按下身体→手微抖→0.35s 出圆环；按下头部→走按压
// 不出圆环；微抖不误拖、大幅移动照常起拖。
import assert from 'node:assert'; import fs from 'node:fs'; import path from 'node:path';
import {
  holdBaseline, holdMoveCancels, ringHoldPending, dragThresholdCss,
  RING_HOLD_DRAG_THRESHOLD_CSS,
} from '../src/js/shared/ring_hold.js';
import { headHoldAction } from '../src/js/shared/hover_info.js';
import { perfBusy, perfTickDelayMs } from '../src/js/shared/perf_mode.js';
import { harness } from './test_harness.mjs';
const { ok, eq, rd, count } = harness();

const S = 1.5;                       // DPI 150%
const WIN = { x: 1502, y: 919 };     // 窗口物理坐标（他的 boot 日志 rect）
const RING_DELAY = 0.35;
// 按下身体（肚子）：client CSS 坐标，screenX 为 CSS 屏幕坐标
const down = { clientX: 200, clientY: 300 };
down.screenX = WIN.x / S + down.clientX;
down.screenY = WIN.y / S + down.clientY;

// 1) 根因复现：旧基线 S.x(物理)+clientX(CSS) 与 screenX(CSS) 差数百 px，
//    首次微动即 >10 误取消；新基线同源，微动 3px 不取消
{
  const oldBase = [WIN.x + down.clientX, WIN.y + down.clientY];
  const oldDist = Math.hypot(down.screenX + 3 - oldBase[0], down.screenY - oldBase[1]);
  ok(oldDist > 100, `旧基线单位混用差值 ${oldDist.toFixed(0)}px >> 取消阈值（根因复现）`);
  const [bx, by] = holdBaseline({
    desktop: true, screenX: down.screenX, screenY: down.screenY,
    ptX: WIN.x + down.clientX, ptY: WIN.y + down.clientY,
  });
  eq(bx, down.screenX, '桌面基线 = e.screenX（CSS，同源）');
  eq(by, down.screenY, '桌面基线 Y = e.screenY');
  const dist = Math.hypot(down.screenX + 3 - bx, down.screenY + 2 - by);
  ok(!holdMoveCancels({ desktop: true, dist }), '微动 3.6px 不取消长按');
  ok(holdMoveCancels({ desktop: true, dist: 15 }), '移动 15px 取消长按（真拖意图）');
  ok(!holdMoveCancels({ desktop: false, dist: 10 }), '安卓阈值不变：10 不取消');
  ok(holdMoveCancels({ desktop: false, dist: 11 }), '安卓阈值不变：11 取消');
  const [ax, ay] = holdBaseline({ desktop: false, screenX: 1, screenY: 2, ptX: 500, ptY: 600 });
  ok(ax === 500 && ay === 600, '安卓基线维持 pt 口径不变');
}

// 2) 真实顺序模拟：按住身体，手微抖 8 CSS px（12 物理 px，旧阈值
//    6*1.5=9 物理 px 会误拖闪缩），0.35s 圆环打开，全程不激活拖拽
{
  const cfg = { ring_menu: 1, perf_mode: 1, press: 1, pressDur: 0.6 };
  let holdStartAt = 100.0, moved = false, ring = false, dragActivated = false;
  const jitterCss = 8;
  for (let t = 100.0; t <= 100.40; t += 0.016) {
    // perf_mode=1 但按住中 busy → 全帧 tick，圆环计时不被降帧拖慢
    eq(perfTickDelayMs({ on: !!cfg.perf_mode, hidden: false, highRate: true, busy: perfBusy({ dragging: true, holdStartAt }) }), 0, 'perf 按住中全帧');
    const thr = dragThresholdCss({
      headPressPending: false, pressMaxDist: 14,
      ringPending: ringHoldPending({ desktop: true, ringMenu: !!cfg.ring_menu, holdStartAt, t, ringDelay: RING_DELAY }),
    });
    if (jitterCss * S >= thr * S) { dragActivated = true; moved = true; holdStartAt = 0; }
    if (holdStartAt && t - holdStartAt >= RING_DELAY && !moved && cfg.ring_menu) ring = true;
    if (ring) break;
  }
  ok(ring, '按住身体 0.35s 出圆环（微抖 8px 不吞）');
  ok(!dragActivated, '微抖不误激活拖拽（无拎起动作/spinPad 闪缩）');
  eq(RING_HOLD_DRAG_THRESHOLD_CSS, 14, '圆环等待期阈值 14 CSS px');
  ok(8 * S >= 6 * S, '对照：旧 6px 阈值下 8px 微抖必误拖（闪缩来源）');
}

// 3) 按头走按压不出圆环（press=1）；互动关长按头出圆环（stash10 口径不回退）
{
  eq(headHoldAction({ desktop: true, interactEnabled: true, pressEnabled: true }), 'press', 'press 开按头=按压');
  eq(headHoldAction({ desktop: true, interactEnabled: false, pressEnabled: true }), 'ring', '互动关按头=圆环');
  eq(dragThresholdCss({ headPressPending: true, pressMaxDist: 14, ringPending: true }), 16, '头部按压等待阈值仍 16（优先于圆环）');
}

// 4) 拖拽起手不破坏：大幅移动 20px 起拖；圆环关时阈值回 6；
//    圆环超时未出（fx 失败）宽限后回 6 可拖走不卡死
{
  const thr = dragThresholdCss({ headPressPending: false, pressMaxDist: 14, ringPending: true });
  ok(20 >= thr, '移动 20px 照常起拖');
  eq(dragThresholdCss({ headPressPending: false, pressMaxDist: 14, ringPending: false }), 6, '非等待期阈值 6 不变');
  ok(!ringHoldPending({ desktop: true, ringMenu: false, holdStartAt: 100, t: 100.1, ringDelay: RING_DELAY }), 'ring_menu 关不放宽');
  ok(ringHoldPending({ desktop: true, ringMenu: true, holdStartAt: 100, t: 100.5, ringDelay: RING_DELAY }), '到时+宽限内仍放宽（等 openRing 异步）');
  ok(!ringHoldPending({ desktop: true, ringMenu: true, holdStartAt: 100, t: 100.7, ringDelay: RING_DELAY }), '宽限后回落，可拖走');
  ok(!ringHoldPending({ desktop: false, ringMenu: true, holdStartAt: 100, t: 100.1, ringDelay: RING_DELAY }), '安卓不走圆环等待');
}

// 5) 源码接线断言：基线同源、阈值接线、诊断日志、cursorPos 空重试
{
  const phys = rd('src/js/pet/physics.js');
  ok(phys.includes('holdBaseline({'), 'physics 用 holdBaseline 建基线');
  ok(phys.includes('startHold(e.clientX, e.clientY, holdX0, holdY0)'), 'startHold 用同源基线');
  ok(phys.includes("cancelHold('move dist='"), '移动取消带原因');
  ok(phys.includes("cancelHold('drag-activate')"), '拖拽激活取消带原因');
  ok(phys.includes('ring-diag: down head='), '开发者模式按下诊断（head 判定）');
  ok(phys.includes('ring-diag: cancelHold reason='), '开发者模式取消诊断');
  const inter = rd('src/js/pet/interact.js');
  ok(inter.includes('ringHoldPending({') && inter.includes('dragThresholdCss({'), 'interact 阈值接线 ring_hold');
  const main = rd('src/js/pet/main.js');
  ok(main.includes("cancelHold('head-press')"), '头部按压取消带原因');
  ok(main.includes('S._ringTried = false'), 'cursorPos 空返回重试不判死');
  const ring = rd('src/js/pet/ring.js');
  ok(ring.includes('ring-diag: openRing ok'), 'openRing 成功诊断');
  ok(ring.includes('ring-diag: openRing released-during-open'), 'openRing 展开中松手诊断');
}

console.log(`test_stash25 OK (${count()} assertions)`);
