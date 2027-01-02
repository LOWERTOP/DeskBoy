// 回归测试：头部互动纯逻辑（眼框外扩头部判定 / 逆变换 / 连戳升级 / 手势分类）
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

globalThis.window = globalThis;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const {
  INTERACT, headBoxFromEyes, pointInBox, inverseFramePoint,
  createAngerState, angerPoke, angerRelieve, trackStats, classifyGesture,
  normalizeInteractConfig, normalizeInteractLines, pickInteractLine,
  effectiveInteractLines, interactAllowed, DEFAULT_INTERACT_LINES,
  projectedEyeSpan, topOpaqueEdgeAboveY, resolveEyeTopAnchor,
} = await import(pathToFileURL(path.join(root, 'src/js/shared/interact_logic.js')));
const { loadConfig, serializeConfig } = await import(
  pathToFileURL(path.join(root, 'src/js/config.js')));
const { normalizeManifest } = await import(
  pathToFileURL(path.join(root, 'src/js/character.js')));
const fs = await import('node:fs');
const { projectFramePoint } = await import(
  pathToFileURL(path.join(root, 'src/js/shared/frame_layout.js')));

let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log('ok -', name); };

test('正常坐姿眼框外扩盖住额头与下巴', () => {
  const box = headBoxFromEyes([[178, 121, 210, 148], [231, 121, 248, 144]], 356, 518);
  assert.ok(box);
  assert.ok(pointInBox(box, 213, 90), '额头/头发应在头部框内');
  assert.ok(pointInBox(box, 213, 190), '下巴应在头部框内');
  assert.ok(!pointInBox(box, 213, 320), '肚子不应在头部框内');
  assert.ok(!pointInBox(box, 40, 130), '身侧不应在头部框内');
});

test('侧卧姿势头部在右侧而非上方', () => {
  // liechin 眼位：头在画面右侧
  const box = headBoxFromEyes([[494, 124, 527, 150, 28], [547, 150, 572, 174, 23]], 640, 400);
  assert.ok(pointInBox(box, 533, 110), '侧卧头部中心应在框内');
  assert.ok(!pointInBox(box, 200, 110), '画面左侧身体不应误判头部');
  assert.ok(box.cx > 480, '头部框中心应在右侧');
});

test('抱腿姿势头部偏低仍可判定', () => {
  const box = headBoxFromEyes([[141, 194, 172, 211, 5], [203, 191, 242, 209, 10.8]], 356, 518);
  assert.ok(pointInBox(box, 191, 165), '低头位额头应在框内');
  assert.ok(!pointInBox(box, 191, 90), '头顶上方空白不应在框内');
});

test('单眼与无眼框降级', () => {
  const box = headBoxFromEyes([[386, 80, 410, 94, 37.5]], 640, 400);
  assert.ok(box && box.x1 - box.x0 > 100, '单眼也要扩出足够宽的头部框');
  assert.equal(headBoxFromEyes(null), null);
  assert.equal(headBoxFromEyes([]), null);
  assert.equal(headBoxFromEyes([['x', 1, 2, 3]]), null);
});

test('逆变换与 projectFramePoint 往返一致（含旋转/镜像/翻转）', () => {
  const layouts = [
    { iw: 356, ih: 518, ax: 180, ay: 380, s: 1.0, rot: 0, flipX: false, flipY: false, anchorX: 284, anchorY: 496 },
    { iw: 640, ih: 400, ax: 320, ay: 300, s: 0.82, rot: 180, flipX: false, flipY: false, anchorX: 284, anchorY: 496 },
    { iw: 356, ih: 518, ax: 170, ay: 360, s: 1.15, rot: -37, flipX: true, flipY: false, anchorX: 300, anchorY: 480 },
    { iw: 356, ih: 518, ax: 170, ay: 360, s: 0.9, rot: 95, flipX: false, flipY: true, anchorX: 300, anchorY: 480 },
  ];
  for (const lay of layouts) {
    for (const [x, y] of [[213, 130], [533, 140], [40, 500]]) {
      const [cx, cy] = projectFramePoint(lay, x, y);
      const [bx, by] = inverseFramePoint(lay, cx, cy);
      assert.ok(Math.abs(bx - x) < 1e-6 && Math.abs(by - y) < 1e-6,
        `往返不一致 rot=${lay.rot} flipX=${lay.flipX} flipY=${lay.flipY}: ${bx},${by} vs ${x},${y}`);
    }
  }
});

