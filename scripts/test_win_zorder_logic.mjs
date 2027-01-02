// 回归测试：Win10/Win11 兼容性、全屏置顶/任务栏遮挡保护与吸附窗口层级联动逻辑

import { harness } from './test_harness.mjs';
const { ok, read, count } = harness();

const win = read('src-tauri/src/win.rs');
const lib = read('src-tauri/src/lib.rs');
const updater = read('src-tauri/src/updater.rs');
const setup = read('src/js/panel/page_setup.js');
const store = read('src/js/panel/store.js');
const panelIndex = read('src/js/panel/index.js');
const bridge = read('src/js/bridge.js');
const petState = read('src/js/pet/state.js');
const petSeat = read('src/js/pet/seat.js');
const petPhysics = read('src/js/pet/physics.js');
const petMain = read('src/js/pet/main.js');
const zlogic = read('src-tauri/src/zorder_logic.rs');

// 1. 全屏置顶开启时禁用任务栏遮挡保护调整，且不覆盖已保存的值
ok(setup.includes('id="taskbar-guard-row"'), '设置页有 taskbar-guard-row 容器');
ok(setup.includes("switchHtml(p.taskbar_guard !== 0, 'taskbar_guard', p.pin_topmost !== 0)"), 'pin_topmost 开启时任务栏遮挡保护开关初始 disabled');
ok(setup.includes("if (tag === 'pin_topmost')"), '切换 pin_topmost 时动态联动禁用状态');
ok(setup.includes("sw.disabled = pinned;"), '切换 pin_topmost 即时更新 switch.disabled');
ok(!/PS\.cfg\.pet\.taskbar_guard\s*=/.test(setup), '切换 pin_topmost 不覆写用户保存的 taskbar_guard 配置');
ok(store.includes("if (el.disabled || el.getAttribute('aria-disabled') === 'true') return;"), 'bindSwitches 拦截 disabled 开关点击');

// 2. 取消全屏置顶：不强行沉底、任务栏遮挡保护正常生效、全屏自动让位、吸附窗口仅高于目标窗口
ok(win.includes('pub fn demote_from_topmost(pet_hwnd: isize)'), 'win.rs 提供 demote_from_topmost');
ok(win.includes('fn place_just_above(pet_hwnd: isize, target_hwnd: isize) -> bool'), 'win.rs 提供精确吸附层置上函数');
ok(win.includes('fn is_pet_monitor_fullscreen(pet_hwnd: isize) -> bool'), 'win.rs 按桌宠所在显示器判定全屏');
ok(win.includes('fn intersects_visible_taskbar(pet_hwnd: isize, pet_r: &Rect) -> (bool, bool)'), 'win.rs 独立扫描任务栏重叠（不受后台浏览器/IDE干扰）');
ok(win.includes('SetWindowPos(pet_hwnd, HWND_TOP, 0, 0, 0, 0, flags);'), '开始拖拽时抬到普通层顶部且不抢 TOPMOST');
ok(win.includes('if PET_DRAGGING.load(Ordering::Relaxed)'), '拖拽途中不干扰层级，松手不强行沉底');
ok(win.includes('intersects_visible_taskbar(pet_hwnd, &pet_r)'), 'stash31 任务栏重叠扫描保留（单决策）');
ok(!win.includes('set_notopmost_behind(pet_hwnd, if dragging'), '移除导致松手沉底的轮询强压逻辑');
ok(win.includes('pub fn set_pet_dragging(pet_hwnd: isize, on: bool)'), 'win.rs 按句柄跟踪拖拽并抬升普通层顶部');
ok(win.includes('pub fn set_dock_target(pet_hwnd: isize, target_hwnd: isize)'), 'win.rs 按句柄记录吸附窗口');
ok(lib.includes('fn set_dock_target(window: WebviewWindow, state: State<AppState>, hwnd: i64)'), 'lib.rs 暴露 set_dock_target 命令');
ok(!lib.includes('platform::set_fullscreen') && !win.includes('fn set_fullscreen'), 'stash32 全屏状态符号已删（同步判定单源）');
ok(lib.includes('platform::clear_dock_targets();'), '关闭 follow 时清理吸附目标');
ok(lib.includes('platform::demote_from_topmost(hwnd.0 as isize);'), 'save_config 关闭 pin_topmost 时立即降层');
ok(lib.includes('platform::demote_from_topmost(pet_hwnd);'), '启动时若 pin_topmost 为关立即降层');
ok(lib.includes('set_window_topmost(&window, pin_top);'), 'show_pet 遵循 pin_topmost（set_window_topmost 单源）');
ok(lib.includes('set_window_topmost(&win, pin_top);'), 'set_pets_hidden / single_instance 遵循 pin_topmost（set_window_topmost 单源）');
ok(lib.includes('.always_on_top(pin_top)'), 'set_instances 创建副宠遵循 pin_topmost');
const hideBlock = lib.slice(lib.indexOf('fn hide_panel_restore'), lib.indexOf('fn validate_summon_path'));
ok(!hideBlock.includes('w.set_always_on_top(true);'), 'hide_panel_restore 不再无条件置顶');

