// feed5：安卓全屏独立小窗 + 面板文件选择器 + 拖图接住主路径 + 拖图抑制 sysinfo
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const read = p => readFileSync(new URL(p, import.meta.url), 'utf8');
const svc = read('../android/app/src/main/java/com/dazhuang/pet/PetOverlayService.kt');
const panel = read('../android/app/src/main/java/com/dazhuang/pet/PanelActivity.kt');
const main = read('../src/js/pet/main.js');

// 1 安卓全屏散落：每件食物独立小窗，食物外天然穿透，不靠隐藏 API 门控
ok(svc.includes('feedWindows') && svc.includes('FeedItemView'), '食物独立小窗');
ok(!svc.includes('rebuildFeedTouchRegion') && !svc.includes('feedTouchRegion'), '旧全屏层穿透区已删不叠');
ok(!/fun feedScreenShow[\s\S]{0,200}touchRegionApi/.test(svc), '不再因穿透API回退画布');
ok(svc.includes('lastFeedError'), '回退原因可诊断');
ok(svc.includes('__petFeedDrop'), '拖喂回调保留');
ok(svc.includes('fun feedScreenClear'), '清场保留');

// 2 移动端选图/导入zip：WebView 文件选择器
ok(panel.includes('onShowFileChooser'), '面板文件选择器已实现');
ok(panel.includes('WebChromeClient'), 'WebChromeClient 挂载');

// 3 桌面拖图接住：悬停切绑定动作 + 两条入箱路径统一台词/统计
ok(main.includes('enterCatchHover'), '悬停切 catch 绑定动作');
ok((main.match(/fireCatch\(\)/g) || []).length >= 2, 'drop-result 与 drag-drop 两路径统一触发');
ok(main.includes("eventInteract('catch'"), 'catch 台词统计特效');

// 4 拖图停留抑制系统信息窗
ok(main.includes('_dropHoverOn') && /hoverBlocked[\s\S]{0,120}_dropHoverOn/.test(main), '拖图悬停进 hoverBlocked');

// 镜像一致
ok(read('../android/app/src/main/assets/pet/js/pet/main.js') === main, '安卓镜像 main.js 一致');
console.log('test_feed5 ok', n);