test('倒立（rot=180）时头部判定跟随旋转', () => {
  const lay = { iw: 356, ih: 518, ax: 180, ay: 380, s: 1, rot: 180, flipX: false, flipY: false, anchorX: 284, anchorY: 496 };
  const box = headBoxFromEyes([[178, 121, 210, 148], [231, 121, 248, 144]], 356, 518);
  // 头部中心投影到画布后逆变换回来仍在头部框内；脚部点不在
  const [hx, hy] = projectFramePoint(lay, box.cx, box.cy);
  const [sx, sy] = inverseFramePoint(lay, hx, hy);
  assert.ok(pointInBox(box, sx, sy));
  const [fx, fy] = projectFramePoint(lay, 190, 500);
  const [bsx, bsy] = inverseFramePoint(lay, fx, fy);
  assert.ok(!pointInBox(box, bsx, bsy), '倒立时点脚不应判头部');
  assert.ok(hy > 496, '倒立后头部应在锚点下方（画面下半部）');
});

test('连戳升级：单戳→警告→哭，间隔过长清零，摸头消怒', () => {
  const st = createAngerState();
  let t = 100;
  const levels = [];
  for (let i = 0; i < INTERACT.angerCryAt; i++) { levels.push(angerPoke(st, t)); t += 0.4; }
  assert.equal(levels[0], 0);
  assert.equal(levels[INTERACT.angerWarnAt - 1], 1, '第 4 戳应警告');
  assert.equal(levels[INTERACT.angerCryAt - 1], 2, '第 7 戳应哭');
  assert.equal(angerPoke(st, t), 2, '哭持续期内继续戳仍是哭');
  // 哭完后间隔过长清零
  const st2 = createAngerState();
  angerPoke(st2, 0); angerPoke(st2, 0.4); angerPoke(st2, 0.8);
  assert.equal(st2.count, 3);
  angerPoke(st2, 0.8 + INTERACT.angerDecayGap + 0.1);
  assert.equal(st2.count, 1, '间隔超衰减窗应清零重计');
  angerPoke(st2, 4.0); angerPoke(st2, 4.4);
  angerRelieve(st2);
  assert.equal(st2.count, 1, '摸头消减怒气');
});

test('轨迹统计与手势分类', () => {
  const pet = trackStats([[100, 100], [130, 102], [102, 104], [128, 100], [104, 102]]);
  assert.ok(pet.pathLen >= INTERACT.petMinPath && pet.reversals >= 1 && pet.maxDist <= INTERACT.petMaxDist);
  assert.equal(classifyGesture({ dur: 0.9, ...pet }), 'pet');
  assert.equal(classifyGesture({ dur: 0.15, maxDist: 4, pathLen: 6, reversals: 0 }), 'poke');
  assert.equal(classifyGesture({ dur: 0.8, maxDist: 5, pathLen: 8, reversals: 0 }), 'press');
  assert.equal(classifyGesture({ dur: 0.5, maxDist: 200, pathLen: 210, reversals: 0 }), 'drag');
  assert.equal(classifyGesture({ dur: 0.5, maxDist: 30, pathLen: 34, reversals: 0 }), 'none');
  // 直线小幅移动不算摸头（无反转）
  const straight = trackStats([[0, 0], [20, 0], [40, 0], [60, 0]]);
  assert.equal(straight.reversals, 0);
  assert.notEqual(classifyGesture({ dur: 0.6, ...straight }), 'pet');
});

