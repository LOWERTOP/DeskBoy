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

// 显式坐标系声明：coordSpace 可写在帧或变体覆盖上。
// 'ref'/'reference'/'legacy' = 锚点等坐标按参考尺寸（refSize 或内置 POSE_REF）；
// 'raw'/'native'/'pixel'/'image'/'none' = 坐标已是原图像素，禁止再归一化；
// [w,h] 或 {width,height} / {refSize:[w,h]} = 直接给出参考尺寸。
function explicitCoordSpace(pose) {
  if (!pose || pose.coordSpace === undefined || pose.coordSpace === null) return null;
  const cs = pose.coordSpace;
  if (Array.isArray(cs) && cs.length >= 2) {
    const w = Number(cs[0]) || 0, h = Number(cs[1]) || 0;
    return (w > 0 && h > 0) ? { ref: [Math.round(w), Math.round(h)] } : null;
  }
  if (typeof cs === 'object') {
    const arr = Array.isArray(cs.refSize) ? cs.refSize : [cs.width, cs.height];
    const w = Number(arr[0]) || 0, h = Number(arr[1]) || 0;
    if (w > 0 && h > 0) return { ref: [Math.round(w), Math.round(h)] };
    const mode = String(cs.mode || cs.space || '').trim().toLowerCase();
    if (mode) return explicitCoordSpace({ coordSpace: mode });
    return null;
  }
  const mode = String(cs).trim().toLowerCase();
  if (['ref', 'reference', 'legacy', 'normalized'].includes(mode)) return { mode: 'ref' };
  if (['raw', 'native', 'pixel', 'pixels', 'image', 'none', 'off'].includes(mode)) return { mode: 'raw' };
  return null;
}

function explicitRefSize(pose) {
  if (!pose) return null;
  const cs = explicitCoordSpace(pose);
  if (cs && cs.ref) return cs.ref;
  if (Array.isArray(pose.refSize) && pose.refSize.length >= 2) {
    const rw = Number(pose.refSize[0]) || 0;
    const rh = Number(pose.refSize[1]) || 0;
    if (rw > 0 && rh > 0) return [Math.round(rw), Math.round(rh)];
  }
  return null;
}

export function inferLegacyRefSize(filePath, rawW, rawH, frame = null, skinPose = null) {
  if ((frame && frame.noLegacyRef) || (skinPose && skinPose.noLegacyRef)) return null;
  // 1) 显式声明优先于一切启发式：coordSpace=raw 明确禁止归一化（手调 JSON 不被误伤），
  //    coordSpace=ref / 显式 refSize 则直接采用，不再看尺寸比例与 s。
  for (const pose of [skinPose, frame]) {
    const cs = explicitCoordSpace(pose);
    if (cs && cs.mode === 'raw') return null;
  }
  const declared = explicitRefSize(skinPose) || explicitRefSize(frame);
  if (declared) return declared;
  const forceRef = [skinPose, frame].some(pose => {
    const cs = explicitCoordSpace(pose);
    return cs && cs.mode === 'ref';
  });
  if (!filePath || !Number.isFinite(rawW) || !Number.isFinite(rawH) || rawW <= 0 || rawH <= 0) return null;
  const clean = String(filePath).replace(/\\/g, '/').split('/').pop() || '';
  const stem = clean.replace(/\.[^.]+$/, '').toLowerCase();
  const ref = POSE_REF_BY_STEM.get(stem);
  if (!ref) return null; // 非内置同名素材不猜坐标系
  if (forceRef) return [ref[0], ref[1]];
  const [refW, refH] = ref;
  const ratioW = rawW / refW;
  const ratioH = rawH / refH;
  // 2) 门控改 AND 且更保守：宽高都落在参考尺寸附近（0.75~1.3 倍）才视为
  //    已是参考坐标系、不归一化。旧 OR 门控只要一边不超 1.3 倍就放弃，
  //    高清宽幅图（如宽 2.8 倍、高 1.24 倍）会被原样绘制成巨大图。
  if (ratioW >= 0.75 && ratioW <= 1.3 && ratioH >= 0.75 && ratioH <= 1.3) return null;
  // 3) 坐标已是原图像素的强证据才放弃：锚点明显超出参考画布。
  //    s 单独偏小不再作为证据——作者可能只是把动作调小，旧 s<0.65 猜测
  //    会让高清图不归一化而巨大/漂移；只有 s 恰好约等于 refH/rawH
  //    （已按高清倍率补偿缩放）时才认为作者已自行处理。
  for (const pose of [frame, skinPose]) {
    if (!pose) continue;
    if (Number.isFinite(pose.ax) && pose.ax > refW * 1.15) return null;
    if (Number.isFinite(pose.ay) && pose.ay > refH * 1.15) return null;
    if (Number.isFinite(pose.s) && pose.s > 0 && pose.s < 0.65 && ratioH > 1.3) {
      const compensate = refH / rawH;
      if (Math.abs(pose.s - compensate) <= compensate * 0.25) return null;
    }
  }
  return [refW, refH];
}

