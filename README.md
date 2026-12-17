<div align="center">
  <img src="scripts/icon.png" alt="大壮桌宠图标" width="112" />
  <h1>大壮桌宠 · DaZhuang DesktopPet</h1>
  <p><strong>坐在任务栏与窗口边缘的跨平台透明桌面伙伴（Windows / macOS / Android）</strong></p>
  <p>
    <a href="https://github.com/dazhuang-pet/dazhuang/releases/latest"><img src="https://img.shields.io/badge/Release-v2.3.0--5-2563eb?style=flat-square" alt="Release v2.3.0-5" /></a>
    <img src="https://img.shields.io/badge/Framework-Tauri%202%20%2B%20Rust-f59e0b?style=flat-square" alt="Tauri 2 + Rust" />
    <img src="https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Android-10b981?style=flat-square" alt="Platforms" />
    <img src="https://img.shields.io/badge/Config-pet.ini-64748b?style=flat-square" alt="单文件配置" />
  </p>
  <p>
    <a href="#角色介绍关于大壮">角色档案</a> ·
    <a href="#造型与服装">造型与服装</a> ·
    <a href="#动作与互动图鉴">动作图鉴</a> ·
    <a href="#核心特性">核心特性</a> ·
    <a href="#交互操作一览">操作指南</a> ·
    <a href="#下载与安装">下载与安装</a> ·
    <a href="#本地开发与构建">开发构建</a> ·
    <a href="#协作与致谢">协作与致谢</a>
  </p>
</div>

---

## 角色介绍：关于「大壮」

**大壮**是一位憨厚圆润、表情丰富、存在感拉满的桌面小伙伴。平时他会乖乖坐在任务栏上边缘或前台窗口标题栏上陪你工作、学习和摸鱼：

- 你敲键盘，他跟着敲打并冒出按键气泡；
- 扬声器放起音乐，他会悄悄戴上耳机摇头晃脑并飘出音符；
- 鼠标在实体像素上悬停超过 2 秒，他会害羞泛红、挠头躲闪；
- 把他拎起来摇晃，他会以抓点为圆心 360° 摆动挣扎；甩手抛出去，他会在桌面弹跳翻滚，最后按统一臀部锚点稳稳落座；
- 到了定时提醒时间，他会举牌提示，超时还不理，就朝你的鼠标光标扔出一只袜子。

除内置大壮外，程序还支持**同屏多只大壮碰撞互动**、**长按径向圆环菜单**、**屏边偷看与新建文件夹围观**、**全局截图工具**以及**自定义角色包与可视化角色助手（Calibrator）**。所有设置、陪伴统计、提醒事项与角色配置统一保存在单个 `pet.ini` 中，程序目录整体拷贝即可迁移。

---

### 造型与服装

程序内置 **9 套完整服装**（正装 2 套 + 背心 2 套 + 清凉 5 套），可在「设置面板 → 外观」实时热切换（无缝淡入过渡，无闪烁）：

