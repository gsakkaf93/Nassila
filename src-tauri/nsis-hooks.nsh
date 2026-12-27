!macro NSIS_HOOK_POSTINSTALL
  ; Notify Windows Explorer to flush cached shortcut/executable icons after upgrade.
  System::Call 'Shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  System::Call 'Shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
!macroend
