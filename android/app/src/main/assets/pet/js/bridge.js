// 平台桥：桌面端走 Tauri 命令，安卓走原生悬浮窗桥，浏览器用于开发预览
import { isRemoteProxyUrl } from './shared/remote_import.js';
const TAURI = window.__TAURI__;
// 惰性计算：原生 JS bridge 可能在 WebView 就绪后才注入，
// 如果模块加载时 PetBridge 还没注入（例如面板动态加载、
// 或 WebView 时序导致 addJavascriptInterface 晚于 JS 执行），
// 后续 init() 再判断时必须重新读 window.PetBridge，不能用缓存的布尔值
const platformDetect = () => {
  if (TAURI && TAURI.core && TAURI.core.invoke) return 'desktop';
  if (window.PetBridge && window.PetBridge.getEnv) return 'android';
  return 'browser';
};

// 事件监听表：bridge.on / off / emit / 原生 __petEmit 都依赖这两个定义。
// 之前重构时被误删，导致 bindEvents 首次调用 bridge.on 就抛
// ReferenceError: listeners is not defined，整个桌宠无法初始化。
const listeners = new Map();
const androidCallbacks = new Map();
let androidCbSeq = 0;

function runAndroidAsync(fn, timeoutMs = 120000) {
  return new Promise((resolve, reject) => {
    const id = 'cb_' + (++androidCbSeq) + '_' + Date.now();
    const timer = setTimeout(() => {
      if (androidCallbacks.delete(id)) reject(new Error('操作超时'));
    }, timeoutMs);
    androidCallbacks.set(id, {
      resolve: val => { clearTimeout(timer); resolve(val); },
      reject: err => { clearTimeout(timer); reject(err); }
    });
    try {
      fn(id);
    } catch (e) {
      clearTimeout(timer);
      androidCallbacks.delete(id);
      reject(e);
    }
  });
}

window.__petAsyncResolve = (id, json) => {
  const cb = androidCallbacks.get(id);
  if (!cb) return;
  androidCallbacks.delete(id);
  try {
    const parsed = json ? JSON.parse(json) : null;
    if (parsed && parsed.__error) cb.reject(new Error(parsed.__error));
    else cb.resolve(parsed);
  } catch (e) {
    cb.reject(e);
  }
};

function dispatch(name, payload) {
  for (const cb of listeners.get(name) || []) {
    try { cb(payload); } catch (e) { console.error(e); }
  }
}
// 兼容 bridge 内部方法体里大量旧用法 `if (hasTauri)` / `if (hasAndroid)`，
// 用 Object.defineProperty 挂到 globalThis 上做成 getter，
// 每次读取都会实时跑 platformDetect()，天然支持惰性时序
Object.defineProperty(globalThis, 'hasTauri', {
  get: () => platformDetect() === 'desktop',
  configurable: true
});
Object.defineProperty(globalThis, 'hasAndroid', {
  get: () => platformDetect() === 'android',
  configurable: true
});
let _platform = platformDetect();
// __petEmit 只在 Android 环境下存在，后续 init 可以补挂
if (_platform === 'android') {
  window.__petEmit = json => {
    try {
      const msg = JSON.parse(json);
      dispatch(msg.event, msg.payload);
    } catch (e) { console.error(e); }
  };
}

// ---------- Tauri invoke 样板收敛（stash32） ----------
// 各方法只声明命令/参数/回退值；平台判定与 try/catch 口径集中在此。
const invoke = (cmd, args, opts) => (args === undefined && opts === undefined
  ? TAURI.core.invoke(cmd) : TAURI.core.invoke(cmd, args, opts));
// 非桌面或失败回 fallback（调用方每次传新字面量，不共享可变对象）
async function tryInvoke(cmd, args, fallback) {
  if (!hasTauri) return fallback;
  try { return await invoke(cmd, args); } catch (e) { return fallback; }
}
// 成功 true / 非桌面或失败 false
async function tryInvokeOk(cmd, args) {
  if (!hasTauri) return false;
  try { await invoke(cmd, args); return true; } catch (e) { return false; }
}
// 成功 '' / 失败错误文案 / 非桌面 nonTauriMsg（密码本口径）
async function tryInvokeErr(cmd, args, nonTauriMsg) {
  if (!hasTauri) return nonTauriMsg;
  try { await invoke(cmd, args); return ''; } catch (e) { return String(e); }
}
// 发后不管：非桌面 no-op，失败忽略
async function voidInvoke(cmd, args) {
  if (!hasTauri) return;
  try { await invoke(cmd, args); } catch (e) { /* 忽略 */ }
}
// 非桌面回 fallback，桌面错误照常抛（调用方处理）
async function invokeOr(cmd, args, fallback) {
  if (!hasTauri) return fallback;
  return invoke(cmd, args);
}
// 安卓 PetBridge JSON 返回统一解析：__error 转抛错（角色管理五处曾各写一遍）
function parseAndroidJson(raw) {
  const res = JSON.parse(raw || '{}');
  if (res && res.__error) throw new Error(res.__error);
  return res;
}
function androidJsonCall(name, args, fallback) {
  if (!hasAndroid || !window.PetBridge || !window.PetBridge[name]) return fallback;
  return parseAndroidJson(window.PetBridge[name](...args));
}