<table>
<tr>
<td align="center" width="33%"><img src="src/assets/standard/black_socks/e444b9ae.webp" width="135" alt="正装 · 黑袜"><br><strong>正装 · 黑袜</strong><br><sub>白衬衫 + 西装领带 + 黑袜</sub></td>
<td align="center" width="33%"><img src="src/assets/standard/white_socks/e444b9ae.webp" width="135" alt="正装 · 白袜"><br><strong>正装 · 白袜</strong><br><sub>白衬衫 + 西装领带 + 白袜</sub></td>
<td align="center" width="33%"><img src="src/assets/vest/black_socks/e444b9ae.webp" width="135" alt="背心 · 黑袜"><br><strong>背心 · 黑袜</strong><br><sub>休闲背心 + 黑袜</sub></td>
</tr>
<tr>
<td align="center" width="33%"><img src="src/assets/vest/white_socks/e444b9ae.webp" width="135" alt="背心 · 白袜"><br><strong>背心 · 白袜</strong><br><sub>休闲背心 + 白袜</sub></td>
<td align="center" width="33%"><img src="src/assets/summer/P_black_socks/e444b9ae.webp" width="135" alt="清凉 · 黑袜"><br><strong>清凉 · 黑袜</strong><br><sub>黑色短裤 + 黑袜</sub></td>
<td align="center" width="33%"><img src="src/assets/summer/P_white_socks/e444b9ae.webp" width="135" alt="清凉 · 白袜"><br><strong>清凉 · 白袜</strong><br><sub>黑色短裤 + 白袜</sub></td>
</tr>
<tr>
<td align="center" width="33%"><img src="src/assets/summer/S_black_inner/e444b9ae.webp" width="135" alt="清凉 · 黑内"><br><strong>清凉 · 黑内</strong><br><sub>黑色内裤 + 光脚</sub></td>
<td align="center" width="33%"><img src="src/assets/summer/S_white_inner/e444b9ae.webp" width="135" alt="清凉 · 白内"><br><strong>清凉 · 白内</strong><br><sub>白色内裤 + 光脚</sub></td>
<td align="center" width="33%"><img src="src/assets/summer/S_barefoot/e444b9ae.webp" width="135" alt="清凉 · 光脚"><br><strong>清凉 · 光脚</strong><br><sub>清凉短裤 + 露趾光脚</sub></td>
</tr>
</table>

> 每套服装均为独立无损 WebP 完整素材，切换时保持窗口大小、落座位置与当前动作不变，缺失资源自动回退默认服装；此外可通过「角色助手」直接编辑或覆写原装大壮与自定义角色造型。

---

### 动作与互动图鉴（27 类动作 / 33 帧精调姿态，全部展示）

