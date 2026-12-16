// 角色清单规范、内置大壮适配、URL 解析与运行时角色注册表
import {
  POSE_CANVAS, STRUGGLE_GRAB, POSE_LAYOUT, FILES, ACTIONS,
  NO_LOOP, ONESHOT, SKINS, SKIN_DIRS, DEFAULT_SKIN, POSE_REF,
  EYE_COARSE, EYE_FIXED, MICRO_MOTION, DEFAULT_SCALE, DWELL
} from './config.js';
import { bridge } from './bridge.js';

export const BINDING_SLOTS = [
  { key: 'default', label: '默认待机', desc: '启动或回退时的基础动作' },
  { key: 'drag', label: '拎起拖拽', desc: '鼠标按住拖动角色时播放' },
  { key: 'throwFly', label: '抛出飞行', desc: '快速甩出抛飞时播放' },
  { key: 'throwLand', label: '落地翻滚', desc: '抛飞砸到任务栏落地时播放' },
  { key: 'typing', label: '打字互动', desc: '监听到全局键盘敲击时切换' },
  { key: 'hover', label: '悬停互动', desc: '鼠标悬停角色 2 秒时切换' },
  { key: 'music', label: '听歌检测', desc: '检测到系统播放声音时切换' },
  { key: 'remindBoard', label: '提醒举牌', desc: '闹钟到期展示提醒牌时切换' },
  { key: 'remindThrow', label: '超时投掷', desc: '提醒超时未取消时循环投掷道具' }
];

const FILE_MAP = new Map(FILES);
const POSE_REF_BY_STEM = new Map();
for (const [actKey, ref] of Object.entries(POSE_REF)) {
  if (Array.isArray(ref) && ref.length >= 2) {
    POSE_REF_BY_STEM.set(actKey.toLowerCase(), [ref[0], ref[1]]);
    const stem = FILE_MAP.get(actKey);
    if (stem) POSE_REF_BY_STEM.set(stem.toLowerCase(), [ref[0], ref[1]]);
  }
}

export function inferLegacyRefSize(filePath, rawW, rawH, frame = null) {
  if (frame && Array.isArray(frame.refSize) && frame.refSize.length >= 2) {
    const rw = Number(frame.refSize[0]) || 0;
    const rh = Number(frame.refSize[1]) || 0;
    if (rw > 0 && rh > 0) return [Math.round(rw), Math.round(rh)];
  }
  if (!filePath || !Number.isFinite(rawW) || !Number.isFinite(rawH)) return null;
  const clean = String(filePath).replace(/\\/g, '/').split('/').pop() || '';
  const stem = clean.replace(/\.[^.]+$/, '').toLowerCase();
  const ref = POSE_REF_BY_STEM.get(stem);
  if (!ref) return null;
  const [refW, refH] = ref;
  if (rawW <= refW * 1.3 || rawH <= refH * 1.3) return null;
  if (frame) {
    if (Number.isFinite(frame.ax) && frame.ax > refW * 1.15) return null;
    if (Number.isFinite(frame.ay) && frame.ay > refH * 1.15) return null;
    if (Number.isFinite(frame.s) && frame.s < 0.65) return null;
  }
  return [refW, refH];
}

