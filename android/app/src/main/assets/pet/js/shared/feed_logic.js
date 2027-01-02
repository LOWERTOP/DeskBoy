// 喂食喷洒玩法纯逻辑（零 DOM，pet/feed 与面板/测试共用）
// 默认关闭（kaiwen 2026-12-31）：用户手动开启才喷洒。数值只防无效、上限不钳制。

export const FEED_ITEMS = [
  { key: 'cake', label: '小蛋糕', file: 'cake.png' },
  { key: 'bone', label: '骨头', file: 'bone.png' },
  { key: 'jelly', label: '果冻', file: 'jelly.png' },
  { key: 'chips', label: '薯片', file: 'chips.png' },
  { key: 'chocolate', label: '巧克力', file: 'chocolate.png' },
  { key: 'gum', label: '口香糖', file: 'gum.png' },
  { key: 'lollipop', label: '棒棒糖', file: 'lollipop.png' },
];
export const FEED_ITEM_KEYS = FEED_ITEMS.map(i => i.key);
export const FEED_DEFAULTS = { intervalMin: 10, count: 8, limitSec: 60 };
export const FEED_CUSTOM_PREFIX = 'dazhuang.feedimg.';
export const FEED_ZIP_MAX_BYTES = 20 * 1024 * 1024;   // 物件 zip 总上限
export const FEED_IMG_MAX_BYTES = 4 * 1024 * 1024;    // 单图上限

const posNum = (v, dflt) => {
  const n = Number(v);
  return (Number.isFinite(n) && n > 0) ? n : dflt;
};

/** 参数规范化：间隔分钟/个数/时限秒，只防无效值（空/非数/<=0 回默认），上限自设不钳。 */
export function normalizeFeedParams(pet = {}) {
  return {
    intervalMin: posNum(pet.feed_interval_min, FEED_DEFAULTS.intervalMin),
    count: Math.max(1, Math.round(posNum(pet.feed_count, FEED_DEFAULTS.count))),
    limitSec: posNum(pet.feed_limit_sec, FEED_DEFAULTS.limitSec),
  };
}

/**
 * 喷洒抑制（纯函数）：拖宠/提醒/打字/截图编辑/隐藏/全屏/圆环/抛飞/预览时不喷，
 * 到点被抑制不丢弃、忙完补喷（nextAt 不推进）。额外大壮不喷。
 */
const FEED_BLOCK_LABELS = [
  ['hidden', '桌宠已隐藏'], ['autoHidden', '桌宠已隐藏'], ['fullscreen', '全屏中'],
  ['dragging', '拖拽中'], ['phys', '抛飞中'], ['remind', '提醒中'], ['typing', '打字中'],
  ['shotEditing', '截图编辑中'], ['ring', '圆环打开中'], ['peek', '贴边偷看中'],
  ['show', '表演中'], ['hoverPreview', '悬停预览中'],
];
/** 当前抑制原因（面板显示用）；可喷返回 ''。allowed 与原因同源，不另写一套判断。 */
export function feedBlockReason(flags = {}) {
  if (!flags.isMain) return '额外大壮不喷';
  if (!flags.ready) return '还没准备好';
  for (const [k, label] of FEED_BLOCK_LABELS) if (flags[k]) return label;
  return '';
}
export function feedSprayAllowed(flags = {}) {
  return !feedBlockReason(flags);
}

/**
 * 喷洒落点：以身体中心 (cx,cy) 为原点向四周散开，归一化画布坐标，
 * 钳制在 [margin,1-margin] 内不飞出悬浮窗/屏幕。rand 可注入供测试。
 */
