// 设置面板：首页 / 动作 / 外观 / 提醒 / 设置 / 帮助
import { bridge } from './bridge.js';
import {
  loadConfig, ACTIONS, NO_LOOP, actionLabel, fmtDuration,
  SKINS, todayStr
} from './config.js';

const PAGES = [
  ['home', '首页'], ['actions', '动作'], ['look', '外观'],
  ['remind', '提醒'], ['setup', '设置'], ['help', '帮助']
];

let cfg = null;
let rootEl = null;
let page = 'home';
let embedded = false;
let updateInfo = null;
let updateState = '';
let updateProgressPct = 0;
let remindPrefill = '';
let saveTimer = 0;
let toastTimer = 0;
let captureHotkey = false;
let hotkeyHandler = null;
let appliedWaiters = [];

function cancelHotkeyCapture() {
  if (hotkeyHandler) {
    document.removeEventListener('keydown', hotkeyHandler, true);
    hotkeyHandler = null;
  }
  captureHotkey = false;
}

const availKeys = () => ACTIONS.map(a => a[0]).filter(k => !NO_LOOP.includes(k));
const esc = s => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

function fmtDue(due) {
  const d = new Date(due * 1000);
  const p = n => String(n).padStart(2, '0');
  const today = todayStr();
  const day = todayStr(d);
  const hm = `${p(d.getHours())}:${p(d.getMinutes())}`;
  if (day === today) return `今天 ${hm}`;
  return `${day.slice(5)} ${hm}`;
}

function defaultTimeValue(offsetMin = 10) {
  const d = new Date(Date.now() + offsetMin * 60000);
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export async function initPanel(container, opts = {}) {
  rootEl = container || document.getElementById('panel-root');
  embedded = !!opts.embedded;
  rootEl.classList.toggle('embedded', embedded);
  if (embedded) rootEl.hidden = true;
  const env = await bridge.init();
  const text = env && env.config !== undefined ? env.config : await bridge.loadConfig();
  cfg = loadConfig(text, availKeys());
  await render();
  bridge.on('panel-open', p => {
    if (embedded) rootEl.hidden = false;
    page = (p && p.page) || 'home';
    reload().then(render);
  });
  bridge.on('panel-close', () => {
    cancelHotkeyCapture();
    if (embedded) rootEl.hidden = true;
  });
  bridge.on('panel-cmd', p => {
    if (!p) return;
    if (p.cmd === 'applied') {
      const waiters = appliedWaiters;
      appliedWaiters = [];
      waiters.forEach(fn => fn());
    } else if (p.cmd === 'prefill-remind') {
      remindPrefill = p.text || '';
      switchPage('remind');
    }
  });
  bridge.on('update-progress', p => {
    if (!p) return;
    updateProgressPct = p.total ? Math.min(100, p.received / p.total * 100) : 0;
    const bar = document.getElementById('up-bar');
    if (bar) bar.style.width = updateProgressPct.toFixed(1) + '%';
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !captureHotkey) bridge.closePanel();
  });
}

async function reload() {
  try {
    const text = await bridge.loadConfig();
    cfg = loadConfig(text, availKeys());
  } catch (e) { /* 忽略读取失败 */ }
}

function toast(msg) {
  let el = document.getElementById('toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    el.className = 'toast';
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 1800);
}

function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, 350);
}

// 换肤/换袜子这类“原版点了就立刻变”的操作跳过防抖，立即下发
function saveNow() {
  clearTimeout(saveTimer);
  save();
}

function waitApplied(timeout = 2500) {
  return new Promise(resolve => {
    appliedWaiters.push(resolve);
    setTimeout(resolve, timeout);
  });
}

async function save() {
  try {
    const keep = ['scale', 'loop', 'action_order', 'seq', 'follow', 'pin', 'clip',
      'music', 'remember', 'skin', 'sock_black', 'hide_key',
      'update_url', 'autostart', 'backlight', 'music_peak', 'right_click'];
    const pet = {};
    for (const k of keep) pet[k] = cfg.pet[k];
    const wait = waitApplied();
    await bridge.emit('panel-cmd', {
      cmd: 'apply',
      patch: { pet, reminders: cfg.reminders, nextRemindId: cfg.nextRemindId }
    });
    await wait;
  } catch (e) {
    toast('保存失败：' + e);
  }
}

