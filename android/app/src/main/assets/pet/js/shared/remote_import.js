// 远程角色包（character.json 或 .zip/.deskboy）校验、抓取与安装公共工具
import { collectActionBlinkPatchFiles } from './baked_assets.js';
import { parseZipBlob, unwrapTopFolder, MAX_ZIP_BYTES, MAX_ENTRY_BYTES } from './zip.js';

const RESERVED_CHAR_IDS = new Set(['dazhuang', 'dazhuang_online', 'builtin', 'default', 'assets']);

function isLocalOrPrivateHost(hostname) {
  const h = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return false;
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local')) return true;
  if (h === '0.0.0.0') return true;
  if (h.includes(':') && (h === '::1' || h.startsWith('fe80:') || h.startsWith('fc') || h.startsWith('fd'))) return true;
  const ipv4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 169 && b === 254) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  return false;
}

/**
 * 判断 URL 是否应走原生内置代理（排除 Tauri/Android WebView 虚拟协议域名与本机回环）。
 * 例如 Windows 的 http://petchar.localhost、http://tauri.localhost、http://petshot.localhost
 * 与 Android 的 https://appassets.androidplatform.net/petchar 必须由 WebView 自行拦截加载，
 * 交给 reqwest/OkHttp 只会请求失败并导致本地角色热更新失败。
 */
export function isRemoteProxyUrl(rawUrl) {
  const clean = String(rawUrl || '').trim();
  if (!/^https?:\/\//i.test(clean)) return false;
  let parsed;
  try {
    parsed = new URL(clean);
  } catch (_) {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
  try {
    if (typeof location !== 'undefined' && location && location.origin && location.origin !== 'null'
      && parsed.origin === location.origin) {
      return false;
    }
  } catch (_) { /* 忽略 */ }
  const h = String(parsed.hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return false;
  if (h === 'localhost' || h.endsWith('.localhost')) return false;
  if (h === '127.0.0.1' || h === '0.0.0.0' || h === '::1') return false;
  if (h === 'appassets.androidplatform.net') return false;
  return true;
}

export function validateRemoteCharacterUrl(rawUrl) {
  const clean = String(rawUrl || '').trim();
  if (!clean) throw new Error('请输入在线角色 URL（支持 character.json 或 .zip/.deskboy）');
  let parsed;
  try {
    parsed = new URL(clean);
  } catch (_) {
    throw new Error('URL 格式不正确，请以 https:// 或 http:// 开头');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('仅支持 http:// 或 https:// 在线地址');
  }
  return parsed.href;
}

export function inspectRemoteCharacterUrl(rawUrl) {
  const url = validateRemoteCharacterUrl(rawUrl);
  const parsed = new URL(url);
  const isInsecure = parsed.protocol === 'http:';
  const isLocalOrPrivate = isLocalOrPrivateHost(parsed.hostname);
  const warnings = [];
  if (isInsecure) warnings.push('未加密 HTTP 连接');
  if (isLocalOrPrivate) warnings.push('本地回环或内网地址');
  return { url, isInsecure, isLocalOrPrivate, warnings };
}

export function normalizeRelAssetPath(rawPath) {
  if (!rawPath || typeof rawPath !== 'string') return '';
  const trimmed = rawPath.trim();
  if (!trimmed) return '';
  if (/^(https?:|data:|blob:)/i.test(trimmed)) return '';
  const norm = trimmed.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!norm || norm.includes('\0')) return '';
  const parts = norm.split('/').filter(Boolean);
  if (!parts.length || parts.some(p => p === '..' || p === '.')) return '';
  return parts.join('/');
}

function joinDirAndFile(dir, file) {
  const f = normalizeRelAssetPath(file);
  if (!f) return '';
  if (!dir) return f;
  const d = normalizeRelAssetPath(dir);
  if (!d) return f;
  if (f.startsWith(d + '/')) return f;
  return `${d}/${f}`;
}

export function collectCharacterAssetPaths(manifest) {
  const out = new Set();
  if (!manifest || typeof manifest !== 'object') return [];
  const add = p => {
    const clean = normalizeRelAssetPath(p);
    if (clean) out.add(clean);
  };
  const variants = Array.isArray(manifest.variants) ? manifest.variants : [];
  const variantDirs = variants
    .map(v => (v && typeof v.dir === 'string' ? normalizeRelAssetPath(v.dir) : ''))
    .filter(Boolean);

  if (manifest.avatar) add(manifest.avatar);

  const actions = Array.isArray(manifest.actions) ? manifest.actions : [];
  for (const act of actions) {
    if (!act || typeof act !== 'object') continue;
    const files = [];
    if (Array.isArray(act.frames)) {
      for (const f of act.frames) {
        if (f && f.file) files.push(f.file);
      }
    }
    files.push(...collectActionBlinkPatchFiles(act.blink));
    for (const variant of variants) {
      const ov = act.skinOverrides?.[variant?.id];
      if (!ov) continue;
      const addVariant = file => add(joinDirAndFile(variant.dir, file));
      for (const file of collectActionBlinkPatchFiles(ov.blink)) addVariant(file);
      if (Array.isArray(ov.motionSheets)) {
        for (const sheet of ov.motionSheets) {
          if (/^motion_[a-f0-9]{20}\.webp$/.test(sheet?.file)) addVariant(sheet.file);
        }
      }
    }
    if (act.blink && act.blink.closedFile) files.push(act.blink.closedFile);
    if (act.projectile && act.projectile.file) files.push(act.projectile.file);
    for (const file of files) {
      add(file);
      for (const dir of variantDirs) {
        add(joinDirAndFile(dir, file));
      }
    }
  }
  return Array.from(out);
}

export function isZipPayload(url, contentType, bytes) {
  const ct = String(contentType || '').toLowerCase();
  if (/\.(zip|deskboy)(\?|#|$)/i.test(String(url || ''))) return true;
  if (ct.includes('application/zip') || ct.includes('application/x-zip')) return true;
  if (bytes && bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07)) {
    return true;
  }
  return false;
}

export function allocateSafeCharId(rawId, existingIds = new Set(), reservedIds = RESERVED_CHAR_IDS) {
  const existing = existingIds instanceof Set ? existingIds : new Set(existingIds || []);
  const reserved = reservedIds instanceof Set ? reservedIds : new Set(reservedIds || RESERVED_CHAR_IDS);
  let base = String(rawId || 'online_char').trim().toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!base || reserved.has(base)) base = base ? `online_${base}` : 'online_char';
  let candidate = base;
  let n = 2;
  while (existing.has(candidate) || reserved.has(candidate)) {
    candidate = `${base}_${n++}`;
  }
  return candidate;
}

async function fetchWithLimit(items, limit, worker) {
  const results = new Array(items.length);
  let nextIdx = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (nextIdx < items.length) {
      const i = nextIdx++;
      results[i] = await worker(items[i], i);
    }
  });
  await Promise.all(runners);
  return results;
}

