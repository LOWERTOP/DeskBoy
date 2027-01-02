// 暂存箱一期回归：上限淘汰/去重/老配置迁移/入口分发/抽屉定位/三端门控静态检查
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import {
  normalizeStashMax, stashLimits, resolveRightAction, stashEntryAction,
  evictStashItems, findStashDuplicate, stashDrawerPlacement, filterStashItems,
} from '../src/js/shared/stash_logic.js';
import { loadConfig, serializeConfig } from '../src/js/config.js';

import { harness } from './test_harness.mjs';
const { ok, bump, count } = harness();

// 上限：默认 20/10，不钳制，0 合法，无效回默认
assert.equal(normalizeStashMax(undefined, 20), 20); bump();
assert.equal(normalizeStashMax(99999, 20), 99999); bump();
assert.equal(normalizeStashMax(0, 20), 0); bump();
assert.equal(normalizeStashMax(-3, 20), 20); bump();
assert.equal(normalizeStashMax('abc', 10), 10); bump();
assert.deepEqual(stashLimits({}), { text: 20, image: 10 }); bump();
assert.deepEqual(stashLimits({ stash_text_max: 5, stash_image_max: 3 }), { text: 5, image: 3 }); bump();

// 淘汰：超限删最旧未置顶，置顶永不删且不占名额
const mk = (kind, i, pinned = false) => ({ id: `${kind}${i}`, kind, hash: `h${kind}${i}`, ts: 1000 - i, pinned });
const items = [mk('text', 0), mk('text', 1, true), mk('text', 2), mk('text', 3),
  mk('image', 0), mk('image', 1), mk('image', 2)];
const { keep, evicted } = evictStashItems(items, { text: 2, image: 1 });
assert.deepEqual(keep.map(i => i.id), ['text0', 'text1', 'text2', 'image0']); bump();
assert.deepEqual(evicted.map(i => i.id), ['text3', 'image1', 'image2']); bump();
// 上限 0：未置顶全淘汰，置顶保留
const z = evictStashItems(items, { text: 0, image: 0 });
assert.deepEqual(z.keep.map(i => i.id), ['text1']); bump();
// 置顶超过上限也不删
const pins = [mk('text', 0, true), mk('text', 1, true), mk('text', 2, true)];
assert.equal(evictStashItems(pins, { text: 1, image: 1 }).keep.length, 3); bump();

// 去重
assert.equal(findStashDuplicate(items, 'htext2').id, 'text2'); bump();
assert.equal(findStashDuplicate(items, 'nope'), null); bump();
assert.equal(findStashDuplicate(items, ''), null); bump();

// 右键迁移：老配置 right_click 开→panel 关→off；新键优先
assert.equal(resolveRightAction({ right_click: 1 }), 'panel'); bump();
assert.equal(resolveRightAction({ right_click: 0 }), 'off'); bump();
assert.equal(resolveRightAction({ right_click: 0, right_action: 'stash' }), 'stash'); bump();
assert.equal(resolveRightAction({ right_action: 'bad', right_click: 1 }), 'panel'); bump();

// 入口分发
assert.equal(stashEntryAction('right', { right_action: 'panel' }), 'open-panel'); bump();
assert.equal(stashEntryAction('right', { right_action: 'stash' }), 'open-stash'); bump();
assert.equal(stashEntryAction('right', { right_action: 'off' }), null); bump();
assert.equal(stashEntryAction('right', { right_action: 'stash', stash_enabled: 0 }), null); bump();
assert.equal(stashEntryAction('middle', {}), 'open-stash'); bump();
assert.equal(stashEntryAction('middle', { stash_middle: 0 }), null); bump();
assert.equal(stashEntryAction('hotkey', { stash_key: 'Alt+V' }), 'open-stash'); bump();
assert.equal(stashEntryAction('hotkey', { stash_key: '' }), null); bump();
assert.equal(stashEntryAction('ring', {}), null); bump(); // 圆环默认不占
assert.equal(stashEntryAction('ring', { stash_ring: 1 }), 'open-stash'); bump();
assert.equal(stashEntryAction('tray-stash', {}), 'open-stash'); bump();
assert.equal(stashEntryAction('tray-stash', { stash_enabled: 0 }), null); bump();

