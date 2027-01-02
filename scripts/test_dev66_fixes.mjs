// 回归测试：Dev.66 多屏截图跨屏调整、头部按压抗议放宽手抖、互动暂停切换(停止3s恢复)、底栏角色助手入口

import { harness } from './test_harness.mjs';
const { ok, read, count } = harness();

const win = read('src-tauri/src/win.rs');
const lib = read('src-tauri/src/lib.rs');
const interact = read('src/js/pet/interact.js');
const physics = read('src/js/pet/physics.js');
const petMain = read('src/js/pet/main.js');
const store = read('src/js/panel/store.js');
const panelCss = read('src/css/panel.css');

// 1. 多显示屏截图跨显示器展开
ok(win.includes('pub fn apply_shot_rect(hwnd: isize, x: i32, y: i32, w: i32, h: i32)'), 'win.rs 提供 apply_shot_rect');
ok(win.includes('style & !0x0100_0000'), 'apply_shot_rect 清除 WS_MAXIMIZE 避免限制单屏');
ok(win.includes('GetWindowRect(hwnd, &mut got)'), 'apply_shot_rect 校验实际窗口矩形并防 WM_DPICHANGED 回缩');
const shotBlock = lib.slice(lib.indexOf('async fn start_shot'), lib.indexOf('fn take_shot_data'));
ok(shotBlock.includes('.resizable(true)'), 'shot 窗口允许跨屏调整尺寸');
ok(shotBlock.includes('let (x, y, w, h) = (shot.x, shot.y, shot.w, shot.h);'), 'shot 窗口直接使用抓屏虚拟屏坐标');
ok(shotBlock.includes('app.run_on_main_thread(move ||'), 'start_shot 主线程原子展开与显示');
ok(shotBlock.includes('for delay_ms in [60u64, 160u64]'), 'start_shot 对延迟 WM_DPICHANGED 做重设兜底');

// 2. 按压头部出现抗议：防止 6px 微抖误切拖拽
ok(interact.includes('export function interactHeadPressPending()'), 'interact.js 导出 interactHeadPressPending');
ok(interact.includes('export function interactPressDragThreshold()'), 'interact.js 导出 interactPressDragThreshold');
ok(interact.includes('pressMaxDist: gestCfg().pressMaxDist') && read('src/js/shared/ring_hold.js').includes('pressMaxDist : 14) + 2'), '头部按压等待期间放宽桌面拖拽起手阈值（stash25 移入 ring_hold 纯逻辑）');
ok(physics.includes('dist < interactPressDragThreshold() * s'), 'pollDragCursor 使用动态按压拖拽阈值');

// 3. 互动时暂停自动切换动作，停止互动 3 秒后恢复切换计时
ok(interact.includes('export const INTERACT_RESUME_DELAY = 3.0;'), '互动结束恢复等待时长为 3 秒');
ok(interact.includes('export function isInteractPausingSwitch(t = now())'), 'interact.js 导出 isInteractPausingSwitch');
ok(interact.includes('if (gesture && (gesture.pressed || gesture.petting)) return true;'), '按压/摸头进行中暂停切换');
ok(interact.includes('if (t < anger.cryUntil) return true;'), '哭泣状态中暂停切换');
ok(interact.includes('return t < lastInteractAt + INTERACT_RESUME_DELAY;'), '停止互动后 3 秒内继续暂停');
for (const fn of ['doPokeHead', 'doPressHead', 'doPetHead', 'doPokeBody']) {
  const start = interact.indexOf(`function ${fn}(`);
  const body = interact.slice(start, start + 300);
  ok(body.includes('noteInteractActivity('), `${fn} 记录互动时间`);
}
ok(petMain.includes('const interactPaused = isInteractPausingSwitch(t);'), 'main.js 查询互动暂停状态');
ok(petMain.includes('engine.dwellUntil += tickDt;'), '互动暂停期间冻结 dwellUntil 倒计时');
ok(petMain.includes('if (!busy && !interactPaused && t >= engine.dwellUntil && !S.musicOn && !(S.react && S.react.active))'), '互动暂停/截图电源保持期间禁止自动切换动作');

// 4. 设置窗口右下角「角色助手」入口（同 Desktop 胶囊形状、默认同版本字色、悬停同 Desktop 样式）
ok(store.includes('class="chip footer-cal-btn" id="btn-footer-calibrator"'), 'footer 含角色助手胶囊按钮且复用 .chip 形态');
ok(store.includes("PS.embedded ? '' : '<button"), '仅桌面/预览端显示 footer 角色助手按钮');
ok(store.includes("bridge.openCalibrator(PS.activeChar.id)"), '点击底部角色助手打开校准器');
ok(panelCss.includes('.footer-cal-btn'), 'panel.css 定义 .footer-cal-btn');
const footerBtnCss = panelCss.slice(panelCss.indexOf('.footer-cal-btn'), panelCss.indexOf('.btn-row'));
ok(footerBtnCss.includes('margin-left: auto;'), '按钮贴合右下角');
ok(footerBtnCss.includes('color: rgb(var(--ink-2));'), '默认字色与左侧版本文案一致');
ok(footerBtnCss.includes('background: rgba(var(--brand), 0.12);'), '悬停背景与左侧 Desktop 胶囊一致');
ok(footerBtnCss.includes('color: rgb(var(--brand-3));'), '悬停字色与左侧 Desktop 胶囊一致');

console.log(`test_dev66_fixes: ${count()} assertions passed`);
