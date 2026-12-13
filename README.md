<div align="center">
  <img src="scripts/icon.png" alt="DeskBoy · 大壮桌宠图标" width="112" />
  <h1>DeskBoy · 大壮桌宠</h1>
  <p><strong>坐在任务栏与窗口边缘的跨平台透明桌面伙伴（Windows / macOS / Android）</strong></p>
  <p>
    <a href="https://github.com/LOWERTOP/DeskBoy/releases/latest">
      <img src="https://img.shields.io/badge/Version-v2.2.2-2563eb?style=flat-square" alt="Version v2.2.2" />
    </a>
    <img src="https://img.shields.io/badge/Framework-Tauri%202%20%2B%20Rust-f59e0b?style=flat-square" alt="Tauri 2 + Rust" />
    <img src="https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Android-10b981?style=flat-square" alt="Platforms" />
    <a href="https://github.com/dazhuang-pet/dazhuang">
      <img src="https://img.shields.io/badge/Upstream-dazhuang--pet%2Fdazhuang%20v2.1.7-64748b?style=flat-square" alt="Upstream v2.1.7" />
    </a>
  </p>
  <p>
    <a href="#角色介绍关于大壮">角色档案与图鉴</a> ·
    <a href="#核心特性与改进v222">v2.2.2 特性说明</a> ·
    <a href="#下载与安装">下载与安装</a> ·
    <a href="#交互操作一览">操作指南</a> ·
    <a href="#本地开发与锚点校准">开发构建</a>
  </p>
</div>

---

## 角色介绍：关于「大壮」

**大壮**（`DaZhuang`，仓库更名为 **DeskBoy**）是一位憨厚圆润、表情丰富、存在感拉满的透明桌面小伙伴。平时他会乖乖坐在你的任务栏上边缘或前台窗口上边缘陪你工作、学习和摸鱼：

- 你敲键盘，他跟着敲打并冒出按键气泡；打字太快还会从额头冒出蓝色汗珠；
- 扬声器放起音乐，他会悄悄戴上耳机摇头晃脑，周围飘起音符粒子；
- 鼠标在他身上悬停超过 2 秒，他会害羞泛红、挠头躲闪；
- 把他拎起来乱晃，白衣捏起处紧贴鼠标光标，甩得越快挣扎越剧烈并冒出头晕星星；甩手抛出去，他会在桌面上一路弹跳翻滚，扬起等比灰尘并稳稳落坐回任务栏；
- 到了定时提醒时间，他会举牌提示；超时还不理，就脱下袜子朝你的鼠标光标扔过去。

### 三套造型与配色展示

程序内置 **3 套平级皮肤**（完整保留原版「原版」「清凉版」，新增「纯白版」），可在「设置面板 → 外观」实时热切换：

<table>
  <tr>
    <td align="center" width="20%">
      <img src="src/assets/black_socks/e444b9ae.png" width="130" alt="原版 · 黑袜" /><br />
      <strong>原版 · 黑袜</strong><br />
      <sub>白背心 + 黑色短裤 + 黑袜</sub>
    </td>
    <td align="center" width="20%">
      <img src="src/assets/e444b9ae.png" width="130" alt="原版 · 白袜" /><br />
      <strong>原版 · 白袜</strong><br />
      <sub>白背心 + 黑色短裤 + 白袜</sub>
    </td>
    <td align="center" width="20%">
      <img src="src/assets/summer/black_socks/e444b9ae.png" width="130" alt="清凉版 · 黑袜" /><br />
      <strong>清凉版 · 黑袜</strong><br />
      <sub>清凉短裤 + 黑色袜子</sub>
    </td>
    <td align="center" width="20%">
      <img src="src/assets/summer/e444b9ae.png" width="130" alt="清凉版 · 白袜" /><br />
      <strong>清凉版 · 白袜</strong><br />
      <sub>清凉短裤 + 白色袜子</sub>
    </td>
    <td align="center" width="20%">
      <img src="src/assets/white/e444b9ae.png" width="130" alt="纯白版" /><br />
      <strong>纯白版</strong><br />
      <sub>白色低腰三角泳裤 + 白色袜子</sub>
    </td>
  </tr>
</table>

### 动作与互动图鉴（17 类主动作 / 25 帧全姿态展示）

