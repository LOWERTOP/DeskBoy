// 桌宠主逻辑：动作循环、拖拽抛飞、多屏窗口吸附跟随、提醒、听歌、音量、剪贴板
import { bridge } from './bridge.js';
import { Engine } from './engine.js';
import {
  loadConfig, serializeConfig, getActiveCharState, setActiveCharState, todayStr, DEFAULT_SKIN
} from './config.js';
import {
  BUILTIN_DAZHUANG, CharacterRegistry, isTriggerAction, resolveAssetUrls
} from './character.js';

const canvas = document.getElementById('pet');
const engine = new Engine(canvas);
const registry = new CharacterRegistry();

// 多只大壮：pet.html?inst=2..6 表示额外的大壮窗口
const INST = (() => {
  try { return new URLSearchParams(location.search).get('inst') || ''; } catch (_) { return ''; }
})();
const LABEL = INST ? `pet${INST}` : 'pet';
const IS_MAIN = !INST;

const THROW_MIN = 500, THROW_MAX = 3400, THROW_BOOST = 1000, GRAVITY = 3400;
const BOUNCE_K = 0.30, THROW_FRICTION = 0.72, TUMBLE_HOLD = 0.55;
const KEY_COOLDOWN = 0.035, TYPING_HOLD = 1.2;
const HOVER_DELAY = 2.0, HOVER_KEEP = 2.6, SHY_HOLD = 3.0;
const REMIND_SHOW = 6.0;
const CLIP_EXPIRE = 2.5;
const MUSIC_START = 0.8, MUSIC_STOP = 1.5, NOTE_GAP = [0.34, 0.62];
const AUDIO_LOST = 2.5;
const SLIDE_DUR = 0.34;

const S = {
  cfg: null, charSpec: BUILTIN_DAZHUANG, ready: false,
  x: 0, y: 0, coordScale: 1,
  work: { x: 0, y: 0, w: 1920, h: 1080 },
  monitors: [],
  slide: null, dragging: false, dragPrev: 'glance',
  dragSeq: 0, dragGrab: null, dragPolling: false,
  dragSamples: [], phys: null,
  hoverInside: false, hoverT0: 0, shyUntil: 0, typingUntil: 0,
  typingActive: false, shyActive: false,
  musicOn: false, musicLoudT0: 0, musicLoudLast: 0, noteAt: 0, audioAt: 0,
  remind: null, lastKey: 0, hidden: false, autoHidden: false,
  clipText: '', clipAt: 0, followPausedUntil: 0,
  seat: null, seatDirty: false, attached: null, dropHoldId: 0, snapHold: null, seatApplied: null, statSaveAt: 0, maskAt: 0, lastMask: null,
  lastMaskAct: '', lastMaskScale: 0,
  lastRenderAt: 0, saveAt: 0, dirty: false,
  panelOpen: false, volAt: 0, lastVolume: null,
  fullscreen: false,
  holdStartAt: 0, holdX: 0, holdY: 0, holdRing: null, lastPtrAt: 0,
  hoverPreview: null, // 动作界面划过预览: {restore, remain} 移开恢复原动作
  previewUntil: 0,
  lastTapAt: 0,
  // 圆环快捷菜单
  ring: null, ringInfo: null, ringOpening: false, ringResolving: false,
  lastRightOpenAt: 0, rightDownAt: 0,
  // 吸附边缘偷看：{ side: 'left'|'right'|'top'|'bottom' }
  peek: null, peekCursorAt: 0, peekCur: null,
  // 上次 applyConfig 已生效的 snap_edge 值（null=尚未应用）：只在开关真正
  // 切换时才强制进/出偷看，见 applyConfig 处说明
  snapEdgeApplied: null,
  // 传送演出（新建文件夹围观 / 右键召唤删除）
  show: null,
  // 多只大壮碰撞
  collide: { vx: 0, vy: 0 }, instAt: 0, instBusy: false,
  ignoreResizeUntil: 0, crop: null, cropAt: 0,
  lastTouchScreenX: NaN, lastTouchScreenY: NaN
};

const wall = () => Date.now() / 1000;
const now = () => performance.now() / 1000;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

let rectPending = null;
let rectInFlight = false;
let rectPromise = Promise.resolve();
// 面板命令/角色变更串行队列（见 bindEvents 处说明）
let panelCmdChain = Promise.resolve();
const enqueuePanelCmd = fn => {
  panelCmdChain = panelCmdChain.then(fn, fn);
  return panelCmdChain;
};

function pushWindowRect(x, y, w, h) {
  rectPending = { x: Math.round(x), y: Math.round(y), w, h };
  if (rectInFlight) return rectPromise;
  rectPromise = (async () => {
    rectInFlight = true;
    try {
      while (rectPending) {
        const r = rectPending;
        rectPending = null;
        const res = await bridge.setWindowRect(r.x, r.y, r.w, r.h);
        // 原生按「最大重叠显示器」设置物理尺寸并返回该显示器的缩放：
        // 用它同步坐标比例与画布后备尺寸，WebView dpr 与窗口物理尺寸不一致时
        // 人物也不会自己变大 / 被裁
        if (res && Number.isFinite(res.scale) && res.scale > 0) {
          S.coordScale = res.scale;
          engine.setWinScale(res.scale);
        }
      }
    } finally {
      rectInFlight = false;
    }
  })();
  return rectPromise;
}

// ---------- 安卓透明区域穿透：静态裁切窗口到人物并集包围盒 ----------
// 安卓悬浮窗只能按矩形拦截触摸。裁切范围取「所有动作帧的并集」并只在换缩放/换皮肤时变化，
// 换动作/换帧窗口大小不变；原生用根容器 + WebView 平移，同一帧应用窗口矩形与平移，
// 不再出现改窗口尺寸导致的画面弹跳。顶部保留画布上沿以容纳气泡/音符/举牌等特效。
const CROP_MARGIN = 4;
function computeAndroidCrop() {
  if (!bridge.isAndroid() || !S.ready || S.hidden || S.ring || S.ringOpening) return null;
  const lay = layoutNow();
  if (lay.padL || lay.padR || lay.padT || lay.padB) return null;
  // 固定并集裁切：只在换缩放/换皮肤时变化，换动作/换帧窗口尺寸完全不变（不会弹跳）；
  // 窗口内部透明区域由原生 TouchableRegion 按人物像素穿透，不挡下层应用图标
  const box = engine.unionContentBox ? engine.unionContentBox() : null;
  if (!box) return null;
  const x = Math.max(0, Math.floor(box.x * lay.W) - CROP_MARGIN);
  const x2 = Math.min(lay.W, Math.ceil((box.x + box.w) * lay.W) + CROP_MARGIN);
  const y = 0;
  const y2 = Math.min(lay.H, Math.ceil((box.y + box.h) * lay.H) + CROP_MARGIN);
  return { x, y, w: Math.max(1, x2 - x), h: Math.max(1, y2 - y) };
}

function applyCrop(next) {
  const prev = S.crop;
  if (prev === next) return false;
  if (prev && next && prev.x === next.x && prev.y === next.y && prev.w === next.w && prev.h === next.h) return false;
  S.crop = next;
  const lay = layoutNow();
  if (next) bridge.setCropRect(next.x, next.y, next.w, next.h);
  else bridge.setCropRect(0, 0, lay.W, lay.H);
  pushWindowRect(S.x, S.y, lay.W, lay.H);
  return true;
}

// 安卓触摸换算：WebView clientX/Y（CSS 像素）→ 屏幕逻辑像素（与 S.x/S.y 同一坐标系）
// WebView 被平移后其左上角始终对齐画布左上角（S.x/S.y），clientX 即画布内逻辑坐标
function clientToScreenPt(clientX, clientY) {
  const lay = layoutNow();
  const vw = window.innerWidth || lay.W;
  const vh = window.innerHeight || lay.H;
  const kx = lay.W / Math.max(1, vw);
  const ky = lay.H / Math.max(1, vh);
  return [S.x + Number(clientX) * kx, S.y + Number(clientY) * ky];
}

function log(msg) {
  try {
    // 安卓诊断：localStorage petDebug=1 时转发 logcat（tag DaZhuangJS），默认关
    if (window.PetBridge && window.PetBridge.log && localStorage.getItem('petDebug') === '1') {
      window.PetBridge.log(String(msg));
    }
    if (window.__TAURI__ && window.__TAURI__.core) {
      window.__TAURI__.core.invoke('debug_log', { msg: String(msg) });
    }
  } catch (e) { /* 忽略 */ }
}

window.addEventListener('error', e => log('ERROR ' + e.message + ' @' + e.filename + ':' + e.lineno));
window.addEventListener('unhandledrejection', e => {
  const r = e.reason;
  log('REJECT ' + (r && (r.stack || r.message || String(r))));
});

// ---------- 多显示器坐标工具 ----------
function fallbackMonitor() {
  const w = S.work || { x: 0, y: 0, w: 1920, h: 1080 };
  const sc = S.coordScale || 1;
  return {
    x: w.x, y: w.y, w: w.w, h: w.h,
    work_x: w.x, work_y: w.y, work_w: w.w, work_h: w.h,
    scale: sc, dpr: window.devicePixelRatio || 1, primary: true
  };
}

function updateLayoutMeta(lay) {
  if (!lay) return;
  if (Array.isArray(lay.monitors) && lay.monitors.length) S.monitors = lay.monitors;
  if (lay.work) S.work = lay.work;
  // 拖拽/抛飞/滑行/偷看/演出/圆环期间不采纳轮询 scale，防 coordScale 被
  // 过期布局覆盖导致抓点与落座偏移（M9）
  if (lay.scale && !S.dragging && !S.phys && !S.slide && !S.peek && !S.show && !S.ring) {
    S.coordScale = lay.scale;
  }
  if (S.cfg) S.cfg._work = S.work;
}

function distSqToRect(px, py, rx, ry, rw, rh) {
  const dx = px < rx ? rx - px : px > rx + rw ? px - (rx + rw) : 0;
  const dy = py < ry ? ry - py : py > ry + rh ? py - (ry + rh) : 0;
  return dx * dx + dy * dy;
}

function monitorAt(x, y, w = 0, h = 0) {
  const mons = S.monitors;
  if (!mons || !mons.length) return fallbackMonitor();
  const cx = x + w * 0.5;
  const cy = y + h * 0.5;
  const hit = mons.find(m => cx >= m.x && cx < m.x + m.w && cy >= m.y && cy < m.y + m.h);
  if (hit) return hit;
  let best = mons[0], bestD = Infinity;
  for (const m of mons) {
    const d = distSqToRect(cx, cy, m.x, m.y, m.w, m.h);
    if (d < bestD) { best = m; bestD = d; }
  }
  return best;
}

function currentScale() {
  const lay = layoutNow();
  const s0 = S.coordScale || 1;
  // 按屁股锚点所在显示器取缩放：整窗中心在跨屏/坐任务栏时可能落在另一块屏上
  return monitorAt(S.x + lay.W * s0 * 0.5, S.y + seatAnchorY(lay, s0)).scale
    || s0;
}

function hasMonitorOverlap(x, y, logLay) {
  const mons = S.monitors && S.monitors.length ? S.monitors : [fallbackMonitor()];
  for (const m of mons) {
    const s = m.scale || 1;
    const mw = logLay.W * s;
    const mh = logLay.H * s;
    const ix = Math.min(x + mw, m.work_x + m.work_w) - Math.max(x, m.work_x);
    const iy = Math.min(y + mh, m.work_y + m.work_h) - Math.max(y, m.work_y);
    const refArea = Math.min(mw * mh, m.work_w * m.work_h);
    if (ix > 16 && iy > 16 && ix * iy >= refArea * 0.20) return true;
  }
  return false;
}

// 人物「本体」在桌面上的矩形（物理像素）。窗口顶部有一大截留给气泡/问号的空白，
// 左右也有透明边，所以判断「还看不看得见 / 点不点得到」必须用本体：
// 用整窗重叠率判断时，透明边占满那点重叠，人物其实已经整只在屏幕外，
// 命中掩膜又全是透明 → 鼠标直接穿透窗口，桌宠就再也拉不回来了。
// 纵向头顶/脚底必须由 layout 的 headTopY/feetY 派生，不能写死占窗高比例：
// headroom 是固定像素（70+70×缩放），不随人物等比，写死比例在默认缩放下
// 头顶就差约 37px、脚底差约 8px，缩放越大差得越多（见 seat-anchor 审计）。
// 横向 layout 没有本体边界数据，暂保留左右各 16% 透明边的实测占比。
const BODY_X0 = 0.16, BODY_X1 = 0.84;

function headLine(lay, s) {
  const sc = Number.isFinite(s) ? s : (S.coordScale || 1);
  const L = lay || layoutNow();
  return (Number.isFinite(L.headTopY) ? L.headTopY : L.H * 0.30) * sc;
}

// 脚底线（窗口顶到脚底的物理像素距离）
function footLine(lay, s) {
  const sc = Number.isFinite(s) ? s : (S.coordScale || 1);
  const L = lay || layoutNow();
  return (Number.isFinite(L.feetY) ? L.feetY : L.H * 0.92) * sc;
}

function bodyRect(x, y, lay, s) {
  const sc = Number.isFinite(s) ? s : (S.coordScale || 1);
  const baseW = (lay.baseW || lay.W) * sc;
  const bx = x + (lay.padL || 0) * sc;
  return {
    x0: bx + baseW * BODY_X0,
    x1: bx + baseW * BODY_X1,
    y0: y + headLine(lay, sc),
    y1: y + footLine(lay, sc)
  };
}

// 本体至少要露出多少（宽/高，物理像素）：够看清，也够点中
function visibleNeed(lay, frac, s) {
  const sc = Number.isFinite(s) ? s : (S.coordScale || 1);
  const bw = Math.max(1, (lay.baseW || lay.W) * (BODY_X1 - BODY_X0) * sc);
  const bh = Math.max(1, (footLine(lay, sc) - headLine(lay, sc)));
  return {
    w: Math.max(20 * sc, bw * frac),
    h: Math.max(20 * sc, bh * frac)
  };
}

// 落位时本体至少要露出 75%：只留 45% 时人物其实已被切掉大半个身子，
// 看着就是「人卡在屏幕边上」，而且点中全靠那点边角，非常难抓回来。
// 注意坐任务栏时双腿垂到工作区底边以下，本体露出比约 77%（头顶到锚点 /
// 头顶到脚底，与缩放无关），刚好在 75% 之上——别把这个比例再调高。
const CLAMP_FRAC = 0.75;

// 本体在某块显示器的工作区里是否还「看得见、点得到」。
// 本体尺寸按各显示器自己的缩放算：跨 DPI 屏时用当前屏缩放判另一块屏会误判。
function petReachable(x, y, lay, frac) {
  const f = Number.isFinite(frac) ? frac : 0.45;
  const mons = S.monitors && S.monitors.length ? S.monitors : [fallbackMonitor()];
  for (const m of mons) {
    const s = m.scale || S.coordScale || 1;
    const a = bodyRect(x, y, lay, s);
    const need = visibleNeed(lay, f, s);
    const ix = Math.min(a.x1, m.work_x + m.work_w) - Math.max(a.x0, m.work_x);
    const iy = Math.min(a.y1, m.work_y + m.work_h) - Math.max(a.y0, m.work_y);
    if (ix >= need.w && iy >= need.h) return true;
  }
  return false;
}

function clampToVisibleMonitors(x, y, logLay) {
  const lay = logLay || layoutNow();
  // 纵向约束按「锚点线」而不是脚底：坐任务栏/窗口顶的正常形态就是锚点贴边、
  // 双腿垂到工作区外。旧实现强制脚底不低于工作区底边，把人整体上推一截，
  // 屁股悬空不说，拖拽时锚点根本够不到任务栏上沿，任务栏磁吸永不触发。
  // 目标显示器按本体水平中心与锚点位置选（展开 spinPad 或上下叠屏时不误选邻屏）。
  const s0 = S.coordScale || 1;
  const padL = lay.padL || 0;
  const baseW = lay.baseW || lay.W;
  const m = monitorAt(x + (padL + baseW * 0.5) * s0, y + seatAnchorY(lay, s0));
  const s = m.scale || s0;
  const a = bodyRect(x, y, lay, s);
  const anchor = y + groundLineY(lay, s);
  const workBottom = m.work_y + m.work_h;
  let dy = 0;
  if (anchor > workBottom) dy = workBottom - anchor;
  // 头顶不能出工作区顶；与锚点约束冲突时（人物比工作区还高）优先保头顶可见可点
  if (a.y0 + dy < m.work_y) dy = m.work_y - a.y0;
  if (petReachable(x, y + dy, lay, CLAMP_FRAC)) {
    // 横向允许挂出去一点（塞到屏幕边），纵向只做上面的锚点/头顶约束
    return [Math.round(x), Math.round(y + dy)];
  }
  const need = visibleNeed(lay, CLAMP_FRAC, s);
  let dx = 0;
  const xMin = m.work_x + need.w;              // 本体右沿至少推到这里
  const xMax = m.work_x + m.work_w - need.w;   // 本体左沿至少留在这里
  if (a.x1 < xMin) dx = xMin - a.x1;
  else if (a.x0 > xMax) dx = xMax - a.x0;
  return [Math.round(x + dx), Math.round(y + dy)];
}

// 主屏右下角的默认座位：「把人叫回来」和失位兜底都落到这里。
// slot 是第几只额外的大壮（pet2=1, pet3=2 …），依次往左错开排队，
// 否则几只全叠在同一个点上，碰撞互相猛推，最边上那只直接被推出屏幕
function defaultSeat(slot) {
  const lay = layoutNow();
  const pm = (S.monitors && (S.monitors.find(m => m.primary) || S.monitors[0])) || fallbackMonitor();
  const s = pm.scale || S.coordScale || 1;
  const idx = Math.max(0, Number(slot) || 0);
  const step = lay.W * s * 0.62;
  let x = pm.work_x + pm.work_w - lay.W * s - 40 * s - idx * step;
  x = Math.max(pm.work_x + 20 * s, x);
  return {
    x: Math.round(x),
    y: seatBottomY({ x: pm.work_x, y: pm.work_y, w: pm.work_w, h: pm.work_h }, lay, s),
    scale: s
  };
}

// 自己这只的排队序号：主窗口 0，pet2 → 1，pet6 → 5
function mySlot() {
  return INST ? Math.max(1, (Number(INST) || 2) - 1) : 0;
}

// 无条件拉回默认座位：脱离贴边偷看 / 抛飞 / 滑行 / 明明已经看不见的失位状态
function recallPet(reason) {
  if (!S.ready || S.dragging) return false;
  const seat = defaultSeat(mySlot());
  S.snapHold = null;
  S.seatDirty = false;
  S.peek = null;
  S.peekHome = null;
  engine.peekTilt = 0;
  clearPhysicsState();
  S.slide = null;
  S.show = null;
  S.collide.vx = 0;
  S.collide.vy = 0;
  S.coordScale = seat.scale;
  // 注意：不能先把 S.x/S.y 改成目标点再 moveWindow —— moveWindow 开头
  // 「x===S.x && y===S.y 就直接 return」会以为不用动，窗口其实一动不动
  // （旧实现就是这样：日志说回位了，屏幕上的大壮还杵在原地）。
  const [nx, ny] = clampToVisibleMonitors(seat.x, seat.y, layoutNow());
  moveWindow(nx, ny);
  S.cfg.pet.x = S.x;
  S.cfg.pet.y = S.y;
  S.dirty = true;
  ensureLoopAction();
  log('recall ' + (reason || '') + ' -> ' + S.x + ',' + S.y);
  return true;
}

// 落座锚点线（窗口顶到「用户设定锚点」的物理像素距离）。
// 角色助手里的锚点是用户对「坐在哪儿」的定义，落座 / 抛飞落地 / 窗口吸附
// 都必须按它对齐，不能再拿固定的本体底边代替，否则改锚点没有任何效果。
function seatAnchorY(lay, s) {
  const sc = Number.isFinite(s) ? s : (S.coordScale || 1);
  const L = lay || layoutNow();
  // 直接用真锚点，不再夹取：旧实现把锚点夹进「本体底边 0.92H ±8%H」，
  // 下限 0.84H 恒高于真锚点（默认缩放真锚点约 0.79H，缩放越大占比越低），
  // 锚点被截断、屁股悬空，用户在角色助手里改锚点也毫无效果。
  // 极端值已在上游挡住：engine.setHip 把 hip 夹在 0.3~0.9，锚点恒在窗内。
  return (Number.isFinite(L.anchorY) ? L.anchorY : footLine(L, 1)) * sc;
}

// 着地线：桌面端用锚点贴工作区底边（腿可垂到任务栏上）；
// 安卓没有任务栏，必须用脚底线贴屏幕底边，否则双腿垂到屏幕外只剩上半身
function groundLineY(lay, s) {
  if (bridge.isAndroid()) return footLine(lay, s);
  return seatAnchorY(lay, s);
}

// 任务栏/屏幕底部落坐 Y：让着地线贴在工作区底边（任务栏上沿）
function seatBottomY(work, lay, s) {
  return Math.round(work.y + work.h - groundLineY(lay, s));
}