test('台词多句随机抽取与清空不弹', () => {
  const user = { poke: ['一句', '二句', '三句'] };
  assert.equal(pickInteractLine(user, null, 'poke', () => 0), '一句');
  assert.equal(pickInteractLine(user, null, 'poke', () => 0.99), '三句');
  assert.equal(pickInteractLine({ poke: [] }, { poke: ['角色的'] }, 'poke'), '',
    '用户清空优先于角色包，不弹气泡');
  assert.equal(pickInteractLine({}, { poke: ['角色的'] }, 'poke', () => 0), '角色的',
    '用户未改时用角色包台词');
  assert.ok(DEFAULT_INTERACT_LINES.poke.includes(pickInteractLine({}, null, 'poke', () => 0)),
    '都没设定时用全局默认');
  assert.equal(pickInteractLine({}, null, 'pet'), '', '摸头默认不说话');
});

test('台词规范化：去空行/截断/限条数/非法类别丢弃', () => {
  const lines = normalizeInteractLines({
    poke: ' 第一句 \n\n第二句\n' + '长'.repeat(100),
    bogus: ['x'],
    cry: Array.from({ length: 30 }, (_, i) => '句' + i),
  });
  assert.equal(lines.poke.length, 3);
  assert.equal(lines.poke[0], '第一句');
  assert.equal(lines.poke[2].length, 60);
  assert.equal(lines.cry.length, 20);
  assert.ok(!('bogus' in lines));
  assert.deepEqual(normalizeInteractLines(null), {});
});

test('互动配置规范化：旧配置默认、阈值钳制、cry 必须大于 warn', () => {
  const d = normalizeInteractConfig(null);
  assert.equal(d.enabled, 1);
  assert.equal(d.warnAt, 4);
  assert.equal(d.cryAt, 7);
  assert.equal(d.pressDur, 0.6);
  const c = normalizeInteractConfig({ enabled: 0, warnAt: 99, cryAt: 3, pressDur: 99, poke: 0 });
  assert.equal(c.enabled, 0);
  assert.equal(c.poke, 0);
  assert.equal(c.warnAt, 20);
  assert.ok(c.cryAt > c.warnAt, 'cry 钳制后必须大于 warn');
  assert.equal(c.pressDur, 2);
  const c2 = normalizeInteractConfig({ warnAt: 'x', cryAt: null, pressDur: -1 });
  assert.equal(c2.warnAt, 4);
  assert.equal(c2.pressDur, 0.3);
});

test('config 持久化往返与旧 ini 兼容', () => {
  const old = loadConfig('[pet]\ncharacter = dazhuang\n', []);
  assert.equal(old.pet.interact.enabled, 1, '旧配置无 interact 字段用默认');
  assert.equal(old.stat.poke, 0);
  old.pet.interact = normalizeInteractConfig({
    warnAt: 3, cryAt: 5, pressDur: 0.8,
    lines: { poke: ['自定义一句', '自定义二句'], pet: [] },
    actions: { poke: 'shy' },
  });
  old.stat.poke = 12; old.stat.pet = 7; old.stat.cry = 2;
  const text = serializeConfig(old);
  const back = loadConfig(text, []);
  assert.equal(back.pet.interact.warnAt, 3);
  assert.equal(back.pet.interact.cryAt, 5);
  assert.deepEqual(back.pet.interact.lines.poke, ['自定义一句', '自定义二句']);
  assert.deepEqual(back.pet.interact.lines.pet, [], '清空的台词往返后仍是清空');
  assert.equal(back.pet.interact.actions.poke, 'shy');
  assert.equal(back.stat.poke, 12);
  assert.equal(back.stat.pet, 7);
  assert.equal(back.stat.cry, 2);
  const broken = loadConfig('[pet]\ninteract = {不是JSON\n', []);
  assert.equal(broken.pet.interact.enabled, 1, '损坏的 interact 字段回退默认不丢配置');
});

