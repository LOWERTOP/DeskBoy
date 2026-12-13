// 桌宠主逻辑：动作循环、拖拽抛飞、窗口吸附跟随、提醒、听歌、音量、剪贴板
import { bridge } from './bridge.js';
import { Engine } from './engine.js';
import {
  loadConfig, serializeConfig, NO_LOOP, ACTIONS, actionLabel, todayStr, fmtDuration
} from './config.js';

const canvas = document.getElementById('pet');
const engine = new Engine(canvas);

const THROW_MIN = 620, THROW_MAX = 3200, GRAVITY = 2600;
const BOUNCE_K = 0.42, THROW_FRICTION = 0.72, TUMBLE_HOLD = 0.75;
const KEY_COOLDOWN = 0.035, TYPING_HOLD = 1.2;
const HOVER_DELAY = 2.0, HOVER_KEEP = 2.6, SHY_HOLD = 3.0;
const REMIND_SHOW = 6.0;
const SOCK_STEPS = [['sock1', 0.46], ['sock2', 0.46], ['sock3', 0.42],
  ['sock4', 0.52], ['sock5', 0.62]];
const MUSIC_START = 0.8, MUSIC_STOP = 1.5, NOTE_GAP = [0.34, 0.62];
const AUDIO_LOST = 2.5;
const SLIDE_DUR = 0.34;

const S = {
  cfg: null, ready: false,
  x: 0, y: 0, slide: null, dragging: false, dragPrev: 'glance',
  dragSamples: [], phys: null, drop: null,
  hoverInside: false, hoverT0: 0, shyUntil: 0, typingUntil: 0,
  musicOn: false, musicLoudT0: 0, musicLoudLast: 0, noteAt: 0, audioAt: 0,
  remind: null, lastKey: 0, hidden: false, autoHidden: false,
  clipText: '', clipAt: 0, followPausedUntil: 0,
  seat: null, statSaveAt: 0, maskAt: 0, saveAt: 0, dirty: false,
  panelOpen: false, volAt: 0, lastVolume: null,
  fullscreen: false,
  // 长按倒计时状态
  holdStartAt: 0, holdX: 0, holdY: 0, holdRing: null
};

const wall = () => Date.now() / 1000;
const now = () => performance.now() / 1000;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

