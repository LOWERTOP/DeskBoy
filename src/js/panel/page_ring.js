// 设置面板：圆环快捷菜单配置
import { bridge } from '../bridge.js';
import { PS, esc, askText, toast, scheduleSave, saveNow, render, bindSwitches, switchHtml, openModalDialog } from './store.js';
import { fallbackIconKind, pathIconCacheKey, decodePathIcon } from '../shared/ring_icon.js';
import { RING_COMMAND_PRESETS, ringCommandLabel, validateCustomCommandPath } from '../shared/ring_command.js';

// 列表图标：先画矢量通用图标（不依赖 emoji 字体），真图标异步回来再替换
const RING_ICON_SVG = {
  folder: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8A2 2 0 0 1 21 9.5v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" fill="#fbbf24" stroke="#b45309"/><path d="M3 10.5h18" stroke="rgba(180,83,9,.55)" fill="none"/></svg>',
  file: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 2.5h8L19 7.5v13a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 20.5v-16A1.5 1.5 0 0 1 6.5 3z" fill="#f1f5f9" stroke="#64748b"/><path d="M14 2.5v5h5" fill="#cbd5e1" stroke="#64748b"/><path d="M8.5 12.5h7M8.5 15.5h7M8.5 18.5h4.5" stroke="#0284c7" stroke-width="1.6" stroke-linecap="round"/></svg>',
  globe: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="rgba(56,189,248,.25)" stroke="#0284c7" stroke-width="1.8"/><ellipse cx="12" cy="12" rx="4" ry="9" fill="none" stroke="#0284c7" stroke-width="1.3"/><path d="M3.5 8.5h17M3 12h18M3.5 15.5h17" stroke="#0284c7" stroke-width="1.3" fill="none"/></svg>',
  gear: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3.2" fill="#78350f"/><path d="M12 2.5l1.6 3.2 3.4-1.2 1 3.4 3.6.4-1.4 3.3 2.6 2.5-3 2 1 3.5-3.6-.2-1.3 3.4-3.4-1.6-3.4 1.6-1.3-3.4-3.6.2 1-3.5-3-2 2.6-2.5-1.4-3.3 3.6-.4 1-3.4 3.4 1.2z" fill="rgba(251,191,36,.85)" stroke="#b45309"/></svg>',
  plus: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" stroke="#0284c7" stroke-width="3" stroke-linecap="round"/></svg>'
};

