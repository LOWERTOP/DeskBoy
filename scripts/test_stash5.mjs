// stash5：阈值归位/截图置顶/系统与配置挪位/圆环系统命令白名单/悬停信息窗状态机
import assert from 'node:assert'; import fs from 'node:fs'; import path from 'node:path';
import { RING_COMMAND_PRESETS, isRingCommandPreset, validateCustomCommandPath, normalizeRingCommand } from '../src/js/shared/ring_command.js';
import { createHoverInfoState, stepHoverInfo, normalizeHoverSecs, formatRate } from '../src/js/shared/hover_info.js';
import { fallbackIconKind, shouldFetchPathIcon } from '../src/js/shared/ring_icon.js';
import { harness } from './test_harness.mjs';
const { ok, rd, count } = harness();

const cnt = (s, re) => (s.match(re) || []).length;
const interact = rd('src/js/panel/page_interact.js');
const setup = rd('src/js/panel/page_setup.js');
const stash = rd('src/js/panel/page_stash.js');
const ringPage = rd('src/js/panel/page_ring.js');
const petRing = rd('src/js/pet/ring.js');
const config = rd('src/js/config.js');
const lib = rd('src-tauri/src/lib.rs');
const win = rd('src-tauri/src/win.rs');

// 1 typing_hold 在阈值区恰好一次，不在开关区
ok(cnt(interact, /id="typing-hold"/g) === 1, 'typing-hold 恰好一份');
const thr = interact.indexOf('section-title">阈值');
const sign = interact.indexOf('section-title">常驻标牌');
ok(interact.indexOf('id="typing-hold"') > thr && interact.indexOf('id="typing-hold"') < sign, '打字保持在阈值区内');
ok(interact.indexOf('贴边偷看') < thr, '贴边偷看仍在开关区');