function log(msg) {
  try {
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

async function boot() {
  log('boot: start');
  const info = await bridge.init();
  log('boot: env ' + JSON.stringify(info && { version: info.version, platform: info.platform }));
  let text = info && info.config !== undefined ? info.config : await bridge.loadConfig();
  S.cfg = loadConfig(text, availableKeys());
  if (bridge.isAndroid()) {
    // 安卓悬浮窗不能做像素级穿透：去掉头顶留白，窗口紧贴人物，
    // 否则人物头部以上的透明区域会挡住下面应用的点击
    engine.headroomFlat = true;
    // 安卓端限制最大缩放：小屏上放大过头会顶出屏幕，压住别的应用
    const sw = (window.screen && window.screen.width) || 360;
    const sh = (window.screen && window.screen.height) || 640;
    engine.maxScale = Math.max(0.15,
      Math.min((sw * 0.92) / engine.CW, (sh * 0.86) / engine.CH));
    if (S.cfg.pet.scale > engine.maxScale) S.cfg.pet.scale = engine.maxScale;
  }
  await applyConfig(S.cfg, true);
  log('boot: config applied, scale=' + engine.scale);
  let lay = null;
  try { lay = await bridge.getLayout(); } catch (e) { lay = null; }
  if (lay && lay.work) S.cfg._work = lay.work;
  const restored = S.cfg.pet.x >= 0 && S.cfg.pet.y >= 0 && S.cfg.pet.remember;
  const layout = engine.layout();
  if (restored) {
    S.x = S.cfg.pet.x;
    S.y = S.cfg.pet.y;
  } else {
    const work = (lay && lay.work) || { x: 0, y: 0, w: 1920, h: 1080 };
    S.x = Math.round(work.x + work.w - layout.W - 40);
    S.y = Math.round(work.y + work.h - layout.H);
  }
  await bridge.setWindowRect(S.x, S.y, layout.W, layout.H);
  log('boot: rect ' + S.x + ',' + S.y + ',' + layout.W + ',' + layout.H);
  if (S.cfg.pet.action && engine.sprites.has(S.cfg.pet.action)) {
    engine.act = S.cfg.pet.action;
    engine.prevAct = engine.act;
  }
  await bridge.showPet(true);
  log('boot: shown');
  S.holdRing = document.getElementById('hold-ring');
  bindEvents();
  watchViewport();
  await bridge.registerHotkey(S.cfg.pet.hide_key).catch(() => false);
  if (bridge.isAndroid()) {
    try {
      const mod = await import('./panel.js');
      const panelRoot = document.getElementById('panel-root');
      panelRoot.hidden = false;
      await mod.initPanel(panelRoot, { embedded: true });
      panelRoot.hidden = true;
    } catch (e) { console.error(e); }
  }
  S.ready = true;
  if (!S.cfg.stat.date) S.cfg.stat.date = todayStr();
  setInterval(async () => {
    try {
      const l = await bridge.getLayout();
      if (l && l.work) S.cfg._work = l.work;
    } catch (e) { /* ignore */ }
  }, 1200);
  requestAnimationFrame(tick);
}

function availableKeys() {
  return ACTIONS.map(a => a[0]).filter(k => !NO_LOOP.includes(k));
}

async function applyConfig(cfg, initial) {
  const pet = cfg.pet;
  const firstLoad = !S.cfg || initial;
  S.cfg = cfg;
  engine.setLoop(pet.loop, pet.action_order, pet.seq);
  engine.setHip(pet.hip);
  if (firstLoad || Math.abs(engine.scale - pet.scale) > 1e-4) {
    const oldAnchor = engine.layout().anchorY;
    const oldY = S.y;
    engine.setScale(pet.scale);
    if (!firstLoad) {
      const lay = engine.layout();
      S.y = Math.round(oldY + oldAnchor - lay.anchorY);
      bridge.setWindowRect(S.x, S.y, lay.W, lay.H);
    }
  }
  engine.setLoop(pet.loop, pet.action_order, pet.seq);
  if (!engine.sprites.size || engine.skin !== pet.skin ||
    engine.sockBlack !== !!pet.sock_black) {
    const prev = engine.act;
    const oldAnchor = engine.layout().anchorY;
    const oldY = S.y;
    try {
      const applied = await engine.reload(pet.skin, !!pet.sock_black);
      // 换肤只重建素材与派生数据：动作、节奏、气泡、音符全部保留，
      // 与原版一致——淡化结束时若已到点，下一帧立刻切动作，而不是重新等一轮
      if (applied !== false) {
        if (engine.sprites.has(prev)) {
          engine.act = prev;
          engine.prevAct = prev;
        } else {
          // 只有当前动作在新皮肤里缺失时才回退，并给它一个完整的停留时间
          engine.act = 'glance';
          engine.prevAct = 'glance';
          engine.dwellUntil = now() + 2.5;
        }
        const lay = engine.layout();
        S.y = Math.round(oldY + oldAnchor - lay.anchorY);
        bridge.setWindowRect(S.x, S.y, lay.W, lay.H);
        S.H = lay.H;
      }
    } catch (err) {
      showFatal(err);
    }
  }
  // 面板开着时改了大大小/皮肤，右下角预览要跟着刷新
  if (bridge.isAndroid() && S.panelOpen) dockPetForPanel(true);
  // 刚打开「全屏置顶」而桌宠此前被全屏逻辑自动藏起来了：立刻恢复
  if (S.fullscreen && pet.pin_topmost && S.autoHidden) {
    S.autoHidden = false;
    setHidden(false);
  }
}

function showFatal(err) {
  console.error(err);
  log('FATAL ' + (err && (err.stack || err.message || err)));
  bridge.showPet(true).catch(() => {});
  const div = document.createElement('div');
  div.className = 'fatal';
  div.textContent = '启动失败：' + (err && err.message ? err.message : err);
  document.body.appendChild(div);
}

function bindEvents() {
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerUp);
  // 安卓悬浮窗移动/尺寸变化时 WebView 可能直接把触摸序列掐断，
  // pointerup/cancel 都收不到 —— 拖拽状态会永远停在“拖拽中”，
  // 表现就是松开手后人物不动、腿也不摆。这里兜底复位。
  canvas.addEventListener('lostpointercapture', abortDrag);
  window.addEventListener('blur', abortDrag);
  document.addEventListener('visibilitychange', () => { if (document.hidden) abortDrag(); });
  canvas.addEventListener('contextmenu', e => {
    e.preventDefault();
    if (!S.cfg || !S.cfg.pet.right_click) return;
    bridge.openPanel('home');
  });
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

  bridge.on('seat', onSeat);
  bridge.on('hover', onHover);
  bridge.on('key', onKey);
  bridge.on('volume', onVolume);
  bridge.on('audio', onAudio);
  bridge.on('clip', onClip);
  bridge.on('fullscreen', p => {
    S.fullscreen = !!p.on;
    // 开了「全屏置顶」就说明用户希望全屏（含网页 F11 全屏）时也看得见桌宠，
    // 此时不再自动隐藏
    const pinTop = !!(S.cfg && S.cfg.pet && S.cfg.pet.pin_topmost);
    if (S.fullscreen && !pinTop && !S.hidden && !S.panelOpen && !S.dragging) {
      S.autoHidden = true;
      setHidden(true);
    } else if (!S.fullscreen && S.autoHidden) {
      S.autoHidden = false;
      setHidden(false);
    } else if (S.fullscreen && pinTop && S.autoHidden) {
      // 全屏过程中把开关打开了，或被之前版本藏起来了：恢复显示
      S.autoHidden = false;
      setHidden(false);
    }
  });
  bridge.on('panel-open', p => {
    S.panelOpen = true;
    S.followPausedUntil = 1e18;
    // 安卓面板是全屏窗口，把桌宠画布浮到面板右下角，
    // 这样换装、调大小时能实时看到人物变化
    if (bridge.isAndroid()) dockPetForPanel(true);
  });
  bridge.on('panel-close', () => {
    S.panelOpen = false;
    S.followPausedUntil = 0;
    if (bridge.isAndroid()) dockPetForPanel(false);
    // 面板期间（安卓是整屏窗口）尺寸被面板占用，关闭后要把桌宠窗口尺寸还回来
    const lay = layoutNow();
    bridge.setWindowRect(S.x, S.y, lay.W, lay.H);
  });
  bridge.on('panel-cmd', onPanelCmd);
  bridge.on('hotkey', () => setHidden(!S.hidden));
  bridge.on('tray-open-panel', () => {
    bridge.openPanel('home');
  });
}

function setHidden(hidden) {
  S.hidden = hidden;
  bridge.showPet(!hidden);
}

// 面板打开时把桌宠缩放到面板右下角，保证换装/调大小能实时看到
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

// ---------- 屏幕旋转 / 视口变化 ----------
// 安卓竖屏切横屏后，工作区尺寸变了但人物坐标还是旧的，
// 窗口就会被推到屏幕外（表现：卡在角落或直接看不见）。
// 这里在视口变化时重新取布局，把坐标夹回可视区域并重新下发窗口矩形。
let viewW = 0, viewH = 0;
async function relayoutViewport() {
  let lay = null;
  try { lay = await bridge.getLayout(); } catch (e) { lay = null; }
  if (lay && lay.work) S.cfg._work = lay.work;
  const l = layoutNow();
  const work = (S.cfg && S.cfg._work) ||
    { x: 0, y: 0, w: window.innerWidth, h: window.innerHeight };
  const sin = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  S.x = Math.round(sin(S.x, work.x, Math.max(work.x, work.x + work.w - l.W)));
  S.y = Math.round(sin(S.y, work.y, Math.max(work.y, work.y + work.h - l.H)));
  // 旧的抛飞/坐边状态基于旋转前的边界，清掉避免算出屏幕外位置
  S.phys = null;
  S.slide = null;
  S.seat = null;
  S.dragging = false;
  await bridge.setWindowRect(S.x, S.y, l.W, l.H);
  persist();
  log('viewport: ' + window.innerWidth + 'x' + window.innerHeight +
      ' -> rect ' + S.x + ',' + S.y + ',' + l.W + ',' + l.H);
}
function watchViewport() {
  viewW = window.innerWidth;
  viewH = window.innerHeight;
  const onChange = () => {
    if (window.innerWidth === viewW && window.innerHeight === viewH) return;
    viewW = window.innerWidth;
    viewH = window.innerHeight;
    relayoutViewport();
  };
  window.addEventListener('resize', onChange);
  // 部分安卓 WebView 旋转后 resize 触发较晚，补一次延迟重算
  window.addEventListener('orientationchange', () => setTimeout(onChange, 280));
  // 悬浮窗尺寸固定为人物大小，旋转时 WebView 的 innerWidth 根本不变，
  // resize 事件不会来。由原生 onConfigurationChanged 主动调用这个入口。
  window.__petViewportChanged = () => {
    viewW = window.innerWidth;
    viewH = window.innerHeight;
    relayoutViewport();
  };
  // 兜底：每秒比对一次物理屏幕尺寸（悬浮窗场景只靠 screen 能感知旋转）
  let sw = (window.screen && window.screen.width) || 0;
  let sh = (window.screen && window.screen.height) || 0;
  setInterval(() => {
    const w = (window.screen && window.screen.width) || 0;
    const h = (window.screen && window.screen.height) || 0;
    if (w !== sw || h !== sh) {
      sw = w; sh = h;
      relayoutViewport();
    }
  }, 1000);
}

async function moveWindow(x, y) {
  const lay = layoutNow();
  x = Math.round(x); y = Math.round(y);
  if (x === S.x && y === S.y) return;
  S.x = x; S.y = y;
  await bridge.setWindowRect(x, y, lay.W, lay.H);
}

function glideTo(tx, ty) {
  tx = Math.round(tx); ty = Math.round(ty);
  if (Math.abs(tx - S.x) < 2 && Math.abs(ty - S.y) < 2) {
    S.slide = null;
    moveWindow(tx, ty);
    return;
  }
  S.slide = { x0: S.x, y0: S.y, x1: tx, y1: ty, t0: now(), dur: SLIDE_DUR };
}

function onSeat(rect) {
  S.seat = rect;
  // 原生随吸附点一起返回了“桌宠所在显示器”的工作区，先同步过来，
  // 否则多显示器下还会按旧屏幕边界计算，人物会被拉到主屏角落
  if (rect && rect.work) S.cfg._work = rect.work;
  if (!S.ready || !rect || S.dragging || S.phys || S.remind || S.panelOpen) return;
  if (!S.cfg.pet.follow || S.cfg.pet.pin) return;
  if (now() < S.followPausedUntil) return;
  const lay = layoutNow();
  const work = S.cfg._work || { x: 0, y: 0, w: 1920, h: 1080 };
  const bottom = Math.round(work.y + work.h - lay.H);
  const y0 = Math.round(rect.y - lay.anchorY);
  // 目标窗口顶边太高（典型是最大化窗口）：坐上去会把身子整个挡在屏幕外，
  // 只剩一条窄边可点，表现就是“拖不动”。按原版逻辑改为坐到底部（任务栏）。
  if (y0 < Math.round(work.y)) {
    const x = clamp(S.x, work.x, Math.max(work.x, work.x + work.w - lay.W));
    glideTo(Math.round(x), bottom);
    return;
  }
  const xmin = rect.x + 8, xmax = rect.x + rect.w - lay.W - 8;
  const x = xmax < xmin ? rect.x + Math.round((rect.w - lay.W) / 2)
    : clamp(S.x, xmin, xmax);
  glideTo(x, Math.min(y0, bottom));
}

function onHover(p) {
  const inside = !!p.inside;
  if (inside === S.hoverInside) return;
  S.hoverInside = inside;
  if (!inside) {
    S.hoverT0 = 0;
    if (engine.act === 'shy') S.shyUntil = now() + SHY_HOLD - HOVER_DELAY;
    return;
  }
  S.hoverT0 = now();
}

// ---------- 拖拽 / 抛飞 ----------
function onPointerDown(e) {
  if (e.button === 2) {
    e.preventDefault();
    if (S.cfg && S.cfg.pet.right_click) bridge.openPanel('home');
    return;
  }
  if (e.button !== 0) return;
  log('down ' + e.screenX + ',' + e.screenY + ' clip=' + (S.clipText ? 1 : 0));
  if (S.remind) { endRemind(true); return; }
  if (S.clipText) {
    openReminderWithClip();
    return;
  }
  // 启动长按倒计时圆环（3秒封闭触发设置），同时进入拖拽采样；
  // 移动超过 10px 视为拖拽意图，自动取消 hold；
  // hold 到 3 秒则取消拖拽，触发设置
  startHold(e.clientX, e.clientY);
  S.cfg.stat.touch = (S.cfg.stat.touch || 0) + 1;
  S.dirty = true;
  S.phys = null;
  S.drop = null;
  S.slide = null;
  S.dragging = true;
  S.dragSamples = [{ t: now(), x: e.screenX, y: e.screenY }];
  S.lastPtrAt = now();
  S.dragPrev = NO_LOOP.includes(engine.act) ? 'glance' : engine.act;
  engine.dragging = true;
  engine.dragShake = 0;
  bridge.setDragging(true);
  if (engine.sprites.has('struggle')) engine.setAction('struggle', now(), { dwell: 1e9 });
  try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* 安卓偶发失败，忽略 */ }
}

