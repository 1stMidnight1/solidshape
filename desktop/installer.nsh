; What the app downloaded goes with it, and its entry for starting with the computer. Documents and settings stay.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    ReadRegStr $0 HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "SolidShape"
    ${if} $0 == '"$INSTDIR\SolidShape.exe" --hidden'
      DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "SolidShape"
    ${endIf}
    RMDir /r "$LOCALAPPDATA\SolidShape\bin"
  ${endIf}
!macroend
