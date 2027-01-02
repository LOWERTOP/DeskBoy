// 喂食喷洒运行时：定时喷洒、拖物件喂到身体、结算台词。
// 桌面：食物喷满整个屏幕，画在全屏穿透 fx 覆盖层，食物外不挡桌面操作，
// 全局光标轮询拖喂（fx 层不吃鼠标）；安卓：原生全屏透明层同口径喷满屏，
// 食物外靠 TouchableRegion 穿透不挡其他应用，原生拖喂回调 __petFeedDrop；
// 原生不支持穿透时退回悬浮窗画布内散落（feed4，kaiwen 反馈安卓没全屏）。
import { engine, S, IS_MAIN, now, canvas } from './state.js';
import { bridge } from '../bridge.js';
import { FEED_BUILTIN_SVG } from '../shared/feed_icons.js';
import { interactCfg, bumpStat, sayInteract } from './react_common.js';
import {
  FEED_ITEMS, FEED_CUSTOM_PREFIX, normalizeFeedParams, feedBlockReason,
  createFeedState, feedStep, feedSprayNow, feedStatus, feedOne, feedHitBody,
} from '../shared/feed_logic.js';
import { resolveInteractSlot, pickInteractLine } from '../shared/interact_logic.js';


const imgCache = new Map();
function itemImage(kind) {
  let url = '';
  try { url = localStorage.getItem(FEED_CUSTOM_PREFIX + kind) || ''; } catch (_) { url = ''; }
  const src = url || FEED_BUILTIN_SVG[kind];
  const hit = imgCache.get(kind);
  if (hit && hit.src === src) return hit.img;
  const img = new Image();
  img.src = src;
  imgCache.set(kind, { src, img });
  return img;
}

const st = createFeedState();
let dragItem = null; // 画布退回模式 {id, dx, dy} 归一化偏移
const DESKTOP = () => bridge.isDesktop();
const ANDROID = () => bridge.isAndroid();
let androidFallback = false; // 原生全屏层不可用（无穿透）时退回画布内散落
let androidPetSyncAt = 0;
const sentImgSrc = new Map(); // kind -> 已发原生层的图片 src，换图才重发
const rasterCache = new Map(); // src -> PNG dataURL
let screenInfo = null; // fx 全屏层虚拟屏幕 {x,y,w,h} 物理像素
let screenDrag = null; // 桌面拖食物 {id, dx, dy} 物理偏移
let mouseWasDown = false;
let pollAt = 0;
let pollBusy = false; // 光标轮询单飞：防异步结果乱序把拖拽误判松手
let fxIgnore = true; // fx 覆盖层当前穿透状态（食物上/拖拽中临时接管鼠标防选中文字）
let fxEnsureAt = 0;