function onPointerMove(e) {
  // 长按 vs 拖拽：移动超过 10px 视为拖拽意图，放弃长按
  if (S.holdStartAt) {
    const dx = e.clientX - S.holdX;
    const dy = e.clientY - S.holdY;
    if (Math.hypot(dx, dy) > 10) cancelHold();
  }
  if (!S.dragging) return;
  e.preventDefault();
  const t = now();
  S.lastPtrAt = t;
  const last = S.dragSamples[S.dragSamples.length - 1];
  const dx = last ? e.screenX - last.x : 0;
  const dy = last ? e.screenY - last.y : 0;
  if (dx || dy) {
    // 指针速度 → 拖拽晃动强度：甩得越快，人物挣扎摆动越剧烈（并触发头晕星星）
    const dtp = last ? Math.max(0.008, t - last.t) : 0.016;
    const speed = Math.hypot(dx, dy) / dtp;
    engine.dragShake = Math.min(1, Math.max(engine.dragShake * 0.72, speed / 2400));
    // 拖动时不限方向，但要保证至少有 1/4 身位留在屏幕内，
    // 否则拖出屏幕就再也抓不回来了（最大化窗口下尤其容易发生）
    const lay = layoutNow();
    const work = (S.cfg && S.cfg._work) || { x: 0, y: 0, w: 1920, h: 1080 };
    const x = clamp(S.x + dx, work.x - lay.W * 0.75, work.x + work.w - lay.W * 0.25);
    const y = clamp(S.y + dy, work.y - lay.H * 0.75, work.y + work.h - lay.H * 0.25);
    moveWindow(x, y);
  }
  S.dragSamples.push({ t, x: e.screenX, y: e.screenY });
  S.dragSamples = S.dragSamples.filter(s => t - s.t < 0.25);
}