function buildBuiltinDazhuangRaw() {
  const actions = [];
  for (const [id, label] of ACTIONS) {
    if (id === 'music') {
      const mFrames = [
        ['music', 'hp1'], ['music2', 'hp2'], ['music3', 'hp3'], ['music2', 'hp2']
      ].map(([lk, prefix]) => {
        const lay = POSE_LAYOUT[lk] || { ax: 199, ay: 408, s: 0.96 };
        const ref = POSE_REF[lk];
        return {
          file: `${prefix}.webp`,
          ax: lay.ax,
          ay: lay.ay,
          s: lay.s,
          dur: 0.24,
          ...(ref ? { refSize: ref.slice() } : {})
        };
      });
      actions.push({
        id: 'music',
        label,
        category: 'trigger',
        playback: 'loop',
        frameDur: 0.24,
        dwell: DWELL.slice(),
        frames: mFrames,
        blink: {
          mode: 'auto',
          frameKeys: ['music', 'music2', 'music3', 'music2'],
          eyeFixedList: [EYE_FIXED.music, EYE_FIXED.music2, EYE_FIXED.music3, EYE_FIXED.music2]
        },
        effects: {
          legSwing: false,
          microMotion: {
            ...MICRO_MOTION.music,
            box: MICRO_MOTION.music.box.slice(),
            frameKeys: ['music', 'music2', 'music3', 'music2'],
            list: [MICRO_MOTION.music, MICRO_MOTION.music2, MICRO_MOTION.music3, MICRO_MOTION.music2]
          },
          notes: {
            enabled: true,
            spots: [[0.250, 0.200], [0.195, 0.100], [0.325, 0.045],
              [0.675, 0.045], [0.805, 0.100], [0.750, 0.200]]
          }
        }
      });
      continue;
    }

    if (id === 'sock') {
      const durs = [0.46, 0.46, 0.42, 0.52, 0.62];
      const sFrames = ['sock1', 'sock2', 'sock3', 'sock4', 'sock5'].map((k, idx) => {
        const lay = POSE_LAYOUT[k] || { ax: 180, ay: 346, s: 1.08 };
        const ref = POSE_REF[k];
        return {
          file: `${k}.webp`,
          ax: lay.ax,
          ay: lay.ay,
          s: lay.s,
          dur: durs[idx],
          ...(ref ? { refSize: ref.slice() } : {})
        };
      });
      actions.push({
        id: 'sock',
        label,
        category: 'trigger',
        // 扔袜子激活后循环回第一帧，不停留在最后一帧（提醒/预览/启用均然）
        playback: 'loop',
        frameDur: 0.45,
        dwell: DWELL.slice(),
        frames: sFrames,
        blink: {
          mode: 'auto',
          frameKeys: ['sock1', 'sock2', 'sock3', 'sock4', 'sock5'],
          eyeFixedList: [EYE_FIXED.sock1, EYE_FIXED.sock2, EYE_FIXED.sock3, EYE_FIXED.sock4, EYE_FIXED.sock5]
        },
        projectile: {
          file: 'sockfly.webp',
          launchFrame: 4,
          origin: [0.26, 0.28]
        },
        effects: {
          legSwing: false,
          microMotion: {
            ...MICRO_MOTION.sock1,
            box: MICRO_MOTION.sock1.box.slice(),
            frameKeys: ['sock1', 'sock2', 'sock3', 'sock4', 'sock5'],
            list: [MICRO_MOTION.sock1, MICRO_MOTION.sock2, MICRO_MOTION.sock3, MICRO_MOTION.sock4, MICRO_MOTION.sock5]
          }
        }
      });
      continue;
    }

    const prefix = FILE_MAP.get(id) || id;
    const lay = POSE_LAYOUT[id] || { ax: 180, ay: 380, s: 1.0 };
    const category = ONESHOT.includes(id)
      ? 'oneshot'
      : (NO_LOOP.includes(id) ? 'trigger' : 'idle');

    const blink = EYE_FIXED[id]
      ? { mode: 'auto', eyeFixed: EYE_FIXED[id] }
      : (EYE_COARSE[id] ? { mode: 'auto', eyeCoarse: EYE_COARSE[id] } : { mode: 'none' });

    const effects = { legSwing: false };
    if (MICRO_MOTION[id]) {
      effects.microMotion = { ...MICRO_MOTION[id], box: MICRO_MOTION[id].box.slice() };
    }
    if (['huglegs', 'sniff', 'sitgrieve', 'scratch', 'footup'].includes(id)) effects.hugSway = { enabled: true }; // 委屈类：轻晃+抽泣微颤
    if (id === 'doze' || id === 'sad') effects.zzz = { enabled: true, origin: [0.62, 0.15] }; // 上游2.3.0: 睡觉Zzz
    if (id === 'typing') {
      effects.handTap = {
        enabled: true,
        boxL: [0.205, 0.44, 0.440, 0.605],
        boxR: [0.590, 0.43, 0.855, 0.605]
      };
      effects.typingBubbles = { enabled: true };
      effects.sweat = { enabled: true };
    } else if (id === 'shy') {
      effects.shyScratch = { enabled: true, box: [0.300, 0.095, 0.475, 0.215] };
      effects.blush = { enabled: true, cheeks: [[0.545, 0.325, 0.058], [0.695, 0.320, 0.050]] };
    } else if (id === 'struggle') {
      effects.dizzy = { enabled: true, origin: [0.68, 0.14] };
    }

    const ref = POSE_REF[id];
    actions.push({
      id,
      label,
      category,
      playback: 'loop',
      frameDur: 0.24,
      dwell: DWELL.slice(),
      frames: [{ file: `${prefix}.webp`, ax: lay.ax, ay: lay.ay, s: lay.s, ...(ref ? { refSize: ref.slice() } : {}) }],
      grabPoint: id === 'struggle' ? { ...STRUGGLE_GRAB } : null,
      blink,
      effects
    });
  }

  return {
    schemaVersion: 1,
    id: 'dazhuang',
    name: '大壮',
    author: 'LOWERTOP',
    version: '2.3.0-5-Dev.07',
    builtin: true,
    avatar: 'avatar_shy.png',
    defaultScale: DEFAULT_SCALE,
    defaultAction: 'glance',
    canvas: {
      width: POSE_CANVAS.W,
      height: POSE_CANVAS.H,
      anchorX: POSE_CANVAS.anchorX,
      anchorY: POSE_CANVAS.anchorY,
      headTopY: 125,
      feetY: 605
    },
    variants: SKINS.map(([id, name]) => ({
      id,
      name,
      dir: SKIN_DIRS[id] || ''
    })),
    bindings: {
      default: 'glance',
      drag: 'struggle',
      throwFly: 'fall',
      throwLand: 'tumble',
      typing: 'typing',
      hover: 'shy',
      music: 'music',
      remindBoard: 'sign',
      remindThrow: 'sock'
    },
    actions
  };
}

