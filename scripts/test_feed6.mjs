// feed6：喂食中隐藏/全屏清场中止 + 极端个数分批建窗防冻结
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import {
  createFeedState, feedStep, feedSprayNow, feedOne, normalizeFeedParams,
} from '../src/js/shared/feed_logic.js';
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const read = p => readFileSync(new URL(p, import.meta.url), 'utf8');
const svc = read('../android/app/src/main/java/com/dazhuang/pet/PetOverlayService.kt');
const feedJs = read('../src/js/pet/feed.js');

const params = { intervalMin: 10, count: 8, limitSec: 60, screen: true, aspect: 0.5 };
const rand = () => 0.5;

// 1 隐藏中止：active 中 suspended -> abort 清场、不结算、间隔从中止重计
{
  const st = createFeedState();
  ok(feedSprayNow(st, 100, params, rand), '开局喷洒');
  ok(st.phase === 'active' && st.items.length === 8, '进行中 8 件');
  const ev = feedStep(st, 130, { enabled: true, params, allowed: false, suspended: true });
  ok(ev === 'abort', '隐藏返回 abort');
  ok(st.phase === 'idle' && st.items.length === 0, '中止清场回 idle');
  ok(st.nextAt === 130 + 600, '间隔从中止时刻重计');
  ok(feedOne(st, 0, 131, 10) === null, '中止后拖喂不计数');
  // 恢复显示不续局：未到 nextAt 不喷
  ok(feedStep(st, 200, { enabled: true, params, allowed: true }) === null, '恢复不续局不补喷');
  ok(st.phase === 'idle', '恢复后仍 idle 等下一局');
}
// 2 idle 时 suspended 不误中止、不改计时；关开关时中止不排 nextAt
{
  const st = createFeedState();
  feedStep(st, 0, { enabled: true, params, allowed: true });
  const nextAt = st.nextAt;
  ok(feedStep(st, 10, { enabled: true, params, allowed: false, suspended: true }) === null, 'idle 隐藏无事件');
  ok(st.nextAt === nextAt, 'idle 隐藏不改下次喷洒');
  const st2 = createFeedState();
  feedSprayNow(st2, 0, params, rand);
  ok(feedStep(st2, 5, { enabled: false, params, allowed: false, suspended: true }) === 'abort', '关开关+隐藏也中止');
  ok(st2.nextAt === 0 && st2.items.length === 0, '关开关中止不排计时');
}
// 3 极端个数不钳：1000+ 参数原样保留（靠分批建窗防冻结，不砍用户设定）
ok(normalizeFeedParams({ feed_count: 1500 }).count === 1500, '个数 1500 不钳制');
{
  const st = createFeedState();
  ok(feedSprayNow(st, 0, { ...params, count: 1200 }, rand), '1200 件开局');
  ok(st.items.length === 1200, '1200 件全生成');
  ok(feedStep(st, 1, { enabled: true, params, allowed: false, suspended: true }) === 'abort', '极端局隐藏可中止');
  ok(st.items.length === 0, '极端局中止清场');
}
// 4 运行时接线：suspended 来自 hidden/autoHidden，abort 清覆盖层，回调守卫
ok(/suspended = !!\(S\.hidden \|\| S\.autoHidden\)/.test(feedJs), 'suspended 同源隐藏状态');
ok(feedJs.includes("ev === 'abort'") && feedJs.includes('clearScreenLayer()'), 'abort 清食物层');
ok(feedJs.includes('__petFeedAbort'), '原生中止回调已接');
ok(/__petFeedDrop[\s\S]{0,120}S\.hidden/.test(feedJs), '隐藏时拖喂回调不计数');
// 5 安卓原生：隐藏/键盘收起清窗+通知前端；分批建窗 gen 中止
ok(svc.includes('clearFeedForHidden()'), '隐藏清食物窗');
ok((svc.match(/clearFeedForHidden\(\)/g) || []).length >= 3, '隐藏与键盘两路径都清');
ok(svc.includes('__petFeedAbort'), '原生通知前端中止');
ok(svc.includes('FEED_SYNC_MAX') && svc.includes('FEED_BUILD_BATCH'), '分批阈值与批量');
ok(/feedBuildTick[\s\S]{0,400}feedBuildGen != feedGen/.test(svc), '批间查 gen 可中止');
ok(/specs\.size > FEED_SYNC_MAX/.test(svc), '极端个数走分批不走同步循环');
ok(/clearFeedWindowsOnMain\(\) \{[\s\S]{0,200}feedBuildQueue\.clear\(\)/.test(svc), '清场停建窗队列');
// 6 镜像一致
for (const f of ['js/pet/feed.js', 'js/shared/feed_logic.js']) {
  ok(read(`../src/${f}`) === read(`../android/app/src/main/assets/pet/${f}`), `镜像一致 ${f}`);
}
console.log(`test_feed6 ok (${n})`);