function switchPage(p) {
  cancelHotkeyCapture();
  page = p;
  render();
}

async function render() {
  if (!cfg) return;
  const v = bridge.version();
  const verText = `全平台版 v${v}`;
  rootEl.innerHTML = `
    <div class="card">
      <div class="header" ${embedded ? '' : 'data-tauri-drag-region'}>
        <img class="avatar" src="assets/51eae148.png" alt="">
        <div>
          <div class="title">大壮</div>
          <div class="sub">${embedded ? '安卓悬浮桌宠' : verText}</div>
        </div>
        <div class="spacer"></div>
        <button class="icon-btn" id="btn-close" title="关闭">✕</button>
      </div>
      <div class="nav">${PAGES.map(([k, n]) =>
        `<button class="${k === page ? 'active' : ''}" data-page="${k}">${n}</button>`).join('')}</div>
      <div class="content" id="content"></div>
      <div class="footer"><span class="chip">${embedded ? 'Android' : (window.__TAURI__ ? 'Desktop' : 'Preview')}</span><span>${verText}</span></div>
    </div>`;

  rootEl.querySelectorAll('.nav button').forEach(btn => {
    btn.addEventListener('click', () => switchPage(btn.dataset.page));
  });
  rootEl.querySelector('#btn-close').addEventListener('click', () => {
    // 安卓悬浮窗是整屏窗口，必须走原生关闭，否则窗口不会还原成桌宠尺寸，
    // 整块屏幕都会卡住（不能滑动、不能切换应用）
    bridge.closePanel();
  });

  const content = rootEl.querySelector('#content');
  const build = {
    home: renderHome, actions: renderActions, look: renderLook,
    remind: renderRemind, setup: renderSetup, help: renderHelp
  }[page] || renderHome;
  const view = build();
  content.innerHTML = view.html();
  view.bind(content);
}

const switchHtml = (on, tag) =>
  `<button class="switch ${on ? 'on' : ''}" data-tag="${tag}"></button>`;

function bindSwitches(scope, onChange) {
  scope.querySelectorAll('.switch').forEach(el => {
    el.addEventListener('click', () => {
      const tag = el.dataset.tag;
      const val = !el.classList.contains('on');
      el.classList.toggle('on', val);
      onChange(tag, val);
    });
  });
}

// ---------------- 首页 ----------------
function scaleRow(id) {
  const p = cfg.pet;
  return `
    <div class="row"><div class="grow">
      <div class="label">桌宠大小</div>
      <div class="slider-row">
        <input type="range" id="${id}" min="15" max="400" value="${Math.round(p.scale * 100)}">
        <span class="chip" id="${id}-label">${Math.round(p.scale * 100)}%</span>
      </div>
    </div></div>`;
}

function bindScaleRow(scope, id) {
  const range = scope.querySelector('#' + id);
  const label = scope.querySelector('#' + id + '-label');
  if (!range) return;
  range.addEventListener('input', () => {
    label.textContent = range.value + '%';
    cfg.pet.scale = Number(range.value) / 100;
  });
  range.addEventListener('change', () => save());
}

