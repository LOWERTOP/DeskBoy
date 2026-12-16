// 配置与动作定义：与旧版 pet.ini 完全兼容（单文件、可迁移）
// 统一动作画布与“着地/屁股”定位基准（所有动作切换、拖拽放手均以 (anchorX, anchorY) 落坐对齐）
export const POSE_CANVAS = { W: 600, H: 712, anchorX: 284, anchorY: 496 };
// 被拎起（struggle）时捏起尖端/抓点在原图中的精确坐标，拖拽时锁定跟随鼠标
export const STRUGGLE_GRAB = { x: 169, y: 6 };
// 全部 9 套皮肤 struggle 抓取点（正装衣领、背心尖端、白内后腰、清凉头顶发梢）
export const STRUGGLE_GRAB_BY_SKIN = {
  std_black: { x: 169, y: 6 },
  std_white: { x: 169, y: 6 },
  vest_black: { x: 166, y: 5 },
  vest_white: { x: 166, y: 5 },
  summer_black_socks: { x: 196, y: 12 },
  summer_white_socks: { x: 196, y: 12 },
  summer_black_inner: { x: 196, y: 12 },
  summer_white_inner: { x: 105, y: 82 },
  summer_barefoot: { x: 196, y: 12 }
};
// 按皮肤覆盖落位锚点：清凉系 struggle 为正面直立姿态，裆部下缘与正装/背心斜身姿态不同
export const POSE_LAYOUT_BY_SKIN = {
  struggle: {
    std_black: { ax: 152, ay: 298, s: 1.10 },
    std_white: { ax: 152, ay: 298, s: 1.10 },
    vest_black: { ax: 152, ay: 298, s: 1.10 },
    vest_white: { ax: 152, ay: 298, s: 1.10 },
    summer_black_socks: { ax: 192, ay: 325, s: 1.05 },
    summer_white_socks: { ax: 195, ay: 325, s: 1.05 },
    summer_black_inner: { ax: 196, ay: 333, s: 1.05 },
    summer_white_inner: { ax: 198, ay: 329, s: 1.05 },
    summer_barefoot: { ax: 198, ay: 329, s: 1.05 }
  }
};
export const HIP_RATIO = POSE_CANVAS.anchorY / POSE_CANVAS.H;
export const DEFAULT_SCALE = 0.3;
export const SCALE_MIN = 0.15;
export const SCALE_MAX = 4.0;
export const DWELL = [8, 20];
export const FPS = 30;

// 各动作原图像素坐标系下的“着地/屁股”定位锚点 (ax, ay) 及等比例体型校正系数 s
export const POSE_LAYOUT = {
  glance:   { ax: 184, ay: 390, s: 1.00 },
  doze:     { ax: 165, ay: 390, s: 1.00 },
  sad:      { ax: 165, ay: 392, s: 0.97 },
  phone:    { ax: 168, ay: 368, s: 0.97 },
  bored:    { ax: 168, ay: 368, s: 0.98 },
  blank:    { ax: 162, ay: 366, s: 1.00 },
  surprise: { ax: 173, ay: 366, s: 0.92 },
  stretch:  { ax: 152, ay: 375, s: 1.05 }, // 举手帧按躯干宽/头顶-锚点距校正，与坐姿体型一致
  yawn:     { ax: 163, ay: 364, s: 0.98 },
  laugh:    { ax: 180, ay: 386, s: 1.02 },
  laugh2:   { ax: 175, ay: 385, s: 1.00 },
  typing:   { ax: 165, ay: 370, s: 1.00 },
  shy:      { ax: 203, ay: 392, s: 1.00 },
  struggle: { ax: 152, ay: 298, s: 1.10 },
  fall:     { ax: 160, ay: 352, s: 1.05 },
  tumble:   { ax: 215, ay: 166, s: 1.05 },
  sign:     { ax: 195, ay: 383, s: 1.00 },
  sock1:    { ax: 258, ay: 352, s: 1.03 },
  sock2:    { ax: 188, ay: 350, s: 1.05 },
  sock3:    { ax: 243, ay: 354, s: 1.12 },
  sock4:    { ax: 158, ay: 352, s: 1.00 },
  sock5:    { ax: 171, ay: 340, s: 1.02 },
  music:    { ax: 199, ay: 408, s: 0.98 },
  music2:   { ax: 199, ay: 409, s: 0.98 },
  music3:   { ax: 200, ay: 410, s: 0.98 },
  huglegs:  { ax: 244, ay: 442, s: 0.88 }, // 锚点=裆部下方（先生示例图蓝色十字换算，426x525基准）
  // 新增委屈四动作（426x525基准）：锚点=裆部下方/短裤下缘，坐任务栏时臀部贴边、双脚自然垂下不悬空
  sniff:    { ax: 248, ay: 416, s: 1.00 },
  sitgrieve:{ ax: 212, ay: 398, s: 1.00 },
  scratch:  { ax: 212, ay: 398, s: 1.00 },
  footup:   { ax: 207, ay: 383, s: 1.08 },
  // 新增侧卧三动作（640x400基准）：托腮/撑头锚点上移至内裤与上身交接下边缘（先生2026-12-15），下侧大腿/手臂垂到任务栏前；扶膝锚点在内裤与大腿交接下边缘（先生2026-12-15补充）
  liechin:  { ax: 332, ay: 363, s: 0.88 },
  liehead:  { ax: 332, ay: 359, s: 0.88 },
  lieknee:  { ax: 332, ay: 370, s: 0.88 }
};

// 动作：键名 → 素材前缀
export const FILES = [
  ['glance', 'e444b9ae'], ['doze', 'e1abd8e0'], ['sad', '090bc39e'],
  ['phone', '37f477e0'], ['bored', '1664efa8'], ['blank', 'e5af3c2c'],
  ['surprise', '09f322d8'], ['stretch', 'c0613087'], ['yawn', '260bbadc'],
  ['laugh', '51eae148'], ['laugh2', 'd92d4e0e'], ['typing', 'typing'],
  ['shy', 'shy'], ['struggle', 'struggle'], ['fall', 'fall'],
  ['tumble', 'tumble'], ['sign', 'sign'],
  ['sock1', 'sock1'], ['sock2', 'sock2'], ['sock3', 'sock3'],
  ['sock4', 'sock4'], ['sock5', 'sock5'],
  ['music', 'hp1'], ['music2', 'hp2'], ['music3', 'hp3'],
  ['huglegs', 'huglegs'], ['sniff', 'sniff'], ['sitgrieve', 'sitgrieve'],
  ['scratch', 'scratch'], ['footup', 'footup'],
  ['liechin', 'liechin'], ['liehead', 'liehead'], ['lieknee', 'lieknee']
];

