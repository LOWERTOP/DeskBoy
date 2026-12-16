; DeskBoy NSIS installer hooks
; 安装/卸载前强制结束旧进程，避免 exe 被占用无法覆盖。
; 进程名三种可能：安装版 DaZhuang.exe、旧便携版 DeskBoy.exe（兼容清理）、
; 开发构建 dazhuang.exe。taskkill 失败（进程不存在/权限不足）不阻断安装。
; ExecToStack 捕获输出不弹控制台窗口；更新助手已改名不在强杀名单内。
; 注意：旧版若以管理员权限运行而安装器为普通权限，taskkill 仍会被拒，
; 此时需手动关闭旧版或以管理员身份运行安装器；应用内更新已改为
; 先退出再启动安装器，正常更新路径不会走到这里。

!macro NSIS_HOOK_PREINSTALL
  nsExec::ExecToStack 'taskkill /F /T /IM DaZhuang.exe'
  Pop $0
  Pop $1
  nsExec::ExecToStack 'taskkill /F /T /IM DeskBoy.exe'
  Pop $0
  Pop $1
  nsExec::ExecToStack 'taskkill /F /T /IM dazhuang.exe'
  Pop $0
  Pop $1
  Sleep 800
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  nsExec::ExecToStack 'taskkill /F /T /IM DaZhuang.exe'
  Pop $0
  Pop $1
  nsExec::ExecToStack 'taskkill /F /T /IM DeskBoy.exe'
  Pop $0
  Pop $1
  nsExec::ExecToStack 'taskkill /F /T /IM dazhuang.exe'
  Pop $0
  Pop $1
  Sleep 800
!macroend
