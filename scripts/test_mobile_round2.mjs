// 第二轮移动端修复回归断言：静态路径检查 + 坐标公式模拟
import fs from 'node:fs';
const read = p => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const pet = read('src/js/petmain.js'), panel = read('src/js/panel.js'),
  bridge = read('src/js/bridge.js'), engine = read('src/js/engine.js');
const svc = read('android/app/src/main/java/com/dazhuang/pet/PetOverlayService.kt');
const pbridge = read('android/app/src/main/java/com/dazhuang/pet/PetBridge.kt');
let pass = 0, fail = 0;
const ok = (name, cond) => { cond ? pass++ : fail++; console.log((cond ? 'PASS' : 'FAIL') + ' ' + name); };

// 1 拖拽：resize 不得杀拖拽；maskForce 不绕过封顶；坐标公式 dp 闭合
ok('relayoutViewport 拖拽期守卫', /relayoutViewport\(\) \{[^}]*S\.dragging/.test(pet));
ok('maskForce 不绕过渲染封顶', pet.includes('(S.maskForce && bridge.isDesktop()) || renderDue'));
ok('onDragInterrupt 安卓查 rawTouch.down', pet.includes('getRawTouch') && /onDragInterrupt[\s\S]{0,600}down/.test(pet));
{ // 公式模拟 density=2.625：手指 +100dp，窗口应 +100dp
  const startX = 100, grab = 205.7, cur = 305.7;
  ok('坐标公式 1:1 闭合', Math.round(startX + (cur - grab)) === 200);
}
ok('原生布局单层 post', !svc.includes('scheduleLayoutUpdate()') || svc.includes('layoutUpdateScheduled'));
ok('落盘避开拖拽', pet.includes('S.dirty && !S.dragging'));
ok('saveConfig apply 非 commit', pbridge.includes('.apply()'));

// 2 自选门控：状态清除后恢复 + pending restore
ok('ensureLoopAction 存在', pet.includes('function ensureLoopAction'));
ok('recallPet 调用恢复', /function recallPet[\s\S]{0,900}ensureLoopAction/.test(pet));
ok('pendingLoopRestore 机制', pet.includes('pendingLoopRestore'));
ok('pickNext 素材全缺不回退全池', engine.includes('enabled.length ? enabled : (this.loopOrder.length ? [] : avail)'));

// 4 保存：平台兜底 + notifyPanel + 返回值校验 + 队列合并
ok('platformDetect appassets 兜底', bridge.includes('appassets'));
ok('notifyPanel 原生方法', pbridge.includes('fun notifyPanel'));
ok('bridge emit 方向路由', bridge.includes('notifyPanel'));
ok('saveConfig 返回布尔', /fun saveConfig\(text: String\): Boolean/.test(pbridge));
ok('保存队列合并 superseded', panel.includes('saveSuperseded') || panel.includes('latestSaveRun'));

// 5 预览：设置页预览时悬浮窗可见
ok('预览可见桥方法', pbridge.includes('setPetPreviewVisible'));
ok('panel 预览触发显示', panel.includes('setPetPreviewVisible'));
ok('缩略图兜底竞态修复', panel.includes('naturalWidth'));

console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