// 动作顺序：常规动作在前，触发动作（NO_LOOP）统一排在最后
export const ACTIONS = [
  ['glance', '张望'], ['doze', '犯困托腮'], ['sad', '睡着'],
  ['phone', '玩手机'], ['bored', '刺眼'], ['blank', '发呆'],
  ['surprise', '惊讶'], ['stretch', '伸懒腰'], ['yawn', '打哈欠'],
  ['laugh', '开心大笑'], ['laugh2', '开心大笑 B'],
  ['huglegs', '委屈抱腿'], ['sniff', '闻袜委屈'],
  ['sitgrieve', '委屈静坐'], ['scratch', '挠头委屈'], ['footup', '抬脚委屈'],
  ['liechin', '侧卧托腮'], ['liehead', '侧卧撑头'], ['lieknee', '侧卧扶膝'],
  ['typing', '敲键盘'], ['shy', '害羞挠头'], ['struggle', '被拎起挣扎'],
  ['fall', '松手飞出'], ['tumble', '落地翻滚'], ['sign', '举牌提醒'],
  ['sock', '扔袜子'], ['music', '戴耳机听歌']
];

export const NO_LOOP = ['typing', 'shy', 'struggle', 'fall', 'tumble', 'sign',
  'sock', 'sock1', 'sock2', 'sock3', 'sock4', 'sock5', 'music', 'music2', 'music3'];
export const ONESHOT = ['laugh', 'surprise', 'yawn', 'stretch'];
// 服装（皮肤）：每个选项对应一套完整素材目录，袜子颜色直接画在素材里
export const SKINS = [
  ['std_black', '正装 · 黑袜'], ['std_white', '正装 · 白袜'],
  ['vest_black', '背心 · 黑袜'], ['vest_white', '背心 · 白袜'],
  ['summer_black_socks', '清凉 · 黑袜'], ['summer_white_socks', '清凉 · 白袜'],
  ['summer_black_inner', '清凉 · 黑内'], ['summer_white_inner', '清凉 · 白内'],
  ['summer_barefoot', '清凉 · 光脚']
];
export const SKIN_DIRS = {
  std_black: 'standard/black_socks',
  std_white: 'standard/white_socks',
  vest_black: 'vest/black_socks',
  vest_white: 'vest/white_socks',
  summer_black_socks: 'summer/P_black_socks',
  summer_white_socks: 'summer/P_white_socks',
  summer_black_inner: 'summer/S_black_inner',
  summer_white_inner: 'summer/S_white_inner',
  summer_barefoot: 'summer/S_barefoot'
};
export const DEFAULT_SKIN = 'std_black';

// 各帧素材的基准像素尺寸：POSE_LAYOUT / EYE_COARSE / EYE_FIXED 都以该坐标系标注。
// 换装素材若尺寸不同（如高清短裤版），加载时会先等比缩回基准，锚点与眨眼合成无需另行适配
export const POSE_REF = {
  glance: [356, 518], doze: [330, 518], sad: [337, 518], phone: [344, 518],
  bored: [353, 518], blank: [337, 518], surprise: [383, 518], stretch: [340, 518],
  yawn: [364, 518], laugh: [471, 517], laugh2: [471, 517], typing: [344, 518],
  shy: [373, 518], struggle: [391, 441], fall: [297, 520], tumble: [472, 221],
  sign: [394, 525],
  sock1: [426, 517], sock2: [426, 517], sock3: [426, 517],
  sock4: [394, 525], sock5: [394, 525],
  music: [412, 525], music2: [412, 525], music3: [412, 525],
  huglegs: [426, 525], sniff: [426, 525], sitgrieve: [426, 525],
  scratch: [426, 525], footup: [426, 525],
  liechin: [640, 400], liehead: [640, 400], lieknee: [640, 400]
};

// 睁眼动作的精确眼位 OBB（原帧像素坐标，与 POSE_REF 同坐标系，支持可选旋转角 [x0,y0,x1,y1,deg]）：
// 全部 26 个睁眼静态帧均已按 9 套皮肤逐帧校准并覆盖闭合角度（sad/bored/stretch/yawn/laugh/laugh2/sign 本身闭眼）。
export const EYE_COARSE = {};
export const EYE_FIXED = {
  glance: [[179, 123, 209, 143, -6], [232, 121, 248, 142, 6]],
  doze: [[119, 146, 156, 162, -4], [185, 143, 218, 159]],
  phone: [[99, 150, 127, 168, 7], [145, 145, 178, 165, -1]],
  blank: [[160, 106, 189, 125, 23], [212, 130, 247, 149, 25]],
  surprise: [[132, 118, 162, 146], [191, 120, 223, 148, 5]],
  typing: [[88, 162, 117, 183, -4], [140, 158, 174, 179, -4]],
  shy: [[191, 130, 227, 154], [251, 128, 276, 153]],
  struggle: [[274, 68, 300, 86, 42], [303, 92, 330, 113, 42]],
  fall: [[75, 112, 102, 135, -9], [111, 106, 139, 129, -9]],
  tumble: [[381, 84, 405, 102, 15], [415, 93, 426, 108, 15]],
  sock1: [[190, 130, 221, 152, -3], [241, 128, 272, 150, -3]],
  sock2: [[187, 94, 215, 119], [237, 95, 266, 121]],
  sock3: [[207, 111, 236, 134], [254, 108, 282, 132]],
  sock4: [[169, 118, 192, 133, -10], [207, 110, 233, 127, -10]],
  sock5: [[99, 71, 130, 96], [146, 71, 172, 96]],
  music: [[116, 114, 139, 139, 22], [157, 130, 192, 161, 22]],
  music2: [[155, 131, 189, 155], [216, 132, 249, 157]],
  music3: [[191, 126, 226, 150], [249, 124, 272, 149]],
  huglegs: [[141, 198, 170, 209, 10], [203, 192, 241, 205, -10]],
  sniff: [[189, 148, 218, 162, 8], [238, 157, 257, 171, 4]],
  sitgrieve: [[223, 164, 252, 177, 5], [271, 168, 289, 180, -6]],
  scratch: [[221, 165, 252, 178, 4], [271, 169, 290, 181, -6]],
  footup: [[139, 114, 166, 129, -3], [187, 122, 206, 137, 13]],
  // 侧卧三动作：双眼同角，角 = 四眼角连线（面部水平线）方向，闭眼线四端点共线
  liechin: [[495, 124, 526, 148, 28], [548, 149, 571, 174, 28]],
  liehead: [[505, 175, 532, 200, 33], [550, 203, 571, 227, 33]],
  lieknee: [[471, 78, 495, 104, 24], [520, 100, 550, 128, 24]]
};

