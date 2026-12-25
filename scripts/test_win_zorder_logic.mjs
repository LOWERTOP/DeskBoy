// 回归测试：Win10/Win11 兼容性修复与全屏置顶/任务栏遮挡保护联动逻辑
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

// 1. 全屏置顶开启时禁用任务栏遮挡保护调整，且不覆盖已保存的值
ok(setup.includes('id="taskbar-guard-row"'), '设置页有 taskbar-guard-row 容器');
ok(setup.includes("switchHtml(p.taskbar_guard !== 0, 'taskbar_guard', p.pin_topmost !== 0)"), 'pin_topmost 开启时任务栏遮挡保护开关初始 disabled');
ok(setup.includes("if (tag === 'pin_topmost')"), '切换 pin_topmost 时动态联动禁用状态');
ok(setup.includes("sw.disabled = pinned;"), '切换 pin_topmost 即时更新 switch.disabled');
ok(!/PS\.cfg\.pet\.taskbar_guard\s*=/.test(setup), '切换 pin_topmost 不覆写用户保存的 taskbar_guard 配置');
ok(store.includes("if (el.disabled || el.getAttribute('aria-disabled') === 'true') return;"), 'bindSwitches 拦截 disabled 开关点击');

// 2. 取消全屏置顶时不置于其他窗口/应用上方（Win32 + lib.rs 全链路）
ok(win.includes('pub fn demote_from_topmost(pet_hwnd: isize)'), 'win.rs 提供 demote_from_topmost');
ok(win.includes('fn is_normal_overlapping_window(cur: isize, pet_r: &Rect) -> bool'), 'win.rs 提供遮挡窗口检测');
ok(win.includes('fn scan_non_topmost_zorder(pet_hwnd: isize, pet_r: &Rect) -> NonTopmostScan'), 'win.rs 提供全 Z 序扫描');
ok(win.includes('if let Some(overlap) = scan.top_overlap'), '存在遮挡窗口时无条件撤下 TOPMOST 并让位');
ok(win.includes('if guard && scan.intersects_taskbar'), '仅无应用遮挡且与任务栏重叠时抬到任务栏上方');
ok(win.includes('pub fn set_pet_dragging(on: bool)'), 'win.rs 跟踪拖拽状态避免拖拽中沉底');
ok(lib.includes('platform::demote_from_topmost(hwnd.0 as isize);'), 'save_config 关闭 pin_topmost 时立即降层');
ok(lib.includes('platform::demote_from_topmost(pet_hwnd);'), '启动时若 pin_topmost 为关立即降层');
ok(lib.includes('let _ = window.set_always_on_top(pin_top);'), 'show_pet 遵循 pin_topmost');
ok(lib.includes('let _ = win.set_always_on_top(pin_top);'), 'set_pets_hidden / single_instance 遵循 pin_topmost');
ok(lib.includes('.always_on_top(pin_top)'), 'set_instances 创建副宠遵循 pin_topmost');
const hideBlock = lib.slice(lib.indexOf('fn hide_panel_restore'), lib.indexOf('fn validate_summon_path'));
ok(!hideBlock.includes('w.set_always_on_top(true);'), 'hide_panel_restore 不再无条件置顶');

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
ok(win.includes('(dr.right - dr.left) >= 200 && (dr.bottom - dr.top) >= 200'), 'WorkerW 桌面层判定过滤过小辅助窗口');

console.log(`test_win_zorder_logic: ${n} assertions passed`);
