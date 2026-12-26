// 回归测试：GitHub 加速回退策略（直连超过 1s 切 jsDelivr，gh-proxy / ghfast 作为二级/三级备选）
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = p => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

const {
  DIRECT_FAST_TIMEOUT_MS,
  GITHUB_CDN_PREFIXES,
  toJsDelivrUrl,
  githubUrlCandidates,
  fetchBytesLimited,
  fetchRemoteCharacterPackage,
  isRemoteProxyUrl,
} = await import('../src/js/shared/remote_import.js');

let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };
const eq = (a, b, m) => { assert.deepEqual(a, b, m); n++; };

// 1. 常量与 URL 转换
eq(DIRECT_FAST_TIMEOUT_MS, 10000, '官方源故障切换超时应为 10000ms（避免 1s 误切）');
eq(GITHUB_CDN_PREFIXES, ['https://gh-proxy.com/', 'https://ghfast.top/'], 'gh-proxy 与 ghfast 应保持为备选的备选');

eq(
  toJsDelivrUrl('https://raw.githubusercontent.com/LOWERTOP/DeskBoy/main/src/assets/character.json'),
  'https://cdn.jsdelivr.net/gh/LOWERTOP/DeskBoy@main/src/assets/character.json',
  'raw.githubusercontent.com 应转换为 jsDelivr 地址'
);
eq(
  toJsDelivrUrl('https://raw.githubusercontent.com/LOWERTOP/DeskBoy/refs/heads/main/pack.zip?v=1#top'),
  'https://cdn.jsdelivr.net/gh/LOWERTOP/DeskBoy@main/pack.zip?v=1',
  'refs/heads 应转换为 jsDelivr 并保留查询串、去掉 hash'
);
eq(
  toJsDelivrUrl('https://github.com/LOWERTOP/DeskBoy/blob/main/src/assets/character.json'),
  'https://cdn.jsdelivr.net/gh/LOWERTOP/DeskBoy@main/src/assets/character.json',
  'github.com/blob 应转换为 jsDelivr 地址'
);
eq(
  toJsDelivrUrl('https://github.com/LOWERTOP/DeskBoy/raw/v1.0/char.zip'),
  'https://cdn.jsdelivr.net/gh/LOWERTOP/DeskBoy@v1.0/char.zip',
  'github.com/raw 应转换为 jsDelivr 地址'
);
eq(
  toJsDelivrUrl('https://github.com/LOWERTOP/DeskBoy/releases/download/v1.0/DaZhuang-Setup.exe'),
  null,
  'Release 二进制不被 jsDelivr 支持，应返回 null'
);
eq(
  toJsDelivrUrl('https://api.github.com/repos/LOWERTOP/DeskBoy/releases?per_page=10'),
  null,
  'GitHub API 不被 jsDelivr 支持，应返回 null'
);
eq(toJsDelivrUrl('http://raw.githubusercontent.com/a/b/main/c.json'), null, '非 HTTPS 不应自动转换');
eq(toJsDelivrUrl('https://raw.githubusercontent.com/a/b/main/../secret'), null, '含 .. 路径应拒绝转换');
eq(toJsDelivrUrl('https://example.com/char.zip'), null, '非 GitHub 域名不应转换');

// 2. 候选顺序
const rawUrl = 'https://raw.githubusercontent.com/LOWERTOP/DeskBoy/main/char.json';
eq(
  githubUrlCandidates(rawUrl),
  [
    rawUrl,
    'https://cdn.jsdelivr.net/gh/LOWERTOP/DeskBoy@main/char.json',
    'https://gh-proxy.com/' + rawUrl,
    'https://ghfast.top/' + rawUrl,
  ],
  'raw URL 候选顺序应为 直连 -> jsDelivr -> gh-proxy -> ghfast'
);

const relUrl = 'https://github.com/LOWERTOP/DeskBoy/releases/download/v3.0/DaZhuang-Setup.exe';
eq(
  githubUrlCandidates(relUrl),
  [
    relUrl,
    'https://gh-proxy.com/' + relUrl,
    'https://ghfast.top/' + relUrl,
  ],
  'Release 资产候选顺序应跳过 jsDelivr，保留 直连 -> gh-proxy -> ghfast'
);

