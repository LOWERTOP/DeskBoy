// feed1 喂食喷洒 + 导入友好提示断言
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import {
  FEED_ITEMS, normalizeFeedParams, feedSprayAllowed, feedBlockReason, sprayPositions,
  createFeedState, feedStep, feedSprayNow, feedStatus, feedOne, feedHitBody, matchFeedZipEntry, sprayPositionsScreen,
} from '../src/js/shared/feed_logic.js';
import {
  normalizeInteractConfig, pickInteractLine, INTERACT_LINE_CATS, INTERACT_ACTION_SLOTS,
} from '../src/js/shared/interact_logic.js';
import { FX_TRIGGERS } from '../src/js/shared/micro_fx.js';
import { friendlyImportError, friendlyFeedZipError } from '../src/js/shared/import_error.js';

let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };

// 默认关闭（桌面+移动端同口径：normalize 默认 feed=0，旧配置无字段也关）
ok(normalizeInteractConfig(null).feed === 0, 'feed 默认关');
ok(normalizeInteractConfig({}).feed === 0, '旧配置 feed 默认关');
ok(normalizeInteractConfig({ feed: 1 }).feed === 1, '手动开启生效');
// 默认参数 + 不钳上限
assert.deepEqual(normalizeFeedParams({}), { intervalMin: 10, count: 8, limitSec: 60 }); n++;
ok(normalizeFeedParams({ feed_interval_min: 9999, feed_count: 500, feed_limit_sec: 86400 }).count === 500, '数值不钳上限');
ok(normalizeFeedParams({ feed_count: 0, feed_limit_sec: -1 }).count === 8, '无效值回默认');
// 台词/动作槽/特效触发注册表
ok(INTERACT_LINE_CATS.includes('feedwin') && INTERACT_LINE_CATS.includes('feedlose'), '台词类注册');
ok(pickInteractLine({}, {}, 'feedwin') === '爸爸真棒', '成功默认台词');
ok(pickInteractLine({}, {}, 'feedlose') === '爸爸继续努力', '超时默认台词');
ok(pickInteractLine({ feedwin: ['好厉害'] }, {}, 'feedwin') === '好厉害', '台词可自定义');
ok(INTERACT_ACTION_SLOTS.includes('feed'), '动作槽注册');
ok(FX_TRIGGERS.includes('feedwin') && FX_TRIGGERS.includes('feedlose'), '特效触发注册');
// 抑制矩阵
const base = { isMain: true, ready: true };
ok(feedSprayAllowed(base), '正常可喷');
for (const k of ['hidden', 'autoHidden', 'fullscreen', 'dragging', 'phys', 'remind', 'typing', 'shotEditing', 'ring', 'peek', 'show', 'hoverPreview']) {
  ok(!feedSprayAllowed({ ...base, [k]: true }), '抑制 ' + k);
}
ok(!feedSprayAllowed({ ...base, isMain: false }), '额外大壮不喷');
// 喷洒落点钳制不飞出
const pos = sprayPositions(8, 0.5, 0.55, () => 0.99);
ok(pos.length === 8 && pos.every(p => p.x >= 0.06 && p.x <= 0.94 && p.y >= 0.06 && p.y <= 0.94), '落点钳制');
ok(pos.every(p => FEED_ITEMS.some(i => i.key === p.kind)), '物件种类合法');
// 状态序列：开启后间隔到点喷 -> 喂完 win -> 下一轮超时
const params = { intervalMin: 10, count: 3, limitSec: 60 };
const st = createFeedState();
ok(feedStep(st, 0, { enabled: false, params, allowed: true }) === null && st.phase === 'idle', '关着不喷');
ok(feedStep(st, 0, { enabled: true, params, allowed: true }) === null, '开启先计时');
ok(feedStep(st, 599, { enabled: true, params, allowed: true }) === null, '未到点不喷');
ok(feedStep(st, 600, { enabled: true, params, allowed: false }) === null && st.phase === 'idle', '到点被抑制补喷不丢');
ok(feedStep(st, 610, { enabled: true, params, allowed: true, rand: () => 0.5 }) === 'spray', '忙完补喷');
ok(st.items.length === 3 && st.deadline === 670, '喷出个数/时限');
ok(feedOne(st, st.items[0].id) === 'fed', '喂一个');
ok(feedOne(st, 9999) === null, '喂不存在物件无效');
feedOne(st, st.items[0].id, 615, 10);
ok(feedOne(st, st.items[0].id, 620, 10) === 'win' && st.phase === 'idle' && st.nextAt === 1220, '全喂完 win 结算后重计');
ok(feedStep(st, 1219, { enabled: true, params, allowed: true }) === null, '间隔未满不喷');
ok(feedStep(st, 1220, { enabled: true, params, allowed: true, rand: () => 0.5 }) === 'spray', '下一轮喷');
ok(feedStep(st, 1280, { enabled: true, params, allowed: true }) === 'timeout' && !st.items.length && st.nextAt === 1880, '超时清场结算后重计');
// 喷洒中关开关清场不结算
feedStep(st, 1880, { enabled: true, params, allowed: true, rand: () => 0.5 });
ok(feedStep(st, 1890, { enabled: false, params, allowed: true }) === null && st.phase === 'idle' && !st.items.length, '关开关清场');
// 身体命中
ok(feedHitBody(0.5, 0.55) && !feedHitBody(0.05, 0.05), '落身体判定');
// zip 条目匹配：约定名/一层目录/穿越/未知/过大
ok(matchFeedZipEntry('cake.png', 100).key === 'cake', '约定名匹配');
ok(matchFeedZipEntry('items/BONE.PNG', 100).key === 'bone', '一层目录+大小写');
ok(matchFeedZipEntry('../cake.png', 100).error === 'traversal', '穿越拒绝');
ok(matchFeedZipEntry('/cake.png', 100).error === 'traversal', '绝对路径拒绝');
ok(matchFeedZipEntry('readme.txt', 100).error === 'unknown-name', '未知文件名');
ok(matchFeedZipEntry('cake.png', 99 * 1024 * 1024).error === 'too-large', '单图过大');
// 友好报错分类：不透传原始报错
for (const [raw, kw] of [
  ['missing character.json in zip', 'character.json'],
  ['file too large: 413', '太大了'],
  ['unsupported version 9', '不兼容'],
  ['invalid zip central directory', '损坏'],
  ['permission denied', '权限'],
  ['network timeout', '网络'],
  ['weird internal code 0xDEAD', '格式不对'],
]) {
  const msg = friendlyImportError(new Error(raw));
  ok(msg.includes(kw) && !msg.includes('0xDEAD') && !msg.includes(raw), '友好提示: ' + raw);
}
ok(friendlyFeedZipError('unknown-name').includes('cake.png'), '物件 zip 未知名提示含约定名');
ok(friendlyFeedZipError('zip-too-large').includes('20MB'), '物件 zip 过大提示');
// 静态接线：面板默认关文案/参数/替换、桌宠指针接管、掩膜并入
const panel = readFileSync(new URL('../src/js/panel/page_interact.js', import.meta.url), 'utf8');
ok(panel.includes("'feed', '喂食喷洒', '默认关"), '面板开关默认关文案');
ok(panel.includes('feed-interval') && panel.includes('feed-zip-btn') && panel.includes('bindFeedItems'), '面板参数与替换接线');
const feed = readFileSync(new URL('../src/js/pet/feed.js', import.meta.url), 'utf8');
ok(feed.includes('feed_icons.js') && feed.includes('feedPointerDown'), '内置图与指针接管');
const engine = readFileSync(new URL('../src/js/engine/engine.js', import.meta.url), 'utf8');
ok(engine.includes('this.feedItems') && engine.includes("feedwin: on('feedwin')"), '引擎绘制/掩膜/触发');
const look = readFileSync(new URL('../src/js/panel/page_look.js', import.meta.url), 'utf8');
ok(look.includes('friendlyImportError(err)'), '皮肤导入友好提示接线');

