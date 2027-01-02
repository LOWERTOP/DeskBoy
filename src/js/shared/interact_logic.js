// 头部互动纯逻辑（零 DOM 依赖，供 pet/interact 与单元测试共用）
// 头部判定口径：当前动作 blink.eyeFixed 双眼框外扩推导头部区域，
// 不假设头在上方——侧卧头在右侧、抱腿头偏低、倒立/翻滚都按眼位走。

export const INTERACT = {
  pokeMaxDur: 0.45,        // 戳：按下到松手最长时长（秒）
  pokeMaxDist: 14,         // 戳：最大位移（CSS px）
  pressDur: 0.6,           // 按压头部触发时长（秒）
  pressMaxDist: 14,        // 按压期间允许的最大位移（CSS px）
  petMinPath: 56,          // 摸头：往复轨迹累计长度下限（CSS px）
  petMaxDist: 84,          // 摸头：离起点最大距离上限（超过视为拖拽）
  petMinReversals: 1,      // 摸头：方向反转次数下限
  angerWarnAt: 4,          // 连戳到此次数警告
  angerCryAt: 7,           // 连戳到此次数哭
  angerDecayGap: 2.5,      // 两次戳间隔超过此秒数，怒气清零重计
  petAngerRelief: 2,       // 摸头一次消减的怒气
  cryHoldDur: 4.0,         // 哭状态持续秒数
};

const finite = v => Number.isFinite(Number(v));

/**
 * 由双眼框（原图坐标 [x0,y0,x1,y1,deg?]）外扩推导头部框。
 * 眼距决定头宽量级：左右各扩 0.62 倍眼框并集宽，向上扩盖住头发/额头，
 * 向下扩盖住下巴。单眼（翻滚等）时并集宽很小，用原图宽比例保底。
 * 返回 {x0,y0,x1,y1,cx,cy} 或 null（无有效眼框）。
 */
export function headBoxFromEyes(boxes, iw = 0, ih = 0) {
  if (!Array.isArray(boxes)) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, n = 0;
  for (const b of boxes) {
    if (!Array.isArray(b) || b.length < 4) continue;
    const [bx0, by0, bx1, by1] = b.map(Number);
    if (![bx0, by0, bx1, by1].every(Number.isFinite)) continue;
    x0 = Math.min(x0, bx0, bx1); x1 = Math.max(x1, bx0, bx1);
    y0 = Math.min(y0, by0, by1); y1 = Math.max(y1, by0, by1);
    n++;
  }
  if (!n) return null;
  const spanW = Math.max(x1 - x0, finite(iw) && iw > 0 ? iw * 0.13 : 24);
  const spanH = Math.max(y1 - y0, 12);
  const padX = spanW * 0.62;
  const padTop = spanH * 2.6 + 8;
  const padBottom = spanH * 2.1 + 8;
  const box = {
    x0: x0 - padX, y0: y0 - padTop,
    x1: x1 + padX, y1: y1 + padBottom,
  };
  box.cx = (box.x0 + box.x1) / 2;
  box.cy = (box.y0 + box.y1) / 2;
  return box;
}

export function pointInBox(box, x, y) {
  return !!box && x >= box.x0 && x <= box.x1 && y >= box.y0 && y <= box.y1;
}

/**
 * 画布坐标 -> 原图坐标（projectFramePoint 的逆变换）：
 * 正变换为 anchor + R(rot)·diag(flipX,flipY)·s·(src - a)，
 * 逆变换先绕锚点反旋转，再除以镜像缩放，最后加回 a。
 */
export function inverseFramePoint(layout, cx, cy) {
  const s = (layout && finite(layout.s) && Number(layout.s) > 0) ? Number(layout.s) : 1;
  const ax = (layout && finite(layout.ax)) ? Number(layout.ax)
    : ((layout && finite(layout.iw)) ? Number(layout.iw) * 0.5 : 0);
  const ay = (layout && finite(layout.ay)) ? Number(layout.ay)
    : ((layout && finite(layout.ih)) ? Number(layout.ih) * 0.85 : 0);
  const pivotX = (layout && finite(layout.anchorX)) ? Number(layout.anchorX)
    : ((layout && finite(layout.dx)) ? Number(layout.dx) : 0) + ax * s;
  const pivotY = (layout && finite(layout.anchorY)) ? Number(layout.anchorY)
    : ((layout && finite(layout.dy)) ? Number(layout.dy) : 0) + ay * s;
  const rad = -(((layout && Number(layout.rot)) || 0) * Math.PI / 180);
  const cosA = Math.cos(rad), sinA = Math.sin(rad);
  const dx = cx - pivotX, dy = cy - pivotY;
  const px = dx * cosA - dy * sinA;
  const py = dx * sinA + dy * cosA;
  return [
    ax + px / ((layout && layout.flipX ? -1 : 1) * s),
    ay + py / ((layout && layout.flipY ? -1 : 1) * s),
  ];
}