<table>
<tr>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/e444b9ae.webp" width="110" alt="张望"><br><strong>张望</strong><br><sub>东张西望的日常待机</sub></td>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/e1abd8e0.webp" width="110" alt="犯困托腮"><br><strong>犯困托腮</strong><br><sub>陪你熬夜时的困倦神态</sub></td>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/090bc39e.webp" width="110" alt="睡着"><br><strong>睡着</strong><br><sub>放松下来直接打瞌睡</sub></td>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/37f477e0.webp" width="110" alt="玩手机"><br><strong>玩手机</strong><br><sub>摸鱼时低头滑手机</sub></td>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/1664efa8.webp" width="110" alt="刺眼"><br><strong>刺眼</strong><br><sub>被亮光晃到抬手遮挡</sub></td>
</tr>
<tr>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/e5af3c2c.webp" width="110" alt="发呆"><br><strong>发呆</strong><br><sub>放空脑袋的呆滞表情</sub></td>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/09f322d8.webp" width="110" alt="惊讶"><br><strong>惊讶</strong><br><sub>突然被吓到的一脸惊愕</sub></td>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/c0613087.webp" width="110" alt="伸懒腰"><br><strong>伸懒腰</strong><br><sub>舒展全身的拉伸动作</sub></td>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/260bbadc.webp" width="110" alt="打哈欠"><br><strong>打哈欠</strong><br><sub>困意上来张大嘴</sub></td>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/51eae148.webp" width="110" alt="开心大笑 A"><br><strong>开心大笑 A</strong><br><sub>心情超好的放松姿态</sub></td>
</tr>
<tr>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/d92d4e0e.webp" width="110" alt="开心大笑 B"><br><strong>开心大笑 B</strong><br><sub>另一版大笑姿态</sub></td>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/huglegs.webp" width="110" alt="委屈抱腿"><br><strong>委屈抱腿</strong><br><sub>抱膝轻轻晃动的委屈待机</sub></td>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/sniff.webp" width="110" alt="闻袜委屈"><br><strong>闻袜委屈</strong><br><sub>低头闻袜的委屈姿态</sub></td>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/sitgrieve.webp" width="110" alt="委屈静坐"><br><strong>委屈静坐</strong><br><sub>乖乖坐好的委屈表情</sub></td>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/scratch.webp" width="110" alt="挠头委屈"><br><strong>挠头委屈</strong><br><sub>抬手挠头的小委屈</sub></td>
</tr>
<tr>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/footup.webp" width="110" alt="抬脚委屈"><br><strong>抬脚委屈</strong><br><sub>翘起小脚的委屈神态</sub></td>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/liechin.webp" width="110" alt="侧卧托腮"><br><strong>侧卧托腮</strong><br><sub>趴卧单手托腮休息</sub></td>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/liehead.webp" width="110" alt="侧卧撑头"><br><strong>侧卧撑头</strong><br><sub>侧躺单手撑头放松</sub></td>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/lieknee.webp" width="110" alt="侧卧扶膝"><br><strong>侧卧扶膝</strong><br><sub>侧卧曲膝抬腿闲适姿势</sub></td>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/typing.webp" width="110" alt="敲键盘"><br><strong>敲键盘</strong><br><sub>跟随每次按键敲击冒泡</sub></td>
</tr>
<tr>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/shy.webp" width="110" alt="害羞挠头"><br><strong>害羞挠头</strong><br><sub>悬停 2 秒触发腮红害羞</sub></td>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/sign.webp" width="110" alt="举牌提醒"><br><strong>举牌提醒</strong><br><sub>定时提醒 / 每日闹钟举牌展示</sub></td>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/hp1.webp" width="110" alt="戴耳机听歌 ①"><br><strong>戴耳机听歌 ①</strong><br><sub>扬声器出声自动戴上耳机</sub></td>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/hp2.webp" width="110" alt="戴耳机听歌 ②"><br><strong>戴耳机听歌 ②</strong><br><sub>摇头晃脑循环帧</sub></td>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/hp3.webp" width="110" alt="戴耳机听歌 ③"><br><strong>戴耳机听歌 ③</strong><br><sub>循环帧，周围飘音符粒子</sub></td>
</tr>
<tr>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/sock1.webp" width="110" alt="扔袜子 ①"><br><strong>扔袜子 ①</strong><br><sub>提醒超时，抬手准备脱袜</sub></td>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/sock2.webp" width="110" alt="扔袜子 ②"><br><strong>扔袜子 ②</strong><br><sub>蓄力后摆姿势</sub></td>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/sock3.webp" width="110" alt="扔袜子 ③"><br><strong>扔袜子 ③</strong><br><sub>准备抛掷瞬间</sub></td>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/sock4.webp" width="110" alt="扔袜子 ④"><br><strong>扔袜子 ④</strong><br><sub>依鼠标方位镜像甩出袜子</sub></td>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/sock5.webp" width="110" alt="扔袜子 ⑤"><br><strong>扔袜子 ⑤</strong><br><sub>命中光标后显示星爆反馈</sub></td>
</tr>
<tr>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/struggle.webp" width="110" alt="被拎起挣扎"><br><strong>被拎起挣扎</strong><br><sub>拖拽后围绕抓点 360° 摇摆</sub></td>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/fall.webp" width="110" alt="松手飞出"><br><strong>松手飞出</strong><br><sub>脱手瞬间进入抛飞轨迹</sub></td>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/tumble.webp" width="110" alt="落地翻滚"><br><strong>落地翻滚</strong><br><sub>落地弹跳翻滚后稳稳落座</sub></td>
<td align="center" width="20%"></td>
<td align="center" width="20%"></td>
</tr>
</table>

> 以上为全部 **27 类动作 / 33 帧精调姿态**：常规动作与委屈/侧卧动作默认勾选并支持洗牌袋公平轮播，物理交互动作排在列表末尾；全部 26 个睁眼静态帧均已按 9 套皮肤逐帧校准旋转 OBB 眨眼（含半闭过渡与淡化顺延），全坐姿支持小腿微动，扔袜子后两帧支持鼠标方位左右镜像并发射独立飞袜粒子与命中星爆特效。

---

## 核心特性