<table>
  <tr>
    <td align="center" width="20%"><img src="src/assets/white/e444b9ae.png" width="115" alt="张望" /><br /><strong>张望</strong><br /><sub>东张西望日常待机</sub></td>
    <td align="center" width="20%"><img src="src/assets/white/e1abd8e0.png" width="115" alt="犯困托腮" /><br /><strong>犯困托腮</strong><br /><sub>熬夜陪伴困倦神态</sub></td>
    <td align="center" width="20%"><img src="src/assets/white/090bc39e.png" width="115" alt="睡着" /><br /><strong>睡着</strong><br /><sub>放松直接打瞌睡</sub></td>
    <td align="center" width="20%"><img src="src/assets/white/37f477e0.png" width="115" alt="玩手机" /><br /><strong>玩手机</strong><br /><sub>摸鱼低头滑手机</sub></td>
    <td align="center" width="20%"><img src="src/assets/white/1664efa8.png" width="115" alt="刺眼" /><br /><strong>刺眼</strong><br /><sub>被亮光晃到抬手遮挡</sub></td>
  </tr>
  <tr>
    <td align="center" width="20%"><img src="src/assets/white/e5af3c2c.png" width="115" alt="发呆" /><br /><strong>发呆</strong><br /><sub>放空脑袋呆滞表情</sub></td>
    <td align="center" width="20%"><img src="src/assets/white/09f322d8.png" width="115" alt="惊讶" /><br /><strong>惊讶</strong><br /><sub>突然被吓到一脸惊愕</sub></td>
    <td align="center" width="20%"><img src="src/assets/white/c0613087.png" width="115" alt="伸懒腰" /><br /><strong>伸懒腰</strong><br /><sub>等比还原体型，舒展拉伸</sub></td>
    <td align="center" width="20%"><img src="src/assets/white/260bbadc.png" width="115" alt="打哈欠" /><br /><strong>打哈欠</strong><br /><sub>困意上来张大嘴</sub></td>
    <td align="center" width="20%"><img src="src/assets/white/51eae148.png" width="115" alt="开心大笑 A" /><br /><strong>开心大笑 A</strong><br /><sub>心情超好放松姿态</sub></td>
  </tr>
  <tr>
    <td align="center" width="20%"><img src="src/assets/white/d92d4e0e.png" width="115" alt="开心大笑 B" /><br /><strong>开心大笑 B</strong><br /><sub>另一版大笑姿态</sub></td>
    <td align="center" width="20%"><img src="src/assets/white/typing.png" width="115" alt="敲键盘" /><br /><strong>敲键盘互动</strong><br /><sub>随按键敲击冒泡与流汗</sub></td>
    <td align="center" width="20%"><img src="src/assets/white/shy.png" width="115" alt="害羞挠头" /><br /><strong>害羞挠头</strong><br /><sub>悬停 2 秒泛红挠头</sub></td>
    <td align="center" width="20%"><img src="src/assets/white/struggle.png" width="115" alt="被拎起挣扎" /><br /><strong>被拎起挣扎</strong><br /><sub>抓点紧贴光标 + 头晕星星</sub></td>
    <td align="center" width="20%"><img src="src/assets/white/fall.png" width="115" alt="松手飞出" /><br /><strong>松手飞出</strong><br /><sub>脱手进入抛飞物理状态</sub></td>
  </tr>
  <tr>
    <td align="center" width="20%"><img src="src/assets/white/tumble.png" width="115" alt="落地翻滚" /><br /><strong>落地翻滚</strong><br /><sub>锚点贴齐任务栏并扬尘</sub></td>
    <td align="center" width="20%"><img src="src/assets/white/sign.png" width="115" alt="举牌提醒" /><br /><strong>举牌提醒</strong><br /><sub>定时提醒与每日闹钟</sub></td>
    <td align="center" width="20%"><img src="src/assets/white/hp1.png" width="115" alt="戴耳机听歌 1" /><br /><strong>戴耳机听歌 ①</strong><br /><sub>系统音频触发自动戴耳机</sub></td>
    <td align="center" width="20%"><img src="src/assets/white/hp2.png" width="115" alt="戴耳机听歌 2" /><br /><strong>戴耳机听歌 ②</strong><br /><sub>摇头晃脑循环帧</sub></td>
    <td align="center" width="20%"><img src="src/assets/white/hp3.png" width="115" alt="戴耳机听歌 3" /><br /><strong>戴耳机听歌 ③</strong><br /><sub>周围飘动音符粒子</sub></td>
  </tr>
  <tr>
    <td align="center" width="20%"><img src="src/assets/white/sock1.png" width="115" alt="扔袜子 1" /><br /><strong>扔袜子 ①</strong><br /><sub>提醒超时抬手脱袜</sub></td>
    <td align="center" width="20%"><img src="src/assets/white/sock2.png" width="115" alt="扔袜子 2" /><br /><strong>扔袜子 ②</strong><br /><sub>蓄力后摆姿势</sub></td>
    <td align="center" width="20%"><img src="src/assets/white/sock3.png" width="115" alt="扔袜子 3" /><br /><strong>扔袜子 ③</strong><br /><sub>袜子脱手瞬间</sub></td>
    <td align="center" width="20%"><img src="src/assets/white/sock4.png" width="115" alt="扔袜子 4" /><br /><strong>扔袜子 ④</strong><br /><sub>朝鼠标光标飞出</sub></td>
    <td align="center" width="20%"><img src="src/assets/white/sock5.png" width="115" alt="扔袜子 5" /><br /><strong>扔袜子 ⑤</strong><br /><sub>命中后显示星光反馈</sub></td>
  </tr>
</table>

---

## 核心特性与改进（`v2.2.2`）

