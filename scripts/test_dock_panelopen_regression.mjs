// 回归测试：桌面端设置面板打开/最小化时不得冻结窗口吸附与最大化跌落任务栏
// 同时校验 follow 开启后同步 DOCK_TARGETS 与拖拽结束立即协调 Z 序
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = p => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };

const seat = read('src/js/pet/seat.js');
const seatMirror = read('android/app/src/main/assets/pet/js/pet/seat.js');
const main = read('src/js/pet/main.js');
const mainMirror = read('android/app/src/main/assets/pet/js/pet/main.js');
const lib = read('src-tauri/src/lib.rs');

// 1. 静态守卫与镜像同步
ok(seat === seatMirror, 'seat.js 与 Android 镜像必须一致');
ok(main === mainMirror, 'main.js 与 Android 镜像必须一致');
ok(seat.includes('(bridge.isAndroid() && S.panelOpen)'),
  'applySeat 仅在 Android 面板停靠期间屏蔽吸附，不得冻结桌面端');
ok(!seat.includes('|| S.panelOpen ||'),
  'applySeat 不得无条件使用 S.panelOpen 屏蔽桌面端吸附与最大化跌落');

// 2. 开启 follow 落盘后强制重同步 dock 目标，避免与 Rust follow_on 更新竞态
const followSyncIdx = main.indexOf("if (petChanged('follow') && S.cfg.pet.follow && bridge.isDesktop())");
const persistIdx = main.indexOf('await persist();', main.indexOf("case 'apply':"));
ok(followSyncIdx > persistIdx && persistIdx > 0,
  'follow 开启后必须在 await persist() 完成（Rust follow_on 已更新）后再重同步 dock 目标');
const followBlock = main.slice(followSyncIdx, followSyncIdx + 360);
ok(followBlock.includes('S._dockSent = -1;') && followBlock.includes('syncDockTarget();'),
  'follow 开启后清除 _dockSent 缓存并立即调用 syncDockTarget()');
ok(followBlock.includes('!S.panelOpen && !S.dragging && !S.phys && !S.snapHold'),
  'follow 开启时仅在非面板/非拖拽/非抛飞/非手动吸附保持下调用 requestSeat()');

// 3. 拖拽结束立即协调非全屏置顶模式下的吸附/任务栏层级
const dragFn = lib.slice(lib.indexOf('fn set_dragging('), lib.indexOf('fn show_pet('));
ok(dragFn.includes('if !any_dragging && pet_hwnd != 0 && !state.pin_topmost.load(Ordering::Relaxed)'),
  'set_dragging 结束拖拽时立即补一次 ensure_above_taskbar');
ok(dragFn.includes('platform::ensure_above_taskbar(pet_hwnd, None, platform::taskbar_guard());'),
  'set_dragging 结束拖拽调用 ensure_above_taskbar 应用吸附层级');

// 4. 行为模拟：桌面端面板打开状态下「选中窗口吸附」与「手动吸附后最大化跌落任务栏」
function simulateApplySeat({ isAndroid, panelOpen, follow, attached, snapHold, seatRect, y, bottom, wkY, anchorY, headTopY, s = 1 }) {
  if (isAndroid && panelOpen) return { blocked: true, attached, y, fall: false };
  if (!follow) return { blocked: true, attached, y, fall: false };
  const hold = snapHold ? { ...snapHold } : null;
  if (hold && !seatRect.gone) {
    if (seatRect.is_taskbar) {
      if (hold.kind === 'window') return { blocked: true, attached, y, fall: false };
    } else if (seatRect.id && seatRect.id === hold.id) {
      hold.fgId = seatRect.id;
    } else if (seatRect.id && seatRect.id === hold.fgId) {
      return { blocked: true, attached, y, fall: false };
    }
  }
  let ty = bottom;
  let seatedWindow = false;
  if (!seatRect.is_taskbar) {
    const y0 = Math.round(seatRect.y - anchorY);
    if (y0 + headTopY >= Math.round(wkY) - Math.round(8 * s)) {
      ty = Math.min(y0, bottom);
      seatedWindow = ty < bottom - 1;
    }
  }
  const wasOnWindow = !!(attached && attached.kind === 'window');
  const nextAttached = seatedWindow ? { kind: 'window', id: seatRect.id } : { kind: 'taskbar' };
  const fall = wasOnWindow && ty - y > 24 * s && Math.abs(ty - bottom) < 2;
  return { blocked: false, attached: nextAttached, y: ty, fall };
}

// 4a. 桌面端面板开着 + 选中普通窗口 (y=260) -> 正常吸附
const r1 = simulateApplySeat({
  isAndroid: false, panelOpen: true, follow: true,
  attached: { kind: 'taskbar' }, snapHold: null,
  seatRect: { id: 101, x: 200, y: 260, w: 900, h: 600, is_taskbar: false, gone: false },
  y: 792, bottom: 792, wkY: 0, anchorY: 240, headTopY: 80,
});
ok(!r1.blocked && r1.attached.kind === 'window' && r1.attached.id === 101 && r1.y === 20,
  '桌面端设置面板打开时选中窗口仍应正常吸附');

// 4b. 桌面端面板开着 + 手动吸附窗口 101 后最大化 (y=0) -> 触发自由落体跌落任务栏
const r2 = simulateApplySeat({
  isAndroid: false, panelOpen: true, follow: true,
  attached: { kind: 'window', id: 101 },
  snapHold: { kind: 'window', id: 101, fgId: 99 },
  seatRect: { id: 101, x: 0, y: 0, w: 1920, h: 1032, is_taskbar: false, gone: false },
  y: 20, bottom: 792, wkY: 0, anchorY: 240, headTopY: 80,
});
ok(!r2.blocked && r2.attached.kind === 'taskbar' && r2.fall === true && r2.y === 792,
  '桌面端面板打开/最小化时，手动吸附窗口最大化仍应跌落到任务栏');

// 4c. Android 端面板停靠期仍应暂停吸附
const r3 = simulateApplySeat({
  isAndroid: true, panelOpen: true, follow: true,
  attached: { kind: 'taskbar' }, snapHold: null,
  seatRect: { id: 101, x: 0, y: 260, w: 900, h: 600, is_taskbar: false, gone: false },
  y: 792, bottom: 792, wkY: 0, anchorY: 240, headTopY: 80,
});
ok(r3.blocked, 'Android 面板打开期间仍应暂停吸附');

console.log(`test_dock_panelopen_regression: ${n} assertions passed`);