function applyResizeKeepAnchor(oldLay, oldScale) {
  const newLay = layoutNow();
  const mon = monitorAt(S.x, S.y, oldLay.W * oldScale, oldLay.H * oldScale);
  const newScale = mon.scale || oldScale || 1;
  S.coordScale = newScale;
  const oldW = oldLay.W * oldScale;
  const oldAnchorY = groundLineY(oldLay, oldScale);
  const newW = newLay.W * newScale;
  const newAnchorY = groundLineY(newLay, newScale);
  const cx = S.x + oldW * 0.5;
  const anchorY = S.y + oldAnchorY;
  const [nx, ny] = clampToVisibleMonitors(cx - newW * 0.5, anchorY - newAnchorY, newLay);
  S.x = nx;
  S.y = ny;
  pushWindowRect(S.x, S.y, newLay.W, newLay.H);
}

function rollDailyStatsIfNeeded() {
  if (!S.cfg) return;
  const today = todayStr();
  if (!S.cfg.stat.date) {
    S.cfg.stat.date = today;
    return;
  }
  if (S.cfg.stat.date !== today) {
    S.cfg.stat.date = today;
    S.cfg.stat.secs = 0;
    S.cfg.stat.touch = 0;
    S.cfg.stat.keys = 0;
    S.dirty = true;
  }
}

async function boot() {
  log('boot: start');
  const info = await bridge.init();
  log('boot: env ' + JSON.stringify(info && { version: info.version, platform: info.platform }));
  await registry.refresh();
  const text = info && info.config !== undefined ? info.config : await bridge.loadConfig();
  // 先读出 character 定 charSpec，再按该角色动作表过滤 loop/order；
  // 旧顺序 charSpec 还是默认大壮，自定义角色动作先被大壮表过滤掉（M9）
  const probe = loadConfig(text, []);
  S.charSpec = registry.get(probe.pet.character || 'dazhuang');
  S.cfg = loadConfig(text, S.charSpec.actions.map(a => a.id));
  S.cfg.pet.character = S.charSpec.id;
  const initCs = getActiveCharState(S.cfg, S.charSpec);
  S.cfg.pet.scale = initCs.scale;
  S.cfg.pet.hip = initCs.hip;
  S.cfg.pet.skin = initCs.variant;
  S.cfg.pet.sock_black = initCs.sock_black;
  S.cfg.pet.loop = initCs.loop.slice();
  S.cfg.pet.action_order = initCs.action_order.slice();
  S.cfg.pet.action = initCs.action;
  rollDailyStatsIfNeeded();
  if (bridge.isAndroid()) {
    engine.headroomFlat = true;
    // 安卓悬浮窗是真实窗口：拖拽旋转外扩会把窗口放大到 3 倍并触发整窗重排，
    // 拖拽起手/松手都会顿挫。移动端关闭旋转外扩，拖拽只移动窗口位置，保持顺滑。
    engine.dragSpinDisabled = true;
    const sw = (window.screen && window.screen.width) || 360;
    const sh = (window.screen && window.screen.height) || 640;
    const cw = S.charSpec.canvas.width || engine.CW;
    const ch = S.charSpec.canvas.height || engine.CH;
    engine.maxScale = Math.max(0.15, Math.min((sw * 0.92) / cw, (sh * 0.86) / ch));
    if (S.cfg.pet.scale > engine.maxScale) S.cfg.pet.scale = engine.maxScale;
  }
  // 额外的大壮：启动前先定好随机皮肤/大小/动作，再只解码一次，避免 boot 期间双次解码全套帧素材
  let instInitialAct = null;
  if (!IS_MAIN) {
    const saved = (S.cfg.inst || {})[INST] || {};
    const variants = (S.charSpec.variants && S.charSpec.variants.length)
      ? S.charSpec.variants : [{ id: initCs.variant }];
    const actionIds = S.charSpec.actions.map(a => a.id);
    const loop = initCs.loop.length ? initCs.loop : [initCs.action];
    const nextVariant = variants.some(v => v.id === saved.variant)
      ? saved.variant : variants[Math.floor(Math.random() * variants.length)].id;
    const nextAction = (saved.action && actionIds.includes(saved.action))
      ? saved.action : loop[Math.floor(Math.random() * loop.length)];
    const k = 0.9 + Math.random() * 0.2;
    const nextScale = Number.isFinite(saved.scale)
      ? clamp(saved.scale, 0.15, 4) : Math.round(initCs.scale * k * 1000) / 1000;
    S.cfg.pet.skin = nextVariant;
    S.cfg.pet.action = nextAction;
    S.cfg.pet.scale = nextScale;
    setActiveCharState(S.cfg, S.charSpec, { variant: nextVariant, action: nextAction, scale: nextScale });
    S.instSaved = { variant: nextVariant, action: nextAction, scale: nextScale };
    S.cfg.pet.follow = 0;
    S.cfg.pet.clip = 0;
    instInitialAct = nextAction;
  }
  await applyConfig(S.cfg, true);
  if (!IS_MAIN && instInitialAct && engine.hasAction(instInitialAct)) {
    engine.setAction(instInitialAct, now(), { dwell: 3 });
  }
  log('boot: config applied, scale=' + engine.scale);

  let lay = null;
  try { lay = await bridge.getLayout(); } catch (e) { lay = null; }
  updateLayoutMeta(lay);

  const layout = engine.layout();
  // 安卓旧版 3 秒轮询会把位置覆盖成 0,0 并落盘，读到 (0,0) 视为无效位置重新落座
  const androidZeroPos = bridge.isAndroid()
    && Math.abs(Number(S.cfg.pet.x) || 0) < 2 && Math.abs(Number(S.cfg.pet.y) || 0) < 2;
  const hasSavedPos = S.cfg.pet.remember
    && Number.isFinite(S.cfg.pet.x)
    && Number.isFinite(S.cfg.pet.y)
    && !(S.cfg.pet.x === -1 && S.cfg.pet.y === -1)
    && !androidZeroPos;

  if (!IS_MAIN) {
    const saved = (S.cfg.inst || {})[INST] || {};
    const pm = S.monitors.find(m => m.primary) || S.monitors[0] || fallbackMonitor();
    S.coordScale = pm.scale || 1;
    if (Number.isFinite(saved.x) && Number.isFinite(saved.y)
      && hasMonitorOverlap(saved.x, saved.y, layout)) {
      S.x = Math.round(saved.x);
      S.y = Math.round(saved.y);
      S.coordScale = monitorAt(S.x, S.y, layout.W * S.coordScale, layout.H * S.coordScale).scale || S.coordScale;
    } else {
      const mw = layout.W * S.coordScale;
      S.x = Math.round(pm.work_x + Math.random() * Math.max(40, pm.work_w - mw - 80 * S.coordScale)
        + 40 * S.coordScale);
      S.y = seatBottomY({ x: pm.work_x, y: pm.work_y, w: pm.work_w, h: pm.work_h },
        layout, S.coordScale);
    }
  } else if (hasSavedPos && hasMonitorOverlap(S.cfg.pet.x, S.cfg.pet.y, layout)) {
    S.x = Math.round(S.cfg.pet.x);
    S.y = Math.round(S.cfg.pet.y);
    S.coordScale = monitorAt(S.x, S.y, layout.W * S.coordScale, layout.H * S.coordScale).scale || S.coordScale;
  } else {
    const pm = S.monitors.find(m => m.primary) || S.monitors[0] || fallbackMonitor();
    S.coordScale = pm.scale || 1;
    S.x = Math.round(pm.work_x + pm.work_w - layout.W * S.coordScale - 40 * S.coordScale);
    S.y = seatBottomY(
      { x: pm.work_x, y: pm.work_y, w: pm.work_w, h: pm.work_h },
      layout, S.coordScale
    );
  }

  // 上次退出时停在看不见的地方（贴边偷看位置、换了分辨率、拔掉第二块屏…）：
  // 一律拉回默认座位，保证启动后一定能看见、一定能点到
  if (!petReachable(S.x, S.y, layout)) {
    const seat = defaultSeat(mySlot());
    S.coordScale = seat.scale;
    S.x = seat.x;
    S.y = seat.y;
    log('boot: reseat off-screen');
  }
  // 安卓旧版本按锚点落座会把腿放到屏幕外：启动时统一按脚底贴底边重新夹取
  if (bridge.isAndroid()) {
    const [cx, cy] = clampToVisibleMonitors(S.x, S.y, layout);
    S.x = cx;
    S.y = cy;
  }

  await pushWindowRect(S.x, S.y, layout.W, layout.H);
  log('boot: rect ' + S.x + ',' + S.y + ',' + layout.W + ',' + layout.H);
  log('boot: body W=' + Math.round(layout.W * S.coordScale) + ' H=' + Math.round(layout.H * S.coordScale)
    + ' s=' + S.coordScale + ' head=' + Math.round(headLine(layout, S.coordScale))
    + ' foot=' + Math.round(footLine(layout, S.coordScale))
    + ' reach=' + petReachable(S.x, S.y, layout, CLAMP_FRAC));
  // 贴边偷看开关已开：启动后直接贴到最近的屏幕边
  if (IS_MAIN && S.cfg.pet.snap_edge) {
    setTimeout(() => {
      if (S.ready && !S.dragging && !S.phys && !S.show && !S.peek) maybeSnapEdge(true);
    }, 700);
  }
  if (S.cfg.pet.action && isInUserLoop(S.cfg.pet.action)) {
    engine.act = S.cfg.pet.action;
    engine.prevAct = engine.act;
    engine.actT0 = now();
    // 恢复动作也要给停留时长，否则首 tick 立即自动切换（恢复成扔袜子永不发射）
    const meta0 = engine.getActionMeta(engine.act);
    const range0 = (meta0 && meta0.dwell) || [8, 20];
    engine.dwellUntil = now() + Math.max(3.5, range0[0] + Math.random() * Math.max(0, range0[1] - range0[0]));
  } else {
    const firstAct = pickUserLoopAction();
    engine.act = firstAct;
    engine.prevAct = firstAct;
    engine.actT0 = now();
    engine.dwellUntil = now() + 4.5;
  }
  // 先绑事件/注册热键/启动 tick 再 show：旧顺序 show 在 bindEvents 前，
  // 窗口已可见但点不动、热键未注册（M9）
  S.holdRing = document.getElementById('hold-ring');
  bindEvents();
  watchViewport();
  if (IS_MAIN) {
    await bridge.registerHotkey(S.cfg.pet.hide_key).catch(() => false);
    if (S.cfg.pet.shot_enabled && S.cfg.pet.shot_key) {
      bridge.registerShotHotkey(S.cfg.pet.shot_key).catch(() => false);
    } else {
      bridge.registerShotHotkey('').catch(() => false);
    }
    // 启动时按配置补齐额外的大壮：旧实现只在面板下发 patch 时创建，
    // pet.ini 里 instances=2 重启后一只都不会多出来
    if (bridge.isDesktop() && S.cfg.pet.instances > 0) {
      bridge.setInstances(S.cfg.pet.instances).catch(() => 0);
    }
  }
  S.ready = true;
  setInterval(async () => {
    try {
      const l = await bridge.getLayout();
      updateLayoutMeta(l);
      // 安卓 getLayout 返回的是屏幕尺寸（x/y=0），不是悬浮窗位置：
      // 轮询若覆盖 S.x/S.y 会把桌宠坐标清零，拖拽时按错误原点算位置到处飘飞
      // peek/show/ring/hidden 期间不采纳轮询位置，防演出位置被改写（M9）
      if (l && !bridge.isAndroid() && !S.dragging && !S.slide && !S.phys && !S.peek && !S.show
        && !S.ring && !S.hidden && !rectInFlight && !rectPending) {
        const lx = Math.round(l.x), ly = Math.round(l.y);
        if (Math.abs(lx - S.x) > 1 || Math.abs(ly - S.y) > 1) {
          S.x = lx;
          S.y = ly;
        }
      }
    } catch (e) { /* ignore */ }
  }, 3000);
  wakeTick();
  await bridge.showPet(true);
  log('boot: shown');
  if (!IS_MAIN) reportInstState();
}

function clearPhysicsState() {
  S.phys = null;
  engine.phys = false;
  engine.squashK = 1;
}

function availableKeys() {
  const spec = S.charSpec || BUILTIN_DAZHUANG;
  return spec.actions.map(a => a.id);
}

function isLoopAction(key) {
  const spec = S.charSpec || BUILTIN_DAZHUANG;
  const cs = S.cfg ? getActiveCharState(S.cfg, spec) : null;
  // 自选动作（loop 勾选）非空时严格按勾选判定：旧逻辑把所有非触发
  // 动作都算循环内，未勾选的默认动作会经落盘/恢复路径偶尔冒出
  if (cs && Array.isArray(cs.loop) && cs.loop.length) return cs.loop.includes(key);
  return !isTriggerAction(spec, key);
}

// 自选动作之外的回退：优先自选列表，绝不回退未勾选的默认动作
function loopFallbackAction() {
  const spec = S.charSpec || BUILTIN_DAZHUANG;
  const cs = S.cfg ? getActiveCharState(S.cfg, spec) : null;
  if (cs && Array.isArray(cs.loop) && cs.loop.length) {
    return cs.loop.find(k => engine.hasAction(k)) || cs.loop[0];
  }
  if (engine.loopOrder && engine.loopOrder.length) {
    return engine.loopOrder.find(k => engine.hasAction(k)) || engine.loopOrder[0];
  }
  return engine.resolveBinding('default') || 'glance';
}
function loopRestoreAction(candidate) {
  return (candidate && isLoopAction(candidate) && engine.hasAction(candidate))
    ? candidate : loopFallbackAction();
}

function isInUserLoop(key) {
  if (!key || !engine.hasAction(key)) return false;
  if (engine.loopOrder && engine.loopOrder.length) return engine.loopOrder.includes(key);
  return isLoopAction(key);
}

// 状态清除/恢复后统一纠正：当前动作不在自选内且不在合法触发状态时切回自选。
// recall/relayout 只清状态不恢复动作，dwell=1e9 的非自选动作会长期卡住（第二轮根因）
function ensureLoopAction() {
  if (!S.ready || !S.cfg) return;
  if (S.dragging || S.phys || S.remind || S.show || S.hoverPreview) { S.pendingLoopRestore = true; return; }
  if (S.previewUntil && now() < S.previewUntil) { S.pendingLoopRestore = true; return; }
  if (isInUserLoop(engine.act)) { S.pendingLoopRestore = false; return; }
  const target = pickUserLoopAction();
  if (target && engine.hasAction(target)) {
    engine.setAction(target, now(), { dwell: 2.5 });
    S.pendingLoopRestore = false;
  }
}

function pickUserLoopAction(preferred) {
  if (preferred && isInUserLoop(preferred)) return preferred;
  const next = engine.pickNext();
  if (next && engine.hasAction(next) && isInUserLoop(next)) return next;
  return loopFallbackAction();
}

async function applyConfig(cfg, initial) {
  const pet = cfg.pet;
  const charSpec = registry.get(pet.character || 'dazhuang');
  S.charSpec = charSpec;
  pet.character = charSpec.id;
  const cs = getActiveCharState(cfg, charSpec);
  pet.scale = cs.scale;
  pet.hip = cs.hip;
  pet.skin = cs.variant;
  pet.sock_black = cs.sock_black;
  pet.loop = cs.loop.slice();
  pet.action_order = cs.action_order.slice();
  pet.action = cs.action;

  const firstLoad = !S.cfg || initial;
  const oldLay = layoutNow();
  const oldScale = firstLoad ? (S.coordScale || 1) : currentScale();
  S.cfg = cfg;
  engine.setLoop(cs.loop, cs.action_order, pet.seq);
  engine.setHip(cs.hip);
  if (firstLoad || Math.abs(engine.scale - cs.scale) > 1e-4) {
    engine.setScale(cs.scale);
  }

  const needReload = !engine.actionFrames.size
    || engine.charId !== charSpec.id
    || engine.variantId !== cs.variant
    || engine.charRev !== (charSpec.rev || 0);

  if (needReload) {
    S.maskForce = true;
    const prev = engine.act;
    try {
      const applied = await engine.reloadCharacter(charSpec, cs.variant);
      if (applied !== false) {
        clearFatal();
        if (engine.hasAction(prev) && (isInUserLoop(prev) || S.remind || S.hoverPreview)) {
          engine.act = prev;
          engine.prevAct = prev;
        } else {
          const def = pickUserLoopAction();
          engine.act = def;
          engine.prevAct = def;
          engine.dwellUntil = now() + 2.5;
        }
        // 不再每次 reload 把 hip 重置回 specHip 覆盖用户自定义锚点（M8）：
        // cs.hip 无保存值时 getActiveCharState 已默认 spec 值；
        // engine.load 会把 hip 设回 canvas 比例，这里重新套用保存值
        engine.setHip(cs.hip);
        engine.setScale(cs.scale);
        const rep = engine.loadReport;
        if (rep && (rep.missingActions.length || rep.missingFrames.length)) {
          log('asset missing: ' + JSON.stringify(rep));
          if (!firstLoad) engine.setOSD('info', '部分动作素材缺失，已跳过', 0, 2.5);
        }
      }
    } catch (err) {
      log('reloadCharacter failed: ' + (err && (err.stack || err.message || err)));
      if (!firstLoad && engine.actionFrames.size > 0) {
        engine.setOSD('info', '热更新加载失败，已保留当前形象', 0, 2.5);
      } else if (charSpec.id !== 'dazhuang') {
        try {
          await engine.reloadCharacter(BUILTIN_DAZHUANG, DEFAULT_SKIN);
          clearFatal();
          S.charSpec = BUILTIN_DAZHUANG;
          pet.character = 'dazhuang';
          engine.setOSD('info', '自定义角色加载失败，已回退大壮', 0, 2.6);
        } catch (fbErr) {
          showFatal(fbErr);
        }
      } else {
        showFatal(err);
      }
    }
  }

  if (S.dragging && S.dragGrab && S.dragGrab.moved) {
    syncDragSpinPad(true);
    const layAfter = layoutNow();
    if (S.dragFromPeek) {
      S.dragGrab.fx = clamp((Number.isFinite(S.dragGrab.fx) ? S.dragGrab.fx : 0.5), 0, 1);
      S.dragGrab.fy = clamp((Number.isFinite(S.dragGrab.fy) ? S.dragGrab.fy : 0.25), 0, 1);
    } else {
      S.dragGrab.fx = clamp((Number.isFinite(layAfter.grabX) ? layAfter.grabX : layAfter.W * 0.5) / Math.max(1, layAfter.W), 0, 1);
      S.dragGrab.fy = clamp((Number.isFinite(layAfter.grabY) ? layAfter.grabY : layAfter.H * 0.25) / Math.max(1, layAfter.H), 0, 1);
    }
  } else if (!firstLoad) {
    const newLay = layoutNow();
    if (newLay.W !== oldLay.W || newLay.H !== oldLay.H
      || Math.abs(newLay.anchorY - oldLay.anchorY) > 0.01) {
      applyResizeKeepAnchor(oldLay, oldScale);
    }
  }
  if (needReload && !firstLoad) {
    if (!Number.isFinite(S.x) || !Number.isFinite(S.y)
      || (!S.dragging && !S.peek && !S.phys && !petReachable(S.x, S.y, layoutNow(), 0.32))) {
      recallPet('reload-offscreen');
    }
    if (!S.hidden && !S.autoHidden && bridge.isDesktop()) {
      bridge.showPet(true).catch(() => {});
    }
  }

  engine.zzzEnabled = pet.zzz !== 0;
  if (IS_MAIN) {
    bridge.setTaskbarGuard(pet.taskbar_guard !== 0);
    // 贴边偷看只在 snap_edge 开关真正切换时强制进/出。旧实现每次
    // applyConfig（面板里勾选/取消任一动作都会走 apply）都 maybeSnapEdge(true)
    // 无条件强制偷看：大壮明明已磁吸坐在任务栏上（或用户点一下退出了偷看），
    // 勾一个动作就被底边偷看再往下挪一截（只露半个头），且 enterPeek 把
    // dwell 锁到 1e9、applySeat 又被 peek 挡住，动作不再切换，看着像卡死。
    // 开关没变时不重定位：拖拽松手（maybeSnapEdge(false)）与启动定时器
    // 已负责该贴边时贴边。
    const snapEdgeOn = !!pet.snap_edge;
    const snapEdgeChanged = S.snapEdgeApplied !== null
      && S.snapEdgeApplied !== snapEdgeOn;
    S.snapEdgeApplied = snapEdgeOn;
    if (snapEdgeChanged && !snapEdgeOn && S.peek) exitPeek(true);
    else if (snapEdgeChanged && snapEdgeOn && !S.peek && !S.dragging && !S.phys && !firstLoad) maybeSnapEdge(true);
  }

  if (S.fullscreen && pet.pin_topmost && S.autoHidden) {
    S.autoHidden = false;
    setHidden(false);
  }
}

function clearFatal() {
  document.querySelectorAll('.fatal').forEach(el => el.remove());
}

