// 设置面板：帮助与使用说明
import { PS, esc, openModalDialog } from './store.js';

// ---------------- 帮助 ----------------
export function buildHelpHtml() {
  const hideKey = (PS.cfg && PS.cfg.pet && PS.cfg.pet.hide_key) || '未设置';
  const shotKey = (PS.cfg && PS.cfg.pet && PS.cfg.pet.shot_key) || 'Ctrl+Alt+S';
  const shotOn = !!(PS.cfg && PS.cfg.pet && PS.cfg.pet.shot_enabled);
  const ringOn = !!(PS.cfg && PS.cfg.pet && PS.cfg.pet.ring_menu);
  return `
    <div class="help-section">
      <h4>基础互动与快捷操作</h4>
      <ul class="help-list">
        <li><b>左键单击 / 拖拽</b>：单击不会误触抓起动画；拖动移动时进入拎起摆动（支持 360° 无限旋转），松手可自动吸附窗口顶边或任务栏，快速甩出触发抛飞与落地翻滚。</li>
        <li><b>右键角色</b>：快速打开设置面板（可在「设置 → 基础行为」关闭右键打开，避免与系统操作冲突）。</li>
        <li><b>悬停与双击</b>：鼠标悬停角色约 2 秒触发互动动作（默认害羞挠头）；双击角色立即取消当前提醒与飞袜。</li>
        <li><b>Ctrl + 滚轮</b>：在桌宠上按住 Ctrl 滚动滚轮，以当前位置为中心自由缩放体型（每个角色独立记忆大小）。</li>
        <li><b>显示 / 隐藏与多只大壮</b>：全局快捷键（当前：<code>${esc(hideKey)}</code>）一键显隐；系统托盘支持「叫回大壮」；「设置」可调整同屏 1~6 只大壮碰撞互动。</li>
      </ul>
    </div>
    <div class="help-section">
      <h4>外观、自定义角色与动作编排</h4>
      <ul class="help-list">
        <li><b>内置与自定义角色</b>：内置 9 套大壮皮肤；支持导入本地角色文件夹、<code>.zip</code> / <code>.deskboy</code> 角色包，或在角色助手点击「新增角色」创建空白角色（自动附带「清凉·光脚」三个基础动作）。</li>
        <li><b>动作循环与排序</b>：在「动作」页勾选日常循环动作、拖动把手排序、切换顺序/随机播放；鼠标在动作项停留 0.6 秒会持续循环预览该动作并暂停后台自动切换，移开恢复。</li>
        <li><b>定时提醒</b>：在「提醒」页添加一次性或每日提醒；到点先举牌展示文字，随后触发扔袜子互动动画。</li>
      </ul>
    </div>
    <div class="help-section">
      <h4>陪伴、圆环与桌面功能</h4>
      <ul class="help-list">
        <li><b>窗口吸附与置顶</b>：支持跟随前台窗口顶边落座、任务栏防遮挡、全屏应用内强制置顶，以及屏幕边缘贴边偷看与新建文件夹围观（支持 OneDrive 重定向桌面）。</li>
        <li><b>打字与声音响应</b>：支持敲键盘弹出气泡互动、系统音量变化提示与扬声器播放声音自动戴耳机听歌。</li>
        <li><b>圆环快捷菜单（当前：${ringOn ? '已开启' : '默认关闭'}）</b>：在「设置 → 圆环快捷菜单」配置最多 7 个快捷方式（文件/文件夹/网址），按住角色不动约 0.35 秒呼出径向菜单，拖到扇区或中心设置松手即可打开。</li>
        <li><b>全局截图与召唤（截图当前：${shotOn ? '已开启' : '默认关闭'}）</b>：开启截图后按 <code>${esc(shotKey)}</code> 可框选、标注、复制与保存截图；开启「桌面右键召唤大壮」后（Windows 11 位于「显示更多选项」内）可触发纸飞机演出，绝不删除真实文件。</li>
      </ul>
    </div>
    <div class="help-section">
      <h4>角色助手（编辑、抠图与导出）</h4>
      <ul class="help-list">
        <li><b>动作管理</b>：左侧动作列表支持<b>拖动或 ↑/↓ 调整顺序</b>（同步写入导出 JSON 的 <code>actions</code> 与 <code>defaultLoop</code>）、右键删除动作、点击「+基础3动作」一键补充拖拽/飞行/翻滚，顶部「删除当前动作」紧邻「新建动作」。</li>
        <li><b>高清图片归一化</b>：导入或替换的高分辨率透明底图片会自动按非透明像素裁剪并规范化至 1:1 固定尺寸（默认 512×512），同步重算锚点、抓点与选区框，减少内存占用并避免跨端导出后漂移或巨图闪烁。</li>
        <li><b>选区与微动</b>：支持超出原图边界拖动、缩放与旋转微动/眨眼选区（画布自动扩边不裁切，虚线标出原图范围）；「模拟任务栏预览」播放动画时始终以落地锚点居中，滚轮以鼠标为中心缩放。</li>
        <li><b>导出与跨端一致性</b>：多变体角色默认勾选「全变体」导出；<code>dazhuang.log</code> 仅记录调试日志，<code>pet.ini</code> 保存本机个性化状态，角色动作顺序、锚点、选区与素材全部随 ZIP / <code>character.json</code> 完整导出。</li>
        <li><b>快捷与撤销</b>：支持 <code>Ctrl+Z</code> / <code>Ctrl+Y</code> 撤销与重做、方向键微调 1px（Shift ±5px）、<code>Ctrl+S</code> 保存，右侧工具栏可折叠选项栏以增大画布视野，JSON 文本弹窗支持右下角拖动调整大小。</li>
      </ul>
    </div>
    <div class="help-section">
      <h4>在线更新与网络代理</h4>
      <ul class="help-list">
        <li>在「设置 → 在线更新与网络」点击「检查更新」获取新版（开启「检查测试版更新」可接收 Dev 测试版）；下载后强制校验 SHA256，校验通过后自动启动安装。</li>
        <li>支持「跟随系统代理 / 直连 / 自定义代理（http、socks5、socks5h）」。</li>
      </ul>
    </div>`;
}

export function openHelpModal() {
  openModalDialog({
    title: '使用帮助与详细说明',
    className: 'help-dialog',
    bodyHtml: buildHelpHtml(),
    footHtml: '<button type="button" class="btn primary" id="help-ok">我知道了</button>',
    onMount(dlg) {
      const ok = dlg.querySelector('#help-ok');
      if (ok) ok.addEventListener('click', () => dlg.close('ok'));
    }
  });
}

export function renderHelp() {
  return {
    html() {
      return buildHelpHtml();
    },
    bind() {}
  };
}