// feed2 根因回归：开启后改间隔立即按新间隔重计（旧逻辑按开启时旧间隔等满）
{
  const s2 = createFeedState();
  const p10 = { intervalMin: 10, count: 3, limitSec: 60 };
  const p1 = { intervalMin: 1, count: 3, limitSec: 60 };
  feedStep(s2, 0, { enabled: true, params: p10, allowed: true });
  ok(s2.nextAt === 600, '开启按10分钟计时');
  feedStep(s2, 5, { enabled: true, params: p1, allowed: true });
  ok(s2.nextAt === 65, '改间隔1分钟立即重置计时');
  ok(feedStep(s2, 64, { enabled: true, params: p1, allowed: true }) === null, '新间隔未到点不喷');
  ok(feedStep(s2, 65, { enabled: true, params: p1, allowed: false }) === null, '到点抑制不丢');
  ok(feedStatus(s2, 70, { enabled: true, reason: feedBlockReason({ isMain: true, ready: true, typing: true }) }).reason === '打字中', '抑制原因可读');
  ok(feedStep(s2, 80, { enabled: true, params: p1, allowed: true, rand: () => 0.5 }) === 'spray', '抑制解除补喷');
  ok(feedStatus(s2, 90, { enabled: true }).phase === 'active', '进行中状态');
}
// feed2 立即喷一次：手动开局不动定时、进行中拒绝
{
  const s3 = createFeedState();
  const p = { intervalMin: 10, count: 2, limitSec: 60 };
  feedStep(s3, 0, { enabled: true, params: p, allowed: true });
  ok(feedSprayNow(s3, 10, p, () => 0.5) && s3.phase === 'active' && s3.nextAt === 0, '立即喷结算后才重计间隔');
  ok(!feedSprayNow(s3, 11, p, () => 0.5), '进行中拒绝重复喷');
  ok(feedStatus(s3, 10, { enabled: false }).phase === 'off', '关着状态 off');
  feedOne(s3, s3.items[0].id, 40, 10); feedOne(s3, s3.items[0].id, 40, 10);
  ok(s3.nextAt === 640, '喂完结算后才重计间隔');
  ok(feedStatus(s3, 140, { enabled: true }).remainSec === 500, '倒计时剩余秒数');
}
// feed2 开发者模式门控：诊断行/立即喷仅 dev_overlay 开时露出
ok(panel.includes('p.dev_overlay') && panel.includes('feed-now-btn') && panel.includes('feed-status-text'), '诊断行开发者模式门控');
const mainJs = readFileSync(new URL('../src/js/pet/main.js', import.meta.url), 'utf8');
ok(mainJs.includes("p.cmd === 'feed-now'") && mainJs.includes("'feed-status'"), '立即喷/状态回传接线');

