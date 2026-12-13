// 平台桥：桌面端走 Tauri 命令，安卓走原生悬浮窗桥，浏览器用于开发预览
const TAURI = window.__TAURI__;
const hasTauri = !!(TAURI && TAURI.core && TAURI.core.invoke);
const hasAndroid = !!(window.PetBridge && window.PetBridge.getEnv);

const listeners = new Map();

function dispatch(name, payload) {
  for (const cb of listeners.get(name) || []) {
    try { cb(payload); } catch (e) { console.error(e); }
  }
}

if (hasAndroid) {
  window.__petEmit = json => {
    try {
      const msg = JSON.parse(json);
      dispatch(msg.event, msg.payload);
    } catch (e) { console.error(e); }
  };
}

export const bridge = {
  platform: hasTauri ? 'desktop' : hasAndroid ? 'android' : 'browser',
  info: null,

  async init() {
    if (this._inited) return this.info;
    this._inited = true;
    if (hasTauri) {
      this.info = await TAURI.core.invoke('get_env');
      for (const ev of ['seat', 'hover', 'key', 'volume', 'audio', 'clip',
        'fullscreen', 'panel-open', 'panel-close', 'update-progress',
        'panel-cmd', 'hotkey', 'drag-state', 'window-sync']) {
        await TAURI.event.listen(ev, e => dispatch(ev, e.payload));
      }
    } else if (hasAndroid) {
      this.info = JSON.parse(window.PetBridge.getEnv());
      for (const ev of ['seat', 'hover', 'key', 'volume', 'audio', 'clip',
        'fullscreen', 'panel-open', 'panel-close', 'update-progress',
        'panel-cmd', 'hotkey', 'drag-state', 'window-sync']) {
        // 安卓事件由原生通过 __petEmit 推送，无需订阅
      }
    } else {
      const cfg = localStorage.getItem('pet.ini') || '';
      this.info = { version: '2.0.0-dev', platform: 'browser', config: cfg };
    }
    return this.info;
  },

  on(event, cb) {
    if (!listeners.has(event)) listeners.set(event, []);
    listeners.get(event).push(cb);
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
      // 同页面内广播（安卓 / 浏览器）
      dispatch(event, payload);
      if (event === 'panel-cmd') dispatch('panel-cmd', payload);
    }
  },

  async loadConfig() {
    if (hasTauri) return await TAURI.core.invoke('load_config');
    if (hasAndroid) return window.PetBridge.loadConfig();
    return localStorage.getItem('pet.ini') || '';
  },

  async saveConfig(text) {
    if (hasTauri) return await TAURI.core.invoke('save_config', { text });
    if (hasAndroid) return window.PetBridge.saveConfig(text);
    localStorage.setItem('pet.ini', text);
  },

  async setWindowRect(x, y, w, h) {
    if (hasTauri) {
      return await TAURI.core.invoke('set_window_rect', { x, y, w, h });
    }
    if (hasAndroid && window.PetBridge.setWindowRect) {
      window.PetBridge.setWindowRect(x | 0, y | 0, w | 0, h | 0);
    }
  },

  async getLayout() {
    if (hasTauri) return await TAURI.core.invoke('get_layout');
    if (hasAndroid && window.PetBridge.getScreen) {
      // 悬浮窗自身只有桌宠那么大，不能用窗口尺寸当屏幕尺寸，
      // 否则拖拽范围会被压在一个小格子里
      try {
        const s = JSON.parse(window.PetBridge.getScreen());
        if (s && s.w > 0 && s.h > 0) {
          return { x: 0, y: 0, w: s.w, h: s.h, scale: 1,
            work: { x: 0, y: 0, w: s.w, h: s.h },
            monitors: [{ x: 0, y: 0, w: s.w, h: s.h,
              work_x: 0, work_y: 0, work_w: s.w, work_h: s.h,
              scale: 1, dpr: window.devicePixelRatio || 1, primary: true }] };
        }
      } catch (e) { /* 忽略，退回窗口尺寸 */ }
    }
    return { x: 0, y: 0, w: window.innerWidth, h: window.innerHeight, scale: 1,
      work: { x: 0, y: 0, w: window.innerWidth, h: window.innerHeight },
      monitors: [{ x: 0, y: 0, w: window.innerWidth, h: window.innerHeight,
        work_x: 0, work_y: 0, work_w: window.innerWidth, work_h: window.innerHeight,
        scale: 1, dpr: window.devicePixelRatio || 1, primary: true }] };
  },

  async setHitMask(w, h, cells) {
    if (hasTauri) {
      return await TAURI.core.invoke('set_hit_mask', { w, h, cells: Array.from(cells) });
    }
    if (hasAndroid && window.PetBridge.setHitMask) {
      window.PetBridge.setHitMask(w | 0, h | 0, String.fromCharCode(...cells));
    }
  },

  async setIgnoreCursor(ignore) {
    if (hasTauri) return await TAURI.core.invoke('set_ignore_cursor', { ignore });
  },

  async setDragging(on) {
    if (hasTauri) return await TAURI.core.invoke('set_dragging', { on });
  },

  async showPet(show) {
    if (hasTauri) return await TAURI.core.invoke('show_pet', { show });
    if (hasAndroid && window.PetBridge.showPet) window.PetBridge.showPet(!!show);
  },

  async cursorPos() {
    if (!hasTauri) return null;
    try { return await TAURI.core.invoke('cursor_pos'); } catch (e) { return null; }
  },

  async sockStart(x0, y0, tx, ty, scale, skin, sockBlack) {
    if (!hasTauri) return;
    try {
      await TAURI.core.invoke('sock_start',
        { x0, y0, tx, ty, scale, skin, sockBlack: !!sockBlack });
    } catch (e) { /* 忽略 */ }
  },

  async sockHide() {
    if (!hasTauri) return;
    try { await TAURI.core.invoke('sock_hide'); } catch (e) { /* 忽略 */ }
  },

  async openPanel(page = 'home') {
    if (hasTauri) return await TAURI.core.invoke('open_panel', { page });
    if (hasAndroid && window.PetBridge.openPanel) window.PetBridge.openPanel(page);
    else dispatch('panel-open', { page });
  },

  async closePanel() {
    if (hasTauri) return await TAURI.core.invoke('close_panel');
    if (hasAndroid && window.PetBridge.closePanel) window.PetBridge.closePanel();
    else dispatch('panel-close', {});
  },

  async registerHotkey(accel) {
    if (hasTauri) return await TAURI.core.invoke('register_hotkey', { accel });
    return false;
  },

  async setAutostart(on) {
    if (hasTauri) return await TAURI.core.invoke('set_autostart', { on });
    return false;
  },

  async checkUpdate() {
    if (hasTauri) return await TAURI.core.invoke('check_update');
    if (hasAndroid && window.PetBridge.checkUpdate) {
      return JSON.parse(window.PetBridge.checkUpdate());
    }
    return null;
  },

  async downloadUpdate() {
    if (hasTauri) return await TAURI.core.invoke('download_update');
    if (hasAndroid && window.PetBridge.downloadUpdate) {
      return window.PetBridge.downloadUpdate();
    }
    return null;
  },

  async installUpdate(path) {
    if (hasTauri) return await TAURI.core.invoke('install_update', { path });
    if (hasAndroid && window.PetBridge.installUpdate) {
      return window.PetBridge.installUpdate(path || '');
    }
  },

  async quit() {
    if (hasTauri) return await TAURI.core.invoke('quit_app');
    if (hasAndroid && window.PetBridge.quit) return window.PetBridge.quit();
  },

  version() {
    return (this.info && this.info.version) || '2.0.0';
  },

  isDesktop() { return this.platform === 'desktop'; },
  isAndroid() { return this.platform === 'android'; }
};