function renderHome() {
  const mobile = bridge.isAndroid();
  return {
    html() {
      const p = cfg.pet, st = cfg.stat;
      // 安卓：配置项固定在首页最上方，打开面板就能看到，不需要长按；
      // 采用紧凑两列布局，小屏、横屏都不会撑出屏幕
      const mobileCfg = mobile ? `
      <div class="section">
        <div class="section-title">桌宠设置</div>
        ${scaleRow('mob-scale')}
        <div class="grid2">
          <div class="row"><div class="grow"><div class="label">顺序播放</div></div>${switchHtml(!!p.seq, 'seq')}</div>
          <div class="row"><div class="grow"><div class="label">长按面板</div></div>${switchHtml(p.right_click !== 0, 'right_click')}</div>
          <div class="row"><div class="grow"><div class="label">剪贴板</div></div>${switchHtml(!!p.clip, 'clip')}</div>
          <div class="row"><div class="grow"><div class="label">听歌检测</div></div>${switchHtml(!!p.music, 'music')}</div>
          <div class="row"><div class="grow"><div class="label">记住位置</div></div>${switchHtml(!!p.remember, 'remember')}</div>
        </div>
        <div class="hint">拖动滑杆调整桌宠大小，松手后窗口会按新尺寸贴回原位。</div>
      </div>` : '';
      const deskCfg = mobile ? '' : `
      <div class="section">
        <div class="section-title">桌面端</div>
        <div class="row"><div class="grow"><div class="label">右键菜单</div><div class="desc">右键角色打开这个设置面板</div></div>${switchHtml(p.right_click !== 0, 'right_click')}</div>
        <div class="row"><div class="grow"><div class="label">跟随窗口</div><div class="desc">自动坐到前台窗口上边缘</div></div>${switchHtml(!!p.follow, 'follow')}</div>
        <div class="row"><div class="grow"><div class="label">固定到窗体</div><div class="desc">固定后不再跟随窗口移动</div></div>${switchHtml(!!p.pin, 'pin')}</div>
        <div class="row"><div class="grow"><div class="label">剪贴板提醒</div><div class="desc">复制内容后点角色即可加提醒</div></div>${switchHtml(!!p.clip, 'clip')}</div>
        <div class="row"><div class="grow"><div class="label">听歌检测</div><div class="desc">扬声器出声时自动戴耳机（仅 Windows）</div></div>${switchHtml(!!p.music, 'music')}</div>
        <div class="row"><div class="grow"><div class="label">开机自启</div><div class="desc">登录系统后自动启动桌宠</div></div>${switchHtml(!!p.autostart, 'autostart')}</div>
      </div>`;
      return `
      ${mobileCfg}
      <div class="section">
        <div class="kv">
          <div class="box"><div class="k">当前动作</div><div class="v">${esc(actionLabel(p.action || 'glance'))}</div></div>
          <div class="box"><div class="k">今日陪伴</div><div class="v">${fmtDuration(st.secs || 0)}</div></div>
          <div class="box"><div class="k">摸头次数</div><div class="v">${st.touch | 0}</div></div>
          <div class="box"><div class="k">敲键次数</div><div class="v">${st.keys | 0}</div></div>
        </div>
      </div>
      ${mobile ? '' : `<div class="section">
        <div class="section-title">通用</div>
        <div class="row"><div class="grow"><div class="label">顺序播放</div><div class="desc">按动作列表顺序循环，关闭则随机</div></div>${switchHtml(!!p.seq, 'seq')}</div>
      </div>`}
      ${deskCfg}
      <div class="section">
        <div class="section-title">快捷操作</div>
        <div class="btn-row">
          <button class="btn" id="btn-hide">隐藏桌宠</button>
          <button class="btn" id="btn-update">检查更新</button>
          <button class="btn danger" id="btn-quit">退出程序</button>
        </div>
      </div>`;
    },
    bind(scope) {
      bindSwitches(scope, (tag, val) => {
        if (tag === 'autostart') {
          cfg.pet.autostart = val ? 1 : 0;
          bridge.setAutostart(val);
        } else {
          cfg.pet[tag] = val ? 1 : 0;
        }
        scheduleSave();
      });
      bindScaleRow(scope, 'mob-scale');
      scope.querySelector('#btn-hide').addEventListener('click', async () => {
        await bridge.emit('panel-cmd', { cmd: 'set-hidden', hidden: true });
        toast(embedded ? '已隐藏，可在 APP 首页重新显示' : `已隐藏，按快捷键 ${cfg.pet.hide_key || 'Ctrl+Alt+H'} 唤回`);
        setTimeout(() => bridge.closePanel(), 250);
      });
      scope.querySelector('#btn-update').addEventListener('click', () => switchPage('setup'));
      scope.querySelector('#btn-quit').addEventListener('click', async () => {
        await save();
        await bridge.emit('panel-cmd', { cmd: 'quit' });
      });
    }
  };
}

