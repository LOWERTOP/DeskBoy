// 头部互动：戳 / 按压 / 摸头 / 连戳升级（桌面+移动共用指针路径，interact.2）
// 全场景规则：
// - 总开关/分项开关关闭时手势完全回退原有拖拽/圆环/长按行为（零开销：入口直接返回）
// - 提醒举牌/打字/听歌/拖拽抛飞/贴边偷看/圆环/隐藏/全屏自动隐藏/动作预览期间抑制，
//   不打断提醒；设置面板打开时只抑制悬停摸头（戳/按压仍可在悬浮窗上试，方便调台词）
// - 额外大壮（多窗口非主宠）不响应，避免重复触发
// - 台词：用户设定（含清空）> 角色包 interactLines > 全局默认，多句随机抽一句
// - 动作：用户在互动页选的覆盖 > 角色 bindings 槽位 > 默认动作
// - 换角色/换皮肤时怒气清零、台词随角色包切换；哭状态中再戳不叠加、摸头可安抚
import { bridge } from '../bridge.js';
import { engine, S, now, RING_DELAY } from './state.js';
import { ringHoldPending, dragThresholdCss } from '../shared/ring_hold.js';
import { moveWindow } from './seat.js';
import { interactCfg, baseInteractFlags, bumpStat, sayInteract } from './react_common.js';
export { interactCfg };
import {
  INTERACT, createAngerState, angerPoke, angerRelieve,
  trackStats, classifyGesture, hoverStrokePet, interactAllowed, planInteractReturn, interactReturnStep,
  DEFAULT_INTERACT_LINES, normalizeLineList,
} from '../shared/interact_logic.js';

const anger = createAngerState();
let lastCharId = '';
const pointOf = e => [
  Number.isFinite(e.screenX) ? e.screenX : e.clientX,
  Number.isFinite(e.screenY) ? e.screenY : e.clientY,
];
let gesture = null;       // 本次按下手势 {t0, head, nx, ny, points, pressed, petting, suppressDrag}
let hoverTrack = null;    // 桌面悬停摸头轨迹 {points, lastAt, lastPetAt}
let lastPetFxAt = 0;
let lastInteractAt = -Infinity;
let guideShownThisRun = false;
export const INTERACT_RESUME_DELAY = 3.0;
// 点身体的轮换状态：先台词、后闭眼；台词按顺序往返，不随机会重复
let bodyTapSpeak = true;
let bodyLineIdx = 0;

function noteInteractActivity(t = now()) {
  lastInteractAt = Math.max(lastInteractAt, t);
}

export function interactGesture() { return gesture; }
export function interactSuppressDrag() { return !!(gesture && gesture.suppressDrag); }
/** 桌面光标轮询释放抑制：位移（CSS px）超过摸头上限即转拖拽。桌面拖拽靠
 *  pollDragCursor 轮询真实光标，pointermove 在光标拖出窗口/捕获丢失时不再
 *  派发，只靠 interactPointerMove 释放会卡死（按住切到按压/摸头动作后拖不动）。 */
export function interactReleaseSuppressDragIfFar(distCss) {
  if (!gesture || !gesture.suppressDrag) return true;
  if (distCss <= INTERACT.petMaxDist) return false;
  gesture.suppressDrag = false;
  return true;
}
export function interactHeadPress() { return !!(gesture && gesture.head); }
/** 按住头部等待触发按压抗议期间：适度放宽桌面拖拽起手阈值，避免轻微手抖 6px 就误切拖拽吞掉按压 */
export function interactHeadPressPending() {
  return !!(gesture && gesture.head && !gesture.pressed && !gesture.petting && allowed('press'));
}
export function interactPressDragThreshold() {
  // 身体按住等圆环期间同样放宽（stash25）：6 CSS px 微抖就误判拖拽
  // 会切拎起动作+扩窗闪缩并吞掉圆环，Surface 150% 下尤甚
  return dragThresholdCss({
    headPressPending: interactHeadPressPending(),
    pressMaxDist: gestCfg().pressMaxDist,
    ringPending: ringHoldPending({
      desktop: bridge.isDesktop(),
      ringMenu: !!(S.cfg && S.cfg.pet && S.cfg.pet.ring_menu),
      holdStartAt: S.holdStartAt, t: now(), ringDelay: RING_DELAY,
    }),
  });
}
/** 互动进行中或停止互动后 3 秒内暂停自动动作切换计时 */
export function isInteractPausingSwitch(t = now()) {
  if (interactHeadPressPending()) return true;
  if (gesture && (gesture.pressed || gesture.petting)) return true;
  if (t < anger.cryUntil) return true;
  return t < lastInteractAt + INTERACT_RESUME_DELAY;
}

