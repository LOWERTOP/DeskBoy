<div align="center">
  <img src="scripts/icon.png" alt="大壮桌宠图标" width="112" />
  <h1>大壮桌宠 · DaZhuang DesktopPet</h1>
  <p><strong>坐镇任务栏与窗口边缘的跨平台透明桌面伙伴（Windows / macOS / Android）</strong></p>
  <p>
    <a href="https://github.com/LOWERTOP/DesktopPet/releases/latest">
      <img src="https://img.shields.io/badge/Version-v2.1.5-2563eb?style=flat-square" alt="Version v2.1.5" />
    </a>
    <img src="https://img.shields.io/badge/Framework-Tauri%202%20%2B%20Rust-f59e0b?style=flat-square" alt="Tauri 2" />
    <img src="https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Android-10b981?style=flat-square" alt="Platforms" />
    <a href="https://github.com/dazhuang-pet/dazhuang">
      <img src="https://img.shields.io/badge/Upstream-dazhuang--pet%2Fdazhuang-64748b?style=flat-square" alt="Upstream" />
    </a>
  </p>
  <p>
    <a href="#角色介绍关于大壮">角色档案与图鉴</a> ·
    <a href="#关于本项目桌面端深度优化版">桌面端优化说明</a> ·
    <a href="#下载与安装">下载与安装</a> ·
    <a href="#交互操作一览">操作指南</a> ·
    <a href="#本地开发与锚点校准">开发构建</a>
  </p>
</div>

---

## 角色介绍：关于「大壮」

**大壮**是一位憨厚圆润、表情丰富、存在感拉满的桌面小伙伴。平时他会乖乖坐在你的任务栏上边缘或前台窗口边框上陪你工作、学习和摸鱼——会在你敲键盘时跟着敲打并冒出字母气泡，在扬声器响起音乐时悄悄戴上耳机摇头晃脑，被鼠标悬停盯久了还会害羞泛红、挠头躲闪；要是把他拎起来乱晃，他会抓狂挣扎，甩手抛出去则会在桌面上一路弹跳翻滚，最后稳稳落坐回任务栏。到了定时提醒时间，他甚至会举牌提醒，超时不理还会朝你的鼠标光标扔出一只袜子。

### 造型与服装展示

程序内置 **2 套皮肤 × 2 种配色**，可在「设置面板 → 外观」实时热切换：

<table>
  <tr>
    <td align="center" width="25%">
      <img src="src/assets/black_socks/e444b9ae.png" width="140" alt="原版（白背心 · 黑色袜子）" /><br />
      <strong>原版 · 黑色袜子</strong><br />
      <sub>白背心 + 黑色短裤 + 黑袜</sub>
    </td>
    <td align="center" width="25%">
      <img src="src/assets/e444b9ae.png" width="140" alt="原版（白背心 · 白色袜子）" /><br />
      <strong>原版 · 白色袜子</strong><br />
      <sub>白背心 + 黑色短裤 + 白袜</sub>
    </td>
    <td align="center" width="25%">
      <img src="src/assets/summer/black_socks/e444b9ae.png" width="140" alt="清凉版 · 黑色服装" /><br />
      <strong>清凉版 · 黑色服装</strong><br />
      <sub>清凉短裤 + 黑色袜子</sub>
    </td>
    <td align="center" width="25%">
      <img src="src/assets/summer/e444b9ae.png" width="140" alt="清凉版 · 白色服装" /><br />
      <strong>清凉版 · 白色服装</strong><br />
      <sub>白色低腰三角泳裤 + 白色袜子</sub>
    </td>
  </tr>
</table>

### 动作与互动图鉴（共 17 类动作 / 25 帧精调姿态）