function primaryMonitor() {
  const mons = S.monitors || [];
  return mons.find(m => m.primary) || mons[0] || { w: 360, h: 640 };
}
function params() {
  const m = primaryMonitor();
  return {
    ...normalizeFeedParams(S.cfg.pet),
    screen: DESKTOP() || ANDROID(),
    aspect: m.h > 0 ? m.w / m.h : 1.6,
  };
}
/** 安卓食物 dp 大小：基准按短边比例，随机倍率后钳 40–96dp 有大有小。 */
function androidItemDp(it) {
  const m = primaryMonitor();
  const base = Math.min(76, Math.max(52, Math.min(m.w, m.h) * 0.17));
  return Math.round(Math.min(96, Math.max(40, base * (it.scale || 1))));
}
function petCenterDp() {
  const lay = engine.layout();
  return { x: S.x + lay.W / 2, y: S.y + lay.H * 0.55, r: Math.max(lay.W, lay.H) * 0.5 };
}
function itemSize() {
  if (!screenInfo) return 84;
  return Math.round(Math.min(112, Math.max(68, Math.min(screenInfo.w, screenInfo.h) * 0.1)));
}
/** 单个食物像素大小：基准 × 随机倍率，钳 56–120px 有大有小不太小也不太大。 */
function itemPx(it) {
  return Math.round(Math.min(120, Math.max(56, itemSize() * (it.scale || 1))));
}
function syncItems() {
  if (DESKTOP()) {
    engine.feedItems = [];
    if (screenInfo && st.items.length) {
      const lay = engine.layout();
      bridge.fxSend({
        type: 'feed', id: 'feed', ox: screenInfo.x, oy: screenInfo.y,
        w: screenInfo.w, h: screenInfo.h, size: itemSize(),
        pet: { x: S.x + lay.W / 2, y: S.y + lay.H * 0.55 },
        items: st.items.map(it => ({
          id: it.id, kind: it.kind, born: it.born, size: itemPx(it),
          x: screenInfo.x + it.x * screenInfo.w,
          y: screenInfo.y + it.y * screenInfo.h,
        })),
      });
    } else if (screenInfo) {
      bridge.fxSend({ type: 'clear', layer: 'feed' });
    }
    return;
  }
  if (ANDROID() && !androidFallback) { syncAndroidItems(); return; }
  engine.feedItems = st.items.map(it => ({ ...it, img: itemImage(it.kind) }));
  engine._dirty = true;
  S.maskForce = true; // 物件进出命中掩膜，穿透区随之更新
}
/** 物件图栅格化 PNG dataURL 给原生层（内置 SVG 原生解不了；自定义图同走此路统一尺寸）。 */
function rasterize(kind, done) {
  const img = itemImage(kind);
  const src = img.src;
  if (rasterCache.has(src)) { done(rasterCache.get(src)); return; }
  const draw = () => {
    try {
      const c = document.createElement('canvas');
      c.width = 192; c.height = 192;
      c.getContext('2d').drawImage(img, 0, 0, 192, 192);
      const url = c.toDataURL('image/png');
      rasterCache.set(src, url);
      done(url);
    } catch (_) { done(''); }
  };
  if (img.complete && img.naturalWidth) draw();
  else { img.addEventListener('load', draw, { once: true }); img.addEventListener('error', () => done(''), { once: true }); }
}
function syncAndroidItems() {
  engine.feedItems = [];
  if (!st.items.length) { bridge.feedScreenClear(); sentImgSrc.clear(); return; }
  const kinds = [...new Set(st.items.map(it => it.kind))];
  const images = {};
  let pending = 0;
  const send = () => {
    if (st.phase !== 'active' || !st.items.length) return;
    const ok = bridge.feedScreenShow(JSON.stringify({
      pet: petCenterDp(),
      hint: feedDragHint(),
      items: st.items.map(it => ({
        id: it.id, kind: it.kind, x: it.x, y: it.y,
        size: androidItemDp(it), age: Math.max(0, now() - (it.born || 0)),
      })),
      images,
    }));
    if (!ok) { // 原生无穿透：退回画布内散落，本局不再重试全屏层
      androidFallback = true;
      engine.feedItems = st.items.map(it => ({ ...it, img: itemImage(it.kind) }));
      engine._dirty = true;
      S.maskForce = true;
    }
  };
  for (const kind of kinds) {
    const src = itemImage(kind).src;
    if (sentImgSrc.get(kind) === src) continue;
    pending++;
    rasterize(kind, url => {
      if (url) { images[kind] = url; sentImgSrc.set(kind, src); }
      if (--pending === 0) send();
    });
  }
  if (!pending) send();
}
function setFxIgnore(ignore) {
  if (fxIgnore === ignore) return;
  fxIgnore = ignore;
  bridge.fxSetIgnore(ignore).catch(() => {});
}
async function showScreenLayer() {
  const info = await bridge.fxShow().catch(() => null);
  if (info && !info.error && info.w) screenInfo = info;
  if (!fxIgnore) bridge.fxSetIgnore(false).catch(() => {}); // fx_show 会重置穿透，拖拽中补回接管
  syncItems();
}
function clearScreenLayer() {
  setFxIgnore(true);
  if (ANDROID()) { bridge.feedScreenClear(); sentImgSrc.clear(); return; }
  if (!DESKTOP()) return;
  bridge.fxSend({ type: 'clear', layer: 'feed' });
  bridge.fxHide(); // Rust 侧有其他层场景时不藏窗
}

function settle(kind, t) {
  bumpStat('feed');
  if (kind === 'feedwin') bumpStat('feedwin');
  sayInteract(kind, 2.6, 0.5, 0.25, t);
  engine.noteFxEvent(kind, 2.6, t);
  const cfg = interactCfg();
  const act = resolveInteractSlot(
    { feed: cfg.actions.feed, ...(S.charSpec && S.charSpec.bindings) },
    id => engine.hasAction(id), 'feed');
  if (act && engine.act !== act && !S.dragging && !S.remind) {
    engine.setAction(act, t, { dwell: 3 });
  }
  syncItems();
  if (!st.items.length) clearScreenLayer();
}
function onFed(r, t) {
  if (r === 'win') { settle('feedwin', t); return; }
  if (r !== 'fed') return;
  engine.addParticles('heart', 0.5, 0.4, 6, t);
  const cfg = interactCfg();
  const act = resolveInteractSlot(
    { feed: cfg.actions.feed, ...(S.charSpec && S.charSpec.bindings) },
    id => engine.hasAction(id), 'feed');
  if (act && engine.act !== act && !S.dragging && !S.remind) engine.setAction(act, t, { dwell: 2 });
  syncItems();
}

