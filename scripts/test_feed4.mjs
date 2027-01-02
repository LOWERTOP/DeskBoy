// feed4：安卓全屏喷洒（原生全屏层+穿透+拖喂回调），桌面不回归
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { sprayPositionsScreen, createFeedState, feedSprayNow } from '../src/js/shared/feed_logic.js';
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const read = p => readFileSync(new URL(p, import.meta.url), 'utf8');

// 1 竖屏宽高比网格：食物散满全屏不挤身体边（8 个、aspect 0.46）
{
  let seed = 7; const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const pos = sprayPositionsScreen(8, rand, 0.46);
  ok(pos.length === 8, '个数');
  ok(Math.max(...pos.map(p => p.x)) - Math.min(...pos.map(p => p.x)) > 0.5, '横向散满屏');
  ok(Math.max(...pos.map(p => p.y)) - Math.min(...pos.map(p => p.y)) > 0.6, '纵向散满屏');
  ok(pos.every(p => p.x >= 0.04 && p.x <= 0.96 && p.y >= 0.06 && p.y <= 0.94), '不出屏');
  ok(pos.every(p => p.scale >= 0.7 && p.scale <= 1.35), '大小随机适中');
  const st = createFeedState();
  ok(feedSprayNow(st, 0, { count: 8, limitSec: 60, screen: true, aspect: 0.46 }, rand), '安卓走全屏落点');
  ok(Math.max(...st.items.map(p => p.y)) - Math.min(...st.items.map(p => p.y)) > 0.6, '状态机全屏散落');
  // 桌面宽屏 aspect 不回归
  const desk = sprayPositionsScreen(8, rand, 1.78);
  ok(Math.max(...desk.map(p => p.x)) - Math.min(...desk.map(p => p.x)) > 0.6, '桌面横向散满');
}

// 2 前端接线：安卓 screen 模式 + 原生层同步/清场/回调/退回
const feedJs = read('../src/js/pet/feed.js');
ok(feedJs.includes('screen: DESKTOP() || ANDROID()'), '安卓全屏落点模式');
ok(feedJs.includes('bridge.feedScreenShow') && feedJs.includes('bridge.feedScreenClear'), '原生层同步与清场');
ok(feedJs.includes('window.__petFeedDrop'), '拖喂回调结算');
ok(feedJs.includes('androidFallback'), '无穿透退回画布');
ok(feedJs.includes('Math.min(96, Math.max(40,'), '安卓大小钳40-96dp');
ok(feedJs.includes('食物喷满屏幕啦'), '喷洒提示全屏口径');
const bridgeJs = read('../src/js/bridge.js');
ok(bridgeJs.includes('feedScreenShow(json)') && bridgeJs.includes('PetBridge.feedScreenShow'), '桥接 feedScreenShow');

// 3 原生层：全屏窗+TouchableRegion 穿透+拖喂+清场恢复，桌宠裁切未动
const svc = read('../android/app/src/main/java/com/dazhuang/pet/PetOverlayService.kt');
ok(svc.includes('fun feedScreenShow'), '原生食物层入口'); // feed5 改独立小窗，见 test_feed5
ok(!svc.includes('feedTouchRegion'), 'feed5 食物外天然穿透不靠隐藏API');

ok(svc.includes('__petFeedDrop(${it.id})') || svc.includes('__petFeedDrop('), '喂到回调前端');
ok(svc.includes('fun feedScreenClear'), '清场移除食物窗');
ok(svc.includes('停在松手处') || svc.includes('中途松手'), '中途松手不清场');
ok(svc.includes('feedHint') && svc.includes('爸爸喂我'), '拖到身上提示');
const petBridge = read('../android/app/src/main/java/com/dazhuang/pet/PetBridge.kt');
ok(petBridge.includes('fun feedScreenShow(json: String): Boolean'), 'PetBridge 暴露全屏层');
ok(read('../android/app/src/main/assets/pet/js/pet/feed.js') === feedJs, '安卓镜像 feed.js 一致');
console.log('test_feed4 ok', n);

