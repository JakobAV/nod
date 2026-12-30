Unicode true
!include "MUI2.nsh"
!include "x64.nsh"
!include "FileFunc.nsh"
Name "Nod"
OutFile "${OUTPUT}"
InstallDir "$LOCALAPPDATA\Programs\nod"
InstallDirRegKey HKCU "Software\nod" "InstallDir"
RequestExecutionLevel user
SetCompressor /SOLID zlib
!ifdef SIGNER
  !uninstfinalize '"${NODE}" "${SIGNER}" "%1"' = 0
!endif
ShowInstDetails hide
AutoCloseWindow true
!define MUI_ICON "${ICON}"
!define MUI_UNICON "${ICON}"
!define MUI_ABORTWARNING
!define MUI_PAGE_CUSTOMFUNCTION_LEAVE CheckInstallDirectory
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"
!define UPDATE_STATE "$INSTDIR\.nod-update"
!define RUN_ONCE "Software\Microsoft\Windows\CurrentVersion\RunOnce"
Var UpdateState
Var OldVersion

Function .onInit
  ${IfNot} ${IsNativeAMD64}
    MessageBox MB_ICONSTOP "Sorry, Nod requires Windows 11 on an Intel or AMD x64 computer. Windows on Arm is not supported." /SD IDOK
    SetErrorLevel 1
    Abort
  ${EndIf}
  ReadRegStr $0 HKLM "Software\Microsoft\Windows NT\CurrentVersion" "CurrentBuildNumber"
  ${If} $0 < 22000
    MessageBox MB_ICONSTOP "Sorry, Nod requires Windows 11 or later." /SD IDOK
    SetErrorLevel 1
    Abort
  ${EndIf}
FunctionEnd

Function .onInstSuccess
  IfRebootFlag 0 launch
    IfSilent 0 restart_question
      SetErrorLevel 3010
      Goto installed
    restart_question:
    MessageBox MB_YESNO|MB_ICONQUESTION "Nod is installed. Restart your PC now to finish installing WSL?$\r$\n$\r$\nNod's browser and workspace start after the restart. Until then, you can already chat with Nod." IDNO launch
    WriteRegStr HKCU "${RUN_ONCE}" "Nod" '"$INSTDIR\nod.exe"'
    Reboot
  launch:
  IfSilent installed
  Exec '"$INSTDIR\nod.exe"'
  installed:
FunctionEnd

Function .onRebootFailed
  Exec '"$INSTDIR\nod.exe"'
FunctionEnd

Function InstallWsl
  IfSilent 0 wsl_check
    ${GetParameters} $0
    ClearErrors
    ${GetOptions} $0 "/WSL" $1
    IfErrors wsl_done
  wsl_check:
  nsExec::Exec `"$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -Command "$$wsl=Join-Path $$env:SYSTEMROOT 'System32\wsl.exe'; if (-not (Test-Path $$wsl)) { exit 50 }; $$p=Start-Process -FilePath $$wsl -ArgumentList '--status' -WindowStyle Hidden -PassThru; $$null=$$p.Handle; if (-not $$p.WaitForExit(15000)) { exit 0 }; exit $$p.ExitCode"`
  Pop $0
  StrCmp $0 "50" 0 wsl_done
  MessageBox MB_YESNO|MB_ICONQUESTION "Nod runs its private browser and workspace in Windows Subsystem for Linux (WSL), which isn't on this PC yet.$\r$\n$\r$\nInstall it now? Windows asks for administrator approval, and you restart your PC afterwards." /SD IDYES IDNO wsl_done
  DetailPrint "Installing Windows Subsystem for Linux..."
  nsExec::Exec `"$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -Command "$$ErrorActionPreference='Stop'; try { $$p=Start-Process -FilePath (Join-Path $$env:SYSTEMROOT 'System32\wsl.exe') -ArgumentList '--install','--no-distribution','--web-download' -Verb RunAs -Wait -PassThru } catch { exit 1223 }; exit $$p.ExitCode"`
  Pop $0
  StrCmp $0 "0" 0 wsl_done
  SetRebootFlag true
  CreateDirectory "$APPDATA\nod"
  FileOpen $1 "$APPDATA\nod\wsl-installer.json" w
  FileWrite $1 '{"trigger":"installer"}'
  FileClose $1
  wsl_done:
  ClearErrors