const _VEST_AND_SUMMER = [
  'vest_black', 'vest_white',
  'summer_black_socks', 'summer_white_socks',
  'summer_black_inner', 'summer_white_inner', 'summer_barefoot'
];
const _ALL_SUMMER = [
  'summer_black_socks', 'summer_white_socks',
  'summer_black_inner', 'summer_white_inner', 'summer_barefoot'
];
const _mapSkins = (skins, val) => Object.fromEntries(skins.map(s => [s, val]));

// 按皮肤覆盖精确眼位（跨皮肤头位/体型偏移动作已全部对齐；未列出的皮肤沿用 EYE_FIXED）
export const EYE_FIXED_BY_SKIN = {
  glance: {
    std_black: [[188, 121, 218, 142, -6], [240, 120, 255, 140, 6]],
    std_white: [[188, 121, 218, 142, -6], [240, 120, 255, 140, 6]],
    vest_black: [[184, 122, 214, 143, -6], [236, 122, 252, 142, 6]],
    vest_white: [[183, 123, 214, 143, -6], [238, 122, 252, 141, 6]],
    summer_white_socks: [[177, 123, 208, 144, -6], [230, 121, 245, 142, 6]],
    summer_black_inner: [[177, 123, 207, 144, -6], [230, 121, 245, 142, 6]],
    summer_white_inner: [[177, 123, 207, 144, -6], [230, 121, 245, 142, 6]],
    summer_barefoot: [[176, 122, 206, 143, -6], [229, 120, 244, 141, 6]]
  },
  doze: {
    std_black: [[125, 149, 163, 165, -4], [192, 146, 226, 162]],
    std_white: [[125, 149, 163, 165, -4], [192, 146, 226, 162]],
    vest_black: [[115, 150, 155, 166, -4], [186, 148, 221, 164]],
    vest_white: [[115, 150, 155, 166, -4], [186, 147, 221, 164]],
    summer_black_socks: [[119, 143, 156, 159, -4], [185, 140, 218, 156]],
    summer_white_socks: [[119, 143, 156, 159, -4], [185, 140, 218, 156]],
    summer_black_inner: [[117, 146, 155, 162, -4], [183, 143, 217, 159]],
    summer_white_inner: [[119, 143, 156, 159, -4], [185, 140, 218, 156]]
  },
  phone: {
    std_black: [[87, 150, 118, 168, 7], [137, 145, 170, 165, -1]],
    std_white: [[87, 150, 118, 168, 7], [137, 145, 170, 165, -1]],
    vest_black: [[99, 150, 127, 168, 7], [146, 145, 179, 168, -1]],
    vest_white: [[99, 150, 127, 168, 7], [146, 145, 179, 168, -1]],
    summer_black_socks: [[99, 150, 123, 168, 7], [145, 145, 178, 165, -1]],
    summer_black_inner: [[105, 155, 127, 169, 7], [145, 145, 178, 165, -1]]
  },
  blank: {
    std_black: [[160, 107, 189, 127, 23], [212, 131, 246, 151, 25]],
    std_white: [[160, 107, 189, 127, 23], [212, 131, 246, 151, 25]],
    vest_black: [[159, 107, 188, 127, 23], [210, 133, 245, 152, 25]],
    vest_white: [[158, 107, 188, 127, 23], [210, 133, 245, 152, 25]],
    summer_black_socks: [[160, 104, 190, 124, 23], [213, 128, 247, 148, 25]],
    summer_white_socks: [[160, 104, 190, 124, 23], [213, 128, 247, 148, 25]],
    summer_black_inner: [[160, 104, 189, 124, 23], [212, 129, 247, 148, 25]],
    summer_white_inner: [[160, 104, 190, 124, 23], [213, 128, 247, 148, 25]]
  },
  surprise: {
    summer_black_socks: [[141, 121, 163, 143], [191, 117, 223, 145, 5]],
    summer_white_socks: [[141, 121, 163, 143], [191, 117, 223, 145, 5]],
    summer_white_inner: [[141, 121, 163, 143], [191, 117, 223, 145, 5]]
  },
  huglegs: {
    std_black: [[186, 158, 217, 174, 10], [246, 162, 270, 178, -10]],
    std_white: [[188, 158, 217, 174, 10], [245, 162, 268, 178, -10]]
  },
  liechin: {
    std_black: [[495, 117, 525, 142, 28], [547, 143, 570, 168, 28]],
    std_white: [[495, 118, 525, 143, 27], [547, 143, 571, 168, 27]]
  },
  liehead: {
    vest_white: [[505, 173, 532, 200, 34], [550, 203, 571, 227, 34]]
  },
  lieknee: {
    std_black: [[469, 78, 493, 103, 24], [518, 100, 548, 127, 24]],
    std_white: [[470, 76, 494, 104, 25], [519, 100, 548, 128, 25]],
    summer_white_socks: [[471, 74, 495, 100, 24], [521, 97, 551, 124, 24]]
  },
  typing: {
    vest_black: [[93, 162, 122, 183, -4], [145, 159, 179, 180, -4]],
    vest_white: [[93, 162, 122, 183, -4], [145, 159, 179, 180, -4]],
    summer_black_socks: [[91, 160, 120, 181, -4], [143, 157, 177, 178, -4]],
    summer_white_socks: [[91, 160, 120, 181, -4], [143, 157, 177, 178, -4]],
    summer_black_inner: [[91, 160, 120, 181, -4], [143, 157, 177, 178, -4]],
    summer_white_inner: [[91, 160, 120, 181, -4], [143, 157, 177, 178, -4]],
    summer_barefoot: [[91, 160, 120, 181, -4], [143, 157, 177, 178, -4]]
  },
  shy: {
    summer_black_socks: [[191, 126, 227, 150], [251, 124, 276, 149]],
    summer_white_socks: [[191, 126, 227, 150], [251, 124, 276, 149]],
    summer_black_inner: [[191, 126, 227, 150], [251, 124, 276, 149]],
    summer_white_inner: [[191, 126, 227, 150], [251, 124, 276, 149]],
    summer_barefoot: [[191, 126, 227, 150], [251, 124, 276, 149]]
  },
  struggle: {
    summer_black_socks: [[186, 91, 217, 117, 6], [233, 96, 258, 122, 6]],
    summer_white_socks: [[184, 86, 217, 115, 4], [232, 91, 258, 119, 4]],
    summer_black_inner: [[190, 86, 222, 117], [237, 87, 264, 117]],
    summer_white_inner: [[183, 81, 219, 111, 2], [233, 84, 261, 112, 2]],
    summer_barefoot: [[175, 86, 210, 115, 4], [224, 89, 249, 117, 4]]
  },
  tumble: {
    vest_black: [[385, 82, 409, 100, 15], [418, 91, 429, 106, 15]],
    vest_white: [[385, 82, 409, 100, 15], [418, 91, 429, 106, 15]],
    summer_black_socks: [[385, 82, 409, 100, 15], [418, 91, 429, 106, 15]],
    summer_white_socks: [[385, 82, 409, 100, 15], [418, 91, 429, 106, 15]],
    summer_black_inner: [[385, 82, 409, 100, 15], [418, 91, 429, 106, 15]],
    summer_white_inner: [[385, 82, 409, 100, 15], [418, 91, 429, 106, 15]],
    summer_barefoot: [[385, 82, 409, 100, 15], [418, 91, 429, 106, 15]]
  },
  sock5: {
    vest_black: [[112, 70, 143, 95], [159, 70, 185, 95]],
    vest_white: [[112, 70, 143, 95], [159, 70, 185, 95]],
    summer_black_socks: [[112, 70, 143, 95], [159, 70, 185, 95]],
    summer_white_socks: [[112, 70, 143, 95], [159, 70, 185, 95]],
    summer_black_inner: [[114, 70, 145, 95], [161, 70, 187, 95]],
    summer_white_inner: [[114, 70, 145, 95], [161, 70, 187, 95]],
    summer_barefoot: [[114, 70, 145, 95], [161, 70, 187, 95]]
  }
};