function onPointerUp(e) {
  cancelHold();
  if (!S.dragging) return;
  S.dragging = false;
  engine.dragging = false;
  bridge.setDragging(false);
  const [vx, vy] = dragVelocity();
  const speed = Math.hypot(vx, vy);
  log('up v=' + Math.round(vx) + ',' + Math.round(vy) + ' speed=' + Math.round(speed));
  if (engine.sprites.has('fall') && speed > THROW_MIN) {
    startThrow(vx, vy);
  } else {
    engine.setAction(S.dragPrev, now(), { dwell: 2.5 });
    S.followPausedUntil = now() + 1.2;
    S.cfg.pet.x = S.x; S.cfg.pet.y = S.y; S.dirty = true;
    if (S.cfg.pet.follow && !S.cfg.pet.pin) bridge.requestSeat();
  }
}

// 拖拽事件流被系统打断时的兜底收尾：不复位就会一直卡在“拖拽中”，
// 人物不动、腿不摆、动作也不切换
function abortDrag() {
  cancelHold();
  if (!S.dragging) return;
  S.dragging = false;
  engine.dragging = false;
  bridge.setDragging(false);
  S.dragSamples = [];
  if (S.dragPrev && engine.sprites.has(S.dragPrev)) {
    engine.setAction(S.dragPrev, now(), { dwell: 2.5 });
  }
  S.followPausedUntil = now() + 1.2;
  S.cfg.pet.x = S.x; S.cfg.pet.y = S.y; S.dirty = true;
  if (S.cfg.pet.follow && !S.cfg.pet.pin) bridge.requestSeat();
  log('drag aborted');
}

