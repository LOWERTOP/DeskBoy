<div align="center">
  <img src="scripts/icon.png" alt="大壮桌宠图标" width="112" />
  <h1>大壮桌宠 · DaZhuang DesktopPet</h1>
  <p><strong>坐在任务栏与窗口边缘的跨平台透明桌面伙伴（Windows / macOS / Android）</strong></p>
  <p>
    <a href="release/2.2.5"><img src="https://img.shields.io/badge/Version-v2.2.5-2563eb?style=flat-square" alt="Version v2.2.5" /></a>
    <img src="https://img.shields.io/badge/Framework-Tauri%202%20%2B%20Rust-f59e0b?style=flat-square" alt="Tauri 2 + Rust" />
    <img src="https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Android-10b981?style=flat-square" alt="Platforms" />
    <img src="https://img.shields.io/badge/Config-pet.ini-64748b?style=flat-square" alt="单文件配置" />
  </p>
  <p>
    <a href="#角色介绍关于大壮">角色档案</a> ·
    <a href="#造型与服装">造型与服装</a> ·
    <a href="#动作与互动图鉴">动作图鉴</a> ·
    <a href="#核心特性">核心特性</a> ·
    <a href="#下载与安装">下载与安装</a> ·
    <a href="#交互操作一览">操作指南</a> ·
    <a href="#本地开发与构建">开发构建</a>
  </p>
</div>

---

## 角色介绍：关于「大壮」

**大壮**是一位憨厚圆润、表情丰富、存在感拉满的桌面小伙伴。平时他会乖乖坐在任务栏上边缘或前台窗口的标题栏上陪你工作、学习和摸鱼：

- 你敲键盘，他跟着敲打并冒出按键气泡；
- 扬声器放起音乐，他会悄悄戴上耳机摇头晃脑；
- 鼠标在他身上悬停超过 2 秒，他会害羞泛红、挠头躲闪；
- 把他拎起来乱晃，他会抓狂挣扎；甩手抛出去，他会在桌面上一路弹跳翻滚，最后稳稳落回任务栏；
- 到了定时提醒时间，他会举牌提示，超时还不理，就朝你的鼠标光标扔一只袜子。

所有设置、陪伴统计与提醒事项统一保存在单个 `pet.ini` 里，程序目录整体拷贝即可迁移。

### 造型与服装

程序内置 **6 套服装**（正装 2 套 + 清凉 4 套），可在「设置面板 → 外观」实时热切换（600ms 交叉淡化，无闪烁）：

<table>
<tr>
<td align="center" width="33%"><img src="src/assets/standard/black_socks/e444b9ae.webp" width="140" alt="正装 · 黑袜"><br><strong>正装 · 黑袜</strong><br><sub>白衬衫 + 黑领带 + 西装 + 黑袜</sub></td>
<td align="center" width="33%"><img src="src/assets/standard/white_socks/e444b9ae.webp" width="140" alt="正装 · 白袜"><br><strong>正装 · 白袜</strong><br><sub>白衬衫 + 黑领带 + 西装 + 白袜</sub></td>
<td align="center" width="33%"><img src="src/assets/summer/P_black_socks/e444b9ae.webp" width="140" alt="清凉 · 黑袜"><br><strong>清凉 · 黑袜</strong><br><sub>黑色短裤 + 黑袜</sub></td>
</tr>
<tr>
<td align="center" width="33%"><img src="src/assets/summer/P_white_socks/e444b9ae.webp" width="140" alt="清凉 · 白袜"><br><strong>清凉 · 白袜</strong><br><sub>黑色短裤 + 白袜</sub></td>
<td align="center" width="33%"><img src="src/assets/summer/S_black_shorts/e444b9ae.webp" width="140" alt="清凉 · 黑短裤"><br><strong>清凉 · 黑短裤</strong><br><sub>黑色短裤 + 白袜（高清版）</sub></td>
<td align="center" width="33%"><img src="src/assets/summer/S_white_shorts/e444b9ae.webp" width="140" alt="清凉 · 白短裤"><br><strong>清凉 · 白短裤</strong><br><sub>白色短裤 + 白袜</sub></td>
</tr>
</table>

