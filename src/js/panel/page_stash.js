// 暂存页（仅桌面）：条目管理 + 开关/上限/入口定义 + 玩法说明。
// 安卓不显示此页（无剪贴板监听权限，长按面板行为不变）。
import { bridge } from '../bridge.js';
import {
  PS, esc, toast, scheduleSave, save, bindSwitches, switchHtml,
  cancelHotkeyCapture, bindHotkeyCapture, openModalDialog,
} from './store.js';
import { filterStashItems, stashTimeLabel, normalizeStashMax, selectAllStash, stashItemTitle, stashSourceLabel } from '../shared/stash_logic.js';
import { createStashDragState, bindStashDragOut, stashDragClickSuppressed, stashSelectClick } from '../shared/stash_dom.js';

let stashItems = [];
let stashTab = 'all';
let stashQuery = '';
let stashDir = '';
let picked = { selected: [], anchor: null }; // Ctrl/Shift 多选拖出（stash9）
const dragState = createStashDragState();

function itemsHtml() {
  const list = filterStashItems(stashItems, stashTab, stashQuery);
  if (!list.length) {
    return `<div style="padding:28px 12px;text-align:center;color:rgb(var(--ink-2));font-size:13px;line-height:1.7">
      ${stashItems.length ? '没有符合筛选的条目' : '暂存箱是空的<br>复制文字或图片会自动存进来，也可以把图片文件拖到大壮身上'}</div>`;
  }
  return list.map((it, i) => `
    <div class="row stash-row" data-row-id="${esc(it.id)}" data-row-i="${i}" style="align-items:flex-start;cursor:pointer;border-radius:10px;${picked.selected.includes(it.id) ? 'background:rgba(var(--brand),0.14);box-shadow:inset 0 0 0 2px rgba(var(--brand),0.5)' : ''}">
      ${it.kind === 'image'
        ? `<img src="${it.thumb || ''}" alt="" draggable="false" style="width:52px;height:52px;object-fit:cover;border-radius:9px;flex:none;border:1px solid rgb(var(--line))">`
        : ''}
      <div class="grow" style="min-width:0">
        <div style="font-size:13px;line-height:1.5;word-break:break-all;white-space:pre-wrap;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden">${esc(stashItemTitle(it))}</div>
        <div class="desc">${it.kind === 'image' ? `${it.w}×${it.h} · ` : ''}${stashTimeLabel(it.ts)}${it.pinned ? ' · ★ 置顶' : ''}${stashSourceLabel(it) ? ' · ' + stashSourceLabel(it) : ''}</div>
      </div>
      <div style="display:flex;gap:4px;flex:none">
        ${it.kind === 'text' ? `<button class="btn ghost" data-op="remind" data-id="${esc(it.id)}" title="用这条文字加提醒">提醒</button>` : ''}
        <button class="btn ghost" data-op="copy" data-id="${esc(it.id)}">复制</button>
        <button class="btn ghost" data-op="pin" data-id="${esc(it.id)}">${it.pinned ? '取消置顶' : '置顶'}</button>
        <button class="btn ghost" data-op="del" data-id="${esc(it.id)}">删除</button>
      </div>
    </div>`).join('');
}

