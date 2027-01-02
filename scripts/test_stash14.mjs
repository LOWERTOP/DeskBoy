// stash14 冒烟：提示紧贴可见像素上方 + 原生 IDropTarget 拖入全链。
// 真实 OLE 注册/落点只能实机确认；本机验定位数学与接线完整性。
import { dropBadgePos, dropInAccept } from '../src/js/shared/stash_logic.js';

import { harness } from './test_harness.mjs';
const { ok, read, count } = harness();
const lib = read('src-tauri/src/lib.rs');
const win = read('src-tauri/src/win.rs');
const petMain = read('src/js/pet/main.js');

// ── 1. 气泡紧贴可见像素盒正上方 ──
{
  // 截图场景：人物在窗口右下、可见盒顶 y=380，气泡应贴在 380 上方几像素，
  // 不再飘到窗口上方远处（stash13 眼框锚点口径的回归）
  const pos = dropBadgePos({
    rect: { x: 120, y: 380, w: 90, h: 70 }, layW: 226, layH: 460,
    badgeW: 110, badgeH: 24, winW: 226, winH: 460,
  });
  ok(Math.abs((pos.top + 24) - (380 - 4)) < 0.01, '气泡底边距可见盒顶边 4px');
  ok(Math.abs(pos.left - (165 - 55)) < 0.01, '气泡水平居中于可见盒');
  // cssK 补偿：视口是逻辑尺寸 1.25 倍时同步缩放
  const pos2 = dropBadgePos({
    rect: { x: 60, y: 300, w: 100, h: 80 }, layW: 226, layH: 460,
    badgeW: 110, badgeH: 24, winW: 282.5, winH: 575,
  });
  ok(Math.abs((pos2.top + 24) - (300 * 1.25 - 4)) < 0.01, 'cssK 缩放下仍紧贴');
  // 可见盒贴顶：气泡不溢出上边
  const pos3 = dropBadgePos({
    rect: { x: 60, y: 10, w: 100, h: 80 }, layW: 226, layH: 460,
    badgeW: 110, badgeH: 24, winW: 226, winH: 460,
  });
  ok(pos3.top >= 2, '可见盒贴顶时气泡钳制窗口内');
}
ok(petMain.includes('visibleAnchorRect({ win: { x: 0, y: 0 }, lay, box: currentVisibleBox(), unit: 1 })'),
  '前端气泡定位用可见盒（抽屉锚点同源）');
ok(!petMain.includes('eyeTopAnchorNorm(now(), 0.5, 0.25)'), '不再用眼框锚点定位拖图气泡');

// ── 2. 原生 IDropTarget 全链接线 ──
ok(win.includes('IID_IDROPTARGET') && win.includes('RegisterDragDrop') && win.includes('RevokeDragDrop'),
  'win.rs 原生 IDropTarget 注册（先撤销 WebView 原目标）');
ok(win.includes('EnumChildWindows'), '父窗+全部子窗注册（WebView2 子窗盖满窗口）');
ok(win.includes('DragQueryFileW') && win.includes('ReleaseStgMedium'),
  'Drop 解析 CF_HDROP 文件清单并释放 medium');
ok(win.includes('data_has_hdrop') && win.includes('DROPEFFECT_COPY'),
  'DragEnter 只对 CF_HDROP 给复制效果');
ok(lib.includes('fn on_native_drop') && lib.includes('platform::set_drop_callback(on_native_drop)'),
  'lib.rs 原生落点回调入箱');
ok(lib.includes('register_native_drop(&handle, &w)'), '主宠启动注册原生拖放目标');
ok(lib.includes('run_on_main_thread(move || register_native_drop(&app2, &win2))'),
  '额外桌宠在 UI 线程注册');
ok(lib.includes('drop_hover_at') && lib.includes('<= 1200'),
  '落点把关：提示最近 1.2 秒亮过才入箱');
ok(lib.includes('"drop-result"') && petMain.includes("bridge.on('drop-result'"),
  '原生落点结果通知前端 OSD');
ok(lib.includes('drop-diag') && lib.includes('dev_overlay'),
  '开发者模式拖放诊断日志落 dazhuang.log');
ok(petMain.includes("bridge.on('tauri://drag-drop'"), 'WebView 事件保留兜底（去重防双入）');

// ── 3. 把关序列与前端同口径 ──
{
  let added = 0;
  const drop = (badgeOn, offAt, t, files) => {
    if (dropInAccept({ badgeOn, badgeOffAtMs: offAt, nowMs: t })) added += files;
  };
  drop(true, 0, 1000, 1);
  drop(false, 0, 2000, 3);
  ok(added === 1, '提示亮松手入、透明区松手不入');
}

console.log(`test_stash14 ok (${count()} assertions)`);