> 每套服装都是独立完整素材，切换时保持窗口大小、位置与当前动作不变；素材统一采用无损 WebP 存储，缺失时自动回退默认服装，避免花屏。

### 动作与互动图鉴（17 类动作 / 25 帧精调姿态，全部展示）

<table>
<tr>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/e444b9ae.webp" width="115" alt="张望"><br><strong>张望</strong><br><sub>东张西望的日常待机</sub></td>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/e1abd8e0.webp" width="115" alt="犯困托腮"><br><strong>犯困托腮</strong><br><sub>陪你熬夜时的困倦神态</sub></td>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/090bc39e.webp" width="115" alt="睡着"><br><strong>睡着</strong><br><sub>放松下来直接打瞌睡</sub></td>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/37f477e0.webp" width="115" alt="玩手机"><br><strong>玩手机</strong><br><sub>摸鱼时低头滑手机</sub></td>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/1664efa8.webp" width="115" alt="刺眼"><br><strong>刺眼</strong><br><sub>被亮光晃到抬手遮挡</sub></td>
</tr>
<tr>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/e5af3c2c.webp" width="115" alt="发呆"><br><strong>发呆</strong><br><sub>放空脑袋的呆滞表情</sub></td>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/09f322d8.webp" width="115" alt="惊讶"><br><strong>惊讶</strong><br><sub>突然被吓到的一脸惊愕</sub></td>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/c0613087.webp" width="115" alt="伸懒腰"><br><strong>伸懒腰</strong><br><sub>舒展全身的拉伸动作</sub></td>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/260bbadc.webp" width="115" alt="打哈欠"><br><strong>打哈欠</strong><br><sub>困意上来张大嘴</sub></td>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/51eae148.webp" width="115" alt="开心大笑"><br><strong>开心大笑 A</strong><br><sub>心情超好的放松姿态</sub></td>
</tr>
<tr>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/d92d4e0e.webp" width="115" alt="开心大笑 B"><br><strong>开心大笑 B</strong><br><sub>另一版大笑姿态</sub></td>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/typing.webp" width="115" alt="敲键盘"><br><strong>敲键盘互动</strong><br><sub>跟随每一次按键敲击冒泡</sub></td>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/shy.webp" width="115" alt="害羞挠头"><br><strong>害羞挠头</strong><br><sub>鼠标悬停 2 秒触发腮红害羞</sub></td>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/struggle.webp" width="115" alt="被拎起挣扎"><br><strong>被拎起挣扎</strong><br><sub>拎起后小幅摆动挣扎</sub></td>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/fall.webp" width="115" alt="松手飞出"><br><strong>松手飞出</strong><br><sub>脱手瞬间进入抛飞状态</sub></td>
</tr>
<tr>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/tumble.webp" width="115" alt="抛飞落地翻滚"><br><strong>落地翻滚</strong><br><sub>甩出弹跳翻滚后稳稳落坐</sub></td>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/sign.webp" width="115" alt="举牌提醒"><br><strong>举牌提醒</strong><br><sub>定时提醒 / 每日闹钟举牌展示</sub></td>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/hp1.webp" width="115" alt="戴耳机听歌 1"><br><strong>戴耳机听歌 ①</strong><br><sub>检测到扬声器出声自动戴耳机</sub></td>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/hp2.webp" width="115" alt="戴耳机听歌 2"><br><strong>戴耳机听歌 ②</strong><br><sub>摇头晃脑循环帧</sub></td>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/hp3.webp" width="115" alt="戴耳机听歌 3"><br><strong>戴耳机听歌 ③</strong><br><sub>循环帧，周围飘音符粒子</sub></td>
</tr>
<tr>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/sock1.webp" width="115" alt="扔袜子 1"><br><strong>扔袜子 ①</strong><br><sub>提醒超时，抬手准备脱袜</sub></td>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/sock2.webp" width="115" alt="扔袜子 2"><br><strong>扔袜子 ②</strong><br><sub>蓄力后摆姿势</sub></td>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/sock3.webp" width="115" alt="扔袜子 3"><br><strong>扔袜子 ③</strong><br><sub>袜子脱手的瞬间</sub></td>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/sock4.webp" width="115" alt="扔袜子 4"><br><strong>扔袜子 ④</strong><br><sub>袜子飞向鼠标光标</sub></td>
<td align="center" width="20%"><img src="src/assets/standard/black_socks/sock5.webp" width="115" alt="扔袜子 5"><br><strong>扔袜子 ⑤</strong><br><sub>命中光标后显示星光反馈</sub></td>
</tr>
</table>