// 4 拖图接住 + 全事件台词矩阵（kaiwen 追加）
{
  const { INTERACT_LINE_CATS, INTERACT_LINE_LABELS, DEFAULT_INTERACT_LINES, INTERACT_SWITCHES,
    INTERACT_ACTION_SLOTS, normalizeInteractConfig, pickInteractLine } =
    await import('../src/js/shared/interact_logic.js');
  const { FX_TRIGGERS, FX_TRIGGER_LABELS } = await import('../src/js/shared/micro_fx.js');
  const charJs = read('../src/js/character.js');
  const BINDING_SLOTS = [...charJs.matchAll(/\{ key: '([a-zA-Z]+)', label:/g)].map(m => ({ key: m[1] }));
  const { loadConfig, serializeConfig } = await import('../src/js/config.js');
  for (const cat of ['catch', 'grab', 'throw', 'land', 'typing', 'music', 'hover', 'doze', 'remind']) {
    ok(INTERACT_LINE_CATS.includes(cat) && INTERACT_LINE_LABELS[cat], '台词类别 ' + cat);
    ok(INTERACT_SWITCHES.includes(cat), '开关 ' + cat);
    ok(normalizeInteractConfig({})[cat] === 1, '默认开 ' + cat);
    ok(normalizeInteractConfig({ [cat]: 0 })[cat] === 0, '可关 ' + cat);
  }
  ok(DEFAULT_INTERACT_LINES.catch[0] === '爸爸放心交给我吧', '接住默认台词');
  ok(pickInteractLine({ catch: '接住啦\n交给我' }, null, 'catch', () => 0) === '接住啦', '接住台词可自定义多行');
  ok(pickInteractLine({ grab: '' }, null, 'grab') === '', '清空不弹');
  for (const fx of ['catch', 'grab', 'throw', 'land', 'typing', 'music', 'hover', 'doze', 'remind']) {
    ok(FX_TRIGGERS.includes(fx) && FX_TRIGGER_LABELS[fx], '特效触发 ' + fx);
  }
  ok(INTERACT_ACTION_SLOTS.includes('catch'), '接住动作映射槽');
  ok(BINDING_SLOTS.some(s => s.key === 'catch'), '双手接住绑定槽');
  for (const slot of ['drag', 'throwFly', 'throwLand', 'typing', 'music', 'hover', 'remindBoard']) {
    ok(BINDING_SLOTS.some(s => s.key === slot), '既有动作槽 ' + slot);
  }
  const cfg = loadConfig('', []);
  cfg.stat.catch = 2; cfg.stat.grab = 3; cfg.stat.throw = 4; cfg.stat.land = 5;
  const back = loadConfig(serializeConfig(cfg), []);
  ok(back.stat.catch === 2 && back.stat.grab === 3 && back.stat.throw === 4 && back.stat.land === 5, '新统计落盘');
  const mainJs = read('../src/js/pet/main.js');
  ok(mainJs.includes("eventInteract('catch'") && mainJs.includes("eventInteract('typing'") &&
     mainJs.includes("eventInteract('music'") && mainJs.includes("eventInteract('doze'"), '接住/打字/听歌/犯困触发');
  const physJs = read('../src/js/pet/physics.js');
  ok(physJs.includes("eventInteract('grab'") && physJs.includes("eventInteract('throw'") &&
     physJs.includes("eventInteract('land'"), '抓起/抛飞/落地触发');
  ok(read('../src/js/pet/seat.js').includes("eventInteract('hover'"), '悬停触发');
  ok(read('../src/js/pet/reactions.js').includes("eventInteract('remind'"), '提醒触发');
  const panel = read('../src/js/panel/page_interact.js');
  ok(panel.includes("'catch', '拖图接住'") && panel.includes("catch: '双手接住动作'"), '面板开关与动作槽');
  console.log('test_feed4 interact-matrix ok', n);
}
