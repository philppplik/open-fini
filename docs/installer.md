# Installer and app icon

How the OpenFini installers are branded, what the Tauri bundler can and cannot do, and how to change it.
Pinned versions: `@tauri-apps/cli` 2.12.4 (`package.json`: `^2.12.4`), which embeds `tauri-bundler` 2.10.4;
the Rust crates are `tauri` 2.12 and `tauri-build` 2.7 (`src-tauri/Cargo.toml`). NSIS 3.13 and
`nsis_tauri_utils` 0.5.3 are downloaded by the bundler itself.

## App icon

The icon is the near-black OpenFini mark on an off-white rounded tile (`app/icons/icon.svg`, full-bleed
variant `icon-maskable.svg`, document icon `doc-icon.svg`). The tile fills 96% of the canvas and the mark about 66% of the
tile, because Windows (and Linux, the PWA) draw no padding of their own and a small tile looked tiny in the taskbar.
macOS adds its own padding and shadow, so `icon.icns` is rendered from `app/icons/icon-macos.svg` (same art on the
standard 824/1024 grid). `npm run icons` regenerates every raster; there are no per-size masters, so the 16/32 px
variants are plain downscales. The earlier gradient tile with a white mark was
retired; the gradient mark `app/icons/mark.svg` remains only for the in-app brand button on the dark UI.
The source artwork `app/icons/ofini-app-icon.png` (750x750, black mark, transparent background) was compared
pixel by pixel with the vector master `app/icons/mark-black.svg`: rendered at the same scale the two overlap
by 99.5 % (the rest is anti-aliasing), so the vector path is the new mark and is used unchanged.

`npm run icons` regenerates every raster (`src-tauri/icons/*`, PWA icons, apple-touch icon, document icons)
from the SVGs with the Tauri CLI. The installer artwork follows the light look (off-white sidebar and DMG
background, dark mark).

## What the Tauri bundler supports (v2, bundler 2.10.4)

Verified against `node_modules/@tauri-apps/cli/config.schema.json` and the bundler sources at tag
`tauri-cli-v2.12.4` (`crates/tauri-bundler/src/bundle/windows/nsis/{installer.nsi,mod.rs}`).

| Target | Configurable keys | Notes |
| --- | --- | --- |
| NSIS (`bundle.windows.nsis`) | `template`, `headerImage`, `sidebarImage`, `installerIcon`, `uninstallerIcon`, `uninstallerHeaderImage`, `installMode` (`currentUser` / `perMachine` / `both`), `languages`, `customLanguageFiles`, `displayLanguageSelector`, `compression`, `startMenuFolder`, `installerHooks`, `minimumWebview2Version` | `template` replaces the whole `.nsi` (Handlebars placeholders). `installerHooks` only injects `NSIS_HOOK_PRE/POSTINSTALL` and `PRE/POSTUNINSTALL` macros; it cannot add pages. |
| WiX / MSI (`bundle.windows.wix`) | `bannerPath` (493x58), `dialogImagePath` (493x312), `template`, `fragmentPaths`, `componentRefs`, `language`, `upgradeCode`, ... | Windows x64/x86 only, not ARM64, and not built by our release workflow for the ARM64 build. Not used for branding here. |
| macOS DMG (`bundle.macOS.dmg`) | `background` (png/jpg/gif), `windowPosition`, `windowSize`, `appPosition`, `applicationFolderPosition` | Layout is applied by the bundled `create-dmg` script. No Retina (multi-resolution TIFF) background, no custom volume icon key. |
| Linux deb / rpm / AppImage | `files`, `desktopTemplate`, `section`, `depends`, `preInstallScript` / `postInstallScript` (deb, rpm) | Already used for the MIME type files and the desktop entry. |

NSIS Modern UI 2 (MUI2) can theme: the welcome/finish bitmap (`MUI_WELCOMEFINISHPAGE_BITMAP`, 164x314 BMP),
the header bitmap (`MUI_HEADERIMAGE_BITMAP`, 150x57 BMP), the icon, `MUI_BGCOLOR`/`MUI_TEXTCOLOR` for the
header and welcome/finish pages, the texts of every page (`MUI_WELCOMEPAGE_TITLE/TEXT`,
`MUI_FINISHPAGE_*`, ...), and it allows extra pages through `nsDialogs` (`Page custom`). It cannot restyle the
inner pages (license, directory, progress): those are native Win32 dialogs and look like the OS. Images must be
uncompressed BMP; 24-bit is the safe choice.