const numOrNull = v => (
  v !== null && v !== undefined && v !== '' && typeof v !== 'boolean' && Number.isFinite(Number(v))
    ? Number(v) : null
);

export function normalizeManifest(raw, meta = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const id = String(meta.id || src.id || 'custom').trim() || 'custom';
  const name = String(src.name || id);
  const c = src.canvas && typeof src.canvas === 'object' ? src.canvas : {};
  const width = Math.max(64, Number(c.width) || 600);
  const height = Math.max(64, Number(c.height) || 600);
  const axN = numOrNull(c.anchorX);
  const ayN = numOrNull(c.anchorY);
  const headN = numOrNull(c.headTopY);
  const feetN = numOrNull(c.feetY);
  const anchorX = axN !== null ? axN : Math.round(width * 0.5);
  const anchorY = ayN !== null ? ayN : Math.round(height * 0.8);
  const headTopY = headN !== null ? headN : Math.round(height * 0.14);
  const feetY = feetN !== null ? feetN : Math.round(height * 0.9);

  const variantsRaw = Array.isArray(src.variants) && src.variants.length
    ? src.variants
    : [{ id: 'default', name: '默认', dir: '' }];
  const variants = variantsRaw.map((v, i) => ({
    id: String(v.id || (i === 0 ? 'default' : `v${i}`)),
    name: String(v.name || v.id || '默认'),
    dir: String(v.dir || ''),
    fixedSocks: !!v.fixedSocks
  }));

  const actionsRaw = Array.isArray(src.actions) ? src.actions : [];
  const actions = [];
  const seen = new Set();
  for (const a of actionsRaw) {
    if (!a || !a.id) continue;
    const aid = String(a.id).trim();
    if (!aid || seen.has(aid)) continue;
    seen.add(aid);
    const framesRaw = Array.isArray(a.frames) && a.frames.length
      ? a.frames
      : (a.file ? [{ file: a.file, ax: a.ax, ay: a.ay, s: a.s }] : []);
    const frames = framesRaw
      .filter(f => f && f.file)
      .map(f => {
        const sN = numOrNull(f.s);
        const durN = numOrNull(f.dur);
        const refW = Array.isArray(f.refSize) && f.refSize.length >= 2 ? numOrNull(f.refSize[0]) : null;
        const refH = Array.isArray(f.refSize) && f.refSize.length >= 2 ? numOrNull(f.refSize[1]) : null;
        return {
          file: String(f.file).replace(/\\/g, '/'),
          ax: numOrNull(f.ax),
          ay: numOrNull(f.ay),
          s: sN !== null && sN > 0 ? sN : null,
          dur: durN !== null && durN > 0 ? durN : null,
          refSize: (refW !== null && refW > 0 && refH !== null && refH > 0)
            ? [Math.round(refW), Math.round(refH)]
            : null
        };
      });
    if (!frames.length) continue;
    const category = ['idle', 'oneshot', 'trigger'].includes(a.category) ? a.category : 'idle';
    const playback = ['loop', 'pingpong', 'once'].includes(a.playback) ? a.playback : 'loop';
    const frameDur = Number.isFinite(Number(a.frameDur)) && Number(a.frameDur) > 0 ? Number(a.frameDur) : 0.24;
    const dwell = Array.isArray(a.dwell) && a.dwell.length >= 2
      ? [Math.max(1, Number(a.dwell[0]) || 8), Math.max(2, Number(a.dwell[1]) || 18)]
      : [8, 18];
    const blink = a.blink && typeof a.blink === 'object' && a.blink.mode && a.blink.mode !== 'none'
      ? { ...a.blink }
      : (a.blink && a.blink.closedFile ? { ...a.blink, mode: 'frame' }
        : { mode: category === 'idle' ? 'auto' : 'none' }); // 手动角色默认自动眨眼（眼睛自动检测，检测不到不生效）
    const gx = a.grabPoint ? numOrNull(a.grabPoint.x) : null;
    const gy = a.grabPoint ? numOrNull(a.grabPoint.y) : null;
    const grabPoint = (gx !== null && gy !== null) ? { x: gx, y: gy } : null;
    const projectile = a.projectile && a.projectile.file
      ? {
          file: String(a.projectile.file).replace(/\\/g, '/'),
          launchFrame: Math.max(0, Math.min(frames.length - 1, Number(a.projectile.launchFrame) || 0)),
          origin: Array.isArray(a.projectile.origin) && a.projectile.origin.length >= 2
            ? [Number(a.projectile.origin[0]) || 0.3, Number(a.projectile.origin[1]) || 0.3]
            : [0.3, 0.3]
        }
      : null;
    const skinOverrides = (a.skinOverrides && typeof a.skinOverrides === 'object')
      ? JSON.parse(JSON.stringify(a.skinOverrides))
      : null;
    actions.push({
      id: aid,
      label: String(a.label || aid),
      category,
      playback,
      frameDur,
      dwell,
      frames,
      grabPoint,
      blink,
      projectile,
      effects: a.effects && typeof a.effects === 'object' ? { ...a.effects } : {},
      userEdited: !!a.userEdited,
      skinOverrides
    });
  }

  const actionMap = new Map(actions.map(a => [a.id, a]));
  const bindings = {};
  const rawBindings = src.bindings && typeof src.bindings === 'object' ? src.bindings : {};
  for (const slot of BINDING_SLOTS) {
    const target = rawBindings[slot.key];
    if (typeof target === 'string' && target.trim()) {
      bindings[slot.key] = target.trim();
    }
  }
  const defaultAction = (src.defaultAction && actionMap.has(src.defaultAction))
    ? src.defaultAction
    : (bindings.default && actionMap.has(bindings.default))
      ? bindings.default
      : (actions[0] ? actions[0].id : '');
  if (!bindings.default && defaultAction) bindings.default = defaultAction;
  // 投掷类动作（扔袜子等）激活后一律循环回第一帧，不停留在最后一帧：
  // 带 projectile 的动作、以及绑定为 remindThrow 的动作，即使清单里写了 once 也改 loop
  for (const a of actions) {
    if (a.projectile || a.id === bindings.remindThrow) a.playback = 'loop';
  }
  const defScaleN = numOrNull(src.defaultScale);

  return {
    schemaVersion: Number(src.schemaVersion) || 1,
    id,
    name,
    author: String(src.author || ''),
    version: String(src.version || '1.0.0'),
    builtin: !!meta.isBuiltin,
    installed: !!(meta.installed || src.installed),
    hasOverride: !!(meta.hasOverride || src.hasOverride),
    avatar: String(src.avatar || (actions[0] ? actions[0].frames[0].file : '')).replace(/\\/g, '/'),
    defaultScale: defScaleN !== null && defScaleN > 0 ? defScaleN : 0.35,
    defaultAction,
    canvas: { width, height, anchorX, anchorY, headTopY, feetY },
    variants,
    bindings,
    actions,
    actionMap,
    rev: meta.rev || src.rev || 0,
    baseUrl: meta.baseUrl || src.baseUrl || '',
    blobMap: meta.blobMap || src.blobMap || null,
    rawFileMap: meta.rawFileMap || src.rawFileMap || null,
    raw: src
  };
}

