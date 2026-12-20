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

export function inferLegacyRefSize(filePath, rawW, rawH, frame = null, skinPose = null) {
  if ((frame && frame.noLegacyRef) || (skinPose && skinPose.noLegacyRef)) return null;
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
  if (rawW <= refW * 1.3 && rawH <= refH * 1.3) return null;
  for (const pose of [frame, skinPose]) {
    if (!pose) continue;
    if (Number.isFinite(pose.ax) && pose.ax > refW * 1.15) return null;
    if (Number.isFinite(pose.ay) && pose.ay > refH * 1.15) return null;
  }
  return [refW, refH];
}

// 先生手动微调的各变体设定（2026-12-20 修复素材包 character.json 全量覆盖，
// 与 src/assets/character.json 及 64 张 768 代理素材对应）：
// 锚点/比例/微动/眼睛/眨眼/抓点逐变体隔离，引擎与角色助手均以此为准，
// 未列出的变体沿用 config.js 按皮肤表与动作共享基础值。
const BUILTIN_SKIN_OVERRIDES = {
  glance: {"std_black":{"blink":{"eyeFixed":[[187,119,218,143],[239,118,254,142]],"mode":"auto","userEdited":true},"userEdited":true},"std_white":{"blink":{"eyeFixed":[[187,119,219,144],[239,118,253,142]],"mode":"auto","userEdited":true},"microMotion":{"amp":4.5,"angle":-1,"box":[0.208,0.766,0.88,0.974],"enabled":true,"mode":"sway","period":3.2},"userEdited":true},"summer_barefoot":{"blink":{"eyeFixed":[[175,120,207,144],[229,120,244,142]],"mode":"auto","userEdited":true},"microMotion":{"amp":4.5,"angle":-1,"box":[0.161,0.758,0.88,0.974],"enabled":true,"mode":"sway","period":3.2},"userEdited":true},"summer_black_inner":{"blink":{"eyeFixed":[[176,121,208,145],[231,121,245,144]],"mode":"auto","userEdited":true},"microMotion":{"amp":4.5,"angle":-1,"box":[0.172,0.757,0.88,0.974],"enabled":true,"mode":"sway","period":3.2},"userEdited":true},"summer_black_socks":{"blink":{"eyeFixed":[[178,121,211,147],[233,121,247,144]],"mode":"auto","userEdited":true},"microMotion":{"amp":4.5,"angle":-1,"box":[0.179,0.762,0.91,0.974],"enabled":true,"mode":"sway","period":3.2},"userEdited":true},"summer_white_inner":{"ax":176,"ay":386,"blink":{"eyeFixed":[[176,121,208,145],[231,121,245,144]],"mode":"auto","userEdited":true},"microMotion":{"amp":4.5,"angle":-1,"box":[0.185,0.758,0.896,0.974],"enabled":true,"mode":"sway","period":3.2},"s":1,"userEdited":true},"summer_white_socks":{"ax":180,"ay":385,"blink":{"eyeFixed":[[176,121,209,145],[230,120,245,144]],"mode":"auto","userEdited":true},"microMotion":{"amp":4.5,"angle":-1,"box":[0.157,0.761,0.88,0.974],"enabled":true,"mode":"sway","period":3.2},"s":1,"userEdited":true},"vest_black":{"blink":{"eyeFixed":[[183,120,215,145],[237,122,251,144]],"mode":"auto","userEdited":true},"userEdited":true},"vest_white":{"ax":184,"ay":391,"blink":{"eyeFixed":[[182,121,215,145],[237,122,252,143]],"mode":"auto","userEdited":true},"s":1,"userEdited":true}},
  doze: {"std_black":{"blink":{"eyeFixed":[[125,147,165,170,-7.1],[191,144,227,166,1]],"mode":"auto","userEdited":true},"userEdited":true},"std_white":{"blink":{"eyeFixed":[[125,147,165,169,-7.8],[191,144,227,166,2.7]],"mode":"auto","userEdited":true},"userEdited":true},"summer_barefoot":{"microMotion":{"amp":4,"angle":-1.2,"box":[0.105,0.76,0.908,0.99],"enabled":true,"mode":"sway","period":3.6},"userEdited":true},"summer_black_inner":{"blink":{"eyeFixed":[[305,193,366,233,-10.6],[411,186,471,230,5.2]],"mode":"auto","userEdited":true},"microMotion":{"enabled":true,"mode":"sway","amp":4,"period":3.6,"angle":-1.2,"box":[0.227,0.789,0.781,1],"regions":[{"enabled":true,"mode":"sway","amp":4,"period":3.6,"angle":-1.2,"box":[0.227,0.789,0.781,1]}]},"userEdited":true,"ax":380,"ay":597,"s":0.6159,"noLegacyRef":true,"proxySize":768},"summer_black_socks":{"blink":{"eyeFixed":[[119,142,158,163,-10.6],[184,140,219,158,5.2]],"mode":"auto"},"microMotion":{"amp":4,"angle":-1.2,"box":[0.119,0.764,0.909,0.99],"enabled":true,"mode":"sway","period":3.6},"userEdited":true},"summer_white_inner":{"ax":160,"ay":385,"blink":{"eyeFixed":[[119,142,158,163,-10.6],[184,140,219,158,5.2]],"mode":"auto"},"microMotion":{"amp":4,"angle":-1.2,"box":[0.135,0.755,0.909,0.99],"enabled":true,"mode":"sway","period":3.6},"s":1,"userEdited":true},"summer_white_socks":{"blink":{"eyeFixed":[[119,142,158,163,-10.6],[184,140,219,158,5.2]],"mode":"auto"}},"vest_black":{"blink":{"eyeFixed":[[115,149,156,171,-4.9],[185,146,222,168,-2.1]],"mode":"auto","userEdited":true},"userEdited":true},"vest_white":{"ax":162,"ay":392,"blink":{"eyeFixed":[[115,149,157,170,-10.6],[185,147,222,166,5.2]],"mode":"auto"},"s":1,"userEdited":true}},
  sad: {"std_black":{"microMotion":{"amp":3,"angle":-0.6,"box":[0.16,0.769,0.894,0.99],"enabled":true,"mode":"sway","period":4.2},"userEdited":true},"summer_barefoot":{"microMotion":{"amp":3,"angle":-0.6,"box":[0.141,0.769,0.894,0.99],"enabled":true,"mode":"sway","period":4.2},"userEdited":true},"summer_black_inner":{"microMotion":{"amp":3,"angle":-0.6,"box":[0.118,0.766,0.894,0.99],"enabled":true,"mode":"sway","period":4.2},"userEdited":true},"summer_black_socks":{"microMotion":{"amp":3,"angle":-0.6,"box":[0.116,0.771,0.894,0.99],"enabled":true,"mode":"sway","period":4.2},"userEdited":true},"summer_white_inner":{"microMotion":{"amp":3,"angle":-0.6,"box":[0.12,0.766,0.894,0.99],"enabled":true,"mode":"sway","period":4.2},"userEdited":true},"summer_white_socks":{"microMotion":{"amp":3,"angle":-0.6,"box":[0.12,0.775,0.894,0.99],"enabled":true,"mode":"sway","period":4.2},"userEdited":true},"vest_black":{"microMotion":{"amp":3,"angle":-0.6,"box":[0.089,0.779,0.894,0.99],"enabled":true,"mode":"sway","period":4.2},"userEdited":true},"vest_white":{"ax":163,"ay":395,"s":0.97,"userEdited":true}},
  phone: {"std_black":{"ax":169,"ay":372,"blink":{"eyeFixed":[[92,149,115,171,5],[136,142,172,168,-13.3]],"mode":"auto"},"s":1.05,"userEdited":true,"microMotion":{"enabled":true,"mode":"sway","amp":4.5,"period":3.2,"angle":6.5,"box":[0.031,0.732,0.66,0.967],"regions":[{"enabled":true,"mode":"sway","amp":4.5,"period":3.2,"angle":6.5,"box":[0.031,0.732,0.66,0.967]}]}},"std_white":{"ax":156,"ay":378,"blink":{"eyeFixed":[[92,149,115,171,5],[136,142,172,168,-13.3]],"mode":"auto"},"microMotion":{"amp":4.5,"angle":6.5,"box":[0.051,0.738,0.659,0.967],"enabled":true,"mode":"sway","period":3.2},"s":1.05,"userEdited":true},"summer_barefoot":{"ax":165,"ay":378,"blink":{"eyeFixed":[[100,150,123,172,5],[145,142,181,168,-13.3]],"mode":"auto","userEdited":true},"microMotion":{"amp":4.5,"angle":6.5,"box":[0.05,0.747,0.707,0.969],"enabled":true,"mode":"sway","period":3.2},"s":1.05,"userEdited":true},"summer_black_inner":{"ax":170,"ay":374,"blink":{"eyeFixed":[[101,149,123,171,-4.1],[146,142,180,165,-13.3]],"mode":"auto","userEdited":true},"s":1.05,"userEdited":true},"summer_black_socks":{"ax":376,"ay":567,"blink":{"eyeFixed":[[267,208,306,243,5],[342,197,397,235,-13.3]],"mode":"auto","userEdited":true},"s":0.6487,"userEdited":true,"noLegacyRef":true,"proxySize":768,"microMotion":{"enabled":true,"mode":"sway","amp":4.5,"period":3.2,"angle":6.5,"box":[0.184,0.775,0.614,1],"regions":[{"enabled":true,"mode":"sway","amp":4.5,"period":3.2,"angle":6.5,"box":[0.184,0.775,0.614,1]}]}},"summer_white_inner":{"ax":165,"ay":378,"blink":{"eyeFixed":[[100,150,123,172,5],[144,143,180,169,-13.3]],"mode":"auto","userEdited":true},"s":1.05,"userEdited":true},"summer_white_socks":{"ax":378,"ay":568,"blink":{"eyeFixed":[[270,210,307,243,5],[341,197,397,238,-13.3]],"mode":"auto","userEdited":true},"microMotion":{"enabled":true,"mode":"sway","amp":4.5,"period":3.2,"angle":6.5,"box":[0.188,0.76,0.639,1],"regions":[{"enabled":true,"mode":"sway","amp":4.5,"period":3.2,"angle":6.5,"box":[0.188,0.76,0.639,1]}]},"s":0.653,"userEdited":true,"noLegacyRef":true,"proxySize":768},"vest_black":{"ax":166,"ay":377,"blink":{"eyeFixed":[[101,149,124,171,-1.7],[145,142,181,171,-13.3]],"mode":"auto","userEdited":true},"s":1.05,"userEdited":true},"vest_white":{"ax":165,"ay":378,"blink":{"eyeFixed":[[100,149,124,171,-5.2],[145,142,181,168,-13.3]],"mode":"auto","userEdited":true},"microMotion":{"amp":4.5,"angle":6.5,"box":[0.066,0.74,0.696,0.969],"enabled":true,"mode":"sway","period":3.2},"s":1.05,"userEdited":true}},
  bored: {"std_black":{"ax":155,"ay":378,"microMotion":{"amp":4,"angle":7.3,"box":[0.062,0.746,0.649,0.957],"enabled":true,"mode":"sway","period":3.4},"s":1.05,"userEdited":true},"std_white":{"ax":155,"ay":377,"s":1.05,"userEdited":true},"summer_barefoot":{"ax":158,"ay":378,"microMotion":{"amp":4,"angle":7.3,"box":[0.042,0.738,0.686,0.958],"enabled":true,"mode":"sway","period":3.4},"s":1.05,"userEdited":true},"summer_black_inner":{"ax":169,"ay":376,"microMotion":{"amp":4,"angle":7.3,"box":[0.048,0.739,0.65,0.956],"enabled":true,"mode":"sway","period":3.4},"s":1.05,"userEdited":true},"summer_black_socks":{"ax":360,"ay":574,"microMotion":{"enabled":true,"mode":"sway","amp":4,"period":3.4,"angle":7.3,"box":[0.186,0.76,0.608,0.993],"regions":[{"enabled":true,"mode":"sway","amp":4,"period":3.4,"angle":7.3,"box":[0.186,0.76,0.608,0.993]}]},"s":0.6563,"userEdited":true,"noLegacyRef":true,"proxySize":768},"summer_white_inner":{"ax":159,"ay":378,"s":1.05,"userEdited":true},"summer_white_socks":{"ax":356,"ay":571,"microMotion":{"enabled":true,"mode":"sway","amp":4,"period":3.4,"angle":7.3,"box":[0.178,0.762,0.607,0.992],"regions":[{"enabled":true,"mode":"sway","amp":4,"period":3.4,"angle":7.3,"box":[0.178,0.762,0.607,0.992]}]},"s":0.6563,"userEdited":true,"noLegacyRef":true,"proxySize":768},"vest_black":{"ax":158,"ay":379,"microMotion":{"amp":4,"angle":7.3,"box":[0.044,0.753,0.648,0.956],"enabled":true,"mode":"sway","period":3.4},"s":1.05,"userEdited":true},"vest_white":{"ax":157,"ay":381,"microMotion":{"amp":4,"angle":7.3,"box":[0.052,0.746,0.649,0.957],"enabled":true,"mode":"sway","period":3.4},"s":1.05,"userEdited":true}},
  blank: {"std_black":{"ax":153,"ay":373,"blink":{"eyeFixed":[[160,106,191,128,20],[211,128,248,154,27.4]],"mode":"auto"},"microMotion":{"amp":4,"angle":10,"box":[0.047,0.742,0.669,0.957],"enabled":true,"mode":"sway","period":3.4},"s":1.06,"userEdited":true},"std_white":{"ax":153,"ay":374,"blink":{"eyeFixed":[[160,106,191,128,20],[211,128,248,154,27.4]],"mode":"auto"},"s":1.06,"userEdited":true},"summer_barefoot":{"ax":153,"ay":375,"microMotion":{"amp":4,"angle":10,"box":[0.02,0.727,0.67,0.955],"enabled":true,"mode":"sway","period":3.4},"s":1.06,"userEdited":true},"summer_black_inner":{"ax":159,"ay":371,"blink":{"eyeFixed":[[160,103,191,125,20],[211,126,249,151,27.4]],"mode":"auto"},"microMotion":{"amp":4,"angle":10,"box":[0.049,0.731,0.67,0.957],"enabled":true,"mode":"sway","period":3.4},"s":1.06,"userEdited":true},"summer_black_socks":{"ax":364,"ay":570,"blink":{"eyeFixed":[[369,138,422,173,20],[454,173,515,214,27.4]],"mode":"auto","userEdited":true},"s":0.6468,"userEdited":true,"noLegacyRef":true,"proxySize":768,"microMotion":{"enabled":true,"mode":"sway","amp":4,"period":3.4,"angle":10,"box":[0.195,0.812,0.616,1],"regions":[{"enabled":true,"mode":"sway","amp":4,"period":3.4,"angle":10,"box":[0.195,0.812,0.616,1]}]}},"summer_white_inner":{"ax":154,"ay":373,"blink":{"eyeFixed":[[160,103,192,125,20],[212,125,249,151,27.4]],"mode":"auto"},"s":1.06,"userEdited":true},"summer_white_socks":{"ax":365,"ay":568,"blink":{"eyeFixed":[[370,138,421,173,20],[453,173,512,214,27.4]],"mode":"auto","userEdited":true},"microMotion":{"enabled":true,"mode":"sway","amp":4,"period":3.4,"angle":10,"box":[0.181,0.758,0.619,0.997],"regions":[{"enabled":true,"mode":"sway","amp":4,"period":3.4,"angle":10,"box":[0.181,0.758,0.619,0.997]}]},"s":0.6608,"userEdited":true,"noLegacyRef":true,"proxySize":768},"vest_black":{"ax":155,"ay":375,"blink":{"eyeFixed":[[159,106,190,128,20],[209,130,247,155,27.4]],"mode":"auto"},"microMotion":{"amp":4,"angle":10,"box":[0.041,0.743,0.668,0.957],"enabled":true,"mode":"sway","period":3.4},"s":1.06,"userEdited":true},"vest_white":{"ax":150,"ay":378,"blink":{"eyeFixed":[[158,106,190,128,20],[209,130,247,155,27.4]],"mode":"auto"},"microMotion":{"amp":4,"angle":10,"box":[0.051,0.744,0.668,0.957],"enabled":true,"mode":"sway","period":3.4},"s":1.06,"userEdited":true}},
  surprise: {"std_black":{"microMotion":{"amp":4.5,"angle":8.5,"box":[0.044,0.729,0.599,0.959],"enabled":true,"mode":"sway","period":2.8},"userEdited":true},"summer_barefoot":{"ax":164,"ay":376,"microMotion":{"amp":4.5,"angle":8.5,"box":[0.004,0.735,0.605,0.957],"enabled":true,"mode":"sway","period":2.8},"s":1.08,"userEdited":true},"summer_black_inner":{"microMotion":{"amp":4.5,"angle":8.5,"box":[0.029,0.733,0.599,0.958],"enabled":true,"mode":"sway","period":2.8},"userEdited":true},"summer_black_socks":{"ax":324,"ay":563,"blink":{"eyeFixed":[[290,154,339,206,-6.2],[378,155,437,208,12.1]],"mode":"auto","userEdited":true},"microMotion":{"enabled":true,"mode":"sway","amp":4.5,"period":2.8,"angle":8.5,"box":[0.113,0.762,0.579,0.998],"regions":[{"enabled":true,"mode":"sway","amp":4.5,"period":2.8,"angle":8.5,"box":[0.113,0.762,0.579,0.998]}]},"s":0.6643,"userEdited":true,"noLegacyRef":true,"proxySize":768},"summer_white_inner":{"ax":163,"ay":372,"blink":{"eyeFixed":[[134,118,170,146,-6.2],[188,116,224,147,12.1]],"mode":"auto"},"s":1.08,"userEdited":true},"summer_white_socks":{"ax":333,"ay":565,"blink":{"eyeFixed":[[291,154,338,206,-6.2],[378,158,436,208,12.1]],"mode":"auto","userEdited":true},"microMotion":{"enabled":true,"mode":"sway","amp":4.5,"period":2.8,"angle":8.5,"box":[0.13,0.757,0.579,1],"regions":[{"enabled":true,"mode":"sway","amp":4.5,"period":2.8,"angle":8.5,"box":[0.13,0.757,0.579,1]}]},"s":0.6717,"userEdited":true,"noLegacyRef":true,"proxySize":768},"vest_black":{"ax":165,"ay":374,"microMotion":{"amp":4.5,"angle":8.5,"box":[0.03,0.743,0.598,0.958],"enabled":true,"mode":"sway","period":2.8},"s":1.08,"userEdited":true},"vest_white":{"ax":173,"ay":375,"microMotion":{"amp":4.5,"angle":8.5,"box":[0.038,0.734,0.599,0.959],"enabled":true,"mode":"sway","period":2.8},"s":1.08,"userEdited":true}},
  stretch: {"std_black":{"microMotion":{"amp":4,"angle":8,"box":[0.04,0.764,0.554,0.964],"enabled":true,"mode":"sway","period":3.2},"userEdited":true},"std_white":{"ax":130,"ay":388,"s":1.25,"userEdited":true},"summer_barefoot":{"ax":130,"ay":388,"microMotion":{"amp":4,"angle":8,"box":[0.014,0.769,0.553,0.963],"enabled":true,"mode":"sway","period":3.2},"s":1.25,"userEdited":true},"summer_black_inner":{"ax":143,"ay":387,"microMotion":{"amp":4,"angle":8,"box":[0.05,0.777,0.552,0.965],"enabled":true,"mode":"sway","period":3.2},"s":1.25,"userEdited":true},"summer_black_socks":{"ax":336,"ay":589,"microMotion":{"enabled":true,"mode":"sway","amp":4,"period":3.2,"angle":8,"box":[0.156,0.795,0.538,0.998],"regions":[{"enabled":true,"mode":"sway","amp":4,"period":3.2,"angle":8,"box":[0.156,0.795,0.538,0.998]}]},"s":0.7696,"userEdited":true,"noLegacyRef":true,"proxySize":768},"summer_white_inner":{"ax":130,"ay":390,"s":1.25,"userEdited":true},"summer_white_socks":{"ax":340,"ay":588,"microMotion":{"enabled":true,"mode":"sway","amp":4,"period":3.2,"angle":8,"box":[0.168,0.794,0.538,0.999],"regions":[{"enabled":true,"mode":"sway","amp":4,"period":3.2,"angle":8,"box":[0.168,0.794,0.538,0.999]}]},"s":0.7713,"userEdited":true,"noLegacyRef":true,"proxySize":768},"vest_black":{"ax":130,"ay":391,"microMotion":{"amp":4,"angle":8,"box":[0.046,0.791,0.551,0.965],"enabled":true,"mode":"sway","period":3.2},"s":1.25,"userEdited":true},"vest_white":{"ax":137,"ay":390,"s":1.25,"userEdited":true}},
  yawn: {"summer_barefoot":{"ax":153,"ay":368,"microMotion":{"amp":4,"angle":10.8,"box":[0.05,0.723,0.605,0.966],"enabled":true,"mode":"sway","period":3.4},"s":1.07,"userEdited":true},"summer_black_inner":{"ax":154,"ay":367,"microMotion":{"amp":4,"angle":10.8,"box":[0.031,0.725,0.605,0.964],"enabled":true,"mode":"sway","period":3.4},"s":1.07,"userEdited":true},"summer_black_socks":{"ax":162,"ay":368,"microMotion":{"amp":4,"angle":10.8,"box":[0.029,0.735,0.603,0.964],"enabled":true,"mode":"sway","period":3.4},"s":1.07,"userEdited":true},"summer_white_inner":{"ax":153,"ay":368,"s":1.07,"userEdited":true},"summer_white_socks":{"ax":164,"ay":369,"microMotion":{"amp":4,"angle":10.8,"box":[0.03,0.743,0.602,0.964],"enabled":true,"mode":"sway","period":3.4},"s":1.07,"userEdited":true},"vest_black":{"ax":156,"ay":372,"s":1.07,"userEdited":true},"vest_white":{"ax":165,"ay":373,"microMotion":{"amp":4,"angle":10.8,"box":[0.047,0.739,0.603,0.965],"enabled":true,"mode":"sway","period":3.4},"s":1.07,"userEdited":true}},
  laugh: {"summer_barefoot":{"ax":180,"ay":384,"s":1.05,"userEdited":true},"summer_black_inner":{"microMotion":{"amp":5,"angle":0,"box":[0.16,0.758,0.693,0.955],"enabled":true,"mode":"sway","period":2.6},"userEdited":true},"summer_white_inner":{"ax":180,"ay":381,"s":1.05,"userEdited":true},"vest_white":{"microMotion":{"amp":5,"angle":0,"box":[0.16,0.755,0.67,0.955],"enabled":true,"mode":"sway","period":2.6},"userEdited":true},"summer_black_socks":{"userEdited":true,"ax":391,"ay":606,"s":0.6347,"noLegacyRef":true,"proxySize":768,"microMotion":{"enabled":true,"mode":"sway","amp":5,"period":2.6,"angle":0,"box":[0.284,0.815,0.779,1],"regions":[{"enabled":true,"mode":"sway","amp":5,"period":2.6,"angle":0,"box":[0.284,0.815,0.779,1]}]}},"summer_white_socks":{"userEdited":true,"ax":391,"ay":606,"s":0.6353,"noLegacyRef":true,"proxySize":768,"microMotion":{"enabled":true,"mode":"sway","amp":5,"period":2.6,"angle":0,"box":[0.285,0.815,0.777,1],"regions":[{"enabled":true,"mode":"sway","amp":5,"period":2.6,"angle":0,"box":[0.285,0.815,0.777,1]}]}}},
  laugh2: {"summer_barefoot":{"ax":180,"ay":379,"microMotion":{"amp":5,"angle":0,"box":[0.137,0.75,0.622,0.99],"enabled":true,"mode":"sway","period":2.6},"s":1.07,"userEdited":true},"summer_black_inner":{"microMotion":{"amp":5,"angle":0,"box":[0.118,0.751,0.637,0.99],"enabled":true,"mode":"sway","period":2.6},"userEdited":true},"summer_black_socks":{"microMotion":{"enabled":true,"mode":"sway","amp":5,"period":2.6,"angle":0,"box":[0.294,0.78,0.734,1],"regions":[{"enabled":true,"mode":"sway","amp":5,"period":2.6,"angle":0,"box":[0.294,0.78,0.734,1]}]},"userEdited":true,"ax":385,"ay":589,"s":0.6688,"noLegacyRef":true,"proxySize":768},"summer_white_inner":{"ax":178,"ay":379,"s":1.07,"userEdited":true},"summer_white_socks":{"microMotion":{"enabled":true,"mode":"sway","amp":5,"period":2.6,"angle":0,"box":[0.263,0.794,0.754,1],"regions":[{"enabled":true,"mode":"sway","amp":5,"period":2.6,"angle":0,"box":[0.263,0.794,0.754,1]}]},"userEdited":true,"ax":385,"ay":589,"s":0.6629,"noLegacyRef":true,"proxySize":768},"vest_white":{"microMotion":{"amp":5,"angle":0,"box":[0.136,0.754,0.643,0.99],"enabled":true,"mode":"sway","period":2.6},"userEdited":true}},
  huglegs: {"std_black":{"blink":{"eyeFixed":[[268,261,320,286,5],[364,251,432,278,-12.1]],"mode":"auto","userEdited":true,"gap":[2,6],"dur":[0.12,0.3]},"userEdited":true,"ax":422,"ay":656,"s":0.57,"noLegacyRef":true,"proxySize":768,"microMotion":{"enabled":true,"mode":"nod","amp":3,"period":3.6,"angle":19.9,"box":[0.092,0.78,0.465,1.025],"regions":[{"enabled":true,"mode":"nod","amp":3,"period":3.6,"angle":19.9,"box":[0.092,0.78,0.465,1.025]}]}},"std_white":{"blink":{"eyeFixed":[[269,260,320,290,-3.5],[364,250,432,279,-16.6]],"mode":"auto","userEdited":true,"gap":[2,6],"dur":[0.12,0.3],"source":"default","preview":true},"userEdited":true,"ax":438,"ay":657,"s":0.56,"noLegacyRef":true,"proxySize":768,"microMotion":{"enabled":true,"mode":"nod","amp":6,"period":3.6,"angle":23.6,"box":[0.047,0.767,0.519,1.05],"regions":[{"enabled":true,"mode":"nod","amp":6,"period":3.6,"angle":23.6,"box":[0.047,0.767,0.519,1.05]}]}},"summer_barefoot":{"ax":242,"ay":441,"blink":{"dur":[0.12,0.3],"eyeFixed":[[141,194,173,211,5],[203,188,246,205,-12.6]],"gap":[2,6],"mode":"auto","userEdited":true},"microMotion":{"amp":3,"angle":12.1,"box":[0.011,0.804,0.476,0.987],"enabled":true,"mode":"nod","period":3.6},"s":0.88,"userEdited":true},"summer_black_inner":{"ax":434,"ay":651,"blink":{"dur":[0.12,0.3],"eyeFixed":[[271,261,322,286,5],[370,253,438,281,-15.7]],"gap":[2,6],"mode":"auto","userEdited":true,"source":"default","preview":true},"microMotion":{"enabled":true,"mode":"nod","amp":6,"period":3.6,"angle":12.1,"box":[0.04,0.821,0.514,1.054],"regions":[{"enabled":true,"mode":"nod","amp":6,"period":3.6,"angle":12.1,"box":[0.04,0.821,0.514,1.054]}]},"s":0.57,"userEdited":true,"noLegacyRef":true,"proxySize":768},"summer_black_socks":{"ax":242,"ay":440,"blink":{"dur":[0.12,0.3],"eyeFixed":[[142,195,175,211,5],[203,188,243,206,-15.4]],"gap":[2,6],"mode":"auto","userEdited":true},"microMotion":{"amp":3,"angle":12.1,"box":[0.048,0.809,0.475,0.99],"enabled":true,"mode":"nod","period":3.6},"s":0.88,"userEdited":true},"summer_white_inner":{"ax":430,"ay":654,"blink":{"dur":[0.12,0.3],"eyeFixed":[[275,262,326,286,5],[368,252,430,279,-12.3]],"gap":[2,6],"mode":"auto","userEdited":true},"microMotion":{"enabled":true,"mode":"nod","amp":3,"period":3.6,"angle":12.1,"box":[0.111,0.82,0.481,1],"regions":[{"enabled":true,"mode":"nod","amp":3,"period":3.6,"angle":12.1,"box":[0.111,0.82,0.481,1]}]},"s":0.56,"userEdited":true,"noLegacyRef":true,"proxySize":768},"summer_white_socks":{"ax":428,"ay":653,"blink":{"dur":[0.12,0.3],"eyeFixed":[[273,261,326,286,5],[372,251,437,278,-14.5]],"gap":[2,6],"mode":"auto","userEdited":true,"source":"default","preview":true},"microMotion":{"enabled":true,"mode":"nod","amp":6,"period":3.6,"angle":12.1,"box":[0.071,0.823,0.477,1.029],"regions":[{"enabled":true,"mode":"nod","amp":6,"period":3.6,"angle":12.1,"box":[0.071,0.823,0.477,1.029]}]},"s":0.55,"userEdited":true,"noLegacyRef":true,"proxySize":768},"vest_black":{"ax":240,"ay":440,"blink":{"dur":[0.12,0.3],"eyeFixed":[[140,196,173,211,5],[202,191,242,206,-11.2]],"gap":[2,6],"mode":"auto","userEdited":true},"microMotion":{"amp":3,"angle":12.1,"box":[0.046,0.806,0.476,0.99],"enabled":true,"mode":"nod","period":3.6},"s":0.88,"userEdited":true},"vest_white":{"ax":236,"ay":440,"blink":{"dur":[0.12,0.3],"eyeFixed":[[140,196,171,209,5],[203,188,241,205,-14.6]],"gap":[2,6],"mode":"auto","userEdited":true},"microMotion":{"amp":3,"angle":12.1,"box":[0.038,0.8,0.476,0.99],"enabled":true,"mode":"nod","period":3.6},"s":0.88,"userEdited":true}},
  sniff: {"std_black":{"ax":212,"ay":392,"s":1.07,"userEdited":true},"summer_barefoot":{"ax":204,"ay":393,"s":1.07,"userEdited":true},"summer_black_socks":{"ax":247,"ay":394,"s":1.07,"userEdited":true},"summer_white_inner":{"ax":226,"ay":395,"s":1.07,"userEdited":true},"summer_white_socks":{"ax":224,"ay":394,"blink":{"dur":[0.12,0.3],"eyeFixed":[[189,147,219,162,14],[237,155,256,171,13.8]],"gap":[2,6],"mode":"auto","userEdited":true},"s":1.07,"userEdited":true},"vest_white":{"ax":259,"ay":412,"blink":{"dur":[0.12,0.3],"eyeFixed":[[190,146,219,165,14],[238,155,256,173,23.6]],"gap":[2,6],"mode":"auto","userEdited":true},"s":1.07,"userEdited":true},"summer_black_inner":{"userEdited":true,"ax":369,"ay":555,"s":0.6688,"noLegacyRef":true,"proxySize":768,"blink":{"mode":"auto","userEdited":true,"eyeFixed":[[348,171,394,200,14],[422,184,452,213,23.6]],"gap":[2,6],"dur":[0.12,0.3]},"microMotion":{"enabled":true,"mode":"nod","amp":3.5,"period":3.4,"angle":-63.1,"box":[0.538,0.819,0.708,1],"regions":[{"enabled":true,"mode":"nod","amp":3.5,"period":3.4,"angle":-63.1,"box":[0.538,0.819,0.708,1]}]}}},
  sitgrieve: {"summer_barefoot":{"blink":{"dur":[0.12,0.3],"eyeFixed":[[220,162,251,177,14.2],[271,167,287,181,3.4]],"gap":[2,6],"mode":"auto","userEdited":true},"userEdited":true},"summer_black_socks":{"ax":213,"ay":403,"s":1.06,"userEdited":true},"summer_white_socks":{"blink":{"dur":[0.12,0.3],"eyeFixed":[[220,162,252,177,8],[271,167,287,181,3.4]],"gap":[2,6],"mode":"auto","userEdited":true},"userEdited":true},"vest_black":{"ax":214,"ay":401,"blink":{"dur":[0.12,0.3],"eyeFixed":[[220,162,252,179,8],[271,167,288,182,3.4]],"gap":[2,6],"mode":"auto","userEdited":true},"microMotion":{"amp":3.5,"angle":0,"box":[0.12,0.789,0.88,0.99],"enabled":true,"mode":"nod","period":3.6},"s":1.06,"userEdited":true},"summer_black_inner":{"userEdited":true,"ax":382,"ay":568,"s":0.6625,"noLegacyRef":true,"proxySize":768,"blink":{"mode":"auto","userEdited":true,"eyeFixed":[[395,195,446,222,8],[476,203,501,229,3.4]],"gap":[2,6],"dur":[0.12,0.3]},"microMotion":{"enabled":true,"mode":"nod","amp":3.5,"period":3.6,"angle":0,"box":[0.167,0.8,0.833,0.999],"regions":[{"enabled":true,"mode":"nod","amp":3.5,"period":3.6,"angle":0,"box":[0.167,0.8,0.833,0.999]}]}}},
  scratch: {"summer_barefoot":{"blink":{"dur":[0.12,0.3],"eyeFixed":[[220,163,252,178,11.9],[270,169,289,181,-0.3]],"gap":[2,6],"mode":"auto","userEdited":true},"userEdited":true},"summer_black_inner":{"microMotion":{"enabled":true,"mode":"nod","amp":3.5,"period":3.6,"angle":-0.8,"box":[0.169,0.772,0.833,0.999],"regions":[{"enabled":true,"mode":"nod","amp":3.5,"period":3.6,"angle":-0.8,"box":[0.169,0.772,0.833,0.999]}]},"userEdited":true,"ax":380,"ay":570,"s":0.6625,"noLegacyRef":true,"proxySize":768,"blink":{"mode":"auto","userEdited":true,"eyeFixed":[[396,197,446,221,11.9],[478,206,504,229,-0.3]],"gap":[2,6],"dur":[0.12,0.3]}},"summer_black_socks":{"ax":206,"ay":399,"s":1.06,"userEdited":true},"summer_white_socks":{"microMotion":{"amp":3.5,"angle":-0.8,"box":[0.12,0.783,0.88,0.99],"enabled":true,"mode":"nod","period":3.6},"userEdited":true},"vest_black":{"blink":{"dur":[0.12,0.3],"eyeFixed":[[220,163,252,178,11.9],[270,168,289,183,-0.3]],"gap":[2,6],"mode":"auto","userEdited":true},"microMotion":{"amp":3.5,"angle":-0.8,"box":[0.12,0.784,0.88,0.99],"enabled":true,"mode":"nod","period":3.6},"userEdited":true},"vest_white":{"microMotion":{"amp":3.5,"angle":-0.8,"box":[0.12,0.782,0.88,0.99],"enabled":true,"mode":"nod","period":3.6},"userEdited":true}},
  footup: {"std_black":{"ax":208,"ay":368,"s":1.16,"userEdited":true,"rot":9},"std_white":{"ax":203,"ay":368,"s":1.16,"userEdited":true},"summer_barefoot":{"ax":171,"ay":370,"s":1.16,"userEdited":true},"summer_black_inner":{"ax":204,"ay":370,"s":1.16,"userEdited":true},"summer_black_socks":{"ax":205,"ay":370,"blink":{"dur":[0.12,0.3],"eyeFixed":[[138,113,168,130,-0.4],[187,121,208,139,19.7]],"gap":[2,6],"mode":"auto","userEdited":true},"s":1.16,"userEdited":true},"summer_white_inner":{"ax":201,"ay":366,"blink":{"dur":[0.12,0.3],"eyeFixed":[[137,114,167,129,4.3],[186,122,207,137,21.8]],"gap":[2,6],"mode":"auto","userEdited":true},"s":1.16,"userEdited":true},"summer_white_socks":{"ax":208,"ay":369,"s":1.16,"userEdited":true},"vest_black":{"ax":204,"ay":367,"s":1.16,"userEdited":true},"vest_white":{"ax":204,"ay":369,"s":1.16,"userEdited":true}},
  liechin: {"std_black":{"blink":{"eyeFixed":[[494,117,526,144,28],[546,144,571,168,23]],"mode":"auto"},"userEdited":true,"microMotion":{"enabled":true,"mode":"sway","amp":6,"period":3,"angle":-0.6,"box":[0.105,0.526,0.309,0.692],"regions":[{"enabled":true,"mode":"sway","amp":6,"period":3,"angle":-0.6,"box":[0.105,0.526,0.309,0.692]}]}},"std_white":{"blink":{"eyeFixed":[[494,118,526,145,27],[546,144,572,168,22]],"mode":"auto"}},"summer_barefoot":{"ax":303,"ay":349,"blink":{"dur":[0.12,0.3],"eyeFixed":[[495,124,527,151,28],[547,151,572,175,23]],"gap":[2,6],"mode":"auto","userEdited":true},"microMotion":{"amp":6,"angle":-0.6,"box":[0.105,0.526,0.309,0.712],"enabled":true,"mode":"sway","period":3},"s":0.99,"userEdited":true},"summer_black_inner":{"ax":363,"ay":536,"microMotion":{"enabled":true,"mode":"sway","amp":6,"period":3,"angle":-0.6,"box":[0.087,0.496,0.304,0.603],"regions":[{"enabled":true,"mode":"sway","amp":6,"period":3,"angle":-0.6,"box":[0.087,0.496,0.304,0.603]}]},"s":0.7899,"userEdited":true,"noLegacyRef":true,"proxySize":768,"blink":{"mode":"auto","userEdited":true,"eyeFixed":[[602,283,643,313,28],[669,313,700,340,23]],"gap":[2,6],"dur":[0.12,0.3]}},"summer_black_socks":{"ax":301,"ay":348,"microMotion":{"amp":6,"angle":-0.6,"box":[0.105,0.534,0.309,0.709],"enabled":true,"mode":"sway","period":3},"s":0.99,"userEdited":true},"summer_white_inner":{"microMotion":{"enabled":true,"mode":"sway","amp":6,"period":3,"angle":-0.6,"box":[0.087,0.495,0.301,0.606],"regions":[{"enabled":true,"mode":"sway","amp":6,"period":3,"angle":-0.6,"box":[0.087,0.495,0.301,0.606]}]},"userEdited":true,"ax":358,"ay":533,"s":0.7899,"noLegacyRef":true,"proxySize":768,"blink":{"mode":"auto","userEdited":true,"eyeFixed":[[601,280,643,312,28],[668,310,699,342,23]],"gap":[2,6],"dur":[0.12,0.3]}},"summer_white_socks":{"ax":361,"ay":537,"microMotion":{"enabled":true,"mode":"sway","amp":6,"period":3,"angle":-0.6,"box":[0.087,0.496,0.304,0.603],"regions":[{"enabled":true,"mode":"sway","amp":6,"period":3,"angle":-0.6,"box":[0.087,0.496,0.304,0.603]}]},"s":0.7899,"userEdited":true,"noLegacyRef":true,"proxySize":768,"blink":{"mode":"auto","userEdited":true,"eyeFixed":[[602,283,643,313,28],[669,313,700,340,23]],"gap":[2,6],"dur":[0.12,0.3]}},"vest_black":{"microMotion":{"amp":6,"angle":-0.6,"box":[0.105,0.526,0.309,0.709],"enabled":true,"mode":"sway","period":3},"userEdited":true},"vest_white":{"ax":303,"ay":350,"microMotion":{"amp":6,"angle":-0.6,"box":[0.105,0.526,0.309,0.704],"enabled":true,"mode":"sway","period":3},"s":0.99,"userEdited":true}},
  liehead: {"std_black":{"ax":302,"ay":343,"blink":{"dur":[0.12,0.3],"eyeFixed":[[502,174,534,203,25],[549,203,573,224,25]],"gap":[2,6],"mode":"auto","userEdited":true},"s":0.99,"userEdited":true},"std_white":{"ax":304,"ay":345,"blink":{"dur":[0.12,0.3],"eyeFixed":[[502,174,534,203,25],[549,201,573,224,25]],"gap":[2,6],"mode":"auto","userEdited":true},"s":0.99,"userEdited":true},"summer_barefoot":{"ax":303,"ay":345,"blink":{"dur":[0.12,0.3],"eyeFixed":[[502,174,534,203,25],[549,202,574,225,25]],"gap":[2,6],"mode":"auto","userEdited":true},"s":0.99,"userEdited":true},"summer_black_inner":{"ax":363,"ay":500,"blink":{"dur":[0.12,0.3],"eyeFixed":[[612,303,652,337,25],[671,337,701,361,25]],"gap":[2,6],"mode":"auto","userEdited":true},"s":0.7899,"userEdited":true,"noLegacyRef":true,"proxySize":768,"microMotion":{"enabled":true,"mode":"sway","amp":4,"period":3,"angle":0,"box":[0.092,0.48,0.268,0.571],"regions":[{"enabled":true,"mode":"sway","amp":4,"period":3,"angle":0,"box":[0.092,0.48,0.268,0.571]}]}},"summer_black_socks":{"ax":305,"ay":343,"blink":{"dur":[0.12,0.3],"eyeFixed":[[505,174,531,203,25],[549,205,572,227,25]],"gap":[2,6],"mode":"auto","userEdited":true},"s":0.99,"userEdited":true},"summer_white_inner":{"ax":364,"ay":506,"blink":{"dur":[0.12,0.3],"eyeFixed":[[612,298,652,333,25],[671,331,702,363,25]],"gap":[2,6],"mode":"auto","userEdited":true},"s":0.7899,"userEdited":true,"noLegacyRef":true,"proxySize":768,"microMotion":{"enabled":true,"mode":"sway","amp":4,"period":3,"angle":0,"box":[0.092,0.479,0.268,0.575],"regions":[{"enabled":true,"mode":"sway","amp":4,"period":3,"angle":0,"box":[0.092,0.479,0.268,0.575]}]}},"summer_white_socks":{"ax":364,"ay":508,"blink":{"dur":[0.12,0.3],"eyeFixed":[[615,298,652,334,25],[671,333,701,361,25]],"gap":[2,6],"mode":"auto","userEdited":true},"s":0.7899,"userEdited":true,"noLegacyRef":true,"proxySize":768,"microMotion":{"enabled":true,"mode":"sway","amp":4,"period":3,"angle":0,"box":[0.092,0.478,0.268,0.576],"regions":[{"enabled":true,"mode":"sway","amp":4,"period":3,"angle":0,"box":[0.092,0.478,0.268,0.576]}]}},"vest_black":{"ax":302,"ay":346,"blink":{"dur":[0.12,0.3],"eyeFixed":[[502,174,534,203,25],[549,203,573,224,25]],"gap":[2,6],"mode":"auto","userEdited":true},"s":0.99,"userEdited":true},"vest_white":{"ax":306,"ay":344,"blink":{"dur":[0.12,0.3],"eyeFixed":[[502,172,534,203,26],[549,203,573,224,26]],"gap":[2,6],"mode":"auto","userEdited":true},"s":0.99,"userEdited":true}},
  lieknee: {"std_black":{"blink":{"eyeFixed":[[469,78,493,105,23],[517,100,550,128,23]],"mode":"auto"},"microMotion":{"amp":6,"angle":20,"box":[0.63,0.476,0.707,0.758],"enabled":true,"mode":"sway","period":3},"userEdited":true},"std_white":{"blink":{"dur":[0.12,0.3],"eyeFixed":[[470,76,494,106,24],[518,99,550,129,24]],"gap":[2,6],"mode":"auto","userEdited":true},"userEdited":true},"summer_barefoot":{"ax":302,"ay":378,"microMotion":{"enabled":false},"s":0.98,"userEdited":true},"summer_black_inner":{"microMotion":{"amp":6,"angle":0,"box":[0.007,0.573,0.227,1],"enabled":true,"mode":"sway","period":3},"userEdited":true},"summer_white_socks":{"blink":{"dur":[0.12,0.3],"eyeFixed":[[471,74,495,102,23],[520,97,553,125,23]],"gap":[2,6],"mode":"auto","userEdited":true},"microMotion":{"enabled":false},"userEdited":true},"vest_white":{"blink":{"dur":[0.12,0.3],"eyeFixed":[[471,76,495,106,23],[519,98,552,129,23]],"gap":[2,6],"mode":"auto","userEdited":true},"userEdited":true},"summer_white_inner":{"userEdited":true,"ax":361,"ay":598,"s":0.7819,"noLegacyRef":true,"proxySize":768,"blink":{"mode":"auto","userEdited":true,"eyeFixed":[[575,240,605,274,23],[635,267,676,302,23]]},"microMotion":{"enabled":true,"mode":"sway","amp":6,"period":3,"angle":0,"box":[0,0.528,0.216,0.821],"regions":[{"enabled":true,"mode":"sway","amp":6,"period":3,"angle":0,"box":[0,0.528,0.216,0.821]}]}}},
  typing: {"std_black":{"ax":373,"ay":573,"microMotion":{"enabled":true,"mode":"sway","amp":4.5,"period":2.4,"angle":5.2,"box":[0.21,0.765,0.622,1],"regions":[{"enabled":true,"mode":"sway","amp":4.5,"period":2.4,"angle":5.2,"box":[0.21,0.765,0.622,1]}]},"s":0.6682,"userEdited":true,"noLegacyRef":true,"proxySize":768,"blink":{"mode":"auto","userEdited":true,"eyeFixed":[[263,227,309,257,-0.1],[347,221,406,254,-8.5]]}},"std_white":{"ax":164,"ay":374,"microMotion":{"amp":4.5,"angle":5.2,"box":[0.065,0.742,0.712,0.969],"enabled":true,"mode":"sway","period":2.4},"s":1.07,"userEdited":true},"summer_barefoot":{"blink":{"eyeFixed":[[99,159,128,180,7.2],[153,156,187,177,-8.5]],"mode":"auto"},"microMotion":{"amp":4.5,"angle":5.2,"box":[0.083,0.741,0.716,0.969],"enabled":true,"mode":"sway","period":2.4},"userEdited":true},"summer_black_inner":{"blink":{"eyeFixed":[[268,227,315,261,7.2],[355,222,409,256,-8.5]],"mode":"auto","userEdited":true},"microMotion":{"enabled":true,"mode":"sway","amp":4.5,"period":2.4,"angle":5.2,"box":[0.204,0.759,0.642,1],"regions":[{"enabled":true,"mode":"sway","amp":4.5,"period":2.4,"angle":5.2,"box":[0.204,0.759,0.642,1]}]},"userEdited":true,"ax":395,"ay":562,"s":0.6679,"noLegacyRef":true,"proxySize":768},"summer_black_socks":{"blink":{"eyeFixed":[[99,159,128,180,7.2],[153,154,187,177,-8.5]],"mode":"auto","userEdited":true},"microMotion":{"amp":4.5,"angle":5.2,"box":[0.042,0.74,0.728,0.969],"enabled":true,"mode":"sway","period":2.4},"userEdited":true},"summer_white_inner":{"ax":166,"ay":375,"blink":{"eyeFixed":[[99,159,128,180,7.2],[153,156,187,177,-8.5]],"mode":"auto"},"s":1.07,"userEdited":true},"summer_white_socks":{"ax":168,"ay":373,"blink":{"eyeFixed":[[99,159,127,178,7.2],[153,156,187,176,-8.5]],"mode":"auto","userEdited":true},"microMotion":{"amp":4.5,"angle":5.2,"box":[0.086,0.731,0.7,0.969],"enabled":true,"mode":"sway","period":2.4},"s":1.07,"userEdited":true},"vest_black":{"blink":{"eyeFixed":[[270,227,317,261,7.2],[357,222,411,256,-8.5]],"mode":"auto","userEdited":true},"microMotion":{"enabled":true,"mode":"sway","amp":4.5,"period":2.4,"angle":5.2,"box":[0.209,0.764,0.661,1],"regions":[{"enabled":true,"mode":"sway","amp":4.5,"period":2.4,"angle":5.2,"box":[0.209,0.764,0.661,1]}]},"userEdited":true,"ax":394,"ay":568,"s":0.6682,"noLegacyRef":true,"proxySize":768},"vest_white":{"blink":{"eyeFixed":[[98,161,130,182,7.2],[155,158,189,179,-8.5]],"mode":"auto","userEdited":true},"microMotion":{"amp":4.5,"angle":5.2,"box":[0.093,0.741,0.727,0.966],"enabled":true,"mode":"sway","period":2.4},"userEdited":true}},
  shy: {"std_black":{"microMotion":{"enabled":true,"mode":"sway","amp":4.5,"period":3,"angle":0,"box":[0.257,0.798,0.808,1],"regions":[{"enabled":true,"mode":"sway","amp":4.5,"period":3,"angle":0,"box":[0.257,0.798,0.808,1]}]},"userEdited":true,"ax":412,"ay":597,"s":0.62,"noLegacyRef":true,"proxySize":768,"blink":{"mode":"auto","userEdited":true,"eyeFixed":[[392,179,450,214],[488,175,528,212]]}},"std_white":{"microMotion":{"amp":4.5,"angle":0,"box":[0.2,0.773,0.921,0.99],"enabled":true,"mode":"sway","period":3},"userEdited":true},"summer_barefoot":{"blink":{"eyeFixed":[[191,127,224,150],[249,124,271,149]],"mode":"auto"},"microMotion":{"amp":4.5,"angle":0,"box":[0.2,0.78,0.88,0.99],"enabled":true,"mode":"sway","period":3},"userEdited":true},"summer_black_inner":{"blink":{"eyeFixed":[[191,130,228,150],[253,128,275,149]],"mode":"auto","userEdited":true},"microMotion":{"amp":4.5,"angle":0,"box":[0.2,0.769,0.927,0.99],"enabled":true,"mode":"sway","period":3},"userEdited":true},"summer_black_socks":{"blink":{"eyeFixed":[[191,127,227,150],[249,125,273,149]],"mode":"auto","userEdited":true},"microMotion":{"amp":4.5,"angle":0,"box":[0.2,0.772,0.925,0.99],"enabled":true,"mode":"sway","period":3},"userEdited":true},"summer_white_inner":{"blink":{"eyeFixed":[[191,127,224,150],[250,124,271,149]],"mode":"auto","userEdited":true},"microMotion":{"amp":4.5,"angle":0,"box":[0.2,0.771,0.921,0.99],"enabled":true,"mode":"sway","period":3},"userEdited":true},"summer_white_socks":{"ax":209,"ay":388,"blink":{"eyeFixed":[[191,127,224,150],[249,124,271,149]],"mode":"auto"},"s":1,"userEdited":true},"vest_black":{"microMotion":{"amp":4.5,"angle":0,"box":[0.2,0.776,0.912,0.99],"enabled":true,"mode":"sway","period":3},"userEdited":true},"vest_white":{"ax":209,"ay":388,"blink":{"eyeFixed":[[191,130,226,154],[249,128,271,153]],"mode":"auto","userEdited":true},"microMotion":{"amp":4.5,"angle":0,"box":[0.226,0.76,0.906,0.988],"enabled":true,"mode":"sway","period":3},"s":1.03,"userEdited":true}},
  sign: {"std_black":{"ax":195,"ay":380,"microMotion":{"amp":4.5,"angle":0,"box":[0.16,0.741,0.86,0.99],"enabled":true,"mode":"sway","period":3},"s":1.14,"userEdited":true},"std_white":{"microMotion":{"amp":4.5,"angle":0,"box":[0.16,0.745,0.86,0.99],"enabled":true,"mode":"sway","period":3},"userEdited":true},"summer_barefoot":{"microMotion":{"amp":4.5,"angle":0,"box":[0.16,0.746,0.86,0.99],"enabled":true,"mode":"sway","period":3},"userEdited":true},"summer_black_inner":{"ax":200,"ay":381,"microMotion":{"amp":4.5,"angle":0,"box":[0.16,0.748,0.86,0.99],"enabled":true,"mode":"sway","period":3},"s":1.14,"userEdited":true},"summer_black_socks":{"microMotion":{"enabled":true,"mode":"sway","amp":4.5,"period":3,"angle":0,"box":[0.25,0.749,0.776,0.995],"regions":[{"enabled":true,"mode":"sway","amp":4.5,"period":3,"angle":0,"box":[0.25,0.749,0.776,0.995]}]},"userEdited":true,"ax":385,"ay":563,"s":0.7762,"noLegacyRef":true,"proxySize":768},"summer_white_inner":{"microMotion":{"amp":4.5,"angle":0,"box":[0.16,0.744,0.86,0.99],"enabled":true,"mode":"sway","period":3},"userEdited":true},"summer_white_socks":{"microMotion":{"enabled":true,"mode":"sway","amp":4.5,"period":3,"angle":0,"box":[0.25,0.748,0.776,0.995],"regions":[{"enabled":true,"mode":"sway","amp":4.5,"period":3,"angle":0,"box":[0.25,0.748,0.776,0.995]}]},"userEdited":true,"ax":385,"ay":563,"s":0.7762,"noLegacyRef":true,"proxySize":768},"vest_black":{"microMotion":{"amp":4.5,"angle":0,"box":[0.16,0.753,0.86,0.99],"enabled":true,"mode":"sway","period":3},"userEdited":true},"vest_white":{"microMotion":{"amp":4.5,"angle":0,"box":[0.16,0.75,0.86,0.99],"enabled":true,"mode":"sway","period":3},"userEdited":true}},
  sock: {"std_black":{"ax":268,"ay":345,"frames":[null,{"ax":193,"ay":345,"s":1.15},{"ax":389,"ay":583,"s":0.6345,"noLegacyRef":true,"proxySize":768},{"ax":327,"ay":522,"s":0.7473,"noLegacyRef":true,"proxySize":768},{"ax":422,"ay":483,"s":0.764,"noLegacyRef":true,"proxySize":768}],"s":1.12,"userEdited":true},"std_white":{"ax":265,"ay":348,"frames":[null,{"ax":191,"ay":346,"s":1.15},null,{"ax":161,"ay":342,"s":1.26},{"ax":175,"ay":327,"s":1.12}],"s":1.12,"userEdited":true},"summer_barefoot":{"ax":272,"ay":348,"blink":{"mode":"off","userEdited":true},"frames":[null,{"ax":192,"ay":343,"s":1.2},{"ax":248,"ay":351,"s":1.16},{"ax":164,"ay":344,"s":1.26},{"ax":447,"ay":487,"s":0.764,"noLegacyRef":true,"proxySize":768}],"s":1.12,"userEdited":true},"summer_black_inner":{"ax":269,"ay":347,"blink":{"mode":"off","userEdited":true},"frames":[null,{"ax":197,"ay":346,"s":1.15},{"ax":254,"ay":352,"s":1.12},{"ax":163,"ay":345,"s":1.26},{"ax":449,"ay":484,"s":0.764,"noLegacyRef":true,"proxySize":768}],"microMotion":{"enabled":false},"s":1.12,"userEdited":true},"summer_black_socks":{"ax":414,"ay":528,"blink":{"mode":"off","userEdited":true},"frames":[null,{"ax":392,"ay":553,"s":0.682,"noLegacyRef":true,"proxySize":768},{"ax":391,"ay":583,"s":0.6233,"noLegacyRef":true,"proxySize":768},{"ax":326,"ay":529,"s":0.7473,"noLegacyRef":true,"proxySize":768},{"ax":436,"ay":487,"s":0.764,"noLegacyRef":true,"proxySize":768}],"microMotion":{"enabled":false},"s":0.7015,"userEdited":true,"noLegacyRef":true,"proxySize":768},"summer_white_inner":{"ax":270,"ay":347,"blink":{"mode":"off","userEdited":true},"frames":[null,{"ax":194,"ay":346,"s":1.15},{"ax":245,"ay":351,"s":1.12},{"ax":162,"ay":347,"s":1.26},{"ax":188,"ay":334,"s":1.12}],"microMotion":{"enabled":false},"s":1.12,"userEdited":true},"summer_white_socks":{"ax":414,"ay":522,"blink":{"mode":"off","userEdited":true},"frames":[null,{"ax":390,"ay":549,"s":0.682,"noLegacyRef":true,"proxySize":768},{"ax":392,"ay":583,"s":0.633,"noLegacyRef":true,"proxySize":768},{"ax":326,"ay":519,"s":0.7295,"noLegacyRef":true,"proxySize":768},{"ax":436,"ay":484,"s":0.764,"noLegacyRef":true,"proxySize":768}],"microMotion":{"enabled":false},"s":0.7015,"userEdited":true,"noLegacyRef":true,"proxySize":768},"vest_black":{"ax":272,"ay":348,"blink":{"mode":"off","userEdited":true},"frames":[null,{"ax":197,"ay":348,"s":1.15},{"ax":389,"ay":587,"s":0.633,"noLegacyRef":true,"proxySize":768},{"ax":329,"ay":526,"s":0.7473,"noLegacyRef":true,"proxySize":768},{"ax":438,"ay":492,"s":0.764,"noLegacyRef":true,"proxySize":768}],"microMotion":{"enabled":false},"s":1.12,"userEdited":true},"vest_white":{"ax":274,"ay":349,"blink":{"mode":"off","userEdited":true},"frames":[null,{"ax":198,"ay":348,"s":1.15},{"ax":249,"ay":350,"s":1.12},{"ax":162,"ay":347,"s":1.26},{"ax":443,"ay":490,"s":0.764,"noLegacyRef":true,"proxySize":768}],"microMotion":{"enabled":false},"s":1.12,"userEdited":true}},
  music: {"summer_barefoot":{"blink":{"mode":"off","userEdited":true},"microMotion":{"enabled":false},"userEdited":true},"summer_black_socks":{"userEdited":true,"frames":[null,{"ax":416,"ay":590,"s":0.6485,"rot":0,"flipX":false,"flipY":false,"noLegacyRef":true,"proxySize":768}]}},
  struggle: {"std_black":{"ax":171,"ay":293,"grabPoint":{"x":165,"y":8},"s":1.26},"std_white":{"ax":125,"ay":291,"grabPoint":{"x":166,"y":10},"s":1.26,"userEdited":true},"summer_barefoot":{"ax":381,"ay":596,"blink":{"mode":"off","userEdited":true},"s":0.614,"userEdited":true,"noLegacyRef":true,"proxySize":768,"grabPoint":{"x":381,"y":144}},"summer_black_inner":{"ax":376,"ay":606,"blink":{"mode":"off","userEdited":true},"s":0.6139,"userEdited":true,"noLegacyRef":true,"proxySize":768,"grabPoint":{"x":378,"y":138}},"summer_black_socks":{"ax":369,"ay":515,"blink":{"mode":"off","userEdited":true},"s":0.7,"userEdited":true,"noLegacyRef":true,"proxySize":768,"grabPoint":{"x":372,"y":144}},"summer_white_inner":{"ax":195,"ay":325,"blink":{"mode":"off","userEdited":true},"grabPoint":{"x":116,"y":84},"s":1.2,"userEdited":true},"summer_white_socks":{"ax":381,"ay":557,"blink":{"mode":"off","userEdited":true},"s":0.7,"userEdited":true,"noLegacyRef":true,"proxySize":768,"grabPoint":{"x":382,"y":143}},"vest_black":{"ax":167,"ay":288,"grabPoint":{"x":167,"y":12},"s":1.26,"userEdited":true},"vest_white":{"ax":157,"ay":290,"grabPoint":{"x":168,"y":11},"s":1.26,"userEdited":true}},
  fall: {"std_black":{"blink":{"mode":"off","userEdited":true},"userEdited":true},"std_white":{"blink":{"mode":"off","userEdited":true},"userEdited":true},"summer_barefoot":{"blink":{"dur":null,"gap":null,"mode":"off","userEdited":true},"microMotion":{"amp":6,"angle":0,"box":[0.216,0.689,0.668,1],"enabled":true,"mode":"sway","period":3},"userEdited":true},"summer_black_inner":{"blink":{"mode":"off","userEdited":true},"userEdited":true},"summer_black_socks":{"blink":{"mode":"off","userEdited":true},"userEdited":true},"summer_white_inner":{"blink":{"mode":"off","userEdited":true},"userEdited":true,"ax":400,"ay":519,"s":0.8679,"noLegacyRef":true,"proxySize":768,"microMotion":{"enabled":true,"mode":"sway","amp":6,"period":3,"angle":0,"box":[0.31,0.687,0.601,0.993],"regions":[{"enabled":true,"mode":"sway","amp":6,"period":3,"angle":0,"box":[0.31,0.687,0.601,0.993]}]}},"summer_white_socks":{"blink":{"mode":"off","userEdited":true},"userEdited":true},"vest_black":{"blink":{"mode":"off","userEdited":true},"userEdited":true},"vest_white":{"blink":{"mode":"off","userEdited":true},"userEdited":true}},
  tumble: {"std_white":{"blink":{"mode":"off","userEdited":true},"userEdited":true,"ax":223,"ay":181,"s":1.27},"summer_barefoot":{"blink":{"dur":null,"gap":null,"mode":"off","userEdited":true},"microMotion":{"amp":6,"angle":0,"box":[0,0,0.41,1],"enabled":true,"mode":"nod","period":3},"userEdited":true},"summer_black_inner":{"blink":{"mode":"off","userEdited":true},"userEdited":true,"ax":361,"ay":473,"s":0.7642,"noLegacyRef":true,"proxySize":768,"microMotion":{"enabled":true,"mode":"nod","amp":6,"period":3,"angle":0,"box":[0.004,0.263,0.386,0.739],"regions":[{"enabled":true,"mode":"nod","amp":6,"period":3,"angle":0,"box":[0.004,0.263,0.386,0.739]}]}},"summer_black_socks":{"blink":{"mode":"off","userEdited":true},"userEdited":true},"summer_white_inner":{"blink":{"mode":"off","userEdited":true},"userEdited":true},"summer_white_socks":{"blink":{"mode":"off","userEdited":true},"userEdited":true},"vest_black":{"blink":{"mode":"off","userEdited":true},"userEdited":true,"ax":383,"ay":488,"s":0.7819,"noLegacyRef":true,"proxySize":768,"microMotion":{"enabled":true,"mode":"nod","amp":6,"period":3,"angle":0,"box":[0.002,0.288,0.385,0.715],"regions":[{"enabled":true,"mode":"nod","amp":6,"period":3,"angle":0,"box":[0.002,0.288,0.385,0.715]}]}},"vest_white":{"blink":{"mode":"off","userEdited":true},"userEdited":true},"std_black":{"userEdited":true,"ax":353,"ay":487,"s":0.7819,"noLegacyRef":true,"proxySize":768,"microMotion":{"enabled":true,"mode":"nod","amp":6,"period":3,"angle":0,"box":[-0.056,0.286,0.385,0.717],"regions":[{"enabled":true,"mode":"nod","amp":6,"period":3,"angle":0,"box":[-0.056,0.286,0.385,0.717]}]}}}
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
    if (["glance", "doze", "phone", "blank", "surprise", "huglegs", "sniff", "sitgrieve", "scratch", "footup", "liechin", "liehead", "lieknee", "typing", "shy", "struggle", "fall", "tumble", "sock", "music"].includes(act.id)) act.blink.userEdited = true;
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
    version: '3.0.0-0-Dev.06',
    builtin: true,
    avatar: 'avatar_shy.webp',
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
        ...(v.avatar ? { avatar: String(v.avatar).replace(/\\/g, '/') } : {}),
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
          s: sN !== null && sN > 0 ? Math.min(20, Math.max(0.01, sN)) : null,
          dur: durN !== null && durN > 0 ? durN : null,
          refSize: (refW !== null && refW > 0 && refH !== null && refH > 0)
            ? [Math.round(refW), Math.round(refH)]
            : null,
          ...(f.noLegacyRef ? { noLegacyRef: true } : {}),
          ...(Number.isFinite(Number(f.proxySize)) && Number(f.proxySize) > 0 ? { proxySize: Math.round(Number(f.proxySize)) } : {}),
          ...(Number.isFinite(Number(f.rot)) && Number(f.rot) ? { rot: Number(f.rot) } : {}),
          ...(f.flipX ? { flipX: true } : {}),
          ...(f.flipY ? { flipY: true } : {})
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
    const blink = a.blink && typeof a.blink === 'object' && a.blink.mode
      ? { ...a.blink }
      : (a.blink && a.blink.closedFile ? { ...a.blink, mode: 'frame' }
        : { mode: category === 'idle' ? 'auto' : 'none' }); // 手动角色默认自动眨眼（眼睛自动检测，检测不到不生效），显式 none/off 予以保留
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
    if (a.projectile || Object.values(a.skinOverrides || {}).some(o => o && o.projectile) || a.id === bindings.remindThrow) a.playback = 'loop';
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
    overrideFiles: (() => {
      const list = Array.isArray(meta.overrideFiles) ? meta.overrideFiles
        : (Array.isArray(src.override_files) ? src.override_files : null);
      return list ? new Set(list.map(s => String(s).replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase())) : null;
    })(),
    avatar: String(src.avatar || (actions[0] ? actions[0].frames[0].file : '')).replace(/\\/g, '/'),
    defaultScale: defScaleN !== null && defScaleN > 0 ? defScaleN : 0.35,
    defaultAction,
    defaultLoop: Array.isArray(src.defaultLoop)
      ? src.defaultLoop.map(x => String(x || '').trim()).filter(x => actionMap.has(x))
      : null,
    orderUpdatedAt: Number.isFinite(Number(src.orderUpdatedAt)) ? Number(src.orderUpdatedAt) : 0,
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

// 抠图/编辑会把帧文件改名为 .png 并写进共享清单,但只有被编辑的变体目录里
// 有这张 .png,其余变体仍是原 .webp;反之还原后清单回到 .webp、覆盖目录
// 里可能只剩 .png。解析时把同名异扩展名作为回退候选,避免图片整张丢失。
function swappedExtRels(rel) {
  const out = [];
  const m = String(rel || '').match(/^(.*)\.(png|webp|jpe?g|gif)$/i);
  if (!m) return out;
  const stem = m[1];
  const ext = m[2].toLowerCase();
  const alts = ext === 'png' ? ['webp', 'jpg', 'jpeg', 'gif']
    : ext === 'webp' ? ['png', 'jpg', 'jpeg', 'gif']
    : (ext === 'jpg' || ext === 'jpeg') ? ['png', 'webp', 'gif']
    : ['webp', 'png'];
  for (const e of alts) out.push(`${stem}.${e}`);
  return out;
}

export function resolveAssetUrls(charSpec, variantId, relFile, opts = {}) {
  if (!relFile) return [];
  const clean = String(relFile).replace(/\\/g, '/').replace(/^\/+/, '');
  if (/^(https?:|blob:|data:)/i.test(clean)) return [clean];

  const ovSet = charSpec && charSpec.overrideFiles instanceof Set ? charSpec.overrideFiles : null;
  const ovHas = r => !ovSet || ovSet.has(String(r).replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase());

  // 内置大壮使用九套 WebP 服装目录；若存在本地覆盖保存（hasOverride / installed），
  // 按 精确覆盖 -> 精确内置 -> 换扩展名覆盖 -> 换扩展名内置 顺序解析，避免无谓 404 请求
  if (charSpec && charSpec.builtin && charSpec.id === 'dazhuang') {
    const assetRoot = opts.assetRoot || 'assets';
    const dir = SKIN_DIRS[variantId] || SKIN_DIRS[DEFAULT_SKIN];
    const out = [];
    const swapped = swappedExtRels(clean);
    if (charSpec.blobMap instanceof Map) {
      const cands = [dir ? `${dir}/${clean}` : clean, clean];
      for (const sw of swapped) cands.push(dir ? `${dir}/${sw}` : sw, sw);
      for (const c of cands) {
        const hit = charSpec.blobMap.get(c) || charSpec.blobMap.get(c.toLowerCase());
        if (hit && !out.includes(hit)) out.push(hit);
      }
    }
    const base = opts.baseUrl || charSpec.baseUrl
      || `${bridge.charProtocolBase()}/${encodeURIComponent(charSpec.id)}`;
    const hasOv = !!(charSpec.hasOverride || charSpec.installed);
    if (hasOv) {
      for (const c of [dir ? `${dir}/${clean}` : clean, clean]) {
        if (!ovHas(c)) continue;
        const u = appendRev(joinUrl(base, c), charSpec.rev);
        if (!out.includes(u)) out.push(u);
      }
    }
    const bundled = joinUrl(assetRoot, dir ? `${dir}/${clean}` : clean);
    if (!out.includes(bundled)) out.push(bundled);
    if (!clean.includes('/')) {
      const bundledRoot = joinUrl(assetRoot, clean);
      if (!out.includes(bundledRoot)) out.push(bundledRoot);
    }
    if (hasOv) {
      for (const sw of swapped) {
        for (const c of [dir ? `${dir}/${sw}` : sw, sw]) {
          if (!ovHas(c)) continue;
          const u = appendRev(joinUrl(base, c), charSpec.rev);
          if (!out.includes(u)) out.push(u);
        }
      }
    }
    for (const sw of swapped) {
      const bundledSwapped = joinUrl(assetRoot, `${dir}/${sw}`);
      if (!out.includes(bundledSwapped)) out.push(bundledSwapped);
    }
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
  for (const swapped of swappedExtRels(clean)) {
    const swappedName = swapped.split('/').pop();
    if (vDir) {
      candidates.push(`${vDir}/${swapped}`);
      if (swappedName !== swapped) candidates.push(`${vDir}/${swappedName}`);
    }
    candidates.push(swapped);
    if (swappedName !== swapped) candidates.push(swappedName);
  }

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
  const hasFileIndex = !!(ovSet && ovSet.size > 0);
  for (const c of candidates) {
    if (hasFileIndex && !ovHas(c)) continue;
    const u = appendRev(joinUrl(base, c), charSpec.rev);
    if (!dedup.includes(u)) dedup.push(u);
  }
  if (!dedup.length) {
    for (const c of candidates) {
      const u = appendRev(joinUrl(base, c), charSpec.rev);
      if (!dedup.includes(u)) dedup.push(u);
    }
  }
  return dedup;
}

export function resolveAvatarUrls(charSpec, variantId, opts = {}) {
  if (!charSpec) return ['assets/avatar_shy.webp'];
  if (charSpec.builtin && charSpec.id === 'dazhuang') {
    const list = resolveAssetUrls(charSpec, variantId || DEFAULT_SKIN, 'e444b9ae.webp', opts);
    list.push(joinUrl(opts.assetRoot || 'assets', 'avatar_shy.webp'));
    return list;
  }
  const out = [];
  const pushAll = rel => {
    if (!rel) return;
    for (const u of resolveAssetUrls(charSpec, variantId, rel, opts)) {
      if (u && !out.includes(u)) out.push(u);
    }
  };
  const variant = (charSpec.variants || []).find(v => v.id === variantId);
  if (variant && variant.avatar) pushAll(variant.avatar);
  const defAct = (charSpec.actionMap && charSpec.defaultAction && charSpec.actionMap.get(charSpec.defaultAction))
    || (charSpec.actions && charSpec.actions[0]);
  if (defAct && defAct.frames && defAct.frames[0]) {
    // 多变体角色优先取各变体目录内默认动作首帧，防止导出的根目录 avatar_shy.webp 把所有变体显示成同一张默认皮肤
    if (charSpec.variants && charSpec.variants.length > 1) {
      const vDir = variant && variant.dir ? String(variant.dir).replace(/\\/g, '/').replace(/^\/+|\/+$/g, '') : '';
      const defFile = defAct.frames[0].file;
      if (vDir) {
        const urls = resolveAssetUrls(charSpec, variantId, defFile, opts);
        for (const u of urls) {
          if (u && !out.includes(u)) out.push(u);
        }
      } else {
        pushAll(defFile);
      }
    } else {
      pushAll(charSpec.avatar);
      pushAll(defAct.frames[0].file);
    }
  }
  pushAll(charSpec.avatar);
  if (defAct && defAct.frames && defAct.frames[0]) {
    pushAll(defAct.frames[0].file);
  }
  if (charSpec.actions) {
    for (const a of charSpec.actions) {
      if (a.frames && a.frames[0]) {
        pushAll(a.frames[0].file);
        if (out.length >= 6) break;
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
    const nextMap = new Map([[BUILTIN_DAZHUANG.id, BUILTIN_DAZHUANG]]);
    const nextErrors = [];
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
                hasOverride: true,
                overrideFiles: Array.isArray(item.override_files) ? item.override_files : []
              });
              if (spec.actions.length) {
                nextMap.set('dazhuang', spec);
              }
            }
            continue;
          }
          if (item.error || !item.manifest) {
            nextErrors.push({ id: item.id, error: item.error || '清单无效' });
            continue;
          }
          const spec = normalizeManifest(item.manifest, {
            id: item.id,
            rev: item.rev || 0,
            installed: true,
            overrideFiles: Array.isArray(item.override_files) ? item.override_files : []
          });
          if (spec.actions.length) {
            nextMap.set(spec.id, spec);
          } else {
            nextErrors.push({ id: item.id, error: '没有有效动作素材' });
          }
        }
      }
      this.map = nextMap;
      this.errors = nextErrors;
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