> 以上为全部 25 帧：17 类主动作 + 3 帧听歌循环 + 5 帧扔袜子序列。所有动作支持自动眨眼、腿部微动与面部微表情补帧，切换采用预乘 Alpha 插值与缓入缓出过渡。

---

## 核心特性

- **窗口坐骑与跟随**：默认坐在任务栏上边缘；开启「跟随窗口」后自动吸附到前台窗口标题栏，可「固定到窗体」保持不动，并可开启「全屏置顶」覆盖全屏应用。
- **多屏与高 DPI**：窗口坐标按物理像素换算，125% / 150% 缩放的副屏、跨屏拖动时落点依然准确。
- **事件驱动置顶**：监听前台窗口切换事件即时校正层级，取代固定间隔轮询，切窗口时不会短暂被遮挡。
- **统一着地锚点**：所有姿势共用同一个臀部锚点对齐，动作切换与缩放不跳动；附带 `scripts/anchor_picker.html` 锚点校准工具。
- **动作预览**：设置面板动作列表每项带「预览」按钮，点一下立即试播，无需等待随机触发。
- **鼠标摇晃物理**：拖拽时按晃动速度注入横向摆动，甩得越猛挣扎越明显。
- **键盘敲击联动**：全局键盘监听覆盖主键盘、小键盘、功能键与控制键，按键气泡尺寸随内容自适应，特殊按键自动匹配字体，手腕随敲击节拍下压。
- **听歌姿态**：基于 `IAudioMeterInformation` 峰值检测，连续出声 0.8 秒切到耳机三帧循环并飘出音符粒子，静音 2 秒自动切回（不采集音频内容）。
- **系统音量提示**：轮询 Core Audio 读取系统主音量，任何调音方式（键盘、滑块、OSD）都会触发挥牌提示。
- **提醒与闹钟**：支持每日提醒，到点举牌；超时后循环朝光标扔袜子，直到手动取消；复制文字后点角色可一键带着内容新建提醒。
- **物理拖拽**：松手按拖拽速度抛出，抛物线飞行 + 落地翻滚回弹，全程只做位移不做图片剪切变形。
- **无级缩放**：`Ctrl + 鼠标滚轮` 或面板滑杆，15% ~ 400%，以臀部着地点为锚点原地缩放，不出现描边或模糊异常。
- **服装热切换**：正装（黑袜 / 白袜）与清凉（黑袜 / 白袜 / 黑短裤 / 白短裤）共 6 套，切换时保持窗口大小、位置与当前动作不变。
- **陪伴统计**：今日陪伴时长、摸头次数、敲键次数，随 `pet.ini` 一起保存。
- **在线更新**：内置更新地址（`https://kejiruanku.cc.cd/dazhuang/latest.json`），带版本校验与 SHA256 完整性校验，下载完成后自动拉起安装程序。
- **全局快捷键与托盘**：默认 `Ctrl+Alt+H` 一键隐藏 / 唤回（可自行录制修改），隐藏时降低 CPU 占用且闹钟提醒逻辑不中断；托盘图标提供「设置 / 退出」。
- **抗锯齿界面**：设置面板双缓冲绘制、输入框文本水平垂直双向居中，统一使用微软雅黑，Win7 下自动回退菜单图标字体。