// ---------------- 动作 ----------------
function renderActions() {
  return {
    html() {
      const order = cfg.pet.action_order.length ? cfg.pet.action_order : availKeys();
      const loop = new Set(cfg.pet.loop);
      return `
      <div class="section">
        <div class="row"><div class="grow"><div class="label">顺序播放</div>
          <div class="desc">按下面的顺序依次播放</div></div>${switchHtml(!!cfg.pet.seq, 'seq')}</div>
        <div class="hint">勾选参与循环的动作，按住右侧把手可拖动排序。</div>
      </div>
      <div class="section list" id="act-list">
        ${order.map(k => `
          <div class="list-item" draggable="true" data-key="${k}">
            <span class="grip">≡</span>
            <label class="grow"><input type="checkbox" ${loop.has(k) ? 'checked' : ''} data-loop="${k}"> ${esc(actionLabel(k))}</label>
            <button class="btn ghost" data-preview="${k}" style="padding:4px 10px">预览</button>
          </div>`).join('')}
      </div>`;
    },
    bind(scope) {
      bindSwitches(scope, (tag, val) => { cfg.pet[tag] = val ? 1 : 0; scheduleSave(); });
      scope.querySelectorAll('input[data-loop]').forEach(el => {
        el.addEventListener('change', () => {
          const key = el.dataset.loop;
          const set = new Set(cfg.pet.loop);
          if (el.checked) set.add(key); else set.delete(key);
          cfg.pet.loop = cfg.pet.action_order.filter(k => set.has(k));
          if (!cfg.pet.loop.length) cfg.pet.loop = [key];
          scheduleSave();
        });
      });
      scope.querySelectorAll('[data-preview]').forEach(el => {
        el.addEventListener('click', () => {
          bridge.emit('panel-cmd', { cmd: 'preview', action: el.dataset.preview });
        });
      });
      const list = scope.querySelector('#act-list');
      let dragKey = null;
      list.querySelectorAll('.list-item').forEach(item => {
        item.addEventListener('dragstart', e => {
          dragKey = item.dataset.key;
          item.classList.add('dragging');
          e.dataTransfer.effectAllowed = 'move';
        });
        item.addEventListener('dragend', () => item.classList.remove('dragging'));
        item.addEventListener('dragover', e => e.preventDefault());
        item.addEventListener('drop', e => {
          e.preventDefault();
          const target = item.dataset.key;
          if (!dragKey || dragKey === target) return;
          const order = cfg.pet.action_order.slice();
          order.splice(order.indexOf(dragKey), 1);
          order.splice(order.indexOf(target), 0, dragKey);
          cfg.pet.action_order = order;
          const set = new Set(cfg.pet.loop);
          cfg.pet.loop = order.filter(k => set.has(k));
          save();
          render();
        });
      });
    }
  };
}

// ---------------- 外观 ----------------
function renderLook() {
  return {
    html() {
      const p = cfg.pet;
      return `
      <div class="section">
        <div class="section-title">皮肤</div>
        <div class="skin-cards">
          ${SKINS.map(([k, name]) => `
            <div class="skin-card ${p.skin === k ? 'active' : ''}" data-skin="${k}">
              <img src="assets/${k === 'summer' ? (p.sock_black ? 'summer/black_socks/' : 'summer/') : (p.sock_black ? 'black_socks/' : '')}e444b9ae.png" alt="">
              ${esc(name)}
            </div>`).join('')}
        </div>
      </div>
      <div class="section">
        <div class="section-title">${p.skin === 'summer' ? '服装颜色' : '袜子颜色'}</div>
        <div class="row"><div class="grow"><div class="label">颜色</div></div>
          <div class="seg" id="sock-seg">
            <button data-v="0" class="${p.sock_black ? '' : 'active'}">白色</button>
            <button data-v="1" class="${p.sock_black ? 'active' : ''}">黑色</button>
          </div>
        </div>
      </div>
      <div class="section">
        <div class="section-title">大小</div>
        ${bridge.isAndroid() ? '<div class="hint">安卓端的缩放统一在「首页 → 移动端」里调整。</div>'
          : scaleRow('look-scale') + '<div class="hint">也可以在桌宠上按住 Ctrl 滚动鼠标滚轮缩放。</div>'}
      </div>`;
    },
    bind(scope) {
      scope.querySelectorAll('[data-skin]').forEach(el => {
        el.addEventListener('click', () => {
          if (cfg.pet.skin === el.dataset.skin) return;   // 同皮肤直接忽略，与原版一致
          cfg.pet.skin = el.dataset.skin;
          saveNow();
          render();
        });
      });
      scope.querySelectorAll('#sock-seg button').forEach(el => {
        el.addEventListener('click', () => {
          const v = Number(el.dataset.v);
          if (!!cfg.pet.sock_black === !!v) return;
          cfg.pet.sock_black = v;
          saveNow();
          render();
        });
      });
      bindScaleRow(scope, 'look-scale');
    }
  };
}