<table>
  <tr>
    <td align="center" width="20%">
      <img src="src/assets/51eae148.png" width="115" alt="开心大笑" /><br />
      <strong>开心大笑</strong><br />
      <sub>闲暇放松、心情超好</sub>
    </td>
    <td align="center" width="20%">
      <img src="src/assets/e1abd8e0.png" width="115" alt="犯困托腮" /><br />
      <strong>犯困托腮</strong><br />
      <sub>陪你熬夜时的困倦神态</sub>
    </td>
    <td align="center" width="20%">
      <img src="src/assets/c0613087.png" width="115" alt="伸懒腰" /><br />
      <strong>伸懒腰</strong><br />
      <sub>全画幅还原不缩水，拉伸舒展</sub>
    </td>
    <td align="center" width="20%">
      <img src="src/assets/typing.png" width="115" alt="敲键盘" /><br />
      <strong>敲键盘互动</strong><br />
      <sub>随全球按键节拍冒泡敲击</sub>
    </td>
    <td align="center" width="20%">
      <img src="src/assets/hp1.png" width="115" alt="戴耳机听歌" /><br />
      <strong>戴耳机听歌</strong><br />
      <sub>检测系统音频峰值自动戴耳机</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="20%">
      <img src="src/assets/shy.png" width="115" alt="害羞挠头" /><br />
      <strong>害羞挠头</strong><br />
      <sub>鼠标悬停 2 秒触发腮红害羞</sub>
    </td>
    <td align="center" width="20%">
      <img src="src/assets/struggle.png" width="115" alt="被拎起挣扎" /><br />
      <strong>被拎起挣扎</strong><br />
      <sub>拎起顶点紧贴鼠标并摆动</sub>
    </td>
    <td align="center" width="20%">
      <img src="src/assets/tumble.png" width="115" alt="抛飞落地翻滚" /><br />
      <strong>落地翻滚</strong><br />
      <sub>甩出弹跳、扬起等比灰尘</sub>
    </td>
    <td align="center" width="20%">
      <img src="src/assets/sign.png" width="115" alt="举牌提醒" /><br />
      <strong>举牌提醒</strong><br />
      <sub>定时提醒 / 每日闹钟举牌展示</sub>
    </td>
    <td align="center" width="20%">
      <img src="src/assets/sock5.png" width="115" alt="脱袜投掷" /><br />
      <strong>超时扔袜子</strong><br />
      <sub>提醒未处理时脱袜飞向光标</sub>
    </td>
  </tr>
</table>

> 完整循环与互动还包含：**张望** (`glance`)、**睡着** (`sad`)、**玩手机** (`phone`)、**刺眼** (`bored`)、**发呆** (`blank`)、**惊讶** (`surprise`)、**打哈欠** (`yawn`)、**开心大笑 B** (`laugh2`)、**松手飞出** (`fall`)，支持自动眨眼、腿部微动、音符飘动与系统音量 OSD 提示。

---

## 关于本项目（桌面端深度优化版）

