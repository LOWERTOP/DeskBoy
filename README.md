<div align="center">
  <img src="scripts/icon.png" alt="大壮桌宠图标" width="112" />
  <h1>大壮桌宠 · DaZhuang DesktopPet</h1>
  <p><strong>坐在任务栏与窗口边缘的跨平台透明桌面伙伴（Windows / macOS / Android）</strong></p>
  <p>
    <a href="release/2.1.7">
      <img src="https://img.shields.io/badge/Version-v2.1.7-2563eb?style=flat-square" alt="Version v2.1.7" />
    </a>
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

程序内置 **2 套皮肤 × 2 种袜子配色**，可在「设置面板 → 外观」实时热切换（600ms 交叉淡化，无闪烁）：

<table>
  <tr>
    <td align="center" width="25%">
      <img src="src/assets/e444b9ae.png" width="140" alt="原版 · 白色袜子" />

      <strong>原版 · 白色袜子</strong>

      <sub>白背心 + 黑色短裤 + 白袜</sub>
    </td>
    <td align="center" width="25%">
      <img src="src/assets/black_socks/e444b9ae.png" width="140" alt="原版 · 黑色袜子" />

      <strong>原版 · 黑色袜子</strong>

      <sub>白背心 + 黑色短裤 + 黑袜</sub>
    </td>
    <td align="center" width="25%">
      <img src="src/assets/summer/e444b9ae.png" width="140" alt="清凉版 · 白色服装" />

      <strong>清凉版 · 白色</strong>

      <sub>清爽短裤 + 白袜</sub>
    </td>
    <td align="center" width="25%">
      <img src="src/assets/summer/black_socks/e444b9ae.png" width="140" alt="清凉版 · 黑色服装" />

      <strong>清凉版 · 黑色</strong>

      <sub>清爽短裤 + 黑袜</sub>
    </td>
  </tr>
</table>

> 配色切换采用运行时像素处理，无需重新加载素材；素材缺失时自动回退默认皮肤，避免花屏。

### 动作与互动图鉴（17 类动作 / 25 帧精调姿态，全部展示）