// 抽屉定位：右侧够放贴右，靠右边缘翻左，钳制工作区
const work = { x: 0, y: 0, w: 1920, h: 1040 };
let pos = stashDrawerPlacement({ x: 100, y: 400, w: 220, h: 460 }, { w: 340, h: 480 }, work);
assert.equal(pos.x, 326); // gap6 紧贴 bump();
pos = stashDrawerPlacement({ x: 1650, y: 400, w: 220, h: 460 }, { w: 340, h: 480 }, work);
assert.equal(pos.x, 1650 - 6 - 340); bump();
pos = stashDrawerPlacement({ x: 800, y: 950, w: 220, h: 460 }, { w: 340, h: 480 }, work);
ok(pos.y + 480 <= 1040 && pos.y >= 0, '纵向钳制工作区');
// 副屏负坐标工作区
pos = stashDrawerPlacement({ x: -1800, y: 100, w: 220, h: 460 }, { w: 340, h: 480 },
  { x: -1920, y: 0, w: 1920, h: 1040 });
ok(pos.x >= -1920 && pos.x + 340 <= 0, '副屏内不越界');

// 筛选：置顶在前、搜索
const fl = filterStashItems([
  { id: 'a', kind: 'text', text: 'hello world', ts: 1 },
  { id: 'b', kind: 'text', text: 'HELLO again', ts: 3, pinned: true },
  { id: 'c', kind: 'image', name: 'cat.png', ts: 2 },
], 'all', 'hello');
assert.deepEqual(fl.map(i => i.id), ['b', 'a']); bump();
assert.deepEqual(filterStashItems(fl, 'image', '').map(i => i.id), []); bump();

// config 老配置迁移 + 往返
const oldIni = '[pet]\nright_click = 0\n';
const cfg1 = loadConfig(oldIni, []);
assert.equal(cfg1.pet.right_action, 'off'); bump();
assert.equal(cfg1.pet.right_click, 0); bump(); // 安卓长按开关原样保留
assert.equal(cfg1.pet.stash_text_max, 20); bump();
assert.equal(cfg1.pet.stash_image_max, 10); bump();
assert.equal(cfg1.pet.stash_key, 'Alt+V'); bump();
const cfgSmoke = loadConfig('[pet]\nright_click = 1\n', []);
assert.equal(cfgSmoke.pet.right_action, 'panel'); bump();
cfgSmoke.pet.right_action = 'stash';
cfgSmoke.pet.stash_text_max = 999;
cfgSmoke.pet.stash_image_max = 0;
const round = loadConfig(serializeConfig(cfgSmoke), []);
assert.equal(round.pet.right_action, 'stash'); bump();
assert.equal(round.pet.right_click, 1); bump(); // 拆分后互不影响
assert.equal(round.pet.stash_text_max, 999); bump();
assert.equal(round.pet.stash_image_max, 0); bump();
// 内容不进 pet.ini
ok(!serializeConfig(cfgSmoke).includes('stash_items'), '暂存内容不进 ini');