// ---------- 长按倒计时圆环（3秒封闭触发设置） ----------
const HOLD_DUR = 3.0, HOLD_RING_LEN = 138.23;

function startHold(x, y) {
  S.holdStartAt = now();
  S.holdX = x; S.holdY = y;
  if (S.holdRing) {
    S.holdRing.hidden = false;
    // 圆环中心对准手指/鼠标位置
    S.holdRing.style.left = (x - 28) + 'px';
    S.holdRing.style.top = (y - 28) + 'px';
    const fg = S.holdRing.querySelector('.fg');
    if (fg) fg.style.strokeDashoffset = HOLD_RING_LEN;
  }
}
function cancelHold() {
  S.holdStartAt = 0;
  if (S.holdRing) S.holdRing.hidden = true;
}

function dragVelocity() {
  const tr = S.dragSamples;
  if (tr.length < 2) return [0, 0];
  let a = tr[0], b = tr[tr.length - 1];
  let dt = b.t - a.t;
  if (dt < 0.016 && tr.length >= 3) {
    a = tr[tr.length - 3];
    dt = b.t - a.t;
  }
  if (dt < 0.016) return [0, 0];
  return [(b.x - a.x) / dt, (b.y - a.y) / dt];
}

function startThrow(vx, vy) {
  const t = now();
  const lay = layoutNow();
  S.phys = {
    phase: 'fly', x: S.x, y: S.y,
    vx: clamp(vx, -THROW_MAX, THROW_MAX),
    vy: clamp(vy, -THROW_MAX, THROW_MAX),
    last: t, t0: t, touch: t
  };
  engine.phys = true;
  engine.setAction('fall', t, { dwell: 1e9 });
}

function updatePhysics(t, work) {
  const p = S.phys;
  if (!p) return;
  let dt = t - p.last;
  p.last = t;
  dt = Math.min(Math.max(dt, 0), 0.05);
  if (dt <= 0) return;
  const lay = layoutNow();
  p.vy += GRAVITY * dt;
  p.x += p.vx * dt;
  p.y += p.vy * dt;
  if (p.x < work.x) { p.x = work.x; p.vx = Math.abs(p.vx) * 0.5; }
  else if (p.x + lay.W > work.x + work.w) {
    p.x = work.x + work.w - lay.W; p.vx = -Math.abs(p.vx) * 0.5;
  }
  const floor = work.y + work.h - lay.H;
  if (p.y >= floor) {
    p.y = floor;
    if (p.vy > 0) {
      if (p.phase === 'fly') {
        const imp = p.vy;
        p.phase = 'land';
        p.t0 = t;
        p.vy = -Math.min(imp, 700) * 0.55;
        p.vx *= 0.62;
        p.touch = t;
        const [fx, fy] = engine.feetPoint();
        engine.addFx('dust', fx, fy);
        if (engine.sprites.has('tumble')) {
          engine.setAction('tumble', t, { dwell: 1e9 });
        }
      } else {
        p.vy = -p.vy * BOUNCE_K;
        p.vx *= THROW_FRICTION;
        if (p.vy > -170) p.vy = 0;
        else p.touch = t;
      }
    }
  }
  S.x = Math.round(p.x); S.y = Math.round(p.y);
  bridge.setWindowRect(S.x, S.y, lay.W, lay.H);
  engine.squashK = p.phase === 'land'
    ? 1 - 0.10 * Math.exp(-(t - p.touch) * 9) : 1;
  if (p.phase === 'land') {
    if (p.vy === 0) {
      p.vx *= Math.exp(-dt * 6);
      if (Math.abs(p.vx) < 25) p.vx = 0;
    }
    if (t - p.t0 > TUMBLE_HOLD) finishThrow();
  }
}

