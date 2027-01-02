// stash33：暂存抽屉按入口定位——快捷键在光标附近，其余贴可见像素。
import { stashDrawerPlacement } from '../src/js/shared/stash_logic.js';
import { harness } from './test_harness.mjs';
const { ok, read, count } = harness();

const work = { x: 0, y: 0, w: 1920, h: 1040 }; // 含任务栏扣除
const drawer = { w: 340, h: 480 };
const pet = { x: 1600, y: 600, w: 200, h: 300 };

// 入口×定位矩阵
let p = stashDrawerPlacement(pet, drawer, work, 6, 'hotkey', { x: 500, y: 300 });
ok(p.x === 512 && p.y === 312, 'hotkey：光标右下偏移 12');
p = stashDrawerPlacement(pet, drawer, work, 6, 'hotkey', { x: 1850, y: 300 });
ok(p.x === 1850 - 12 - 340 && p.y === 312, 'hotkey 右溢出翻左');
p = stashDrawerPlacement(pet, drawer, work, 6, 'hotkey', { x: 500, y: 1000 });
ok(p.x === 512 && p.y === 1000 - 12 - 480, 'hotkey 下溢出翻上（不盖任务栏）');
p = stashDrawerPlacement(pet, drawer, work, 6, 'hotkey', { x: 1919, y: 1039 });
ok(p.x + drawer.w <= work.x + work.w && p.y + drawer.h <= work.y + work.h
  && p.x >= work.x && p.y >= work.y, 'hotkey 角落钳制工作区内');
// 多屏：光标在副屏（负坐标工作区）
const work2 = { x: -1920, y: 0, w: 1920, h: 1040 };
p = stashDrawerPlacement(pet, drawer, work2, 6, 'hotkey', { x: -1000, y: 200 });
ok(p.x === -988 && p.y === 212, 'hotkey 副屏按光标屏定位');
// 非快捷键入口保持贴可见像素（右键/中键/圆环/托盘/面板均不传 hotkey）
for (const src of [null, 'right', 'middle', 'ring', 'tray']) {
  p = stashDrawerPlacement({ x: 100, y: 400, w: 220, h: 460 }, drawer, work, 6, src, { x: 500, y: 300 });
  ok(p.x === 100 + 220 + 6, `${src || '默认'}：贴可见像素右侧，不跟光标`);
}
// hotkey 但无光标坐标回退贴人物
p = stashDrawerPlacement({ x: 100, y: 400, w: 220, h: 460 }, drawer, work, 6, 'hotkey', null);
ok(p.x === 326, 'hotkey 无光标回退贴人物');

// 接线：只有 stash-hotkey 入口传 'hotkey'，其余调用不传
const main = read('src/js/pet/main.js');
ok(main.includes("bridge.stashToggleDrawer(stashAnchorRect(), 'hotkey')"), '快捷键入口传 hotkey');
ok((main.match(/stashToggleDrawer\(stashAnchorRect\(\)\)/g) || []).length >= 2,
  '右键/中键入口不传 source（贴人物）');
const ring = read('src/js/pet/ring.js');
ok(ring.includes('bridge.stashToggleDrawer(stashAnchorRect())'), '圆环入口不传 source');
const bridge = read('src/js/bridge.js');
ok(bridge.includes("source: source || null"), 'bridge 透传 source');
// Rust 单函数分流，无新定位层
const lib = read('src-tauri/src/lib.rs');
ok(lib.includes('fn side_window_pos(app: &AppHandle, win_w: f64, win_h: f64, at_cursor: bool)'),
  'Rust 改现有 side_window_pos 按入口分流');
ok(lib.includes('source.as_deref() == Some("hotkey")'), 'Rust 仅 hotkey 走光标定位');
ok(lib.includes('open_stash_drawer(&app2, false)'), '托盘入口贴人物');
ok(!lib.includes('fn cursor_window_pos') && !lib.includes('fn stash_cursor_pos'),
  '无叠加的新定位函数');

console.log(`test_stash33 ok (${count()} assertions)`);