---

## 交互操作一览

| 操作方式 | 效果说明 |
| --- | --- |
| **鼠标右键** | 打开设置面板（首页 / 动作 / 外观 / 提醒 / 设置 / 帮助） |
| **左键按住拖动** | 拎起大壮移动 |
| **拖动后快速甩出** | 沿脱手速度抛出，弹跳翻滚后在任务栏上边缘落地 |
| **拖动时快速摇晃** | 挣扎幅度随晃动速度变大，左右摆动更明显 |
| **设置面板「预览」按钮** | 立即试播指定动作，无需等待随机触发 |
| **双击角色** | 关闭当前正在展示的举牌 / 飞袜提醒 |
| **鼠标悬停 2 秒** | 触发害羞泛红与挠头动作（仅命中不透明像素时生效） |
| **Ctrl + 鼠标滚轮** | 无级缩放（15% ~ 400%，默认 40%） |
| **复制文本后点击角色** | 剪贴板提醒有效期内一键跳转「新建提醒」 |
| **全局快捷键（默认 `Ctrl+Alt+H`）** | 显示 / 隐藏桌宠，可在设置页自定义 |
| **托盘图标** | 左键菜单：打开设置 / 退出程序 |

---

## 下载与安装

### Windows 桌面端（推荐 `v2.2.5`）