function finishThrow() {
  S.phys = null;
  engine.phys = false;
  engine.squashK = 1;
  const prev = NO_LOOP.includes(S.dragPrev) ? engine.pickNext() : S.dragPrev;
  engine.setAction(prev, now(), { dwell: 2.5 });
  S.cfg.pet.x = S.x; S.cfg.pet.y = S.y; S.dirty = true;
  S.followPausedUntil = now() + 1.2;
  S.hoverInside = false;
}

// ---------- 键盘 / 音量 / 听歌 / 剪贴板 ----------
function onKey(p) {
  if (!p || !p.ch || S.hidden) return;
  // 用户关掉键盘监听开关时，打字态、流汗、拖拽挣扎这些都不走
  if (S.cfg && S.cfg.pet && S.cfg.pet.key_log === 0) return;
  if (S.panelOpen) return;
  log('key ' + p.ch);
  const t = now();
  if (t - S.lastKey < KEY_COOLDOWN) return;
  S.lastKey = t;
  S.cfg.stat.keys = (S.cfg.stat.keys || 0) + 1;
  S.dirty = true;
  engine.addBubble(p.ch, t);
  // 眨眼交给引擎统一调度：不打断正在眨的眼睛，且两次之间留出真人级别的间隔
  engine.tryBlink(t);
  S.typingUntil = t + TYPING_HOLD;
  if (engine.act !== 'typing' && engine.sprites.has('typing') &&
    !engine.blend && !S.phys && !S.remind && !S.dragging) {
    engine.setAction('typing', t, { dwell: 1e9 });
  }
}

function onVolume(p) {
  if (!p || S.hidden || S.dragging) return;
  const pct = Math.round(p.pct);
  if (S.lastVolume === pct) return;
  S.lastVolume = pct;
  const t = now();
  if (t - S.volAt < 0.35) return;
  S.volAt = t;
  engine.setOSD('vol', `音量 ${pct}%`, pct, 1.4);
}

function onAudio(p) {
  const t = now();
  S.audioAt = t;
  if (!S.cfg || !S.cfg.pet.music || S.hidden || S.dragging || S.remind) return;
  const peak = p && p.peak ? p.peak : 0;
  if (peak > (S.cfg.pet.music_peak || 0.003)) {
    if (!S.musicLoudT0) S.musicLoudT0 = t;
    S.musicLoudLast = t;
    if (!S.musicOn && t - S.musicLoudT0 >= MUSIC_START && engine.sprites.has('music')) {
      S.musicOn = true;
      engine.setAction('music', t, { dwell: 1e9 });
      S.noteAt = 0;
    }
  } else if (S.musicOn && t - S.musicLoudLast >= MUSIC_STOP) {
    stopMusic(t);
  }
  if (!S.musicOn && peak <= (S.cfg.pet.music_peak || 0.003)) S.musicLoudT0 = 0;
}

// 收起耳机：声音停了、或者监听线程断流时都走这里，避免一直挂着听歌动作
function stopMusic(t) {
  S.musicOn = false;
  S.musicLoudT0 = 0;
  if (engine.act === 'music') {
    engine.setAction(engine.pickNext(), t, { dwell: 3 });
  }
}

function onClip(p) {
  if (!S.cfg || !S.cfg.pet.clip || S.hidden) return;
  if (!p || !p.text) return;
  S.clipText = String(p.text).slice(0, 2000);
  S.clipAt = now();
  engine.setOSD('clip', '已复制，点我加提醒', 0, 2.0);
}

function openReminderWithClip() {
  const text = S.clipText;
  S.clipText = '';
  engine.clearOSD?.();
  bridge.emit('panel-cmd', { cmd: 'prefill-remind', text });
  bridge.openPanel('remind');
}

// ---------- 提醒 ----------
function startRemind(r) {
  if (S.remind) return;
  S.remind = { id: r.id, text: r.text, daily: r.daily, phase: 'board', t0: now(), step: -1, stepT: 0 };
  engine.remind = true;
  engine.setBoard(r.text, REMIND_SHOW);
  engine.setAction(engine.sprites.has('sign') ? 'sign' : engine.act, now(),
    { dwell: 1e9 });
  markReminderShown(r);
}

