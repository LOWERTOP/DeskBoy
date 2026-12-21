// 设置面板共享状态与核心服务（PC 独立窗口与 Android 嵌入式面板共用）
import { bridge } from '../bridge.js';
import {
  loadConfig, serializeConfig, getActiveCharState, setActiveCharState,
  actionLabelFor, fmtDuration, SKINS, SKIN_DIRS, DEFAULT_SKIN, todayStr,
  SCALE_MIN, SCALE_MAX, PET_MIN_RENDER_PX, PET_MAX_RENDER_PX, effectiveMinScaleForCanvas, effectiveMaxScaleForCanvas
} from '../config.js';
import {
  BUILTIN_DAZHUANG, BINDING_SLOTS, CharacterRegistry,
  resolveAssetUrls, resolveAvatarUrl, resolveAvatarUrls, isTriggerAction
} from '../character.js';
import { esc, openModalDialog as _openModal, askText as _askText } from '../shared/modal.js';

export { esc };

export const PAGES = [
  ['home', '首页'], ['look', '外观'], ['actions', '动作'],
  ['calibrator', '角色助手'], ['remind', '提醒'], ['setup', '设置']
];
export const HOVER_PREVIEW_DELAY = 600;

export const PS = {
  scrollToRingAfterRender: false,
  cfg: null,
  registry: new CharacterRegistry(),
  activeChar: BUILTIN_DAZHUANG,
  charState: null,
  rootEl: null,
  page: 'home',
  embedded: false,
  updateInfo: null,
  updateState: '',
  updateProgressPct: 0,
  updateProgressVisible: false,
  updateBusy: false,
  installStartedFor: '',
  remindPrefill: '',
  saveTimer: 0,
  savePending: false,
  saveChain: Promise.resolve(),
  toastTimer: 0,
  captureHotkey: false,
  hotkeyHandler: null,
  appliedWaiters: new Map(),
  saveReqSeq: 0,
  panelInitialized: false,
  endHoverPreview: null,
};

export const PAGE_RENDERERS = {};
export function registerPageRenderers(renderers) {
  Object.assign(PAGE_RENDERERS, renderers);
}
let _openHelpModal = null;
export function registerHelpOpener(fn) { _openHelpModal = fn; }

export function openModalDialog(opts) {
  return _openModal({
    ...opts,
    onBeforeOpen: () => { if (PS.endHoverPreview) PS.endHoverPreview(); },
  });
}

export function askText(opts) {
  return _askText({
    ...opts,
    onBeforeOpen: () => { if (PS.endHoverPreview) PS.endHoverPreview(); },
  });
}

export function setUpdateStatus(text) {
  PS.updateState = text;
  const el = document.getElementById('up-status'); // 切页/关面板后元素可能不存在，空守卫（S8）
  if (el) el.textContent = text;
}
export function setUpdateBusy(busy) {
  PS.updateBusy = busy;
  for (const id of ['up-check', 'up-dl']) {
    const btn = document.getElementById(id);
    if (btn) btn.disabled = busy;
  }
}
export async function handleDownloadDone(path) {
  if (!path || PS.installStartedFor === path) return;
  PS.installStartedFor = path;
  PS.updateProgressPct = 100;
  const bar = document.getElementById('up-bar');
  if (bar) bar.style.width = '100%';
  setUpdateStatus('下载完成，正在启动安装…');
  try {
    await bridge.installUpdate(path);
  } catch (e) {
    // 启动安装器失败必须让用户看见（此前吞掉错误，表现为点了升级没反应）
    PS.installStartedFor = ''; // 允许重试
    setUpdateStatus('启动安装失败：' + (e && e.message ? e.message : e) + '，请重试或手动运行安装包');
  } finally {
    setUpdateBusy(false);
  }
}

export function cancelHotkeyCapture() {
  if (PS.hotkeyHandler) {
    document.removeEventListener('keydown', PS.hotkeyHandler, true);
    PS.hotkeyHandler = null;
  }
  PS.captureHotkey = false;
  document.querySelectorAll('#hotkey-cap, #shotkey-cap').forEach(btn => {
    btn.textContent = '修改';
  });
}

export const availKeys = () => PS.activeChar.actions.map(a => a.id);