export function sprayPositions(count, cx = 0.5, cy = 0.55, rand = Math.random) {
  const n = Math.max(1, Math.round(Number(count) || 1));
  const out = [];
  for (let i = 0; i < n; i++) {
    const ang = (i / n) * Math.PI * 2 + rand() * 0.7;
    const r = 0.3 + rand() * 0.18;
    out.push({
      x: Math.min(0.94, Math.max(0.06, cx + Math.cos(ang) * r)),
      y: Math.min(0.94, Math.max(0.06, cy + Math.sin(ang) * r * 0.85)),
      kind: FEED_ITEM_KEYS[Math.floor(rand() * FEED_ITEM_KEYS.length) % FEED_ITEM_KEYS.length],
      scale: 0.7 + rand() * 0.65, // 有大有小：0.7–1.35 倍，不太小也不太大
    });
  }
  return out;
}

/**
 * 桌面全屏喷洒落点：虚拟屏幕归一化坐标，网格洗牌+格内抖动，
 * 食物散落整个屏幕各处不挤在身体边（kaiwen feed2 反馈太靠近拖不了）。
 */
export function sprayPositionsScreen(count, rand = Math.random, aspect = 1.6) {
  const n = Math.max(1, Math.round(Number(count) || 1));
  const a = Number.isFinite(aspect) && aspect > 0 ? aspect : 1.6;
  const cols = Math.max(1, Math.ceil(Math.sqrt(n * a)));
  const rows = Math.ceil(n / cols);
  const cells = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) cells.push([c, r]);
  for (let i = cells.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1)) % (i + 1);
    [cells[i], cells[j]] = [cells[j], cells[i]];
  }
  return cells.slice(0, n).map(([c, r]) => ({
    x: Math.min(0.96, Math.max(0.04, (c + 0.2 + rand() * 0.6) / cols)),
    y: Math.min(0.94, Math.max(0.06, (r + 0.2 + rand() * 0.6) / rows)),
    kind: FEED_ITEM_KEYS[Math.floor(rand() * FEED_ITEM_KEYS.length) % FEED_ITEM_KEYS.length],
    scale: 0.7 + rand() * 0.65,
  }));
}

/**
 * 玩法状态机：idle 等待到点 -> active 喷洒中（items 未喂完）-> win/timeout 结算回 idle。
 * step 返回事件 'spray'|'win'|'timeout'|null；feedOne 喂掉一个，全喂完返回 'win'。
 * 开关关：立即清场回 idle 且不结算（不弹超时台词）。
 */
export function createFeedState() {
  return { phase: 'idle', nextAt: 0, deadline: 0, items: [], fed: 0, total: 0, intervalMin: 0, limitSec: 0 };
}

function spray(st, t, params, rand) {
  const pos = params.screen ? sprayPositionsScreen(params.count, rand, params.aspect)
    : sprayPositions(params.count, 0.5, 0.55, rand);
  st.items = pos
    .map((p, i) => ({ id: i, kind: p.kind, x: p.x, y: p.y, scale: p.scale || 1, born: t }));
  st.total = st.items.length;
  st.fed = 0;
  st.deadline = t + params.limitSec;
  st.limitSec = params.limitSec;
  st.nextAt = 0; // 间隔在一局结束（喂完/超时）后才重新计，不被局时长吃掉
  st.phase = 'active';
}

