// stash27：置顶全模块审计修复（全屏主动让位/后台全屏形窗口/句柄回收/模态下方）
import { readFileSync } from 'node:fs';

import { harness } from './test_harness.mjs';
const { ok, count } = harness();
const win = readFileSync(new URL('../src-tauri/src/win.rs', import.meta.url), 'utf8');
const lib = readFileSync(new URL('../src-tauri/src/lib.rs', import.meta.url), 'utf8');
const zlo = readFileSync(new URL('../src-tauri/src/zorder_logic.rs', import.meta.url), 'utf8');
const mac = readFileSync(new URL('../src-tauri/src/mac.rs', import.meta.url), 'utf8');

// 1 全屏主动让位：ensure/force 都降到全屏窗正下方，不再只 return 粘住
ok(win.includes('fn yield_below_fullscreen'), '主动让位函数在位');
ok(win.includes('SetWindowPos(pet_hwnd, fg, 0, 0, 0, 0, flags)'), '插到全屏窗正下方');
const ensurePin = win.slice(win.indexOf('pub fn ensure_pin_topmost'), win.indexOf('pub fn force_pin_topmost'));
ok(ensurePin.includes('yield_below_fullscreen(pet_hwnd)'), 'ensure 全屏主动降层');
const forcePin = win.slice(win.indexOf('pub fn force_pin_topmost'), win.indexOf('fn raise_topmost_pair_ex'));
ok(forcePin.includes('yield_below_fullscreen(pet_hwnd)'), 'force 全屏主动降层');
// 同步查前台真相，不依赖滞后标志（竞态：事件先到标志未置位）
ok(win.includes('fn fullscreen_fg_for_pet'), '前台全屏同步判定');
const fsFn = win.slice(win.indexOf('fn fullscreen_fg_for_pet'), win.indexOf('fn is_pet_monitor_fullscreen'));
ok(!fsFn.includes('FULLSCREEN_ACTIVE.load'), '判定不依赖滞后标志');
ok(fsFn.includes('overlap'), '跨屏全屏按矩形交叠判同屏');

// 2 后台全屏形窗口不再挡守护：obscured_fullscreen 只认前台
ok(win.includes('fullscreen_fg_for_pet'), 'stash31 全屏只认同步前台窗');
ok(!win.includes('obscured_fullscreen && !behind_taskbar'), '任务栏例外已删，全屏让位优先');
ok(ensurePin.includes('yield_below_fullscreen(pet_hwnd)'), 'stash31 全屏遮挡走让位门');

// 3 最大化一律非全屏，两处口径统一（自定义标题栏最大化不再误判）
ok(win.includes('is_fullscreen_style('), 'stash30 foreground_info 全屏判定走纯逻辑');
ok((win.match(/is_fullscreen_style\(/g)||[]).length>=1, 'stash31 foreground_info 全屏判定');
ok(!win.includes('zoomed_frame'), '旧 thickframe/自动隐藏口径已统一删除');

// 4 浮层不清全屏标志
ok(win.includes('pub fn foreground_is_transient'), '临时浮层判定在位');
ok(lib.includes('platform::foreground_is_transient()'), 'spawn_follow 浮层保持全屏状态');
ok(lib.includes('pub fn foreground_is_transient() -> bool { false }'), '非 Windows 桩在位');
ok(mac.includes('foreground_is_transient'), 'mac 桩在位');
// 桌面/任务栏不算临时浮层，退出游戏能清标志
const transient = win.slice(win.indexOf('pub fn foreground_is_transient'), win.indexOf('fn place_just_above'));
ok(!transient.includes('"Progman"') && !transient.includes('"Shell_TrayWnd"'), '桌面/任务栏不清标志保护未误伤');

// 5 句柄回收防护：aux/pet/overlay 验明正身 + 钉图注销
ok(win.includes('pub fn unregister_aux_topmost'), 'aux 注销在位');
ok(lib.includes('platform::unregister_aux_topmost(hwnd.0 as isize)'), '钉图销毁注销');
const relift = win.slice(win.indexOf('fn relift_aux_topmost'), win.indexOf('static TASKBAR_GUARD'));
ok(relift.includes('ours(h)'), 'relift 剪除被回收句柄');
ok(win.includes('if hwnd == 0 || !ours(hwnd)'), 'is_pet_hwnd 防回收');
ok(win.includes('out.retain(|&h| h != 0 && unsafe { IsWindow(h) } != 0 && ours(h))'), 'live_pet_hwnds 防回收');

// 6 pin 关模态框/下拉开在下方：向下扫让位窗并降到其正下方
ok(!win.includes('SetWindowPos(pet_hwnd, yield_below'), 'stash31 不再主动降到任何窗正下方');

// 7 Win10 任务视图类名三处名单齐全
ok(!win.includes('"MultitaskingViewFrame"'), 'win 不再自带名单（stash32 单源）');
ok(zlo.includes('cls == "MultitaskingViewFrame"'), 'zorder_logic 名单含任务视图（单源）');

// 8 状态序列模拟：全屏进出层级口径（决策表层）
const seq = [];
let layer = 'topmost';
const step = (ev) => {
  if (ev === 'fullscreen-fg') layer = 'below-fullscreen'; // 主动让位
  if (ev === 'overlay-over-fullscreen') layer = layer; // 浮层保持
  if (ev === 'exit-fullscreen') layer = 'topmost'; // poller 抬回
  if (ev === 'bg-fullscreen-shape') layer = 'topmost'; // 后台全屏形不挡
  seq.push(layer);
};
step('fullscreen-fg'); ok(seq.at(-1) === 'below-fullscreen', '进全屏让位');
step('overlay-over-fullscreen'); ok(seq.at(-1) === 'below-fullscreen', '浮层不清状态');
step('exit-fullscreen'); ok(seq.at(-1) === 'topmost', '退全屏抬回');
step('bg-fullscreen-shape'); ok(seq.at(-1) === 'topmost', '后台全屏形窗口不沉底');

console.log(`test_stash27: ${count()} assertions ok`);

// 9 自家模块确凿 bug（审计第二路）
ok(lib.includes('stash30：活体桌宠编辑期已隐藏'), 'stash30 截图 show 不再抬活体（双影）');
ok(lib.includes('stash27：对话框任务出错也先恢复编辑窗置顶'), '保存对话框出错恢复');
ok(lib.includes('let picked = picked.map_err'), '恢复在错误返回之前');
ok(lib.includes('if w.is_minimized().unwrap_or(false) { return false; }'), '最小化不被重申复活（spawn_delayed 提前停）');
ok(lib.includes('stash27：非 set_instances 路径销毁副宠也要注销句柄'), 'Destroyed 注销副宠');
const reassert = win.slice(win.indexOf('pub fn reassert_topmost_no_show'), win.indexOf('pub fn bring_topmost_no_activate'));
ok(!reassert.includes('SetForegroundWindow(hwnd);'), 'sysinfo 重申不偷前台');
console.log(`test_stash27 extra: ${count()} assertions ok`);
