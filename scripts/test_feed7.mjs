// feed7：角色助手手机端补齐（安卓入口/全屏 Activity/移动布局/保存落盘刷新）
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const read = p => readFileSync(new URL(p, import.meta.url), 'utf8');
const bridge = read('../src/js/bridge.js');
const pageActions = read('../src/js/panel/page_actions.js');
const history = read('../src/js/calibrator/history.js');
const io = read('../src/js/calibrator/io.js');
const main = read('../src/js/calibrator/main.js');
const geometry = read('../src/js/calibrator/geometry.js');
const html = read('../src/calibrator.html');
const petBridgeKt = read('../android/app/src/main/java/com/dazhuang/pet/PetBridge.kt');
const calActKt = read('../android/app/src/main/java/com/dazhuang/pet/CalibratorActivity.kt');
const storeKt = read('../android/app/src/main/java/com/dazhuang/pet/CharacterStore.kt');
const manifest = read('../android/app/src/main/AndroidManifest.xml');
const petMain = read('../src/js/pet/main.js');

// 1 入口：安卓用面板右下角现有入口（kaiwen 纠正不新增），动作页入口仍桌面专属不重复
const store = read('../src/js/panel/store.js');
ok(store.includes('id="btn-footer-calibrator"')
  && store.includes('bridge.openCalibrator(PS.activeChar.id)'), '右下角现有入口传当前角色 id');
ok(/\$\{bridge\.isDesktop\(\) \? `[\s\S]{0,200}btn-open-calibrator/.test(pageActions), '动作页入口仍桌面专属不重复');
// 2 桥：安卓 openCalibrator 走 PetBridge，destroy 回关 Activity
ok(/openCalibrator\(charId = null\)[\s\S]{0,300}PetBridge\.openCalibrator/.test(bridge), 'JS 桥安卓打开角色助手');
ok(/destroyCalibrator[\s\S]{0,300}PetBridge\.closePanel/.test(bridge), 'JS 桥安卓关闭角色助手');
ok(petBridgeKt.includes('fun openCalibrator(charId: String)')
  && petBridgeKt.includes('CalibratorActivity.launch'), '原生桥启动角色助手 Activity');
// 3 Activity：全屏 WebView 加载 calibrator.html?char=，文件选择共用，返回先保存
ok(calActKt.includes('calibrator.html?char='), 'Activity 加载角色助手页带角色 id');
ok(calActKt.includes('PetFileChooser'), 'Activity 文件选择共用面板实现');
ok(calActKt.includes('calibrator-close-req'), '返回键先通知页面自动保存');
ok(manifest.includes('com.dazhuang.pet.CalibratorActivity'), 'Manifest 注册全限定 Activity');
ok(html.includes('id="btnBackCal"') && main.includes("bridge.isAndroid()")
  && main.includes('btnBackCal'), '页内返回按钮安卓露出');
// 4 保存落盘：安卓同桌面 isDiskWritable，不再只存草稿；待删素材桥补齐
ok(history.includes('export function isDiskWritable()')
  && /isDiskWritable\(\) \{\s*return \(bridge\.isDesktop\(\) \|\| bridge\.isAndroid\(\)\)/.test(history),
  '安卓保存落盘门控');
ok(!history.includes('isDesktopWritable'), '旧桌面专属门控已改名删除不叠');
ok(bridge.includes("androidJsonCall('deleteCharacterAsset'"), 'JS 删素材安卓桥');
ok(petBridgeKt.includes('fun deleteCharacterAsset')
  && storeKt.includes('fun deleteCharacterAsset'), '原生删素材实现');
ok(storeKt.includes('broadcast(ctx, "characters-changed"'), '保存清单广播刷新');
ok(petMain.includes("bridge.on('characters-changed'"), '桌宠收到广播重载');
// 5 重命名/删除/恢复原装安卓可用（桥已有，不再桌面门控挡住）
ok(io.includes('CS.curSpec.installed && (bridge.isDesktop() || bridge.isAndroid())'), '重命名安卓落盘');
ok(main.includes('!(bridge.isDesktop() || bridge.isAndroid())'), '恢复原装安卓可用');
// 6 移动布局：窄屏单列、五页签整行、热区 ≥40px，桌面样式不动（媒体查询内）
ok(html.includes('@media (max-width: 760px)'), '移动端媒体查询');
ok(/@media \(max-width: 760px\)[\s\S]*main \{ display: flex; flex-direction: column/.test(html), '窄屏单列纵向');
ok(/\.mode-tabs \{ flex: 1 1 100%; \}/.test(html), '五页签整行均分不挤');
ok(/min-height: 40px/.test(html) && /\.mode-tabs button \{ flex: 1 1 0; height: 44px/.test(html), '触摸热区放大');
ok(html.includes('grid-template-columns: var(--left-w, 265px)'), '桌面三栏原样式保留');
// 7 触摸拖框热区：粗指针手柄/移动垫/锚点近距放大，桌面口径不变
ok(geometry.includes("matchMedia('(pointer: coarse)')")
  && geometry.includes('(coarse ? 16 : 7)'), '选框手柄触摸热区 7→16');
ok(main.includes('(pointer: coarse)') && main.includes('? 24 : 12'), '锚点抓点触摸近距 12→24');
// 8 镜像一致
for (const f of ['calibrator.html', 'js/bridge.js', 'js/panel/page_actions.js',
  'js/calibrator/history.js', 'js/calibrator/io.js', 'js/calibrator/main.js',
  'js/calibrator/actions_ui.js', 'js/calibrator/geometry.js']) {
  ok(read(`../src/${f}`) === read(`../android/app/src/main/assets/pet/${f}`), `镜像一致 ${f}`);
}
console.log(`test_feed7 ok (${n})`);