// ---------------- 提醒 ----------------
function renderRemind() {
  return {
    html() {
      const list = cfg.reminders.slice().sort((a, b) => a.due - b.due);
      return `
      <div class="section">
        <div class="section-title">新建提醒</div>
        <textarea class="input" id="rem-text" placeholder="提醒内容，例如：起来喝水">${esc(remindPrefill)}</textarea>
        <div style="display:flex;gap:8px;margin-top:8px;align-items:center">
          <input class="input" type="datetime-local" id="rem-due" value="${defaultTimeValue()}" style="flex:1">
          <label style="display:flex;align-items:center;gap:6px;font-size:12px;white-space:nowrap">
            <input type="checkbox" id="rem-daily"> 每日
          </label>
          <button class="btn primary" id="rem-add">添加</button>
        </div>
      </div>
      <div class="section">
        <div class="section-title">提醒列表</div>
        <div class="list" id="rem-list">
          ${list.length ? list.map(r => `
            <div class="list-item">
              <div class="grow" title="${esc(r.text)}">${esc(r.text)}</div>
              ${r.daily ? '<span class="chip">每日</span>' : ''}
              <span style="font-size:11px;color:#64748b;white-space:nowrap">${fmtDue(r.due)}</span>
              <button class="icon-btn" data-del="${r.id}" title="删除">✕</button>
            </div>`).join('') : '<div class="hint">暂无提醒。到点后大壮会举牌提醒，超时会扔袜子。</div>'}
        </div>
      </div>
      <div class="section">
        <div class="section-title">批量添加</div>
        <textarea class="input" id="batch-text"
          placeholder="每行一条，可用 | ｜ , ， 追加时间，例如：&#10;喝水 | 10:30&#10;开会 | 14:00&#10;站起来活动"></textarea>
        <div style="display:flex;gap:8px;margin-top:8px;align-items:center">
          <input class="input" type="time" id="batch-time" value="10:00" style="flex:1">
          <button class="btn" id="batch-add">批量添加（最多 10 条）</button>
        </div>
        <div class="hint">未写时间的行使用左侧默认时间；已过时间的行顺延到明天。</div>
      </div>`;
    },
    bind(scope) {
      briefly(scope, 'remind');
      scope.querySelector('#rem-add').addEventListener('click', () => {
        const text = scope.querySelector('#rem-text').value.trim();
        const dueStr = scope.querySelector('#rem-due').value;
        const daily = scope.querySelector('#rem-daily').checked;
        if (!text) return toast('请填写提醒内容');
        const due = dueStr ? Date.parse(dueStr) / 1000 : NaN;
        if (!Number.isFinite(due)) return toast('请选择提醒时间');
        addReminder(text, due, daily);
        remindPrefill = '';
        save().then(render);
      });
      scope.querySelectorAll('[data-del]').forEach(el => {
        el.addEventListener('click', () => {
          cfg.reminders = cfg.reminders.filter(r => r.id !== el.dataset.del);
          save().then(render);
        });
      });
      scope.querySelector('#batch-add').addEventListener('click', () => {
        const raw = scope.querySelector('#batch-text').value || '';
        const fallback = scope.querySelector('#batch-time').value || '10:00';
        let added = 0;
        for (const line of raw.split(/\r?\n/)) {
          if (added >= 10) break;
          const row = line.trim();
          if (!row) continue;
          const parts = row.split(/[|｜,，]/).map(s => s.trim()).filter(Boolean);
          let text = row, timeStr = fallback;
          if (parts.length >= 2) {
            const last = parts[parts.length - 1];
            if (/^\d{1,2}:\d{2}$/.test(last) ||
              /^\d{4}-\d{2}-\d{2}[ T]\d{1,2}:\d{2}$/.test(last)) {
              timeStr = last;
              text = parts.slice(0, -1).join('，');
            }
          }
          const due = parseTimeText(timeStr);
          if (!Number.isFinite(due)) continue;
          addReminder(text, due, false);
          added++;
        }
        if (added) {
          save().then(render);
          toast(`已添加 ${added} 条提醒`);
        } else {
          toast('没有可添加的内容');
        }
      });
    }
  };
}

function briefly(scope, pageName) {
  // 占位：为提醒页预留滚动位置等行为
  if (pageName === 'remind') {
    const ta = scope.querySelector('#rem-text');
    if (ta) ta.scrollIntoView({ block: 'nearest' });
  }
}

