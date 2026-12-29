; The installer's hooks (docs/desktop.md#windows-上的安装).

; Stops the app, asking first where there is a window to ask in.
!macro StopApp
  nsis_tauri_utils::FindProcessCurrentUser "${MAINBINARYNAME}.exe"
  Pop $R0
  ${If} $R0 = 0
    ${IfNot} ${Silent}
    ${AndIf} $PassiveMode <> 1
      nsis_tauri_utils::StrReplace "$(appRunningOkKill)" "{{product_name}}" "${PRODUCTNAME}"
      Pop $R1
      ${If} ${Cmd} `MessageBox MB_OKCANCEL $R1 IDCANCEL`
        nsis_tauri_utils::StrReplace "$(appRunning)" "{{product_name}}" "${PRODUCTNAME}"
        Pop $R1
        Abort $R1
      ${EndIf}
    ${EndIf}
    nsis_tauri_utils::KillProcessCurrentUser "${MAINBINARYNAME}.exe"
    Pop $R0
    ; It takes a moment to end.
    ${For} $R1 1 50
      Sleep 100
      nsis_tauri_utils::FindProcessCurrentUser "${MAINBINARYNAME}.exe"
      Pop $R0
      ${If} $R0 <> 0
        ${Break}
      ${EndIf}
    ${Next}
  ${EndIf}
!macroend

; A program in use can be neither replaced nor deleted, but it can be renamed: it moves out of the way, within its
; folder, as it can't to another drive. It goes with a later install, or once uninstalled, if nothing uses it then.
!macro MoveAside dir name
  Delete "${dir}\${name}"
  ${If} ${FileExists} "${dir}\${name}"
    GetTempFileName $0 "${dir}"
    Delete $0
    Rename "${dir}\${name}" "$0.old"
  ${EndIf}
!macroend

; The template goes on to stop whoever has the app's executable open, and gives up when it can't: a virus scanner
; reading it, or Windows on ARM translating it (tauri#16809). The app had quit for the update by then, and
; stayed closed. With the executable gone, it finds no one. The command line may be running as `nexttodo mcp`.
!macro NSIS_HOOK_PREINSTALL
  !insertmacro StopApp
  Delete "$INSTDIR\*.old"
  Delete "$INSTDIR\bin\*.old"
  !insertmacro MoveAside "$INSTDIR" "${MAINBINARYNAME}.exe"
  !insertmacro MoveAside "$INSTDIR\bin" "nexttodo.exe"
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro StopApp
  !insertmacro MoveAside "$INSTDIR" "${MAINBINARYNAME}.exe"
  !insertmacro MoveAside "$INSTDIR\bin" "nexttodo.exe"
!macroend

; Windows 10 keeps a reminder in the action center, for its link to be clicked there (src/reminders.rs),
; only if the app's shortcut names a COM class for it: any will do, as reminders never start one.
; Updates keep the shortcut the first install made, so it is named on each.
!define TOAST_CLSID "{A3863582-02B3-4B24-A8A8-ABEC5D066363}"
!macro NSIS_HOOK_POSTINSTALL
  ${If} ${FileExists} "$SMPROGRAMS\${PRODUCTNAME}.lnk"
    !insertmacro ComHlpr_CreateInProcInstance ${CLSID_ShellLink} ${IID_IShellLink} r0 ""
    ${If} $0 P<> 0
      ${IUnknown::QueryInterface} $0 '("${IID_IPersistFile}",.r1)'
      ${If} $1 P<> 0
        ${IPersistFile::Load} $1 '("$SMPROGRAMS\${PRODUCTNAME}.lnk", ${STGM_READWRITE})'
        ${IUnknown::QueryInterface} $0 '("${IID_IPropertyStore}",.r2)'
        ${If} $2 P<> 0
          System::Call '*(&g16 "${TOAST_CLSID}")p.r3'
          System::Call '*${SYSSTRUCT_PROPERTYKEY}(${PKEY_AppUserModel_ToastActivatorCLSID})p.r4'
          System::Call '*${SYSSTRUCT_PROPVARIANT}(${VT_CLSID},,r3)p.r5'
          ${IPropertyStore::SetValue} $2 '($4,$5)'
          System::Free $3
          System::Free $4
          System::Free $5
          ${IPropertyStore::Commit} $2 ""
          ${IUnknown::Release} $2 ""
          ${IPersistFile::Save} $1 '("$SMPROGRAMS\${PRODUCTNAME}.lnk",1)'
        ${EndIf}
        ${IUnknown::Release} $1 ""
      ${EndIf}
      ${IUnknown::Release} $0 ""
    ${EndIf}
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  Delete "$INSTDIR\*.old"
  Delete "$INSTDIR\bin\*.old"
  RMDir "$INSTDIR\bin"
  RMDir "$INSTDIR"
!macroend