export function renderStash() {
  return {
    html() {
      const p = PS.cfg.pet;
      const on = p.stash_enabled !== 0;
      return `
      <div class="section setting-group">
        <div class="section-title">截图</div>
        <div class="row"><div class="grow"><div class="label">启用截图功能</div>
          <div class="desc">默认关闭；开启后可使用截图快捷键与「立即截图」，截图完成自动入暂存箱（受下方「截图自动入箱」开关控制）；工具栏「图钉」可把选区钉在屏幕上置顶拖动</div></div>${switchHtml(!!p.shot_enabled, 'shot_enabled')}</div>
        <div class="row" id="shot-key-row" style="opacity:${p.shot_enabled ? 1 : 0.52}"><div class="grow"><div class="label">截图快捷键</div>
          <div class="desc">框选、标注、文字、马赛克、图钉钉图与自定义保存路径</div></div>
          <input class="input" id="shotkey" readonly value="${esc(p.shot_key || 'Ctrl+Alt+S')}" style="width:126px" aria-label="截图快捷键">
          <button class="btn" id="shotkey-cap" ${p.shot_enabled ? '' : 'disabled'}>修改</button>
          <button class="btn primary" id="shot-now" ${p.shot_enabled ? '' : 'disabled'}>立即截图</button>
        </div>
      </div>
      <div class="section setting-group">
        <div class="section-title">暂存箱</div>
        <div class="row"><div class="grow"><div class="label">启用暂存箱</div>
          <div class="desc">自动暂存复制的文字与图片，点条目复制回去。内容只存在本机 stash 文件夹，不进 pet.ini；Windows 上密码管理器标记的敏感内容、Excel 表格不入箱（macOS 靠暂停监听）</div></div>
          ${switchHtml(on, 'stash_enabled')}</div>
        <div class="row"><div class="grow"><div class="label">暂停自动监听</div>
          <div class="desc">暂停后复制不再入箱（托盘菜单也能暂停/恢复）</div></div>
          ${switchHtml(!!p.stash_paused, 'stash_paused', !on)}</div>
        <div class="grid2">
          <div class="row"><div class="grow"><div class="label">暂存文字</div></div>${switchHtml(p.stash_text !== 0, 'stash_text', !on)}</div>
          <div class="row"><div class="grow"><div class="label">暂存图片</div></div>${switchHtml(p.stash_image !== 0, 'stash_image', !on)}</div>
          <div class="row"><div class="grow"><div class="label">截图自动入箱</div></div>${switchHtml(p.stash_shot !== 0, 'stash_shot', !on)}</div>
          <div class="row"><div class="grow"><div class="label">圆环加「暂存」扇区</div></div>${switchHtml(!!p.stash_ring, 'stash_ring', !on)}</div>
          <div class="row"><div class="grow"><div class="label">点击直接粘贴</div>
            <div class="desc">抽屉里点文字/图片条目直接粘贴到打开抽屉前光标所在位置，不用再按 Ctrl+V；关掉只复制。密码本永不自动粘贴</div></div>${switchHtml(p.stash_direct_paste !== 0, 'stash_direct_paste', !on)}</div>
        </div>
        <div class="row"><div class="grow"><div class="label">最高存储文字（条）</div>
          <div class="desc">默认 20，超限删最旧的未置顶；上限自设不钳制，填 0 表示不保留未置顶文字</div></div>
          <input class="input num-inline" type="number" id="stash-text-max" min="0" step="1" value="${normalizeStashMax(p.stash_text_max, 20)}" aria-label="最高存储文字条数"></div>
        <div class="row"><div class="grow"><div class="label">最高存储图片（张）</div>
          <div class="desc">默认 10，超限删最旧的未置顶；置顶永不自动删除</div></div>
          <input class="input num-inline" type="number" id="stash-image-max" min="0" step="1" value="${normalizeStashMax(p.stash_image_max, 10)}" aria-label="最高存储图片张数"></div>
        <div class="row"><div class="grow"><div class="label">暂存抽屉快捷键</div>
          <div class="desc">默认 Alt+V；清空输入框并保存可禁用。右键/中键动作在「设置」页定义</div></div>
          <input class="input" id="stashkey" readonly value="${esc(p.stash_key || '')}" style="width:126px" aria-label="暂存抽屉快捷键">
          <button class="btn" id="stashkey-cap">修改</button>
          <button class="btn ghost" id="stashkey-clear">禁用</button>
        </div>
        <div class="row"><div class="grow"><div class="label">存储位置</div>
          <div class="desc">条目存这个文件夹（留空 = 默认 pet.ini 同目录 stash 文件夹）。改后现有条目迁移过去、原目录保留不删；目标已有暂存数据则切换到那份。密码本仍在 pet.ini 同目录，不随迁移</div></div>
          <input class="input" id="stash-dir-input" value="${esc(p.stash_dir || '')}" placeholder="默认位置" style="flex:1;min-width:160px" aria-label="暂存箱存储位置">
          <button class="btn" id="stash-dir-pick">选择目录</button>
          <button class="btn primary" id="stash-dir-apply">应用</button>
          <button class="btn ghost" id="stash-dir-default">恢复默认</button>
        </div>
        <div class="row"><div class="grow"><div class="label">打开抽屉</div>
          <div class="desc">贴在大壮旁边弹出，点条目复制并关闭；Esc 或点外面关闭</div></div>
          <button class="btn primary" id="stash-open-now" ${on ? '' : 'disabled'}>打开暂存抽屉</button>
        </div>
      </div>
      <div class="section setting-group">
        <div class="section-title">密码本（独立加密区）</div>
        <div id="vault-box"><div style="padding:14px;text-align:center;color:rgb(var(--ink-2));font-size:13px">加载中…</div></div>
        <div class="row"><div class="grow"><div class="label">自动锁定（分钟）</div>
          <div class="desc">填 0 = 免密进入：本机自动解锁，进密码区和重启程序后都不用输主密码；填大于 0 = 解锁后无操作这么多分钟自动锁，上限自设不钳制。免密凭据只保存在这台电脑（Windows 用系统 DPAPI 绑定当前登录账户加密），但别人拿到这台电脑的登录账户仍可能打开密码本，请只在自己的电脑上开启</div></div>
          <input class="input num-inline" type="number" id="vault-lock-mins" min="0" step="1" value="${Number.isFinite(Number(p.vault_lock_mins)) && Number(p.vault_lock_mins) >= 0 ? Number(p.vault_lock_mins) : 5}" aria-label="密码本自动锁定分钟"></div>
        <div class="row"><div class="grow"><div class="label">复制后清剪贴板（秒）</div>
          <div class="desc">复制账号/密码后到时自动清空剪贴板（仅当内容未被新复制覆盖）；0 = 不清。密码复制不会回流暂存箱</div></div>
          <input class="input num-inline" type="number" id="vault-clip-secs" min="0" step="1" value="${Number.isFinite(Number(p.vault_clip_secs)) && Number(p.vault_clip_secs) >= 0 ? Number(p.vault_clip_secs) : 20}" aria-label="复制后清剪贴板秒数"></div>
        <div style="font-size:12.5px;line-height:1.7;color:rgb(var(--ink-2))">
          密码本单独加密存 vault.dat（主密码派生密钥），不进明文暂存箱、不进 pet.ini。
          <b>忘记主密码无法找回</b>，没有后门——请务必记住，并导出加密备份妥善保存。
        </div>
      </div>
      <div class="section setting-group">
        <div class="row" style="align-items:center">
          <div class="grow"><div class="section-title" style="margin:0">已暂存 <span id="stash-count" style="font-weight:400;color:rgb(var(--ink-2))"></span></div></div>
          <button class="btn ghost" id="stash-clear-unpinned">清空未置顶</button>
          <button class="btn ghost" id="stash-clear-all">全部清空</button>
        </div>
        <div class="row" style="gap:8px">
          <div class="tabs" style="display:flex;gap:6px">
            ${[['all', '全部'], ['text', '文字'], ['image', '图片']].map(([k, n]) =>
              `<button class="btn ${stashTab === k ? 'primary' : 'ghost'}" data-stab="${k}">${n}</button>`).join('')}
          </div>
          <input class="input" id="stash-search" placeholder="搜索文字/图片名" value="${esc(stashQuery)}" style="flex:1" aria-label="搜索暂存条目">
        </div>
        <div id="stash-items"><div style="padding:18px;text-align:center;color:rgb(var(--ink-2));font-size:13px">加载中…</div></div>
      </div>
      <div class="section setting-group">
        <div class="section-title">玩法说明</div>
        <div style="font-size:13px;line-height:1.8;color:rgb(var(--ink-2))">
          复制文字/图片自动入箱（同内容只更新时间，不重复存）；截图完成自动入箱；
          把 png/jpg/bmp/gif/webp 图片文件拖到大壮身上松手也能存（gif/webp 动画取首帧）。<br>
          Ctrl 点选、Shift 连选、Ctrl+A 全选当前筛选，选中后拖出窗口可发到豆包/聊天对话框/文件夹（图片按文件、文字拼成 txt 一起拖）；单条不用选直接拖也行，拖出不删除条目。<br>
          打开抽屉：快捷键、中键点大壮、右键（在设置页把右键动作改成「打开暂存抽屉」）、
          圆环「暂存」扇区（需开启）、托盘菜单「暂存箱」。<br>
          点条目复制回剪贴板；文字条目可直接加提醒；置顶条目不被上限淘汰。
          复制后点大壮照常戳头拖拽，不会被暂存提示吃掉。<br>
          密码本：条目单独加密存 vault.dat，复制账号/密码后自动清剪贴板、不回流暂存箱，忘主密码无法找回。
          自动锁定填大于 0 是无操作超时自动锁；填 0 是免密进入——本机保存的凭据自动解锁，
          进密码区和重启后都不用输主密码（锁定状态下开启要先输一次主密码验证），
          免密时点「锁定」只是暂时关上、下次进仍自动打开，把自动锁定改回大于 0 才恢复输主密码。
          免密只适合自己的电脑：别人拿到这台电脑的登录账户仍可能打开密码本。
        </div>
      </div>`;
    },
    bind(scope) {
      const refreshList = async () => {
        const data = await bridge.stashList();
        stashItems = (data && data.items) || [];
        stashDir = (data && data.dir) || '';
        const box = scope.querySelector('#stash-items');
        if (!box) return; // 已切页
        box.innerHTML = data && data.error ? `<div class="desc">${esc(data.error)}</div>` : itemsHtml();
        const cnt = scope.querySelector('#stash-count');
        if (cnt) {
          const t = stashItems.filter(i => i.kind === 'text').length;
          const im = stashItems.filter(i => i.kind === 'image').length;
          cnt.textContent = `文字 ${t} · 图片 ${im}` + (picked.selected.length ? ` · 已选 ${picked.selected.length}（拖出窗口即可发送，Esc 清选）` : '');
        }
        const dirInput = scope.querySelector('#stash-dir-input');
        if (dirInput && stashDir && document.activeElement !== dirInput
          && !PS.cfg.pet.stash_dir) dirInput.placeholder = `默认位置：${stashDir}`;
        box.querySelectorAll('[data-row-id]').forEach(row => {
          bindStashDragOut(row, dragState, {
            getVisibleItems: () => filterStashItems(stashItems, stashTab, stashQuery),
            getSelected: () => picked.selected, dragId: row.dataset.rowId,
            dragOut: ids => bridge.stashDragOut(ids), toast,
          });
          row.addEventListener('click', e => {
            if (stashDragClickSuppressed(dragState) || e.target.closest('[data-op]')) return;
            const selPicked = stashSelectClick(e, picked,
              filterStashItems(stashItems, stashTab, stashQuery).map(x => x.id),
              Number(row.dataset.rowI) || 0);
            if (selPicked) { picked = selPicked; refreshList(); }
          });
        });
        box.querySelectorAll('[data-op]').forEach(btn => {
          btn.addEventListener('click', async () => {
            const it = stashItems.find(x => x.id === btn.dataset.id);
            if (!it) return;
            const op = btn.dataset.op;
            if (op === 'copy') toast(await bridge.stashCopy(it.id) ? '已复制到剪贴板' : '复制失败');
            else if (op === 'pin') { await bridge.stashPin(it.id, !it.pinned); refreshList(); }
            else if (op === 'del') { await bridge.stashDelete(it.id); refreshList(); }
            else if (op === 'remind') {
              await bridge.setPanelPrefill(it.text || '');
              bridge.emit('panel-cmd', { cmd: 'prefill-remind', text: it.text || '' });
            }
          });
        });
      };
      if (!scope.dataset.stashKeys) {
        scope.dataset.stashKeys = '1';
        scope.addEventListener('keydown', e => {
          if (PS.page !== 'stash' || e.target.closest('input,textarea')) return;
          if ((e.ctrlKey || e.metaKey) && (e.key === 'a' || e.key === 'A')) {
            e.preventDefault();
            picked = selectAllStash(filterStashItems(stashItems, stashTab, stashQuery).map(x => x.id));
            refreshList();
          } else if (e.key === 'Escape' && picked.selected.length) {
            picked = { selected: [], anchor: null };
            refreshList();
          }
        });
      }
      PS._stashRefresh = refreshList;
      refreshList();
      bindVault(scope);

      bindSwitches(scope, (tag, val) => {
        PS.cfg.pet[tag] = val ? 1 : 0;
        if (tag === 'shot_enabled') {
          const on = !!PS.cfg.pet.shot_enabled;
          const row = scope.querySelector('#shot-key-row');
          const capBtn = scope.querySelector('#shotkey-cap');
          const shotBtn = scope.querySelector('#shot-now');
          if (row) row.style.opacity = on ? '1' : '0.52';
          if (capBtn) capBtn.disabled = !on;
          if (shotBtn) shotBtn.disabled = !on;
          if (!on && PS.captureHotkey) {
            cancelHotkeyCapture();
            if (capBtn) capBtn.textContent = '修改';
          }
        }
        scheduleSave();
        if (tag === 'stash_enabled' || tag === 'stash_paused') {
          // 总开关/暂停变化后重绘置灰状态
          setTimeout(() => { if (PS.page === 'stash') import('./store.js').then(m => m.render()); }, 60);
        }
      });
      const bindMax = (id, key, dflt) => {
        const el = scope.querySelector(id);
        if (!el) return;
        el.addEventListener('change', () => {
          const v = normalizeStashMax(el.value, dflt);
          el.value = v;
          PS.cfg.pet[key] = v;
          scheduleSave();
          setTimeout(refreshList, 500); // 保存后 Rust 按新上限淘汰，刷新列表
        });
      };
      bindMax('#stash-text-max', 'stash_text_max', 20);
      bindMax('#stash-image-max', 'stash_image_max', 10);

      scope.querySelectorAll('[data-stab]').forEach(btn => {
        btn.addEventListener('click', () => {
          stashTab = btn.dataset.stab;
          picked = { selected: [], anchor: null };
          scope.querySelectorAll('[data-stab]').forEach(b => {
            b.className = 'btn ' + (b.dataset.stab === stashTab ? 'primary' : 'ghost');
          });
          const box = scope.querySelector('#stash-items');
          if (box) { box.innerHTML = itemsHtml(); refreshList(); }
        });
      });
      const search = scope.querySelector('#stash-search');
      if (search) search.addEventListener('input', () => {
        stashQuery = search.value;
        picked = { selected: [], anchor: null };
        const box = scope.querySelector('#stash-items');
        if (box) box.innerHTML = itemsHtml();
        // 搜索重绘后按钮事件需重绑：走 refreshList 统一绑定（数据不变）
        refreshList();
      });
      const clearBtn = (id, keepPinned, title) => {
        const el = scope.querySelector(id);
        if (!el) return;
        el.addEventListener('click', () => {
          openModalDialog({
            title,
            bodyHtml: `<p style="margin:0;font-size:13px">确定${title}吗？图片文件会一并删除，不能恢复。</p>`,
            footHtml: '<button type="button" class="btn ghost" id="sc-cancel" autofocus>取消</button><button type="button" class="btn danger" id="sc-ok">确认清空</button>',
            onMount(dlg) {
              dlg.querySelector('#sc-cancel').addEventListener('click', () => dlg.close('cancel'));
              dlg.querySelector('#sc-ok').addEventListener('click', async () => {
                dlg.close('ok');
                await bridge.stashClear(keepPinned);
                refreshList();
              });
            },
          });
        });
      };
      clearBtn('#stash-clear-unpinned', true, '清空未置顶条目');
      clearBtn('#stash-clear-all', false, '全部清空暂存箱');

      // 存储位置（stash15）：填写/选择目录后点应用迁移切换；恢复默认回同目录 stash/
      const dirInput = scope.querySelector('#stash-dir-input');
      const applyDir = async (path) => {
        try {
          const res = await bridge.stashSetDir(path);
          PS.cfg.pet.stash_dir = String(path || '').trim();
          if (dirInput) dirInput.value = PS.cfg.pet.stash_dir;
          save(); // stash_dir 落 pet.ini（stash32 前改完不触发保存、重启回默认）
          toast(res && res.note ? res.note : '存储位置已更新');
          refreshList();
        } catch (err) { toast('存储位置未切换：' + String(err)); }
      };
      const dirApply = scope.querySelector('#stash-dir-apply');
      if (dirApply && dirInput) dirApply.addEventListener('click', () => applyDir(dirInput.value));
      const dirPick = scope.querySelector('#stash-dir-pick');
      if (dirPick) dirPick.addEventListener('click', async () => {
        const picked = await bridge.stashPickDir();
        if (picked) applyDir(picked);
      });
      const dirDefault = scope.querySelector('#stash-dir-default');
      if (dirDefault) dirDefault.addEventListener('click', () => applyDir(''));

      const openNow = scope.querySelector('#stash-open-now');
      if (openNow) openNow.addEventListener('click', async () => {
        await bridge.closePanel();
        setTimeout(() => bridge.stashOpenDrawer(), 200);
      });

      const shk = scope.querySelector('#shotkey');
      const shcap = scope.querySelector('#shotkey-cap');
      const shotNowBtn = scope.querySelector('#shot-now');
      if (shotNowBtn) shotNowBtn.addEventListener('click', () => {
        if (!PS.cfg.pet.shot_enabled) return;
        bridge.closePanel();
        setTimeout(() => bridge.startShot(), 260);
      });
      bindHotkeyCapture({
        cap: shcap, input: shk, petKey: 'shot_key',
        conflictKeys: ['hide_key', 'stash_key'],
        conflictMsg: '与已有快捷键相同，请换一个组合',
        register: accel => bridge.registerShotHotkey(accel),
        fallback: 'Ctrl+Alt+S', successLabel: '截图快捷键已更新：',
      });

      const sk = scope.querySelector('#stashkey');
      const scap = scope.querySelector('#stashkey-cap');
      const sclear = scope.querySelector('#stashkey-clear');
      if (sclear) sclear.addEventListener('click', async () => {
        await bridge.registerStashHotkey('');
        PS.cfg.pet.stash_key = '';
        if (sk) sk.value = '';
        save();
        toast('暂存快捷键已禁用');
      });
      bindHotkeyCapture({
        cap: scap, input: sk, petKey: 'stash_key',
        conflictKeys: ['hide_key', 'shot_key'],
        conflictMsg: '与已有快捷键相同，请换一个组合',
        register: accel => bridge.registerStashHotkey(accel),
        fallback: '', successLabel: '暂存快捷键已更新：',
      });
    },
  };
}