## Decision: our own window around the NSIS installer

The Windows setup opens a window of its own: a card with one large *Install* button, and a drawing beside it whose line runs
through the studios into the OpenFini mark. The line is the progress. Until 1.4.0-beta.4 the setup had the branded NSIS pages,
because a custom bootstrapper had good reasons against it. They are requirements now:

| Reason against a bootstrapper | How the setup keeps it |
| --- | --- |
| It would need WebView2 before it could show anything | `setup/` is a Rust program of about 700 KB that draws with Direct2D and DirectWrite. It has no WebView2 and needs no Visual C++ runtime |
| It would replace the tested logic of the bundler | It replaces nothing. The NSIS installer is inside, unchanged, and runs silently. Copying, registry, WebView2, running app, uninstaller, per user without administrator rights: all of it stays in `installer.nsi` |
| Silent, passive and updater modes must keep working | `/S` passes the same arguments on and returns the same exit code, without a window. `/P` and `/UPDATE` start at once and close by themselves |
| Another file to build and sign | It is one file with the same name. The wrapping happens in NSIS' `!finalize`, before the bundler signs, so the signature, `latest.json` and the updater see no difference |

### How the parts fit

```
OpenFini_<version>_<x64|arm64>-setup.exe  =  setup/ (window)  +  NSIS installer
```

1. `scripts/ofini-bin.mjs`, which every build of an installer runs, compiles `setup/` for the Windows targets into
   `src-tauri/binaries/openfini-setup-<x64|arm64>.exe`.
2. `makensis` ends with `!finalize`: `scripts/setup-wrap.mjs` puts the finished installer behind the window program and writes its
   place, length, SHA-256, version and installed size into a block of 128 bytes inside the program. In CI a missing window
   program stops the build (except with `OPENFINI_PLAIN_SETUP=true`, see [release-process.md](release-process.md)); on your own computer you get a warning and the plain NSIS pages.
3. The window copies the installer into a new temporary folder, compares the checksum, keeps the file locked against changes
   and starts it with `/S /OFWINDOW=<window>` and the choices. The folder is deleted afterwards.
4. The installer sends a message at every step (`OPENFINI_STEP`). The answer 1 means *Cancel*.
5. The same window program without an installer inside is copied beside the app as `openfini-setup.exe`. Windows' list of apps opens it
   to remove OpenFini. It starts a copy from the temporary folder (one stays in `%TEMP%\openfini-remove`), because a
   running program cannot be deleted, and runs `uninstall.exe` silently.

The window sends nothing over the network. As before, only the NSIS part downloads something: WebView2 from Microsoft, and only when Windows
has none. The license opens as a local text file.

### What the progress means

There is one line and one number, and they always say the same. Unpacking and copying are counted in bytes. NSIS gives no
numbers for the other steps: the text names the step, and the line moves slowly up to the border of that step and waits there.
It never goes back, is drawn no faster than the eye can follow, and shows 100 only at the end. When Windows shows no animations, the line jumps
from step to step. Removing takes the line back.

### Cancel and faults

| When | What happens |
| --- | --- |
| No space, a folder that may not be written, an MSI installation | Found before the start. Nothing has changed; the setup offers another folder or the Windows settings |
| *Cancel*, Escape or the close button before files change | It stops, and says that nothing was changed |
| The same while a new installation is copied | The copied files are deleted again, and the window says so |
| The same while an update replaces files | Cannot be canceled, so there is no button; it takes seconds |
| A file in use, or the installer ends early | A new installation is taken away again. After an update the window says that some files are new, and *Try again* finishes it |

Exit codes: 0 done, 1 canceled or closed, 2 failed. With `/S` they are those of the NSIS installer, and 2 for a damaged file.

### When the window itself breaks down

Installing must never depend on our drawing. The setup starts itself a second time: the second process is the window, the first
one only waits for it (`guard` in `install.rs`).

| The window | What the guard does |
| --- | --- |
| cannot open (no graphics), or crashes before the installer was started | shows the ordinary NSIS pages, with the same arguments. For the updater that is the small progress window of before |
| crashes while the installer runs | the installer is a process of its own and finishes silently. The guard waits and looks at the result; if it is not complete, the ordinary pages come |

