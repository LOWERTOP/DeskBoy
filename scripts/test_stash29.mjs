// stash29：置顶 10 处复核漏修补齐（1、4 干净不动，其余逐项补）
// 口径：关键门/flags/共用函数调用点齐全（stash32 删死表 JS 转写自证），
// 不是只查字符串存在——顺序断言查门在抬升之前、注销在分支之前等。
import { readFileSync } from 'node:fs';

import { harness } from './test_harness.mjs';
const { ok, count } = harness();
const win = readFileSync(new URL('../src-tauri/src/win.rs', import.meta.url), 'utf8');
const lib = readFileSync(new URL('../src-tauri/src/lib.rs', import.meta.url), 'utf8');
const zlo = readFileSync(new URL('../src-tauri/src/zorder_logic.rs', import.meta.url), 'utf8');
const mac = readFileSync(new URL('../src-tauri/src/mac.rs', import.meta.url), 'utf8');
const slice = (s, a, b) => s.slice(s.indexOf(a), s.indexOf(b, s.indexOf(a)));

// ---------- A 第2/3项：全屏中开菜单/面板/抽屉不反抬盖游戏 ----------
// stash32：fullscreen_transient_hold 死表已删（JS 转写自证一并删），只守负断言
ok(!zlo.includes('fullscreen_transient_hold'), 'zorder 死表 fullscreen_transient_hold 已删');
// 同步命中置标志+存句柄（堵入口竞态），退出清句柄
const fsFn = slice(win, 'fn fullscreen_fg_for_pet', 'fn is_pet_monitor_fullscreen');
ok(!win.includes('FULLSCREEN_ACTIVE') && !win.includes('FULLSCREEN_HWND') && !lib.includes('set_fullscreen'),
  'stash32 全屏状态符号已删（FULLSCREEN_ACTIVE/HWND/set_fullscreen）');
ok(fsFn.includes('fg.id as isize') && fsFn.includes('overlap'), '同步命中直接返回前台全屏窗句柄');
ok(!fsFn.includes('.load('), '判定不依赖滞后标志（stash27口径）');
// 让位门：浮层保持、句柄有效降正下方、失效只 return、退出清标志
const gateFn = slice(win, 'fn yield_below_fullscreen', '/// stash27：前台是临时浮层');
ok(gateFn.includes('fullscreen_fg_for_pet'), 'stash31 门只查同步前台全屏');
ok(!gateFn.includes('stored'), 'stash31 不再靠存句柄降层');
ok(gateFn.includes('yield_below_hwnd(pet_hwnd, fg)'), 'stash31 只降到当前前台全屏窗正下方');
ok(gateFn.indexOf('yield_below_hwnd(pet_hwnd, fg);') < gateFn.indexOf('return true;'), 'stash31 让位后才 return 挡抬升');
// 四个抬升入口同口径且门在抬升之前
const ensurePin = slice(win, 'pub fn ensure_pin_topmost', 'pub fn force_pin_topmost');
ok(ensurePin.includes('if yield_below_fullscreen(pet_hwnd)'), 'ensure_pin 过让位门');
ok(ensurePin.indexOf('yield_below_fullscreen') < ensurePin.indexOf('raise_topmost_pair_ex'), 'ensure 门在抬升前');
const forcePin = slice(win, 'pub fn force_pin_topmost', 'fn raise_topmost_pair_ex');
ok(forcePin.includes('if yield_below_fullscreen(pet_hwnd)'), 'force_pin 过让位门');
ok(forcePin.indexOf('yield_below_fullscreen') < forcePin.indexOf('raise_topmost_pair_ex'), 'force 门在抬升前');
const ensureAbove = slice(win, 'pub fn ensure_above_taskbar(', 'fn schedule_taskbar_recheck');
ok(ensureAbove.includes('if yield_below_fullscreen(pet_hwnd)'), 'ensure_above_taskbar 过让位门');
ok(ensureAbove.indexOf('yield_below_fullscreen') < ensureAbove.indexOf('raise_drag_out_layer(pet_hwnd)'), 'ensure_above 门在拖出保层前');
const dragOut = slice(win, 'fn raise_drag_out_layer', 'pub fn set_drag_out_active');
ok(dragOut.includes('if yield_below_fullscreen(pet_hwnd)'), 'raise_drag_out_layer 过让位门');
ok(dragOut.indexOf('yield_below_fullscreen') < dragOut.indexOf('raise_topmost_pair_ex'), 'drag_out 门在抬升前');

