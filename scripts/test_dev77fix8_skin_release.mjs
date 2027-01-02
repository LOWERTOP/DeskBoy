// fix8：换肤显式释放旧皮肤 canvas GPU 后备（不等 GC）
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { releaseCanvas, releaseCanvases, collectActionFrameCanvases, releaseCacheEntry }
  from '../src/js/shared/canvas_release.js';

let n = 0;
const fake = (w, h) => ({ width: w, height: h });

// 去重：sprites 与 actionFrames 首帧同一对象只释放一次
{
  const shared = fake(1875, 1186);
  const seen = new Set();
  assert.equal(releaseCanvas(shared, seen), 1875 * 1186 * 4); n++;
  assert.equal(shared.width, 0); assert.equal(shared.height, 0); n += 2;
  assert.equal(releaseCanvas(shared, seen), 0); n++;
}
// 新皮肤画布在 seen 里不被误释放
{
  const keep = fake(600, 712), old = fake(600, 712);
  const seen = new Set([keep]);
  releaseCanvases([old, keep, null, undefined], seen);
  assert.equal(old.width, 0); assert.equal(keep.width, 600); n += 2;
}
// 收集帧/闭眼/分组
{
  const a = fake(10, 10), b = fake(10, 10), c = fake(10, 10), d = fake(10, 10);
  const frames = new Map([['x', [{ canvas: a, closedCanvas: b, closedGroups: [{ canvas: c }] }, { canvas: d }]]]);
  assert.deepEqual(collectActionFrameCanvases(frames), [a, b, c, d]); n++;
  assert.deepEqual(collectActionFrameCanvases(null), []); n++;
}
// 缓存条目只释放自有 canvas，不碰 src 精灵
{
  const src = fake(100, 100), c = fake(50, 50), tile = fake(20, 20);
  releaseCacheEntry({ src, c });
  releaseCacheEntry({ tile });
  assert.equal(c.width, 0); assert.equal(tile.width, 0); assert.equal(src.width, 100); n += 3;
}
// engine 接入点存在（换肤释放旧帧/临时源图、缓存清理、缓冲替换、blend 结束）
{
  const eng = readFileSync(new URL('../src/js/engine/engine.js', import.meta.url), 'utf8');
  for (const needle of [
    'oldFrameCanvases = collectActionFrameCanvases(this.actionFrames)',
    'releaseCanvases(oldFrameCanvases, seen)',
    'releaseCanvases(temp, seen)',
    'releaseCanvases([this.stage, this.blendBuf, this.blinkBuf, this.scratch])',
    'releaseCacheEntry(entry)',
    'releaseCanvas(this.blend.snap); this.blend = null',
  ]) { assert.ok(eng.includes(needle), needle); n++; }
  // 加载失败不释放旧皮肤：释放点在编译之后、validActions 校验之后
  assert.ok(eng.indexOf('releaseCanvases(oldFrameCanvases') > eng.indexOf('没有可用的动作图片')); n++;
}
// 量化：小黄人 289 帧名义保留
{
  const nominal = 289 * 1875 * 1186 * 4;
  assert.ok(nominal > 2.3 * 1024 ** 3 && nominal < 2.5 * 1024 ** 3); n++;
}
console.log(`test_dev77fix8_skin_release: ${n} assertions passed`);