function showFatal(err) {
  console.error(err);
  log('FATAL ' + (err && (err.stack || err.message || err)));
  bridge.showPet(true).catch(() => {});
  clearFatal();
  const div = document.createElement('div');
  div.className = 'fatal';
  div.textContent = '启动失败：' + (err && err.message ? err.message : err);
  document.body.appendChild(div);
}

function bindEvents() {
  // WebView2 在部分窗口配置（无边框/不激活/透明）下只派发兼容的 Mouse Events，
  // 不派发 Pointer Events，桌宠就会「点不动、长按也没反应」。
  // 两套都绑，用拖拽状态去重：谁先真正进入拖拽谁生效，另一条路自动跳过。
  // 注意不能用时间戳去重 —— 实测会收到 button=-1 的 pointerdown，
  // 它在 onPointerDown 里被判成非左键直接返回，却把时间戳刷新了，兜底也被跳过。
  const ptrDown = e => { onPointerDown(e); };
  const mouseDown = e => { if (bridge.isDesktop() && !S.dragging) onPointerDown(e); };
  const ptrMove = e => { onPointerMove(e); };
  const mouseMove = e => { if (bridge.isDesktop() && S.dragging) onPointerMove(e); };
  const ptrUp = e => { onPointerUp(e); };
  const mouseUp = e => { if (bridge.isDesktop() && S.dragging) onPointerUp(e); };
  canvas.addEventListener('pointerdown', ptrDown);
  // Mouse 事件兜底绑在 document 捕获阶段：实测 WebView2 只把 mousedown 送到文档，
  // 绑在 canvas 上收不到；捕获阶段先拿到，直接当 pointerdown 用
  document.addEventListener('mousedown', e => {
    if (e.button > 0 || S.dragging || now() - (S.clipHandledAt || 0) < 0.25) return;
    const t = e.target;
    if (t && t.closest && t.closest('#panel-root')) return;
    mouseDown(e);
  }, true);
  canvas.addEventListener('pointermove', ptrMove);
  document.addEventListener('mousemove', e => {
    if (S.dragging) mouseMove(e);
  }, true);
  canvas.addEventListener('pointerup', ptrUp);
  document.addEventListener('mouseup', e => {
    if (e.button > 0 || !S.dragging) return;
    const t = e.target;
    if (t && t.closest && t.closest('#panel-root')) return;
    mouseUp(e);
  }, true);
  canvas.addEventListener('pointercancel', ptrUp);
  window.addEventListener('pointerup', e => {
    if (S.dragging) onPointerUp(e);
  }, true);
  window.addEventListener('pointercancel', e => {
    if (S.dragging) onPointerUp(e);
  }, true);
  window.addEventListener('touchend', () => {
    if (S.dragging && !bridge.isDesktop()) onPointerUp();
  }, true);
  window.addEventListener('touchcancel', () => {
    if (S.dragging && !bridge.isDesktop()) onPointerUp();
  }, true);
  window.__petNativeTouchEnd = () => {
    if (S.dragging) onPointerUp();
  };
  const onDragInterrupt = () => {
    if (!S.dragging || S.ring || S.ringOpening) return;
    if (bridge.isDesktop()) {
      const seq = S.dragSeq;
      // 桌面端调整窗口尺寸/抓点切换常触发 lostpointercapture 或 blur；
      // 物理左键仍按住时由全局光标轮询继续拖动，只有真正松手才收尾
      bridge.lbuttonDown().then(down => {
        if (S.dragging && S.dragSeq === seq && !S.ring && !S.ringOpening && !down) {
          abortDrag();
        }
      }).catch(() => {});
      return;
    }
    // 安卓扩窗可能触发 lostpointercapture/blur，手指仍按下时不要中止拖拽
    const rt = bridge.getRawTouch ? bridge.getRawTouch() : null;
    if (rt && rt.down) return;
    abortDrag();
  };
  canvas.addEventListener('lostpointercapture', onDragInterrupt);
  window.addEventListener('blur', onDragInterrupt);
  document.addEventListener('visibilitychange', () => { if (document.hidden) abortDrag(); });
  const openSettingsFromRightClick = () => {
    if (!IS_MAIN) return;
    if (!S.cfg || !S.cfg.pet.right_click) return;
    const t = now();
    if (t - (S.lastRightOpenAt || 0) < 0.25) return;
    S.lastRightOpenAt = t;
    bridge.openPanel('home');
  };
  document.addEventListener('contextmenu', e => {
    const t = e.target;
    if (t && t.closest && t.closest('#panel-root')) return;
    e.preventDefault();
    openSettingsFromRightClick();
  }, true);
  document.addEventListener('mousedown', e => {
    if (e.button !== 2) return;
    const t = e.target;
    if (t && t.closest && t.closest('#panel-root')) return;
    S.rightDownAt = now();
  }, true);
  // 部分 WebView2 非激活状态下右键松开会吞掉 contextmenu，用 mouseup 兜底打开设置
  document.addEventListener('mouseup', e => {
    if (e.button !== 2) return;
    const t = e.target;
    if (t && t.closest && t.closest('#panel-root')) return;
    if (!IS_MAIN || !S.cfg || !S.cfg.pet.right_click) return;
    if (now() - (S.rightDownAt || 0) > 1.5) return;
    S.rightDownAt = 0;
    setTimeout(() => {
      if (now() - (S.lastRightOpenAt || 0) > 0.25) openSettingsFromRightClick();
    }, 40);
  }, true);
  canvas.addEventListener('dblclick', e => {
    e.preventDefault();
    if (S.remind) endRemind(true);
  });
  canvas.addEventListener('wheel', e => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    const dir = e.deltaY > 0 ? -1 : 1;
    changeScale(dir);
  }, { passive: false });

  // 广播事件按窗口隔离（S10）：键盘/音量/听歌/剪贴板/吸附只主宠响应，
  // 额外大壮不再跟着一起打字/戴耳机/弹 OSD
  bridge.on('seat', p => { if (IS_MAIN) onSeat(p); });
  bridge.on('hover', p => {
    if (p && p.label && p.label !== LABEL) return;
    onHover(p || {});
  });
  bridge.on('key', p => { if (IS_MAIN) onKey(p); });
  bridge.on('volume', p => { if (IS_MAIN) onVolume(p); });
  bridge.on('audio', p => { if (IS_MAIN) onAudio(p); });
  bridge.on('clip', p => { if (IS_MAIN) onClip(p); });
  bridge.on('folder-new', p => { if (IS_MAIN) onFolderNew(p); });
  bridge.on('summon', p => { if (IS_MAIN) onSummon(p); });
  bridge.on('shot-hotkey', () => {
    if (IS_MAIN && S.cfg && S.cfg.pet && S.cfg.pet.shot_enabled) bridge.startShot();
  });
  bridge.on('window-sync', p => {
    if (!p) return;
    if (p.label && p.label !== LABEL) return;
    if (p.scale && !S.dragging && !S.phys && !S.slide && !S.peek && !S.show && !S.ring) {
      S.coordScale = p.scale;
      engine.setWinScale(p.scale);
      S.maskForce = true;
    }
    if (!bridge.isAndroid() && !S.dragging && !S.slide && !S.phys && !S.peek && !S.show && !S.ring
      && !rectInFlight && !rectPending
      && Number.isFinite(p.x) && Number.isFinite(p.y)) {
      S.x = Math.round(p.x);
      S.y = Math.round(p.y);
    }
    bridge.getLayout().then(updateLayoutMeta).catch(() => {});
  });
  bridge.on('fullscreen', p => {
    if (!IS_MAIN) return; // 全屏隐藏由主宠统一决策并同步状态（S10）
    S.fullscreen = !!(p && p.on);
    const pinTop = !!(S.cfg && S.cfg.pet && S.cfg.pet.pin_topmost);
    if (S.fullscreen && !pinTop && !S.hidden && !S.panelOpen && !S.dragging) {
      S.autoHidden = true;
      setHidden(true);
    } else if (!S.fullscreen && S.autoHidden) {
      S.autoHidden = false;
      setHidden(false);
    } else if (S.fullscreen && pinTop && S.autoHidden) {
      S.autoHidden = false;
      setHidden(false);
    }
  });
  bridge.on('panel-open', () => {
    if (!IS_MAIN) return;
    S.panelOpen = bridge.isAndroid();
    S.followPausedUntil = now() + (bridge.isAndroid() ? 600 : 0.6); // 桌面不永久冻结窗口跟随；安卓停靠期间暂停
  });
  bridge.on('panel-close', () => {
    if (!IS_MAIN) return;
    S.panelOpen = false;
    S.followPausedUntil = 0;
    if (S.hoverPreview) {
      const hp = S.hoverPreview;
      S.hoverPreview = null;
      engine.forceLoop = false;
      if (!S.dragging && !S.phys && !S.remind && engine.hasAction(hp.restore)) {
        engine.setAction(loopRestoreAction(hp.restore), now(), { dwell: hp.remain });
      } else {
        S.pendingLoopRestore = true;
      }
    }
    // 面板打开期间若前台变成了面板自身或任务栏（is_taskbar=true），关闭面板时丢弃该过期 seat；
    // 若已收到具体桌面窗口（is_taskbar=false）的落座目标，则予以保留
    if (!S.seat || S.seat.is_taskbar) {
      S.seatDirty = false;
    }
    if (bridge.isAndroid()) {
      const lay = layoutNow();
      pushWindowRect(S.x, S.y, lay.W, lay.H);
    }
  });
  // apply/reload/characters-changed 串行：连续勾选时多个 apply 并发会因
  // registry.refresh 时长不同乱序落盘，旧 patch 后完成会覆盖新勾选
  // （表现为动作无法启用/重开消失）；refresh 还会先重置 registry.map，
  // 并发时 get(自定义角色) 会回退到大壮、loop 被过滤
  bridge.on('panel-cmd', p => {
    if (p && (p.cmd === 'apply' || p.cmd === 'reload')) {
      enqueuePanelCmd(() => onPanelCmd(p));
    } else {
      onPanelCmd(p);
    }
  });
  bridge.on('characters-changed', p => {
    enqueuePanelCmd(async () => {
      await registry.refresh();
      if (S.cfg) {
        if (S.cfg.chars) {
          for (const cid of Object.keys(S.cfg.chars)) {
            if (cid !== 'dazhuang' && !registry.map.has(cid)) {
              delete S.cfg.chars[cid];
              S.dirty = true;
            }
          }
        }
        const prevCid = S.cfg.pet.character || 'dazhuang';
        if (p && p.deleted && p.deleted === prevCid) {
          S.cfg.pet.character = 'dazhuang';
          S.dirty = true;
          if (S.remind) endRemind(false);
        }
        await applyConfig(S.cfg, false);
      }
    });
  });
  // 热键只主宠响应：setPetsHidden 一次隐藏/显示全部，额外窗口靠
  // hidden-sync 同步状态，不再各自 showPet 与主窗口竞态（S10）
  bridge.on('hotkey', () => {
    if (!IS_MAIN) return;
    S.autoHidden = false;
    setHidden(!S.hidden);
  });
  bridge.on('tray-open-panel', () => {
    if (IS_MAIN) bridge.openPanel('home');
  });
  // 用户用 Alt+F4 / 任务栏关掉某只大壮时 Rust 只隐藏该窗口不销毁，
  // 只同步被关那只的 hidden 状态，不连带隐藏其他大壮（S10）
  bridge.on('pet-hidden', p => {
    if (p && p.label && p.label !== LABEL) return;
    S.autoHidden = false;
    S.hidden = true;
  });
  // 单实例第二进程/托盘叫回等外部 show：同步前端 hidden 状态，
  // 否则之后热键第一次按会反转（M1）。无 label 时按主宠处理并广播同步。
  bridge.on('pet-show', p => {
    if (p && p.label && p.label !== LABEL) return;
    S.autoHidden = false;
    if (IS_MAIN) setHidden(false);
    else { S.hidden = false; bridge.showPet(true).catch(() => {}); }
  });
}

function setHidden(hidden) {
  S.hidden = hidden;
  if (!hidden) wakeTick();
  if (IS_MAIN) {
    bridge.setPetsHidden(hidden);
    // 同步额外大壮的 hidden 状态（它们只记状态、不再各自 show/hide 竞态）
    bridge.emit('panel-cmd', { cmd: 'hidden-sync', hidden: !!hidden }).catch(() => {});
  } else bridge.showPet(!hidden);
}

// 额外大壮状态上报（M5）：主窗口汇总写入 cfg.inst 落盘，
// 额外窗口自己不写配置（防互相覆盖的原有防护保留）
function reportInstState() {
  if (IS_MAIN || !S.cfg) return;
  const home = (S.peek && S.peekHome) ? S.peekHome : null;
  bridge.emit('panel-cmd', {
    cmd: 'inst-state',
    inst: INST,
    variant: engine.variantId,
    action: isLoopAction(engine.act) ? engine.act
      : ((S.instSaved && S.instSaved.action) || engine.act),
    scale: Math.round(engine.scale * 1000) / 1000,
    x: home ? home.x : S.x,
    y: home ? home.y : S.y
  }).catch(() => {});
}

function recordInstState(p) {
  const n = Number(p && p.inst);
  if (!Number.isInteger(n) || n < 2 || n > 6) return;
  if (!S.cfg.inst) S.cfg.inst = {};
  const next = {
    variant: typeof p.variant === 'string' ? p.variant : '',
    action: typeof p.action === 'string' ? p.action : '',
    scale: Number.isFinite(p.scale) ? clamp(p.scale, 0.15, 4) : undefined,
    x: Number.isFinite(p.x) ? Math.round(p.x) : undefined,
    y: Number.isFinite(p.y) ? Math.round(p.y) : undefined
  };
  const prev = S.cfg.inst[n] || {};
  if (prev.variant !== next.variant || prev.action !== next.action
    || prev.scale !== next.scale || prev.x !== next.x || prev.y !== next.y) {
    S.cfg.inst[n] = next;
    S.dirty = true;
  }
}

function dockPetForPanel(on) {
  if (!on) {
    document.body.classList.remove('panel-open');
    canvas.style.transform = '';
    return;
  }
  document.body.classList.add('panel-open');
  const lay = engine.layout();
  const vw = window.innerWidth || 360, vh = window.innerHeight || 640;
  const k = Math.min(1, (vw * 0.42) / Math.max(1, lay.W),
    (vh * 0.38) / Math.max(1, lay.H));
  canvas.style.transform = `scale(${k.toFixed(4)})`;
}

// ---------- 窗口位置 ----------
function layoutNow() { return engine.layout(); }

function moveWindow(x, y) {
  const lay = layoutNow();
  x = Math.round(x);
  y = Math.round(y);
  if (x === S.x && y === S.y) return;
  S.x = x;
  S.y = y;
  pushWindowRect(x, y, lay.W, lay.H);
}

// 移动端拖拽位移合并：pointermove 在高刷屏可达 120+/秒，逐事件调
// 原生 updateViewLayout 会塞满主线程（拖拽卡动画）。只保留最新目标点，
// 每帧最多下发一次；松手/中止时同步 flush，保证落点准确。
let dragMovePending = null;
let dragMoveRaf = 0;
let dragMoveLastAt = 0;
function queueDragMove(x, y) {
  // 距上次下发 >=8ms 立即直发，避免固定多等一帧的跟随延迟；更密时合并到 rAF
  const t = performance.now();
  if (t - dragMoveLastAt >= 8 && !dragMoveRaf) {
    dragMoveLastAt = t;
    dragMovePending = null;
    moveWindow(x, y);
    return;
  }
  dragMovePending = { x, y };
  if (dragMoveRaf) return;
  dragMoveRaf = requestAnimationFrame(() => {
    dragMoveRaf = 0;
    dragMoveLastAt = performance.now();
    flushDragMove();
  });
}
function flushDragMove() {
  if (dragMoveRaf) { cancelAnimationFrame(dragMoveRaf); dragMoveRaf = 0; }
  if (!dragMovePending) return;
  const { x, y } = dragMovePending;
  dragMovePending = null;
  moveWindow(x, y);
}

function glideTo(tx, ty) {
  tx = Math.round(tx);
  ty = Math.round(ty);
  if (Math.abs(tx - S.x) < 2 && Math.abs(ty - S.y) < 2) {
    S.slide = null;
    moveWindow(tx, ty);
    return;
  }
  S.slide = { x0: S.x, y0: S.y, x1: tx, y1: ty, t0: now(), dur: SLIDE_DUR };
}

function onSeat(rect) {
  if (!rect) return;
  // 吸附目标关闭/最小化掉落任务栏后，不自动跳到新前台窗口；
  // 等前台再变化（用户主动切窗口）或拖拽吸附后才恢复跟随
  if (S.dropHoldId && !rect.is_taskbar && rect.id === S.dropHoldId) return;
  if (rect.gone) S.dropHoldId = rect.next_id || -1;
  else if (!rect.is_taskbar) S.dropHoldId = 0;
  // attached 只在 applySeat 真正落座后写：这里提前写会让「是否正坐在该窗口上」
  // 的跟随判定恒为真，人被拖走后窗口一动又把人拽回去
  S.seat = rect;
  S.seatDirty = true;
  applySeat();
}

// 吸附执行：被拖拽 / 抛飞 / 滑动 / 提醒 / 面板挡住时保留目标（seatDirty），
// 状态一解除立刻补上；以前是直接丢弃，于是"拖完再选窗口桌宠不回来"
function applySeat() {
  const rect = S.seat;
  if (!S.seatDirty || !rect || !S.ready || !S.cfg) return;
  if (S.dragging || S.phys || S.remind || S.panelOpen || S.slide) return; // slide中保留dirty，滑完主循环补
  if (!S.cfg.pet.follow) { S.seatDirty = false; return; } // 关着吸附就别攒着，免得日后打开时按过期位置跳
  if (S.peek) return; // 贴边偷看中不被吸附拉走；退出偷看后保留的dirty再补上
  if (now() < S.followPausedUntil) return;

  // 手动拖拽吸附落座后，不被「落座那一刻的前台窗口」移动/缩放或点桌面抢走：
  // 只有用户主动切到另一个前台窗口（新 id）才恢复跟随；吸附的窗口本身成为
  // 前台时跟随它移动；它关闭/最小化（gone）则正常掉落任务栏。
  const hold = S.snapHold;
  if (hold && !rect.gone) {
    if (rect.is_taskbar) {
      if (hold.kind === 'window') { S.seatDirty = false; return; }
    } else if (rect.id && rect.id === hold.id) {
      hold.fgId = rect.id;
    } else if (rect.id && rect.id === hold.fgId) {
      S.seatDirty = false; return;
    } else {
      S.snapHold = null; // 切到了新前台窗口，恢复跟随
    }
  } else if (hold && rect.gone) {
    S.snapHold = null;
  }
  S.seatDirty = false;

  const lay = layoutNow();
  const work = rect.work || null;
  // 显示器按工作区中心选，与原生给的 work（前台窗口所在屏）对齐缩放；
  // 按窗口矩形中心选时，跨屏窗口会拿到另一块屏的缩放。
  const mon = work
    ? monitorAt(work.x + work.w * 0.5, work.y + work.h * 0.5)
    : monitorAt(rect.x, rect.y, rect.w, rect.h);
  const s = mon.scale || 1;
  const wk = work || { x: mon.work_x, y: mon.work_y, w: mon.work_w, h: mon.work_h };
  const s0 = S.coordScale || 1;
  const petMon = monitorAt(S.x + lay.W * s0 * 0.5, S.y + seatAnchorY(lay, s0));
  const cross = petMon.x !== mon.x || petMon.y !== mon.y;
  S.coordScale = s;
  const W = Math.round(lay.W * s);
  const anchorY = Math.round(seatAnchorY(lay, s));
  const headTopY = Math.round(headLine(lay, s));
  const bottom = seatBottomY(wk, lay, s);

  let tx = S.x;
  let ty = bottom;
  let seatedWindow = false;
  if (!rect.is_taskbar) {
    const y0 = Math.round(rect.y - anchorY);
    if (y0 + headTopY >= Math.round(wk.y) - Math.round(8 * s)) {
      // 同一窗口移动时按位移跟随（保持相对位置），旧实现只把 x 夹回窗口范围，
      // 窗口横向拖动时桌宠原地不动，直到被窗口边推着走
      const applied = S.seatApplied;
      const seatedHere = (S.attached && S.attached.kind === 'window' && S.attached.id === rect.id)
        || (S.snapHold && S.snapHold.id === rect.id);
      if (applied && applied.id === rect.id && seatedHere) tx = S.x + (rect.x - applied.x);
      const pad = Math.round(8 * s);
      const xmin = rect.x + pad;
      const xmax = rect.x + rect.w - W - pad;
      tx = xmax < xmin ? rect.x + Math.round((rect.w - W) / 2) : clamp(tx, xmin, xmax);
      ty = Math.min(y0, bottom);
      seatedWindow = ty < bottom - 1;
    }
  }
  // 水平方向始终限制在工作区内：窗口跨屏/部分出屏时人也不能挂到屏外
  tx = clamp(tx, wk.x, Math.max(wk.x, wk.x + wk.w - W));
  S.seatApplied = { id: rect.is_taskbar ? 0 : (rect.id || 0), x: rect.x };
  // 头顶放不下而落回任务栏时不能记成「坐在窗口上」，否则后续跟随位移判定全错
  S.attached = seatedWindow ? { kind: 'window', id: rect.id || 0 } : { kind: 'taskbar' };

  // 窗口最大化时窗口顶边在屏幕外，桌宠只能落回地面：这里走自由落体 + 落地翻滚，
  // 不再用匀速平移，视觉上和"松手抛出"一致
  const flyAct = engine.resolveBinding('throwFly');
  if (!cross && ty - S.y > 12 * s && Math.abs(ty - bottom) < 2 && flyAct && engine.hasAction(flyAct)) {
    S.slide = null;
    S.x = Math.round(tx);
    S.phys = {
      phase: 'fly', x: S.x, y: S.y, vx: 0, vy: 0,
      last: now(), t0: now(), touch: now()
    };
    engine.phys = true;
    engine.setAction(flyAct, now(), { dwell: 1e9 });
    return;
  }

  // 跨屏跟随：换显示器（可能不同缩放）直接跳过去，避免横穿两块屏幕的滑行
  if (cross) {
    S.slide = null;
    moveWindow(Math.round(tx), Math.round(ty));
  } else {
    glideTo(tx, ty);
  }
}