export function syncActiveChar() {
  PS.activeChar = PS.registry.get((PS.cfg && PS.cfg.pet && PS.cfg.pet.character) || 'dazhuang');
  if (PS.cfg) {
    PS.cfg.pet.character = PS.activeChar.id;
    PS.charState = getActiveCharState(PS.cfg, PS.activeChar);
    PS.cfg.pet.scale = PS.charState.scale;
    PS.cfg.pet.hip = PS.charState.hip;
    PS.cfg.pet.skin = PS.charState.variant;
    PS.cfg.pet.sock_black = PS.charState.sock_black;
    PS.cfg.pet.loop = PS.charState.loop.slice();
    PS.cfg.pet.action_order = PS.charState.action_order.slice();
    PS.cfg.pet.action = PS.charState.action;
  }
}

export function actionBindingsMap(spec) {
  const map = new Map();
  for (const slot of BINDING_SLOTS) {
    const aid = spec && spec.bindings && spec.bindings[slot.key];
    if (!aid) continue;
    if (!map.has(aid)) map.set(aid, []);
    map.get(aid).push(slot);
  }
  return map;
}


export function fmtDue(due) {  const d = new Date(due * 1000);
  const p = n => String(n).padStart(2, '0');
  const today = todayStr();
  const day = todayStr(d);
  const hm = `${p(d.getHours())}:${p(d.getMinutes())}`;
  if (day === today) return `今天 ${hm}`;
  return `${day.slice(5)} ${hm}`;
}

export function defaultTimeValue(offsetMin = 10) {
  const d = new Date(Date.now() + offsetMin * 60000);
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}


export async function syncAutostartFromSystem() {
  if (!bridge.isDesktop() || !PS.cfg || !PS.cfg.pet) return;
  const actual = await bridge.getAutostart().catch(() => null);
  if (actual !== null && actual !== undefined) PS.cfg.pet.autostart = actual ? 1 : 0;
}
let reloadChain = Promise.resolve();
export function reload() {
  // 串行：panel-open 与 characters-changed 并发 reload 时，registry.refresh
  // 会先重置 map，另一路 syncActiveChar 的 get(自定义角色) 会回退大壮刷掉勾选
  const run = async () => {
    try {
      await PS.saveChain; // 等在途保存落盘再回读，防读到旧 ini 把刚勾选的动作刷掉
      await PS.registry.refresh();
      const text = await bridge.loadConfig();
      PS.cfg = loadConfig(text, []);
      syncActiveChar();
      await syncAutostartFromSystem();
    } catch (e) { /* 忽略读取失败 */ }
  };
  reloadChain = reloadChain.then(run, run);
  return reloadChain;
}

export function bindImgFallbacks(scope) {
  if (!scope) return;
  scope.querySelectorAll('img[data-fallbacks]').forEach(img => {
    let urls = [];
    try { urls = JSON.parse(img.getAttribute('data-fallbacks') || '[]'); } catch (_) {}
    let idx = 0;
    img.addEventListener('error', () => {
      idx += 1;
      if (idx < urls.length && urls[idx]) {
        img.src = urls[idx];
      } else {
        img.style.visibility = 'hidden';
      }
    });
    if (!img.getAttribute('src') && urls[0]) {
      img.src = urls[0];
    }
  });
}