/** 连戳怒气状态机：poke 返回等级 0=单戳 1=警告 2=哭；间隔过长清零重计。 */
export function createAngerState() {
  return { count: 0, lastPokeAt: -Infinity, cryUntil: 0 };
}

export function angerPoke(state, t, cfg = INTERACT) {
  if (t < state.cryUntil) return 2;
  if (t - state.lastPokeAt > cfg.angerDecayGap) state.count = 0;
  state.count += 1;
  state.lastPokeAt = t;
  if (state.count >= cfg.angerCryAt) {
    state.count = 0;
    state.cryUntil = t + cfg.cryHoldDur;
    return 2;
  }
  return state.count >= cfg.angerWarnAt ? 1 : 0;
}

export function angerRelieve(state, amount = INTERACT.petAngerRelief) {
  state.count = Math.max(0, state.count - amount);
  return state.count;
}

/** 轨迹统计：累计长度、离起点最大距离、方向反转次数（相邻段夹角 > 120°）。 */
export function trackStats(points) {
  let pathLen = 0, maxDist = 0, reversals = 0;
  if (!Array.isArray(points) || points.length < 2) return { pathLen, maxDist, reversals };
  const [sx, sy] = points[0];
  let prevDx = 0, prevDy = 0;
  for (let i = 1; i < points.length; i++) {
    const dx = points[i][0] - points[i - 1][0];
    const dy = points[i][1] - points[i - 1][1];
    const seg = Math.hypot(dx, dy);
    pathLen += seg;
    maxDist = Math.max(maxDist, Math.hypot(points[i][0] - sx, points[i][1] - sy));
    if (seg >= 4 && (prevDx || prevDy)) {
      const prevLen = Math.hypot(prevDx, prevDy);
      const cos = (dx * prevDx + dy * prevDy) / (seg * prevLen);
      if (cos < -0.5) reversals += 1;
    }
    if (seg >= 4) { prevDx = dx; prevDy = dy; }
  }
  return { pathLen, maxDist, reversals };
}

/**
 * 手势分类（松手时判定；press/pet 也可在进行中用同一口径提前触发）：
 * 返回 'poke' | 'press' | 'pet' | 'drag' | 'none'
 */
export function classifyGesture(g, cfg = INTERACT) {
  const dur = Number(g && g.dur) || 0;
  const maxDist = Number(g && g.maxDist) || 0;
  const pathLen = Number(g && g.pathLen) || 0;
  const reversals = Number(g && g.reversals) || 0;
  if (pathLen >= cfg.petMinPath && reversals >= cfg.petMinReversals
    && maxDist <= cfg.petMaxDist) return 'pet';
  if (dur >= cfg.pressDur && maxDist <= cfg.pressMaxDist) return 'press';
  if (dur <= cfg.pokeMaxDur && maxDist <= cfg.pokeMaxDist) return 'poke';
  if (maxDist > cfg.petMaxDist) return 'drag';
  return 'none';
}

/** 桌面悬停滑过头判定：单次滑过（不要求往复反转）轨迹够长即算摸头。
 *  按住摸头仍走 classifyGesture 的往复口径；悬停只是划过，要求反转会让
 *  自然滑过永远不触发、看不到爱心（interact.28）。maxDist 放宽到 1.6 倍，
 *  大尺寸桌宠横滑过整张脸也不超限。 */
export function hoverStrokePet(stats, cfg = INTERACT) {
  const pathLen = Number(stats && stats.pathLen) || 0;
  const maxDist = Number(stats && stats.maxDist) || 0;
  return pathLen >= cfg.petMinPath && maxDist <= cfg.petMaxDist * 1.6;
}

