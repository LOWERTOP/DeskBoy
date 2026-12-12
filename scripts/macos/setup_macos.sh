#!/usr/bin/env bash
# 大壮桌宠 · macOS 构建环境安装脚本（在 Mac 上执行，仅需一次）
# 用法：bash scripts/macos/setup_macos.sh
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$root"

echo "==> 检查 Xcode 命令行工具"
if ! xcode-select -p >/dev/null 2>&1; then
  echo "未安装 Xcode 命令行工具，正在触发安装（会弹出系统对话框）…"
  xcode-select --install || true
  echo "请等安装完成后重新运行本脚本。"
  exit 1
fi
echo "    已安装：$(xcode-select -p)"

echo "==> 检查 Homebrew"
if ! command -v brew >/dev/null 2>&1; then
  echo "未找到 Homebrew，正在安装…"
  /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
fi

echo "==> 检查 Node.js"
if ! command -v node >/dev/null 2>&1; then
  brew install node
fi
echo "    node $(node -v)"

echo "==> 检查 Rust"
if ! command -v rustc >/dev/null 2>&1; then
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y
  # shellcheck disable=SC1091
  source "$HOME/.cargo/env"
fi
echo "    $(rustc -V)"
rustup target add aarch64-apple-darwin x86_64-apple-darwin

echo "==> 安装前端依赖"
if [ ! -d node_modules ]; then
  npm install --no-audit --no-fund
fi

echo "==> 检查 Python 3（用于生成更新清单）"
python3 -V || echo "    未找到 python3，可执行 brew install python3"

echo
echo "环境就绪。下一步："
echo "  1) 打包本机架构：bash scripts/macos/build_macos.sh"
echo "  2) 打包双架构通用包：bash scripts/macos/build_macos.sh universal"
echo "  3) 首次运行桌宠时，到「系统设置 → 隐私与安全性 → 辅助功能」里勾选 DaZhuang，"
echo "     否则全局快捷键和前台窗口跟随不可用。"