// feed2 全屏喷洒：散落整个屏幕不挤身体边、网格分布覆盖四象限
{
  let seed = 7; const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const scr = sprayPositionsScreen(8, rand);
  ok(scr.length === 8 && scr.every(p => p.x >= 0.04 && p.x <= 0.96 && p.y >= 0.06 && p.y <= 0.94), '全屏落点范围');
  ok(Math.max(...scr.map(p => p.x)) - Math.min(...scr.map(p => p.x)) > 0.6, '横向散满屏幕');
  ok(Math.max(...scr.map(p => p.y)) - Math.min(...scr.map(p => p.y)) > 0.4, '纵向散满屏幕');
  const s4 = createFeedState();
  feedStep(s4, 0, { enabled: true, params: { intervalMin: 1, count: 8, limitSec: 60, screen: true }, allowed: true, rand });
  ok(feedStep(s4, 60, { enabled: true, params: { intervalMin: 1, count: 8, limitSec: 60, screen: true }, allowed: true, rand }) === 'spray' && s4.items.length === 8, '桌面全屏参数喷洒');
}
// feed2 精致图标：渐变/高光/投影齐全，7 种都在
{
  const icons = readFileSync(new URL('../src/js/shared/feed_icons.js', import.meta.url), 'utf8');
  for (const k of ['cake', 'bone', 'jelly', 'chips', 'chocolate', 'gum', 'lollipop']) ok(icons.includes(k + ':'), '图标 ' + k);
  ok((icons.match(/Gradient/g) || []).length >= 7 && icons.includes('SHADOW'), '图标渐变与投影');
}
// feed2 覆盖层：fx feed 层绘制、穿透、清场分层
{
  const fx = readFileSync(new URL('../src/js/fx.js', import.meta.url), 'utf8');
  ok(fx.includes('drawFeed') && fx.includes("scenes.feed") && fx.includes("payload.type === 'feed'"), 'fx 喂食层');
  const lib = readFileSync(new URL('../src-tauri/src/lib.rs', import.meta.url), 'utf8');
  ok(lib.includes('set_ignore_cursor_events(true)'), '覆盖层穿透不挡桌面');
  ok(lib.includes('layer == "feed"') && lib.includes('还有其他层场景时不藏窗'), '清场分层不误藏');
  ok(feed.includes('pollScreenDrag') && feed.includes('clearScreenLayer'), '桌面拖喂与清场');
}

console.log(`test_feed1: ${n} assertions ok`);