// ---------- B 第5项：句柄注销/名单对齐 ----------
const destroyed = slice(lib, 'if let tauri::WindowEvent::Destroyed = event', 'if let tauri::WindowEvent::Moved');
ok(destroyed.includes('platform::unregister_aux_topmost(hwnd.0 as isize)'), 'Destroyed 注销 aux');
ok(destroyed.indexOf('unregister_aux_topmost') < destroyed.indexOf('window.label().starts_with("pet")'), 'Destroyed 无条件注销在 label 分支之前（覆盖 sysinfo/stash）');
ok((destroyed.match(/unregister_aux_topmost/g) || []).length === 1, 'Destroyed 只注销一次无重复分支');
const closeReq = slice(lib, 'if let tauri::WindowEvent::CloseRequested', 'if let tauri::WindowEvent::Focused(false)');
ok(closeReq.includes('window.label() == "sysinfo"'), 'sysinfo CloseRequested 分支在位');
const sysClose = closeReq.slice(closeReq.indexOf('"sysinfo"'), closeReq.indexOf('"panel"'));
ok(sysClose.includes('api.prevent_close()') && sysClose.includes('sysinfo_close(window.app_handle().clone())'), 'sysinfo prevent_close+hide 与抽屉对齐');
ok((win.match(/ours\(overlay\)/g) || []).length === 1, 'fx/sock overlay 抬升循环验 ours（stash32 relift_pet_overlays 单源一处）');
const unregPet = slice(win, 'pub fn unregister_pet_hwnd', 'fn is_pet_hwnd');
ok(unregPet.includes('PET_HWND.load') && unregPet.includes('PET_HWND.store(0'), 'unregister_pet_hwnd 清 PET_HWND');
const shell = zlo; // stash32 SHELL_CLASS 名单移 zorder_logic.rs 单源
const sysOverlay = slice(win, 'pub fn foreground_is_system_overlay', 'pub fn foreground_hwnd');
ok(sysOverlay.includes('is_z_yield_class(&class_of(fg))'), 'foreground_is_system_overlay 走 zorder 名单单源');
for (const cls of ['Xaml_WindowedPopupClass', 'NotifyIconOverflowWindow', 'TaskListThumbnailWnd', 'TaskListOverlayWnd', '#32768']) {
  ok(shell.includes(`"${cls}"`), `zorder 名单含 ${cls}`);
}
ok(win.includes('is_z_overlay_exempt_class'), 'stash31 LOWERTOP豁免名单恢复在用');
ok(!lib.includes('is_z_overlay_exempt_class'), '豁免名单只在win.rs');

// ---------- C 第6项：拖出 yield_below + owned 前台模态 ----------
ok(!dragOut.includes('yield_below != 0'), 'stash31 拖出不再降层');
ok(!dragOut.includes('SetWindowPos(pet_hwnd, yield_below'), 'stash31 拖出只抬不降');
ok(dragOut.includes('raise_topmost_pair_ex'), 'stash31 拖出保层抬升在位');
ok(!zlo.includes('is_yield_below_candidate'), 'zorder 死表 is_yield_below_candidate 已删');