FunctionEnd

Function CheckInstallDirectory
  IfFileExists "$INSTDIR\.nod-installation" directory_ready
  Push "$INSTDIR"
  Call FirstEntry
  Pop $0
  StrCmp $0 "" directory_ready
  MessageBox MB_ICONSTOP "Choose an empty folder for Nod. The selected folder contains other files." /SD IDOK
  SetErrorLevel 1
  Abort
  directory_ready:
    SetErrorLevel -1
    ClearErrors
FunctionEnd

!macro NOD_FILES UN
Function ${UN}FirstEntry
  Exch $0
  Push $1
  Push $2
  FindFirst $1 $2 "$0\*"
  entry_check:
    StrCmp $2 "." entry_next
    StrCmp $2 ".." entry_next entry_found
  entry_next:
    FindNext $1 $2
    Goto entry_check
  entry_found:
    FindClose $1
    StrCpy $0 $2
    Pop $2
    Pop $1
    Exch $0
FunctionEnd

Function ${UN}CloseNod
  IfFileExists "$INSTDIR\nod.exe" 0 nod_closed
  StrCpy $1 0
  nod_check:
    ClearErrors
    FileOpen $0 "$INSTDIR\nod.exe" a
    IfErrors nod_running
    FileClose $0
    Goto nod_closed
  nod_running:
    IntCmp $1 0 0 nod_wait nod_wait
    MessageBox MB_OKCANCEL|MB_ICONINFORMATION "Nod is still running. Select OK to quit Nod and continue." /SD IDOK IDOK nod_quit
    Goto nod_open
  nod_quit:
    DetailPrint "Waiting for Nod to quit..."
    Exec '"$INSTDIR\nod.exe" --quit'
  nod_wait:
    IntOp $1 $1 + 1
    IntCmp $1 240 nod_stuck 0 nod_stuck
    Sleep 500
    Goto nod_check
  nod_stuck:
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Nod is still running. Select its icon at the right of the taskbar, choose Quit Nod, then select Retry." /SD IDCANCEL IDRETRY nod_retry
  nod_open:
    StrCpy $0 "running"
    Return
  nod_retry:
    StrCpy $1 1
    Goto nod_check
  nod_closed:
  System::Call 'Kernel32::SetEnvironmentVariable(t "NOD_INSTALL_DIR", t "$INSTDIR")i'
  nsExec::Exec `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -Command "Get-CimInstance Win32_Process | Where-Object { $$_.ExecutablePath -and $$_.ExecutablePath.StartsWith($$env:NOD_INSTALL_DIR + '\resources\', 'OrdinalIgnoreCase') } | ForEach-Object { Stop-Process -Id $$_.ProcessId -Force -ErrorAction SilentlyContinue }"`
  Pop $0
  ClearErrors
  StrCpy $0 "closed"
FunctionEnd