const nonGhUrl = 'https://example.com/pack.zip';
eq(githubUrlCandidates(nonGhUrl), [nonGhUrl], '非 GitHub 地址不应附加镜像');

const okResp = text => ({
  ok: true,
  status: 200,
  headers: { get: k => (k.toLowerCase() === 'content-type' ? 'application/json' : null) },
  body: null,
  async arrayBuffer() { return new TextEncoder().encode(text).buffer; },
});
const errResp = status => ({
  ok: false,
  status,
  headers: { get: () => null },
  body: null,
  async arrayBuffer() { return new ArrayBuffer(0); },
});

// 3. 直连响应超过 fastTimeoutMs 时自动切 jsDelivr
{
  const seen = [];
  const slowThenJsd = (url, opts) => new Promise((resolve, reject) => {
    seen.push(url);
    if (url === rawUrl) {
      const t = setTimeout(() => resolve(okResp('{"ok":"direct"}')), 200);
      if (opts && opts.signal) {
        opts.signal.addEventListener('abort', () => { clearTimeout(t); reject(new Error('aborted')); });
      }
      return;
    }
    if (url.startsWith('https://cdn.jsdelivr.net/gh/')) {
      resolve(okResp('{"ok":"jsdelivr"}'));
      return;
    }
    reject(new Error('unexpected ' + url));
  });
  const res = await fetchBytesLimited(slowThenJsd, rawUrl, 1024, '清单', { fastTimeoutMs: 40, timeoutMs: 500 });
  eq(seen, [rawUrl, 'https://cdn.jsdelivr.net/gh/LOWERTOP/DeskBoy@main/char.json'], '直连慢响应应立刻切 jsDelivr');
  eq(new TextDecoder().decode(res.bytes), '{"ok":"jsdelivr"}', '应返回 jsDelivr 数据');
}

// 4. 直连快速响应时不切换
{
  const seen = [];
  const fastDirect = async url => { seen.push(url); return okResp('fast'); };
  const res = await fetchBytesLimited(fastDirect, rawUrl, 1024, '清单', { fastTimeoutMs: 200, timeoutMs: 500 });
  eq(seen, [rawUrl], '直连快速成功不应请求镜像');
  eq(new TextDecoder().decode(res.bytes), 'fast', '应返回直连数据');
}

// 5. HTTP 404 不空转镜像
{
  const seen = [];
  const notFound = async url => { seen.push(url); return errResp(404); };
  await assert.rejects(
    () => fetchBytesLimited(notFound, rawUrl, 1024, '素材', { fastTimeoutMs: 50, timeoutMs: 500 }),
    /HTTP 404/
  );
  eq(seen, [rawUrl], '404 应立即结束，不浪费镜像请求');
}

// 6. jsDelivr 失败后依次回退 gh-proxy -> ghfast
{
  const seen = [];
  const onlyGhfast = async url => {
    seen.push(url);
    if (url.startsWith('https://ghfast.top/')) return okResp('from-ghfast');
    return errResp(502);
  };
  const res = await fetchBytesLimited(onlyGhfast, rawUrl, 1024, '素材', { fastTimeoutMs: 50, timeoutMs: 500 });
  eq(seen, githubUrlCandidates(rawUrl), '应严格按 直连 -> jsDelivr -> gh-proxy -> ghfast 回退');
  eq(new TextDecoder().decode(res.bytes), 'from-ghfast', '最终应由 ghfast 兜底成功');
}

// 7. 全部快速/镜像失败后，用完整超时兜底重试一次直连
{
  const seen = [];
  let directCalls = 0;
  const slowDirectOnly = (url, opts) => new Promise((resolve, reject) => {
    seen.push(url);
    if (url === rawUrl) {
      directCalls++;
      if (directCalls === 1) {
        const t = setTimeout(() => resolve(okResp('late')), 200);
        if (opts && opts.signal) {
          opts.signal.addEventListener('abort', () => { clearTimeout(t); reject(new Error('aborted')); });
        }
        return;
      }
      resolve(okResp('retry-ok'));
      return;
    }
    resolve(errResp(503));
  });
  const res = await fetchBytesLimited(slowDirectOnly, rawUrl, 1024, '素材', { fastTimeoutMs: 40, timeoutMs: 500 });
  eq(directCalls, 2, '所有镜像失败后应以完整超时再试一次直连');
  eq(new TextDecoder().decode(res.bytes), 'retry-ok', '慢直连兜底应成功');
}