function flags(hover = false) {
  return baseInteractFlags({
    ring: !!(S.ring || S.ringOpening),
    panelOpen: !!S.panelOpen,
    hover,
  });
}

function allowed(kind, hover = false) {
  // 打字/听歌进行中不抢动作（与 reactions 的优先级一致）。
  // 安卓的「听歌」来自 AudioManager.isMusicActive（系统里任何音频在播都算），
  // 直接禁用互动会让用户在放歌/看视频时戳完全没反应，移动端不参与该抑制
  if (S.typingActive) return false;
  if (S.musicOn && !bridge.isAndroid()) return false;
  return interactAllowed(interactCfg(), kind, flags(hover));
}

/** 手势容差：移动端拖拽起手阈值放宽到 16px，戳/按压容差同步放宽，
 *  否则 6~14px 的「微抖点击」既进不了戳、又被判成拖拽，表现为点了没反应 */
function gestCfg() {
  return bridge.isAndroid()
    ? { ...INTERACT, pokeMaxDist: 20, pokeMaxDur: 0.55, pressMaxDist: 18 }
    : INTERACT;
}

/** 点身体的容差再放宽：身体面积大、手指按住时更容易滑一点，
 *  沿用头部阈值会把不少「点一下身体」判成拖拽/无效，看起来就是点了没反应 */
function bodyGestCfg() {
  return bridge.isAndroid()
    ? { ...gestCfg(), pokeMaxDist: 30, pokeMaxDur: 0.9 }
    : gestCfg();
}

function syncChar() {
  const id = (S.charSpec && S.charSpec.id) || '';
  if (id !== lastCharId) {
    lastCharId = id;
    anger.count = 0;
    anger.cryUntil = 0;
    anger.lastPokeAt = -Infinity;
  }
}

const say = sayInteract;

function particles(kind, nx, ny, count) {
  if (!interactCfg().particles) return;
  // 自定义特效覆盖默认流泪：为警告/哭配了特效选区（含助手里编辑/关掉默认泪珠）
  // 后，硬编码泪珠粒子不再叠加（fix3）
  if (kind === 'tear' && engine.hasCustomWarnCryFx && engine.hasCustomWarnCryFx()) return;
  engine.addParticles(kind, nx, ny, count);
}

// 互动动作结束后回到互动前动作（保留其剩余停留），而不是 dwell 到期后
// pickNext 随机抽——戳头切到发呆、到期又抽回刚才动作、再戳再切发呆，
// 看起来就是默认待机与刚才动作反复横跳。连续互动只记最初的返回动作。
let returnTo = null; // {act, remain, played, until}
function playSlot(slot, dwell, t = now()) {
  const cfg = interactCfg();
  const override = cfg.actions[slot];
  const act = (override && engine.hasAction(override)) ? override : engine.resolveBinding(slot);
  if (act && engine.hasAction(act)) {
    // 无条件按当前动作规划返回（见 planInteractReturn）：短停留/未入轮换/
    // 自加自定义动作都回原动作，不因 remain<=0 漏记而落默认
    returnTo = planInteractReturn(returnTo, engine.act, act, engine.dwellUntil - t);
    S.shyActive = false;
    S.shyUntil = 0;
    engine.setAction(act, t, { dwell });
    // 提前 0.1s 恢复：主循环自动切换在 updateInteract 之前跑，同帧到期会先随机抽一个
    if (returnTo) returnTo.until = t + Math.max(0.2, dwell - 0.1);
  }
}

/** 首次触发互动时轻量引导一次（seenGuide 落盘后不再提示）。 */
function maybeGuide(nx, ny, t = now()) {
  const cfg = interactCfg();
  if (cfg.seenGuide || guideShownThisRun || !cfg.bubble) return;
  guideShownThisRun = true;
  if (S.cfg && S.cfg.pet) {
    S.cfg.pet.interact = { ...cfg, seenGuide: 1 };
    S.dirty = true;
  }
  engine.sayBubble('戳我、摸我头、连戳试试？设置→互动可改台词', 3.2, nx, ny, t);
}