- **全 19 类动作可预览、可选入轮播（「动作」设置栏）**：
  - 将原先仅能由事件触发的 8 类动画（敲键盘、害羞挠头、被拎起挣扎、松手飞出、落地翻滚、举牌提醒、扔袜子 5 帧动画、戴耳机听歌 3 帧动画）全部加入「设置 → 动作」列表并标有「触发」标签；默认均保持不勾选（不影响原有待机循环），可按需勾选加入循环或点击「预览」随时查看。

- **三皮肤完整并存（「原版」「清凉版」「纯白版」）**：
  - 完整保留源项目 [`dazhuang-pet/dazhuang`](https://github.com/dazhuang-pet/dazhuang) 的「原版（白背心）」与「清凉版」（黑/白袜全量原版素材）；
  - 新增独立平级「纯白版」（[`src/assets/white/`](src/assets/white)）：全 25 帧重制的白色低腰三角泳裤 + 白袜角色素材并完成边缘抗锯齿平滑，固定纯白配色，与另外两版无缝热切换。
- **融合上游 `v2.1.7` 交互增强**：
  - 系统托盘图标与菜单（设置 / 退出），跨桌宠拖拽文件/框选自动穿透、急甩头晕转圈星星、快速打字额头蓝色汗珠、「键盘监听」开关、「全屏置顶」开关、3 秒长按倒计时圆环、面板指针拖拽排序、圆形害羞头像与高 DPI 面板文字缩放补偿。
- **多显示器物理坐标系与高 DPI 稳定性**：Windows 统一使用物理像素坐标系并通过原子 `SetWindowPos` 更新位置尺寸，拦截 `ScaleFactorChanged` 恢复目标矩形；DWM 可视边框与 UWP `DWMWA_CLOAKED` 过滤；窗口跟随限同屏前台窗口、按显示器独立全屏隐藏。
- **事件驱动毫秒级任务栏置顶**：基于 `SetWinEventHook` 毫秒级维护任务栏/缩略图之上的 Z-order，同时避让系统右键菜单与其它置顶弹窗，消除悬停闪烁与菜单冲突。
- **25 动作统一着地锚点与抗锯齿遮罩优化**：统一 `600×712` 画布与精调着地锚点、体型归一化；抓取白衣顶点紧贴鼠标；任意缩放比例（15%~400%，默认 `30%`）下抛起落地严格对齐任务栏上边缘；落地烟尘、头晕星星与汗珠均随角色缩放线性等比调整；`96×144` 多级降采样穿透遮罩排除粒子特效残留；默认开启固定到窗体与开机自启。

---

## 交互操作一览

| 操作方式 | 效果说明 |
| --- | --- |
| **左键按住拖动** | 拎起大壮移动，白衣捏起处紧贴鼠标光标；甩得越快挣扎越剧烈并冒星星 |
| **拖动后快速甩出** | 沿脱手速度抛出，边缘反弹并在任务栏上边缘以着地锚点落地翻滚 |
| **左键原地长按 3 秒 / 鼠标右键 / 系统托盘** | 打开设置面板（首页 / 动作 / 外观 / 提醒 / 设置 / 帮助） |
| **Ctrl + 鼠标滚轮** | 以着地锚点为中心无级缩放桌宠大小（15% ~ 400%，默认 30%） |
| **鼠标悬停 2 秒** | 触发害羞泛红与挠头动作 |
| **复制文本后点击角色** | 剪贴板提醒有效期内一键带着内容跳转「新建提醒」 |
| **双击角色** | 关闭当前正在展示的举牌或飞袜提醒 |
| **全局快捷键（默认 `Ctrl+Alt+H`）** | 快速显示 / 隐藏桌宠（可在设置页自定义） |

---

## 下载与安装

### Windows 桌面端（`v2.2.2`）

可前往 [**Releases 页面**](https://github.com/LOWERTOP/DeskBoy/releases/latest) 或仓库 [`release/2.2.2/`](release/2.2.2) 目录下载：

- **`DeskBoy.exe`**：Windows 绿色单文件版（应用本体为 `DaZhuang`），下载即可双击运行，无需安装；配置文件 `pet.ini` 与日志 `dazhuang.log` 默认优先保存在同目录。
- **`DeskBoy-Portable.zip`**：绿色便携压缩包（内含 `DaZhuang.exe`）。
- **`DeskBoy-Setup.exe`**：Windows 标准安装程序。

---

## 本地开发与锚点校准

```bash
npm install
npm run dev      # 启动 Tauri 开发调试
npm run build    # 构建对应平台发行包
```

- 仓库配置了 [`.github/workflows/build-windows.yml`](.github/workflows/build-windows.yml)，推送 `v*` 标签自动触发 GitHub Actions 编译打包 `DeskBoy` Windows 发行版。
- 可直接用浏览器打开 [`scripts/anchor_picker.html`](scripts/anchor_picker.html) 切换四套皮肤视图微调 25 个动作的着地锚点与体型倍率。

---

## 致谢

- 感谢源项目 [`dazhuang-pet/dazhuang`](https://github.com/dazhuang-pet/dazhuang) 提供的角色设计、原版与清凉版美术素材、跨平台架构及 `v2.1.7` 新特性。