export function feedStep(st, t, { enabled, params, allowed, suspended = false, rand = Math.random } = {}) {
  // 喂食中隐藏桌宠/全屏自动隐藏（feed6）：立即中止本局清场，不结算台词、
  // 不计成功/失败，间隔从中止时刻重计；恢复显示不续局（食物已清），
  // 下一局按间隔正常喷。食物小窗不能留在最上层挡触摸、也不能拖喂计数。
  if (suspended && st.phase === 'active') {
    st.phase = 'idle';
    st.items = [];
    st.intervalMin = enabled ? params.intervalMin : 0;
    st.nextAt = enabled ? t + params.intervalMin * 60 : 0;
    st.limitSec = 0;
    return 'abort';
  }
  if (!enabled) {
    if (st.phase !== 'idle' || st.items.length || st.nextAt) {
      st.phase = 'idle'; st.items = []; st.nextAt = 0; st.intervalMin = 0; st.limitSec = 0;
    }
    return null;
  }
  if (st.phase === 'idle') {
    // 改间隔立即按新间隔重计（feed1 根因：开启时按旧间隔定死 nextAt，
    // 之后改成 1 分钟仍要等满旧的 10 分钟，看起来像没喷）
    if (!st.nextAt || st.intervalMin !== params.intervalMin) {
      st.intervalMin = params.intervalMin;
      st.nextAt = t + params.intervalMin * 60;
      return null;
    }
    if (t >= st.nextAt && allowed) {
      spray(st, t, params, rand);
      return 'spray';
    }
    return null;
  }
  if (st.phase === 'active') {
    // 时限中途改了立即按差值平移截止时刻（设定多少秒就多少秒，不等下一局）
    if (st.limitSec && params.limitSec !== st.limitSec) {
      st.deadline += params.limitSec - st.limitSec;
      st.limitSec = params.limitSec;
    }
    if (t >= st.deadline) {
      st.phase = 'idle';
      st.items = [];
      st.intervalMin = params.intervalMin;
      st.nextAt = t + params.intervalMin * 60; // 超时结算后才重计间隔
      return 'timeout';
    }
  }
  return null;
}

/** 立即喷一次（面板测试按钮）：手动开一局，不动定时 nextAt；进行中返回 false。 */
export function feedSprayNow(st, t, params, rand = Math.random) {
  if (st.phase !== 'idle') return false;
  spray(st, t, params, rand); // 手动局同样结算后才重计间隔
  return true;
}

/** 面板状态快照：下次喷洒倒计时秒数 / 抑制原因 / 进行中剩余。 */
export function feedStatus(st, t, { enabled, reason = '' } = {}) {
  if (!enabled) return { phase: 'off', remainSec: 0, reason: '' };
  if (st.phase === 'active') {
    return { phase: 'active', remainSec: Math.max(0, Math.ceil(st.deadline - t)), reason: '', left: st.items.length };
  }
  const remainSec = st.nextAt ? Math.max(0, Math.ceil(st.nextAt - t)) : 0;
  return { phase: 'idle', remainSec, reason: remainSec === 0 ? reason : '' };
}

/** 喂掉 id 物件：返回 'fed'|'win'|null（不存在/非 active）。 */
export function feedOne(st, id, t = 0, intervalMin = 0) {
  if (st.phase !== 'active') return null;
  const i = st.items.findIndex(it => it.id === id);
  if (i < 0) return null;
  st.items.splice(i, 1);
  st.fed += 1;
  if (!st.items.length) {
    st.phase = 'idle';
    if (intervalMin > 0) { st.intervalMin = intervalMin; st.nextAt = t + intervalMin * 60; }
    return 'win';
  }
  return 'fed';
}

/** 落点是否喂到身体：归一化坐标距身体中心在半径内（身体盒近似椭圆）。 */
export function feedHitBody(x, y, cx = 0.5, cy = 0.55, rx = 0.3, ry = 0.34) {
  const dx = (x - cx) / rx, dy = (y - cy) / ry;
  return dx * dx + dy * dy <= 1;
}

/**
 * 物件 zip 条目匹配：只认约定文件名（可带一层目录），拒绝路径穿越/绝对路径/
 * 非图片扩展名/超单图上限。返回 {key} 或 {error: 分类码}。
 */
export function matchFeedZipEntry(name, size = 0) {
  const raw = String(name || '');
  if (!raw || raw.endsWith('/')) return { error: 'skip' };
  if (raw.includes('..') || raw.startsWith('/') || raw.startsWith('\\') || /^[a-zA-Z]:/.test(raw)) {
    return { error: 'traversal' };
  }
  const base = raw.split(/[\\/]/).pop().toLowerCase();
  const item = FEED_ITEMS.find(i => i.file === base);
  if (!item) return { error: 'unknown-name' };
  if (Number(size) > FEED_IMG_MAX_BYTES) return { error: 'too-large' };
  return { key: item.key };
}
