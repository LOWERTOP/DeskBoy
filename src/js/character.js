// 角色清单规范、内置大壮适配、URL 解析与运行时角色注册表
import {
  POSE_CANVAS, STRUGGLE_GRAB, POSE_LAYOUT, FILES, ACTIONS,
  NO_LOOP, ONESHOT, SKINS, SKIN_DIRS, DEFAULT_SKIN, POSE_REF,
  EYE_COARSE, EYE_FIXED, BLINK_CONFIG, MICRO_MOTION, DEFAULT_SCALE, DWELL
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

// 先生 2026-12-16 手动全部微调（character-d81128b1.json）的各变体设定：
// 锚点/比例/微动/眼睛/眨眼/抓点逐变体隔离，引擎与角色助手均以此为准，
// 未列出的变体沿用 config.js 按皮肤表与动作共享基础值。
const BUILTIN_SKIN_OVERRIDES = {
  glance: {"std_white":{"microMotion":{"amp":4.5,"angle":-1,"box":[0.208,0.766,0.88,0.974],"enabled":true,"mode":"sway","period":3.2},"userEdited":true},"summer_barefoot":{"microMotion":{"amp":4.5,"angle":-1,"box":[0.177,0.757,0.88,0.974],"enabled":true,"mode":"sway","period":3.2},"userEdited":true},"summer_black_inner":{"blink":{"eyeFixed":[[176,121,208,145],[231,121,245,144]],"mode":"auto","userEdited":true},"microMotion":{"amp":4.5,"angle":-1,"box":[0.172,0.757,0.88,0.974],"enabled":true,"mode":"sway","period":3.2},"userEdited":true},"summer_black_socks":{"blink":{"eyeFixed":[[178,121,210,148],[233,121,247,144]],"mode":"auto","userEdited":true},"microMotion":{"amp":4.5,"angle":-1,"box":[0.179,0.762,0.91,0.974],"enabled":true,"mode":"sway","period":3.2},"userEdited":true},"summer_white_inner":{"ax":176,"ay":386,"blink":{"eyeFixed":[[176,121,208,145],[231,121,245,144]],"mode":"auto","userEdited":true},"microMotion":{"amp":4.5,"angle":-1,"box":[0.185,0.758,0.896,0.974],"enabled":true,"mode":"sway","period":3.2},"s":1,"userEdited":true},"summer_white_socks":{"ax":180,"ay":385,"microMotion":{"amp":4.5,"angle":-1,"box":[0.157,0.761,0.88,0.974],"enabled":true,"mode":"sway","period":3.2},"s":1,"userEdited":true},"vest_white":{"ax":184,"ay":391,"s":1,"userEdited":true}},
  doze: {"summer_barefoot":{"microMotion":{"amp":4,"angle":-1.2,"box":[0.105,0.76,0.908,0.99],"enabled":true,"mode":"sway","period":3.6},"userEdited":true},"summer_black_inner":{"microMotion":{"amp":4,"angle":-1.2,"box":[0.115,0.764,0.909,0.99],"enabled":true,"mode":"sway","period":3.6},"userEdited":true},"summer_black_socks":{"microMotion":{"amp":4,"angle":-1.2,"box":[0.119,0.764,0.909,0.99],"enabled":true,"mode":"sway","period":3.6},"userEdited":true},"summer_white_inner":{"ax":160,"ay":385,"microMotion":{"amp":4,"angle":-1.2,"box":[0.135,0.755,0.909,0.99],"enabled":true,"mode":"sway","period":3.6},"s":1,"userEdited":true},"vest_black":{"blink":{"eyeFixed":[[115,147,157,170,-10.6],[185,143,222,166,5.2]],"mode":"auto","userEdited":true},"userEdited":true},"vest_white":{"ax":162,"ay":392,"s":1,"userEdited":true},"std_black":{"userEdited":true,"blink":{"mode":"auto","userEdited":true,"eyeFixed":[[125,145,165,169,-10.6],[191,141,227,164,5.2]]}}},
  sad: {"summer_barefoot":{"microMotion":{"amp":3,"angle":-0.6,"box":[0.141,0.769,0.894,0.99],"enabled":true,"mode":"sway","period":4.2},"userEdited":true},"summer_black_inner":{"microMotion":{"amp":3,"angle":-0.6,"box":[0.118,0.766,0.894,0.99],"enabled":true,"mode":"sway","period":4.2},"userEdited":true},"summer_black_socks":{"microMotion":{"amp":3,"angle":-0.6,"box":[0.116,0.771,0.894,0.99],"enabled":true,"mode":"sway","period":4.2},"userEdited":true},"summer_white_inner":{"microMotion":{"amp":3,"angle":-0.6,"box":[0.12,0.766,0.894,0.99],"enabled":true,"mode":"sway","period":4.2},"userEdited":true},"summer_white_socks":{"microMotion":{"amp":3,"angle":-0.6,"box":[0.12,0.775,0.894,0.99],"enabled":true,"mode":"sway","period":4.2},"userEdited":true},"vest_black":{"microMotion":{"amp":3,"angle":-0.6,"box":[0.089,0.779,0.894,0.99],"enabled":true,"mode":"sway","period":4.2},"userEdited":true},"vest_white":{"ax":163,"ay":395,"s":0.97,"userEdited":true},"std_black":{"userEdited":true,"microMotion":{"enabled":true,"mode":"sway","amp":3,"period":4.2,"angle":-0.6,"box":[0.16,0.769,0.894,0.99]}}},
  phone: {"std_white":{"ax":156,"ay":378,"microMotion":{"amp":4.5,"angle":6.5,"box":[0.051,0.738,0.659,0.967],"enabled":true,"mode":"sway","period":3.2},"s":1.05,"userEdited":true},"summer_barefoot":{"ax":169,"ay":379,"blink":{"eyeFixed":[[101,149,123,169,5],[144,142,180,168,-13.3]],"mode":"auto","userEdited":true},"microMotion":{"amp":4.5,"angle":6.5,"box":[0.066,0.746,0.723,0.97],"enabled":true,"mode":"sway","period":3.2},"s":1.05,"userEdited":true},"summer_black_inner":{"ax":170,"ay":374,"blink":{"eyeFixed":[[101,149,123,171,-4.1],[146,142,180,165,-13.3]],"mode":"auto","userEdited":true},"s":1.05,"userEdited":true},"summer_black_socks":{"ax":167,"ay":377,"blink":{"eyeFixed":[[100,149,124,171,5],[146,142,180,166,-13.3]],"mode":"auto","userEdited":true},"s":1.05,"userEdited":true},"summer_white_inner":{"ax":168,"ay":378,"blink":{"eyeFixed":[[101,151,124,169,5],[146,142,180,168,-13.3]],"mode":"auto","userEdited":true},"microMotion":{"amp":4.5,"angle":6.5,"box":[0.066,0.741,0.689,0.969],"enabled":true,"mode":"sway","period":3.2},"s":1.05,"userEdited":true},"summer_white_socks":{"ax":168,"ay":374,"blink":{"eyeFixed":[[101,150,124,171,5],[145,142,180,168,-13.3]],"mode":"auto","userEdited":true},"microMotion":{"amp":4.5,"angle":6.5,"box":[0.066,0.741,0.692,0.969],"enabled":true,"mode":"sway","period":3.2},"s":1.05,"userEdited":true},"vest_black":{"ax":166,"ay":377,"blink":{"eyeFixed":[[101,149,124,171,-1.7],[145,142,181,171,-13.3]],"mode":"auto","userEdited":true},"s":1.05,"userEdited":true},"vest_white":{"ax":165,"ay":378,"blink":{"eyeFixed":[[100,149,124,171,-5.2],[145,142,181,168,-13.3]],"mode":"auto","userEdited":true},"microMotion":{"amp":4.5,"angle":6.5,"box":[0.066,0.74,0.696,0.969],"enabled":true,"mode":"sway","period":3.2},"s":1.05,"userEdited":true},"std_black":{"userEdited":true,"microMotion":{"enabled":true,"mode":"sway","amp":4.5,"period":3.2,"angle":6.5,"box":[0.033,0.743,0.659,0.967]},"ax":157,"ay":376,"s":1.05}},
  bored: {"std_white":{"ax":155,"ay":377,"s":1.05,"userEdited":true},"summer_barefoot":{"ax":165,"ay":379,"microMotion":{"amp":4,"angle":7.3,"box":[0.048,0.745,0.649,0.956],"enabled":true,"mode":"sway","period":3.4},"s":1.05,"userEdited":true},"summer_black_inner":{"ax":169,"ay":376,"microMotion":{"amp":4,"angle":7.3,"box":[0.048,0.739,0.65,0.956],"enabled":true,"mode":"sway","period":3.4},"s":1.05,"userEdited":true},"summer_black_socks":{"ax":161,"ay":378,"microMotion":{"amp":4,"angle":7.3,"box":[0.063,0.741,0.65,0.957],"enabled":true,"mode":"sway","period":3.4},"s":1.05,"userEdited":true},"summer_white_inner":{"ax":165,"ay":379,"microMotion":{"amp":4,"angle":7.3,"box":[0.052,0.738,0.65,0.957],"enabled":true,"mode":"sway","period":3.4},"s":1.05,"userEdited":true},"summer_white_socks":{"ax":158,"ay":376,"microMotion":{"amp":4,"angle":7.3,"box":[0.05,0.743,0.649,0.956],"enabled":true,"mode":"sway","period":3.4},"s":1.05,"userEdited":true},"vest_black":{"ax":158,"ay":379,"microMotion":{"amp":4,"angle":7.3,"box":[0.044,0.753,0.648,0.956],"enabled":true,"mode":"sway","period":3.4},"s":1.05,"userEdited":true},"vest_white":{"ax":157,"ay":381,"microMotion":{"amp":4,"angle":7.3,"box":[0.052,0.746,0.649,0.957],"enabled":true,"mode":"sway","period":3.4},"s":1.05,"userEdited":true},"std_black":{"userEdited":true,"microMotion":{"enabled":true,"mode":"sway","amp":4,"period":3.4,"angle":7.3,"box":[0.062,0.746,0.649,0.957]},"ax":155,"ay":378,"s":1.05}},
  blank: {"std_white":{"ax":153,"ay":374,"s":1.06,"userEdited":true},"summer_barefoot":{"ax":163,"ay":374,"microMotion":{"amp":4,"angle":10,"box":[0.041,0.737,0.669,0.957],"enabled":true,"mode":"sway","period":3.4},"s":1.05,"userEdited":true},"summer_black_inner":{"ax":159,"ay":371,"microMotion":{"amp":4,"angle":10,"box":[0.049,0.731,0.67,0.957],"enabled":true,"mode":"sway","period":3.4},"s":1.06,"userEdited":true},"summer_black_socks":{"ax":157,"ay":373,"s":1.06,"userEdited":true},"summer_white_inner":{"ax":152,"ay":372,"microMotion":{"amp":4,"angle":10,"box":[0.037,0.731,0.67,0.956],"enabled":true,"mode":"sway","period":3.4},"s":1.06,"userEdited":true},"summer_white_socks":{"ax":157,"ay":372,"microMotion":{"amp":4,"angle":10,"box":[0.049,0.735,0.67,0.957],"enabled":true,"mode":"sway","period":3.4},"s":1.06,"userEdited":true},"vest_black":{"ax":155,"ay":375,"microMotion":{"amp":4,"angle":10,"box":[0.041,0.743,0.668,0.957],"enabled":true,"mode":"sway","period":3.4},"s":1.06,"userEdited":true},"vest_white":{"ax":150,"ay":378,"microMotion":{"amp":4,"angle":10,"box":[0.051,0.744,0.668,0.957],"enabled":true,"mode":"sway","period":3.4},"s":1.06,"userEdited":true},"std_black":{"userEdited":true,"ax":153,"ay":373,"s":1.06,"microMotion":{"enabled":true,"mode":"sway","amp":4,"period":3.4,"angle":10,"box":[0.047,0.742,0.669,0.957]}}},
  surprise: {"summer_barefoot":{"ax":162,"ay":377,"microMotion":{"amp":4.5,"angle":8.5,"box":[0.041,0.737,0.599,0.959],"enabled":true,"mode":"sway","period":2.8},"s":1.05,"userEdited":true},"summer_black_inner":{"microMotion":{"amp":4.5,"angle":8.5,"box":[0.029,0.733,0.599,0.958],"enabled":true,"mode":"sway","period":2.8},"userEdited":true},"summer_black_socks":{"ax":155,"ay":369,"blink":{"eyeFixed":[[134,113,164,146,-6.2],[188,114,224,147,12.1]],"mode":"auto","userEdited":true},"microMotion":{"amp":4.5,"angle":8.5,"box":[0.023,0.739,0.598,0.958],"enabled":true,"mode":"sway","period":2.8},"s":1.08,"userEdited":true},"summer_white_inner":{"ax":159,"ay":372,"blink":{"eyeFixed":[[134,116,164,146,-6.2],[190,116,224,147,12.1]],"mode":"auto","userEdited":true},"microMotion":{"amp":4.5,"angle":8.5,"box":[0.019,0.73,0.599,0.958],"enabled":true,"mode":"sway","period":2.8},"s":1.08,"userEdited":true},"summer_white_socks":{"ax":160,"ay":370,"blink":{"eyeFixed":[[134,113,163,146,-6.2],[188,116,224,147,12.1]],"mode":"auto","userEdited":true},"microMotion":{"amp":4.5,"angle":8.5,"box":[0.039,0.734,0.599,0.959],"enabled":true,"mode":"sway","period":2.8},"s":1.08,"userEdited":true},"vest_black":{"ax":165,"ay":374,"microMotion":{"amp":4.5,"angle":8.5,"box":[0.03,0.743,0.598,0.958],"enabled":true,"mode":"sway","period":2.8},"s":1.08,"userEdited":true},"vest_white":{"ax":173,"ay":375,"microMotion":{"amp":4.5,"angle":8.5,"box":[0.038,0.734,0.599,0.959],"enabled":true,"mode":"sway","period":2.8},"s":1.08,"userEdited":true},"std_black":{"userEdited":true,"microMotion":{"enabled":true,"mode":"sway","amp":4.5,"period":2.8,"angle":8.5,"box":[0.044,0.729,0.599,0.959]}}},
  stretch: {"std_white":{"ax":130,"ay":388,"s":1.25,"userEdited":true},"summer_barefoot":{"ax":137,"ay":389,"s":1.25,"userEdited":true},"summer_black_inner":{"ax":143,"ay":387,"microMotion":{"amp":4,"angle":8,"box":[0.05,0.777,0.552,0.965],"enabled":true,"mode":"sway","period":3.2},"s":1.25,"userEdited":true},"summer_black_socks":{"ax":140,"ay":388,"microMotion":{"amp":4,"angle":8,"box":[0.021,0.775,0.552,0.963],"enabled":true,"mode":"sway","period":3.2},"s":1.25,"userEdited":true},"summer_white_inner":{"ax":145,"ay":389,"microMotion":{"amp":4,"angle":8,"box":[0.03,0.767,0.553,0.964],"enabled":true,"mode":"sway","period":3.2},"s":1.25,"userEdited":true},"summer_white_socks":{"ax":143,"ay":387,"microMotion":{"amp":4,"angle":8,"box":[0.037,0.774,0.553,0.964],"enabled":true,"mode":"sway","period":3.2},"s":1.25,"userEdited":true},"vest_black":{"ax":130,"ay":391,"microMotion":{"amp":4,"angle":8,"box":[0.046,0.791,0.551,0.965],"enabled":true,"mode":"sway","period":3.2},"s":1.25,"userEdited":true},"vest_white":{"ax":137,"ay":390,"s":1.25,"userEdited":true},"std_black":{"userEdited":true,"microMotion":{"enabled":true,"mode":"sway","amp":4,"period":3.2,"angle":8,"box":[0.04,0.764,0.554,0.964]}}},
  yawn: {"summer_barefoot":{"ax":153,"ay":368,"s":1.07,"userEdited":true},"summer_black_inner":{"ax":154,"ay":367,"microMotion":{"amp":4,"angle":10.8,"box":[0.031,0.725,0.605,0.964],"enabled":true,"mode":"sway","period":3.4},"s":1.07,"userEdited":true},"summer_black_socks":{"ax":162,"ay":368,"microMotion":{"amp":4,"angle":10.8,"box":[0.029,0.735,0.603,0.964],"enabled":true,"mode":"sway","period":3.4},"s":1.07,"userEdited":true},"summer_white_inner":{"ax":155,"ay":367,"microMotion":{"amp":4,"angle":10.8,"box":[0.019,0.723,0.605,0.963],"enabled":true,"mode":"sway","period":3.4},"s":1.07,"userEdited":true},"summer_white_socks":{"ax":164,"ay":369,"microMotion":{"amp":4,"angle":10.8,"box":[0.03,0.743,0.602,0.964],"enabled":true,"mode":"sway","period":3.4},"s":1.07,"userEdited":true},"vest_black":{"ax":156,"ay":372,"s":1.07,"userEdited":true},"vest_white":{"ax":165,"ay":373,"microMotion":{"amp":4,"angle":10.8,"box":[0.047,0.739,0.603,0.965],"enabled":true,"mode":"sway","period":3.4},"s":1.07,"userEdited":true}},
  laugh: {"summer_barefoot":{"ax":178,"ay":382,"microMotion":{"amp":5,"angle":0,"box":[0.16,0.743,0.648,0.955],"enabled":true,"mode":"sway","period":2.6},"s":1.05,"userEdited":true},"summer_black_inner":{"microMotion":{"amp":5,"angle":0,"box":[0.16,0.758,0.693,0.955],"enabled":true,"mode":"sway","period":2.6},"userEdited":true},"summer_white_inner":{"ax":179,"ay":381,"microMotion":{"amp":5,"angle":0,"box":[0.16,0.758,0.648,0.955],"enabled":true,"mode":"sway","period":2.6},"s":1.05,"userEdited":true},"vest_white":{"microMotion":{"amp":5,"angle":0,"box":[0.16,0.755,0.67,0.955],"enabled":true,"mode":"sway","period":2.6},"userEdited":true}},
  laugh2: {"summer_barefoot":{"ax":180,"ay":382,"microMotion":{"amp":5,"angle":0,"box":[0.143,0.746,0.62,0.967],"enabled":true,"mode":"sway","period":2.6},"s":1.07,"userEdited":true},"summer_black_inner":{"microMotion":{"amp":5,"angle":0,"box":[0.118,0.751,0.637,0.99],"enabled":true,"mode":"sway","period":2.6},"userEdited":true},"summer_black_socks":{"microMotion":{"amp":5,"angle":0,"box":[0.16,0.757,0.609,0.99],"enabled":true,"mode":"sway","period":2.6},"userEdited":true},"summer_white_socks":{"microMotion":{"amp":5,"angle":0,"box":[0.131,0.77,0.627,0.99],"enabled":true,"mode":"sway","period":2.6},"userEdited":true},"vest_white":{"microMotion":{"amp":5,"angle":0,"box":[0.136,0.754,0.643,0.99],"enabled":true,"mode":"sway","period":2.6},"userEdited":true}},
  huglegs: {"summer_barefoot":{"ax":245,"ay":442,"blink":{"dur":[0.12,0.3],"eyeFixed":[[141,196,172,211,4.5],[203,191,242,209,-9.1]],"gap":[2,6],"mode":"auto","userEdited":true},"microMotion":{"amp":3,"angle":12.1,"box":[0.055,0.807,0.476,0.991],"enabled":true,"mode":"nod","period":3.6},"s":0.88,"userEdited":true},"summer_black_inner":{"ax":241,"ay":441,"blink":{"dur":[0.12,0.3],"eyeFixed":[[141,196,172,211,5],[203,189,244,206,-12.9]],"gap":[2,6],"mode":"auto","userEdited":true},"microMotion":{"amp":3,"angle":12.1,"box":[0.055,0.807,0.476,0.991],"enabled":true,"mode":"nod","period":3.6},"s":0.88,"userEdited":true},"summer_black_socks":{"ax":234,"ay":440,"blink":{"dur":[0.12,0.3],"eyeFixed":[[142,194,172,211,5],[204,189,243,207,-13.4]],"gap":[2,6],"mode":"auto","userEdited":true},"microMotion":{"amp":3,"angle":12.1,"box":[0.061,0.806,0.476,0.992],"enabled":true,"mode":"nod","period":3.6},"s":0.88,"userEdited":true},"summer_white_inner":{"ax":247,"ay":438,"blink":{"dur":[0.12,0.3],"eyeFixed":[[141,196,172,211,1.8],[203,191,242,206,-12.4]],"gap":[2,6],"mode":"auto","userEdited":true},"microMotion":{"amp":3,"angle":12.1,"box":[0.049,0.806,0.476,0.99],"enabled":true,"mode":"nod","period":3.6},"s":0.88,"userEdited":true},"summer_white_socks":{"ax":245,"ay":438,"blink":{"dur":[0.12,0.3],"eyeFixed":[[143,195,174,212,5],[204,188,243,206,-12.6]],"gap":[2,6],"mode":"auto","userEdited":true},"microMotion":{"amp":3,"angle":12.1,"box":[0.044,0.805,0.476,0.991],"enabled":true,"mode":"nod","period":3.6},"s":0.88,"userEdited":true},"vest_black":{"ax":244,"ay":438,"blink":{"dur":[0.12,0.3],"eyeFixed":[[141,194,172,211,5],[203,189,242,207,-13.8]],"gap":[2,6],"mode":"auto","userEdited":true},"microMotion":{"amp":3,"angle":12.1,"box":[0.026,0.8,0.476,0.989],"enabled":true,"mode":"nod","period":3.6},"s":0.88,"userEdited":true},"vest_white":{"ax":245,"ay":442,"blink":{"dur":[0.12,0.3],"eyeFixed":[[141,194,172,211,5],[203,189,242,209,-13.8]],"gap":[2,6],"mode":"auto","userEdited":true},"microMotion":{"amp":3,"angle":12.1,"box":[0.055,0.795,0.477,0.992],"enabled":true,"mode":"nod","period":3.6},"s":0.88,"userEdited":true}},
  sniff: {"summer_barefoot":{"blink":{"dur":[0.12,0.3],"eyeFixed":[[190,147,219,162,14],[238,155,256,171,23.6]],"gap":[2,6],"mode":"auto","userEdited":true},"microMotion":{"amp":3.5,"angle":-63.1,"box":[0.54,0.821,0.744,0.987],"enabled":true,"mode":"nod","period":3.4},"userEdited":true},"summer_black_socks":{"ax":247,"ay":394,"s":1.07,"userEdited":true},"summer_white_inner":{"blink":{"dur":[0.12,0.3],"eyeFixed":[[190,147,219,162,14],[238,155,256,172,23.6]],"gap":[2,6],"mode":"auto","userEdited":true},"userEdited":true},"summer_white_socks":{"ax":224,"ay":394,"blink":{"dur":[0.12,0.3],"eyeFixed":[[189,147,219,162,14],[237,155,256,171,13.8]],"gap":[2,6],"mode":"auto","userEdited":true},"s":1.07,"userEdited":true},"vest_white":{"ax":259,"ay":412,"blink":{"dur":[0.12,0.3],"eyeFixed":[[190,146,219,165,14],[238,155,256,173,23.6]],"gap":[2,6],"mode":"auto","userEdited":true},"s":1.07,"userEdited":true},"std_black":{"userEdited":true,"ax":225,"ay":393,"s":1.07}},
  sitgrieve: {"summer_barefoot":{"blink":{"dur":[0.12,0.3],"eyeFixed":[[220,162,251,177,14.2],[271,167,287,181,3.4]],"gap":[2,6],"mode":"auto","userEdited":true},"userEdited":true},"summer_black_socks":{"ax":213,"ay":403,"s":1.06,"userEdited":true},"summer_white_socks":{"blink":{"dur":[0.12,0.3],"eyeFixed":[[220,162,252,177,8],[271,167,287,181,3.4]],"gap":[2,6],"mode":"auto","userEdited":true},"userEdited":true},"vest_black":{"ax":214,"ay":401,"blink":{"dur":[0.12,0.3],"eyeFixed":[[220,162,252,179,8],[271,167,288,182,3.4]],"gap":[2,6],"mode":"auto","userEdited":true},"microMotion":{"amp":3.5,"angle":0,"box":[0.12,0.789,0.88,0.99],"enabled":true,"mode":"nod","period":3.6},"s":1.06,"userEdited":true}},
  scratch: {"summer_barefoot":{"blink":{"dur":[0.12,0.3],"eyeFixed":[[220,163,252,178,11.9],[270,169,289,181,-0.3]],"gap":[2,6],"mode":"auto","userEdited":true},"userEdited":true},"summer_black_inner":{"microMotion":{"amp":3.5,"angle":-0.8,"box":[0.12,0.782,0.88,0.99],"enabled":true,"mode":"nod","period":3.6},"userEdited":true},"summer_black_socks":{"ax":206,"ay":399,"s":1.06,"userEdited":true},"summer_white_socks":{"microMotion":{"amp":3.5,"angle":-0.8,"box":[0.12,0.783,0.88,0.99],"enabled":true,"mode":"nod","period":3.6},"userEdited":true},"vest_black":{"blink":{"dur":[0.12,0.3],"eyeFixed":[[220,163,252,178,11.9],[270,168,289,183,-0.3]],"gap":[2,6],"mode":"auto","userEdited":true},"microMotion":{"amp":3.5,"angle":-0.8,"box":[0.12,0.784,0.88,0.99],"enabled":true,"mode":"nod","period":3.6},"userEdited":true},"vest_white":{"microMotion":{"amp":3.5,"angle":-0.8,"box":[0.12,0.782,0.88,0.99],"enabled":true,"mode":"nod","period":3.6},"userEdited":true}},
  footup: {"std_white":{"ax":203,"ay":368,"s":1.16,"userEdited":true},"summer_barefoot":{"ax":205,"ay":369,"blink":{"dur":[0.12,0.3],"eyeFixed":[[138,113,168,129,4.7],[187,121,208,138,19.7]],"gap":[2,6],"mode":"auto","userEdited":true},"s":1.16,"userEdited":true},"summer_black_inner":{"ax":204,"ay":370,"s":1.16,"userEdited":true},"summer_black_socks":{"ax":205,"ay":370,"blink":{"dur":[0.12,0.3],"eyeFixed":[[138,113,168,130,-0.4],[187,121,208,139,19.7]],"gap":[2,6],"mode":"auto","userEdited":true},"s":1.16,"userEdited":true},"summer_white_inner":{"ax":201,"ay":366,"blink":{"dur":[0.12,0.3],"eyeFixed":[[137,114,167,129,4.3],[186,122,207,137,21.8]],"gap":[2,6],"mode":"auto","userEdited":true},"s":1.16,"userEdited":true},"summer_white_socks":{"ax":208,"ay":369,"s":1.16,"userEdited":true},"vest_black":{"ax":204,"ay":367,"s":1.16,"userEdited":true},"vest_white":{"ax":204,"ay":369,"s":1.16,"userEdited":true},"std_black":{"userEdited":true,"ax":206,"ay":368,"s":1.16}},
  liechin: {"summer_barefoot":{"ax":299,"ay":349,"microMotion":{"amp":6,"angle":-0.6,"box":[0.105,0.526,0.309,0.71],"enabled":true,"mode":"sway","period":3},"s":0.99,"userEdited":true},"summer_black_inner":{"ax":303,"ay":348,"microMotion":{"amp":6,"angle":-0.6,"box":[0.105,0.526,0.312,0.708],"enabled":true,"mode":"sway","period":3},"s":0.99,"userEdited":true},"summer_black_socks":{"ax":301,"ay":348,"microMotion":{"amp":6,"angle":-0.6,"box":[0.105,0.534,0.309,0.709],"enabled":true,"mode":"sway","period":3},"s":0.99,"userEdited":true},"summer_white_inner":{"ax":302,"ay":348,"microMotion":{"amp":6,"angle":-0.6,"box":[0.105,0.526,0.309,0.708],"enabled":true,"mode":"sway","period":3},"s":0.99,"userEdited":true},"summer_white_socks":{"ax":302,"ay":349,"microMotion":{"amp":6,"angle":-0.6,"box":[0.105,0.526,0.312,0.707],"enabled":true,"mode":"sway","period":3},"s":0.99,"userEdited":true},"vest_black":{"microMotion":{"amp":6,"angle":-0.6,"box":[0.105,0.526,0.309,0.709],"enabled":true,"mode":"sway","period":3},"userEdited":true},"vest_white":{"ax":303,"ay":350,"microMotion":{"amp":6,"angle":-0.6,"box":[0.105,0.526,0.309,0.704],"enabled":true,"mode":"sway","period":3},"s":0.99,"userEdited":true}},
  liehead: {"std_white":{"ax":301,"ay":345,"blink":{"dur":[0.12,0.3],"eyeFixed":[[503,174,532,203,25],[549,205,572,226,41]],"gap":[2,6],"mode":"auto","userEdited":true},"s":0.99,"userEdited":true},"summer_barefoot":{"blink":{"dur":[0.12,0.3],"eyeFixed":[[504,174,532,203,29.3],[551,203,573,227,39.1]],"gap":[2,6],"mode":"auto","userEdited":true},"microMotion":{"amp":4,"angle":0,"box":[0.097,0.577,0.278,0.728],"enabled":true,"mode":"sway","period":3},"userEdited":true},"summer_black_inner":{"ax":304,"ay":344,"microMotion":{"amp":4,"angle":0,"box":[0.109,0.577,0.296,0.728],"enabled":true,"mode":"sway","period":3},"s":0.99,"userEdited":true},"summer_black_socks":{"ax":306,"ay":343,"blink":{"dur":[0.12,0.3],"eyeFixed":[[504,174,533,203,25],[548,203,573,227,37.8]],"gap":[2,6],"mode":"auto","userEdited":true},"s":0.99,"userEdited":true},"summer_white_inner":{"ax":303,"ay":343,"blink":{"dur":[0.12,0.3],"eyeFixed":[[505,176,533,201,25],[550,204,573,227,25]],"gap":[2,6],"mode":"auto","userEdited":true},"microMotion":{"amp":4,"angle":0,"box":[0.109,0.577,0.29,0.728],"enabled":true,"mode":"sway","period":3},"s":0.99,"userEdited":true},"summer_white_socks":{"ax":303,"ay":345,"blink":{"dur":[0.12,0.3],"eyeFixed":[[505,175,534,201,31.5],[551,203,573,227,32.8]],"gap":[2,6],"mode":"auto","userEdited":true},"s":0.99,"userEdited":true},"vest_black":{"ax":301,"ay":345,"s":0.99,"userEdited":true},"vest_white":{"ax":299,"ay":346,"s":0.99,"userEdited":true},"std_black":{"userEdited":true,"ax":305,"ay":343,"s":0.99,"blink":{"mode":"auto","userEdited":true,"eyeFixed":[[502,174,534,203,25],[549,201,572,226,35.4]],"gap":[2,6],"dur":[0.12,0.3]}}},
  lieknee: {"std_white":{"blink":{"dur":[0.12,0.3],"eyeFixed":[[470,76,494,106,24],[518,99,550,129,24]],"gap":[2,6],"mode":"auto","userEdited":true},"userEdited":true},"summer_barefoot":{"blink":{"dur":[0.12,0.3],"eyeFixed":[[471,78,495,106,23],[519,100,552,129,23]],"gap":[2,6],"mode":"auto","userEdited":true},"microMotion":{"amp":6,"angle":0,"box":[0.016,0.639,0.209,0.985],"enabled":true,"mode":"sway","period":3},"userEdited":true},"summer_black_inner":{"microMotion":{"amp":6,"angle":0,"box":[0.007,0.573,0.227,1],"enabled":true,"mode":"sway","period":3},"userEdited":true},"summer_white_socks":{"ax":302,"ay":368,"s":0.98,"userEdited":true},"vest_white":{"blink":{"dur":[0.12,0.3],"eyeFixed":[[471,76,495,106,23],[519,98,552,129,23]],"gap":[2,6],"mode":"auto","userEdited":true},"userEdited":true}},
  typing: {"std_white":{"ax":164,"ay":374,"microMotion":{"amp":4.5,"angle":5.2,"box":[0.065,0.742,0.712,0.969],"enabled":true,"mode":"sway","period":2.4},"s":1.07,"userEdited":true},"summer_barefoot":{"ax":175,"ay":378,"microMotion":{"amp":4.5,"angle":5.2,"box":[0.106,0.739,0.705,0.97],"enabled":true,"mode":"sway","period":2.4},"s":1.07,"userEdited":true},"summer_black_inner":{"microMotion":{"amp":4.5,"angle":5.2,"box":[0.085,0.736,0.696,0.969],"enabled":true,"mode":"sway","period":2.4},"userEdited":true},"summer_black_socks":{"blink":{"eyeFixed":[[99,159,128,180,7.2],[153,154,187,177,-8.5]],"mode":"auto","userEdited":true},"microMotion":{"amp":4.5,"angle":5.2,"box":[0.042,0.74,0.728,0.969],"enabled":true,"mode":"sway","period":2.4},"userEdited":true},"summer_white_inner":{"ax":173,"ay":374,"blink":{"eyeFixed":[[99,159,128,177,7.2],[153,156,187,175,-8.5]],"mode":"auto","userEdited":true},"microMotion":{"amp":4.5,"angle":5.2,"box":[0.087,0.74,0.698,0.969],"enabled":true,"mode":"sway","period":2.4},"s":1.07,"userEdited":true},"summer_white_socks":{"ax":168,"ay":373,"blink":{"eyeFixed":[[99,159,127,178,7.2],[153,156,187,176,-8.5]],"mode":"auto","userEdited":true},"microMotion":{"amp":4.5,"angle":5.2,"box":[0.086,0.731,0.7,0.969],"enabled":true,"mode":"sway","period":2.4},"s":1.07,"userEdited":true},"vest_black":{"microMotion":{"amp":4.5,"angle":5.2,"box":[0.094,0.745,0.725,0.971],"enabled":true,"mode":"sway","period":2.4},"userEdited":true},"vest_white":{"blink":{"eyeFixed":[[98,161,130,182,7.2],[155,158,189,179,-8.5]],"mode":"auto","userEdited":true},"microMotion":{"amp":4.5,"angle":5.2,"box":[0.093,0.741,0.727,0.966],"enabled":true,"mode":"sway","period":2.4},"userEdited":true},"std_black":{"userEdited":true,"microMotion":{"enabled":true,"mode":"sway","amp":4.5,"period":2.4,"angle":5.2,"box":[0.095,0.746,0.67,0.969]},"ax":165,"ay":377,"s":1.07}},
  shy: {"std_white":{"microMotion":{"amp":4.5,"angle":0,"box":[0.2,0.773,0.921,0.99],"enabled":true,"mode":"sway","period":3},"userEdited":true},"summer_barefoot":{"blink":{"eyeFixed":[[191,129,224,151],[249,127,271,150]],"mode":"auto","userEdited":true},"microMotion":{"amp":4.5,"angle":-1.6,"box":[0.2,0.779,0.898,0.97],"enabled":true,"mode":"sway","period":3},"userEdited":true},"summer_black_inner":{"blink":{"eyeFixed":[[191,130,228,150],[253,128,275,149]],"mode":"auto","userEdited":true},"microMotion":{"amp":4.5,"angle":0,"box":[0.2,0.769,0.927,0.99],"enabled":true,"mode":"sway","period":3},"userEdited":true},"summer_black_socks":{"blink":{"eyeFixed":[[191,127,227,150],[249,125,273,149]],"mode":"auto","userEdited":true},"microMotion":{"amp":4.5,"angle":0,"box":[0.2,0.772,0.925,0.99],"enabled":true,"mode":"sway","period":3},"userEdited":true},"summer_white_inner":{"blink":{"eyeFixed":[[191,127,224,150],[250,124,271,149]],"mode":"auto","userEdited":true},"microMotion":{"amp":4.5,"angle":0,"box":[0.2,0.771,0.921,0.99],"enabled":true,"mode":"sway","period":3},"userEdited":true},"summer_white_socks":{"blink":{"eyeFixed":[[191,127,225,150],[250,125,271,149]],"mode":"auto","userEdited":true},"microMotion":{"amp":4.5,"angle":0,"box":[0.2,0.767,0.88,0.99],"enabled":true,"mode":"sway","period":3},"userEdited":true},"vest_black":{"microMotion":{"amp":4.5,"angle":0,"box":[0.2,0.776,0.912,0.99],"enabled":true,"mode":"sway","period":3},"userEdited":true},"vest_white":{"ax":209,"ay":388,"blink":{"eyeFixed":[[191,130,226,154],[249,128,271,153]],"mode":"auto","userEdited":true},"microMotion":{"amp":4.5,"angle":0,"box":[0.226,0.76,0.906,0.988],"enabled":true,"mode":"sway","period":3},"s":1.03,"userEdited":true},"std_black":{"userEdited":true,"microMotion":{"enabled":true,"mode":"sway","amp":4.5,"period":3,"angle":0,"box":[0.2,0.776,0.88,0.99]}}},
  struggle: {"std_white":{"ax":125,"ay":291,"grabPoint":{"x":166,"y":10},"s":1.26,"userEdited":true},"summer_barefoot":{"ax":190,"ay":335,"blink":{"mode":"off","userEdited":true},"microMotion":{"enabled":false},"s":1.2,"userEdited":true},"summer_black_inner":{"ax":203,"ay":336,"blink":{"mode":"off","userEdited":true},"microMotion":{"enabled":false},"s":1.2,"userEdited":true},"summer_black_socks":{"ax":197,"ay":328,"blink":{"mode":"off","userEdited":true},"s":1.2,"userEdited":true},"summer_white_inner":{"ax":193,"ay":324,"blink":{"mode":"off","userEdited":true},"grabPoint":{"x":116,"y":85},"microMotion":{"enabled":false},"s":1.2,"userEdited":true},"summer_white_socks":{"ax":195,"ay":324,"blink":{"mode":"off","userEdited":true},"s":1.2,"userEdited":true},"vest_black":{"ax":127,"ay":288,"grabPoint":{"x":165,"y":9},"s":1.26,"userEdited":true},"vest_white":{"ax":132,"ay":287,"grabPoint":{"x":168,"y":9},"s":1.26,"userEdited":true},"std_black":{"userEdited":true,"ax":128,"ay":290,"s":1.26}},
  fall: {"std_white":{"blink":{"mode":"off","userEdited":true},"userEdited":true},"summer_barefoot":{"ax":157,"ay":349,"blink":{"eyeFixed":[[72,114,98,133,-28.3],[114,104,135,124]],"mode":"auto","userEdited":true},"microMotion":{"amp":6,"angle":-0.4,"box":[0.203,0.685,0.688,1],"enabled":true,"mode":"sway","period":3},"s":1.26,"userEdited":true},"summer_black_inner":{"blink":{"mode":"off","userEdited":true},"userEdited":true},"summer_black_socks":{"blink":{"mode":"off","userEdited":true},"userEdited":true},"summer_white_inner":{"blink":{"eyeFixed":[[72,114,98,133,-22.2],[114,104,135,124,-3.9]],"mode":"auto","userEdited":true},"userEdited":true},"summer_white_socks":{"blink":{"mode":"off","userEdited":true},"userEdited":true},"vest_black":{"blink":{"mode":"off","userEdited":true},"userEdited":true},"vest_white":{"blink":{"mode":"off","userEdited":true},"userEdited":true},"std_black":{"userEdited":true,"blink":{"mode":"off","userEdited":true}}},
  tumble: {"std_white":{"blink":{"mode":"off","userEdited":true},"userEdited":true},"summer_barefoot":{"blink":{"mode":"off","userEdited":true},"userEdited":true},"summer_black_inner":{"blink":{"mode":"off","userEdited":true},"userEdited":true},"summer_black_socks":{"blink":{"mode":"off","userEdited":true},"userEdited":true},"summer_white_inner":{"blink":{"mode":"off","userEdited":true},"userEdited":true},"summer_white_socks":{"blink":{"mode":"off","userEdited":true},"userEdited":true},"vest_black":{"blink":{"mode":"off","userEdited":true},"userEdited":true},"vest_white":{"blink":{"mode":"off","userEdited":true},"userEdited":true}},
  sign: {"std_white":{"microMotion":{"amp":4.5,"angle":0,"box":[0.16,0.745,0.86,0.99],"enabled":true,"mode":"sway","period":3},"userEdited":true},"summer_barefoot":{"microMotion":{"amp":4.5,"angle":0,"box":[0.16,0.746,0.86,0.99],"enabled":true,"mode":"sway","period":3},"userEdited":true},"summer_black_inner":{"ax":200,"ay":381,"microMotion":{"amp":4.5,"angle":0,"box":[0.16,0.748,0.86,0.99],"enabled":true,"mode":"sway","period":3},"s":1.14,"userEdited":true},"summer_black_socks":{"microMotion":{"amp":4.5,"angle":0,"box":[0.16,0.745,0.86,0.99],"enabled":true,"mode":"sway","period":3},"userEdited":true},"summer_white_inner":{"microMotion":{"amp":4.5,"angle":0,"box":[0.16,0.744,0.86,0.99],"enabled":true,"mode":"sway","period":3},"userEdited":true},"summer_white_socks":{"microMotion":{"amp":4.5,"angle":0,"box":[0.16,0.744,0.86,0.99],"enabled":true,"mode":"sway","period":3},"userEdited":true},"vest_black":{"microMotion":{"amp":4.5,"angle":0,"box":[0.16,0.753,0.86,0.99],"enabled":true,"mode":"sway","period":3},"userEdited":true},"vest_white":{"microMotion":{"amp":4.5,"angle":0,"box":[0.16,0.75,0.86,0.99],"enabled":true,"mode":"sway","period":3},"userEdited":true},"std_black":{"userEdited":true,"ax":195,"ay":380,"s":1.14,"microMotion":{"enabled":true,"mode":"sway","amp":4.5,"period":3,"angle":0,"box":[0.16,0.741,0.86,0.99]}}},
  sock: {"std_black":{"frames":[null,{"ax":193,"ay":345,"s":1.15},{"ax":250,"ay":350,"s":1.12},{"ax":162,"ay":344,"s":1.26},{"ax":176,"ay":330,"s":1.12}],"userEdited":true,"ax":268,"ay":345,"s":1.12},"std_white":{"ax":265,"ay":348,"frames":[null,{"ax":191,"ay":346,"s":1.15},null,{"ax":161,"ay":342,"s":1.26},{"ax":175,"ay":327,"s":1.12}],"s":1.12,"userEdited":true},"summer_barefoot":{"ax":274,"ay":350,"blink":{"mode":"off","userEdited":true},"frames":[null,{"ax":194,"ay":347,"s":1.17},{"ax":246,"ay":351,"s":1.15},{"ax":160,"ay":345,"s":1.15},{"ax":192,"ay":336,"s":1.15}],"microMotion":{"enabled":false},"s":1.15,"userEdited":true},"summer_black_inner":{"ax":269,"ay":347,"blink":{"mode":"off","userEdited":true},"frames":[null,{"ax":197,"ay":346,"s":1.15},{"ax":254,"ay":352,"s":1.12},{"ax":163,"ay":345,"s":1.26},{"ax":194,"ay":331,"s":1.12}],"microMotion":{"enabled":false},"s":1.12,"userEdited":true},"summer_black_socks":{"ax":272,"ay":350,"blink":{"mode":"off","userEdited":true},"frames":[null,{"ax":193,"ay":346,"s":1.15},{"ax":250,"ay":349,"s":1.12},{"ax":161,"ay":348,"s":1.26},{"ax":185,"ay":333,"s":1.12}],"microMotion":{"enabled":false},"s":1.12,"userEdited":true},"summer_white_inner":{"ax":270,"ay":347,"blink":{"mode":"off","userEdited":true},"frames":[null,{"ax":194,"ay":346,"s":1.15},{"ax":245,"ay":351,"s":1.12},{"ax":162,"ay":347,"s":1.26},{"ax":188,"ay":334,"s":1.12}],"microMotion":{"enabled":false},"s":1.12,"userEdited":true},"summer_white_socks":{"ax":272,"ay":346,"blink":{"mode":"off","userEdited":true},"frames":[null,{"ax":192,"ay":344,"s":1.15},{"ax":251,"ay":349,"s":1.12},{"ax":161,"ay":342,"s":1.23},{"ax":185,"ay":331,"s":1.12}],"microMotion":{"enabled":false},"s":1.12,"userEdited":true},"vest_black":{"ax":272,"ay":348,"blink":{"mode":"off","userEdited":true},"frames":[null,{"ax":197,"ay":348,"s":1.15},{"ax":250,"ay":351,"s":1.12},{"ax":163,"ay":346,"s":1.26},{"ax":188,"ay":336,"s":1.12}],"microMotion":{"enabled":false},"s":1.12,"userEdited":true},"vest_white":{"ax":274,"ay":349,"blink":{"mode":"off","userEdited":true},"frames":[null,{"ax":198,"ay":348,"s":1.15},{"ax":249,"ay":350,"s":1.12},{"ax":162,"ay":347,"s":1.26},{"ax":192,"ay":335,"s":1.12}],"microMotion":{"enabled":false},"s":1.12,"userEdited":true}}
};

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
          mode: BLINK_CONFIG.music.mode,
          frameKeys: ['music', 'music2', 'music3', 'music2'],
          eyeFixedList: [EYE_FIXED.music, EYE_FIXED.music2, EYE_FIXED.music3, EYE_FIXED.music2]
        },
        effects: {
          legSwing: false,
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
          mode: BLINK_CONFIG.sock.mode,
          frameKeys: ['sock1', 'sock2', 'sock3', 'sock4', 'sock5'],
          eyeFixedList: [EYE_FIXED.sock1, EYE_FIXED.sock2, EYE_FIXED.sock3, EYE_FIXED.sock4, EYE_FIXED.sock5]
        },
        projectile: {
          file: 'sockfly.webp',
          launchFrame: 4,
          origin: [0.26, 0.28]
        },
        effects: {
          legSwing: false
        }
      });
      continue;
    }

    const prefix = FILE_MAP.get(id) || id;
    const lay = POSE_LAYOUT[id] || { ax: 180, ay: 380, s: 1.0 };
    const category = ONESHOT.includes(id)
      ? 'oneshot'
      : (NO_LOOP.includes(id) ? 'trigger' : 'idle');

    const blinkCfg = BLINK_CONFIG[id] || {};
    const blink = {
      mode: blinkCfg.mode || (EYE_FIXED[id] || EYE_COARSE[id] ? 'auto' : 'none'),
      ...(EYE_FIXED[id] ? { eyeFixed: EYE_FIXED[id] } : {}),
      ...(EYE_COARSE[id] ? { eyeCoarse: EYE_COARSE[id] } : {}),
      ...(blinkCfg.gap ? { gap: blinkCfg.gap.slice() } : {}),
      ...(blinkCfg.dur ? { dur: blinkCfg.dur.slice() } : {})
    };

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

  for (const act of actions) {
    const ov = BUILTIN_SKIN_OVERRIDES[act.id];
    if (ov) {
      act.skinOverrides = JSON.parse(JSON.stringify(ov));
      act.userEdited = true;
    }
  }

  return {
    schemaVersion: 1,
    id: 'dazhuang',
    name: '大壮',
    author: 'LOWERTOP',
    version: '2.3.0-5-Dev.11',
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
  const width = Math.min(4096, Math.max(64, Number(c.width) || 600));
  const height = Math.min(4096, Math.max(64, Number(c.height) || 600));
  const axN = numOrNull(c.anchorX);
  const ayN = numOrNull(c.anchorY);
  const headN = numOrNull(c.headTopY);
  const feetN = numOrNull(c.feetY);
  const anchorX = axN !== null ? axN : Math.round(width * 0.5);
  const anchorY = ayN !== null ? ayN : Math.round(height * 0.8);
  const headTopY = headN !== null ? headN : Math.round(height * 0.14);
  const feetY = feetN !== null ? feetN : Math.round(height * 0.9);

  const RESERVED_IDS = new Set(['__proto__', 'constructor', 'prototype']);
  const variantsRaw = (Array.isArray(src.variants) ? src.variants : [])
    .filter(v => v && typeof v === 'object').slice(0, 64);
  const variants = (variantsRaw.length ? variantsRaw : [{ id: 'default', name: '默认', dir: '' }])
    .map((v, i) => {
      let vid = String(v.id || (i === 0 ? 'default' : `v${i}`)).trim();
      if (!vid || RESERVED_IDS.has(vid)) vid = `v${i}`;
      return {
        id: vid,
        name: String(v.name || v.id || '默认'),
        dir: String(v.dir || ''),
        fixedSocks: !!v.fixedSocks
      };
    })
    .filter((v, i, arr) => arr.findIndex(x => x.id === v.id) === i);

  const actionsRaw = Array.isArray(src.actions) ? src.actions : [];
  const actions = [];
  const seen = new Set();
  for (const a of actionsRaw.slice(0, 256)) {
    if (!a || !a.id) continue;
    const aid = String(a.id).trim();
    if (!aid || seen.has(aid) || ['__proto__', 'constructor', 'prototype'].includes(aid)) continue;
    seen.add(aid);
    const framesRaw = Array.isArray(a.frames) && a.frames.length
      ? a.frames
      : (a.file ? [{ file: a.file, ax: a.ax, ay: a.ay, s: a.s }] : []);
    const frames = framesRaw.slice(0, 512)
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
    const frameDur = Number.isFinite(Number(a.frameDur)) && Number(a.frameDur) > 0
      ? Math.min(5, Math.max(0.02, Number(a.frameDur))) : 0.24;
    const dwell = Array.isArray(a.dwell) && a.dwell.length >= 2
      ? [Math.min(3600, Math.max(1, Number(a.dwell[0]) || 8)),
         Math.min(3600, Math.max(2, Number(a.dwell[1]) || 18))]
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
      // legacy 共享编辑显式归属首变体：之后编辑任一变体写入新覆盖，
      // 不再靠「无新覆盖」反推而失效串到全部变体
      legacyVariantId: (typeof a.legacyVariantId === 'string' && a.legacyVariantId)
        ? a.legacyVariantId
        : ((a.userEdited && !Object.values(skinOverrides || {}).some(o => o && o.userEdited)
            && variants[0]) ? variants[0].id : null),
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