`%TEMP%\OpenFini-setup.log` says what happened, with every step. *Show details* opens it. It stays on the computer. The variable
`OPENFINI_SETUP_FAULT` (`open`, `start`, `copy`) makes the window break down on purpose, for the tests. A window that opens but no longer answers is
not noticed.

### SmartScreen and antivirus

The setup has no Authenticode signature yet, like every version before (see [release-process.md](release-process.md#windows)). After a download with a browser, Windows
therefore says *Windows protected your PC*; **More info ▸ Run anyway** starts it. The window does not change that. What we do so that it looks like
what it is: version information with the publisher, a manifest without administrator rights, no packing or obfuscation, a new temporary folder with a random name, and the
checksum of the installer compared before it is started. The window program takes Windows' own libraries only from `System32`, so a foreign file with such a name in the download folder is not loaded
(`/DEPENDENTLOADFLAG` in `setup/build.rs`, `SetDefaultDllDirectories` in `main.rs`; both tests plant such files), and starts Notepad and Explorer with their whole path. `setup/install-test.ps1` lets the runner's Defender scan both files.

### Options on the command line

For administrators, together with `/S` or without it: `/ASSOC=`, `/OPENWITH=`, `/FOLDERMENU=`, `/STARTMENU=`, `/DESKTOP=` and `/CLI=` take 0 or 1.
`/D=C:\Folder` sets the folder; it must be the last and has no quotation marks. Every choice is remembered for the next update.
A new option must not begin like one of the bundler (`/P`, `/R`, `/NS`, `/UPDATE`, `/ARGS`), because NSIS compares only the beginning.

### Changing the window

| File | Content |
| --- | --- |
| `setup/src/page.rs` | Texts in English and German, and the place of everything on a page. Painting, mouse, keyboard and screen reader use this list |
| `setup/src/draw.rs`, `drawing.rs` | Colors, fonts, the line and the mark |
| `setup/src/install.rs`, `payload.rs` | Unpacking, starting NSIS, steps, faults |
| `setup/src/access.rs` | Names and roles for screen readers (AccessKit, UI Automation) |
| `setup/window-test.ps1` | Opens every page on a runner: both languages, light, dark, high contrast, 100 to 200 %, keyboard, screen reader. Installs nothing |
| `setup/install-test.ps1` | Installs, upgrades, cancels, breaks and removes for real. Runs in the workflow *Desktop app* |

`openfini-setup.exe --preview <page> --lang de --theme dark --scale 1.5` shows a page without doing anything (`welcome`, `options`, `update`,
`working`, `done`, `space`, `failed`, `canceled`, `remove`, `removing`, `removed`). The unit test `every_page_fits` measures all texts with
the real fonts, so a longer translation that does not fit fails the test.

## What was built

All sources live in `src-tauri/installer/` as SVG; `npm run installer:assets` (`scripts/installer-assets.mjs`)
renders them and writes the committed binaries. Rendering uses Edge or Chrome in headless mode (override the
browser with `OPENFINI_BROWSER`); PNG decoding and BMP/PNG encoding are done in the script with `node:zlib`.

| File | Format | Used by |
| --- | --- | --- |
| `sidebar.svg` -> `sidebar.bmp` | 164x314, 24-bit BMP | NSIS welcome and finish pages (`sidebarImage`) |
| `header.svg` -> `header.bmp` | 150x57, 24-bit BMP | NSIS page header, installer and uninstaller (`headerImage`, `uninstallerHeaderImage`) |
| `dmg-background.svg` -> `dmg-background.png` | 660x400 | DMG window (`macOS.dmg.background`, size and icon positions match) |
| `dmg-background@2x.png` | 1320x800 | Not used by the bundler (single image only); kept for a future multi-resolution TIFF |

### Windows (NSIS, `src-tauri/windows/installer.nsi`)

This is a copy of the stock 2.10.4 template with blocks marked `OPENFINI`. People see its pages only in a local build without
the window above; the behavior described here is the same in both. Pages: welcome (custom text) ->
license (the MIT `LICENSE`) -> install folder -> **Windows integration** -> install -> finish.

- **Per user, no admin prompt:** `installMode: currentUser`, default folder `%LOCALAPPDATA%\OpenFini`. The
  folder page still lets the user pick another location.
- **Windows integration page** (skipped for silent, passive and updater runs, which use the defaults or the
  choices remembered under `HKCU\Software\<publisher>\OpenFini`):
  - Associate OpenFini documents (.ofini, .ofext), recommended, default on.
  - Offer OpenFini in "Open with" for images, PDF and code files, default on. This only adds `OpenWithProgids`
    entries; it never changes the default program of an extension. Implemented by `windows/open-with.nsh`
    (conditional on this choice; its uninstall cleanup is unchanged).
  - Add "Open with OpenFini" to the folder right-click menu, default on (remembered as `FolderMenu`). Writes
    `Software\Classes\Directory\shell\OpenFini` (`"<exe>" "%1"`) and `Directory\Background\shell\OpenFini` (`"%V"`) under
    `SHCTX`, so per-user installs use HKCU and need no administrator rights; the label comes from the `folderVerb`
    LangString (English/German) and the icon is the app executable. Turning it off on a reinstall removes the keys;
    the uninstaller always removes them. NSIS only: the MSI build has no hook and does not add the verbs. See
    [os-integration.md](os-integration.md#open-folders-from-the-file-manager).
  - Create a desktop shortcut, default off.
- **Command line tool** ([ADR 0038](adr/0038-installed-cli.md)): `$INSTDIR\ofini.exe` comes from `externalBin`; the hooks in
  `windows/open-with.nsh` run `ofini.exe setup install` and `setup remove`, which own `$INSTDIR\bin` and the user's PATH. An
  update renames a running `ofini.exe` instead of failing. The MSI does the same with `windows/cli.wxs`.
- **Finish page:** "Run OpenFini" (checked, started as the normal user) and "Open the quick-start guide
  (online)" (unchecked; opens the README on the project homepage in the browser). The desktop shortcut checkbox of the
  stock template moved to the integration page.
- **Uninstaller:** the stock "Delete the application data" checkbox is kept. It removes
  `%APPDATA%\io.github.philppplik.openfini` and `%LOCALAPPDATA%\io.github.philppplik.openfini` (the WebView2
  profile, i.e. settings and local storage) and the installer's registry values. The folder name is the
  bundle identifier, so it is reliable. Documents are never touched. Not checked on updates.
- **Language:** English and German. `displayLanguageSelector` is false, so there is no dialog: NSIS picks the
  language from the Windows display language and falls back to English (the first entry). The strings of our
  custom pages are `LangString`s in `installer.nsi` (English block and a German block); the bundler ships the
  translations of its own strings. To add a language, add it to `bundle.windows.nsis.languages` (it must be one
  the bundler has strings for) and copy the German block with the new `${LANG_<NAME>}`. The DMG and Linux
  packages stay English.

`makensis` is not on every development machine. `tests/packaging/installer.test.js` checks image formats, config references,
placeholders, balanced blocks, and that the window and the installer know the same steps and choices. The workflow *Desktop app* builds
the installer of a branch and uses it on Windows x64 and ARM64.

### macOS (DMG)

`bundle.macOS.dmg` sets the background, the 660x400 window and the positions of the app (180,170) and the
Applications link (480,170); the arrow in the background sits between them. The background is light, matching
the icon: Finder draws icon labels in the system label color, so dark mode may show white labels on it (not
verified on hardware). Finder shows the single PNG unscaled on Retina displays.

### Linux

Unchanged: the `.deb`/`.rpm`/AppImage packages use the new icons and the existing desktop template and MIME
files.

## Upgrading the Tauri CLI

The custom NSIS template pins the behavior of the bundler version it was copied from. After raising
`@tauri-apps/cli`, diff `src-tauri/windows/installer.nsi` against the upstream template of the new
`crates/tauri-bundler/src/bundle/windows/nsis/installer.nsi`, merge upstream fixes and re-apply the
`OPENFINI` blocks, then run a release build.

## Sources

- Tauri config schema shipped with the CLI: `node_modules/@tauri-apps/cli/config.schema.json`
- Tauri bundler NSIS template and `mod.rs`:
  <https://github.com/tauri-apps/tauri/tree/tauri-cli-v2.12.4/crates/tauri-bundler/src/bundle/windows/nsis>
- Tauri Windows installer guide: <https://v2.tauri.app/distribute/windows-installer/>
- Tauri DMG guide: <https://v2.tauri.app/distribute/dmg/>
- NSIS Modern UI 2 reference: <https://nsis.sourceforge.io/Docs/Modern%20UI%202/Readme.html>
- nsDialogs: <https://nsis.sourceforge.io/Docs/nsDialogs/Readme.html>