// ---------- 台词与互动配置（interact.2） ----------
export const INTERACT_LINE_CATS = ['poke', 'press', 'angry', 'cry', 'body', 'pet', 'shot', 'power', 'unplug', 'lowbatt', 'findme', 'feeddrag', 'feedwin', 'feedlose', 'catch', 'grab', 'throw', 'land', 'typing', 'music', 'hover', 'doze', 'remind'];
export const INTERACT_LINE_LABELS = {
  poke: '戳头', press: '按压头部', angry: '连戳警告',
  cry: '连戳哭泣', body: '戳身体', pet: '摸头', shot: '截图',
  power: '接通电源', unplug: '拔掉电源', lowbatt: '电量低', findme: '双击Ctrl找我',
  feeddrag: '喂食拖拽提示', feedwin: '喂食成功', feedlose: '喂食超时',
  catch: '拖图接住', grab: '抓起', throw: '抛飞', land: '落地',
  typing: '打字', music: '听歌', hover: '悬停', doze: '犯困', remind: '提醒',
};
export const DEFAULT_INTERACT_LINES = {
  poke: ['干嘛。', '别戳啦。', '嗯？有事？'],
  press: ['头要扁了！', '轻点轻点！'],
  angry: ['不许连戳！', '再戳我生气了！'],
  cry: ['……呜。', '呜呜，别戳了……'],
  body: ['嗯？'],
  pet: [], // 摸头默认只冒爱心不说话，用户可自己加台词
  shot: ['咔嚓！', '拍好了吗？'], // 截图结束关窗后弹（编辑期间桌宠被截图层盖住）
  power: ['充上电啦！', '电量回血中~'],
  unplug: ['拔掉电源了，省着点用哦'],
  lowbatt: ['电量低啦，快给我充电…', '要没电了…'],
  findme: ['我在这儿,我在这儿', '在这儿呢,别找啦!'],
  feeddrag: ['爸爸喂我'],
  feedwin: ['爸爸真棒'],
  feedlose: ['爸爸继续努力'],
  catch: ['爸爸放心交给我吧'],
  grab: ['哎？抓我干嘛', '放我下来~'],
  throw: ['飞起来啦~', '哇啊啊——'],
  land: ['哎哟', '落地啦，没事没事'],
  typing: ['陪爸爸打字', '敲敲敲，加油'],
  music: ['好听好听', '跟着节奏摇~'],
  hover: ['看我干嘛', '被你发现啦'],
  doze: ['好困……', '眯一会儿……'],
  remind: [], // 提醒已有举牌文字，默认不重复弹气泡，用户可自己加
};
export const INTERACT_LINE_MAX_LEN = 60;
export const INTERACT_LINE_MAX_COUNT = 20;

/** 规范化一类台词：接受数组或换行文本，去空行、截断超长、限条数。 */
export function normalizeLineList(raw) {
  const arr = Array.isArray(raw) ? raw
    : (typeof raw === 'string' ? raw.split(/\r?\n/) : []);
  const out = [];
  for (const item of arr) {
    const s = String(item == null ? '' : item).trim().slice(0, INTERACT_LINE_MAX_LEN);
    if (s) out.push(s);
    if (out.length >= INTERACT_LINE_MAX_COUNT) break;
  }
  return out;
}

/**
 * 规范化台词表：只保留合法类别中「明确给出」的键。
 * 键存在（含空数组）= 已设定（空数组表示不弹气泡）；
 * 键不存在 = 未设定，解析时向下回退（角色包 -> 全局默认）。
 */
export function normalizeInteractLines(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const cat of INTERACT_LINE_CATS) {
    if (Object.prototype.hasOwnProperty.call(raw, cat)) {
      out[cat] = normalizeLineList(raw[cat]);
    }
  }
  return out;
}

/**
 * 解析某类台词并随机抽一句：
 * 用户设定（含清空）> 角色包 interactLines > 全局默认；抽不到返回 ''（不弹气泡）。
 */
export function pickInteractLine(userLines, charLines, cat, rand = Math.random) {
  let list = null;
  if (userLines && Object.prototype.hasOwnProperty.call(userLines, cat)) {
    list = normalizeLineList(userLines[cat]);
  } else if (charLines && Object.prototype.hasOwnProperty.call(charLines, cat)) {
    list = normalizeLineList(charLines[cat]);
  } else {
    list = DEFAULT_INTERACT_LINES[cat] || [];
  }
  if (!list.length) return '';
  const i = Math.min(list.length - 1, Math.max(0, Math.floor(rand() * list.length)));
  return list[i];
}

/** 当前生效台词表（面板展示用）：用户设定 > 角色包 > 默认，逐类合并。 */
export function effectiveInteractLines(userLines, charLines) {
  const out = {};
  for (const cat of INTERACT_LINE_CATS) {
    if (userLines && Object.prototype.hasOwnProperty.call(userLines, cat)) {
      out[cat] = normalizeLineList(userLines[cat]);
    } else if (charLines && Object.prototype.hasOwnProperty.call(charLines, cat)) {
      out[cat] = normalizeLineList(charLines[cat]);
    } else {
      out[cat] = (DEFAULT_INTERACT_LINES[cat] || []).slice();
    }
  }
  return out;
}

