// stash4：面板四块挪位（各恰好一次、在目标页、旧页无残留）+ 截图钉图生命周期
import assert from 'node:assert'; import fs from 'node:fs'; import path from 'node:path';
import { harness } from './test_harness.mjs';
const { ok, rd, count } = harness();

const cnt = (s, re) => (s.match(re) || []).length;
const setup = rd('src/js/panel/page_setup.js');
const interact = rd('src/js/panel/page_interact.js');
const remind = rd('src/js/panel/page_remind.js');
const stash = rd('src/js/panel/page_stash.js');
const help = rd('src/js/panel/page_help.js');

// 1 贴边偷看 + 打字保持 → 互动页开关区（桌面门控），设置页无残留
ok(cnt(interact, /label">贴边偷看</g) === 1, '贴边偷看互动页恰好一次');
ok(cnt(interact, /id="typing-hold"/g) === 1, '打字保持互动页恰好一次');
ok(!setup.includes('贴边偷看') && !setup.includes('typing-hold'), '设置页无偷看/打字保持残留');
ok(interact.indexOf('贴边偷看') < interact.indexOf('犯困冒 Z'), '偷看在互动开关区');
ok(interact.includes("tag === 'snap_edge'"), '偷看开关绑定在互动页');
ok(cnt(interact, /querySelector\('#typing-hold'\)/g) === 1, '打字保持绑定只一份');
ok(interact.includes('PS.cfg.pet.typing_hold'), 'typing_hold 配置键不变');
ok(interact.includes("mobile ? '' : `"), '桌面门控（移动端不显示，与挪位前一致）');

// 2 启用截图 + 截图快捷键 → 暂存页，设置页无残留
ok(cnt(stash, /label">启用截图功能</g) === 1, '启用截图暂存页恰好一次');
ok(cnt(stash, /id="shotkey"/g) === 1 && cnt(stash, /id="shot-now"/g) === 1, '截图快捷键/立即截图各一份');
ok(!setup.includes('shot_enabled') && !setup.includes('id="shotkey"'), '设置页无截图项残留');
ok(stash.indexOf('启用截图功能') < stash.indexOf('已暂存'), '截图区在已暂存列表之前');
ok(stash.includes("tag === 'shot_enabled'") && stash.includes('registerShotHotkey'), '截图开关/热键绑定在暂存页');
ok(stash.includes('bridge.startShot()'), '立即截图接线');
ok(help.includes('「暂存」页开启截图'), '帮助文案同步新位置');

// 3 常驻标牌 → 互动页台词区以上，提醒页无残留
ok(cnt(interact, /section-title">常驻标牌</g) === 1, '常驻标牌恰好一次');
ok(interact.indexOf('常驻标牌') < interact.indexOf('section-title">台词自定义'), '标牌在台词区以上');
ok(!remind.includes('常驻标牌') && !remind.includes('SIGN_PHRASES'), '提醒页无标牌残留');

// 4 钉图：工具栏按钮 + 异步建窗 + 生命周期释放
const shotHtml = rd('src/shot.html');
const shotJs = rd('src/js/shot.js');
const bridge = rd('src/js/bridge.js');
const lib = rd('src-tauri/src/lib.rs');
ok(cnt(shotHtml, /id="pin"/g) === 1 && shotHtml.includes('图钉'), '工具栏图钉按钮');
ok(shotJs.includes('bridge.pinShot(') && shotJs.includes('shot.x + Math.round(r.x0)'), '钉在选区原位置');
ok(shotJs.includes("getElementById('pin').click()"), 'Ctrl+P 钉图');
ok(bridge.includes("invoke('pin_shot'"), '桥接 pin_shot');
ok(/async fn pin_shot\(/.test(lib), 'pin_shot 异步命令防死锁');
ok(!/[^async ]fn pin_shot\(/.test(lib.replace('async fn pin_shot(', '')), '无同步 pin_shot');
ok(lib.includes('.focused(false)') && lib.includes('.always_on_top(true)'), '钉图置顶不抢焦点');
ok(lib.includes('pin_images') && lib.includes('map.remove(window.label())'), '关窗释放图片');
ok(lib.includes('starts_with("pin-")'), '销毁兜底释放');
ok(lib.includes('pin_take') && lib.includes('pin_close') && lib.includes('pin_zoom'), '钉图命令齐全');
const pinJs = rd('src/js/pin.js');
ok(pinJs.includes('dblclick') && pinJs.includes('contextmenu') && pinJs.includes('wheel'), '双击/右键关闭+滚轮缩放');
ok(pinJs.includes("removeAttribute('src')"), '关窗断图片引用');
ok(rd('src/pin.html').includes('data-tauri-drag-region'), '钉图可拖动');
const cap = JSON.parse(rd('src-tauri/capabilities/auxiliary.json'));
ok(cap.windows.includes('pin-*'), '钉图窗 capability');
ok(shotJs.includes('stashShot(out); // 入暂存一条'), '钉图入暂存去重一条');
console.log(`test_stash4: ${count()} assertions passed`);