function doPokeHead(nx, ny, t = now()) {
  syncChar();
  bumpStat('poke');
  const cfg = interactCfg();
  noteInteractActivity(t);
  if (t < anger.cryUntil && cfg.escalate) {
    // 哭状态中再戳：不叠加计数，只续哭一小段；动作 dwell/returnTo 同步
    // 延长，否则哭状态还在、哭动作先被恢复拽走，视觉与状态脱节
    anger.cryUntil = Math.min(anger.cryUntil + 0.8, t + INTERACT.cryHoldDur);
    engine.dwellUntil = Math.max(engine.dwellUntil, anger.cryUntil);
    if (returnTo) returnTo.until = Math.max(returnTo.until, anger.cryUntil - 0.1);
    engine.noteFxEvent('cry', 2.0, t);
    say('cry', 1.6, nx, ny, t);
    particles('tear', nx, ny, 6);
    return;
  }
  if (!cfg.escalate) {
    // 升级关闭期间不计数：旧逻辑阈值 Infinity 但照常累积，
    // 面板开启后首戳 count 已超 cryAt 直接哭
    anger.count = 0; anger.cryUntil = 0; anger.lastPokeAt = -Infinity;
  }
  const angerCfg = cfg.escalate
    ? { ...INTERACT, angerWarnAt: cfg.warnAt, angerCryAt: cfg.cryAt }
    : { ...INTERACT, angerWarnAt: Infinity, angerCryAt: Infinity };
  const level = cfg.escalate ? angerPoke(anger, t, angerCfg) : 0;
  if (level === 2) {
    bumpStat('cry');
    engine.noteFxEvent('cry', INTERACT.cryHoldDur, t);
    playSlot('cry', INTERACT.cryHoldDur, t);
    say('cry', 2.6, nx, ny, t);
    particles('tear', nx, ny, 12);
  } else if (level === 1) {
    engine.noteFxEvent('warn', 2.2, t);
    playSlot('angry', 2.2, t);
    say('angry', 1.8, nx, ny, t);
  } else {
    engine.noteFxEvent('poke', 1.6, t);
    playSlot('poke', 1.6, t);
    say('poke', 1.5, nx, ny, t);
    maybeGuide(nx, ny, t);
  }
}

function doPressHead(nx, ny, t = now()) {
  syncChar();
  bumpStat('press');
  noteInteractActivity(t);
  engine.noteFxEvent('press', 1.8, t);
  playSlot('press', 1.8, t);
  say('press', 1.8, nx, ny, t);
}

function doPetHead(nx, ny, t = now()) {
  syncChar();
  bumpStat('pet');
  angerRelieve(anger);
  noteInteractActivity(t);
  const wasCrying = t < anger.cryUntil;
  if (wasCrying) anger.cryUntil = 0; // 摸头安抚，提前结束哭
  const prevAct = engine.act;
  engine.noteFxEvent('pet', 2.6, t);
  playSlot('pet', 2.6, t);
  // 角色未配置 pet/hover 槽位时 playSlot 不切动作：若刚安抚完哭泣，提前结束哭动作停留并尽快恢复原动作
  if (wasCrying && engine.act === prevAct) {
    engine.dwellUntil = Math.min(engine.dwellUntil, t + 0.2);
    if (returnTo) returnTo.until = Math.min(returnTo.until, t + 0.1);
  }
  say('pet', 1.6, nx, ny, t);
  if (t - lastPetFxAt >= 0.45) {
    lastPetFxAt = t;
    particles('heart', nx, ny, 9);
  }
}

/** 戳身体台词列表（用户设定 > 角色包 > 默认），按顺序轮换用 */
function bodyLines(cfg) {
  const users = cfg && cfg.lines;
  const chars = S.charSpec && S.charSpec.interactLines;
  if (users && Object.prototype.hasOwnProperty.call(users, 'body')) return normalizeLineList(users.body);
  if (chars && Object.prototype.hasOwnProperty.call(chars, 'body')) return normalizeLineList(chars.body);
  return normalizeLineList(DEFAULT_INTERACT_LINES.body);
}

function doPokeBody(nx, ny, t = now()) {
  bumpStat('poke');
  noteInteractActivity(t);
  engine.noteFxEvent('body', 1.5, t);
  // 移动端：一下台词、一下闭眼交替，台词按顺序轮换（不再随机抽，避免「永远同一句」）
  if (!bridge.isAndroid()) {
    say('body', 1.1, nx, ny, t);
    engine.tryBlink(t, 0.4);
    return;
  }
  const cfg = interactCfg();
  const lines = bodyLines(cfg);
  const speak = bodyTapSpeak;
  bodyTapSpeak = !bodyTapSpeak;
  if (speak && cfg.bubble && lines.length) {
    engine.sayBubble(lines[bodyLineIdx % lines.length], 1.5, nx, ny, t);
    bodyLineIdx = (bodyLineIdx + 1) % lines.length;
  } else {
    engine.tryBlink(t, 0.45);
  }
}