function markReminderShown(r) {
  const idx = S.cfg.reminders.findIndex(x => x.id === r.id);
  if (idx < 0) return;
  if (r.daily) {
    let due = S.cfg.reminders[idx].due + 86400;
    const nowWall = wall();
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
  const r = S.remind;
  S.remind = null;
  engine.remind = false;
  engine.clearBoard();
  engine.squashK = 1;
  engine.setAction(engine.pickNext(), now(), { dwell: 2.5 });
  if (cancelled) bridge.sockHide();
}

function launchSock() {
  if (!bridge.isDesktop()) return;
  const lay = layoutNow();
  const x0 = S.x + lay.W * 0.26;
  const y0 = S.y + lay.H * 0.28;
  bridge.cursorPos().then(cur => {
    if (!cur) return;
    bridge.sockStart(x0, y0, cur[0], cur[1], engine.scale,
      S.cfg.pet.skin, !!S.cfg.pet.sock_black);
  }).catch(() => { /* 取不到光标就不飞 */ });
}

function updateRemind(t) {
  const r = S.remind;
  if (!r) {
    for (const item of S.cfg.reminders) {
      if (item.due <= wall()) { startRemind(item); break; }
    }
    return;
  }
  if (r.phase === 'board') {
    if (t - r.t0 >= REMIND_SHOW) {
      r.phase = 'sock';
      r.step = -1;
      r.stepT = t;
    }
    return;
  }
  // 脱袜子：sock1..sock5 一轮扔完继续下一轮，直到用户点掉
  if (r.step < 0) {
    r.step = 0;
    r.stepT = t;
    if (engine.sprites.has(SOCK_STEPS[0][0])) {
      engine.setAction(SOCK_STEPS[0][0], t, { dwell: 1e9 });
    }
    return;
  }
  if (t - r.stepT < SOCK_STEPS[r.step][1]) return;
  if (r.step + 1 >= SOCK_STEPS.length) {
    r.step = -1;
    r.stepT = t;
    return;
  }
  r.step++;
  r.stepT = t;
  const key = SOCK_STEPS[r.step][0];
  if (engine.sprites.has(key)) engine.setAction(key, t, { dwell: 1e9 });
  if (key === 'sock5') launchSock();
}

// ---------- 面板命令 ----------
async function onPanelCmd(p) {
  if (!p) return;
  switch (p.cmd) {
    case 'reload': {
      const text = await bridge.loadConfig();
      applyConfig(loadConfig(text, availableKeys()));
      break;
    }
    case 'preview':
      if (p.action && engine.sprites.has(p.action)) {
        engine.setAction(p.action, now(), { dwell: 4 });
      }
      break;
    case 'scale':
      engine.setScale(S.cfg.pet.scale);
      {
        const lay = engine.layout();
        bridge.setWindowRect(S.x, S.y, lay.W, lay.H);
      }
      break;
    case 'apply': {
      // 面板不直接写文件，统一由桌宠进程落盘，避免并发覆盖提醒与统计
      const patch = p.patch || {};
      if (patch.pet) {
        for (const k of Object.keys(patch.pet)) {
          if (k in S.cfg.pet) S.cfg.pet[k] = patch.pet[k];
        }
      }
      if (Array.isArray(patch.reminders)) S.cfg.reminders = patch.reminders;
      if (patch.nextRemindId) S.cfg.nextRemindId = patch.nextRemindId;
      applyConfig(S.cfg, false);
      if (patch.pet && patch.pet.hide_key) {
        bridge.registerHotkey(patch.pet.hide_key).catch(() => false);
      }
      if (patch.pet && 'autostart' in patch.pet) {
        bridge.setAutostart(!!patch.pet.autostart).catch(() => false);
      }
      await persist();
      bridge.emit('panel-cmd', { cmd: 'applied' });
      break;
    }
    case 'set-hidden':
      setHidden(!!p.hidden);
      break;
    case 'quit':
      await bridge.quit();
      break;
  }
}

function changeScale(dir) {
  const s = clamp(S.cfg.pet.scale * (dir > 0 ? 1 + 0.08 : 1 - 0.08), 0.15, 4);
  const lay0 = engine.layout();
  const anchor = S.y + lay0.anchorY;
  const cx = S.x + lay0.W / 2;
  S.cfg.pet.scale = Math.round(s * 1000) / 1000;
  engine.setScale(S.cfg.pet.scale);
  const lay = engine.layout();
  S.x = Math.round(cx - lay.W / 2);
  S.y = Math.round(anchor - lay.anchorY);
  bridge.setWindowRect(S.x, S.y, lay.W, lay.H);
  S.dirty = true;
}

// ---------- 主循环 ----------
let lastTick = 0;
let lastWall = wall();

function tick() {
  try {
    tickInner();
  } catch (e) {
    if (!S.tickErr) {
      S.tickErr = true;
      log('TICK ERROR ' + (e && (e.stack || e.message || e)));
    }
  }
  requestAnimationFrame(tick);
}

function tickInner() {
  if (!S.ready) return;
  if (!S.frameLogged) {
    S.frameLogged = true;
    log('tick: first frame');
  }
  const t = now();
  const layout = layoutNow();

  // 拖拽事件彻底断流（窗口移动把触摸序列掐掉）时的最后兜底：
  // 8 秒没有收到任何指针事件就认为拖拽已结束
  if (S.dragging && t - (S.lastPtrAt || 0) > 8) abortDrag();

  // 位置滑动
  if (S.slide && !S.dragging) {
    const p = (t - S.slide.t0) / S.slide.dur;
    if (p >= 1) {
      moveWindow(S.slide.x1, S.slide.y1);
      S.slide = null;
      S.cfg.pet.x = S.x; S.cfg.pet.y = S.y; S.dirty = true;
    } else {
      const e = p * p * (3 - 2 * p);
      moveWindow(S.slide.x0 + (S.slide.x1 - S.slide.x0) * e,
        S.slide.y0 + (S.slide.y1 - S.slide.y0) * e);
    }
  }

  const work = (S.cfg && S.cfg._work) || { x: 0, y: 0, w: 1920, h: 1080 };
  if (S.phys) updatePhysics(t, work);

  // 动作自动切换
  const busy = engine.blend || S.dragging || S.phys || S.remind;
  if (!busy && t >= engine.dwellUntil && !S.musicOn) {
    if (engine.act === 'typing' && t < S.typingUntil) engine.dwellUntil = S.typingUntil + 0.1;
    else if (engine.act === 'shy' && t < S.shyUntil) engine.dwellUntil = S.shyUntil + 0.1;
    else engine.setAction(engine.pickNext(), t, {});
  }

  // 悬停害羞
  if (S.hoverInside && S.hoverT0 && t - S.hoverT0 >= HOVER_DELAY &&
    t >= S.typingUntil && !S.remind && !S.dragging) {
    S.shyUntil = t + HOVER_KEEP;
    if (engine.act !== 'shy' && !busy && engine.sprites.has('shy')) {
      engine.setAction('shy', t, { dwell: 1e9 });
    }
    S.hoverT0 = t;
  }

  // 打字姿态维持
  if (engine.act === 'typing' && t >= S.typingUntil && !busy) {
    engine.setAction(engine.pickNext(), t, { dwell: 2.5 });
  }
  if (engine.act === 'shy' && t >= S.shyUntil && !busy && !S.hoverInside) {
    // 听歌时悬停触发害羞，移开后应恢复听歌姿态（原版 _tick_music 里 shy 阻塞解除后回切 music），
    // 而不是挑一个普通动作把耳机摘了
    if (S.musicOn && engine.sprites.has('music')) {
      engine.setAction('music', t, { dwell: 1e9 });
      S.noteAt = 0;
    } else {
      engine.setAction(engine.pickNext(), t, { dwell: 2.5 });
    }
  }

  // 听歌音符
  if (S.musicOn && engine.act === 'music') {
    if (t >= S.noteAt) {
      engine.addNote(t);
      S.noteAt = t + NOTE_GAP[0] + Math.random() * (NOTE_GAP[1] - NOTE_GAP[0]);
    }
  }

  updateRemind(t);
  // 长按倒计时圆环更新（3秒封闭触发设置）
  if (S.holdStartAt) {
    const p = Math.min(1, (t - S.holdStartAt) / HOLD_DUR);
    if (S.holdRing) {
      const fg = S.holdRing.querySelector('.fg');
      if (fg) fg.style.strokeDashoffset = String(HOLD_RING_LEN * (1 - p));
    }
    if (p >= 1) {
      // 长按完成：打开设置，取消拖拽和圆环
      cancelHold();
      abortDrag();
      bridge.openPanel('home');
    }
  }
  // 音频监听看门狗：原生监听线程万一断流（切设备、音频服务重启），
  // 不能一直挂着耳机动作，超时按静音处理并等下一帧事件恢复
  if (S.musicOn && t - S.audioAt > AUDIO_LOST) stopMusic(t);
  engine.render(t);

  // 陪伴统计
  const dw = wall() - lastWall;
  lastWall = wall();
  if (dw > 0 && dw < 3 && !S.hidden) {
    S.cfg.stat.secs = (S.cfg.stat.secs || 0) + dw;
    S.cfg.stat.total = (S.cfg.stat.total || 0) + dw;
  }
  if (wall() - S.statSaveAt > 20) { S.statSaveAt = wall(); S.dirty = true; }

  // 命中掩膜（透明区域穿透）
  if (t - S.maskAt > 0.16) {
    S.maskAt = t;
    const m = engine.hitMask(48, 72);
    bridge.setHitMask(m.w, m.h, m.data);
  }

  // 配置落盘
  if (S.dirty && t - S.saveAt > 1.2) {
    S.saveAt = t;
    S.dirty = false;
    persist();
  }
}

async function persist() {
  S.cfg.pet.x = S.x; S.cfg.pet.y = S.y;
  S.cfg.pet.action = engine.act;
  S.cfg.stat.date = S.cfg.stat.date || todayStr();
  try {
    await bridge.saveConfig(serializeConfig(S.cfg));
  } catch (e) {
    log('SAVE FAIL ' + e);
  }
}

boot().catch(showFatal);