<table>
  <tr>
    <td align="center" width="20%">
      <img src="src/assets/e444b9ae.png" width="115" alt="张望" />

      <strong>张望</strong>

      <sub>东张西望的日常待机</sub>
    </td>
    <td align="center" width="20%">
      <img src="src/assets/e1abd8e0.png" width="115" alt="犯困托腮" />

      <strong>犯困托腮</strong>

      <sub>陪你熬夜时的困倦神态</sub>
    </td>
    <td align="center" width="20%">
      <img src="src/assets/090bc39e.png" width="115" alt="睡着" />

      <strong>睡着</strong>

      <sub>放松下来直接打瞌睡</sub>
    </td>
    <td align="center" width="20%">
      <img src="src/assets/37f477e0.png" width="115" alt="玩手机" />

      <strong>玩手机</strong>

      <sub>摸鱼时低头滑手机</sub>
    </td>
    <td align="center" width="20%">
      <img src="src/assets/1664efa8.png" width="115" alt="刺眼" />

      <strong>刺眼</strong>

      <sub>被亮光晃到抬手遮挡</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="20%">
      <img src="src/assets/e5af3c2c.png" width="115" alt="发呆" />

      <strong>发呆</strong>

      <sub>放空脑袋的呆滞表情</sub>
    </td>
    <td align="center" width="20%">
      <img src="src/assets/09f322d8.png" width="115" alt="惊讶" />

      <strong>惊讶</strong>

      <sub>突然被吓到的一脸惊愕</sub>
    </td>
    <td align="center" width="20%">
      <img src="src/assets/c0613087.png" width="115" alt="伸懒腰" />

      <strong>伸懒腰</strong>

      <sub>舒展全身的拉伸动作</sub>
    </td>
    <td align="center" width="20%">
      <img src="src/assets/260bbadc.png" width="115" alt="打哈欠" />

      <strong>打哈欠</strong>

      <sub>困意上来张大嘴</sub>
    </td>
    <td align="center" width="20%">
      <img src="src/assets/51eae148.png" width="115" alt="开心大笑" />

      <strong>开心大笑 A</strong>

      <sub>心情超好的放松姿态</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="20%">
      <img src="src/assets/d92d4e0e.png" width="115" alt="开心大笑 B" />

      <strong>开心大笑 B</strong>

      <sub>另一版大笑姿态</sub>
    </td>
    <td align="center" width="20%">
      <img src="src/assets/typing.png" width="115" alt="敲键盘" />

      <strong>敲键盘互动</strong>

      <sub>跟随每一次按键敲击冒泡</sub>
    </td>
    <td align="center" width="20%">
      <img src="src/assets/shy.png" width="115" alt="害羞挠头" />

      <strong>害羞挠头</strong>

      <sub>鼠标悬停 2 秒触发腮红害羞</sub>
    </td>
    <td align="center" width="20%">
      <img src="src/assets/struggle.png" width="115" alt="被拎起挣扎" />

      <strong>被拎起挣扎</strong>

      <sub>拎起后小幅摆动挣扎</sub>
    </td>
    <td align="center" width="20%">
      <img src="src/assets/fall.png" width="115" alt="松手飞出" />

      <strong>松手飞出</strong>

      <sub>脱手瞬间进入抛飞状态</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="20%">
      <img src="src/assets/tumble.png" width="115" alt="抛飞落地翻滚" />

      <strong>落地翻滚</strong>

      <sub>甩出弹跳翻滚后稳稳落坐</sub>
    </td>
    <td align="center" width="20%">
      <img src="src/assets/sign.png" width="115" alt="举牌提醒" />

      <strong>举牌提醒</strong>

      <sub>定时提醒 / 每日闹钟举牌展示</sub>
    </td>
    <td align="center" width="20%">
      <img src="src/assets/hp1.png" width="115" alt="戴耳机听歌 1" />

      <strong>戴耳机听歌 ①</strong>

      <sub>检测到扬声器出声自动戴耳机</sub>
    </td>
    <td align="center" width="20%">
      <img src="src/assets/hp2.png" width="115" alt="戴耳机听歌 2" />

      <strong>戴耳机听歌 ②</strong>

      <sub>摇头晃脑循环帧</sub>
    </td>
    <td align="center" width="20%">
      <img src="src/assets/hp3.png" width="115" alt="戴耳机听歌 3" />

      <strong>戴耳机听歌 ③</strong>

      <sub>循环帧，周围飘音符粒子</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="20%">
      <img src="src/assets/sock1.png" width="115" alt="扔袜子 1" />

      <strong>扔袜子 ①</strong>

      <sub>提醒超时，抬手准备脱袜</sub>
    </td>
    <td align="center" width="20%">
      <img src="src/assets/sock2.png" width="115" alt="扔袜子 2" />

      <strong>扔袜子 ②</strong>

      <sub>蓄力后摆姿势</sub>
    </td>
    <td align="center" width="20%">
      <img src="src/assets/sock3.png" width="115" alt="扔袜子 3" />

      <strong>扔袜子 ③</strong>

      <sub>袜子脱手的瞬间</sub>
    </td>
    <td align="center" width="20%">
      <img src="src/assets/sock4.png" width="115" alt="扔袜子 4" />

      <strong>扔袜子 ④</strong>

      <sub>袜子飞向鼠标光标</sub>
    </td>
    <td align="center" width="20%">
      <img src="src/assets/sock5.png" width="115" alt="扔袜子 5" />

      <strong>扔袜子 ⑤</strong>

      <sub>命中光标后显示星光反馈</sub>
    </td>
  </tr>
</table>

> 以上为全部 25 帧：17 类主动作 + 3 帧听歌循环 + 5 帧扔袜子序列。所有动作支持自动眨眼、腿部微动与面部微表情补帧，切换采用预乘 Alpha 插值与缓入缓出过渡。

---

## 核心特性

