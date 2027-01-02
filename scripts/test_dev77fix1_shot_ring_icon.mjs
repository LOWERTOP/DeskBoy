// Dev.77-fix1 回归：①截图工具栏默认屏幕下方（工作区避任务栏）②圆环真图标+矢量兜底。
// ①根因：computeToolbarPosition 无选区 default-top 居中置顶，且 clamp 用整屏会压任务栏。
// ②根因：圆环图标是 emoji 📄 白纸（深底像空白、无 Segoe UI Emoji 兜底），无真图标提取。
import {
  computeToolbarPosition,
  computeOverlayHintPosition,
  monitorWorkRect
} from '../src/js/shared/shot_selection.js';
import {
  fallbackIconKind,
  shouldFetchPathIcon,
  pathIconCacheKey,
  decodePathIcon,
  isValidPathIcon
} from '../src/js/shared/ring_icon.js';

import { harness } from './test_harness.mjs';
const { ok, eq, read, count } = harness();

// ---------- ① 工具栏默认置底 + 工作区钳制 ----------
const bar = { width: 560, height: 42 };
// 1920x1080，底部任务栏 48px → 工作区高 1032
const monTaskbar = {
  left: 0, top: 0, width: 1920, height: 1080,
  work: { left: 0, top: 0, width: 1920, height: 1032 }
};
const def = computeToolbarPosition(null, bar, monTaskbar, null, 10);
eq(def.slot, 'default-bottom', '无选区槽位为 default-bottom');
eq(def.left, (1920 - 560) / 2, '无选区水平居中');
eq(def.top, 1032 - 42 - 12, '无选区贴工作区下方（任务栏上方）');
ok(def.top + bar.height <= 1032, '工具栏不压任务栏');

// 旧数据无 work：回退整屏，仍默认置底
const monPlain = { left: 0, top: 0, width: 1920, height: 1080 };
const defPlain = computeToolbarPosition(null, bar, monPlain, null, 10);
eq(defPlain.slot, 'default-bottom', '无 work 数据仍 default-bottom');
eq(defPlain.top, 1080 - 42 - 12, '无 work 数据贴整屏下方');
eq(monitorWorkRect(monPlain).height, 1080, '无 work 回退整屏');
eq(monitorWorkRect({ ...monPlain, work: { left: 0, top: 0, width: 0, height: 10 } }).height,
  1080, '坏 work 矩形回退整屏');
eq(monitorWorkRect(monTaskbar).height, 1032, '合法 work 生效');

// 顶部任务栏：工作区 top=48，无选区仍置底；有选区贴顶时工具栏不进任务栏
const monTopBar = {
  left: 0, top: 0, width: 1920, height: 1080,
  work: { left: 0, top: 48, width: 1920, height: 1032 }
};
eq(computeToolbarPosition(null, bar, monTopBar, null, 10).top, 48 + 1032 - 42 - 12,
  '顶部任务栏时默认置于工作区下方');
const selTop = { left: 400, top: 48, right: 1200, bottom: 200, width: 800, height: 152 };
// fix6：有选区吸附选区下方跟随（纠正 fix3 恒屏幕下方），鼠标逼近不跳上方
const selTopPos = computeToolbarPosition(selTop, bar, monTopBar, null, 10);
eq(selTopPos.slot, 'sel-bottom', '有选区吸附选区下方');
eq(selTopPos.top, 200 + 10, '选区下方 top = bottom + gap');
eq(selTopPos.left, 1200 - 560, '右缘对齐选区');
const dodged = computeToolbarPosition(selTop, bar, monTopBar,
  { x: 900, y: 215 }, 10);
eq(dodged.slot, 'sel-bottom', '鼠标逼近也不跳上方');
eq(dodged.top, selTopPos.top, '鼠标位置不影响跟随位置');
ok(dodged.top + bar.height <= 48 + 1032, '跟随位置不进任务栏');

