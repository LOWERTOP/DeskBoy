# 大壮桌宠 · Android 打包脚本（Windows 本机，免安装工具链）
# 用法：
#   powershell -ExecutionPolicy Bypass -File scripts\build_android.ps1            # debug 包，可直接安装
#   powershell -ExecutionPolicy Bypass -File scripts\build_android.ps1 -Release   # release 包（需 keystore.properties）
param(
  [switch]$Release
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$tools = Join-Path $root 'tools'
$javaHome = Join-Path $tools 'jdk17'
$sdkDir = Join-Path $tools 'android-sdk'
$gradle = Join-Path $tools 'gradle-8.9\bin\gradle.bat'

foreach ($p in @($javaHome, $sdkDir, $gradle)) {
  if (-not (Test-Path $p)) {
    throw "缺少工具链：$p。请先运行 scripts\setup_android.ps1"
  }
}

$env:JAVA_HOME = $javaHome
$env:ANDROID_HOME = $sdkDir
$env:ANDROID_SDK_ROOT = $sdkDir

# 同步前端资源（改了 src 之后必须同步）
& (Join-Path $PSScriptRoot 'sync_android_assets.ps1')

$task = if ($Release) { 'assembleRelease' } else { 'assembleDebug' }
Write-Host "Gradle: $task"
& $gradle -p (Join-Path $root 'android') $task --console=plain
if ($LASTEXITCODE -ne 0) { throw 'gradle build failed' }

$apkDir = if ($Release) { 'android\app\build\outputs\apk\release' } else { 'android\app\build\outputs\apk\debug' }
$apk = Get-ChildItem (Join-Path $root $apkDir) -Filter *.apk -ErrorAction SilentlyContinue |
  Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $apk) { throw "没有找到 APK 产物：$apkDir" }

if ($apk.Name -match 'unsigned') {
  Write-Warning "当前 release 包未签名（$($apk.Name)），无法安装/在线更新。"
  Write-Warning "请在 android\keystore.properties 配置 storeFile/storePassword/keyAlias/keyPassword 后重试。"
  Write-Host "APK: $($apk.FullName)"
  Write-Host "已跳过复制到 server\dist，避免覆盖可用的签名包。"
  exit 0
}

$out = Join-Path $root 'server\dist'
New-Item -ItemType Directory -Force -Path $out | Out-Null
Copy-Item $apk.FullName (Join-Path $out 'DaZhuang.apk') -Force
Write-Host "APK: $($apk.FullName)"
Write-Host "已复制到: $(Join-Path $out 'DaZhuang.apk')"

$conf = Get-Content (Join-Path $root 'src-tauri\tauri.conf.json') -Raw | ConvertFrom-Json
python (Join-Path $root 'server\publish.py') --version $conf.version --dir $out --notes 'Android 构建'