### 桌面物理与精准交互
- **精确像素级命中与点击穿透**：采用 `144×216` 严格不透明像素掩膜（`alpha > 96`，桌面端点击前额外 O(1) 像素复核），Windows 下启用窗口点击穿透并即时刷新扩展样式，透明区域完全不遮挡、不误触后方窗口。
- **延迟抓起与 360° 阻尼单摆物理**：按下鼠标并拖动超过位移阈值后才切换抓起动画，避免与单击/长按圆环菜单冲突；拎起时围绕不同皮肤各自的精确抓点作阻尼单摆物理摆动，支持 360° 乃至连续旋转，松手按脱手速度抛飞并落地翻滚。
- **统一着地锚点与窗口吸附**：27 类动作共享统一臀部着地基准与缩放校正系数，切换、缩放或拖拽落座不跳动；开启「吸附窗口」可自动落坐前台窗口标题栏，支持任务栏防遮挡、事件驱动全屏置顶、多屏高 DPI 物理坐标适配，以及窗口关闭/最小化时自动落回任务栏。
- **屏幕边缘偷看与同屏多宠**：开启贴边偷看或桌面新建文件夹围观；支持同屏生成 **1~6 只大壮** 并带有彼此碰撞与互动反应，系统托盘支持一键「叫回大壮」。

### 陪伴互动与提醒
- **全局键盘敲击联动**：监听主键盘、小键盘、功能键与 IME 输入法扫描码，冒泡气泡与文字尺寸自适应防溢出；桌宠隐藏或关闭键盘互动时自动卸载底层键盘钩子，保证游戏与日常输入零延迟。
- **扬声器听歌与音量提示**：基于 Windows Core Audio `IAudioMeterInformation` 峰值检测（不采集任何音频内容），连续出声自动戴耳机摇摆飘音符；系统主音量调节时同步触发举牌/OSD 提示。
- **定时提醒与剪贴板联动**：支持一次性与每日定时提醒，到点先举牌展示文字，超时循环向鼠标方向扔出袜子（双击可立即取消）；剪贴板监听器跳过 Excel/WPS 表格与文件格式并异步防抖（避免打开表格卡顿），复制文字后点击角色可一键填入提醒。
- **陪伴统计**：记录今日/累计陪伴时长、摸头次数与敲键次数，随 `pet.ini` 持久化。

### 快捷工具与趣味玩法
- **长按径向圆环菜单（默认关闭）**：可在「设置 → 圆环」自定义常用文件、文件夹或网页扇区；长按角色 0.35 秒呼出，拖至扇区或中心「设置」入口松手即可打开。
- **全局框选截图工具（默认关闭）**：在设置中开启并配置快捷键（默认 `Ctrl+Alt+S`），支持框选屏幕区域进行标注、复制或保存。
- **桌面右键「召唤大壮」**：开启「召唤菜单」并写入右键入口后，触发「纸飞机扔飞啦」纯趣味互动演出，**绝不删除任何真实文件**。

### 自定义角色与角色助手（Calibrator）
- **原装编辑与自制角色导入导出**：内置一键打开「角色助手」，支持直接编辑热保存原装大壮（可一键还原默认），以及新建、重命名、编辑或导入导出本地目录、`.zip`、`.deskboy` 自定义角色包；支持变体设定隔离与「导出全部变体」ZIP 打包。
- **全功能可视化编辑**：
  - **可旋转/缩放 OBB 选区**：直观拖动、旋转、缩放眨眼框与呼吸/点头/摇摆/自转微动区域，画布支持直接点选锚点/抓点/选区，滚轮以鼠标光标为中心自由缩放并全范围可滚动；
  - **帧图片管理与高清适配**：支持单帧图片替换、动作多帧批量导入（含 GIF/WebP 动图拆帧）、删除与导出 PNG，内置基于距离变换（EDT）的智能去底抠图与笔刷修边；替换更高分辨率图片时自动按视觉比例继承原有身高、落座锚点、抓点与标注；
  - **完整撤销/重做与多事件绑定**：全程支持 `Ctrl+Z` / `Ctrl+Y` 前进后退，可为自定义动作绑定日常、拎起、抛飞、落地、打字、悬停、听歌、举牌、投掷等全部触发时机。