function onHover(p) {
  const inside = !!p.inside;
  if (inside === S.hoverInside) return;
  S.hoverInside = inside;
  if (!inside) {
    S.hoverT0 = 0;
    const hoverAct = engine.resolveBinding('hover');
    if (S.shyActive && hoverAct && engine.act === hoverAct) S.shyUntil = now() + SHY_HOLD - HOVER_DELAY;
    return;
  }
  S.hoverT0 = now();
}

// ---------- 圆环快捷菜单 ----------
const RING_DELAY = 0.35;
const RING_R = 112;
const RING_R0 = RING_R * 0.44;
const sleep = ms => new Promise(r => setTimeout(r, ms));

function ringItems() {
  const list = (S.cfg.ring || []).slice(0, 7).map(it => {
    const kind = it.kind || 'file';
    const name = String(it.name == null ? '' : it.name).trim();
    const path = String(it.path == null ? '' : it.path);
    // 名字优先，没名字才回退到路径；URL 保留域名更好认。长度交给 fx 层按扇区宽度自适应截断
    const raw = name || (kind === 'url'
      ? path.replace(/^https?:\/\//i, '')
      : path.replace(/^.*[\\/]/, ''));
    return {
      kind,
      label: raw.replace(/\s+/g, ' ').slice(0, 24) || (kind === 'url' ? '网址' : '文件')
    };
  });
  list.push({ kind: 'add', label: '添加' });
  return list;
}

// ---------- 安卓圆环菜单：直接画在桌宠页面内的全屏透明画布上 ----------
const RING_FONT = '"Microsoft YaHei UI","Microsoft YaHei","PingFang SC",sans-serif';
const RING_ICON = { dir: '📁', file: '📄', url: '🌐', add: '＋' };
let androidRingCanvas = null;
function ensureAndroidRingCanvas() {
  if (androidRingCanvas) return androidRingCanvas;
  const c = document.createElement('canvas');
  c.id = 'ring-layer';
  c.style.cssText = 'position:fixed;left:0;top:0;width:100%;height:100%;pointer-events:none;z-index:800';
  document.body.appendChild(c);
  androidRingCanvas = c;
  return c;
}
function fitRingLabel(ctx, text, maxW, maxFont, minFont) {
  let font = maxFont;
  const setFont = f => { ctx.font = `500 ${f}px ${RING_FONT}`; };
  setFont(font);
  let str = String(text == null ? '' : text);
  while (font > minFont && ctx.measureText(str).width > maxW) {
    font = Math.max(minFont, Math.round((font - 0.5) * 10) / 10);
    setFont(font);
  }
  if (ctx.measureText(str).width > maxW) {
    let cut = str;
    while (cut.length > 1 && ctx.measureText(cut + '…').width > maxW) cut = cut.slice(0, -1);
    if (cut.length < str.length) str = cut.replace(/\s+$/, '') + '…';
  }
  return str;
}
function drawAndroidRing() {
  if (!S.ring || bridge.isDesktop()) return;
  const c = ensureAndroidRingCanvas();
  const vw = window.innerWidth || 1, vh = window.innerHeight || 1;
  const dpr = Math.max(1, window.devicePixelRatio || 1);
  const pw = Math.round(vw * dpr), ph = Math.round(vh * dpr);
  if (c.width !== pw) c.width = pw;
  if (c.height !== ph) c.height = ph;
  c.style.display = 'block';
  const ctx = c.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, vw, vh);
  const s = S.ring;
  const cx = s.cx - S.x;
  const cy = s.cy - S.y;
  const R = s.r || RING_R;
  const u = R / 112;
  const r0 = R * 0.44;
  const items = s.items || [];
  const n = items.length;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.beginPath();
  ctx.arc(0, 0, R, 0, Math.PI * 2);
  ctx.arc(0, 0, r0, 0, Math.PI * 2, true);
  ctx.fillStyle = 'rgba(28,36,54,0.84)';
  ctx.fill('evenodd');
  ctx.lineWidth = 1.5 * u;
  ctx.strokeStyle = 'rgba(255,255,255,0.28)';
  ctx.stroke();
  if (n > 0) {
    const step = (Math.PI * 2) / n;
    for (let i = 0; i < n; i++) {
      const a0 = -Math.PI / 2 + i * step;
      const a1 = a0 + step;
      if (s.active === i) {
        ctx.beginPath();
        ctx.arc(0, 0, R, a0 + 0.02, a1 - 0.02);
        ctx.arc(0, 0, r0, a1 - 0.02, a0 + 0.02, true);
        ctx.closePath();
        ctx.fillStyle = 'rgba(86,160,255,0.9)';
        ctx.fill();
      }
      ctx.beginPath();
      ctx.moveTo(Math.cos(a0) * r0, Math.sin(a0) * r0);
      ctx.lineTo(Math.cos(a0) * R, Math.sin(a0) * R);
      ctx.strokeStyle = 'rgba(255,255,255,0.16)';
      ctx.stroke();
      const am = a0 + step / 2;
      const rm = (R + r0) / 2;
      const it = items[i];
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(Math.cos(a0) * r0, Math.sin(a0) * r0);
      ctx.arc(0, 0, R, a0, a1);
      ctx.lineTo(Math.cos(a1) * r0, Math.sin(a1) * r0);
      ctx.arc(0, 0, r0, a1, a0, true);
      ctx.closePath();
      ctx.clip();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#fff';
      ctx.font = `600 ${20 * u}px ${RING_FONT}`;
      ctx.fillText(RING_ICON[it.kind] || '📄', Math.cos(am) * rm, Math.sin(am) * rm - 9 * u);
      const chord = Math.max(26 * u, 2 * rm * Math.sin(Math.min(step, Math.PI) / 2) - 10 * u);
      const fitted = fitRingLabel(ctx, it.label, Math.min(chord, 84 * u), 12 * u, 9 * u);
      ctx.fillStyle = it.kind === 'add' ? 'rgba(206,228,255,0.96)' : '#fff';
      ctx.fillText(fitted, Math.cos(am) * rm, Math.sin(am) * rm + 13 * u);
      ctx.restore();
    }
  }
  ctx.beginPath();
  ctx.arc(0, 0, r0 - 2, 0, Math.PI * 2);
  ctx.fillStyle = s.active === -2 ? 'rgba(86,160,255,0.9)' : 'rgba(255,255,255,0.14)';
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `600 ${14 * u}px ${RING_FONT}`;
  ctx.fillText('设置', 0, 0);
  ctx.restore();
}
function hideAndroidRing() {
  if (!androidRingCanvas) return;
  androidRingCanvas.style.display = 'none';
  const ctx = androidRingCanvas.getContext('2d');
  if (ctx) ctx.clearRect(0, 0, androidRingCanvas.width, androidRingCanvas.height);
}

async function openRing(cx, cy) {
  if (S.ring || S.ringOpening) return true;
  // 展开是异步的：全屏特效层一出现，桌宠窗口就会收到 blur / lostpointercapture。
  // 这期间不能把拖拽状态清掉，否则圆环打开后没人负责收尾。
  S.ringOpening = true;
  try {
    // 圆环菜单仅桌面端提供；安卓端不启用（避免与长按打开设置面板冲突）
    if (!bridge.isDesktop()) return false;
    const info = await bridge.fxShow();
    if (!info || info.error || info.w === undefined) {
      log('openRing: fx_show failed ' + JSON.stringify(info));
      return false;
    }
    // 展开期间已经松手（或长按被取消）：直接收起，不触发任何扇区
    if (!S.holdStartAt || !(await bridge.lbuttonDown())) {
      bridge.fxHide();
      return false;
    }
    S.ringInfo = info;
    // 半径按光标所在显示器 scale 放大，并将圆心限制在当前显示器边界内，避免跨拓展屏被切半
    const mon = monitorAt(cx, cy);
    const ringScale = mon.scale || S.coordScale || 1;
    const r = RING_R * ringScale;
    const pad = r + 12 * ringScale;
    const rcx = (mon.w > pad * 2) ? clamp(cx, mon.x + pad, mon.x + mon.w - pad) : mon.x + mon.w * 0.5;
    const rcy = (mon.h > pad * 2) ? clamp(cy, mon.y + pad, mon.y + mon.h - pad) : mon.y + mon.h * 0.5;
    S.ring = { cx: rcx, cy: rcy, items: ringItems(), active: -1, id: 'ring' + Date.now(), r };
    S.ring.active = ringHit(cx, cy);
    sendRing();
    cancelHold(); // 圆环已出现，3 秒长按开面板不再计时
    return true;
  } finally {
    S.ringOpening = false;
  }
}

function sendRing() {
  if (!S.ring) return;
  const info = S.ringInfo || { x: 0, y: 0, w: 0, h: 0 };
  bridge.fxSend({
    type: 'ring', id: S.ring.id, cx: S.ring.cx, cy: S.ring.cy,
    ox: info.x, oy: info.y, w: info.w, h: info.h,
    r: S.ring.r || RING_R, items: S.ring.items, active: S.ring.active
  });
}

function closeRing() {
  if (!S.ring) return;
  S.ring = null;
  bridge.fxSend({ type: 'clear', layer: 'ring' }); // 只清圆环层，不清纸飞机（M11）
  bridge.fxHide();
}

function ringHit(x, y) {
  if (!S.ring) return -1;
  const dx = x - S.ring.cx;
  const dy = y - S.ring.cy;
  const d = Math.hypot(dx, dy);
  const R = S.ring.r || RING_R;
  if (d < R * 0.44) return -2;
  if (d > R * 1.3) return -1;
  const n = S.ring.items.length;
  if (!n) return -1;
  let a = Math.atan2(dy, dx) + Math.PI / 2;
  if (a < 0) a += Math.PI * 2;
  return Math.min(n - 1, Math.floor((a / (Math.PI * 2)) * n));
}

function updateRingCursor(x, y) {
  if (!S.ring) return;
  const hit = ringHit(x, y);
  if (hit !== S.ring.active) {
    S.ring.active = hit;
    sendRing();
  }
}

function resolveRing() {
  const r = S.ring;
  closeRing();
  if (!r) return;
  if (r.active === -2) { bridge.openPanel('home'); return; }
  if (r.active < 0) return;
  const it = r.items[r.active];
  if (!it) return;
  if (it.kind === 'add') { bridge.openPanel('ring'); return; }
  const item = (S.cfg.ring || [])[r.active];
  if (!item || !item.path) return;
  bridge.openPath(item.path).then(ok => {
    if (ok) return;
    engine.setOSD('info', item.kind === 'url' ? '网址打不开，检查链接' : '找不到这个文件或文件夹', 0, 2.6);
    log('ring open failed ' + item.path);
  });
}

// 同步拖拽旋转外扩画布并保持抓取点/锚点在桌面上绝对位置不动
function syncDragSpinPad(on) {
  // 安卓：不扩画布（见 boot 里 engine.dragSpinDisabled 说明），窗口尺寸全程不变
  if (bridge.isAndroid()) return false;
  const prevLay = layoutNow();
  const prevL = engine.spinPadLc || 0;
  const prevT = engine.spinPadTc || 0;
  const res = engine.setDragSpinPad(on);
  if (!res || !res.changed) return false;
  const s = S.coordScale || 1;
  const dx = Math.round((res.padLc - prevL) * s);
  const dy = Math.round((res.padTc - prevT) * s);
  const lay = layoutNow();
  if (S.dragGrab && S.dragging) {
    if (S.dragFromPeek) {
      S.dragGrab.fx = clamp((S.dragGrab.fx * prevLay.W + (res.padLc - prevL)) / Math.max(1, lay.W), 0, 1);
      S.dragGrab.fy = clamp((S.dragGrab.fy * prevLay.H + (res.padTc - prevT)) / Math.max(1, lay.H), 0, 1);
    } else {
      S.dragGrab.fx = clamp((Number.isFinite(lay.grabX) ? lay.grabX : lay.W * 0.5) / Math.max(1, lay.W), 0, 1);
      S.dragGrab.fy = clamp((Number.isFinite(lay.grabY) ? lay.grabY : lay.H * 0.25) / Math.max(1, lay.H), 0, 1);
    }
    if (Number.isFinite(S.dragGrab.startX)) S.dragGrab.startX -= dx;
    if (Number.isFinite(S.dragGrab.startY)) S.dragGrab.startY -= dy;
  }
  S.x = S.x - dx;
  S.y = S.y - dy;
  S.maskForce = true;
  pushWindowRect(S.x, S.y, lay.W, lay.H);
  return true;
}

// 圆环菜单打开期间松手：触发扇区并把拖拽收尾（窗口回到按下前的位置）
function finishRingDrag(grab) {
  resolveRing();
  S.dragging = false;
  S.dragPointerId = null;
  S.dragSamples = [];
  S.dragSeq++;
  S.dragGrab = null;
  S.dragPolling = false;
  engine.dragging = false;
  engine.resetDragPendulum();
  syncDragSpinPad(false);
  S.maskForce = true;
  bridge.setDragging(false);
  S.snap = null;
  S.snapRect = null;
  if (grab && Number.isFinite(grab.startX) && Number.isFinite(grab.startY)) {
    moveWindow(grab.startX, grab.startY);
  }
  if (grab && grab.moved && !S.remind) engine.setAction(pickUserLoopAction(S.dragPrev), now(), { dwell: 2.5 });
}

// ---------- 吸附屏幕边缘偷看 ----------
function nearestEdge() {
  const lay = layoutNow();
  const s = S.coordScale || 1;
  const pm = engine.peekMetrics();
  const mon = monitorAt(S.x, S.y, lay.W * s, lay.H * s);
  const hx = S.x + pm.cx * s;
  const hy = S.y + pm.cy * s;
  const cands = [
    ['left', Math.abs(hx - mon.x)],
    ['right', Math.abs(mon.x + mon.w - hx)],
    ['top', Math.abs(hy - mon.y)],
    ['bottom', Math.abs(mon.y + mon.h - hy)]
  ].sort((a, b) => a[1] - b[1]);
  return { side: cands[0][0], dist: cands[0][1], mon };
}

function enterPeek(side) {
  if (!S.ready || S.dragging || S.show) return;
  const lay = layoutNow();
  const s = S.coordScale || 1;
  const mon = monitorAt(S.x, S.y, lay.W * s, lay.H * s);
  const pm = engine.peekMetrics();
  const sc = mon.scale || s;
  let x = S.x;
  let y = S.y;
  if (side === 'left') x = mon.x - pm.cx * sc;
  else if (side === 'right') x = mon.x + mon.w - pm.cx * sc;
  else if (side === 'top') y = mon.y - pm.cy * sc;
  // 从下边偷看：贴工作区底边（任务栏上沿）而不是屏幕底边，
  // 否则整张脸压在任务栏上，看着别扭、点起来还容易点到任务栏
  else y = mon.work_y + mon.work_h - pm.cy * sc;
  // 屏幕内至少留一条能看清、能点中的边：分别校验各侧可见宽度/高度是否 >= sliver
  const wPhys = lay.W * sc;
  const hPhys = lay.H * sc;
  const sliverX = Math.min(36 * sc, wPhys * 0.45);
  const sliverY = Math.min(36 * sc, hPhys * 0.45);
  if (side === 'left' && x + wPhys - mon.x < sliverX) x = mon.x - wPhys + sliverX;
  else if (side === 'right' && mon.x + mon.w - x < sliverX) x = mon.x + mon.w - sliverX;
  else if (side === 'top' && y + hPhys - mon.y < sliverY) y = mon.y - hPhys + sliverY;
  else if (side === 'bottom' && mon.work_y + mon.work_h - y < sliverY) y = mon.work_y + mon.work_h - sliverY;
  S.peek = { side };
  S.snapHold = null;
  S.peekHome = { x: S.x, y: S.y };
  S.slide = null;
  clearPhysicsState();
  moveWindow(Math.round(x), Math.round(y));
  const def = pickUserLoopAction();
  engine.setAction(def, now(), { dwell: 1e9 });
  // 记的是「偷看前的位置」：偷看只是临时演出，重启后不能把半个身子藏在屏幕边
  S.cfg.pet.x = S.peekHome.x;
  S.cfg.pet.y = S.peekHome.y;
  S.dirty = true;
}

function exitPeek(restore) {
  if (!S.peek) return;
  const home = S.peekHome;
  S.peek = null;
  S.peekHome = null;
  engine.peekTilt = 0;
  if (restore && home) {
    const [hx, hy] = clampToVisibleMonitors(home.x, home.y, layoutNow());
    moveWindow(hx, hy);
    S.cfg.pet.x = S.x;
    S.cfg.pet.y = S.y;
    S.dirty = true;
  }
  engine.dwellUntil = now() + 1.5;
}

function maybeSnapEdge(force) {
  if (!S.cfg || !S.cfg.pet.snap_edge || S.show) return;
  const e = nearestEdge();
  const s = S.coordScale || 1;
  // 阈值须随人物缩放走：只按 DPI 的 180px 在大缩放下够不到——
  // 坐在任务栏上时眼睛到屏幕底的距离随人物变大，底边偷看永不触发
  const lay = layoutNow();
  if (force || e.dist <= Math.max(180 * s, lay.H * s * 0.45)) enterPeek(e.side);
  else if (S.peek) exitPeek(false);
}

function updatePeek(t) {
  if (!S.peek || S.dragging || S.show) return;
  engine.dwellUntil = Math.max(engine.dwellUntil, t + 1);
  if (engine.nextBlink > t + 1.8) engine.nextBlink = t + 0.3 + Math.random() * 1.2;
  if (t - S.peekCursorAt < 0.2) return;
  S.peekCursorAt = t;
  bridge.cursorPos().then(cur => {
    if (!cur || !S.peek) return;
    const lay = layoutNow();
    const s = S.coordScale || 1;
    const pm = engine.peekMetrics();
    const dx = cur[0] - (S.x + pm.cx * s);
    engine.peekTilt = clamp(dx / 700, -1, 1) * 0.2;
  }).catch(() => {});
}

// ---------- 传送演出 ----------
async function teleportTo(x, y) {
  engine.setPortal('out', 0.42);
  await sleep(400);
  moveWindow(x, y);
  engine.setPortal('in', 0.42);
  await sleep(400);
}

function showBusy() {
  return !!(S.show || S.dragging || S.phys || S.remind || S.panelOpen || S.peek);
}

async function onFolderNew(p) {
  if (!p || !S.cfg || !S.cfg.pet.peek_folder || showBusy()) return;
  S.show = { kind: 'folder' };
  const home = { x: S.x, y: S.y };
  const lay = layoutNow();
  const s = S.coordScale || 1;
  try {
    const cur = await bridge.cursorPos().catch(() => null);
    let tx = cur ? cur[0] - lay.W * s * 0.5 : S.x;
    let ty = cur ? cur[1] - lay.H * s * 0.62 : S.y;
    [tx, ty] = clampToVisibleMonitors(tx, ty, lay);
    await teleportTo(tx, ty);
    engine.setOSD('info', '咦，新建文件夹？', 0, 2.4);
    await sleep(2600);
    await teleportTo(home.x, home.y);
  } finally {
    S.show = null;
  }
}

