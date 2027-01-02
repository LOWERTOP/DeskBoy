// 回归测试：袜子专项优化（飞行只画一次 / 命中预烘焙 / 取消无效位置更新 / 性能模式降帧保速 / Windows 原生分层窗渲染）
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = p => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };

const sockJs = read('src/js/sock.js');
const sockNativeJs = read('src/js/pet/sock_native.js');
const bridgeJs = read('src/js/bridge.js');
const libRs = read('src-tauri/src/lib.rs');
const winRs = read('src-tauri/src/win.rs');
const macRs = read('src-tauri/src/mac.rs');

// 1. 飞行阶段：静态贴图只绘制一次，实时计算轨迹
ok(sockJs.includes('staticDrawn: sp.length === 1'), 'sock.js 应对单帧静态贴图标记 staticDrawn');
ok(sockJs.includes('if (!fly.staticDrawn)'), 'sock.js 飞行阶段静态贴图不得每帧重绘');
ok(winRs.includes('UpdateLayeredWindow(') && winRs.includes('SetWindowPos('),
  'win.rs 原生渲染飞行阶段应只上传一次位图，后续仅 SetWindowPos 更新坐标');

// 2. 命中阶段：提前烘焙星爆、闪光、冲击波和弹字动画
ok(sockJs.includes('function getBakedImpactFrames(') && sockJs.includes('impactBakeCache'),
  'sock.js 应提前烘焙命中特效帧并缓存复用');
const sockImpactJs = read('src/js/shared/sock_impact.js');
ok(sockImpactJs.includes('export function renderImpactLayerTo(') && sockJs.includes("from './shared/sock_impact.js'"),
  'sock.js 与原生渲染应共享 shared/sock_impact.js 的 Canvas 2D 星爆绘制公式');
ok(winRs.includes('pub fn native_sock_cache_impact(') && winRs.includes('NATIVE_IMPACT_CACHE') && winRs.includes('image::load_from_memory('),
  'win.rs 原生渲染应解码并缓存前端 Canvas 2D 烘焙的星爆帧表');

// 3. 窗口通信：取消无效位置更新（整数像素相同跳过 + 震屏结束后仅归位一次）
ok(sockJs.includes('if (!force && rx === lastMoveX && ry === lastMoveY) return;'),
  'sock.js 整数坐标未变时应跳过 sock_move IPC');
ok(sockJs.includes('else if (!fx.settled)'), 'sock.js 震屏结束后应只归位一次，取消后续无效位置更新');
ok(winRs.includes('if ix != last_ix || iy != last_iy') && winRs.includes('else if !settled'),
  'win.rs 原生渲染应跳过相同坐标且震屏后停止位置更新');

// 4. 性能模式：限制特效帧率，保持飞行速度不变
ok(sockJs.includes('const fxInterval = fx.perfMode ? (1 / 15) : (1 / 30);'),
  'sock.js 性能模式应将命中特效帧率限制为 15fps');
ok(sockJs.includes('const p = (t - fly.t0) / (fly.dur || SOCK_FLY_DUR);'),
  'sock.js 飞行进度应按真实时间计算以保持飞行速度不变');
ok(winRs.includes('if perf_mode { 66 } else { 33 }') && winRs.includes('let p = elapsed / dur;'),
  'win.rs 性能模式应限制特效帧率并按真实经过时间保持飞行速度不变');

// 5. 原生渲染：Windows 彻底跳过 sock WebView2，macOS/非Win 补齐 stub
ok(sockNativeJs.includes('export async function buildNativeSockPayload(') && sockNativeJs.includes('buildNativeImpactSheet('),
  'pet 侧应提供 buildNativeSockPayload 复用静态贴图与 Canvas 2D WebP 星爆帧表');
ok(bridgeJs.includes('nativeReady:') && bridgeJs.includes('nativeSprite:') && bridgeJs.includes('nativeImpact:') && bridgeJs.includes('nativeImpactKey:'),
  'bridge.js 应透传 nativeReady / nativeSprite / nativeImpact / nativeImpactKey / perfMode');
ok(libRs.includes('if platform::native_sock_available() && native_ready.unwrap_or(false)'),
  'sock_prepare 在 Windows 原生可用时应跳过创建 sock WebView2');
ok(libRs.includes('platform::native_sock_start(') && libRs.includes('platform::native_sock_stop('),
  'sock_start 与 sock_hide 应接入原生分层窗渲染与停止');
ok(macRs.includes('pub fn native_sock_start(') && macRs.includes('pub fn native_sock_cache_impact(') && macRs.includes('pub fn native_sock_available() -> bool { false }'),
  'mac.rs 应补齐 native_sock_* stub');
ok(libRs.includes('pub fn native_sock_cache_impact(') && libRs.includes('pub fn native_sock_available() -> bool { false }'),
  'lib.rs 非 win/mac 占位 platform 模块应补齐 native_sock_* stub');

// 6. 审查加固项：Arc 零拷贝复用、Win32 DC 判零与类注册重试、launchProjectile 异步后取消校验
ok(
  winRs.includes('frames: std::sync::Arc<Vec<Vec<u8>>>')
  && winRs.includes('std::sync::Arc::clone(&set.frames)')
  && !winRs.includes('let mut work = vec![0u8; dib_len];')
  && winRs.includes('dib.copy_from_slice(&baked[idx]);'),
  'win.rs 命中缓存应使用 Arc<Vec<Vec<u8>>> 零拷贝复用且直接写入 DIB 无多余整帧拷贝'
);
const sockStartFn = libRs.slice(libRs.indexOf('async fn sock_start('), libRs.indexOf('fn sock_take_pending('));
ok(
  sockStartFn.indexOf('destroy_sock_window(&app, &state, "native-takeover");') >= 0
  && sockStartFn.indexOf('destroy_sock_window(&app, &state, "native-takeover");') < sockStartFn.indexOf('platform::native_sock_start('),
  'sock_start 原生接管前应先销毁遗留 WebView2 sock 窗再启动原生窗，避免 set_sock_hwnd(0) 竞态清零'
);
ok(
  winRs.includes('static NATIVE_SOCK_CLASS_REG: OnceLock<std::sync::Mutex<bool>>')
  && winRs.includes('if screen_dc == 0')
  && winRs.includes('if mem_dc == 0'),
  'win.rs 应支持类注册失败重试并显式检查 screen_dc / mem_dc 非零'
);
const reactionsJs = read('src/js/pet/reactions.js');
const launchBlock = reactionsJs.slice(reactionsJs.indexOf('export async function launchProjectile('), reactionsJs.indexOf('export function updateRemind('));
const nativeAwaitIdx = launchBlock.indexOf('await buildNativeSockPayload(');
ok(
  nativeAwaitIdx >= 0
  && launchBlock.indexOf('if (!opts.preview && (!S.remind || S.remind.id !== rid)) return false;', nativeAwaitIdx) > nativeAwaitIdx
  && launchBlock.indexOf('if (opts.preview && engine.act !== opts.action) return false;', nativeAwaitIdx) > nativeAwaitIdx,
  'launchProjectile 在 await buildNativeSockPayload 后应再次校验提醒/预览取消状态'
);

console.log(`test_sock_perf: ${n} assertions passed`);
