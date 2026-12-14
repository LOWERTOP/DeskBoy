// 形象与锚点校准器：支持内置/已安装形象、远程在线 URL、本地文件夹 / ZIP / 拖拽图片导入
import { bridge } from './bridge.js';
import {
  BUILTIN_DAZHUANG, BINDING_SLOTS, CharacterRegistry,
  normalizeManifest, resolveAssetUrls
} from './character.js';
import { loadMediaFrames, decodeBlobMedia } from './anim_decoder.js';

const GITHUB_ASSETS_BASE = 'https://raw.githubusercontent.com/LOWERTOP/DeskBoy/main/src/assets';
const IMAGE_EXT_RE = /\.(png|gif|webp|jpg|jpeg)$/i;

const registry = new CharacterRegistry();
const sessionChars = new Map();
const mediaCache = new Map();

let curSpec = null;
let curSessionKey = 'dazhuang';
let initialSpecJson = '';
let curVariant = 'base';
let sockBlack = true;
let curActId = 'glance';
let curFrameIdx = 0;
let zoom = 1.5;
let editMode = 'anchor'; // 'anchor' | 'grab'
let previewTab = 'seat'; // 'seat' | 'grid'
let ghostOn = true;
let animOn = true;
let cycleTimer = null;
let draggingPt = false;
let animTimer = 0;

const $ = id => document.getElementById(id);

function setToast(msg, isErr = false) {
  const el = $('toast');
  el.textContent = msg;
  el.style.color = isErr ? '#f87171' : '#4ade80';
}

function sanitizeId(raw, fallback = 'char') {
  const s = String(raw || '').toLowerCase()
    .replace(/[\s.]+/g, '_')
    .replace(/[^a-z0-9_-]/g, '')
    .replace(/^[_-]+|[_-]+$/g, '');
  return (s && s !== 'dazhuang') ? s.slice(0, 48) : `${fallback}_custom`;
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
  const buf = await blob.arrayBuffer();
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  // 查找 End of Central Directory (0x06054b50)
  let eocd = -1;
  const minOff = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minOff; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('无效的 ZIP 文件（未找到中央目录）');
  const totalEntries = view.getUint16(eocd + 10, true);
  const cdOffset = view.getUint32(eocd + 16, true);
  const utf8Dec = new TextDecoder('utf-8');
  const entries = [];
  let ptr = cdOffset;
  for (let i = 0; i < totalEntries; i++) {
    if (view.getUint32(ptr, true) !== 0x02014b50) break;
    const method = view.getUint16(ptr + 10, true);
    const compSize = view.getUint32(ptr + 20, true);
    const nameLen = view.getUint16(ptr + 28, true);
    const extraLen = view.getUint16(ptr + 30, true);
    const commentLen = view.getUint16(ptr + 32, true);
    const lfhOff = view.getUint32(ptr + 42, true);
    const name = utf8Dec.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen)).replace(/\\/g, '/');
    ptr += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith('/') || name.startsWith('__MACOSX/') || name.includes('..')) continue;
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

async function buildSpecFromVirtualFiles(rawFiles, sourceName) {
  const files = unwrapTopFolder(
    rawFiles
      .map(f => ({ ...f, path: f.path.replace(/\\/g, '/').replace(/^\/+/, '') }))
      .filter(f => f.path && !f.path.startsWith('__MACOSX/') && !f.path.split('/').pop().startsWith('.'))
  );
  const blobMap = new Map();
  let manifestJson = null;

  for (const f of files) {
    if (f.path === 'character.json') {
      const txt = f.file ? await f.file.text() : new TextDecoder('utf-8').decode(f.data);
      manifestJson = JSON.parse(txt);
      continue;
    }
    if (!IMAGE_EXT_RE.test(f.path)) continue;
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
        frames: list.map(x => ({ file: x.path })),
        blink: closedFile ? { mode: 'frame', closedFile } : { mode: 'none' }
      });
    }
    const id = sanitizeId(sourceName, 'custom');
    manifestJson = {
      schemaVersion: 1,
      id,
      name: sourceName || id,
      version: '1.0.0',
      avatar,
      defaultScale: 0.35,
      defaultAction: bindings.default || actions[0].id,
      canvas: { width: 600, height: 600, anchorX: 300, anchorY: 480, headTopY: 80, feetY: 540 },
      variants: [{ id: 'default', name: '默认', dir: '' }],
      bindings,
      actions
    };
  }

  return normalizeManifest(manifestJson, {
    id: manifestJson.id || sanitizeId(sourceName, 'custom'),
    blobMap
  });
}