function feedEnabled() {
  const cfg = interactCfg();
  return !!(cfg.enabled && cfg.feed);
}
function blockReason() {
  return feedBlockReason({
    isMain: IS_MAIN, ready: S.ready, hidden: S.hidden, autoHidden: S.autoHidden,
    fullscreen: S.fullscreen, dragging: S.dragging, phys: !!S.phys,
    remind: !!S.remind, typing: !!S.typingActive,
    shotEditing: !!(S.react && S.react.active && S.react.kind === 'shot' && S.react.editing),
    ring: !!S.ring, peek: !!S.peek, show: !!S.show, hoverPreview: !!S.hoverPreview,
  });
}
function onSpray(t) {
  dragItem = null;
  screenDrag = null;
  mouseWasDown = true; // 喷出瞬间若正按着鼠标，不误抓食物
  androidFallback = false; // 每局先试原生全屏层
  if (DESKTOP()) showScreenLayer(); else syncItems();
  engine.setOSD('info', `食物喷满屏幕啦，快拖 ${st.total} 个给我！`, 0, 2.2);
  engine.noteFxEvent('feed', 2.6, t);
}

/** 桌面全屏拖喂：fx 层穿透不吃鼠标，靠全局光标+左键边沿轮询（仅进行中）。 */
function pollScreenDrag(t) {
  if (pollBusy || t - pollAt < 0.03) return;
  pollAt = t;
  pollBusy = true;
  // 圆环/纸飞机关闭可能藏 fx 窗：进行中每秒确保覆盖层在
  if (t - fxEnsureAt > 1) { fxEnsureAt = t; showScreenLayer(); }
  Promise.all([bridge.cursorPos(), bridge.lbuttonDown()]).then(([cur, down]) => {
    pollBusy = false;
    if (st.phase !== 'active' || !screenInfo || !cur) { setFxIgnore(true); return; }
    const [cx, cy] = cur;
    // 光标在食物上或拖拽中：覆盖层接管鼠标，下层窗口不再选中文字；其余区域穿透
    const overItem = st.items.some(it => Math.hypot(
      cx - (screenInfo.x + it.x * screenInfo.w),
      cy - (screenInfo.y + it.y * screenInfo.h)) <= itemPx(it) * 0.62);
    setFxIgnore(!(overItem || screenDrag));
    if (down && !mouseWasDown && !screenDrag) {
      for (let i = st.items.length - 1; i >= 0; i--) {
        const it = st.items[i];
        const ix = screenInfo.x + it.x * screenInfo.w;
        const iy = screenInfo.y + it.y * screenInfo.h;
        if (Math.hypot(cx - ix, cy - iy) <= itemPx(it) * 0.62) {
          screenDrag = { id: it.id, dx: ix - cx, dy: iy - cy };
          break;
        }
      }
    } else if (down && screenDrag) {
      const it = st.items.find(x => x.id === screenDrag.id);
      if (it) {
        it.x = Math.min(0.98, Math.max(0.02, (cx + screenDrag.dx - screenInfo.x) / screenInfo.w));
        it.y = Math.min(0.98, Math.max(0.02, (cy + screenDrag.dy - screenInfo.y) / screenInfo.h));
        syncItems();
      }
    } else if (!down && screenDrag) {
      const it = st.items.find(x => x.id === screenDrag.id);
      screenDrag = null;
      const lay = engine.layout();
      const px = S.x + lay.W / 2, py = S.y + lay.H * 0.55;
      const pr = Math.max(lay.W, lay.H) * 0.5;
      // 没喂到身体：食物停在松手处、其余不动，绝不清场（只有喂完/超时/关开关清场）
      if (it && Math.hypot(cx - px, cy - py) <= pr) onFed(feedOne(st, it.id, now(), params().intervalMin), now());
      else syncItems();
    }
    mouseWasDown = !!down;
  }).catch(() => { pollBusy = false; });
}