function parseTimeText(s) {
  const now = new Date();
  const m = String(s).match(/^(\d{1,2}):(\d{2})$/);
  if (m) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate(),
      Number(m[1]), Number(m[2]), 0, 0);
    if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
    return d.getTime() / 1000;
  }
  const full = String(s).match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})$/);
  if (full) {
    const d = new Date(Number(full[1]), Number(full[2]) - 1, Number(full[3]),
      Number(full[4]), Number(full[5]), 0, 0);
    return d.getTime() / 1000;
  }
  return NaN;
}

function addReminder(text, due, daily) {
  cfg.reminders.push({
    id: 'r' + cfg.nextRemindId++, due, text: String(text).slice(0, 200), daily: !!daily
  });
  cfg.reminders.sort((a, b) => a.due - b.due);
}

// ---------------- 设置 ----------------
function renderSetup() {
  return {
    html() {
      const p = cfg.pet;
      const v = bridge.version();
      return `
      <div class="section">
        <div class="section-title">在线更新</div>
        <div class="row"><div class="grow">
          <div class="label">当前版本 v${v}</div>
          <div class="desc" id="up-status">${updateState || '配置更新地址后可检查新版本'}</div>
        </div>
          <button class="btn primary" id="up-check">检查更新</button>
        </div>
        <div class="progress" id="up-progress" style="display:${updateState ? 'block' : 'none'}">
          <i id="up-bar" style="width:${updateProgressPct}%"></i>
        </div>
        <div id="up-actions" style="display:flex;gap:8px;margin-top:8px"></div>
        <div class="row" style="margin-top:8px">
          <div class="grow"><div class="label">更新地址</div>
            <div class="desc">自建服务器上的 latest.json 地址</div></div>
        </div>
        <input class="input left" id="up-url" placeholder="https://your-server.com/dazhuang/latest.json"
          value="${esc(p.update_url || '')}">
      </div>
      ${bridge.isAndroid() ? '' : `
      <div class="section">
        <div class="section-title">快捷键</div>
        <div class="row"><div class="grow"><div class="label">显示 / 隐藏桌宠</div>
          <div class="desc">点击右侧按钮后按下组合键</div></div>
          <input class="input" id="hotkey" readonly value="${esc(p.hide_key)}" style="width:130px">
          <button class="btn" id="hotkey-cap">${captureHotkey ? '请按组合键' : '修改'}</button>
        </div>
      </div>`}
      <div class="section">
        <div class="section-title">系统</div>
        ${bridge.isAndroid() ? '' : `<div class="row"><div class="grow"><div class="label">开机自启</div></div>${switchHtml(!!p.autostart, 'autostart')}</div>`}
        <div class="row"><div class="grow"><div class="label">退出程序</div>
          <div class="desc">关闭后会保存所有设置与提醒</div></div>
          <button class="btn danger" id="btn-quit">退出</button></div>
      </div>
      <div class="section">
        <div class="section-title">配置文件</div>
        <div class="hint">所有设置、统计与提醒统一保存在单个 pet.ini 中，可随程序一起拷贝迁移。</div>
      </div>`;
    },
    bind(scope) {
      bindSwitches(scope, (tag, val) => {
        cfg.pet[tag] = val ? 1 : 0;
        bridge.setAutostart(val);
        scheduleSave();
      });
      const url = scope.querySelector('#up-url');
      url.addEventListener('change', () => {
        cfg.pet.update_url = url.value.trim();
        save();
      });
      const status = scope.querySelector('#up-status');
      const actions = scope.querySelector('#up-actions');
      const bar = scope.querySelector('#up-progress');
      scope.querySelector('#up-check').addEventListener('click', async () => {
        cfg.pet.update_url = url.value.trim();
        await save();
        updateState = '正在检查更新…';
        updateProgressPct = 0;
        status.textContent = updateState;
        bar.style.display = 'block';
        actions.innerHTML = '';
        try {
          const info = await bridge.checkUpdate();
          updateInfo = info;
          if (!info) {
            updateState = '已是最新版本';
            status.textContent = updateState;
            bar.style.display = 'none';
            return;
          }
          updateState = `发现新版本 v${info.version}`;
          status.textContent = updateState;
          actions.innerHTML = `
            <button class="btn primary" id="up-dl">下载并安装</button>
            <button class="btn ghost" id="up-note">更新说明</button>`;
          const note = (info.notes || '').trim();
          scope.querySelector('#up-note').addEventListener('click', () => {
            toast(note || '该版本没有更新说明');
          });
          scope.querySelector('#up-dl').addEventListener('click', async () => {
            updateState = '正在下载…';
            status.textContent = updateState;
            try {
              const path = await bridge.downloadUpdate();
              updateState = '下载完成，正在启动安装…';
              status.textContent = updateState;
              await bridge.installUpdate(path);
            } catch (e) {
              updateState = '下载失败：' + e;
              status.textContent = updateState;
            }
          });
        } catch (e) {
          updateState = '检查失败：' + e;
          status.textContent = updateState;
          bar.style.display = 'none';
        }
      });
      const hk = scope.querySelector('#hotkey');
      const cap = scope.querySelector('#hotkey-cap');
      if (hk && cap) cap.addEventListener('click', () => {
        cancelHotkeyCapture();
        captureHotkey = true;
        cap.textContent = '请按组合键…';
        const onKey = async e => {
          e.preventDefault();
          e.stopPropagation();
          if (e.key === 'Escape') {
            cancelHotkeyCapture();
            cap.textContent = '修改';
            return;
          }
          const mods = [];
          if (e.ctrlKey) mods.push('Ctrl');
          if (e.altKey) mods.push('Alt');
          if (e.shiftKey) mods.push('Shift');
          if (e.metaKey) mods.push('Meta');
          const k = e.key;
          const isModOnly = ['Control', 'Alt', 'Shift', 'Meta'].includes(k);
          if (isModOnly) return;
          let name = k.length === 1 ? k.toUpperCase() : k;
          if (!mods.length) {
            toast('请至少包含一个修饰键');
            return;
          }
          const accel = [...mods, name].join('+');
          cancelHotkeyCapture();
          cap.textContent = '修改';
          const prev = cfg.pet.hide_key;
          const ok = await bridge.registerHotkey(accel);
          if (!ok) {
            hk.value = prev;
            toast('快捷键注册失败，可能已被系统或其它软件占用');
            return;
          }
          hk.value = accel;
          cfg.pet.hide_key = accel;
          save();
          toast('快捷键已更新：' + accel);
        };
        hotkeyHandler = onKey;
        document.addEventListener('keydown', onKey, true);
      });
      scope.querySelector('#btn-quit').addEventListener('click', async () => {
        await save();
        await bridge.emit('panel-cmd', { cmd: 'quit' });
      });
    }
  };
}