test('皮肤包 interactLines 规范化与生效优先级', () => {
  const spec = normalizeManifest({
    id: 'testchar', name: '测试',
    actions: [{ id: 'idle', label: '待机', frames: [{ file: 'idle.webp' }] }],
    bindings: { default: 'idle' },
    interactLines: { poke: ['包里的话'], cry: '哭一句\n哭二句', bogus: ['x'] },
  }, { id: 'testchar' });
  assert.deepEqual(spec.interactLines.poke, ['包里的话']);
  assert.deepEqual(spec.interactLines.cry, ['哭一句', '哭二句']);
  assert.ok(!('bogus' in spec.interactLines));
  const eff = effectiveInteractLines({ poke: ['我的'] }, spec.interactLines);
  assert.deepEqual(eff.poke, ['我的'], '用户改过以用户为准');
  assert.deepEqual(eff.cry, ['哭一句', '哭二句'], '没改的类用角色包');
  assert.deepEqual(eff.press, DEFAULT_INTERACT_LINES.press, '都没有用默认');
  const noLines = normalizeManifest({
    actions: [{ id: 'idle', frames: [{ file: 'a.webp' }] }],
  }, { id: 'x' });
  assert.deepEqual(noLines.interactLines, {}, '旧角色包无台词字段不报错');
});

test('开关与状态抑制规则', () => {
  const base = { isMain: true, ready: true };
  assert.ok(interactAllowed(null, 'poke', base));
  assert.ok(!interactAllowed({ enabled: 0 }, 'poke', base), '总开关关全停');
  assert.ok(!interactAllowed({ poke: 0 }, 'poke', base), '分项关');
  assert.ok(interactAllowed({ poke: 0 }, 'pet', base), '关戳不影响摸头');
  assert.ok(!interactAllowed(null, 'poke', { ...base, isMain: false }), '额外大壮不响应');
  assert.ok(!interactAllowed(null, 'poke', { ...base, remind: true }), '提醒期间抑制');
  assert.ok(!interactAllowed(null, 'pet', { ...base, phys: true }), '抛飞期间抑制');
  assert.ok(!interactAllowed(null, 'press', { ...base, hidden: true }), '隐藏抑制');
  assert.ok(interactAllowed(null, 'pet', { ...base, panelOpen: true, hover: true }),
    '面板打开悬停摸头照常冒爱心（interact.28）');
  assert.ok(interactAllowed(null, 'poke', { ...base, panelOpen: true }),
    '面板打开仍可戳悬浮窗试台词');
});

test('导航菜单无角色助手、有互动页，内部路由保留', () => {
  const store = fs.readFileSync(path.join(root, 'src/js/panel/store.js'), 'utf8');
  assert.ok(!store.includes("['calibrator', '角色助手']"), '菜单不应有角色助手');
  assert.ok(store.includes("['interact', '互动']"), '菜单应有互动页');
  assert.ok(store.includes("p === 'calibrator'"), 'calibrator 内部路由保留不崩');
  const idx = fs.readFileSync(path.join(root, 'src/js/panel/index.js'), 'utf8');
  assert.ok(idx.includes('renderInteract'), '互动页已注册');
  assert.ok(idx.includes('renderCalibrator'), '角色助手功能本身保留');
});


test('head: null 顶部兜底（ny <= 0.45）与边界安全', () => {
  const interactSrc = fs.readFileSync(path.join(root, 'src/js/pet/interact.js'), 'utf8');
  const m = interactSrc.match(/\bhead:\s*([^,\n]+)/);
  assert.ok(m, 'interact.js 应包含 head: 命中判定表达式');
  const evalHead = new Function('hit', `return !!(${m[1]});`);
  // head: null 且 ny <= 0.45 触发兜底
  assert.equal(evalHead({ head: null, ny: 0.2 }), true, '无眼框头顶应触发');
  assert.equal(evalHead({ head: null, ny: 0.45 }), true, 'ny = 0.45 边界应触发');
  // ny > 0.45 / 下半身不误触发
  assert.equal(evalHead({ head: null, ny: 0.46 }), false, 'ny = 0.46 边界不应触发');
  assert.equal(evalHead({ head: null, ny: 0.8 }), false, '下半身不应误触发');
  // 缺 ny 安全返回 false
  assert.equal(evalHead({ head: null }), false, '缺失 ny 应安全返回 false');
  assert.equal(evalHead({ head: null, ny: null }), false, 'ny 为 null 应安全返回 false');
  assert.equal(evalHead({ head: null, ny: '0.2' }), false, '非数字 ny 应安全返回 false');
  // 有眼框行为不变
  assert.equal(evalHead({ head: true, ny: 0.9 }), true, '有眼框判定为 true 时不变');
  assert.equal(evalHead({ head: false, ny: 0.1 }), false, '有眼框判定为 false 时不走兜底');
});

