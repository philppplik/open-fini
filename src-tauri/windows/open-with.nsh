; OpenFini: extra Windows installer steps (bundle.windows.nsis.installerHooks in tauri.conf.json).
;
; Tauri registers the types in tauri.windows.conf.json (.ofini, .ofext) as real file associations: they open
; in OpenFini on double click. Registering every other type the same way would silently take over the user's
; default program for PNG, PDF, TXT and so on. So all other types are only offered under "Open with" and in
; Settings > Apps > Default apps: the extension gets an OpenWithProgids entry (no default is changed), and the
; app is listed with its capabilities so a user can assign types to it on purpose.
;
; The extension lists below must match app/src/platform/file-types.js (tests/packaging/os-integration.test.js
; checks it). The hook runs inside windows/installer.nsi (custom template). It is plain NSIS; it has only been exercised by the release workflow on windows-latest.

!define OPENFINI_ROOT "${__FILEDIR__}\..\.."

!macro OPENFINI_OPENWITH_ADD EXT
  WriteRegStr SHCTX "Software\Classes\.${EXT}\OpenWithProgids" "OpenFini.File" ""
  WriteRegStr SHCTX "Software\OpenFini\Capabilities\FileAssociations" ".${EXT}" "OpenFini.File"
!macroend

!macro OPENFINI_OPENWITH_REMOVE EXT
  DeleteRegValue SHCTX "Software\Classes\.${EXT}\OpenWithProgids" "OpenFini.File"
!macroend

; ---- The command line tool (ADR 0038). $INSTDIR\ofini.exe comes from externalBin in tauri.cli.conf.json. It sets up
; $INSTDIR\bin (both commands) and the user's PATH itself (cli/native/src/setup.rs): NSIS cuts long PATH values.

