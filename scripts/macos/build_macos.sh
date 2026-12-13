#!/usr/bin/env bash
# 大壮桌宠 · macOS 打包脚本
# 用法：
#   bash scripts/macos/build_macos.sh            # 只打本机架构
#   bash scripts/macos/build_macos.sh universal   # 打 Apple Silicon + Intel 通用包
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$root"

export PATH="$HOME/.cargo/bin:$PATH"
mode="${1:-native}"

echo "==> 同步前端资源"
if [ ! -d node_modules ]; then
  npm install --no-audit --no-fund
fi

if [ "$mode" = "universal" ]; then
  echo "==> 编译通用包（aarch64 + x86_64）"
  npx tauri build --target universal-apple-darwin --bundles dmg
  arch_tag="universal"
else
  echo "==> 编译本机架构包"
  npx tauri build --bundles dmg
  case "$(uname -m)" in
    arm64) arch_tag="aarch64" ;;
    *) arch_tag="x64" ;;
  esac
fi

out="$root/server/dist"
mkdir -p "$out"

version="$(python3 - <<'PY'
import json
print(json.load(open('src-tauri/tauri.conf.json'))['version'])
PY
)"

dmg="$(find src-tauri/target -path '*bundle/dmg/*.dmg' -newermt '-10 minutes' 2>/dev/null | sort | tail -1)"
if [ -z "$dmg" ]; then
  dmg="$(find src-tauri/target -path '*bundle/dmg/*.dmg' | sort | tail -1)"
fi
if [ -z "$dmg" ]; then
  echo "没有找到 dmg 产物，请检查上面的编译日志。" >&2
  exit 1
fi

if [ "$arch_tag" = "universal" ]; then
  cp "$dmg" "$out/DaZhuang.dmg"
  cp "$dmg" "$out/DaZhuang-aarch64.dmg"
  cp "$dmg" "$out/DaZhuang-x64.dmg"
else
  cp "$dmg" "$out/DaZhuang-$arch_tag.dmg"
fi
echo "    已复制：$dmg -> $out"

echo "==> 生成 latest.json"
python3 server/publish.py --version "$version" --dir "$out" \
  --notes "${NOTES:-macOS 构建 $version}"

echo
echo "完成。把 server/dist 整个目录上传到你的服务器即可供在线更新使用。"
echo "首次启动若提示辅助功能权限，请到「系统设置 → 隐私与安全性 → 辅助功能」勾选 DaZhuang。"