可在 [**Releases 页面**](https://github.com/dazhuang-pet/dazhuang/releases/latest) 或仓库 [`release/2.2.5/`](release/2.2.5) 目录获取：

- **`DaZhuang.exe`** — 绿色单文件版，下载即可双击运行，无需安装；`pet.ini` 与日志优先保存在同目录，方便整体迁移。
- **`DaZhuang-Portable.zip`** — 绿色便携压缩包。
- **`DaZhuang-Setup.exe`** — 标准安装程序（NSIS），推荐用于在线更新。

> 精简版系统若缺少 WebView2 运行库，程序会给出中文提示并引导一键下载安装，不再弹出英文报错。

### Android 悬浮窗版

- **`DaZhuang.apk`** — 以悬浮窗运行，支持动作、拖拽、缩放、换肤与提醒。
- 历史版本：`release/2.1.7/DaZhuang.apk`、`release/2.0.5/DaZhuang.apk`。

### macOS

- **`DaZhuang_*.dmg`** — 通用二进制（Apple Silicon + Intel），由 GitHub Actions 的 macOS 运行器构建，挂在 [Releases](https://github.com/dazhuang-pet/dazhuang/releases/latest) 页面。
- 当前版本未做 Apple 签名与公证，首次打开请在 Finder 里右键 →「打开」；若被拦截可执行：

```bash
xattr -dr com.apple.quarantine /Applications/DaZhuang.app
```

- 首次启动后若提示辅助功能权限，请到「系统设置 → 隐私与安全性 → 辅助功能」勾选 `DaZhuang`。
- 也可自行构建：`bash scripts/macos/setup_macos.sh` + `bash scripts/macos/build_macos.sh universal`。

### 平台能力差异

| 能力 | Windows | macOS | Android |
| --- | --- | --- | --- |
| 跟随前台窗口 / 固定到窗体 | ✅ | ✅（需辅助功能权限） | ❌ |
| 全局键盘敲击互动 | ✅ | ❌ | ❌ |
| 扬声器听歌检测 | ✅ | ❌ | ❌ |
| 系统音量提示 | ✅ | ✅ | ❌ |
| 动作 / 拖拽 / 缩放 / 换肤 / 提醒 | ✅ | ✅ | ✅（悬浮窗） |

---

## 本地开发与构建

### 环境要求

- Node.js 20+
- Rust 稳定版工具链
- Windows：Visual Studio C++ 生成工具 + WebView2 运行时（Tauri 2 标准环境；运行时会自动检测并引导安装）
- macOS：Xcode 命令行工具
- Android（Windows 本机免安装方案）：`scripts/setup_android.ps1` 会把 JDK 17 / Android SDK / Gradle 下载到工程内 `tools/`，不改系统环境变量

### 常用命令

```bash
npm install
npm run dev      # 启动 Tauri 开发调试
npm run build    # 构建本平台发行包
```

### Windows 打包

```powershell
powershell -ExecutionPolicy Bypass -File scripts\build_windows.ps1
```

产物输出到 `src-tauri\target\release\`，并自动复制安装包 / 绿色版到 `server\dist`，同时生成在线更新清单 `latest.json`。

### Android 打包

```powershell
powershell -ExecutionPolicy Bypass -File scripts\setup_android.ps1      # 首次：准备工具链
powershell -ExecutionPolicy Bypass -File scripts\sync_android_assets.ps1 # 前端改动后：同步素材
powershell -ExecutionPolicy Bypass -File scripts\build_android.ps1      # 生成 debug APK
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

> 签名文件与 `keystore.properties` 均已加入 `.gitignore`，请自行备份 keystore 与密码，丢失后无法对已安装用户做覆盖更新。

### macOS 打包

```bash
bash scripts/macos/setup_macos.sh          # 首次：安装 Xcode CLT / Homebrew / Node / Rust
bash scripts/macos/build_macos.sh          # 打本机架构 dmg
bash scripts/macos/build_macos.sh universal # 打 Apple Silicon + Intel 通用包
```

### 在线更新服务

`server/publish.py` 会扫描 `server/dist` 中的应用包并生成带 SHA256 的 `latest.json`。把整个 `server/dist` 目录上传到静态服务器后，客户端「设置 → 在线更新 → 检查更新」会读取内置的 `latest.json` 地址，无需手动配置。

---

## 配置文件说明

所有数据集中在单个 `pet.ini`：

```ini
[pet]
scale = 0.400          ; 缩放比例 0.15 ~ 4.00
follow = 1             ; 跟随前台窗口
pin = 0                ; 固定到窗体
skin = std_black        ; std_black / std_white / summer_black_socks / summer_white_socks / summer_black_shorts / summer_white_shorts
hide_key = Ctrl+Alt+H  ; 全局隐藏快捷键

[stat]
touch = 0              ; 摸头次数
keys = 0               ; 敲键次数
secs = 0.0             ; 今日陪伴时长

[r1]
due = 1767225600.000   ; 到期时间戳
text = 起来喝水
daily = 1              ; 每日重复
```

---

## 目录结构

```text
dazhuang/
├── src/                 # 前端界面与动作渲染引擎
│   ├── assets/          # 六套服装素材（standard / summer，无损 WebP）
│   ├── css/             # 桌宠窗体与设置面板样式
│   └── js/              # config / engine / petmain / panel / bridge / eyes / sock
├── src-tauri/           # Tauri 2 Rust 后端（置顶守护、键鼠/剪贴板/音频监听、托盘、在线更新）
├── android/             # Android 悬浮窗壳工程（Kotlin + WebView）
├── scripts/             # 构建脚本、图标生成、Android 素材同步
│   └── macos/           # macOS 环境安装与打包脚本
├── server/              # 在线更新发布脚本与 dist 产物目录
└── release/             # 各版本归档包（EXE / Portable / Setup / APK）
```

---

## 致谢

- 角色设计、美术素材与跨平台框架由本项目沉淀，欢迎基于 [`dazhuang-pet/dazhuang`](https://github.com/dazhuang-pet/dazhuang) 继续二次创作。
- 桌面端多显示器与锚点校准等深度优化的社区分支见 [`LOWERTOP/DesktopPet`](https://github.com/LOWERTOP/DesktopPet)。
