// feed3：间隔结算后重计 / 时限设定即时生效 / 中途松手不清场 / 设置矩阵审计
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { createFeedState, feedStep, feedSprayNow, feedOne, normalizeFeedParams } from '../src/js/shared/feed_logic.js';
import { loadConfig, serializeConfig } from '../src/js/config.js';
import { PANEL_PET_FIELDS } from '../src/js/shared/save_merge.js';
import { normalizeInteractConfig, INTERACT_LINE_CATS, INTERACT_ACTION_SLOTS } from '../src/js/shared/interact_logic.js';
import { FX_TRIGGERS } from '../src/js/shared/micro_fx.js';
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const P = { intervalMin: 10, count: 3, limitSec: 60 };

// 1 间隔：喷洒时不排下一轮，超时结算后才重计（局时长不吃间隔）
{
  const st = createFeedState();
  feedStep(st, 0, { enabled: true, params: P, allowed: true });
  ok(feedStep(st, 600, { enabled: true, params: P, allowed: true, rand: () => 0.5 }) === 'spray', '到点喷');
  ok(st.nextAt === 0 && st.deadline === 660, '喷洒中不排下一轮');
  ok(feedStep(st, 659, { enabled: true, params: P, allowed: true }) === null, '时限内不超时');
  ok(feedStep(st, 660, { enabled: true, params: P, allowed: true }) === 'timeout', '设定60秒准时超时');
  ok(st.nextAt === 1260, '超时结算后重计10分钟');
}
// 喂完结算后重计；中途松手（没喂到）不清场、其余不动
{
  const st = createFeedState();
  feedSprayNow(st, 100, P, () => 0.5);
  const before = st.items.length;
  ok(feedOne(st, 9999, 110, 10) === null && st.items.length === before && st.phase === 'active', '中途松手没喂到不清场');
  ok(feedOne(st, st.items[0].id, 120, 10) === 'fed' && st.phase === 'active' && st.nextAt === 0, '喂一个不结算不重计');
  feedOne(st, st.items[0].id, 130, 10);
  ok(feedOne(st, st.items[0].id, 140, 10) === 'win' && st.nextAt === 740, '全喂完结算后重计');
}
// 2 时限中途改立即生效：60->30 提前超时，60->120 延后
{
  const st = createFeedState();
  feedSprayNow(st, 0, P, () => 0.5);
  ok(feedStep(st, 10, { enabled: true, params: { ...P, limitSec: 30 }, allowed: true }) === null && st.deadline === 30, '时限改30截止平移');
  ok(feedStep(st, 30, { enabled: true, params: { ...P, limitSec: 30 }, allowed: true }) === 'timeout', '改后30秒超时');
  const st2 = createFeedState();
  feedSprayNow(st2, 0, P, () => 0.5);
  feedStep(st2, 10, { enabled: true, params: { ...P, limitSec: 120 }, allowed: true });
  ok(st2.deadline === 120 && feedStep(st2, 61, { enabled: true, params: { ...P, limitSec: 120 }, allowed: true }) === null, '时限改120不提前超时');
}
// 3 设置矩阵：登记/落盘往返/默认关/台词/动作/特效触发
for (const k of ['feed_interval_min', 'feed_count', 'feed_limit_sec']) ok(PANEL_PET_FIELDS.includes(k), '登记 ' + k);
{
  const cfg = loadConfig('', []);
  cfg.pet.feed_interval_min = 1; cfg.pet.feed_count = 5; cfg.pet.feed_limit_sec = 30;
  cfg.stat.feed = 3; cfg.stat.feedwin = 2;
  const back = loadConfig(serializeConfig(cfg), []);
  ok(back.pet.feed_interval_min === 1 && back.pet.feed_count === 5 && back.pet.feed_limit_sec === 30, '三项落盘重启生效');
  ok(back.stat.feed === 3 && back.stat.feedwin === 2, '统计落盘');
  ok(normalizeFeedParams(back.pet).limitSec === 30, '运行时读到设定时限');
}
ok(normalizeInteractConfig({}).feed === 0, '默认关');
ok(INTERACT_LINE_CATS.includes('feeddrag') && INTERACT_LINE_CATS.includes('feedwin') && INTERACT_LINE_CATS.includes('feedlose'), '台词分类含拖拽提示');
ok(INTERACT_ACTION_SLOTS.includes('feed'), '动作映射槽');
for (const t of ['feed', 'feedwin', 'feedlose']) ok(FX_TRIGGERS.includes(t), '特效触发 ' + t);
// 4 拖拽防选中文字 + 松手不清场接线
const feedJs = readFileSync(new URL('../src/js/pet/feed.js', import.meta.url), 'utf8');
ok(feedJs.includes('fxSetIgnore') && feedJs.includes('overItem || screenDrag'), '食物上/拖拽中接管鼠标');
ok(feedJs.includes('pollBusy'), '光标轮询单飞防误判松手');
ok(feedJs.includes('没喂到身体'), '松手没喂到不清场');
const panel = readFileSync(new URL('../src/js/panel/page_interact.js', import.meta.url), 'utf8');
ok(panel.includes("bindHold('feed-limit', 'feed_limit_sec', 60, true)"), '时限输入即保存');
const libRs = readFileSync(new URL('../src-tauri/src/lib.rs', import.meta.url), 'utf8');
ok(libRs.includes('fn fx_set_ignore') && libRs.includes('fx_set_ignore,'), 'Rust fx穿透命令注册');
console.log('test_feed3 ok', n);

// 5 喂食提示与暂存提示不串 + 食物大小随机
{
  const mainJs = readFileSync(new URL('../src/js/pet/main.js', import.meta.url), 'utf8');
  ok(mainJs.includes('feedDragging()') && mainJs.includes('feedDragHint()'), '拖食物提示走feeddrag台词');
  ok(mainJs.includes("if (feedActive()) { showDropBadge(false); return; }"), '喂食中不亮暂存提示');
  const { DEFAULT_INTERACT_LINES } = await import('../src/js/shared/interact_logic.js');
  ok(DEFAULT_INTERACT_LINES.feeddrag[0] === '爸爸喂我', '默认提示爸爸喂我');
  const { sprayPositionsScreen, sprayPositions } = await import('../src/js/shared/feed_logic.js');
  let seed = 3; const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const scr = sprayPositionsScreen(20, rand);
  ok(scr.every(p => p.scale >= 0.7 && p.scale <= 1.35), '桌面大小倍率范围');
  ok(Math.max(...scr.map(p => p.scale)) - Math.min(...scr.map(p => p.scale)) > 0.3, '大小有大有小');
  ok(sprayPositions(8, 0.5, 0.55, rand).every(p => p.scale >= 0.7 && p.scale <= 1.35), '移动大小倍率范围');
  const fxJs = readFileSync(new URL('../src/js/fx.js', import.meta.url), 'utf8');
  ok(fxJs.includes('Math.min(120, Math.max(56,'), '桌面食物56-120px钳制');
}
console.log('test_feed3 extra ok');