export const INTERACT_SWITCHES = ['enabled', 'poke', 'press', 'pet', 'shot', 'power', 'unplug', 'lowbatt', 'findme', 'feed', 'catch', 'grab', 'throw', 'land', 'typing', 'music', 'hover', 'doze', 'remind', 'escalate', 'bubble', 'particles',
  'fxEmotion', 'fxAmbient', 'fxFeedback'];
export const INTERACT_ACTION_SLOTS = ['poke', 'pet', 'press', 'angry', 'cry', 'shot', 'power', 'lowbatt', 'findme', 'feed', 'catch'];

const clampNum = (v, lo, hi, dflt) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
};

/**
 * 互动配置规范化（旧配置无此字段/字段损坏时全默认，向后兼容）：
 * 开关默认全开；阈值钳制 warn 2~20、cry 必须 > warn 且 ≤30、按压 0.3~2 秒；
 * lines 只保留用户明确设定的类别；actions 为槽位->动作 id 的用户覆盖（空=用角色绑定）。
 */
export function normalizeInteractConfig(raw) {
  const src = (raw && typeof raw === 'object') ? raw : {};
  const cfg = {};
  for (const k of INTERACT_SWITCHES) cfg[k] = src[k] === undefined ? ((k === 'unplug' || k === 'feed') ? 0 : 1) : (src[k] ? 1 : 0);
  cfg.warnAt = Math.round(clampNum(src.warnAt, 2, 20, INTERACT.angerWarnAt));
  cfg.cryAt = Math.round(clampNum(src.cryAt, cfg.warnAt + 1, 30, Math.max(INTERACT.angerCryAt, cfg.warnAt + 1)));
  cfg.pressDur = Math.round(clampNum(src.pressDur, 0.3, 2, INTERACT.pressDur) * 100) / 100;
  cfg.lines = normalizeInteractLines(src.lines);
  cfg.actions = {};
  const rawActions = (src.actions && typeof src.actions === 'object') ? src.actions : {};
  for (const slot of INTERACT_ACTION_SLOTS) {
    const v = rawActions[slot];
    if (typeof v === 'string' && v.trim()) cfg.actions[slot] = v.trim();
  }
  cfg.seenGuide = src.seenGuide ? 1 : 0;
  return cfg;
}

export function defaultInteractConfig() {
  return normalizeInteractConfig(null);
}

/**
 * 互动抑制规则（纯函数，pet/interact 与测试共用）：
 * kind: poke|press|pet|body；flags 为当前状态快照。
 * 优先级：总开关 > 分项开关 > 硬状态（隐藏/提醒/偷看/抛飞/圆环/预览/未就绪）
 * > 软状态（打字/听歌/面板打开时只抑制悬停摸头与戳，不打断进行中的提醒类动作）。
 * 额外大壮（非主宠）不响应互动，避免多窗口重复触发。
 */
export function interactAllowed(cfg, kind, flags = {}) {
  const c = normalizeInteractConfig(cfg);
  if (!c.enabled) return false;
  if (kind === 'poke' && !c.poke) return false;
  if (kind === 'body' && !c.poke) return false;
  if (kind === 'press' && !c.press) return false;
  if (kind === 'pet' && !c.pet) return false;
  if (kind === 'shot' && !c.shot) return false;
  if (kind === 'power' && !c.power) return false;
  if (kind === 'unplug' && !c.unplug) return false;
  if (kind === 'lowbatt' && !c.lowbatt) return false;
  if (kind === 'findme' && !c.findme) return false;
  if ((kind === 'feeddrag' || kind === 'feedwin' || kind === 'feedlose') && !c.feed) return false;
  if (['catch', 'grab', 'throw', 'land', 'typing', 'music', 'hover', 'doze', 'remind'].includes(kind) && !c[kind]) return false;
  if (!flags.isMain) return false;
  if (!flags.ready || flags.hidden || flags.autoHidden) return false;
  if (flags.remind || flags.show || flags.peek || flags.phys || flags.ring || flags.hoverPreview) return false;
  // 面板打开不再抑制悬停摸头：刚在角色助手配完特效滑过头应立即冒爱心验证，
  // 旧抑制让 kaiwen 以为滑过头爱心没了（interact.28）。预览/提醒等硬状态仍抑制。
  return true;
}

