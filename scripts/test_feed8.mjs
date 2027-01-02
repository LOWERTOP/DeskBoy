// feed8：角色助手移动端长按平移/双指缩放 + 助手新增动作回面板可见
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const read = p => readFileSync(new URL(p, import.meta.url), 'utf8');
const main = read('../src/js/calibrator/main.js');
const character = read('../src/js/character.js');
const panelIndex = read('../src/js/panel/index.js');
const panelKt = read('../android/app/src/main/java/com/dazhuang/pet/PanelActivity.kt');
const html = read('../src/calibrator.html');
const config = read('../src/js/config.js');

// 1 触摸手势：长按静止转平移、单指拖动超阈值才落点、轻点抬起补落点
ok(main.includes("ev.pointerType === 'touch'") && main.includes('editorTouch.pending'), '触摸待定判定');
ok(/setTimeout\(\(\) => \{[\s\S]{0,300}CS\.editorPanDrag = \{ id: ev\.pointerId/.test(main)
  && main.includes('}, 380)'), '长按 380ms 转平移画布');
ok(main.includes('<= 10) return') && main.includes('beginEditPointer(startEv)'), '单指拖动超 10px 才起拖不冲突');
ok(/handleGlobalPointerUp[\s\S]{0,300}editorTouch\.pending[\s\S]{0,200}beginEditPointer\(startEv\)/.test(main), '轻点抬起补落点');
// 2 双指捏合：第二指取消编辑、中点锚缩放与滚轮同源、松一指不跳变
ok(main.includes('editorTouch.pointers.size === 2') && main.includes('CS.boxInteract = null'), '第二指取消拖框转捏合');
ok(main.includes('setZoom(editorTouch.pinch.zoom * dist / editorTouch.pinch.dist, { clientX: cx, clientY: cy })'), '捏合以中点为锚缩放');
ok(main.includes('CS.editorCam.panX += cx - editorTouch.pinch.cx'), '捏合中点移动平移');
ok(main.includes('editorTouch.suppress.add(id)'), '捏合剩一指不接管防跳变');
ok(main.includes("$('canvasWrap').addEventListener('wheel'"), '桌面滚轮缩放保持');
ok(html.includes('手机长按拖动平移 · 双指捏合缩放'), '画布提示写明手势');
// 3 新增动作回面板可见：面板恢复重读 + 安卓字段名对齐 + 新动作进 order
ok(panelKt.includes('PetBridge.emit(web, "characters-changed", "{}")'), 'PanelActivity onResume 通知面板重读');
ok(panelIndex.includes("bridge.isAndroid() && !document.getElementById('panel-modal')")
  && /visibilitychange[\s\S]{0,500}await reload\(\);\s*await render\(\)/.test(panelIndex), '面板切回前台重读渲染');
ok((character.match(/item\.overrideFiles/g) || []).length >= 2, '安卓 overrideFiles 字段注册表认');
ok(config.includes('newlyAdded') && config.includes('order = order.concat(newlyAdded)'), '新动作重读后进动作顺序列表');
// 4 镜像一致
for (const f of ['calibrator.html', 'js/calibrator/main.js', 'js/character.js', 'js/panel/index.js']) {
  ok(read(`../src/${f}`) === read(`../android/app/src/main/assets/pet/${f}`), `镜像一致 ${f}`);
}
console.log(`test_feed8 ok (${n})`);
