; The Windows installer of the desktop app (ADR 0087 d2), made by tools/desktop.ts
; with makensis. For the person who opens it only: nothing asks for an
; administrator, and nothing is asked but where to go on.
Unicode true
!include MUI2.nsh

Name "Uhlaka"
OutFile "${OUT}"
InstallDir "$LOCALAPPDATA\Programs\Uhlaka"
RequestExecutionLevel user
SetCompressor /SOLID lzma
BrandingText "Uhlaka ${VERSION}"
VIProductVersion "${NUMBERS}"
VIAddVersionKey ProductName "Uhlaka"
VIAddVersionKey FileDescription "Uhlaka"
VIAddVersionKey LegalCopyright "AGPL-3.0-or-later"
VIAddVersionKey FileVersion "${VERSION}"
VIAddVersionKey ProductVersion "${VERSION}"

!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Uhlaka"
!define MUI_ICON "${FILES}\uhlaka.ico"
!define MUI_UNICON "${FILES}\uhlaka.ico"
!define MUI_FINISHPAGE_RUN "$INSTDIR\Uhlaka.exe"

!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Section
  ; One that runs is stopped first: Windows does not write over a program that runs.
  IfFileExists "$INSTDIR\Uhlaka.exe" 0 +2
    ExecWait '"$INSTDIR\Uhlaka.exe" --stop'
  SetOutPath "$INSTDIR"
  ; Asked to stop, it closes the site first, then ends.
  StrCpy $0 0
  again:
    ClearErrors
    SetOverwrite try
    File "${FILES}\Uhlaka.exe"
    IfErrors 0 copied
    IntOp $0 $0 + 1
    Sleep 500
    IntCmp $0 40 0 again 0
    Abort "Uhlaka is still running. Stop it from its icon near the clock, then install again."
  copied:
  SetOverwrite on
  File "${FILES}\uhlaka-program.exe"
  File "${FILES}\uhlaka.ico"
  File "${FILES}\LICENSE.txt"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\Uhlaka.lnk" "$INSTDIR\Uhlaka.exe" "" "$INSTDIR\uhlaka.ico"
  CreateShortcut "$DESKTOP\Uhlaka.lnk" "$INSTDIR\Uhlaka.exe" "" "$INSTDIR\uhlaka.ico"
  WriteRegStr HKCU "${KEY}" DisplayName "Uhlaka"
  WriteRegStr HKCU "${KEY}" DisplayVersion "${VERSION}"
  WriteRegStr HKCU "${KEY}" DisplayIcon "$INSTDIR\uhlaka.ico"
  WriteRegStr HKCU "${KEY}" Publisher "Uhlaka"
  WriteRegStr HKCU "${KEY}" URLInfoAbout "https://uhlaka.org"
  WriteRegStr HKCU "${KEY}" UninstallString '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${KEY}" QuietUninstallString '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "${KEY}" NoModify 1
  WriteRegDWORD HKCU "${KEY}" NoRepair 1
SectionEnd

; The sites, in Documents\Uhlaka, are never touched.
Section Uninstall
  ExecWait '"$INSTDIR\Uhlaka.exe" --stop'
  StrCpy $0 0
  again:
    ClearErrors
    Delete "$INSTDIR\Uhlaka.exe"
    IfErrors 0 gone
    IntOp $0 $0 + 1
    Sleep 500
    IntCmp $0 40 gone again gone
  gone:
  Delete "$INSTDIR\uhlaka-program.exe"
  Delete "$INSTDIR\uhlaka.ico"
  Delete "$INSTDIR\LICENSE.txt"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  ; The app's copy of the program and its log; "bin" beside it is the command install.ps1 puts there.
  RMDir /r "$LOCALAPPDATA\uhlaka\app"
  Delete "$SMPROGRAMS\Uhlaka.lnk"
  Delete "$DESKTOP\Uhlaka.lnk"
  DeleteRegKey HKCU "${KEY}"
SectionEnd
