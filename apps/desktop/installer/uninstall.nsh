; Cleanup retains any user-data root containing the Harness home and removes only this product's updater cache.
!include FileFunc.nsh
Var UnTarget
Var UnHome

; The helper refuses unsafe roots, the installation and the Harness home, and never descends into reparse points;
; a locked file leaves residue and never fails the uninstall. customCheckAppRunning extracts window-frame.dll first.
Function un.RemoveData
  System::Call '$PLUGINSDIR\window-frame.dll::UninstallRemoveData(w "$UnTarget", w "$INSTDIR", w "$UnHome") ?c'
FunctionEnd

Function un.CleanData
  ${If} ${isUpdated}
    Return
  ${EndIf}
  ; The installer runs an older uninstaller with /KEEP_APP_DATA when replacing it from another directory.
  ${GetParameters} $R0
  ClearErrors
  ${GetOptions} $R0 "/KEEP_APP_DATA" $R1
  ${IfNot} ${Errors}
    Return
  ${EndIf}
  ; Preserve the product's default Harness home as well as an explicit Windows environment override.
  ReadEnvStr $UnHome DSH_HOME
  ${If} $UnHome == ""
    StrCpy $UnHome "$APPDATA\${TRUE_NORTH_USER_DATA_DIRECTORY}\harness"
  ${EndIf}
  ClearErrors
  StrCpy $UnTarget "$APPDATA\${TRUE_NORTH_USER_DATA_DIRECTORY}"
  Call un.RemoveData
  StrCpy $UnTarget "$LOCALAPPDATA\${DSH_UPDATER_CACHE_NAME}"
  Call un.RemoveData
FunctionEnd
