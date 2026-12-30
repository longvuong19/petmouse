; Installs PetMouse for the current user and replaces any earlier copy.
; Settings live in %APPDATA%\PetMouse and are never touched.
Unicode true
ManifestDPIAware true
!include MUI2.nsh
!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\PetMouse"
!define RUN "Software\Microsoft\Windows\CurrentVersion\Run"
!define LOGIN "electron.app.PetMouse"
Name "PetMouse"
OutFile "${OUT}"
RequestExecutionLevel user
SetCompressor /SOLID lzma
VIProductVersion "${VERSION}.0"
VIAddVersionKey ProductName "PetMouse"
VIAddVersionKey FileDescription "PetMouse Setup"
VIAddVersionKey FileVersion "${VERSION}"
VIAddVersionKey ProductVersion "${VERSION}"
VIAddVersionKey LegalCopyright "MIT License"
!define MUI_ICON "${ICON}"
!define MUI_UNICON "${ICON}"
!define MUI_FINISHPAGE_RUN "$INSTDIR\PetMouse.exe"
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

!macro Script PHASE
  nsExec::ExecToLog 'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\replace.ps1" -Phase ${PHASE} -Target "$INSTDIR" -List "$PLUGINSDIR\old.txt"'
  Pop $0
!macroend

; When PetMouse updates itself, it asks to be opened again afterwards.
!macro Relaunch FILE
  ReadEnvStr $2 PETMOUSE_RELAUNCH
  StrCmp $2 "" +3
  IfFileExists "${FILE}" 0 +2
  Exec '"${FILE}"'
!macroend

; The folder is fixed because installing replaces everything inside it.
Function .onInit
  StrCpy $INSTDIR "$LOCALAPPDATA\Programs\PetMouse"
FunctionEnd
Function un.onInit
  StrCpy $INSTDIR "$LOCALAPPDATA\Programs\PetMouse"
FunctionEnd

Section
  InitPluginsDir
  File "/oname=$PLUGINSDIR\replace.ps1" "replace.ps1"
  RMDir /r "$INSTDIR.old"
  retry:
  DetailPrint "Closing PetMouse..."
  !insertmacro Script stop
  ; Moving the old folder first shows whether any file is still in use.
  ClearErrors
  IfFileExists "$INSTDIR\*.*" 0 copy
  Rename "$INSTDIR" "$INSTDIR.old"
  IfErrors 0 copy
  MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "PetMouse is still open. Quit it from the icon near the clock, then choose Retry." /SD IDCANCEL IDRETRY retry
  !insertmacro Relaunch "$2"
  SetErrorLevel 2
  Abort "The earlier version is still in use. Nothing was changed."
  copy:
  SetOutPath "$INSTDIR"
  ClearErrors
  File /r "${SOURCE}/*"
  IfErrors 0 copied
  SetOutPath "$TEMP"
  RMDir /r "$INSTDIR"
  Rename "$INSTDIR.old" "$INSTDIR"
  !insertmacro Relaunch "$2"
  SetErrorLevel 3
  Abort "PetMouse could not be copied. The earlier version was kept."
  copied:
  RMDir /r "$INSTDIR.old"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\PetMouse.lnk" "$INSTDIR\PetMouse.exe"
  WriteRegStr HKCU "${KEY}" DisplayName "PetMouse"
  WriteRegStr HKCU "${KEY}" DisplayVersion "${VERSION}"
  WriteRegStr HKCU "${KEY}" DisplayIcon "$INSTDIR\PetMouse.exe"
  WriteRegStr HKCU "${KEY}" InstallLocation "$INSTDIR"
  WriteRegStr HKCU "${KEY}" UninstallString '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${KEY}" QuietUninstallString '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "${KEY}" NoModify 1
  WriteRegDWORD HKCU "${KEY}" NoRepair 1
  ; Keep launch at login on if it was on, but open the new copy.
  ReadRegStr $1 HKCU "${RUN}" "${LOGIN}"
  StrCmp $1 "" clean
  WriteRegStr HKCU "${RUN}" "${LOGIN}" '"$INSTDIR\PetMouse.exe" --tray'
  clean:
  !insertmacro Script clean
  !insertmacro Relaunch "$INSTDIR\PetMouse.exe"
SectionEnd

Section Uninstall
  InitPluginsDir
  File "/oname=$PLUGINSDIR\replace.ps1" "replace.ps1"
  !insertmacro Script stop
  SetOutPath "$TEMP"
  RMDir /r "$INSTDIR"
  Delete "$SMPROGRAMS\PetMouse.lnk"
  DeleteRegKey HKCU "${KEY}"
  DeleteRegValue HKCU "${RUN}" "${LOGIN}"
SectionEnd
