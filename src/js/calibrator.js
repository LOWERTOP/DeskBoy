// 角色助手：自由视图缩放、宽范围体型适配、非破坏性智能抠图与羽化
import { bridge } from './bridge.js';
import {
  DEFAULT_SKIN, POSE_LAYOUT, POSE_LAYOUT_BY_SKIN, STRUGGLE_GRAB_BY_SKIN,
  EYE_FIXED, EYE_FIXED_BY_SKIN, MICRO_MOTION, MICRO_MOTION_BY_SKIN
} from './config.js';
import {
  BUILTIN_DAZHUANG, BINDING_SLOTS, CharacterRegistry,
  normalizeManifest, resolveAssetUrls, inferLegacyRefSize
} from './character.js';
import { loadMediaFrames, decodeBlobMedia } from './anim_decoder.js';
import {
  sourceToCanvas, computeOpaqueBounds, computeAutoFit, analyzeBackground,
  removeBackground, removeBackgroundPreview, canvasToPngBytes, buildZipBlob
} from './matting.js';
import { synthClosed } from './eyes.js';

const GITHUB_ASSETS_BASE = 'https://raw.githubusercontent.com/LOWERTOP/DeskBoy/main/src/assets';
const IMAGE_EXT_RE = /\.(png|gif|webp|jpg|jpeg)$/i;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

const registry = new CharacterRegistry();
const sessionChars = new Map();
const mediaCache = new Map();
const editedAssets = new Map(); // assetKey -> { relFile, diskRelPath, origRel, canvas, thumbUrl, pngBytes }
const rawSourceBackup = new Map(); // assetKey -> { origRel, diskRelPath, frames: [{ source, w, h, dur }] }
const pendingRawBlobs = new Map(); // diskRelPath -> Uint8Array
const pendingDeleteAssets = new Set(); // 重置抠图/还原动作时待从磁盘删除的旧覆盖文件名
const frameMatteMap = new Map(); // frameKey -> state

let curSpec = null;
let curSessionKey = 'dazhuang';
let initialSpecJson = '';
let curVariant = DEFAULT_SKIN;
let curActId = 'glance';
let curFrameIdx = 0;
let zoom = 1.5;
let lastEditorFrameSize = { w: 0, h: 0 };
let editMode = 'anchor'; // 'anchor' | 'grab' | 'eyedropper' | 'hole' | 'erase' | 'restore' | 'micro' | 'eyes'
let selectedBox = null; // { kind: 'micro', index } | { kind: 'eye', index: number }
let previewZoom = 1;
let previewFit = true;
let blinkPreviewOn = true; // 预览眨眼默认开启（先生 2026-12-18 定）
let boxInteract = null; // { op: 'create' | 'move' | 'resize' | 'rotate', ... }
let previewBlinkCache = { key: '', canvas: null };
const MAX_HISTORY = 60;
let historyUndo = [];
let historyRedo = [];
let curHistorySnap = null;
let historyCoalesce = { key: '', at: 0 };
let restoringHistory = false;
let previewTab = 'seat'; // 'seat' | 'grid'
let ghostOn = true;
let animOn = true;
let cycleTimer = null;
let draggingPt = false;
let animTimer = 0;
let editorRenderSeq = 0;
let editorView = null; // {k,ax,ay,minX,minY,rot,flipX,flipY,bw,bh,fs} 图像坐标->编辑器画布映射
let lastEditorParams = null;
let lastPreviewScale = 0;
let lastPreviewGeom = null; // {scale,ox,oy,rawPW,rawPH} 供鼠标中心缩放精确锚定
let pendingPrevZoomAnchor = null; // {wx,wy,clientX,clientY}
let lastSavedManifestJson = '';
let saveInFlight = false;
let savePromise = null;
let saveQueued = false;
let autoSaveTimer = 0;
let pendingDirtyTimer = 0; // 连续输入(体型/锚点等)时合并重活:历史快照+导出框只在停顿后做一次
let pendingHistoryKey = '';
let drawRafId = 0;
let drawWantEditor = false;
let drawWantPreviews = false;
let seatRenderSeq = 0;
let exportBoxTimer = 0;
let gridRenderSeq = 0;
let autoSaveEnabled = true;
let userTouchedSinceLoad = false;
const NORMALIZED_EDGE = 1036;
const inferredRefMap = new Map(); // variant|act|frame -> [w,h] 旧高清图推断的基准坐标系
const previewGeomCache = new Map();
let normalizeInFlight = false;

// 抠图实时状态
let matteOpen = false;
let compareOriginal = false;
let matteBgStyle = 'checker';
let brushSize = 18;
let curStroke = null;
let lastHoverPt = null;
let matteVersion = 1;
let hoverSample = { key: '', canvas: null, data: null, w: 0, h: 0 };

let matteState = {
  mode: 'flood',
  color: [255, 255, 255],
  includeEdges: true,
  seeds: [],
  strokes: [],
  undoStack: [],
  tolerance: 32,
  feather: 2.0,
  erode: 0,
  defringe: 0.7,
  previewActive: false,
  dirty: false
};
let mattePreviewCache = { key: '', canvas: null };
let matteScheduleTimer = 0;

const $ = id => document.getElementById(id);
// 角色包（导入/远程）的 name/label/id 都是不可信文本，拼 innerHTML 前必须转义，
// 否则恶意 character.json 可注入脚本并触达 Tauri invoke（S4）
const escHtml = s => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

function setToast(msg, isErr = false) {
  const el = $('toast');
  if (!el) return;
  el.textContent = msg;
  el.title = msg;
  el.style.color = isErr ? '#f87171' : '#4ade80';
}

function rgbToHex([r, g, b]) {
  return '#' + [r, g, b].map(v => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('');
}

function hexToRgb(hex) {
  const m = String(hex || '').match(/^#?([0-9a-f]{6})$/i);
  if (!m) return [255, 255, 255];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function assetKey(variantId, relFile) {
  return `${variantId}::${String(relFile || '').replace(/\\/g, '/')}`;
}

function frameKey(variantId, actId, fIdx) {
  return `${variantId}::${actId}::${fIdx}`;
}

function getVariantObj(spec, variantId) {
  return (spec && spec.variants || []).find(v => v.id === variantId) || null;
}

function resolveDiskRelPath(spec, variantId, relFile, loadedUrl = '') {
  const clean = String(relFile || '').replace(/\\/g, '/').replace(/^\/+/, '');
  const v = getVariantObj(spec, variantId);
  const vDir = v && v.dir ? v.dir.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '') : '';
  if (!vDir || clean.startsWith(vDir + '/')) return clean;
  if (spec && spec.builtin) return `${vDir}/${clean}`;
  if (loadedUrl && loadedUrl.includes(`/${vDir}/`)) {
    const fname = clean.split('/').pop();
    if (loadedUrl.includes(`/${vDir}/${clean}`)) return `${vDir}/${clean}`;
    return `${vDir}/${fname}`;
  }
  return clean;
}

const RESERVED_IDS = new Set(['dazhuang', 'dazhuang_online', 'builtin', 'default', 'assets']);
const RESERVED_NAMES = new Set(['大壮', 'dazhuang', '默认大壮']);

function isReservedId(id) {
  return RESERVED_IDS.has(String(id || '').trim().toLowerCase());
}

function isReservedName(name) {
  return RESERVED_NAMES.has(String(name || '').trim().toLowerCase());
}

function sanitizeId(raw, fallback = 'char') {
  const s = String(raw || '').toLowerCase()
    .replace(/[\s.]+/g, '_')
    .replace(/[^a-z0-9_-]/g, '')
    .replace(/^[_-]+|[_-]+$/g, '');
  if (!s) return `${fallback}_custom`;
  if (isReservedId(s)) return `${s}_custom`;
  return s.slice(0, 48);
}

function collectUsedCharIds(excludeKey = null) {
  const ids = new Set(RESERVED_IDS);
  for (const c of registry.list()) {
    if (c && c.id && c.id !== excludeKey) ids.add(c.id.toLowerCase());
  }
  for (const [k, item] of sessionChars) {
    if (k === excludeKey) continue;
    ids.add(k.toLowerCase());
    if (item && item.spec && item.spec.id) ids.add(item.spec.id.toLowerCase());
  }
  return ids;
}

function collectUsedCharNames(excludeKey = null) {
  const names = new Set(['大壮', 'dazhuang', '默认大壮']);
  for (const c of registry.list()) {
    if (c && c.id !== excludeKey && c.name) names.add(c.name.trim().toLowerCase());
  }
  for (const [k, item] of sessionChars) {
    if (k === excludeKey) continue;
    if (item && item.spec && item.spec.name) names.add(item.spec.name.trim().toLowerCase());
  }
  return names;
}

function allocateUniqueCharMeta(rawId, rawName, fallbackSlug = 'custom', excludeKey = null) {
  const usedIds = collectUsedCharIds(excludeKey);
  const usedNames = collectUsedCharNames(excludeKey);

  const reqIdClean = String(rawId || '').trim();
  const baseId = sanitizeId(reqIdClean || rawName || fallbackSlug, fallbackSlug);
  let id = baseId;
  let idIdx = 2;
  while (usedIds.has(id.toLowerCase())) {
    id = `${baseId.slice(0, 42)}-${idIdx++}`;
  }
  const idChanged = id.toLowerCase() !== reqIdClean.toLowerCase();

  const reqName = String(rawName || '').trim() || id;
  let name = reqName;
  if (usedNames.has(name.toLowerCase())) {
    if (isReservedName(reqName)) {
      let cand = `${reqName} (自定义)`;
      let n = 2;
      while (usedNames.has(cand.toLowerCase())) cand = `${reqName} (自定义 ${n++})`;
      name = cand;
    } else {
      let n = 2;
      let cand = `${reqName} (${n++})`;
      while (usedNames.has(cand.toLowerCase())) cand = `${reqName} (${n++})`;
      name = cand;
    }
  }
  const nameChanged = name !== reqName;
  const notice = (idChanged || nameChanged)
    ? `检测到与内置或已有资源重名，已自动重命名为「${name}」（ID: ${id}）`
    : '';
  return { id, name, idChanged, nameChanged, notice };
}

function splitFrameStem(stem) {
  const m = String(stem || '').match(/^(.*?)[_\-\s]*(\d+)$/);
  if (!m || !m[1]) return null;
  return { base: m[1], idx: Number(m[2]) };
}

function guessBindingSlot(id) {
  const k = id.toLowerCase();
  if (['idle', 'glance', 'default', 'stand', 'sit'].includes(k)) return 'default';
  if (['drag', 'struggle', 'pick', 'picked', 'grab', 'hold'].includes(k)) return 'drag';
  if (['fall', 'fly', 'throwfly', 'throw_fly'].includes(k)) return 'throwFly';
  if (['tumble', 'land', 'throwland', 'throw_land'].includes(k)) return 'throwLand';
  if (['typing', 'type', 'keyboard', 'work'].includes(k)) return 'typing';
  if (['shy', 'hover', 'blush', 'pet'].includes(k)) return 'hover';
  if (['music', 'listen', 'hp', 'headphone', 'sing'].includes(k)) return 'music';
  if (['sign', 'remind', 'board'].includes(k)) return 'remindBoard';
  if (['sock', 'throw', 'throw_prop'].includes(k)) return 'remindThrow';
  return null;
}

// ---------------- 浏览器零依赖 ZIP 解压 ----------------
async function inflateRawBytes(bytes) {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('当前环境不支持 DecompressionStream，无法解压 DEFLATE ZIP');
  }
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  writer.write(bytes);
  writer.close();
  const buf = await new Response(ds.readable).arrayBuffer();
  return new Uint8Array(buf);
}

async function parseZipBlob(blob) {
  if (blob.size > 256 * 1024 * 1024) throw new Error('ZIP 文件过大（上限 256MB）');
  const buf = await blob.arrayBuffer();
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  let eocd = -1;
  const minOff = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minOff; i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('无效的 ZIP 文件（未找到中央目录）');
  const totalEntries = view.getUint16(eocd + 10, true);
  if (totalEntries > 4096) throw new Error('ZIP 条目过多（上限 4096）');
  const cdOffset = view.getUint32(eocd + 16, true);
  const utf8Dec = new TextDecoder('utf-8');
  const entries = [];
  const seenPaths = new Set();
  let totalOut = 0;
  let ptr = cdOffset;
  for (let i = 0; i < totalEntries; i++) {
    if (view.getUint32(ptr, true) !== 0x02014b50) break;
    const method = view.getUint16(ptr + 10, true);
    const compSize = view.getUint32(ptr + 20, true);
    const nameLen = view.getUint16(ptr + 28, true);
    const extraLen = view.getUint16(ptr + 30, true);
    const commentLen = view.getUint16(ptr + 32, true);
    const lfhOff = view.getUint32(ptr + 42, true);
    const rawSize = view.getUint32(ptr + 24, true);
    const name = utf8Dec.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen)).replace(/\\/g, '/');
    ptr += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/') || name.startsWith('__MACOSX/') || name.includes('..')) continue;
    const lowName = name.toLowerCase();
    if (seenPaths.has(lowName)) throw new Error('ZIP 含重复路径：' + name);
    seenPaths.add(lowName);
    if (rawSize > 64 * 1024 * 1024) throw new Error('ZIP 单文件过大：' + name);
    totalOut += rawSize;
    if (totalOut > 512 * 1024 * 1024) throw new Error('ZIP 解压总量过大（上限 512MB）');
    if (view.getUint32(lfhOff, true) !== 0x04034b50) continue;
    const lNameLen = view.getUint16(lfhOff + 26, true);
    const lExtraLen = view.getUint16(lfhOff + 28, true);
    const dataStart = lfhOff + 30 + lNameLen + lExtraLen;
    const compData = bytes.subarray(dataStart, dataStart + compSize);
    let rawData;
    if (method === 0) rawData = compData;
    else if (method === 8) rawData = await inflateRawBytes(compData);
    else continue;
    entries.push({ path: name, data: rawData });
  }
  return entries;
}

function unwrapTopFolder(paths) {
  if (paths.some(p => p.path === 'character.json')) return paths;
  const tops = new Set(paths.map(p => p.path.split('/')[0]).filter(Boolean));
  if (tops.size === 1) {
    const prefix = Array.from(tops)[0] + '/';
    if (paths.every(p => p.path.startsWith(prefix))) {
      return paths.map(p => ({ ...p, path: p.path.slice(prefix.length) }));
    }
  }
  return paths;
}

function sanitizeImportedManifest(manifest, blobMap) {
  let repaired = false;
  delete manifest.builtin;

  const allPaths = [];
  const lowerPathMap = new Map();
  const baseNameMap = new Map();
  const seenCanon = new Set();
  for (const k of blobMap.keys()) {
    const low = k.toLowerCase();
    if (seenCanon.has(low)) continue;
    seenCanon.add(low);
    allPaths.push(k);
    lowerPathMap.set(low, k);
    const fname = k.split('/').pop().toLowerCase();
    if (!baseNameMap.has(fname)) baseNameMap.set(fname, k);
  }

  // 过滤不存在的 variants 目录（如从内置大壮导出的 character.json 带有 standard/summer 目录，但包内图片在根目录）
  let keptDirs = [];
  if (Array.isArray(manifest.variants)) {
    const kept = [];
    for (const v of manifest.variants) {
      if (!v || typeof v !== 'object') continue;
      const vDir = String(v.dir || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
      const hasFiles = vDir
        ? allPaths.some(p => p.toLowerCase().startsWith(vDir.toLowerCase() + '/'))
        : allPaths.length > 0;
      if (hasFiles) {
        kept.push(v);
        keptDirs.push(vDir);
      } else {
        repaired = true;
      }
    }
    if (!kept.length) {
      kept.push({ id: 'default', name: '默认', dir: '' });
      keptDirs = [''];
      repaired = true;
    }
    manifest.variants = kept;
  }
  if (!keptDirs.length) keptDirs = [''];

  const resolveRelInMap = rawRel => {
    const clean = String(rawRel || '').replace(/\\/g, '/').replace(/^\/+/, '');
    if (!clean) return null;
    for (const vd of keptDirs) {
      const cand = vd ? `${vd}/${clean}` : clean;
      const actual = lowerPathMap.get(cand.toLowerCase());
      if (actual) return clean;
    }
    const exact = lowerPathMap.get(clean.toLowerCase());
    if (exact) return exact;
    const fname = clean.split('/').pop().toLowerCase();
    return baseNameMap.get(fname) || null;
  };

  let firstFrameRel = '';
  if (Array.isArray(manifest.actions)) {
    for (const act of manifest.actions) {
      if (!act) continue;
      if (Array.isArray(act.frames)) {
        for (const f of act.frames) {
          if (!f || !f.file) continue;
          const fixed = resolveRelInMap(f.file);
          if (fixed) {
            if (fixed !== f.file) { f.file = fixed; repaired = true; }
            if (!firstFrameRel) firstFrameRel = fixed;
          }
        }
      }
      if (act.blink && act.blink.closedFile) {
        const fixedClosed = resolveRelInMap(act.blink.closedFile);
        if (fixedClosed && fixedClosed !== act.blink.closedFile) {
          act.blink.closedFile = fixedClosed;
          repaired = true;
        }
      }
      if (act.projectile && act.projectile.file) {
        const fixedProj = resolveRelInMap(act.projectile.file);
        if (fixedProj && fixedProj !== act.projectile.file) {
          act.projectile.file = fixedProj;
          repaired = true;
        }
      }
    }
  }

  const avResolved = manifest.avatar ? resolveRelInMap(manifest.avatar) : null;
  if (!avResolved) {
    const nextAv = firstFrameRel || allPaths[0] || '';
    if (nextAv && manifest.avatar !== nextAv) {
      manifest.avatar = nextAv;
      repaired = true;
    }
  } else if (avResolved !== manifest.avatar) {
    manifest.avatar = avResolved;
    repaired = true;
  }

  return repaired;
}

async function buildSpecFromVirtualFiles(rawFiles, sourceName) {
  const files = unwrapTopFolder(
    rawFiles
      .map(f => ({ ...f, path: f.path.replace(/\\/g, '/').replace(/^\/+/, '') }))
      .filter(f => f.path && !f.path.startsWith('__MACOSX/') && !f.path.split('/').pop().startsWith('.'))
  );
  const blobMap = new Map();
  const rawFileMap = new Map();
  let manifestJson = null;

  for (const f of files) {
    if (f.path === 'character.json') {
      const txt = f.file ? await f.file.text() : new TextDecoder('utf-8').decode(f.data);
      manifestJson = JSON.parse(txt);
      continue;
    }
    if (!IMAGE_EXT_RE.test(f.path)) continue;
    rawFileMap.set(f.path, f.file || f.data);
    const blob = f.file || new Blob([f.data], {
      type: /\.gif$/i.test(f.path) ? 'image/gif'
        : /\.webp$/i.test(f.path) ? 'image/webp'
        : /\.png$/i.test(f.path) ? 'image/png' : 'image/jpeg'
    });
    const url = URL.createObjectURL(blob);
    blobMap.set(f.path, url);
    blobMap.set(f.path.toLowerCase(), url);
  }

  if (!manifestJson) {
    const imgs = files.filter(f => IMAGE_EXT_RE.test(f.path) && !f.path.startsWith('variants/'));
    if (!imgs.length) throw new Error('未找到 character.json 或图片素材');
    let avatar = '';
    const closedMap = new Map();
    const normal = [];
    for (const f of imgs) {
      const fname = f.path.split('/').pop();
      const stem = fname.replace(/\.[^.]+$/, '');
      const low = stem.toLowerCase();
      if (low === 'avatar') { avatar = f.path; continue; }
      if (low.endsWith('_closed')) { closedMap.set(low.slice(0, -7), f.path); continue; }
      normal.push({ stem, path: f.path });
    }
    if (!normal.length && avatar) normal.push({ stem: 'idle', path: avatar });
    // 纯图片导入统一规范化为 1036 方图并写入锚点/坐标系，旧高清图不再漂移
    const fitByPath = new Map();
    const normalizeVirtual = async path => {
      const raw = rawFileMap.get(path);
      if (!raw) return path;
      const blob = raw instanceof Blob ? raw : new Blob([raw]);
      let decoded = null;
      try { decoded = await decodeBlobMedia(blob, path); } catch (_) { decoded = null; }
      if (!decoded || !decoded.frames.length) return path;
      const norm = normalizeImageCanvas(sourceToCanvas(decoded.frames[0].source));
      const pngBytes = await canvasToPngBytes(norm.canvas);
      const newPath = ensurePngExt(path);
      const url = blobUrlFromBytes(pngBytes);
      blobMap.set(newPath, url);
      blobMap.set(newPath.toLowerCase(), url);
      rawFileMap.set(newPath, pngBytes);
      fitByPath.set(newPath, computeAutoFit(norm.canvas, { width: 600, height: 600, anchorY: 480 }));
      return newPath;
    };
    for (const item of normal) item.path = await normalizeVirtual(item.path);
    if (avatar) avatar = await normalizeVirtual(avatar);
    for (const [k, v] of Array.from(closedMap.entries())) closedMap.set(k, await normalizeVirtual(v));

    const seqCount = new Map();
    for (const item of normal) {
      const sp = splitFrameStem(item.stem);
      if (sp) {
        const k = sp.base.toLowerCase();
        seqCount.set(k, (seqCount.get(k) || 0) + 1);
      }
    }
    const grouped = new Map();
    for (const item of normal) {
      const sp = splitFrameStem(item.stem);
      let aid = sanitizeId(item.stem, 'act');
      let idx = 0;
      if (sp && (seqCount.get(sp.base.toLowerCase()) || 0) >= 2) {
        aid = sanitizeId(sp.base, 'act');
        idx = sp.idx;
      }
      if (!grouped.has(aid)) grouped.set(aid, []);
      grouped.get(aid).push({ idx, path: item.path });
    }

    const actions = [];
    const bindings = {};
    for (const [aid, list] of grouped) {
      list.sort((a, b) => a.idx - b.idx || a.path.localeCompare(b.path));
      if (!avatar) avatar = list[0].path;
      const slot = guessBindingSlot(aid);
      if (slot && !bindings[slot]) bindings[slot] = aid;
      const closedFile = closedMap.get(aid.toLowerCase());
      actions.push({
        id: aid,
        label: aid,
        category: slot && slot !== 'default' ? 'trigger' : 'idle',
        playback: 'loop',
        frameDur: 0.24,
        dwell: [8, 18],
        frames: list.map(x => {
          const fit = fitByPath.get(x.path);
          return {
            file: x.path,
            ...(fit ? { ax: fit.ax, ay: fit.ay, s: fit.s } : {}),
            coordSpace: [NORMALIZED_EDGE, NORMALIZED_EDGE],
            refSize: [NORMALIZED_EDGE, NORMALIZED_EDGE],
            noLegacyRef: true
          };
        }),
        blink: closedFile ? { mode: 'frame', closedFile } : { mode: 'none' }
      });
    }
    manifestJson = {
      schemaVersion: 1,
      id: sanitizeId(sourceName, 'custom'),
      name: sourceName || 'custom',
      version: '1.0.0',
      avatar,
      defaultScale: 0.35,
      defaultAction: bindings.default || actions[0].id,
      canvas: { width: 600, height: 600, anchorX: 300, anchorY: 480, headTopY: 80, feetY: 540 },
      variants: [{ id: 'default', name: '默认', dir: '', thumb: avatar || (actions[0] && actions[0].frames[0].file) || 'avatar.png' }],
      bindings,
      action_order: actions.map(a => a.id),
      actionOrder: actions.map(a => a.id),
      loop: actions.filter(a => a.category === 'idle').map(a => a.id),
      actions
    };
  }

  const meta = allocateUniqueCharMeta(manifestJson.id, manifestJson.name || sourceName, sourceName || 'custom');
  manifestJson.id = meta.id;
  manifestJson.name = meta.name;
  const repaired = sanitizeImportedManifest(manifestJson, blobMap);

  const spec = normalizeManifest(manifestJson, {
    id: meta.id,
    blobMap,
    rawFileMap
  });
  const notices = [];
  if (meta.notice) notices.push(meta.notice);
  if (repaired) notices.push('已自动清理无效变体/封面路径');
  mergeManifestExtras(spec, manifestJson);
  spec._notice = notices.join('；');
  return spec;
}

// ---------------- 媒体加载（原图不可变备份 + 已抠图缓存 + 实时预览） ----------------
function assetRootFor(spec) {
  if (spec.baseUrl) return spec.baseUrl;
  return location.pathname.includes('/scripts/') ? '../src/assets' : 'assets';
}

function normalizeRefCanvas(src, refSize) {
  if (!Array.isArray(refSize) || refSize.length < 2) return src;
  const rw = Math.round(Number(refSize[0]) || 0);
  const rh = Math.round(Number(refSize[1]) || 0);
  if (rw <= 0 || rh <= 0) return src;
  const iw = src.naturalWidth || src.videoWidth || src.width || 1;
  const ih = src.naturalHeight || src.videoHeight || src.height || 1;
  if (iw === rw && ih === rh) return src;
  const k = Math.min(rw / iw, rh / ih);
  const dw = Math.max(1, Math.round(iw * k));
  const dh = Math.max(1, Math.round(ih * k));
  const c = document.createElement('canvas');
  c.width = rw;
  c.height = rh;
  const cx = c.getContext('2d', { willReadFrequently: true });
  cx.imageSmoothingEnabled = true;
  cx.imageSmoothingQuality = 'high';
  cx.drawImage(src, 0, 0, iw, ih, Math.round((rw - dw) / 2), Math.round((rh - dh) / 2), dw, dh);
  return c;
}


// ---------------- 图片统一规范化（先生方案） ----------------
// 导入/替换/变换/抠图保存的图片一律处理成 1036×1036（1:1）方图：
// 非透明包围盒等比缩放（长边上限 1036，即基准 refSize 518 的 2 倍，不放大），
// 包围盒在方图内居中；锚点/眼框/抓点/微动/投掷原点按同一仿射映射换算，
// 并写入 coordSpace/refSize=[1036,1036] + noLegacyRef，坐标系唯一、往返一致。
function normalizeImageCanvas(source) {
  const src = sourceToCanvas(source);
  let bounds = null;
  try { bounds = computeOpaqueBounds(src); } catch (_) { bounds = null; }
  if (!bounds || bounds.empty || bounds.tainted) {
    bounds = { minX: 0, minY: 0, maxX: src.width - 1, maxY: src.height - 1, w: src.width, h: src.height, empty: false };
  }
  const longEdge = Math.max(1, bounds.w, bounds.h);
  const k = Math.min(1, NORMALIZED_EDGE / longEdge);
  const dw = Math.max(1, Math.round(bounds.w * k));
  const dh = Math.max(1, Math.round(bounds.h * k));
  const offX = (NORMALIZED_EDGE - dw) / 2 - bounds.minX * k;
  const offY = (NORMALIZED_EDGE - dh) / 2 - bounds.minY * k;
  const c = document.createElement('canvas');
  c.width = NORMALIZED_EDGE;
  c.height = NORMALIZED_EDGE;
  const cx = c.getContext('2d', { willReadFrequently: true });
  cx.imageSmoothingEnabled = true;
  cx.imageSmoothingQuality = 'high';
  cx.drawImage(src, offX, offY, Math.round(src.width * k), Math.round(src.height * k));
  return {
    canvas: c, size: NORMALIZED_EDGE, bounds, k, offX, offY,
    srcW: src.width, srcH: src.height,
    mapX: x => x * k + offX,
    mapY: y => y * k + offY
  };
}
function isNormalizedCanvas(cv) {
  return !!cv && cv.width === NORMALIZED_EDGE && cv.height === NORMALIZED_EDGE;
}
// 包围盒相对映射：旧图坐标 -> 新图坐标（换图时保持主体相对位置与视觉大小）
function boundsRelativeMap(prevW, prevH, prevBounds, newW, newH, newBounds) {
  if (prevBounds && !prevBounds.empty && newBounds && !newBounds.empty
    && prevBounds.w > 0 && prevBounds.h > 0 && newBounds.w > 0 && newBounds.h > 0) {
    const kx = newBounds.w / prevBounds.w;
    const ky = newBounds.h / prevBounds.h;
    return {
      kx, ky,
      mapX: x => newBounds.minX + (x - prevBounds.minX) * kx,
      mapY: y => newBounds.minY + (y - prevBounds.minY) * ky
    };
  }
  const kx = newW / Math.max(1, prevW);
  const ky = newH / Math.max(1, prevH);
  return { kx, ky, mapX: x => x * kx, mapY: y => y * ky };
}
function composeCoordMap(first, second) {
  return {
    kx: first.kx * second.kx,
    ky: first.ky * second.ky,
    mapX: x => second.mapX(first.mapX(x)),
    mapY: y => second.mapY(first.mapY(y))
  };
}
function mapAngleDeg(deg, kx, ky) {
  if (!Number.isFinite(Number(deg)) || !Number(deg)) return 0;
  const rad = Number(deg) * Math.PI / 180;
  return Math.round(Math.atan2(Math.sin(rad) * ky, Math.cos(rad) * kx) * 180 / Math.PI * 10) / 10;
}
// 把一帧的全部手调坐标（锚点/眼框/抓点/微动/投掷原点）按映射换算到新坐标系，
// 只写指定变体的 skinOverrides，不串其他变体；opts.markNormalized 时同步写坐标系字段。
function applyCoordMapToFrame(act, frameIdx, variantId, map, oldW, oldH, newW, newH, opts = {}) {
  const prev = effectiveFrameParams(act, frameIdx, variantId);
  const prevEyes = effectiveEyeFixedList(act, frameIdx, variantId);
  const prevMicro = effectiveMicroMotionCfg(act, frameIdx, variantId);
  const prevGrab = frameIdx === 0 ? effectiveGrabPoint(act, variantId) : null;
  const slot = ensureWritableFrameParams(act, frameIdx, variantId);
  if (!opts.keepAnchor) {
    const pAx = Number.isFinite(prev.ax) ? prev.ax : oldW * 0.5;
    const pAy = Number.isFinite(prev.ay) ? prev.ay : oldH * 0.85;
    const pS = Number.isFinite(prev.s) && prev.s > 0 ? prev.s : 1;
    slot.ax = Math.round(map.mapX(pAx));
    slot.ay = Math.round(map.mapY(pAy));
    slot.s = clamp(Math.round(pS / Math.max(map.kx, map.ky) * 10000) / 10000, 0.01, 20);
  }
  if (opts.markNormalized) {
    slot.coordSpace = [NORMALIZED_EDGE, NORMALIZED_EDGE];
    slot.refSize = [NORMALIZED_EDGE, NORMALIZED_EDGE];
    slot.noLegacyRef = true;
  }
  if (Array.isArray(prevEyes) && prevEyes.length) {
    const eyeList = ensureEditableEyeList(act, frameIdx, variantId, act.frames.length > 1);
    for (let ei = 0; ei < prevEyes.length; ei++) {
      const eb = prevEyes[ei];
      if (!Array.isArray(eb) || eb.length < 4) continue;
      const xs = [map.mapX(eb[0]), map.mapX(eb[2])];
      const ys = [map.mapY(eb[1]), map.mapY(eb[3])];
      const nextBox = [
        Math.round(Math.min(...xs)), Math.round(Math.min(...ys)),
        Math.round(Math.max(...xs)), Math.round(Math.max(...ys))
      ];
      const deg = eb.length >= 5 ? mapAngleDeg(eb[4], map.kx, map.ky) : 0;
      if (Math.abs(deg) >= 0.1) nextBox.push(deg);
      eyeList[ei] = nextBox;
    }
  }
  const prevRegs = microRegionsOf(prevMicro);
  if (prevRegs.length) {
    const microSlot = ensureEditableMicroCfg(act, frameIdx, variantId, act.frames.length > 1);
    microSlot.regions = prevRegs.map(reg => {
      const xs = [map.mapX(reg.box[0] * oldW) / newW, map.mapX(reg.box[2] * oldW) / newW];
      const ys = [map.mapY(reg.box[1] * oldH) / newH, map.mapY(reg.box[3] * oldH) / newH];
      return {
        ...reg,
        angle: mapAngleDeg(reg.angle, map.kx, map.ky),
        box: [
          Math.round(Math.min(...xs) * 1000) / 1000,
          Math.round(Math.min(...ys) * 1000) / 1000,
          Math.round(Math.max(...xs) * 1000) / 1000,
          Math.round(Math.max(...ys) * 1000) / 1000
        ]
      };
    });
    microSlot.enabled = prevMicro.enabled !== false;
    syncMicroCompat(microSlot);
  }
  if (frameIdx === 0 && prevGrab && Number.isFinite(prevGrab.x) && Number.isFinite(prevGrab.y)) {
    setWritableGrabPoint(act, { x: Math.round(map.mapX(prevGrab.x)), y: Math.round(map.mapY(prevGrab.y)) }, variantId);
  }
  if (frameIdx === 0 && act.projectile && Array.isArray(act.projectile.origin)
    && act.projectile.origin.length >= 2 && opts.mapProjectile !== false) {
    act.projectile = {
      ...act.projectile,
      origin: [
        Math.round(map.mapX(act.projectile.origin[0] * oldW) / newW * 1000) / 1000,
        Math.round(map.mapY(act.projectile.origin[1] * oldH) / newH * 1000) / 1000
      ]
    };
  }
  return slot;
}
// 规范化某一变体某一帧的现有图片并换算坐标，写入 editedAssets 待保存/导出。
async function normalizeFrameImage(variantId, act, frameIdx, sourceCanvas, opts = {}) {
  const frame = act.frames[frameIdx];
  if (!frame || !sourceCanvas) return null;
  const oldW = sourceCanvas.naturalWidth || sourceCanvas.width || 1;
  const oldH = sourceCanvas.naturalHeight || sourceCanvas.height || 1;
  const norm = normalizeImageCanvas(sourceCanvas);
  const map = { kx: norm.k, ky: norm.k, mapX: norm.mapX, mapY: norm.mapY };
  const slot = applyCoordMapToFrame(act, frameIdx, variantId, map, oldW, oldH, norm.size, norm.size,
    { markNormalized: true, keepAnchor: !!opts.keepAnchor });
  const oldRel = frame.file;
  const newRel = ensurePngExt(oldRel);
  const diskNew = ensurePngExt(resolveDiskRelPath(curSpec, variantId, oldRel, opts.loadedUrl || ''));
  const pngBytes = await canvasToPngBytes(norm.canvas);
  const url = blobUrlFromBytes(pngBytes);
  const prevEdited = editedAssets.get(assetKey(variantId, oldRel));
  if (prevEdited && prevEdited.thumbUrl) URL.revokeObjectURL(prevEdited.thumbUrl);
  if (oldRel !== newRel) editedAssets.delete(assetKey(variantId, oldRel));
  editedAssets.set(assetKey(variantId, newRel), {
    relFile: newRel, diskRelPath: diskNew, origRel: newRel,
    canvas: norm.canvas, thumbUrl: url, pngBytes, savedToDisk: false, savedDraft: false
  });
  rawSourceBackup.set(assetKey(variantId, newRel), {
    origRel: newRel, diskRelPath: diskNew,
    frames: [{ source: norm.canvas, w: norm.size, h: norm.size, dur: frame.dur || act.frameDur || 0.24 }]
  });
  if (oldRel !== newRel) {
    frame.file = newRel;
    if (curSpec.avatar === oldRel) curSpec.avatar = newRel;
  }
  if (curSpec.blobMap instanceof Map) {
    curSpec.blobMap.set(newRel, url);
    curSpec.blobMap.set(newRel.toLowerCase(), url);
    if (diskNew !== newRel) {
      curSpec.blobMap.set(diskNew, url);
      curSpec.blobMap.set(diskNew.toLowerCase(), url);
    }
  }
  if (curSpec.rawFileMap instanceof Map) {
    curSpec.rawFileMap.set(diskNew, pngBytes);
    if (oldRel !== diskNew) curSpec.rawFileMap.delete(oldRel);
  }
  // 单变体时同步共享帧，清单脱离 skinOverrides 也自洽；多变体共享帧不动，避免串变体
  if (curSpec.variants.length <= 1) {
    frame.ax = slot.ax; frame.ay = slot.ay; frame.s = slot.s;
    frame.coordSpace = [NORMALIZED_EDGE, NORMALIZED_EDGE];
    frame.refSize = [NORMALIZED_EDGE, NORMALIZED_EDGE];
    frame.noLegacyRef = true;
  }
  act.userEdited = true;
  return { canvas: norm.canvas, pngBytes, slot, newRel, diskNew };
}

async function getRawActionMedia(spec, variantId, act) {
  const staticOnly = !!(spec && spec.builtin);
  const out = [];
  for (let i = 0; i < act.frames.length; i++) {
    const f = act.frames[i];
    const ak = assetKey(variantId, f.file);
    const backup = rawSourceBackup.get(ak);
    if (backup && backup.frames && backup.frames.length) {
      for (const bf of backup.frames) {
        out.push({
          source: bf.source,
          rawW: bf.w, rawH: bf.h,
          w: bf.w,
          h: bf.h,
          dur: bf.dur ?? f.dur ?? act.frameDur ?? 0.24,
          frameCfg: f,
          relFile: f.file,
          origRel: backup.origRel || f.file,
          diskRelPath: backup.diskRelPath || resolveDiskRelPath(spec, variantId, f.file),
          loadedUrl: ''
        });
      }
      continue;
    }

    const urls = resolveAssetUrls(spec, variantId, f.file, {
      assetRoot: assetRootFor(spec),
      baseUrl: spec.baseUrl
    });
    const key = `${spec.id}|${variantId}|${spec.rev || 0}|${urls[0] || f.file}`;
    let media = mediaCache.get(key);
    if (!media) {
      media = await loadMediaFrames(urls, f.file, { staticOnly });
      if (media) mediaCache.set(key, media);
    }
    if (!media) continue;
    const diskRelPath = resolveDiskRelPath(spec, variantId, f.file, media.url || urls[0] || '');
    for (let mi = 0; mi < media.frames.length; mi++) {
      const mf = media.frames[mi];
      const rawW = mf.source.naturalWidth || mf.source.width || 1;
      const rawH = mf.source.naturalHeight || mf.source.height || 1;
      const effRef = inferLegacyRefSize(f.file, rawW, rawH, f, effectiveFrameParams(act, i, variantId));
      if (effRef && !f.refSize) {
        // 只记推断表供导出物化，不写共享帧（多变体各图尺寸不同，写共享会串变体）
        inferredRefMap.set(`${variantId}|${act.id}|${i}`, effRef.slice());
        if (!userTouchedSinceLoad) {
          lastSavedManifestJson = JSON.stringify(buildExportManifest());
          updateSaveUI();
        }
      }
      const src = normalizeRefCanvas(mf.source, effRef);
      out.push({
        source: src,
        rawW, rawH,
        w: src.naturalWidth || src.width || 1,
        h: src.naturalHeight || src.height || 1,
        dur: mf.dur ?? f.dur ?? act.frameDur ?? 0.24,
        frameCfg: f,
        relFile: f.file,
        origRel: f.file,
        diskRelPath,
        loadedUrl: media.url || urls[0] || ''
      });
    }
  }
  return out;
}

function getMatteConfigForFrame(variantId, actId, fIdx, fallbackRawSource = null) {
  const fk = frameKey(variantId, actId, fIdx);
  if (frameMatteMap.has(fk)) return frameMatteMap.get(fk);
  const bg = fallbackRawSource
    ? analyzeBackground(fallbackRawSource)
    : { hasOpaqueBg: true, color: [255, 255, 255] };
  return {
    mode: matteState.mode,
    color: bg.color.slice(),
    includeEdges: bg.hasOpaqueBg,
    seeds: [],
    strokes: [],
    undoStack: [],
    tolerance: matteState.tolerance,
    feather: matteState.feather,
    erode: matteState.erode,
    defringe: matteState.defringe,
    previewActive: false,
    dirty: false
  };
}

function saveCurrentMatteStateToMap() {
  if (!curSpec || !curActId) return;
  frameMatteMap.set(frameKey(curVariant, curActId, curFrameIdx), {
    mode: matteState.mode,
    color: matteState.color.slice(),
    includeEdges: matteState.includeEdges,
    seeds: matteState.seeds.map(s => (Array.isArray(s) ? s.slice() : { ...s, color: s.color ? s.color.slice() : null })),
    strokes: matteState.strokes.map(st => ({ ...st, points: st.points.map(p => p.slice()) })),
    undoStack: matteState.undoStack.slice(),
    tolerance: matteState.tolerance,
    feather: matteState.feather,
    erode: matteState.erode,
    defringe: matteState.defringe,
    previewActive: matteState.previewActive,
    dirty: matteState.dirty
  });
}

function loadMatteStateForCurrentFrame(rawSource, forcePreviewWhenUnedited = false) {
  const fk = frameKey(curVariant, curActId, curFrameIdx);
  const existing = frameMatteMap.get(fk);
  const act = curSpec && curSpec.actionMap.get(curActId);
  const f = act ? effectiveFrameParams(act, curFrameIdx) : null;
  const isEdited = !!(f && editedAssets.has(assetKey(curVariant, f.file)));

  if (existing) {
    matteState = {
      mode: existing.mode,
      color: existing.color.slice(),
      includeEdges: existing.includeEdges,
      seeds: existing.seeds.map(s => (Array.isArray(s) ? s.slice() : { ...s, color: s.color ? s.color.slice() : null })),
      strokes: existing.strokes.map(st => ({ ...st, points: st.points.map(p => p.slice()) })),
      undoStack: existing.undoStack.slice(),
      tolerance: existing.tolerance,
      feather: existing.feather,
      erode: existing.erode,
      defringe: existing.defringe,
      previewActive: existing.previewActive || (forcePreviewWhenUnedited && !isEdited),
      dirty: existing.dirty || (forcePreviewWhenUnedited && !isEdited)
    };
  } else {
    const bg = rawSource
      ? analyzeBackground(rawSource)
      : { hasOpaqueBg: true, color: [255, 255, 255], tainted: false };
    const shouldPreview = forcePreviewWhenUnedited && !isEdited;
    matteState = {
      mode: matteState.mode,
      color: bg.color.slice(),
      includeEdges: bg.hasOpaqueBg,
      seeds: [],
      strokes: [],
      undoStack: [],
      tolerance: matteState.tolerance,
      feather: matteState.feather,
      erode: matteState.erode,
      defringe: matteState.defringe,
      previewActive: shouldPreview,
      dirty: shouldPreview
    };
    if (bg.tainted) {
      setToast('当前图源受跨域限制无法读取像素，请点击「导出 ZIP」前改用本地导入或本地服务', true);
    } else if (forcePreviewWhenUnedited && !isEdited && !bg.hasOpaqueBg) {
      setToast('检测到当前素材原本为透明底：已关闭边缘去底以防误伤白色衣服，可用「羽化 / 收缩 / 点选镂空 / 擦除笔」修边');
    }
  }
  syncMatteControlsUI();
}

function matteCacheKey(relFile, frameIdx) {
  return `${matteVersion}|${curVariant}|${relFile}|${frameIdx}`;
}

async function getActionMedia(spec, variantId, act, allowLiveMatte = true) {
  const rawList = await getRawActionMedia(spec, variantId, act);
  return rawList.map((m, idx) => {
    const edited = editedAssets.get(assetKey(variantId, m.relFile));
    let src = (compareOriginal && act.id === curActId && idx === curFrameIdx)
      ? m.source
      : (edited ? edited.canvas : m.source);

    if (
      allowLiveMatte
      && matteOpen
      && !compareOriginal
      && matteState.previewActive
      && act.id === curActId
      && idx === curFrameIdx
    ) {
      const mk = matteCacheKey(m.relFile, idx);
      if (mattePreviewCache.key !== mk || !mattePreviewCache.canvas) {
        try {
          mattePreviewCache = { key: mk, canvas: removeBackgroundPreview(m.source, matteState, 960) };
        } catch (err) {
          setToast(err.message || '抠图预览失败', true);
          mattePreviewCache = { key: mk, canvas: null };
        }
      }
      if (mattePreviewCache.canvas) src = mattePreviewCache.canvas;
    }

    return {
      ...m,
      source: src,
      w: src.naturalWidth || src.videoWidth || src.width || m.w,
      h: src.naturalHeight || src.videoHeight || src.height || m.h
    };
  });
}

// 变体设定隔离:锚点/比例/抓点/微动/眼睛的编辑只写当前变体的
// skinOverrides[curVariant],切换变体加载该变体自己的设定
// (变体覆盖 > 内置按皮肤表 > 动作共享基础值),不再串变体。
// 旧版把编辑写在共享字段且未记录变体:按默认加载的首个变体归属,
// 其余变体回落到各自按皮肤表,不再继承首个变体的调整。
function variantOverride(act, create = false, variantId = curVariant) {
  if (!act) return null;
  if (create) {
    if (!act.skinOverrides || typeof act.skinOverrides !== 'object') act.skinOverrides = {};
    if (!act.skinOverrides[variantId] || typeof act.skinOverrides[variantId] !== 'object') {
      act.skinOverrides[variantId] = {};
    }
    act.skinOverrides[variantId].userEdited = true;
    act.userEdited = true;
  }
  const ov = act.skinOverrides && act.skinOverrides[variantId];
  return ov && typeof ov === 'object' ? ov : null;
}
function isFirstVariant(variantId = curVariant) {
  return !!(curSpec && curSpec.variants && curSpec.variants[0]
    && curSpec.variants[0].id === variantId);
}
function isBuiltinDazhuang() {
  return !!(curSpec && curSpec.builtin && curSpec.id === 'dazhuang');
}
// 旧版共享编辑(无任何变体覆盖记录)是否应归当前变体(仅首个变体);
// 新版编辑都记在 skinOverrides 里,共享字段保持基础值,各变体照常回落。
function isLegacySharedEdit(act) {
  if (!act || !act.userEdited) return false;
  const ovs = act.skinOverrides && typeof act.skinOverrides === 'object'
    ? Object.values(act.skinOverrides) : [];
  return !ovs.some(o => o && o.userEdited);
}
function legacySharedApplies(act, variantId = curVariant) {
  if (act && act.legacyVariantId) return variantId === act.legacyVariantId;
  return !isLegacySharedEdit(act) || isFirstVariant(variantId);
}

function effectiveFrameParams(act, frameIdx, variantId = curVariant) {
  const f = act.frames[Math.min(frameIdx, act.frames.length - 1)] || act.frames[0];
  const ov = variantOverride(act, false, variantId);
  const frameOv = frameIdx === 0 ? ov
    : (ov && Array.isArray(ov.frames) ? ov.frames[frameIdx] : null);
  let base = f;
  if (frameIdx === 0 && isBuiltinDazhuang() && !legacySharedApplies(act, variantId)) {
    const t = (POSE_LAYOUT_BY_SKIN[act.id] && POSE_LAYOUT_BY_SKIN[act.id][variantId])
      || POSE_LAYOUT[act.id];
    if (t) base = { ...f, ...t };
  } else if (frameIdx === 0 && isBuiltinDazhuang() && !isLegacySharedEdit(act) && !act.legacyVariantId) {
    const t = POSE_LAYOUT_BY_SKIN[act.id] && POSE_LAYOUT_BY_SKIN[act.id][variantId];
    if (t) base = { ...f, ...t };
  }
  if (!frameOv || typeof frameOv !== 'object') {
    const inferred = inferredRefMap.get(`${variantId}|${act.id}|${frameIdx}`);
    return inferred && !base.refSize && !base.noLegacyRef ? { ...base, refSize: inferred.slice() } : base;
  }
  const out = { ...base };
  for (const k of ['ax', 'ay', 's']) if (Number.isFinite(frameOv[k])) out[k] = frameOv[k];
  if (Number.isFinite(Number(frameOv.rot)) && 'rot' in frameOv) out.rot = Number(frameOv.rot);
  if ('flipX' in frameOv) out.flipX = !!frameOv.flipX;
  if ('flipY' in frameOv) out.flipY = !!frameOv.flipY;
  // 坐标系字段必须透传：换高清图后 noLegacyRef/refSize/coordSpace 写在变体层，
  // 不透传会让推断逻辑把新图又缩回旧基准，切回动作即漂移。
  if ('noLegacyRef' in frameOv) {
    if (frameOv.noLegacyRef) out.noLegacyRef = true; else delete out.noLegacyRef;
  }
  if ('refSize' in frameOv) {
    if (Array.isArray(frameOv.refSize) && frameOv.refSize.length >= 2) out.refSize = frameOv.refSize.slice(0, 2);
    else delete out.refSize;
  }
  if ('coordSpace' in frameOv) {
    if (Array.isArray(frameOv.coordSpace) && frameOv.coordSpace.length >= 2) out.coordSpace = frameOv.coordSpace.slice(0, 2);
    else delete out.coordSpace;
  }
  if (!out.refSize && !out.noLegacyRef) {
    const inferred = inferredRefMap.get(`${variantId}|${act.id}|${frameIdx}`);
    if (inferred) out.refSize = inferred.slice();
  }
  return out;
}

function effectiveGrabPoint(act, variantId = curVariant) {
  if (!act) return null;
  const ov = variantOverride(act, false, variantId);
  if (ov && 'grabPoint' in ov) return ov.grabPoint || null;
  if (isBuiltinDazhuang() && act.id === 'struggle' && !legacySharedApplies(act, variantId)) {
    return STRUGGLE_GRAB_BY_SKIN[variantId] || act.grabPoint;
  }
  if (isBuiltinDazhuang() && act.id === 'struggle' && !isLegacySharedEdit(act) && !act.legacyVariantId) {
    return STRUGGLE_GRAB_BY_SKIN[variantId] || act.grabPoint;
  }
  return act.grabPoint;
}

function ensureWritableFrameParams(act, frameIdx, variantId = curVariant) {
  const ov = variantOverride(act, true, variantId);
  if (frameIdx === 0) {
    if (!Number.isFinite(ov.ax) || !Number.isFinite(ov.ay) || !Number.isFinite(ov.s)) {
      const eff = effectiveFrameParams(act, 0, variantId);
      if (!Number.isFinite(ov.ax)) ov.ax = eff.ax;
      if (!Number.isFinite(ov.ay)) ov.ay = eff.ay;
      if (!Number.isFinite(ov.s)) ov.s = eff.s;
    }
    return ov;
  }
  if (!Array.isArray(ov.frames)) ov.frames = [];
    if (!ov.frames[frameIdx] || typeof ov.frames[frameIdx] !== 'object') {
    const eff = effectiveFrameParams(act, frameIdx, variantId);
    ov.frames[frameIdx] = { ax: eff.ax, ay: eff.ay, s: eff.s, rot: eff.rot || 0, flipX: !!eff.flipX, flipY: !!eff.flipY };
  }
  return ov.frames[frameIdx];
}

function setWritableGrabPoint(act, pt, variantId = curVariant) {
  const ov = variantOverride(act, true, variantId);
  ov.grabPoint = pt ? { x: pt.x, y: pt.y } : null;
}

// ---------------- 视图自由缩放 ----------------
const MAX_EDITOR_ZOOM = 64;
const MAX_EDITOR_CANVAS_DIM = 4096;
const MAX_PREVIEW_ZOOM = 16;

function applyZoomUI() {
  const pct = Math.round(zoom * 100);
  $('inZoomPct').value = pct;
  $('zoomRange').value = clamp(pct, 5, 1600);
}

function setZoom(nextZoom, anchor = null) {
  const next = clamp(Number(nextZoom) || 1, 0.05, MAX_EDITOR_ZOOM);
  if (Math.abs(next - zoom) < 1e-6) return;
  const wrap = $('canvasWrap');
  const c = $('editCanvas');
  const prevZoom = zoom;
  let imgX = 0, imgY = 0, ax = 0, ay = 0;
  let keepAnchor = false;
  if (wrap && c && lastEditorFrameSize.w > 0 && lastEditorFrameSize.h > 0) {
    const cr = c.getBoundingClientRect();
    const wr = wrap.getBoundingClientRect();
    if (cr.width > 0 && cr.height > 0) {
      ax = (anchor && Number.isFinite(anchor.clientX)) ? anchor.clientX : (wr.left + wrap.clientWidth * 0.5);
      ay = (anchor && Number.isFinite(anchor.clientY)) ? anchor.clientY : (wr.top + wrap.clientHeight * 0.5);
      imgX = (ax - cr.left) / prevZoom;
      imgY = (ay - cr.top) / prevZoom;
      keepAnchor = true;
    }
  }
  // 锚点图像坐标（逆变换），缩放后该点仍在鼠标下
  let anchorImg = null;
  if (keepAnchor && editorView) {
    const cr0 = c.getBoundingClientRect();
    anchorImg = canvasToImgPt((ax - cr0.left) * (c.width / Math.max(1, cr0.width)),
      (ay - cr0.top) * (c.height / Math.max(1, cr0.height)));
  }
  zoom = next;
  applyZoomUI();
  // 不预先改画布尺寸清屏（闪空白根源），drawEditor 离屏绘制后一次性贴回
  drawEditor().then(() => {
    if (!wrap || !c) return;
    const maxL = Math.max(0, wrap.scrollWidth - wrap.clientWidth);
    const maxT = Math.max(0, wrap.scrollHeight - wrap.clientHeight);
    if (keepAnchor && anchorImg && editorView) {
      const [npx, npy] = imgToCanvasPt(anchorImg[0], anchorImg[1]);
      const newCr = c.getBoundingClientRect();
      const dispK = newCr.width / Math.max(1, c.width);
      wrap.scrollLeft = clamp(wrap.scrollLeft + (newCr.left + npx * dispK) - ax, 0, maxL);
      wrap.scrollTop = clamp(wrap.scrollTop + (newCr.top + npy * dispK) - ay, 0, maxT);
    } else {
      wrap.scrollLeft = clamp(wrap.scrollLeft, 0, maxL);
      wrap.scrollTop = clamp(wrap.scrollTop, 0, maxT);
    }
  });
}

async function fitZoomToView() {
  const act = curSpec && curSpec.actionMap.get(curActId);
  if (!act) return;
  const media = await getActionMedia(curSpec, curVariant, act);
  const mf = media[Math.min(curFrameIdx, media.length - 1)];
  if (!mf) return;
  const wrap = $('canvasWrap');
  const availW = Math.max(120, wrap.clientWidth - 48);
  const availH = Math.max(120, wrap.clientHeight - 48);
  const fv = computeEditorView(mf, effectiveFrameParams(act, curFrameIdx), 1, act);
  const fit = Math.min(availW / (fv.bw * fv.fs), availH / (fv.bh * fv.fs));
  setZoom(clamp(Math.round(fit * 100) / 100, 0.05, 8));
}

function syncCanvasInputs() {
  const c = curSpec.canvas;
  $('cW').value = c.width;
  $('cH').value = c.height;
  $('cAx').value = c.anchorX;
  $('cAy').value = c.anchorY;
  $('cHead').value = c.headTopY;
  $('cFeet').value = c.feetY;
  $('canvasBadge').textContent = `${c.width}×${c.height}`;
}


// normalizeManifest 会丢弃 coordSpace/thumb/action_order/loop 等扩展字段，
// 从原始清单合并回来，保证导出->导入往返一致。
function mergeManifestExtras(spec, raw) {
  if (!spec || !raw || typeof raw !== 'object') return spec;
  const order = Array.isArray(raw.action_order) ? raw.action_order
    : (Array.isArray(raw.actionOrder) ? raw.actionOrder : null);
  if (order && order.length) {
    const rank = new Map(order.map((id, i) => [id, i]));
    spec.actions = spec.actions.slice().sort((a, b) =>
      (rank.has(a.id) ? rank.get(a.id) : 1e9) - (rank.has(b.id) ? rank.get(b.id) : 1e9));
    spec.actionMap = new Map(spec.actions.map(a => [a.id, a]));
  }
  spec.actionOrder = spec.actions.map(a => a.id);
  spec.loop = Array.isArray(raw.loop) ? raw.loop.filter(id => spec.actionMap.has(id)) : null;
  if (Array.isArray(raw.variants)) {
    for (const rv of raw.variants) {
      const v = spec.variants.find(x => x.id === (rv && rv.id));
      if (v && rv.thumb) v.thumb = String(rv.thumb).replace(/\\\\/g, '/');
    }
  }
  if (Array.isArray(raw.actions)) {
    for (const ra of raw.actions) {
      const act = ra && spec.actionMap.get(ra.id);
      if (!act) continue;
      if (ra.legacyVariantId && !act.legacyVariantId) act.legacyVariantId = ra.legacyVariantId;
      if (Array.isArray(ra.frames)) {
        ra.frames.forEach((rf, i) => {
          const f = act.frames[i];
          if (!f || !rf) return;
          if (Array.isArray(rf.coordSpace) && rf.coordSpace.length >= 2) f.coordSpace = rf.coordSpace.slice(0, 2);
          if (Array.isArray(rf.refSize) && rf.refSize.length >= 2 && !f.refSize) f.refSize = rf.refSize.slice(0, 2);
          if (rf.noLegacyRef) f.noLegacyRef = true;
        });
      }
    }
  }
  return spec;
}

function variantThumbRel(v, forZip = false) {
  const dir = v && v.dir ? String(v.dir).replace(/\\/g, '/').replace(/^\/+|\/+$/g, '') : '';
  if (forZip) return dir ? `${dir}/avatar.png` : 'avatar.png';
  if (v && v.thumb) return String(v.thumb).replace(/\\/g, '/').replace(/^\/+/, '');
  const defAct = (curSpec.defaultAction && curSpec.actionMap.get(curSpec.defaultAction)) || curSpec.actions[0];
  const rel = defAct && defAct.frames[0] ? defAct.frames[0].file : (curSpec.avatar || 'avatar.png');
  return resolveDiskRelPath(curSpec, v ? v.id : curVariant, rel);
}
function cloneJson(v) {
  return v == null ? v : JSON.parse(JSON.stringify(v));
}
// 把某变体的有效值（按皮肤表/共享基础/覆盖合并后）物化成显式 skinOverrides，
// 导出后脱离内置按皮肤表也能往返一致，不再导入漂移。
function materializeVariantOverride(act, variantId) {
  const existing = variantOverride(act, false, variantId);
  const ov = existing ? cloneJson(existing) : {};
  for (let i = 0; i < act.frames.length; i++) {
    const eff = effectiveFrameParams(act, i, variantId);
    const slot = i === 0 ? ov : ((Array.isArray(ov.frames) ? ov.frames : (ov.frames = []))[i] ||= {});
    if (Number.isFinite(eff.ax)) slot.ax = Math.round(eff.ax);
    if (Number.isFinite(eff.ay)) slot.ay = Math.round(eff.ay);
    if (Number.isFinite(eff.s)) slot.s = Math.round(eff.s * 10000) / 10000;
    if (Number(eff.rot)) slot.rot = Math.round(Number(eff.rot) * 10) / 10; else delete slot.rot;
    if (eff.flipX) slot.flipX = true; else delete slot.flipX;
    if (eff.flipY) slot.flipY = true; else delete slot.flipY;
    if (eff.noLegacyRef) slot.noLegacyRef = true; else delete slot.noLegacyRef;
    if (Array.isArray(eff.refSize) && eff.refSize.length >= 2) {
      slot.refSize = [Math.round(eff.refSize[0]), Math.round(eff.refSize[1])];
    } else delete slot.refSize;
    if (Array.isArray(eff.coordSpace) && eff.coordSpace.length >= 2) {
      slot.coordSpace = [Math.round(eff.coordSpace[0]), Math.round(eff.coordSpace[1])];
    } else if (slot.refSize) slot.coordSpace = slot.refSize.slice();
    else delete slot.coordSpace;
  }
  if (Array.isArray(ov.frames)) {
    ov.frames = ov.frames.map((x, i) => (i === 0 ? null : (x || null)));
    while (ov.frames.length && !ov.frames[ov.frames.length - 1]) ov.frames.pop();
    if (!ov.frames.length) delete ov.frames;
  }
  const grab = effectiveGrabPoint(act, variantId);
  ov.grabPoint = grab && Number.isFinite(grab.x) && Number.isFinite(grab.y)
    ? { x: Math.round(grab.x), y: Math.round(grab.y) } : null;
  const blinkCfg = effectiveBlinkCfg(act, variantId);
  const blink = { ...(ov.blink && typeof ov.blink === 'object' ? ov.blink : {}), ...cloneJson(blinkCfg) };
  delete blink.eyeFixed;
  delete blink.eyeFixedList;
  const eyeLists = act.frames.map((_, i) => {
    const list = effectiveEyeFixedList(act, i, variantId);
    return Array.isArray(list) && list.length ? cloneJson(list) : null;
  });
  const eyeVaries = eyeLists.some((x, i) => i > 0 && JSON.stringify(x) !== JSON.stringify(eyeLists[0]));
  if (blink.mode === 'off' || blink.mode === 'none') {
    // 保持关闭语义，不写眼框
  } else if (eyeVaries || (act.blink && Array.isArray(act.blink.frameKeys) && act.frames.length > 1)) {
    blink.eyeFixedList = eyeLists;
    if (!blink.mode) blink.mode = 'auto';
  } else if (eyeLists[0]) {
    blink.eyeFixed = eyeLists[0];
    if (!blink.mode) blink.mode = 'auto';
  }
  ov.blink = blink;
  const microList = act.frames.map((_, i) => {
    const cfg = effectiveMicroMotionCfg(act, i, variantId);
    return cfg ? cloneJson(cfg) : null;
  });
  const microVaries = microList.some((x, i) => i > 0 && JSON.stringify(x) !== JSON.stringify(microList[0]));
  if (microList.some(Boolean)) {
    const base = microList.find(Boolean) || {};
    ov.microMotion = microVaries || (act.blink && Array.isArray(act.blink.frameKeys) && act.frames.length > 1)
      ? { ...base, list: microList }
      : { ...base };
    delete ov.microMotion.list;
    if (microVaries || (act.blink && Array.isArray(act.blink.frameKeys) && act.frames.length > 1)) {
      ov.microMotion.list = microList;
    }
  } else {
    ov.microMotion = { enabled: false };
  }
  ov.userEdited = true;
  return ov;
}
function currentActionOrder() {
  return curSpec.actions.map(a => a.id);
}
function currentLoopOrder() {
  const ids = new Set(currentActionOrder());
  const kept = (Array.isArray(curSpec.loop) ? curSpec.loop : []).filter((id, i, arr) => ids.has(id) && arr.indexOf(id) === i);
  // 顺序跟随动作列表：已在 loop 内的按列表序，未记录的 idle 动作补入
  const ordered = currentActionOrder().filter(id => kept.includes(id));
  for (const a of curSpec.actions) {
    if (a.category === 'idle' && !ordered.includes(a.id)) ordered.push(a.id);
  }
  return ordered;
}
function buildExportManifest(variantIds = null, opts = {}) {
  const raw = JSON.parse(JSON.stringify(curSpec.raw || {}));
  delete raw.builtin;
  raw.schemaVersion = curSpec.schemaVersion || 1;
  raw.id = curSpec.id;
  raw.name = curSpec.name;
  raw.version = curSpec.version || '1.0.0';
  const exportVariants = Array.isArray(variantIds) && variantIds.length
    ? curSpec.variants.filter(v => variantIds.includes(v.id))
    : curSpec.variants;
  // 根 avatar 用相对名 avatar.png，逐变体目录各写一份，形象不再全同；
  // 非 ZIP（保存/JSON）时保留现有 avatar，变体 thumb 指向真实存在的默认帧。
  raw.avatar = opts.forZip ? 'avatar.png' : (curSpec.avatar || 'avatar.png');
  raw.defaultScale = curSpec.defaultScale;
  raw.defaultAction = curSpec.defaultAction;
  raw.canvas = { ...curSpec.canvas };
  raw.variants = exportVariants.map(v => {
    const vo = { id: v.id, name: v.name, dir: v.dir, thumb: variantThumbRel(v, !!opts.forZip) };
    if (v.fixedSocks) vo.fixedSocks = true;
    return vo;
  });
  raw.bindings = { ...curSpec.bindings };
  raw.action_order = currentActionOrder();
  raw.actionOrder = raw.action_order.slice();
  raw.loop = currentLoopOrder();
  const singleVariant = exportVariants.length === 1 ? exportVariants[0].id : null;
  raw.actions = curSpec.actions.map(a => {
    const materialized = {};
    for (const v of exportVariants) materialized[v.id] = materializeVariantOverride(a, v.id);
    const obj = {
      id: a.id,
      label: a.label,
      category: a.category,
      playback: a.playback,
      frameDur: a.frameDur,
      dwell: a.dwell,
      frames: a.frames.map((f, i) => {
        // 单变体导出：共享帧写该变体有效值；多变体：共享帧保留基础值，有效值在 skinOverrides
        const eff = singleVariant ? effectiveFrameParams(a, i, singleVariant) : f;
        const fo = { file: f.file };
        if (Number.isFinite(eff.ax)) fo.ax = Math.round(eff.ax);
        if (Number.isFinite(eff.ay)) fo.ay = Math.round(eff.ay);
        if (Number.isFinite(eff.s)) fo.s = Math.round(eff.s * 10000) / 10000;
        if (Number.isFinite(f.dur)) fo.dur = f.dur;
        if (Number(eff.rot)) fo.rot = Math.round(Number(eff.rot) * 10) / 10;
        if (eff.flipX) fo.flipX = true;
        if (eff.flipY) fo.flipY = true;
        if (eff.noLegacyRef) fo.noLegacyRef = true;
        const ref = Array.isArray(eff.refSize) && eff.refSize.length >= 2 ? eff.refSize
          : (singleVariant ? null : inferredRefMap.get(`${exportVariants[0].id}|${a.id}|${i}`));
        if (Array.isArray(ref) && ref.length >= 2) {
          fo.refSize = [Math.round(ref[0]), Math.round(ref[1])];
        }
        const coord = Array.isArray(eff.coordSpace) && eff.coordSpace.length >= 2 ? eff.coordSpace : fo.refSize;
        if (Array.isArray(coord) && coord.length >= 2) {
          fo.coordSpace = [Math.round(coord[0]), Math.round(coord[1])];
        }
        return fo;
      }),
      blink: singleVariant ? cloneJson(materialized[singleVariant].blink) : cloneJson(a.blink),
      effects: cloneJson(a.effects || {})
    };
    if (singleVariant && materialized[singleVariant].microMotion) {
      obj.effects = { ...obj.effects, microMotion: cloneJson(materialized[singleVariant].microMotion) };
    }
    obj.userEdited = true;
    if (a.legacyVariantId) obj.legacyVariantId = a.legacyVariantId;
    obj.skinOverrides = materialized;
    const grab = singleVariant ? effectiveGrabPoint(a, singleVariant) : a.grabPoint;
    if (grab) obj.grabPoint = { x: Math.round(grab.x), y: Math.round(grab.y) };
    if (a.projectile) obj.projectile = cloneJson(a.projectile);
    return obj;
  });
  return raw;
}


// 保存前：已编辑但未规范化的图片（旧高清数据/历史草稿）自动规范化，不丢手调坐标
async function normalizeEditedAssetsForSave() {
  while (normalizeInFlight) await new Promise(r => setTimeout(r, 30));
  const targets = [];
  for (const [key, item] of editedAssets.entries()) {
    if (!item || !item.canvas || isNormalizedCanvas(item.canvas)) continue;
    const variantId = key.split('::')[0];
    for (const act of curSpec.actions) {
      const idx = act.frames.findIndex(fr => fr.file === item.relFile);
      if (idx >= 0) { targets.push({ variantId, act, idx, canvas: item.canvas }); break; }
    }
  }
  if (!targets.length) return;
  normalizeInFlight = true;
  try {
    for (const t of targets) {
      await normalizeFrameImage(t.variantId, t.act, t.idx, sourceToCanvas(t.canvas));
    }
    mediaCache.clear();
  } finally {
    normalizeInFlight = false;
  }
}
// 导出前：旧高清帧（原图长边超 1036 或与 coordSpace 不符）逐变体规范化，
// 清单坐标随之换算，导出包内图片与坐标系一致。
async function normalizeExportAssets(variantIds) {
  while (normalizeInFlight) await new Promise(r => setTimeout(r, 30));
  for (const variantId of variantIds) {
    for (const act of curSpec.actions) {
      const media = await getActionMedia(curSpec, variantId, act, false);
      for (let i = 0; i < act.frames.length; i++) {
        const mf = media[Math.min(i, media.length - 1)];
        if (!mf) continue;
        const eff = effectiveFrameParams(act, i, variantId);
        const edited = editedAssets.get(assetKey(variantId, act.frames[i].file));
        if (edited && isNormalizedCanvas(edited.canvas)) continue;
        const rawW = mf.rawW || mf.w;
        const rawH = mf.rawH || mf.h;
        const coordMismatch = Array.isArray(eff.coordSpace)
          && (rawW !== eff.coordSpace[0] || rawH !== eff.coordSpace[1])
          && !(eff.noLegacyRef && rawW === NORMALIZED_EDGE && rawH === NORMALIZED_EDGE);
        const isHd = rawW > NORMALIZED_EDGE || rawH > NORMALIZED_EDGE;
        if (isHd || coordMismatch || (edited && !isNormalizedCanvas(edited.canvas))) {
          // 坐标在 coordSpace 而原图是高清时，先缩回 coordSpace 再规范化，映射才对齐
          const srcForNorm = (coordMismatch && Array.isArray(eff.coordSpace)
            && (mf.w !== eff.coordSpace[0] || mf.h !== eff.coordSpace[1]))
            ? sourceToCanvas(normalizeRefCanvas(mf.source, eff.coordSpace))
            : sourceToCanvas(mf.source);
          await normalizeFrameImage(variantId, act, i, srcForNorm, { loadedUrl: mf.loadedUrl || '' });
        }
      }
    }
  }
  mediaCache.clear();
}
async function makeVariantThumbBytes(variantId) {
  const defAct = (curSpec.defaultAction && curSpec.actionMap.get(curSpec.defaultAction)) || curSpec.actions[0];
  if (!defAct) return null;
  const media = await getActionMedia(curSpec, variantId, defAct, false);
  const mf = media[0];
  if (!mf) return null;
  const norm = normalizeImageCanvas(sourceToCanvas(mf.source));
  const thumb = document.createElement('canvas');
  thumb.width = 256;
  thumb.height = 256;
  const cx = thumb.getContext('2d');
  cx.imageSmoothingEnabled = true;
  cx.imageSmoothingQuality = 'high';
  cx.drawImage(norm.canvas, 0, 0, 256, 256);
  return canvasToPngBytes(thumb);
}

function updateExportBox(force = false) {
  // 导出框是全量清单 pretty 序列化+大文本域赋值,高频调用会卡主线程;
  // 默认合并到停顿 250ms 后写一次,下载/复制等需立即读值时传 force。
  if (!force) {
    clearTimeout(exportBoxTimer);
    exportBoxTimer = setTimeout(() => updateExportBox(true), 250);
    return;
  }
  clearTimeout(exportBoxTimer);
  exportBoxTimer = 0;
  $('outBox').value = JSON.stringify(buildExportManifest(), null, 2);
}

function isDesktopWritable() {
  return bridge.isDesktop() && !!curSpec && !curSpec.baseUrl;
}

function isDirty() {
  if (!curSpec) return false;
  if (JSON.stringify(buildExportManifest()) !== lastSavedManifestJson) return true;
  if (pendingRawBlobs.size > 0) return true;
  const desk = isDesktopWritable();
  for (const item of editedAssets.values()) {
    if (!item) continue;
    if (desk ? !item.savedToDisk : !item.savedDraft) return true;
  }
  return false;
}

function canAutoSaveNow() {
  if (!curSpec) return false;
  if (bridge.isDesktop()) {
    return (isDesktopWritable() && (!!curSpec.installed || !!curSpec.builtin)) || !!curSpec.baseUrl;
  }
  return true;
}

function updateSaveUI(mode = null) {
  const badge = $('saveStatusBadge');
  const topBtn = $('btnSaveTop');
  const bottomBtn = $('btnSaveTauri');
  const desktopCustom = isDesktopWritable();
  if (topBtn) {
    topBtn.textContent = desktopCustom
      ? (curSpec.builtin ? '保存原装修改' : (curSpec.installed ? '保存修改' : '保存并安装'))
      : '保存草稿';
  }
  if (bottomBtn) {
    bottomBtn.style.display = desktopCustom ? 'inline-block' : 'none';
    bottomBtn.textContent = curSpec && (curSpec.installed || curSpec.builtin) ? '保存到角色并热生效' : '保存并安装到桌宠';
  }
  if (!badge) return;
  if (mode === 'saving') {
    badge.textContent = '保存中…';
    badge.style.color = '#38bdf8';
  } else if (mode === 'dirty') {
    badge.textContent = '未保存 *';
    badge.style.color = '#fbbf24';
  } else if (mode === 'error') {
    badge.textContent = '保存失败';
    badge.style.color = '#f87171';
  } else if (isDirty()) {
    badge.textContent = '未保存 *';
    badge.style.color = '#fbbf24';
  } else {
    badge.textContent = '已保存';
    badge.style.color = '#4ade80';
  }
}

async function saveAllChanges({ manual = false, silent = false } = {}) {
  if (!curSpec) return false;
  flushPendingDirtyWork();
  clearTimeout(autoSaveTimer);
  if (saveInFlight) {
    saveQueued = true;
    return savePromise;
  }
  saveInFlight = true;
  savePromise = (async () => {
    const topBtn = $('btnSaveTop');
    const bottomBtn = $('btnSaveTauri');
    if (manual && topBtn) topBtn.disabled = true;
    if (manual && bottomBtn) bottomBtn.disabled = true;
    try {
      do {
        saveQueued = false;
        if (manual && matteOpen && matteState.previewActive && matteState.dirty) {
          const curAct = curSpec.actionMap.get(curActId);
          if (curAct) {
            const skipAutoFit = !$('matteAutoFit').checked;
            const res = await applyMatteToFrame(curAct, curFrameIdx, {
              matteOpts: matteState,
              skipAutoFit
            });
            if (!res.ok) {
              updateSaveUI('error');
              setToast('当前抠图结果全透明，已中止保存', true);
              return false;
            }
            renderActionList();
            syncMatteControlsUI();
          }
        }

        await normalizeEditedAssetsForSave();
        updateSaveUI('saving');
        const manifest = buildExportManifest();
        const manifestJson = JSON.stringify(manifest);

        if (isDesktopWritable()) {
          if (!curSpec.installed && !curSpec.builtin && !manual) {
            try { localStorage.setItem('deskboy.calibrator.draft.' + curSessionKey, manifestJson); } catch (_) {}
            for (const item of editedAssets.values()) if (item) item.savedDraft = true;
            lastSavedManifestJson = manifestJson;
            updateSaveUI();
            continue;
          }

          const readRawBytes = async rawEntry => {
            if (!rawEntry) return null;
            if (rawEntry instanceof Uint8Array) return rawEntry;
            if (typeof rawEntry.arrayBuffer === 'function') return new Uint8Array(await rawEntry.arrayBuffer());
            return null;
          };

          if (!curSpec.installed && !curSpec.builtin) {
            await registry.refresh();
            if (registry.list().some(c => c.id === curSpec.id) || isReservedId(curSpec.id)) {
              const nextMeta = allocateUniqueCharMeta(curSpec.id, curSpec.name, 'custom', curSessionKey);
              curSpec.id = nextMeta.id;
              curSpec.name = nextMeta.name;
              manifest.id = curSpec.id;
              manifest.name = curSpec.name;
            }
            const uploadedRels = new Set();
            const failedRels = [];
            // 先从原始虚拟文件映射中无损上传全部素材（涵盖所有变体目录）
            const findAnyEditedForRel = relPath => {
              const direct = editedAssets.get(assetKey(curVariant, relPath));
              if (direct) return direct;
              for (const item of editedAssets.values()) {
                if (item && (item.diskRelPath === relPath || item.relFile === relPath)) return item;
              }
              return null;
            };
            if (curSpec.rawFileMap instanceof Map) {
              for (const [relPath, rawItem] of curSpec.rawFileMap.entries()) {
                const cleanRel = String(relPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
                if (!cleanRel || uploadedRels.has(cleanRel)) continue;
                const ed = findAnyEditedForRel(cleanRel);
                const diskRel = ed ? (ed.diskRelPath || cleanRel) : cleanRel;
                if (uploadedRels.has(diskRel)) continue;
                const edBytes = ed ? (ed.pngBytes || await canvasToPngBytes(ed.canvas)) : null;
                const bytes = edBytes || await readRawBytes(rawItem);
                if (bytes && bytes.length) {
                  await bridge.saveCharacterAsset(curSpec.id, diskRel, bytes, false);
                  uploadedRels.add(diskRel);
                  if (ed) ed.savedToDisk = true;
                }
              }
            }
            const uploadIfNeeded = async (rel, required = false) => {
              if (!rel) return;
              const ak = assetKey(curVariant, rel);
              const ed = editedAssets.get(ak);
              const diskRel = ed ? (ed.diskRelPath || resolveDiskRelPath(curSpec, curVariant, rel)) : resolveDiskRelPath(curSpec, curVariant, rel);
              if (uploadedRels.has(diskRel)) return;
              if (ed) {
                const bytes = ed.pngBytes || await canvasToPngBytes(ed.canvas);
                await bridge.saveCharacterAsset(curSpec.id, diskRel, bytes, false);
                uploadedRels.add(diskRel);
                ed.savedToDisk = true;
                return;
              }
              if (pendingRawBlobs.has(diskRel)) {
                await bridge.saveCharacterAsset(curSpec.id, diskRel, pendingRawBlobs.get(diskRel), false);
                uploadedRels.add(diskRel);
                pendingRawBlobs.delete(diskRel);
                return;
              }
              if (curSpec.rawFileMap instanceof Map) {
                const rawHit = curSpec.rawFileMap.get(diskRel) || curSpec.rawFileMap.get(rel);
                const bytes = await readRawBytes(rawHit);
                if (bytes && bytes.length) {
                  await bridge.saveCharacterAsset(curSpec.id, diskRel, bytes, false);
                  uploadedRels.add(diskRel);
                  return;
                }
              }
              const urls = resolveAssetUrls(curSpec, curVariant, rel, {
                assetRoot: assetRootFor(curSpec), baseUrl: curSpec.baseUrl
              });
              for (const u of urls) {
                try {
                  const resp = await fetch(u);
                  if (resp.ok) {
                    await bridge.saveCharacterAsset(curSpec.id, diskRel, new Uint8Array(await resp.arrayBuffer()), false);
                    uploadedRels.add(diskRel);
                    return;
                  }
                } catch (_) {}
              }
              if (required) failedRels.push(diskRel);
            };
            if (curSpec.avatar) await uploadIfNeeded(curSpec.avatar, false);
            for (const a of curSpec.actions) {
              for (const fr of a.frames) await uploadIfNeeded(fr.file, true);
              if (a.blink && a.blink.closedFile) await uploadIfNeeded(a.blink.closedFile, false);
              if (a.projectile && a.projectile.file) await uploadIfNeeded(a.projectile.file, false);
            }
            if (failedRels.length) {
              throw new Error(`以下动作素材未能写入磁盘（已中止覆盖清单以防热更新损坏）：${failedRels.slice(0, 3).join(', ')}`);
            }
          } else {
            const activeDiskRels = new Set();
            for (const item of editedAssets.values()) {
              if (item) activeDiskRels.add(item.diskRelPath || item.relFile);
            }
            for (const diskRel of Array.from(pendingDeleteAssets)) {
              if (!activeDiskRels.has(diskRel)) {
                await bridge.deleteCharacterAsset(curSpec.id, diskRel, false).catch(() => null);
              }
              pendingDeleteAssets.delete(diskRel);
            }
            for (const [diskRel, bytes] of Array.from(pendingRawBlobs.entries())) {
              await bridge.saveCharacterAsset(curSpec.id, diskRel, bytes, false);
              pendingRawBlobs.delete(diskRel);
              pendingDeleteAssets.delete(diskRel);
            }
            for (const item of editedAssets.values()) {
              if (item && !item.savedToDisk) {
                const pngBytes = item.pngBytes || await canvasToPngBytes(item.canvas);
                const dRel = item.diskRelPath || item.relFile;
                await bridge.saveCharacterAsset(curSpec.id, dRel, pngBytes, false);
                item.savedToDisk = true;
                pendingDeleteAssets.delete(dRel);
              }
            }
          }

          const wasTemp = !curSpec.installed && !curSpec.builtin;
          const oldSessionKey = curSessionKey;
          const entry = await bridge.saveCharacterManifest(curSpec.id, manifest);
          if (wasTemp) {
            sessionChars.delete(oldSessionKey);
            try { localStorage.removeItem('deskboy.calibrator.draft.' + oldSessionKey); } catch (_) {}
            if (curSpec.blobMap instanceof Map) {
              for (const u of new Set(curSpec.blobMap.values())) {
                if (typeof u === 'string' && u.startsWith('blob:')) URL.revokeObjectURL(u);
              }
              curSpec.blobMap = null;
            }
            curSpec.rawFileMap = null;
          }
          curSpec.installed = true;
          if (curSpec.builtin) curSpec.hasOverride = true;
          curSpec.rev = (entry && entry.rev) || (curSpec.rev + 1);
          curSessionKey = curSpec.id;
          // 只把实际写入的快照记为已保存：保存期间的新编辑保持 dirty，
          // 由 saveQueued/自动保存再落盘，不误标已保存
          lastSavedManifestJson = JSON.stringify(manifest);
          initialSpecJson = lastSavedManifestJson;
          if (JSON.stringify(buildExportManifest()) !== lastSavedManifestJson) saveQueued = true;
          mediaCache.clear();
          await registry.refresh();
          renderSourceSelectors();
          renderActionList();
          updateExportBox();
          updateSaveUI();
          if (!silent) {
            setToast(`已保存「${curSpec.name}」的锚点、体型与素材并热生效！`);
          }
        } else {
          try {
            localStorage.setItem('deskboy.calibrator.draft.' + curSessionKey, manifestJson);
          } catch (_) {}
          for (const item of editedAssets.values()) if (item) item.savedDraft = true;
          lastSavedManifestJson = manifestJson;
          updateExportBox();
          updateSaveUI();
          if (manual) {
            const tip = curSpec.builtin
              ? '内置「大壮」不可直接覆盖安装，已暂存草稿（可点「导出角色 ZIP」或「下载 JSON」）'
              : (bridge.isDesktop()
                ? '在线 URL 角色已暂存草稿，请先导入为本地角色后再直接热保存'
                : '已保存配置草稿（浏览器预览模式请点「导出角色 ZIP」或「下载 JSON」落盘）');
            setToast(tip);
          }
        }
      } while (saveQueued);
      return true;
    } catch (err) {
      updateSaveUI('error');
      if (!silent) setToast('保存失败：' + (err.message || err), true);
      return false;
    } finally {
      saveInFlight = false;
      if (manual && topBtn) topBtn.disabled = false;
      if (manual && bottomBtn) bottomBtn.disabled = false;
    }
  })();
  return savePromise;
}

function cloneMatteEntry(st) {
  return {
    mode: st.mode,
    color: Array.isArray(st.color) ? st.color.slice() : [255, 255, 255],
    includeEdges: !!st.includeEdges,
    seeds: (st.seeds || []).map(s => (Array.isArray(s) ? s.slice() : { ...s, color: s.color ? s.color.slice() : null })),
    strokes: (st.strokes || []).map(sk => ({ ...sk, points: (sk.points || []).map(p => p.slice()) })),
    undoStack: (st.undoStack || []).slice(),
    tolerance: st.tolerance,
    feather: st.feather,
    erode: st.erode,
    defringe: st.defringe,
    previewActive: !!st.previewActive,
    dirty: !!st.dirty
  };
}

function captureHistorySnapshot() {
  if (!curSpec) return null;
  const manifestJson = JSON.stringify(buildExportManifest());
  const edMap = new Map();
  const edSig = [];
  for (const [k, item] of editedAssets.entries()) {
    if (!item) continue;
    edMap.set(k, { ...item });
    edSig.push(`${k}:${item.thumbUrl || ''}:${item.pngBytes ? item.pngBytes.length : 0}`);
  }
  const rawMap = new Map();
  const rawSig = [];
  for (const [k, buf] of pendingRawBlobs.entries()) {
    rawMap.set(k, buf);
    rawSig.push(`${k}:${buf ? buf.length : 0}`);
  }
  const fmMap = new Map();
  const fmSig = [];
  for (const [k, st] of frameMatteMap.entries()) {
    const c = cloneMatteEntry(st);
    fmMap.set(k, c);
    fmSig.push(`${k}:${c.seeds.length}:${c.strokes.length}:${c.tolerance}:${c.feather}:${c.erode}:${c.defringe}:${c.includeEdges}:${c.color.join(',')}`);
  }
  const mCopy = cloneMatteEntry(matteState);
  const curMSig = `${mCopy.mode}:${mCopy.seeds.length}:${mCopy.strokes.length}:${mCopy.tolerance}:${mCopy.feather}:${mCopy.erode}:${mCopy.defringe}:${mCopy.includeEdges}:${mCopy.color.join(',')}`;
  const rawBkMap = new Map();
  for (const [k, bk] of rawSourceBackup.entries()) {
    if (bk) rawBkMap.set(k, { ...bk });
  }
  return {
    sig: [manifestJson, edSig.join('|'), rawSig.join('|'), fmSig.join('|'), curMSig].join('@@'),
    manifestJson,
    curVariant,
    curActId,
    curFrameIdx,
    selectedBox: selectedBox ? { ...selectedBox } : null,
    editedAssets: edMap,
    pendingRawBlobs: rawMap,
    rawSourceBackup: rawBkMap,
    frameMatteMap: fmMap,
    matteState: mCopy,
    blobMapEntries: curSpec.blobMap instanceof Map ? Array.from(curSpec.blobMap.entries()) : null
  };
}

function updateHistoryUI() {
  const uBtn = $('btnUndo');
  const rBtn = $('btnRedo');
  if (uBtn) uBtn.disabled = historyUndo.length === 0;
  if (rBtn) rBtn.disabled = historyRedo.length === 0;
}

function resetHistory() {
  clearTimeout(pendingDirtyTimer);
  pendingDirtyTimer = 0;
  pendingHistoryKey = '';
  historyUndo = [];
  historyRedo = [];
  historyCoalesce = { key: '', at: 0 };
  curHistorySnap = captureHistorySnapshot();
  updateHistoryUI();
}

function recordHistory(label = '', { coalesceKey = '' } = {}) {
  if (restoringHistory || !curSpec) return;
  const next = captureHistorySnapshot();
  if (!next) return;
  if (!curHistorySnap) {
    curHistorySnap = next;
    updateHistoryUI();
    return;
  }
  if (next.sig === curHistorySnap.sig) return;
  const t = performance.now();
  if (coalesceKey && historyCoalesce.key === coalesceKey && t - historyCoalesce.at < 550 && historyUndo.length > 0) {
    curHistorySnap = next;
    historyCoalesce.at = t;
    historyRedo = [];
    updateHistoryUI();
    return;
  }
  historyUndo.push(curHistorySnap);
  if (historyUndo.length > MAX_HISTORY) historyUndo.shift();
  curHistorySnap = next;
  historyRedo = [];
  historyCoalesce = { key: coalesceKey || '', at: t };
  updateHistoryUI();
}

async function restoreHistorySnapshot(snap) {
  if (!snap || !curSpec) return;
  restoringHistory = true;
  try {
    if (Array.isArray(snap.blobMapEntries)) {
      curSpec.blobMap = new Map(snap.blobMapEntries);
    }
    const parsed = JSON.parse(snap.manifestJson);
    const preserved = normalizeManifest(parsed, {
      id: curSpec.id,
      rev: curSpec.rev,
      installed: curSpec.installed,
      isBuiltin: curSpec.builtin,
      hasOverride: curSpec.hasOverride,
      baseUrl: curSpec.baseUrl,
      blobMap: curSpec.blobMap instanceof Map ? new Map(curSpec.blobMap) : curSpec.blobMap,
      rawFileMap: curSpec.rawFileMap
    });
    curSpec.name = preserved.name;
    curSpec.avatar = preserved.avatar;
    curSpec.defaultScale = preserved.defaultScale;
    curSpec.defaultAction = preserved.defaultAction;
    curSpec.canvas = preserved.canvas;
    curSpec.variants = preserved.variants;
    curSpec.bindings = preserved.bindings;
    mergeManifestExtras(preserved, parsed);
    curSpec.actions = preserved.actions;
    curSpec.actionMap = preserved.actionMap;
    curSpec.loop = preserved.loop;
    curSpec.actionOrder = preserved.actionOrder;

    editedAssets.clear();
    for (const [k, v] of snap.editedAssets.entries()) {
      const item = { ...v, savedToDisk: false, savedDraft: false };
      if (item.pngBytes) item.thumbUrl = blobUrlFromBytes(item.pngBytes);
      editedAssets.set(k, item);
    }
    pendingRawBlobs.clear();
    for (const [k, v] of snap.pendingRawBlobs.entries()) pendingRawBlobs.set(k, v);
    if (snap.rawSourceBackup instanceof Map) {
      rawSourceBackup.clear();
      for (const [k, v] of snap.rawSourceBackup.entries()) {
        if (v) rawSourceBackup.set(k, { ...v });
      }
    }
    frameMatteMap.clear();
    for (const [k, v] of snap.frameMatteMap.entries()) frameMatteMap.set(k, cloneMatteEntry(v));
    matteState = cloneMatteEntry(snap.matteState);

    previewGeomCache.clear();
    inferredRefMap.clear();
    curVariant = snap.curVariant;
    curActId = curSpec.actionMap.has(snap.curActId) ? snap.curActId : (curSpec.actions[0]?.id || '');
    selectedBox = snap.selectedBox ? { ...snap.selectedBox } : null;
    mediaCache.clear();
    mattePreviewCache = { key: '', canvas: null };
    previewBlinkCache = { key: '', canvas: null };

    renderSourceSelectors();
    syncCanvasInputs();
    renderActionList();
    await selectAction(curActId, false);
    const act = curSpec.actionMap.get(curActId);
    if (act && snap.curFrameIdx > 0 && snap.curFrameIdx < act.frames.length) {
      curFrameIdx = snap.curFrameIdx;
      $('frameSelect').value = String(curFrameIdx);
    }
    await syncInputs();
    syncMatteControlsUI();
    await drawEditor();
    drawPreviews();
    updateSaveUI();
    curHistorySnap = captureHistorySnapshot();
    updateHistoryUI();
    clearTimeout(autoSaveTimer);
    if (autoSaveEnabled && canAutoSaveNow()) {
      autoSaveTimer = setTimeout(() => {
        if (autoSaveEnabled && canAutoSaveNow() && isDirty()) saveAllChanges({ manual: false, silent: true });
      }, 300);
    }
  } finally {
    restoringHistory = false;
  }
}

async function performUndo() {
  flushPendingDirtyWork();
  if (!historyUndo.length || restoringHistory) return;
  const prev = historyUndo.pop();
  if (curHistorySnap) historyRedo.push(curHistorySnap);
  await restoreHistorySnapshot(prev);
  setToast('已撤销');
}

async function performRedo() {
  flushPendingDirtyWork();
  if (!historyRedo.length || restoringHistory) return;
  const next = historyRedo.pop();
  if (curHistorySnap) historyUndo.push(curHistorySnap);
  await restoreHistorySnapshot(next);
  setToast('已重做');
}

function flushPendingDirtyWork() {
  if (!pendingDirtyTimer) return;
  clearTimeout(pendingDirtyTimer);
  pendingDirtyTimer = 0;
  const key = pendingHistoryKey;
  pendingHistoryKey = '';
  if (!restoringHistory) recordHistory('', { coalesceKey: key });
  updateExportBox(true);
  updateSaveUI();
}

function markDirtyAndScheduleAutoSave({ immediate = false, skipHistory = false, historyKey = '' } = {}) {
  userTouchedSinceLoad = true;
  if (historyKey && !immediate) {
    // 高频连续输入(拖体型滑杆/锚点等):每事件只标脏,历史快照与导出框
    // 全量序列化合并到停顿 300ms 后做一次,避免主线程被反复占满卡死。
    // 历史语义不变:curHistorySnap 仍是本轮修改前快照,停顿后捕获终态入栈。
    if (!skipHistory) pendingHistoryKey = historyKey;
    updateSaveUI('dirty');
    clearTimeout(pendingDirtyTimer);
    pendingDirtyTimer = setTimeout(flushPendingDirtyWork, 300);
  } else {
    flushPendingDirtyWork();
    if (!skipHistory && !restoringHistory) recordHistory('', { coalesceKey: historyKey });
    updateExportBox();
    updateSaveUI('dirty');
  }
  clearTimeout(autoSaveTimer);
  if (!autoSaveEnabled || !canAutoSaveNow()) return;
  if (immediate) {
    saveAllChanges({ manual: false, silent: true });
  } else {
    // 连续调整时拉长自动保存间隔(松手 change 事件仍立即保存),
    // 避免保存的刷盘/重渲染/清媒体缓存与拖动互相抢主线程。
    autoSaveTimer = setTimeout(() => {
      if (autoSaveEnabled && canAutoSaveNow() && isDirty()) {
        saveAllChanges({ manual: false, silent: true });
      }
    }, historyKey ? 1500 : 500);
  }
}

function actionBindingBadges(actId) {
  const out = [];
  for (const s of BINDING_SLOTS) {
    if (curSpec.bindings && curSpec.bindings[s.key] === actId) out.push(s.label);
  }
  return out;
}

function canModifyCurCharMeta() {
  return !!curSpec && !curSpec.builtin && curSessionKey !== 'dazhuang_online';
}

function renderSourceSelectors() {
  const sel = $('charSelect');
  const all = new Map();
  const dzSpec = registry.get('dazhuang') || BUILTIN_DAZHUANG;
  all.set('dazhuang', {
    spec: dzSpec,
    label: dzSpec.hasOverride ? '大壮（原装 · 已修改）' : '大壮（原装）'
  });
  for (const c of registry.list()) {
    if (c.id !== 'dazhuang') all.set(c.id, { spec: c, label: `${c.name}（已安装）` });
  }
  for (const [key, item] of sessionChars) {
    all.set(key, item);
  }

  sel.innerHTML = '';
  for (const [key, item] of all) {
    const opt = document.createElement('option');
    opt.value = key;
    opt.textContent = item.label;
    sel.appendChild(opt);
  }
  if (all.has(curSessionKey)) sel.value = curSessionKey;
  else if (curSpec && all.has(curSpec.id)) sel.value = curSpec.id;

  const vSel = $('varSelect');
  const vars = (curSpec && curSpec.variants && curSpec.variants.length)
    ? curSpec.variants : [{ id: 'default', name: '默认' }];
  vSel.innerHTML = '';
  for (const v of vars) {
    const opt = document.createElement('option');
    opt.value = v.id;
    opt.textContent = v.name == null ? v.id : v.name;
    vSel.appendChild(opt);
  }
  if (!vars.some(v => v.id === curVariant)) curVariant = vars[0].id;
  vSel.value = curVariant;

  const canModify = canModifyCurCharMeta();
  if ($('btnRenameChar')) $('btnRenameChar').style.display = canModify ? 'inline-block' : 'none';
  if ($('btnNewChar')) $('btnNewChar').style.display = bridge.isDesktop() ? 'inline-block' : 'none';
  if ($('btnDeleteChar')) $('btnDeleteChar').style.display = canModify ? 'inline-block' : 'none';
  if ($('btnDeleteActTop')) {
    $('btnDeleteActTop').style.display = (curSpec && curSpec.actions && curSpec.actions.length > 1) ? 'inline-block' : 'none';
  }
  if ($('btnResetBuiltin')) {
    $('btnResetBuiltin').style.display = (bridge.isDesktop() && curSpec && curSpec.builtin && curSpec.hasOverride)
      ? 'inline-block' : 'none';
  }

  updateSaveUI();
}

function bindThumbFallback(img, urls, spec, relFile) {
  const list = Array.isArray(urls) ? urls.filter(Boolean) : [];
  if (spec && spec.blobMap instanceof Map && relFile) {
    const fname = String(relFile).split('/').pop().toLowerCase();
    for (const [k, u] of spec.blobMap.entries()) {
      if (k.split('/').pop().toLowerCase() === fname && u && !list.includes(u)) list.push(u);
    }
  }
  let idx = 0;
  img.addEventListener('error', () => {
    idx += 1;
    if (idx < list.length) {
      img.src = list[idx];
    } else {
      img.style.visibility = 'hidden';
    }
  });
  if (list[0]) img.src = list[0];
  else img.style.visibility = 'hidden';
}

function renderActionList() {
  const list = $('poseList');
  list.innerHTML = '';
  curSpec.actions.forEach((act, actIdx) => {
    const item = document.createElement('div');
    item.className = 'pose-item' + (act.id === curActId ? ' active' : '');
    item.draggable = true;
    item.dataset.key = act.id;
    const f0 = act.frames[0] || {};
    const edited0 = editedAssets.get(assetKey(curVariant, f0.file));
    const thumbUrls = edited0 ? [edited0.thumbUrl] : resolveAssetUrls(curSpec, curVariant, f0.file, {
      assetRoot: assetRootFor(curSpec),
      baseUrl: curSpec.baseUrl
    });
    const binds = actionBindingBadges(act.id);
    const hasEdited = act.frames.some(fr => editedAssets.has(assetKey(curVariant, fr.file)));
    const ef0 = effectiveFrameParams(act, 0);
    const axStr = Number.isFinite(ef0.ax) ? ef0.ax : 'auto';
    const ayStr = Number.isFinite(ef0.ay) ? ef0.ay : 'auto';
    const sStr = Number.isFinite(ef0.s) ? ef0.s.toFixed(2) : 'auto';
    item.innerHTML = `
      <img alt="">
      <div class="pose-meta">
        <div class="pose-name">
          <span>${escHtml(act.label)}</span>
          ${act.frames.length > 1 ? `<span class="tag">${act.frames.length}帧</span>` : ''}
          ${hasEdited ? '<span class="tag matte">已抠图</span>' : ''}
          ${binds.map(b => `<span class="tag bind">${escHtml(b)}</span>`).join('')}
        </div>
        <div class="pose-coord">(${axStr}, ${ayStr}) · s=${sStr}</div>
      </div>
      <div class="pose-order">
        <button data-act-up title="上移" ${actIdx === 0 ? 'disabled' : ''}>↑</button>
        <button data-act-dn title="下移" ${actIdx >= curSpec.actions.length - 1 ? 'disabled' : ''}>↓</button>
      </div>`;
    bindThumbFallback(item.querySelector('img'), thumbUrls, curSpec, f0.file);
    item.onclick = ev => { if (!ev.target.closest('button')) selectAction(act.id); };
    item.oncontextmenu = ev => {
      ev.preventDefault();
      deleteActionById(act.id);
    };
    const upBtn = item.querySelector('[data-act-up]');
    const dnBtn = item.querySelector('[data-act-dn]');
    if (upBtn) upBtn.onclick = ev => { ev.stopPropagation(); moveAction(act.id, -1); };
    if (dnBtn) dnBtn.onclick = ev => { ev.stopPropagation(); moveAction(act.id, 1); };
    item.ondragstart = ev => {
      ev.dataTransfer.setData('text/plain', act.id);
      ev.dataTransfer.effectAllowed = 'move';
      item.classList.add('dragging');
    };
    item.ondragend = () => item.classList.remove('dragging');
    item.ondragover = ev => { ev.preventDefault(); ev.dataTransfer.dropEffect = 'move'; };
    item.ondrop = ev => {
      ev.preventDefault();
      const dragId = ev.dataTransfer.getData('text/plain');
      if (dragId && dragId !== act.id) reorderActionTo(dragId, act.id);
    };
    list.appendChild(item);
  });
}
function syncActionOrderState() {
  if (!curSpec) return;
  curSpec.actionOrder = currentActionOrder();
  curSpec.loop = currentLoopOrder();
  previewGeomCache.clear();
}
function moveAction(actId, dir) {
  const idx = curSpec.actions.findIndex(a => a.id === actId);
  const next = idx + dir;
  if (idx < 0 || next < 0 || next >= curSpec.actions.length) return;
  [curSpec.actions[idx], curSpec.actions[next]] = [curSpec.actions[next], curSpec.actions[idx]];
  syncActionOrderState();
  renderActionList();
  drawPreviews();
  markDirtyAndScheduleAutoSave();
}
function reorderActionTo(dragId, targetId) {
  const from = curSpec.actions.findIndex(a => a.id === dragId);
  const to = curSpec.actions.findIndex(a => a.id === targetId);
  if (from < 0 || to < 0 || from === to) return;
  const [moved] = curSpec.actions.splice(from, 1);
  curSpec.actions.splice(to, 0, moved);
  syncActionOrderState();
  renderActionList();
  drawPreviews();
  markDirtyAndScheduleAutoSave();
}

function refreshListRow(actId) {
  const item = document.querySelector(`.pose-item[data-key="${actId}"]`);
  const act = curSpec.actionMap.get(actId);
  if (!item || !act) return;
  const f = effectiveFrameParams(act, curFrameIdx);
  const axStr = Number.isFinite(f.ax) ? f.ax : 'auto';
  const ayStr = Number.isFinite(f.ay) ? f.ay : 'auto';
  const sStr = Number.isFinite(f.s) ? f.s.toFixed(2) : 'auto';
  item.querySelector('.pose-coord').textContent = `(${axStr}, ${ayStr}) · s=${sStr}`;
}

function refreshFrameSelectorUI(act, rawCount = 0) {
  const fc = $('frameCtrl');
  const sel = $('frameSelect');
  const delBtn = $('btnDelFrame');
  const count = Math.max(act ? act.frames.length : 0, rawCount || 0);
  if (act && count > 1) {
    fc.style.display = 'flex';
    sel.innerHTML = Array.from({ length: count }, (_, i) =>
      `<option value="${i}">帧 ${i + 1}/${count}</option>`).join('');
    curFrameIdx = clamp(curFrameIdx, 0, count - 1);
    sel.value = String(curFrameIdx);
    if (delBtn) delBtn.style.display = 'inline-block';
  } else {
    fc.style.display = 'none';
    curFrameIdx = 0;
    if (delBtn) delBtn.style.display = 'none';
  }
}

async function selectAction(actId, fitView = false) {
  if (!curSpec.actionMap.has(actId)) {
    actId = curSpec.actions[0] ? curSpec.actions[0].id : '';
  }
  curActId = actId;
  curFrameIdx = 0;
  selectedBox = null;
  boxInteract = null;
  previewBlinkCache = { key: '', canvas: null };
  compareOriginal = false;
  curStroke = null;
  hoverSample = { key: '', canvas: null, data: null, w: 0, h: 0 };
  mattePreviewCache = { key: '', canvas: null };
  document.querySelectorAll('.pose-item').forEach(el => el.classList.toggle('active', el.dataset.key === actId));
  const act = curSpec.actionMap.get(curActId);
  if (!act) return;

  const rawList = await getRawActionMedia(curSpec, curVariant, act);
  refreshFrameSelectorUI(act, rawList.length);

  if (matteOpen) {
    const rawItem = rawList[0];
    loadMatteStateForCurrentFrame(rawItem ? rawItem.source : null, true);
  } else {
    syncMatteStatusBadge();
  }

  await syncInputs();
  if (fitView) await fitZoomToView();
  else await drawEditor();
  drawPreviews();
}

async function setEditMode(m) {
  editMode = m;
  $('modeAnchor').classList.toggle('active', m === 'anchor');
  $('modeGrab').classList.toggle('active', m === 'grab');
  $('modeEyedropper').classList.toggle('active', m === 'eyedropper');
  $('modeHole').classList.toggle('active', m === 'hole');
  $('modeErase').classList.toggle('active', m === 'erase');
  $('modeRestore').classList.toggle('active', m === 'restore');
  const microBtn = $('modeMicro');
  if (microBtn) microBtn.classList.toggle('active', m === 'micro');
  const eyesBtn = $('modeEyes');
  if (eyesBtn) eyesBtn.classList.toggle('active', m === 'eyes');
  $('brushSizeWrap').style.display = (m === 'erase' || m === 'restore') ? 'flex' : 'none';
  const c = $('editCanvas');
  c.classList.toggle('eyedropper', m === 'eyedropper');
  c.classList.toggle('hole', m === 'hole');
  const act = curSpec && curSpec.actionMap.get(curActId);
  $('btnClearGrab').style.display = (act && effectiveGrabPoint(act)) ? 'inline-block' : 'none';
  if (!['eyedropper', 'hole', 'erase', 'restore'].includes(m)) await syncInputs();
  drawEditor();
}

async function syncInputs() {
  const act = curSpec.actionMap.get(curActId);
  if (!act) return;
  const f = effectiveFrameParams(act, curFrameIdx);
  const media = await getActionMedia(curSpec, curVariant, act);
  const mf = media[Math.min(curFrameIdx, media.length - 1)];
  if (mf) $('imgSizeBadge').textContent = `原图 ${mf.w}×${mf.h}`;

  if ((!Number.isFinite(f.ax) || !Number.isFinite(f.ay) || !Number.isFinite(f.s)) && mf) {
    const fit = computeAutoFit(mf.source, curSpec.canvas);
    if (!Number.isFinite(f.ax)) f.ax = fit.ax;
    if (!Number.isFinite(f.ay)) f.ay = fit.ay;
    if (!Number.isFinite(f.s)) {
      const cw = curSpec.canvas.width, ch = curSpec.canvas.height;
      f.s = (mf.w > cw * 0.92 || mf.h > ch * 0.92 || (fit.bounds.w < cw * 0.22 && fit.bounds.h < ch * 0.22))
        ? fit.s : 1.0;
    }
  }
  if (!Number.isFinite(f.ax)) f.ax = 150;
  if (!Number.isFinite(f.ay)) f.ay = 300;
  if (!Number.isFinite(f.s)) f.s = 1.0;

  if (editMode === 'grab') {
    const gp = effectiveGrabPoint(act) || { x: Math.round(f.ax), y: 12 };
    $('inAx').value = Math.round(gp.x);
    $('inAy').value = Math.round(gp.y);
  } else {
    $('inAx').value = Math.round(f.ax);
    $('inAy').value = Math.round(f.ay);
  }
  $('inS').value = String(Number(f.s.toFixed(4)));
  $('inSRange').value = clamp(f.s, 0.02, 8);
  if ($('inImgRot')) $('inImgRot').value = String(Math.round(Number(f.rot) || 0));
  if ($('chkFlipX')) $('chkFlipX').checked = !!f.flipX;
  if ($('chkFlipY')) $('chkFlipY').checked = !!f.flipY;
  if ($('inActId') && document.activeElement !== $('inActId')) $('inActId').value = act.id || '';
  if ($('inActLabel') && document.activeElement !== $('inActLabel')) $('inActLabel').value = act.label || '';
  if ($('inFrameFile') && document.activeElement !== $('inFrameFile')) {
    const fr = act.frames[Math.min(curFrameIdx, act.frames.length - 1)];
    $('inFrameFile').value = fr ? String(fr.file).split('/').pop() : '';
  }
  $('btnClearGrab').style.display = effectiveGrabPoint(act) ? 'inline-block' : 'none';
  syncMicroInputs();
  updateExportBox();
}

function drawCrosshair(ctx, x, y, color, label) {
  ctx.save();
  ctx.strokeStyle = 'rgba(0,0,0,0.75)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(x - 22, y); ctx.lineTo(x + 22, y);
  ctx.moveTo(x, y - 22); ctx.lineTo(x, y + 22);
  ctx.stroke();

  ctx.strokeStyle = color;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(0, y); ctx.lineTo(ctx.canvas.width, y);
  ctx.moveTo(x, 0); ctx.lineTo(x, ctx.canvas.height);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(x, y, 6, 0, Math.PI * 2);
  ctx.stroke();

  ctx.font = 'bold 11px Consolas, sans-serif';
  const tw = ctx.measureText(label).width;
  const lx = Math.min(ctx.canvas.width - tw - 10, x + 10);
  const ly = Math.max(18, y - 10);
  ctx.fillStyle = 'rgba(15,18,24,0.85)';
  ctx.fillRect(lx - 4, ly - 13, tw + 8, 17);
  ctx.fillStyle = color;
  ctx.fillText(label, lx, ly);
  ctx.restore();
}


// 编辑器变换映射：图像坐标经镜像/绕锚点旋转/体型缩放 s 后落到画布，
// 画布尺寸取图像与全部可见选区框（含手柄与旋转钮）的联合包围盒，避免超界选区被裁切；
// 编辑逻辑仍用图像坐标，指针逆变换回图像坐标。
function computeEditorView(mf, f, zoomVal, act = null) {
  const ax = Number.isFinite(f.ax) ? f.ax : mf.w * 0.5;
  const ay = Number.isFinite(f.ay) ? f.ay : mf.h * 0.85;
  const fs = Number.isFinite(f.s) && f.s > 0 ? f.s : 1;
  const rot = Number(f.rot) || 0;
  const rad = rot * Math.PI / 180;
  const cosA = Math.cos(rad), sinA = Math.sin(rad);
  const fx = f.flipX ? -1 : 1, fy = f.flipY ? -1 : 1;
  const toView = (x, y) => {
    const px = (x - ax) * fx, py = (y - ay) * fy;
    return [px * cosA - py * sinA, px * sinA + py * cosA];
  };
  const imgPts = [[0,0],[mf.w,0],[0,mf.h],[mf.w,mf.h]].map(([x,y]) => toView(x, y));
  const imgMinX = Math.min(...imgPts.map(q=>q[0])), imgMaxX = Math.max(...imgPts.map(q=>q[0]));
  const imgMinY = Math.min(...imgPts.map(q=>q[1])), imgMaxY = Math.max(...imgPts.map(q=>q[1]));
  let minX = imgMinX, maxX = imgMaxX, minY = imgMinY, maxY = imgMaxY;
  const rawK = zoomVal * fs;
  const safeK = Math.max(0.08, rawK);
  const maxPad = Math.max(mf.w, mf.h) * 0.5;
  const handleDist = Math.min(maxPad, 28 / safeK);
  const boxPad = Math.min(maxPad, 22 / safeK);
  const expandWithPt = (vx, vy, pad = 0) => {
    if (vx - pad < minX) minX = vx - pad;
    if (vx + pad > maxX) maxX = vx + pad;
    if (vy - pad < minY) minY = vy - pad;
    if (vy + pad > maxY) maxY = vy + pad;
  };
  if (act) {
    for (const item of listVisibleBoxes(act, mf)) {
      const obb = item.obb;
      const br = (obb.deg || 0) * Math.PI / 180;
      const bc = Math.cos(br), bs = Math.sin(br);
      const hw = obb.w * 0.5, hh = obb.h * 0.5;
      for (const [lx, ly] of [[-hw,-hh],[hw,-hh],[hw,hh],[-hw,hh],[0,-hh - handleDist]]) {
        const [vx, vy] = toView(obb.cx + lx * bc - ly * bs, obb.cy + lx * bs + ly * bc);
        expandWithPt(vx, vy, boxPad);
      }
    }
  }
  if (typeof boxInteract !== 'undefined' && boxInteract && boxInteract.op === 'create') {
    for (const [ix, iy] of [[boxInteract.x0, boxInteract.y0], [boxInteract.x1, boxInteract.y1]]) {
      const [vx, vy] = toView(ix, iy);
      expandWithPt(vx, vy, boxPad * 0.6);
    }
  }
  const hasExtraMargin = minX < imgMinX - 0.5 || minY < imgMinY - 0.5 || maxX > imgMaxX + 0.5 || maxY > imgMaxY + 0.5;
  const bw = Math.max(1, maxX - minX);
  const bh = Math.max(1, maxY - minY);
  const maxBitK = Math.min(MAX_EDITOR_CANVAS_DIM / bw, MAX_EDITOR_CANVAS_DIM / bh);
  const k = Math.min(rawK, maxBitK);
  return { k, rawK, ax, ay, minX, minY, rot, flipX: !!f.flipX, flipY: !!f.flipY, bw, bh, fs, hasExtraMargin };
}
function imgToCanvasPt(x, y) {
  const v = editorView;
  if (!v) return [x * zoom, y * zoom];
  const rad = v.rot * Math.PI / 180;
  const cosA = Math.cos(rad), sinA = Math.sin(rad);
  const px = (x - v.ax) * (v.flipX ? -1 : 1), py = (y - v.ay) * (v.flipY ? -1 : 1);
  return [(px * cosA - py * sinA - v.minX) * v.k, (px * sinA + py * cosA - v.minY) * v.k];
}
function canvasToImgPt(cx, cy) {
  const v = editorView;
  if (!v) return [cx / zoom, cy / zoom];
  const rad = v.rot * Math.PI / 180;
  const cosA = Math.cos(rad), sinA = Math.sin(rad);
  const qx = cx / v.k + v.minX, qy = cy / v.k + v.minY;
  const px = qx * cosA + qy * sinA, py = -qx * sinA + qy * cosA;
  return [v.ax + px * (v.flipX ? -1 : 1), v.ay + py * (v.flipY ? -1 : 1)];
}
function editorK() { return editorView ? editorView.k : zoom; }

function applyCanvasBgClass() {
  const c = $('editCanvas');
  c.classList.remove('checker', 'bg-dark', 'bg-white', 'bg-black', 'bg-magenta');
  c.classList.add(matteBgStyle === 'checker' ? 'checker' : `bg-${matteBgStyle}`);
}

async function drawEditor() {
  const seq = ++editorRenderSeq;
  const act = curSpec && curSpec.actionMap.get(curActId);
  if (!act) return;
  let media = await getActionMedia(curSpec, curVariant, act);
  if (seq !== editorRenderSeq) return;
  let mf = media[Math.min(curFrameIdx, media.length - 1)];
  if (!mf) {
    // 加载瞬时失败（保存后 rev 变更/缓存清理竞态）：清缓存重试一次，
    // 仍失败保留上一帧不空白
    mediaCache.clear();
    media = await getActionMedia(curSpec, curVariant, act);
    if (seq !== editorRenderSeq) return;
    mf = media[Math.min(curFrameIdx, media.length - 1)];
    if (!mf) return;
  }

  lastEditorFrameSize = { w: mf.w, h: mf.h };
  $('imgSizeBadge').textContent = `原图 ${mf.w}×${mf.h}`;
  applyCanvasBgClass();
  const f = effectiveFrameParams(act, curFrameIdx);
  lastEditorParams = { ...f };
  editorView = computeEditorView(mf, f, zoom, act);
  const v = editorView;
  const tw = Math.max(1, Math.round(v.bw * v.k));
  const th = Math.max(1, Math.round(v.bh * v.k));
  // 离屏整帧绘制后一次性贴回：改尺寸/清屏不闪空白，加载失败保留上一帧
  const off = document.createElement('canvas');
  off.width = tw; off.height = th;
  const ctx = off.getContext('2d');
  ctx.imageSmoothingEnabled = v.k < 1;
  ctx.save();
  ctx.translate(-v.minX * v.k, -v.minY * v.k);
  if (v.rot) ctx.rotate(v.rot * Math.PI / 180);
  ctx.scale((v.flipX ? -1 : 1) * v.k, (v.flipY ? -1 : 1) * v.k);
  ctx.translate(-v.ax, -v.ay);
  ctx.drawImage(mf.source, 0, 0, mf.w, mf.h);
  ctx.restore();
  if (v.hasExtraMargin) {
    const ic = [[0,0],[mf.w,0],[mf.w,mf.h],[0,mf.h]].map(([ix, iy]) => imgToCanvasPt(ix, iy));
    ctx.save();
    ctx.fillStyle = 'rgba(10, 12, 16, 0.45)';
    ctx.beginPath();
    ctx.rect(0, 0, tw, th);
    ctx.moveTo(ic[0][0], ic[0][1]);
    ctx.lineTo(ic[1][0], ic[1][1]);
    ctx.lineTo(ic[2][0], ic[2][1]);
    ctx.lineTo(ic[3][0], ic[3][1]);
    ctx.closePath();
    ctx.fill('evenodd');
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.72)';
    ctx.lineWidth = 1.2;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(ic[0][0], ic[0][1]);
    ctx.lineTo(ic[1][0], ic[1][1]);
    ctx.lineTo(ic[2][0], ic[2][1]);
    ctx.lineTo(ic[3][0], ic[3][1]);
    ctx.closePath();
    ctx.stroke();
    ctx.restore();
  }

  const ax = Number.isFinite(f.ax) ? f.ax : Math.round(mf.w * 0.5);
  const ay = Number.isFinite(f.ay) ? f.ay : Math.round(mf.h * 0.85);
  const [cax, cay] = imgToCanvasPt(ax, ay);
  drawCrosshair(ctx, cax, cay, '#00f0ff', `锚点 (${ax}, ${ay})`);
  const gp = effectiveGrabPoint(act);
  if (gp) {
    const [cgx, cgy] = imgToCanvasPt(gp.x, gp.y);
    drawCrosshair(ctx, cgx, cgy, '#39ff14', `抓点 (${gp.x}, ${gp.y})`);
  }
  if (matteOpen && matteState.seeds.length) {
    ctx.save();
    for (const s of matteState.seeds) {
      const sx = Array.isArray(s) ? s[0] : s.x;
      const sy = Array.isArray(s) ? s[1] : s.y;
      ctx.fillStyle = '#fbbf24';
      ctx.strokeStyle = '#111827';
      ctx.lineWidth = 2;
      ctx.beginPath();
      const [csx, csy] = imgToCanvasPt(sx, sy);
      ctx.arc(csx, csy, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }
  if (matteOpen && (editMode === 'erase' || editMode === 'restore') && lastHoverPt) {
    ctx.save();
    ctx.strokeStyle = editMode === 'erase' ? '#f87171' : '#4ade80';
    ctx.lineWidth = 1.6;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    const [chx, chy] = imgToCanvasPt(lastHoverPt[0], lastHoverPt[1]);
    ctx.arc(chx, chy, Math.max(2, brushSize * editorK()), 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
  drawMicroOverlays(ctx, mf);
  if (seq !== editorRenderSeq) return;
  const c = $('editCanvas');
  if (c.width !== tw) c.width = tw;
  if (c.height !== th) c.height = th;
  c.style.width = `${Math.max(1, Math.round(v.bw * v.rawK))}px`;
  c.style.height = `${Math.max(1, Math.round(v.bh * v.rawK))}px`;
  c.style.imageRendering = v.rawK >= 2 ? 'pixelated' : 'auto';
  const mainCtx = c.getContext('2d');
  mainCtx.clearRect(0, 0, tw, th);
  mainCtx.drawImage(off, 0, 0);
}

// 选区 OBB 工具：统一将微动归一化框 / 眼睛像素框转为画布像素中心矩形 { cx, cy, w, h, deg }
function normDeg(deg) {
  let d = Number(deg) || 0;
  while (d > 180) d -= 360;
  while (d <= -180) d += 360;
  return Math.round(d * 10) / 10;
}

function currentFrameKey(act, frameIdx = curFrameIdx) {
  if (!act) return null;
  const fk = act.blink && Array.isArray(act.blink.frameKeys) ? act.blink.frameKeys[frameIdx] : null;
  if (fk) return fk;
  const mm = act.effects && act.effects.microMotion;
  if (mm && Array.isArray(mm.frameKeys) && mm.frameKeys[frameIdx]) return mm.frameKeys[frameIdx];
  return act.id;
}

function effectiveBlinkCfg(act, variantId = curVariant) {
  const ov = variantOverride(act, false, variantId);
  if (ov && ov.blink && typeof ov.blink === 'object') {
    return { ...(act.blink || {}), ...ov.blink };
  }
  if (isBuiltinDazhuang() && act && (act.legacyVariantId ? variantId !== act.legacyVariantId : (isLegacySharedEdit(act) && !isFirstVariant(variantId)))) {
    // 旧版共享眨眼设定归首个变体,其余变体用默认时序+各自眼框表
    const b = act.blink || {};
    return { mode: b.mode === 'frame' ? 'frame' : 'auto', frameKeys: b.frameKeys, closedFile: b.closedFile };
  }
  return act.blink || {};
}

function effectiveEyeFixedList(act, frameIdx = curFrameIdx, variantId = curVariant) {
  if (!act || !act.blink) return null;
  const ov = variantOverride(act, false, variantId);
  const ovBlink = ov && ov.blink && typeof ov.blink === 'object' ? ov.blink : null;
  if (ovBlink && ovBlink.mode === 'off') return null;
  if (ovBlink) {
    if (Array.isArray(ovBlink.eyeFixedList) && ovBlink.eyeFixedList[frameIdx]) {
      return ovBlink.eyeFixedList[frameIdx];
    }
    if (Array.isArray(ovBlink.eyeFixed)) return ovBlink.eyeFixed;
  }
  const fk = currentFrameKey(act, frameIdx);
  const table = (isBuiltinDazhuang() && fk && EYE_FIXED_BY_SKIN[fk])
    ? EYE_FIXED_BY_SKIN[fk][variantId] : null;
  if (!legacySharedApplies(act, variantId)) return table || (fk ? EYE_FIXED[fk] : null) || null;
  if (table && !isLegacySharedEdit(act) && !act.legacyVariantId) return table;
  if (act.blink.mode === 'off') return null;
  if (Array.isArray(act.blink.eyeFixedList) && act.blink.eyeFixedList[frameIdx]) {
    return act.blink.eyeFixedList[frameIdx];
  }
  return Array.isArray(act.blink.eyeFixed) ? act.blink.eyeFixed : null;
}

function effectiveMicroMotionCfg(act, frameIdx = curFrameIdx, variantId = curVariant) {
  const ov = variantOverride(act, false, variantId);
  const ovMicro = ov && ov.microMotion && typeof ov.microMotion === 'object' ? ov.microMotion : null;
  if (ovMicro) {
    if (Array.isArray(ovMicro.list) && ovMicro.list[frameIdx]) return ovMicro.list[frameIdx];
    return ovMicro;
  }
  const mm = act && act.effects && act.effects.microMotion;
  if (isBuiltinDazhuang()) {
    const fk = currentFrameKey(act, frameIdx);
    const table = (fk && MICRO_MOTION_BY_SKIN[fk]) ? MICRO_MOTION_BY_SKIN[fk][variantId] : null;
    if (!legacySharedApplies(act, variantId)) return table || (fk ? MICRO_MOTION[fk] : null) || null;
    if (table && !isLegacySharedEdit(act) && !act.legacyVariantId) return table;
  }
  if (!mm) return null;
  if (Array.isArray(mm.list) && mm.list[frameIdx]) return mm.list[frameIdx];
  return mm;
}

function microRegionsOf(cfg) {
  if (!cfg || typeof cfg !== 'object') return [];
  if (Array.isArray(cfg.regions) && cfg.regions.length) {
    return cfg.regions.filter(r => r && Array.isArray(r.box) && r.box.length >= 4).slice(0, 8)
      .map(r => ({ enabled: r.enabled !== false, mode: r.mode || cfg.mode || 'sway',
        amp: Number.isFinite(r.amp) ? r.amp : (Number.isFinite(cfg.amp) ? cfg.amp : 6),
        period: Number.isFinite(r.period) ? r.period : (Number.isFinite(cfg.period) ? cfg.period : 3),
        angle: Number.isFinite(Number(r.angle)) ? Number(r.angle) : 0, box: r.box.slice() }));
  }
  if (Array.isArray(cfg.box) && cfg.box.length >= 4) {
    return [{ enabled: cfg.enabled !== false, mode: cfg.mode || 'sway',
      amp: Number.isFinite(cfg.amp) ? cfg.amp : 6, period: Number.isFinite(cfg.period) ? cfg.period : 3,
      angle: Number.isFinite(Number(cfg.angle)) ? Number(cfg.angle) : 0, box: cfg.box.slice() }];
  }
  return [];
}
function syncMicroCompat(slot) {
  const regs = microRegionsOf(slot);
  if (regs.length) {
    slot.regions = regs;
    slot.box = regs[0].box.slice(); slot.angle = regs[0].angle;
    slot.mode = regs[0].mode; slot.amp = regs[0].amp; slot.period = regs[0].period;
  }
  return slot;
}
function ensureEditableMicroCfg(act, frameIdx = curFrameIdx, variantId = curVariant, forcePerFrame = false) {
  const eff = effectiveMicroMotionCfg(act, frameIdx, variantId) || {};
  const ov = variantOverride(act, true, variantId);
  const next = {
    enabled: eff.enabled !== undefined ? eff.enabled : true,
    mode: eff.mode || 'sway',
    amp: Number.isFinite(eff.amp) ? eff.amp : 6,
    period: Number.isFinite(eff.period) ? eff.period : 3,
    angle: Number.isFinite(Number(eff.angle)) ? Number(eff.angle) : 0,
    box: Array.isArray(eff.box) ? eff.box.slice() : [0.30, 0.55, 0.70, 0.98],
    regions: microRegionsOf(eff)
  };
  const shared = act.effects && act.effects.microMotion;
  const perFrame = forcePerFrame || (ov.microMotion && Array.isArray(ov.microMotion.list))
    || (shared && Array.isArray(shared.list))
    || (act.blink && Array.isArray(act.blink.frameKeys));
  if (perFrame && act.frames.length > 1) {
    const list = act.frames.map((_, i) => {
      if (i === frameIdx) return next;
      const e = effectiveMicroMotionCfg(act, i, variantId);
      return e ? JSON.parse(JSON.stringify(e)) : null;
    });
    ov.microMotion = { ...next, list };
    return list[frameIdx];
  }
  ov.microMotion = next;
  return ov.microMotion;
}

function ensureEditableEyeList(act, frameIdx = curFrameIdx, variantId = curVariant, forcePerFrame = false) {
  const curEff = effectiveEyeFixedList(act, frameIdx, variantId);
  const baseList = Array.isArray(curEff) ? curEff.map(it => it.slice()) : [];
  const ov = variantOverride(act, true, variantId);
  const prev = ov.blink && typeof ov.blink === 'object' ? ov.blink : {};
  const settings = effectiveBlinkCfg(act, variantId);
  const perFrame = forcePerFrame || Array.isArray(prev.eyeFixedList)
    || (act.blink && Array.isArray(act.blink.eyeFixedList))
    || (act.blink && Array.isArray(act.blink.frameKeys));
  if (perFrame && act.frames.length > 1) {
    const nextList = act.frames.map((_, i) => {
      if (i === frameIdx) return baseList;
      const e = effectiveEyeFixedList(act, i, variantId);
      return Array.isArray(e) ? e.map(it => it.slice()) : null;
    });
    ov.blink = {
      ...prev, mode: 'auto', userEdited: true, eyeFixedList: nextList,
      ...(Array.isArray(settings.gap) ? { gap: settings.gap.slice() } : {}),
      ...(Array.isArray(settings.dur) ? { dur: settings.dur.slice() } : {})
    };
    delete ov.blink.eyeFixed;
    return nextList[frameIdx];
  }
  ov.blink = {
    ...prev, mode: 'auto', userEdited: true, eyeFixed: baseList,
    ...(Array.isArray(settings.gap) ? { gap: settings.gap.slice() } : {}),
    ...(Array.isArray(settings.dur) ? { dur: settings.dur.slice() } : {})
  };
  delete ov.blink.eyeFixedList;
  return ov.blink.eyeFixed;
}

function getSelectedBoxOBB(act, mf, target = selectedBox) {
  if (!act || !mf || !target) return null;
  if (target.kind === 'micro') {
    const mm = effectiveMicroMotionCfg(act, curFrameIdx);
    const regs = microRegionsOf(mm);
    const reg = regs[target.index || 0];
    if (!reg) return null;
    const x0 = reg.box[0] * mf.w, y0 = reg.box[1] * mf.h;
    const x1 = reg.box[2] * mf.w, y1 = reg.box[3] * mf.h;
    const deg = Number(reg.angle) || 0;
    return { cx: (x0 + x1) * 0.5, cy: (y0 + y1) * 0.5, w: Math.max(4, x1 - x0), h: Math.max(4, y1 - y0), deg: normDeg(deg) };
  }
  if (target.kind === 'eye') {
    const fixed = effectiveEyeFixedList(act, curFrameIdx);
    const b = Array.isArray(fixed) ? fixed[target.index] : null;
    if (!Array.isArray(b) || b.length < 4) return null;
    const deg = b.length >= 5 && Number.isFinite(Number(b[4])) ? Number(b[4]) : 0;
    return { cx: (b[0] + b[2]) * 0.5, cy: (b[1] + b[3]) * 0.5, w: Math.max(4, b[2] - b[0]), h: Math.max(4, b[3] - b[1]), deg: normDeg(deg) };
  }
  return null;
}

function writeBoxOBB(act, mf, target, obb) {
  if (!act || !mf || !target || !obb) return;
  act.userEdited = true;
  // 允许微动与眨眼选区超出原图边界，方便贴边或斜向旋转完整包住目标区域
  const minX = -mf.w * 0.5, maxX = mf.w * 1.5;
  const minY = -mf.h * 0.5, maxY = mf.h * 1.5;
  const w = clamp(obb.w, 4, mf.w * 2);
  const h = clamp(obb.h, 4, mf.h * 2);
  const hw = w * 0.5, hh = h * 0.5;
  const cx = clamp(obb.cx, minX, maxX);
  const cy = clamp(obb.cy, minY, maxY);
  const deg = normDeg(obb.deg);
  const x0 = cx - hw, y0 = cy - hh, x1 = cx + hw, y1 = cy + hh;
  if (target.kind === 'micro') {
    const slot = ensureEditableMicroCfg(act, curFrameIdx);
    if (!slot.regions.length) slot.regions = microRegionsOf(slot);
    const idx = clamp(target.index || 0, 0, Math.max(0, slot.regions.length - 1));
    if (!slot.regions[idx]) slot.regions[idx] = { enabled: true, mode: slot.mode || 'sway', amp: slot.amp || 6, period: slot.period || 3, angle: 0, box: [0.3,0.55,0.7,0.98] };
    slot.regions[idx].angle = deg;
    slot.regions[idx].box = [
      Math.round((clamp(x0, minX, maxX) / mf.w) * 1000) / 1000,
      Math.round((clamp(y0, minY, maxY) / mf.h) * 1000) / 1000,
      Math.round((clamp(x1, minX, maxX) / mf.w) * 1000) / 1000,
      Math.round((clamp(y1, minY, maxY) / mf.h) * 1000) / 1000
    ];
    syncMicroCompat(slot);
  } else if (target.kind === 'eye') {
    const list = ensureEditableEyeList(act, curFrameIdx);
    if (target.index < 0 || target.index >= list.length) return;
    const rect = [Math.round(clamp(x0, minX, maxX)), Math.round(clamp(y0, minY, maxY)), Math.round(clamp(x1, minX, maxX)), Math.round(clamp(y1, minY, maxY))];
    if (Math.abs(deg) >= 0.1) rect.push(deg);
    list[target.index] = rect;
  }
}

const MICRO_MODE_CN = { sway: '左右摆', nod: '上下点头', rotate: '旋转', breath: '呼吸' };

function listVisibleBoxes(act, mf) {
  const out = [];
  if (!act || !mf) return out;
  const fixed = effectiveEyeFixedList(act, curFrameIdx);
  if (Array.isArray(fixed)) {
    fixed.forEach((b, idx) => {
      const target = { kind: 'eye', index: idx };
      const obb = getSelectedBoxOBB(act, mf, target);
      if (obb) out.push({ target, obb, color: '#f472b6', label: `眼 ${idx + 1}` });
    });
  }
  const mm = effectiveMicroMotionCfg(act, curFrameIdx);
  microRegionsOf(mm).forEach((reg, idx) => {
    const target = { kind: 'micro', index: idx };
    const obb = getSelectedBoxOBB(act, mf, target);
    const modeCn = MICRO_MODE_CN[reg.mode || 'sway'] || '左右摆';
    if (obb) out.push({ target, obb, color: '#fbbf24', label: `微动${idx + 1} ${modeCn}` });
  });
  // 把当前选中或当前模式的选区放后面优先绘制与命中
  out.sort((a, b) => {
    const sa = selectedBox && a.target.kind === selectedBox.kind && a.target.index === selectedBox.index ? 2
      : ((editMode === 'micro' && a.target.kind === 'micro') || (editMode === 'eyes' && a.target.kind === 'eye') ? 1 : 0);
    const sb = selectedBox && b.target.kind === selectedBox.kind && b.target.index === selectedBox.index ? 2
      : ((editMode === 'micro' && b.target.kind === 'micro') || (editMode === 'eyes' && b.target.kind === 'eye') ? 1 : 0);
    return sa - sb;
  });
  return out;
}

const BOX_HANDLES = [
  ['nw', -1, -1, 'nwse-resize'], ['n', 0, -1, 'ns-resize'], ['ne', 1, -1, 'nesw-resize'],
  ['e', 1, 0, 'ew-resize'], ['se', 1, 1, 'nwse-resize'], ['s', 0, 1, 'ns-resize'],
  ['sw', -1, 1, 'nesw-resize'], ['w', -1, 0, 'ew-resize']
];

function rotatedResizeCursor(hx, hy, deg) {
  const ang = ((Math.atan2(hy, hx) * 180 / Math.PI) + (deg || 0) + 360) % 180;
  const sector = Math.round(ang / 45) % 4;
  return ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'][sector];
}

function toBoxLocal(obb, px, py) {
  const rad = (obb.deg || 0) * Math.PI / 180;
  const c = Math.cos(rad), s = Math.sin(rad);
  const dx = px - obb.cx, dy = py - obb.cy;
  return [dx * c + dy * s, -dx * s + dy * c];
}

function hitTestBoxes(px, py, act, mf) {
  const items = listVisibleBoxes(act, mf);
  const hr = 7 / editorK();
  const rotDist = 22 / editorK();
  for (let i = items.length - 1; i >= 0; i--) {
    const { target, obb } = items[i];
    const [lx, ly] = toBoxLocal(obb, px, py);
    const hw = obb.w * 0.5, hh = obb.h * 0.5;
    const isSel = selectedBox && target.kind === selectedBox.kind && target.index === selectedBox.index;
    const allowHandles = true; // 直接选取：任意模式下选框手柄均可命中
    if (allowHandles) {
      if (Math.hypot(lx, ly - (-hh - rotDist)) <= hr * 1.45) {
        return { target, obb, op: 'rotate', cursor: 'grab' };
      }
      for (const [name, hx, hy] of BOX_HANDLES) {
        if (Math.abs(lx - hx * hw) <= hr && Math.abs(ly - hy * hh) <= hr) {
          return { target, obb, op: 'resize', handle: name, hx, hy, cursor: rotatedResizeCursor(hx, hy, obb.deg) };
        }
      }
    }
    if (Math.abs(lx) <= hw + 3 / editorK() && Math.abs(ly) <= hh + 3 / editorK()) {
      return { target, obb, op: 'move', cursor: 'move' };
    }
  }
  return null;
}

// 微动区域（黄）与眼睛范围（品红）旋转/缩放交互覆盖层
function drawMicroOverlays(ctx, mf) {
  const act = curSpec && curSpec.actionMap.get(curActId);
  if (!act || !mf) return;
  const drawOBB = (obb, color, label, showHandles) => {
    // 选区在图像坐标定义，逐点经编辑器变换映射，与变换后图像对齐
    const rad = (obb.deg || 0) * Math.PI / 180;
    const cosA = Math.cos(rad), sinA = Math.sin(rad);
    const localPt = (lx, ly) => imgToCanvasPt(
      obb.cx + lx * cosA - ly * sinA, obb.cy + lx * sinA + ly * cosA);
    const hw = obb.w * 0.5, hh = obb.h * 0.5;
    const corners = [[-hw,-hh],[hw,-hh],[hw,hh],[-hw,hh]].map(([lx,ly]) => localPt(lx,ly));
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = showHandles ? 2.2 : 1.7;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    corners.forEach(([px,py], i) => i ? ctx.lineTo(px,py) : ctx.moveTo(px,py));
    ctx.closePath();
    ctx.stroke();
    ctx.setLineDash([]);
    const angText = Math.abs(obb.deg || 0) >= 0.5 ? ` ${Math.round(obb.deg)}°` : '';
    ctx.fillStyle = color;
    ctx.font = '600 12px "Microsoft YaHei UI", sans-serif';
    const fullLbl = label + angText;
    const lx = clamp(corners[0][0] + 2, 4, Math.max(4, ctx.canvas.width - ctx.measureText(fullLbl).width - 6));
    const ly = clamp(corners[0][1] - 6, 14, Math.max(14, ctx.canvas.height - 4));
    ctx.fillText(fullLbl, lx, ly);
    if (showHandles) {
      const topMid = localPt(0, -hh);
      const rotPt = localPt(0, -hh - 22 / editorK());
      ctx.beginPath();
      ctx.moveTo(topMid[0], topMid[1]);
      ctx.lineTo(rotPt[0], rotPt[1]);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(rotPt[0], rotPt[1], 5.5, 0, Math.PI * 2);
      ctx.fillStyle = '#0f172a';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.stroke();
      for (const [, hx, hy] of BOX_HANDLES) {
        const [px, py] = localPt(hx * hw, hy * hh);
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.6;
        ctx.fillRect(px - 4, py - 4, 8, 8);
        ctx.strokeRect(px - 4, py - 4, 8, 8);
      }
    }
    ctx.restore();
  };

  for (const item of listVisibleBoxes(act, mf)) {
    const isSel = selectedBox && item.target.kind === selectedBox.kind && item.target.index === selectedBox.index;
    const activeMode = (editMode === 'micro' && item.target.kind === 'micro') || (editMode === 'eyes' && item.target.kind === 'eye');
    drawOBB(item.obb, item.color, item.label, true); // 直接选取：始终显示手柄
  }
  if (boxInteract && boxInteract.op === 'create') {
    const x0 = Math.min(boxInteract.x0, boxInteract.x1);
    const y0 = Math.min(boxInteract.y0, boxInteract.y1);
    const x1 = Math.max(boxInteract.x0, boxInteract.x1);
    const y1 = Math.max(boxInteract.y0, boxInteract.y1);
    drawOBB({ cx: (x0 + x1) * 0.5, cy: (y0 + y1) * 0.5, w: x1 - x0, h: y1 - y0, deg: 0 }, '#ffffff', '拖动中', false);
  }
}

function syncBoxAngleUI() {
  const act = curSpec && curSpec.actionMap.get(curActId);
  let deg = 0;
  let hasTarget = false;
  if (act) {
    const fixed = effectiveEyeFixedList(act, curFrameIdx);
    const mm = effectiveMicroMotionCfg(act, curFrameIdx);
    if (selectedBox && selectedBox.kind === 'eye') {
      const b = Array.isArray(fixed) ? fixed[selectedBox.index] : null;
      if (b) { deg = b.length >= 5 ? (Number(b[4]) || 0) : 0; hasTarget = true; }
    } else if (selectedBox && selectedBox.kind === 'micro') {
      const reg = microRegionsOf(mm)[selectedBox.index || 0];
      if (reg) { deg = Number(reg.angle) || 0; hasTarget = true; }
    } else if (editMode === 'eyes' && Array.isArray(fixed) && fixed.length) {
      const b = fixed[fixed.length - 1];
      deg = b.length >= 5 ? (Number(b[4]) || 0) : 0;
      hasTarget = true;
    } else if (microRegionsOf(mm).length) {
      deg = Number(microRegionsOf(mm)[0].angle) || 0;
      hasTarget = true;
    }
  }
  if ($('inBoxAngle')) {
    $('inBoxAngle').value = String(Math.round(deg));
    $('inBoxAngle').disabled = !hasTarget;
  }
  if ($('btnBoxAngle0')) $('btnBoxAngle0').disabled = !hasTarget;
  if ($('btnDelSelBox')) $('btnDelSelBox').style.display = (selectedBox && hasTarget) ? 'inline-block' : 'none';
}

// 把当前动作的微动 / 眨眼参数同步到工具栏控件
function syncMicroInputs() {
  const act = curSpec && curSpec.actionMap.get(curActId);
  if (!act) return;
  const mm = effectiveMicroMotionCfg(act, curFrameIdx) || {};
  const regs = microRegionsOf(mm);
  const selReg = (selectedBox && selectedBox.kind === 'micro' && regs[selectedBox.index || 0]) || regs[0] || mm;
  $('chkMicroOn').checked = mm.enabled !== false && regs.length > 0 ? selReg.enabled !== false : !!mm.enabled;
  $('microMode').value = selReg.mode || 'sway';
  $('microAmp').value = Number.isFinite(selReg.amp) ? selReg.amp : 6;
  $('microPeriod').value = Number.isFinite(selReg.period) ? selReg.period : 3;
  const b = effectiveBlinkCfg(act);
  const fixed = effectiveEyeFixedList(act, curFrameIdx);
  $('chkBlinkOn').checked = (b.mode === 'auto' && Array.isArray(fixed) && fixed.length >= 2) || b.mode === 'frame';
  if ($('chkBlinkPreview')) $('chkBlinkPreview').checked = blinkPreviewOn;
  if ($('blinkSrcLabel')) $('blinkSrcLabel').textContent = b.mode === 'frame' && b.closedFile
    ? `自定义：${String(b.closedFile).split('/').pop()}` : '默认眨眼素材';
  const gap = Array.isArray(b.gap) ? b.gap : [2, 6];
  const dur = Array.isArray(b.dur) ? b.dur : [0.12, 0.30];
  $('blinkGapMin').value = gap[0];
  $('blinkGapMax').value = gap[1];
  $('blinkDurMin').value = dur[0];
  $('blinkDurMax').value = dur[1];
  syncBoxAngleUI();
}

function applyMicroInputs() {
  const act = curSpec && curSpec.actionMap.get(curActId);
  if (!act) return;
  act.userEdited = true;
  const slot = ensureEditableMicroCfg(act, curFrameIdx);
  if (!slot.regions.length) slot.regions = microRegionsOf(slot);
  const rIdx = (selectedBox && selectedBox.kind === 'micro') ? clamp(selectedBox.index || 0, 0, Math.max(0, slot.regions.length - 1)) : 0;
  const reg = slot.regions[rIdx] || (slot.regions[rIdx] = { box: slot.box || [0.3,0.55,0.7,0.98], angle: 0 });
  reg.enabled = $('chkMicroOn').checked;
  reg.mode = $('microMode').value;
  reg.amp = Math.max(0.5, Number($('microAmp').value) || 6);
  reg.period = Math.max(0.4, Number($('microPeriod').value) || 3);
  slot.enabled = slot.regions.some(r => r.enabled !== false);
  syncMicroCompat(slot);
  const fixed = effectiveEyeFixedList(act, curFrameIdx);
  const ov = variantOverride(act, true);
  const prevBlink = ov.blink && typeof ov.blink === 'object' ? ov.blink : {};
  if ($('chkBlinkOn').checked && (prevBlink.mode === 'frame' || effectiveBlinkCfg(act).mode === 'frame')) {
    const curB = effectiveBlinkCfg(act);
    ov.blink = { ...prevBlink, mode: 'frame', closedFile: prevBlink.closedFile || curB.closedFile,
      userEdited: true, preview: blinkPreviewOn,
      gap: [Math.max(0.3, Number($('blinkGapMin').value) || 2), Math.max(0.4, Number($('blinkGapMax').value) || 6)],
      dur: [Math.max(0.05, Number($('blinkDurMin').value) || 0.12), Math.max(0.06, Number($('blinkDurMax').value) || 0.30)] };
  } else if ($('chkBlinkOn').checked && fixed && fixed.length >= 2) {
    ensureEditableEyeList(act, curFrameIdx);
    ov.blink = {
      ...ov.blink,
      mode: 'auto', source: prevBlink.source || 'default', preview: blinkPreviewOn,
      userEdited: true,
      gap: [Math.max(0.3, Number($('blinkGapMin').value) || 2),
        Math.max(0.4, Number($('blinkGapMax').value) || 6)],
      dur: [Math.max(0.05, Number($('blinkDurMin').value) || 0.12),
        Math.max(0.06, Number($('blinkDurMax').value) || 0.30)]
    };
  } else {
    ov.blink = { ...prevBlink, mode: 'off', userEdited: true, gap: null, dur: null };
  }
  previewBlinkCache = { key: '', canvas: null };
  syncBoxAngleUI();
  updateExportBox();
  drawEditor();
  drawPreviews();
  markDirtyAndScheduleAutoSave({ historyKey: 'micro_inputs' });
}

function pickAnimFrame(media, act, tSec) {
  if (!media.length) return null;
  if (media.length === 1 || !animOn) {
    const idx = Math.min(curFrameIdx, media.length - 1);
    return { item: media[idx], idx };
  }
  const durs = media.map(m => Math.max(0.03, m.dur || act.frameDur || 0.24));
  const total = durs.reduce((a, b) => a + b, 0);
  let t = tSec % total;
  for (let i = 0; i < media.length; i++) {
    if (t < durs[i] || i === media.length - 1) return { item: media[i], idx: i };
    t -= durs[i];
  }
  return { item: media[0], idx: 0 };
}

function frameBounds(cv, mf, f) {
  const ax = Number.isFinite(f.ax) ? f.ax : mf.w * 0.5;
  const ay = Number.isFinite(f.ay) ? f.ay : mf.h * 0.85;
  const fs = Number.isFinite(f.s) ? f.s : 1;
  const rad = (Number(f.rot) || 0) * Math.PI / 180;
  const cosA = Math.cos(rad), sinA = Math.sin(rad);
  const pts = [[0,0],[mf.w,0],[0,mf.h],[mf.w,mf.h]].map(([x,y]) => {
    const px = (x - ax) * (f.flipX ? -1 : 1), py = (y - ay) * (f.flipY ? -1 : 1);
    return [cv.anchorX + (px * cosA - py * sinA) * fs, cv.anchorY + (px * sinA + py * cosA) * fs];
  });
  return { x0: Math.min(...pts.map(p=>p[0])), y0: Math.min(...pts.map(p=>p[1])),
           x1: Math.max(...pts.map(p=>p[0])), y1: Math.max(...pts.map(p=>p[1])), ax, ay, fs };
}
function drawFrameTransformed(ctx, src, mf, f, cv, scale, ox, oy) {
  const ax = Number.isFinite(f.ax) ? f.ax : mf.w * 0.5;
  const ay = Number.isFinite(f.ay) ? f.ay : mf.h * 0.85;
  const fs = Number.isFinite(f.s) ? f.s : 1;
  ctx.save();
  ctx.translate(ox + cv.anchorX * scale, oy + cv.anchorY * scale);
  if (Number(f.rot)) ctx.rotate(Number(f.rot) * Math.PI / 180);
  ctx.scale((f.flipX ? -1 : 1) * fs * scale, (f.flipY ? -1 : 1) * fs * scale);
  ctx.drawImage(src, -ax, -ay, mf.w, mf.h);
  ctx.restore();
}
function _pinEnv(t, edge = 0.22) {
  if (t <= 0 || t >= 1) return 0;
  if (t < edge) return 0.5 * (1 - Math.cos((t / edge) * Math.PI));
  if (t > 1 - edge) return 0.5 * (1 - Math.cos(((1 - t) / edge) * Math.PI));
  return 1;
}

function applyMicroRegionPreview(tmp, reg, fs, scale, tSec) {
  const tc = tmp.getContext('2d');
  const bx0 = reg.box[0] * tmp.width, by0 = reg.box[1] * tmp.height;
  const bx1 = reg.box[2] * tmp.width, by1 = reg.box[3] * tmp.height;
  const bw = Math.max(4, Math.round(bx1 - bx0)), bh = Math.max(4, Math.round(by1 - by0));
  const bcx = (bx0 + bx1) * 0.5, bcy = (by0 + by1) * 0.5;
  const ang = (Number(reg.angle) || 0) * Math.PI / 180;
  const cosA = Math.cos(ang), sinA = Math.sin(ang);
  const rawAmp = Number(reg.amp) > 0 ? Number(reg.amp) : 6;
  const amp = Math.max(0.5, rawAmp * fs * scale);
  const period = Math.max(0.4, Number(reg.period) > 0 ? Number(reg.period) : 3);
  const sVal = Math.sin((tSec / period) * Math.PI * 2);
  const mode = reg.mode || 'sway';
  if (Math.abs(sVal) < 1e-4) return;
  const halfW = bw * 0.5, halfH = bh * 0.5;
  const extX = Math.abs(halfW * cosA) + Math.abs(halfH * sinA);
  const extY = Math.abs(halfW * sinA) + Math.abs(halfH * cosA);
  const ax0 = clamp(Math.floor(bcx - extX), 0, tmp.width - 2);
  const ay0 = clamp(Math.floor(bcy - extY), 0, tmp.height - 2);
  const ax1 = clamp(Math.ceil(bcx + extX), ax0 + 2, tmp.width);
  const ay1 = clamp(Math.ceil(bcy + extY), ay0 + 2, tmp.height);
  const aw = ax1 - ax0, ah = ay1 - ay0;
  if (aw < 4 || ah < 4) return;
  const srcImg = tc.getImageData(ax0, ay0, aw, ah);
  const src = srcImg.data;
  const out = new Uint8ClampedArray(src);
  const nodTop = (reg.box[1] + reg.box[3]) > 1.0;
  const dxM = mode === 'sway' ? amp * sVal : 0;
  const dyM = mode === 'nod' ? amp * sVal : 0;
  const rotM = mode === 'rotate' ? (rawAmp * sVal * Math.PI / 180) : 0;
  const breathM = mode === 'breath' ? (0.03 * sVal * Math.min(4, rawAmp / 4)) : 0;
  for (let y = 0; y < ah; y++) {
    const py = ay0 + y + 0.5 - bcy;
    for (let x = 0; x < aw; x++) {
      const px = ax0 + x + 0.5 - bcx;
      const lx = px * cosA + py * sinA;
      const ly = -px * sinA + py * cosA;
      const u = (lx + halfW) / bw;
      const v = (ly + halfH) / bh;
      if (u <= 0 || u >= 1 || v <= 0 || v >= 1) continue;
      // 四边严格归零的平滑窗：选区边界像素与外部 1:1 相接，无裁切缝隙
      const win = _pinEnv(u, 0.22) * _pinEnv(v, 0.22);
      if (win <= 0) continue;
      let slx = lx, sly = ly;
      if (mode === 'rotate') {
        const theta = -rotM * win;
        const cr = Math.cos(theta), sr = Math.sin(theta);
        slx = lx * cr - ly * sr;
        sly = lx * sr + ly * cr;
      } else if (mode === 'breath') {
        const sc = Math.max(0.25, 1 + breathM * win);
        slx = lx / sc;
      } else {
        const dir = (mode === 'sway' || nodTop) ? (0.25 + 0.75 * v) : (0.25 + 0.75 * (1 - v));
        const k = dir * win;
        slx = lx - dxM * k;
        sly = ly - dyM * k;
      }
      const spx = slx * cosA - sly * sinA + bcx - ax0 - 0.5;
      const spy = slx * sinA + sly * cosA + bcy - ay0 - 0.5;
      const fx = clamp(spx, 0, aw - 1), fy = clamp(spy, 0, ah - 1);
      const xa = Math.floor(fx), ya = Math.floor(fy);
      const xb = Math.min(aw - 1, xa + 1), yb = Math.min(ah - 1, ya + 1);
      const tx = fx - xa, ty = fy - ya;
      const i00 = (ya * aw + xa) * 4, i10 = (ya * aw + xb) * 4;
      const i01 = (yb * aw + xa) * 4, i11 = (yb * aw + xb) * 4;
      const w00 = (1 - tx) * (1 - ty) * (src[i00 + 3] / 255);
      const w10 = tx * (1 - ty) * (src[i10 + 3] / 255);
      const w01 = (1 - tx) * ty * (src[i01 + 3] / 255);
      const w11 = tx * ty * (src[i11 + 3] / 255);
      const aSum = w00 + w10 + w01 + w11;
      const di = (y * aw + x) * 4;
      if (aSum <= 1e-4) {
        out[di] = out[di + 1] = out[di + 2] = out[di + 3] = 0;
      } else {
        out[di] = Math.round((src[i00] * w00 + src[i10] * w10 + src[i01] * w01 + src[i11] * w11) / aSum);
        out[di + 1] = Math.round((src[i00 + 1] * w00 + src[i10 + 1] * w10 + src[i01 + 1] * w01 + src[i11 + 1] * w11) / aSum);
        out[di + 2] = Math.round((src[i00 + 2] * w00 + src[i10 + 2] * w10 + src[i01 + 2] * w01 + src[i11 + 2] * w11) / aSum);
        out[di + 3] = Math.round(clamp(aSum, 0, 1) * 255);
      }
    }
  }
  tc.putImageData(new ImageData(out, aw, ah), ax0, ay0);
}

async function drawSeatPreview() {
  const seq = ++seatRenderSeq;
  const c = $('seatCanvas');
  const ctx = c.getContext('2d');
  const cv = curSpec.canvas;
  const act = curSpec.actionMap.get(curActId);
  const defId = curSpec.bindings.default || curSpec.defaultAction;
  let ghost = null;
  if (ghostOn && defId && curActId !== defId && curSpec.actionMap.has(defId)) {
    const gAct = curSpec.actionMap.get(defId);
    const gm = await getActionMedia(curSpec, curVariant, gAct);
    if (seq !== seatRenderSeq) return;
    if (gm[0]) ghost = { act: gAct, mf: gm[0], f: effectiveFrameParams(gAct, 0) };
  }
  let cur = null;
  let curMedia = [];
  if (act) {
    const media = await getActionMedia(curSpec, curVariant, act);
    if (seq !== seatRenderSeq) return;
    curMedia = media;
    const tSec = performance.now() / 1000;
    const picked = pickAnimFrame(media, act, tSec);
    if (picked && picked.item) cur = { mf: picked.item, idx: picked.idx, f: effectiveFrameParams(act, picked.idx), tSec };
  }
  // 固定几何：按「动作+变体+叠影+画布」缓存视口，取全部帧包围盒并集，
  // 锚点横向居中、落坐线距底固定；动画逐帧不再重算视口，锚点不游走。
  const pBody0 = c.parentElement;
  const availW0 = pBody0 ? Math.max(220, pBody0.clientWidth - 26) : 380;
  const availH0 = pBody0 ? Math.max(180, pBody0.clientHeight - 26) : 500;
  const geomKey = [curSpec.id, curVariant, curActId, ghost ? ghost.act.id : '',
    cv.width, cv.height, cv.anchorX, cv.anchorY,
    previewFit ? `fit${availW0}x${availH0}` : `zoom${previewZoom}`].join('|');
  let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
  const frameItems = [];
  if (ghost) frameItems.push(ghost);
  if (act) curMedia.forEach((mf, i) => frameItems.push({ mf, f: effectiveFrameParams(act, i) }));
  if (!frameItems.length && cur) frameItems.push(cur);
  for (const it of frameItems) {
    const b = frameBounds(cv, it.mf, it.f);
    bx0 = Math.min(bx0, b.x0); by0 = Math.min(by0, b.y0);
    bx1 = Math.max(bx1, b.x1); by1 = Math.max(by1, b.y1);
  }
  if (!Number.isFinite(bx0)) { bx0 = 0; by0 = 0; bx1 = cv.width; by1 = cv.anchorY; }
  const shelfMargin = 46;
  const halfW = Math.max(140, cv.anchorX - bx0, bx1 - cv.anchorX);
  bx0 = cv.anchorX - halfW;
  bx1 = cv.anchorX + halfW;
  by0 = Math.min(by0, cv.anchorY - 140);
  by1 = Math.max(by1, cv.anchorY + shelfMargin);
  const cachedGeom = previewGeomCache.get(geomKey);
  if (cachedGeom) {
    // 已缓存几何只许对称扩张（编辑放大时），不随逐帧包围盒收缩/平移
    const needHalf = Math.max(cachedGeom.halfW, halfW);
    bx0 = cv.anchorX - needHalf;
    bx1 = cv.anchorX + needHalf;
    by0 = Math.min(cachedGeom.by0, by0);
    by1 = Math.max(cachedGeom.by1, by1);
    previewGeomCache.set(geomKey, { halfW: needHalf, by0, by1 });
  } else {
    previewGeomCache.set(geomKey, { halfW, by0, by1 });
  }
  const bw = Math.max(1, bx1 - bx0), bh = Math.max(1, by1 - by0);
  const pBody = c.parentElement;
  const availW = pBody ? Math.max(220, pBody.clientWidth - 26) : 380;
  const availH = pBody ? Math.max(180, pBody.clientHeight - 26) : 500;
  const scale = previewFit
    ? Math.min(availW / bw, availH / bh)
    : (380 / cv.width) * previewZoom;
  const pad = 12;
  const rawPW = Math.max(220, Math.ceil(bw * scale + pad * 2));
  const rawPH = Math.max(140, Math.ceil(bh * scale + pad * 2));
  const bitCap = Math.min(1, MAX_EDITOR_CANVAS_DIM / Math.max(rawPW, rawPH));
  c.width = Math.max(1, Math.ceil(rawPW * bitCap));
  c.height = Math.max(1, Math.ceil(rawPH * bitCap));
  lastPreviewScale = scale;
  const ox = pad - bx0 * scale, oy = pad - by0 * scale;
  lastPreviewGeom = { scale, ox, oy, rawPW, rawPH };
  c.style.maxWidth = previewFit ? '100%' : 'none';
  c.style.width = previewFit ? '' : `${rawPW}px`;
  c.style.height = previewFit ? '' : `${rawPH}px`;
  c.style.imageRendering = (!previewFit && previewZoom >= 2) ? 'pixelated' : 'auto';
  if (bitCap < 1) ctx.setTransform(bitCap, 0, 0, bitCap, 0, 0);
  else ctx.setTransform(1, 0, 0, 1, 0, 0);
  const ax = ox + cv.anchorX * scale, ay = oy + cv.anchorY * scale;
  ctx.clearRect(0, 0, rawPW, rawPH);
  const barH = Math.max(24, Math.min(34, rawPH - ay));
  if (barH > 4) {
    ctx.fillStyle = '#303643'; ctx.fillRect(10, ay, rawPW - 20, Math.min(28, barH));
    ctx.fillStyle = '#94a3b8'; ctx.font = '11px sans-serif';
    ctx.fillText('模拟窗口上边缘（落坐基准线）', 18, ay + 18);
  }
  if (ghost) {
    ctx.save(); ctx.globalAlpha=0.26;
    drawFrameTransformed(ctx,ghost.mf.source,ghost.mf,ghost.f,cv,scale,ox,oy);
    ctx.restore();
  }
  if (act && cur) {
    const { mf, f, tSec } = cur;
    let drawSrc=mf.source;
    const bl=effectiveBlinkCfg(act);
    const effEyes=effectiveEyeFixedList(act,cur.idx);
    // 眨眼预览默认开启，用户可取消勾选「预览眨眼」关闭
    if (blinkPreviewOn && animOn && (tSec % 2.6) >= 2.2) {
      if (bl.mode==='frame' && bl.closedFile) {
        const bKey=`closed|${curSpec.id}|${curVariant}|${bl.closedFile}`;
        if (previewBlinkCache.key!==bKey) {
          const urls=resolveAssetUrls(curSpec,curVariant,bl.closedFile,{assetRoot:assetRootFor(curSpec),baseUrl:curSpec.baseUrl});
          const cm=await loadMediaFrames(urls,bl.closedFile,{staticOnly:true}).catch(()=>null);
          if (seq!==seatRenderSeq) return;
          previewBlinkCache={key:bKey,canvas:cm&&cm.frames&&cm.frames[0]?cm.frames[0].source:null};
        }
        if (previewBlinkCache.canvas) drawSrc=previewBlinkCache.canvas;
      } else if (bl.mode==='auto' && Array.isArray(effEyes) && effEyes.length>=1) {
        const bKey=`${curSpec.id}|${curVariant}|${curActId}|${cur.idx}|${JSON.stringify(effEyes)}`;
        if (previewBlinkCache.key!==bKey) {
          const copy=sourceToCanvas(mf.source);
          const refined=['glance','doze','phone','blank','surprise','huglegs','sniff','sitgrieve','scratch','footup','liechin','liehead','lieknee'].includes(curActId) && (!act.frames||act.frames.length<=1);
          previewBlinkCache={key:bKey,canvas:synthClosed(copy,effEyes,true,refined)||null};
        }
        if (previewBlinkCache.canvas) drawSrc=previewBlinkCache.canvas;
      }
    }
    const fs=Number.isFinite(f.s)?f.s:1;
    const regs=animOn?microRegionsOf(effectiveMicroMotionCfg(act,cur.idx)).filter(r=>r.enabled!==false):[];
    if (regs.length) {
      const rawTW=Math.max(1,Math.round(mf.w*fs*scale));
      const rawTH=Math.max(1,Math.round(mf.h*fs*scale));
      // 高倍预览（最高 16x）时限制微动软光栅像素预算，避免每帧 JS 双重循环卡顿
      const microCap=Math.min(1,768/Math.max(rawTW,rawTH));
      const tmp=document.createElement('canvas');
      tmp.width=Math.max(1,Math.round(rawTW*microCap));
      tmp.height=Math.max(1,Math.round(rawTH*microCap));
      tmp.getContext('2d').drawImage(drawSrc,0,0,tmp.width,tmp.height);
      for (const reg of regs) applyMicroRegionPreview(tmp,reg,fs,scale*microCap,tSec);
      const fax=Number.isFinite(f.ax)?f.ax:mf.w*0.5;
      const fay=Number.isFinite(f.ay)?f.ay:mf.h*0.85;
      ctx.save();
      ctx.translate(ax,ay);
      if (Number(f.rot)) ctx.rotate(Number(f.rot)*Math.PI/180);
      ctx.scale(f.flipX?-1:1,f.flipY?-1:1);
      ctx.drawImage(tmp,-fax*fs*scale,-fay*fs*scale,mf.w*fs*scale,mf.h*fs*scale);
      ctx.restore();
    } else {
      drawFrameTransformed(ctx,drawSrc,mf,f,cv,scale,ox,oy);
    }
  }
  ctx.strokeStyle='#00f0ff'; ctx.lineWidth=1.5;
  ctx.beginPath();
  ctx.moveTo(0,ay); ctx.lineTo(rawPW,ay);
  ctx.moveTo(ax,ay-14); ctx.lineTo(ax,ay+14);
  ctx.stroke();
  if (pendingPrevZoomAnchor && pBody && lastPreviewGeom) {
    const anchor = pendingPrevZoomAnchor;
    pendingPrevZoomAnchor = null;
    const g1 = lastPreviewGeom;
    const r1 = c.getBoundingClientRect();
    if (r1.width > 0 && r1.height > 0) {
      const dispK1 = r1.width / Math.max(1, g1.rawPW);
      const px1 = r1.left + (g1.ox + anchor.wx * g1.scale) * dispK1;
      const py1 = r1.top + (g1.oy + anchor.wy * g1.scale) * dispK1;
      const maxL = Math.max(0, pBody.scrollWidth - pBody.clientWidth);
      const maxT = Math.max(0, pBody.scrollHeight - pBody.clientHeight);
      pBody.scrollLeft = clamp(pBody.scrollLeft + (px1 - anchor.clientX), 0, maxL);
      pBody.scrollTop = clamp(pBody.scrollTop + (py1 - anchor.clientY), 0, maxT);
    }
  }
}

async function drawGridPreview() {
  const seq = ++gridRenderSeq;
  const c = $('gridCanvas');
  const ctx = c.getContext('2d');
  const list = curSpec.actions;
  const cols = 4;
  const rows = Math.max(1, Math.ceil(list.length / cols));
  const cellW = 165, cellH = 190;
  c.width = cols * cellW;
  c.height = rows * cellH;
  ctx.clearRect(0, 0, c.width, c.height);

  const cv = curSpec.canvas;
  const s = Math.min((cellW - 14) / cv.width, (cellH - 30) / cv.height);
  for (let i = 0; i < list.length; i++) {
    const act = list[i];
    const col = i % cols, row = Math.floor(i / cols);
    const ox = col * cellW, oy = row * cellH;
    const baseY = oy + 12 + cv.anchorY * s;

    ctx.fillStyle = act.id === curActId ? 'rgba(56,189,248,0.12)' : '#222630';
    ctx.fillRect(ox + 3, oy + 3, cellW - 6, cellH - 6);
    ctx.strokeStyle = act.id === curActId ? '#38bdf8' : '#2f3442';
    ctx.strokeRect(ox + 3, oy + 3, cellW - 6, cellH - 6);

    ctx.strokeStyle = 'rgba(0,240,255,0.45)';
    ctx.beginPath();
    ctx.moveTo(ox + 6, baseY); ctx.lineTo(ox + cellW - 6, baseY);
    ctx.stroke();

    const media = await getActionMedia(curSpec, curVariant, act);
    if (seq !== gridRenderSeq) return;
    if (media[0]) {
      const f = effectiveFrameParams(act, 0);
      const b = frameBounds(cv, media[0], f);
      const fitS = Math.min(s, (cellW - 14) / Math.max(1, b.x1 - b.x0), (cellH - 30) / Math.max(1, b.y1 - b.y0));
      ctx.save();
      ctx.beginPath(); ctx.rect(ox + 3, oy + 3, cellW - 6, cellH - 6); ctx.clip();
      drawFrameTransformed(ctx, media[0].source, media[0], f, cv, fitS,
        ox + cellW / 2 - cv.anchorX * fitS, baseY - cv.anchorY * fitS);
      ctx.restore();
    }
    ctx.fillStyle = '#cbd5e1';
    ctx.font = '11px sans-serif';
    ctx.fillText(act.label, ox + 8, oy + cellH - 10);
  }
}

function drawPreviews() {
  if (previewTab === 'seat') drawSeatPreview();
  else drawGridPreview();
}

// 高频输入时把编辑器+预览重绘合并到下一帧,同一帧内多次输入只画一次
function scheduleDraw({ editor = true, previews = true } = {}) {
  drawWantEditor = drawWantEditor || editor;
  drawWantPreviews = drawWantPreviews || previews;
  if (drawRafId) return;
  drawRafId = requestAnimationFrame(() => {
    drawRafId = 0;
    const wantEditor = drawWantEditor;
    const wantPreviews = drawWantPreviews;
    drawWantEditor = false;
    drawWantPreviews = false;
    if (wantEditor) drawEditor();
    if (wantPreviews) drawPreviews();
  });
}

function clearEditingCaches() {
  for (const item of editedAssets.values()) {
    if (item && item.thumbUrl) URL.revokeObjectURL(item.thumbUrl);
  }
  editedAssets.clear();
  rawSourceBackup.clear();
  pendingRawBlobs.clear();
  pendingDeleteAssets.clear();
  frameMatteMap.clear();
  hoverSample = { key: '', canvas: null, data: null, w: 0, h: 0 };
  mattePreviewCache = { key: '', canvas: null };
  compareOriginal = false;
  curStroke = null;
}

function loadCharacterSpec(spec, labelInSession = null, sessionKey = null, preserveState = null) {
  pendingPrevZoomAnchor = null;
  lastPreviewGeom = null;
  clearTimeout(autoSaveTimer);
  clearTimeout(pendingDirtyTimer);
  pendingDirtyTimer = 0;
  pendingHistoryKey = '';
  clearEditingCaches();
  userTouchedSinceLoad = false;
  curSpec = normalizeManifest(JSON.parse(JSON.stringify(spec.raw || spec)), {
    id: spec.id,
    rev: spec.rev || 0,
    installed: !!spec.installed,
    isBuiltin: !!spec.builtin,
    hasOverride: !!spec.hasOverride,
    baseUrl: spec.baseUrl || '',
    blobMap: spec.blobMap || null,
    rawFileMap: spec.rawFileMap || null
  });
  mergeManifestExtras(curSpec, spec.raw || spec);
  inferredRefMap.clear();
  previewGeomCache.clear();
  selectedBox = null;
  boxInteract = null;
  previewBlinkCache = { key: '', canvas: null };
  initialSpecJson = JSON.stringify(buildExportManifest());
  lastSavedManifestJson = initialSpecJson;
  curSessionKey = sessionKey || curSpec.id;
  if (labelInSession) {
    sessionChars.set(curSessionKey, { spec: curSpec, label: labelInSession });
  }
  curVariant = (preserveState && preserveState.variant && curSpec.variants.some(v => v.id === preserveState.variant))
    ? preserveState.variant
    : ((curSpec.variants[0] && curSpec.variants[0].id) || 'default');
  curActId = (preserveState && preserveState.actId && curSpec.actionMap.has(preserveState.actId))
    ? preserveState.actId
    : (curSpec.defaultAction || (curSpec.actions[0] && curSpec.actions[0].id) || '');

  renderSourceSelectors();
  syncCanvasInputs();
  renderActionList();
  selectAction(curActId, !preserveState).then(async () => {
    if (preserveState && preserveState.frameIdx > 0) {
      const act = curSpec.actionMap.get(curActId);
      if (act && preserveState.frameIdx < act.frames.length) {
        curFrameIdx = preserveState.frameIdx;
        $('frameSelect').value = String(curFrameIdx);
        await syncInputs();
        await drawEditor();
        drawPreviews();
      }
    }
    if (!userTouchedSinceLoad) {
      lastSavedManifestJson = JSON.stringify(buildExportManifest());
      updateSaveUI();
    }
    resetHistory();
  });
}

async function appendPickedImageFiles(fileList) {
  blinkPreviewOn = true; // 新图/换图预览眨眼默认开启
  const files = Array.from(fileList || []).filter(f => IMAGE_EXT_RE.test(f.name));
  if (!files.length) return setToast('未识别到 PNG / GIF / WebP / JPG 图片', true);
  if (curSpec.builtin && !bridge.isDesktop()) {
    const spec = await buildSpecFromVirtualFiles(files.map(f => ({ path: f.name, file: f })), 'custom_pet');
    loadCharacterSpec(spec, `${spec.name}（本地图片）`, spec.id);
    const tip = spec._notice ? `已创建新角色「${spec.name}」· ${spec._notice}` : `已创建新角色「${spec.name}」并载入 ${files.length} 张素材`;
    setToast(tip);
    return;
  }

  if (!(curSpec.blobMap instanceof Map)) curSpec.blobMap = new Map();
  const baseRaw = files[0].name.replace(/\.[^.]+$/, '').replace(/[_\-\s]*\d+$/, '') || 'new_action';
  let aid = sanitizeId(baseRaw, 'act');
  let n = 2;
  while (curSpec.actionMap.has(aid)) { aid = `${sanitizeId(baseRaw, 'act')}_${n++}`; }

  const frames = [];
  for (const f of files) {
    let decoded = null;
    try { decoded = await decodeBlobMedia(f, f.name); } catch (_) { decoded = null; }
    if (!decoded || !decoded.frames.length) continue;
    const stem = f.name.replace(/\.[^.]+$/, '') || 'pose';
    for (let fi = 0; fi < decoded.frames.length; fi++) {
      const mf = decoded.frames[fi];
      const norm = normalizeImageCanvas(sourceToCanvas(mf.source));
      const pngBytes = await canvasToPngBytes(norm.canvas);
      const suffix = decoded.frames.length > 1 ? `_f${fi + 1}` : '';
      let rel = `actions/${stem}${suffix}.png`;
      let kIdx = 2;
      while (curSpec.blobMap.has(rel) || curSpec.blobMap.has(rel.toLowerCase()) || pendingRawBlobs.has(rel)
        || frames.some(fr => fr.file === rel)) {
        rel = `actions/${stem}${suffix}_${kIdx++}.png`;
      }
      const url = blobUrlFromBytes(pngBytes);
      const diskRel = resolveDiskRelPath(curSpec, curVariant, rel);
      curSpec.blobMap.set(rel, url);
      curSpec.blobMap.set(rel.toLowerCase(), url);
      if (diskRel !== rel) {
        curSpec.blobMap.set(diskRel, url);
        curSpec.blobMap.set(diskRel.toLowerCase(), url);
      }
      if (curSpec.rawFileMap instanceof Map) curSpec.rawFileMap.set(curSpec.builtin ? rel : diskRel, pngBytes);
      if (curSpec.installed || curSpec.builtin) {
        // 原装多皮肤共用同一份动作清单:新动作素材存覆盖根目录,
        // 各皮肤解析时都能命中;存当前皮肤目录则切到其他皮肤图片丢失
        pendingRawBlobs.set(curSpec.builtin ? rel : diskRel, pngBytes);
      }
      editedAssets.set(assetKey(curVariant, rel), {
        relFile: rel, diskRelPath: curSpec.builtin ? rel : diskRel, origRel: rel,
        canvas: norm.canvas, thumbUrl: url, pngBytes, savedToDisk: false, savedDraft: false
      });
      const fit = computeAutoFit(norm.canvas, curSpec.canvas);
      frames.push({
        file: rel, ax: fit.ax, ay: fit.ay, s: fit.s, dur: mf.dur || null,
        coordSpace: [NORMALIZED_EDGE, NORMALIZED_EDGE],
        refSize: [NORMALIZED_EDGE, NORMALIZED_EDGE],
        noLegacyRef: true
      });
    }
  }
  if (!frames.length) return setToast('所选图片解码失败，未追加动作', true);
  const act = {
    id: aid, label: baseRaw, category: 'idle', playback: 'loop',
    frameDur: 0.24, dwell: [8, 18], frames, grabPoint: null,
    blink: { mode: 'auto', source: 'default', preview: false }, projectile: null, effects: {}, userEdited: true
  };
  curSpec.actions.push(act);
  curSpec.actionMap.set(aid, act);
  syncActionOrderState();
  renderSourceSelectors();
  renderActionList();
  await selectAction(aid, true);
  markDirtyAndScheduleAutoSave();
  setToast(`已追加动作「${act.label}」（${frames.length} 帧）`);
}

// ---------------- 抠图交互、多帧 GIF 展开与批量应用 ----------------
function ensurePngExt(relPath) {
  return String(relPath).replace(/\.(jpe?g|gif|webp)$/i, '.png');
}

function blobUrlFromBytes(bytes) {
  return URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
}

async function ensureExpandedGifFrames(act, variantId, rawList) {
  if (act.frames.length !== 1 || rawList.length <= 1) return rawList;
  const baseFrame = act.frames[0];
  const baseEff = effectiveFrameParams(act, 0, variantId);
  const refEyes = effectiveEyeFixedList(act, 0, variantId);
  const refMicro = effectiveMicroMotionCfg(act, 0, variantId);
  const refGrab = effectiveGrabPoint(act, variantId);
  const stem = ensurePngExt(baseFrame.file).replace(/\.png$/i, '');
  const diskBase = resolveDiskRelPath(curSpec, variantId, baseFrame.file, rawList[0].loadedUrl || '');
  const diskStem = ensurePngExt(diskBase).replace(/\.png$/i, '');
  if (!(curSpec.blobMap instanceof Map)) curSpec.blobMap = new Map();

  const newFrames = [];
  const norms = [];
  for (let i = 0; i < rawList.length; i++) {
    const mf = rawList[i];
    const rel = `${stem}_f${i + 1}.png`;
    const diskRel = `${diskStem}_f${i + 1}.png`;
    const norm = normalizeImageCanvas(sourceToCanvas(mf.source));
    norms.push(norm);
    const pAx = Number.isFinite(baseEff.ax) ? baseEff.ax : mf.w * 0.5;
    const pAy = Number.isFinite(baseEff.ay) ? baseEff.ay : mf.h * 0.85;
    const pS = Number.isFinite(baseEff.s) && baseEff.s > 0 ? baseEff.s : 1;
    const frameObj = {
      file: rel,
      ax: Math.round(norm.mapX(pAx)),
      ay: Math.round(norm.mapY(pAy)),
      s: clamp(Math.round(pS / norm.k * 10000) / 10000, 0.01, 20),
      dur: mf.dur ?? baseFrame.dur ?? act.frameDur ?? 0.24,
      coordSpace: [NORMALIZED_EDGE, NORMALIZED_EDGE],
      refSize: [NORMALIZED_EDGE, NORMALIZED_EDGE],
      noLegacyRef: true
    };
    rawSourceBackup.set(assetKey(variantId, rel), {
      origRel: rel,
      diskRelPath: diskRel,
      frames: [{ source: norm.canvas, w: NORMALIZED_EDGE, h: NORMALIZED_EDGE, dur: frameObj.dur }]
    });
    const pngBytes = await canvasToPngBytes(norm.canvas);
    const url = blobUrlFromBytes(pngBytes);
    editedAssets.set(assetKey(variantId, rel), {
      relFile: rel, diskRelPath: diskRel, origRel: rel,
      canvas: norm.canvas, thumbUrl: url, pngBytes, savedToDisk: false, savedDraft: false
    });
    curSpec.blobMap.set(rel, url);
    curSpec.blobMap.set(rel.toLowerCase(), url);
    if (diskRel !== rel) {
      curSpec.blobMap.set(diskRel, url);
      curSpec.blobMap.set(diskRel.toLowerCase(), url);
    }
    if (curSpec.rawFileMap instanceof Map) curSpec.rawFileMap.set(diskRel, pngBytes);
    // 原装角色也要落盘,否则清单引用展开帧而覆盖目录里没有,重载后丢失
    if (curSpec.installed || curSpec.builtin) pendingRawBlobs.set(diskRel, pngBytes);
    newFrames.push(frameObj);
  }
  act.frames = newFrames;
  // 逐帧眼框/微动按各自规范化映射继承，抓点按首帧映射
  for (let i = 0; i < newFrames.length; i++) {
    const norm = norms[i];
    const slot = ensureWritableFrameParams(act, i, variantId);
    slot.ax = newFrames[i].ax; slot.ay = newFrames[i].ay; slot.s = newFrames[i].s;
    slot.coordSpace = [NORMALIZED_EDGE, NORMALIZED_EDGE];
    slot.refSize = [NORMALIZED_EDGE, NORMALIZED_EDGE];
    slot.noLegacyRef = true;
    if (Array.isArray(refEyes) && refEyes.length) {
      const eyeList = ensureEditableEyeList(act, i, variantId, true);
      eyeList.length = 0;
      for (const eb of refEyes) {
        if (!Array.isArray(eb) || eb.length < 4) continue;
        const box = [Math.round(norm.mapX(eb[0])), Math.round(norm.mapY(eb[1])),
          Math.round(norm.mapX(eb[2])), Math.round(norm.mapY(eb[3]))];
        if (eb.length >= 5 && Number.isFinite(Number(eb[4]))) box.push(Number(eb[4]));
        eyeList.push(box);
      }
    }
    const refRegs = microRegionsOf(refMicro);
    if (refRegs.length) {
      const microSlot = ensureEditableMicroCfg(act, i, variantId, true);
      const srcW = rawList[i].w, srcH = rawList[i].h;
      microSlot.regions = refRegs.map(reg => ({
        ...reg,
        box: [
          Math.round(norm.mapX(reg.box[0] * srcW) / NORMALIZED_EDGE * 1000) / 1000,
          Math.round(norm.mapY(reg.box[1] * srcH) / NORMALIZED_EDGE * 1000) / 1000,
          Math.round(norm.mapX(reg.box[2] * srcW) / NORMALIZED_EDGE * 1000) / 1000,
          Math.round(norm.mapY(reg.box[3] * srcH) / NORMALIZED_EDGE * 1000) / 1000
        ]
      }));
      microSlot.enabled = refMicro.enabled !== false;
      syncMicroCompat(microSlot);
    }
  }
  if (refGrab && norms[0]) {
    setWritableGrabPoint(act, {
      x: Math.round(norms[0].mapX(refGrab.x)),
      y: Math.round(norms[0].mapY(refGrab.y))
    }, variantId);
  }
  if (curSpec.avatar === baseFrame.file && newFrames[0]) {
    curSpec.avatar = newFrames[0].file;
  }
  const sel = $('frameSelect');
  if (sel) {
    sel.innerHTML = newFrames.map((_, i) => `<option value="${i}">帧 ${i + 1}/${newFrames.length}</option>`).join('');
    sel.value = String(clamp(curFrameIdx, 0, newFrames.length - 1));
  }
  return await getRawActionMedia(curSpec, variantId, act);
}

async function applyMatteToFrame(act, fIdx, opts = {}) {
  let rawList = await getRawActionMedia(curSpec, curVariant, act);
  if (!rawList.length) return { ok: false, reason: 'missing' };
  if (act.frames.length === 1 && rawList.length > 1) {
    rawList = await ensureExpandedGifFrames(act, curVariant, rawList);
  }
  const safeIdx = Math.min(fIdx, act.frames.length - 1);
  const f = act.frames[safeIdx];
  const rawItem = rawList[Math.min(safeIdx, rawList.length - 1)];
  if (!rawItem) return { ok: false, reason: 'missing' };

  const oldRel = f.file;
  const origRel = rawItem.origRel || oldRel;
  const newRel = ensurePngExt(oldRel);
  const diskOld = rawItem.diskRelPath || resolveDiskRelPath(curSpec, curVariant, oldRel, rawItem.loadedUrl);
  const diskNew = ensurePngExt(diskOld);

  const backupPayload = {
    origRel: rawItem.origRel || origRel,
    diskRelPath: diskOld,
    frames: [{ source: rawItem.source, w: rawItem.w, h: rawItem.h, dur: rawItem.dur }]
  };
  rawSourceBackup.set(assetKey(curVariant, origRel), backupPayload);
  rawSourceBackup.set(assetKey(curVariant, oldRel), backupPayload);
  rawSourceBackup.set(assetKey(curVariant, newRel), { ...backupPayload, diskRelPath: diskNew });

  const frameOpts = opts.matteOpts || getMatteConfigForFrame(curVariant, act.id, safeIdx, rawItem.source);
  const matted = removeBackground(rawItem.source, frameOpts);
  const bounds = computeOpaqueBounds(matted);
  if (bounds.empty) {
    return { ok: false, reason: 'empty' };
  }
  // 抠图保存统一规范化为 1036 方图并换算全部坐标；已规范化帧重复抠图保持坐标系不变
  const prevEff = effectiveFrameParams(act, safeIdx, curVariant);
  const alreadyNorm = Array.isArray(prevEff.coordSpace)
    && prevEff.coordSpace[0] === NORMALIZED_EDGE && prevEff.coordSpace[1] === NORMALIZED_EDGE;
  const norm = normalizeImageCanvas(matted);
  const coordMap = alreadyNorm
    ? { kx: 1, ky: 1, mapX: x => x, mapY: y => y }
    : { kx: norm.k, ky: norm.k, mapX: norm.mapX, mapY: norm.mapY };
  const slot = applyCoordMapToFrame(act, safeIdx, curVariant, coordMap,
    alreadyNorm ? NORMALIZED_EDGE : matted.width,
    alreadyNorm ? NORMALIZED_EDGE : matted.height,
    NORMALIZED_EDGE, NORMALIZED_EDGE,
    { markNormalized: true, keepAnchor: !opts.skipAutoFit });
  if (!opts.skipAutoFit) {
    const fit = computeAutoFit(norm.canvas, curSpec.canvas);
    slot.ax = fit.ax;
    slot.ay = fit.ay;
    const cw = curSpec.canvas.width, ch = curSpec.canvas.height;
    if (!Number.isFinite(prevEff.s) || norm.canvas.width > cw * 0.92 || norm.canvas.height > ch * 0.92
      || (fit.bounds.w < cw * 0.22 && fit.bounds.h < ch * 0.22)) {
      slot.s = fit.s;
    } else if (!alreadyNorm) {
      slot.s = clamp(Math.round(prevEff.s / norm.k * 10000) / 10000, 0.01, 20);
    }
  }
  if (curSpec.variants.length <= 1) {
    f.ax = slot.ax; f.ay = slot.ay; f.s = slot.s;
    f.coordSpace = [NORMALIZED_EDGE, NORMALIZED_EDGE];
    f.refSize = [NORMALIZED_EDGE, NORMALIZED_EDGE];
    f.noLegacyRef = true;
  }

  const pngBytes = await canvasToPngBytes(norm.canvas);
  const url = blobUrlFromBytes(pngBytes);
  const prevEdited = editedAssets.get(assetKey(curVariant, oldRel));
  if (prevEdited && prevEdited.thumbUrl) URL.revokeObjectURL(prevEdited.thumbUrl);
  if (oldRel !== newRel) editedAssets.delete(assetKey(curVariant, oldRel));

  editedAssets.set(assetKey(curVariant, newRel), {
    relFile: newRel,
    diskRelPath: diskNew,
    origRel,
    canvas: norm.canvas,
    thumbUrl: url,
    pngBytes,
    savedToDisk: false,
    savedDraft: false
  });

  if (oldRel !== newRel) {
    f.file = newRel;
    if (curSpec.avatar === oldRel) curSpec.avatar = newRel;
  }
  if (curSpec.blobMap instanceof Map) {
    curSpec.blobMap.set(newRel, url);
    curSpec.blobMap.set(newRel.toLowerCase(), url);
    if (diskNew !== newRel) {
      curSpec.blobMap.set(diskNew, url);
      curSpec.blobMap.set(diskNew.toLowerCase(), url);
    }
  }
  if (curSpec.rawFileMap instanceof Map) curSpec.rawFileMap.set(diskNew, pngBytes);

  if (act.id === curActId && safeIdx === curFrameIdx) {
    matteState.dirty = false;
    matteState.previewActive = false;
    compareOriginal = false;
    saveCurrentMatteStateToMap();
  }
  return { ok: true, canvas: norm.canvas };
}

function bumpMattePreview() {
  matteVersion++;
  matteState.previewActive = true;
  matteState.dirty = true;
  compareOriginal = false;
  saveCurrentMatteStateToMap();
  syncMatteControlsUI();
  scheduleMattePreview();
}

function scheduleMattePreview() {
  clearTimeout(matteScheduleTimer);
  matteScheduleTimer = setTimeout(async () => {
    mattePreviewCache = { key: '', canvas: null };
    await drawEditor();
    drawPreviews();
  }, 35);
}

function syncMatteStatusBadge() {
  const badge = $('matteStatusBadge');
  const act = curSpec && curSpec.actionMap.get(curActId);
  const f = act ? effectiveFrameParams(act, curFrameIdx) : null;
  const isEdited = !!(f && editedAssets.has(assetKey(curVariant, f.file)));
  $('btnMatteCompare').classList.toggle('active', compareOriginal);

  if (compareOriginal) {
    badge.textContent = '对比原图';
    badge.style.color = '#38bdf8';
  } else if (matteOpen && matteState.previewActive && matteState.dirty) {
    badge.textContent = !matteState.includeEdges && !matteState.seeds.length && !matteState.strokes.length
      ? '透明底修边' : '预览中（未应用）';
    badge.style.color = '#fde047';
  } else if (isEdited) {
    badge.textContent = '已应用';
    badge.style.color = '#4ade80';
  } else {
    badge.textContent = '原图';
    badge.style.color = '#cbd5e1';
  }
}

function syncMatteControlsUI() {
  $('matteMode').value = matteState.mode;
  $('matteColor').value = rgbToHex(matteState.color);
  $('matteEdges').checked = !!matteState.includeEdges;
  $('matteTol').value = String(matteState.tolerance);
  $('matteFeather').value = String(matteState.feather);
  $('matteErode').value = String(matteState.erode);
  $('matteDefringe').value = String(Math.round(matteState.defringe * 100));
  $('matteTolVal').textContent = String(matteState.tolerance);
  $('matteFeatherVal').textContent = `${Number(matteState.feather).toFixed(1)}px`;
  $('matteErodeVal').textContent = `${matteState.erode}px`;
  $('matteDefringeVal').textContent = `${Math.round(matteState.defringe * 100)}%`;
  $('matteBrushVal').textContent = `${brushSize}px`;

  const hasSelections = matteState.seeds.length > 0 || matteState.strokes.length > 0;
  $('btnClearSeeds').style.display = hasSelections ? 'inline-block' : 'none';
  $('btnClearSeeds').textContent = `清除选区(${matteState.seeds.length + matteState.strokes.length})`;
  $('btnMatteUndo').style.display = matteState.undoStack.length ? 'inline-block' : 'none';
  syncMatteStatusBadge();
}

// ---------------- 鼠标画布取色、点选镂空、画笔擦除与恢复 ----------------
async function getRawSampleForCurrentFrame() {
  const act = curSpec && curSpec.actionMap.get(curActId);
  if (!act) return null;
  const rawList = await getRawActionMedia(curSpec, curVariant, act);
  const rawItem = rawList[Math.min(curFrameIdx, rawList.length - 1)];
  if (!rawItem) return null;
  const key = `${curVariant}|${act.id}|${curFrameIdx}|${rawItem.relFile}`;
  if (hoverSample.key !== key) {
    try {
      const c = sourceToCanvas(rawItem.source);
      const img = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height);
      hoverSample = { key, canvas: c, data: img.data, w: c.width, h: c.height };
    } catch (_) {
      return null;
    }
  }
  return hoverSample;
}

async function applyPointClick(px, py, isDown, ev = null) {
  const act = curSpec && curSpec.actionMap.get(curActId);
  if (!act) return;

  // 微动区域 / 眼睛范围：支持拖框新建、选中、平移、8角缩放、顶部旋转手柄
  if (editMode === 'micro' || editMode === 'eyes') {
    const media = await getActionMedia(curSpec, curVariant, act);
    const mf = media[Math.min(curFrameIdx, media.length - 1)];
    if (!mf) return;
    if (isDown) {
      const hit = hitTestBoxes(px, py, act, mf);
      if (hit) {
        selectedBox = { ...hit.target };
        boxInteract = {
          op: hit.op,
          target: { ...hit.target },
          startPx: px,
          startPy: py,
          startOBB: { ...hit.obb },
          handle: hit.handle,
          hx: hit.hx || 0,
          hy: hit.hy || 0,
          mf,
          changed: false
        };
        syncMicroInputs();
        drawEditor();
        return;
      }
      selectedBox = null;
      syncMicroInputs();
      boxInteract = { op: 'create', mode: editMode, x0: px, y0: py, x1: px, y1: py, mf };
      drawEditor();
      return;
    }
    if (!boxInteract) return;
    if (boxInteract.op === 'create') {
      boxInteract.x1 = px;
      boxInteract.y1 = py;
      drawEditor();
      return;
    }
    const { startOBB, target } = boxInteract;
    if (boxInteract.op === 'move') {
      const dx = px - boxInteract.startPx;
      const dy = py - boxInteract.startPy;
      if (Math.abs(dx) > 0.2 || Math.abs(dy) > 0.2) boxInteract.changed = true;
      writeBoxOBB(act, mf, target, {
        ...startOBB,
        cx: clamp(startOBB.cx + dx, -mf.w * 0.5, mf.w * 1.5),
        cy: clamp(startOBB.cy + dy, -mf.h * 0.5, mf.h * 1.5)
      });
    } else if (boxInteract.op === 'rotate') {
      boxInteract.changed = true;
      let deg = Math.atan2(py - startOBB.cy, px - startOBB.cx) * 180 / Math.PI + 90;
      if (ev && ev.shiftKey) deg = Math.round(deg / 15) * 15;
      writeBoxOBB(act, mf, target, { ...startOBB, deg: normDeg(deg) });
    } else if (boxInteract.op === 'resize') {
      boxInteract.changed = true;
      const [lx, ly] = toBoxLocal(startOBB, px, py);
      let left = -startOBB.w * 0.5, right = startOBB.w * 0.5;
      let top = -startOBB.h * 0.5, bottom = startOBB.h * 0.5;
      const hx = boxInteract.hx, hy = boxInteract.hy;
      if (hx < 0) left = Math.min(right - 4, lx);
      else if (hx > 0) right = Math.max(left + 4, lx);
      if (hy < 0) top = Math.min(bottom - 4, ly);
      else if (hy > 0) bottom = Math.max(top + 4, ly);
      const nw = right - left, nh = bottom - top;
      const lcx = (left + right) * 0.5, lcy = (top + bottom) * 0.5;
      const rad = (startOBB.deg || 0) * Math.PI / 180;
      const cosA = Math.cos(rad), sinA = Math.sin(rad);
      const ncx = startOBB.cx + lcx * cosA - lcy * sinA;
      const ncy = startOBB.cy + lcx * sinA + lcy * cosA;
      writeBoxOBB(act, mf, target, { cx: ncx, cy: ncy, w: nw, h: nh, deg: startOBB.deg });
    }
    syncMicroInputs();
    updateExportBox();
    drawEditor();
    drawPreviews();
    return;
  }

  if (editMode === 'eyedropper') {
    if (!isDown) return;
    const sample = await getRawSampleForCurrentFrame();
    if (!sample) return setToast('无法读取当前图片像素（可能受跨域限制）', true);
    const ix = clamp(Math.round(px), 0, sample.w - 1);
    const iy = clamp(Math.round(py), 0, sample.h - 1);
    const p = (iy * sample.w + ix) * 4;
    const r = sample.data[p], g = sample.data[p + 1], b = sample.data[p + 2], a = sample.data[p + 3];
    if (a < 16) {
      return setToast('点击位置原本就是透明像素，请点击有颜色的背景区域', true);
    }
    matteState.color = [r, g, b];
    matteState.includeEdges = true;
    matteOpen = true;
    $('matteBar').hidden = false;
    $('btnToggleMatte').classList.add('active');
    bumpMattePreview();
    setToast(`已采样背景色 rgb(${r}, ${g}, ${b})`);
    return;
  }

  if (editMode === 'hole') {
    if (!isDown) return;
    const sample = await getRawSampleForCurrentFrame();
    if (!sample) return setToast('无法读取当前图片像素', true);
    const ix = clamp(Math.round(px), 0, sample.w - 1);
    const iy = clamp(Math.round(py), 0, sample.h - 1);
    const p = (iy * sample.w + ix) * 4;
    const r = sample.data[p], g = sample.data[p + 1], b = sample.data[p + 2], a = sample.data[p + 3];
    if (a < 16) {
      return setToast('该位置原本已经是透明区域', true);
    }
    matteState.mode = 'flood';
    matteState.seeds.push({ x: ix, y: iy, color: [r, g, b] });
    matteState.undoStack.push('seed');
    matteOpen = true;
    $('matteBar').hidden = false;
    $('btnToggleMatte').classList.add('active');
    bumpMattePreview();
    setToast(`已添加封闭镂空点 (${ix}, ${iy}) · rgb(${r}, ${g}, ${b})（右键黄点可取消）`);
    return;
  }

  if (editMode === 'erase' || editMode === 'restore') {
    const sample = await getRawSampleForCurrentFrame();
    const w = sample ? sample.w : 2000;
    const h = sample ? sample.h : 2000;
    const ix = clamp(Math.round(px), 0, w - 1);
    const iy = clamp(Math.round(py), 0, h - 1);
    if (isDown) {
      curStroke = { type: editMode, radius: brushSize, softness: 0.35, points: [[ix, iy]] };
      matteState.strokes.push(curStroke);
      matteState.undoStack.push('stroke');
      bumpMattePreview();
    } else if (curStroke) {
      const last = curStroke.points[curStroke.points.length - 1];
      const dx = ix - last[0], dy = iy - last[1];
      if (dx * dx + dy * dy >= Math.max(4, brushSize * brushSize * 0.04)) {
        curStroke.points.push([ix, iy]);
        bumpMattePreview();
      }
    }
    return;
  }

  // 直接选取：锚点/抓点模式下，点中微动框/眼睛框直接选中拖动，点中抓点直接拖抓点，
  // 无需先切换到对应模式按钮；点空白处仍按当前模式放置锚点/抓点。
  if ((editMode === 'anchor' || editMode === 'grab') && !boxInteract) {
    const media = await getActionMedia(curSpec, curVariant, act);
    const mf = media[Math.min(curFrameIdx, media.length - 1)];
    if (mf && isDown) {
      const hit = hitTestBoxes(px, py, act, mf);
      const f0 = effectiveFrameParams(act, curFrameIdx);
      const grab = effectiveGrabPoint(act);
      const near = (pt) => pt && Math.hypot(px - pt.x, py - pt.y) <= 12 / editorK();
      const anchorPt = (Number.isFinite(f0.ax) && Number.isFinite(f0.ay)) ? { x: f0.ax, y: f0.ay } : null;
      // 锚点/抓点十字优先于选框内部（手柄命中仍归选框）
      if (hit && hit.op !== 'move') {
        selectedBox = { ...hit.target };
        boxInteract = { op: hit.op, target: { ...hit.target }, startPx: px, startPy: py, startOBB: { ...hit.obb }, handle: hit.handle, hx: hit.hx || 0, hy: hit.hy || 0, mf, changed: false };
        syncMicroInputs(); drawEditor(); return;
      }
      if (editMode === 'anchor' && grab && near(grab) && !near(anchorPt)) {
        setEditMode('grab'); return;
      } else if (editMode === 'grab' && anchorPt && near(anchorPt) && !near(grab)) {
        setEditMode('anchor'); return;
      } else if (hit && !near(anchorPt) && !near(grab)) {
        selectedBox = { ...hit.target };
        boxInteract = { op: hit.op, target: { ...hit.target }, startPx: px, startPy: py, startOBB: { ...hit.obb }, handle: hit.handle, hx: hit.hx || 0, hy: hit.hy || 0, mf, changed: false };
        syncMicroInputs(); drawEditor(); return;
      } else if (!hit) {
        selectedBox = null; syncMicroInputs();
      }
    }
  }
  if (boxInteract && (editMode === 'anchor' || editMode === 'grab')) {
    // 直接选取拖动中：复用微动/眼睛的移动缩放旋转逻辑
    const saved = editMode; editMode = boxInteract.target.kind === 'micro' ? 'micro' : 'eyes';
    try { await applyPointClick(px, py, isDown, ev); } finally { editMode = saved; }
    return;
  }

  if (editMode === 'grab') {
    setWritableGrabPoint(act, { x: Math.round(px), y: Math.round(py) });
  } else {
    const f = ensureWritableFrameParams(act, curFrameIdx);
    f.ax = Math.round(px);
    f.ay = Math.round(py);
  }
  await syncInputs();
  refreshListRow(curActId);
  scheduleDraw();
  markDirtyAndScheduleAutoSave({ historyKey: editMode === 'grab' ? 'drag_grab' : 'drag_anchor' });
}

function eventToImgPt(ev) {
  const c = $('editCanvas');
  const r = c.getBoundingClientRect();
  const sx = (c.width || 1) / Math.max(1, r.width);
  const sy = (c.height || 1) / Math.max(1, r.height);
  return canvasToImgPt((ev.clientX - r.left) * sx, (ev.clientY - r.top) * sy);
}

$('editCanvas').addEventListener('pointerdown', ev => {
  if (ev.button !== 0) return;
  draggingPt = true;
  if (!['eyedropper', 'hole'].includes(editMode)) $('editCanvas').setPointerCapture(ev.pointerId);
  const [x, y] = eventToImgPt(ev);
  lastHoverPt = [x, y];
  applyPointClick(x, y, true, ev);
});

$('editCanvas').addEventListener('pointermove', async ev => {
  const [x, y] = eventToImgPt(ev);
  lastHoverPt = [x, y];
  const ix = Math.round(x), iy = Math.round(y);
  let info = `鼠标坐标: (${ix}, ${iy})`;
  if (matteOpen) {
    const sample = await getRawSampleForCurrentFrame();
    if (sample && ix >= 0 && iy >= 0 && ix < sample.w && iy < sample.h) {
      const p = (iy * sample.w + ix) * 4;
      const hex = rgbToHex([sample.data[p], sample.data[p + 1], sample.data[p + 2]]);
      info += ` · 原图 ${hex} α=${sample.data[p + 3]}`;
    }
  }
  $('hoverInfo').textContent = info;
  if (draggingPt && !['eyedropper', 'hole'].includes(editMode)) {
    applyPointClick(x, y, false, ev);
  } else {
    if (['micro','eyes','anchor','grab'].includes(editMode)) {
      const act = curSpec && curSpec.actionMap.get(curActId);
      const media = act ? await getActionMedia(curSpec, curVariant, act) : [];
      const mf = media[Math.min(curFrameIdx, media.length - 1)];
      const hit = (act && mf) ? hitTestBoxes(x, y, act, mf) : null;
      $('editCanvas').style.cursor = hit ? hit.cursor : 'crosshair';
    } else {
      $('editCanvas').style.cursor = '';
    }
    if (matteOpen && (editMode === 'erase' || editMode === 'restore')) {
      drawEditor();
    }
  }
});

$('editCanvas').addEventListener('pointerleave', () => {
  lastHoverPt = null;
  $('editCanvas').style.cursor = '';
  if (matteOpen && (editMode === 'erase' || editMode === 'restore')) drawEditor();
});

$('editCanvas').addEventListener('contextmenu', ev => {
  if (!matteOpen || !matteState.seeds.length) return;
  ev.preventDefault();
  const [x, y] = eventToImgPt(ev);
  const thresh = 14 / editorK();
  let bestIdx = -1, bestDist = thresh * thresh;
  matteState.seeds.forEach((s, i) => {
    const sx = Array.isArray(s) ? s[0] : s.x;
    const sy = Array.isArray(s) ? s[1] : s.y;
    const d2 = (sx - x) * (sx - x) + (sy - y) * (sy - y);
    if (d2 <= bestDist) { bestDist = d2; bestIdx = i; }
  });
  if (bestIdx >= 0) {
    matteState.seeds.splice(bestIdx, 1);
    bumpMattePreview();
    recordHistory('移除镂空点');
    setToast('已移除该镂空点');
  }
});

window.addEventListener('pointerup', async () => {
  const wasDragging = draggingPt;
  const hadStroke = !!curStroke;
  draggingPt = false;
  curStroke = null;
  if (hadStroke) {
    recordHistory('抠图涂抹');
  }
  if (boxInteract) {
    const inter = boxInteract;
    boxInteract = null;
    if (inter.op === 'create') {
      await finishBoxCreate(inter);
    } else if (inter.changed) {
      previewBlinkCache = { key: '', canvas: null };
      syncMicroInputs();
      updateExportBox();
      drawEditor();
      drawPreviews();
      markDirtyAndScheduleAutoSave({ historyKey: 'edit_box' });
    }
  }
  if (wasDragging && ['anchor', 'grab'].includes(editMode) && autoSaveEnabled && canAutoSaveNow() && isDirty()) {
    saveAllChanges({ manual: false, silent: true });
  }
});

// 拖框结束：写入新建的微动区域 / 眼睛范围
async function finishBoxCreate(drag) {
  const act = curSpec && curSpec.actionMap.get(curActId);
  if (!act || !drag) return;
  const media = await getActionMedia(curSpec, curVariant, act);
  const mf = media[Math.min(curFrameIdx, media.length - 1)];
  if (!mf) return;
  const x0 = clamp(Math.min(drag.x0, drag.x1), -mf.w * 0.5, mf.w * 1.5);
  const y0 = clamp(Math.min(drag.y0, drag.y1), -mf.h * 0.5, mf.h * 1.5);
  const x1 = clamp(Math.max(drag.x0, drag.x1), -mf.w * 0.5, mf.w * 1.5);
  const y1 = clamp(Math.max(drag.y0, drag.y1), -mf.h * 0.5, mf.h * 1.5);
  if (x1 - x0 < 4 || y1 - y0 < 4) {
    setToast('框太小了，请重新拖一个范围', true);
    drawEditor();
    return;
  }
  act.userEdited = true;
  if (drag.mode === 'micro') {
    const slot = ensureEditableMicroCfg(act, curFrameIdx);
    if (!slot.regions.length) slot.regions = [];
    if (slot.regions.length >= 8) { setToast('微动选区最多 8 个', true); drawEditor(); return; }
    const prevReg = slot.regions[slot.regions.length - 1] || {};
    slot.regions.push({ enabled: true, mode: prevReg.mode || slot.mode || 'sway',
      amp: prevReg.amp || slot.amp || 6, period: prevReg.period || slot.period || 3, angle: 0,
      box: [Math.round((x0 / mf.w) * 1000) / 1000, Math.round((y0 / mf.h) * 1000) / 1000,
        Math.round((x1 / mf.w) * 1000) / 1000, Math.round((y1 / mf.h) * 1000) / 1000] });
    slot.enabled = true;
    syncMicroCompat(slot);
    selectedBox = { kind: 'micro', index: slot.regions.length - 1 };
    setToast(`已添加微动选区 ${slot.regions.length}，可继续拖框添加或拖动角点缩放/旋转`);
  } else {
    const list = ensureEditableEyeList(act, curFrameIdx);
    const rect = [Math.round(x0), Math.round(y0), Math.round(x1), Math.round(y1)];
    if (list.length >= 2) list.shift();
    list.push(rect);
    previewBlinkCache = { key: '', canvas: null };
    setToast(list.length >= 2
      ? '已设置两只眼睛的范围，可直接拖动缩放/旋转校准角度'
      : '已设置第 1 只眼睛，请再拖出第 2 只');
  }
  syncMicroInputs();
  updateExportBox();
  drawEditor();
  drawPreviews();
  markDirtyAndScheduleAutoSave();
}

$('canvasWrap').addEventListener('wheel', ev => {
  if (!curSpec) return;
  ev.preventDefault();
  const factor = ev.deltaY < 0 ? 1.12 : 1 / 1.12;
  setZoom(zoom * factor, { clientX: ev.clientX, clientY: ev.clientY });
}, { passive: false });

$('btnZoomFit').onclick = () => fitZoomToView();
$('btnZoom100').onclick = () => setZoom(1);
$('btnZoomOut').onclick = () => setZoom(zoom / 1.25);
$('btnZoomIn').onclick = () => setZoom(zoom * 1.25);
$('zoomRange').oninput = () => setZoom(parseFloat($('zoomRange').value) / 100);
$('inZoomPct').onchange = () => setZoom((parseFloat($('inZoomPct').value) || 100) / 100);

for (const [id, key] of [['cW', 'width'], ['cH', 'height'], ['cAx', 'anchorX'], ['cAy', 'anchorY'], ['cHead', 'headTopY'], ['cFeet', 'feetY']]) {
  $(id).addEventListener('input', () => {
    const v = parseInt($(id).value, 10);
    if (!Number.isFinite(v)) return;
    curSpec.canvas[key] = v;
    $('canvasBadge').textContent = `${curSpec.canvas.width}×${curSpec.canvas.height}`;
    scheduleDraw({ editor: false });
    markDirtyAndScheduleAutoSave({ historyKey: `canvas_${key}` });
  });
  $(id).addEventListener('change', () => {
    if (autoSaveEnabled && canAutoSaveNow() && isDirty()) saveAllChanges({ manual: false, silent: true });
  });
}

$('inAx').addEventListener('input', () => {
  const v = parseInt($('inAx').value, 10);
  const act = curSpec.actionMap.get(curActId);
  if (!Number.isFinite(v) || !act) return;
  if (editMode === 'grab') {
    const cur = effectiveGrabPoint(act) || { x: 0, y: 0 };
    setWritableGrabPoint(act, { x: v, y: cur.y });
  } else {
    ensureWritableFrameParams(act, curFrameIdx).ax = v;
  }
  refreshListRow(curActId); scheduleDraw(); markDirtyAndScheduleAutoSave({ historyKey: 'in_ax' });
});
$('inAx').addEventListener('change', () => {
  if (autoSaveEnabled && canAutoSaveNow() && isDirty()) saveAllChanges({ manual: false, silent: true });
});

$('inAy').addEventListener('input', () => {
  const v = parseInt($('inAy').value, 10);
  const act = curSpec.actionMap.get(curActId);
  if (!Number.isFinite(v) || !act) return;
  if (editMode === 'grab') {
    const cur = effectiveGrabPoint(act) || { x: 0, y: 0 };
    setWritableGrabPoint(act, { x: cur.x, y: v });
  } else {
    ensureWritableFrameParams(act, curFrameIdx).ay = v;
  }
  refreshListRow(curActId); scheduleDraw(); markDirtyAndScheduleAutoSave({ historyKey: 'in_ay' });
});
$('inAy').addEventListener('change', () => {
  if (autoSaveEnabled && canAutoSaveNow() && isDirty()) saveAllChanges({ manual: false, silent: true });
});

function setBodyScale(val, { syncNumberInput = true } = {}) {
  const v = clamp(Math.round(val * 100) / 100, 0.01, 20);
  const act = curSpec.actionMap.get(curActId);
  if (!act) return;
  ensureWritableFrameParams(act, curFrameIdx).s = v;
  if (syncNumberInput) $('inS').value = v.toFixed(2);
  $('inSRange').value = clamp(v, 0.02, 8);
  refreshListRow(curActId); scheduleDraw(); markDirtyAndScheduleAutoSave({ historyKey: 'body_s' });
}

$('inS').addEventListener('input', () => {
  const v = parseFloat($('inS').value);
  if (Number.isFinite(v) && v >= 0.01 && v <= 20) {
    setBodyScale(v, { syncNumberInput: false });
  }
});
const commitBodyScaleInput = () => {
  const act = curSpec && curSpec.actionMap.get(curActId);
  const v = parseFloat($('inS').value);
  if (Number.isFinite(v)) {
    setBodyScale(v, { syncNumberInput: true });
  } else if (act) {
    const f = effectiveFrameParams(act, curFrameIdx);
    $('inS').value = (Number.isFinite(f.s) ? f.s : 1).toFixed(2);
  }
  if (autoSaveEnabled && canAutoSaveNow() && isDirty()) saveAllChanges({ manual: false, silent: true });
};
$('inS').addEventListener('change', commitBodyScaleInput);
$('inS').addEventListener('blur', commitBodyScaleInput);

$('inSRange').addEventListener('input', () => {
  const v = parseFloat($('inSRange').value);
  if (Number.isFinite(v)) setBodyScale(v, { syncNumberInput: true });
});
$('inSRange').addEventListener('change', () => {
  if (autoSaveEnabled && canAutoSaveNow() && isDirty()) saveAllChanges({ manual: false, silent: true });
});

async function applyImgTransform(patch) {
  const act = curSpec && curSpec.actionMap.get(curActId);
  if (!act) return;
  const slot = ensureWritableFrameParams(act, curFrameIdx, curVariant);
  if ('rot' in patch) slot.rot = normDeg(patch.rot);
  if ('flipX' in patch) slot.flipX = !!patch.flipX;
  if ('flipY' in patch) slot.flipY = !!patch.flipY;
  if ($('inImgRot')) $('inImgRot').value = String(Math.round(Number(slot.rot) || 0));
  if ($('chkFlipX')) $('chkFlipX').checked = !!slot.flipX;
  if ($('chkFlipY')) $('chkFlipY').checked = !!slot.flipY;
  updateExportBox(); scheduleDraw();
  markDirtyAndScheduleAutoSave({ historyKey: 'img_transform' });
  // 变换保存时统一规范化当前帧图片（已是 1036 方图则跳过），坐标同步换算
  if (normalizeInFlight) return;
  const eff = effectiveFrameParams(act, curFrameIdx, curVariant);
  const edited = editedAssets.get(assetKey(curVariant, act.frames[curFrameIdx].file));
  if (edited && isNormalizedCanvas(edited.canvas)) return;
  if (Array.isArray(eff.coordSpace) && eff.coordSpace[0] === NORMALIZED_EDGE && eff.coordSpace[1] === NORMALIZED_EDGE && edited) return;
  normalizeInFlight = true;
  try {
    const media = await getActionMedia(curSpec, curVariant, act, false);
    const mf = media[Math.min(curFrameIdx, media.length - 1)];
    if (mf && !(mf.w === NORMALIZED_EDGE && mf.h === NORMALIZED_EDGE)) {
      await normalizeFrameImage(curVariant, act, curFrameIdx, sourceToCanvas(mf.source), { loadedUrl: mf.loadedUrl || '' });
      mediaCache.clear();
      renderActionList();
      await syncInputs();
      await drawEditor();
      drawPreviews();
      markDirtyAndScheduleAutoSave({ historyKey: 'img_transform_norm' });
    }
  } catch (_) {
    // 规范化失败不阻断变换本身，保存/导出时还会再尝试
  } finally {
    normalizeInFlight = false;
  }
}
if ($('inImgRot')) $('inImgRot').addEventListener('change', () => applyImgTransform({ rot: parseFloat($('inImgRot').value) || 0 }));
if ($('btnRotL')) $('btnRotL').onclick = () => { const f = effectiveFrameParams(curSpec.actionMap.get(curActId), curFrameIdx); applyImgTransform({ rot: (Number(f.rot) || 0) - 90 }); };
if ($('btnRotR')) $('btnRotR').onclick = () => { const f = effectiveFrameParams(curSpec.actionMap.get(curActId), curFrameIdx); applyImgTransform({ rot: (Number(f.rot) || 0) + 90 }); };
if ($('chkFlipX')) $('chkFlipX').addEventListener('change', () => applyImgTransform({ flipX: $('chkFlipX').checked }));
if ($('chkFlipY')) $('chkFlipY').addEventListener('change', () => applyImgTransform({ flipY: $('chkFlipY').checked }));
if ($('inActLabel')) $('inActLabel').addEventListener('change', () => {
  const act = curSpec && curSpec.actionMap.get(curActId);
  const v = $('inActLabel').value.trim();
  if (!act || !v) { if (act) $('inActLabel').value = act.label; return; }
  act.label = v; act.userEdited = true;
  renderActionList(); updateExportBox(); drawPreviews();
  markDirtyAndScheduleAutoSave();
  setToast(`动作名称已改为「${v}」`);
});
async function renameCurrentFrameFile() {
  const act = curSpec && curSpec.actionMap.get(curActId);
  if (!act) return;
  const fr = act.frames[Math.min(curFrameIdx, act.frames.length - 1)];
  if (!fr) return;
  const oldRel = fr.file;
  const oldName = String(oldRel).split('/').pop();
  const ext = (oldName.match(/\.[^.]+$/) || ['.png'])[0].toLowerCase();
  let newName = $('inFrameFile').value.trim().replace(/[\\/:*?"<>|]/g, '_');
  if (!newName) return setToast('文件名不能为空', true);
  if (!/\.[^.]+$/.test(newName)) newName += ext;
  if (!newName.toLowerCase().endsWith(ext)) return setToast(`请保持扩展名 ${ext}（改格式请用替换图片）`, true);
  if (newName === oldName) return;
  const dir = String(oldRel).includes('/') ? String(oldRel).slice(0, String(oldRel).lastIndexOf('/') + 1) : '';
  let newRel = dir + newName;
  const clash = curSpec.actions.some(a => a.frames.some(x => x.file.toLowerCase() === newRel.toLowerCase() && x.file !== oldRel));
  if (clash) return setToast('已有同名图片文件，请换一个名字', true);
  // 取得图片字节写入新路径，避免只改引用导致文件丢失（原装素材不删原文件）
  let bytes = null;
  let generatedPng = false;
  if (curSpec.rawFileMap instanceof Map && curSpec.rawFileMap.get(oldRel)) bytes = curSpec.rawFileMap.get(oldRel);
  if (!bytes && pendingRawBlobs.has(oldRel)) bytes = pendingRawBlobs.get(oldRel);
  if (!bytes) {
    const media = await getActionMedia(curSpec, curVariant, act);
    const mf = media[Math.min(curFrameIdx, media.length - 1)];
    if (mf) { bytes = await canvasToPngBytes(sourceToCanvas(mf.source)); generatedPng = true; }
  }
  if (!bytes) return setToast('无法读取当前图片，未改名', true);
  if (generatedPng && ext !== '.png') {
    // 只能取得解码后像素时写 PNG 并同步改扩展名，避免 PNG 内容冒充 webp/jpg
    newName = newName.slice(0, newName.length - ext.length) + '.png';
    newRel = dir + newName;
  }
  const diskNew = resolveDiskRelPath(curSpec, curVariant, newRel);
  if (!(curSpec.blobMap instanceof Map)) curSpec.blobMap = new Map();
  const url = URL.createObjectURL(new Blob([bytes]));
  curSpec.blobMap.set(newRel, url); curSpec.blobMap.set(newRel.toLowerCase(), url);
  if (diskNew !== newRel) { curSpec.blobMap.set(diskNew, url); curSpec.blobMap.set(diskNew.toLowerCase(), url); }
  if (curSpec.rawFileMap instanceof Map) curSpec.rawFileMap.set(newRel, bytes);
  if (curSpec.installed || curSpec.builtin) pendingRawBlobs.set(curSpec.builtin ? newRel : diskNew, bytes);
  const edited = editedAssets.get(assetKey(curVariant, oldRel));
  if (edited) { editedAssets.delete(assetKey(curVariant, oldRel)); editedAssets.set(assetKey(curVariant, newRel), edited); }
  for (const a of curSpec.actions) {
    for (const x of a.frames) if (x.file === oldRel) x.file = newRel;
    if (a.blink && a.blink.closedFile === oldRel) a.blink.closedFile = newRel;
    if (a.projectile && a.projectile.file === oldRel) a.projectile.file = newRel;
  }
  if (curSpec.avatar === oldRel) curSpec.avatar = newRel;
  act.userEdited = true;
  mediaCache.clear();
  renderActionList(); updateExportBox(); await drawEditor(); drawPreviews();
  markDirtyAndScheduleAutoSave();
  setToast(`图片文件名已改为 ${newName}`);
}
if ($('btnRenameFrameFile')) $('btnRenameFrameFile').onclick = () => renameCurrentFrameFile();
if ($('inFrameFile')) $('inFrameFile').addEventListener('keydown', e => { if (e.key === 'Enter') renameCurrentFrameFile(); });
// 眨眼素材：默认素材 / 自定义闭眼图；预览默认开
if ($('chkBlinkPreview')) $('chkBlinkPreview').addEventListener('change', () => {
  blinkPreviewOn = $('chkBlinkPreview').checked;
  previewBlinkCache = { key: '', canvas: null };
  drawPreviews();
});
if ($('btnPickClosed')) $('btnPickClosed').onclick = () => $('inClosedImg').click();
if ($('inClosedImg')) $('inClosedImg').onchange = async e => {
  const file = e.target.files && e.target.files[0];
  e.target.value = '';
  const act = curSpec && curSpec.actionMap.get(curActId);
  if (!file || !act) return;
  let decoded = null;
  try { decoded = await decodeBlobMedia(file, file.name); } catch (_) { decoded = null; }
  if (!decoded || !decoded.frames.length) return setToast('闭眼图读取失败', true);
  const norm = normalizeImageCanvas(sourceToCanvas(decoded.frames[0].source));
  const bytes = await canvasToPngBytes(norm.canvas);
  const rel = `actions/${act.id}_closed.png`;
  if (!(curSpec.blobMap instanceof Map)) curSpec.blobMap = new Map();
  const url = blobUrlFromBytes(bytes);
  curSpec.blobMap.set(rel, url); curSpec.blobMap.set(rel.toLowerCase(), url);
  if (curSpec.rawFileMap instanceof Map) curSpec.rawFileMap.set(rel, bytes);
  if (curSpec.installed || curSpec.builtin) pendingRawBlobs.set(rel, bytes);
  const ov = variantOverride(act, true);
  const prev = ov.blink && typeof ov.blink === 'object' ? ov.blink : {};
  ov.blink = { ...prev, mode: 'frame', closedFile: rel, source: 'custom', preview: blinkPreviewOn, userEdited: true };
  previewBlinkCache = { key: '', canvas: null };
  syncMicroInputs(); updateExportBox(); drawPreviews();
  if ($('actionPropsModal') && !$('actionPropsModal').hidden) refreshActionPropsMediaUI();
  markDirtyAndScheduleAutoSave();
  setToast('已设置自定义眨眼素材（已规范化为 1036×1036）');
};
if ($('btnDefaultClosed')) $('btnDefaultClosed').onclick = () => {
  const act = curSpec && curSpec.actionMap.get(curActId);
  if (!act) return;
  const ov = variantOverride(act, true);
  const prev = ov.blink && typeof ov.blink === 'object' ? ov.blink : {};
  ov.blink = { ...prev, mode: 'auto', source: 'default', preview: blinkPreviewOn, userEdited: true };
  delete ov.blink.closedFile;
  previewBlinkCache = { key: '', canvas: null };
  syncMicroInputs(); updateExportBox(); drawPreviews();
  markDirtyAndScheduleAutoSave();
  setToast('已恢复默认眨眼素材');
};
// 预览视图缩放
function syncPreviewZoomUI() {
  if ($('prevZoomLabel')) $('prevZoomLabel').textContent = previewFit ? '适应' : `${Math.round(previewZoom * 100)}%`;
  if ($('btnPrevFit')) $('btnPrevFit').classList.toggle('active', previewFit);
}
function capturePreviewZoomAnchor(clientX, clientY) {
  const seatC = $('seatCanvas');
  if (!seatC || !lastPreviewGeom) return;
  const g0 = lastPreviewGeom;
  const r0 = seatC.getBoundingClientRect();
  if (r0.width <= 0 || r0.height <= 0) return;
  const dispK0 = r0.width / Math.max(1, g0.rawPW);
  pendingPrevZoomAnchor = {
    wx: ((clientX - r0.left) / Math.max(1e-6, dispK0) - g0.ox) / Math.max(1e-6, g0.scale),
    wy: ((clientY - r0.top) / Math.max(1e-6, dispK0) - g0.oy) / Math.max(1e-6, g0.scale),
    clientX,
    clientY
  };
}
function currentPreviewEffZoom() {
  const cv = curSpec && curSpec.canvas;
  return (previewFit && lastPreviewScale > 0 && cv) ? lastPreviewScale * cv.width / 380 : previewZoom;
}
function zoomPreviewByBtn(mult) {
  const seatC = $('seatCanvas');
  const body = seatC && seatC.parentElement;
  if (body) {
    const br = body.getBoundingClientRect();
    capturePreviewZoomAnchor(br.left + body.clientWidth * 0.5, br.top + body.clientHeight * 0.5);
  }
  const eff = currentPreviewEffZoom();
  previewFit = false;
  previewZoom = clamp(eff * mult, 0.2, MAX_PREVIEW_ZOOM);
  syncPreviewZoomUI();
  drawPreviews();
}
if ($('btnPrevFit')) $('btnPrevFit').onclick = () => { pendingPrevZoomAnchor = null; previewFit = true; previewZoom = 1; syncPreviewZoomUI(); drawPreviews(); };
if ($('btnPrevIn')) $('btnPrevIn').onclick = () => zoomPreviewByBtn(1.25);
if ($('btnPrevOut')) $('btnPrevOut').onclick = () => zoomPreviewByBtn(1 / 1.25);
// 预览滚轮缩放：以鼠标位置为精确世界坐标中心（抗并发/动画帧竞争，且不因 padding 或负向居中偏移）
{
  const seatC = $('seatCanvas');
  const body = seatC && seatC.parentElement;
  if (seatC && body) {
    body.addEventListener('wheel', ev => {
      if (!curSpec || previewTab !== 'seat') return;
      ev.preventDefault();
      const effZoom = currentPreviewEffZoom();
      const factor = ev.deltaY < 0 ? 1.12 : 1 / 1.12;
      const next = clamp(effZoom * factor, 0.2, MAX_PREVIEW_ZOOM);
      if (Math.abs(next - effZoom) < 1e-6 && !previewFit) return;
      capturePreviewZoomAnchor(ev.clientX, ev.clientY);
      previewFit = false;
      previewZoom = next;
      syncPreviewZoomUI();
      drawSeatPreview();
    }, { passive: false });
  }
}

$('btnAutoFitOne').onclick = async () => {
  const act = curSpec.actionMap.get(curActId);
  if (!act) return;
  const media = await getActionMedia(curSpec, curVariant, act);
  const mf = media[Math.min(curFrameIdx, media.length - 1)];
  if (!mf) return;
  const fit = computeAutoFit(mf.source, curSpec.canvas);
  const f = ensureWritableFrameParams(act, curFrameIdx);
  f.ax = fit.ax; f.ay = fit.ay; f.s = fit.s;
  await syncInputs(); refreshListRow(curActId); await drawEditor(); drawPreviews();
  markDirtyAndScheduleAutoSave();
  setToast(`已自动适配「${act.label}」：s=${fit.s.toFixed(2)}, 锚点=(${fit.ax}, ${fit.ay})`);
};

$('btnAutoFitAll').onclick = async () => {
  for (const act of curSpec.actions) {
    const media = await getActionMedia(curSpec, curVariant, act, false);
    for (let i = 0; i < act.frames.length; i++) {
      const mf = media[Math.min(i, media.length - 1)];
      if (!mf) continue;
      const fit = computeAutoFit(mf.source, curSpec.canvas);
      const slot = ensureWritableFrameParams(act, i);
      slot.ax = fit.ax;
      slot.ay = fit.ay;
      slot.s = fit.s;
    }
  }
  renderActionList(); await syncInputs(); await drawEditor(); drawPreviews();
  markDirtyAndScheduleAutoSave();
  setToast(`已为全部 ${curSpec.actions.length} 个动作自动匹配最佳大小与落脚点`);
};

$('btnToggleMatte').onclick = async () => {
  matteOpen = !matteOpen;
  $('matteBar').hidden = !matteOpen;
  $('btnToggleMatte').classList.toggle('active', matteOpen);
  if (matteOpen) {
    const act = curSpec.actionMap.get(curActId);
    const rawList = act ? await getRawActionMedia(curSpec, curVariant, act) : [];
    const mf = rawList[Math.min(curFrameIdx, rawList.length - 1)];
    loadMatteStateForCurrentFrame(mf ? mf.source : null, true);
    if (matteState.previewActive) {
      matteVersion++;
      mattePreviewCache = { key: '', canvas: null };
    }
    await drawEditor();
    drawPreviews();
  } else {
    compareOriginal = false;
    if (['eyedropper', 'hole', 'erase', 'restore'].includes(editMode)) setEditMode('anchor');
    syncMatteStatusBadge();
    await drawEditor();
    drawPreviews();
  }
};

$('matteMode').onchange = () => { matteState.mode = $('matteMode').value; bumpMattePreview(); };
$('matteEdges').onchange = () => { matteState.includeEdges = $('matteEdges').checked; bumpMattePreview(); };
$('matteColor').oninput = () => {
  matteState.color = hexToRgb($('matteColor').value);
  matteState.includeEdges = true;
  bumpMattePreview();
};
$('modeEyedropper').onclick = () => setEditMode(editMode === 'eyedropper' ? 'anchor' : 'eyedropper');
$('modeHole').onclick = () => setEditMode(editMode === 'hole' ? 'anchor' : 'hole');
$('modeErase').onclick = () => setEditMode(editMode === 'erase' ? 'anchor' : 'erase');
$('modeRestore').onclick = () => setEditMode(editMode === 'restore' ? 'anchor' : 'restore');
$('matteBrush').oninput = () => {
  brushSize = Number($('matteBrush').value) || 18;
  $('matteBrushVal').textContent = `${brushSize}px`;
  if (editMode === 'erase' || editMode === 'restore') drawEditor();
};

$('btnSampleBg').onclick = async () => {
  const act = curSpec.actionMap.get(curActId);
  const rawList = act ? await getRawActionMedia(curSpec, curVariant, act) : [];
  const mf = rawList[Math.min(curFrameIdx, rawList.length - 1)];
  if (!mf) return;
  const bg = analyzeBackground(mf.source);
  matteState.color = bg.color;
  matteState.includeEdges = bg.hasOpaqueBg;
  bumpMattePreview();
  if (!bg.hasOpaqueBg) {
    setToast('四周已是透明底：已关闭「去除边缘底色」，仅保留点选镂空与边缘修整');
  } else {
    setToast(`已自动采样背景色 rgb(${bg.color.join(', ')})`);
  }
};
$('btnBgWhite').onclick = () => { matteState.color = [255, 255, 255]; matteState.includeEdges = true; bumpMattePreview(); };
$('btnBgGreen').onclick = () => { matteState.color = [0, 255, 0]; matteState.includeEdges = true; bumpMattePreview(); };

$('btnMatteUndo').onclick = () => {
  const lastType = matteState.undoStack.pop();
  if (!lastType) return;
  if (lastType === 'seed') matteState.seeds.pop();
  else if (lastType === 'stroke') matteState.strokes.pop();
  bumpMattePreview();
};

$('btnClearSeeds').onclick = () => {
  matteState.seeds = [];
  matteState.strokes = [];
  matteState.undoStack = [];
  bumpMattePreview();
};

$('matteTol').oninput = () => { matteState.tolerance = Number($('matteTol').value); bumpMattePreview(); };
$('matteFeather').oninput = () => { matteState.feather = Number($('matteFeather').value); bumpMattePreview(); };
$('matteErode').oninput = () => { matteState.erode = Number($('matteErode').value); bumpMattePreview(); };
$('matteDefringe').oninput = () => { matteState.defringe = Number($('matteDefringe').value) / 100; bumpMattePreview(); };

$('matteBgPreview').onchange = () => {
  matteBgStyle = $('matteBgPreview').value || 'checker';
  applyCanvasBgClass();
};

$('btnMatteCompare').onclick = async () => {
  compareOriginal = !compareOriginal;
  syncMatteStatusBadge();
  await drawEditor();
  drawPreviews();
};

$('btnMatteApplyOne').onclick = async () => {
  const act = curSpec.actionMap.get(curActId);
  if (!act) return;
  try {
    const res = await applyMatteToFrame(act, curFrameIdx, {
      matteOpts: matteState,
      skipAutoFit: !$('matteAutoFit').checked
    });
    if (!res.ok) {
      return setToast('抠图结果全透明，已取消应用（请减小容差、关闭边缘去底或重新取色）', true);
    }
    mattePreviewCache = { key: '', canvas: null };
    if (['eyedropper', 'hole', 'erase', 'restore'].includes(editMode)) setEditMode('anchor');
    renderActionList();
    syncMatteControlsUI();
    await syncInputs();
    await drawEditor();
    drawPreviews();
    markDirtyAndScheduleAutoSave();
    setToast(`已将抠图结果应用到「${act.label}」（后续仍可继续调整羽化/容差覆盖）`);
  } catch (err) {
    setToast('应用抠图失败：' + (err.message || err), true);
  }
};

$('btnMatteApplyAll').onclick = async () => {
  let count = 0;
  let skipped = 0;
  const skipFit = !$('matteAutoFit').checked;
  const globalPreset = {
    mode: matteState.mode,
    tolerance: matteState.tolerance,
    feather: matteState.feather,
    erode: matteState.erode,
    defringe: matteState.defringe
  };
  try {
    for (const act of curSpec.actions) {
      let rawList = await getRawActionMedia(curSpec, curVariant, act);
      if (act.frames.length === 1 && rawList.length > 1) {
        rawList = await ensureExpandedGifFrames(act, curVariant, rawList);
      }
      for (let i = 0; i < act.frames.length; i++) {
        const mf = rawList[Math.min(i, rawList.length - 1)];
        if (!mf) continue;
        const fk = frameKey(curVariant, act.id, i);
        let frameOpts;
        if (act.id === curActId && i === curFrameIdx) {
          frameOpts = { ...matteState };
        } else if (frameMatteMap.has(fk)) {
          frameOpts = { ...frameMatteMap.get(fk), ...globalPreset };
        } else {
          const bg = analyzeBackground(mf.source);
          frameOpts = {
            ...globalPreset,
            color: bg.color,
            includeEdges: bg.hasOpaqueBg,
            seeds: [],
            strokes: []
          };
        }
        const res = await applyMatteToFrame(act, i, { matteOpts: frameOpts, skipAutoFit: skipFit });
        if (res.ok) count++;
        else skipped++;
      }
    }
    mattePreviewCache = { key: '', canvas: null };
    if (['eyedropper', 'hole', 'erase', 'restore'].includes(editMode)) setEditMode('anchor');
    renderActionList();
    syncMatteControlsUI();
    await syncInputs();
    await drawEditor();
    drawPreviews();
    markDirtyAndScheduleAutoSave();
    if (skipped > 0) {
      setToast(`已完成 ${count} 帧抠图，另有 ${skipped} 帧因结果全透明已自动跳过`, count === 0);
    } else {
      setToast(`已批量完成 ${count} 帧智能抠图`);
    }
  } catch (err) {
    setToast('批量抠图失败：' + (err.message || err), true);
  }
};

$('btnMatteRestore').onclick = async () => {
  const act = curSpec.actionMap.get(curActId);
  if (!act) return;
  const f = effectiveFrameParams(act, curFrameIdx);
  const ak = assetKey(curVariant, f.file);
  const prev = editedAssets.get(ak);
  if (prev) {
    if (prev.thumbUrl) URL.revokeObjectURL(prev.thumbUrl);
    if (curSpec.builtin || curSpec.installed) {
      pendingDeleteAssets.add(prev.diskRelPath || resolveDiskRelPath(curSpec, curVariant, f.file));
    }
    editedAssets.delete(ak);
  }
  const backup = rawSourceBackup.get(ak);
  if (backup && backup.origRel && backup.origRel !== f.file && ensurePngExt(backup.origRel) === f.file) {
    const oldRel = f.file;
    if (curSpec.builtin || curSpec.installed) {
      pendingDeleteAssets.add(resolveDiskRelPath(curSpec, curVariant, oldRel));
    }
    // f 可能是 effectiveFrameParams 返回的副本,必须改真实帧,
    // 否则清单仍指向已删除编辑图的 .png,保存后图片整张丢失
    const realFrame = act.frames[Math.min(curFrameIdx, act.frames.length - 1)];
    if (realFrame) realFrame.file = backup.origRel;
    if (curSpec.avatar === oldRel) curSpec.avatar = backup.origRel;
  }
  frameMatteMap.delete(frameKey(curVariant, curActId, curFrameIdx));
  compareOriginal = false;
  curStroke = null;
  mattePreviewCache = { key: '', canvas: null };

  const rawList = await getRawActionMedia(curSpec, curVariant, act);
  const rawItem = rawList[Math.min(curFrameIdx, rawList.length - 1)];
  loadMatteStateForCurrentFrame(rawItem ? rawItem.source : null, false);

  renderActionList();
  await syncInputs();
  await drawEditor();
  drawPreviews();
  markDirtyAndScheduleAutoSave();
  setToast('已还原当前帧未抠图原图');
};

$('btnDownloadPng').onclick = async () => {
  const act = curSpec.actionMap.get(curActId);
  if (!act) return;
  const wasCompare = compareOriginal;
  compareOriginal = false;
  const media = await getActionMedia(curSpec, curVariant, act, true);
  compareOriginal = wasCompare;
  const mf = media[Math.min(curFrameIdx, media.length - 1)];
  if (!mf) return;
  try {
    const c = sourceToCanvas(mf.source);
    const bytes = await canvasToPngBytes(c);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
    a.download = `${act.id}_${curFrameIdx + 1}_matted.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
    setToast('已下载透明底 PNG');
  } catch (err) {
    setToast('导出 PNG 失败：' + (err.message || err), true);
  }
};

$('frameSelect').onchange = async () => {
  curFrameIdx = parseInt($('frameSelect').value, 10) || 0;
  compareOriginal = false;
  curStroke = null;
  hoverSample = { key: '', canvas: null, data: null, w: 0, h: 0 };
  mattePreviewCache = { key: '', canvas: null };
  if (matteOpen) {
    const act = curSpec.actionMap.get(curActId);
    const rawList = act ? await getRawActionMedia(curSpec, curVariant, act) : [];
    const mf = rawList[Math.min(curFrameIdx, rawList.length - 1)];
    loadMatteStateForCurrentFrame(mf ? mf.source : null, true);
  }
  await syncInputs();
  await drawEditor();
  drawPreviews();
};

$('btnSyncFrames').onclick = () => {
  const act = curSpec.actionMap.get(curActId);
  if (!act) return;
  const f = effectiveFrameParams(act, curFrameIdx);
  for (let i = 0; i < act.frames.length; i++) {
    const slot = ensureWritableFrameParams(act, i, curVariant);
    slot.ax = f.ax; slot.ay = f.ay; slot.s = f.s;
    if (f.noLegacyRef) slot.noLegacyRef = true; else delete slot.noLegacyRef;
    if (Array.isArray(f.refSize)) slot.refSize = f.refSize.slice(0, 2); else delete slot.refSize;
    if (Array.isArray(f.coordSpace)) slot.coordSpace = f.coordSpace.slice(0, 2); else delete slot.coordSpace;
  }
  markDirtyAndScheduleAutoSave();
  setToast('已把当前帧定位同步到本动作全部帧');
};

function allocUniqueActionFrameRel(actId, suffix = 'frame') {
  const stem = `actions/${sanitizeId(actId || 'act', 'act')}_${suffix}`;
  let idx = 1;
  while (true) {
    const rel = `${stem}_${idx++}.png`;
    const clashAct = curSpec && curSpec.actions.some(a => a.frames.some(fr => fr.file === rel));
    const clashBlob = curSpec && curSpec.blobMap instanceof Map
      && (curSpec.blobMap.has(rel) || curSpec.blobMap.has(rel.toLowerCase()));
    const diskRel = resolveDiskRelPath(curSpec, curVariant, rel);
    if (!clashAct && !clashBlob
      && !editedAssets.has(assetKey(curVariant, rel))
      && !pendingRawBlobs.has(rel) && !pendingRawBlobs.has(diskRel)) {
      return rel;
    }
  }
}

async function replaceCurrentImageFile(file) {
  blinkPreviewOn = true; // 新图/换图预览眨眼默认开启
  const act = curSpec && curSpec.actionMap.get(curActId);
  if (!act || !file) return;
  let decoded;
  try {
    decoded = await decodeBlobMedia(file, file.name);
  } catch (err) {
    return setToast('读取图片失败：' + (err.message || err), true);
  }
  if (!decoded || !decoded.frames.length) {
    return setToast('未能识别该图片格式或内容为空', true);
  }

  let rawList = await getRawActionMedia(curSpec, curVariant, act);
  if (act.frames.length === 1 && rawList.length > 1) {
    rawList = await ensureExpandedGifFrames(act, curVariant, rawList);
  }
  const safeIdx = Math.min(curFrameIdx, Math.max(0, act.frames.length - 1));
  const f = act.frames[safeIdx];
  if (!f) return;

  const prevRaw = rawList[Math.min(safeIdx, rawList.length - 1)];
  const prevEditedAsset = editedAssets.get(assetKey(curVariant, f.file));
  const prevSource = prevEditedAsset ? prevEditedAsset.canvas : (prevRaw ? prevRaw.source : null);
  const prevW = prevSource ? (prevSource.naturalWidth || prevSource.width || 0) : 0;
  const prevH = prevSource ? (prevSource.naturalHeight || prevSource.height || 0) : 0;
  let prevBounds = null;
  if (prevSource) {
    try { prevBounds = computeOpaqueBounds(prevSource); } catch (_) { prevBounds = null; }
  }
  const rawCanvas = sourceToCanvas(decoded.frames[0].source);
  let newBounds = null;
  try { newBounds = computeOpaqueBounds(rawCanvas); } catch (_) { newBounds = null; }
  // 换图统一规范化：先按包围盒相对位置继承旧坐标，再映射到 1036 方图坐标系
  const norm = normalizeImageCanvas(rawCanvas);
  const canvas = norm.canvas;
  const pngBytes = await canvasToPngBytes(canvas);
  const url = blobUrlFromBytes(pngBytes);

  const oldRel = f.file;
  const newRel = ensurePngExt(oldRel);
  const diskNew = ensurePngExt(resolveDiskRelPath(curSpec, curVariant, oldRel, prevRaw ? prevRaw.loadedUrl : ''));

  const backupPayload = {
    origRel: newRel,
    diskRelPath: diskNew,
    frames: [{ source: canvas, w: canvas.width, h: canvas.height, dur: f.dur || act.frameDur || 0.24 }]
  };
  rawSourceBackup.set(assetKey(curVariant, newRel), backupPayload);
  if (oldRel !== newRel) rawSourceBackup.delete(assetKey(curVariant, oldRel));

  frameMatteMap.delete(frameKey(curVariant, act.id, safeIdx));
  previewBlinkCache = { key: '', canvas: null };
  mattePreviewCache = { key: '', canvas: null };
  hoverSample = { key: '', canvas: null, data: null, w: 0, h: 0 };
  compareOriginal = false;

  const prevEdited = editedAssets.get(assetKey(curVariant, oldRel));
  if (prevEdited && prevEdited.thumbUrl) URL.revokeObjectURL(prevEdited.thumbUrl);
  if (oldRel !== newRel) editedAssets.delete(assetKey(curVariant, oldRel));

  editedAssets.set(assetKey(curVariant, newRel), {
    relFile: newRel,
    diskRelPath: diskNew,
    origRel: newRel,
    canvas,
    thumbUrl: url,
    pngBytes,
    savedToDisk: false,
    savedDraft: false
  });

  if (oldRel !== newRel) {
    f.file = newRel;
    if (curSpec.avatar === oldRel) curSpec.avatar = newRel;
  }
  if (curSpec.blobMap instanceof Map) {
    curSpec.blobMap.set(newRel, url);
    curSpec.blobMap.set(newRel.toLowerCase(), url);
    if (diskNew !== newRel) {
      curSpec.blobMap.set(diskNew, url);
      curSpec.blobMap.set(diskNew.toLowerCase(), url);
    }
  }
  if (curSpec.rawFileMap instanceof Map) {
    curSpec.rawFileMap.set(diskNew, pngBytes);
  }

  act.userEdited = true;
  let slot;
  if (prevW > 0 && prevH > 0) {
    const relMap = boundsRelativeMap(prevW, prevH, prevBounds, rawCanvas.width, rawCanvas.height, newBounds);
    const coordMap = composeCoordMap(relMap, { kx: norm.k, ky: norm.k, mapX: norm.mapX, mapY: norm.mapY });
    slot = applyCoordMapToFrame(act, safeIdx, curVariant, coordMap, prevW, prevH,
      NORMALIZED_EDGE, NORMALIZED_EDGE, { markNormalized: true });
  } else {
    slot = ensureWritableFrameParams(act, safeIdx, curVariant);
    const fit = computeAutoFit(canvas, curSpec.canvas);
    slot.ax = fit.ax; slot.ay = fit.ay; slot.s = fit.s;
    slot.coordSpace = [NORMALIZED_EDGE, NORMALIZED_EDGE];
    slot.refSize = [NORMALIZED_EDGE, NORMALIZED_EDGE];
    slot.noLegacyRef = true;
  }
  // 多变体：坐标系字段只写当前变体层，共享帧 refSize 不动，其他变体不漂移；
  // 单变体同步共享帧使清单自洽。
  if (curSpec.variants.length <= 1) {
    f.ax = slot.ax; f.ay = slot.ay; f.s = slot.s;
    f.coordSpace = [NORMALIZED_EDGE, NORMALIZED_EDGE];
    f.refSize = [NORMALIZED_EDGE, NORMALIZED_EDGE];
    f.noLegacyRef = true;
  }

  mediaCache.clear();
  if (matteOpen) loadMatteStateForCurrentFrame(canvas, false);
  else syncMatteStatusBadge();

  refreshFrameSelectorUI(act, act.frames.length);
  renderActionList();
  await syncInputs();
  await drawEditor();
  drawPreviews();
  markDirtyAndScheduleAutoSave({ historyKey: 'replace_img' });
  // 自动保存会清媒体缓存并 bump rev：保存落定后再重绘一次，
  // 避免闪屏后停留在空白/旧帧（drawEditor 本身离屏原子贴回、失败保留上一帧）
  setTimeout(() => { drawEditor(); drawPreviews(); }, 900);
  const multiTip = decoded.frames.length > 1 ? '（动图取首帧；如需追加全部帧请点「导入帧」）' : '';
  setToast(`已替换当前帧图片并规范化为 ${canvas.width}×${canvas.height}${multiTip}`);
}

async function importFramesToCurrentAction(fileList) {
  blinkPreviewOn = true; // 新图/换图预览眨眼默认开启
  const act = curSpec && curSpec.actionMap.get(curActId);
  if (!act) return;
  const files = Array.from(fileList || []).filter(f => IMAGE_EXT_RE.test(f.name));
  if (!files.length) return setToast('未选择 PNG / GIF / WebP / JPG 图片', true);

  let rawList = await getRawActionMedia(curSpec, curVariant, act);
  if (act.frames.length === 1 && rawList.length > 1) {
    rawList = await ensureExpandedGifFrames(act, curVariant, rawList);
  }
  const curParams = effectiveFrameParams(act, curFrameIdx, curVariant);
  const curRaw = rawList[Math.min(curFrameIdx, rawList.length - 1)];
  const curEdited = curRaw ? editedAssets.get(assetKey(curVariant, curRaw.relFile)) : null;
  const refSource = curEdited ? curEdited.canvas : (curRaw ? curRaw.source : null);
  const refW = refSource ? (refSource.naturalWidth || refSource.width || 0) : 0;
  const refH = refSource ? (refSource.naturalHeight || refSource.height || 0) : 0;
  let refB = null;
  try { if (refSource) refB = computeOpaqueBounds(refSource); } catch (_) { refB = null; }
  const refEyes = effectiveEyeFixedList(act, curFrameIdx, curVariant);
  const refMicro = effectiveMicroMotionCfg(act, curFrameIdx, curVariant);
  if (!(curSpec.blobMap instanceof Map)) curSpec.blobMap = new Map();

  const firstNewIdx = act.frames.length;
  let added = 0;
  for (const file of files) {
    let decoded = null;
    try { decoded = await decodeBlobMedia(file, file.name); } catch (_) { decoded = null; }
    if (!decoded || !decoded.frames.length) continue;
    for (const mf of decoded.frames) {
      const rawCanvas = sourceToCanvas(mf.source);
      let newB = null;
      try { newB = computeOpaqueBounds(rawCanvas); } catch (_) { newB = null; }
      const norm = normalizeImageCanvas(rawCanvas);
      const canvas = norm.canvas;
      const pngBytes = await canvasToPngBytes(canvas);
      const url = blobUrlFromBytes(pngBytes);
      const rel = allocUniqueActionFrameRel(act.id, 'imp');
      const diskRel = resolveDiskRelPath(curSpec, curVariant, rel);
      const frameIdx = act.frames.length;
      const dur = mf.dur || act.frameDur || 0.24;

      rawSourceBackup.set(assetKey(curVariant, rel), {
        origRel: rel,
        diskRelPath: diskRel,
        frames: [{ source: canvas, w: canvas.width, h: canvas.height, dur }]
      });
      editedAssets.set(assetKey(curVariant, rel), {
        relFile: rel,
        diskRelPath: diskRel,
        origRel: rel,
        canvas,
        thumbUrl: url,
        pngBytes,
        savedToDisk: false,
        savedDraft: false
      });
      curSpec.blobMap.set(rel, url);
      curSpec.blobMap.set(rel.toLowerCase(), url);
      if (diskRel !== rel) {
        curSpec.blobMap.set(diskRel, url);
        curSpec.blobMap.set(diskRel.toLowerCase(), url);
      }
      if (curSpec.rawFileMap instanceof Map) curSpec.rawFileMap.set(diskRel, pngBytes);

      let ax, ay, sVal, coordMap = null;
      if (refW > 0 && refH > 0) {
        const relMap = boundsRelativeMap(refW, refH, refB, rawCanvas.width, rawCanvas.height, newB);
        coordMap = composeCoordMap(relMap, { kx: norm.k, ky: norm.k, mapX: norm.mapX, mapY: norm.mapY });
        const refAx = Number.isFinite(curParams.ax) ? curParams.ax : refW * 0.5;
        const refAy = Number.isFinite(curParams.ay) ? curParams.ay : refH * 0.85;
        const refS = Number.isFinite(curParams.s) && curParams.s > 0 ? curParams.s : 1;
        ax = Math.round(coordMap.mapX(refAx));
        ay = Math.round(coordMap.mapY(refAy));
        sVal = clamp(Math.round(refS / Math.max(coordMap.kx, coordMap.ky) * 10000) / 10000, 0.01, 20);
      } else {
        const fit = computeAutoFit(canvas, curSpec.canvas);
        ax = fit.ax; ay = fit.ay; sVal = fit.s;
      }
      act.frames.push({
        file: rel, ax, ay, s: sVal, dur,
        coordSpace: [NORMALIZED_EDGE, NORMALIZED_EDGE],
        refSize: [NORMALIZED_EDGE, NORMALIZED_EDGE],
        noLegacyRef: true
      });
      const slot = ensureWritableFrameParams(act, frameIdx, curVariant);
      slot.ax = ax; slot.ay = ay; slot.s = sVal;
      slot.coordSpace = [NORMALIZED_EDGE, NORMALIZED_EDGE];
      slot.refSize = [NORMALIZED_EDGE, NORMALIZED_EDGE];
      slot.noLegacyRef = true;
      // 眼框/微动从参考帧按同一映射继承到新帧（逐帧表），不回落旧坐标系
      if (coordMap && Array.isArray(refEyes) && refEyes.length) {
        const eyeList = ensureEditableEyeList(act, frameIdx, curVariant, true);
        eyeList.length = 0;
        for (const eb of refEyes) {
          if (!Array.isArray(eb) || eb.length < 4) continue;
          const xs = [coordMap.mapX(eb[0]), coordMap.mapX(eb[2])];
          const ys = [coordMap.mapY(eb[1]), coordMap.mapY(eb[3])];
          const box = [Math.round(Math.min(...xs)), Math.round(Math.min(...ys)),
            Math.round(Math.max(...xs)), Math.round(Math.max(...ys))];
          const deg = eb.length >= 5 ? mapAngleDeg(eb[4], coordMap.kx, coordMap.ky) : 0;
          if (Math.abs(deg) >= 0.1) box.push(deg);
          eyeList.push(box);
        }
      }
      const refRegs = microRegionsOf(refMicro);
      if (coordMap && refRegs.length) {
        const microSlot = ensureEditableMicroCfg(act, frameIdx, curVariant, true);
        microSlot.regions = refRegs.map(reg => {
          const xs = [coordMap.mapX(reg.box[0] * refW) / NORMALIZED_EDGE,
            coordMap.mapX(reg.box[2] * refW) / NORMALIZED_EDGE];
          const ys = [coordMap.mapY(reg.box[1] * refH) / NORMALIZED_EDGE,
            coordMap.mapY(reg.box[3] * refH) / NORMALIZED_EDGE];
          return {
            ...reg,
            angle: mapAngleDeg(reg.angle, coordMap.kx, coordMap.ky),
            box: [Math.round(Math.min(...xs) * 1000) / 1000, Math.round(Math.min(...ys) * 1000) / 1000,
              Math.round(Math.max(...xs) * 1000) / 1000, Math.round(Math.max(...ys) * 1000) / 1000]
          };
        });
        microSlot.enabled = refMicro.enabled !== false;
        syncMicroCompat(microSlot);
      }
      added++;
    }
  }
  if (!added) return setToast('所选图片解码失败，未导入任何帧', true);

  act.userEdited = true;
  curFrameIdx = firstNewIdx;
  previewBlinkCache = { key: '', canvas: null };
  mattePreviewCache = { key: '', canvas: null };
  mediaCache.clear();
  refreshFrameSelectorUI(act, act.frames.length);
  if (matteOpen) {
    const newRaw = await getRawActionMedia(curSpec, curVariant, act);
    const mf = newRaw[Math.min(curFrameIdx, newRaw.length - 1)];
    loadMatteStateForCurrentFrame(mf ? mf.source : null, false);
  } else {
    syncMatteStatusBadge();
  }
  renderActionList();
  await syncInputs();
  await drawEditor();
  drawPreviews();
  markDirtyAndScheduleAutoSave({ historyKey: 'import_frames' });
  setToast(`已向「${act.label}」导入 ${added} 帧图片`);
}


// 帧排序/删除时同步全部逐帧数据：skinOverrides 帧参数/眼框/微动、
// 共享 blink/effects 逐帧表、frameKeys、投掷发射帧、抠图状态键。
function remapFrameIndexList(list, order) {
  if (!Array.isArray(list)) return list;
  return order.map(oldIdx => (oldIdx >= 0 && oldIdx < list.length ? list[oldIdx] : null));
}
function applyFrameOrder(act, order) {
  // order[newIdx] = oldIdx
  const oldFrames = act.frames.slice();
  act.frames = order.map(i => oldFrames[i]);
  if (act.skinOverrides && typeof act.skinOverrides === 'object') {
    for (const ov of Object.values(act.skinOverrides)) {
      if (!ov || typeof ov !== 'object') continue;
      const paramKeys = ['ax', 'ay', 's', 'rot', 'flipX', 'flipY', 'noLegacyRef', 'refSize', 'coordSpace'];
      const perFrame = oldFrames.map((_, i) => {
        if (i === 0) {
          const picked = {};
          for (const k of paramKeys) if (k in ov) picked[k] = ov[k];
          return Object.keys(picked).length ? picked : null;
        }
        return Array.isArray(ov.frames) && ov.frames[i] ? ov.frames[i] : null;
      });
      const nextPer = remapFrameIndexList(perFrame, order);
      for (const k of paramKeys) delete ov[k];
      if (nextPer[0]) Object.assign(ov, nextPer[0]);
      const rest = nextPer.map((x, i) => (i === 0 ? null : x));
      if (rest.some(Boolean)) ov.frames = rest; else delete ov.frames;
      if (ov.blink && Array.isArray(ov.blink.eyeFixedList)) {
        ov.blink.eyeFixedList = remapFrameIndexList(ov.blink.eyeFixedList, order);
      }
      if (ov.microMotion && Array.isArray(ov.microMotion.list)) {
        ov.microMotion.list = remapFrameIndexList(ov.microMotion.list, order);
      }
    }
  }
  if (act.blink && Array.isArray(act.blink.eyeFixedList)) {
    act.blink.eyeFixedList = remapFrameIndexList(act.blink.eyeFixedList, order);
  }
  if (act.blink && Array.isArray(act.blink.frameKeys)) {
    act.blink.frameKeys = remapFrameIndexList(act.blink.frameKeys, order);
  }
  const mm = act.effects && act.effects.microMotion;
  if (mm && Array.isArray(mm.list)) mm.list = remapFrameIndexList(mm.list, order);
  if (mm && Array.isArray(mm.frameKeys)) mm.frameKeys = remapFrameIndexList(mm.frameKeys, order);
  if (act.projectile && Number.isFinite(act.projectile.launchFrame)) {
    const nextLaunch = order.indexOf(act.projectile.launchFrame);
    act.projectile.launchFrame = nextLaunch >= 0 ? nextLaunch : 0;
  }
  // frameMatteMap 键按新序重排（删除时 order 不含被删帧，其状态一并丢弃）
  const matteEntries = [];
  for (const [k, v] of Array.from(frameMatteMap.entries())) {
    const parts = k.split('::');
    if (parts.length >= 3 && parts[1] === act.id) {
      matteEntries.push({ variant: parts[0], oldIdx: Number(parts[2]), v });
      frameMatteMap.delete(k);
    }
  }
  for (const e of matteEntries) {
    const newIdx = order.indexOf(e.oldIdx);
    if (newIdx >= 0) frameMatteMap.set(frameKey(e.variant, act.id, newIdx), e.v);
  }
  for (const k of Array.from(inferredRefMap.keys())) {
    const parts = k.split('|');
    if (parts[1] === act.id) inferredRefMap.delete(k);
  }
  act.userEdited = true;
}
function moveFrame(act, from, to) {
  if (!act || from === to || from < 0 || to < 0 || from >= act.frames.length || to >= act.frames.length) return false;
  const order = act.frames.map((_, i) => i);
  const [moved] = order.splice(from, 1);
  order.splice(to, 0, moved);
  applyFrameOrder(act, order);
  if (curFrameIdx === from) curFrameIdx = to;
  else if (from < curFrameIdx && to >= curFrameIdx) curFrameIdx -= 1;
  else if (from > curFrameIdx && to <= curFrameIdx) curFrameIdx += 1;
  return true;
}
function deleteFrameAt(act, delIdx) {
  if (!act || act.frames.length <= 1 || delIdx < 0 || delIdx >= act.frames.length) return null;
  const removed = act.frames[delIdx];
  const order = act.frames.map((_, i) => i).filter(i => i !== delIdx);
  applyFrameOrder(act, order);
  if (curSpec.avatar === removed.file && !act.frames.some(fr => fr.file === removed.file)) {
    curSpec.avatar = act.frames[0] ? act.frames[0].file : curSpec.avatar;
  }
  if (curFrameIdx > delIdx) curFrameIdx -= 1;
  curFrameIdx = clamp(curFrameIdx, 0, act.frames.length - 1);
  return removed;
}

async function deleteCurrentFrame() {
  const act = curSpec && curSpec.actionMap.get(curActId);
  if (!act) return;
  let rawList = await getRawActionMedia(curSpec, curVariant, act);
  if (act.frames.length === 1 && rawList.length > 1) {
    rawList = await ensureExpandedGifFrames(act, curVariant, rawList);
  }
  if (act.frames.length <= 1) return setToast('单帧动作不可删除最后一帧', true);

  const delIdx = clamp(curFrameIdx, 0, act.frames.length - 1);
  const removed = deleteFrameAt(act, delIdx);
  act.userEdited = true;
  previewBlinkCache = { key: '', canvas: null };
  mattePreviewCache = { key: '', canvas: null };
  mediaCache.clear();
  refreshFrameSelectorUI(act, act.frames.length);
  if (matteOpen) {
    const newRaw = await getRawActionMedia(curSpec, curVariant, act);
    const mf = newRaw[Math.min(curFrameIdx, newRaw.length - 1)];
    loadMatteStateForCurrentFrame(mf ? mf.source : null, false);
  }
  renderActionList();
  await syncInputs();
  await drawEditor();
  drawPreviews();
  markDirtyAndScheduleAutoSave();
  setToast(`已删除第 ${delIdx + 1} 帧`);
}

async function exportCurrentImage() {
  const act = curSpec && curSpec.actionMap.get(curActId);
  if (!act) return;
  const wasCompare = compareOriginal;
  compareOriginal = false;
  const media = await getActionMedia(curSpec, curVariant, act, true);
  compareOriginal = wasCompare;
  const mf = media[Math.min(curFrameIdx, media.length - 1)];
  if (!mf) return setToast('当前帧没有可导出的图片', true);
  try {
    const rawList = (matteOpen && matteState.previewActive)
      ? await getRawActionMedia(curSpec, curVariant, act).catch(() => [])
      : [];
    const rawItem = rawList.length ? rawList[Math.min(curFrameIdx, rawList.length - 1)] : null;
    const canvas = (matteOpen && matteState.previewActive && rawItem && rawItem.source)
      ? removeBackground(rawItem.source, getMatteConfigForFrame(curVariant, act.id, curFrameIdx, rawItem.source))
      : ((matteOpen && matteState.previewActive && mattePreviewCache.canvas)
        ? mattePreviewCache.canvas
        : sourceToCanvas(mf.source));
    const pngBytes = await canvasToPngBytes(canvas);
    const defName = `${sanitizeId(curSpec.id, 'char')}_${sanitizeId(act.id, 'act')}_f${curFrameIdx + 1}.png`;
    const res = await saveFileWithDialog({
      defaultName: defName,
      filterName: 'PNG 图片',
      filterExts: ['png'],
      mimeType: 'image/png',
      bytesOrBlob: pngBytes
    });
    if (res && res.saved) {
      setToast(`已导出当前图片：${res.path}`);
    }
  } catch (err) {
    setToast('导出当前图片失败：' + (err.message || err), true);
  }
}

if ($('btnReplaceImg') && $('inReplaceImg')) {
  $('btnReplaceImg').onclick = () => $('inReplaceImg').click();
  $('inReplaceImg').onchange = async e => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (file) {
      await replaceCurrentImageFile(file);
      if ($('actionPropsModal') && !$('actionPropsModal').hidden) refreshActionPropsMediaUI();
    }
  };
}
if ($('btnImportFrame') && $('inImportFrameImgs')) {
  $('btnImportFrame').onclick = () => $('inImportFrameImgs').click();
  $('inImportFrameImgs').onchange = async e => {
    const files = e.target.files;
    await importFramesToCurrentAction(files);
    if ($('actionPropsModal') && !$('actionPropsModal').hidden) refreshActionPropsMediaUI();
    e.target.value = '';
  };
}
if ($('btnDelFrame')) $('btnDelFrame').onclick = deleteCurrentFrame;
if ($('btnExportCurImg')) $('btnExportCurImg').onclick = exportCurrentImage;

function setActiveBoxAngle(degVal) {
  const act = curSpec && curSpec.actionMap.get(curActId);
  if (!act) return;
  const deg = normDeg(degVal);
  let target = selectedBox;
  const fixed = effectiveEyeFixedList(act, curFrameIdx);
  const mmEff = effectiveMicroMotionCfg(act, curFrameIdx);
  if (!target) {
    if (editMode === 'eyes' && Array.isArray(fixed) && fixed.length) {
      target = { kind: 'eye', index: fixed.length - 1 };
    } else if (microRegionsOf(mmEff).length) {
      target = { kind: 'micro', index: 0 };
    }
  }
  if (!target) return;
  act.userEdited = true;
  if (target.kind === 'micro') {
    const slot = ensureEditableMicroCfg(act, curFrameIdx);
    const reg = slot.regions[target.index || 0];
    if (reg) reg.angle = deg;
    syncMicroCompat(slot);
  } else if (target.kind === 'eye') {
    const list = ensureEditableEyeList(act, curFrameIdx);
    if (!list || !list[target.index]) return;
    const b = list[target.index].slice(0, 4);
    if (Math.abs(deg) >= 0.1) b.push(deg);
    list[target.index] = b;
    previewBlinkCache = { key: '', canvas: null };
  }
  syncBoxAngleUI();
  updateExportBox();
  drawEditor();
  drawPreviews();
  markDirtyAndScheduleAutoSave({ historyKey: 'box_angle' });
}

function deleteSelectedBox() {
  const act = curSpec && curSpec.actionMap.get(curActId);
  if (!act || !selectedBox) return false;
  act.userEdited = true;
  if (selectedBox.kind === 'micro') {
    const slot = ensureEditableMicroCfg(act, curFrameIdx);
    slot.regions.splice(selectedBox.index || 0, 1);
    if (!slot.regions.length) variantOverride(act, true).microMotion = { enabled: false };
    else { slot.enabled = slot.regions.some(r => r.enabled !== false); syncMicroCompat(slot); }
    setToast('已删除该微动选区');
  } else if (selectedBox.kind === 'eye') {
    const list = ensureEditableEyeList(act, curFrameIdx);
    if (!Array.isArray(list)) return false;
    list.splice(selectedBox.index, 1);
    if (!list.length) variantOverride(act, true).blink = { mode: 'off', userEdited: true };
    previewBlinkCache = { key: '', canvas: null };
    setToast('已删除该眼睛选区');
  } else {
    return false;
  }
  selectedBox = null;
  syncMicroInputs();
  updateExportBox();
  drawEditor();
  drawPreviews();
  markDirtyAndScheduleAutoSave();
  return true;
}

$('modeAnchor').onclick = () => setEditMode('anchor');
$('modeGrab').onclick = () => setEditMode('grab');
$('modeMicro').onclick = () => setEditMode('micro');
$('modeEyes').onclick = () => setEditMode('eyes');
if ($('inBoxAngle')) {
  $('inBoxAngle').addEventListener('input', () => setActiveBoxAngle($('inBoxAngle').value));
  $('inBoxAngle').addEventListener('change', () => setActiveBoxAngle($('inBoxAngle').value));
}
if ($('btnBoxAngle0')) $('btnBoxAngle0').onclick = () => setActiveBoxAngle(0);
if ($('btnDelSelBox')) $('btnDelSelBox').onclick = () => deleteSelectedBox();
if ($('btnUndo')) $('btnUndo').onclick = () => performUndo();
if ($('btnRedo')) $('btnRedo').onclick = () => performRedo();
if ($('btnResetBuiltin')) {
  $('btnResetBuiltin').onclick = () => {
    if (!curSpec || !curSpec.builtin || !bridge.isDesktop()) return;
    openConfirmDialog({
      title: '恢复原装大壮默认',
      html: '确定清除已保存的原装大壮自定义覆盖（锚点、抠图与新增动作）并恢复为安装包默认版本吗？',
      async onConfirm() {
        try {
          await bridge.resetBuiltinCharacter();
          await registry.refresh();
          mediaCache.clear();
          loadCharacterSpec(registry.get('dazhuang'), null, 'dazhuang');
          setToast('已恢复原装大壮默认设置');
        } catch (err) {
          setToast('恢复失败：' + (err.message || err), true);
        }
      }
    });
  };
}
for (const id of ['chkMicroOn', 'microMode', 'microAmp', 'microPeriod',
  'chkBlinkOn', 'blinkGapMin', 'blinkGapMax', 'blinkDurMin', 'blinkDurMax']) {
  $(id).addEventListener('change', () => applyMicroInputs());
}
$('btnClearMicro').onclick = () => {
  const act = curSpec && curSpec.actionMap.get(curActId);
  if (!act || !act.effects) return;
  variantOverride(act, true).microMotion = { enabled: false };
  if (selectedBox && selectedBox.kind === 'micro') selectedBox = null;
  syncMicroInputs();
  updateExportBox();
  drawEditor();
  markDirtyAndScheduleAutoSave();
  setToast('已清除微动区域');
};
$('btnClearEyes').onclick = () => {
  const act = curSpec && curSpec.actionMap.get(curActId);
  if (!act) return;
  variantOverride(act, true).blink = { mode: 'off', userEdited: true };
  if (selectedBox && selectedBox.kind === 'eye') selectedBox = null;
  previewBlinkCache = { key: '', canvas: null };
  syncMicroInputs();
  updateExportBox();
  drawEditor();
  markDirtyAndScheduleAutoSave();
  setToast('已清除眼睛范围，恢复自动找眼');
};
$('btnClearGrab').onclick = () => {
  const act = curSpec.actionMap.get(curActId);
  if (act) {
    setWritableGrabPoint(act, null);
    setEditMode('anchor');
    drawEditor();
    markDirtyAndScheduleAutoSave();
    setToast('已清除抓点');
  }
};

$('tabSeat').onclick = () => {
  pendingPrevZoomAnchor = null;
  previewTab = 'seat';
  $('tabSeat').classList.add('active');
  $('tabGrid').classList.remove('active');
  $('seatCanvas').style.display = 'block';
  $('gridCanvas').style.display = 'none';
  $('seatOpts').style.display = 'flex';
  drawPreviews();
};
$('tabGrid').onclick = () => {
  pendingPrevZoomAnchor = null;
  previewTab = 'grid';
  $('tabGrid').classList.add('active');
  $('tabSeat').classList.remove('active');
  $('seatCanvas').style.display = 'none';
  $('gridCanvas').style.display = 'block';
  $('seatOpts').style.display = 'none';
  drawPreviews();
};

$('btnGhost').onclick = () => {
  ghostOn = !ghostOn;
  $('btnGhost').classList.toggle('active', ghostOn);
  drawSeatPreview();
};
$('btnAnim').onclick = () => {
  animOn = !animOn;
  $('btnAnim').classList.toggle('active', animOn);
  drawSeatPreview();
};
$('btnCycle').onclick = () => {
  if (cycleTimer) {
    clearInterval(cycleTimer); cycleTimer = null;
    $('btnCycle').classList.remove('active');
    return;
  }
  $('btnCycle').classList.add('active');
  cycleTimer = setInterval(() => {
    const idx = (curSpec.actions.findIndex(a => a.id === curActId) + 1) % curSpec.actions.length;
    selectAction(curSpec.actions[idx].id);
  }, 950);
};

$('charSelect').onchange = async () => {
  const id = $('charSelect').value;
  if (isDirty() && canAutoSaveNow()) {
    await saveAllChanges({ manual: false, silent: true });
  }
  if (sessionChars.has(id)) {
    loadCharacterSpec(sessionChars.get(id).spec, null, id);
  } else {
    loadCharacterSpec(registry.get(id), null, id);
  }
};

$('varSelect').onchange = async () => {
  curVariant = $('varSelect').value;
  compareOriginal = false;
  mattePreviewCache = { key: '', canvas: null };
  hoverSample = { key: '', canvas: null, data: null, w: 0, h: 0 };
  renderActionList();
  await selectAction(curActId, false);
};

function openConfirmDialog({ title, html, onConfirm }) {
  $('confirmTitle').textContent = title || '确认操作';
  $('confirmMsg').innerHTML = html || '';
  $('confirmModal').hidden = false;
  const close = () => { $('confirmModal').hidden = true; };
  $('btnConfirmCancel').onclick = close;
  $('btnConfirmCloseX').onclick = close;
  $('confirmModal').onclick = e => { if (e.target === $('confirmModal')) close(); };
  $('btnConfirmOk').onclick = async () => {
    close();
    if (onConfirm) await onConfirm();
  };
}

function openRenameDialog() {
  if (!canModifyCurCharMeta()) return setToast('内置「大壮」不可重命名', true);
  const inp = $('renameInput');
  const errEl = $('renameErr');
  errEl.textContent = '';
  inp.value = curSpec.name || '';
  $('renameModal').hidden = false;
  inp.focus();
  inp.select();
  const close = () => { $('renameModal').hidden = true; };
  const submit = async () => {
    const nextName = inp.value.trim();
    if (!nextName) { errEl.textContent = '角色名称不能为空'; return; }
    if (isReservedName(nextName)) { errEl.textContent = '不能与内置角色“大壮”重名，请换一个名称'; return; }
    const taken = collectUsedCharNames(curSpec.installed ? curSpec.id : curSessionKey);
    if (taken.has(nextName.toLowerCase())) {
      errEl.textContent = `已存在名为“${nextName}”的角色，请换一个名称`;
      return;
    }
    if (nextName === curSpec.name) { close(); return; }
    try {
      if (curSpec.installed && bridge.isDesktop()) {
        const entry = await bridge.renameCharacter(curSpec.id, nextName);
        curSpec.name = nextName;
        if (curSpec.raw) curSpec.raw.name = nextName;
        curSpec.rev = (entry && entry.rev) || (curSpec.rev + 1);
        lastSavedManifestJson = JSON.stringify(buildExportManifest());
        initialSpecJson = lastSavedManifestJson;
        await registry.refresh();
        renderSourceSelectors();
        updateExportBox();
        updateSaveUI();
      } else {
        curSpec.name = nextName;
        if (curSpec.raw) curSpec.raw.name = nextName;
        if (sessionChars.has(curSessionKey)) {
          const item = sessionChars.get(curSessionKey);
          const tag = item.label.match(/（[^）]+）$/)?.[0] || '（临时）';
          item.label = `${nextName}${tag}`;
          item.spec.name = nextName;
        }
        renderSourceSelectors();
        markDirtyAndScheduleAutoSave();
      }
      close();
      setToast(`已重命名为「${nextName}」`);
    } catch (err) {
      errEl.textContent = String(err.message || err);
    }
  };
  $('btnRenameCancel').onclick = close;
  $('btnRenameCloseX').onclick = close;
  $('renameModal').onclick = e => { if (e.target === $('renameModal')) close(); };
  $('btnRenameOk').onclick = submit;
  inp.onkeydown = e => {
    if (e.key === 'Enter') { e.preventDefault(); submit(); }
    else if (e.key === 'Escape') { e.preventDefault(); close(); }
  };
}

function deleteCurrentCharacter() {
  if (!canModifyCurCharMeta()) return setToast('内置「大壮」不可删除', true);
  const targetName = curSpec.name || curSpec.id;
  const targetId = curSpec.id;
  const targetSession = curSessionKey;
  const isDisk = !!curSpec.installed && bridge.isDesktop();
  openConfirmDialog({
    title: '删除自定义角色',
    html: isDisk
      ? `确定删除已安装角色「<b>${escHtml(targetName)}</b>」吗？该角色目录与素材将从磁盘永久移除。`
      : `确定移除导入的临时角色「<b>${escHtml(targetName)}</b>」吗？将释放其本地缓存并切回内置大壮。`,
    async onConfirm() {
      try {
        if (isDisk) {
          await bridge.deleteCharacter(targetId);
          await registry.refresh();
        }
        if (curSpec && curSpec.blobMap instanceof Map) {
          for (const u of new Set(curSpec.blobMap.values())) {
            if (typeof u === 'string' && u.startsWith('blob:')) URL.revokeObjectURL(u);
          }
        }
        sessionChars.delete(targetSession);
        try { localStorage.removeItem('deskboy.calibrator.draft.' + targetSession); } catch (_) {}
        try { localStorage.removeItem('deskboy.calibrator.draft.' + targetId); } catch (_) {}
        mediaCache.clear();
        loadCharacterSpec(registry.get('dazhuang'), null, 'dazhuang');
        setToast(`已${isDisk ? '删除' : '移除'}角色「${targetName}」`);
      } catch (err) {
        setToast('删除失败：' + (err.message || err), true);
      }
    }
  });
}

async function importZipFile(file) {
  const entries = await parseZipBlob(file);
  const name = file.name.replace(/\.(zip|deskboy)$/i, '');
  const spec = await buildSpecFromVirtualFiles(entries, name);
  loadCharacterSpec(spec, `${spec.name}（ZIP）`, spec.id);
  const tip = spec._notice
    ? `已载入 ZIP「${spec.name}」（${spec.actions.length} 动作）· ${spec._notice}`
    : `已载入 ZIP「${spec.name}」（${spec.actions.length} 个动作）`;
  setToast(tip);
}

function fileStemLower(relPath) {
  return String(relPath || '').replace(/\\/g, '/').split('/').pop().replace(/\.[^.]+$/, '').toLowerCase();
}

async function applyImportedJson(parsed) {
  if (!parsed || typeof parsed !== 'object') throw new Error('JSON 内容不是有效对象');
  delete parsed.builtin;

  if (parsed.POSE_LAYOUT) {
    if (parsed.POSE_CANVAS && typeof parsed.POSE_CANVAS === 'object') {
      const pc = parsed.POSE_CANVAS;
      if (Number.isFinite(Number(pc.W || pc.width))) curSpec.canvas.width = Math.max(64, Math.round(Number(pc.W || pc.width)));
      if (Number.isFinite(Number(pc.H || pc.height))) curSpec.canvas.height = Math.max(64, Math.round(Number(pc.H || pc.height)));
      if (Number.isFinite(Number(pc.anchorX))) curSpec.canvas.anchorX = Math.round(Number(pc.anchorX));
      if (Number.isFinite(Number(pc.anchorY))) curSpec.canvas.anchorY = Math.round(Number(pc.anchorY));
    }
    let matched = 0;
    for (const act of curSpec.actions) {
      const hit = parsed.POSE_LAYOUT[act.id];
      if (hit && Number.isFinite(hit.ax) && Number.isFinite(hit.ay)) {
        act.frames[0].ax = Math.round(hit.ax);
        act.frames[0].ay = Math.round(hit.ay);
        if (Number.isFinite(hit.s) && hit.s > 0) act.frames[0].s = Number(hit.s);
        matched++;
      }
    }
    if (curSpec.actionMap.has('sock')) {
      const sockAct = curSpec.actionMap.get('sock');
      for (let i = 0; i < sockAct.frames.length; i++) {
        const hit = parsed.POSE_LAYOUT[`sock${i + 1}`];
        if (hit && Number.isFinite(hit.ax) && Number.isFinite(hit.ay)) {
          sockAct.frames[i].ax = Math.round(hit.ax);
          sockAct.frames[i].ay = Math.round(hit.ay);
          if (Number.isFinite(hit.s) && hit.s > 0) sockAct.frames[i].s = Number(hit.s);
        }
      }
    }
    if (curSpec.actionMap.has('music')) {
      const mAct = curSpec.actionMap.get('music');
      ['music', 'music2', 'music3', 'music2'].forEach((k, i) => {
        const hit = parsed.POSE_LAYOUT[k];
        if (hit && mAct.frames[i] && Number.isFinite(hit.ax) && Number.isFinite(hit.ay)) {
          mAct.frames[i].ax = Math.round(hit.ax);
          mAct.frames[i].ay = Math.round(hit.ay);
          if (Number.isFinite(hit.s) && hit.s > 0) mAct.frames[i].s = Number(hit.s);
        }
      });
    }
    if (parsed.STRUGGLE_GRAB && curSpec.actionMap.has('struggle')) {
      curSpec.actionMap.get('struggle').grabPoint = {
        x: Math.round(parsed.STRUGGLE_GRAB.x),
        y: Math.round(parsed.STRUGGLE_GRAB.y)
      };
    }
    syncCanvasInputs();
    renderActionList();
    await selectAction(curActId, false);
    markDirtyAndScheduleAutoSave();
    setToast(`已导入旧版 POSE_LAYOUT（匹配 ${matched} 个动作）`);
    return;
  }

  const incoming = normalizeManifest(parsed, {
    id: curSpec.id,
    rev: curSpec.rev,
    installed: curSpec.installed,
    isBuiltin: curSpec.builtin,
    hasOverride: curSpec.hasOverride,
    baseUrl: curSpec.baseUrl,
    blobMap: curSpec.blobMap,
    rawFileMap: curSpec.rawFileMap
  });
  mergeManifestExtras(incoming, parsed);
  if (!incoming.actions.length) throw new Error('JSON 中缺少有效的 actions 数组');

  // 将导入的画布、绑定与动作参数精确套用到当前角色（保留本地可用素材路径与 blobMap）
  curSpec.canvas = { ...incoming.canvas };
  if (Number.isFinite(incoming.defaultScale) && incoming.defaultScale > 0) {
    curSpec.defaultScale = incoming.defaultScale;
  }
  if (incoming.defaultAction && curSpec.actionMap.has(incoming.defaultAction)) {
    curSpec.defaultAction = incoming.defaultAction;
  }
  for (const [slot, target] of Object.entries(incoming.bindings || {})) {
    if (target && curSpec.actionMap.has(target)) curSpec.bindings[slot] = target;
  }

  const inById = incoming.actionMap;
  const inByStem = new Map();
  for (const ia of incoming.actions) {
    const f0 = ia.frames[0];
    if (f0) inByStem.set(fileStemLower(f0.file), ia);
  }

  let matched = 0;
  let refSizeChanged = false;
  for (const curAct of curSpec.actions) {
    const inAct = inById.get(curAct.id)
      || (curAct.frames[0] ? inByStem.get(fileStemLower(curAct.frames[0].file)) : null);
    if (!inAct) continue;
    matched++;
    if (inAct.label) curAct.label = inAct.label;
    if (inAct.category) curAct.category = inAct.category;
    if (inAct.playback) curAct.playback = inAct.playback;
    if (Number.isFinite(inAct.frameDur)) curAct.frameDur = inAct.frameDur;
    if (Array.isArray(inAct.dwell) && inAct.dwell.length >= 2) curAct.dwell = inAct.dwell.slice();
    curAct.grabPoint = inAct.grabPoint ? { ...inAct.grabPoint } : null;
    curAct.legacyVariantId = inAct.legacyVariantId || null;
    curAct.userEdited = !!inAct.userEdited;
    curAct.skinOverrides = inAct.skinOverrides
      ? JSON.parse(JSON.stringify(inAct.skinOverrides)) : null;
    if (inAct.effects && typeof inAct.effects === 'object') curAct.effects = { ...inAct.effects };
    if (inAct.blink && typeof inAct.blink === 'object') {
      curAct.blink = {
        ...inAct.blink,
        ...(curAct.blink && curAct.blink.closedFile && !inAct.blink.closedFile ? { closedFile: curAct.blink.closedFile } : {})
      };
    }

    for (let i = 0; i < curAct.frames.length; i++) {
      const cf = curAct.frames[i];
      const cfStem = fileStemLower(cf.file);
      const inf = inAct.frames.find(x => fileStemLower(x.file) === cfStem)
        || inAct.frames[Math.min(i, inAct.frames.length - 1)];
      if (!inf) continue;
      const oldRef = JSON.stringify(cf.refSize || null);
      const nextRef = inf.refSize ? inf.refSize.slice() : null;
      if (oldRef !== JSON.stringify(nextRef)) {
        refSizeChanged = true;
        rawSourceBackup.delete(assetKey(curVariant, cf.file));
      }
      cf.ax = inf.ax;
      cf.ay = inf.ay;
      cf.s = inf.s;
      if (Number.isFinite(inf.dur)) cf.dur = inf.dur;
      cf.refSize = nextRef;
      cf.coordSpace = Array.isArray(inf.coordSpace) ? inf.coordSpace.slice(0, 2) : (nextRef ? nextRef.slice() : null);
      if (inf.noLegacyRef) cf.noLegacyRef = true; else delete cf.noLegacyRef;
      if (Number(inf.rot)) cf.rot = Number(inf.rot); else delete cf.rot;
      if (inf.flipX) cf.flipX = true; else delete cf.flipX;
      if (inf.flipY) cf.flipY = true; else delete cf.flipY;
    }
  }
  if (refSizeChanged) mediaCache.clear();
  // 导入清单的动作顺序与 loop 一并套用
  const inOrder = incoming.actions.map(a => a.id).filter(id => curSpec.actionMap.has(id));
  if (inOrder.length) {
    const rank = new Map(inOrder.map((id, i) => [id, i]));
    curSpec.actions = curSpec.actions.slice().sort((a, b) =>
      (rank.has(a.id) ? rank.get(a.id) : 1e9) - (rank.has(b.id) ? rank.get(b.id) : 1e9));
    curSpec.actionMap = new Map(curSpec.actions.map(a => [a.id, a]));
  }
  if (Array.isArray(incoming.loop)) curSpec.loop = incoming.loop.slice();
  previewGeomCache.clear();
  syncCanvasInputs();
  renderActionList();
  await selectAction(curActId, false);
  markDirtyAndScheduleAutoSave();
  setToast(`已导入 JSON：成功匹配并更新 ${matched}/${curSpec.actions.length} 个动作参数`);
}

function openNewCharDialog() {
  if (!bridge.isDesktop()) return setToast('仅桌面端支持新增本地角色', true);
  const inp = $('newCharInput');
  const errEl = $('newCharErr');
  const okBtn = $('btnNewCharOk');
  const modal = $('newCharModal');
  if (!inp || !errEl || !okBtn || !modal) return;
  errEl.textContent = '';
  inp.value = '';
  okBtn.disabled = false;
  modal.hidden = false;
  inp.focus();
  const close = () => { modal.hidden = true; };
  const submit = async () => {
    const name = inp.value.trim();
    if (!name) { errEl.textContent = '角色名称不能为空'; return; }
    if (isReservedName(name)) { errEl.textContent = '不能与内置角色“大壮”重名，请换一个名称'; return; }
    const taken = collectUsedCharNames(null);
    if (taken.has(name.toLowerCase())) {
      errEl.textContent = `已存在名为“${name}”的角色，请换一个名称`;
      return;
    }
    okBtn.disabled = true;
    try {
      const entry = await bridge.createCharacter(name);
      if (!entry) { okBtn.disabled = false; return; }
      close();
      await registry.refresh();
      const target = registry.get(entry.id);
      if (target) loadCharacterSpec(target, null, entry.id);
      setToast(`已新增角色「${entry.name || name}」${entry.notice ? `（${entry.notice}）` : ''}`);
    } catch (err) {
      okBtn.disabled = false;
      errEl.textContent = String(err || '创建失败');
    }
  };
  okBtn.onclick = submit;
  if ($('btnNewCharCancel')) $('btnNewCharCancel').onclick = close;
  if ($('btnNewCharCloseX')) $('btnNewCharCloseX').onclick = close;
  modal.onclick = e => { if (e.target === modal) close(); };
  inp.onkeydown = e => {
    if (e.key === 'Enter') { e.preventDefault(); submit(); }
    else if (e.key === 'Escape') { e.preventDefault(); close(); }
  };
}

if ($('btnRenameChar')) $('btnRenameChar').onclick = openRenameDialog;
if ($('btnNewChar')) $('btnNewChar').onclick = openNewCharDialog;
if ($('btnDeleteChar')) $('btnDeleteChar').onclick = deleteCurrentCharacter;
if ($('btnGuide')) $('btnGuide').onclick = () => { $('guideModal').hidden = false; };
if ($('btnGuideClose')) $('btnGuideClose').onclick = () => { $('guideModal').hidden = true; };
if ($('btnGuideCloseX')) $('btnGuideCloseX').onclick = () => { $('guideModal').hidden = true; };
if ($('guideModal')) $('guideModal').onclick = e => { if (e.target === $('guideModal')) $('guideModal').hidden = true; };

$('btnPickDir').onclick = () => $('inDir').click();
$('inDir').onchange = async e => {
  const files = Array.from(e.target.files || []);
  e.target.value = '';
  if (!files.length) return;
  try {
    const firstRel = files[0].webkitRelativePath || files[0].name;
    const folderName = firstRel.includes('/') ? firstRel.split('/')[0] : 'custom';
    const spec = await buildSpecFromVirtualFiles(
      files.map(f => ({ path: f.webkitRelativePath || f.name, file: f })),
      folderName
    );
    loadCharacterSpec(spec, `${spec.name}（本地目录）`, spec.id);
    const tip = spec._notice
      ? `已载入本地目录「${spec.name}」（${spec.actions.length} 动作）· ${spec._notice}`
      : `已载入本地目录「${spec.name}」（${spec.actions.length} 个动作）`;
    setToast(tip);
  } catch (err) {
    setToast('导入目录失败：' + err.message, true);
  }
};

$('btnPickZip').onclick = () => $('inZip').click();
$('inZip').onchange = async e => {
  const file = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    await importZipFile(file);
  } catch (err) {
    setToast('解析 ZIP 失败：' + err.message, true);
  }
};

if ($('btnImportJson')) $('btnImportJson').onclick = () => $('inJson').click();
if ($('inJson')) $('inJson').onchange = async e => {
  const file = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    await applyImportedJson(parsed);
  } catch (err) {
    setToast('导入 JSON 失败：' + err.message, true);
  }
};

$('btnPickImgs').onclick = () => $('inImgs').click();
$('inImgs').onchange = async e => {
  const files = e.target.files;
  await appendPickedImageFiles(files);
  e.target.value = '';
};

const wrap = $('canvasWrap');
wrap.addEventListener('dragover', e => { e.preventDefault(); wrap.classList.add('dragover'); });
wrap.addEventListener('dragleave', () => wrap.classList.remove('dragover'));
wrap.addEventListener('drop', async e => {
  e.preventDefault();
  wrap.classList.remove('dragover');
  const files = Array.from((e.dataTransfer && e.dataTransfer.files) || []);
  if (!files.length) return;
  const zipFile = files.find(f => /\.(zip|deskboy)$/i.test(f.name));
  if (zipFile) {
    try { await importZipFile(zipFile); } catch (err) { setToast('解析 ZIP 失败：' + err.message, true); }
    return;
  }
  const jsonFile = files.find(f => /\.json$/i.test(f.name));
  if (jsonFile) {
    try { await applyImportedJson(JSON.parse(await jsonFile.text())); } catch (err) { setToast('导入 JSON 失败：' + err.message, true); }
    return;
  }
  await appendPickedImageFiles(files);
});

async function loadFromRemoteUrl(url) {
  const clean = String(url || '').trim();
  if (!clean) return setToast('请输入远程 character.json 地址', true);
  try {
    setToast('正在在线加载…');
    const resp = await fetch(clean);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const json = await resp.json();
    const baseUrl = new URL('.', clean).href;
    const spec = normalizeManifest(json, { id: json.id || 'online_char', baseUrl });
    if (!spec.actions.length) throw new Error('清单中缺少动作');
    loadCharacterSpec(spec, `${spec.name}（在线）`, spec.id);
    setToast(`已在线加载「${spec.name}」（${spec.actions.length} 个动作）`);
  } catch (err) {
    setToast('在线加载失败：' + err.message, true);
  }
}

$('btnLoadUrl').onclick = () => loadFromRemoteUrl($('remoteUrl').value);
$('btnLoadGithub').onclick = () => {
  const onlineDz = normalizeManifest(BUILTIN_DAZHUANG.raw, {
    id: 'dazhuang',
    baseUrl: GITHUB_ASSETS_BASE,
    isBuiltin: true
  });
  loadCharacterSpec(onlineDz, '大壮（GitHub 在线）', 'dazhuang_online');
  setToast('已切换到 GitHub main 分支在线素材源');
};

$('btnSaveTop').onclick = () => saveAllChanges({ manual: true });
$('btnSaveTauri').onclick = () => saveAllChanges({ manual: true });
$('chkAutoSave').onchange = () => {
  autoSaveEnabled = !!$('chkAutoSave').checked;
  if (autoSaveEnabled && canAutoSaveNow() && isDirty()) {
    saveAllChanges({ manual: false, silent: true });
  }
};

let desktopExportDir = '';
let browserExportDirHandle = null;

function openPrefsDb() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise(resolve => {
    try {
      const req = indexedDB.open('deskboy-helper-prefs', 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains('kv')) req.result.createObjectStore('kv');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch (_) { resolve(null); }
  });
}

async function idbGetPref(key) {
  const db = await openPrefsDb();
  if (!db) return null;
  return new Promise(resolve => {
    try {
      const tx = db.transaction('kv', 'readonly');
      const req = tx.objectStore('kv').get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    } catch (_) { resolve(null); }
  });
}

async function idbSetPref(key, val) {
  const db = await openPrefsDb();
  if (!db) return;
  await new Promise(resolve => {
    try {
      const tx = db.transaction('kv', 'readwrite');
      if (val === null || val === undefined) tx.objectStore('kv').delete(key);
      else tx.objectStore('kv').put(val, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch (_) { resolve(); }
  });
}

function updateExportDirUI() {
  const lbl = $('exportDirLabel');
  const clearBtn = $('btnClearExportDir');
  if (!lbl) return;
  if (bridge.isDesktop()) {
    if (desktopExportDir) {
      lbl.textContent = `路径：${desktopExportDir}`;
      lbl.title = `默认导出路径：${desktopExportDir}`;
      if (clearBtn) clearBtn.style.display = 'inline-block';
    } else {
      lbl.textContent = '路径：未设置';
      lbl.title = '默认导出路径未设置（导出时手动选择），点击右侧「设路径」可预设目录';
      if (clearBtn) clearBtn.style.display = 'none';
    }
  } else if (browserExportDirHandle && browserExportDirHandle.name) {
    lbl.textContent = `路径：${browserExportDirHandle.name}`;
    lbl.title = `浏览器默认起始文件夹：${browserExportDirHandle.name}`;
    if (clearBtn) clearBtn.style.display = 'inline-block';
  } else {
    lbl.textContent = '路径：未设置';
    lbl.title = typeof window.showSaveFilePicker === 'function'
      ? '导出时弹出保存位置窗口，也可设置默认起始目录'
      : '当前浏览器不支持目录选择，将直接下载到系统下载目录';
    if (clearBtn) clearBtn.style.display = 'none';
  }
}

async function initExportDirPrefs() {
  try {
    if (bridge.isDesktop()) {
      desktopExportDir = (await bridge.getExportDir()) || '';
    } else {
      const handle = await idbGetPref('export_dir_handle');
      if (handle && handle.kind === 'directory') browserExportDirHandle = handle;
    }
  } catch (_) {}
  updateExportDirUI();
}

async function pickDefaultExportDir() {
  try {
    if (bridge.isDesktop()) {
      const dir = await bridge.pickExportDir();
      if (dir) {
        desktopExportDir = dir;
        updateExportDirUI();
        setToast(`已设置默认导出路径：${dir}`);
      }
      return;
    }
    if (typeof window.showDirectoryPicker !== 'function') {
      return setToast('当前浏览器不支持默认目录选择（保存时可手动选路径或直接下载）', true);
    }
    const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
    if (handle) {
      browserExportDirHandle = handle;
      await idbSetPref('export_dir_handle', handle);
      updateExportDirUI();
      setToast(`已设置默认导出目录：${handle.name}`);
    }
  } catch (err) {
    if (err && err.name === 'AbortError') return;
    setToast('设置默认路径失败：' + (err.message || err), true);
  }
}

async function clearDefaultExportDir() {
  try {
    if (bridge.isDesktop()) {
      await bridge.setExportDir('');
      desktopExportDir = '';
    } else {
      browserExportDirHandle = null;
      await idbSetPref('export_dir_handle', null);
    }
    updateExportDirUI();
    setToast('已清除默认导出路径');
  } catch (err) {
    setToast('清除失败：' + (err.message || err), true);
  }
}

async function saveFileWithDialog({ defaultName, filterName, filterExts, mimeType, bytesOrBlob }) {
  if (bridge.isDesktop()) {
    const bytes = bytesOrBlob instanceof Blob
      ? new Uint8Array(await bytesOrBlob.arrayBuffer())
      : (bytesOrBlob instanceof Uint8Array ? bytesOrBlob : new TextEncoder().encode(String(bytesOrBlob)));
    const savedPath = await bridge.saveExportFile({
      defaultName,
      filterName,
      filterExts,
      bytes
    });
    if (!savedPath) return { saved: false, cancelled: true };
    return { saved: true, path: savedPath };
  }

  if (typeof window.showSaveFilePicker === 'function') {
    const acceptExts = (filterExts || []).map(e => (e.startsWith('.') ? e : '.' + e));
    const pickerOpts = {
      suggestedName: defaultName,
      types: acceptExts.length ? [{
        description: filterName || '文件',
        accept: { [mimeType || 'application/octet-stream']: acceptExts }
      }] : undefined
    };
    let handle = null;
    try {
      handle = await window.showSaveFilePicker({
        ...pickerOpts,
        startIn: browserExportDirHandle || 'downloads'
      });
    } catch (err) {
      if (err && err.name === 'AbortError') return { saved: false, cancelled: true };
      if (browserExportDirHandle) {
        try {
          handle = await window.showSaveFilePicker(pickerOpts);
        } catch (err2) {
          if (err2 && err2.name === 'AbortError') return { saved: false, cancelled: true };
          throw err2;
        }
      } else {
        throw err;
      }
    }
    const writable = await handle.createWritable();
    await writable.write(bytesOrBlob);
    await writable.close();
    return { saved: true, path: handle.name || defaultName };
  }

  const blob = bytesOrBlob instanceof Blob
    ? bytesOrBlob
    : new Blob([bytesOrBlob], { type: mimeType || 'application/octet-stream' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = defaultName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  return { saved: true, fallback: true, path: defaultName };
}

if ($('btnSetExportDir')) $('btnSetExportDir').onclick = pickDefaultExportDir;
if ($('btnClearExportDir')) $('btnClearExportDir').onclick = clearDefaultExportDir;

let exportInFlight = false;
$('btnExportZip').onclick = async () => {
  if (exportInFlight) return setToast('正在导出，请勿重复点击');
  exportInFlight = true;
  try {
    const exportAllVariants = !!($('chkExportAllVariants') && $('chkExportAllVariants').checked);
    const variantIds = exportAllVariants
      ? curSpec.variants.map(v => v.id)
      : [curVariant];
    await normalizeExportAssets(variantIds);
    const manifest = buildExportManifest(variantIds, { forZip: true });
    const entries = [{ path: 'character.json', data: JSON.stringify(manifest, null, 2) }];
    const added = new Set(['character.json']);
    const normDir = v => (v && v.dir ? v.dir.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '') : '');
    const otherDirs = curSpec.variants
      .filter(v => !variantIds.includes(v.id))
      .map(normDir).filter(Boolean);
    const belongsToExport = relPath => !otherDirs.some(d => relPath === d || relPath.startsWith(d + '/'));
    const findEdited = relPath => {
      for (const vid of variantIds) {
        const hit = editedAssets.get(assetKey(vid, relPath));
        if (hit) return hit;
      }
      // 只认导出变体的编辑图，不把未导出变体的图带进单变体包
      for (const [key, item] of editedAssets.entries()) {
        if (item && item.diskRelPath === relPath
          && variantIds.some(vid => key.startsWith(vid + '::'))) return item;
      }
      return null;
    };

    if (curSpec.rawFileMap instanceof Map) {
      for (const [relPath, rawItem] of curSpec.rawFileMap.entries()) {
        const cleanRel = String(relPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
        if (!cleanRel || added.has(cleanRel) || !belongsToExport(cleanRel)) continue;
        const edited = findEdited(cleanRel);
        const zipPath = edited ? (edited.diskRelPath || cleanRel) : cleanRel;
        if (added.has(zipPath) || !belongsToExport(zipPath)) continue;
        added.add(zipPath);
        if (edited) {
          entries.push({ path: zipPath, data: edited.pngBytes || await canvasToPngBytes(edited.canvas) });
        } else {
          const bytes = await readRawBytes(rawItem);
          if (bytes && bytes.length) entries.push({ path: zipPath, data: bytes });
        }
      }
    }

    const missingAssets = [];
    const pushAsset = async (variantId, rel, canvasFallback = null, zipPathOverride = '') => {
      if (!rel) return;
      const diskRel = resolveDiskRelPath(curSpec, variantId, rel);
      const edited = editedAssets.get(assetKey(variantId, rel)) || findEdited(diskRel);
      const zipPath = zipPathOverride || (edited ? (edited.diskRelPath || diskRel) : diskRel);
      if (added.has(zipPath)) return;
      // 成功加入 entries 后才标记，失败不堵死同路径后续重试
      const markAdded = () => added.add(zipPath);
      if (edited) {
        const bytes = edited.pngBytes || await canvasToPngBytes(edited.canvas);
        markAdded(); entries.push({ path: zipPath, data: bytes });
        return;
      }
      if (pendingRawBlobs.has(diskRel)) {
        markAdded(); entries.push({ path: zipPath, data: pendingRawBlobs.get(diskRel) });
        return;
      }
      const urls = resolveAssetUrls(curSpec, variantId, rel, {
        assetRoot: assetRootFor(curSpec), baseUrl: curSpec.baseUrl
      });
      for (const u of urls) {
        try {
          if (/^https?:\/\/(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|localhost|\[::1\])/i.test(u)) continue;
          const resp = await fetch(u, { signal: AbortSignal.timeout(15000) });
          if (resp.ok) {
            const buf = await resp.arrayBuffer();
            if (buf.byteLength > 64 * 1024 * 1024) continue;
            markAdded(); entries.push({ path: zipPath, data: new Uint8Array(buf) });
            return;
          }
        } catch (_) {}
      }
      if (canvasFallback) {
        markAdded(); entries.push({ path: zipPath, data: await canvasToPngBytes(canvasFallback) });
        return;
      }
      missingAssets.push(zipPath);
    };

    let firstMediaCanvas = null;
    for (const variantId of variantIds) {
      for (const act of curSpec.actions) {
        const media = await getActionMedia(curSpec, variantId, act, false);
        for (let i = 0; i < act.frames.length; i++) {
          const rel = act.frames[i].file;
          const mf = media[Math.min(i, media.length - 1)];
          const c = mf ? sourceToCanvas(mf.source) : null;
          if (!firstMediaCanvas && c) firstMediaCanvas = c;
          await pushAsset(variantId, rel, c);
        }
        if (act.blink && act.blink.closedFile) await pushAsset(variantId, act.blink.closedFile);
        const ovClosed = act.skinOverrides && act.skinOverrides[variantId] && act.skinOverrides[variantId].blink
          && act.skinOverrides[variantId].blink.closedFile;
        if (ovClosed) await pushAsset(variantId, ovClosed);
        if (act.projectile && act.projectile.file) await pushAsset(variantId, act.projectile.file);
      }
    }
    // 逐变体写 avatar.png（清单 variants[].thumb + 根 avatar 相对名），变体形象不再全同
    for (const variantId of variantIds) {
      const vObj = getVariantObj(curSpec, variantId);
      const thumbPath = variantThumbRel(vObj, true);
      const thumbBytes = await makeVariantThumbBytes(variantId).catch(() => null);
      if (thumbBytes) {
        const existIdx = entries.findIndex(e => e.path === thumbPath);
        if (existIdx >= 0) entries[existIdx] = { path: thumbPath, data: thumbBytes };
        else { added.add(thumbPath); entries.push({ path: thumbPath, data: thumbBytes }); }
      } else {
        await pushAsset(variantId, 'avatar.png', firstMediaCanvas, thumbPath);
      }
    }
    if (curSpec.avatar && curSpec.avatar !== 'avatar.png') {
      await pushAsset(variantIds[0], curSpec.avatar, firstMediaCanvas, curSpec.avatar);
    }

    const blob = buildZipBlob(entries);
    const defaultName = exportAllVariants
      ? `${curSpec.id || 'character'}.zip`
      : `${curSpec.id || 'character'}-${curVariant}.zip`;
    const res = await saveFileWithDialog({
      defaultName,
      filterName: '角色压缩包 (.zip)',
      filterExts: ['zip', 'deskboy'],
      mimeType: 'application/zip',
      bytesOrBlob: blob
    });
    if (!res.saved) return setToast('已取消导出 ZIP');
    const scopeLabel = exportAllVariants
      ? `全部 ${variantIds.length} 个变体`
      : `当前变体「${(getVariantObj(curSpec, curVariant) || {}).name || curVariant}」`;
    setToast(`已导出${scopeLabel}角色包（${entries.length} 个文件${missingAssets.length ? `，缺 ${missingAssets.length} 个素材` : ''}）：${res.path}`, missingAssets.length > 0);
  } catch (err) {
    setToast('导出 ZIP 失败：' + err.message, true);
  } finally {
    exportInFlight = false;
  }
};

$('btnDownload').onclick = async () => {
  try {
    updateExportBox(true);
    const blob = new Blob([$('outBox').value], { type: 'application/json;charset=utf-8' });
    const res = await saveFileWithDialog({
      defaultName: 'character.json',
      filterName: 'JSON 配置文件 (.json)',
      filterExts: ['json'],
      mimeType: 'application/json',
      bytesOrBlob: blob
    });
    if (!res.saved) return setToast('已取消保存 character.json');
    setToast(`已保存 JSON：${res.path}`);
  } catch (err) {
    setToast('导出 JSON 失败：' + err.message, true);
  }
};

$('btnCopy').onclick = async () => {
  updateExportBox(true);
  const box = $('outBox');
  let ok = false;
  try { await navigator.clipboard.writeText(box.value); ok = true; } catch (_) {}
  if (!ok) { box.select(); ok = document.execCommand('copy'); }
  setToast(ok ? '已复制 character.json 到剪贴板' : '请手动全选文本框复制');
};

$('btnImportText').onclick = async () => {
  try {
    const parsed = JSON.parse($('outBox').value.trim());
    await applyImportedJson(parsed);
  } catch (err) {
    setToast('JSON 解析失败：' + err.message, true);
  }
};

$('btnResetOne').onclick = async () => {
  const orig = JSON.parse(initialSpecJson);
  const origAct = (orig.actions || []).find(a => a.id === curActId);
  const curAct = curSpec.actionMap.get(curActId);
  if (!origAct || !curAct) return;
  for (let i = 0; i < curAct.frames.length; i++) {
    const fr = curAct.frames[i];
    const ak = assetKey(curVariant, fr.file);
    const prev = editedAssets.get(ak);
    if (prev) {
      if (prev.thumbUrl) URL.revokeObjectURL(prev.thumbUrl);
      if (curSpec.builtin || curSpec.installed) {
        pendingDeleteAssets.add(prev.diskRelPath || resolveDiskRelPath(curSpec, curVariant, fr.file));
      }
    }
    editedAssets.delete(ak);
    frameMatteMap.delete(frameKey(curVariant, curActId, i));
  }
  const normalizedOrig = normalizeManifest({ actions: [origAct] }).actions[0];
  if (curSpec.avatar !== orig.avatar) curSpec.avatar = orig.avatar || curSpec.avatar;
  curAct.frames = normalizedOrig.frames;
  curAct.grabPoint = normalizedOrig.grabPoint || null;
  curAct.userEdited = normalizedOrig.userEdited;
  curAct.legacyVariantId = normalizedOrig.legacyVariantId || null;
  curAct.skinOverrides = normalizedOrig.skinOverrides;
  curAct.effects = normalizedOrig.effects;
  curAct.blink = normalizedOrig.blink;
  curAct.label = normalizedOrig.label;
  selectedBox = null;
  previewBlinkCache = { key: '', canvas: null };
  curFrameIdx = 0;
  compareOriginal = false;
  mattePreviewCache = { key: '', canvas: null };
  renderActionList();
  await selectAction(curActId, false);
  markDirtyAndScheduleAutoSave();
  setToast(`已还原动作「${curAct.label}」`);
};

$('btnResetAll').onclick = () => {
  try { localStorage.removeItem('deskboy.calibrator.draft.' + curSessionKey); } catch (_) {}
  const orig = JSON.parse(initialSpecJson);
  const spec = normalizeManifest(orig, {
    id: curSpec.id,
    rev: curSpec.rev,
    installed: curSpec.installed,
    isBuiltin: curSpec.builtin,
    hasOverride: curSpec.hasOverride,
    baseUrl: curSpec.baseUrl,
    blobMap: curSpec.blobMap,
    rawFileMap: curSpec.rawFileMap
  });
  loadCharacterSpec(spec, null, curSessionKey);
  setToast('已恢复初始参数');
};

window.addEventListener('keydown', e => {
  const ae = document.activeElement;
  const inTextField = ae && (
    ae.tagName === 'TEXTAREA' || ae.tagName === 'SELECT'
    || (ae.tagName === 'INPUT' && !['range', 'checkbox', 'button', 'color'].includes(ae.type))
  );
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
    e.preventDefault();
    saveAllChanges({ manual: true });
    return;
  }
  if ((e.ctrlKey || e.metaKey) && !inTextField) {
    const k = e.key.toLowerCase();
    if (k === 'z' && e.shiftKey) {
      e.preventDefault();
      performRedo();
      return;
    }
    if (k === 'z') {
      e.preventDefault();
      performUndo();
      return;
    }
    if (k === 'y') {
      e.preventDefault();
      performRedo();
      return;
    }
  }
  if (inTextField || (ae && ['INPUT', 'TEXTAREA', 'SELECT'].includes(ae.tagName))) return;
  if ((e.key === 'Delete' || e.key === 'Backspace') && selectedBox) {
    if (deleteSelectedBox()) {
      e.preventDefault();
      return;
    }
  }
  const step = e.shiftKey ? 5 : 1;
  let dx = 0, dy = 0;
  if (e.key === 'ArrowLeft') dx = -step;
  else if (e.key === 'ArrowRight') dx = step;
  else if (e.key === 'ArrowUp') dy = -step;
  else if (e.key === 'ArrowDown') dy = step;
  else return;
  e.preventDefault();
  const act = curSpec.actionMap.get(curActId);
  if (!act) return;
  if (editMode === 'grab') {
    const cur = effectiveGrabPoint(act) || { x: 0, y: 0 };
    setWritableGrabPoint(act, { x: cur.x + dx, y: cur.y + dy });
  } else {
    const f = ensureWritableFrameParams(act, curFrameIdx);
    f.ax = (f.ax || 0) + dx;
    f.ay = (f.ay || 0) + dy;
  }
  syncInputs(); refreshListRow(curActId); scheduleDraw(); markDirtyAndScheduleAutoSave({ historyKey: 'arrow_nudge' });
});

// ---------------- 可拖动窗格分割线 + JSON 弹窗 + 完整动作属性与改 ID ----------------
const PANE_WIDTHS_KEY = 'deskboy.calibrator.paneWidths';
const DEFAULT_LEFT_W = 265;
const DEFAULT_RIGHT_W = 400;

function applyPaneWidths(leftW, rightW, save = false) {
  const mainEl = document.querySelector('main');
  if (!mainEl) return;
  const totalW = mainEl.clientWidth || window.innerWidth || 1280;
  const minCenter = 320;
  let lw = clamp(Math.round(Number(leftW) || DEFAULT_LEFT_W), 170, 520);
  let rw = clamp(Math.round(Number(rightW) || DEFAULT_RIGHT_W), 260, 720);
  if (lw + rw + minCenter + 10 > totalW) {
    const excess = lw + rw + minCenter + 10 - totalW;
    const takeR = Math.min(Math.max(0, rw - 260), Math.ceil(excess * 0.55));
    rw -= takeR;
    const takeL = Math.min(Math.max(0, lw - 170), excess - takeR);
    lw -= takeL;
  }
  mainEl.style.setProperty('--left-w', `${lw}px`);
  mainEl.style.setProperty('--right-w', `${rw}px`);
  if (save) {
    try { localStorage.setItem(PANE_WIDTHS_KEY, JSON.stringify({ leftW: lw, rightW: rw })); } catch (_) {}
  }
}

function initSplitters() {
  const mainEl = document.querySelector('main');
  const sL = $('splitLeft');
  const sR = $('splitRight');
  if (!mainEl) return;
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(PANE_WIDTHS_KEY) || 'null'); } catch (_) {}
  let curL = saved && Number.isFinite(saved.leftW) ? saved.leftW : DEFAULT_LEFT_W;
  let curR = saved && Number.isFinite(saved.rightW) ? saved.rightW : DEFAULT_RIGHT_W;
  applyPaneWidths(curL, curR, false);

  let resizeRaf = 0;
  const schedulePreviewFit = () => {
    if (resizeRaf) return;
    resizeRaf = requestAnimationFrame(() => {
      resizeRaf = 0;
      if (curSpec && previewFit && previewTab === 'seat') drawSeatPreview();
    });
  };
  const readNumVar = (name, fallback) => {
    const v = parseFloat(getComputedStyle(mainEl).getPropertyValue(name));
    return Number.isFinite(v) ? v : fallback;
  };
  const wire = (handle, side) => {
    if (!handle) return;
    handle.addEventListener('dblclick', () => {
      if (side === 'left') curL = DEFAULT_LEFT_W; else curR = DEFAULT_RIGHT_W;
      applyPaneWidths(curL, curR, true);
      schedulePreviewFit();
    });
    handle.addEventListener('pointerdown', ev => {
      if (ev.button !== 0) return;
      ev.preventDefault();
      handle.classList.add('dragging');
      try { handle.setPointerCapture(ev.pointerId); } catch (_) {}
      const startX = ev.clientX;
      const startL = readNumVar('--left-w', DEFAULT_LEFT_W);
      const startR = readNumVar('--right-w', DEFAULT_RIGHT_W);
      const onMove = mv => {
        const dx = mv.clientX - startX;
        if (side === 'left') curL = startL + dx;
        else curR = startR - dx;
        applyPaneWidths(curL, curR, false);
        schedulePreviewFit();
      };
      const onUp = () => {
        handle.classList.remove('dragging');
        handle.removeEventListener('pointermove', onMove);
        handle.removeEventListener('pointerup', onUp);
        handle.removeEventListener('pointercancel', onUp);
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        curL = readNumVar('--left-w', DEFAULT_LEFT_W);
        curR = readNumVar('--right-w', DEFAULT_RIGHT_W);
        applyPaneWidths(curL, curR, true);
        schedulePreviewFit();
      };
      handle.addEventListener('pointermove', onMove);
      handle.addEventListener('pointerup', onUp);
      handle.addEventListener('pointercancel', onUp);
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    });
  };
  wire(sL, 'left');
  wire(sR, 'right');
  window.addEventListener('resize', () => {
    applyPaneWidths(readNumVar('--left-w', curL), readNumVar('--right-w', curR), false);
    schedulePreviewFit();
  });
}

function isValidActionId(id) {
  if (!id || id.length > 64) return false;
  if (!/^[A-Za-z0-9_-]+$/.test(id)) return false;
  if (/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i.test(id)) return false;
  return true;
}

function renameActionId(oldId, rawNewId, { silent = false } = {}) {
  if (!curSpec || !oldId) return { ok: false, error: '当前无动作' };
  const act = curSpec.actionMap.get(oldId);
  if (!act) return { ok: false, error: '找不到目标动作' };
  const nextId = String(rawNewId || '').trim();
  if (!nextId) return { ok: false, error: '动作 ID 不能为空' };
  if (nextId === oldId) return { ok: true, id: oldId, changed: false };
  if (!isValidActionId(nextId)) {
    return { ok: false, error: 'ID 仅支持 1~64 位英文字母、数字、- 或 _，且不能为 Windows 保留名' };
  }
  if (curSpec.actionMap.has(nextId)) {
    return { ok: false, error: `动作 ID「${nextId}」已存在，请换一个` };
  }
  act.id = nextId;
  act.userEdited = true;
  curSpec.actionMap.delete(oldId);
  curSpec.actionMap.set(nextId, act);
  if (curSpec.bindings && typeof curSpec.bindings === 'object') {
    for (const k of Object.keys(curSpec.bindings)) {
      if (curSpec.bindings[k] === oldId) curSpec.bindings[k] = nextId;
    }
  }
  if (curSpec.defaultAction === oldId) curSpec.defaultAction = nextId;
  if (Array.isArray(curSpec.loop)) curSpec.loop = curSpec.loop.map(id => (id === oldId ? nextId : id));
  syncActionOrderState();
  const newFm = new Map();
  for (const [k, v] of frameMatteMap.entries()) {
    const parts = k.split('::');
    if (parts.length >= 3 && parts[1] === oldId) {
      parts[1] = nextId;
      newFm.set(parts.join('::'), v);
    } else {
      newFm.set(k, v);
    }
  }
  frameMatteMap.clear();
  for (const [k, v] of newFm.entries()) frameMatteMap.set(k, v);
  if (curActId === oldId) curActId = nextId;
  if (curSpec.bindings && curSpec.bindings.remindThrow === nextId) {
    act.playback = 'loop';
  }
  renderActionList();
  syncInputs();
  updateExportBox();
  drawPreviews();
  markDirtyAndScheduleAutoSave();
  if (!silent) setToast(`动作 ID 已改为「${nextId}」（已同步全部绑定与配置）`);
  return { ok: true, id: nextId, changed: true };
}

function deleteActionById(actId) {
  if (!curSpec || !actId) return;
  const act = curSpec.actionMap.get(actId);
  if (!act) return;
  if (curSpec.actions.length <= 1) {
    return setToast('至少保留一个动作，无法删除最后一个动作', true);
  }
  openConfirmDialog({
    title: '删除动作',
    html: `确定删除动作「<b>${escHtml(act.label)}</b>」（${escHtml(act.id)}）吗？关联的交互绑定也会一并解除。`,
    async onConfirm() {
      const idx = curSpec.actions.findIndex(a => a.id === actId);
      if (idx < 0) return;
      const removed = curSpec.actions.splice(idx, 1)[0];
      curSpec.actionMap.delete(actId);
      if (curSpec.bindings && typeof curSpec.bindings === 'object') {
        for (const k of Object.keys(curSpec.bindings)) {
          if (curSpec.bindings[k] === actId) delete curSpec.bindings[k];
        }
      }
      const nextFallback = curSpec.actions[Math.min(idx, curSpec.actions.length - 1)]?.id || '';
      if (curSpec.defaultAction === actId) curSpec.defaultAction = nextFallback;
      if (!curSpec.bindings.default && nextFallback) {
        curSpec.bindings.default = nextFallback;
        if (!curSpec.defaultAction) curSpec.defaultAction = nextFallback;
      }
      if (Array.isArray(curSpec.loop)) curSpec.loop = curSpec.loop.filter(id => id !== actId);
      syncActionOrderState();
      for (const k of Array.from(frameMatteMap.keys())) {
        const parts = k.split('::');
        if (parts.length >= 3 && parts[1] === actId) frameMatteMap.delete(k);
      }
      for (const k of Array.from(inferredRefMap.keys())) {
        if (k.split('|')[1] === actId) inferredRefMap.delete(k);
      }
      // 清理仅被该动作引用的编辑图/备份；仍被其他动作/眨眼/投掷引用的文件保留
      const stillUsed = new Set();
      for (const a of curSpec.actions) {
        for (const fr of a.frames) stillUsed.add(fr.file);
        if (a.blink && a.blink.closedFile) stillUsed.add(a.blink.closedFile);
        if (a.projectile && a.projectile.file) stillUsed.add(a.projectile.file);
        if (a.skinOverrides) for (const ov of Object.values(a.skinOverrides)) {
          if (ov && ov.blink && ov.blink.closedFile) stillUsed.add(ov.blink.closedFile);
        }
      }
      if (curSpec.avatar && removed.frames.some(fr => fr.file === curSpec.avatar) && !stillUsed.has(curSpec.avatar)) {
        const defAct = curSpec.actionMap.get(curSpec.defaultAction) || curSpec.actions[0];
        curSpec.avatar = defAct && defAct.frames[0] ? defAct.frames[0].file : curSpec.avatar;
      }
      for (const fr of removed.frames) {
        if (stillUsed.has(fr.file)) continue;
        pendingRawBlobs.delete(fr.file);
        for (const v of curSpec.variants) {
          pendingRawBlobs.delete(resolveDiskRelPath(curSpec, v.id, fr.file));
          const ak = assetKey(v.id, fr.file);
          const ed = editedAssets.get(ak);
          if (ed && ed.thumbUrl) URL.revokeObjectURL(ed.thumbUrl);
          editedAssets.delete(ak);
          rawSourceBackup.delete(ak);
        }
      }
      selectedBox = null;
      previewBlinkCache = { key: '', canvas: null };
      const apModal = $('actionPropsModal');
      if (apModal) apModal.hidden = true;
      renderSourceSelectors();
      renderActionList();
      await selectAction(curActId === actId ? nextFallback : curActId, false);
      updateExportBox();
      markDirtyAndScheduleAutoSave();
      setToast(`已删除动作「${removed.label}」`);
    }
  });
}

let apProjDraft = null; // null = unchanged, '' = cleared, string = relPath
let apClosedDraft = null;

function refreshActionPropsMediaUI() {
  const act = curSpec && curSpec.actionMap.get(curActId);
  if (!act) return;
  const listEl = $('apFrameList');
  if (listEl) {
    listEl.innerHTML = '';
    act.frames.forEach((fr, i) => {
      const row = document.createElement('div');
      row.className = 'ap-frame-row' + (i === curFrameIdx ? ' active' : '');
      const urls = resolveAssetUrls(curSpec, curVariant, fr.file, {
        assetRoot: assetRootFor(curSpec), baseUrl: curSpec.baseUrl
      });
      const edited = editedAssets.get(assetKey(curVariant, fr.file));
      const thumbUrls = edited ? [edited.thumbUrl] : urls;
      const fname = String(fr.file || '').split('/').pop() || fr.file;
      row.innerHTML = `
        <img alt="">
        <span class="fname" title="${escHtml(fr.file)}">#${i + 1} ${escHtml(fname)}</span>
        <button data-ap-up="${i}" title="上移" ${i === 0 ? 'disabled' : ''}>↑</button>
        <button data-ap-dn="${i}" title="下移" ${i >= act.frames.length - 1 ? 'disabled' : ''}>↓</button>
        <button data-ap-del="${i}" class="danger" title="删除此帧" ${act.frames.length <= 1 ? 'disabled' : ''}>删</button>`;
      bindThumbFallback(row.querySelector('img'), thumbUrls, curSpec, fr.file);
      row.addEventListener('click', ev => {
        if (ev.target.closest('button')) return;
        curFrameIdx = i;
        if ($('frameSelect')) $('frameSelect').value = String(i);
        const f = effectiveFrameParams(act, curFrameIdx);
        if ($('apS')) $('apS').value = Number.isFinite(f.s) ? Number(f.s.toFixed(4)) : 1;
        if ($('apAx')) $('apAx').value = Number.isFinite(f.ax) ? Math.round(f.ax) : '';
        if ($('apAy')) $('apAy').value = Number.isFinite(f.ay) ? Math.round(f.ay) : '';
        if ($('apCurFrameDur')) $('apCurFrameDur').value = Number.isFinite(fr.dur) ? fr.dur : '';
        refreshActionPropsMediaUI();
        drawEditor();
        drawPreviews();
      });
      row.querySelector('[data-ap-up]').onclick = () => {
        if (!moveFrame(act, i, i - 1)) return;
        refreshFrameSelectorUI(act);
        refreshActionPropsMediaUI();
        renderActionList();
        drawEditor(); drawPreviews();
        markDirtyAndScheduleAutoSave();
      };
      row.querySelector('[data-ap-dn]').onclick = () => {
        if (!moveFrame(act, i, i + 1)) return;
        refreshFrameSelectorUI(act);
        refreshActionPropsMediaUI();
        renderActionList();
        drawEditor(); drawPreviews();
        markDirtyAndScheduleAutoSave();
      };
      row.querySelector('[data-ap-del]').onclick = () => {
        const removed = deleteFrameAt(act, i);
        if (!removed) return;
        if (removed.file && !act.frames.some(fr => fr.file === removed.file)) {
          editedAssets.delete(assetKey(curVariant, removed.file));
          rawSourceBackup.delete(assetKey(curVariant, removed.file));
        }
        refreshFrameSelectorUI(act);
        refreshActionPropsMediaUI();
        renderActionList();
        drawEditor();
        drawPreviews();
        markDirtyAndScheduleAutoSave();
      };
      listEl.appendChild(row);
    });
  }
  const cVal = apClosedDraft !== null ? apClosedDraft : ((effectiveBlinkCfg(act).closedFile) || '');
  if ($('apClosedInfo')) $('apClosedInfo').textContent = cVal ? String(cVal).split('/').pop() : '无';
  const pVal = apProjDraft !== null ? apProjDraft : ((act.projectile && act.projectile.file) || '');
  if ($('apProjInfo')) $('apProjInfo').textContent = pVal ? String(pVal).split('/').pop() : '无';
  if ($('apProjLaunch')) $('apProjLaunch').max = String(Math.max(0, act.frames.length - 1));
}

function openActionPropsModal() {
  const act = curSpec && curSpec.actionMap.get(curActId);
  if (!act) return;
  apProjDraft = null;
  apClosedDraft = null;
  if ($('apTitle')) $('apTitle').textContent = `动作属性 · ${act.label} (${act.id})`;
  if ($('apId')) $('apId').value = act.id;
  if ($('apLabel')) $('apLabel').value = act.label || '';
  if ($('apCat')) $('apCat').value = act.category || 'idle';
  if ($('apPlayback')) $('apPlayback').value = act.playback || 'loop';
  if ($('apFrameDur')) $('apFrameDur').value = act.frameDur || 0.24;
  const fr = act.frames[Math.min(curFrameIdx, act.frames.length - 1)] || {};
  if ($('apCurFrameDur')) $('apCurFrameDur').value = Number.isFinite(fr.dur) ? fr.dur : '';
  const dw = Array.isArray(act.dwell) && act.dwell.length >= 2 ? act.dwell : [8, 18];
  if ($('apDwellMin')) $('apDwellMin').value = dw[0];
  if ($('apDwellMax')) $('apDwellMax').value = dw[1];
  const ef = effectiveFrameParams(act, curFrameIdx);
  if ($('apS')) $('apS').value = Number.isFinite(ef.s) ? Number(ef.s.toFixed(4)) : 1;
  if ($('apAx')) $('apAx').value = Number.isFinite(ef.ax) ? Math.round(ef.ax) : '';
  if ($('apAy')) $('apAy').value = Number.isFinite(ef.ay) ? Math.round(ef.ay) : '';
  const bl = effectiveBlinkCfg(act);
  if ($('apBlinkMode')) {
    $('apBlinkMode').value = bl.mode === 'frame' ? 'frame' : (bl.mode === 'off' || bl.mode === 'none' ? 'off' : 'auto');
  }
  if ($('apProjLaunch')) {
    $('apProjLaunch').value = String((act.projectile && Number.isFinite(act.projectile.launchFrame)) ? act.projectile.launchFrame : Math.max(0, act.frames.length - 1));
  }
  const bGrid = $('apBindingsGrid');
  if (bGrid) {
    bGrid.innerHTML = BINDING_SLOTS.map(s => {
      const checked = curSpec.bindings && curSpec.bindings[s.key] === act.id;
      return `<label class="ap-bind-opt" title="${escHtml(s.desc)}">
        <input type="checkbox" data-ap-bind="${escHtml(s.key)}" ${checked ? 'checked' : ''}>
        <span>${escHtml(s.label)}</span>
      </label>`;
    }).join('');
  }
  if ($('apErr')) $('apErr').textContent = '';
  refreshActionPropsMediaUI();
  if ($('actionPropsModal')) $('actionPropsModal').hidden = false;
}

async function addBase3ActionsFromBarefoot() {
  if (!curSpec) return;
  const defs = [
    {
      id: 'struggle', label: '拎起拖拽', slot: 'drag', file: 'actions/base_struggle.png',
      src: 'assets/summer/S_barefoot/struggle.webp', w: 391, h: 441,
      ax: 193, ay: 334, s: 1.2, grabPoint: { x: 192, y: 14 }, effects: {}
    },
    {
      id: 'fall', label: '抛出飞行', slot: 'throwFly', file: 'actions/base_fall.png',
      src: 'assets/summer/S_barefoot/fall.webp', w: 297, h: 520,
      ax: 160, ay: 352, s: 1.2, grabPoint: null,
      effects: { microMotion: { enabled: true, box: [0.216, 0.689, 0.668, 1.0], angle: 0, mode: 'sway', amp: 6, period: 3 } }
    },
    {
      id: 'tumble', label: '落地翻滚', slot: 'throwLand', file: 'actions/base_tumble.png',
      src: 'assets/summer/S_barefoot/tumble.webp', w: 472, h: 221,
      ax: 222, ay: 164, s: 1.24, grabPoint: null,
      effects: { microMotion: { enabled: true, box: [0.0, 0.0, 0.41, 1.0], angle: 0, mode: 'nod', amp: 6, period: 3 } }
    }
  ];
  const addedLabels = [];
  const usedIds = new Set(curSpec.actions.map(a => String(a.id || '').toLowerCase()));
  if (!(curSpec.blobMap instanceof Map)) curSpec.blobMap = new Map();
  if (!curSpec.bindings || typeof curSpec.bindings !== 'object') curSpec.bindings = {};
  const cv = curSpec.canvas || { width: 600, height: 712, anchorX: 284, anchorY: 496, headTopY: 125, feetY: 605 };
  let minX = 0, minY = 0, maxX = cv.width, maxY = cv.height;
  for (const d of defs) {
    const resp = await fetch(d.src).catch(() => null);
    if (!resp || !resp.ok) {
      setToast(`读取内置素材失败：${d.src}`, true);
      continue;
    }
    const rawBytes = new Uint8Array(await resp.arrayBuffer());
    let decoded = null;
    try { decoded = await decodeBlobMedia(new Blob([rawBytes], { type: 'image/webp' }), d.src); } catch (_) { decoded = null; }
    if (!decoded || !decoded.frames.length) {
      setToast(`读取内置素材失败：${d.src}`, true);
      continue;
    }
    const norm = normalizeImageCanvas(sourceToCanvas(decoded.frames[0].source));
    const bytes = await canvasToPngBytes(norm.canvas);
    const nAx = Math.round(norm.mapX(d.ax));
    const nAy = Math.round(norm.mapY(d.ay));
    const nS = clamp(Math.round(d.s / norm.k * 10000) / 10000, 0.01, 20);
    const nGrab = d.grabPoint
      ? { x: Math.round(norm.mapX(d.grabPoint.x)), y: Math.round(norm.mapY(d.grabPoint.y)) } : null;
    const nEffects = JSON.parse(JSON.stringify(d.effects));
    if (nEffects.microMotion && Array.isArray(nEffects.microMotion.box)) {
      const b = nEffects.microMotion.box;
      nEffects.microMotion.box = [
        Math.round(norm.mapX(b[0] * d.w) / NORMALIZED_EDGE * 1000) / 1000,
        Math.round(norm.mapY(b[1] * d.h) / NORMALIZED_EDGE * 1000) / 1000,
        Math.round(norm.mapX(b[2] * d.w) / NORMALIZED_EDGE * 1000) / 1000,
        Math.round(norm.mapY(b[3] * d.h) / NORMALIZED_EDGE * 1000) / 1000
      ];
    }
    let aid = d.id;
    let k = 2;
    while (usedIds.has(aid.toLowerCase())) aid = `${d.id}_${k++}`;
    usedIds.add(aid.toLowerCase());
    const url = blobUrlFromBytes(bytes);
    curSpec.blobMap.set(d.file, url);
    curSpec.blobMap.set(d.file.toLowerCase(), url);
    if (curSpec.rawFileMap instanceof Map) curSpec.rawFileMap.set(d.file, bytes);
    if (curSpec.installed || curSpec.builtin) pendingRawBlobs.set(d.file, bytes);
    const x0 = cv.anchorX - d.ax * d.s;
    const y0 = cv.anchorY - d.ay * d.s;
    const x1 = x0 + d.w * d.s;
    const y1 = y0 + d.h * d.s;
    if (x0 < minX) minX = x0;
    if (y0 < minY) minY = y0;
    if (x1 > maxX) maxX = x1;
    if (y1 > maxY) maxY = y1;
    const act = {
      id: aid,
      label: d.label,
      category: 'trigger',
      playback: 'loop',
      frameDur: 0.24,
      dwell: [8, 18],
      frames: [{
        file: d.file, ax: nAx, ay: nAy, s: nS, dur: null,
        coordSpace: [NORMALIZED_EDGE, NORMALIZED_EDGE],
        refSize: [NORMALIZED_EDGE, NORMALIZED_EDGE],
        noLegacyRef: true
      }],
      grabPoint: nGrab,
      blink: { mode: 'off' },
      projectile: null,
      effects: nEffects,
      userEdited: true
    };
    curSpec.actions.push(act);
    curSpec.actionMap.set(aid, act);
    curSpec.bindings[d.slot] = aid;
    addedLabels.push(d.label);
  }
  if (!addedLabels.length) return;
  syncActionOrderState();
  // 若目标角色画布过小（如旧版 600×600），安全扩展四边并同步平移锚点，避免新增动作被裁切
  const padL = Math.ceil(Math.max(0, -minX));
  const padT = Math.ceil(Math.max(0, -minY));
  const padR = Math.ceil(Math.max(0, maxX - cv.width));
  const padB = Math.ceil(Math.max(0, maxY - cv.height));
  let expandedNote = '';
  if (padL || padT || padR || padB) {
    cv.width += padL + padR;
    cv.height += padT + padB;
    cv.anchorX += padL;
    cv.anchorY += padT;
    cv.headTopY = (Number.isFinite(cv.headTopY) ? cv.headTopY : 125) + padT;
    cv.feetY = (Number.isFinite(cv.feetY) ? cv.feetY : 605) + padT;
    curSpec.canvas = cv;
    syncCanvasInputs();
    expandedNote = `，并自动扩展画布至 ${cv.width}×${cv.height}`;
  }
  renderSourceSelectors();
  renderActionList();
  updateExportBox();
  drawEditor();
  drawPreviews();
  markDirtyAndScheduleAutoSave();
  setToast(`已添加基础动作：${addedLabels.join('、')}（清凉·光脚形象）${expandedNote}`);
}

function wireActionPropsAndJsonUI() {
  if ($('btnAddActionLeft')) $('btnAddActionLeft').onclick = () => $('inImgs').click();
  if ($('btnAddBase3Actions')) $('btnAddBase3Actions').onclick = () => addBase3ActionsFromBarefoot();
  if ($('btnDeleteActTop')) $('btnDeleteActTop').onclick = () => deleteActionById(curActId);
  if ($('btnRenameActId')) {
    $('btnRenameActId').onclick = () => {
      const res = renameActionId(curActId, $('inActId').value);
      if (!res.ok) setToast(res.error, true);
    };
  }
  if ($('inActId')) {
    $('inActId').addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const res = renameActionId(curActId, $('inActId').value);
        if (!res.ok) setToast(res.error, true);
      }
    });
  }
  if ($('btnActionProps')) $('btnActionProps').onclick = openActionPropsModal;
  const closeAp = () => { if ($('actionPropsModal')) $('actionPropsModal').hidden = true; };
  if ($('btnApCloseX')) $('btnApCloseX').onclick = closeAp;
  if ($('apCancel')) $('apCancel').onclick = closeAp;
  if ($('apDeleteAct')) $('apDeleteAct').onclick = () => deleteActionById(curActId);
  if ($('apBtnReplaceFrame')) $('apBtnReplaceFrame').onclick = () => $('inReplaceImg').click();
  if ($('apBtnImportFrame')) $('apBtnImportFrame').onclick = () => $('inImportFrameImgs').click();
  if ($('apBtnPickClosed')) $('apBtnPickClosed').onclick = () => $('inClosedImg').click();
  if ($('apBtnClearClosed')) {
    $('apBtnClearClosed').onclick = () => {
      apClosedDraft = '';
      if ($('apBlinkMode') && $('apBlinkMode').value === 'frame') $('apBlinkMode').value = 'auto';
      refreshActionPropsMediaUI();
    };
  }
  if ($('apBtnPickProj')) $('apBtnPickProj').onclick = () => $('inProjectileImg').click();
  if ($('apBtnClearProj')) {
    $('apBtnClearProj').onclick = () => {
      apProjDraft = '';
      refreshActionPropsMediaUI();
    };
  }
  if ($('inProjectileImg')) {
    $('inProjectileImg').onchange = async e => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      const act = curSpec && curSpec.actionMap.get(curActId);
      if (!file || !act) return;
      const rel = `actions/${act.id}_proj.png`;
      let decoded = null;
      try { decoded = await decodeBlobMedia(file, file.name); } catch (_) { decoded = null; }
      if (!decoded || !decoded.frames.length) return setToast('投掷物图片读取失败', true);
      const norm = normalizeImageCanvas(sourceToCanvas(decoded.frames[0].source));
      const bytes = await canvasToPngBytes(norm.canvas);
      if (!(curSpec.blobMap instanceof Map)) curSpec.blobMap = new Map();
      const url = blobUrlFromBytes(bytes);
      curSpec.blobMap.set(rel, url); curSpec.blobMap.set(rel.toLowerCase(), url);
      if (curSpec.rawFileMap instanceof Map) curSpec.rawFileMap.set(rel, bytes);
      if (curSpec.installed || curSpec.builtin) pendingRawBlobs.set(rel, bytes);
      apProjDraft = rel;
      refreshActionPropsMediaUI();
      setToast('已载入投掷物图片（点「保存属性」生效）');
    };
  }
  if ($('apSave')) {
    $('apSave').onclick = () => {
      const act = curSpec && curSpec.actionMap.get(curActId);
      if (!act) return;
      const errEl = $('apErr');
      const newId = $('apId').value.trim();
      if (newId !== act.id) {
        const rr = renameActionId(act.id, newId, { silent: true });
        if (!rr.ok) { if (errEl) errEl.textContent = rr.error; return; }
      }
      const nextLabel = $('apLabel').value.trim() || act.id;
      act.label = nextLabel;
      const nextCat = $('apCat').value;
      act.category = ['idle', 'oneshot', 'trigger'].includes(nextCat) ? nextCat : 'idle';
      let nextPlay = $('apPlayback').value;
      act.playback = ['loop', 'pingpong', 'once'].includes(nextPlay) ? nextPlay : 'loop';
      const fd = parseFloat($('apFrameDur').value);
      act.frameDur = Number.isFinite(fd) ? clamp(fd, 0.02, 5) : 0.24;
      const cfdRaw = $('apCurFrameDur').value.trim();
      const fr = act.frames[Math.min(curFrameIdx, act.frames.length - 1)];
      if (fr) {
        if (cfdRaw === '') delete fr.dur;
        else {
          const cfd = parseFloat(cfdRaw);
          if (Number.isFinite(cfd)) fr.dur = clamp(cfd, 0.02, 5);
        }
      }
      const dwMin = clamp(parseInt($('apDwellMin').value, 10) || 8, 1, 3600);
      const dwMax = Math.max(dwMin + 1, clamp(parseInt($('apDwellMax').value, 10) || 18, 2, 3600));
      act.dwell = [dwMin, dwMax];

      const sVal = parseFloat($('apS').value);
      const axVal = parseFloat($('apAx').value);
      const ayVal = parseFloat($('apAy').value);
      const slot = ensureWritableFrameParams(act, curFrameIdx);
      if (Number.isFinite(sVal) && sVal > 0) slot.s = clamp(sVal, 0.01, 20);
      if (Number.isFinite(axVal)) slot.ax = Math.round(axVal);
      if (Number.isFinite(ayVal)) slot.ay = Math.round(ayVal);

      const bMode = $('apBlinkMode').value;
      const ov = variantOverride(act, true);
      const prevBlink = (ov.blink && typeof ov.blink === 'object') ? { ...ov.blink } : {};
      if (bMode === 'off') {
        prevBlink.mode = 'off';
        if (apClosedDraft === '') delete prevBlink.closedFile;
      } else if (bMode === 'frame') {
        const cf = apClosedDraft !== null ? apClosedDraft : (prevBlink.closedFile || (act.blink && act.blink.closedFile) || '');
        if (cf) { prevBlink.mode = 'frame'; prevBlink.closedFile = cf; }
        else { prevBlink.mode = 'auto'; delete prevBlink.closedFile; }
      } else {
        prevBlink.mode = 'auto';
        if (apClosedDraft === '') delete prevBlink.closedFile;
      }
      prevBlink.userEdited = true;
      ov.blink = prevBlink;

      const finalProj = apProjDraft !== null ? apProjDraft : (act.projectile && act.projectile.file) || '';
      if (finalProj) {
        const lf = clamp(parseInt($('apProjLaunch').value, 10) || 0, 0, Math.max(0, act.frames.length - 1));
        act.projectile = {
          ...(act.projectile || {}),
          file: finalProj,
          launchFrame: lf,
          origin: (act.projectile && Array.isArray(act.projectile.origin) && act.projectile.origin.length >= 2)
            ? act.projectile.origin : [0.3, 0.3]
        };
      } else {
        act.projectile = null;
      }

      if (!curSpec.bindings || typeof curSpec.bindings !== 'object') curSpec.bindings = {};
      document.querySelectorAll('input[data-ap-bind]').forEach(cb => {
        const key = cb.dataset.apBind;
        if (cb.checked) {
          curSpec.bindings[key] = act.id;
          if (key === 'default') curSpec.defaultAction = act.id;
        } else if (curSpec.bindings[key] === act.id) {
          delete curSpec.bindings[key];
        }
      });
      if (!curSpec.bindings.default && curSpec.actions.length) {
        curSpec.bindings.default = curSpec.actions[0].id;
        curSpec.defaultAction = curSpec.actions[0].id;
      }
      if (act.projectile || curSpec.bindings.remindThrow === act.id) {
        act.playback = 'loop';
      }
      act.userEdited = true;
      previewBlinkCache = { key: '', canvas: null };
      closeAp();
      renderActionList();
      syncInputs();
      updateExportBox();
      drawEditor();
      drawPreviews();
      markDirtyAndScheduleAutoSave();
      setToast(`已更新动作「${act.label}」（${act.id}）`);
    };
  }

  const openJson = () => {
    updateExportBox(true);
    if ($('jsonModal')) $('jsonModal').hidden = false;
  };
  const closeJson = () => { if ($('jsonModal')) $('jsonModal').hidden = true; };
  if ($('btnOpenJsonModal')) $('btnOpenJsonModal').onclick = openJson;
  if ($('btnJsonClose')) $('btnJsonClose').onclick = closeJson;
  if ($('btnJsonCloseX')) $('btnJsonCloseX').onclick = closeJson;
  window.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      if ($('newCharModal') && !$('newCharModal').hidden) $('newCharModal').hidden = true;
      else if ($('actionPropsModal') && !$('actionPropsModal').hidden) closeAp();
      else if ($('jsonModal') && !$('jsonModal').hidden) closeJson();
    }
  });
}

async function boot() {
  const OPTS_COLLAPSED_KEY = 'deskboy_calibrator_opts_collapsed_v1';
  const subbar = $('editorSubbar');
  const btnToggleSubbar = $('btnToggleSubbar');
  const applySubbarCollapsed = (collapsed, save = false) => {
    if (!subbar || !btnToggleSubbar) return;
    subbar.classList.toggle('opts-collapsed', !!collapsed);
    btnToggleSubbar.textContent = collapsed ? '展开选项 ▾' : '收起选项 ▴';
    btnToggleSubbar.classList.toggle('active', !!collapsed);
    if (save) {
      try { localStorage.setItem(OPTS_COLLAPSED_KEY, collapsed ? '1' : '0'); } catch (_) {}
    }
  };
  if (subbar && btnToggleSubbar) {
    let initCollapsed = false;
    try { initCollapsed = localStorage.getItem(OPTS_COLLAPSED_KEY) === '1'; } catch (_) {}
    applySubbarCollapsed(initCollapsed, false);
    btnToggleSubbar.onclick = () => applySubbarCollapsed(!subbar.classList.contains('opts-collapsed'), true);
  }
  if ($('gridCanvas')) $('gridCanvas').style.display = previewTab === 'grid' ? 'block' : 'none';
  if ($('seatCanvas')) $('seatCanvas').style.display = previewTab === 'seat' ? 'block' : 'none';
  initSplitters();
  wireActionPropsAndJsonUI();
  await bridge.init();
  await initExportDirPrefs();
  await registry.refresh();
  const params = new URLSearchParams(location.search);
  const reqId = params.get('char') || 'dazhuang';
  loadCharacterSpec(registry.get(reqId), null, reqId);

  bridge.on('calibrator-open', async p => {
    await registry.refresh();
    const reqChar = p && p.charId;
    if (!reqChar || (curSpec && curSpec.id === reqChar)) {
      const target = reqChar ? registry.get(reqChar) : curSpec;
      if (target && !isDirty() && target.rev !== curSpec.rev) {
        loadCharacterSpec(target, null, target.id, {
          variant: curVariant, actId: curActId, frameIdx: curFrameIdx
        });
      } else {
        renderSourceSelectors();
        updateSaveUI();
      }
      return;
    }
    if (isDirty() && canAutoSaveNow()) {
      await saveAllChanges({ manual: false, silent: true });
    }
    const target = registry.get(reqChar);
    loadCharacterSpec(target, null, target.id);
  });
  bridge.on('calibrator-hide', () => {
    if (isDirty() && canAutoSaveNow()) {
      saveAllChanges({ manual: false, silent: true });
    }
  });
  bridge.on('calibrator-close-req', async p => {
    flushPendingDirtyWork();
    if (saveInFlight && savePromise) {
      try { await savePromise; } catch (_) {}
    }
    if (isDirty() && canAutoSaveNow()) {
      try { await saveAllChanges({ manual: false, silent: true }); } catch (_) {}
    }
    const gen = (p && Number.isFinite(p.gen)) ? p.gen : null;
    await bridge.destroyCalibrator(gen).catch(() => {});
  });
  bridge.on('characters-changed', async () => {
    await registry.refresh();
    renderSourceSelectors();
  });
  window.addEventListener('pagehide', () => {
    if (isDirty() && canAutoSaveNow()) saveAllChanges({ manual: false, silent: true });
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && isDirty() && canAutoSaveNow()) saveAllChanges({ manual: false, silent: true });
  });

  clearInterval(animTimer);
  animTimer = setInterval(() => {
    if (previewTab === 'seat' && animOn && curSpec && !document.hidden) {
      const act = curSpec.actionMap.get(curActId);
      const hasAnim = act && (
        act.frames.length > 1
        || (act.frames[0] && /\.(gif|webp)$/i.test(act.frames[0].file))
        || (effectiveMicroMotionCfg(act, curFrameIdx)?.enabled && effectiveMicroMotionCfg(act, curFrameIdx)?.box)
        || (effectiveBlinkCfg(act).mode === 'auto' && Array.isArray(effectiveEyeFixedList(act, curFrameIdx)) && effectiveEyeFixedList(act, curFrameIdx).length > 0)
      );
      if (hasAnim) {
        drawSeatPreview();
      }
    }
  }, 120);
}

boot();
