// 回归测试：Items 1-3 进程/窗口清理修复
// 1) PET_HWNDS / DOCK_TARGETS 在销毁 pet2..pet6 与 WindowEvent::Destroyed 时注销
// 2) fx 异常看门狗（区分普通 fx 90s 与圆环菜单 ring 180s / 按住延后 / 600s 硬上限）
// 3) WindowEvent::Destroyed 与 CloseRequested 复用 reset_sock_state / reset_fx_state / reset_shot_state
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

const libRs = read('src-tauri/src/lib.rs');
const winRs = read('src-tauri/src/win.rs');
const macRs = read('src-tauri/src/mac.rs');

// 1. unregister_pet_hwnd 存在并接通三端 + set_instances + Destroyed
assert.match(winRs, /pub fn unregister_pet_hwnd\(hwnd:\s*isize\)/, 'win.rs 应实现 unregister_pet_hwnd');
assert.match(winRs, /PET_HWNDS\.get\(\)[\s\S]*?IsWindow\(h\)\s*\}\s*!=\s*0\s*&&\s*ours\(h\)[\s\S]*?(?:DOCK_TARGETS\.get\(\)|set_dock_target\(hwnd,\s*0\))/, 'win.rs unregister_pet_hwnd 应同时清理 PET_HWNDS（含 ours 校验）与 DOCK_TARGETS');
assert.match(macRs, /pub fn unregister_pet_hwnd\(_hwnd:\s*isize\)\s*\{\}/, 'mac.rs 应提供 unregister_pet_hwnd stub');
assert.match(libRs, /pub fn unregister_pet_hwnd\(_hwnd:\s*isize\)\s*\{\}/, 'lib.rs 非 win/mac 平台 stub 应提供 unregister_pet_hwnd');

const setInstMatch = libRs.match(/async fn set_instances[\s\S]*?\n\}/);
assert.ok(setInstMatch, 'set_instances 应存在');
assert.match(
  setInstMatch[0],
  /platform::unregister_pet_hwnd\(hwnd\.0 as isize\);[\s\S]*?win\.destroy\(\)/,
  'set_instances 销毁 pet 窗口前应先注销 HWND'
);

