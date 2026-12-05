; Uninstalling Vyse Music takes its "Start with Windows" entry with it (src/main/startup.ts writes it).
; Updates run the old uninstaller too, so they keep it.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Vyse Music"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "Vyse Music"
  ${endIf}
!macroend
