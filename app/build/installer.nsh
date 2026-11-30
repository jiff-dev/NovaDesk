; Extra install/uninstall steps (electron-builder NSIS include).
!macro customInstall
  nsExec::ExecToLog 'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$INSTDIR\resources\task.ps1" -Exe "$INSTDIR\NovaDesk.exe"'
!macroend

!macro customUnInstall
  nsExec::ExecToLog 'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$INSTDIR\resources\task.ps1" -Remove'
!macroend