test('press 默认有台词，pet 默认台词仍为空', () => {
  assert.ok(Array.isArray(DEFAULT_INTERACT_LINES.press) && DEFAULT_INTERACT_LINES.press.length > 0,
    'press 默认应有台词');
  assert.ok(pickInteractLine({}, null, 'press', () => 0).length > 0,
    '未配置时 press 应能抽出默认台词');
  assert.deepEqual(DEFAULT_INTERACT_LINES.pet, [], 'pet 默认台词应保持为空');
  assert.equal(pickInteractLine({}, null, 'pet'), '', '未配置时 pet 应默认不说话');
});

test('interactHeadPressPending() 期间 isInteractPausingSwitch() 返回 true', () => {
  const interactSrc = fs.readFileSync(path.join(root, 'src/js/pet/interact.js'), 'utf8');
  const m = interactSrc.match(/export function isInteractPausingSwitch\(t = now\(\)\)\s*\{([\s\S]*?)\n\}/);
  assert.ok(m, 'interact.js 应导出 isInteractPausingSwitch');
  const body = m[1];
  const fn = new Function('interactHeadPressPending', 'gesture', 'anger', 'lastInteractAt', 'INTERACT_RESUME_DELAY', 't', body);
  assert.equal(fn(() => true, null, { cryUntil: 0 }, -Infinity, 3.0, 10), true,
    '按压等待期 pending=true 时应暂停自动切换');
  assert.equal(fn(() => false, null, { cryUntil: 0 }, -Infinity, 3.0, 10), false,
    '非 pending 且无互动/哭泣/冷却时不应暂停自动切换');
  assert.equal(fn(() => false, { pressed: true, petting: false }, { cryUntil: 0 }, -Infinity, 3.0, 10), true,
    '已触发按压时仍应暂停自动切换');
  assert.equal(fn(() => false, null, { cryUntil: 12 }, -Infinity, 3.0, 10), true,
    '哭泣期间仍应暂停自动切换');
  assert.equal(fn(() => false, null, { cryUntil: 0 }, 8, 3.0, 10), true,
    '冷却窗 3s 内仍应暂停自动切换');
});

test('interactHoverMove 同步 head: null 顶部兜底（ny <= 0.45）', () => {
  const interactSrc = fs.readFileSync(path.join(root, 'src/js/pet/interact.js'), 'utf8').replace(/\r\n/g, '\n');
  const m = interactSrc.match(/export function interactHoverMove\(e\)\s*\{([\s\S]*?)\n\}/);
  assert.ok(m, 'interact.js 应导出 interactHoverMove');
  const guard = m[1].match(/if\s*\(!\((hit\.head === true[^)]*\([^)]*\))\)\)\s*\{\s*hoverTrack = null;\s*return;\s*\}/);
  assert.ok(guard, 'interactHoverMove 应包含与 interactPointerDown 一致的 head: null 兜底判定');
  const evalHoverHead = new Function('hit', `return !!(${guard[1]});`);
  assert.equal(evalHoverHead({ head: null, ny: 0.2 }), true, '无眼框悬停头顶应放行');
  assert.equal(evalHoverHead({ head: null, ny: 0.45 }), true, 'ny = 0.45 边界应放行');
  assert.equal(evalHoverHead({ head: null, ny: 0.46 }), false, 'ny = 0.46 边界不应误触发');
  assert.equal(evalHoverHead({ head: null }), false, '缺失 ny 应安全返回 false');
  assert.equal(evalHoverHead({ head: true, ny: 0.9 }), true, '有眼框 true 不变');
  assert.equal(evalHoverHead({ head: false, ny: 0.1 }), false, '有眼框 false 不走兜底');
});