/**
 * 互动动作的返回计划（纯函数，与动作 id/类别/来源无关）：
 * 任何当前动作——轮换池内、一次性、未勾选轮换、面板预览、坐姿侧卧、
 * 用户自加图片导入的自定义动作——戳头切到互动动作后都必须能回原动作。
 * 旧逻辑只在剩余停留 remain>0 时记录：短停留动作临近到期、或自动切换
 * 被淡入淡出 busy 挡住使 dwellUntil 已过期时戳头，返回目标漏记，互动
 * 动作到期后主循环随机抽/落默认，看起来像切回默认待机。自加动作停留
 * 往往更短、且常不在轮换池，同样中招，所以这里无条件记录当前动作，
 * remain 不可用（<=0/事件锁定量级/非有限）时给保底停留。
 * 连续互动（当前正是上一个互动动作）保留最初返回目标；期间被外部
 * （预览/自动切换/坐姿）切到别的动作再互动，则以那个动作为新返回目标，
 * 不用过期目标把用户拽回旧动作。
 * 返回 {act, remain, played} 或 null（当前就是互动动作本身，无需返回）。
 */
/**
 * 互动槽位解析（纯函数）：已配且动作存在用已配；pet 未配可借 hover
 * （悬停害羞与摸头同义，导入包常只配 hover）；其余未配返回 null 表示
 * 不切动作、只给气泡/粒子反馈。绝不回退默认动作——导入包默认常是
 * 第一个表情，摸头立刻切到第一个表情正是 kaiwen ew.zip 实机现象。
 */
export function resolveInteractSlot(bindings, hasAction, slot) {
  const b = bindings && typeof bindings === 'object' ? bindings : {};
  const has = typeof hasAction === 'function' ? hasAction : () => false;
  if (b[slot] && has(b[slot])) return b[slot];
  if (slot === 'pet' && b.hover && has(b.hover)) return b.hover;
  return null;
}

/**
 * 互动恢复到期决策（纯函数）：'restore' 回原动作 / 'wait' 延后重试 /
 * 'drop' 丢弃。面板预览（waitOnly）挡住时延后不丢弃——旧逻辑先清
 * returnTo 再判抑制，预览期触发的摸头恢复被吞、永不回原表情。
 * 外部接管（拖拽/打字等把动作切走）丢弃，不拽回旧动作。
 */
export function interactReturnStep(back, currentAct, opts = {}) {
  if (!back || !back.act) return 'drop';
  if (opts.waitOnly) return 'wait';
  if (currentAct !== back.played) return 'drop';
  if (opts.blocked) return 'wait';
  return 'restore';
}

export function planInteractReturn(existing, currentAct, slotAct, remain) {
  if (!currentAct || !slotAct) return null;
  if (existing && currentAct === existing.played) {
    return { act: existing.act, remain: existing.remain, played: slotAct };
  }
  if (currentAct === slotAct) return null;
  const r = Number(remain);
  return {
    act: currentAct,
    remain: (Number.isFinite(r) && r > 0 && r < 3600) ? r : 4,
    played: slotAct,
  };
}

// 互动统计快照合并：同日各字段取大不回退（旧落盘快照不得覆盖面板已显示的新值）；
// 跨天接受新日（清零是合法的）。total 为累计陪伴，跨天也不回退。
export function mergeStatSnapshot(cur, next) {
  const c = cur && typeof cur === 'object' ? cur : {};
  const n = next && typeof next === 'object' ? next : {};
  const num = v => (Number.isFinite(Number(v)) ? Number(v) : 0);
  if (n.date && c.date && n.date !== c.date) {
    return { ...c, ...n, total: Math.max(num(c.total), num(n.total)) };
  }
  const out = { ...c, ...n };
  for (const k of ['secs', 'keys', 'touch', 'poke', 'pet', 'press', 'cry', 'shots', 'power', 'lowbatt', 'findme', 'feed', 'feedwin', 'catch', 'grab', 'throw', 'land', 'total']) {
    out[k] = Math.max(num(c[k]), num(n[k]));
  }
  if (!out.date) out.date = c.date || '';
  return out;
}

/**
 * 将原图眼框集合（兼容 1/2/3+ 个眼框）经正向帧变换投影到画布/屏幕坐标，
 * 选取投影中心 X 最小（屏幕最左侧）的那一只眼睛作为基准眼，
 * 返回该眼在屏幕/画布坐标系下的横向范围 [minX, maxX]、顶边 topY 及归一化中心 (nx, ny)。
 * 自动兼容任意数组顺序、旋转角度、倒立与水平/垂直镜像翻转。
 */