// 前端吸附目标同步接线
ok(bridge.includes("voidInvoke('set_dock_target'"), 'bridge.js 调用 set_dock_target');
ok(petState.includes('export function syncDockTarget()'), 'pet/state.js 导出 syncDockTarget');
ok(petSeat.includes('syncDockTarget();'), 'pet/seat.js 落座同步吸附窗口');
ok(petPhysics.includes('syncDockTarget();'), 'pet/physics.js 拖拽吸附/脱离同步吸附窗口');
ok(petMain.includes('syncDockTarget();'), 'pet/main.js 应用配置同步吸附窗口');

// 3. Win10 / Win11 审查问题修复
ok(win.includes('let placeholder = if r.contains("Background") { "%V\\\\." } else { "%1" };'), 'set_summon_menu 修复盘符根目录引号转义');
ok(lib.includes('val.strip_suffix("\\\\.")'), 'summon_arg 规范化尾部 \\.');
ok(zlogic.includes('"TopLevelWindowForOverflowXamlIsland"') && zlogic.includes('"XamlExplorerHostIslandWindow"'), '补齐 Win11 浮层类名豁免（名单单源 zorder_logic.rs）');
const shellBlock = zlogic; // stash32 SHELL_CLASS 名单移 zorder_logic.rs 单源
ok(!shellBlock.includes('"Tauri Window"'), 'shell 名单移除泛化的 Tauri Window');
ok(shellBlock.includes('"TopLevelWindowForOverflowXamlIsland"'), 'shell 名单包含 Win11 托盘溢出窗口');
ok(win.includes('let flags = if reassert {'), 'raise_topmost_pair_ex reassert 去掉 SWP_ASYNCWINDOWPOS');
ok(lib.includes('if !restored_aux {'), 'set_pets_hidden 恢复面板/角色助手时不抢走焦点');
ok(lib.includes('async fn copy_image(') && lib.includes('spawn_blocking(move ||'), 'copy_image 改为异步 spawn_blocking');
ok(updater.includes('pub fn http_client_builder('), 'updater 暴露可复用代理客户端构建器');
ok(win.includes('crate::updater::http_client_builder(timeout)'), 'install_webview2 复用代理配置');
ok(lib.includes('updater::set_proxy(proxy_mode, proxy_url);'), 'ensure_webview2 前预加载代理配置');
ok(win.includes('is_fullscreen_style('), 'stash30 foreground_info 全屏走纯逻辑（最大化带粗边框非全屏）');
ok(panelIndex.includes("applyDprZoom._mql.removeEventListener('change', applyDprZoom._onResize)"), 'applyDprZoom 跨多屏 DPR 变化时重建监听');

// 4. stash31：置顶回退 LOWERTOP 单决策（kaiwen stash30 沉底/跑网页后）
// stash23-30 四层（pin菜单不让位/普通层天花板/下方让位降层/全屏标志
// 保持让位）已删；正常路径只抬不降，唯一降层=前台真全屏+关pin demote。
// 已删符号负断言收敛在 test_stash31 一处守（stash32）
const ensure = win.slice(win.indexOf('pub fn ensure_above_taskbar('), win.indexOf('fn schedule_taskbar_recheck'));
ok(!ensure.includes('HWND_NOTOPMOST') && !ensure.includes('set_notopmost_only'), 'stash31 pin关正常路径永不降层');
ok(ensure.includes('menu_above') && ensure.includes('preview_hwnd') && ensure.includes('raise_topmost_pair_ex'),
  'stash31 菜单让位/预览单独让/被遮挡抬TOPMOST');
const pinFn = win.slice(win.indexOf('pub fn ensure_pin_topmost'), win.indexOf('pub fn force_pin_topmost'));
ok(pinFn.includes('is_native_menu_class(&cls)') && pinFn.includes('is_z_overlay_exempt_class'), 'stash31 pin开恢复LOWERTOP菜单豁免（is_native_menu_class 单源）');
ok(zlogic.includes('is_fullscreen_style') && zlogic.includes('is_taskbar_preview_class'), 'zorder_logic 保留全屏/预览纯判定');
ok(setup.includes('关闭后保持在普通窗口之上，遇到全屏应用、开始菜单自动让位'), '设置页说明与行为一致');
console.log(`test_win_zorder_logic: ${count()} assertions passed`);