- **窗口坐骑与跟随**：默认坐在任务栏上边缘；开启「跟随窗口」后自动吸附到前台窗口标题栏，可「固定到窗体」保持不动，并可开启「全屏置顶」覆盖全屏应用。
- **键盘敲击联动**：全局键盘监听覆盖主键盘、小键盘、功能键与控制键，按键气泡尺寸随内容自适应，特殊按键自动匹配字体，手腕随敲击节拍下压。
- **听歌姿态**：基于 `IAudioMeterInformation` 峰值检测，连续出声 0.8 秒切到耳机三帧循环并飘出音符粒子，静音 2 秒自动切回（不采集音频内容）。
- **系统音量提示**：轮询 Core Audio 读取系统主音量，任何调音方式（键盘、滑块、OSD）都会触发挥牌提示。
- **提醒与闹钟**：支持每日提醒、批量添加（每行可用 `|`、`｜`、`,`、`，` 单独指定时间），到点举牌；超时后循环朝光标扔袜子，直到手动取消；复制文字后点角色可一键带着内容新建提醒。
- **物理拖拽**：松手按拖拽速度抛出，抛物线飞行 + 落地翻滚回弹，全程只做位移不做图片剪切变形。
- **无级缩放**：`Ctrl + 鼠标滚轮` 或面板滑杆，15% ~ 400%，以臀部着地点为锚点原地缩放，不出现描边或模糊异常。
- **皮肤热切换**：原版 / 清凉版 × 黑白袜子，切换时保持窗口大小、位置与当前动作不变。
- **陪伴统计**：今日陪伴时长、摸头次数、敲键次数，随 `pet.ini` 一起保存。
- **在线更新**：可配置自建更新地址（`latest.json`），带版本校验与 SHA256 完整性校验，下载完成后自动拉起安装程序。
- **全局快捷键与托盘**：默认 `Ctrl+Alt+H` 一键隐藏 / 唤回（可自行录制修改），隐藏时降低 CPU 占用且闹钟提醒逻辑不中断；托盘图标提供「设置 / 退出」。
- **抗锯齿界面**：设置面板双缓冲绘制、输入框文本水平垂直双向居中，统一使用微软雅黑，Win7 下自动回退菜单图标字体。

---

## 交互操作一览

| 操作方式 | 效果说明 |
| --- | --- |
| **鼠标右键** | 打开设置面板（首页 / 动作 / 外观 / 提醒 / 设置 / 帮助） |
| **左键按住拖动** | 拎起大壮移动 |
| **拖动后快速甩出** | 沿脱手速度抛出，弹跳翻滚后在任务栏上边缘落地 |
| **双击角色** | 关闭当前正在展示的举牌 / 飞袜提醒 |
| **鼠标悬停 2 秒** | 触发害羞泛红与挠头动作（仅命中不透明像素时生效） |
| **Ctrl + 鼠标滚轮** | 无级缩放（15% ~ 400%，默认 40%） |
| **复制文本后点击角色** | 剪贴板提醒有效期内一键跳转「新建提醒」 |
| **全局快捷键（默认 `Ctrl+Alt+H`）** | 显示 / 隐藏桌宠，可在设置页自定义 |
| **托盘图标** | 左键菜单：打开设置 / 退出程序 |

---

## 下载与安装

### Windows 桌面端（推荐 `v2.1.7`）

可在 [**Releases 页面**](https://github.com/dazhuang-pet/dazhuang/releases/latest) 或仓库 [`release/2.1.7/`](release/2.1.7) 目录获取：

- **`DaZhuang.exe`** — 绿色单文件版，下载即可双击运行，无需安装；`pet.ini` 与日志优先保存在同目录，方便整体迁移。
- **`DaZhuang-Portable.zip`** — 绿色便携压缩包。
- **`DaZhuang-Setup.exe`** — 标准安装程序（NSIS）。

### Android 悬浮窗版

- **`DaZhuang.apk`** — 以悬浮窗运行，支持动作、拖拽、缩放、换肤与提醒。
- 历史版本：`release/2.0.5/DaZhuang.apk`。

### macOS

需在 Mac 上自行构建（见下文构建章节）。首次启动后若提示辅助功能权限，请到「系统设置 → 隐私与安全性 → 辅助功能」勾选 `DaZhuang`。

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
- Windows：Visual Studio C++ 生成工具 + WebView2 运行时（Tauri 2 标准环境）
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

### macOS 打包

```bash
bash scripts/macos/setup_macos.sh          # 首次：安装 Xcode CLT / Homebrew / Node / Rust
bash scripts/macos/build_macos.sh          # 打本机架构 dmg
bash scripts/macos/build_macos.sh universal # 打 Apple Silicon + Intel 通用包
```

### 在线更新服务

`server/publish.py` 会扫描 `server/dist` 中的应用包并生成带 SHA256 的 `latest.json`。把整个 `server/dist` 目录上传到任意静态服务器，然后在「设置 → 在线更新 → 更新地址」里填写该 `latest.json` 的地址即可。

---

## 配置文件说明

所有数据集中在单个 `pet.ini`：

```ini
[pet]
scale = 0.400          ; 缩放比例 0.15 ~ 4.00
follow = 1             ; 跟随前台窗口
pin = 0                ; 固定到窗体
skin = base            ; base 原版 / summer 清凉版
sock_black = 1         ; 1 黑袜 / 0 白袜
hide_key = Ctrl+Alt+H  ; 全局隐藏快捷键
update_url =           ; 在线更新 latest.json 地址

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
│   ├── assets/          # 原版 / 黑袜 / 清凉版素材（PNG）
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