export function projectedEyeSpan(boxes, projectFn, cw = 1, ch = 1) {
  if (!Array.isArray(boxes) || typeof projectFn !== 'function') return null;
  let best = null;
  for (const b of boxes) {
    if (!Array.isArray(b) || b.length < 4) continue;
    const [bx0, by0, bx1, by1] = b.map(Number);
    if (![bx0, by0, bx1, by1].every(Number.isFinite)) continue;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, n = 0;
    const corners = [
      [bx0, by0], [bx1, by0],
      [bx1, by1], [bx0, by1],
    ];
    for (const [qx, qy] of corners) {
      const pt = projectFn(qx, qy);
      if (!pt || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) continue;
      minX = Math.min(minX, pt[0]);
      maxX = Math.max(maxX, pt[0]);
      minY = Math.min(minY, pt[1]);
      maxY = Math.max(maxY, pt[1]);
      n++;
    }
    if (!n) continue;
    const cPt = projectFn((bx0 + bx1) / 2, (by0 + by1) / 2);
    const centerX = (cPt && Number.isFinite(cPt[0])) ? cPt[0] : (minX + maxX) / 2;
    if (!best || centerX < best.cx) {
      best = { minX, maxX, minY, maxY, cx: centerX, topY: minY };
    }
  }
  if (!best) return null;
  const W = Math.max(1, Number(cw) || 1);
  const H = Math.max(1, Number(ch) || 1);
  const clamp01 = v => Math.min(1, Math.max(0, v));
  return {
    ...best,
    nx: clamp01(best.cx / W),
    ny: clamp01(best.topY / H),
  };
}

/**
 * 在 RGBA 像素数组中，沿屏幕/画布横向区间 [x0, x1] 从顶部 (y=0) 向下扫描到 startY，
 * 返回最顶部非透明有效像素（alpha > alphaMin）的归一化 Y 坐标；未找到返回 null。
 */
export function topOpaqueEdgeAboveY(rgba, w, h, x0, x1, startY, alphaMin = 20) {
  if (!rgba || !w || !h) return null;
  const c0 = Math.max(0, Math.min(w - 1, Math.floor(x0)));
  const c1 = Math.max(c0, Math.min(w - 1, Math.ceil(x1)));
  const yMax = Math.max(0, Math.min(h - 1, Math.floor(startY)));
  for (let r = 0; r <= yMax; r++) {
    const rowBase = r * w;
    for (let c = c0; c <= c1; c++) {
      if (rgba[(rowBase + c) * 4 + 3] > alphaMin) return r / h;
    }
  }
  return null;
}

/**
 * 互动气泡跟随锚点三级解析（纯函数）：
 * 1) 有眼框：横向锚定屏幕最左侧那只眼睛的投影中心，纵向优先用其正上方有效像素边缘，扫不到回退该眼顶边；
 * 2) 无眼框/无眨眼：回退 actionContentBox 顶中心；
 * 3) 空盒：最终回退触发点 (fallbackNx, fallbackNy)。
 */
export function resolveEyeTopAnchor({ eyeSpan = null, scannedTopY = null, contentBox = null, fallbackNx = 0.5, fallbackNy = 0.25 } = {}) {
  const clamp01 = v => Math.min(1, Math.max(0, Number.isFinite(Number(v)) ? Number(v) : 0));
  if (eyeSpan && Number.isFinite(eyeSpan.nx) && Number.isFinite(eyeSpan.ny)) {
    const hasEdge = scannedTopY !== null && scannedTopY !== undefined && Number.isFinite(Number(scannedTopY));
    return {
      nx: clamp01(eyeSpan.nx),
      ny: clamp01(hasEdge ? Number(scannedTopY) : eyeSpan.ny),
      source: hasEdge ? 'eye-edge' : 'eye-box',
    };
  }
  if (contentBox && Number.isFinite(contentBox.x) && Number.isFinite(contentBox.y)
    && Number.isFinite(contentBox.w) && contentBox.w > 0) {
    return {
      nx: clamp01(contentBox.x + contentBox.w * 0.5),
      ny: clamp01(contentBox.y),
      source: 'content-box',
    };
  }
  return {
    nx: clamp01(fallbackNx),
    ny: clamp01(fallbackNy),
    source: 'fallback',
  };
}