export function toast(msg, ms = 1800) {
  let el = document.getElementById('toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    el.className = 'toast';
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(PS.toastTimer);
  PS.toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}

let pendingSaveOpts = { reminders: false, ring: false, deleteCharId: '' };
export function mergeSaveOpts(opts = {}) {
  if (opts && opts.reminders) pendingSaveOpts.reminders = true;
  if (opts && opts.ring) pendingSaveOpts.ring = true;
  if (opts && opts.deleteCharId) pendingSaveOpts.deleteCharId = opts.deleteCharId;
}

export function scheduleSave(opts = {}) {
  mergeSaveOpts(opts);
  PS.savePending = true;
  clearTimeout(PS.saveTimer);
  PS.saveTimer = setTimeout(() => save(), 350);
}

// 换肤/换袜子这类“原版点了就立刻变”的操作跳过防抖，立即下发
export function saveNow(opts = {}) {
  mergeSaveOpts(opts);
  PS.savePending = true;
  clearTimeout(PS.saveTimer);
  return save();
}

export function waitApplied(reqId, timeout = 2500) {
  return new Promise(resolve => {
    PS.appliedWaiters.set(reqId, resolve);
    setTimeout(() => {
      if (PS.appliedWaiters.delete(reqId)) resolve(false); // 超时=未确认，不再当保存完成
    }, timeout);
  });
}

// 热键名规范化（M21）：Space/Dead/Numpad/Meta/标点统一成 global-hotkey 可注册名
export function normalizeHotkey(e) {
  const mods = [];
  if (e.ctrlKey) mods.push('Ctrl');
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey) mods.push('Shift');
  if (e.metaKey) mods.push('Super');
  const k = e.key;
  if (['Control', 'Alt', 'Shift', 'Meta', 'OS'].includes(k)) return { mods, name: '' };
  let name = '';
  if (k === ' ' || k === 'Spacebar') name = 'Space';
  else if (/^Numpad\d$/.test(e.code || '')) name = e.code;
  else if (e.code === 'NumpadAdd') name = 'NumpadAdd';
  else if (e.code === 'NumpadSubtract') name = 'NumpadSubtract';
  else if (e.code === 'NumpadMultiply') name = 'NumpadMultiply';
  else if (e.code === 'NumpadDivide') name = 'NumpadDivide';
  else if (e.code === 'NumpadDecimal') name = 'NumpadDecimal';
  else if (k === 'Dead' || k === 'Process' || k === 'Unidentified') {
    // 死键/输入法组合键：用物理键位 code 还原
    const m = /^Key([A-Z])$/.exec(e.code || '') || /^Digit(\d)$/.exec(e.code || '');
    name = m ? m[1] : '';
  } else if (k.length === 1) {
    const punct = { '+': 'Plus', '-': 'Minus', '=': 'Equal', ',': 'Comma', '.': 'Period',
      '/': 'Slash', '\\': 'Backslash', ';': 'Semicolon', "'": 'Quote',
      '[': 'BracketLeft', ']': 'BracketRight', '`': 'Backquote' };
    name = punct[k] || k.toUpperCase();
  } else name = k;
  return { mods, name };
}

export function save(opts = {}) {
  clearTimeout(PS.saveTimer);
  mergeSaveOpts(opts);
  const includeReminders = pendingSaveOpts.reminders;
  const includeRing = pendingSaveOpts.ring;
  const deleteCharId = pendingSaveOpts.deleteCharId;
  pendingSaveOpts = { reminders: false, ring: false, deleteCharId: '' };

  // 调用瞬间快照（数组深拷贝），排队期间后续勾选不污染本次 patch
  const keep = ['character', 'scale', 'loop', 'action_order', 'seq', 'follow', 'pin', 'clip',
    'music', 'remember', 'skin', 'hide_key',
    'autostart', 'backlight', 'music_peak', 'right_click',
    'key_log', 'pin_topmost', 'beta_update',
    'taskbar_guard', 'zzz', 'snap_edge', 'peek_folder', 'ring_menu', 'shot_enabled', 'shot_key',
    'summon_menu', 'instances', 'proxy_mode', 'proxy_url'];
  const pet = {};
  for (const k of keep) pet[k] = Array.isArray(PS.cfg.pet[k]) ? PS.cfg.pet[k].slice() : PS.cfg.pet[k];
  const patch = { pet };
  if (includeReminders) {
    patch.reminders = (PS.cfg.reminders || []).map(r => ({ ...r }));
    patch.nextRemindId = PS.cfg.nextRemindId;
  }
  if (includeRing) {
    patch.ring = (PS.cfg.ring || []).map(it => ({ kind: it.kind, path: it.path, name: it.name || '' }));
  }
  const charSnap = PS.charState ? { ...PS.charState, loop: PS.charState.loop.slice(), action_order: PS.charState.action_order.slice() } : null;
  const charSpecSnap = PS.activeChar;
  PS.savePending = true;
  const reqId = 'save' + (++PS.saveReqSeq) + '-' + Date.now();
  const run = async () => {
    try {
      if (bridge.isAndroid()) {
        // 安卓设置页与悬浮窗分属独立 WebView，直接读取并原子合并写入 pet.ini，
        // 避免单向通道导致 2.5s 等待超时误报“保存失败”，也防止服务未运行时丢配置或旧 reminders 覆盖
        const freshText = await bridge.loadConfig();
        const fresh = loadConfig(freshText, []);
        const charChanged = (patch.pet.character || 'dazhuang') !== (fresh.pet.character || 'dazhuang');
        for (const k of Object.keys(patch.pet)) {
          if (charChanged && ['scale', 'hip', 'loop', 'action_order', 'skin', 'sock_black', 'action'].includes(k)) {
            continue;
          }
          if (k in fresh.pet) fresh.pet[k] = Array.isArray(patch.pet[k]) ? patch.pet[k].slice() : patch.pet[k];
        }
        if (deleteCharId && fresh.chars) delete fresh.chars[deleteCharId];
        if (!charChanged && charSpecSnap && charSnap) {
          setActiveCharState(fresh, charSpecSnap, {
            scale: charSnap.scale,
            hip: charSnap.hip,
            loop: charSnap.loop,
            action_order: charSnap.action_order,
            variant: charSnap.variant,
            sock_black: charSnap.sock_black
          });
        }
        if (includeReminders) {
          fresh.reminders = patch.reminders.map(r => ({ ...r }));
          fresh.nextRemindId = patch.nextRemindId;
        }
        if (includeRing) {
          fresh.ring = patch.ring.map(it => ({ ...it }));
        }
        const saved = await bridge.saveConfig(serializeConfig(fresh));
        if (saved === false) {
          throw new Error('写入本地配置失败');
        }
        PS.cfg = fresh;
        syncActiveChar();
        await bridge.emit('panel-cmd', { cmd: 'reload', reqId }).catch(() => {});
        return;
      }
      const wait = waitApplied(reqId);
      await bridge.emit('panel-cmd', { cmd: 'apply', patch, reqId });
      const ok = await wait;
      if (!ok) toast('保存未确认：桌宠窗口无响应，设置可能未生效');
    } catch (e) {
      toast('保存失败：' + e);
    }
  };
  // 串行执行：连续勾选时后一次 apply 必须等前一次落盘，防旧 patch 后到覆盖新勾选
  PS.saveChain = PS.saveChain.then(run, run);
  const mine = PS.saveChain;
  mine.then(() => { if (PS.saveChain === mine) PS.savePending = false; });
  return mine;
}