async function onSummon(p) {
  if (!p || !p.path || !S.cfg || showBusy()) return;
  S.show = { kind: 'summon' };
  const home = { x: S.x, y: S.y };
  const lay = layoutNow();
  const s = S.coordScale || 1;
  let info = null;
  try {
    const rawInfo = await bridge.fxShow();
    if (rawInfo && !rawInfo.error && rawInfo.w !== undefined) {
      info = rawInfo;
      // 1) 纸飞机从桌宠左上角飞到文件处，文件团成废纸
      bridge.fxSend({
        type: 'plane-ball', id: 'sum' + Date.now(), ox: info.x, oy: info.y, w: info.w, h: info.h,
        x0: home.x, y0: home.y, x1: p.x, y1: p.y, dur: 900, size: 26
      });
      await sleep(1450);
    }
    // 2) 大壮开传送门到文件旁
    const [px, py] = clampToVisibleMonitors(p.x - lay.W * s * 0.5, p.y - lay.H * s * 0.55, lay);
    await teleportTo(px, py);
    // 3) 脱袜子把废纸团扔出屏幕
    const throwAct = engine.resolveBinding('remindThrow');
    if (throwAct && engine.hasAction(throwAct)) {
      engine.setAction(throwAct, now(), { dwell: 1e9 });
      const meta = engine.getActionMeta(throwAct);
      const proj = meta && meta.projectile;
      const spriteUrl = (proj && proj.file)
        ? resolveAssetUrls(S.charSpec, engine.variantId, proj.file) : '';
      bridge.sockPrepare(engine.variantId || S.cfg.pet.skin, spriteUrl);
      await sleep(950);
      const hx = S.x + ((lay.padL || 0) + (lay.baseW || lay.W) * 0.26) * s;
      const hy = S.y + ((lay.headroom || 0) + (lay.petH || lay.H) * 0.28) * s;
      const mon = monitorAt(p.x, p.y);
      const offY = mon.y - 240;
      bridge.sockStart(hx, hy, p.x, offY, engine.scale,
        engine.variantId || S.cfg.pet.skin, spriteUrl);
      if (info) {
        bridge.fxSend({
          type: 'ball-fly', id: 'ball' + Date.now(), ox: info.x, oy: info.y, w: info.w, h: info.h,
          x0: p.x, y0: p.y, x1: p.x, y1: offY, dur: 520, size: 20
        });
      }
      await sleep(1750); // 等飞袜+命中特效播完再隐藏，冷窗时不截断/不清 pending
      bridge.sockHide();
    }
    if (info) bridge.fxSend({ type: 'clear', layer: 'fx' });
    // 4) 开传送门回原位（仅互动演出，不实际删除任何文件）
    await teleportTo(home.x, home.y);
    engine.setOSD('info', '废纸扔飞啦（原文件完好无损）', 0, 2.4);
  } finally {
    if (info) bridge.fxHide();
    S.show = null;
    // 演出结束切走投掷动作，避免 updateThrowMirror 再朝光标补发一发
    const throwAct2 = engine.resolveBinding('remindThrow');
    if (throwAct2 && engine.act === throwAct2) engine.setAction(pickUserLoopAction(), now(), { dwell: 2.5 });
    else engine.dwellUntil = now() + 1;
  }
}

// ---------- 多只大壮：物理碰撞 ----------
async function updateCollide(t) {
  if (S.hidden || S.instBusy) return;
  if (IS_MAIN && (!S.cfg || (S.cfg.pet.instances || 0) <= 0)) return;
  if (t - S.instAt < 0.08) return;
  S.instAt = t;
  S.instBusy = true;
  try {
    const lay = layoutNow();
    const s = S.coordScale || 1;
    const w = lay.W * s;
    const h = lay.H * s;
    await bridge.instReport(S.x, S.y, w, h, S.collide.vx, S.collide.vy);
    // 偷看/隐藏/面板打开时不做碰撞位移：偷看位置是靠屏幕边算出来的，
    // 被推一下就半个头也不见了，面板后面被推更是莫名其妙
    if (S.dragging || S.phys || S.slide || S.show || S.peek || S.hidden || S.panelOpen) return;
    const peers = await bridge.instPeers();
    if (!peers.length) {
      S.collide.vx *= 0.8;
      return;
    }
    let vx = S.collide.vx;
    for (const p of peers) {
      // 用身体中段矩形做碰撞（忽略头顶留白与左右透明边）
      const ay0 = S.y + headLine(lay, s), ay1 = S.y + footLine(lay, s);
      const ax0 = S.x + w * BODY_X0, ax1 = S.x + w * BODY_X1;
      const hy = lay.H > 0 ? headLine(lay, 1) / lay.H : 0.35;
      const fy = lay.H > 0 ? footLine(lay, 1) / lay.H : 1;
      const bx0 = p.x + p.w * BODY_X0, bx1 = p.x + p.w * BODY_X1, by0 = p.y + p.h * hy, by1 = p.y + p.h * fy;
      if (ax1 <= bx0 || bx1 <= ax0 || ay1 <= by0 || by1 <= ay0) continue;
      const ox = Math.min(ax1 - bx0, bx1 - ax0);
      const diff = (ax0 + ax1) - (bx0 + bx1);
      const dir = Math.abs(diff) < 1 ? (mySlot() % 2 === 0 ? -1 : 1) : (diff < 0 ? -1 : 1);
      vx += dir * Math.min(90, ox * 5) + (p.vx || 0) * 0.35;
    }
    S.collide.vx = clamp(vx, -1600, 1600);
    if (Math.abs(S.collide.vx) > 2) {
      const [cx, cy] = clampToVisibleMonitors(S.x + S.collide.vx * 0.08, S.y, lay);
      moveWindow(cx, cy);
      S.collide.vx *= 0.84;
    }
  } finally {
    S.instBusy = false;
  }
}

// ---------- 拖拽吸附 ----------
const SNAP_PX = 24;
function snapDrag(nx, ny, lay, s) {
  // 返回 [x,y,snapped]：屁股锚点靠近任务栏顶/窗口顶时磁吸。
  // 缩放按锚点所在显示器取，不按光标所在屏：跨 DPI 屏拖拽时两者不同，
  // 用光标屏缩放算窗宽/锚点会吸偏一截。
  const s0 = Number.isFinite(s) ? s : (S.coordScale || 1);
  const padL = lay.padL || 0;
  const baseW = lay.baseW || lay.W;
  const mon = monitorAt(nx + (padL + baseW * 0.5) * s0, ny + seatAnchorY(lay, s0));
  const ms = mon.scale || s0;
  const anchorOff = seatAnchorY(lay, ms);
  const anchorY = ny + anchorOff;
  const headY = ny + headLine(lay, ms);
  const workBottom = mon.work_y + mon.work_h;
  // 头顶会出工作区顶就不吸（与 applySeat 同一口径）：吸上去人被屏幕顶切掉半个头
  const headOk = headY >= mon.work_y - 8 * ms;
  if (headOk && Math.abs(anchorY - workBottom) <= SNAP_PX * ms) {
    S.snap = { kind: 'taskbar' };
    const minX = mon.work_x - padL * ms;
    const maxX = Math.max(minX, mon.work_x + mon.work_w - (padL + baseW) * ms);
    return [clamp(nx, minX, maxX), Math.round(workBottom - anchorOff), true];
  }
  const r = S.snapRect;
  // 探测结果会过期：窗口已移动/关闭时还按旧矩形吸，就是吸到空气上
  const fresh = r && (now() - (S.snapRectAt || 0) <= 0.4);
  if (fresh && !r.is_taskbar && Math.abs(anchorY - r.y) <= SNAP_PX * ms &&
      nx + (padL + baseW) * ms > r.x && nx + padL * ms < r.x + r.w &&
      r.y - anchorOff + headLine(lay, ms) >= mon.work_y - 8 * ms) {
    S.snap = { kind: 'window', rect: r };
    const pad = 8 * ms;
    const minX = r.x + pad - padL * ms;
    const maxX = Math.max(minX, r.x + r.w - (padL + baseW) * ms - pad);
    return [clamp(nx, minX, maxX), Math.round(r.y - anchorOff), true];
  }
  S.snap = null;
  return [nx, ny, false];
}
function pollSnapRect(nx, ny, lay, s) {
  const t = now();
  if (t - (S.snapAt || 0) < 0.12 || S.snapPolling) return;
  S.snapAt = t; S.snapPolling = true;
  // 按屁股锚点探测顶边邻近窗口，不能用光标点：抓取点在头部，
  // 锚点贴近窗口顶边时光标还在窗口外，旧实现窗口吸附从不触发
  const s0 = Number.isFinite(s) ? s : (S.coordScale || 1);
  const padL = lay.padL || 0;
  const baseW = lay.baseW || lay.W;
  const mon = monitorAt(nx + (padL + baseW * 0.5) * s0, ny + seatAnchorY(lay, s0));
  const ms = mon.scale || s0;
  const anchorY = ny + seatAnchorY(lay, ms);
  bridge.snapTarget(nx + padL * ms, nx + (padL + baseW) * ms, anchorY, SNAP_PX * ms)
    .then(r => { S.snapPolling = false; S.snapRect = r; S.snapRectAt = now(); })
    .catch(() => { S.snapPolling = false; });
}

// ---------- 拖拽 / 抛飞 ----------
// 真正开始拖拽位移时才切入抓起动画与单摆物理：避免单击或长按呼出圆环时误闪出抓起姿态
function activateDragMotion(t = now()) {
  if (!S.dragging || !S.dragGrab || S.dragGrab.moved || S.ring || S.ringOpening) return false;
  S.dragGrab.moved = true;
  cancelHold();
  S.snapHold = null; // 真正拖动后才解除手动吸附保持，松手按新落点决定
  engine.dragging = true;
  engine.resetDragPendulum();
  const dragAct = engine.resolveBinding('drag');
  if (!S.remind && dragAct) engine.setAction(dragAct, t, { dwell: 1e9 });
  syncDragSpinPad(true);
  return true;
}

function onPointerDown(e) {
  // 只排除右键/中键：WebView2 偶尔给出 button=-1 的 pointerdown，
  // 用 e.button !== 0 会把正常按下也挡掉（表现为完全点不动）
  if (e.button > 0) return;
  if (now() - (S.clipHandledAt || 0) < 0.25) return;
  // 重入守卫（M15）：第二指/重复事件不重置 dragSeq/grab/hold、不重复计 touch
  if (S.dragging) return;
  if (S.ring) closeRing();
  if (S.show) return;
  if (S.clipText) {
    if (now() - S.clipAt <= CLIP_EXPIRE) {
      openReminderWithClip();
      return;
    }
    S.clipText = '';
  }
  // 仅在角色真实非透明像素范围内允许抓起；落在透明留白或气泡外缘时直接忽略
  if (bridge.isDesktop() && Number.isFinite(e.clientX) && Number.isFinite(e.clientY)
    && !engine.isOpaqueAtClient(e.clientX, e.clientY)) {
    return;
  }
  // 贴边偷看状态下点一下：先整个人回到偷看前的位置（true = 回位），再按普通拖拽处理。
  // 旧实现 exitPeek(false) 只清状态不回位，看着就像「点了没反应、拉不回来」。
  const fromPeek = !!S.peek;
  if (fromPeek) exitPeek(true);
  S.dragFromPeek = fromPeek;
  // 安卓无光标：以最后触摸点（画布逻辑坐标）判左右
  if (Number.isFinite(e.clientX)) S.lastTouchX = e.clientX;
  // 安卓按下点坐标：优先用「当前窗口原点 + clientX」同步换算，
  // 不再读异步更新的 rawTouch（原生可能已推进到后续移动事件，起手抓点错位会导致拖拽瞬移）
  const rt0 = !bridge.isDesktop() ? bridge.getRawTouch() : null;
  // 桌面端直接用屏幕坐标；安卓再按画布换算覆盖
  let ptX0 = e.screenX, ptY0 = e.screenY;
  if (!bridge.isDesktop()) {
    if (Number.isFinite(e.clientX) && Number.isFinite(e.clientY)) {
      [ptX0, ptY0] = clientToScreenPt(e.clientX, e.clientY);
    } else if (rt0 && rt0.down && Number.isFinite(rt0.x) && Number.isFinite(rt0.y)
      && (Date.now() - (rt0.ts || 0) < 500)) {
      ptX0 = rt0.x;
      ptY0 = rt0.y;
    } else {
      ptX0 = e.screenX;
      ptY0 = e.screenY;
    }
  }
  S.lastTouchScreenX = ptX0;
  S.lastTouchScreenY = ptY0;
  startHold(e.clientX, e.clientY, ptX0, ptY0);
  S.cfg.stat.touch = (S.cfg.stat.touch || 0) + 1;
  S.dirty = true;
  const wasPhys = !!S.phys;
  clearPhysicsState();
  S.slide = null;
  S.previewUntil = 0;
  S.dragging = true;
  S.dragPointerId = (e.pointerId !== undefined) ? e.pointerId : null;
  S.dragSeq++;
  S.dragGrab = null;
  S.dragPolling = false;
  S.dragSamples = [];
  S.lastPtrAt = now();
  S.dragPrev = isInUserLoop(engine.act) ? engine.act : pickUserLoopAction(S.dragPrev);
  bridge.setDragging(true);
  wakeTick();
  try { canvas.setPointerCapture(e.pointerId); } catch (_) {}

  if (bridge.isDesktop()) {
    const seq = S.dragSeq;
    const startX = S.x, startY = S.y;
    const lay = layoutNow();
    const dpr = Math.max(1, S.coordScale || window.devicePixelRatio || 1);
    const initFx = fromPeek
      ? clamp((Number(e.clientX) * dpr) / Math.max(1, lay.W * dpr), 0, 1)
      : clamp((Number.isFinite(lay.grabX) ? lay.grabX : lay.W * 0.5) / Math.max(1, lay.W), 0, 1);
    const initFy = fromPeek
      ? clamp((Number(e.clientY) * dpr) / Math.max(1, lay.H * dpr), 0, 1)
      : clamp((Number.isFinite(lay.grabY) ? lay.grabY : lay.H * 0.25) / Math.max(1, lay.H), 0, 1);
    // 立即建立临时 dragGrab，消除等待异步 cursorPos() 返回期间的快拖起手空窗
    S.dragGrab = {
      fx: initFx, fy: initFy,
      startX, startY,
      startScreenX: Number.isFinite(e.screenX) ? e.screenX : NaN,
      startScreenY: Number.isFinite(e.screenY) ? e.screenY : NaN,
      startCurX: NaN, startCurY: NaN,
      wasPhys,
      moved: false
    };
    bridge.cursorPos().then(cur => {
      if (!S.dragging || S.dragSeq !== seq || !cur || !S.dragGrab) return;
      const mon = monitorAt(cur[0], cur[1]);
      const s = mon.scale || S.coordScale || 1;
      S.coordScale = s;
      const layNow = layoutNow();
      const fx = fromPeek
        ? clamp((cur[0] - S.dragGrab.startX) / Math.max(1, layNow.W * s), 0, 1)
        : clamp((Number.isFinite(layNow.grabX) ? layNow.grabX : layNow.W * 0.5) / Math.max(1, layNow.W), 0, 1);
      const fy = fromPeek
        ? clamp((cur[1] - S.dragGrab.startY) / Math.max(1, layNow.H * s), 0, 1)
        : clamp((Number.isFinite(layNow.grabY) ? layNow.grabY : layNow.H * 0.25) / Math.max(1, layNow.H), 0, 1);
      S.dragGrab.fx = fx;
      S.dragGrab.fy = fy;
      S.dragGrab.startCurX = cur[0];
      S.dragGrab.startCurY = cur[1];
      S.dragSamples = [{ t: now(), x: cur[0], y: cur[1] }];
      if (S.dragGrab.moved) pollDragCursor();
    }).catch(() => {});
  } else {
    S.dragGrab = {
      startX: S.x, startY: S.y,
      screenX: ptX0, screenY: ptY0,
      wasPhys,
      moved: false
    };
    S.dragSamples = [{ t: now(), x: ptX0, y: ptY0 }];
  }
}

function onPointerMove(e) {
  if (S.dragging && S.dragPointerId !== null && e.pointerId !== undefined
    && e.pointerId !== S.dragPointerId) return;
  let curX, curY;
  if (!bridge.isDesktop()) {
    const rt = bridge.getRawTouch();
    if (rt && rt.down !== false && Number.isFinite(rt.x) && Number.isFinite(rt.y)) {
      curX = rt.x; curY = rt.y;
    } else if (Number.isFinite(e.clientX) && Number.isFinite(e.clientY)) {
      [curX, curY] = clientToScreenPt(e.clientX, e.clientY);
    } else return;
  } else {
    curX = e.screenX;
    curY = e.screenY;
  }
  if (!Number.isFinite(curX) || !Number.isFinite(curY)) return;
  if (!bridge.isDesktop()) {
    S.lastTouchScreenX = curX;
    S.lastTouchScreenY = curY;
  }
  // 按住判定用屏幕坐标：桌面端真正拖动后才会移动窗口，避免 clientX/Y 相对变化误取消按住
  if (S.holdStartAt && Number.isFinite(S.holdScreenX)) {
    if (Math.hypot(curX - S.holdScreenX, curY - S.holdScreenY) > 10) cancelHold();
  }
  // 桌面端在等待首个异步 cursorPos 返回前就收到位移时，立即响应抓起动作，不丢起手
  if (bridge.isDesktop()) {
    if (S.dragging && S.dragGrab && !S.dragGrab.moved && !S.holdStartAt
      && Number.isFinite(S.dragGrab.startScreenX) && Number.isFinite(e.screenX)
      && Math.hypot(e.screenX - S.dragGrab.startScreenX, e.screenY - S.dragGrab.startScreenY) >= 5) {
      activateDragMotion(now());
    }
    return;
  }
  if (!S.dragging || !S.dragGrab) return;
  e.preventDefault();
  // 取合并事件最后一个点：不丢最新位置，也不逐个处理高频采样
  if (e.getCoalescedEvents) {
    const coalesced = e.getCoalescedEvents();
    if (coalesced && coalesced.length) e = coalesced[coalesced.length - 1];
  }
  const t = now();
  S.lastPtrAt = t;
  if (Number.isFinite(e.clientX)) S.lastTouchX = e.clientX;
  if (!S.dragGrab.moved) {
    if (Math.hypot(curX - S.dragGrab.screenX, curY - S.dragGrab.screenY) < 6) return;
    if (!activateDragMotion(t)) return;
    S.dragSamples = [{ t, x: curX, y: curY }];
  } else {
    const last = S.dragSamples[S.dragSamples.length - 1];
    if (last) {
      const dtp = Math.max(0.008, t - last.t);
      const mdx = curX - last.x, mdy = curY - last.y;
      engine.pushDragMotion(mdx / dtp, mdy / dtp, dtp);
    }
  }
  const rawX = S.dragGrab.startX + (curX - S.dragGrab.screenX);
  const rawY = S.dragGrab.startY + (curY - S.dragGrab.screenY);
  const [nx, ny] = clampToVisibleMonitors(rawX, rawY, layoutNow());
  queueDragMove(nx, ny);
  if ((S._dragLogN = (S._dragLogN || 0) + 1) % 20 === 0) {
    log('drag cur=' + curX.toFixed(1) + ',' + curY.toFixed(1) + ' grab=' + S.dragGrab.screenX.toFixed(1)
      + ',' + S.dragGrab.screenY.toFixed(1) + ' target=' + nx + ',' + ny);
  }
  S.dragSamples.push({ t, x: curX, y: curY });
  S.dragSamples = S.dragSamples.filter(s => t - s.t < 0.25);
}

function pollDragCursor() {
  if (!S.dragging || !S.dragGrab || S.dragPolling || !Number.isFinite(S.dragGrab.startCurX)) return;
  const seq = S.dragSeq;
  S.dragPolling = true;
  bridge.cursorPos().then(cur => {
    S.dragPolling = false;
    if (!S.dragging || S.dragSeq !== seq || !cur) return;
    const t = now();
    S.lastPtrAt = t;
    if (S.ring || S.ringOpening) return;
    const mon = monitorAt(cur[0], cur[1]);
    const s = mon.scale || S.coordScale || 1;
    S.coordScale = s;
    const dist = Math.hypot(cur[0] - S.dragGrab.startCurX, cur[1] - S.dragGrab.startCurY);
    if (!S.dragGrab.moved) {
      if (dist < 6 * s) {
        S.dragSamples = [{ t, x: cur[0], y: cur[1] }];
        return;
      }
      if (!activateDragMotion(t)) return;
      S.dragSamples = [{ t, x: cur[0], y: cur[1] }];
    } else {
      const last = S.dragSamples[S.dragSamples.length - 1];
      if (last) {
        const dtp = Math.max(0.008, t - last.t);
        const mdx = cur[0] - last.x, mdy = cur[1] - last.y;
        const sc = Math.max(1, s);
        engine.pushDragMotion(mdx / (dtp * sc), mdy / (dtp * sc), dtp);
      }
    }
    const layNow = layoutNow();
    const ox = S.dragGrab.fx * layNow.W * s;
    const oy = S.dragGrab.fy * layNow.H * s;
    // 先磁吸、后夹取：先夹取会把锚点挡在吸附线之外（旧顺序下任务栏磁吸够不到），
    // 磁吸命中时落点本身就是合法座位，不再过夹取
    const rawX = cur[0] - ox, rawY = cur[1] - oy;
    pollSnapRect(rawX, rawY, layNow, s);
    let [nx, ny, snappedDrag] = snapDrag(rawX, rawY, layNow, s);
    if (!snappedDrag) [nx, ny] = clampToVisibleMonitors(rawX, rawY, layNow);
    moveWindow(nx, ny);
    S.dragSamples.push({ t, x: cur[0], y: cur[1] });
    S.dragSamples = S.dragSamples.filter(sp => t - sp.t < 0.25);
  }).catch(() => { S.dragPolling = false; });
}