// 8. fetchRemoteCharacterPackage 复用已胜出路由（避免每个素材重复等 1s）
{
  const manifestUrl = 'https://raw.githubusercontent.com/LOWERTOP/DeskBoy/main/pkg/character.json';
  const manifestJson = JSON.stringify({
    id: 'testchar',
    name: 'Test',
    actions: [{ id: 'idle', frames: [{ file: 'a.webp' }] }],
  });
  const seen = [];
  const fakeFetch = (url, opts) => new Promise((resolve, reject) => {
    seen.push(url);
    if (url.startsWith('https://raw.githubusercontent.com/')) {
      const t = setTimeout(() => resolve(errResp(504)), 200);
      if (opts && opts.signal) {
        opts.signal.addEventListener('abort', () => { clearTimeout(t); reject(new Error('aborted')); });
      }
      return;
    }
    if (url.endsWith('/character.json')) return resolve(okResp(manifestJson));
    if (url.endsWith('/a.webp')) return resolve(okResp('PNGDATA'));
    return resolve(errResp(404));
  });
  const pkg = await fetchRemoteCharacterPackage(manifestUrl, { fetchImpl: fakeFetch, fastTimeoutMs: 40 });
  eq(pkg.mode, 'json', '应识别 json 远程角色包');
  eq(
    seen.filter(u => u.includes('a.webp')),
    ['https://cdn.jsdelivr.net/gh/LOWERTOP/DeskBoy@main/pkg/a.webp'],
    '清单已切 jsDelivr 后，后续素材应直接优先走 jsDelivr'
  );
}

// 9. Rust 与 Android 源码静态守卫 & 镜像一致
const updaterRs = read('src-tauri/src/updater.rs');
const petBridgeKt = read('android/app/src/main/java/com/dazhuang/pet/PetBridge.kt');
const riSrc = read('src/js/shared/remote_import.js');
const riMirror = read('android/app/src/main/assets/pet/js/shared/remote_import.js');

ok(riSrc === riMirror, 'remote_import.js 与 Android 镜像必须逐字一致');
ok(updaterRs.includes('const DIRECT_FAST_TIMEOUT_MS: u64 = 10000;'), 'updater.rs 官方源故障切换超时应为 10000ms');
ok(updaterRs.includes('pub fn proxy_fetch_bytes('), 'updater.rs 应提供走内置代理的 proxy_fetch_bytes');
ok(updaterRs.includes('pub fn to_jsdelivr_url(') && updaterRs.includes('https://cdn.jsdelivr.net/gh/'),
  'updater.rs 应提供 jsDelivr 转换');
ok(updaterRs.includes('const BETA_CDN_PREFIXES: [&str; 2] = ["https://gh-proxy.com/", "https://ghfast.top/"];'),
  'updater.rs 保留 gh-proxy / ghfast 为备选的备选');
ok(updaterRs.includes('https://api.github.com/repos/LOWERTOP/DeskBoy/releases?per_page=10'),
  'updater.rs BETA_REPO_API 不得更改');
ok(updaterRs.includes('send_with_header_timeout('), 'updater.rs 下载应使用响应头超时而非截断整包下载');

const libRs = read('src-tauri/src/lib.rs');
ok(libRs.includes('async fn proxy_fetch(') && libRs.includes('updater::proxy_fetch_bytes('),
  'lib.rs 应暴露并注册走内置代理的 proxy_fetch 命令');

ok(petBridgeKt.includes('const val DIRECT_FAST_TIMEOUT_MS = 10000'), 'PetBridge.kt 官方源故障切换超时应为 10000ms');
ok(petBridgeKt.includes('fun proxyFetch(') && petBridgeKt.includes('openHttp(trimmed)'),
  'PetBridge.kt 应提供走内置代理的 proxyFetch');
ok(petBridgeKt.includes('private fun toJsDelivrUrl(') && petBridgeKt.includes('https://cdn.jsdelivr.net/gh/'),
  'PetBridge.kt 应提供 jsDelivr 转换');