const REMOTE_FETCH_TIMEOUT_MS = 60000;
export const DIRECT_FAST_TIMEOUT_MS = 10000;
export const GITHUB_CDN_PREFIXES = ['https://gh-proxy.com/', 'https://ghfast.top/'];

// 将 GitHub 仓库文件地址转换为 jsDelivr 加速地址（Release 二进制与 REST API 不支持 jsDelivr，返回 null）
export function toJsDelivrUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch (_) {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  const host = parsed.hostname.toLowerCase();
  const path = parsed.pathname || '';
  if (!path || path.includes('..')) return null;
  const query = parsed.search || '';
  let m = null;
  if (host === 'raw.githubusercontent.com') {
    m = path.match(/^\/([^/]+)\/([^/]+)\/refs\/(?:heads|tags)\/([^/]+)\/(.+)$/)
      || path.match(/^\/([^/]+)\/([^/]+)\/([^/]+)\/(.+)$/);
  } else if (host === 'github.com') {
    m = path.match(/^\/([^/]+)\/([^/]+)\/(?:raw|blob)\/refs\/(?:heads|tags)\/([^/]+)\/(.+)$/)
      || path.match(/^\/([^/]+)\/([^/]+)\/(?:raw|blob)\/([^/]+)\/(.+)$/);
  }
  if (!m) return null;
  const [, owner, repo, ref, rel] = m;
  if (!owner || !repo || !ref || !rel) return null;
  return `https://cdn.jsdelivr.net/gh/${owner}/${repo}@${ref}/${rel}${query}`;
}

