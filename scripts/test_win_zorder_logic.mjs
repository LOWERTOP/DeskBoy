// 回归测试：Win10/Win11 兼容性、全屏置顶/任务栏遮挡保护与吸附窗口层级联动逻辑
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = p => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };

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
ok(win.includes('fn intersects_visible_taskbar(pet_hwnd: isize, pet_r: &Rect) -> (bool, bool, bool)'), 'win.rs 独立扫描任务栏重叠（不受后台浏览器/IDE干扰）');
ok(win.includes('SetWindowPos(pet_hwnd, HWND_TOP, 0, 0, 0, 0, flags);'), '开始拖拽时抬到普通层顶部且不抢 TOPMOST');
ok(win.includes('if PET_DRAGGING.load(Ordering::Relaxed)'), '拖拽途中不干扰层级，松手不强行沉底');
ok(win.includes('if guard && intersects'), '未吸附且开启任务栏保护时不受普通应用干扰正常置顶任务栏');
ok(!win.includes('set_notopmost_behind(pet_hwnd, if dragging'), '移除导致松手沉底的轮询强压逻辑');
ok(win.includes('pub fn set_pet_dragging(pet_hwnd: isize, on: bool)'), 'win.rs 按句柄跟踪拖拽并抬升普通层顶部');
ok(win.includes('pub fn set_dock_target(pet_hwnd: isize, target_hwnd: isize)'), 'win.rs 按句柄记录吸附窗口');
ok(lib.includes('fn set_dock_target(window: WebviewWindow, state: State<AppState>, hwnd: i64)'), 'lib.rs 暴露 set_dock_target 命令');
ok(lib.includes('platform::set_fullscreen(fullscreen);'), 'spawn_follow 同步全屏状态至 win.rs');
ok(lib.includes('platform::clear_dock_targets();'), '关闭 follow 时清理吸附目标');
ok(lib.includes('platform::demote_from_topmost(hwnd.0 as isize);'), 'save_config 关闭 pin_topmost 时立即降层');
ok(lib.includes('platform::demote_from_topmost(pet_hwnd);'), '启动时若 pin_topmost 为关立即降层');
ok(lib.includes('let _ = window.set_always_on_top(pin_top);'), 'show_pet 遵循 pin_topmost');
ok(lib.includes('let _ = win.set_always_on_top(pin_top);'), 'set_pets_hidden / single_instance 遵循 pin_topmost');
ok(lib.includes('.always_on_top(pin_top)'), 'set_instances 创建副宠遵循 pin_topmost');
const hideBlock = lib.slice(lib.indexOf('fn hide_panel_restore'), lib.indexOf('fn validate_summon_path'));
ok(!hideBlock.includes('w.set_always_on_top(true);'), 'hide_panel_restore 不再无条件置顶');

// 前端吸附目标同步接线
ok(bridge.includes("TAURI.core.invoke('set_dock_target'"), 'bridge.js 调用 set_dock_target');
ok(petState.includes('export function syncDockTarget()'), 'pet/state.js 导出 syncDockTarget');
ok(petSeat.includes('syncDockTarget();'), 'pet/seat.js 落座同步吸附窗口');
ok(petPhysics.includes('syncDockTarget();'), 'pet/physics.js 拖拽吸附/脱离同步吸附窗口');
ok(petMain.includes('syncDockTarget();'), 'pet/main.js 应用配置同步吸附窗口');

// 3. Win10 / Win11 审查问题修复
ok(win.includes('let placeholder = if r.contains("Background") { "%V\\\\." } else { "%1" };'), 'set_summon_menu 修复盘符根目录引号转义');
ok(lib.includes('val.strip_suffix("\\\\.")'), 'summon_arg 规范化尾部 \\.');
ok(win.includes('"TopLevelWindowForOverflowXamlIsland"') && win.includes('"XamlExplorerHostIslandWindow"'), '补齐 Win11 浮层类名豁免');
const shellBlock = win.slice(win.indexOf('const SHELL_CLASS'), win.indexOf('fn visual_rect'));
ok(!shellBlock.includes('"Tauri Window"'), 'SHELL_CLASS 移除泛化的 Tauri Window');
ok(shellBlock.includes('"TopLevelWindowForOverflowXamlIsland"'), 'SHELL_CLASS 包含 Win11 托盘溢出窗口');
ok(win.includes('let flags = if reassert {'), 'raise_topmost_pair_ex reassert 去掉 SWP_ASYNCWINDOWPOS');
ok(lib.includes('if !restored_aux {'), 'set_pets_hidden 恢复面板/角色助手时不抢走焦点');
ok(lib.includes('async fn copy_image(') && lib.includes('spawn_blocking(move ||'), 'copy_image 改为异步 spawn_blocking');
ok(updater.includes('pub fn http_client_builder('), 'updater 暴露可复用代理客户端构建器');
ok(win.includes('crate::updater::http_client_builder(timeout)'), 'install_webview2 复用代理配置');
ok(lib.includes('updater::set_proxy(proxy_mode, proxy_url);'), 'ensure_webview2 前预加载代理配置');
ok(win.includes('let auto_hide_tb =') && win.includes('IsZoomed(hwnd)'), 'foreground_info 降低自动隐藏任务栏下的全屏误判');
ok(panelIndex.includes("applyDprZoom._mql.removeEventListener('change', applyDprZoom._onResize)"), 'applyDprZoom 跨多屏 DPR 变化时重建监听');

console.log(`test_win_zorder_logic: ${n} assertions passed`);