// ---------------- 帮助 ----------------
function renderHelp() {
  return {
    html() {
      return `
      <div class="section">
        <div class="section-title">基础操作</div>
        <div class="list">
          <div class="list-item"><div class="grow">拖动角色：移动到任意位置，快速甩出会抛出并落地翻滚</div></div>
          <div class="list-item"><div class="grow">右键角色：打开这个设置面板</div></div>
          <div class="list-item"><div class="grow">鼠标悬停 2 秒：害羞挠头</div></div>
          <div class="list-item"><div class="grow">Ctrl + 滚轮：缩放桌宠大小</div></div>
          <div class="list-item"><div class="grow">双击角色：取消正在展示的提醒</div></div>
          <div class="list-item"><div class="grow">快捷键 ${esc(cfg.pet.hide_key)}：显示 / 隐藏桌宠</div></div>
        </div>
      </div>
      <div class="section">
        <div class="section-title">平台说明</div>
        <div class="hint">
          Windows：支持跟随前台窗口、键盘打字互动、扬声器听歌检测、系统音量提示。<br>
          macOS：支持跟随前台窗口（需要在系统设置中授予辅助功能权限）、音量提示；系统限制无法监听全局键盘与扬声器内容。<br>
          Android：以悬浮窗运行，支持动作、拖拽、缩放、换肤与提醒；不支持跟随其它应用窗口与全局键盘监听。
        </div>
      </div>
      <div class="section">
        <div class="section-title">在线更新</div>
        <div class="hint">在「设置」页填写自建服务器的 latest.json 地址即可检查更新。更新包会校验 SHA256，下载完成后自动启动安装程序。</div>
      </div>`;
    },
    bind() {}
  };
}

if (document.body.classList.contains('panel-page')) {
  initPanel(document.getElementById('panel-root'), { embedded: false });
}
