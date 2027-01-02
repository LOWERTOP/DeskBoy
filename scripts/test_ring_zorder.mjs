// 圆环层级：托盘溢出展开/任务栏重抬瞬间，圆环层（fx）不被任务栏遮挡。
import { harness } from './test_harness.mjs';
const { ok, read, count } = harness();
const win = read('src-tauri/src/win.rs');
const zo = read('src-tauri/src/zorder_logic.rs');
ok(zo.includes('pub fn is_tray_overflow_class'), '托盘溢出类名单源');
ok(win.includes('is_taskbar_or_preview_class(&class_of(next))'), 'sync 幂等判定：任务栏在上不算居首，须重抬圆环层');
ok(/if tray_above \{\s*relift_pet_overlays\(\);/.test(win), '让位中托盘溢出：只抬圆环层、桌宠仍让位');
ok(win.includes('yield_below_fullscreen(pet_hwnd)'), '全屏让位口径不变');
console.log(`test_ring_zorder ok (${count()} assertions)`);