### 性能、网络与更新体验
- **辅助窗口懒加载与渲染降耗**：设置面板、飞袜、特效、截图、角色助手仅在使用时按需创建，关闭或闲置后自动销毁回收内存；桌面端引入多帧掩膜缓存、精细化 `SetWinEventHook` 与闲置 30fps 自适应渲染，降低视频播放与高刷桌面 CPU/GPU 占用。
- **网络代理支持**：桌面端（`reqwest` 原生支持 `system-proxy` 与 `socks`）与 Android 同步支持「跟随系统代理（默认）/ 直连不走代理 / 自定义 HTTP·HTTPS·SOCKS5 代理」。
- **设置页与更新机制**：设置面板改为仅手动点击关闭，防止切窗失焦误关；动作页鼠标悬停 600ms 开始持续循环预览该动作并暂停后台切换；内置更新校验与 SHA256 完整性校验，支持勾选「检查测试版更新」，配合 Windows 单实例唤回、自复制无黑框更新助手与 NSIS 静默强杀旧进程覆盖安装。

---

## 交互操作一览

| 操作方式 | 效果说明 |
| --- | --- |
| **左键点击 / 按住拖动** | 直接点击不误切抓起动画；拖动移动超过阈值时进入拎起摆动（支持 360° 旋转），松手可吸附窗口或快速甩出落地翻滚 |
| **鼠标右键** | 快速打开设置面板（首页 / 外观 / 动作 / 提醒 / 圆环 / 设置 / 帮助），可在设置中关闭 |
| **长按角色 0.35 秒** | 呼出径向圆环菜单（默认关闭），拖到配置扇区或中心设置按钮松手打开 |
| **鼠标悬停 2 秒** | 在不透明像素上悬停触发害羞泛红与挠头动作 |
| **双击角色** | 立即关闭当前正在展示的举牌 / 飞袜提醒 |
| **`Ctrl + 鼠标滚轮`** | 以当前落座锚点为中心无级缩放（15% ~ 400%，默认 30%） |
| **动作项悬停 0.6 秒** | 在「设置 → 动作」停留在动作卡片上时持续循环预览该动作，移开恢复 |
| **复制文本后点击角色** | 剪贴板有效期内一键带入文本跳转「新建提醒」 |
| **全局快捷键** | `Ctrl+Alt+H`（可自定义）显示 / 隐藏桌宠；`Ctrl+Alt+S`（截图开启后生效）全局截图 |
| **系统托盘 / 右键菜单** | 托盘可「打开设置 / 叫回大壮 / 退出程序」；桌面右键「召唤大壮」可触发纸飞机趣味互动 |

---

## 下载与安装