export const bridge = {
  get platform() {
    // 惰性求值：每次访问都重新探测，防止模块加载早期 PetBridge 未就绪
    _platform = platformDetect();
    return _platform;
  },
  info: null,

  async init() {
    if (this._inited && this.info) return this.info;
    // 单飞（M20）：并发 init 共用同一 Promise，防重复 listen/拿到 null info；
    // 失败清掉 Promise 允许重试（此前先置 _inited，失败后重试会重复订阅）
    if (this._initPromise) return this._initPromise;
    this._initPromise = this._initOnce().then(info => {
      this._inited = true;
      return info;
    }, err => {
      this._initPromise = null;
      throw err;
    });
    return this._initPromise;
  },

  async _ensureDesktopListen(ev) {
    if (!hasTauri || !TAURI?.event?.listen) return;
    if (!this._boundEvents) this._boundEvents = new Set();
    if (!this._bindingPromises) this._bindingPromises = new Map();
    if (this._boundEvents.has(ev)) return;
    if (this._bindingPromises.has(ev)) return this._bindingPromises.get(ev);
    const p = TAURI.event.listen(ev, e => dispatch(ev, e.payload)).then(() => {
      this._boundEvents.add(ev);
      this._bindingPromises.delete(ev);
    }, err => {
      this._bindingPromises.delete(ev);
      throw err;
    });
    this._bindingPromises.set(ev, p);
    return p;
  },

  async _initOnce() {
    const platform = platformDetect();
    if (platform === 'desktop') {
      this.info = await invoke('get_env');
      // 仅懒订阅已通过 bridge.on() 注册的事件，避免每个辅窗盲目监听全部 ~30 个事件
      await Promise.all([...listeners.keys()].map(ev => this._ensureDesktopListen(ev)));
    } else if (platform === 'android') {
      this.info = JSON.parse(window.PetBridge.getEnv());
      // 如果 addJavascriptInterface 延迟于 JS 加载，这里再补挂一次 __petEmit
      if (!window.__petEmit) {
        window.__petEmit = json => {
          try {
            const msg = JSON.parse(json);
            dispatch(msg.event, msg.payload);
          } catch (e) { console.error(e); }
        };
      }
      // 安卓事件由原生通过 __petEmit 推送，无需订阅
    } else {
      const cfg = localStorage.getItem('pet.ini') || '';
      this.info = { version: 'preview', platform: 'browser', config: cfg };
    }
    // 桌面端事件监听里的 download-done / download-failed 也在 bridge.on 里处理
    // 无需额外订阅（dispatch 机制复用）
    return this.info;
  },

  on(event, cb) {
    if (!listeners.has(event)) listeners.set(event, []);
    listeners.get(event).push(cb);
    if (hasTauri) {
      this._ensureDesktopListen(event).catch(e => console.error(e));
    }
    return () => this.off(event, cb);
  },

  // 同 on，但等桌面事件监听真正注册完才 resolve（fx/sock 小窗 boot 时
  // 先等监听就绪再 take_pending，防刚注册完前投递被吞；stash32 收敛直连）
  async onReady(event, cb) {
    if (!listeners.has(event)) listeners.set(event, []);
    listeners.get(event).push(cb);
    if (hasTauri) await this._ensureDesktopListen(event);
    return () => this.off(event, cb);
  },

  off(event, cb) {
    const arr = listeners.get(event);
    if (!arr) return;
    const i = arr.indexOf(cb);
    if (i >= 0) arr.splice(i, 1);
  },

  async emit(event, payload) {
    if (hasTauri) {
      await TAURI.event.emit(event, payload);
    } else {
      // 同页面内广播（安卓 / 浏览器）：只 dispatch 一次。
      // 此前 panel-cmd 额外再 dispatch 一次，面板自身监听（applied/
      // prefill-remind）会双执行（M20）。
      dispatch(event, payload);
      // 安卓的设置页与桌宠是两个独立 WebView，本地广播到不了桌宠，
      // 这里走原生转发（否则改服装、改开关会出现“点完不换装/不生效”）
      if (hasAndroid && window.PetBridge && window.PetBridge.notifyPet
        && !/\/pet\.html$/.test(location.pathname)) {
        try {
          window.PetBridge.notifyPet(event, JSON.stringify(payload || {}));
        } catch (e) { /* 原生异常忽略 */ }
      }
    }
  },

  async loadConfig() {
    if (hasTauri) return await invoke('load_config');
    if (hasAndroid) return window.PetBridge.loadConfig();
    return localStorage.getItem('pet.ini') || '';
  },

  async saveConfig(text) {
    if (hasTauri) return await invoke('save_config', { text });
    if (hasAndroid) return window.PetBridge.saveConfig(text);
    localStorage.setItem('pet.ini', text);
  },

  async setWindowRect(x, y, w, h) {
    if (hasTauri) {
      return await invoke('set_window_rect', { x, y, w, h });
    }
    if (hasAndroid && window.PetBridge.setWindowRect) {
      window.PetBridge.setWindowRect(x | 0, y | 0, w | 0, h | 0);
    }
    return null;
  },

  getRawTouch() {
    if (hasAndroid && window.PetBridge && window.PetBridge.getRawTouch) {
      try {
        const s = window.PetBridge.getRawTouch();
        return s ? JSON.parse(s) : null;
      } catch (_) { return null; }
    }
    return null;
  },

  // ---------- 圆环快捷菜单 / 特效覆盖层 ----------
  async fxShow() {
    if (!hasTauri) return null;
    try { return await invoke('fx_show'); } catch (e) { return { error: String(e) }; }
  },

  async fxHide() { await voidInvoke('fx_hide', undefined); },

  // 喂食拖拽防选中文字：光标在食物上/拖拽中临时取消 fx 层穿透接管鼠标
  async fxSetIgnore(ignore) { await voidInvoke('fx_set_ignore', { ignore: !!ignore }); },

  async fxSend(payload) { await voidInvoke('fx_send', { payload }); },

  // 安卓喂食全屏层：原生全屏透明窗画食物、拖喂回调 __petFeedDrop；
  // 返回 false 表示原生不支持（无 TouchableRegion 穿透），前端退回画布内散落
  feedScreenShow(json) {
    if (hasAndroid && window.PetBridge && window.PetBridge.feedScreenShow) {
      try { return !!window.PetBridge.feedScreenShow(json); } catch (_) { return false; }
    }
    return false;
  },
  feedScreenPet(x, y, r) {
    if (hasAndroid && window.PetBridge && window.PetBridge.feedScreenPet) {
      try { window.PetBridge.feedScreenPet(x | 0, y | 0, r | 0); } catch (_) {}
    }
  },
  feedScreenClear() {
    if (hasAndroid && window.PetBridge && window.PetBridge.feedScreenClear) {
      try { window.PetBridge.feedScreenClear(); } catch (_) {}
    }
  },

  async fxTakePending() { return tryInvoke('fx_take_pending', undefined, []); },

  async lbuttonDown() { return !!(await tryInvoke('lbutton_down', undefined, false)); },

  async openPath(path) {
    if (!hasTauri) return false;
    try { await invoke('open_path', { path }); return true; } catch (e) {
      try { console.warn('open_path failed', path, e); } catch (_) { /* 忽略 */ }
      return false;
    }
  },

  // 圆环系统命令：只传白名单枚举 id / 自定义 exe 路径，Rust 分发；返回 '' 成功、否则错误文案
  async runRingCommand(cmd, path = '') {
    if (!hasTauri) return '当前平台不支持系统命令';
    try { await invoke('run_ring_command', { cmd, path }); return ''; }
    catch (e) { return String(e && e.message ? e.message : e); }
  },

  async sysinfoOpen(anchor) { return tryInvoke('sysinfo_open', { anchor: anchor || null }, null); },
  async sysinfoClose() { await voidInvoke('sysinfo_close', undefined); },
  async sysinfoSample() { return tryInvoke('sysinfo_sample', undefined, null); },

  async pickPath(kind = 'file') { return tryInvoke('pick_path', { kind }, null); },

  // 圆环真图标：{ w, h, rgba } 或 null（非 Windows/网址/提取失败），前端矢量兜底
  async getPathIcon(path) { return tryInvoke('get_path_icon', { path }, null); },

  // ---------- 截图 ----------
  async startShot() { return tryInvoke('start_shot', undefined, false); },

  async takeShotData() { return tryInvoke('take_shot_data', undefined, null); },

  async releaseShotRaw() { await voidInvoke('release_shot_raw', undefined); },

  async saveShotFile(bytes) {
    if (!hasTauri) return null;
    const buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    return await invoke('save_shot_file', buf);
  },

  async copyImage(w, h, rgba) {
    if (!hasTauri) return { ok: false, error: '当前平台不支持' };
    const buf = rgba instanceof Uint8Array ? rgba : new Uint8Array(rgba);
    try {
      await invoke('copy_image', buf, {
        headers: { 'x-w': String(w), 'x-h': String(h) }
      });
      return { ok: true };
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  },

  // stash18: 带本次会话 seq，旧会话延迟定时器不误关新会话/提前发 end
  async closeShot(seq) { await voidInvoke('close_shot', { seq: Number.isFinite(seq) ? seq : null }); },

  async pinShot(w, h, rgba, x, y) {
    if (!hasTauri) return false;
    const buf = rgba instanceof Uint8Array ? rgba : new Uint8Array(rgba);
    try {
      return await invoke('pin_shot', buf, {
        headers: { 'x-w': String(w), 'x-h': String(h), 'x-x': String(x | 0), 'x-y': String(y | 0) }
      });
    } catch (e) { return false; }
  },

  async registerShotHotkey(accel) { return tryInvoke('register_shot_hotkey', { accel }, false); },

  // ---------- 暂存箱（仅桌面 Tauri；安卓无此能力，全部干净 no-op） ----------
  async registerStashHotkey(accel) { return tryInvoke('register_stash_hotkey', { accel }, false); },

  async stashList() { return tryInvoke('stash_list', undefined, { items: [], dir: '' }); },

  async stashImageData(id) {
    if (!hasTauri) return '';
    return await invoke('stash_image_data', { id });
  },
  async stashCopyPaste(id) {
    if (!TAURI) return 'copied';
    try { return await invoke('stash_copy_paste', { id }); } catch (e) { return 'error'; }
  },
  async stashCopy(id) { return tryInvokeOk('stash_copy', { id }); },

  // 密码本（仅桌面；安卓隐藏入口，no-op）
  async vaultStatus() { return tryInvoke('vault_status', undefined, { exists: false, unlocked: false }); },
  async vaultSetup(password) { return tryInvokeErr('vault_setup', { password }, '仅桌面可用'); },
  async vaultUnlock(password) { return tryInvokeErr('vault_unlock', { password }, '仅桌面可用'); },
  // 自动锁定分钟：0=免密进入（锁定态开启须带主密码验证）；>0 清免密凭据恢复输密码
  async vaultSetLockMins(mins, password) { return tryInvokeErr('vault_set_lock_mins', { mins, password: password || null }, '仅桌面可用'); },
  async vaultLock() { await voidInvoke('vault_lock'); },
  async vaultList() { return tryInvoke('vault_list', undefined, null); },
  async vaultSaveEntry(entry) { return tryInvokeErr('vault_save_entry', { entry }, '仅桌面可用'); },
  async vaultDelete(id) { return tryInvokeOk('vault_delete', { id }); },
  async vaultCopy(id, field) { return tryInvokeErr('vault_copy', { id, field }, '仅桌面可用'); },
  async vaultChangePassword(oldPassword, newPassword) { return tryInvokeErr('vault_change_password', { oldPassword, newPassword }, '仅桌面可用'); },
  async vaultExport() { return tryInvoke('vault_export', undefined, false); },
  async vaultImport(password) { return tryInvokeErr('vault_import', { password }, '仅桌面可用'); },

  async stashDelete(id) { return tryInvokeOk('stash_delete', { id }); },

  async stashPin(id, pinned) { return tryInvokeOk('stash_pin', { id, pinned: !!pinned }); },

  async stashClear(keepPinned) { return tryInvokeOk('stash_clear', { keepPinned: !!keepPinned }); },

  // 存储位置（stash15）：设置/迁移，抛错字符串 = 失败原因（未切换）
  async stashSetDir(path) {
    if (!hasTauri) throw new Error('仅桌面端可用');
    return await invoke('stash_set_dir', { path: String(path || '') });
  },

  async stashPickDir() { return tryInvoke('stash_pick_dir', undefined, null); },

  async stashAddImage(w, h, rgba, source) {
    if (!hasTauri) return false;
    const buf = rgba instanceof Uint8Array ? rgba : new Uint8Array(rgba);
    try {
      return await invoke('stash_add_image', buf, {
        headers: { 'x-w': String(w), 'x-h': String(h), 'x-source': String(source || 'drop') }
      });
    } catch (e) { return false; }
  },

  async stashAddFiles(paths) {
    if (!hasTauri) return { added: 0, errors: [] };
    try { return await invoke('stash_add_files', { paths }); }
    catch (e) { return { added: 0, errors: [String(e)] }; }
  },

  async stashSetPaused(paused) { await voidInvoke('stash_set_paused', { paused: !!paused }); },

  async stashOpenDrawer(anchor, source) { return tryInvokeOk('stash_open_drawer', { anchor: anchor || null, source: source || null }); },

  async stashSetAnchor(anchor) { if (anchor) await voidInvoke('stash_set_anchor', { anchor }); },

  async stashDrawerDragging(on) { await voidInvoke('stash_drawer_dragging', { on: !!on }); },

  async stashCloseDrawer() { await voidInvoke('stash_close_drawer', undefined); },

  // 拖出（stash9）：选中条目按文件列表拖放；返回 true=已放下，false=取消，抛错字符串=失败
  async stashDragOut(ids) {
    if (!hasTauri) return false;
    return await invoke('stash_drag_out', { ids });
  },

  async stashToggleDrawer(anchor, source) { return tryInvoke('stash_toggle_drawer', { anchor: anchor || null, source: source || null }, false); },

  // ---------- 桌面右键菜单 ----------
  async setSummonMenu(on) { return tryInvokeOk('set_summon_menu', { on: !!on }); },

  async setTaskbarGuard(on) { await voidInvoke('set_taskbar_guard', { on: !!on }); },

  async setDockTarget(hwnd) { await voidInvoke('set_dock_target', { hwnd: Number(hwnd) || 0 }); },

  // ---------- 多只大壮 ----------
  async instReport(x, y, w, h, vx, vy) { await voidInvoke('inst_report', { x, y, w, h, vx, vy }); },

  async instPeers() { return tryInvoke('inst_peers', undefined, []); },

  async setInstances(n) { return tryInvoke('set_instances', { n: Number(n) || 0 }, 0); },

  async getLayout() {
    if (hasTauri) return await invoke('get_layout');
    if (hasAndroid && window.PetBridge.getScreen) {
      // 悬浮窗自身只有桌宠那么大，不能用窗口尺寸当屏幕尺寸，
      // 否则拖拽范围会被压在一个小格子里
      try {
        const s = JSON.parse(window.PetBridge.getScreen());
        if (s && s.w > 0 && s.h > 0) {
          return { x: null, y: null, w: s.w, h: s.h, scale: 1,
            work: { x: 0, y: 0, w: s.w, h: s.h },
            monitors: [{ x: 0, y: 0, w: s.w, h: s.h,
              work_x: 0, work_y: 0, work_w: s.w, work_h: s.h,
              scale: 1, dpr: window.devicePixelRatio || 1, primary: true }] };
        }
      } catch (e) { /* 忽略，退回窗口尺寸 */ }
    }
    return { x: null, y: null, w: window.innerWidth, h: window.innerHeight, scale: 1,
      work: { x: 0, y: 0, w: window.innerWidth, h: window.innerHeight },
      monitors: [{ x: 0, y: 0, w: window.innerWidth, h: window.innerHeight,
        work_x: 0, work_y: 0, work_w: window.innerWidth, work_h: window.innerHeight,
        scale: 1, dpr: window.devicePixelRatio || 1, primary: true }] };
  },

  async setHitMask(w, h, cells) {
    if (hasTauri) {
      const iw = w | 0;
      const ih = h | 0;
      const n = iw * ih;
      const packed = new Uint8Array((n + 7) >> 3);
      const len = Math.min(n, cells.length);
      for (let i = 0; i < len; i++) {
        if (cells[i]) packed[i >> 3] |= (1 << (i & 7));
      }
      return await invoke('set_hit_mask', packed, {
        headers: { 'x-w': String(iw), 'x-h': String(ih), 'x-packed': '1' }
      });
    }
    if (hasAndroid && window.PetBridge.setHitMask) {
      // 分块拼接：大数组展开 String.fromCharCode(...cells) 有栈溢出风险（M20）
      let str = '';
      const CHUNK = 8192;
      for (let i = 0; i < cells.length; i += CHUNK) {
        str += String.fromCharCode.apply(null, cells.subarray
          ? cells.subarray(i, i + CHUNK) : cells.slice(i, i + CHUNK));
      }
      window.PetBridge.setHitMask(w | 0, h | 0, str);
    }
  },


  // 安卓：静态裁切矩形（相对画布左上角，逻辑 dp），窗口收缩到人物并集范围，透明留白不挡点击
  setCropRect(x, y, w, h) {
    if (hasAndroid && window.PetBridge && window.PetBridge.setCropRect) {
      try { window.PetBridge.setCropRect(x | 0, y | 0, w | 0, h | 0); } catch (_) {}
    }
  },

  async setIgnoreCursor(ignore) { return invokeOr('set_ignore_cursor', { ignore }, undefined); },

  async setDragging(on) { return invokeOr('set_dragging', { on }, undefined); },

  // 拖拽结束后主动向原生要一次“可吸附位置”。
  // 原生会按桌宠当前所在显示器重新计算，跨屏时不会把桌宠吸回主屏。
  async requestSeat() {
    if (hasTauri) return await invoke('request_seat').catch(() => null);
    return null;
  },

  async showPet(show) {
    if (hasTauri) return await invoke('show_pet', { show });
    if (hasAndroid && window.PetBridge.showPet) window.PetBridge.showPet(!!show);
  },

  async setPetsHidden(hidden) {
    if (hasTauri) {
      try { await invoke('set_pets_hidden', { hidden: !!hidden }); } catch (e) { /* 忽略 */ }
      return;
    }
    // 安卓只有一个悬浮窗（主宠 IS_MAIN）：setHidden 走的是 setPetsHidden 而不是 showPet，
    // 这里原先直接 return，导致「隐藏」只改了内存状态、窗口一直可见
    if (hasAndroid && window.PetBridge.showPet) window.PetBridge.showPet(!hidden);
  },

  async snapTarget(x0, x1, y, tol) { return tryInvoke('snap_target', { x0, x1, y, tol }, null); },

  async cursorPos() { return tryInvoke('cursor_pos', undefined, null); },

  async sockPrepare(skin, spriteOrUrls = '', opts = null) {
    if (!hasTauri) return false;
    const spriteUrls = (Array.isArray(spriteOrUrls) ? spriteOrUrls
      : (typeof spriteOrUrls === 'string' && spriteOrUrls ? [spriteOrUrls] : []))
      .filter(u => typeof u === 'string' && u);
    try {
      await invoke('sock_prepare', {
        skin,
        spriteUrl: spriteUrls[0] || null,
        spriteUrls,
        scale: opts && Number.isFinite(Number(opts.scale)) ? Number(opts.scale) : null,
        perfMode: !!(opts && opts.perfMode),
        nativeReady: !!(opts && opts.nativeReady),
        nativeImpact: (opts && opts.nativeImpact) || null,
      });
      return true;
    } catch (e) { return false; }
  },

  // 飞袜窗口来源仲裁（M17）：sock_start 由 Rust 按调用窗口 label 记录
  // owner 并返回代次 gen；本窗口记住自己的 gen，sockHide 带 gen，
  // 别的桌宠的飞袜在飞时，本窗口的取消/收尾不会误关它。
  async sockStart(x0, y0, tx, ty, scale, skin, spriteOrSockBlack = '', maybeSpriteUrl = '', flyDur = null, opts = null) {
    if (!hasTauri) return null;
    const spriteUrls = (Array.isArray(spriteOrSockBlack) ? spriteOrSockBlack
      : (typeof spriteOrSockBlack === 'string' && spriteOrSockBlack ? [spriteOrSockBlack]
        : (Array.isArray(maybeSpriteUrl) ? maybeSpriteUrl
          : (typeof maybeSpriteUrl === 'string' && maybeSpriteUrl ? [maybeSpriteUrl] : []))))
      .filter(u => typeof u === 'string' && u);
    const seq = (this._sockReqSeq = (this._sockReqSeq || 0) + 1);
    const args = {
      x0, y0, tx, ty, scale, skin,
      spriteUrl: spriteUrls[0] || null,
      spriteUrls,
      flyDur: Number.isFinite(Number(flyDur)) && Number(flyDur) > 0 ? Number(flyDur) : null,
      perfMode: !!(opts && opts.perfMode),
      nativeSprite: (opts && opts.nativeSprite) || null,
      nativeImpact: (opts && opts.nativeImpact) || null,
      nativeImpactKey: (opts && opts.nativeImpactKey) || null,
    };
    const req = invoke('sock_start', args).catch(async err => {
      if (String(err).includes('native-impact-cache-miss') && seq === this._sockReqSeq) {
        const { cachedNativeImpactSheet } = await import('./pet/sock_native.js');
        const sheet = cachedNativeImpactSheet(args.nativeImpactKey);
        if (seq !== this._sockReqSeq) throw err;
        // Sheet was evicted locally: explicitly use WebView fallback instead of retrying a miss.
        return invoke('sock_start', { ...args, nativeImpact: sheet, nativeSprite: sheet ? args.nativeSprite : null });
      }
      throw err;
    });
    this._sockStartReq = req; // sockHide 先等它落定，拿到本轮 gen 再 hide
    try {
      const gen = await req;
      if (seq === this._sockReqSeq && typeof gen === 'number') this._sockGen = gen;
      return gen;
    } catch (e) { return null; }
  },

  async sockHide(opts = null) {
    if (!hasTauri) return;
    if (this._sockStartReq) {
      try { await this._sockStartReq; } catch (e) { /* 忽略 */ }
    }
    const immediate = !!(opts && opts.immediate);
    try {
      await invoke('sock_hide',
        { gen: typeof this._sockGen === 'number' ? this._sockGen : null, immediate });
    } catch (e) { /* 忽略 */ }
  },

  async openPanel(page = 'look') {
    if (hasTauri) return await invoke('open_panel', { page });
    if (hasAndroid && window.PetBridge.openPanel) window.PetBridge.openPanel(page);
    else dispatch('panel-open', { page });
  },

  async closePanel() {
    if (hasTauri) return await invoke('close_panel');
    if (hasAndroid && window.PetBridge.closePanel) window.PetBridge.closePanel();
    else dispatch('panel-close', {});
  },

  async setPanelPrefill(text) { await voidInvoke('set_panel_prefill', { text: String(text || '') }); },

  async takePanelPrefill() { return tryInvoke('take_panel_prefill', undefined, null); },

  async registerHotkey(accel) { return invokeOr('register_hotkey', { accel }, false); },

  async getAutostart() { return tryInvoke('get_autostart', undefined, null); },

  async setAutostart(on) { return invokeOr('set_autostart', { on }, false); },

  async checkUpdate() {
    if (hasTauri) return await invoke('check_update');
    if (hasAndroid && window.PetBridge.checkUpdate) {
      return JSON.parse(window.PetBridge.checkUpdate());
    }
    return null;
  },

  async downloadUpdate() {
    if (hasTauri) return await invoke('download_update');
    if (hasAndroid && window.PetBridge.downloadUpdate) {
      return window.PetBridge.downloadUpdate();
    }
    return null;
  },

  async installUpdate(path) {
    if (hasTauri) return await invoke('install_update', { path });
    if (hasAndroid && window.PetBridge.installUpdate) {
      return window.PetBridge.installUpdate(path || '');
    }
  },

  charProtocolBase() {
    if (this.info && this.info.char_protocol_base) return this.info.char_protocol_base;
    return /Win/i.test((typeof navigator !== 'undefined' && navigator.platform) || '') ? 'http://petchar.localhost' : 'petchar://localhost';
  },

  async listCharacters() {
    if (hasTauri) return await invoke('list_characters');
    if (hasAndroid && window.PetBridge && window.PetBridge.listCharacters) {
      try { return JSON.parse(window.PetBridge.listCharacters()) || []; } catch (_) { return []; }
    }
    return [];
  },

  async importCharacterFolder() { return invokeOr('import_character_folder', undefined, null); },

  async importCharacterZip() {
    if (hasTauri) return await invoke('import_character_zip');
    if (hasAndroid && window.PetBridge && window.PetBridge.importCharacterZip) {
      return await runAndroidAsync(cbId => window.PetBridge.importCharacterZip(cbId));
    }
    return null;
  },

  async exportCharacterZip(charId) {
    if (hasAndroid && window.PetBridge && window.PetBridge.exportCharacterZip) {
      return await runAndroidAsync(cbId => window.PetBridge.exportCharacterZip(String(charId || 'dazhuang'), cbId));
    }
    return null;
  },

  async createCharacter(name) { return invokeOr('create_character', { name }, null); },

  async pickActionFiles(multiple = true) { return invokeOr('pick_action_files', { multiple: !!multiple }, []); },

  async upsertCharacterAction({ charId, action, frameSources = [], closedSource = null, projectileSource = null, bindingsPatch = null }) {
    if (hasTauri) {
      return await invoke('upsert_character_action', {
        charId, action, frameSources, closedSource, projectileSource, bindingsPatch
      });
    }
    return null;
  },

  async deleteCharacterAction(charId, actionId) {
    if (hasTauri) return await invoke('delete_character_action', { charId, actionId });
    return androidJsonCall('deleteCharacterAction', [String(charId || ''), String(actionId || '')], null);
  },

  async saveCharacterManifest(charId, manifest) {
    if (hasTauri) return await invoke('save_character_manifest', { charId, manifest });
    return androidJsonCall('saveCharacterManifest', [String(charId || ''), JSON.stringify(manifest || {})], null);
  },

  async setPanelTitle(title) { return invokeOr('set_panel_title', { title: String(title || '') }, undefined); },

  async saveCharacterAsset(charId, relPath, bytes, emitEvent = true) {
    if (hasAndroid && window.PetBridge && (window.PetBridge.saveCharacterAssetBegin || window.PetBridge.saveCharacterAsset)) {
      const MAX_ANDROID_ASSET_BYTES = 16 * 1024 * 1024;
      const CHUNK_BYTES = 384 * 1024; // 3 的倍数，避免分片 base64 出现中间 '=' 填充
      const SUB_SLICE = 0x2000;
      const buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
      if (!buf.byteLength) throw new Error('素材内容为空');
      if (buf.byteLength > MAX_ANDROID_ASSET_BYTES) {
        throw new Error('素材过大（安卓端上限 16MB），请压缩后或改用 ZIP 导入');
      }
      const encodeB64 = view => {
        let bin = '';
        for (let i = 0; i < view.length; i += SUB_SLICE) {
          bin += String.fromCharCode.apply(null, view.subarray(i, i + SUB_SLICE));
        }
        return btoa(bin);
      };
      const cid = String(charId || '');
      const rel = String(relPath || '');
      const parseRes = parseAndroidJson;
      if (window.PetBridge.saveCharacterAssetBegin
          && window.PetBridge.saveCharacterAssetChunk
          && window.PetBridge.saveCharacterAssetCommit) {
        parseRes(window.PetBridge.saveCharacterAssetBegin(cid, rel));
        try {
          for (let offset = 0; offset < buf.byteLength; offset += CHUNK_BYTES) {
            const chunk = buf.subarray(offset, Math.min(offset + CHUNK_BYTES, buf.byteLength));
            parseRes(window.PetBridge.saveCharacterAssetChunk(cid, rel, encodeB64(chunk)));
            if (offset + CHUNK_BYTES < buf.byteLength) {
              await new Promise(resolve => setTimeout(resolve, 0));
            }
          }
          return parseRes(window.PetBridge.saveCharacterAssetCommit(cid, rel));
        } catch (err) {
          if (window.PetBridge.saveCharacterAssetAbort) {
            try { window.PetBridge.saveCharacterAssetAbort(cid, rel); } catch (_) { /* 清理失败忽略 */ }
          }
          throw err;
        }
      }
      return parseRes(window.PetBridge.saveCharacterAsset(cid, rel, encodeB64(buf)));
    }
    if (hasTauri) {
      const buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
      return await invoke('save_character_asset', buf, {
        headers: {
          'x-char-id': encodeURIComponent(String(charId || '')),
          'x-rel-path': encodeURIComponent(String(relPath || '')),
          'x-emit-event': emitEvent ? '1' : '0'
        }
      });
    }
    return null;
  },

  async deleteCharacterAsset(charId, relPath, emitEvent = true) {
    if (hasTauri) {
      return await invoke('delete_character_asset', { charId, relPath, emitEvent: !!emitEvent });
    }
    // 安卓角色助手保存时删待删素材（feed7 补桥，此前恒 null 静默不删）
    return androidJsonCall('deleteCharacterAsset',
      [String(charId || ''), String(relPath || '')], null);
  },

  async renameCharacter(charId, name) {
    if (hasTauri) return await invoke('rename_character', { charId, name });
    return androidJsonCall('renameCharacter', [String(charId || ''), String(name || '')], null);
  },

  async deleteCharacter(charId) {
    if (hasTauri) return await invoke('delete_character', { charId });
    return androidJsonCall('deleteCharacter', [String(charId || '')], undefined);
  },

  async resetBuiltinCharacter() {
    if (hasTauri) return await invoke('reset_builtin_character');
    return androidJsonCall('resetBuiltinCharacter', [], undefined);
  },

  async openCharactersDir() { return invokeOr('open_characters_dir', undefined, undefined); },

  async getExportDir() { return invokeOr('get_export_dir', undefined, ''); },

  async setExportDir(dir) { return invokeOr('set_export_dir', { dir: String(dir || '') }, ''); },

  async pickExportDir() { return invokeOr('pick_export_dir', undefined, null); },

  async saveExportFile({ defaultName, filterName = '文件', filterExts = [], bytes }) {
    if (!hasTauri) return null;
    const buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const exts = Array.isArray(filterExts) ? filterExts.join(',') : '';
    return await invoke('save_export_file', buf, {
      headers: {
        'x-default-name': encodeURIComponent(String(defaultName || 'export.bin')),
        'x-filter-name': encodeURIComponent(String(filterName || '文件')),
        'x-filter-exts': encodeURIComponent(exts)
      }
    });
  },

  async openCalibrator(charId = null) {
    if (hasTauri) return await invoke('open_calibrator', { charId });
    if (hasAndroid && window.PetBridge && window.PetBridge.openCalibrator) {
      // 安卓全屏 WebView Activity 打开角色助手，返回键关闭回面板（feed7）
      return window.PetBridge.openCalibrator(String(charId || ''));
    }
    throw new Error('当前环境不支持打开角色助手');
  },

  async destroyCalibrator(gen = null) {
    if (hasTauri) {
      const args = Number.isFinite(gen) ? { gen } : {};
      return await invoke('destroy_calibrator', args);
    }
    if (hasAndroid && window.PetBridge && window.PetBridge.closePanel) {
      return window.PetBridge.closePanel();
    }
  },

  async quit() {
    if (hasTauri) return await invoke('quit_app');
    if (hasAndroid && window.PetBridge.quit) return window.PetBridge.quit();
  },

  async proxyFetch(url, { maxBytes = 64 * 1024 * 1024, timeoutMs = 30000 } = {}) {
    const clean = String(url || '').trim();
    const mkErrResp = status => ({
      ok: false,
      status,
      headers: { get: () => null },
      body: null,
      async arrayBuffer() { return new ArrayBuffer(0); }
    });
    const mkOkResp = bytes => ({
      ok: true,
      status: 200,
      headers: { get: () => null },
      body: null,
      async arrayBuffer() {
        return bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
          ? bytes.buffer
          : bytes.slice().buffer;
      }
    });
    if (hasTauri) {
      try {
        const res = await invoke('proxy_fetch', {
          url: clean,
          maxBytes: Math.min(256 * 1024 * 1024, Math.max(1, Math.round(maxBytes))),
          timeoutMs: Math.min(120000, Math.max(1000, Math.round(timeoutMs)))
        });
        const bytes = res instanceof Uint8Array
          ? res
          : (res instanceof ArrayBuffer ? new Uint8Array(res) : new Uint8Array(res || []));
        return mkOkResp(bytes);
      } catch (err) {
        const msg = String(err && err.message ? err.message : err);
        const m = msg.match(/^HTTP (\d{3})$/);
        if (m) return mkErrResp(Number(m[1]));
        throw err;
      }
    }
    if (hasAndroid && window.PetBridge && window.PetBridge.proxyFetch && maxBytes <= 16 * 1024 * 1024) {
      try {
        const cap = Math.min(16 * 1024 * 1024, Math.max(1, Math.round(maxBytes)));
        const tmo = Math.min(120000, Math.max(1000, Math.round(timeoutMs)));
        const res = await runAndroidAsync(cbId => window.PetBridge.proxyFetch(clean, cap, tmo, cbId), tmo + 5000);
        const bin = atob((res && res.b64) || '');
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return mkOkResp(bytes);
      } catch (err) {
        const msg = String(err && err.message ? err.message : err);
        const m = msg.match(/^HTTP (\d{3})$/);
        if (m) return mkErrResp(Number(m[1]));
        throw err;
      }
    }
    return fetch(clean);
  },

  fetchWithProxy(url, opts = {}) {
    const clean = String(url || '').trim();
    if (isRemoteProxyUrl(clean) && (hasTauri || (hasAndroid && window.PetBridge && window.PetBridge.proxyFetch))) {
      return this.proxyFetch(clean, opts);
    }
    return fetch(clean, opts);
  },

  // ---------- 小窗/日志直连收敛（stash32） ----------
  // 调试日志：非桌面 no-op，失败不抛不留 unhandled rejection
  debugLog(msg) {
    if (!hasTauri) return;
    try {
      const p = invoke('debug_log', { msg: String(msg) });
      if (p && p.catch) p.catch(() => {});
    } catch (e) { /* 忽略 */ }
  },

  // 当前窗口原生拖动（暂存抽屉标题栏）
  async startWindowDrag() {
    const win = TAURI && TAURI.window && TAURI.window.getCurrentWindow
      ? TAURI.window.getCurrentWindow() : null;
    if (win && win.startDragging) await win.startDragging();
  },

  // 截图钉图小窗（pin.js）
  async pinTake() { return invokeOr('pin_take', undefined, null); },
  async pinZoom(dir) { await voidInvoke('pin_zoom', { dir }); },
  async pinClose() { await voidInvoke('pin_close', undefined); },

  // 飞袜小窗（sock.js）：move/hide 带代次 gen，Rust 侧忽略过期 gen
  sockWindowMove(cx, cy, gen) {
    if (!hasTauri) return;
    invoke('sock_move', { cx, cy, gen }).catch(() => {});
  },
  sockWindowHide(gen) {
    if (!hasTauri) return;
    invoke('sock_hide', { gen }).catch(() => {});
  },
  async sockTakePending() { return invokeOr('sock_take_pending', undefined, null); },
  async sockTakePreload() { return invokeOr('sock_take_preload', undefined, null); },

  version() {
    return (this.info && this.info.version) || 'preview';
  },

  isDesktop() { return this.platform === 'desktop'; },
  isAndroid() { return this.platform === 'android'; }
};

if (typeof globalThis !== 'undefined') {
  globalThis.__deskboyProxyFetch = (url, opts) => {
    if (isRemoteProxyUrl(url)
      && (hasTauri || (hasAndroid && window.PetBridge && window.PetBridge.proxyFetch))) {
      return bridge.proxyFetch(url, opts);
    }
    return null;
  };
}