// ---------------- 媒体缓存（支持多帧 & GIF/WebP 解码） ----------------
function assetRootFor(spec) {
  if (spec.baseUrl) return spec.baseUrl;
  return location.pathname.includes('/scripts/') ? '../src/assets' : 'assets';
}

async function getActionMedia(spec, variantId, act) {
  const out = [];
  for (let i = 0; i < act.frames.length; i++) {
    const f = act.frames[i];
    const urls = resolveAssetUrls(spec, variantId, f.file, {
      sockBlack,
      assetRoot: assetRootFor(spec),
      baseUrl: spec.baseUrl
    });
    const key = `${spec.id}|${variantId}|${sockBlack ? 1 : 0}|${spec.rev || 0}|${urls[0] || f.file}`;
    let media = mediaCache.get(key);
    if (!media) {
      media = await loadMediaFrames(urls, f.file);
      if (media) mediaCache.set(key, media);
    }
    if (!media) continue;
    for (let mi = 0; mi < media.frames.length; mi++) {
      const mf = media.frames[mi];
      out.push({
        source: mf.source,
        w: mf.source.naturalWidth || mf.source.width || 1,
        h: mf.source.naturalHeight || mf.source.height || 1,
        dur: mf.dur ?? f.dur ?? act.frameDur ?? 0.24,
        frameCfg: f,
        isSubFrame: media.frames.length > 1
      });
    }
  }
  return out;
}

