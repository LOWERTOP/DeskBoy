// stash11 冒烟：按 kaiwen 真实操作顺序的状态序列 + Win32 调用层核对 +
// 全特效每帧操作量计数。本机无 Windows 实机：逻辑/参数/计数在此验，
// 真实窗口层级、OLE 拖入、SendInput 落点只能实机确认（说明里明示）。
import { drawMicroFxRegion, cachedRadialGradient } from '../src/js/shared/micro_fx.js';
import { adaptiveFxDensity, fxEmaNext } from '../src/js/shared/perf_mode.js';
import { loadConfig, serializeConfig } from '../src/js/config.js';

import { harness } from './test_harness.mjs';
const { ok, read, count } = harness();
const win = read('src-tauri/src/win.rs');
const lib = read('src-tauri/src/lib.rs');
const zlog = read('src-tauri/src/zorder_logic.rs');
const petMain = read('src/js/pet/main.js');
const stashJs = read('src/js/stash.js');
const pageStash = read('src/js/panel/page_stash.js');
const bridge = read('src/js/bridge.js');

// ── 1. 置顶：决策表两处洞 ──
// 序列：面板开着 -> 任务管理器激活盖住面板+桌宠 -> 天花板在遮挡之下不封顶
ok(!zlog.includes('interleaved_ceiling_below_obscurer_does_not_cap') && !zlog.includes('topmost_obscurer_reraises_within_band'),
  'stash32 zorder 死表单测已删（口径与 stash31 单决策相反）');
ok(!zlog.includes('AboveKind') && !zlog.includes('fn z_decision') && !zlog.includes('fn classify_above'),
  '旧决策表/封顶兜底已删');
ok(win.includes('obscured = true;'), 'stash31 上方普通遮挡判定在位');
// PET_DRAGGING 残留看门狗
ok(win.includes('PET_DRAGGING.store(false, Ordering::Relaxed);')
  && win.includes('if lbutton_down() || rbutton_down()'),
  '拖拽标志残留时鼠标松开自动清除，守护不永久早返回');
// 前台变化延迟复检
ok(win.includes('let trigger = if event == EVENT_SYSTEM_FOREGROUND || event == EVENT_OBJECT_REORDER')
  && win.includes('schedule_taskbar_recheck();'),
  '普通窗口激活后 16/40/70ms 复检补抬（z_event 合并条件）');
// 诊断证据
ok(win.includes('pub fn z_diag()') && lib.includes('z-diag {}'),
  '开发者模式落 Z 序诊断行到 dazhuang.log');
ok(lib.includes('ini_bool(&t, "dev_overlay", false)'), '诊断日志受开发者模式门控，默认关零开销');

// ── 2. 拖图入箱：外部拖拽穿透 ──
ok(lib.includes('let drop_hover = lbtn') && lib.includes('&& !held_inside')
  && lib.includes('&& opaque') && lib.includes('state.stash_on.load'),
  '外部拖拽进入可见像素临时取消穿透（stash12 改口径，透明区不提示）');
ok(lib.includes('} else if drop_arm {'), 'drop_arm 时 ignore=false，OLE 能选中桌宠（stash13 提前到窗口矩形；stash17 编辑期穿透在其前）');
ok(lib.includes('"drop-hover"'), '悬停提示事件发给桌宠前端');
ok(petMain.includes("bridge.on('drop-hover'") && petMain.includes('松开存到暂存区'),
  '悬停显示「松开存到暂存区」气泡（stash13 去虚线框、改脑袋上方）');
ok(petMain.includes("bridge.on('tauri://drag-over'"), 'drag-over 持续提示不闪烁');
ok(petMain.includes('stashAddFiles(paths)'), '松手多文件批量入箱（既有路径）');

// ── 3. 点击直达粘贴 ──
ok(lib.includes('stash_paste_target') && lib.includes('platform::foreground_hwnd()'),
  '打开抽屉前记录前台窗口为粘贴目标');
ok(lib.includes('ini_bool(&t, "stash_direct_paste", true)'), '直达粘贴开关默认开、可关');
ok(lib.includes('close_stash_drawer(&app);\n    if target == 0'),
  '先关抽屉再恢复焦点，粘贴不打进抽屉');
ok(win.includes('pub fn focus_window') && win.includes('GetForegroundWindow() == hwnd'),
  '焦点恢复后验证前台确实是目标才粘贴');
ok(win.includes('sent == inputs.len() as u32'), 'SendInput 4 事件全注入才算成功');
ok(win.includes('_pad: [u8; 8]'), 'INPUT 结构体 40 字节（cbSize 正确否则 SendInput 失败）');
ok(lib.includes('platform::foreground_hwnd() != target'),
  '发送前再核前台，防切窗打错地方');
