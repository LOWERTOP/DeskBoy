// 系统信息窗：仅窗口显示期间每秒采样，关闭即停（无常驻轮询）
import { bridge } from './bridge.js';
import { formatBytes, formatNetRate, sysinfoSampleView, batteryLabel } from './shared/hover_info.js';

const root = document.getElementById('sysinfo-root');
document.addEventListener('contextmenu', e => e.preventDefault()); // 拦原生菜单缩放（stash23）
let timer = null;
let failCount = 0;
let netNullStreak = 0; // 网络无基线连续帧数：首帧/重开窗显示计算中而非 0
let sampling = false; // 防采样重叠乱序写差分基线
const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const pct = v => (Number.isFinite(Number(v)) ? `${Number(v).toFixed(0)}%` : '--');
const bar = v => `<div class="bar"><i style="width:${Math.max(0, Math.min(100, Number(v) || 0))}%"></i></div>`;

function render(d) {
  if (!d) {
    // 首次打开事件竞态/首帧无基线：显示计算中，连续失败才报失败（stash7）
    const view = sysinfoSampleView(failCount, false);
    root.innerHTML = `<div class="card"><div class="head">系统信息</div><div class="body">${view === 'failed' ? '采样失败 --' : '计算中…'}</div></div>`;
    return;
  }
  const disks = (d.disks || []).map(x => {
    const used = x.total > 0 ? (1 - x.free / x.total) * 100 : null;
    return `<div class="row"><span>${esc(x.name)}</span><b>${pct(used)} · 剩 ${formatBytes(x.free)} / ${formatBytes(x.total)}</b></div>${bar(used)}`;
  }).join('') || '<div class="row"><span>硬盘</span><b>--</b></div>';
  netNullStreak = (d.net_down == null && d.net_up == null) ? netNullStreak + 1 : 0;
  const up = Number(d.uptime_secs);
  const upTxt = Number.isFinite(up) ? `${Math.floor(up / 86400)}天 ${Math.floor(up % 86400 / 3600)}时 ${Math.floor(up % 3600 / 60)}分` : '--';
  root.innerHTML = `<div class="card">
    <div class="head">系统信息</div>
    <div class="body">
      <div class="sec">网络</div>
      <div class="row"><span>↓ 下载</span><b>${formatNetRate(d.net_down, netNullStreak)}</b></div>
      <div class="row"><span>↑ 上传</span><b>${formatNetRate(d.net_up, netNullStreak)}</b></div>
      <div class="sec">CPU</div>
      <div class="row"><span>占用</span><b>${pct(d.cpu_pct)}</b></div>${bar(d.cpu_pct)}
      <div class="sec">内存</div>
      <div class="row"><span>占用</span><b>${pct(d.mem_pct)} · ${formatBytes(d.mem_used)} / ${formatBytes(d.mem_total)}</b></div>${bar(d.mem_pct)}
      <div class="sec">硬盘</div>${disks}
      <div class="sec">其他</div>
      <div class="row"><span>运行时长</span><b>${upTxt}</b></div>
      <div class="row"><span>电池</span><b>${esc(batteryLabel(d))}</b></div>
    </div>
    <div class="hint">鼠标移开或点击大壮关闭 · 内容可滚动</div>
  </div>`;
}
async function sample() {
  if (sampling) return;
  sampling = true;
  try {
    const d = await bridge.sysinfoSample();
    if (d) { failCount = 0; render(d); } else { failCount++; render(null); }
  } catch (_) { failCount++; render(null); } finally { sampling = false; }
}
function start() {
  if (timer) return;
  netNullStreak = 0;
  sample();
  timer = setInterval(sample, 1000);
}
function stop() {
  if (timer) { clearInterval(timer); timer = null; }
}
bridge.on('sysinfo-open', start);
bridge.on('sysinfo-closed', stop);
document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); else start(); });
render(null);
// 首开竞态：窗口创建时 sysinfo-open 可能在监听注册前发出，直接自启动采样不等事件
start();