// 坐姿小腿以下微动选区（归一化原图坐标 + 旋转角）：严格位于膝盖下方，不触碰大腿、短裤、手部或小腿以外区域
export const MICRO_MOTION = {
  glance:    { enabled: true, box: [0.16, 0.795, 0.88, 0.99], angle: 0,   mode: 'sway', amp: 4.5, period: 3.2 },
  doze:      { enabled: true, box: [0.16, 0.79,  0.88, 0.99], angle: 0,   mode: 'sway', amp: 4.0, period: 3.6 },
  sad:       { enabled: true, box: [0.16, 0.79,  0.88, 0.99], angle: 0,   mode: 'sway', amp: 3.0, period: 4.2 },
  phone:     { enabled: true, box: [0.12, 0.775, 0.82, 0.99], angle: 5,   mode: 'sway', amp: 4.5, period: 3.2 },
  bored:     { enabled: true, box: [0.12, 0.78,  0.80, 0.99], angle: 5,   mode: 'sway', amp: 4.0, period: 3.4 },
  blank:     { enabled: true, box: [0.09, 0.79,  0.76, 0.99], angle: 7,   mode: 'sway', amp: 4.0, period: 3.4 },
  surprise:  { enabled: true, box: [0.06, 0.77,  0.68, 0.99], angle: 6,   mode: 'sway', amp: 4.5, period: 2.8 },
  stretch:   { enabled: true, box: [0.10, 0.81,  0.70, 0.99], angle: 8,   mode: 'sway', amp: 4.0, period: 3.2 },
  yawn:      { enabled: true, box: [0.09, 0.79,  0.74, 0.99], angle: 8,   mode: 'sway', amp: 4.0, period: 3.4 },
  laugh:     { enabled: true, box: [0.16, 0.77,  0.74, 0.99], angle: 0,   mode: 'sway', amp: 5.0, period: 2.6 },
  laugh2:    { enabled: true, box: [0.16, 0.77,  0.74, 0.99], angle: 0,   mode: 'sway', amp: 5.0, period: 2.6 },
  typing:    { enabled: true, box: [0.12, 0.80,  0.80, 0.99], angle: 7,   mode: 'sway', amp: 4.5, period: 2.4 },
  shy:       { enabled: true, box: [0.20, 0.80,  0.88, 0.99], angle: 0,   mode: 'sway', amp: 4.5, period: 3.0 },
  sign:      { enabled: true, box: [0.16, 0.79,  0.86, 0.99], angle: 0,   mode: 'sway', amp: 4.5, period: 3.0 },
  music:     { enabled: true, box: [0.14, 0.80,  0.86, 0.99], angle: 0,   mode: 'sway', amp: 5.0, period: 2.4 },
  music2:    { enabled: true, box: [0.14, 0.80,  0.86, 0.99], angle: 0,   mode: 'sway', amp: 5.0, period: 2.4 },
  music3:    { enabled: true, box: [0.14, 0.80,  0.86, 0.99], angle: 0,   mode: 'sway', amp: 5.0, period: 2.4 },
  sock1:     { enabled: true, box: [0.26, 0.78,  0.88, 0.99], angle: 0,   mode: 'sway', amp: 4.0, period: 2.8 },
  sock2:     { enabled: true, box: [0.33, 0.78,  0.66, 0.99], angle: 0,   mode: 'sway', amp: 4.5, period: 2.8 },
  sock3:     { enabled: true, box: [0.34, 0.75,  0.86, 0.99], angle: 5,   mode: 'sway', amp: 4.5, period: 2.8 },
  sock4:     { enabled: true, box: [0.12, 0.77,  0.68, 0.99], angle: 5,   mode: 'sway', amp: 4.5, period: 2.8 },
  sock5:     { enabled: true, box: [0.20, 0.77,  0.72, 0.99], angle: 4,   mode: 'sway', amp: 4.5, period: 2.8 },
  sitgrieve: { enabled: true, box: [0.12, 0.785, 0.88, 0.99], angle: 0,   mode: 'sway', amp: 3.5, period: 3.6 },
  scratch:   { enabled: true, box: [0.12, 0.785, 0.88, 0.99], angle: 0,   mode: 'sway', amp: 3.5, period: 3.6 },
  sniff:     { enabled: true, box: [0.46, 0.83,  0.80, 0.99], angle: -42, mode: 'sway', amp: 3.5, period: 3.4 },
  footup:    { enabled: true, box: [0.16, 0.78,  0.48, 0.99], angle: -22, mode: 'sway', amp: 4.0, period: 3.2 },
  huglegs:   { enabled: true, box: [0.53, 0.85,  0.96, 0.99], angle: 0,   mode: 'sway', amp: 3.0, period: 3.6 }
};