// 选区贴任务栏下方放不下：改选区上方；无 work 时下方恰好放下仍在选区下方
const selBottom = { left: 400, top: 700, right: 1200, bottom: 1020, width: 800, height: 320 };
const posBottomSel = computeToolbarPosition(selBottom, bar, monTaskbar, null, 10);
eq(posBottomSel.slot, 'sel-top', '下方放不下（贴任务栏）才去选区上方');
eq(posBottomSel.top, 700 - 10 - 42, '上方 top 随选区 top');
ok(posBottomSel.top + bar.height <= 1032, '上方不压任务栏');
const posPlainSel = computeToolbarPosition(selBottom, bar, monPlain, null, 10);
eq(posPlainSel.slot, 'sel-bottom', '无 work 数据下方恰好放下仍吸附选区下方');
eq(posPlainSel.top, 1020 + 10, '无 work 数据 top = 选区 bottom + gap');

// 左侧任务栏：工作区 left=64，默认居中按工作区算、左钳制不进任务栏
const monLeftBar = {
  left: 0, top: 0, width: 1920, height: 1080,
  work: { left: 64, top: 0, width: 1856, height: 1080 }
};
const defLeft = computeToolbarPosition(null, bar, monLeftBar, null, 10);
eq(defLeft.left, Math.round(64 + (1856 - 560) / 2), '左侧任务栏时按工作区居中');
ok(defLeft.left >= 64, '工具栏不进左侧任务栏');

// 负坐标副屏 + 任务栏
const monNeg = {
  left: -1920, top: 0, width: 1920, height: 1080,
  work: { left: -1920, top: 0, width: 1920, height: 1032 }
};
const defNeg = computeToolbarPosition(null, bar, monNeg, null, 10);
eq(defNeg.left, -1920 + (1920 - 560) / 2, '负坐标副屏居中');
eq(defNeg.top, 1032 - 42 - 12, '负坐标副屏贴工作区下方');

// 提示条钳制在工作区：底部提示不进任务栏（避开默认置底的工具栏后去顶部）
const tip = computeOverlayHintPosition({ width: 360, height: 28 }, monTaskbar,
  [{ left: def.left, top: def.top, width: bar.width, height: bar.height }], 'bottom', 8);
ok(tip.top + 28 <= 1032, '#tip 不进任务栏');
ok(tip.top + 28 <= def.top || tip.top >= def.top + bar.height, '#tip 不与置底工具栏重叠');
const toast = computeOverlayHintPosition({ width: 200, height: 34 }, monTopBar, [], 'top', 8);
ok(toast.top >= 48, '#toast 不进顶部任务栏');
const tipPlain = computeOverlayHintPosition({ width: 360, height: 28 }, monPlain, [], 'bottom', 8);
eq(tipPlain.top, 1080 - 28 - 12, '无 work 数据 #tip 仍贴整屏下方（兼容）');

// 源码接线：Rust 下发 work_*、shot.js 映射 work + 定位后 visible、CSS 初始 hidden
const libRs = read('../src-tauri/src/lib.rs');
ok(libRs.includes('"work_x": m.work_x') && libRs.includes('"work_h": m.work_h'),
  'take_shot_data monitors 必须带 work_x/work_y/work_w/work_h');