// 三端门控静态检查
const main = readFileSync(new URL('../src/js/pet/main.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
ok(main.includes("bridge.isAndroid() && S.cfg && S.cfg.pet && S.cfg.pet.right_click"),
  '安卓长按仍读 right_click');
ok(main.includes("if (!bridge.isDesktop() || !S.cfg) return;"), '桌面右键动作门控');
const store = readFileSync(new URL('../src/js/panel/store.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
ok(store.includes("k !== 'stash'"), '安卓隐藏暂存页');
const bridge = readFileSync(new URL('../src/js/bridge.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
ok((bridge.match(/async stash\w+\([^)]*\) \{[^\n]*(tryInvoke|voidInvoke)/g) || []).length >= 8
  && bridge.includes('async function tryInvoke(cmd, args, fallback) {\n  if (!hasTauri) return fallback;')
  && bridge.includes('async function voidInvoke(cmd, args) {\n  if (!hasTauri) return;'),
  '暂存 bridge 命令走 tryInvoke/voidInvoke 单源、安卓 no-op');
const lib = readFileSync(new URL('../src-tauri/src/lib.rs', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
ok(lib.includes('#[cfg(not(windows))]\nfn spawn_clipboard'), 'mac 剪贴板轮询路径存在');
ok(lib.includes('open-stash') && lib.includes('stash-pause'), '托盘暂存项');
const win = readFileSync(new URL('../src-tauri/src/win.rs', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
ok(win.includes('ExcludeClipboardContentFromMonitorProcessing'), '敏感内容跳过');
ok(win.includes('CF_DIB'), 'Windows 图片剪贴板');

console.log(`test_stash1: ${count()} assertions passed`);

// stash2 冒烟：死锁防回归 + hover 零污染 + 暂停提醒 + 索引回退（静态路径断言）
const libRs = readFileSync(new URL('../src-tauri/src/lib.rs', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
ok(/async fn stash_toggle_drawer/.test(libRs), '抽屉 toggle 必须 async 防主线程建窗死锁');
ok(/async fn stash_open_drawer/.test(libRs), '抽屉 open 必须 async');
ok(!/(?<!async )fn stash_toggle_drawer/.test(libRs), '不得存在同步抽屉命令');
ok(libRs.includes('STASH_DRAWER_LOCK'), '抽屉连开去重锁');
ok(libRs.includes('async_runtime::spawn'), '托盘开抽屉派异步任务');
const mainJs = readFileSync(new URL('../src/js/pet/main.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
ok(!/stash[^\n]*interactHoverMove|interactHoverMove[^\n]*stash/.test(mainJs), 'stash 不得污染 hover 路径');
const reactJs = readFileSync(new URL('../src/js/pet/reactions.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
ok(reactJs.includes('stash_text !== 0 && !S.cfg.pet.stash_paused'), '暂停/关文字时旧复制加提醒恢复');
const stashRs = readFileSync(new URL('../src-tauri/src/stash.rs', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
ok(stashRs.includes('index.json.bak') && stashRs.includes('index.json.tmp'), '索引崩溃回退 bak/tmp');
// 配置往返：interact 关闭状态不被 stash 键冲掉（滑过台词回归防线）
const ini = '[pet]\nright_click = 1\ninteract = ' + JSON.stringify({ enabled: 0 }) + '\n';
const cfgStashSmoke = loadConfig(ini);
ok(cfgStashSmoke.pet.interact.enabled === 0, 'interact 关闭往返保留');
ok(loadConfig(serializeConfig(cfgStashSmoke)).pet.interact.enabled === 0, '序列化往返 interact 不复活');
console.log(`test_stash1 extra smoke ok (${count()})`);

// stash3：抽屉贴可见像素 + 可拖 + 圆环图标首开
import { visibleAnchorRect, drawerBlurShouldClose } from '../src/js/shared/stash_logic.js';
// 可见盒锚点：窗口 400x500 在 (1000,300)，可见盒比例 .25/.2/.5/.6，pad/headroom 0，scale 1.5
const lay3 = { W: 400, H: 500, baseW: 400, petH: 500, padL: 0, padT: 0, headroom: 0 };
const anch = visibleAnchorRect({ win: { x: 1000, y: 300 }, lay: lay3, box: { x: .25, y: .2, w: .5, h: .6 }, unit: 1.5 });
assert.deepEqual(anch, { x: 1150, y: 450, w: 300, h: 450 }); bump();
// mac 单位 1
assert.equal(visibleAnchorRect({ win: { x: 1000, y: 300 }, lay: lay3, box: { x: .25, y: .2, w: .5, h: .6 }, unit: 1 }).x, 1100); bump();
// 坏 box 回退整窗
assert.deepEqual(visibleAnchorRect({ win: { x: 10, y: 20 }, lay: lay3, box: null, unit: 2 }), { x: 10, y: 20, w: 800, h: 1000 }); bump();
// 贴右侧外侧 gap6；右侧不足翻左侧；两侧不足钳工作区（任务栏上方 work 高）
const work3 = { x: 0, y: 0, w: 1920, h: 1040 };
assert.equal(stashDrawerPlacement(anch, { w: 340, h: 480 }, work3).x, 1150 + 300 + 6); bump();
assert.equal(stashDrawerPlacement({ x: 1600, y: 400, w: 200, h: 300 }, { w: 340, h: 480 }, work3).x, 1600 - 6 - 340); bump();
const clamped3 = stashDrawerPlacement({ x: 900, y: 950, w: 200, h: 200 }, { w: 340, h: 480 }, work3);
ok(clamped3.y + 480 <= 1040 && clamped3.y >= 0, '抽屉钳制工作区不压任务栏'); bump();
// 多只/缩放：锚点随窗口位置与 unit 线性变化（纯函数同口径）
assert.equal(visibleAnchorRect({ win: { x: 0, y: 0 }, lay: lay3, box: { x: .25, y: .2, w: .5, h: .6 }, unit: 2 }).w, 400); bump();
// 拖动失焦不关、宽限后关
assert.equal(drawerBlurShouldClose({ dragging: true, nowMs: 10000 }), false); bump();
assert.equal(drawerBlurShouldClose({ dragging: false, dragEndedAt: 9800, nowMs: 10000 }), false); bump();
assert.equal(drawerBlurShouldClose({ dragging: false, dragEndedAt: 9000, nowMs: 10000 }), true); bump();
assert.equal(drawerBlurShouldClose({}), true); bump();
// 静态：锚点上报/拖拽/预取/Rust 缓存/失焦守卫
ok(mainJs.includes('stashAnchorRect()') && mainJs.includes('reportStashAnchor'), 'pet 上报可见盒锚点');
ok(mainJs.includes('prefetchRingIcons') && mainJs.includes('S.fullscreen'), '图标预取限流且全屏延后');
const stashJs = readFileSync(new URL('../src/js/stash.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
ok(stashJs.includes('bridge.startWindowDrag()') && stashJs.includes('drag-head') && bridge.includes('win.startDragging'), '抽屉标题栏可拖（bridge.startWindowDrag 单源）');
ok(libRs.includes('path_icon_cache') && libRs.includes('stash_anchor'), 'Rust 图标缓存+锚点存储');
ok(libRs.includes('stash_drawer_dragging'), '拖动失焦守卫');
const fxJs = readFileSync(new URL('../src/js/fx.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
ok(fxJs.includes('setTimeout(() => { if (scenes.ring) frame(); }, 60)'), '图标到达兜底重绘');
console.log(`test_stash3 smoke ok (${count()})`);

// stash3 中键三选一：分发 + 老配置迁移
import { resolveMiddleAction } from '../src/js/shared/stash_logic.js';
assert.equal(resolveMiddleAction({}), 'stash'); bump();
assert.equal(resolveMiddleAction({ stash_middle: 0 }), 'off'); bump();
assert.equal(resolveMiddleAction({ stash_middle: 0, middle_action: 'panel' }), 'panel'); bump();
assert.equal(resolveMiddleAction({ middle_action: 'bad', stash_middle: 1 }), 'stash'); bump();
assert.equal(stashEntryAction('middle', { middle_action: 'panel' }), 'open-panel'); bump();
assert.equal(stashEntryAction('middle', { middle_action: 'panel', stash_enabled: 0 }), 'open-panel'); bump();
assert.equal(stashEntryAction('middle', { middle_action: 'off' }), null); bump();
assert.equal(stashEntryAction('middle', { middle_action: 'stash', stash_enabled: 0 }), null); bump();
const cfgMidOld = loadConfig('[pet]\nstash_middle = 0\n', []);
assert.equal(cfgMidOld.pet.middle_action, 'off'); bump();
const cfgMid = loadConfig('[pet]\n', []);
assert.equal(cfgMid.pet.middle_action, 'stash'); bump();
cfgMid.pet.middle_action = 'panel';
const cfgMidRound = loadConfig(serializeConfig(cfgMid), []);
assert.equal(cfgMidRound.pet.middle_action, 'panel'); bump();
assert.equal(cfgMidRound.pet.stash_middle, 1); bump();
const setupJs = readFileSync(new URL('../src/js/panel/page_setup.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
ok(setupJs.includes('id="middle-action"') && setupJs.includes('id="right-action"'), '中键与右键动作设置页并排');
console.log(`test_stash3 middle ok (${count()})`);