ok(petBridgeKt.includes('val BETA_CDN_PREFIXES = listOf("https://gh-proxy.com/", "https://ghfast.top/")'),
  'PetBridge.kt 保留 gh-proxy / ghfast 为备选的备选');
ok(petBridgeKt.includes('c.readTimeout = 120000'), 'PetBridge.kt 收到响应头后应放宽读超时至 120s');
ok(petBridgeKt.includes('https://api.github.com/repos/LOWERTOP/DeskBoy/releases?per_page=10'),
  'PetBridge.kt BETA_REPO_API 不得更改');

const animDec = read('src/js/anim_decoder.js');
const bridgeJs = read('src/js/bridge.js');
ok(bridgeJs.includes('async proxyFetch(') && bridgeJs.includes('globalThis.__deskboyProxyFetch'),
  'bridge.js 应提供 proxyFetch 并挂载全局代理抓取入口');
ok(animDec.includes('globalThis.__deskboyProxyFetch') && animDec.includes('githubUrlCandidates(url)'),
  'anim_decoder.js 应支持远程 GitHub 图片走内置代理并故障回退 CDN');
ok(animDec.includes('isRemoteProxyUrl(url)'),
  'anim_decoder.js 必须用 isRemoteProxyUrl 排除本地虚拟协议');
ok(bridgeJs.includes('isRemoteProxyUrl(clean)') && bridgeJs.includes('isRemoteProxyUrl(url)'),
  'bridge.js 必须用 isRemoteProxyUrl 排除本地虚拟协议');

// 10. 本地虚拟协议 / 回环地址不得走内置代理（Dev.70 热更新失败回归）
eq(isRemoteProxyUrl('http://petchar.localhost/mychar/idle/0.png'), false, 'petchar.localhost 不应走代理');
eq(isRemoteProxyUrl('https://petchar.localhost/mychar/idle/0.png'), false, 'https petchar.localhost 不应走代理');
eq(isRemoteProxyUrl('http://tauri.localhost/assets/a.png'), false, 'tauri.localhost 不应走代理');
eq(isRemoteProxyUrl('http://petshot.localhost/shot.png'), false, 'petshot.localhost 不应走代理');
eq(isRemoteProxyUrl('http://asset.localhost/a.png'), false, 'asset.localhost 不应走代理');
eq(isRemoteProxyUrl('https://appassets.androidplatform.net/petchar/mychar/0.png'), false, 'Android appassets 不应走代理');
eq(isRemoteProxyUrl('http://localhost:1420/index.html'), false, 'localhost 不应走代理');
eq(isRemoteProxyUrl('http://127.0.0.1:8080/a.png'), false, '127.0.0.1 不应走代理');
eq(isRemoteProxyUrl('http://[::1]:8080/a.png'), false, '[::1] 不应走代理');
eq(isRemoteProxyUrl('file:///tmp/a.png'), false, 'file:// 不应走代理');
eq(isRemoteProxyUrl('data:image/png;base64,AAA='), false, 'data: 不应走代理');
eq(isRemoteProxyUrl('blob:http://tauri.localhost/abc'), false, 'blob: 不应走代理');
eq(isRemoteProxyUrl('https://raw.githubusercontent.com/LOWERTOP/DeskBoy/main/a.png'), true, 'GitHub raw 应走内置代理');
eq(isRemoteProxyUrl('https://cdn.jsdelivr.net/gh/LOWERTOP/DeskBoy@main/a.png'), true, 'jsDelivr 应走内置代理');

// 11. 热更新失败时回滚 charSpec/cfg/loopState/dwellUntil，避免拖拽/落地无法恢复
const petMainJs = read('src/js/pet/main.js');
ok(
  petMainJs.includes('if (prevCharSpec) S.charSpec = prevCharSpec;')
  && petMainJs.includes('if (prevCfg) S.cfg = prevCfg;')
  && petMainJs.includes('engine.setLoop(prevLoopState.loop, prevLoopState.order, prevLoopState.seq,'),
  'pet/main.js 热更新失败时必须回滚 S.charSpec、S.cfg 与动作循环状态'
);

console.log(`test_github_mirror_fallback: ${n} assertions passed`);