function onPointerUp(e) {
  if (e && S.dragging && S.dragPointerId !== null && e.pointerId !== undefined
    && e.pointerId !== S.dragPointerId) return;
  flushDragMove();
  if (S.ring) {
    // 圆环菜单打开时松手 = 先对齐最新物理光标坐标再触发扇区，窗口回到按下前的位置
    if (S.ringResolving) return;
    cancelHold();
    const grab = S.dragGrab;
    if (bridge.isDesktop()) {
      S.ringResolving = true;
      bridge.cursorPos().then(cur => {
        if (cur && S.ring) updateRingCursor(cur[0], cur[1]);
      }).catch(() => {}).finally(() => {
        S.ringResolving = false;
        if (S.ring) finishRingDrag(grab);
      });
    } else {
      finishRingDrag(grab);
    }
    return;
  }
  cancelHold();
  if (!S.dragging) return;
  const grab = S.dragGrab;
  const wasMoved = !!(grab && grab.moved);
  S.dragging = false;
  S.dragPointerId = null;
  S.dragSeq++;
  S.dragGrab = null;
  S.dragPolling = false;
  engine.dragging = false;
  engine.resetDragPendulum();
  syncDragSpinPad(false);
  S.maskForce = true;
  bridge.setDragging(false);
  const snapped = !!(S.snap && wasMoved);
  if (snapped) {
    S.attached = S.snap.kind === 'taskbar' ? { kind: 'taskbar' } : { kind: 'window', id: (S.snap.rect && S.snap.rect.id) || 0 };
    S.dropHoldId = 0;
    // 记住手动吸附：跟随逻辑不得立刻把人从刚吸住的位置抢走（见 applySeat）
    S.snapHold = {
      kind: S.snap.kind,
      id: (S.snap.rect && S.snap.rect.id) || 0,
      fgId: (S.seat && !S.seat.is_taskbar && S.seat.id) || 0
    };
    S.seatDirty = false;
    if (S.snap.kind === 'window' && S.snap.rect) {
      S.seatApplied = { id: S.snap.rect.id || 0, x: S.snap.rect.x };
    }
  }
  else if (wasMoved) S.attached = null;
  S.snap = null; S.snapRect = null;
  let vx = 0, vy = 0;
  if (!snapped && wasMoved) {
    // 安卓：JS pointermove 读取的是原生最新触摸坐标，事件滞后时多个样本会读到同一终点，
    // 速度被算成 0 → 松手只原地弹跳、扔不出去。优先用原生逐帧触摸历史算真实甩出速度。
    const nv = !bridge.isDesktop() ? androidTouchVelocity() : null;
    if (nv) {
      vx = nv[0]; vy = nv[1];
    } else {
      [vx, vy] = dragVelocity(now());
    }
  }
  S.dragSamples = []; // 松手后清理样本，不留到下一次拖拽（M15）
  const speed = Math.hypot(vx, vy);
  const s = currentScale();
  const flyAct = engine.resolveBinding('throwFly');
  if (wasMoved && flyAct && speed > THROW_MIN * s) {
    startThrow(vx, vy);
  } else {
    if (!wasMoved && grab && Number.isFinite(grab.startX) && Number.isFinite(grab.startY)) {
      moveWindow(grab.startX, grab.startY);
    }
    if (!wasMoved) noteTap();
    if (!S.remind && (wasMoved || (grab && grab.wasPhys))) {
      engine.setAction(pickUserLoopAction(S.dragPrev), now(), { dwell: 2.5 });
    }
    S.followPausedUntil = now() + 0.35;
    S.cfg.pet.x = S.x;
    S.cfg.pet.y = S.y;
    S.dirty = true;
    if (!snapped && S.cfg.pet.follow) bridge.requestSeat(); // 已吸附落座不被前台窗口覆盖
    // 贴边偷看模式：松手后靠近屏幕边就贴边偷看；但已磁吸落座的不再抢——
    // 坐在任务栏上时眼睛离屏幕底很近，不加这个守卫每次落座都会变成底边偷看
    if (wasMoved && !snapped) maybeSnapEdge(false);
  }
}

// 双击取消提醒：桌宠窗口在点击后会重新吸附/换动作，浏览器 dblclick 经常被吞掉，
// 这里自己按两次点击的间隔判定双击，保证「双击人物」一定能取消举牌提醒和扔袜子
function noteTap() {
  const t = now();
  if (t - S.lastTapAt <= 0.5) {
    S.lastTapAt = 0;
    if (S.remind) endRemind(true);
  } else {
    S.lastTapAt = t;
  }
}

// 拖拽事件流被系统/长按打断时的兜底收尾
function abortDrag() {
  if (S.ring || S.ringOpening) {
    // 圆环打开（或正在展开）期间指针捕获可能被系统收回（窗口对抓点 / 全屏覆盖层出现都会触发）：
    // 不结束圆环，等左键真正松开时由轮询触发当前高亮扇区
    return;
  }
  cancelHold();
  if (!S.dragging) return;
  const grab = S.dragGrab;
  const wasMoved = !!(grab && grab.moved);
  const abortedSnap = (S.snap && wasMoved) ? S.snap : null;
  flushDragMove();
  S.dragging = false;
  S.dragPointerId = null;
  S.dragSeq++;
  S.dragGrab = null;
  S.dragPolling = false;
  engine.dragging = false;
  engine.resetDragPendulum();
  syncDragSpinPad(false);
  S.maskForce = true;
  bridge.setDragging(false);
  S.dragSamples = [];
  S.snap = null; S.snapRect = null;
  if (abortedSnap) {
    S.attached = abortedSnap.kind === 'taskbar' ? { kind: 'taskbar' } : { kind: 'window', id: (abortedSnap.rect && abortedSnap.rect.id) || 0 };
    S.snapHold = {
      kind: abortedSnap.kind,
      id: (abortedSnap.rect && abortedSnap.rect.id) || 0,
      fgId: (S.seat && !S.seat.is_taskbar && S.seat.id) || 0
    };
    S.seatDirty = false;
    if (abortedSnap.kind === 'window' && abortedSnap.rect) {
      S.seatApplied = { id: abortedSnap.rect.id || 0, x: abortedSnap.rect.x };
    }
  }
  if (!wasMoved && grab && Number.isFinite(grab.startX) && Number.isFinite(grab.startY)) {
    moveWindow(grab.startX, grab.startY);
  }
  if (!S.remind && (wasMoved || (grab && grab.wasPhys))) {
    engine.setAction(pickUserLoopAction(S.dragPrev), now(), { dwell: 2.5 });
  }
  S.followPausedUntil = now() + 0.35;
  S.cfg.pet.x = S.x;
  S.cfg.pet.y = S.y;
  S.dirty = true;
  if (!abortedSnap && S.cfg.pet.follow) bridge.requestSeat();
  log('drag aborted');
}

const HOLD_DUR = 3.0, HOLD_RING_LEN = 138.23;

function startHold(x, y, sx, sy) {
  S._ringTried = false;
  S.holdStartAt = now();
  S.holdX = x; S.holdY = y;
  S.holdScreenX = Number.isFinite(sx) ? sx : NaN;
  S.holdScreenY = Number.isFinite(sy) ? sy : NaN;
  if (S.holdRing) {
    S.holdRing.hidden = false;
    // 安卓裁切模式下窗口比画布小，圆环夹在可视窗口内避免被裁掉一半；桌面保持原样
    const vw = window.innerWidth || 0, vh = window.innerHeight || 0;
    let rx = x - 28, ry = y - 28;
    if (!bridge.isDesktop()) {
      if (vw > 0) rx = clamp(rx, 0, Math.max(0, vw - 56));
      if (vh > 0) ry = clamp(ry, 0, Math.max(0, vh - 56));
    }
    S.holdRing.style.left = rx + 'px';
    S.holdRing.style.top = ry + 'px';
    const fg = S.holdRing.querySelector('.fg');
    if (fg) fg.style.strokeDashoffset = String(HOLD_RING_LEN);
  }
}

function cancelHold() {
  S.holdStartAt = 0;
  if (S.holdRing) S.holdRing.hidden = true;
}

let viewW = 0, viewH = 0;
async function relayoutViewport() {
  if (!bridge.isAndroid()) return;
  // 拖拽激活时 spinPad 扩窗会触发 resize：此时杀拖拽状态就是「不跟手」主因。
  // 拖拽/物理/滑行期间只记录待处理，松手后由 tick 补做
  if (S.dragging || S.phys || S.slide) { S.pendingRelayout = true; return; }
  let lay = null;
  try { lay = await bridge.getLayout(); } catch (e) { lay = null; }
  updateLayoutMeta(lay);
  // 屏幕旋转/尺寸变化：按新布局重新夹取并下发窗口矩形
  const l = layoutNow();
  const [nx, ny] = clampToVisibleMonitors(S.x, S.y, l);
  S.x = nx; S.y = ny;
  clearPhysicsState();
  S.slide = null;
  S.seat = null;
  S.dragging = false;
  engine.dragging = false;
  engine.resetDragPendulum();
  syncDragSpinPad(false);
  S.ignoreResizeUntil = performance.now() + 300;
  await bridge.setWindowRect(S.x, S.y, l.W, l.H);
  ensureLoopAction();
  persist();
}

function watchViewport() {
  if (!bridge.isAndroid()) return;
  viewW = window.innerWidth;
  viewH = window.innerHeight;
  const onChange = () => {
    if (window.innerWidth === viewW && window.innerHeight === viewH) return;
    viewW = window.innerWidth;
    viewH = window.innerHeight;
    // 裁切/缩放自己改窗口尺寸引发的 resize：只更新视口记录，不重排（否则会清拖拽/回弹位置）
    if (S.ignoreResizeUntil && performance.now() < S.ignoreResizeUntil) return;
    relayoutViewport();
  };
  window.addEventListener('resize', onChange);
  window.addEventListener('orientationchange', () => setTimeout(onChange, 280));
  window.__petViewportChanged = () => {
    viewW = window.innerWidth;
    viewH = window.innerHeight;
    relayoutViewport();
  };
}

function dragVelocity(releaseT) {
  // 只用最近 120ms 样本（M15）：快速甩后停顿再松手不再误抛
  const trAll = S.dragSamples;
  if (trAll.length < 2) return [0, 0];
  const b = trAll[trAll.length - 1];
  const rt = Number.isFinite(releaseT) ? releaseT : b.t;
  if (rt - b.t > 0.12) return [0, 0]; // 松手前已停顿
  const tr = trAll.filter(sp => b.t - sp.t <= 0.12);
  if (tr.length < 2) return [0, 0];
  let a = tr[0];
  let dt = b.t - a.t;
  if (dt < 0.016 && tr.length >= 3) {
    a = tr[tr.length - 3];
    dt = b.t - a.t;
  }
  if (dt < 0.016) return [0, 0];
  const vx = (b.x - a.x) / dt, vy = (b.y - a.y) / dt;
  if (!Number.isFinite(vx) || !Number.isFinite(vy)) return [0, 0];
  return [vx, vy];
}

// 安卓原生逐帧触摸历史（含 ACTION_UP 点）计算甩出速度，不受 JS 事件滞后影响
function androidTouchVelocity() {
  const hist = bridge.getTouchHistory ? bridge.getTouchHistory() : null;
  if (!hist || hist.length < 2) return null;
  const end = hist[hist.length - 1];
  const endT = Number(end[0]);
  if (!Number.isFinite(endT)) return null;
  // 松手前 40ms 内几乎没位移 → 视为停顿，不触发抛飞
  let recent = hist[0];
  for (const h of hist) {
    if (endT - Number(h[0]) <= 40) { recent = h; break; }
  }
  // 松手前 40ms 内几乎没位移 → 视为停顿，明确返回 0 速度（不能回退旧样本速度，否则慢放也会被甩出去）
  if (Math.hypot(Number(end[1]) - Number(recent[1]), Number(end[2]) - Number(recent[2])) < 6) return [0, 0];
  // 取松手前 100ms 窗口首点到松手点的平均速度
  let first = hist[0];
  for (const h of hist) {
    if (endT - Number(h[0]) <= 100) { first = h; break; }
  }
  const dt = (endT - Number(first[0])) / 1000;
  if (!(dt >= 0.016)) return null;
  const vx = (Number(end[1]) - Number(first[1])) / dt;
  const vy = (Number(end[2]) - Number(first[2])) / dt;
  if (!Number.isFinite(vx) || !Number.isFinite(vy)) return null;
  return [vx, vy];
}

function startThrow(vx, vy) {
  S.snapHold = null;
  const t = now();
  if (!Number.isFinite(vx)) vx = 0;
  if (!Number.isFinite(vy)) vy = 0;
  const s = currentScale();
  const lay = layoutNow();
  const mon = monitorAt(S.x + lay.W * s * 0.5, S.y + seatAnchorY(lay, s) - 1);
  // 手机屏幕窄：按屏宽限制甩出速度上限，避免一闪而过看不见飞行弧线
  const maxV = Math.min(THROW_MAX, Math.max(mon.work_w * 2.4, 1400)) * s;
  const floor = seatBottomY(
    { x: mon.work_x, y: mon.work_y, w: mon.work_w, h: mon.work_h }, lay, s
  );
  let y = S.y;
  let vyy = clamp(vy, -maxV, maxV);
  // 坐在最大化窗口 / 任务栏上时桌宠本来就贴着着地线，原来的落地判定（y >= floor）
  // 会在松手的第一帧就命中，直接跳到落地翻滚，看不到“松手飞出”。
  // 这里把起点对齐到着地线并补一个上抛初速，保证先有完整的抛飞弧线再落地翻滚。
  if (y >= floor - 1 && vyy > -THROW_MIN * 0.5 * s) {
    y = floor;
    vyy = -Math.max(THROW_BOOST * s, Math.abs(vy) * 0.55);
  }
  S.phys = {
    phase: 'fly', x: S.x, y,
    vx: clamp(vx, -maxV, maxV),
    vy: vyy,
    last: t, t0: t, touch: t
  };
  engine.phys = true;
  const flyAct = engine.resolveBinding('throwFly');
  if (flyAct) engine.setAction(flyAct, t, { dwell: 1e9 });
}

function physicsStep(p, dt, simT, lay) {
  lay = lay || layoutNow();
  const estS = S.coordScale || 1;
  const mon = monitorAt(p.x + lay.W * estS * 0.5, p.y + seatAnchorY(lay, estS) - 1);
  const s = mon.scale || 1;
  S.coordScale = s;
  const pw = lay.W * s;
  const ph = lay.H * s;

  p.vy += GRAVITY * s * dt;
  p.x += p.vx * dt;
  p.y += p.vy * dt;

  const vOverlap = m => Math.min(p.y + ph, m.work_y + m.work_h) - Math.max(p.y, m.work_y) > 8;
  const hOverlap = m => Math.min(p.x + pw, m.work_x + m.work_w) - Math.max(p.x, m.work_x) > 8;
  const hasLeft = S.monitors.some(m =>
    m.x + m.w <= mon.x + 2 && m.x + m.w >= mon.x - 40 && vOverlap(m));
  const hasRight = S.monitors.some(m =>
    m.x >= mon.x + mon.w - 2 && m.x <= mon.x + mon.w + 40 && vOverlap(m));
  // 上下叠屏（M15）：上方/下方有显示器时天花板/地板不封死，允许穿越
  const hasAbove = S.monitors.some(m =>
    m.y + m.h <= mon.y + 2 && m.y + m.h >= mon.y - 40 && hOverlap(m));
  const belowMon = S.monitors.find(m =>
    m.y >= mon.y + mon.h - 2 && m.y <= mon.y + mon.h + 40 && hOverlap(m));
  const cxNow = p.x + pw * 0.5;
  const canFallThrough = !!belowMon
    && cxNow >= belowMon.work_x && cxNow <= belowMon.work_x + belowMon.work_w;

  if (pw > mon.work_w) {
    const cx = p.x + pw * 0.5;
    if (!hasLeft && cx < mon.work_x) {
      p.x = mon.work_x - pw * 0.5;
      p.vx = Math.abs(p.vx) * 0.5;
    } else if (!hasRight && cx > mon.work_x + mon.work_w) {
      p.x = mon.work_x + mon.work_w - pw * 0.5;
      p.vx = -Math.abs(p.vx) * 0.5;
    }
  } else if (!hasLeft && p.x < mon.work_x) {
    p.x = mon.work_x;
    p.vx = Math.abs(p.vx) * 0.5;
  } else if (!hasRight && p.x + pw > mon.work_x + mon.work_w) {
    p.x = mon.work_x + mon.work_w - pw;
    p.vx = -Math.abs(p.vx) * 0.5;
  }

  // 天花板碰撞（M15）：头顶不出工作区顶（窗口顶可高出 headroom 部分）
  const ceiling = mon.work_y - headLine(lay, s);
  if (!hasAbove && p.y < ceiling) {
    p.y = ceiling;
    if (p.vy < 0) p.vy = Math.abs(p.vy) * 0.5;
  }

  const floor = seatBottomY(
    { x: mon.work_x, y: mon.work_y, w: mon.work_w, h: mon.work_h },
    lay, s
  );
  if (p.y >= floor && !canFallThrough) {
    p.y = floor;
    if (p.vy > 0) {
      if (p.phase === 'fly') {
        const imp = p.vy;
        p.phase = 'land';
        p.t0 = simT;
        // 落地只保留一次很轻的回弹（约 10dp），避免连续弹跳显得抖动廉价
        p.vy = -Math.min(imp, 900 * s) * BOUNCE_K;
        p.vx *= 0.62;
        p.touch = simT;
        const [fx, fy] = engine.feetPoint();
        engine.addFx('dust', fx, fy);
        const landAct = engine.resolveBinding('throwLand');
        if (landAct) {
          engine.setAction(landAct, simT, { dwell: 1e9 });
        }
      } else {
        // 回弹落地即停稳，不再二次弹跳
        p.vy = 0;
        p.vx *= THROW_FRICTION;
        p.touch = simT;
      }
    }
  }

  if (p.phase === 'land') {
    if (p.vy === 0) {
      p.vx *= Math.exp(-dt * 6);
      if (Math.abs(p.vx) < 25 * s) p.vx = 0;
    }
    // 只在真正落地静止后收尾，超时不在半空瞬移到 floor（M15）
    if (simT - p.t0 > TUMBLE_HOLD && p.y >= floor - 1 && p.vy === 0 && !canFallThrough) {
      S.x = Math.round(p.x);
      S.y = Math.round(p.y);
      finishThrow();
    }
  }
}

function updatePhysics(t) {
  const p = S.phys;
  if (!p) return;
  // 坐标异常兜底（NaN 会让窗口矩形变 0、动画永远卡在抛飞帧）
  if (!Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.vx) || !Number.isFinite(p.vy)) {
    p.x = Number.isFinite(S.x) ? S.x : 0;
    p.y = Number.isFinite(S.y) ? S.y : 0;
    p.vx = 0;
    p.vy = 0;
  }
  // 兜底：状态机异常/系统中断超过 8 秒强制收尾，避免永远停在抛飞姿态
  if (t - p.t0 > 8) {
    S.x = Math.round(p.x);
    S.y = Math.round(p.y);
    finishThrow();
    return;
  }
  let dt = t - p.last;
  p.last = t;
  dt = Math.min(Math.max(dt, 0), 0.25);
  if (dt <= 0) return;
  // 固定小步长积分：安卓 updateViewLayout 占主线程导致帧间隔抖动时，
  // 物理轨迹仍按真实时间推进，不会慢动作/半空卡住
  const lay = layoutNow();
  let remain = dt;
  while (remain > 1e-5 && S.phys === p) {
    const step = Math.min(remain, 1 / 120);
    remain -= step;
    physicsStep(p, step, t - remain, lay);
  }
  if (S.phys !== p) return;
  S.x = Math.round(p.x);
  S.y = Math.round(p.y);
  pushWindowRect(S.x, S.y, lay.W, lay.H);
  engine.squashK = p.phase === 'land'
    ? 1 - 0.10 * Math.exp(-(t - p.touch) * 9) : 1;
}

function finishThrow() {
  const lay = layoutNow();
  const estS = S.coordScale || 1;
  const mon = monitorAt(S.x + lay.W * estS * 0.5, S.y + seatAnchorY(lay, estS) - 1);
  const s = mon.scale || 1;
  S.coordScale = s;
  const floor = seatBottomY(
    { x: mon.work_x, y: mon.work_y, w: mon.work_w, h: mon.work_h },
    lay, s
  );
  S.y = floor;
  pushWindowRect(S.x, S.y, lay.W, lay.H);
  S.phys = null;
  engine.phys = false;
  engine.squashK = 1;
  const prev = pickUserLoopAction(S.dragPrev);
  engine.setAction(prev, now(), { dwell: 2.5 });
  S.cfg.pet.x = S.x;
  S.cfg.pet.y = S.y;
  S.dirty = true;
  S.followPausedUntil = now() + 0.35;
  S.hoverInside = false;
}

