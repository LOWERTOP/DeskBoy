# Build the Windows installer / portable exe and generate the update manifest
param(
  [string]$Version = '',
  [string]$Notes = ''
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

if (-not (Test-Path 'node_modules')) { npm install --no-audit --no-fund }

Write-Host 'Building Tauri app...'
npx tauri build
if ($LASTEXITCODE -ne 0) { throw 'build failed' }

$out = Join-Path $root 'server\dist'
New-Item -ItemType Directory -Force -Path $out | Out-Null

$nsis = Get-ChildItem 'src-tauri\target\release\bundle\nsis\*.exe' -ErrorAction SilentlyContinue |
  Sort-Object LastWriteTime -Descending | Select-Object -First 1
if ($nsis) {
  Copy-Item $nsis.FullName (Join-Path $out 'DaZhuang-Setup.exe') -Force
  Write-Host "Installer: $($nsis.FullName)"
}
$exe = 'src-tauri\target\release\dazhuang.exe'
if (Test-Path $exe) {
  Copy-Item $exe (Join-Path $out 'DaZhuang.exe') -Force
  Write-Host "Portable: $exe"
}

if (-not $Version) {
  $conf = Get-Content 'src-tauri\tauri.conf.json' -Raw | ConvertFrom-Json
  $Version = $conf.version
}
$pubArgs = @('--version', $Version, '--dir', $out)
if ($Notes) { $pubArgs += @('--notes', $Notes) }
python server\publish.py @pubArgs
Write-Host 'Done. Upload server\dist and latest.json to your server.'
