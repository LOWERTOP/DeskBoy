# 大壮桌宠 · Android 构建环境一键安装（Windows，全部装在工程 tools 目录，不改系统环境变量）
# 用法：powershell -ExecutionPolicy Bypass -File scripts\setup_android.ps1
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$tools = Join-Path $root 'tools'
New-Item -ItemType Directory -Force -Path $tools | Out-Null

$jdkUrl = 'https://api.adoptium.net/v3/binary/latest/17/ga/windows/x64/jdk/hotspot/normal/eclipse'
$gradleUrl = 'https://services.gradle.org/distributions/gradle-8.9-bin.zip'
$cmdlineUrl = 'https://dl.google.com/android/repository/commandlinetools-win-11076708_latest.zip'

function Get-Zip([string]$url, [string]$file) {
  if (Test-Path $file) { Write-Host "已存在，跳过下载：$file"; return }
  Write-Host "下载 $url"
  & curl.exe -L --retry 3 -o $file $url
  if ($LASTEXITCODE -ne 0) { throw "下载失败：$url" }
}

# 1) JDK 17
$jdkDir = Join-Path $tools 'jdk17'
if (-not (Test-Path (Join-Path $jdkDir 'bin\java.exe'))) {
  Get-Zip $jdkUrl (Join-Path $tools 'jdk17.zip')
  $tmp = Join-Path $tools 'jdk-tmp'
  Expand-Archive -Path (Join-Path $tools 'jdk17.zip') -DestinationPath $tmp -Force
  $inner = Get-ChildItem $tmp -Directory | Select-Object -First 1
  Move-Item $inner.FullName $jdkDir
}
Write-Host "JDK: $jdkDir"

# 2) Gradle
$gradleDir = Join-Path $tools 'gradle-8.9'
if (-not (Test-Path (Join-Path $gradleDir 'bin\gradle.bat'))) {
  Get-Zip $gradleUrl (Join-Path $tools 'gradle.zip')
  Expand-Archive -Path (Join-Path $tools 'gradle.zip') -DestinationPath $tools -Force
}
Write-Host "Gradle: $gradleDir"

# 3) Android 命令行工具 + SDK 组件
$sdkDir = Join-Path $tools 'android-sdk'
$sdkToolsLatest = Join-Path $sdkDir 'cmdline-tools\latest'
$sdkLatest = Join-Path $sdkToolsLatest 'bin\sdkmanager.bat'
if (-not (Test-Path $sdkLatest)) {
  Get-Zip $cmdlineUrl (Join-Path $tools 'cmdline-tools.zip')
  New-Item -ItemType Directory -Force -Path $sdkToolsLatest | Out-Null
  $tmp = Join-Path $tools 'cmdtmp'
  if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force }
  Expand-Archive -Path (Join-Path $tools 'cmdline-tools.zip') -DestinationPath $tmp -Force
  Copy-Item (Join-Path $tmp 'cmdline-tools\*') $sdkToolsLatest -Recurse -Force
}
$env:JAVA_HOME = $jdkDir
$env:ANDROID_HOME = $sdkDir
$env:ANDROID_SDK_ROOT = $sdkDir

$yes = (1..30 | ForEach-Object { 'y' }) -join "`n"
$yes | & $sdkLatest --licenses 2>&1 | Select-Object -Last 3
& $sdkLatest 'platform-tools' 'platforms;android-34' 'build-tools;34.0.0'
if ($LASTEXITCODE -ne 0) { throw 'SDK 组件安装失败' }

# 4) 指向本机 SDK（Java Properties 不识别 UTF-8 BOM，必须无 BOM 写入）
$sdkEscaped = $sdkDir -replace '\\', '\\\\'
$props = @(
  '## 本机 Android SDK 路径（由 scripts/setup_android.ps1 自动生成，请勿提交到版本库）'
  "sdk.dir=$sdkEscaped"
) -join "`n"
[System.IO.File]::WriteAllText(
  (Join-Path $root 'android\local.properties'),
  $props + "`n",
  (New-Object System.Text.UTF8Encoding $false)
)

Write-Host ''
Write-Host 'Android 环境就绪。打包命令：'
Write-Host '  powershell -ExecutionPolicy Bypass -File scripts\build_android.ps1'
Write-Host '  powershell -ExecutionPolicy Bypass -File scripts\build_android.ps1 -Release'