// ---------- D 第7/8项：截图抬宠（stash30 改口径：编辑期隐藏活体） ----------
// stash29 抬全部 pet* 到编辑窗之上导致冻结图+活体双影（stash30 图一），
// 现编辑期隐藏活体、关窗恢复，不再有 raise_all_pets_topmost。
ok(!lib.includes('raise_all_pets_topmost'), 'stash30 抬宠共用函数已移除（双影根因）');
ok(lib.includes('fn hide_pets_for_shot(app: &AppHandle)') && lib.includes('fn restore_pets_after_shot(app: &AppHandle)'), 'stash30 隐藏/恢复活体共用函数在位');
const startShot = slice(lib, 'async fn start_shot', 'fn take_shot_data');
ok(startShot.includes('hide_pets_for_shot(&app)'), 'start_shot 抓屏后隐藏活体');
ok(startShot.indexOf('capture_screen') < startShot.indexOf('hide_pets_for_shot(&app)'), '先抓屏定格再隐藏（冻结图含桌宠单只）');
const saveShot = slice(lib, 'async fn save_shot_file', 'async fn copy_image');
ok(!saveShot.includes('raise_all_pets') && saveShot.includes('活体桌宠仍隐藏'), '保存对话框恢复不抬活体（编辑未结束）');
ok(saveShot.indexOf('let picked = picked.map_err') > 0, '保存对话框错误返回路径在位（stash27口径保持）');

// ---------- E 第9项：reassert NOACTIVATE ----------
const reassert = slice(win, 'pub fn reassert_topmost_no_show', 'pub fn bring_topmost_no_activate');
ok(reassert.includes('SWP_NOACTIVATE'), 'reassert_topmost_no_show flags 含 NOACTIVATE');
ok(!reassert.includes('SetForegroundWindow(hwnd)') && !reassert.includes('SWP_SHOWWINDOW'), 'reassert 不抢前台不显示');

// ---------- F 第10项：panel/calibrator 延迟重申无 SHOW 变体 ----------
const noShow = slice(win, 'fn bring_window_to_front_ex', 'pub fn foreground_is_system_overlay');
ok(noShow.includes('if show { SWP_SHOWWINDOW } else { 0 }'), '无SHOW变体 flags 不带 SHOWWINDOW（bring_window_to_front_ex 单源）');
ok(noShow.includes('if show && IsIconic(hwnd) != 0'), '无SHOW变体不做 SW_RESTORE（仅 show 路径）');
ok(noShow.includes('!show && (IsWindow(hwnd) == 0 || IsIconic(hwnd) != 0 || IsWindowVisible(hwnd) == 0)'), '入口再查 IsIconic/IsWindowVisible 返回');
ok(noShow.indexOf('IsIconic') < noShow.indexOf('SetWindowPos'), '入口检查在抬层之前');
ok(win.includes('bring_window_to_front_ex(hwnd, false)'), 'no_show 入口传 show=false');
const sched = slice(lib, 'fn schedule_front_reassert', 'async fn open_panel');
ok(sched.includes('platform::bring_window_to_front_no_show(h)'), '延迟重申 panel/calibrator 走无SHOW变体');
ok(!sched.includes('platform::bring_window_to_front(h)'), '延迟重申不再走带SHOW旧路径');
ok(mac.includes('bring_window_to_front_no_show'), 'mac 桩在位');
ok(lib.includes('pub fn bring_window_to_front_no_show(_hwnd: isize) {}'), '非Windows桩在位');
// 首次打开仍可恢复最小化（口径不变，不误伤）
const bringFront = slice(win, 'pub fn bring_window_to_front(', 'pub fn bring_window_to_front_no_show');
ok(bringFront.includes('bring_window_to_front_ex(hwnd, true)'), '首次打开 bring_window_to_front 走 show=true 恢复最小化');

// 第1/4项干净路径未动口径（回归护栏）
ok(win.includes('fullscreen_fg_for_pet'), 'stash31 全屏只认同步前台');
ok((win.match(/is_fullscreen_style\(/g)||[]).length>=1, 'stash31 最大化带粗边框非全屏');

console.log(`test_stash29: ${count()} assertions ok`);