test('onPointerCancel 圆环分支补齐拖拽控制字段清理', () => {
  const physicsSrc = fs.readFileSync(path.join(root, 'src/js/pet/physics.js'), 'utf8').replace(/\r\n/g, '\n');
  const m = physicsSrc.match(/export function onPointerCancel\(\)\s*\{([\s\S]*?)\n\}/);
  assert.ok(m, 'physics.js 应导出 onPointerCancel');
  const body = m[1];
  assert.ok(body.includes('S.dragPointerId = null;'), 'onPointerCancel 应清理 S.dragPointerId');
  assert.ok(body.includes('S.dragSeq++;'), 'onPointerCancel 应递增 S.dragSeq 作废旧轮询');
  assert.ok(body.includes('S.dragPolling = false;'), 'onPointerCancel 应复位 S.dragPolling');
});

test('双时钟源竞态防护：_drawSayBubble 在 age < 0 时不清空 this.say，且按压透传 t', () => {
  const effectsSrc = fs.readFileSync(path.join(root, 'src/js/engine/effects.js'), 'utf8').replace(/\r\n/g, '\n');
  const mDraw = effectsSrc.match(/_drawSayBubble\(ctx,\s*now\)\s*\{([\s\S]*?)\n\s*const alpha =/);
  assert.ok(mDraw, 'effects.js 应包含 _drawSayBubble');
  const guardFn = new Function('ctx', 'now', mDraw[1] + '\nreturn true;');
  const fakeThis = { say: { text: '头要扁了！', t0: 10.6032, dur: 1.8, nx: 0.5, ny: 0.25 } };
  // 模拟 WebView2 rAF 时间戳落后 performance.now() 3.2ms 与 0.05ms
  assert.equal(guardFn.call(fakeThis, {}, 10.6000), undefined, 'age = -3.2ms 时应跳过本帧绘制');
  assert.ok(fakeThis.say && fakeThis.say.text === '头要扁了！', 'age = -3.2ms 时绝不能清空 this.say');
  fakeThis.say = { text: '头要扁了！', t0: 10.60005, dur: 1.8, nx: 0.5, ny: 0.25 };
  assert.equal(guardFn.call(fakeThis, {}, 10.60000), undefined, 'age = -0.05ms 时应跳过本帧绘制');
  assert.ok(fakeThis.say, 'age = -0.05ms 时绝不能清空 this.say');
  // 正常绘制与到期销毁
  assert.equal(guardFn.call(fakeThis, {}, 10.65), true, '0 <= age < dur 时应进入绘制');
  assert.ok(fakeThis.say, '未到期时保留 this.say');
  assert.equal(guardFn.call(fakeThis, {}, 12.5), undefined, 'age >= dur 时应停止绘制');
  assert.equal(fakeThis.say, null, 'age >= dur 时应清空 this.say');

  const interactSrc = fs.readFileSync(path.join(root, 'src/js/pet/interact.js'), 'utf8').replace(/\r\n/g, '\n');
  assert.ok(interactSrc.includes('doPressHead(gesture.nx, gesture.ny, t);'), 'updateInteract 应将 t 透传给 doPressHead');
  assert.ok(interactSrc.includes("say('press', 1.8, nx, ny, t);"), 'doPressHead 应将 t 透传给 say');
  assert.ok(interactSrc.includes('const say = sayInteract;') && fs.readFileSync(path.join(root, 'src/js/pet/react_common.js'), 'utf8').includes('engine.sayBubble(text, dur, nx, ny, t);'), 'say=sayInteract 单源应将 t 透传给 engine.sayBubble');
  assert.ok(interactSrc.includes("engine.noteFxEvent('press', 1.8, t);"), 'doPressHead 应将 t 透传给 noteFxEvent');
});

test('已取消桌面长按角色 3s 打开设置与 #hold-ring 残留，保留 0.35s 圆环与安卓 0.8s 身体长按', () => {
  const mainSrc = fs.readFileSync(path.join(root, 'src/js/pet/main.js'), 'utf8').replace(/\r\n/g, '\n');
  const mHold = mainSrc.match(/if \(S\.holdStartAt\) \{([\s\S]*?)\n  \}\n  if \(S\.musicOn/);
  assert.ok(mHold, 'pet/main.js 应保留 S.holdStartAt 长按计时块');
  const holdBlock = mHold[1];
  assert.ok(!holdBlock.includes('strokeDashoffset'), '长按分支不得再更新 #hold-ring 进度圈');
  assert.ok(!holdBlock.includes('HOLD_DUR'), '长按分支不得再使用 3s HOLD_DUR');
  assert.ok(holdBlock.includes('RING_DELAY'), '应保留 RING_DELAY 圆环菜单展开逻辑');
  assert.ok(holdBlock.includes('openRing(cur[0], cur[1])'), '应保留 openRing 调用');
  assert.ok(holdBlock.includes('bridge.isAndroid()') && holdBlock.includes('ANDROID_HOLD_OPEN_DUR') && holdBlock.includes("bridge.openPanel('look')"),
    '安卓端应保留 0.8s 身体长按打开设置面板');
  assert.ok(!holdBlock.includes('bridge.isDesktop() || S.cfg.pet.right_click'), '桌面端不得再通过长按打开设置面板');

  const physicsSrc = fs.readFileSync(path.join(root, 'src/js/pet/physics.js'), 'utf8').replace(/\r\n/g, '\n');
  const mStart = physicsSrc.match(/export function startHold\([^)]*\)\s*\{([\s\S]*?)\n\}/);
  assert.ok(mStart, 'physics.js 应导出 startHold');
  assert.ok(!mStart[1].includes('holdRing'), 'startHold 不得再残留 holdRing 引用');
  assert.ok(mStart[1].includes('S.holdStartAt = now();'), 'startHold 应保留 S.holdStartAt 计时起点');

  const petHtml = fs.readFileSync(path.join(root, 'src/pet.html'), 'utf8');
  assert.ok(!petHtml.includes('id="hold-ring"'), 'pet.html 不应残留废弃的 #hold-ring SVG');
  const helpSrc = fs.readFileSync(path.join(root, 'src/js/panel/page_help.js'), 'utf8');
  const iaSrc = fs.readFileSync(path.join(root, 'src/js/panel/page_interact.js'), 'utf8');
  assert.ok(!helpSrc.includes('按住 3 秒打开设置') && !iaSrc.includes('按住 3 秒打开设置'),
    '帮助与互动说明不应再残留已取消的“按住 3 秒打开设置”文案');
  const wfSrc = fs.readFileSync(path.join(root, '.github/workflows/release-prerelease.yml'), 'utf8');
  assert.ok(!wfSrc.includes('v3.0.0-0-Dev.') && wfSrc.includes('startswith("v3.")'),
    'release-prerelease.yml 的 all-v3 应匹配所有 v3.* 版本');
});

test('气泡跟随屏幕最左侧眼睛正上方像素边缘：1/2/3+眼、乱序/镜像/旋转、忽略他眼上方像素、无眼框及空盒兜底', () => {
  // 1) 1 个眼框
  const span1 = projectedEyeSpan([[80, 100, 100, 110]], (x, y) => [x, y], 200, 200);
  assert.ok(span1, '单眼框应返回 span');
  assert.equal(Math.round(span1.cx), 90, '单眼框水平中心应为 90');
  assert.equal(Math.round(span1.topY), 100, '单眼框顶边应为 100');

  // 2) 2 个眼框：必须选取屏幕最左侧那只眼睛（x=60..80，中心 70），而非两眼中间（100）
  const span2 = projectedEyeSpan(
    [[120, 96, 140, 108], [60, 104, 80, 114]], // 故意倒序
    (x, y) => [x, y], 200, 200
  );
  assert.ok(span2, '双眼框应返回 span');
  assert.equal(Math.round(span2.cx), 70, '双眼框应选最左侧眼睛中心 70');
  assert.equal(Math.round(span2.topY), 104, '双眼框顶边应取最左侧眼睛的顶边 Y=104');

  // 3) 3+ 个眼框且数组乱序：仍选中屏幕最左侧眼睛（x=30..50，中心 40）
  const span3 = projectedEyeSpan(
    [[140, 90, 160, 100], [85, 80, 105, 92], [30, 110, 50, 122], [110, 88, 126, 98]],
    (x, y) => [x, y], 200, 200
  );
  assert.ok(span3, '多眼框应返回 span');
  assert.equal(Math.round(span3.cx), 40, '3+ 眼框乱序仍应选最左侧眼睛中心 40');
  assert.equal(Math.round(span3.topY), 110, '3+ 眼框顶边应取最左侧眼睛顶边 Y=110');

  // 4) 水平镜像 + 180° 倒立：原最右侧眼睛 [120, 96, 140, 108] 翻转后成为屏幕最左侧眼睛（cx=70）
  const spanFlip = projectedEyeSpan(
    [[60, 104, 80, 114], [120, 96, 140, 108]],
    (x, y) => [200 - x, 200 - y],
    200, 200
  );
  assert.equal(Math.round(spanFlip.cx), 70, '倒立镜像后应选中翻转至最左侧的原右眼（cx=70）');
  assert.equal(Math.round(spanFlip.topY), 92, '倒立镜像后顶边应取映射后的较小 Y=92');

  // 5) 仅沿最左侧眼睛正上方列扫描有效像素边缘：忽略右眼上方更高的像素和低 alpha 噪点
  const W = 40, H = 100;
  const rgba = new Uint8ClampedArray(W * H * 4);
  const paint = (c, r, a = 255) => { rgba[(r * W + c) * 4 + 3] = a; };
  for (let c = 10; c <= 18; c++) paint(c, 18, 255); // 左眼正上方帽子/头饰顶边 row=18（row 19..51 为透明缝隙，从 y=0 向下扫描不得停在眼框或缝隙处）
  for (let c = 10; c <= 18; c++) paint(c, 52, 255); // 左眼眶像素
  for (let c = 24; c <= 32; c++) paint(c, 4, 255);  // 右眼上方更高的发饰/帽子，不应影响左眼锚点
  paint(14, 5, 10); // 低 alpha 噪点不应命中（<=20）
  const edgeY = topOpaqueEdgeAboveY(rgba, W, H, 10, 18, 55, 20);
  assert.equal(edgeY, 18 / H, '应命中左眼正上方最顶部非透明边缘 row=18，忽略右眼高像素与低 alpha 噪点');

  // 6) 三级兜底解析
  const rEdge = resolveEyeTopAnchor({ eyeSpan: span2, scannedTopY: 0.18, fallbackNx: 0.9, fallbackNy: 0.9 });
  assert.equal(rEdge.source, 'eye-edge');
  assert.equal(rEdge.nx, 70 / 200);
  assert.equal(rEdge.ny, 0.18);

  const rEyeOnly = resolveEyeTopAnchor({ eyeSpan: span2, scannedTopY: null, fallbackNx: 0.9, fallbackNy: 0.9 });
  assert.equal(rEyeOnly.source, 'eye-box');
  assert.equal(rEyeOnly.ny, 104 / 200);

  const rBox = resolveEyeTopAnchor({ contentBox: { x: 0.2, y: 0.18, w: 0.5, h: 0.7 }, fallbackNx: 0.9, fallbackNy: 0.9 });
  assert.equal(rBox.source, 'content-box');
  assert.equal(rBox.nx, 0.45);
  assert.equal(rBox.ny, 0.18);

  const rFb = resolveEyeTopAnchor({ fallbackNx: 0.77, fallbackNy: 0.33 });
  assert.equal(rFb.source, 'fallback');
  assert.equal(rFb.nx, 0.77);
  assert.equal(rFb.ny, 0.33);

  // 7) 源码接线检查：effects.js 每帧调用 eyeTopAnchorNorm
  const effectsSrc = fs.readFileSync(path.join(root, 'src/js/engine/effects.js'), 'utf8').replace(/\r\n/g, '\n');
  assert.ok(effectsSrc.includes('this.eyeTopAnchorNorm(now, s.nx, s.ny)'), '_drawSayBubble 应每帧调用 eyeTopAnchorNorm');
  const engineSrc = fs.readFileSync(path.join(root, 'src/js/engine/engine.js'), 'utf8').replace(/\r\n/g, '\n');
  assert.ok(engineSrc.includes('eyeTopAnchorNorm(now = nowSec(), fallbackNx = 0.5, fallbackNy = 0.25)'), 'Engine 应实现 eyeTopAnchorNorm');
});

console.log(`\ntest_interact_logic: ${passed} passed`);