// ---------- 键盘 / 音量 / 听歌 / 剪贴板 ----------
function onKey(p) {
  if (!p || !p.ch || S.hidden) return;
  if (S.cfg && S.cfg.pet && S.cfg.pet.key_log === 0) return;
  const t = now();
  if (t - S.lastKey < KEY_COOLDOWN) return;
  S.lastKey = t;
  S.cfg.stat.keys = (S.cfg.stat.keys || 0) + 1;
  S.dirty = true;
  engine.addBubble(p.ch, t);
  S.typingUntil = t + TYPING_HOLD;
  S.shyActive = false;
  const typingAct = engine.resolveBinding('typing');
  if (!S.phys && !S.remind && !S.dragging && !S.peek && !S.show && !S.hoverPreview && typingAct && engine.hasAction(typingAct)) {
    S.typingActive = true;
    if (engine.act !== typingAct) {
      // 淡化过渡期（如刚切完其它动作）也直接抢占到打字动作，不能把按键反馈吞掉
      engine.setAction(typingAct, t, { dwell: 1e9 });
    }
    // 先切到敲键盘动作再触发眨眼：从无眨眼动作敲键时不把眨眼耗在切换淡化期
    if (engine.act === typingAct) engine.tryBlink(t);
  }
}

function onVolume(p) {
  if (!p) return;
  const pct = Math.round(p.pct);
  // 隐藏/拖拽期间也更新缓存基线（M23 前端侧）：否则恢复可见后
  // 第一个事件拿旧值比较，误报音量变化；只抑制 OSD 展示
  const changed = S.lastVolume !== null && S.lastVolume !== pct;
  S.lastVolume = pct;
  if (!changed || S.hidden || S.dragging) return;
  const t = now();
  if (t - S.volAt < 0.35) return;
  S.volAt = t;
  engine.setOSD('vol', `音量 ${pct}%`, pct, 1.4);
}

function onAudio(p) {
  const t = now();
  S.audioAt = t;
  const peak = p && p.peak ? p.peak : 0;
  if (!S.cfg || !S.cfg.pet.music) {
    S.musicLoudT0 = 0;
    if (S.musicOn) stopMusic(t);
    return;
  }
  const thr = Number.isFinite(S.cfg.pet.music_peak) ? S.cfg.pet.music_peak : 0.003;
  // 无论是否被拖拽 / 提醒 / 隐藏打断，都持续记录「正在出声」，
  // 真正的动作切换交给 tick 里的守护逻辑，避免状态被切走后人物再也不动
  if (peak > thr) {
    if (!S.musicLoudT0) S.musicLoudT0 = t;
    S.musicLoudLast = t;
  } else {
    if (S.musicOn && t - S.musicLoudLast >= MUSIC_STOP) stopMusic(t);
    if (!S.musicOn) S.musicLoudT0 = 0;
  }
}

function stopMusic(t) {
  S.musicOn = false;
  S.musicLoudT0 = 0;
  const musicAct = engine.resolveBinding('music');
  if (musicAct && engine.act === musicAct && !S.hoverPreview) {
    engine.setAction(pickUserLoopAction(), t, { dwell: 3 });
  }
}

function onClip(p) {
  if (!S.cfg || !S.cfg.pet.clip || S.hidden) return;
  if (!p || !p.text) return;
  S.clipText = String(p.text).slice(0, 2000);
  S.clipAt = now();
  engine.setOSD('clip', '已复制，点我加提醒', 0, CLIP_EXPIRE);
}

function openReminderWithClip() {
  const text = S.clipText;
  S.clipText = '';
  S.clipHandledAt = now();
  engine.clearOSD?.();
  bridge.setPanelPrefill(text);
  bridge.emit('panel-cmd', { cmd: 'prefill-remind', text });
  bridge.openPanel('remind');
}

// ---------- 提醒 ----------
function startRemind(r) {
  if (S.remind || !IS_MAIN) return;
  S.remind = { id: r.id, text: r.text, daily: r.daily, phase: 'board', t0: now(), cycleT0: 0, launched: false, consumed: false };
  engine.remind = true;
  engine.setBoard(r.text, REMIND_SHOW);
  const boardAct = engine.resolveBinding('remindBoard');
  engine.setAction(boardAct || engine.act, now(), { dwell: 1e9 });
  // 不在展示开始就消费（M16）：举牌完整展示完或用户取消后才 mark，
  // 期间退出/隐藏下次仍会提醒
}

function consumeRemind() {
  if (!S.remind || S.remind.consumed) return;
  S.remind.consumed = true;
  markReminderShown(S.remind);
}

function markReminderShown(r) {
  const idx = S.cfg.reminders.findIndex(x => x.id === r.id);
  if (idx < 0) return;
  if (r.daily) {
    // 按原时刻逐天推进到未来，迟到超过一天也不漂移提醒时刻（M16）
    let due = S.cfg.reminders[idx].due + 86400;
    const nowWall = wall();
    let guard = 0;
    while (due <= nowWall && guard++ < 3660) due += 86400;
    if (due <= nowWall) due = nowWall + 86400;
    S.cfg.reminders[idx].due = due;
    S.cfg.reminders.sort((a, b) => a.due - b.due);
  } else {
    S.cfg.reminders.splice(idx, 1);
  }
  S.dirty = true;
}

function endRemind(cancelled) {
  if (!S.remind) return;
  if (cancelled) consumeRemind(); // 用户双击取消=已确认，消费该提醒
  S.remind = null;
  engine.remind = false;
  engine.clearBoard();
  engine.squashK = 1;
  engine.setAction(pickUserLoopAction(), now(), { dwell: 2.5 });
  if (cancelled) bridge.sockHide();
}


// 扔袜子方向：每轮循环开始判定鼠标在角色左/右侧，末帧（抛掷帧）据此镜像
// 原图手朝左：鼠标在右侧 -> 镜像朝右抛；左侧保持原样。飞袜本就朝鼠标飞。
let throwMirrorCycle = '';
let throwLaunchedCycle = '';
let throwLaunchingCycle = '';
let throwPreparedCycle = '';
let throwLastElapsed = -1; // 上游 2.2.6-17 修复：动作重入时重置发射去重
let throwLastTryAt = -10; // 发射重试节流
let throwMirrorPollAt = -10;
let throwMirrorPolling = false;
function updateThrowMirror(t) {
  const meta = engine.getActionMeta(engine.act);
  if (!meta || !meta.projectile) {
    engine.throwMirror = false;
    throwMirrorCycle = '';
    throwLaunchedCycle = '';
    throwLaunchingCycle = '';
    throwPreparedCycle = '';
    throwLastElapsed = -1;
    throwMirrorPollAt = -10;
    throwMirrorPolling = false;
    S.throwOriginX = undefined; // 跨动作不保留上次方向（M17）
    S.throwOriginAct = '';
    return;
  }
  const frames = engine.actionFrames.get(engine.act) || [];
  if (!frames.length) return; // 无帧不发射（M17）
  const total = Math.max(0.5, frames.reduce((a, f) => a + Math.max(0.05, f.dur || meta.frameDur || 0.45), 0));
  const elapsed = Math.max(0, t - engine.actT0);
  // 动作重入（再次预览同一动作）时 actT0 归零，cycle 回到 0，
  // 不清空去重记录会导致首轮不发射飞袜（上游 2.2.6-17 修复）。
  if (elapsed < throwLastElapsed) {
    throwMirrorCycle = '';
    throwLaunchedCycle = '';
    throwLaunchingCycle = '';
    throwPreparedCycle = '';
    throwMirrorPollAt = -10;
  }
  throwLastElapsed = elapsed;
  const cycleIdx = Math.floor(elapsed / total);
  // 去重键必须含 actT0：经其它动作快速切回/恢复预览时，中间动作可能不足一帧
  // tick，去重记录未被清空，旧键 sock:0 会吞掉重入后的第一轮发射
  // （表现为第一轮不扔、第二轮才扔）。每次进入动作 actT0 不同，第一轮必发射。
  const cycle = engine.act + ':' + engine.actT0.toFixed(3) + ':' + cycleIdx;
  // 进入投掷动作首帧即预热 sock 窗口与飞袜贴图，避免到 launchFrame 时冷建 WebView 错失首轮飞行
  if (IS_MAIN && !S.hidden && !S.show && !S.peek && !S.ring && throwPreparedCycle !== cycle) {
    throwPreparedCycle = cycle;
    const projFile = meta.projectile && meta.projectile.file;
    const spriteUrl = projFile ? resolveAssetUrls(S.charSpec, engine.variantId, projFile) : '';
    bridge.sockPrepare(engine.variantId || S.cfg.pet.skin, spriteUrl);
  }
  // 真扔出袜子：所有激活路径（动作循环/手动预览）到抛掷帧每轮发射一次飞袜朝鼠标。
  // 提醒触发路径由 updateRemind 自行发射（带取消校验），此处跳过防双发。
  const launchIdx = Math.min(frames.length - 1, meta.projectile.launchFrame || 0);
  let launchAt = 0;
  for (let i = 0; i < launchIdx; i++) launchAt += Math.max(0.05, frames[i].dur || meta.frameDur || 0.45);
  const inCycle = elapsed - cycleIdx * total;
  if (IS_MAIN && !S.hidden && !S.show && !S.peek && !S.ring
      && !(S.remind && S.remind.phase === 'sock')
      && throwLaunchedCycle !== cycle && throwLaunchingCycle !== cycle
      && inCycle >= launchAt && t - throwLastTryAt > 0.15) {
    // 成功确认后才消费去重：取光标/IPC 失败时本轮帧窗内节流重试，
    // 加 throwLaunchingCycle 在途锁防异步等待期间并发重复发射
    throwLastTryAt = t;
    const cyc = cycle;
    throwLaunchingCycle = cyc;
    launchProjectile(meta, { preview: true, action: engine.act })
      .then(ok => { if (ok) throwLaunchedCycle = cyc; })
      .catch(() => {})
      .finally(() => { if (throwLaunchingCycle === cyc) throwLaunchingCycle = ''; });
  }
  const newCycle = cycle !== throwMirrorCycle;
  if (newCycle) {
    throwMirrorCycle = cycle;
    S.throwOriginX = undefined; // 新一轮先清旧方向，等本轮回调
    S.throwOriginAct = '';
  } else if (throwMirrorPolling || t - throwMirrorPollAt < 0.10) {
    return;
  }
  throwMirrorPollAt = t;
  if (!bridge.isDesktop()) {
    if (Number.isFinite(S.lastTouchX)) {
      const lay2 = layoutNow();
      const cx2 = ((lay2.padL || 0) + (lay2.baseW || lay2.W) * 0.5) * currentScale();
      engine.throwMirror = S.lastTouchX > cx2;
      const o = meta.projectile.origin ? meta.projectile.origin[0] : 0.26;
      S.throwOriginX = engine.throwMirror ? 1 - o : o;
      S.throwOriginAct = engine.act;
    }
    return;
  }
  throwMirrorPolling = true;
  const actAtStart = engine.act;
  bridge.cursorPos().then(cur => {
    throwMirrorPolling = false;
    // 异步回调竞态（M17）：动作已变化时旧回调不改镜像与起点
    if (engine.act !== actAtStart) return;
    if (!cur) {
      // 安卓：无光标位置，用最后触摸点相对窗口中心判定
      if (Number.isFinite(S.lastTouchX)) {
        const lay2 = layoutNow();
        const cx2 = ((lay2.padL || 0) + (lay2.baseW || lay2.W) * 0.5) * currentScale();
        engine.throwMirror = S.lastTouchX > cx2;
        const o = meta.projectile.origin ? meta.projectile.origin[0] : 0.26;
        S.throwOriginX = engine.throwMirror ? 1 - o : o;
        S.throwOriginAct = actAtStart;
      }
      return;
    }
    const lay = layoutNow();
    const centerX = S.x + ((lay.padL || 0) + (lay.baseW || lay.W) * 0.5) * currentScale();
    engine.throwMirror = cur[0] > centerX;
    // 飞袜起点随镜像换边（origin.x 关于中心翻转），与手的位置一致
    S.throwOriginX = engine.throwMirror ? 1 - (meta.projectile.origin ? meta.projectile.origin[0] : 0.26)
      : (meta.projectile.origin ? meta.projectile.origin[0] : 0.26);
    S.throwOriginAct = actAtStart;
  }).catch(() => { throwMirrorPolling = false; });
}

// 投掷动作保护期：进入后到抛掷帧发射+飞袜过场结束前，打字/听歌/悬停守卫
// 不得抢走动作，否则自动切换到扔袜子后第一轮还没扔就被切走。
function throwGuardActive(t) {
  const meta = engine.getActionMeta(engine.act);
  if (!meta || !meta.projectile || (S.remind && S.remind.phase === 'sock')) return false;
  const frames = engine.actionFrames.get(engine.act) || [];
  if (!frames.length) return false;
  const launchIdx = Math.min(frames.length - 1, meta.projectile.launchFrame || 0);
  let launchAt = 0;
  for (let i = 0; i < launchIdx; i++) launchAt += Math.max(0.05, frames[i].dur || meta.frameDur || 0.45);
  const total = Math.max(0.5, frames.reduce((a, f) => a + Math.max(0.05, f.dur || meta.frameDur || 0.45), 0));
  const inCycle = Math.max(0, t - engine.actT0) % total;
  return inCycle < launchAt + 0.65;
}

async function launchProjectile(throwMeta, opts = {}) {
  if (!bridge.isDesktop()) return false;
  const rid = S.remind && S.remind.id;
  const proj = throwMeta && throwMeta.projectile;
  const origin = (proj && Array.isArray(proj.origin)) ? proj.origin : [0.26, 0.28];
  // 候选 URL 全部下发：本地覆盖目录可能没有 sockfly，只取 [0] 会 404 导致整轮不飞
  const spriteUrl = (proj && proj.file)
    ? resolveAssetUrls(S.charSpec, engine.variantId, proj.file)
    : '';
  let cur = null;
  try { cur = await bridge.cursorPos(); } catch (_) { return false; }
  if (!cur) return false;
  // 取光标是异步的：期间提醒可能已被双击取消，取消后不再飞出一只
  // 手动预览触发（opts.preview）不依赖提醒状态，动作仍在播放即飞
  if (!opts.preview && (!S.remind || S.remind.id !== rid)) return false;
  if (opts.preview && engine.act !== opts.action) return false;
  const lay = layoutNow();
  const s = currentScale();
  const centerX = S.x + ((lay.padL || 0) + (lay.baseW || lay.W) * 0.5) * s;
  engine.throwMirror = cur[0] > centerX;
  const ox = engine.throwMirror ? (1 - origin[0]) : origin[0];
  S.throwOriginX = ox;
  S.throwOriginAct = engine.act;
  const x0 = S.x + ((lay.padL || 0) + (lay.baseW || lay.W) * ox) * s;
  const petH = Number.isFinite(lay.petH) ? lay.petH : (lay.H - (lay.headroom || 0));
  const headroom = Number.isFinite(lay.headroom) ? lay.headroom : (lay.padT || 0);
  const y0 = S.y + (headroom + petH * origin[1]) * s;
  const gen = await bridge.sockStart(x0, y0, cur[0], cur[1], engine.scale,
    engine.variantId || S.cfg.pet.skin, spriteUrl);
  return typeof gen === 'number';
}

function updateRemind(t) {
  if (!IS_MAIN) return; // 提醒只主宠触发，额外大壮不重复举牌/扔袜（S10）
  const r = S.remind;
  if (!r) {
    S._remindPausedAt = 0;
    // 隐藏/拖拽/抛飞/演出/面板/偷看/圆环时不触发也不消费（M16），
    // 等可见空闲后再提醒，用户没看见不算已提醒
    if (S.hidden || S.dragging || S.phys || S.show || S.panelOpen || S.peek || S.ring) return;
    for (const item of S.cfg.reminders) {
      if (item.due <= wall()) { startRemind(item); break; }
    }
    return;
  }
  if (S.hidden) {
    if (S._remindPausedAt) {
      const dtR = Math.max(0, t - S._remindPausedAt);
      r.t0 += dtR;
      if (r.cycleT0) r.cycleT0 += dtR;
      if (engine.board && engine.board.t0) engine.board.t0 += dtR;
    }
    S._remindPausedAt = t;
    return;
  }
  S._remindPausedAt = 0;
  const throwId = engine.resolveBinding('remindThrow');
  if (r.phase === 'board') {
    if (t - r.t0 >= REMIND_SHOW) {
      consumeRemind(); // 举牌已完整展示，此时才消费
      if (!throwId) { endRemind(false); return; }
      r.phase = 'sock';
      r.cycleT0 = t;
      r.launched = false;
      engine.setAction(throwId, t, { dwell: 1e9 });
    }
    return;
  }
  if (!throwId) return;
  const meta = engine.getActionMeta(throwId);
  const frames = engine.actionFrames.get(throwId) || [];
  if (!frames.length) return; // 无帧不发射（launchIdx=-1 误发，M17）
  const durs = frames.map(f => Math.max(0.05, f.dur || (meta && meta.frameDur) || 0.45));
  const total = Math.max(0.5, durs.reduce((a, b) => a + b, 0));
  const launchIdx = meta && meta.projectile ? Math.min(durs.length - 1, meta.projectile.launchFrame || 0) : Math.max(0, durs.length - 1);
  let launchAt = 0;
  for (let i = 0; i < launchIdx; i++) launchAt += durs[i];

  const elapsed = t - r.cycleT0;
  if (!r.launched && !r.launching && elapsed >= launchAt && t - (r.lastTryAt || -10) > 0.15) {
    if ((meta && meta.projectile) || S.charSpec.id === 'dazhuang') {
      r.launching = true;
      r.lastTryAt = t;
      launchProjectile(meta).then(ok => {
        r.launching = false;
        if (ok) r.launched = true; // 成功才消费，失败本轮重试
      }).catch(() => { r.launching = false; });
    } else r.launched = true;
  }
  if (elapsed >= total) {
    r.cycleT0 = t;
    r.launched = false;
    r.launching = false;
    engine.actT0 = t;
  }
}