// 先生手动微调的各变体设定（2026-12-16 character-d81128b1.json 全变体打底，
// 2026-12-17 character0800.json 的 59 项覆盖合并其上，未覆盖变体保留原调校）：
// 锚点/比例/微动/眼睛/眨眼/抓点逐变体隔离，引擎与角色助手均以此为准，
// 未列出的变体沿用 config.js 按皮肤表与动作共享基础值。
const BUILTIN_SKIN_OVERRIDES = {
  glance: {"std_white":{"microMotion":{"amp":4.5,"angle":-1,"box":[0.208,0.766,0.88,0.974],"enabled":true,"mode":"sway","period":3.2},"userEdited":true},"summer_barefoot":{"microMotion":{"amp":4.5,"angle":-1,"box":[0.161,0.758,0.88,0.974],"enabled":true,"mode":"sway","period":3.2},"userEdited":true},"summer_black_inner":{"blink":{"eyeFixed":[[176,121,208,145],[231,121,245,144]],"mode":"auto","userEdited":true},"microMotion":{"amp":4.5,"angle":-1,"box":[0.172,0.757,0.88,0.974],"enabled":true,"mode":"sway","period":3.2},"userEdited":true},"summer_black_socks":{"blink":{"eyeFixed":[[178,121,210,148],[233,121,247,144]],"mode":"auto","userEdited":true},"microMotion":{"amp":4.5,"angle":-1,"box":[0.179,0.762,0.91,0.974],"enabled":true,"mode":"sway","period":3.2},"userEdited":true},"summer_white_inner":{"ax":176,"ay":386,"blink":{"eyeFixed":[[176,121,208,145],[231,121,245,144]],"mode":"auto","userEdited":true},"microMotion":{"amp":4.5,"angle":-1,"box":[0.185,0.758,0.896,0.974],"enabled":true,"mode":"sway","period":3.2},"s":1,"userEdited":true},"summer_white_socks":{"ax":180,"ay":385,"microMotion":{"amp":4.5,"angle":-1,"box":[0.157,0.761,0.88,0.974],"enabled":true,"mode":"sway","period":3.2},"s":1,"userEdited":true},"vest_white":{"ax":184,"ay":391,"s":1,"userEdited":true}},
  doze: {"std_black":{"blink":{"eyeFixed":[[125,145,165,169,-10.6],[191,141,227,164,5.2]],"mode":"auto","userEdited":true},"userEdited":true},"summer_barefoot":{"microMotion":{"amp":4,"angle":-1.2,"box":[0.105,0.76,0.908,0.99],"enabled":true,"mode":"sway","period":3.6},"userEdited":true},"summer_black_inner":{"microMotion":{"amp":4,"angle":-1.2,"box":[0.115,0.764,0.909,0.99],"enabled":true,"mode":"sway","period":3.6},"userEdited":true},"summer_black_socks":{"microMotion":{"amp":4,"angle":-1.2,"box":[0.119,0.764,0.909,0.99],"enabled":true,"mode":"sway","period":3.6},"userEdited":true},"summer_white_inner":{"ax":160,"ay":385,"microMotion":{"amp":4,"angle":-1.2,"box":[0.135,0.755,0.909,0.99],"enabled":true,"mode":"sway","period":3.6},"s":1,"userEdited":true},"vest_black":{"blink":{"eyeFixed":[[115,147,157,170,-10.6],[185,143,222,166,5.2]],"mode":"auto","userEdited":true},"userEdited":true},"vest_white":{"ax":162,"ay":392,"s":1,"userEdited":true}},
  sad: {"std_black":{"microMotion":{"amp":3,"angle":-0.6,"box":[0.16,0.769,0.894,0.99],"enabled":true,"mode":"sway","period":4.2},"userEdited":true},"summer_barefoot":{"microMotion":{"amp":3,"angle":-0.6,"box":[0.141,0.769,0.894,0.99],"enabled":true,"mode":"sway","period":4.2},"userEdited":true},"summer_black_inner":{"microMotion":{"amp":3,"angle":-0.6,"box":[0.118,0.766,0.894,0.99],"enabled":true,"mode":"sway","period":4.2},"userEdited":true},"summer_black_socks":{"microMotion":{"amp":3,"angle":-0.6,"box":[0.116,0.771,0.894,0.99],"enabled":true,"mode":"sway","period":4.2},"userEdited":true},"summer_white_inner":{"microMotion":{"amp":3,"angle":-0.6,"box":[0.12,0.766,0.894,0.99],"enabled":true,"mode":"sway","period":4.2},"userEdited":true},"summer_white_socks":{"microMotion":{"amp":3,"angle":-0.6,"box":[0.12,0.775,0.894,0.99],"enabled":true,"mode":"sway","period":4.2},"userEdited":true},"vest_black":{"microMotion":{"amp":3,"angle":-0.6,"box":[0.089,0.779,0.894,0.99],"enabled":true,"mode":"sway","period":4.2},"userEdited":true},"vest_white":{"ax":163,"ay":395,"s":0.97,"userEdited":true}},
  phone: {"std_black":{"ax":169,"ay":372,"s":1.05,"userEdited":true},"std_white":{"ax":156,"ay":378,"microMotion":{"amp":4.5,"angle":6.5,"box":[0.051,0.738,0.659,0.967],"enabled":true,"mode":"sway","period":3.2},"s":1.05,"userEdited":true},"summer_barefoot":{"ax":165,"ay":378,"blink":{"eyeFixed":[[100,150,123,172,5],[145,142,181,168,-13.3]],"mode":"auto","userEdited":true},"microMotion":{"amp":4.5,"angle":6.5,"box":[0.05,0.747,0.707,0.969],"enabled":true,"mode":"sway","period":3.2},"s":1.05,"userEdited":true},"summer_black_inner":{"ax":170,"ay":374,"blink":{"eyeFixed":[[101,149,123,171,-4.1],[146,142,180,165,-13.3]],"mode":"auto","userEdited":true},"s":1.05,"userEdited":true},"summer_black_socks":{"ax":167,"ay":377,"blink":{"eyeFixed":[[100,149,124,171,5],[146,142,180,166,-13.3]],"mode":"auto","userEdited":true},"s":1.05,"userEdited":true},"summer_white_inner":{"ax":165,"ay":378,"blink":{"eyeFixed":[[100,150,123,172,5],[144,143,180,169,-13.3]],"mode":"auto","userEdited":true},"s":1.05,"userEdited":true},"summer_white_socks":{"ax":168,"ay":374,"blink":{"eyeFixed":[[101,150,124,171,5],[145,142,180,168,-13.3]],"mode":"auto","userEdited":true},"microMotion":{"amp":4.5,"angle":6.5,"box":[0.066,0.741,0.692,0.969],"enabled":true,"mode":"sway","period":3.2},"s":1.05,"userEdited":true},"vest_black":{"ax":166,"ay":377,"blink":{"eyeFixed":[[101,149,124,171,-1.7],[145,142,181,171,-13.3]],"mode":"auto","userEdited":true},"s":1.05,"userEdited":true},"vest_white":{"ax":165,"ay":378,"blink":{"eyeFixed":[[100,149,124,171,-5.2],[145,142,181,168,-13.3]],"mode":"auto","userEdited":true},"microMotion":{"amp":4.5,"angle":6.5,"box":[0.066,0.74,0.696,0.969],"enabled":true,"mode":"sway","period":3.2},"s":1.05,"userEdited":true}},
  bored: {"std_black":{"ax":155,"ay":378,"microMotion":{"amp":4,"angle":7.3,"box":[0.062,0.746,0.649,0.957],"enabled":true,"mode":"sway","period":3.4},"s":1.05,"userEdited":true},"std_white":{"ax":155,"ay":377,"s":1.05,"userEdited":true},"summer_barefoot":{"ax":158,"ay":378,"microMotion":{"amp":4,"angle":7.3,"box":[0.042,0.738,0.686,0.958],"enabled":true,"mode":"sway","period":3.4},"s":1.05,"userEdited":true},"summer_black_inner":{"ax":169,"ay":376,"microMotion":{"amp":4,"angle":7.3,"box":[0.048,0.739,0.65,0.956],"enabled":true,"mode":"sway","period":3.4},"s":1.05,"userEdited":true},"summer_black_socks":{"ax":161,"ay":378,"microMotion":{"amp":4,"angle":7.3,"box":[0.063,0.741,0.65,0.957],"enabled":true,"mode":"sway","period":3.4},"s":1.05,"userEdited":true},"summer_white_inner":{"ax":159,"ay":378,"s":1.05,"userEdited":true},"summer_white_socks":{"ax":158,"ay":376,"microMotion":{"amp":4,"angle":7.3,"box":[0.05,0.743,0.649,0.956],"enabled":true,"mode":"sway","period":3.4},"s":1.05,"userEdited":true},"vest_black":{"ax":158,"ay":379,"microMotion":{"amp":4,"angle":7.3,"box":[0.044,0.753,0.648,0.956],"enabled":true,"mode":"sway","period":3.4},"s":1.05,"userEdited":true},"vest_white":{"ax":157,"ay":381,"microMotion":{"amp":4,"angle":7.3,"box":[0.052,0.746,0.649,0.957],"enabled":true,"mode":"sway","period":3.4},"s":1.05,"userEdited":true}},
  blank: {"std_black":{"ax":153,"ay":373,"microMotion":{"amp":4,"angle":10,"box":[0.047,0.742,0.669,0.957],"enabled":true,"mode":"sway","period":3.4},"s":1.06,"userEdited":true},"std_white":{"ax":153,"ay":374,"s":1.06,"userEdited":true},"summer_barefoot":{"ax":153,"ay":375,"microMotion":{"amp":4,"angle":10,"box":[0.02,0.727,0.67,0.955],"enabled":true,"mode":"sway","period":3.4},"s":1.06,"userEdited":true},"summer_black_inner":{"ax":159,"ay":371,"microMotion":{"amp":4,"angle":10,"box":[0.049,0.731,0.67,0.957],"enabled":true,"mode":"sway","period":3.4},"s":1.06,"userEdited":true},"summer_black_socks":{"ax":157,"ay":373,"s":1.06,"userEdited":true},"summer_white_inner":{"ax":154,"ay":373,"s":1.06,"userEdited":true},"summer_white_socks":{"ax":157,"ay":372,"microMotion":{"amp":4,"angle":10,"box":[0.049,0.735,0.67,0.957],"enabled":true,"mode":"sway","period":3.4},"s":1.06,"userEdited":true},"vest_black":{"ax":155,"ay":375,"microMotion":{"amp":4,"angle":10,"box":[0.041,0.743,0.668,0.957],"enabled":true,"mode":"sway","period":3.4},"s":1.06,"userEdited":true},"vest_white":{"ax":150,"ay":378,"microMotion":{"amp":4,"angle":10,"box":[0.051,0.744,0.668,0.957],"enabled":true,"mode":"sway","period":3.4},"s":1.06,"userEdited":true}},
  surprise: {"std_black":{"microMotion":{"amp":4.5,"angle":8.5,"box":[0.044,0.729,0.599,0.959],"enabled":true,"mode":"sway","period":2.8},"userEdited":true},"summer_barefoot":{"ax":164,"ay":376,"microMotion":{"amp":4.5,"angle":8.5,"box":[0.004,0.735,0.605,0.957],"enabled":true,"mode":"sway","period":2.8},"s":1.08,"userEdited":true},"summer_black_inner":{"microMotion":{"amp":4.5,"angle":8.5,"box":[0.029,0.733,0.599,0.958],"enabled":true,"mode":"sway","period":2.8},"userEdited":true},"summer_black_socks":{"ax":155,"ay":369,"blink":{"eyeFixed":[[134,113,164,146,-6.2],[188,114,224,147,12.1]],"mode":"auto","userEdited":true},"microMotion":{"amp":4.5,"angle":8.5,"box":[0.023,0.739,0.598,0.958],"enabled":true,"mode":"sway","period":2.8},"s":1.08,"userEdited":true},"summer_white_inner":{"ax":163,"ay":372,"s":1.08,"userEdited":true},"summer_white_socks":{"ax":160,"ay":370,"blink":{"eyeFixed":[[134,113,163,146,-6.2],[188,116,224,147,12.1]],"mode":"auto","userEdited":true},"microMotion":{"amp":4.5,"angle":8.5,"box":[0.039,0.734,0.599,0.959],"enabled":true,"mode":"sway","period":2.8},"s":1.08,"userEdited":true},"vest_black":{"ax":165,"ay":374,"microMotion":{"amp":4.5,"angle":8.5,"box":[0.03,0.743,0.598,0.958],"enabled":true,"mode":"sway","period":2.8},"s":1.08,"userEdited":true},"vest_white":{"ax":173,"ay":375,"microMotion":{"amp":4.5,"angle":8.5,"box":[0.038,0.734,0.599,0.959],"enabled":true,"mode":"sway","period":2.8},"s":1.08,"userEdited":true}},
  stretch: {"std_black":{"microMotion":{"amp":4,"angle":8,"box":[0.04,0.764,0.554,0.964],"enabled":true,"mode":"sway","period":3.2},"userEdited":true},"std_white":{"ax":130,"ay":388,"s":1.25,"userEdited":true},"summer_barefoot":{"ax":130,"ay":388,"microMotion":{"amp":4,"angle":8,"box":[0.014,0.769,0.553,0.963],"enabled":true,"mode":"sway","period":3.2},"s":1.25,"userEdited":true},"summer_black_inner":{"ax":143,"ay":387,"microMotion":{"amp":4,"angle":8,"box":[0.05,0.777,0.552,0.965],"enabled":true,"mode":"sway","period":3.2},"s":1.25,"userEdited":true},"summer_black_socks":{"ax":140,"ay":388,"microMotion":{"amp":4,"angle":8,"box":[0.021,0.775,0.552,0.963],"enabled":true,"mode":"sway","period":3.2},"s":1.25,"userEdited":true},"summer_white_inner":{"ax":130,"ay":390,"s":1.25,"userEdited":true},"summer_white_socks":{"ax":143,"ay":387,"microMotion":{"amp":4,"angle":8,"box":[0.037,0.774,0.553,0.964],"enabled":true,"mode":"sway","period":3.2},"s":1.25,"userEdited":true},"vest_black":{"ax":130,"ay":391,"microMotion":{"amp":4,"angle":8,"box":[0.046,0.791,0.551,0.965],"enabled":true,"mode":"sway","period":3.2},"s":1.25,"userEdited":true},"vest_white":{"ax":137,"ay":390,"s":1.25,"userEdited":true}},
  yawn: {"summer_barefoot":{"ax":153,"ay":368,"microMotion":{"amp":4,"angle":10.8,"box":[0.05,0.723,0.605,0.966],"enabled":true,"mode":"sway","period":3.4},"s":1.07,"userEdited":true},"summer_black_inner":{"ax":154,"ay":367,"microMotion":{"amp":4,"angle":10.8,"box":[0.031,0.725,0.605,0.964],"enabled":true,"mode":"sway","period":3.4},"s":1.07,"userEdited":true},"summer_black_socks":{"ax":162,"ay":368,"microMotion":{"amp":4,"angle":10.8,"box":[0.029,0.735,0.603,0.964],"enabled":true,"mode":"sway","period":3.4},"s":1.07,"userEdited":true},"summer_white_inner":{"ax":153,"ay":368,"s":1.07,"userEdited":true},"summer_white_socks":{"ax":164,"ay":369,"microMotion":{"amp":4,"angle":10.8,"box":[0.03,0.743,0.602,0.964],"enabled":true,"mode":"sway","period":3.4},"s":1.07,"userEdited":true},"vest_black":{"ax":156,"ay":372,"s":1.07,"userEdited":true},"vest_white":{"ax":165,"ay":373,"microMotion":{"amp":4,"angle":10.8,"box":[0.047,0.739,0.603,0.965],"enabled":true,"mode":"sway","period":3.4},"s":1.07,"userEdited":true}},
  laugh: {"summer_barefoot":{"ax":180,"ay":384,"s":1.05,"userEdited":true},"summer_black_inner":{"microMotion":{"amp":5,"angle":0,"box":[0.16,0.758,0.693,0.955],"enabled":true,"mode":"sway","period":2.6},"userEdited":true},"summer_white_inner":{"ax":180,"ay":381,"s":1.05,"userEdited":true},"vest_white":{"microMotion":{"amp":5,"angle":0,"box":[0.16,0.755,0.67,0.955],"enabled":true,"mode":"sway","period":2.6},"userEdited":true}},
  laugh2: {"summer_barefoot":{"ax":180,"ay":379,"microMotion":{"amp":5,"angle":0,"box":[0.137,0.75,0.622,0.99],"enabled":true,"mode":"sway","period":2.6},"s":1.07,"userEdited":true},"summer_black_inner":{"microMotion":{"amp":5,"angle":0,"box":[0.118,0.751,0.637,0.99],"enabled":true,"mode":"sway","period":2.6},"userEdited":true},"summer_black_socks":{"microMotion":{"amp":5,"angle":0,"box":[0.16,0.757,0.609,0.99],"enabled":true,"mode":"sway","period":2.6},"userEdited":true},"summer_white_inner":{"ax":178,"ay":379,"s":1.07,"userEdited":true},"summer_white_socks":{"microMotion":{"amp":5,"angle":0,"box":[0.131,0.77,0.627,0.99],"enabled":true,"mode":"sway","period":2.6},"userEdited":true},"vest_white":{"microMotion":{"amp":5,"angle":0,"box":[0.136,0.754,0.643,0.99],"enabled":true,"mode":"sway","period":2.6},"userEdited":true}},
  huglegs: {"summer_barefoot":{"ax":242,"ay":441,"blink":{"dur":[0.12,0.3],"eyeFixed":[[141,194,173,211,5],[203,188,246,205,-12.6]],"gap":[2,6],"mode":"auto","userEdited":true},"microMotion":{"amp":3,"angle":12.1,"box":[0.011,0.804,0.476,0.987],"enabled":true,"mode":"nod","period":3.6},"s":0.88,"userEdited":true},"summer_black_inner":{"ax":244,"ay":439,"blink":{"dur":[0.12,0.3],"eyeFixed":[[140,195,175,211,5],[203,191,242,208,-15.7]],"gap":[2,6],"mode":"auto","userEdited":true},"microMotion":{"amp":3,"angle":12.1,"box":[0.058,0.816,0.475,0.991],"enabled":true,"mode":"nod","period":3.6},"s":0.88,"userEdited":true},"summer_black_socks":{"ax":242,"ay":440,"blink":{"dur":[0.12,0.3],"eyeFixed":[[142,195,175,211,5],[203,188,243,206,-15.4]],"gap":[2,6],"mode":"auto","userEdited":true},"microMotion":{"amp":3,"angle":12.1,"box":[0.048,0.809,0.475,0.99],"enabled":true,"mode":"nod","period":3.6},"s":0.88,"userEdited":true},"summer_white_inner":{"ax":244,"ay":436,"blink":{"dur":[0.12,0.3],"eyeFixed":[[140,196,173,211,5],[205,189,243,206,-12.3]],"gap":[2,6],"mode":"auto","userEdited":true},"microMotion":{"amp":3,"angle":12.1,"box":[0.023,0.811,0.475,0.988],"enabled":true,"mode":"nod","period":3.6},"s":0.88,"userEdited":true},"summer_white_socks":{"ax":242,"ay":442,"blink":{"dur":[0.12,0.3],"eyeFixed":[[142,195,175,211,5],[204,189,245,206,-14.5]],"gap":[2,6],"mode":"auto","userEdited":true},"microMotion":{"amp":3,"angle":12.1,"box":[0.054,0.817,0.474,0.991],"enabled":true,"mode":"nod","period":3.6},"s":0.88,"userEdited":true},"vest_black":{"ax":240,"ay":440,"blink":{"dur":[0.12,0.3],"eyeFixed":[[140,196,173,211,5],[202,191,242,206,-11.2]],"gap":[2,6],"mode":"auto","userEdited":true},"microMotion":{"amp":3,"angle":12.1,"box":[0.046,0.806,0.476,0.99],"enabled":true,"mode":"nod","period":3.6},"s":0.88,"userEdited":true},"vest_white":{"ax":236,"ay":440,"blink":{"dur":[0.12,0.3],"eyeFixed":[[140,196,171,209,5],[203,188,241,205,-14.6]],"gap":[2,6],"mode":"auto","userEdited":true},"microMotion":{"amp":3,"angle":12.1,"box":[0.038,0.8,0.476,0.99],"enabled":true,"mode":"nod","period":3.6},"s":0.88,"userEdited":true}},
  sniff: {"std_black":{"ax":212,"ay":392,"s":1.07,"userEdited":true},"summer_barefoot":{"ax":204,"ay":393,"s":1.07,"userEdited":true},"summer_black_socks":{"ax":247,"ay":394,"s":1.07,"userEdited":true},"summer_white_inner":{"ax":226,"ay":395,"s":1.07,"userEdited":true},"summer_white_socks":{"ax":224,"ay":394,"blink":{"dur":[0.12,0.3],"eyeFixed":[[189,147,219,162,14],[237,155,256,171,13.8]],"gap":[2,6],"mode":"auto","userEdited":true},"s":1.07,"userEdited":true},"vest_white":{"ax":259,"ay":412,"blink":{"dur":[0.12,0.3],"eyeFixed":[[190,146,219,165,14],[238,155,256,173,23.6]],"gap":[2,6],"mode":"auto","userEdited":true},"s":1.07,"userEdited":true}},
  sitgrieve: {"summer_barefoot":{"blink":{"dur":[0.12,0.3],"eyeFixed":[[220,162,251,177,14.2],[271,167,287,181,3.4]],"gap":[2,6],"mode":"auto","userEdited":true},"userEdited":true},"summer_black_socks":{"ax":213,"ay":403,"s":1.06,"userEdited":true},"summer_white_socks":{"blink":{"dur":[0.12,0.3],"eyeFixed":[[220,162,252,177,8],[271,167,287,181,3.4]],"gap":[2,6],"mode":"auto","userEdited":true},"userEdited":true},"vest_black":{"ax":214,"ay":401,"blink":{"dur":[0.12,0.3],"eyeFixed":[[220,162,252,179,8],[271,167,288,182,3.4]],"gap":[2,6],"mode":"auto","userEdited":true},"microMotion":{"amp":3.5,"angle":0,"box":[0.12,0.789,0.88,0.99],"enabled":true,"mode":"nod","period":3.6},"s":1.06,"userEdited":true}},
  scratch: {"summer_barefoot":{"blink":{"dur":[0.12,0.3],"eyeFixed":[[220,163,252,178,11.9],[270,169,289,181,-0.3]],"gap":[2,6],"mode":"auto","userEdited":true},"userEdited":true},"summer_black_inner":{"microMotion":{"amp":3.5,"angle":-0.8,"box":[0.12,0.782,0.88,0.99],"enabled":true,"mode":"nod","period":3.6},"userEdited":true},"summer_black_socks":{"ax":206,"ay":399,"s":1.06,"userEdited":true},"summer_white_socks":{"microMotion":{"amp":3.5,"angle":-0.8,"box":[0.12,0.783,0.88,0.99],"enabled":true,"mode":"nod","period":3.6},"userEdited":true},"vest_black":{"blink":{"dur":[0.12,0.3],"eyeFixed":[[220,163,252,178,11.9],[270,168,289,183,-0.3]],"gap":[2,6],"mode":"auto","userEdited":true},"microMotion":{"amp":3.5,"angle":-0.8,"box":[0.12,0.784,0.88,0.99],"enabled":true,"mode":"nod","period":3.6},"userEdited":true},"vest_white":{"microMotion":{"amp":3.5,"angle":-0.8,"box":[0.12,0.782,0.88,0.99],"enabled":true,"mode":"nod","period":3.6},"userEdited":true}},
  footup: {"std_black":{"ax":168,"ay":366,"s":1.16,"userEdited":true},"std_white":{"ax":203,"ay":368,"s":1.16,"userEdited":true},"summer_barefoot":{"ax":171,"ay":370,"s":1.16,"userEdited":true},"summer_black_inner":{"ax":204,"ay":370,"s":1.16,"userEdited":true},"summer_black_socks":{"ax":205,"ay":370,"blink":{"dur":[0.12,0.3],"eyeFixed":[[138,113,168,130,-0.4],[187,121,208,139,19.7]],"gap":[2,6],"mode":"auto","userEdited":true},"s":1.16,"userEdited":true},"summer_white_inner":{"ax":201,"ay":366,"blink":{"dur":[0.12,0.3],"eyeFixed":[[137,114,167,129,4.3],[186,122,207,137,21.8]],"gap":[2,6],"mode":"auto","userEdited":true},"s":1.16,"userEdited":true},"summer_white_socks":{"ax":208,"ay":369,"s":1.16,"userEdited":true},"vest_black":{"ax":204,"ay":367,"s":1.16,"userEdited":true},"vest_white":{"ax":204,"ay":369,"s":1.16,"userEdited":true}},
  liechin: {"summer_barefoot":{"ax":303,"ay":349,"blink":{"dur":[0.12,0.3],"eyeFixed":[[495,124,527,151,28],[547,151,572,175,23]],"gap":[2,6],"mode":"auto","userEdited":true},"microMotion":{"amp":6,"angle":-0.6,"box":[0.105,0.526,0.309,0.712],"enabled":true,"mode":"sway","period":3},"s":0.99,"userEdited":true},"summer_black_inner":{"ax":303,"ay":348,"microMotion":{"amp":6,"angle":-0.6,"box":[0.105,0.526,0.312,0.708],"enabled":true,"mode":"sway","period":3},"s":0.99,"userEdited":true},"summer_black_socks":{"ax":301,"ay":348,"microMotion":{"amp":6,"angle":-0.6,"box":[0.105,0.534,0.309,0.709],"enabled":true,"mode":"sway","period":3},"s":0.99,"userEdited":true},"summer_white_inner":{"microMotion":{"amp":6,"angle":-0.6,"box":[0.105,0.526,0.309,0.709],"enabled":true,"mode":"sway","period":3},"userEdited":true},"summer_white_socks":{"ax":302,"ay":349,"microMotion":{"amp":6,"angle":-0.6,"box":[0.105,0.526,0.312,0.707],"enabled":true,"mode":"sway","period":3},"s":0.99,"userEdited":true},"vest_black":{"microMotion":{"amp":6,"angle":-0.6,"box":[0.105,0.526,0.309,0.709],"enabled":true,"mode":"sway","period":3},"userEdited":true},"vest_white":{"ax":303,"ay":350,"microMotion":{"amp":6,"angle":-0.6,"box":[0.105,0.526,0.309,0.704],"enabled":true,"mode":"sway","period":3},"s":0.99,"userEdited":true}},
  liehead: {"std_black":{"ax":302,"ay":343,"blink":{"dur":[0.12,0.3],"eyeFixed":[[502,174,534,203,25],[549,203,573,224,25]],"gap":[2,6],"mode":"auto","userEdited":true},"s":0.99,"userEdited":true},"std_white":{"ax":304,"ay":345,"blink":{"dur":[0.12,0.3],"eyeFixed":[[502,174,534,203,25],[549,201,573,224,25]],"gap":[2,6],"mode":"auto","userEdited":true},"s":0.99,"userEdited":true},"summer_barefoot":{"ax":303,"ay":345,"blink":{"dur":[0.12,0.3],"eyeFixed":[[502,174,534,203,25],[549,202,574,225,25]],"gap":[2,6],"mode":"auto","userEdited":true},"s":0.99,"userEdited":true},"summer_black_inner":{"ax":303,"ay":344,"blink":{"dur":[0.12,0.3],"eyeFixed":[[502,174,534,203,25],[549,203,573,224,25]],"gap":[2,6],"mode":"auto","userEdited":true},"s":0.99,"userEdited":true},"summer_black_socks":{"ax":305,"ay":343,"blink":{"dur":[0.12,0.3],"eyeFixed":[[505,174,531,203,25],[549,205,572,227,25]],"gap":[2,6],"mode":"auto","userEdited":true},"s":0.99,"userEdited":true},"summer_white_inner":{"ax":304,"ay":343,"blink":{"dur":[0.12,0.3],"eyeFixed":[[502,174,534,203,25],[549,201,574,225,25]],"gap":[2,6],"mode":"auto","userEdited":true},"s":0.99,"userEdited":true},"summer_white_socks":{"ax":304,"ay":344,"blink":{"dur":[0.12,0.3],"eyeFixed":[[504,175,534,204,25],[549,203,573,226,25]],"gap":[2,6],"mode":"auto","userEdited":true},"s":0.99,"userEdited":true},"vest_black":{"ax":302,"ay":346,"blink":{"dur":[0.12,0.3],"eyeFixed":[[502,174,534,203,25],[549,203,573,224,25]],"gap":[2,6],"mode":"auto","userEdited":true},"s":0.99,"userEdited":true},"vest_white":{"ax":306,"ay":344,"blink":{"dur":[0.12,0.3],"eyeFixed":[[502,172,534,203,26],[549,203,573,224,26]],"gap":[2,6],"mode":"auto","userEdited":true},"s":0.99,"userEdited":true}},
  lieknee: {"std_black":{"microMotion":{"amp":6,"angle":20,"box":[0.63,0.476,0.707,0.758],"enabled":true,"mode":"sway","period":3},"userEdited":true},"std_white":{"blink":{"dur":[0.12,0.3],"eyeFixed":[[470,76,494,106,24],[518,99,550,129,24]],"gap":[2,6],"mode":"auto","userEdited":true},"userEdited":true},"summer_barefoot":{"ax":302,"ay":378,"microMotion":{"enabled":false},"s":0.98,"userEdited":true},"summer_black_inner":{"microMotion":{"amp":6,"angle":0,"box":[0.007,0.573,0.227,1],"enabled":true,"mode":"sway","period":3},"userEdited":true},"summer_white_socks":{"blink":{"dur":[0.12,0.3],"eyeFixed":[[471,74,495,102,23],[520,97,553,125,23]],"gap":[2,6],"mode":"auto","userEdited":true},"microMotion":{"enabled":false},"userEdited":true},"vest_white":{"blink":{"dur":[0.12,0.3],"eyeFixed":[[471,76,495,106,23],[519,98,552,129,23]],"gap":[2,6],"mode":"auto","userEdited":true},"userEdited":true}},
  typing: {"std_black":{"ax":165,"ay":377,"microMotion":{"amp":4.5,"angle":5.2,"box":[0.095,0.746,0.67,0.969],"enabled":true,"mode":"sway","period":2.4},"s":1.07,"userEdited":true},"std_white":{"ax":164,"ay":374,"microMotion":{"amp":4.5,"angle":5.2,"box":[0.065,0.742,0.712,0.969],"enabled":true,"mode":"sway","period":2.4},"s":1.07,"userEdited":true},"summer_barefoot":{"microMotion":{"amp":4.5,"angle":5.2,"box":[0.083,0.741,0.716,0.969],"enabled":true,"mode":"sway","period":2.4},"userEdited":true},"summer_black_inner":{"microMotion":{"amp":4.5,"angle":5.2,"box":[0.085,0.736,0.696,0.969],"enabled":true,"mode":"sway","period":2.4},"userEdited":true},"summer_black_socks":{"blink":{"eyeFixed":[[99,159,128,180,7.2],[153,154,187,177,-8.5]],"mode":"auto","userEdited":true},"microMotion":{"amp":4.5,"angle":5.2,"box":[0.042,0.74,0.728,0.969],"enabled":true,"mode":"sway","period":2.4},"userEdited":true},"summer_white_inner":{"ax":166,"ay":375,"s":1.07,"userEdited":true},"summer_white_socks":{"ax":168,"ay":373,"blink":{"eyeFixed":[[99,159,127,178,7.2],[153,156,187,176,-8.5]],"mode":"auto","userEdited":true},"microMotion":{"amp":4.5,"angle":5.2,"box":[0.086,0.731,0.7,0.969],"enabled":true,"mode":"sway","period":2.4},"s":1.07,"userEdited":true},"vest_black":{"microMotion":{"amp":4.5,"angle":5.2,"box":[0.094,0.745,0.725,0.971],"enabled":true,"mode":"sway","period":2.4},"userEdited":true},"vest_white":{"blink":{"eyeFixed":[[98,161,130,182,7.2],[155,158,189,179,-8.5]],"mode":"auto","userEdited":true},"microMotion":{"amp":4.5,"angle":5.2,"box":[0.093,0.741,0.727,0.966],"enabled":true,"mode":"sway","period":2.4},"userEdited":true}},
  shy: {"std_black":{"microMotion":{"amp":4.5,"angle":0,"box":[0.2,0.776,0.88,0.99],"enabled":true,"mode":"sway","period":3},"userEdited":true},"std_white":{"microMotion":{"amp":4.5,"angle":0,"box":[0.2,0.773,0.921,0.99],"enabled":true,"mode":"sway","period":3},"userEdited":true},"summer_barefoot":{"microMotion":{"amp":4.5,"angle":0,"box":[0.2,0.78,0.88,0.99],"enabled":true,"mode":"sway","period":3},"userEdited":true},"summer_black_inner":{"blink":{"eyeFixed":[[191,130,228,150],[253,128,275,149]],"mode":"auto","userEdited":true},"microMotion":{"amp":4.5,"angle":0,"box":[0.2,0.769,0.927,0.99],"enabled":true,"mode":"sway","period":3},"userEdited":true},"summer_black_socks":{"blink":{"eyeFixed":[[191,127,227,150],[249,125,273,149]],"mode":"auto","userEdited":true},"microMotion":{"amp":4.5,"angle":0,"box":[0.2,0.772,0.925,0.99],"enabled":true,"mode":"sway","period":3},"userEdited":true},"summer_white_inner":{"blink":{"eyeFixed":[[191,127,224,150],[250,124,271,149]],"mode":"auto","userEdited":true},"microMotion":{"amp":4.5,"angle":0,"box":[0.2,0.771,0.921,0.99],"enabled":true,"mode":"sway","period":3},"userEdited":true},"summer_white_socks":{"ax":209,"ay":388,"s":1,"userEdited":true},"vest_black":{"microMotion":{"amp":4.5,"angle":0,"box":[0.2,0.776,0.912,0.99],"enabled":true,"mode":"sway","period":3},"userEdited":true},"vest_white":{"ax":209,"ay":388,"blink":{"eyeFixed":[[191,130,226,154],[249,128,271,153]],"mode":"auto","userEdited":true},"microMotion":{"amp":4.5,"angle":0,"box":[0.226,0.76,0.906,0.988],"enabled":true,"mode":"sway","period":3},"s":1.03,"userEdited":true}},
  struggle: {"std_black":{"ax":171,"ay":293,"grabPoint":{"x":165,"y":8},"s":1.26},"std_white":{"ax":125,"ay":291,"grabPoint":{"x":166,"y":10},"s":1.26,"userEdited":true},"summer_barefoot":{"ax":193,"ay":334,"blink":{"mode":"off","userEdited":true},"s":1.2,"userEdited":true},"summer_black_inner":{"ax":203,"ay":336,"s":1.2,"userEdited":true},"summer_black_socks":{"ax":197,"ay":327,"s":1.2,"userEdited":true},"summer_white_inner":{"ax":195,"ay":325,"grabPoint":{"x":116,"y":84},"s":1.2,"userEdited":true},"summer_white_socks":{"ax":193,"ay":320,"s":1.2,"userEdited":true},"vest_black":{"ax":167,"ay":288,"grabPoint":{"x":167,"y":12},"s":1.26,"userEdited":true},"vest_white":{"ax":157,"ay":290,"grabPoint":{"x":168,"y":11},"s":1.26,"userEdited":true}},
  fall: {"std_black":{"blink":{"mode":"off","userEdited":true},"userEdited":true},"std_white":{"blink":{"mode":"off","userEdited":true},"userEdited":true},"summer_barefoot":{"blink":{"dur":null,"gap":null,"mode":"off","userEdited":true},"microMotion":{"amp":6,"angle":0,"box":[0.216,0.689,0.668,1],"enabled":true,"mode":"sway","period":3},"userEdited":true},"summer_black_inner":{"blink":{"mode":"off","userEdited":true},"userEdited":true},"summer_black_socks":{"blink":{"mode":"off","userEdited":true},"userEdited":true},"summer_white_inner":{"blink":{"mode":"off","userEdited":true},"userEdited":true},"summer_white_socks":{"blink":{"mode":"off","userEdited":true},"userEdited":true},"vest_black":{"blink":{"mode":"off","userEdited":true},"userEdited":true},"vest_white":{"blink":{"mode":"off","userEdited":true},"userEdited":true}},
  tumble: {"std_white":{"blink":{"mode":"off","userEdited":true},"userEdited":true},"summer_barefoot":{"blink":{"dur":null,"gap":null,"mode":"off","userEdited":true},"microMotion":{"amp":6,"angle":0,"box":[0,0,0.41,1],"enabled":true,"mode":"nod","period":3},"userEdited":true},"summer_black_inner":{"blink":{"mode":"off","userEdited":true},"userEdited":true},"summer_black_socks":{"blink":{"mode":"off","userEdited":true},"userEdited":true},"summer_white_inner":{"blink":{"mode":"off","userEdited":true},"userEdited":true},"summer_white_socks":{"blink":{"mode":"off","userEdited":true},"userEdited":true},"vest_black":{"blink":{"mode":"off","userEdited":true},"userEdited":true},"vest_white":{"blink":{"mode":"off","userEdited":true},"userEdited":true}},
  sign: {"std_black":{"ax":195,"ay":380,"microMotion":{"amp":4.5,"angle":0,"box":[0.16,0.741,0.86,0.99],"enabled":true,"mode":"sway","period":3},"s":1.14,"userEdited":true},"std_white":{"microMotion":{"amp":4.5,"angle":0,"box":[0.16,0.745,0.86,0.99],"enabled":true,"mode":"sway","period":3},"userEdited":true},"summer_barefoot":{"microMotion":{"amp":4.5,"angle":0,"box":[0.16,0.746,0.86,0.99],"enabled":true,"mode":"sway","period":3},"userEdited":true},"summer_black_inner":{"ax":200,"ay":381,"microMotion":{"amp":4.5,"angle":0,"box":[0.16,0.748,0.86,0.99],"enabled":true,"mode":"sway","period":3},"s":1.14,"userEdited":true},"summer_black_socks":{"microMotion":{"amp":4.5,"angle":0,"box":[0.16,0.745,0.86,0.99],"enabled":true,"mode":"sway","period":3},"userEdited":true},"summer_white_inner":{"microMotion":{"amp":4.5,"angle":0,"box":[0.16,0.744,0.86,0.99],"enabled":true,"mode":"sway","period":3},"userEdited":true},"summer_white_socks":{"microMotion":{"amp":4.5,"angle":0,"box":[0.16,0.744,0.86,0.99],"enabled":true,"mode":"sway","period":3},"userEdited":true},"vest_black":{"microMotion":{"amp":4.5,"angle":0,"box":[0.16,0.753,0.86,0.99],"enabled":true,"mode":"sway","period":3},"userEdited":true},"vest_white":{"microMotion":{"amp":4.5,"angle":0,"box":[0.16,0.75,0.86,0.99],"enabled":true,"mode":"sway","period":3},"userEdited":true}},
  sock: {"std_black":{"ax":268,"ay":345,"frames":[null,{"ax":193,"ay":345,"s":1.15},{"ax":250,"ay":350,"s":1.12},{"ax":162,"ay":344,"s":1.26},{"ax":176,"ay":330,"s":1.12}],"s":1.12,"userEdited":true},"std_white":{"ax":265,"ay":348,"frames":[null,{"ax":191,"ay":346,"s":1.15},null,{"ax":161,"ay":342,"s":1.26},{"ax":175,"ay":327,"s":1.12}],"s":1.12,"userEdited":true},"summer_barefoot":{"ax":272,"ay":348,"frames":[null,{"ax":192,"ay":343,"s":1.2},{"ax":248,"ay":351,"s":1.16},{"ax":164,"ay":344,"s":1.26},{"ax":193,"ay":333,"s":1.12}],"s":1.12,"userEdited":true},"summer_black_inner":{"ax":269,"ay":347,"blink":{"mode":"off","userEdited":true},"frames":[null,{"ax":197,"ay":346,"s":1.15},{"ax":254,"ay":352,"s":1.12},{"ax":163,"ay":345,"s":1.26},{"ax":194,"ay":331,"s":1.12}],"microMotion":{"enabled":false},"s":1.12,"userEdited":true},"summer_black_socks":{"ax":272,"ay":350,"blink":{"mode":"off","userEdited":true},"frames":[null,{"ax":193,"ay":346,"s":1.15},{"ax":250,"ay":349,"s":1.12},{"ax":161,"ay":348,"s":1.26},{"ax":185,"ay":333,"s":1.12}],"microMotion":{"enabled":false},"s":1.12,"userEdited":true},"summer_white_inner":{"ax":270,"ay":347,"blink":{"mode":"off","userEdited":true},"frames":[null,{"ax":194,"ay":346,"s":1.15},{"ax":245,"ay":351,"s":1.12},{"ax":162,"ay":347,"s":1.26},{"ax":188,"ay":334,"s":1.12}],"microMotion":{"enabled":false},"s":1.12,"userEdited":true},"summer_white_socks":{"ax":272,"ay":346,"blink":{"mode":"off","userEdited":true},"frames":[null,{"ax":192,"ay":344,"s":1.15},{"ax":251,"ay":349,"s":1.12},{"ax":161,"ay":342,"s":1.23},{"ax":185,"ay":331,"s":1.12}],"microMotion":{"enabled":false},"s":1.12,"userEdited":true},"vest_black":{"ax":272,"ay":348,"blink":{"mode":"off","userEdited":true},"frames":[null,{"ax":197,"ay":348,"s":1.15},{"ax":250,"ay":351,"s":1.12},{"ax":163,"ay":346,"s":1.26},{"ax":188,"ay":336,"s":1.12}],"microMotion":{"enabled":false},"s":1.12,"userEdited":true},"vest_white":{"ax":274,"ay":349,"blink":{"mode":"off","userEdited":true},"frames":[null,{"ax":198,"ay":348,"s":1.15},{"ax":249,"ay":350,"s":1.12},{"ax":162,"ay":347,"s":1.26},{"ax":192,"ay":335,"s":1.12}],"microMotion":{"enabled":false},"s":1.12,"userEdited":true}},
  music: {"summer_barefoot":{"blink":{"mode":"off","userEdited":true},"microMotion":{"enabled":false},"userEdited":true}}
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
    version: '2.3.0-5-Dev.33',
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
        fixedSocks: !!v.fixedSocks,
        // 变体专属缩略图：往返保留，外观卡片优先用它而非根目录 avatar
        ...(typeof v.thumb === 'string' && v.thumb ? { thumb: v.thumb.replace(/\\/g, '/') } : {}),
        ...(typeof v.avatar === 'string' && v.avatar ? { avatar: v.avatar.replace(/\\/g, '/') } : {})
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
            : null,
          ...(f.noLegacyRef ? { noLegacyRef: true } : {}),
          // coordSpace 可写在帧/动作/清单任一层，帧级最优先；下放后引擎无需改调用即可生效
          ...((f.coordSpace ?? a.coordSpace ?? src.coordSpace) !== undefined
              && (f.coordSpace ?? a.coordSpace ?? src.coordSpace) !== null
            ? { coordSpace: (typeof (f.coordSpace ?? a.coordSpace ?? src.coordSpace) === 'object'
                ? JSON.parse(JSON.stringify(f.coordSpace ?? a.coordSpace ?? src.coordSpace))
                : (f.coordSpace ?? a.coordSpace ?? src.coordSpace)) } : {}),
          ...(Number.isFinite(Number(f.rot)) && Number(f.rot) ? { rot: Number(f.rot) } : {}),
          ...(f.flipX ? { flipX: true } : {}),
          ...(f.flipY ? { flipY: true } : {}),
          ...((f.allowCrop ?? a.allowCrop) ? { allowCrop: true } : {})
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
      skinOverrides,
      ...(a.coordSpace !== undefined && a.coordSpace !== null
        ? { coordSpace: (typeof a.coordSpace === 'object'
            ? JSON.parse(JSON.stringify(a.coordSpace)) : a.coordSpace) } : {}),
      ...(typeof a.thumb === 'string' && a.thumb ? { thumb: a.thumb.replace(/\\/g, '/') } : {})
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
  // 动作排序/循环随包走（与角色助手导出字段 actionOrder/loop 对齐，兼容 action_order）：
  // 只保留仍存在的动作并去重，往返不丢；导入时由面板写入对应角色状态。
  const cleanIdList = list => (Array.isArray(list) ? list : [])
    .map(x => String(x || '').trim())
    .filter((x, i, arr) => x && actionMap.has(x) && arr.indexOf(x) === i);
  const actionOrder = cleanIdList(
    Array.isArray(src.actionOrder) ? src.actionOrder : src.action_order);
  const manifestLoop = cleanIdList(src.loop);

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
    canvas: { width, height, anchorX, anchorY, headTopY, feetY },
    variants,
    bindings,
    actions,
    ...(actionOrder.length ? { actionOrder } : {}),
    ...(manifestLoop.length ? { loop: manifestLoop } : {}),
    ...(src.coordSpace !== undefined && src.coordSpace !== null
      ? { coordSpace: (typeof src.coordSpace === 'object'
          ? JSON.parse(JSON.stringify(src.coordSpace)) : src.coordSpace) } : {}),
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
    const bundled = joinUrl(assetRoot, `${dir}/${clean}`);
    if (!out.includes(bundled)) out.push(bundled);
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
  // 变体优先：该变体的 thumb、再默认动作首帧（按变体目录解析），
  // 根目录 avatar 只作兜底——旧包 avatar 常是某一套服装的图，
  // 拿它当所有变体缩略图会让全部卡片显示同一套（如正装黑袜）。
  const variant = (charSpec.variants || []).find(v => v.id === variantId);
  if (variant) { pushAll(variant.thumb); pushAll(variant.avatar); }
  const defAct = (charSpec.actionMap && charSpec.defaultAction && charSpec.actionMap.get(charSpec.defaultAction))
    || (charSpec.actions && charSpec.actions[0]);
  if (defAct && defAct.frames && defAct.frames[0]) {
    pushAll(defAct.frames[0].file);
  }
  pushAll(charSpec.avatar);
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
