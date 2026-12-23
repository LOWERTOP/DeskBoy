// 回归测试：外观页顶部合并区块（陪伴概览 + 快捷操作）真实点击路径
// 背景：首页标签取消后，隐藏/叫回/退出按钮从 page_home 迁到 page_look 顶部。
// 静态断言测不出未导入标识符类点击即抛错，必须构造 DOM 真实点击一遍。
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// ---- 最小 DOM 桩 ----
function makeEl(id) {
  return {
    id, style: {}, dataset: {}, children: [], value: '', textContent: '', innerHTML: '',
    hidden: false, disabled: false,
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    _listeners: {},
    addEventListener(t, fn) { (this._listeners[t] ||= []).push(fn); },
    removeEventListener() {},
    querySelector: () => null, querySelectorAll: () => [],
    appendChild(c) { this.children.push(c); return c; },
    setAttribute() {}, remove() {}, closest: () => null,
    async click() {
      for (const fn of this._listeners.click || []) await fn();
    },
  };
}
const els = new Map();
globalThis.window = globalThis;
globalThis.document = {
  getElementById: id => { if (!els.has(id)) els.set(id, makeEl(id)); return els.get(id); },
  querySelector: () => null, querySelectorAll: () => [],
  addEventListener: () => {}, createElement: t => makeEl(t),
  body: makeEl('body'), documentElement: makeEl('html'), activeElement: null, hidden: false,
};
globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
// Node 20 无 navigator 全局（21+ 才有），CI 用 Node 20；bridge.js 直接读 navigator.platform
if (typeof globalThis.navigator === 'undefined') {
  Object.defineProperty(globalThis, 'navigator', {
    value: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', platform: 'Win32' },
    configurable: true,
  });
}
window.addEventListener = () => {};
globalThis.location = { search: '', pathname: '/panel.html', href: 'http://localhost/panel.html' };
globalThis.requestAnimationFrame = fn => setTimeout(fn, 0);

const { bridge } = await import(pathToFileURL(path.join(root, 'src/js/bridge.js')));
const { loadConfig } = await import(pathToFileURL(path.join(root, 'src/js/config.js')));
const { PS, PAGES, syncActiveChar } = await import(pathToFileURL(path.join(root, 'src/js/panel/store.js')));
const { renderLook } = await import(pathToFileURL(path.join(root, 'src/js/panel/page_look.js')));

// 首页标签已取消，首个标签与默认页均为外观
assert.deepEqual(PAGES[0], ['look', '外观']);
assert.ok(!PAGES.some(([k]) => k === 'home'), '不应再有首页标签');
assert.equal(PS.page, 'look', '默认打开外观标签');

PS.cfg = loadConfig('', []);
syncActiveChar();
const view = renderLook();
const html = view.html();
assert.ok(html.includes('陪伴概览') && html.includes('kv-compact'), '外观页顶部应有紧凑陪伴概览');
assert.ok(html.indexOf('陪伴概览') < html.indexOf('>角色'), '陪伴概览应在角色区上方');
assert.ok(!html.includes('常用开关'), '常用开关区块应已移除');
for (const id of ['btn-hide', 'btn-recall', 'btn-quit']) {
  assert.ok(html.includes(`id="${id}"`), `快捷操作缺少 ${id}`);
}

// 构造 scope 并真实点击三个按钮，断言 panel-cmd 事件发出
const scopeEls = new Map();
const scope = {
  querySelector(sel) {
    if (!scopeEls.has(sel)) scopeEls.set(sel, makeEl(sel));
    return scopeEls.get(sel);
  },
  querySelectorAll: () => [],
};
view.bind(scope);

const cmds = [];
bridge.on('panel-cmd', p => cmds.push(p));

await scopeEls.get('#btn-hide').click();
assert.deepEqual(cmds.at(-1), { cmd: 'set-hidden', hidden: true }, '隐藏桌宠应发出 set-hidden');

await scopeEls.get('#btn-recall').click();
assert.deepEqual(cmds.at(-1), { cmd: 'recall' }, '叫回按钮应发出 recall');

await scopeEls.get('#btn-quit').click();
// quit 前先 save() 发 apply，quit 为最后一条
assert.deepEqual(cmds.at(-1), { cmd: 'quit' }, '退出按钮应发出 quit');

console.log('test_look_quick_actions: ok');