export function switchPage(p) {
  if (PS.endHoverPreview) PS.endHoverPreview();
  cancelHotkeyCapture();
  if (p === 'calibrator') {
    PS.page = 'calibrator';
    render();
    return;
  }
  if (p === 'ring') {
    PS.page = 'setup';
    PS.scrollToRingAfterRender = true;
  } else if (p === 'help') {
    PS.page = 'setup';
    render();
    if (_openHelpModal) _openHelpModal();
    return;
  } else {
    PS.page = p;
  }
  render();
}

export async function render() {
  if (!PS.cfg) return;
  if (PS.endHoverPreview) PS.endHoverPreview();
  PS.endHoverPreview = null;
  syncActiveChar();
  const v = bridge.version();
  const verText = `全平台版 v${esc(v)}`;
  const avatarUrls = resolveAvatarUrls(PS.activeChar, PS.charState.variant);
  const avatarUrl = avatarUrls[0] || resolveAvatarUrl(PS.activeChar, PS.charState.variant);
  PS.rootEl.innerHTML = `
    <div class="card">
      <div class="header">
        <img class="avatar" src="${esc(avatarUrl)}" data-fallbacks="${esc(JSON.stringify(avatarUrls))}" alt="" title="${esc(PS.activeChar.name)}">
        <div>
          <div class="title">${esc(PS.activeChar.name)}</div>
          <div class="sub">${PS.embedded ? '安卓悬浮桌宠' : verText}</div>
        </div>
        <div class="spacer"></div>
        ${PS.embedded ? '<button class="icon-btn" id="btn-close" title="关闭">✕</button>' : ''}
      </div>
      <div class="nav">${PAGES.map(([k, n]) =>
        `<button class="${k === PS.page ? 'active' : ''}" data-page="${k}">${n}</button>`).join('')}</div>
      <div class="content" id="content"></div>
      <div class="footer"><span class="chip">${PS.embedded ? 'Android' : (window.__TAURI__ ? 'Desktop' : 'Preview')}</span><span>${verText}</span></div>
    </div>`;

  PS.rootEl.querySelectorAll('.nav button').forEach(btn => {
    btn.addEventListener('click', () => switchPage(btn.dataset.page));
  });
  const closeBtn = PS.rootEl.querySelector('#btn-close');
  if (closeBtn) closeBtn.addEventListener('click', () => {
    // 安卓悬浮窗是整屏窗口，必须走原生关闭，否则窗口不会还原成桌宠尺寸，
    // 整块屏幕都会卡住（不能滑动、不能切换应用）
    bridge.closePanel();
  });

  const content = PS.rootEl.querySelector('#content');
  const build = PAGE_RENDERERS[PS.page] || PAGE_RENDERERS.home;
  const view = build();
  content.innerHTML = view.html();
  view.bind(content);
  bindImgFallbacks(PS.rootEl);
}

