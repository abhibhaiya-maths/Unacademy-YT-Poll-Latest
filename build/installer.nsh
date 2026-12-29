; Unacademy YT Poll - custom "is the app still running?" step for the Windows installer / updater.
; The built-in step only closes copies it can see under the same user name and gives up quickly, so a copy
; that hung while closing, or one that was started "as administrator", made setup stop with
; "Unacademy YT Poll cannot be closed". This closes every copy (also stuck ones), asks Windows for
; permission once if a copy runs as administrator, and only then shows the Retry message.
!macro customCheckAppRunning
  ; polite close first, then force
  nsExec::Exec `"$SYSDIR\cmd.exe" /c taskkill /im "${APP_EXECUTABLE_FILENAME}"`
  Pop $R0
  Sleep 1200
  StrCpy $R1 0
  ${Do}
    nsExec::Exec `"$SYSDIR\cmd.exe" /c taskkill /f /t /im "${APP_EXECUTABLE_FILENAME}"`
    Pop $R0
    Sleep 800
    nsExec::Exec `"$SYSDIR\cmd.exe" /c tasklist /FI "IMAGENAME eq ${APP_EXECUTABLE_FILENAME}" /FO csv | "$SYSDIR\find.exe" /I "${APP_EXECUTABLE_FILENAME}"`
    Pop $R0
    ${If} $R0 != 0
      ${ExitDo}
    ${EndIf}
    IntOp $R1 $R1 + 1
    ${If} $R1 == 2
      ; a copy started as administrator can only be closed with the same rights
      ExecShell "runas" "$SYSDIR\taskkill.exe" `/f /t /im "${APP_EXECUTABLE_FILENAME}"` SW_HIDE
      Sleep 2500
    ${ElseIf} $R1 >= 5
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(appCannotBeClosed)" /SD IDCANCEL IDRETRY +2
      Quit
      StrCpy $R1 0
    ${EndIf}
  ${Loop}
!macroend
