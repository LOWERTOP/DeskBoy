// stash28：安卓电源提示最小补充——只加电池广播数据源+面板摘名，JS 跃迁逻辑不动
import fs from 'node:fs';
import { harness } from './test_harness.mjs';
const { ok, count } = harness();
const panel = fs.readFileSync('src/js/panel/page_interact.js', 'utf8');
for (const name of ['DESKTOP_ONLY_SWITCHES', 'DESKTOP_ONLY_SLOTS', 'DESKTOP_ONLY_LINES']) {
  ok(panel.includes(`const ${name} = ['shot', 'findme', 'catch'];`), `${name} 截图+双击Ctrl+拖图接住桌面专属，电源三项两端显示（feed4）`);
}
const svc = fs.readFileSync('android/app/src/main/java/com/dazhuang/pet/PetOverlayService.kt', 'utf8');
ok(svc.includes('ACTION_POWER_CONNECTED') && svc.includes('ACTION_POWER_DISCONNECTED')
  && svc.includes('ACTION_BATTERY_CHANGED'), '注册插拔+电量广播');
ok(svc.includes('if (batteryReceiver != null) return'), '重复注册防重');
ok(svc.includes('unregisterReceiver(it)'), '服务销毁注销广播');
ok(svc.includes('PetBridge.emit(web, "power-state", payload)'), '同形状 power-state 事件');
for (const f of ['"present"', '"ac"', '"charging"', '"pct"']) ok(svc.includes(`.put(${f},`), `payload 含 ${f}`);
const manifest = fs.readFileSync('android/app/src/main/AndroidManifest.xml', 'utf8');
ok(manifest.includes('com.dazhuang.pet.MainActivity') && !manifest.includes('android:name=".MainActivity"'),
  '入口全限定类名防闪退');
console.log(`test_stash28_android_power: ${count()} assertions OK`);