// ---------- 密码本区 ----------
async function bindVault(scope) {
  const box = scope.querySelector('#vault-box');
  if (!box) return;
  const bindNum = (id, key, dflt) => {
    const el = scope.querySelector(id);
    if (!el) return;
    el.addEventListener('change', () => {
      const n = Number(el.value);
      PS.cfg.pet[key] = (Number.isFinite(n) && n >= 0) ? n : dflt;
      el.value = PS.cfg.pet[key];
      scheduleSave();
    });
  };
  bindNum('#vault-clip-secs', 'vault_clip_secs', 20);

  const pwDialog = (title, fields, okText, onOk, onCancel) => {
    openModalDialog({
      title,
      bodyHtml: fields.map(f => `<label style="display:block;margin-bottom:10px;font-size:13px">${f.label}
        <input class="input" id="vd-${f.id}" type="${f.type || 'text'}" value="${esc(f.value || '')}" style="width:100%;margin-top:4px" autocomplete="off"></label>`).join('')
        + '<div id="vd-err" style="color:#c0392b;font-size:12.5px;min-height:16px"></div>',
      footHtml: '<button type="button" class="btn ghost" id="vd-cancel">取消</button>'
        + `<button type="button" class="btn primary" id="vd-ok">${okText}</button>`,
      onMount(dlg) {
        // modal 自带 close 监听会先清 returnValue，成败用闭包标志判断
        let succeeded = false;
        if (onCancel) dlg.addEventListener('close', () => { if (!succeeded) onCancel(); });
        dlg.querySelector('#vd-cancel').addEventListener('click', () => dlg.close('cancel'));
        dlg.querySelector('#vd-ok').addEventListener('click', async () => {
          const vals = {};
          fields.forEach(f => { vals[f.id] = dlg.querySelector('#vd-' + f.id).value; });
          const err = await onOk(vals);
          if (err) { dlg.querySelector('#vd-err').textContent = err; return; }
          succeeded = true;
          dlg.close('ok');
          renderVault();
        });
      },
    });
  };

  async function renderVault() {
    if (!scope.querySelector('#vault-box')) return;
    const st = await bridge.vaultStatus();
    if (!st.exists) {
      box.innerHTML = `<div class="row"><div class="grow"><div class="label">还没有密码本</div>
        <div class="desc">首次使用先设置主密码（至少 6 位）。忘主密码无法找回。</div></div>
        <button class="btn primary" id="vault-setup">设置主密码</button></div>`;
      box.querySelector('#vault-setup').addEventListener('click', () => {
        pwDialog('设置主密码', [
          { id: 'pw', label: '主密码（至少 6 位，忘记无法找回）', type: 'password' },
          { id: 'pw2', label: '再输一次', type: 'password' },
        ], '创建密码本', async v => {
          if (v.pw !== v.pw2) return '两次输入不一致';
          return bridge.vaultSetup(v.pw);
        });
      });
      return;
    }
    if (!st.unlocked) {
      box.innerHTML = `<div class="row"><div class="grow"><div class="label">密码本已锁定</div>
        <div class="desc">${Number(st.lock_mins) === 0
          ? '自动锁定为 0（免密进入），但本机还没有免密凭据：输一次主密码解锁后，以后进密码区和重启都不用再输。错误 5 次后暂时锁定。'
          : '输入主密码解锁。错误 5 次后暂时锁定。'}</div></div>
        <input class="input" id="vault-pw" type="password" placeholder="主密码" style="width:150px" aria-label="主密码">
        <button class="btn primary" id="vault-unlock">解锁</button>
        <button class="btn ghost" id="vault-import">导入备份</button></div>
        <div id="vault-err" style="color:#c0392b;font-size:12.5px"></div>`;
      const doUnlock = async () => {
        const err = await bridge.vaultUnlock(box.querySelector('#vault-pw').value);
        if (err) { box.querySelector('#vault-err').textContent = err; return; }
        renderVault();
      };
      box.querySelector('#vault-unlock').addEventListener('click', doUnlock);
      box.querySelector('#vault-pw').addEventListener('keydown', e => { if (e.key === 'Enter') doUnlock(); });
      box.querySelector('#vault-import').addEventListener('click', () => {
        pwDialog('导入加密备份', [{ id: 'pw', label: '备份的主密码', type: 'password' }], '选择备份文件导入',
          v => bridge.vaultImport(v.pw));
      });
      return;
    }
    const data = await bridge.vaultList();
    if (!data) { renderVault(); return; }
    const items = data.items || [];
    box.innerHTML = `
      <div class="row"><div class="grow"><div class="label">已解锁 · ${items.length} 条${st.passwordless ? ' · 免密进入已开启' : ''}</div>
        <div class="desc">${st.passwordless
          ? '免密进入已开启：进密码区和重启都不用输主密码；点「锁定」只是暂时关上，下次进仍自动打开，把自动锁定改回大于 0 才恢复输主密码。密码掩码显示；点复制进剪贴板后自动清，不回流暂存箱'
          : '密码掩码显示；点复制进剪贴板后自动清，不回流暂存箱'}</div></div>
        <button class="btn primary" id="vault-add">＋ 添加</button>
        <button class="btn ghost" id="vault-export">导出备份</button>
        <button class="btn ghost" id="vault-chpw">改主密码</button>
        <button class="btn ghost" id="vault-lock">锁定</button></div>
      ${items.length ? items.map(it => `
      <div class="row" style="align-items:flex-start">
        <div class="grow" style="min-width:0">
          <div style="font-size:13.5px;font-weight:600">${esc(it.name || '(未命名)')}</div>
          <div class="desc">${esc(it.account || '')} · 密码 ${'•'.repeat(Math.min(it.pw_len || 0, 16))}${it.note ? ' · ' + esc(it.note) : ''}</div>
        </div>
        <div style="display:flex;gap:4px;flex:none">
          <button class="btn ghost" data-vop="copy-account" data-id="${esc(it.id)}">复制账号</button>
          <button class="btn ghost" data-vop="copy-pw" data-id="${esc(it.id)}">复制密码</button>
          <button class="btn ghost" data-vop="edit" data-id="${esc(it.id)}">编辑</button>
          <button class="btn ghost" data-vop="del" data-id="${esc(it.id)}">删除</button>
        </div>
      </div>`).join('') : '<div style="padding:16px;text-align:center;color:rgb(var(--ink-2));font-size:13px">还没有条目，点「＋ 添加」</div>'}`;
    const entryDialog = (it) => {
      pwDialog(it ? '编辑条目' : '添加条目', [
        { id: 'name', label: '名称', value: it ? it.name : '' },
        { id: 'account', label: '账号', value: it ? it.account : '' },
        { id: 'password', label: it ? '密码（留空 = 不改）' : '密码', type: 'password' },
        { id: 'note', label: '备注', value: it ? it.note : '' },
      ], '保存', v => bridge.vaultSaveEntry({ id: it ? it.id : '', ...v }));
    };
    box.querySelector('#vault-add').addEventListener('click', () => entryDialog(null));
    box.querySelector('#vault-lock').addEventListener('click', async () => { await bridge.vaultLock(); renderVault(); });
    box.querySelector('#vault-export').addEventListener('click', async () => {
      toast(await bridge.vaultExport() ? '加密备份已导出（仍需主密码打开）' : '已取消');
    });
    box.querySelector('#vault-chpw').addEventListener('click', () => {
      pwDialog('改主密码', [
        { id: 'old', label: '原主密码', type: 'password' },
        { id: 'nw', label: '新主密码（至少 6 位）', type: 'password' },
        { id: 'nw2', label: '再输一次新密码', type: 'password' },
      ], '确认修改', async v => {
        if (v.nw !== v.nw2) return '两次新密码不一致';
        return bridge.vaultChangePassword(v.old, v.nw);
      });
    });
    box.querySelectorAll('[data-vop]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const it = items.find(x => x.id === btn.dataset.id);
        if (!it) return;
        const op = btn.dataset.vop;
        if (op === 'copy-account' || op === 'copy-pw') {
          const err = await bridge.vaultCopy(it.id, op === 'copy-account' ? 'account' : 'password');
          toast(err || '已复制，稍后自动清剪贴板');
        } else if (op === 'edit') entryDialog(it);
        else if (op === 'del') {
          openModalDialog({
            title: '删除条目',
            bodyHtml: `<p style="margin:0;font-size:13px">确定删除「${esc(it.name || '')}」吗？不能恢复。</p>`,
            footHtml: '<button type="button" class="btn ghost" id="vd-cancel">取消</button><button type="button" class="btn danger" id="vd-ok">删除</button>',
            onMount(dlg) {
              dlg.querySelector('#vd-cancel').addEventListener('click', () => dlg.close('cancel'));
              dlg.querySelector('#vd-ok').addEventListener('click', async () => {
                dlg.close('ok');
                await bridge.vaultDelete(it.id);
                renderVault();
              });
            },
          });
        }
      });
    });
  }

  // 自动锁定分钟（stash20）：0=免密进入，>0=超时自动锁。
  // 设 0 已解锁直接存本机凭据、锁定态先输一次主密码验证、还没密码本
  // 创建后生效；改回 >0 清凭据恢复输密码。失败/取消回滚输入框不改配置。
  const lockMinsEl = scope.querySelector('#vault-lock-mins');
  if (lockMinsEl) lockMinsEl.addEventListener('change', async () => {
    const norm = v => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : 5);
    const prev = norm(PS.cfg.pet.vault_lock_mins);
    const n = norm(lockMinsEl.value);
    if (n === prev) { lockMinsEl.value = n; return; }
    const commit = () => {
      PS.cfg.pet.vault_lock_mins = n;
      lockMinsEl.value = n;
      scheduleSave();
      renderVault();
    };
    const revert = () => { lockMinsEl.value = prev; };
    if (n > 0) {
      const err = await bridge.vaultSetLockMins(n);
      if (err) { toast(err); revert(); return; }
      commit();
      if (prev === 0) toast('已关闭免密进入，恢复输主密码');
      return;
    }
    const st = await bridge.vaultStatus();
    if (!st.exists) {
      const err = await bridge.vaultSetLockMins(0);
      if (err) { toast(err); revert(); return; }
      commit();
      toast('已设为免密进入，创建密码本后生效');
      return;
    }
    if (st.unlocked) {
      const err = await bridge.vaultSetLockMins(0);
      if (err) { toast(err); revert(); return; }
      commit();
      toast('免密进入已开启：进密码区和重启都不用输主密码');
      return;
    }
    pwDialog('开启免密进入', [
      { id: 'pw', label: '主密码（验证一次后本机自动解锁，以后不用再输）', type: 'password' },
    ], '验证并开启免密', async v => {
      const err = await bridge.vaultSetLockMins(0, v.pw);
      if (err) return err;
      commit();
      toast('免密进入已开启：进密码区和重启都不用输主密码');
      return '';
    }, revert);
  });

  renderVault();
}