function effectiveFrameParams(act, frameIdx) {
  const f = act.frames[Math.min(frameIdx, act.frames.length - 1)] || act.frames[0];
  return f;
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

function buildExportManifest() {
  const raw = JSON.parse(JSON.stringify(curSpec.raw || {}));
  raw.schemaVersion = curSpec.schemaVersion || 1;
  raw.id = curSpec.id;
  raw.name = curSpec.name;
  raw.version = curSpec.version || '1.0.0';
  if (curSpec.avatar) raw.avatar = curSpec.avatar;
  raw.defaultScale = curSpec.defaultScale;
  raw.defaultAction = curSpec.defaultAction;
  raw.canvas = { ...curSpec.canvas };
  raw.variants = curSpec.variants.map(v => ({ id: v.id, name: v.name, dir: v.dir }));
  raw.bindings = { ...curSpec.bindings };
  raw.actions = curSpec.actions.map(a => {
    const obj = {
      id: a.id,
      label: a.label,
      category: a.category,
      playback: a.playback,
      frameDur: a.frameDur,
      dwell: a.dwell,
      frames: a.frames.map(f => {
        const fo = { file: f.file };
        if (Number.isFinite(f.ax)) fo.ax = Math.round(f.ax);
        if (Number.isFinite(f.ay)) fo.ay = Math.round(f.ay);
        if (Number.isFinite(f.s)) fo.s = Math.round(f.s * 100) / 100;
        if (Number.isFinite(f.dur)) fo.dur = f.dur;
        return fo;
      }),
      blink: a.blink,
      effects: a.effects
    };
    if (a.grabPoint) obj.grabPoint = { x: Math.round(a.grabPoint.x), y: Math.round(a.grabPoint.y) };
    if (a.projectile) obj.projectile = a.projectile;
    return obj;
  });
  return raw;
}

function updateExportBox() {
  $('outBox').value = JSON.stringify(buildExportManifest(), null, 2);
}

function actionBindingBadges(actId) {
  const out = [];
  for (const s of BINDING_SLOTS) {
    if (curSpec.bindings && curSpec.bindings[s.key] === actId) out.push(s.label);
  }
  return out;
}

function renderSourceSelectors() {
  const sel = $('charSelect');
  const all = new Map();
  all.set(BUILTIN_DAZHUANG.id, { spec: BUILTIN_DAZHUANG, label: '大壮（内置）' });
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
  vSel.innerHTML = vars.map(v => `<option value="${v.id}">${v.name}</option>`).join('');
  if (!vars.some(v => v.id === curVariant)) curVariant = vars[0].id;
  vSel.value = curVariant;

  const isDazhuang = curSpec && curSpec.id === 'dazhuang';
  $('sockWrap').style.display = isDazhuang ? 'flex' : 'none';

  const canSaveTauri = bridge.isDesktop() && curSpec && !curSpec.builtin && !curSpec.blobMap && !curSpec.baseUrl;
  $('btnSaveTauri').style.display = canSaveTauri ? 'inline-block' : 'none';
}

function renderActionList() {
  const list = $('poseList');
  list.innerHTML = '';
  for (const act of curSpec.actions) {
    const item = document.createElement('div');
    item.className = 'pose-item' + (act.id === curActId ? ' active' : '');
    item.dataset.key = act.id;
    const f0 = act.frames[0] || {};
    const thumb = resolveAssetUrls(curSpec, curVariant, f0.file, {
      sockBlack,
      assetRoot: assetRootFor(curSpec),
      baseUrl: curSpec.baseUrl
    })[0] || '';
    const binds = actionBindingBadges(act.id);
    const axStr = Number.isFinite(f0.ax) ? f0.ax : 'auto';
    const ayStr = Number.isFinite(f0.ay) ? f0.ay : 'auto';
    const sStr = Number.isFinite(f0.s) ? f0.s.toFixed(2) : '1.00';
    item.innerHTML = `
      <img src="${thumb}" alt="">
      <div class="pose-meta">
        <div class="pose-name">
          <span>${act.label}</span>
          <span style="color:var(--muted);font-weight:400;font-size:11px">${act.id}</span>
          ${act.frames.length > 1 ? `<span class="tag">${act.frames.length}帧</span>` : ''}
          ${binds.map(b => `<span class="tag bind">${b}</span>`).join('')}
        </div>
        <div class="pose-coord">(${axStr}, ${ayStr}) · s=${sStr}</div>
      </div>`;
    item.onclick = () => selectAction(act.id);
    list.appendChild(item);
  }
}

function refreshListRow(actId) {
  const item = document.querySelector(`.pose-item[data-key="${actId}"]`);
  const act = curSpec.actionMap.get(actId);
  if (!item || !act) return;
  const f = effectiveFrameParams(act, curFrameIdx);
  const axStr = Number.isFinite(f.ax) ? f.ax : 'auto';
  const ayStr = Number.isFinite(f.ay) ? f.ay : 'auto';
  const sStr = Number.isFinite(f.s) ? f.s.toFixed(2) : '1.00';
  item.querySelector('.pose-coord').textContent = `(${axStr}, ${ayStr}) · s=${sStr}`;
}

async function selectAction(actId) {
  if (!curSpec.actionMap.has(actId)) {
    actId = curSpec.actions[0] ? curSpec.actions[0].id : '';
  }
  curActId = actId;
  curFrameIdx = 0;
  document.querySelectorAll('.pose-item').forEach(el => el.classList.toggle('active', el.dataset.key === actId));
  const act = curSpec.actionMap.get(curActId);
  if (!act) return;

  const media = await getActionMedia(curSpec, curVariant, act);
  const fc = $('frameCtrl');
  if (act.frames.length > 1 || media.length > 1) {
    fc.style.display = 'flex';
    const sel = $('frameSelect');
    const count = Math.max(act.frames.length, media.length);
    sel.innerHTML = Array.from({ length: count }, (_, i) =>
      `<option value="${i}">帧 ${i + 1}/${count}</option>`).join('');
    sel.value = '0';
  } else {
    fc.style.display = 'none';
  }

  if (actId === curSpec.bindings.drag && !act.grabPoint) {
    editMode = 'anchor';
  }
  await syncInputs();
  await drawEditor();
  drawPreviews();
}

function setEditMode(m) {
  editMode = m;
  $('modeAnchor').classList.toggle('active', m === 'anchor');
  $('modeGrab').classList.toggle('active', m === 'grab');
  const act = curSpec.actionMap.get(curActId);
  $('btnClearGrab').style.display = (m === 'grab' && act && act.grabPoint) ? 'inline-block' : 'none';
  syncInputs();
}

async function syncInputs() {
  const act = curSpec.actionMap.get(curActId);
  if (!act) return;
  const f = effectiveFrameParams(act, curFrameIdx);
  const media = await getActionMedia(curSpec, curVariant, act);
  const mf = media[Math.min(curFrameIdx, media.length - 1)];
  const defAx = mf ? Math.round(mf.w * 0.5) : 150;
  const defAy = mf ? Math.round(mf.h * 0.85) : 300;
  if (!Number.isFinite(f.ax)) f.ax = defAx;
  if (!Number.isFinite(f.ay)) f.ay = defAy;
  if (!Number.isFinite(f.s)) f.s = 1.0;

  if (editMode === 'grab') {
    if (!act.grabPoint) act.grabPoint = { x: Math.round(defAx), y: 12 };
    $('inAx').value = Math.round(act.grabPoint.x);
    $('inAy').value = Math.round(act.grabPoint.y);
  } else {
    $('inAx').value = Math.round(f.ax);
    $('inAy').value = Math.round(f.ay);
  }
  $('inS').value = f.s.toFixed(2);
  $('btnClearGrab').style.display = (act.grabPoint) ? 'inline-block' : 'none';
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

async function drawEditor() {
  const act = curSpec.actionMap.get(curActId);
  if (!act) return;
  const media = await getActionMedia(curSpec, curVariant, act);
  const mf = media[Math.min(curFrameIdx, media.length - 1)];
  if (!mf) return;
  const c = $('editCanvas');
  c.width = Math.max(1, Math.round(mf.w * zoom));
  c.height = Math.max(1, Math.round(mf.h * zoom));
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, c.width, c.height);
  ctx.imageSmoothingEnabled = zoom < 1;
  ctx.drawImage(mf.source, 0, 0, c.width, c.height);

  const f = effectiveFrameParams(act, curFrameIdx);
  const ax = Number.isFinite(f.ax) ? f.ax : Math.round(mf.w * 0.5);
  const ay = Number.isFinite(f.ay) ? f.ay : Math.round(mf.h * 0.85);
  drawCrosshair(ctx, ax * zoom, ay * zoom, '#00f0ff', `锚点 (${ax}, ${ay})`);
  if (act.grabPoint) {
    drawCrosshair(ctx, act.grabPoint.x * zoom, act.grabPoint.y * zoom, '#39ff14',
      `抓点 (${act.grabPoint.x}, ${act.grabPoint.y})`);
  }
}

function pickAnimFrame(media, act, tSec) {
  if (!media.length) return null;
  if (media.length === 1 || !animOn) {
    return media[Math.min(curFrameIdx, media.length - 1)];
  }
  const durs = media.map(m => Math.max(0.03, m.dur || act.frameDur || 0.24));
  const total = durs.reduce((a, b) => a + b, 0);
  let t = tSec % total;
  for (let i = 0; i < media.length; i++) {
    if (t < durs[i] || i === media.length - 1) return media[i];
    t -= durs[i];
  }
  return media[0];
}

async function drawSeatPreview() {
  const c = $('seatCanvas');
  const ctx = c.getContext('2d');
  const cv = curSpec.canvas;
  const scale = c.width / cv.width;
  c.height = Math.round(cv.height * scale);
  ctx.clearRect(0, 0, c.width, c.height);

  const ax = cv.anchorX * scale;
  const ay = cv.anchorY * scale;

  ctx.fillStyle = '#252932';
  ctx.fillRect(0, ay, c.width, c.height - ay);
  ctx.fillStyle = '#303643';
  ctx.fillRect(14, ay, c.width - 28, 28);
  ctx.fillStyle = '#64748b';
  ctx.font = '11px sans-serif';
  ctx.fillText('模拟窗口上边缘（落坐基准线）', 22, ay + 18);

  const defId = curSpec.bindings.default || curSpec.defaultAction;
  if (ghostOn && defId && curActId !== defId && curSpec.actionMap.has(defId)) {
    const gAct = curSpec.actionMap.get(defId);
    const gm = await getActionMedia(curSpec, curVariant, gAct);
    if (gm[0]) {
      const gf = gAct.frames[0];
      const gax = Number.isFinite(gf.ax) ? gf.ax : gm[0].w * 0.5;
      const gay = Number.isFinite(gf.ay) ? gf.ay : gm[0].h * 0.85;
      const gs = Number.isFinite(gf.s) ? gf.s : 1;
      const dx = (cv.anchorX - gax * gs) * scale;
      const dy = (cv.anchorY - gay * gs) * scale;
      ctx.save();
      ctx.globalAlpha = 0.26;
      ctx.drawImage(gm[0].source, dx, dy, gm[0].w * gs * scale, gm[0].h * gs * scale);
      ctx.restore();
    }
  }

  const act = curSpec.actionMap.get(curActId);
  if (act) {
    const media = await getActionMedia(curSpec, curVariant, act);
    const mf = pickAnimFrame(media, act, performance.now() / 1000);
    if (mf) {
      const f = effectiveFrameParams(act, curFrameIdx);
      const fax = Number.isFinite(f.ax) ? f.ax : mf.w * 0.5;
      const fay = Number.isFinite(f.ay) ? f.ay : mf.h * 0.85;
      const fs = Number.isFinite(f.s) ? f.s : 1;
      const dx = (cv.anchorX - fax * fs) * scale;
      const dy = (cv.anchorY - fay * fs) * scale;
      ctx.drawImage(mf.source, dx, dy, mf.w * fs * scale, mf.h * fs * scale);
    }
  }

  ctx.strokeStyle = '#00f0ff';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(0, ay); ctx.lineTo(c.width, ay);
  ctx.moveTo(ax, ay - 14); ctx.lineTo(ax, ay + 14);
  ctx.stroke();
}

async function drawGridPreview() {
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
    if (media[0]) {
      const f = act.frames[0];
      const fax = Number.isFinite(f.ax) ? f.ax : media[0].w * 0.5;
      const fay = Number.isFinite(f.ay) ? f.ay : media[0].h * 0.85;
      const fs = Number.isFinite(f.s) ? f.s : 1;
      const dx = ox + cellW / 2 - fax * fs * s;
      const dy = baseY - fay * fs * s;
      ctx.drawImage(media[0].source, dx, dy, media[0].w * fs * s, media[0].h * fs * s);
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

function loadCharacterSpec(spec, labelInSession = null, sessionKey = null) {
  curSpec = normalizeManifest(JSON.parse(JSON.stringify(spec.raw || spec)), {
    id: spec.id,
    rev: spec.rev || 0,
    baseUrl: spec.baseUrl || '',
    blobMap: spec.blobMap || null
  });
  initialSpecJson = JSON.stringify(buildExportManifest());
  curSessionKey = sessionKey || curSpec.id;
  if (labelInSession) {
    sessionChars.set(curSessionKey, { spec: curSpec, label: labelInSession });
  }
  curVariant = (curSpec.variants[0] && curSpec.variants[0].id) || 'default';
  curActId = curSpec.defaultAction || (curSpec.actions[0] && curSpec.actions[0].id) || '';
  renderSourceSelectors();
  syncCanvasInputs();
  renderActionList();
  selectAction(curActId);
}

async function appendPickedImageFiles(fileList) {
  const files = Array.from(fileList || []).filter(f => IMAGE_EXT_RE.test(f.name));
  if (!files.length) return setToast('未识别到 PNG / GIF / WebP / JPG 图片', true);
  if (curSpec.builtin) {
    // 若当前是内置大壮，自动新建一个临时可编辑角色，避免污染内置资产
    const spec = await buildSpecFromVirtualFiles(files.map(f => ({ path: f.name, file: f })), 'custom_pet');
    loadCharacterSpec(spec, `${spec.name}（本地图片）`);
    setToast(`已创建新角色「${spec.name}」并载入 ${files.length} 张素材`);
    return;
  }

  if (!(curSpec.blobMap instanceof Map)) curSpec.blobMap = new Map();
  const baseRaw = files[0].name.replace(/\.[^.]+$/, '').replace(/[_\-\s]*\d+$/, '') || 'new_action';
  let aid = sanitizeId(baseRaw, 'act');
  let n = 2;
  while (curSpec.actionMap.has(aid)) { aid = `${sanitizeId(baseRaw, 'act')}_${n++}`; }

  const frames = [];
  for (const f of files) {
    const rel = `actions/${f.name}`;
    const url = URL.createObjectURL(f);
    curSpec.blobMap.set(rel, url);
    curSpec.blobMap.set(rel.toLowerCase(), url);
    frames.push({ file: rel, ax: null, ay: null, s: 1.0, dur: null });
  }
  const act = {
    id: aid, label: baseRaw, category: 'idle', playback: 'loop',
    frameDur: 0.24, dwell: [8, 18], frames, grabPoint: null,
    blink: { mode: 'none' }, projectile: null, effects: {}
  };
  curSpec.actions.push(act);
  curSpec.actionMap.set(aid, act);
  renderActionList();
  await selectAction(aid);
  setToast(`已追加动作「${act.label}」（${frames.length} 帧）`);
}

// ---------------- 交互事件绑定 ----------------
function applyPointDelta(px, py) {
  const act = curSpec.actionMap.get(curActId);
  if (!act) return;
  if (editMode === 'grab') {
    act.grabPoint = { x: Math.round(px), y: Math.round(py) };
  } else {
    const f = effectiveFrameParams(act, curFrameIdx);
    f.ax = Math.round(px);
    f.ay = Math.round(py);
  }
  syncInputs();
  refreshListRow(curActId);
  drawEditor();
  drawPreviews();
}

function eventToImgPt(ev) {
  const c = $('editCanvas');
  const r = c.getBoundingClientRect();
  return [(ev.clientX - r.left) / zoom, (ev.clientY - r.top) / zoom];
}

$('editCanvas').addEventListener('pointerdown', ev => {
  if (ev.button !== 0) return;
  draggingPt = true;
  $('editCanvas').setPointerCapture(ev.pointerId);
  const [x, y] = eventToImgPt(ev);
  applyPointDelta(x, y);
});
$('editCanvas').addEventListener('pointermove', ev => {
  const [x, y] = eventToImgPt(ev);
  $('hoverInfo').textContent = `鼠标坐标: (${Math.round(x)}, ${Math.round(y)})`;
  if (draggingPt) applyPointDelta(x, y);
});
$('editCanvas').addEventListener('pointerup', () => { draggingPt = false; });

for (const [id, key] of [['cW', 'width'], ['cH', 'height'], ['cAx', 'anchorX'], ['cAy', 'anchorY'], ['cHead', 'headTopY'], ['cFeet', 'feetY']]) {
  $(id).addEventListener('input', () => {
    const v = parseInt($(id).value, 10);
    if (!Number.isFinite(v)) return;
    curSpec.canvas[key] = v;
    $('canvasBadge').textContent = `${curSpec.canvas.width}×${curSpec.canvas.height}`;
    updateExportBox();
    drawPreviews();
  });
}

$('inAx').addEventListener('input', () => {
  const v = parseInt($('inAx').value, 10);
  const act = curSpec.actionMap.get(curActId);
  if (!Number.isFinite(v) || !act) return;
  if (editMode === 'grab') {
    act.grabPoint = act.grabPoint || { x: 0, y: 0 };
    act.grabPoint.x = v;
  } else {
    effectiveFrameParams(act, curFrameIdx).ax = v;
  }
  refreshListRow(curActId); updateExportBox(); drawEditor(); drawPreviews();
});

$('inAy').addEventListener('input', () => {
  const v = parseInt($('inAy').value, 10);
  const act = curSpec.actionMap.get(curActId);
  if (!Number.isFinite(v) || !act) return;
  if (editMode === 'grab') {
    act.grabPoint = act.grabPoint || { x: 0, y: 0 };
    act.grabPoint.y = v;
  } else {
    effectiveFrameParams(act, curFrameIdx).ay = v;
  }
  refreshListRow(curActId); updateExportBox(); drawEditor(); drawPreviews();
});

$('inS').addEventListener('input', () => {
  const v = parseFloat($('inS').value);
  const act = curSpec.actionMap.get(curActId);
  if (!Number.isFinite(v) || v < 0.1 || v > 5 || !act) return;
  effectiveFrameParams(act, curFrameIdx).s = Math.round(v * 100) / 100;
  refreshListRow(curActId); updateExportBox(); drawEditor(); drawPreviews();
});

document.querySelectorAll('[data-zoom]').forEach(btn => {
  btn.onclick = () => {
    zoom = parseFloat(btn.dataset.zoom);
    document.querySelectorAll('[data-zoom]').forEach(b => b.classList.toggle('active', b === btn));
    drawEditor();
  };
});

$('frameSelect').onchange = () => {
  curFrameIdx = parseInt($('frameSelect').value, 10) || 0;
  syncInputs(); drawEditor(); drawPreviews();
};

$('btnSyncFrames').onclick = () => {
  const act = curSpec.actionMap.get(curActId);
  if (!act) return;
  const f = effectiveFrameParams(act, curFrameIdx);
  for (const fr of act.frames) {
    fr.ax = f.ax; fr.ay = f.ay; fr.s = f.s;
  }
  updateExportBox();
  setToast('已把当前帧定位同步到本动作全部帧');
};

$('modeAnchor').onclick = () => setEditMode('anchor');
$('modeGrab').onclick = () => setEditMode('grab');
$('btnClearGrab').onclick = () => {
  const act = curSpec.actionMap.get(curActId);
  if (act) {
    act.grabPoint = null;
    setEditMode('anchor');
    drawEditor();
    setToast('已清除抓点');
  }
};

$('tabSeat').onclick = () => {
  previewTab = 'seat';
  $('tabSeat').classList.add('active');
  $('tabGrid').classList.remove('active');
  $('seatCanvas').style.display = 'block';
  $('gridCanvas').style.display = 'none';
  $('seatOpts').style.display = 'flex';
  drawPreviews();
};
$('tabGrid').onclick = () => {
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

$('charSelect').onchange = () => {
  const id = $('charSelect').value;
  if (sessionChars.has(id)) {
    loadCharacterSpec(sessionChars.get(id).spec, null, id);
  } else {
    loadCharacterSpec(registry.get(id), null, id);
  }
};

$('varSelect').onchange = () => {
  curVariant = $('varSelect').value;
  renderActionList(); drawEditor(); drawPreviews();
};

$('btnSockBlack').onclick = () => {
  sockBlack = !sockBlack;
  $('btnSockBlack').classList.toggle('active', sockBlack);
  $('btnSockBlack').textContent = sockBlack ? '黑袜' : '白袜';
  renderActionList(); drawEditor(); drawPreviews();
};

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
    loadCharacterSpec(spec, `${spec.name}（本地目录）`);
    setToast(`已载入本地目录「${spec.name}」（${spec.actions.length} 个动作）`);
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
    const entries = await parseZipBlob(file);
    const name = file.name.replace(/\.(zip|deskboy)$/i, '');
    const spec = await buildSpecFromVirtualFiles(entries, name);
    loadCharacterSpec(spec, `${spec.name}（ZIP）`);
    setToast(`已载入 ZIP「${spec.name}」（${spec.actions.length} 个动作）`);
  } catch (err) {
    setToast('解析 ZIP 失败：' + err.message, true);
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
  if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) {
    await appendPickedImageFiles(e.dataTransfer.files);
  }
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
    loadCharacterSpec(spec, `${spec.name}（在线）`);
    setToast(`已在线加载「${spec.name}」（${spec.actions.length} 个动作）`);
  } catch (err) {
    setToast('在线加载失败：' + err.message, true);
  }
}

$('btnLoadUrl').onclick = () => loadFromRemoteUrl($('remoteUrl').value);
$('btnLoadGithub').onclick = () => {
  const onlineDz = normalizeManifest(BUILTIN_DAZHUANG.raw, {
    id: 'dazhuang',
    baseUrl: GITHUB_ASSETS_BASE
  });
  loadCharacterSpec(onlineDz, '大壮（GitHub 在线）', 'dazhuang_online');
  setToast('已切换到 GitHub main 分支在线素材源');
};

$('btnSaveTauri').onclick = async () => {
  try {
    const manifest = buildExportManifest();
    await bridge.saveCharacterManifest(curSpec.id, manifest);
    await registry.refresh();
    initialSpecJson = JSON.stringify(manifest);
    setToast(`已保存「${curSpec.name}」并同步热刷新桌宠！`);
  } catch (err) {
    setToast('保存失败：' + err, true);
  }
};

$('btnDownload').onclick = () => {
  updateExportBox();
  const blob = new Blob([$('outBox').value], { type: 'application/json;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'character.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
  setToast('已下载 character.json');
};

$('btnCopy').onclick = async () => {
  updateExportBox();
  const box = $('outBox');
  let ok = false;
  try { await navigator.clipboard.writeText(box.value); ok = true; } catch (_) {}
  if (!ok) { box.select(); ok = document.execCommand('copy'); }
  setToast(ok ? '已复制 character.json 到剪贴板' : '请手动全选文本框复制');
};

$('btnImportText').onclick = () => {
  try {
    const parsed = JSON.parse($('outBox').value.trim());
    if (parsed.POSE_LAYOUT) {
      // 兼容旧版 anchor_picker 导出的 POSE_LAYOUT JSON
      for (const act of curSpec.actions) {
        const hit = parsed.POSE_LAYOUT[act.id];
        if (hit && Number.isFinite(hit.ax) && Number.isFinite(hit.ay)) {
          act.frames[0].ax = Math.round(hit.ax);
          act.frames[0].ay = Math.round(hit.ay);
          if (Number.isFinite(hit.s)) act.frames[0].s = hit.s;
        }
      }
      if (parsed.STRUGGLE_GRAB && curSpec.actionMap.has('struggle')) {
        curSpec.actionMap.get('struggle').grabPoint = {
          x: Math.round(parsed.STRUGGLE_GRAB.x),
          y: Math.round(parsed.STRUGGLE_GRAB.y)
        };
      }
      renderActionList(); syncInputs(); drawEditor(); drawPreviews();
      return setToast('已导入旧版 POSE_LAYOUT 数据');
    }
    const spec = normalizeManifest(parsed, {
      id: curSpec.id,
      rev: curSpec.rev,
      baseUrl: curSpec.baseUrl,
      blobMap: curSpec.blobMap
    });
    loadCharacterSpec(spec);
    setToast('已导入 character.json');
  } catch (err) {
    setToast('JSON 解析失败：' + err.message, true);
  }
};

$('btnResetOne').onclick = () => {
  const orig = JSON.parse(initialSpecJson);
  const origAct = (orig.actions || []).find(a => a.id === curActId);
  const curAct = curSpec.actionMap.get(curActId);
  if (!origAct || !curAct) return;
  curAct.frames = origAct.frames;
  curAct.grabPoint = origAct.grabPoint || null;
  refreshListRow(curActId); syncInputs(); drawEditor(); drawPreviews();
  setToast(`已还原 ${curActId}`);
};

$('btnResetAll').onclick = () => {
  const orig = JSON.parse(initialSpecJson);
  const spec = normalizeManifest(orig, {
    id: curSpec.id,
    rev: curSpec.rev,
    baseUrl: curSpec.baseUrl,
    blobMap: curSpec.blobMap
  });
  loadCharacterSpec(spec);
  setToast('已恢复初始参数');
};

window.addEventListener('keydown', e => {
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) return;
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
    act.grabPoint = act.grabPoint || { x: 0, y: 0 };
    act.grabPoint.x += dx;
    act.grabPoint.y += dy;
  } else {
    const f = effectiveFrameParams(act, curFrameIdx);
    f.ax = (f.ax || 0) + dx;
    f.ay = (f.ay || 0) + dy;
  }
  syncInputs(); refreshListRow(curActId); drawEditor(); drawPreviews();
});

async function boot() {
  await bridge.init();
  await registry.refresh();
  const params = new URLSearchParams(location.search);
  const reqId = params.get('char') || 'dazhuang';
  loadCharacterSpec(registry.get(reqId));

  bridge.on('calibrator-open', async p => {
    await registry.refresh();
    const target = p && p.charId ? registry.get(p.charId) : curSpec;
    loadCharacterSpec(target);
  });
  bridge.on('characters-changed', async () => {
    await registry.refresh();
    renderSourceSelectors();
  });

  clearInterval(animTimer);
  animTimer = setInterval(() => {
    if (previewTab === 'seat' && animOn && curSpec) {
      const act = curSpec.actionMap.get(curActId);
      if (act && (act.frames.length > 1 || (act.frames[0] && /\.(gif|webp)$/i.test(act.frames[0].file)))) {
        drawSeatPreview();
      }
    }
  }, 120);
}

boot();