export const MICRO_MOTION_BY_SKIN = {
  huglegs: _mapSkins(_VEST_AND_SUMMER, { enabled: true, box: [0.05, 0.82, 0.50, 0.99], angle: 0, mode: 'sway', amp: 3.0, period: 3.6 }),
  sock5:   _mapSkins(_VEST_AND_SUMMER, { enabled: true, box: [0.23, 0.77, 0.76, 0.99], angle: 4, mode: 'sway', amp: 4.5, period: 2.8 })
};

// 默认激活全部非触发动作（idle+oneshot，含新增委屈四动作）；触发动作（NO_LOOP）默认不进循环
export const DEFAULT_LOOP = ACTIONS.map(a => a[0]).filter(k => !NO_LOOP.includes(k));

export const DEFAULTS = {
  pet: {
    ver: 7, x: -1, y: -1, scale: DEFAULT_SCALE, hip: HIP_RATIO,
    character: 'dazhuang',
    follow: 0, pin: 0, seq: 0, key_log: 1, pin_topmost: 0,
    loop: DEFAULT_LOOP.slice(),
    action_order: ACTIONS.map(a => a[0]),
    hide_key: 'Ctrl+Alt+H', clip: 1, music: 1, remember: 1, right_click: 1,
    music_peak: 0.003, skin: DEFAULT_SKIN, sock_black: 1,
    action: 'glance', backlight: 30,
    autostart: 1, beta_update: 0,
    // 任务栏遮挡保护：桌宠与任务栏重叠时强制抬到任务栏之上
    taskbar_guard: 1,
    // 犯困 / 睡着时头顶飘 Z
    zzz: 1,
    // 吸附屏幕边缘偷看（漏出半个头）
    snap_edge: 0,
    // 新建文件夹时偷偷传送过来围观
    peek_folder: 0,
    // 按住鼠标出现圆环快捷菜单（默认关闭）
    ring_menu: 0,
    // 截图功能开关（默认关闭）与快捷键
    shot_enabled: 0,
    shot_key: 'Ctrl+Alt+S',
    // 桌面右键菜单「召唤大壮」
    summon_menu: 0,
    // 额外的大壮数量（0~5）
    instances: 0
  },
  stat: { date: '', touch: 0, keys: 0, secs: 0, total: 0 },
  chars: {},
  ring: [],
  inst: {}
};

const BOOL_KEYS = new Set(['follow', 'pin', 'seq', 'clip', 'music', 'remember',
  'sock_black', 'autostart', 'right_click', 'key_log', 'pin_topmost', 'beta_update',
  'taskbar_guard', 'zzz', 'snap_edge', 'peek_folder', 'ring_menu', 'shot_enabled', 'summon_menu']);
const NUM_KEYS = new Set(['ver', 'x', 'y', 'scale', 'hip', 'music_peak',
  'backlight', 'instances']);
const LIST_KEYS = new Set(['loop', 'action_order']);

export function parseIni(text) {
  const sections = {};
  const order = [];
  let cur = null;
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith(';') || line.startsWith('#')) continue;
    const m = line.match(/^\[(.+)\]$/);
    if (m) {
      cur = m[1].trim();
      if (!sections[cur]) { sections[cur] = {}; order.push(cur); }
      continue;
    }
    const i = line.indexOf('=');
    if (i > 0 && cur) {
      sections[cur][line.slice(0, i).trim()] = line.slice(i + 1).trim();
    }
  }
  return { sections, order };
}

// ini 单行值编码（S13）：提醒/圆环文本含换行、制表或首尾空格时，
// 直接写入会把第二行解析成新键/伪造 section。需要转义时写成带
// \u0001 标记的 JSON 字符串，读取时识别标记还原；普通文本（尤其
// Windows 路径的反斜杠）原样写入，旧 ini 完全兼容、不误解码。
const INI_ENC_MARK = '\u0001';
export function encodeIniText(v) {
  const t = String(v == null ? '' : v);
  if (!/[\r\n\t]/.test(t) && t === t.trim()) return t;
  return JSON.stringify(INI_ENC_MARK + t);
}
export function decodeIniText(v) {
  const t = String(v == null ? '' : v);
  if (t.startsWith('"')) {
    try {
      const parsed = JSON.parse(t);
      if (typeof parsed === 'string' && parsed.startsWith(INI_ENC_MARK)) {
        return parsed.slice(INI_ENC_MARK.length);
      }
    } catch (_) { /* 非编码值，原样返回 */ }
  }
  return t;
}
// 枚举/id 类单行字段：剔除换行与 section 括号，防写坏 ini 结构
const iniSingleLine = v => String(v == null ? '' : v).replace(/[\r\n\[\]]+/g, ' ').trim();

function boolOf(v, dflt) {
  if (v === undefined) return dflt;
  return !['', '0', 'false', 'no', 'off'].includes(String(v).trim().toLowerCase());
}