// ---------- 面板命令 ----------
async function onPanelCmd(p) {
  if (!p) return;
  // 广播隔离（S10）：额外大壮只响应 hidden-sync 与状态上报请求，
  // preview/recall/set-hidden/quit/apply 等一律只主宠执行，
  // 不再所有大壮一起预览/重复 persist+quit
  if (p.cmd === 'hidden-sync') {
    if (!IS_MAIN) {
      S.hidden = !!p.hidden;
      if (!p.hidden) S.autoHidden = false;
    }
    return;
  }
  if (p.cmd === 'inst-state') {
    if (IS_MAIN) recordInstState(p);
    return;
  }
  if (p.cmd === 'inst-state-request') {
    if (!IS_MAIN) reportInstState();
    return;
  }
  if (p.cmd === 'recall' || p.cmd === 'show') {
    S.autoHidden = false;
    if (IS_MAIN) setHidden(false);
    else { S.hidden = false; bridge.showPet(true).catch(() => {}); }
    if (p.cmd === 'recall') recallPet('panel');
    return;
  }
  if (!IS_MAIN) return;
  wakeTick();
  switch (p.cmd) {
    case 'reload': {
      await registry.refresh();
      const text = await bridge.loadConfig();
      const probe = loadConfig(text, []);
      const targetSpec = registry.get(probe.pet.character || 'dazhuang');
      const keys = targetSpec && targetSpec.actions ? targetSpec.actions.map(a => a.id) : availableKeys();
      await applyConfig(loadConfig(text, keys), false);
      break;
    }
    case 'preview':
      if (p.action && engine.hasAction(p.action)) {
        S.hoverPreview = null;
        engine.forceLoop = false;
        S.typingActive = false;
        S.shyActive = false;
        S.previewUntil = now() + 4;
        engine.setAction(p.action, now(), { dwell: 4 });
        // 手动预览投掷：飞袜发射由 tick 的 updateThrowMirror 在抛掷帧统一处理
      }
      break;
    case 'preview-hover':
      // 动作界面鼠标停留/长按预览：实时切到该动作并持续循环且暂停后台自动切换，移开(preview-end)恢复
      if (p.action && engine.hasAction(p.action) && !S.dragging && !S.phys && !S.remind) {
        S.previewUntil = 0;
        if (!S.hoverPreview) {
          S.hoverPreview = {
            restore: engine.act,
            remain: Math.max(2, Math.min(12, engine.dwellUntil - now()))
          };
        }
        engine.forceLoop = true;
        if (engine.act !== p.action) {
          S.typingActive = false;
          S.shyActive = false;
          engine.setAction(p.action, now(), { dwell: 1e9 });
        } else if (engine.getActionMeta(p.action)?.projectile) {
          // 已在投掷动作时预览也要从头播并重新发射，不能只延长停留
          engine.setAction(p.action, now(), { dwell: 1e9 });
        } else {
          engine.dwellUntil = now() + 1e9;
        }
      }
      break;
    case 'preview-end':
      engine.forceLoop = false;
      S.previewUntil = 0;
      if (S.hoverPreview) {
        const hp = S.hoverPreview;
        S.hoverPreview = null;
        if (!S.dragging && !S.phys && !S.remind && engine.hasAction(hp.restore)) {
          engine.setAction(loopRestoreAction(hp.restore), now(), { dwell: hp.remain });
        } else {
          // busy 时不丢弃恢复：等状态解除后 tick 消费 pendingLoopRestore
          S.pendingLoopRestore = true;
        }
      }
      break;
    case 'recall':
    case 'show':
      // 已在前方对全实例统一处理
      break;
    case 'scale': {
      const oldLay = layoutNow();
      const oldScale = currentScale();
      const sc = S.cfg.pet.scale;
      setActiveCharState(S.cfg, S.charSpec, { scale: sc });
      engine.setScale(sc);
      applyResizeKeepAnchor(oldLay, oldScale);
      break;
    }
    case 'apply': {
      try {
        const patch = p.patch || {};
        const prevCharId = S.cfg.pet.character || 'dazhuang';
        const nextCharId = (patch.pet && patch.pet.character) || prevCharId;
        const charChanged = nextCharId !== prevCharId;
        const prevPet = { ...S.cfg.pet };
        if (charChanged) await registry.refresh();

        if (patch.pet) {
          for (const k of Object.keys(patch.pet)) {
            if (charChanged && ['scale', 'hip', 'loop', 'action_order', 'skin', 'sock_black', 'action'].includes(k)) {
              continue;
            }
            if (k in S.cfg.pet) S.cfg.pet[k] = patch.pet[k];
          }
        }
        const nextSpec = registry.get(nextCharId);
        S.cfg.pet.character = nextSpec.id;
        if (!charChanged && patch.pet) {
          const charPatch = {};
          if ('scale' in patch.pet) charPatch.scale = patch.pet.scale;
          if ('hip' in patch.pet) charPatch.hip = patch.pet.hip;
          if ('loop' in patch.pet) charPatch.loop = patch.pet.loop;
          if ('action_order' in patch.pet) charPatch.action_order = patch.pet.action_order;
          if ('skin' in patch.pet) charPatch.variant = patch.pet.skin;
          if ('sock_black' in patch.pet) charPatch.sock_black = patch.pet.sock_black;
          setActiveCharState(S.cfg, nextSpec, charPatch);
        }
        if (Array.isArray(patch.reminders)) S.cfg.reminders = patch.reminders;
        if (patch.nextRemindId) S.cfg.nextRemindId = patch.nextRemindId;
        if (Array.isArray(patch.ring)) S.cfg.ring = patch.ring.slice(0, 8);
        if (S.remind && (charChanged || !S.cfg.reminders.some(r => r.id === S.remind.id))) {
          endRemind(false);
        }
        await applyConfig(S.cfg, false);
        const petChanged = k => !!(patch.pet && k in patch.pet
          && String(patch.pet[k]) !== String(prevPet[k]));
        if (petChanged('hide_key')) {
          const hk = patch.pet.hide_key || '';
          bridge.registerHotkey(hk).then(ok => {
            if (hk && !ok) engine.setOSD('info', '隐藏快捷键注册失败（可能已被占用）', 0, 2.4);
          }).catch(() => {});
        }
        if (petChanged('shot_enabled') || petChanged('shot_key')) {
          const accel = S.cfg.pet.shot_enabled ? (S.cfg.pet.shot_key || 'Ctrl+Alt+S') : '';
          bridge.registerShotHotkey(accel).then(ok => {
            if (accel && !ok) engine.setOSD('info', '截图快捷键注册失败（可能已被占用）', 0, 2.4);
          }).catch(() => {});
        }
        if (petChanged('autostart')) {
          const want = !!patch.pet.autostart;
          bridge.setAutostart(want).then(ok => {
            if (!ok) engine.setOSD('info', want ? '开启开机自启失败' : '关闭开机自启失败', 0, 2.4);
          }).catch(() => {});
        }
        if (petChanged('summon_menu')) {
          const want = !!patch.pet.summon_menu;
          bridge.setSummonMenu(want).then(ok => {
            if (want && !ok) engine.setOSD('info', '右键菜单注册失败', 0, 2.4);
          }).catch(() => {});
        }
        if (petChanged('instances')) {
          bridge.setInstances(patch.pet.instances || 0).catch(() => 0);
        }
        await persist();
      } finally {
        bridge.emit('panel-cmd', { cmd: 'applied', reqId: p.reqId || '' });
      }
      break;
    }
    case 'set-hidden':
      S.autoHidden = false;
      setHidden(!!p.hidden);
      break;
    case 'quit':
      // 退出前向额外大壮要一次最新状态再落盘（M5）
      if (S.cfg.pet.instances > 0) {
        bridge.emit('panel-cmd', { cmd: 'inst-state-request' }).catch(() => {});
        await sleep(300);
      }
      await persist();
      await bridge.quit();
      break;
  }
}

function changeScale(dir) {
  const s = clamp(S.cfg.pet.scale * (dir > 0 ? 1 + 0.08 : 1 - 0.08), 0.15, 4);
  const oldLay = layoutNow();
  const oldScale = currentScale();
  const nextScale = Math.round(s * 1000) / 1000;
  S.cfg.pet.scale = nextScale;
  setActiveCharState(S.cfg, S.charSpec, { scale: nextScale });
  engine.setScale(nextScale);
  applyResizeKeepAnchor(oldLay, oldScale);
  S.dirty = true;
}

// ---------- 主循环 ----------
let lastWall = wall();

function isHighRateTick() {
  return !!(S.dragging || S.slide || S.phys || engine.blend || S.holdStartAt || S.ring);
}
function scheduleTick(delayMs) {
  if (S._rafId || S._tickTimer) return;
  if (delayMs <= 0) {
    S._rafId = requestAnimationFrame(tick);
  } else {
    S._tickTimer = setTimeout(() => {
      S._tickTimer = 0;
      if (!S._rafId) S._rafId = requestAnimationFrame(tick);
    }, delayMs);
  }
}
function wakeTick() {
  if (S._tickTimer) {
    clearTimeout(S._tickTimer);
    S._tickTimer = 0;
  }
  if (!S._rafId) S._rafId = requestAnimationFrame(tick);
}
function tick() {
  S._rafId = 0;
  try {
    tickInner();
  } catch (e) {
    if (!S.tickErr) {
      S.tickErr = true;
      log('TICK ERROR ' + (e && (e.stack || e.message || e)));
    }
  }
  scheduleTick(S.hidden ? 250 : (isHighRateTick() ? 0 : 32));
}

function maskChanged(data) {
  if (!S.lastMask || S.lastMask.length !== data.length) return true;
  for (let i = 0; i < data.length; i++) {
    if (S.lastMask[i] !== data[i]) return true;
  }
  return false;
}

function tickInner() {
  if (!S.ready) return;
  if (!S.frameLogged) {
    S.frameLogged = true;
    log('tick: first frame');
  }
  const t = now();

  if (S.clipText && t - S.clipAt > CLIP_EXPIRE) {
    S.clipText = '';
  }

  if (S.dragging && bridge.isDesktop()) {
    pollDragCursor();
  }
  // 松手兜底：mouseup/pointerup 在窗口不激活时可能收不到，
  // 靠系统左键状态把拖拽收尾，否则窗口会一直黏在鼠标上
  if (S.dragging && bridge.isDesktop() && !S.ring && !S.ringOpening
    && t - (S.upPollAt || 0) > 0.08) {
    S.upPollAt = t;
    bridge.lbuttonDown().then(down => {
      if (S.dragging && !S.ring && !down) onPointerUp();
    }).catch(() => {});
  }
  if (S.dragging && !bridge.isDesktop()) {
    const rt = bridge.getRawTouch();
    if (rt && rt.down === false) onPointerUp();
  }
  if (S.dragging && t - (S.lastPtrAt || 0) > 8) abortDrag();

  // 位置滑动
  if (S.slide && !S.dragging) {
    const p = (t - S.slide.t0) / S.slide.dur;
    if (p >= 1) {
      moveWindow(S.slide.x1, S.slide.y1);
      S.slide = null;
      S.cfg.pet.x = S.x;
      S.cfg.pet.y = S.y;
      S.dirty = true;
    } else {
      const e = p * p * (3 - 2 * p);
      moveWindow(S.slide.x0 + (S.slide.x1 - S.slide.x0) * e,
        S.slide.y0 + (S.slide.y1 - S.slide.y0) * e);
    }
  }

  // 有新的吸附目标就补一次（拖拽/抛飞/滑行结束后自动恢复跟随）
  applySeat();

  if (S.phys) updatePhysics(t);

  // 动作自动切换（悬停预览期间暂停全部后台自动切换并保持循环预览，避免竞态）
  if (S.hoverPreview) {
    engine.forceLoop = true;
    engine.dwellUntil = Math.max(engine.dwellUntil, t + 60);
  } else if (engine.forceLoop) {
    engine.forceLoop = false;
  }
  const busy = engine.blend || S.dragging || S.phys || S.remind || S.show || !!S.hoverPreview
    || (S.previewUntil && t < S.previewUntil);
  const typingAct = engine.resolveBinding('typing');
  const hoverAct = engine.resolveBinding('hover');
  const musicAct = engine.resolveBinding('music');
  if (!busy && t >= engine.dwellUntil && !S.musicOn) {
    if (S.typingActive && typingAct && engine.act === typingAct && t < S.typingUntil) engine.dwellUntil = S.typingUntil + 0.1;
    else if (S.shyActive && hoverAct && engine.act === hoverAct && t < S.shyUntil) engine.dwellUntil = S.shyUntil + 0.1;
    else engine.setAction(pickUserLoopAction(), t, {});
  }

  // 悬停害羞
  if (S.hoverInside && S.hoverT0 && t - S.hoverT0 >= HOVER_DELAY
    && t >= S.typingUntil && !S.remind && !S.dragging) {
    S.shyUntil = t + HOVER_KEEP;
    if (hoverAct && engine.act === hoverAct) {
      S.shyActive = true;
    } else if (!busy && hoverAct && !throwGuardActive(t)) {
      S.shyActive = true;
      engine.setAction(hoverAct, t, { dwell: 1e9 });
    }
    S.hoverT0 = t;
  }

  // 打字姿态守护：按键窗口内若动作未切过去或被其它状态打断后恢复，立刻切回打字；超时退出
  if (t < S.typingUntil && !S.hidden && !S.phys && !S.remind && !S.dragging && !S.show && !S.peek
    && !S.hoverPreview && typingAct && engine.hasAction(typingAct)) {
    S.typingActive = true;
    if (engine.act !== typingAct && !engine.blend && !throwGuardActive(t)) {
      S.shyActive = false;
      engine.setAction(typingAct, t, { dwell: 1e9 });
    }
  }
  if (S.typingActive && t >= S.typingUntil && !busy) {
    S.typingActive = false;
    if (typingAct && engine.act === typingAct) {
      if (S.musicOn && musicAct) {
        engine.setAction(musicAct, t, { dwell: 1e9 });
        S.noteAt = 0;
      } else {
        engine.setAction(pickUserLoopAction(), t, { dwell: 2.5 });
      }
    }
  }
  if (S.shyActive && t >= S.shyUntil && !busy && !S.hoverInside) {
    S.shyActive = false;
    if (hoverAct && engine.act === hoverAct) {
      if (S.musicOn && musicAct) {
        engine.setAction(musicAct, t, { dwell: 1e9 });
        S.noteAt = 0;
      } else {
        engine.setAction(pickUserLoopAction(), t, { dwell: 2.5 });
      }
    }
  }

  // 听歌守护：电脑在出声却没在听歌动作（状态被拖拽/提醒/打字/预览切走后没恢复）
  // → 重新戴上耳机；出声停止超过阈值再摘掉
  if (S.cfg.pet.music && !S.hidden && !S.dragging && !S.remind && !S.phys && !S.show
    && !S.hoverPreview && musicAct && engine.hasAction(musicAct)) {
    const loud = t - S.musicLoudLast < MUSIC_STOP;
    if (loud) {
      if (!S.musicOn) {
        if (S.musicLoudT0 && t - S.musicLoudT0 >= MUSIC_START) {
          S.musicOn = true;
          S.noteAt = 0;
          if (!throwGuardActive(t)) engine.setAction(musicAct, t, { dwell: 1e9 });
        }
      } else if (engine.act !== musicAct && !engine.blend && !throwGuardActive(t)
        && !S.typingActive && !S.shyActive && t >= S.typingUntil) {
        engine.setAction(musicAct, t, { dwell: 1e9 });
        S.noteAt = 0;
      }
    } else if (S.musicOn) {
      stopMusic(t);
    }
  }

  // 吸附边缘偷看：固定待机动作、眨眼更频繁、朝光标歪头
  updatePeek(t);

  // 失位兜底：不管哪条路径（拖拽、抛飞、跨屏、拔掉第二块屏、改分辨率）把人弄到
  // 看不见的地方，1 秒内自动拉回默认座位 —— 「拖出去就找不回来」不可能再发生
  if (t - (S.reachAt || 0) > 1.0) {
    S.reachAt = t;
    if (S.ready && !S.dragging && !S.peek && !S.phys && !S.slide && !S.show
      && !S.remind && !S.hidden && !petReachable(S.x, S.y, layoutNow(), 0.32)) {
      recallPet('off-screen');
    }
  }

  // 多只大壮互相碰撞
  updateCollide(t);

  // 听歌音符（真实播放或动作轮播/预览进入 music 时都飘音符；悬停预览期间同样放行）
  const noteBlocked = engine.blend || S.dragging || S.phys || S.remind || S.show;
  if (musicAct && engine.act === musicAct && !noteBlocked) {
    if (t >= S.noteAt) {
      engine.addNote(t);
      S.noteAt = t + NOTE_GAP[0] + Math.random() * (NOTE_GAP[1] - NOTE_GAP[0]);
    }
  }

  // 圆环菜单打开期间独立轮询光标与左键状态（桌面；安卓由触摸事件驱动）
  if (S.ring && !S.ringResolving && bridge.isDesktop() && t - (S.ringPollAt || 0) > 0.05) {
    S.ringPollAt = t;
    bridge.cursorPos().then(cur => {
      if (!S.ring || S.ringResolving) return null;
      if (cur) updateRingCursor(cur[0], cur[1]);
      return bridge.lbuttonDown().then(down => {
        if (S.ring && !S.ringResolving && !down) {
          cancelHold();
          finishRingDrag(S.dragGrab);
        }
      });
    }).catch(() => {});
  }

  updateRemind(t);
  updateThrowMirror(t);
  if (!IS_MAIN && t - (S.instReportAt || 0) > 5) {
    S.instReportAt = t;
    reportInstState();
  }
  if (S.holdStartAt) {
    const el = t - S.holdStartAt;
    const p = Math.min(1, el / HOLD_DUR);
    if (S.holdRing) {
      const fg = S.holdRing.querySelector('.fg');
      if (fg) fg.style.strokeDashoffset = String(HOLD_RING_LEN * (1 - p));
    }
    // 按住 0.35 秒且没怎么移动 → 展开圆环快捷菜单（3 秒长按开面板保持不变）
    if (!S.ring && !S._ringTried && el >= RING_DELAY && !(S.dragGrab && S.dragGrab.moved)
      && IS_MAIN && bridge.isDesktop() && S.cfg.pet.ring_menu) {
      S._ringTried = true;
      bridge.cursorPos().then(cur => {
        if (cur && S.holdStartAt && !S.ring && S.dragging) openRing(cur[0], cur[1]);
      }).catch(() => {});
    }
    if (p >= 1) {
      const grab = S.dragGrab;
      cancelHold();
      if (S.ring) closeRing();
      if (grab && !grab.moved && Number.isFinite(grab.startX) && Number.isFinite(grab.startY)) {
        moveWindow(grab.startX, grab.startY);
      }
      abortDrag();
      bridge.openPanel('home');
    }
  }
  if (S.musicOn && t - S.audioAt > AUDIO_LOST) stopMusic(t);

  const highRate = !!(S.dragging || S.slide || S.phys || engine.blend);
  let rendered = false;
  // 拖拽/物理期间封顶 60fps：高刷屏逐 rAF 全画布合成会与窗口布局
  // 更新抢主线程（拖拽卡动画）；60fps 对单摆动画足够顺滑
  const renderDue = highRate
    ? (t - S.lastRenderAt >= 1 / 60)
    : (t - S.lastRenderAt >= 1 / 30 && engine.needsRender(t));
  if (!S.hidden && ((S.maskForce && bridge.isDesktop()) || renderDue)) {
    S.lastRenderAt = t;
    engine.render(t);
    rendered = true;
  }

  // 陪伴统计与跨天清零（每 30 秒检查一次 Date 字符串即可，不必每帧格式化日期）
  const curWall = wall();
  if (curWall - (S._dailyCheckAt || 0) >= 30) {
    S._dailyCheckAt = curWall;
    rollDailyStatsIfNeeded();
  }
  const dw = curWall - lastWall;
  lastWall = curWall;
  if (dw > 0 && dw < 3 && !S.hidden) {
    S.cfg.stat.secs = (S.cfg.stat.secs || 0) + dw;
    S.cfg.stat.total = (S.cfg.stat.total || 0) + dw;
  }
  if (curWall - S.statSaveAt > 20) { S.statSaveAt = curWall; S.dirty = true; }

  // 命中掩膜（透明区域穿透；相同静态帧掩膜key复用缓存避免反复 getImageData 回读 GPU）
  const curMaskKey = engine._stageMaskKey || '';
  const frameMaskChanged = !curMaskKey || curMaskKey !== S.lastMaskKey;
  const dynamicMask = !!(S.phys || engine.blend || S.peek || Math.abs(engine._lastRenderSway || 0) > 0.2);
  const maskDue = S.maskForce
    || engine.act !== S.lastMaskAct
    || engine.scale !== S.lastMaskScale
    || (frameMaskChanged && (!curMaskKey ? (dynamicMask && t - S.maskAt > 0.2) : true));
  // 命中掩膜：桌面用于原生逐像素点击穿透；安卓用于原生 TouchableRegion（窗口尺寸不变）
  const maskPlatform = bridge.isDesktop() || bridge.isAndroid();
  const maskSkipAndroid = bridge.isAndroid() && (S.dragging || S.phys || engine.blend || t - (S.maskAt || 0) < 0.12);
  if (maskPlatform && !S.hidden && maskDue && rendered && !maskSkipAndroid) {
    S.maskForce = false;
    S.maskAt = t;
    S.lastMaskAct = engine.act;
    S.lastMaskScale = engine.scale;
    S.lastMaskKey = curMaskKey;
    const m = engine.hitMask(144, 216);
    if (maskChanged(m.data)) {
      S.lastMask = new Uint8Array(m.data);
      bridge.setHitMask(m.w, m.h, m.data);
    }
  }

  // 安卓：静态裁切窗口到人物并集范围（只在换缩放/换皮肤时变化，换动作不再弹跳）
  if (bridge.isAndroid() && S.ready && !S.ring && !S.ringOpening && t - (S.cropAt || 0) > 0.15) {
    S.cropAt = t;
    applyCrop(computeAndroidCrop());
  }

  if (S.pendingRelayout && !S.dragging && !S.phys && !S.slide) {
    S.pendingRelayout = false;
    relayoutViewport();
  }
  if (S.pendingLoopRestore) ensureLoopAction();

  // 配置落盘（拖拽中不落盘，避免 commit fsync 周期顿挫）
  if (S.dirty && !S.dragging && t - S.saveAt > 1.2) {
    S.saveAt = t;
    persist(); // 成功后才清 dirty，失败自动重试（见 persist））
  }
}

let persistChain = Promise.resolve();
function persist() {
  // 串行化：并发 persist 的旧快照不得后完成覆盖新配置
  persistChain = persistChain.then(() => persistOnce()).catch(() => {});
  return persistChain;
}
async function persistOnce() {
  // 额外的大壮不写配置：它们的皮肤 / 动作 / 大小每次启动随机，
  // 写盘只会和主窗口互相覆盖
  if (!IS_MAIN) return;
  // 贴边偷看只是临时演出：落盘必须写「偷看前的位置」，
  // 否则下次启动直接继承半个身子在屏幕外的坐标（用户看到的就是「拉不回来」）
  const home = (S.peek && S.peekHome) ? S.peekHome : null;
  S.cfg.pet.x = home ? home.x : S.x;
  S.cfg.pet.y = home ? home.y : S.y;
  const savedAct = (S.dragging || S.phys || S.remind || !isLoopAction(engine.act))
    ? pickUserLoopAction(S.dragPrev) : engine.act;
  S.cfg.pet.action = savedAct;
  setActiveCharState(S.cfg, S.charSpec, { action: savedAct });
  // 清理超出当前 instances 数量的旧 inst 条目（M5）
  if (S.cfg.inst) {
    const maxInst = 1 + Math.min(5, Math.max(0, Math.round(Number(S.cfg.pet.instances) || 0)));
    for (const k of Object.keys(S.cfg.inst)) {
      const n = Number(k);
      if (!Number.isInteger(n) || n < 2 || n > maxInst) delete S.cfg.inst[k];
    }
  }
  S.cfg.stat.date = S.cfg.stat.date || todayStr();
  const snapshot = serializeConfig(S.cfg);
  try {
    await bridge.saveConfig(snapshot);
    if (serializeConfig(S.cfg) === snapshot) S.dirty = false;
  } catch (e) {
    log('SAVE FAIL ' + e);
    S.dirty = true; // 失败保持 dirty，tick 退避后重试
    S.saveAt = now();
  }
}

boot().catch(showFatal);