; Frees the name of a program that may be running, for example "ofini mcp" of a coding agent. Windows cannot replace
; or delete it then, but it can rename it. The old file goes away at the next chance.
!macro OPENFINI_SET_ASIDE FILE FOLDER
  ${If} ${FileExists} "${FILE}"
    Delete "${FILE}"
    ${If} ${FileExists} "${FILE}"
      System::Call "kernel32::GetTickCount() i .R9"
      Rename "${FILE}" "${FOLDER}\ofini-$R9.old"
    ${EndIf}
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREINSTALL
  Delete "$INSTDIR\*.old"
  Delete "$INSTDIR\bin\*.old"
  !insertmacro OPENFINI_SET_ASIDE "$INSTDIR\ofini.exe" "$INSTDIR"
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ${If} ${FileExists} "$INSTDIR\ofini.exe"
    DetailPrint "Setting up the command line tool (ofini, openfini)"
    ${If} $CliChoice = 1
      nsExec::Exec '"$INSTDIR\ofini.exe" setup install --quiet'
    ${Else}
      nsExec::Exec '"$INSTDIR\ofini.exe" setup remove --quiet'
    ${EndIf}
    Pop $R9 ; a failure must not stop the installation: Settings and "ofini doctor" show and repair it
  ${EndIf}

  ; Document icon for the types OpenFini owns (the icon file is a bundle resource, see tauri.windows.conf.json).
  WriteRegStr SHCTX "Software\Classes\OpenFini.Document\DefaultIcon" "" "$INSTDIR\ofini-doc.ico"
  WriteRegStr SHCTX "Software\Classes\OpenFini.Extension\DefaultIcon" "" "$INSTDIR\ofini-doc.ico"

  ; $OpenWithChoice comes from the "Windows integration" page of windows/installer.nsi (default: on).
  ${If} $OpenWithChoice = 1
  ; Shared handler for the types OpenFini can open but does not own.
  WriteRegStr SHCTX "Software\Classes\OpenFini.File" "" "${PRODUCTNAME} file"
  WriteRegStr SHCTX "Software\Classes\OpenFini.File\DefaultIcon" "" "$INSTDIR\${MAINBINARYNAME}.exe,0"
  WriteRegStr SHCTX "Software\Classes\OpenFini.File\shell\open" "" "Open with ${PRODUCTNAME}"
  WriteRegStr SHCTX "Software\Classes\OpenFini.File\shell\open\command" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\" $\"%1$\""

  ; Name shown in the "Open with" list.
  WriteRegStr SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe" "FriendlyAppName" "${PRODUCTNAME}"
  WriteRegStr SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe\shell\open\command" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\" $\"%1$\""

  ; Capabilities: makes OpenFini appear in Settings > Apps > Default apps.
  WriteRegStr SHCTX "Software\OpenFini\Capabilities" "ApplicationName" "${PRODUCTNAME}"
  WriteRegStr SHCTX "Software\OpenFini\Capabilities" "ApplicationDescription" "A lightweight, open-source creative suite."
  WriteRegStr SHCTX "Software\OpenFini\Capabilities\FileAssociations" ".ofini" "OpenFini.Document"
  WriteRegStr SHCTX "Software\OpenFini\Capabilities\FileAssociations" ".ofext" "OpenFini.Extension"
  !insertmacro OPENFINI_OPENWITH_ADD "vsix"
  !insertmacro OPENFINI_OPENWITH_ADD "psd"
  !insertmacro OPENFINI_OPENWITH_ADD "psb"
  !insertmacro OPENFINI_OPENWITH_ADD "idml"
  !insertmacro OPENFINI_OPENWITH_ADD "svg"
  !insertmacro OPENFINI_OPENWITH_ADD "png"
  !insertmacro OPENFINI_OPENWITH_ADD "jpg"
  !insertmacro OPENFINI_OPENWITH_ADD "jpeg"
  !insertmacro OPENFINI_OPENWITH_ADD "webp"
  !insertmacro OPENFINI_OPENWITH_ADD "gif"
  !insertmacro OPENFINI_OPENWITH_ADD "bmp"
  !insertmacro OPENFINI_OPENWITH_ADD "avif"
  !insertmacro OPENFINI_OPENWITH_ADD "tif"
  !insertmacro OPENFINI_OPENWITH_ADD "tiff"
  !insertmacro OPENFINI_OPENWITH_ADD "ico"
  !insertmacro OPENFINI_OPENWITH_ADD "cur"
  !insertmacro OPENFINI_OPENWITH_ADD "ora"
  !insertmacro OPENFINI_OPENWITH_ADD "kra"
  !insertmacro OPENFINI_OPENWITH_ADD "gpl"
  !insertmacro OPENFINI_OPENWITH_ADD "ase"
  !insertmacro OPENFINI_OPENWITH_ADD "aco"
  !insertmacro OPENFINI_OPENWITH_ADD "pdf"
  !insertmacro OPENFINI_OPENWITH_ADD "ai"
  !insertmacro OPENFINI_OPENWITH_ADD "afdesign"
  !insertmacro OPENFINI_OPENWITH_ADD "afphoto"
  !insertmacro OPENFINI_OPENWITH_ADD "afpub"
  !insertmacro OPENFINI_OPENWITH_ADD "docx"
  !insertmacro OPENFINI_OPENWITH_ADD "odt"
  !insertmacro OPENFINI_OPENWITH_ADD "rtf"
  !insertmacro OPENFINI_OPENWITH_ADD "xlsx"
  !insertmacro OPENFINI_OPENWITH_ADD "ods"
  !insertmacro OPENFINI_OPENWITH_ADD "pptx"
  !insertmacro OPENFINI_OPENWITH_ADD "odp"
  !insertmacro OPENFINI_OPENWITH_ADD "excalidraw"
  !insertmacro OPENFINI_OPENWITH_ADD "tldraw"
  !insertmacro OPENFINI_OPENWITH_ADD "md"
  !insertmacro OPENFINI_OPENWITH_ADD "markdown"
  !insertmacro OPENFINI_OPENWITH_ADD "tex"
  !insertmacro OPENFINI_OPENWITH_ADD "latex"
  !insertmacro OPENFINI_OPENWITH_ADD "html"
  !insertmacro OPENFINI_OPENWITH_ADD "htm"
  !insertmacro OPENFINI_OPENWITH_ADD "css"
  !insertmacro OPENFINI_OPENWITH_ADD "js"
  !insertmacro OPENFINI_OPENWITH_ADD "mjs"
  !insertmacro OPENFINI_OPENWITH_ADD "json"
  !insertmacro OPENFINI_OPENWITH_ADD "txt"
  !insertmacro OPENFINI_OPENWITH_ADD "csv"
  !insertmacro OPENFINI_OPENWITH_ADD "mp4"
  !insertmacro OPENFINI_OPENWITH_ADD "m4v"
  !insertmacro OPENFINI_OPENWITH_ADD "mov"
  !insertmacro OPENFINI_OPENWITH_ADD "webm"
  !insertmacro OPENFINI_OPENWITH_ADD "mkv"
  !insertmacro OPENFINI_OPENWITH_ADD "ogv"
  !insertmacro OPENFINI_OPENWITH_ADD "mp3"
  !insertmacro OPENFINI_OPENWITH_ADD "wav"
  !insertmacro OPENFINI_OPENWITH_ADD "m4a"
  !insertmacro OPENFINI_OPENWITH_ADD "aac"
  !insertmacro OPENFINI_OPENWITH_ADD "ogg"
  !insertmacro OPENFINI_OPENWITH_ADD "oga"
  !insertmacro OPENFINI_OPENWITH_ADD "opus"
  !insertmacro OPENFINI_OPENWITH_ADD "flac"
  WriteRegStr SHCTX "Software\RegisteredApplications" "OpenFini" "Software\OpenFini\Capabilities"
  ${EndIf}

  ; $FolderChoice (same page, default: on): "Open folder with OpenFini" on folders and on the empty background of an
  ; open folder. Registered under SHCTX like everything else (HKCU for per-user installs, no administrator rights;
  ; HKLM for per-machine installs). Folders are passed as the first argument; src-tauri/src/cli.rs accepts them.
  ; Windows 11 shows classic verbs under "Show more options" (Shift+F10), see docs/os-integration.md.
  ${If} $FolderChoice = 1
  WriteRegStr SHCTX "Software\Classes\Directory\shell\OpenFini" "" "$(folderVerb)"
  WriteRegStr SHCTX "Software\Classes\Directory\shell\OpenFini" "Icon" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\",0"
  WriteRegStr SHCTX "Software\Classes\Directory\shell\OpenFini\command" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\" $\"%1$\""
  WriteRegStr SHCTX "Software\Classes\Directory\Background\shell\OpenFini" "" "$(folderVerb)"
  WriteRegStr SHCTX "Software\Classes\Directory\Background\shell\OpenFini" "Icon" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\",0"
  WriteRegStr SHCTX "Software\Classes\Directory\Background\shell\OpenFini\command" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\" $\"%V$\""
  ${Else}
  ; Choice turned off on a reinstall or update: remove what an earlier run added.
  DeleteRegKey SHCTX "Software\Classes\Directory\shell\OpenFini"
  DeleteRegKey SHCTX "Software\Classes\Directory\Background\shell\OpenFini"
  ${EndIf}

  !insertmacro UPDATEFILEASSOC
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ; an update keeps the PATH entry, so open terminals and its place in the list stay valid
  ${If} $UpdateMode <> 1
  ${AndIf} ${FileExists} "$INSTDIR\ofini.exe"
    nsExec::Exec '"$INSTDIR\ofini.exe" setup remove --quiet'
    Pop $R9
    !insertmacro OPENFINI_SET_ASIDE "$INSTDIR\bin\ofini.exe" "$TEMP"
    !insertmacro OPENFINI_SET_ASIDE "$INSTDIR\bin\openfini.exe" "$TEMP"
    Delete "$INSTDIR\bin\*.old"
    RMDir "$INSTDIR\bin"
  ${EndIf}
  !insertmacro OPENFINI_SET_ASIDE "$INSTDIR\ofini.exe" "$TEMP"
  Delete "$INSTDIR\*.old"

  DeleteRegKey SHCTX "Software\Classes\Directory\shell\OpenFini"
  DeleteRegKey SHCTX "Software\Classes\Directory\Background\shell\OpenFini"
  !insertmacro OPENFINI_OPENWITH_REMOVE "vsix"
  !insertmacro OPENFINI_OPENWITH_REMOVE "psd"
  !insertmacro OPENFINI_OPENWITH_REMOVE "psb"
  !insertmacro OPENFINI_OPENWITH_REMOVE "idml"
  !insertmacro OPENFINI_OPENWITH_REMOVE "svg"
  !insertmacro OPENFINI_OPENWITH_REMOVE "png"
  !insertmacro OPENFINI_OPENWITH_REMOVE "jpg"
  !insertmacro OPENFINI_OPENWITH_REMOVE "jpeg"
  !insertmacro OPENFINI_OPENWITH_REMOVE "webp"
  !insertmacro OPENFINI_OPENWITH_REMOVE "gif"
  !insertmacro OPENFINI_OPENWITH_REMOVE "bmp"
  !insertmacro OPENFINI_OPENWITH_REMOVE "avif"
  !insertmacro OPENFINI_OPENWITH_REMOVE "tif"
  !insertmacro OPENFINI_OPENWITH_REMOVE "tiff"
  !insertmacro OPENFINI_OPENWITH_REMOVE "ico"
  !insertmacro OPENFINI_OPENWITH_REMOVE "cur"
  !insertmacro OPENFINI_OPENWITH_REMOVE "ora"
  !insertmacro OPENFINI_OPENWITH_REMOVE "kra"
  !insertmacro OPENFINI_OPENWITH_REMOVE "gpl"
  !insertmacro OPENFINI_OPENWITH_REMOVE "ase"
  !insertmacro OPENFINI_OPENWITH_REMOVE "aco"
  !insertmacro OPENFINI_OPENWITH_REMOVE "pdf"
  !insertmacro OPENFINI_OPENWITH_REMOVE "ai"
  !insertmacro OPENFINI_OPENWITH_REMOVE "afdesign"
  !insertmacro OPENFINI_OPENWITH_REMOVE "afphoto"
  !insertmacro OPENFINI_OPENWITH_REMOVE "afpub"
  !insertmacro OPENFINI_OPENWITH_REMOVE "docx"
  !insertmacro OPENFINI_OPENWITH_REMOVE "odt"
  !insertmacro OPENFINI_OPENWITH_REMOVE "rtf"
  !insertmacro OPENFINI_OPENWITH_REMOVE "xlsx"
  !insertmacro OPENFINI_OPENWITH_REMOVE "ods"
  !insertmacro OPENFINI_OPENWITH_REMOVE "pptx"
  !insertmacro OPENFINI_OPENWITH_REMOVE "odp"
  !insertmacro OPENFINI_OPENWITH_REMOVE "excalidraw"
  !insertmacro OPENFINI_OPENWITH_REMOVE "tldraw"
  !insertmacro OPENFINI_OPENWITH_REMOVE "md"
  !insertmacro OPENFINI_OPENWITH_REMOVE "markdown"
  !insertmacro OPENFINI_OPENWITH_REMOVE "tex"
  !insertmacro OPENFINI_OPENWITH_REMOVE "latex"
  !insertmacro OPENFINI_OPENWITH_REMOVE "html"
  !insertmacro OPENFINI_OPENWITH_REMOVE "htm"
  !insertmacro OPENFINI_OPENWITH_REMOVE "css"
  !insertmacro OPENFINI_OPENWITH_REMOVE "js"
  !insertmacro OPENFINI_OPENWITH_REMOVE "mjs"
  !insertmacro OPENFINI_OPENWITH_REMOVE "json"
  !insertmacro OPENFINI_OPENWITH_REMOVE "txt"
  !insertmacro OPENFINI_OPENWITH_REMOVE "csv"
  !insertmacro OPENFINI_OPENWITH_REMOVE "mp4"
  !insertmacro OPENFINI_OPENWITH_REMOVE "m4v"
  !insertmacro OPENFINI_OPENWITH_REMOVE "mov"
  !insertmacro OPENFINI_OPENWITH_REMOVE "webm"
  !insertmacro OPENFINI_OPENWITH_REMOVE "mkv"
  !insertmacro OPENFINI_OPENWITH_REMOVE "ogv"
  !insertmacro OPENFINI_OPENWITH_REMOVE "mp3"
  !insertmacro OPENFINI_OPENWITH_REMOVE "wav"
  !insertmacro OPENFINI_OPENWITH_REMOVE "m4a"
  !insertmacro OPENFINI_OPENWITH_REMOVE "aac"
  !insertmacro OPENFINI_OPENWITH_REMOVE "ogg"
  !insertmacro OPENFINI_OPENWITH_REMOVE "oga"
  !insertmacro OPENFINI_OPENWITH_REMOVE "opus"
  !insertmacro OPENFINI_OPENWITH_REMOVE "flac"
  DeleteRegKey SHCTX "Software\Classes\OpenFini.File"
  DeleteRegKey SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe"
  DeleteRegKey SHCTX "Software\OpenFini"
  DeleteRegValue SHCTX "Software\RegisteredApplications" "OpenFini"
  !insertmacro UPDATEFILEASSOC
!macroend