Function ${UN}SwitchVersion
  Call ${UN}CloseNod
  StrCmp $0 "closed" 0 switch_return
  IntCmp $OldVersion 0 0 0 switch_started
  switch_name:
    IntOp $OldVersion $OldVersion + 1
    RMDir /r "$INSTDIR\old$OldVersion"
    IfFileExists "$INSTDIR\old$OldVersion\*.*" switch_name
  CreateDirectory "$INSTDIR\old$OldVersion"
  WriteRegStr HKCU "${RUN_ONCE}" "!NodUpdate" '"$INSTDIR\Uninstall.exe" /finish _?=$INSTDIR'
  FileWrite $UpdateState $OldVersion
  switch_started:
  StrCpy $3 0
  StrCpy $2 "resources"
  IfFileExists "$INSTDIR\new\resources\*.*" switch_entry
  switch_next:
    Push "$INSTDIR\new"
    Call ${UN}FirstEntry
    Pop $2
    StrCmp $2 "" switch_done
  switch_entry:
    ClearErrors
    IfFileExists "$INSTDIR\$2" 0 switch_place
    Rename "$INSTDIR\$2" "$INSTDIR\old$OldVersion\$2"
    IfErrors switch_held
  switch_place:
    Rename "$INSTDIR\new\$2" "$INSTDIR\$2"
    IfErrors 0 switch_next
  switch_held:
    IntOp $3 $3 + 1
    IntCmp $3 60 switch_undo 0 switch_undo
    Sleep 500
    Goto switch_entry
  switch_undo:
    StrCpy $3 0
  undo_next:
    Push "$INSTDIR\old$OldVersion"
    Call ${UN}FirstEntry
    Pop $2
    StrCpy $0 "kept"
    StrCmp $2 "" switch_end
  undo_entry:
    ClearErrors
    IfFileExists "$INSTDIR\$2" 0 undo_place
    Rename "$INSTDIR\$2" "$INSTDIR\new\$2"
    IfErrors undo_held
  undo_place:
    Rename "$INSTDIR\old$OldVersion\$2" "$INSTDIR\$2"
    IfErrors 0 undo_next
  undo_held:
    IntOp $3 $3 + 1
    StrCpy $0 "unfinished"
    IntCmp $3 60 switch_return 0 switch_return
    Sleep 500
    Goto undo_entry
  switch_done:
    Rename "$INSTDIR\old$OldVersion\resources\engine\windows-runtime\guest.tar.gz" "$INSTDIR\resources\engine\windows-runtime\guest.tar.gz"
    WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\nod" "DisplayVersion" "${VERSION}"
    StrCpy $0 "switched"
  switch_end:
    FileClose $UpdateState
    StrCpy $UpdateState ""
    Delete "${UPDATE_STATE}"
    DeleteRegValue HKCU "${RUN_ONCE}" "!NodUpdate"
    RMDir /r "$INSTDIR\new"
    RMDir /r "$INSTDIR\old$OldVersion"
    StrCpy $OldVersion 0
  switch_return:
  ClearErrors
FunctionEnd

Function ${UN}FinishSwitch
  StrCpy $OldVersion 0
  StrCpy $0 "none"
  IfFileExists "${UPDATE_STATE}" 0 finish_return
  ClearErrors
  FileOpen $UpdateState "${UPDATE_STATE}" a
  StrCpy $0 "busy"
  IfErrors finish_return
  FileRead $UpdateState $OldVersion
  IntOp $OldVersion $OldVersion + 0
  IntCmp $OldVersion 0 finish_idle finish_idle
  Call ${UN}SwitchVersion
  Return
  finish_idle:
    FileClose $UpdateState
    StrCpy $UpdateState ""
    StrCpy $OldVersion 0
    StrCpy $0 "none"
  finish_return:
  ClearErrors
FunctionEnd
!macroend
!insertmacro NOD_FILES ""
!insertmacro NOD_FILES "un."

Function un.onInit
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/finish" $1
  IfErrors uninstall
    SetSilent silent
    Call un.FinishSwitch
    Quit
  uninstall:
  ClearErrors
FunctionEnd

Function Fail
  Pop $1
  Pop $0
  SetErrorLevel $0
  MessageBox MB_ICONSTOP "$1" /SD IDOK
  Abort
FunctionEnd

Function .onInstFailed
  GetErrorLevel $0
  StrCmp $0 -1 0 failed_clean
    SetErrorLevel 13
  failed_clean:
  StrCmp $UpdateState "" failed_reopen
  IntCmp $OldVersion 0 0 0 failed_reopen
    SetOutPath "$INSTDIR"
    RMDir /r "$INSTDIR\new"
    FileClose $UpdateState
    Delete "${UPDATE_STATE}"
  failed_reopen:
  IfSilent 0 failed_done
  ReadEnvStr $0 "NOD_UPDATE_RELAUNCH"
  StrCmp $0 "1" 0 failed_done
  Exec '"$INSTDIR\nod.exe"'
  failed_done:
FunctionEnd

!macro FAIL CODE TEXT
  Push ${CODE}
  Push "${TEXT}"
  Call Fail
