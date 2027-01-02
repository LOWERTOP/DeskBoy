; DeskBoy NSIS installer hooks
; Never stop every process below the installation directory. The app's updater
; normally closes its own PID first; manual install/uninstall asks for exit.
; Pass the directory via environment, never interpolate it into PowerShell code.
!macro CHECK_OWN_INSTANCE
  System::Call 'Kernel32::SetEnvironmentVariable(t "DAZHUANG_INSTALL_DIR", t "$INSTDIR") i.r0'
  ${If} $0 == "0"
    ${IfNot} ${Silent}
      MessageBox MB_OK|MB_ICONSTOP "无法确认安装目录内的大壮是否正在运行，已中止。请先退出大壮后重试。"
    ${EndIf}
    Abort
  ${EndIf}
  nsExec::ExecToStack `powershell -NoProfile -NonInteractive -Command "$$ErrorActionPreference='Stop'; $$dir=[IO.Path]::GetFullPath($$env:DAZHUANG_INSTALL_DIR); $$paths=@([IO.Path]::Combine($$dir,'DaZhuang.exe'),[IO.Path]::Combine($$dir,'DeskBoy.exe')); $$found=Get-CimInstance Win32_Process | Where-Object { $$_.ExecutablePath -and ($$paths -contains $$_.ExecutablePath) }; if ($$found) { exit 10 }"`
  Pop $0
  Pop $1
  System::Call 'Kernel32::SetEnvironmentVariable(t "DAZHUANG_INSTALL_DIR", p 0) i.r1'
  ${If} $0 != "0"
    ${IfNot} ${Silent}
      MessageBox MB_OK|MB_ICONSTOP "请先退出安装目录内正在运行的大壮，然后重新安装或卸载。若仍失败，请检查系统权限。"
    ${EndIf}
    Abort
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREINSTALL
  !insertmacro CHECK_OWN_INSTANCE
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro CHECK_OWN_INSTANCE
!macroend
