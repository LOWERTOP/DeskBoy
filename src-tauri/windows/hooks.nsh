; DeskBoy NSIS installer hooks
; 安装/卸载前只结束安装目录下正在运行的旧进程，避免 exe 被占用无法覆盖。
; 不同文件夹的大壮可以多开，不能再按进程名 taskkill 一锅端误杀其他
; 文件夹的实例；按可执行文件路径前缀匹配，改名过的 exe 也覆盖。
; ExecToStack 捕获输出不弹控制台窗口；更新助手在临时目录不在匹配内。
; 注意：旧版若以管理员权限运行而安装器为普通权限，结束进程仍会被拒，
; 此时需手动关闭旧版或以管理员身份运行安装器；应用内更新已改为
; 先退出再启动安装器，正常更新路径不会走到这里。

!macro KILL_OWN_INSTANCE
  nsExec::ExecToStack `powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-CimInstance Win32_Process | Where-Object { $$_.ExecutablePath -and $$_.ExecutablePath.StartsWith('$INSTDIR\', [System.StringComparison]::OrdinalIgnoreCase) } | ForEach-Object { Stop-Process -Id $$_.ProcessId -Force -ErrorAction SilentlyContinue }"`
  Pop $0
  Pop $1
  Sleep 800
!macroend

!macro NSIS_HOOK_PREINSTALL
  !insertmacro KILL_OWN_INSTANCE
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro KILL_OWN_INSTANCE
!macroend