export const BUILTIN_DAZHUANG = normalizeManifest(buildBuiltinDazhuangRaw(), { id: 'dazhuang', isBuiltin: true });

function encodeRelPath(rel) {
  return String(rel || '')
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .split('/')
    .filter(seg => seg && seg !== '.')
    .map(seg => {
      try { return encodeURIComponent(decodeURIComponent(seg)); } catch (_) { return encodeURIComponent(seg); }
    })
    .join('/');
}

function joinUrl(base, rel) {
  const cleanRel = encodeRelPath(rel);
  if (!cleanRel) return base;
  if (base.endsWith('/')) return base + cleanRel;
  return base + '/' + cleanRel;
}

function appendRev(url, rev) {
  if (!rev || url.startsWith('blob:') || url.startsWith('data:')) return url;
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}v=${rev}`;
}

export function resolveAssetUrls(charSpec, variantId, relFile, opts = {}) {
  if (!relFile) return [];
  const clean = String(relFile).replace(/\\/g, '/').replace(/^\/+/, '');
  if (/^(https?:|blob:|data:)/i.test(clean)) return [clean];

  // 内置大壮使用九套 WebP 服装目录；若存在本地覆盖保存（hasOverride / installed），
  // 优先读取本地覆盖目录中的已修改/新加素材，未修改的仍回退到随包静态资源。
  if (charSpec && charSpec.builtin && charSpec.id === 'dazhuang') {
    const assetRoot = opts.assetRoot || 'assets';
    const dir = SKIN_DIRS[variantId] || SKIN_DIRS[DEFAULT_SKIN];
    const out = [];
    if (charSpec.blobMap instanceof Map) {
      const cands = [dir ? `${dir}/${clean}` : clean, clean];
      for (const c of cands) {
        const hit = charSpec.blobMap.get(c) || charSpec.blobMap.get(c.toLowerCase());
        if (hit && !out.includes(hit)) out.push(hit);
      }
    }
    if (charSpec.hasOverride || charSpec.installed) {
      const base = opts.baseUrl || charSpec.baseUrl
        || `${bridge.charProtocolBase()}/${encodeURIComponent(charSpec.id)}`;
      for (const c of [dir ? `${dir}/${clean}` : clean, clean]) {
        const u = appendRev(joinUrl(base, c), charSpec.rev);
        if (!out.includes(u)) out.push(u);
      }
    }
    const bundled = joinUrl(assetRoot, `${dir}/${clean}`);
    if (!out.includes(bundled)) out.push(bundled);
    return out;
  }

  const variant = (charSpec.variants || []).find(v => v.id === variantId);
  const vDir = variant && variant.dir ? variant.dir.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '') : '';
  const fileName = clean.split('/').pop();
  const candidates = [];
  if (vDir) {
    candidates.push(`${vDir}/${clean}`);
    if (fileName !== clean) candidates.push(`${vDir}/${fileName}`);
  }
  candidates.push(clean);
  if (fileName !== clean) candidates.push(fileName);

  // 浏览器本地文件 / ZIP 导入场景：优先查 blobMap
  if (charSpec.blobMap instanceof Map) {
    const out = [];
    for (const c of candidates) {
      const hit = charSpec.blobMap.get(c) || charSpec.blobMap.get(c.toLowerCase());
      if (hit && !out.includes(hit)) out.push(hit);
    }
    if (!out.length && fileName) {
      const lowName = fileName.toLowerCase();
      for (const [k, url] of charSpec.blobMap.entries()) {
        if (k.split('/').pop().toLowerCase() === lowName && !out.includes(url)) {
          out.push(url);
        }
      }
    }
    if (out.length) return out;
  }

  const base = opts.baseUrl || charSpec.baseUrl
    || `${bridge.charProtocolBase()}/${encodeURIComponent(charSpec.id)}`;
  const dedup = [];
  for (const c of candidates) {
    const u = appendRev(joinUrl(base, c), charSpec.rev);
    if (!dedup.includes(u)) dedup.push(u);
  }
  return dedup;
}

export function resolveAvatarUrls(charSpec, variantId, opts = {}) {
  if (!charSpec) return ['assets/avatar_shy.png'];
  if (charSpec.builtin && charSpec.id === 'dazhuang') {
    const list = resolveAssetUrls(charSpec, variantId || DEFAULT_SKIN, 'e444b9ae.webp', opts);
    list.push(joinUrl(opts.assetRoot || 'assets', 'avatar_shy.png'));
    return list;
  }
  const out = [];
  const pushAll = rel => {
    if (!rel) return;
    for (const u of resolveAssetUrls(charSpec, variantId, rel, opts)) {
      if (u && !out.includes(u)) out.push(u);
    }
  };
  pushAll(charSpec.avatar);
  const defAct = (charSpec.actionMap && charSpec.defaultAction && charSpec.actionMap.get(charSpec.defaultAction))
    || (charSpec.actions && charSpec.actions[0]);
  if (defAct && defAct.frames && defAct.frames[0]) {
    pushAll(defAct.frames[0].file);
  }
  if (charSpec.actions) {
    for (const a of charSpec.actions) {
      if (a.frames && a.frames[0]) {
        pushAll(a.frames[0].file);
        if (out.length >= 4) break;
      }
    }
  }
  return out;
}

export function resolveAvatarUrl(charSpec, variantId, opts = {}) {
  return resolveAvatarUrls(charSpec, variantId, opts)[0] || '';
}

export function isTriggerAction(charSpec, key) {
  if (charSpec && charSpec.actionMap) {
    const act = charSpec.actionMap.get(key);
    if (act) return act.category === 'trigger';
  }
  return NO_LOOP.includes(key);
}

export function actionDisplayLabel(charSpec, key) {
  if (charSpec && charSpec.actionMap) {
    const act = charSpec.actionMap.get(key);
    if (act && act.label) return act.label;
  }
  const hit = ACTIONS.find(a => a[0] === key);
  return hit ? hit[1] : key;
}

export class CharacterRegistry {
  constructor() {
    this.map = new Map();
    this.errors = [];
    this.map.set(BUILTIN_DAZHUANG.id, BUILTIN_DAZHUANG);
  }

  async refresh() {
    this.map = new Map([[BUILTIN_DAZHUANG.id, BUILTIN_DAZHUANG]]);
    this.errors = [];
    try {
      const entries = await bridge.listCharacters();
      if (Array.isArray(entries)) {
        for (const item of entries) {
          if (!item || !item.id) continue;
          if (item.id === 'dazhuang') {
            if (!item.error && item.manifest) {
              const spec = normalizeManifest(item.manifest, {
                id: 'dazhuang',
                rev: item.rev || 0,
                installed: true,
                isBuiltin: true,
                hasOverride: true
              });
              if (spec.actions.length) {
                this.map.set('dazhuang', spec);
              }
            }
            continue;
          }
          if (item.error || !item.manifest) {
            this.errors.push({ id: item.id, error: item.error || '清单无效' });
            continue;
          }
          const spec = normalizeManifest(item.manifest, { id: item.id, rev: item.rev || 0, installed: true });
          if (spec.actions.length) {
            this.map.set(spec.id, spec);
          } else {
            this.errors.push({ id: item.id, error: '没有有效动作素材' });
          }
        }
      }
    } catch (e) {
      console.error('listCharacters failed', e);
    }
    return this;
  }

  list() {
    return Array.from(this.map.values());
  }

  get(id) {
    return this.map.get(id) || BUILTIN_DAZHUANG;
  }
}
