// 暂存抽屉（独立小窗，贴大壮侧边）：全部/文字/图片，点条目复制回剪贴板并关闭。
// 关闭时清空 DOM 释放缩略图内存；列表数据只在打开期间持有。
import { bridge } from './bridge.js';
import { filterStashItems, stashTimeLabel, selectAllStash, stashItemTitle } from './shared/stash_logic.js';
import { createStashDragState, bindStashDragOut, stashDragClickSuppressed, stashSelectClick } from './shared/stash_dom.js';
import { esc } from './shared/modal.js';

const root = document.getElementById('stash-root');
let items = [];
let listError = "";
let tab = 'all';
let vaultItems = null;
let vaultState = 'unknown'; // unknown=未向 Rust 校验（显示加载中）/ locked / unlocked；不得把 unknown 当锁定渲染
let sel = 0;
let picked = { selected: [], anchor: null }; // Ctrl/Shift 多选（stash9）
const dragState = createStashDragState(); // 拖出清理+误复制抑制（stash10）
let toastTimer = 0;
let preview = null; // stash22 抽屉内大图预览 { id, name, w, h, url }；null=未开，抽屉不退出

function toast(msg) {
  const el = root.querySelector('.toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 1400);
}

function visible() {
  return tab === 'vault' ? [] : filterStashItems(items, tab, '');
}

function vaultBody() {
  if (vaultState === 'unknown') return '<div class="empty">加载中…</div>';
  if (vaultState === 'locked' || vaultItems === null) {
    return `<div class="empty">密码本已锁定<br>
      <input id="vault-pw" type="password" placeholder="主密码" style="margin:10px 0;padding:7px 10px;border-radius:8px;border:1px solid #ccc;width:170px">
      <br><button id="vault-unlock" style="padding:7px 18px;border-radius:8px;border:0;background:#e8730c;color:#fff;cursor:pointer">解锁</button>
      <div id="vault-err" style="color:#c0392b;font-size:12px;margin-top:8px"></div>
      <div style="font-size:11.5px;margin-top:6px">忘主密码无法找回；首次使用到管理页设置</div></div>`;
  }
  if (!vaultItems.length) return '<div class="empty">密码本是空的<br>到管理页添加条目</div>';
  return vaultItems.map(it => `
    <div class="item vault" data-vid="${esc(it.id)}">
      <div class="body">
        <div class="text">${esc(it.name || '(未命名)')}</div>
        <div class="meta">${esc(it.account || '')} · 密码 ${'•'.repeat(Math.min(it.pw_len || 0, 16))}</div>
      </div>
      <div class="ops">
        <button data-vop="account" title="复制账号">账号</button>
        <button data-vop="password" title="复制密码">密码</button>
      </div>
    </div>`).join('');
}

async function refreshVault() {
  // 进入密码区/打开抽屉先清缓存并置 unknown：自动锁可能已到期，
  // 校验完成前既不显示旧明文、也不误报锁定（自动锁 0=免密进入，
  // Rust 凭本机凭据自动解锁，首进/重启都直接看到条目，stash19/20）
  vaultState = 'unknown'; vaultItems = null;
  if (tab === 'vault') render();
  let st = await bridge.vaultStatus();
  if (!st.exists) { // 抽屉刚建窗 invoke 可能未就绪误报不存在，稍后重试一次再定性
    await new Promise(r => setTimeout(r, 300));
    st = await bridge.vaultStatus();
  }
  if (!st.exists || !st.unlocked) { vaultState = 'locked'; vaultItems = null; render(); return; }
  const data = await bridge.vaultList();
  if (!data) { vaultState = 'locked'; vaultItems = null; render(); return; }
  vaultState = 'unlocked';
  vaultItems = data.items || [];
  render();
}

function render() {
  const prevScroll = root.querySelector('#list')?.scrollTop || 0;
  const list = visible();
  if (sel >= list.length) sel = Math.max(0, list.length - 1);
  const textN = items.filter(i => i.kind === 'text').length;
  const imgN = items.filter(i => i.kind === 'image').length;
  let body = '';
  if (tab === 'vault') {
    body = vaultBody();
  } else if (!list.length) {
    body = `<div class="empty">暂存箱是空的<br>复制文字或图片会自动存进来<br>也可以把图片文件拖到大壮身上</div>`;
  } else if (tab === 'image') {
    body = `<div class="grid">${list.map((it, i) => `
      <div class="cell ${i === sel ? 'sel' : ''}" data-id="${esc(it.id)}" data-i="${i}" title="${esc(it.name || '图片')} ${it.w}×${it.h}">
        <img src="${it.thumb || ''}" alt="" draggable="false">
        ${it.pinned ? '<span class="pin">★</span>' : ''}${picked.selected.includes(it.id) ? '<span class="check">✓</span>' : ''}
        <button class="zoom" data-op="zoom" title="放大查看（抽屉不退出）">🔍</button>
        <span class="badge">${stashTimeLabel(it.ts)}</span>
      </div>`).join('')}</div>`;
  } else {
    body = list.map((it, i) => `
      <div class="item ${i === sel ? 'sel' : ''}" data-id="${esc(it.id)}" data-i="${i}">
        ${it.kind === 'image' ? `<img src="${it.thumb || ''}" alt="" draggable="false" style="width:44px;height:44px;object-fit:cover;border-radius:8px;flex:none">` : ''}
        <div class="body">
          <div class="text">${esc(stashItemTitle(it))}</div>
          <div class="meta">${it.kind === 'image' ? `${it.w}×${it.h} · ` : ''}${stashTimeLabel(it.ts)} ${it.pinned ? '<span class="pin">★ 置顶</span>' : ''}</div>
        </div>
        <div class="ops">
          ${it.kind === 'image'
            ? '<button data-op="zoom" title="放大查看（抽屉不退出）">🔍</button>'
            : '<button data-op="remind" title="加提醒">⏰</button>'}
          <button data-op="pin" title="${it.pinned ? '取消置顶' : '置顶'}">★</button>
          <button data-op="del" title="删除">✕</button>
        </div>
      </div>`).join('');
  }
  root.innerHTML = `
    <div class="drawer">
      <div class="head" id="drag-head" title="拖动移动抽屉">
        <span class="title">暂存箱</span>
        <span class="count">文字 ${textN} · 图片 ${imgN}${picked.selected.length ? ` · 已选 ${picked.selected.length}` : ''}</span>
        <span class="spacer"></span>
        <button class="icon-btn" id="btn-manage" title="打开管理页">⚙</button>
        <button class="icon-btn" id="btn-close" title="关闭 (Esc)">✕</button>
      </div>
      <div class="tabs" role="tablist">
        ${[['all', '全部'], ['text', '文字'], ['image', '图片'], ['vault', '密码']].map(([k, n]) =>
          `<button role="tab" data-tab="${k}" class="${tab === k ? 'active' : ''}">${n}</button>`).join('')}
      </div>
      <div class="list" id="list">${tab !== 'vault' && listError ? `<div class="empty">${esc(listError)}</div>` : body}</div>
      <div class="foot"><span>${tab === 'vault' ? '复制后自动清剪贴板，不回流暂存箱' : '点击直接粘贴到光标处（可在管理页关闭）· 🔍 放大查看'}</span><span>↑↓ 选择 · Enter 复制</span></div>
      <div class="toast"></div>
    </div>${preview ? `
    <div class="preview" id="preview" role="dialog" aria-label="图片放大预览">
      <div class="preview-head"><span>${esc(preview.name || '图片')} · ${preview.w}×${preview.h}</span>
        <button class="icon-btn" id="preview-close" title="关闭预览 (Esc)">✕</button></div>
      <div class="preview-body">${preview.url
        ? `<img src="${preview.url}" alt="" draggable="false">`
        : '<div class="empty">加载中…</div>'}</div>
      <div class="preview-foot">Esc 或点空白处关闭，回到抽屉原位置</div>
    </div>` : ''}`;
  bind();
  const listEl = root.querySelector('#list');
  if (listEl && prevScroll) listEl.scrollTop = prevScroll;
}

async function refresh() {
  const data = await bridge.stashList();
  items = (data && data.items) || [];
  listError = (data && data.error) || "";
  if (preview && !items.some(i => i.id === preview.id)) preview = null;
  render();
}

async function openPreview(it) {
  if (!it || it.kind !== 'image') return;
  preview = { id: it.id, name: it.name, w: it.w, h: it.h, url: '' };
  render();
  try {
    const url = await bridge.stashImageData(it.id);
    if (!preview || preview.id !== it.id) return; // 已关/已切走，丢弃迟到结果
    preview.url = url || it.thumb || '';
    render();
  } catch (err) {
    if (preview && preview.id === it.id) { preview = null; render(); toast(String(err)); }
  }
}
function closePreview() {
  if (!preview) return;
  preview = null;
  render();
}

async function copyItem(it) {
  if (!it) return;
  // 点击直达粘贴（stash11）：复制后恢复目标窗口焦点并 Ctrl+V 到光标处；
  // 开关关/目标失效时 Rust 只复制并返回原因，抽屉由 Rust 关闭时不重复关
  const res = await bridge.stashCopyPaste(it.id);
  if (res === 'pasted') return; // 已粘贴到目标窗口，抽屉已关
  if (res === 'copied-no-target') return; // 已复制，桌宠气泡提示手动粘贴
  if (res === 'copied') {
    toast('已复制');
    setTimeout(() => bridge.stashCloseDrawer(), 180);
  } else {
    toast('复制失败');
  }
}

let dragging = false;
function bindDrag() {
  const head = root.querySelector('#drag-head');
  if (!head) return;
  head.addEventListener('mousedown', async e => {
    if (e.button !== 0 || e.target.closest('button')) return;
    dragging = true;
    await bridge.stashDrawerDragging(true);
    try { await bridge.startWindowDrag(); } catch (_) { /* 拖拽失败不影响使用 */ }
  });
}
window.addEventListener('mouseup', () => {
  if (!dragging) return;
  dragging = false;
  setTimeout(() => bridge.stashDrawerDragging(false), 350);
});

function bind() {
  bindDrag();
  const pv = root.querySelector('#preview');
  if (pv) {
    root.querySelector('#preview-close').addEventListener('click', closePreview);
    pv.addEventListener('click', e => { if (!e.target.closest('img')) closePreview(); });
  }
  root.querySelector('#btn-close').addEventListener('click', () => bridge.stashCloseDrawer());
  root.querySelector('#btn-manage').addEventListener('click', async () => {
    await bridge.stashCloseDrawer();
    bridge.openPanel('stash');
  });
  root.querySelectorAll('.tabs button').forEach(btn => {
    btn.addEventListener('click', () => {
      tab = btn.dataset.tab; sel = 0; picked = { selected: [], anchor: null };
      if (tab === 'vault') refreshVault(); else render();
    });
  });
  const vUnlock = root.querySelector('#vault-unlock');
  if (vUnlock) {
    const doUnlock = async () => {
      const err = await bridge.vaultUnlock(root.querySelector('#vault-pw').value);
      if (err) { root.querySelector('#vault-err').textContent = err; return; }
      refreshVault();
    };
    vUnlock.addEventListener('click', doUnlock);
    root.querySelector('#vault-pw').addEventListener('keydown', e => { if (e.key === 'Enter') doUnlock(); });
  }
  root.querySelectorAll('[data-vid]').forEach(el => {
    el.querySelectorAll('[data-vop]').forEach(btn => {
      btn.addEventListener('click', async e => {
        e.stopPropagation();
        const err = await bridge.vaultCopy(el.dataset.vid, btn.dataset.vop);
        if (err) { toast(err); refreshVault(); return; }
        toast('已复制，稍后自动清');
        setTimeout(() => bridge.stashCloseDrawer(), 500);
      });
    });
  });
  root.querySelectorAll('[data-id]').forEach(el => {
    bindStashDragOut(el, dragState, {
      getVisibleItems: () => visible(), getSelected: () => picked.selected,
      dragId: el.dataset.id, dragOut: ids => bridge.stashDragOut(ids), toast,
    });
    el.addEventListener('click', async e => {
      if (stashDragClickSuppressed(dragState)) return;
      const selPicked = stashSelectClick(e, picked, visible().map(x => x.id), Number(el.dataset.i) || 0);
      if (selPicked) { picked = selPicked; render(); return; }
      const it = items.find(x => x.id === el.dataset.id);
      const opBtn = e.target.closest('[data-op]');
      if (opBtn && it) {
        e.stopPropagation();
        const op = opBtn.dataset.op;
        if (op === 'zoom') { openPreview(it); }
        else if (op === 'pin') { await bridge.stashPin(it.id, !it.pinned); refresh(); }
        else if (op === 'del') { await bridge.stashDelete(it.id); refresh(); }
        else if (op === 'remind') {
          await bridge.setPanelPrefill(it.text || '');
          await bridge.stashCloseDrawer();
          bridge.openPanel('remind');
        }
        return;
      }
      copyItem(it);
    });
    el.addEventListener('mouseenter', () => {
      sel = Number(el.dataset.i) || 0;
      root.querySelectorAll('[data-id]').forEach(x =>
        x.classList.toggle('sel', Number(x.dataset.i) === sel));
    });
  });
}

// stash23：拦 WebView2 原生右键菜单（更多工具→放大是页面缩放，会把抽屉
// 布局撑坏且之后桌宠沉底）；右键图片条目=放大查看，与 🔍 同口径抽屉内看大图
root.addEventListener('contextmenu', e => {
  e.preventDefault();
  const el = e.target.closest && e.target.closest('[data-id]');
  if (!el || preview) return;
  const it = items.find(x => x.id === el.dataset.id);
  if (it && it.kind === 'image') openPreview(it);
});

document.addEventListener('keydown', e => {
  const list = visible();
  if (preview) {
    if (e.key === 'Escape') closePreview();
    return;
  }
  if (e.key === 'Escape') {
    if (picked.selected.length) { picked = { selected: [], anchor: null }; render(); return; }
    bridge.stashCloseDrawer(); return;
  }
  if ((e.ctrlKey || e.metaKey) && (e.key === 'a' || e.key === 'A') && tab !== 'vault'
      && !e.target.closest('input')) {
    e.preventDefault();
    picked = selectAllStash(visible().map(x => x.id));
    render();
    return;
  }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    sel = Math.min(Math.max(0, sel + (e.key === 'ArrowDown' ? 1 : -1)), Math.max(0, list.length - 1));
    render();
    const el = root.querySelector(`[data-i="${sel}"]`);
    if (el) el.scrollIntoView({ block: 'nearest' });
  } else if (e.key === 'Enter') {
    copyItem(list[sel]);
  } else if (['1', '2', '3', '4'].includes(e.key) && !e.target.closest('input')) {
    tab = ['all', 'text', 'image', 'vault'][Number(e.key) - 1];
    sel = 0;
    if (tab === 'vault') refreshVault(); else render();
  }
});

async function boot() {
  try { await bridge.init(); } catch (_) { /* 忽略 */ }
  bridge.on('stash-open', () => { sel = 0; picked = { selected: [], anchor: null }; refresh(); if (tab === 'vault') refreshVault(); });
  bridge.on('stash-changed', () => refresh());
  bridge.on('stash-closed', () => {
    // 关抽屉释放缩略图与列表内存，不常驻
    items = [];
    vaultItems = null;
    vaultState = 'unknown';
    picked = { selected: [], anchor: null };
    preview = null;
    root.innerHTML = '';
  });
  refresh();
}
boot();
