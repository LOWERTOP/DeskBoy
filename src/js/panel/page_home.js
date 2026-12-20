// 设置面板：首页
import { bridge } from '../bridge.js';
import { actionLabelFor, fmtDuration } from '../config.js';
import { PS, esc, toast, scheduleSave, save, bindSwitches, scaleRow, bindScaleRow , switchHtml } from './store.js';
import { openHelpModal } from './page_help.js';

export function renderHome() {
  const mobile = bridge.isAndroid();
  return {
    html() {
      const p = PS.cfg.pet, st = PS.cfg.stat;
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
      const deskQuick = mobile ? '' : `
      <div class="section">
        <div class="section-title">常用开关</div>
        <div class="grid2">
          <div class="row"><div class="grow"><div class="label">右键菜单</div></div>${switchHtml(p.right_click !== 0, 'right_click')}</div>
          <div class="row"><div class="grow"><div class="label">吸附窗口</div></div>${switchHtml(!!p.follow, 'follow')}</div>
          <div class="row"><div class="grow"><div class="label">全屏置顶</div></div>${switchHtml(p.pin_topmost !== 0, 'pin_topmost')}</div>
          <div class="row"><div class="grow"><div class="label">开机自启</div></div>${switchHtml(!!p.autostart, 'autostart')}</div>
        </div>
        <div class="hint">全部交互、互动、快捷键、代理与更新选项已归类整理至「设置」页；动作循环与排序在「动作」页。</div>
      </div>`;
      return `
      ${mobileCfg}
      <div class="section">
        <div class="section-title">陪伴概览</div>
        <div class="kv">
          <div class="box"><div class="k">当前动作</div><div class="v">${esc(actionLabelFor(PS.activeChar, PS.charState.action || PS.activeChar.defaultAction))}</div></div>
          <div class="box"><div class="k">今日陪伴</div><div class="v">${fmtDuration(st.secs || 0)}</div></div>
          <div class="box"><div class="k">摸头次数</div><div class="v">${st.touch | 0}</div></div>
          <div class="box"><div class="k">敲键次数</div><div class="v">${st.keys | 0}</div></div>
        </div>
      </div>
      ${deskQuick}
      <div class="section">
        <div class="section-title">快捷操作</div>
        <div class="btn-row">
          <button class="btn" id="btn-hide">隐藏桌宠</button>
          <button class="btn" id="btn-recall">把大壮叫回来</button>
          <button class="btn danger" id="btn-quit">退出程序</button>
        </div>
      </div>`;
    },
    bind(scope) {
      bindSwitches(scope, (tag, val) => {
        // autostart 只由 petmain 在 apply 时 setAutostart 一次，面板不再重复调用（M21）
        PS.cfg.pet[tag] = val ? 1 : 0;
        scheduleSave();
      });
      bindScaleRow(scope, 'mob-scale');
      const helpBtn = scope.querySelector('#btn-open-help');
      if (helpBtn) helpBtn.addEventListener('click', () => openHelpModal());
      const seg = scope.querySelector('#inst-seg');
      if (seg) {
        seg.querySelectorAll('button').forEach(btn => {
          btn.addEventListener('click', () => {
            const n = Number(btn.dataset.n) || 0;
            PS.cfg.pet.instances = n;
            seg.querySelectorAll('button').forEach(b => b.classList.toggle('active', b === btn));
            save();
          });
        });
      }
      scope.querySelector('#btn-hide').addEventListener('click', async () => {
        await bridge.emit('panel-cmd', { cmd: 'set-hidden', hidden: true });
        toast(PS.embedded ? '已隐藏，可在 APP 首页重新显示' : `已隐藏，按快捷键 ${PS.cfg.pet.hide_key || 'Ctrl+Alt+H'} 唤回`);
      });
      scope.querySelector('#btn-recall').addEventListener('click', async () => {
        await bridge.emit('panel-cmd', { cmd: 'recall' });
        toast('已经把人叫回屏幕右下角');
      });
      scope.querySelector('#btn-quit').addEventListener('click', async () => {
        await save();
        await bridge.emit('panel-cmd', { cmd: 'quit' });
      });
    }
  };
}