/** 按下时记录手势（physics.onPointerDown 在真正进入拖拽状态后调用）。 */
export function interactPointerDown(e) {
  gesture = null;
  hoverTrack = null; // 拖拽前悬停轨迹不与松手后轨迹拼接误判摸头
  if (!e || !Number.isFinite(e.clientX)) return;
  // 头部命中无条件记录：圆环菜单只许长按身体呼出，与互动总开关/分项开关、
  // 打字听歌抑制、额外大壮无关；互动触发本身仍由各入口的 allowed() 门控，
  // 关闭互动时只留 head 标记，不产生任何互动反馈。
  const hit = engine.headHitAtClient(e.clientX, e.clientY, now());
  gesture = {
    t0: now(),
    head: hit.head === true || (hit.head === null && typeof hit.ny === 'number' && hit.ny <= 0.45),
    headKnown: hit.head !== null,
    nx: hit.nx, ny: hit.ny,
    points: [pointOf(e)],
    pressed: false,
    petting: false,
    suppressDrag: false,
  };
}

/** 移动时跟踪轨迹；识别摸头后取消拖拽、恢复窗口位置并触发反馈。 */
export function interactPointerMove(e) {
  if (!gesture || !e || !Number.isFinite(e.clientX)) return;
  const pt = pointOf(e);
  const last = gesture.points[gesture.points.length - 1];
  if (Math.hypot(pt[0] - last[0], pt[1] - last[1]) < 3) return;
  gesture.points.push(pt);
  if (gesture.points.length > 80) gesture.points.shift();
  // 按压/摸头抑制后继续大幅拖动（超过摸头位移上限）即视为拖拽，释放抑制；
  // 否则本次按下内 suppressDrag 永不释放，表现为能点击出气泡、拖不动挪位置
  if (gesture.suppressDrag && trackStats(gesture.points).maxDist > INTERACT.petMaxDist) {
    gesture.suppressDrag = false;
  }
  if (!gesture.head || gesture.pressed) return;
  if (!allowed('pet')) return;
  const stats = trackStats(gesture.points);
  if (classifyGesture({ dur: now() - gesture.t0, ...stats }, gestCfg()) !== 'pet') return;
  if (!gesture.petting) {
    gesture.petting = true;
    gesture.suppressDrag = true;
    // 摸头小幅往复不能把窗口拖走：已激活的拖拽取消并回到按下前位置
    const grab = S.dragGrab;
    if (grab && grab.moved) {
      grab.moved = false;
      engine.dragging = false;
      engine.resetDragPendulum();
      if (Number.isFinite(grab.startX) && Number.isFinite(grab.startY)) {
        moveWindow(grab.startX, grab.startY);
      }
    }
    doPetHead(gesture.nx, gesture.ny, now());
  } else {
    // 持续抚摸：节流补爱心
    const t = now();
    if (t - lastPetFxAt >= 0.6) {
      lastPetFxAt = t;
      noteInteractActivity(t);
      engine.noteFxEvent('pet', 1.4, t);
      particles('heart', gesture.nx, gesture.ny, 6);
      engine.dwellUntil = Math.max(engine.dwellUntil, t + 1.2);
      if (returnTo) returnTo.until = Math.max(returnTo.until, t + 1.1);
    }
  }
}

/** 松手时判定戳（physics.onPointerUp 在 wasMoved=false 时调用，返回是否已处理）。 */
export function interactPointerUp(e) {
  const g = gesture;
  gesture = null;
  if (!g) return false;
  if (g.pressed) {
    noteInteractActivity(now());
    engine.dwellUntil = Math.max(engine.dwellUntil, now() + 1.2);
    return true;
  }
  if (g.petting) {
    noteInteractActivity(now());
    return true;
  }
  if (!allowed(g.head ? 'poke' : 'body')) return false;
  const points = (e && Number.isFinite(e.clientX))
    ? [...g.points, pointOf(e)] : g.points;
  const stats = trackStats(points);
  const kind = classifyGesture({ dur: now() - g.t0, ...stats }, {
    ...(g.head ? gestCfg() : bodyGestCfg()), pressDur: interactCfg().pressDur,
  });
  if (kind !== 'poke') return false;
  const tUp = now();
  if (g.head) doPokeHead(g.nx, g.ny, tUp);
  else doPokeBody(g.nx, g.ny, tUp);
  return true;
}