const shotJs = read('../src/js/shot.js');
ok(shotJs.includes('m.work_x') && shotJs.includes('mon.work'), 'shot.js 映射带 work 矩形');
ok(shotJs.includes("bar.style.visibility = 'visible'"), 'positionUI 定位后工具栏 visible');
const shotCss = read('../src/css/shot.css');
ok(/#bar \{[^}]*visibility: hidden/.test(shotCss), 'shot.css #bar 初始 visibility hidden 防左上角闪烁');

// ---------- ② 圆环图标：矢量兜底选择 + 真图标数据校验 ----------
eq(fallbackIconKind('dir', 'C:\\Users'), 'folder');
eq(fallbackIconKind('folder', ''), 'folder');
eq(fallbackIconKind('file', 'C:\\a\\b.exe'), 'file');
eq(fallbackIconKind('file', 'C:\\a\\app.lnk'), 'file', 'lnk 兜底为 file（真图标优先）');
eq(fallbackIconKind('file', 'C:\\a\\site.url'), 'globe', '.url 兜底地球');
eq(fallbackIconKind('url', 'https://example.com'), 'globe');
eq(fallbackIconKind('add', ''), 'plus');
eq(fallbackIconKind(undefined, undefined), 'file', '坏输入也有兜底，绝不空白');
eq(fallbackIconKind('weird', 'https://x.com'), 'globe');

eq(shouldFetchPathIcon('file', 'C:\\a\\b.exe'), true);
eq(shouldFetchPathIcon('dir', 'D:\\docs'), true);
eq(shouldFetchPathIcon('file', 'C:\\a\\site.url'), true, '.url 取真图标');
eq(shouldFetchPathIcon('url', 'https://example.com'), false, '网址不取本地图标');
eq(shouldFetchPathIcon('add', ''), false);
eq(shouldFetchPathIcon('file', '  '), false);
eq(shouldFetchPathIcon('file', 'https://example.com'), false);
eq(pathIconCacheKey('file', ' C:\\a\\b.exe '), 'C:\\a\\b.exe', '缓存键按路径');
eq(pathIconCacheKey('url', 'https://example.com'), null);

// 图标数据校验：合法数组 / base64 通过，坏数据拒绝（走矢量）
const rgba32 = new Array(32 * 32 * 4).fill(0);
rgba32[3] = 255; rgba32[0] = 200;
const decArr = decodePathIcon({ w: 32, h: 32, rgba: rgba32 });
ok(decArr && decArr.w === 32 && decArr.data.length === 32 * 32 * 4, '合法数组图标解码');
eq(decArr.data[0], 200);
const b64 = Buffer.from(rgba32).toString('base64');
ok(isValidPathIcon({ w: 32, h: 32, rgba: b64 }), '合法 base64 图标通过');
eq(decodePathIcon(null), null);
eq(decodePathIcon({ w: 32, h: 32, rgba: [1, 2, 3] }), null, '长度不对拒绝');
eq(decodePathIcon({ w: 0, h: 32, rgba: [] }), null, '尺寸非法拒绝');
eq(decodePathIcon({ w: 999, h: 999, rgba: [] }), null, '超大尺寸拒绝');
eq(decodePathIcon({ w: 2, h: 2, rgba: new Array(16).fill(0) }), null, '全透明拒绝（等于空白）');
eq(decodePathIcon({ w: 2, h: 2, rgba: '!!!not-base64!!!' }), null, '坏 base64 拒绝');
const badVal = new Array(16).fill(0); badVal[3] = 255; badVal[0] = 999;
eq(decodePathIcon({ w: 2, h: 2, rgba: badVal }), null, '像素值越界拒绝');

// 源码接线：Rust 命令、fx 真图标+矢量（无 emoji）、ring items 带 path、panel 图标
ok(libRs.includes('async fn get_path_icon') && libRs.includes('get_path_icon,'),
  'lib.rs 必须注册 get_path_icon 命令');
ok(libRs.includes('platform::path_icon_rgba'), 'get_path_icon 走 platform 提取');
const winRs = read('../src-tauri/src/win.rs');
ok(winRs.includes('SHGetFileInfoW') && winRs.includes('SHGFI_ICON') && winRs.includes('SHGFI_LARGEICON'),
  'win.rs 用 SHGetFileInfoW SHGFI_ICON|SHGFI_LARGEICON 提取');
ok(winRs.includes('DestroyIcon'), 'HICON 必须 DestroyIcon 释放');
const fxJs = read('../src/js/fx.js');
ok(!fxJs.includes('KIND_ICON') && !fxJs.includes('📄'), 'fx.js 不再用 emoji 图标');
ok(fxJs.includes('bridge.getPathIcon') && fxJs.includes('drawImage'),
  'fx.js 异步取真图标并 drawImage 显示');
ok(fxJs.includes('drawVectorIcon') && fxJs.includes('fallbackIconKind'),
  'fx.js 失败/未加载走矢量兜底');
ok(fxJs.includes('iconCache'), 'fx.js 图标按 path 缓存');
const ringJs = read('../src/js/pet/ring.js');
ok(/kind,\s*\n\s*\/\/ path/.test(ringJs) || ringJs.includes('path,'),
  'ring.js items 带 path 供取图标');
const pageRing = read('../src/js/panel/page_ring.js');
ok(pageRing.includes('ring-ico') && pageRing.includes('getPathIcon'),
  'panel 圆环列表显示图标（真图标替换矢量兜底）');
const bridgeJs = read('../src/js/bridge.js');
ok(bridgeJs.includes("tryInvoke('get_path_icon'"), 'bridge 暴露 getPathIcon');

console.log(`test_dev77fix1_shot_ring_icon: ${count()} assertions passed`);