export function loadConfig(text, availableKeys) {
  const cfg = JSON.parse(JSON.stringify(DEFAULTS));
  const ini = parseIni(text);
  const pet = ini.sections.pet || {};
  for (const k of Object.keys(pet)) {
    const v = pet[k];
    if (BOOL_KEYS.has(k)) cfg.pet[k] = boolOf(v, DEFAULTS.pet[k]) ? 1 : 0;
    else if (NUM_KEYS.has(k)) {
      const n = parseFloat(v);
      if (Number.isFinite(n)) cfg.pet[k] = n;
    } else if (LIST_KEYS.has(k)) {
      cfg.pet[k] = v.split(',').map(s => s.trim()).filter(Boolean);
    } else cfg.pet[k] = v;
  }
  // 旧版皮肤键（base/summer/white）迁移到新版服装；纯白版素材已下线，回退到正装
  const oldSkin = cfg.pet.skin;
  const legacySkin = {
    base: cfg.pet.sock_black ? 'std_black' : 'std_white',
    summer: cfg.pet.sock_black ? 'summer_black_socks' : 'summer_white_socks',
    white: 'std_white',
    summer_black_shorts: 'summer_black_inner',
    summer_white_shorts: 'summer_white_inner'
  };
  cfg.pet.skin = legacySkin[oldSkin] || (SKIN_DIRS[oldSkin] ? oldSkin : DEFAULT_SKIN);
  // 旧版本配置缩放不沿用
  if ((cfg.pet.ver || 0) < 3) cfg.pet.scale = DEFAULT_SCALE;
  cfg.pet.scale = Math.min(SCALE_MAX, Math.max(SCALE_MIN, cfg.pet.scale || DEFAULT_SCALE));
  // 从旧版 0.625 / 0.7126 锚点平滑迁移到新的“着地/屁股”基准比例
  if (Math.abs((cfg.pet.hip || 0) - 0.625) < 0.002 || Math.abs((cfg.pet.hip || 0) - 0.7126) < 0.002) {
    cfg.pet.hip = HIP_RATIO;
  }
  cfg.pet.hip = Math.min(0.9, Math.max(0.3, cfg.pet.hip || HIP_RATIO));
  // 跟随窗口+固定到窗体合并为吸附窗口(follow)：旧配置 follow=1且pin=1 表示固定不动，迁移为吸附关
  if (cfg.pet.follow && cfg.pet.pin) cfg.pet.follow = 0;
  cfg.pet.pin = 0;

  const avail = availableKeys && availableKeys.length ? availableKeys : ACTIONS.map(a => a[0]);
  const allowed = new Set(avail);
  let order = (cfg.pet.action_order || []).filter((k, i, a) => allowed.has(k) && a.indexOf(k) === i);
  order = order.concat(avail.filter(k => !order.includes(k)));
  cfg.pet.action_order = order;
  let loop = (cfg.pet.loop || []).filter((k, i, a) => allowed.has(k) && a.indexOf(k) === i);
  // ver<6 迁移：默认激活全部非触发动作，已有用户配置补入缺失的非触发动作（仅一次，保存后 ver=6 不再补）
  const migrateLoopV5 = (cfg.pet.ver || 0) < 6;
  const migrateOrderV7 = (cfg.pet.ver || 0) < 7;
  if (migrateLoopV5) {
    for (const k of DEFAULT_LOOP) if (allowed.has(k) && !loop.includes(k)) loop.push(k);
    cfg.pet.ver = 6;
  }
  // ver<7 迁移：触发动作统一移到动作顺序最后（组内相对顺序不变，仅一次）
  if (migrateOrderV7) {
    cfg.pet.action_order = [
      ...cfg.pet.action_order.filter(k => !NO_LOOP.includes(k)),
      ...cfg.pet.action_order.filter(k => NO_LOOP.includes(k))
    ];
    cfg.pet.ver = 7;
  }
  if (!loop.length) {
    loop = DEFAULT_LOOP.filter(k => allowed.has(k));
    if (!loop.length) loop = order.slice(0, 1);
  }
  cfg.pet.loop = loop;

  const st = ini.sections.stat || {};
  cfg.stat = {
    date: st.date || '', touch: parseInt(st.touch || '0', 10) || 0,
    keys: parseInt(st.keys || '0', 10) || 0,
    secs: parseFloat(st.secs || '0') || 0, total: parseFloat(st.total || '0') || 0
  };

  cfg.reminders = [];
  for (const name of ini.order) {
    if (!/^r\d+$/.test(name)) continue;
    const s = ini.sections[name];
    const due = parseFloat(s.due);
    if (!s.text || !Number.isFinite(due)) continue;
    cfg.reminders.push({ id: name, due, text: decodeIniText(s.text), daily: s.daily === '1' });
  }
  cfg.reminders.sort((a, b) => a.due - b.due);
  cfg.nextRemindId = 1 + cfg.reminders.reduce((m, r) => {
    const n = parseInt(r.id.slice(1), 10) || 0;
    return Math.max(m, n);
  }, 0);
  cfg.chars = {};
  for (const name of ini.order) {
    if (!name.startsWith('char:')) continue;
    const cid = name.slice(5).trim();
    if (!cid) continue;
    const s = ini.sections[name] || {};
    const cScale = parseFloat(s.scale);
    const cHip = parseFloat(s.hip);
    cfg.chars[cid] = {
      variant: s.variant || s.skin || '',
      sock_black: s.sock_black !== undefined ? (boolOf(s.sock_black, true) ? 1 : 0) : 1,
      scale: Number.isFinite(cScale) ? Math.min(SCALE_MAX, Math.max(SCALE_MIN, cScale)) : undefined,
      hip: Number.isFinite(cHip) ? Math.min(0.9, Math.max(0.3, cHip)) : undefined,
      action: s.action || '',
      loop: s.loop ? s.loop.split(',').map(x => x.trim()).filter(Boolean) : undefined,
      action_order: s.action_order ? s.action_order.split(',').map(x => x.trim()).filter(Boolean) : undefined
    };
  }
  if (cfg.chars.dazhuang) {
    const dz = cfg.chars.dazhuang;
    const dzLegacy = {
      base: dz.sock_black ? 'std_black' : 'std_white',
      summer: dz.sock_black ? 'summer_black_socks' : 'summer_white_socks',
      white: 'std_white',
      summer_black_shorts: 'summer_black_inner',
      summer_white_shorts: 'summer_white_inner'
    };
    dz.variant = dzLegacy[dz.variant] || (SKIN_DIRS[dz.variant] ? dz.variant : cfg.pet.skin || DEFAULT_SKIN);
    // ver<6 迁移同步补入角色级 loop（pet.loop 已在上方补齐并置 ver=5，此处以补齐后的为准合并）
    if (migrateOrderV7 && Array.isArray(dz.action_order)) {
      dz.action_order = [
        ...dz.action_order.filter(k => !NO_LOOP.includes(k)),
        ...dz.action_order.filter(k => NO_LOOP.includes(k))
      ];
    }
    if (migrateLoopV5) {
      if (Array.isArray(dz.loop)) {
        for (const k of cfg.pet.loop) if (!dz.loop.includes(k)) dz.loop.push(k);
      } else dz.loop = cfg.pet.loop.slice();
    }
  } else {
    cfg.chars.dazhuang = {
      variant: cfg.pet.skin || DEFAULT_SKIN,
      sock_black: cfg.pet.sock_black ? 1 : 0,
      scale: cfg.pet.scale,
      hip: cfg.pet.hip,
      action: cfg.pet.action || 'glance',
      loop: cfg.pet.loop.slice(),
      action_order: cfg.pet.action_order.slice()
    };
  }
  // 圆环快捷菜单：[ringN] kind=file|dir|url path=... name=...
  cfg.ring = [];
  for (const name of ini.order) {
    if (!/^ring\d+$/.test(name)) continue;
    const s = ini.sections[name] || {};
    if (!s.path) continue;
    cfg.ring.push({
      kind: ['file', 'dir', 'url'].includes(s.kind) ? s.kind : 'file',
      path: decodeIniText(s.path),
      name: decodeIniText(s.name || '')
    });
  }
  // 多只大壮：[inst:N] variant/action/scale/x/y
  cfg.inst = {};
  for (const name of ini.order) {
    const m = name.match(/^inst:(\d+)$/);
    if (!m) continue;
    const s = ini.sections[name] || {};
    const sc = parseFloat(s.scale);
    cfg.inst[m[1]] = {
      variant: s.variant || '',
      action: s.action || '',
      scale: Number.isFinite(sc) ? Math.min(SCALE_MAX, Math.max(SCALE_MIN, sc)) : undefined,
      x: Number.isFinite(parseInt(s.x, 10)) ? parseInt(s.x, 10) : undefined,
      y: Number.isFinite(parseInt(s.y, 10)) ? parseInt(s.y, 10) : undefined
    };
  }
  const instN = Math.round(Number(cfg.pet.instances) || 0);
  cfg.pet.instances = Math.min(5, Math.max(0, instN));
  cfg.pet.shot_key = cfg.pet.shot_key || 'Ctrl+Alt+S';
  cfg.pet.character = cfg.pet.character || 'dazhuang';
  return cfg;
}