export function interactCancel() { gesture = null; hoverTrack = null; }
/** 换角色/皮肤重载时清互动状态：旧 returnTo 目标 id 在新角色可能同名，
 *  到期会把刚加载的初始动作拽走 */
export function interactResetForReload() {
  gesture = null; hoverTrack = null; returnTo = null;
  lastInteractAt = -Infinity;
  anger.count = 0; anger.cryUntil = 0; anger.lastPokeAt = -Infinity;
}

/** tick 中调用：按压头部到时触发（时长可调，只触发一次）。 */
export function updateInteract(t = now()) {
  // 按住摸头/按压进行中：恢复顺延到松手后，否则摸 2.5s/压 1.8s
  // 动作先被拽回原动作，手还在头上
  if (gesture && (gesture.petting || gesture.pressed)) {
    noteInteractActivity(t);
    if (returnTo) {
      returnTo.until = Math.max(returnTo.until, t + 0.3);
      engine.dwellUntil = Math.max(engine.dwellUntil, t + 0.4);
    }
  }
  if (returnTo && t >= returnTo.until) {
    const back = returnTo;
    // 面板预览挡住时延后重试不丢弃（旧逻辑先清后判，预览期摸头恢复被吞）；
    // 拖拽/提醒/打字等接管切走动作则丢弃，不拽回
    const step = interactReturnStep(back, engine.act, {
      // 截图/电源保持期延后恢复不丢弃：保持动作切走后 currentAct!=played，
      // 不延后会被当外部接管丢弃；保持结束后再回原动作（stash16）
      waitOnly: !!S.hoverPreview || !!(S.previewUntil && t < S.previewUntil)
        || !!(S.react && S.react.active),
      blocked: !!(S.dragging || S.phys || S.remind || S.typingActive || S.musicOn),
    });
    if (step === 'wait') {
      returnTo.until = t + 0.3;
    } else {
      returnTo = null;
      if (step === 'restore' && engine.hasAction(back.act)) {
        engine.setAction(back.act, t, { dwell: Math.max(1.5, back.remain) });
      }
    }
  }
  if (!gesture || !gesture.head || gesture.pressed || gesture.petting) return;
  if (!allowed('press')) return;
  if (S.dragGrab && S.dragGrab.moved) return;
  const stats = trackStats(gesture.points);
  if (t - gesture.t0 >= interactCfg().pressDur && stats.maxDist <= gestCfg().pressMaxDist) {
    gesture.pressed = true;
    gesture.suppressDrag = true;
    doPressHead(gesture.nx, gesture.ny, t);
  }
}

/** 桌面悬停摸头：未按下时光标在头部往复移动也算抚摸（节流 + 轨迹过期清理）。 */
export function interactHoverMove(e) {
  if (!bridge.isDesktop() || S.dragging || !allowed('pet', true)) { hoverTrack = null; return; }
  if (e && e.target && e.target.closest && e.target.closest('#panel-root')) { hoverTrack = null; return; }
  if (!e || !Number.isFinite(e.clientX)) return;
  const t = now();
  const hit = engine.headHitAtClient(e.clientX, e.clientY, t);
  if (!(hit.head === true || (hit.head === null && typeof hit.ny === 'number' && hit.ny <= 0.45))) { hoverTrack = null; return; }
  if (!hoverTrack || t - hoverTrack.lastAt > 0.6) {
    hoverTrack = { points: [pointOf(e)], lastAt: t, nx: hit.nx, ny: hit.ny };
    return;
  }
  hoverTrack.lastAt = t;
  hoverTrack.nx = hit.nx;
  hoverTrack.ny = hit.ny;
  const pt = pointOf(e);
  const last = hoverTrack.points[hoverTrack.points.length - 1];
  if (Math.hypot(pt[0] - last[0], pt[1] - last[1]) < 3) return;
  hoverTrack.points.push(pt);
  if (hoverTrack.points.length > 60) hoverTrack.points.shift();
  const stats = trackStats(hoverTrack.points);
  // 单次滑过头即摸头（不要求往复）；节流 1 秒防连续滑过反复重启摸头动作/刷统计。
  // doPetHead 内 noteFxEvent('pet') 触发脸红/冒爱心选区，粒子爱心不依赖选区（老包同样冒）
  if (hoverStrokePet(stats) && t - (hoverTrack.lastPetAt || 0) >= 1.0) {
    hoverTrack.lastPetAt = t;
    doPetHead(hoverTrack.nx, hoverTrack.ny, t);
    hoverTrack.points = [pointOf(e)];
  }
}