本仓库是基于源项目 [`dazhuang-pet/dazhuang`](https://github.com/dazhuang-pet/dazhuang)（`v2.0.5`）的桌面端深度改进分支（`v2.0.6 ~ v2.1.5`），重点解决了 Windows 多显示器、任务栏层级、动作定位与外观表现等核心体验问题：

- **多显示器与高 DPI 物理坐标系重构**：Windows 统一使用物理像素坐标系并通过单次原子 `SetWindowPos` 更新窗口矩形，拦截 `ScaleFactorChanged` 恢复目标位置，彻底修复拖动到副屏后突跳回主屏右下角或偏移的问题；窗口跟随限定同屏前台窗口、按显示器独立全屏隐藏。
- **任务栏置顶防遮挡与防闪烁**：基于 `SetWinEventHook(EVENT_OBJECT_SHOW, EVENT_OBJECT_REORDER)` 实现毫秒级事件驱动置顶守护，鼠标滑过任务栏图标或弹出缩略图预览时不再被任务栏遮挡或闪烁。
- **25 动作统一着地锚点与体型归一化**：引入统一动作画布 `600×712`（着地基准点 `(284, 496)`），校准全部 25 个动作的着地锚点与比例系数（解决“伸懒腰”等大动作等比缩小跳变），滚轮/滑杆缩放以锚点原地不动。
- **抓取锁死光标与任意尺寸严格落坐**：拎起挣扎时白衣尖端始终紧贴鼠标光标、原地轻点不漂移；抛起落地及任务栏落坐无论角色缩放到多大（15%~400%），均严格将锚点对准任务栏上边缘；落地烟尘随角色大小线性等比缩放。
- **清凉版白色泳裤重制与默认体验优化**：将清凉版“袜子颜色”升级为“服装颜色”，重制白色模式全套 25 张低腰三角泳裤素材并清理深色残留；默认大小设为 `30%`、默认关闭跟随窗口、默认开启固定到窗体与开机自启，修复设置面板阴影边缘裁切与飞袜抛物线弧度问题。
- **内置可视化锚点校准工具与自动化构建**：新增免安装单页工具 [`scripts/anchor_picker.html`](scripts/anchor_picker.html) 与 GitHub Actions Windows 自动发行工作流 [`.github/workflows/build-windows.yml`](.github/workflows/build-windows.yml)。

---

## 交互操作一览

| 操作方式 | 效果说明 |
| --- | --- |
| **左键按住拖动** | 拎起大壮移动，白衣捏起处紧贴鼠标光标 |
| **拖动后快速甩出** | 沿脱手速度抛出，触碰工作区边缘反弹并在任务栏上边缘落地翻滚 |
| **鼠标右键** | 在桌宠所在屏幕打开设置面板（首页 / 动作 / 外观 / 提醒 / 设置 / 帮助） |
| **Ctrl + 鼠标滚轮** | 以着地锚点为中心无级缩放桌宠大小（15% ~ 400%，默认 30%） |
| **鼠标悬停 2 秒** | 触发害羞泛红与挠头动作 |
| **复制文本后点击角色** | 剪贴板提醒有效期内一键带着内容跳转「新建提醒」 |
| **双击角色** | 关闭当前正在展示的举牌或飞袜提醒 |
| **全局快捷键（默认 `Ctrl+Alt+H`）** | 快速显示 / 隐藏桌宠（可在设置页自定义） |

---

## 下载与安装

### Windows 桌面端（推荐 `v2.1.5`）

可前往 [**Releases 页面**](https://github.com/LOWERTOP/DesktopPet/releases/latest) 或仓库 [`release/2.1.5/`](release/2.1.5) 目录下载：

- **`DaZhuang.exe`**：Windows 绿色单文件版，下载即可双击运行，无需安装；配置文件 `pet.ini` 与日志默认优先保存在同目录，方便随文件夹整体迁移。
- **`DaZhuang-Portable.zip`**：绿色便携压缩包。
- **`DaZhuang-Setup.exe`**：Windows 标准安装程序。

### Android 悬浮窗版本

- 可在 [`release/2.0.5/DaZhuang.apk`](release/2.0.5/DaZhuang.apk) 获取 Android 安装包。

> 提示：所有配置、陪伴统计（今日陪伴时长 / 摸头次数 / 敲键次数）与提醒事项统一保存在单个 `pet.ini` 中。

---

## 本地开发与锚点校准

### 环境要求

- Node.js 20+
- Rust 工具链（stable）与 Windows MSVC / WebView2 运行时（Tauri 2 标准环境）

### 常用命令

```bash
npm install
npm run dev      # 启动 Tauri 开发调试
npm run build    # 构建对应平台发行包
```

- 仓库已配置 [`.github/workflows/build-windows.yml`](.github/workflows/build-windows.yml)，推送 `v*` 标签即可在 GitHub Actions 中自动编译 Windows 发行版并上传至 Release。
- 若需自行微调各动作着地锚点或体型比例，可直接用浏览器打开 [`scripts/anchor_picker.html`](scripts/anchor_picker.html)，支持叠影对齐、批览网格及配置导入导出。

---

## 目录结构

```text
DesktopPet/
├── src/                    # 前端界面、动作渲染引擎、外观面板与 3 套皮肤素材
│   ├── assets/             # 原版 / 黑袜 / 清凉版（白色泳裤 & 黑色服装）PNG 素材
│   ├── css/                # 主窗体与设置面板样式
│   └── js/                 # config.js / engine.js / petmain.js / panel.js / bridge.js / eyes.js / sock.js
├── src-tauri/              # Tauri 2 Rust 后端（Windows WinEvent 置顶、DWM、键鼠/剪贴板/音频监听）
├── android/                # Android 原生悬浮窗壳工程
├── scripts/                # 构建脚本、图标生成与可视化锚点校准工具 anchor_picker.html
├── server/                 # 在线更新服务端发布脚本
└── release/                # 各版本已构建归档包（Windows EXE / Portable / Setup / APK）
```

## 致谢

- 感谢源项目 [`dazhuang-pet/dazhuang`](https://github.com/dazhuang-pet/dazhuang) 提供的角色设计、美术素材与跨平台框架基础。