export function githubUrlCandidates(rawUrl) {
  const clean = String(rawUrl || '').trim();
  const out = [clean];
  const seen = new Set(out);
  const add = u => {
    if (u && !seen.has(u)) {
      seen.add(u);
      out.push(u);
    }
  };
  let parsed;
  try {
    parsed = new URL(clean);
  } catch (_) {
    return out;
  }
  if (parsed.protocol !== 'https:') return out;
  const host = parsed.hostname.toLowerCase();
  const jsd = toJsDelivrUrl(clean);
  if (jsd) add(jsd);
  if (host === 'raw.githubusercontent.com' || host === 'github.com' || host === 'api.github.com') {
    for (const prefix of GITHUB_CDN_PREFIXES) {
      add(`${prefix}${clean}`);
    }
  }
  return out;
}

function routeKeyForUrl(originalUrl, candidateUrl) {
  if (candidateUrl === originalUrl) return 'direct';
  if (candidateUrl.startsWith('https://cdn.jsdelivr.net/gh/')) return 'jsdelivr';
  for (const prefix of GITHUB_CDN_PREFIXES) {
    if (candidateUrl.startsWith(prefix)) return prefix;
  }
  return 'direct';
}

function orderCandidatesByRoute(candidates, originalUrl, preferredRoute) {
  if (!preferredRoute || preferredRoute === 'direct' || candidates.length <= 1) return candidates;
  const hit = candidates.find(u => routeKeyForUrl(originalUrl, u) === preferredRoute);
  if (!hit) return candidates;
  return [hit, ...candidates.filter(u => u !== hit)];
}

async function fetchResponseWithHeaderTimeout(doFetch, url, headerTimeoutMs) {
  const hasAbort = typeof AbortController !== 'undefined';
  if (!hasAbort || !(headerTimeoutMs > 0)) {
    const resp = await doFetch(url, undefined);
    return { resp };
  }
  const ctrl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ctrl.abort();
  }, headerTimeoutMs);
  try {
    const resp = await doFetch(url, { signal: ctrl.signal });
    return { resp };
  } catch (err) {
    if (timedOut) {
      const e = new Error(`响应超过 ${Math.round(headerTimeoutMs)}ms`);
      e.isFastTimeout = true;
      throw e;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function readResponseBytesLimited(resp, maxBytes, label) {
  const tooLargeMsg = () => `${label}过大（上限 ${Math.round(maxBytes / (1024 * 1024))}MB）`;
  const declared = Number(resp.headers && resp.headers.get
    ? resp.headers.get('content-length') : NaN);
  if (Number.isFinite(declared) && declared > maxBytes) {
    if (resp.body && typeof resp.body.cancel === 'function') {
      try { await resp.body.cancel(); } catch (_) {}
    }
    const err = new Error(tooLargeMsg());
    err.fatal = true;
    throw err;
  }
  if (resp.body && typeof resp.body.getReader === 'function') {
    const reader = resp.body.getReader();
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || !value.byteLength) continue;
        const chunk = value instanceof Uint8Array ? value : new Uint8Array(value);
        total += chunk.byteLength;
        if (total > maxBytes) {
          try { await reader.cancel(); } catch (_) {}
          const err = new Error(tooLargeMsg());
          err.fatal = true;
          throw err;
        }
        chunks.push(chunk);
      }
    } finally {
      try { reader.releaseLock(); } catch (_) {}
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return bytes;
  }
  const bytes = new Uint8Array(await resp.arrayBuffer());
  if (bytes.length > maxBytes) {
    const err = new Error(tooLargeMsg());
    err.fatal = true;
    throw err;
  }
  return bytes;
}