### Windows 桌面端
可在 [**Releases 页面**](https://github.com/dazhuang-pet/dazhuang/releases/latest) 或仓库 `release/` 目录获取历史归档：

- **`DaZhuang.exe`** — 绿色单文件版，双击直接运行；`pet.ini` 优先存于同目录（目录不可写时自动回退至 `%APPDATA%\DaZhuang\pet.ini`），方便整体拷贝迁移。
- **`DaZhuang-Portable.zip`** — 绿色便携压缩包。
- **`DaZhuang-Setup.exe`** — 标准 NSIS 安装程序（安装向导自动匹配系统语言），推荐用于应用内在线覆盖更新。
- **`DaZhuang_*.msi`** — Windows MSI 安装包。

> 精简版系统若缺少 WebView2 运行库，启动时会给出中文引导提示一键安装。

### Android 悬浮窗版
- **`DaZhuang.apk`** — 以桌面悬浮窗运行，支持动作、拖拽、缩放、9 套服装热切换、自定义角色、代理设置与定时提醒。

### macOS
- **`DaZhuang_*.dmg`** — 通用二进制（Apple Silicon + Intel），由 GitHub Actions 在正式版 tag 时构建并发布到 [Releases](https://github.com/dazhuang-pet/dazhuang/releases/latest)。
- 当前版本未做 Apple 公证，首次打开请在 Finder 右键 →「打开」，或执行：

```bash
xattr -dr com.apple.quarantine /Applications/DaZhuang.app
```

- 如需使用前台窗口吸附功能，请在「系统设置 → 隐私与安全性 → 辅助功能」勾选 `DaZhuang`。

### 平台能力差异

| 能力 | Windows | macOS | Android |
| --- | --- | --- | --- |
| 跟随前台窗口 / 全屏强制置顶 | ✅ | ✅（需辅助功能权限） | ❌ |
| 全局键盘敲击与 IME 互动 | ✅ | ❌ | ❌ |
| 扬声器听歌峰值检测 | ✅ | ❌ | ❌ |
| 系统音量变化提示 | ✅ | ✅ | ❌ |
| 动作 / 360° 拖拽 / 缩放 / 9 套换肤 / 提醒 | ✅ | ✅ | ✅（悬浮窗） |
| 圆环菜单 / 贴边偷看 / 多只大壮 / 截图 / 角色助手 | ✅ | ✅（部分视系统能力） | ⚠️ 自定义角色查看与换装 |
| 网络代理设置（跟随系统 / 直连 / 自定义）与在线更新 | ✅ | ✅ | ✅ |

---

## 本地开发与构建

### 环境要求
- Node.js 20+
- Rust 稳定版工具链（Windows release 已启用 LTO 与符号剥离优化）
- Windows：Visual Studio C++ 生成工具 + WebView2 运行时
- macOS：Xcode 命令行工具
- Android：`scripts/setup_android.ps1` 自动将 JDK 17 / Android SDK / Gradle 安装至工程内 `tools/`，不污染系统环境变量

### 常用命令与回归检查

```bash
npm install
npm run dev                     # 启动 Tauri 桌面开发调试
npm run build                   # 构建本平台发行包
node scripts/test_seat_toggle.mjs  # 运行落座锚点与吸附逻辑回归测试
```

### Windows 打包

```powershell
powershell -ExecutionPolicy Bypass -File scripts\build_windows.ps1
```

产物输出到 `src-tauri\target\release\`，并同步复制至 `server\dist` 且生成带 SHA256 的更新清单 `latest.json`。

### Android 打包

```powershell
powershell -ExecutionPolicy Bypass -File scripts\setup_android.ps1       # 首次：准备工具链
powershell -ExecutionPolicy Bypass -File scripts\sync_android_assets.ps1 # 前端改动后：同步素材至 android 工程
powershell -ExecutionPolicy Bypass -File scripts\build_android.ps1       # 生成 debug APK
powershell -ExecutionPolicy Bypass -File scripts\build_android.ps1 -Release  # 生成 release APK
```

发布签名通过环境变量传入（不落盘），把 `dazhuang-release.jks` 放到 `android/` 后：

```powershell
$env:DAZHUANG_STORE_FILE="dazhuang-release.jks"
$env:DAZHUANG_STORE_PASSWORD="<你的密码>"
$env:DAZHUANG_KEY_ALIAS="dazhuang"
$env:DAZHUANG_KEY_PASSWORD="<你的密码>"
powershell -ExecutionPolicy Bypass -File scripts\build_android.ps1 -Release
```

> 签名文件与 `keystore.properties` 已加入 `.gitignore`，请妥善备份 keystore 与密码。

### macOS 打包

```bash
bash scripts/macos/setup_macos.sh           # 首次：安装环境依赖
bash scripts/macos/build_macos.sh           # 打本机架构 dmg
bash scripts/macos/build_macos.sh universal # 打 Apple Silicon + Intel 通用包
```

### 在线更新清单生成

`server/publish.py` 会扫描 `server/dist` 中的发行包并生成带 SHA256 的 `latest.json`，将 `server/dist` 部署至静态站点即可供客户端「设置 → 检查更新」读取；测试版通道可在设置面板勾选「检查测试版更新」。

---

## 配置文件说明

配置与状态统一保存在单个 `pet.ini`（优先使用程序同目录实现绿色便携，目录只读或不可写时自动迁移至 `%APPDATA%\DaZhuang\pet.ini` / `~/Library/Application Support/DaZhuang/pet.ini`，保存采用原子写入并保留用户自定义键值）：

```ini
[pet]
ver = 8
character = dazhuang
skin = std_black       ; std_black / std_white / vest_black / vest_white / summer_black_socks / summer_white_socks / summer_black_inner / summer_white_inner / summer_barefoot
scale = 0.300          ; 缩放比例 0.15 ~ 4.00
follow = 1             ; 吸附前台窗口标题栏
taskbar_guard = 1      ; 防止被任务栏遮挡
pin_topmost = 0        ; 全屏应用内强制置顶
snap_edge = 0          ; 屏幕贴边偷看
peek_folder = 0        ; 桌面新建文件夹围观
ring_menu = 0          ; 长按圆环菜单（默认关闭）
shot_enabled = 0       ; 全局截图开关（默认关闭）
shot_key = Ctrl+Alt+S  ; 全局截图快捷键
summon_menu = 0        ; 桌面右键「召唤大壮」纸飞机互动
instances = 0          ; 额外同伴数量（0~5，总计 1~6 只）
hide_key = Ctrl+Alt+H  ; 全局显示 / 隐藏快捷键
proxy_mode = system    ; system（跟随系统）/ direct（直连）/ custom（自定义）
proxy_url =            ; 自定义代理地址（http://、https:// 或 socks5://）
beta_update = 0        ; 检查测试版更新开关

[stat]
touch = 0              ; 摸头次数
keys = 0               ; 敲键次数
secs = 0.0             ; 今日陪伴时长
total = 0.0            ; 累计陪伴时长

[r1]
due = 1767225600.000   ; 到期时间戳
text = 起来喝水
daily = 1              ; 每日重复
```

此外，`[char:<id>]` 保存各角色独立状态，`[ringN]` 保存圆环菜单扇区配置，`[inst:N]` 保存多只同伴的位置与造型。

---

## 目录结构

```text
dazhuang/
├── src/                      # 前端界面、动作引擎与角色助手
│   ├── pet.html / panel.html / calibrator.html / fx.html / shot.html / sock.html
│   ├── assets/               # 9 套服装素材（standard / vest / summer，无损 WebP）
│   ├── css/                  # 桌宠、设置面板、角色助手、截图与特效样式
│   └── js/                   # config / engine / petmain / panel / bridge / character
│                             # calibrator / matting / anim_decoder / eyes / sock / fx / shot
├── src-tauri/                # Tauri 2 Rust 后端
│   ├── capabilities/         # 细粒度窗口权限声明（pet / panel / calibrator / auxiliary）
│   ├── src/                  # lib.rs / win.rs / mac.rs / config.rs / characters.rs / updater.rs
│   └── windows/hooks.nsh     # NSIS 安装 / 卸载强杀旧进程钩子
├── android/                  # Android 悬浮窗工程（Kotlin + WebView）
├── scripts/                  # Windows / Android / macOS 构建脚本与 test_seat_toggle.mjs
├── server/                   # 在线更新清单生成脚本 publish.py
└── release/                  # 历史版本归档包
```

---

## 协作与致谢

- **原项目仓库**：角色设计、核心创意与跨平台基础框架源自 [`dazhuang-pet/dazhuang`](https://github.com/dazhuang-pet/dazhuang)。
- **协作开发**：由协作作者 **[LOWERTOP](https://github.com/LOWERTOP)** 持续参与功能扩展、物理交互重构、性能优化与角色编辑器维护，活跃开发与测试版仓库位于：[`https://github.com/LOWERTOP/DeskBoy`](https://github.com/LOWERTOP/DeskBoy)。