/** 主循环每帧调用（仅主宠）：开关关零开销早退；到点抑制则补喷不丢。 */
export function updateFeed(t) {
  if (!IS_MAIN || !S.cfg) return;
  const enabled = feedEnabled();
  if (!enabled && st.phase === 'idle' && !st.items.length && !st.nextAt) return;
  // 隐藏/全屏自动隐藏即中止本局（feed6）：食物小窗立即清场不挡触摸，
  // 不结算不计数，恢复不续局、间隔从中止重计（口径见 feed_logic）
  const suspended = !!(S.hidden || S.autoHidden);
  const ev = feedStep(st, t, { enabled, params: params(), allowed: !blockReason(), suspended });
  if (ev === 'spray') onSpray(t);
  else if (ev === 'abort') { dragItem = null; screenDrag = null; syncItems(); clearScreenLayer(); }
  else if (ev === 'timeout') { dragItem = null; screenDrag = null; settle('feedlose', t); }
  else if (!enabled) { dragItem = null; screenDrag = null; syncItems(); clearScreenLayer(); }
  else if (DESKTOP() && st.phase === 'active') pollScreenDrag(t);
  else if (ANDROID() && !androidFallback && st.phase === 'active' && t - androidPetSyncAt > 0.3) {
    // 桌宠被拖动/旋转后原生层喂食判定点跟上（低频只发中心点，不重发食物）
    androidPetSyncAt = t;
    const p = petCenterDp();
    bridge.feedScreenPet(p.x, p.y, p.r);
  }
}

/** 安卓原生全屏层拖喂回调：食物拖到身体松手，原生已判定命中，这里结算计数。 */
if (typeof window !== 'undefined') {
  window.__petFeedDrop = id => {
    if (st.phase !== 'active' || S.hidden || S.autoHidden) return;
    onFed(feedOne(st, Number(id), now(), params().intervalMin), now());
  };
  // 原生侧隐藏/键盘收起已先清食物窗时同步中止状态机（feed6），防超时后台词结算
  window.__petFeedAbort = () => {
    if (st.phase !== 'active') return;
    const t = now();
    feedStep(st, t, { enabled: feedEnabled(), params: params(), allowed: false, suspended: true });
    dragItem = null; screenDrag = null;
    syncItems(); clearScreenLayer();
  };
}

/** 开发者模式「立即喷一次」：手动开一局，不影响定时；关着/进行中返回 false。 */
export function feedManualSpray() {
  if (!IS_MAIN || !S.cfg || !feedEnabled()) return false;
  const t = now();
  if (!feedSprayNow(st, t, params())) return false;
  onSpray(t);
  return true;
}

/** 开发者模式诊断：下次喷洒倒计时 / 抑制原因（面板互动页显示）。 */
export function feedStatusInfo() {
  if (!IS_MAIN || !S.cfg) return { phase: 'off', remainSec: 0, reason: '' };
  return feedStatus(st, now(), { enabled: feedEnabled(), reason: blockReason() });
}

function normPoint(e) {
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height || !Number.isFinite(e.clientX)) return null;
  return { x: (e.clientX - rect.left) / rect.width, y: (e.clientY - rect.top) / rect.height };
}

/** 按下命中物件则接管手势（返回 true，拖宠/互动不再处理）。 */
export function feedPointerDown(e) {
  // 桌面走全屏光标轮询、安卓走原生全屏层拖喂；只有安卓退回画布模式才走这里
  if (!IS_MAIN || DESKTOP() || (ANDROID() && !androidFallback) || st.phase !== 'active' || e.button > 0) return false;
  const p = normPoint(e);
  if (!p) return false;
  for (let i = st.items.length - 1; i >= 0; i--) {
    const it = st.items[i];
    if (Math.abs(p.x - it.x) <= 0.14 * (it.scale || 1) && Math.abs(p.y - it.y) <= 0.14 * (it.scale || 1)) {
      dragItem = { id: it.id, dx: it.x - p.x, dy: it.y - p.y };
      return true;
    }
  }
  return false;
}

export function feedPointerMove(e) {
  if (!dragItem) return false;
  const p = normPoint(e);
  if (!p) return true;
  const it = st.items.find(x => x.id === dragItem.id);
  if (it) {
    it.x = Math.min(0.95, Math.max(0.05, p.x + dragItem.dx));
    it.y = Math.min(0.95, Math.max(0.05, p.y + dragItem.dy));
    syncItems();
  }
  return true;
}

/** 松手：落在身体上喂掉（计数/动作/特效），全喂完结算成功；没喂到留在原地。 */
export function feedPointerUp() {
  if (!dragItem) return false;
  const it = st.items.find(x => x.id === dragItem.id);
  dragItem = null;
  if (it && feedHitBody(it.x, it.y)) onFed(feedOne(st, it.id, now(), params().intervalMin), now());
  return true;
}

export function feedActive() { return st.phase === 'active'; }
/** 正在拖食物（桌面/移动）：暂存拖放提示须让位，喂食提示单独走 feeddrag 台词。 */
export function feedDragging() { return !!(screenDrag || dragItem); }
export function feedDragHint() {
  const cfg = interactCfg();
  return pickInteractLine(cfg.lines, S.charSpec && S.charSpec.interactLines, 'feeddrag') || '';
}
export { FEED_ITEMS };