// 2. fx 异常看门狗：常量、状态字段、ring 层区分与防误关仿真
assert.match(libRs, /const FX_IDLE_DESTROY_SECS:\s*u64\s*=\s*4;/);
assert.match(libRs, /const FX_WATCHDOG_SECS:\s*u64\s*=\s*90;/);
assert.match(libRs, /const FX_RING_WATCHDOG_SECS:\s*u64\s*=\s*180;/);
assert.match(libRs, /const FX_RING_POLL_SECS:\s*u64\s*=\s*15;/);
assert.match(libRs, /const FX_RING_HARD_CAP_SECS:\s*u64\s*=\s*600;/);
assert.match(libRs, /pub fx_last_active_ms:\s*AtomicU64,/);
assert.match(libRs, /pub fx_ring_active:\s*AtomicBool,/);
assert.match(libRs, /fn should_keep_fx_alive\(/);
assert.match(libRs, /fn spawn_fx_watchdog\(/);

const fxShowMatch = libRs.match(/async fn fx_show[\s\S]*?\n\}/);
assert.ok(fxShowMatch, 'fx_show 应存在');
assert.match(fxShowMatch[0], /spawn_fx_watchdog\(&app,\s*active_gen\);/, 'fx_show 成功后应启动看门狗');
assert.match(fxShowMatch[0], /schedule_fx_idle_destroy\(&app,\s*&state\);/, 'fx_show 异常分支应安排空闲销毁避免泄漏隐藏窗');

const fxSendMatch = libRs.match(/fn fx_send[\s\S]*?\n\}/);
assert.ok(fxSendMatch, 'fx_send 应存在');
assert.match(fxSendMatch[0], /if typ == "ring"[\s\S]*?fx_ring_active\.store\(true/, 'fx_send(ring) 应标记圆环活跃');
assert.match(fxSendMatch[0], /layer == "ring" \|\| layer\.is_empty\(\)[\s\S]*?fx_ring_active\.store\(false/, 'fx_send(clear ring/all) 应清除圆环活跃标记');
assert.match(fxSendMatch[0], /else if typ == "feed"[\s\S]*?fx_feed_active\.store\(true/, 'fx_send(feed) 应标记喂食层活跃');
assert.match(fxSendMatch[0], /layer == "feed" \|\| layer\.is_empty\(\)[\s\S]*?fx_feed_active\.store\(false/, 'fx_send(clear feed/all) 应清除喂食层活跃标记');
const fxHideMatch = libRs.match(/fn fx_hide[\s\S]*?\n\}/);
assert.ok(fxHideMatch, 'fx_hide 应存在');
assert.match(fxHideMatch[0], /fx_ring_active\.load\(Ordering::SeqCst\)\s*\|\|\s*state\.fx_feed_active\.load\(Ordering::SeqCst\)/, 'fx_hide 在圆环或喂食层活跃时不得误关 fx 窗');

// 纯逻辑仿真（对应 should_keep_fx_alive）
function shouldKeepFxAlive(ringActive, buttonDown, lastActiveMs, nowMs) {
  const elapsedMs = Math.max(0, nowMs - lastActiveMs);
  const limitSecs = ringActive ? 180 : 90;
  if (lastActiveMs > 0 && elapsedMs < limitSecs * 1000) {
    return Math.max(1, Math.floor((limitSecs * 1000 - elapsedMs + 999) / 1000));
  }
  if (ringActive && buttonDown && elapsedMs < 600 * 1000) {
    return 15;
  }
  return null;
}

// 普通 fx（非圆环）：89s 保留 1s，90s 回收，即使左键按着也按 90s 回收
assert.equal(shouldKeepFxAlive(false, false, 1000, 90000), 1);
assert.equal(shouldKeepFxAlive(false, false, 1000, 91000), null);
assert.equal(shouldKeepFxAlive(false, true, 1000, 91000), null);

// 圆环菜单（ring）：179s 仍保留；180s 后若仍按住左键则每 15s 复查不误关；松手后回收；600s 硬上限兜底回收
assert.equal(shouldKeepFxAlive(true, false, 1000, 120000), 61);
assert.equal(shouldKeepFxAlive(true, true, 1000, 181000), 15);
assert.equal(shouldKeepFxAlive(true, true, 1000, 599000), 15);
assert.equal(shouldKeepFxAlive(true, false, 1000, 181000), null);
assert.equal(shouldKeepFxAlive(true, true, 1000, 601000), null);

// 3. CloseRequested 与 Destroyed 统一复用 reset_*_state 并清理对应状态
const eventMatch = libRs.match(/\.on_window_event\(\|window,\s*event\|[\s\S]*?if let tauri::WindowEvent::Moved/);
assert.ok(eventMatch, 'on_window_event 应存在');
const closeIdx = eventMatch[0].indexOf('WindowEvent::CloseRequested');
const destroyedIdx = eventMatch[0].indexOf('WindowEvent::Destroyed');
assert.ok(closeIdx >= 0 && destroyedIdx > closeIdx, '应同时包含 CloseRequested 与 Destroyed 分支');
const closeBlock = eventMatch[0].slice(closeIdx, destroyedIdx);
const destroyedBlock = eventMatch[0].slice(destroyedIdx);

for (const fnName of ['reset_fx_state(&st);', 'reset_sock_state(&st);', 'reset_shot_state(&st);']) {
  assert.ok(closeBlock.includes(fnName), `CloseRequested 应调用 ${fnName}`);
  assert.ok(destroyedBlock.includes(fnName), `Destroyed 应调用 ${fnName}`);
}
assert.match(destroyedBlock, /window\.label\(\)\.starts_with\("pet"\)[\s\S]*?platform::unregister_pet_hwnd\(h\);/, 'Destroyed 应对 pet* 注销 HWND');
assert.match(destroyedBlock, /window\.label\(\) == "calibrator"[\s\S]*?calibrator_close_gen\.fetch_add/, 'Destroyed 应递增 calibrator_close_gen 让旧兜底线程失效');

// 确认未改动用户要求跳过的 #4（未引入自定义 scheduler）
assert.doesNotMatch(libRs, /schedule_delayed|cancel_delayed|DelayedScheduler/);

console.log('test_process_cleanup: ALL PASSED');