ok(!/vault_copy[\s\S]{0,400}send_ctrl_v/.test(lib), '密码本路径不自动粘贴');
ok(stashJs.includes('bridge.stashCopyPaste(it.id)'), '抽屉点击走直达粘贴');
ok(bridge.includes("invoke('stash_copy_paste'"), 'bridge 接线');
ok(pageStash.includes("'stash_direct_paste'"), '管理页有开关');
// 配置往返：关掉后保存/读回不被默认值冲掉
{
  const cfg = loadConfig('[pet]\nstash_direct_paste=0\n');
  ok(cfg.pet.stash_direct_paste === 0, 'stash_direct_paste=0 读回为关');
  const out = serializeConfig(cfg);
  ok(/stash_direct_paste = 0/.test(out), '保存写回 0，不冲回默认开');
  const cfg2 = loadConfig('[pet]\n');
  ok(cfg2.pet.stash_direct_paste === 1, '老配置无此键默认开');
}

// ── 4. 全特效每帧操作量（mock ctx 计数）──
function mockCtx() {
  const counts = {};
  const grad = { addColorStop() { counts.addColorStop = (counts.addColorStop || 0) + 1; } };
  const ctx = new Proxy({}, {
    get(_t, k) {
      if (k === 'createRadialGradient') return () => { counts.createRadialGradient = (counts.createRadialGradient || 0) + 1; return grad; };
      if (k === 'measureText') return () => ({ width: 40 });
      return (..._a) => { counts[k] = (counts[k] || 0) + 1; };
    },
    set() { return true; },
  });
  return { ctx, counts };
}
const rect = { x: 0, y: 0, w: 200, h: 200 };
const ops = {};
for (const mode of ['snow', 'leaves', 'sakura', 'sparkle', 'hearts', 'tears', 'sweat',
  'vein', 'steam', 'blush', 'halo', 'dust', 'zzz', 'dizzy', 'notes', 'ripple',
  'landRing', 'breathBubble', 'exclaim', 'question', 'ghost', 'typingBubbles']) {
  const { ctx, counts } = mockCtx();
  drawMicroFxRegion(ctx, { mode, amp: 6, period: 2.4 }, rect, 1.0, {});
  ops[mode] = Object.values(counts).reduce((a, b) => a + b, 0);
  ok(ops[mode] > 0, `${mode} 有绘制`);
  ok(ops[mode] <= 120, `${mode} 每帧操作量 ${ops[mode]} <= 120（封顶防卡帧）`);
}
// 雪花批量：stroke 只 2 次（两档 alpha），旧版 14 粒子×3=42 次
{
  const { ctx, counts } = mockCtx();
  drawMicroFxRegion(ctx, { mode: 'snow', amp: 6, period: 2.4 }, rect, 1.0, {});
  ok(counts.stroke === 2, `雪花 stroke 批量为 2 次（旧 42），实际 ${counts.stroke}`);
  ok(!counts.save || counts.save <= 1, '雪花无逐粒 save/restore');
  const half = mockCtx();
  drawMicroFxRegion(half.ctx, { mode: 'snow', amp: 6, period: 2.4 }, rect, 1.0, { density: 0.5 });
  ok((half.counts.moveTo || 0) < (counts.moveTo || 0), '密度减半粒子操作量下降');
}
// 渐变缓存：同 ctx 第二帧不新建
{
  const { ctx, counts } = mockCtx();
  drawMicroFxRegion(ctx, { mode: 'halo', amp: 6, period: 2.4 }, rect, 1.0, {});
  drawMicroFxRegion(ctx, { mode: 'halo', amp: 6, period: 2.4 }, rect, 1.1, {});
  ok(counts.createRadialGradient === 1, `光晕渐变缓存：两帧只建 1 次，实际 ${counts.createRadialGradient}`);
  const b = mockCtx();
  drawMicroFxRegion(b.ctx, { mode: 'blush', amp: 6, period: 2.4 }, rect, 1.0, {});
  drawMicroFxRegion(b.ctx, { mode: 'blush', amp: 6, period: 2.4 }, rect, 1.1, {});
  ok(b.counts.createRadialGradient === 2, `脸红渐变缓存：两帧只建 2 次（左右各一），实际 ${b.counts.createRadialGradient}`);
}
// 自适应密度
ok(adaptiveFxDensity(3, false) === 1, '渲染快不降粒子');
ok(adaptiveFxDensity(8, false) === 0.7, '渲染慢降到 0.7');
ok(adaptiveFxDensity(15, false) === 0.45, '渲染很慢降到 0.45');
ok(adaptiveFxDensity(15, true) === 0.225, '性能模式基线减半再叠自适应');
ok(fxEmaNext(0, 16) === 16 && fxEmaNext(10, 20) > 10 && fxEmaNext(10, 20) < 20, 'EMA 平滑');
// 无 shadowBlur（最贵绘制属性）出现在微特效路径
ok(!read('src/js/shared/micro_fx.js').includes('shadowBlur'), '微特效无 shadowBlur');

console.log(`test_stash11 ok (${count()} assertions) ops=${JSON.stringify(ops)}`);