// 远程抓取必须有超时与大小上限，并对 GitHub raw 等地址提供「直连(1s) -> jsDelivr -> gh-proxy -> ghfast」回退。
// 若所有快速/镜像尝试均失败且首轮因 1s 响应超时放弃了直连，最后用完整超时再兜底一次直连。
export async function fetchBytesLimited(
  doFetch,
  url,
  maxBytes,
  label,
  {
    timeoutMs = REMOTE_FETCH_TIMEOUT_MS,
    fastTimeoutMs = DIRECT_FAST_TIMEOUT_MS,
    enableFallback = true,
    preferredRoute = null,
    onRouteSelected = null,
  } = {}
) {
  const baseCandidates = enableFallback ? githubUrlCandidates(url) : [String(url || '').trim()];
  const candidates = orderCandidatesByRoute(baseCandidates, baseCandidates[0], preferredRoute);
  let lastErr = null;
  let directTimedOut = false;

  for (let i = 0; i < candidates.length; i++) {
    const cand = candidates[i];
    const hasMore = i + 1 < candidates.length;
    const isFastDirect = hasMore && cand === baseCandidates[0] && fastTimeoutMs > 0 && fastTimeoutMs < timeoutMs;
    const headerTimeout = isFastDirect ? fastTimeoutMs : timeoutMs;
    try {
      const { resp } = await fetchResponseWithHeaderTimeout(doFetch, cand, headerTimeout);
      if (!resp.ok) {
        const err = new Error(`HTTP ${resp.status}`);
        // 404 为目标文件缺失（如可选闭眼图），直接结束不再空转镜像
        if (resp.status === 404) {
          err.fatal = true;
          throw err;
        }
        throw err;
      }
      const bytes = await readResponseBytesLimited(resp, maxBytes, label);
      if (typeof onRouteSelected === 'function') {
        onRouteSelected(routeKeyForUrl(baseCandidates[0], cand), cand);
      }
      return { resp, bytes, url: cand };
    } catch (err) {
      if (err && err.fatal) throw err;
      if (err && err.isFastTimeout && cand === baseCandidates[0]) {
        directTimedOut = true;
      }
      lastErr = err;
    }
  }

  if (directTimedOut && baseCandidates.length > 1) {
    const { resp } = await fetchResponseWithHeaderTimeout(doFetch, baseCandidates[0], timeoutMs);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const bytes = await readResponseBytesLimited(resp, maxBytes, label);
    if (typeof onRouteSelected === 'function') {
      onRouteSelected('direct', baseCandidates[0]);
    }
    return { resp, bytes, url: baseCandidates[0] };
  }

  throw lastErr || new Error('下载失败');
}