// ---------------- 圆环快捷菜单 ----------------
export function renderRing() {
  const KIND_LABEL = { file: '文件', dir: '文件夹', url: '网址', command: '系统命令' };
  return {
    html() {
      const list = PS.cfg.ring || [];
      const rows = list.length ? list.map((it, i) => `
        <div class="row">
          <span class="ring-ico" data-ring-ico="${i}">${RING_ICON_SVG[fallbackIconKind(it.kind, it.path)]}</span>
          <div class="grow">
            <div class="label">${esc(it.name || it.path)}</div>
            <div class="desc">${esc(KIND_LABEL[it.kind] || '文件')} · ${esc(it.kind === 'command' ? (it.cmd === 'custom' ? it.path : ringCommandLabel(it.cmd)) : it.path)}</div>
          </div>
          <button class="icon-btn" data-up="${i}" title="上移" aria-label="上移 ${esc(it.name || it.path)}" ${i === 0 ? 'disabled' : ''}>↑</button>
          <button class="icon-btn" data-down="${i}" title="下移" aria-label="下移 ${esc(it.name || it.path)}" ${i === list.length - 1 ? 'disabled' : ''}>↓</button>
          <button class="icon-btn" data-rename="${i}" title="自定义名称" aria-label="自定义名称">✎</button>
          <button class="icon-btn" data-del="${i}" title="删除" aria-label="删除圆环项">✕</button>
        </div>`).join('') : '<div class="hint">还没有快捷方式。点下面的按钮添加，按住桌宠后在圆环里选中即可打开。</div>';
      return `
      <div class="section setting-group" id="ring-section">
        <div class="section-title">圆环快捷菜单</div>
        <div class="row"><div class="grow"><div class="label">按住出现圆环菜单</div><div class="desc">按住角色身体约 0.35 秒出现圆环，拖到扇区松手即打开；拖到中心或「添加」回到本处</div></div>${switchHtml(!!PS.cfg.pet.ring_menu, 'ring_menu')}</div>
        ${rows}
        <div class="btn-row">
          <button class="btn" id="ring-add-file">＋ 文件</button>
          <button class="btn" id="ring-add-dir">＋ 文件夹</button>
          <button class="btn" id="ring-add-url">＋ 网址</button>
          <button class="btn" id="ring-add-command" ${bridge.info && bridge.info.platform === 'macos' ? 'disabled title="系统命令仅 Windows"' : ''}>＋ 系统命令</button>
          <button class="btn ghost" id="ring-reset">恢复默认</button>
        </div>
        <div class="hint">最多 7 个快捷方式，另有一个「添加」扇区；↑↓ 调整扇区顺序。系统命令为白名单预设（锁屏/关显示器/静音/清回收站/SSMS/事件查看器）或自定义 .exe 程序，仅 Windows。圆环配置仅电脑端显示（手机长按已用于打开设置，不显示圆环页）。</div>
      </div>`;
    },
    bind(scope) {
      bindSwitches(scope, (tag, val) => {
        PS.cfg.pet[tag] = val ? 1 : 0;
        scheduleSave();
      });
      const isValidRingHost = host => {
        const h = String(host || '');
        if (!h || /[\s%]/.test(h)) return false;
        if (h === 'localhost') return true;
        if (/^\[[0-9a-f:]+\]$/i.test(h)) return true;
        if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) return h.split('.').every(n => Number(n) >= 0 && Number(n) <= 255);
        return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(h);
      };
      const add = async (kind) => {
        if ((PS.cfg.ring || []).length >= 7) {
          toast('最多 7 个快捷方式');
          return;
        }
        let path = '';
        let name = '';
        if (kind === 'url') {
          let lastVal = 'https://';
          while (true) {
            const v = await askText({
              title: '添加快捷网址',
              label: '网址（支持 https:// 、直接写域名也行）',
              placeholder: 'https://example.com',
              value: lastVal
            });
            if (v === null) return;
            lastVal = v;
            const trimmed = v.trim();
            if (!trimmed) {
              toast('请输入有效的网址');
              continue;
            }
            if (/\s/.test(trimmed)) {
              toast('网址不能包含空格');
              continue;
            }
            const candidate = /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : ('https://' + trimmed);
            let parsedUrl = null;
            try { parsedUrl = new URL(candidate); } catch (_) { parsedUrl = null; }
            if (!parsedUrl || !['http:', 'https:'].includes(parsedUrl.protocol) || !isValidRingHost(parsedUrl.hostname)) {
              toast('网址不完整或域名无效，请重新填写');
              continue;
            }
            path = parsedUrl.href;
            name = parsedUrl.hostname || '网址';
            break;
          }
        } else {
          const picked = await bridge.pickPath(kind);
          if (!picked) return;
          path = picked;
          name = picked.replace(/^.*[\\/]/, '');
        }
        const customName = await askText({
          title: '自定义显示名称',
          label: '圆环扇区上显示的名称（留空则使用默认名）',
          placeholder: name || '快捷方式',
          value: name || ''
        });
        if (customName === null) return;
        const finalName = customName.trim() || name;
        if (!PS.cfg.ring) PS.cfg.ring = [];
        if (PS.cfg.ring.length >= 7) {
          toast('最多 7 个快捷方式');
          return;
        }
        // 路径/名称剔除控制字符（含换行），防写坏 ini（S13，serialize 另有转义兜底）
        PS.cfg.ring.push({
          kind,
          path: path.replace(/[\u0000-\u001f\u007f]/g, ''),
          name: finalName.replace(/[\u0000-\u001f\u007f]/g, '')
        });
        await saveNow({ ring: true });
        render();
      };
      const addCommand = async () => {
        if ((PS.cfg.ring || []).length >= 7) { toast('最多 7 个快捷方式'); return; }
        const picked = await new Promise(resolve => {
          openModalDialog({
            title: '添加系统命令',
            bodyHtml: `<div style="display:flex;flex-direction:column;gap:6px">${RING_COMMAND_PRESETS.map(pr =>
              `<button type="button" class="btn ghost" data-cmd="${pr.id}" style="text-align:left">${pr.label}</button>`).join('')}</div>
              <div class="hint" style="margin-top:8px">白名单预设直接执行；自定义程序只允许选 .exe/.com 文件，不支持脚本与参数。</div>`,
            footHtml: '<button type="button" class="btn ghost" id="rc-cancel" autofocus>取消</button>',
            onMount(dlg) {
              dlg.querySelector('#rc-cancel').addEventListener('click', () => { dlg.close('cancel'); resolve(null); });
              dlg.querySelectorAll('[data-cmd]').forEach(b => b.addEventListener('click', () => { dlg.close('ok'); resolve(b.dataset.cmd); }));
            }
          });
        });
        if (!picked) return;
        let path = '';
        let name = ringCommandLabel(picked);
        if (picked === 'custom') {
          const f = await bridge.pickPath('file');
          if (!f) return;
          const v = validateCustomCommandPath(f);
          if (!v.ok) { toast(v.error); return; }
          path = v.path;
          name = path.replace(/^.*[\\/]/, '').replace(/\.(exe|com)$/i, '');
        }
        const customName = await askText({
          title: '自定义显示名称', label: '圆环扇区上显示的名称（留空则使用默认名）',
          placeholder: name, value: name
        });
        if (customName === null) return;
        if (!PS.cfg.ring) PS.cfg.ring = [];
        if (PS.cfg.ring.length >= 7) { toast('最多 7 个快捷方式'); return; }
        PS.cfg.ring.push({
          kind: 'command', cmd: picked,
          path: path.replace(/[\u0000-\u001f\u007f]/g, ''),
          name: (customName.trim() || name).replace(/[\u0000-\u001f\u007f]/g, '')
        });
        await saveNow({ ring: true });
        render();
      };
      const cmdBtn = scope.querySelector('#ring-add-command');
      if (cmdBtn) cmdBtn.addEventListener('click', addCommand);
      scope.querySelector('#ring-add-file').addEventListener('click', () => add('file'));
      scope.querySelector('#ring-add-dir').addEventListener('click', () => add('dir'));
      scope.querySelector('#ring-add-url').addEventListener('click', () => add('url'));
      scope.querySelectorAll('[data-rename]').forEach(btn => {
        btn.addEventListener('click', async () => {
          const i = Number(btn.dataset.rename);
          const item = PS.cfg.ring && PS.cfg.ring[i];
          if (!item) return;
          const next = await askText({
            title: '修改快捷方式名称',
            label: `路径：${item.path}`,
            placeholder: '输入圆环上显示的自定义名称',
            value: item.name || ''
          });
          if (next === null) return;
          const clean = next.replace(/[\u0000-\u001f\u007f]/g, '').trim();
          item.name = clean || (item.kind === 'url'
            ? item.path.replace(/^https?:\/\//i, '').replace(/\/.*$/, '')
            : item.path.replace(/^.*[\\/]/, '')) || item.path;
          await saveNow({ ring: true });
          render();
        });
      });
      const move = async (i, dir) => {
        const list = PS.cfg.ring || [];
        const j = i + dir;
        if (j < 0 || j >= list.length) return;
        [list[i], list[j]] = [list[j], list[i]];
        await saveNow({ ring: true });
        render();
      };
      scope.querySelectorAll('[data-up]').forEach(btn => {
        btn.addEventListener('click', () => move(Number(btn.dataset.up), -1));
      });
      scope.querySelectorAll('[data-down]').forEach(btn => {
        btn.addEventListener('click', () => move(Number(btn.dataset.down), 1));
      });
      const resetBtn = scope.querySelector('#ring-reset');
      if (resetBtn) resetBtn.addEventListener('click', () => {
        openModalDialog({
          title: '恢复圆环默认',
          bodyHtml: '<p style="margin:0;font-size:13px">确定恢复默认吗？将清空全部圆环快捷方式并关闭「按住出现圆环菜单」。</p>',
          footHtml: '<button type="button" class="btn ghost" id="rr-cancel" autofocus>取消</button><button type="button" class="btn danger" id="rr-ok">确认恢复</button>',
          onMount(dlg) {
            dlg.querySelector('#rr-cancel').addEventListener('click', () => dlg.close('cancel'));
            dlg.querySelector('#rr-ok').addEventListener('click', async () => {
              PS.cfg.ring = [];
              PS.cfg.pet.ring_menu = 0;
              dlg.close('ok');
              await saveNow({ ring: true });
              render();
              toast('已恢复圆环默认');
            });
          }
        });
      });
      scope.querySelectorAll('[data-del]').forEach(btn => {
        btn.addEventListener('click', async () => {
          const i = Number(btn.dataset.del);
          PS.cfg.ring.splice(i, 1);
          await saveNow({ ring: true });
          render();
        });
      });
      // 真图标异步替换矢量兜底（失败/超时就保留矢量，永不空白）
      scope.querySelectorAll('[data-ring-ico]').forEach(el => {
        const i = Number(el.dataset.ringIco);
        const item = (PS.cfg.ring || [])[i];
        const key = item && pathIconCacheKey(item.kind, item.path);
        if (!key) return;
        bridge.getPathIcon(key).then(data => {
          const dec = decodePathIcon(data);
          if (!dec || !el.isConnected) return;
          const cur = (PS.cfg.ring || [])[i];
          if (!cur || cur.path !== item.path) return;
          const c = document.createElement('canvas');
          c.width = dec.w;
          c.height = dec.h;
          c.getContext('2d').putImageData(new ImageData(dec.data, dec.w, dec.h), 0, 0);
          const img = document.createElement('img');
          img.alt = '';
          img.src = c.toDataURL();
          el.replaceChildren(img);
        }).catch(() => { /* 保留矢量兜底 */ });
      });
    }
  };
}

