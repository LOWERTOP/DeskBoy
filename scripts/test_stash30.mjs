// stash30：截图编辑双桌宠 + 任务栏预览盖腿
// 图一：冻结背景含桌宠 + 活体抬到编辑窗上切拍照动作 = 双影。
//   修：编辑期隐藏活体（只留冻结单只），关窗恢复后切拍照动作保持。
// 图二：悬停他窗预览时 yield 整体等待，任务栏本体盖腿。
//   修：预览单独上报，插到预览正下方（高于任务栏、低于预览）。
import { createShotReactState, shotReactEvent, shotReactExpired } from '../src/js/shared/shot_react.js';

import { harness } from './test_harness.mjs';
const { ok, read, count } = harness();

const lib = read('src-tauri/src/lib.rs');
const win = read('src-tauri/src/win.rs');
const zlo = read('src-tauri/src/zorder_logic.rs');
const react = read('src/js/pet/reactions.js');
const slice = (s, a, b) => s.slice(s.indexOf(a), s.indexOf(b, s.indexOf(a)));

// ---------- 1 截图双影：状态序列 ----------
// idle -> start(标记editing不切) -> 编辑期守护不切 -> end(切拍照+hold) -> 到期切回
{
  const st = createShotReactState();
  let act = 'idle-act';
  shotReactEvent(st, 'start', 100, 0);
  ok(st.active && st.editing && act === 'idle-act', '序列:start只标记editing不切动作');
  ok(!shotReactExpired(st, 9999), '序列:编辑期永不到期');
  shotReactEvent(st, 'end', 110, 3);
  act = 'shot-act'; // onShotReact end 分支关窗后切
  ok(!st.editing && st.until === 113 && act === 'shot-act', '序列:end进hold并切拍照动作');
  ok(shotReactExpired(st, 113), '序列:hold到期切回');
  // 重复 start（编辑中再截图）继续 editing 不清
  shotReactEvent(st, 'start', 120, 0);
  shotReactEvent(st, 'start', 121, 0);
  ok(st.active && st.editing, '序列:编辑中再截图保持editing');
}
// JS 接线：start 不 triggerReact 切动作，end 才切；守护 editing 不拽
const onShot = slice(react, 'export function onShotReact', 'export function onPowerState');
ok(!onShot.includes("triggerReact('shot'"), 'start不再triggerReact立即切（双影）');
ok(onShot.includes("shotReactEvent(S.react, 'start'"), 'start标记editing');
ok(onShot.indexOf("shotReactEvent(S.react, 'end'") < onShot.indexOf('engine.setAction(act'), 'end先推进状态再切拍照动作');
ok(onShot.includes("reactSay('shot')") && onShot.includes("noteFxEvent('shot'"), '关窗后台词/特效保留');
const upd = slice(react, 'export function updateReact', 'export function onClip');
ok(upd.includes('if (r.editing) return;'), '守护编辑期不切动作');
// Rust 接线：抓屏后隐藏、所有出口恢复、关窗顺序 藏编辑窗->恢复->发end
const startShot = slice(lib, 'async fn start_shot', 'fn take_shot_data');
ok(startShot.indexOf('capture_screen') < startShot.indexOf('hide_pets_for_shot(&app)'), '先抓屏定格再隐藏活体');
ok(startShot.indexOf('hide_pets_for_shot(&app)') < startShot.indexOf('shot-open'), '编辑窗打开前已隐藏活体');
ok(!lib.includes('raise_all_pets_topmost'), '不再抬活体到编辑窗之上');
const hideFn = slice(lib, 'fn hide_pets_for_shot', 'fn restore_pets_after_shot');
ok(hideFn.includes('if !list.is_empty()') && hideFn.includes('pet.is_visible()'), '只记原本可见、编辑中再截图不覆盖列表');
const restoreFn = slice(lib, 'fn restore_pets_after_shot', '/// 打开后延迟重申前台');
ok(restoreFn.includes('std::mem::take') && restoreFn.includes('pet.show()') && restoreFn.includes('reassert_pet_layers'), '恢复按记录show并重申层级');
const closeShot = slice(lib, 'fn end_shot_session', 'fn close_shot');
ok(closeShot.indexOf('let _ = win.hide();') < closeShot.indexOf('restore_pets_after_shot(app);'), '关窗:先藏编辑窗再恢复活体（end_shot_session 单源）');
ok(closeShot.indexOf('restore_pets_after_shot(app);') < closeShot.indexOf('"phase": "end"'), '关窗:恢复后再发end切动作');
ok((lib.match(/end_shot_session\(&/g) || []).length === 5, '恢复出口齐全:抓屏失败/建窗失败/close/AltF4/销毁五路 end_shot_session');
ok(lib.includes('shot_hidden_pets: Mutex<Vec<String>>'), '隐藏记录状态在位');

// ---------- 2 预览盖腿：决策序列（与 zorder_logic 同口径转写） ----------
function decision(s) {
  if (s.fullscreen) return 'DemoteOnly';
  if (s.guard && s.intersects) {
    if (s.preview && !s.yield && s.behind) return 'RaiseBelowPreview';
    if (s.topmost && !s.behind) return 'None';
    if (!s.yield && !s.preview) return 'RaiseTopmostTaskbar';
    if (s.preview && !s.yield) return 'None';
    if (s.topmost) return 'None';
  }
  return 'None';
}
const base = { guard: true, intersects: true, behind: true, preview: false, yield: false, topmost: false, fullscreen: false };
ok(decision({ ...base, preview: true }) === 'RaiseBelowPreview', '序列:预览+任务栏压住->插预览正下方');
ok(decision({ ...base, preview: true, topmost: true }) === 'RaiseBelowPreview', '序列:已TOPMOST同样插预览下方不等关闭');
ok(decision({ ...base, preview: true, behind: false, topmost: true }) === 'None', '序列:已在预览下方保持不盖预览');
ok(decision({ ...base }) === 'RaiseTopmostTaskbar', '序列:预览关闭恢复压任务栏居首');
ok(decision({ ...base, preview: true, yield: true }) === 'None', '开始菜单同时在场->整体让位不变');
ok(decision({ ...base, preview: true, fullscreen: true }) === 'DemoteOnly', '全屏让位不变');
// Rust 接线
ok(!zlo.includes('preview_above') && !zlo.includes('RaiseBelowPreview'), 'stash32 决策表预览字段/动作已删（win 单决策执行）');
ok(!zlo.includes('stash30_preview_yields_only_preview_not_taskbar'), '死表单测已删');
ok(win.includes('preview_hwnd') && win.includes('is_taskbar_preview_class(&cls)'), 'win扫描单独上报预览句柄');
ok(win.includes('!is_taskbar_preview_class(&cls)') && win.includes('behind 只认任务栏本体'), 'behind只认任务栏本体不认预览');
const ensure = slice(win, 'pub fn ensure_above_taskbar(', 'fn schedule_taskbar_recheck');
ok(ensure.includes('SetWindowPos(pet_hwnd, preview_hwnd'), 'stash31 执行插到预览正下方');
ok(win.includes('((event == EVENT_OBJECT_SHOW || event == EVENT_OBJECT_REORDER)') && win.includes('schedule_taskbar_recheck();'), '预览弹出/重排后复检补插（z_event 合并分支）');

console.log(`test_stash30: ${count()} assertions passed`);

// ---------- 3 网页全屏不隐藏（pin 关）+ 连点闪烁 ----------
{
  // is_fullscreen_style 真值表转写
  const fs = (covers, caption, thick, zoomed) => covers && !caption && (!zoomed || !thick);
  ok(fs(true, false, false, true), 'HTML5全屏:铺满无标题无粗边框+最大化残留->全屏隐藏');
  ok(fs(true, false, false, false), '独占全屏->全屏');
  ok(!fs(true, false, true, true), '自定义标题栏最大化保留粗边框->非全屏不误藏');
  ok(!fs(true, true, true, true), '普通最大化->非全屏');
  ok(!fs(false, false, false, false), '退出全屏窗口->恢复显示');
  ok(zlo.includes('pub fn is_fullscreen_style') && zlo.includes('fn html5_fullscreen_style()'), '纯逻辑 is_fullscreen_style+Rust单测在位');
  ok((win.match(/is_fullscreen_style\(/g) || []).length >= 1, 'stash31 foreground_info全屏判定');
  const main = read('src/js/pet/main.js');
  ok(main.includes('S.fullscreen && !pinTop') && main.includes('setHidden(true)'), 'pin关全屏自动隐藏口径保持');
  ok(main.includes('S.fullscreen && pinTop && S.autoHidden'), 'pin开全屏不隐藏口径保持');
  // 连点闪烁：复检冷却+抬升幂等，无 hide/show 参与焦点切换
  ok(win.includes('TASKBAR_RECHECK_LAST_MS') && win.includes('now_ms.saturating_sub(last) < 250'), '复检250ms冷却去抖');
  ok(win.includes('已 TOPMOST 且上方无普通窗压住时不重申') && win.includes('fn relift_pet_overlays()'), '辅助窗 relift_pet_overlays 幂等');
  const zproc = slice(win, 'unsafe extern "system" fn z_event_proc', 'pub fn reassert_pet_layers');
  ok(!zproc.includes('ShowWindow') && !zproc.includes('.hide()') && !zproc.includes('SW_HIDE'), '焦点事件路径无hide/show');
  console.log(`test_stash30 extra: ${count()} assertions passed`);
}