// 3 截图区在暂存页最上方（第一个 section）
ok(stash.indexOf('section-title">截图') < stash.indexOf('section-title">暂存箱'), '截图区在暂存箱区之前');
ok(stash.indexOf('section-title">截图') < stash.indexOf('>已暂存 <span id="stash-count"'), '截图区在已暂存之前');
ok(cnt(stash, /label">启用截图功能</g) === 1, '启用截图恰好一份');

// 4 性能/开发者模式 → 系统与配置，恰好一份（双端共用段）
ok(cnt(setup, /label">性能模式</g) === 1, '性能模式恰好一份');
ok(cnt(setup, /label">开发者模式：显示覆盖范围</g) === 1, '开发者模式恰好一份');
const sysGrp = setup.indexOf('section-title">系统与配置');
ok(setup.indexOf('label">性能模式') > sysGrp && setup.indexOf('label">开发者模式') > sysGrp, '两项在系统与配置组内');
ok(setup.indexOf('label">性能模式') < setup.indexOf('section-title">在线更新'), '两项不在更新组');
ok(setup.includes("switchHtml(!!p.perf_mode, 'perf_mode')") && setup.includes("switchHtml(!!p.dev_overlay, 'dev_overlay')"), '配置键不变');

// 2 圆环系统命令白名单
ok(RING_COMMAND_PRESETS.map(p => p.id).join(',') === 'lock,display_off,mute,empty_recycle,ssms,event_viewer,custom', '预设枚举齐全');
ok(isRingCommandPreset('lock') && !isRingCommandPreset('shutdown') && !isRingCommandPreset(''), '未知枚举拒绝');
ok(validateCustomCommandPath('C:\\Program Files (x86)\\App\\tool.exe').ok, '带空格括号 exe 合法');
for (const bad of ['a.exe & del x', 'a|b.exe', 'x.bat', 'x.ps1', 'https://x/y.exe', '\\\\srv\\x.exe', '"a.exe"', 'a.exe;rm', '']) {
  ok(!validateCustomCommandPath(bad).ok, `拒绝: ${bad}`);
}
ok(normalizeRingCommand('lock', 'evil.exe').path === '', '预设不带路径');
ok(normalizeRingCommand('nope', '') === null, '未知命令规范化 null');
ok(normalizeRingCommand('custom', 'x.bat') === null, '自定义脚本拒绝');
ok(fallbackIconKind('command', '') === 'gear', '命令扇区齿轮兜底不空白');
ok(!shouldFetchPathIcon('command', '') && shouldFetchPathIcon('command', 'C:\\a.exe'), '预设不取图标/自定义取真图标');
ok(ringPage.includes('ring-add-command') && ringPage.includes('RING_COMMAND_PRESETS'), '配置页可添加系统命令');
ok(ringPage.includes("platform === 'macos'"), 'mac 禁用系统命令入口');
ok(petRing.includes("item.kind === 'command'") && petRing.includes('runRingCommand'), '圆环执行分发');
ok(config.includes("'command'") && config.includes('cmd = '), 'command 配置往返');
ok(win.includes('pub fn ring_system_command') && win.includes('"lock"') && win.includes('"empty_recycle"') && win.includes('未知系统命令'), 'Rust 白名单分发');
ok(!win.includes('cmd /C') || win.indexOf('ring_system_command') > win.indexOf('cmd /C'), '命令分发不经 shell');
ok(lib.includes('async fn run_ring_command') && lib.includes('系统命令仅 Windows'), '命令 async + 非 Windows 干净报错');

// 5 悬停信息窗状态机
ok(normalizeHoverSecs(0) === 3 && normalizeHoverSecs(5) === 5 && normalizeHoverSecs('x') === 3, '悬停秒数规范化');
{
  const st = createHoverInfoState();
  const base = { inside: true, x: 100, y: 100, enabled: true, blocked: false, clicked: false, overInfo: false, threshold: 3 };
  ok(stepHoverInfo(st, { ...base, t: 0 }) === null, '悬停起步不开');
  ok(stepHoverInfo(st, { ...base, t: 2.9 }) === null, '未满 3s 不开');
  ok(stepHoverInfo(st, { ...base, t: 3 }) === 'open', '满 3s 打开');
  ok(stepHoverInfo(st, { ...base, t: 4, inside: false, overInfo: true }) === null, '移到信息窗上不关（可滚动）');
  ok(stepHoverInfo(st, { ...base, t: 5, inside: false, overInfo: false }) === 'close', '移开关闭');
}
{
  const st = createHoverInfoState();
  const base = { inside: true, x: 0, y: 0, enabled: true, blocked: false, clicked: false, overInfo: false, threshold: 3 };
  stepHoverInfo(st, { ...base, t: 0 });
  ok(stepHoverInfo(st, { ...base, t: 2, x: 50 }) === null, '移动重置计时');
  ok(stepHoverInfo(st, { ...base, t: 4.9, x: 50 }) === null, '重置后未满不开');
  ok(stepHoverInfo(st, { ...base, t: 5, x: 50, blocked: true }) === null && !st.open, '拖拽/全屏等 blocked 不开');
  stepHoverInfo(st, { ...base, t: 6, x: 50 });
  ok(stepHoverInfo(st, { ...base, t: 9, x: 50 }) === 'open', '再次静止满时打开');
  ok(stepHoverInfo(st, { ...base, t: 10, x: 50, clicked: true }) === 'close', '点击大壮关闭');
  const st2 = createHoverInfoState();
  ok(stepHoverInfo(st2, { ...base, t: 0, enabled: false }) === null, '开关关不打开');
}
ok(formatRate(2048) === '2.0 KB/s' && formatRate(null) === '--', '速率格式化/失败 --');
const sysJs = rd('src/js/sysinfo.js');
ok(sysJs.includes('setInterval(sample, 1000)') && sysJs.includes('clearInterval'), '仅显示期间每秒采样、关停');
ok(setup.includes('悬停系统信息') && setup.includes('hover-info-secs'), '设置开关+时长在系统与配置');
ok(config.includes('hover_info') && config.includes('hover_info_secs'), 'hover 配置键');
ok(win.includes('pub fn sysinfo_sample') && win.includes('GetSystemTimes') && win.includes('GetIfTable'), '轻量系统 API 采样');
ok(lib.includes('async fn sysinfo_open') && lib.includes('sysinfo_sample'), '信息窗 async 建窗防死锁');
console.log(`test_stash5 ok (${count()} assertions)`);

// 6 面板/抽屉打开置顶重申（拖拽后偶发落到后面）
ok(lib.includes('fn schedule_front_reassert'), '延迟重申 helper');
ok(lib.includes('schedule_front_reassert(&app, "panel", false)'), '面板打开重申（不留 TOPMOST）');
ok(lib.includes('schedule_front_reassert(app, "stash", true)'), '抽屉打开重申（保持 TOPMOST）');
ok(lib.includes('bring_topmost_to_front'), '抽屉 show 后前台重申');
ok(win.includes('foreground_is_system_overlay'), '系统浮层让位不抢盖');
ok(lib.indexOf('schedule_front_reassert(&app, "panel"') > lib.indexOf('bring_window_to_front'), '重申在首次 bring_to_front 之后');
console.log(`test_stash5 front ok (${count()} assertions)`);

// 7 Z 序审计 P1：辅助置顶窗守护豁免 + 助手/恢复重申
ok((lib.match(/register_aux_topmost\(hwnd\.0 as isize\)/g) || []).length >= 3, 'pin/stash/sysinfo 注册辅助置顶');
ok(win.includes('fn relift_aux_topmost()'), '守护抬升后重抬辅助窗');
ok((win.match(/relift_pet_overlays\(\);/g) || []).length >= 2 && (win.match(/relift_aux_topmost\(\);/g) || []).length >= 2, '三条抬升路径都重抬辅助窗（两路经 relift_pet_overlays、一路预览直调 relift_aux_topmost）');
ok(lib.includes('schedule_front_reassert(&app, "calibrator", false)'), '角色助手打开重申');
console.log(`test_stash5 zorder ok (${count()} assertions)`);
