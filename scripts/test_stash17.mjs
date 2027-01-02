// stash17：截图互动仍不瞬间切换 + 不保持（stash16 后实机复现）。
// 深挖结论（两路只读审计）：
// ① shot-react 在编辑窗现建 WebView+show 之后才发（100-600ms 压在切换前），
//    且编辑窗不透明全屏+守护把编辑窗抬回桌宠之上，切了也看不见；
//    前端收到只置状态等 tick，rAF 被遮挡停摆时整个编辑期没切上身。
// ② stash16 的 is_shot_hwnd 跳过是死代码（fg 先排除自家进程），fg=None
//    发 seat/fullscreen-off；守护只挂 tick 无看门狗；blend 隐藏期卡死。
import assert from 'node:assert'; import fs from 'node:fs'; import path from 'node:path';
import { createShotReactState, shotReactEvent, shotReactExpired, shotReactAllowed } from '../src/js/shared/shot_react.js';
import { harness } from './test_harness.mjs';
const { ok, rd, count } = harness();

const main = rd('src/js/pet/main.js'); const reactions = rd('src/js/pet/reactions.js');
const lib = rd('src-tauri/src/lib.rs'); const win = rd('src-tauri/src/win.rs');

// 1 瞬间切换：start 在抓屏后、建窗前发；前端收到立刻 dur:0 切
const iCapture = lib.indexOf('platform::capture_screen');
const iStart = lib.indexOf('platform::set_shot_editing(true)');
const iBuild = lib.indexOf('WebviewWindowBuilder::new(&app, "shot"');
ok(iCapture > 0 && iStart > iCapture && iStart < iBuild,
  'shot-react start 在抓屏完成后、建编辑窗之前发（不等现建 WebView）');
ok((lib.match(/"phase": "start"/g) || []).length === 1, 'start 只发一次（旧的 show 后 emit 已删）');
ok(reactions.includes("engine.setAction(act, t, { dwell: 1e9, dur: 0 })") &&
   reactions.includes('immediate-switch'), '前端事件到达立刻 dur:0 切，不等 tick/blend');
ok(reactions.includes('wakeTick()'), '触发后唤醒 tick 渲染');
// 编辑期桌宠在编辑窗之上可见 + 全穿透不挡框选
ok(lib.includes('hide_pets_for_shot(&app)'), 'stash30 编辑期隐藏活体只留冻结单只（原抬宠双影已改）');
ok(!win.includes('FX_HWND.load(Ordering::Relaxed),\n            SHOT_HWND'),
  '守护 relift 不再把编辑窗抬回桌宠之上');
ok(lib.includes('platform::shot_editing() && label == "pet"'),
  '编辑期主桌宠全穿透，身体不挡框选/标注');
// 建窗失败也要 end，不卡 editing
ok(lib.includes('end_shot_session(&app, "build-fail", false);'),
  '建窗失败走 end_shot_session 清编辑标志+恢复活体并发 end');

// 2 不保持：spawn_follow 真跳过、看门狗、blend 自愈、Alt+F4 发 end
ok(lib.includes('if platform::shot_editing() {\n                continue;'),
  'spawn_follow 编辑期整轮跳过（不发 seat/fullscreen-off）');
ok(win.includes('static SHOT_EDITING') && win.includes('pub fn shot_editing()'),
  'SHOT_EDITING 原子标志存在');
ok(reactions.includes('startReactWatchdog') && reactions.includes('}, 250);'),
  '250ms 独立看门狗驱动 updateReact，不依赖 rAF');
ok(reactions.includes('if (!S.react || !S.react.active)') &&
   reactions.includes('clearInterval(reactWatchdog)'), '看门狗保持结束自停非常驻');
ok(reactions.includes('engine.blend && t - engine.blend.t0 > 1'),
  'blend 卡住 >1s 自愈，守护不再被永久挡');
ok(!reactions.includes('engine.act !== act && !engine.blend'),
  '守护拽回不再等 blend（dur:0 抢占）');
ok(lib.includes('end_shot_session(&window.app_handle(), "alt-f4", false);'), 'Alt+F4 关编辑窗走 end_shot_session 补发 end');
ok(main.includes('interactActive: !!(S.react && S.react.active)'),
  '性能模式保持期提全帧（perfBusy 原支持但没传）');

// 3 诊断日志：start/end/拒绝/立即切/拽回/到期全落 dazhuang.log
for (const s of ['start received', 'end received', 'reject switch-off', 'reject hidden',
  'immediate-switch', 'guard-reassert', 'hold-expire']) {
  ok(reactions.includes(s), '诊断日志含 ' + s);
}
ok(reactions.includes("'[shot-react ' + new Date().toISOString()"), '日志带墙钟时间戳');

// 4 状态序列冒烟（真实顺序）：按快捷键→瞬间切→编辑停留（打字到期/听歌停/
//    轮换到期/提醒抢占）→关窗→保持→切回
const st = createShotReactState();
const cfg = { enabled: 1, shot: 1, power: 1, lowbatt: 1 };
const flags = { isMain: true, ready: true, editing: true };
shotReactEvent(st, 'start', 0, 3);
ok(st.active && st.editing && shotReactAllowed(cfg, flags, 'shot'), '按键瞬间进入编辑保持且允许切');
ok(!shotReactExpired(st, 3600), '编辑停留一小时也不到期（打字/听歌/轮换到期不切回）');
ok(!shotReactAllowed(cfg, { ...flags, remind: true }, 'shot'), '编辑期提醒仍优先（不回归）');
ok(shotReactAllowed(cfg, flags, 'shot'), '提醒结束后守护可拽回');
shotReactEvent(st, 'end', 100, 3);
ok(!shotReactExpired(st, 102.9) && shotReactExpired(st, 103), '关窗保持 3 秒后切回');
shotReactEvent(st, 'end', 200, 3);
ok(st.until === 103, '迟到重复 end 不延长保持');

console.log('test_stash17 OK', count(), 'assertions');
