# Sync web frontend assets into the Android project (run after frontend changes)
$root = Split-Path -Parent $PSScriptRoot
$src = Join-Path $root 'src'
$dst = Join-Path $root 'android\app\src\main\assets\pet'
if (Test-Path $dst) { Remove-Item $dst -Recurse -Force }
New-Item -ItemType Directory -Force -Path $dst | Out-Null
Copy-Item -Path (Join-Path $src '*') -Destination $dst -Recurse -Force
$count = (Get-ChildItem $dst -Recurse -File | Measure-Object).Count
Write-Host "Synced frontend assets to Android project: $count files"