export async function fetchRemoteCharacterPackage(rawUrl, { onProgress, fetchImpl, fastTimeoutMs = DIRECT_FAST_TIMEOUT_MS } = {}) {
  const cleanUrl = validateRemoteCharacterUrl(rawUrl);
  const doFetch = fetchImpl || fetch;
  if (typeof onProgress === 'function') onProgress('正在获取远程清单…');
  let preferredRoute = null;
  const { resp, bytes } = await fetchBytesLimited(doFetch, cleanUrl, MAX_ZIP_BYTES, '远程角色包', {
    fastTimeoutMs,
    onRouteSelected: route => { preferredRoute = route; }
  });
  const contentType = resp.headers && resp.headers.get ? resp.headers.get('content-type') : '';

  if (isZipPayload(cleanUrl, contentType, bytes)) {
    if (typeof onProgress === 'function') onProgress('正在解析远程 ZIP…');
    const entries = await parseZipBlob(new Blob([bytes], { type: 'application/zip' }));
    const unwrapped = unwrapTopFolder(entries);
    const jsonEntry = unwrapped.find(e => e.path.toLowerCase() === 'character.json');
    if (!jsonEntry) throw new Error('远程 ZIP 中未找到 character.json');
    const text = new TextDecoder('utf-8').decode(jsonEntry.data);
    const manifest = JSON.parse(text);
    if (!manifest || !Array.isArray(manifest.actions) || !manifest.actions.length) {
      throw new Error('远程 ZIP 的 character.json 中缺少动作');
    }
    const rawFileMap = new Map();
    for (const e of unwrapped) {
      const rel = normalizeRelAssetPath(e.path);
      if (!rel || rel.toLowerCase() === 'character.json') continue;
      // STORE 条目 data 是整包的 subarray 视图，slice 拷贝避免持有整包缓冲
      rawFileMap.set(rel, e.data.slice());
    }
    return {
      mode: 'zip',
      manifest,
      rawFileMap,
      baseUrl: null,
      sourceUrl: cleanUrl,
      failedAssets: []
    };
  }

  let manifest;
  try {
    manifest = JSON.parse(new TextDecoder('utf-8').decode(bytes));
  } catch (_) {
    throw new Error('远程内容不是有效的 character.json 或 ZIP 角色包');
  }
  if (!manifest || typeof manifest !== 'object' || !Array.isArray(manifest.actions) || !manifest.actions.length) {
    throw new Error('远程 character.json 中缺少动作');
  }

  const baseUrl = new URL('.', cleanUrl).href;
  const assetPaths = collectCharacterAssetPaths(manifest);
  const rawFileMap = new Map();
  const failedAssets = [];
  let done = 0;

  if (assetPaths.length) {
    await fetchWithLimit(assetPaths, 4, async rel => {
      const assetUrl = new URL(rel, baseUrl).href;
      try {
        try {
          const { bytes: buf } = await fetchBytesLimited(doFetch, assetUrl, MAX_ENTRY_BYTES, '远程素材', {
            fastTimeoutMs,
            preferredRoute,
            onRouteSelected: route => { preferredRoute = route; }
          });
          if (buf.length) rawFileMap.set(rel, buf);
        } catch (err) {
          // 404 是可选素材缺失（闭眼图等），不算失败；其余（超时/过大/HTTP）记录
          if (!/^HTTP 404$/.test(String(err && err.message ? err.message : err))) throw err;
        }
      } catch (err) {
        failedAssets.push(`${rel} (${err && err.message ? err.message : err})`);
      } finally {
        done++;
        if (typeof onProgress === 'function') {
          onProgress(`正在下载素材 ${done}/${assetPaths.length}…`);
        }
      }
    });
  }

  if (assetPaths.length && !rawFileMap.size) {
    throw new Error('未能下载到任何角色图片素材（请检查远程路径或 CORS/网络）');
  }

  return {
    mode: 'json',
    manifest,
    rawFileMap,
    baseUrl,
    sourceUrl: cleanUrl,
    failedAssets
  };
}

export async function installRemoteCharacterPackage(pkg, { bridge, existingIds = new Set(), reservedIds = RESERVED_CHAR_IDS, onProgress } = {}) {
  if (!pkg || !pkg.manifest) throw new Error('无效的远程角色包');
  if (!bridge || typeof bridge.saveCharacterManifest !== 'function' || typeof bridge.saveCharacterAsset !== 'function') {
    throw new Error('当前平台暂不支持在线直装，请先导出/下载 ZIP 后导入');
  }
  // 桌面走 Tauri save_character_asset，安卓走 PetBridge.saveCharacterAsset（base64 落盘）

  const charId = allocateSafeCharId(pkg.manifest.id || 'online_char', existingIds, reservedIds);
  const manifest = JSON.parse(JSON.stringify(pkg.manifest));
  manifest.id = charId;
  delete manifest.builtin;
  const charName = String(manifest.name || charId).trim() || charId;
  manifest.name = charName;

  const entries = pkg.rawFileMap instanceof Map ? Array.from(pkg.rawFileMap.entries()) : [];
  if (!entries.length) {
    throw new Error('远程角色包缺少可写入的图片素材，已取消保存');
  }

  for (let i = 0; i < entries.length; i++) {
    const [rel, rawBytes] = entries[i];
    const cleanRel = normalizeRelAssetPath(rel);
    if (!cleanRel || !rawBytes || !rawBytes.length) continue;
    if (typeof onProgress === 'function') onProgress(`正在写入素材 ${i + 1}/${entries.length}…`);
    await bridge.saveCharacterAsset(charId, cleanRel, rawBytes, false);
  }

  if (typeof onProgress === 'function') onProgress('正在注册角色清单…');
  await bridge.saveCharacterManifest(charId, manifest);

  const failedCount = Array.isArray(pkg.failedAssets) ? pkg.failedAssets.length : 0;
  return {
    id: charId,
    name: charName,
    manifest,
    assetCount: entries.length,
    failedAssets: pkg.failedAssets || [],
    notice: failedCount ? `有 ${failedCount} 个可选素材未能下载` : ''
  };
}