export function getActiveCharState(cfg, charSpec) {
  const id = (charSpec && charSpec.id) || (cfg && cfg.pet && cfg.pet.character) || 'dazhuang';
  if (!cfg.chars) cfg.chars = {};
  const allIds = (charSpec && Array.isArray(charSpec.actions) && charSpec.actions.length)
    ? charSpec.actions.map(a => a.id)
    : ACTIONS.map(a => a[0]);
  const allowed = new Set(allIds);
  const defaultLoop = (charSpec && Array.isArray(charSpec.actions) && charSpec.actions.length)
    ? charSpec.actions.filter(a => a.category !== 'trigger').map(a => a.id)
    : DEFAULT_LOOP.slice();
  const variants = (charSpec && Array.isArray(charSpec.variants) && charSpec.variants.length)
    ? charSpec.variants
    : [{ id: 'default' }];
  const cur = cfg.chars[id] || {};
  let order = Array.isArray(cur.action_order)
    ? cur.action_order.filter((k, i, a) => allowed.has(k) && a.indexOf(k) === i)
    : [];
  order = order.concat(allIds.filter(k => !order.includes(k)));
  let loop = Array.isArray(cur.loop)
    ? cur.loop.filter((k, i, a) => allowed.has(k) && a.indexOf(k) === i)
    : [];
  if (!loop.length) {
    loop = defaultLoop.filter(k => allowed.has(k));
    if (!loop.length) loop = order.slice(0, 1);
  }
  const variantIds = new Set(variants.map(v => v.id));
  const defVariant = variants[0].id;
  const variant = variantIds.has(cur.variant) ? cur.variant : defVariant;
  const defAction = (charSpec && charSpec.defaultAction && allowed.has(charSpec.defaultAction))
    ? charSpec.defaultAction
    : (order[0] || 'glance');
  const action = allowed.has(cur.action) ? cur.action : defAction;
  const defHip = (charSpec && charSpec.canvas && charSpec.canvas.height)
    ? (charSpec.canvas.anchorY / charSpec.canvas.height)
    : HIP_RATIO;
  const scale = Number.isFinite(cur.scale)
    ? Math.min(SCALE_MAX, Math.max(SCALE_MIN, cur.scale))
    : Math.min(SCALE_MAX, Math.max(SCALE_MIN, (charSpec && charSpec.defaultScale) || DEFAULT_SCALE));
  const hip = Number.isFinite(cur.hip) ? Math.min(0.9, Math.max(0.3, cur.hip)) : Math.min(0.9, Math.max(0.3, defHip));
  const sock_black = cur.sock_black !== undefined ? (cur.sock_black ? 1 : 0) : 1;
  const out = { variant, sock_black, scale, hip, action, loop, action_order: order };
  cfg.chars[id] = out;
  return out;
}

export function setActiveCharState(cfg, charSpec, patch = {}) {
  const cur = getActiveCharState(cfg, charSpec);
  Object.assign(cur, patch);
  const synced = getActiveCharState(cfg, charSpec);
  if (charSpec && charSpec.id === 'dazhuang') {
    cfg.pet.skin = synced.variant;
    cfg.pet.sock_black = synced.sock_black;
    cfg.pet.scale = synced.scale;
    cfg.pet.hip = synced.hip;
    cfg.pet.action = synced.action;
    cfg.pet.loop = synced.loop.slice();
    cfg.pet.action_order = synced.action_order.slice();
  }
  return synced;
}

