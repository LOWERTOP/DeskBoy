// stash18：①截图动作保持仍断（瞬间切了、还没拖拽选取就变回拍照前待机）
// ②暂存抽屉/系统信息两窗边缘不透明边条。
// ①根因（审计 P1-1，kaiwen 症状与之吻合）：关全屏置顶时 Z 序守护
// ensure_above_taskbar_ex 无 SHOT_EDITING 检查，编辑期把桌宠降回普通层
// 沉到不透明编辑窗之下，肉眼只剩抓屏图里冻住的拍照前动作。一并修
// P1-2 保存取消编辑窗重抬、P1-3 end 漏复位两路径、旧 closeTimer 误发 end。
// ②两窗卡片外有 6px padding 环+大阴影，边缘呈不透明边条；卡片贴窗边、
// 去阴影、builder 强制透明底色，圆角外完全透明。
import assert from 'node:assert'; import fs from 'node:fs'; import path from 'node:path';
import { createShotReactState, shotReactEvent, shotReactExpired } from '../src/js/shared/shot_react.js';
import { harness, root } from './test_harness.mjs';
const { ok, rd, count } = harness();

const lib = rd('src-tauri/src/lib.rs'); const win = rd('src-tauri/src/win.rs');
const reactions = rd('src/js/pet/reactions.js');
const shotJs = rd('src/js/shot.js'); const bridge = rd('src/js/bridge.js');

// 1 P1-1：Z 守护编辑期整体让位（降层/吸附/全屏残留三分支都在函数内）
const iFn = win.indexOf('pub fn ensure_above_taskbar(');
const iGuard = win.indexOf('if shot_editing() {', iFn);
const iDemote = win.indexOf('raise_topmost_pair_ex', iFn);
ok(iFn > 0 && iGuard > iFn && iGuard < iDemote,
  'ensure_above_taskbar 开头编辑期让位，不再把桌宠降到编辑窗之下');
// 2 P1-2：保存对话框返回后镜像重抬主桌宠
ok(lib.includes('保存对话框恢复后活体桌宠仍隐藏'),
  'stash30 保存对话框取消后活体仍隐藏不双影');
// 3 P1-3：抓屏失败（编辑中重按）与编辑窗 Destroyed 都复位+发 end 带 reason
for (const reason of ['capture-fail', 'build-fail', 'close', 'alt-f4', 'destroyed']) {
  ok(lib.includes(`end_shot_session(&app, "${reason}"`) || lib.includes(`end_shot_session(&window.app_handle(), "${reason}"`),
    `end_shot_session 传 reason=${reason}，日志可区分切走原因`);
}
ok(lib.includes('"reason": reason'), 'end_shot_session 把 reason 发给前端');
ok(reactions.includes("p.reason"), '前端 end 日志记录 reason');
// 4 旧 closeTimer 不误关新会话：close_shot seq 校验 + 前端全调用带 seq
ok(lib.includes('fn close_shot(app: AppHandle, state: State<AppState>, seq: Option<u64>)')
  && lib.includes('cur != Some(want)'), 'close_shot 带 seq 时只关匹配会话');
ok((shotJs.match(/bridge\.closeShot\(lastShotSeq\)/g) || []).length === 6
  && !shotJs.includes('bridge.closeShot()'), 'shot.js 六处关闭全带 lastShotSeq');
ok(bridge.includes("voidInvoke('close_shot', { seq:"), 'bridge closeShot 传 seq');
// 5 看门狗每轮唤醒 tick（rAF 遮挡停摆时画布重绘）
const iWd = reactions.indexOf('startReactWatchdog');
ok(reactions.slice(iWd, iWd + 700).includes('wakeTick()'), '保持看门狗每轮 wakeTick');
// 6 真实顺序状态序列：按键→切→编辑停留未拖拽→拖拽→关窗→保持→切回
const st = createShotReactState(); st.kind = 'shot';
shotReactEvent(st, 'start', 100, 0);
ok(st.active && st.editing && !shotReactExpired(st, 100000),
  '编辑停留（未拖拽/拖拽中）永不到期，不切回待机');
// 旧会话迟到 end 在新会话 editing 期到达的防护靠 seq（Rust 侧，见上）；
// 前端重复 end 不延长保持：
shotReactEvent(st, 'end', 200, 3);
ok(!st.editing && st.until === 203 && !shotReactExpired(st, 202.9)
  && shotReactExpired(st, 203), '关窗后保持 3 秒再切回');
shotReactEvent(st, 'end', 201, 3);
ok(st.until === 203, '重复 end 不延长保持');
// 7 两窗边缘完全透明：无 padding 环、无阴影、builder 透明底色
const stashCss = rd('src/css/stash.css'); const sysCss = rd('src/css/sysinfo.css');
ok(stashCss.includes('#stash-root { position: relative; width: 100vw; height: 100vh; padding: 0; }') // stash22 预览层定位锚点，padding 仍 0
  && !stashCss.includes('box-shadow: 0 12px 32px'), '抽屉卡片贴窗边无边条无阴影');
ok(sysCss.includes('#sysinfo-root{height:100%;padding:0}')
  && !sysCss.includes('box-shadow'), '系统信息卡片贴窗边无边条无阴影');
ok((lib.match(/background_color\(tauri::window::Color\(0, 0, 0, 0\)\)/g) || []).length === 1
  && lib.includes('fn open_side_window(') && lib.includes('open_side_window(\n        app, "stash"')
  && lib.includes('open_side_window(\n        &app, "sysinfo"'),
  '抽屉/系统信息共用 open_side_window builder 强制透明底色（单源一份）');
// 同类小窗核查：pin 卡片本就贴边（padding 0），fx/sock 全透明穿透无卡片
ok(rd('src/css/pin.css').includes('margin:0;padding:0'), '钉图卡片本就贴窗边');
console.log(`test_stash18: ${count()} assertions passed`);