!macroend

Section "nod"
  Call CheckInstallDirectory
  SetShellVarContext current
  SetOutPath "$INSTDIR"
  FileOpen $0 "$INSTDIR\.nod-installation" w
  FileWrite $0 "nod-win32-x64"
  FileClose $0
  IfErrors install_failed
  Call FinishSwitch
  StrCmp $0 "busy" install_busy
  StrCmp $0 "running" install_running
  StrCmp $0 "unfinished" install_held
  FileOpen $UpdateState "${UPDATE_STATE}" w
  IfErrors install_busy
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  IfFileExists "$INSTDIR\resources\engine\src\shared\app-pages.json" previous_kept
  IfFileExists "$INSTDIR\previous-resources\*.*" 0 previous_kept
    RMDir /r "$INSTDIR\resources"
    Rename "$INSTDIR\previous-resources" "$INSTDIR\resources"
  previous_kept:
  RMDir /r "$INSTDIR\new"
  SetOutPath "$INSTDIR\new"
  ClearErrors
  File /r "${APP_DIR}\*"
  IfErrors install_failed
  IfFileExists "$INSTDIR\new\resources\engine\src\shared\app-pages.json" 0 install_failed
  SetOutPath "$INSTDIR"
  IfFileExists "$EXEDIR\nod-Runtime-win32-x64.tar.gz" 0 runtime_copied
    ClearErrors
    CopyFiles /SILENT "$EXEDIR\nod-Runtime-win32-x64.tar.gz" "$INSTDIR\new\resources\engine\windows-runtime\guest.tar.gz"
    IfErrors runtime_failed
  runtime_copied:
  Call SwitchVersion
  StrCmp $0 "switched" install_switched
  StrCmp $0 "running" install_running install_held
  install_busy:
    !insertmacro FAIL 10 "Another Nod installer is still running. Wait until it finishes, then run this installer again."
  install_running:
    !insertmacro FAIL 11 "Nod is still running. Quit Nod, then run this installer again."
  install_held:
    !insertmacro FAIL 12 "Nod could not replace the files of its previous version. Close any program that has files open in the Nod folder, then run this installer again."
  install_failed:
    !insertmacro FAIL 13 "Nod could not write its files. Check free disk space and whether security software blocks the Nod folder, then run this installer again."
  runtime_failed:
    !insertmacro FAIL 14 "Nod could not copy its runtime. Check free disk space, then run this installer again."
  install_switched:
  Rename "$INSTDIR\previous-resources\engine\windows-runtime\guest.tar.gz" "$INSTDIR\resources\engine\windows-runtime\guest.tar.gz"
  RMDir /r "$INSTDIR\previous-resources"
  ClearErrors
  CreateDirectory "$SMPROGRAMS\Nod"
  CreateShortcut "$SMPROGRAMS\Nod\Nod.lnk" "$INSTDIR\nod.exe"
  CreateShortcut "$SMPROGRAMS\Nod\Uninstall.lnk" "$INSTDIR\Uninstall.exe"
  CreateShortcut "$DESKTOP\Nod.lnk" "$INSTDIR\nod.exe"
  WriteRegStr HKCU "Software\nod" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\nod" "DisplayName" "Nod"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\nod" "Publisher" "n8n GmbH"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\nod" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\nod" "NoModify" 1
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\nod" "NoRepair" 1
  Call InstallWsl
SectionEnd

Section "Uninstall"
  Call un.CloseNod
  StrCmp $0 "closed" uninstall_ready
    SetErrorLevel 1
    Abort
  uninstall_ready:
  SetShellVarContext current
  Delete "$DESKTOP\Nod.lnk"
  Delete "$SMPROGRAMS\Nod\Nod.lnk"
  Delete "$SMPROGRAMS\Nod\Uninstall.lnk"
  RMDir "$SMPROGRAMS\Nod"
  IfFileExists "$INSTDIR\.nod-installation" 0 files_removed
    RMDir /r "$INSTDIR"
  files_removed:
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\nod"
  DeleteRegKey HKCU "Software\nod"
SectionEnd