export function serializeConfig(cfg) {
  const p = cfg.pet;
  const lines = [
    '; 桌宠唯一配置文件：[pet] 常规设置，[stat] 陪伴统计，[char:<id>] 各角色配置，[rN] 提醒事项（due=到期时间戳，text=内容）',
    '[pet]'
  ];
  const push = (k, v) => lines.push(`${k} = ${String(v == null ? '' : v).replace(/[\r\n]+/g, ' ')}`);
  push('ver', Math.max(6, p.ver || 6));
  push('character', p.character || 'dazhuang');
  push('x', p.x);
  push('y', p.y);
  push('scale', Number(p.scale).toFixed(3));
  push('hip', Number(p.hip).toFixed(4));
  push('follow', p.follow ? '1' : '0');
  push('pin', '0'); // 已合并入吸附窗口(follow)，旧字段保留兼容
  push('seq', p.seq ? '1' : '0');
  push('loop', p.loop.join(','));
  push('action_order', p.action_order.join(','));
  push('hide_key', p.hide_key || 'Ctrl+Alt+H');
  push('clip', p.clip ? '1' : '0');
  push('music', p.music ? '1' : '0');
  push('remember', p.remember ? '1' : '0');
  push('right_click', p.right_click ? '1' : '0');
  push('key_log', p.key_log ? '1' : '0');
  push('pin_topmost', p.pin_topmost ? '1' : '0');
  push('music_peak', (Number.isFinite(Number(p.music_peak)) ? Number(p.music_peak) : 0.003).toFixed(5));
  push('skin', p.skin || DEFAULT_SKIN);
  push('backlight', p.backlight || 0);
  push('action', p.action || 'glance');
  push('autostart', p.autostart ? '1' : '0');
  push('beta_update', p.beta_update ? '1' : '0');
  push('taskbar_guard', p.taskbar_guard ? '1' : '0');
  push('zzz', p.zzz ? '1' : '0');
  push('snap_edge', p.snap_edge ? '1' : '0');
  push('peek_folder', p.peek_folder ? '1' : '0');
  push('ring_menu', p.ring_menu ? '1' : '0');
  push('shot_enabled', p.shot_enabled ? '1' : '0');
  push('shot_key', p.shot_key || 'Ctrl+Alt+S');
  push('summon_menu', p.summon_menu ? '1' : '0');
  push('instances', Math.min(5, Math.max(0, Math.round(Number(p.instances) || 0))));
  lines.push('', '[stat]');
  lines.push(`date = ${cfg.stat.date || ''}`);
  lines.push(`touch = ${cfg.stat.touch | 0}`);
  lines.push(`keys = ${cfg.stat.keys | 0}`);
  lines.push(`secs = ${(cfg.stat.secs || 0).toFixed(1)}`);
  lines.push(`total = ${(cfg.stat.total || 0).toFixed(1)}`);
  for (const cid of Object.keys(cfg.chars || {})) {
    const cs = cfg.chars[cid];
    if (!cs) continue;
    lines.push('', `[char:${iniSingleLine(cid)}]`);
    if (cs.variant) lines.push(`variant = ${iniSingleLine(cs.variant)}`);
    if (cs.sock_black !== undefined) lines.push(`sock_black = ${cs.sock_black ? '1' : '0'}`);
    if (Number.isFinite(cs.scale)) lines.push(`scale = ${Number(cs.scale).toFixed(3)}`);
    if (Number.isFinite(cs.hip)) lines.push(`hip = ${Number(cs.hip).toFixed(4)}`);
    if (cs.action) lines.push(`action = ${iniSingleLine(cs.action)}`);
    if (Array.isArray(cs.loop)) lines.push(`loop = ${cs.loop.map(iniSingleLine).join(',')}`);
    if (Array.isArray(cs.action_order)) lines.push(`action_order = ${cs.action_order.map(iniSingleLine).join(',')}`);
  }
  for (const r of cfg.reminders || []) {
    lines.push('', `[${iniSingleLine(r.id)}]`);
    lines.push(`due = ${Number(r.due).toFixed(3)}`);
    lines.push(`text = ${encodeIniText(r.text)}`);
    lines.push(`daily = ${r.daily ? '1' : '0'}`);
  }
  const ring = Array.isArray(cfg.ring) ? cfg.ring : [];
  if (ring.length) {
    lines.push('', '[ring]');
    lines.push(`n = ${ring.length}`);
    ring.forEach((it, i) => {
      lines.push('', `[ring${i + 1}]`);
      lines.push(`kind = ${iniSingleLine(it.kind || 'file')}`);
      lines.push(`path = ${encodeIniText(it.path || '')}`);
      if (it.name) lines.push(`name = ${encodeIniText(it.name)}`);
    });
  }
  const inst = cfg.inst && typeof cfg.inst === 'object' ? cfg.inst : {};
  for (const k of Object.keys(inst)) {
    const it = inst[k] || {};
    lines.push('', `[inst:${iniSingleLine(k)}]`);
    if (it.variant) lines.push(`variant = ${iniSingleLine(it.variant)}`);
    if (it.action) lines.push(`action = ${iniSingleLine(it.action)}`);
    if (Number.isFinite(it.scale)) lines.push(`scale = ${Number(it.scale).toFixed(3)}`);
    if (Number.isFinite(it.x)) lines.push(`x = ${Math.round(it.x)}`);
    if (Number.isFinite(it.y)) lines.push(`y = ${Math.round(it.y)}`);
  }
  return lines.join('\n') + '\n';
}

export function actionLabelFor(charSpec, key) {
  const hit = charSpec && charSpec.actionMap && charSpec.actionMap.get(key);
  if (hit && hit.label) return hit.label;
  return actionLabel(key);
}

export function actionLabel(key) {
  const hit = ACTIONS.find(a => a[0] === key);
  return hit ? hit[1] : key;
}

export function todayStr(d = new Date()) {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function fmtDuration(secs) {
  secs = Math.max(0, Math.floor(secs));
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  if (h > 0) return `${h} 小时 ${m} 分`;
  const s = secs % 60;
  if (m > 0) return `${m} 分 ${s} 秒`;
  return `${s} 秒`;
}