export const switchHtml = (on, tag) =>
  `<button class="switch ${on ? 'on' : ''}" data-tag="${tag}"></button>`;

export function bindSwitches(scope, onChange, excludeSelector = '') {
  scope.querySelectorAll('.switch').forEach(el => {
    if (excludeSelector && el.closest(excludeSelector)) return;
    el.addEventListener('click', () => {
      const tag = el.dataset.tag;
      const val = !el.classList.contains('on');
      el.classList.toggle('on', val);
      onChange(tag, val);
    });
  });
}


// ---------------- 首页 ----------------
function activeScaleBounds() {
  const canvas = PS.activeChar && PS.activeChar.canvas;
  const minSc = Math.max(SCALE_MIN, effectiveMinScaleForCanvas(canvas, PET_MIN_RENDER_PX));
  const maxSc = Math.max(minSc, Math.min(SCALE_MAX, effectiveMaxScaleForCanvas(canvas, PET_MAX_RENDER_PX)));
  return { minSc, maxSc };
}

function scaleToSliderPos(sc, minSc, maxSc) {
  if (maxSc <= minSc + 1e-6) return 0;
  const clamped = Math.max(minSc, Math.min(maxSc, Number(sc) || minSc));
  const t = Math.log(clamped / minSc) / Math.log(maxSc / minSc);
  return Math.round(Math.max(0, Math.min(1, t)) * 1000);
}

function sliderPosToScale(pos, minSc, maxSc) {
  const t = Math.max(0, Math.min(1, Number(pos) / 1000));
  const raw = minSc * Math.pow(maxSc / minSc, t);
  return Math.round(Math.max(minSc, Math.min(maxSc, raw)) * 1000) / 1000;
}

export function scaleRow(id) {
  const p = PS.cfg.pet;
  const { minSc, maxSc } = activeScaleBounds();
  const clamped = Math.max(minSc, Math.min(maxSc, Number(p.scale) || minSc));
  const pos = scaleToSliderPos(clamped, minSc, maxSc);
  const curPct = Math.round(clamped * 100);
  const minPct = Math.round(minSc * 100);
  const maxPct = Math.round(maxSc * 100);
  return `
    <div class="row"><div class="grow">
      <div class="label">桌宠大小</div>
      <div class="slider-row">
        <input type="range" id="${id}" min="0" max="1000" step="1" value="${pos}">
        <input type="number" id="${id}-num" min="${minPct}" max="${maxPct}" step="1" value="${curPct}" style="width:58px;text-align:right" title="直接输入缩放百分比（${minPct}% ~ ${maxPct}%，单边范围 ${PET_MIN_RENDER_PX}px ~ ${PET_MAX_RENDER_PX}px）">
        <span class="chip" id="${id}-label">%</span>
      </div>
    </div></div>`;
}

export function bindScaleRow(scope, id) {
  const range = scope.querySelector('#' + id);
  const num = scope.querySelector('#' + id + '-num');
  if (!range) return;
  const applyScale = (sc, immediate = false) => {
    const { minSc, maxSc } = activeScaleBounds();
    const clamped = Math.round(Math.max(minSc, Math.min(maxSc, sc)) * 1000) / 1000;
    PS.cfg.pet.scale = clamped;
    PS.charState = setActiveCharState(PS.cfg, PS.activeChar, { scale: clamped });
    if (immediate) saveNow();
    else scheduleSave();
    return clamped;
  };
  range.addEventListener('input', () => {
    const { minSc, maxSc } = activeScaleBounds();
    const sc = applyScale(sliderPosToScale(range.value, minSc, maxSc), false);
    if (num) num.value = String(Math.round(sc * 100));
  });
  range.addEventListener('change', () => saveNow());
  if (num) {
    num.addEventListener('input', () => {
      const v = Number(num.value);
      if (!Number.isFinite(v) || v <= 0) return;
      const { minSc, maxSc } = activeScaleBounds();
      const sc = applyScale(v / 100, false);
      range.value = String(scaleToSliderPos(sc, minSc, maxSc));
    });
    num.addEventListener('change', () => {
      const { minSc, maxSc } = activeScaleBounds();
      const v = Number(num.value);
      const sc = applyScale(Number.isFinite(v) ? v / 100 : PS.cfg.pet.scale, true);
      num.value = String(Math.round(sc * 100));
      range.value = String(scaleToSliderPos(sc, minSc, maxSc));
    });
  }
}


