# Installer Notes

OpenFini's Windows setup has a window of its own around a silent NSIS installer, the macOS download is a styled DMG, and Linux ships `.deb`, `.rpm` and AppImage packages. This page records what the Tauri bundler can and cannot customize, why the Windows setup has its own window, how the assets are regenerated and what was and was not verified. Details are in the repository's `docs/installer.md`.

## The app icon

The icon is the near-black OpenFini mark on an off-white rounded tile (`app/icons/icon.svg`, a full-bleed `icon-maskable.svg` and a document icon `doc-icon.svg`). `npm run icons` regenerates every raster (desktop icons, PWA icons, document icons) from the SVGs with the Tauri CLI.

## What the bundler supports

| Target | Customizable |
| --- | --- |
| NSIS (Windows) | Template, header and sidebar images, installer and uninstaller icons, install mode (`currentUser`, `perMachine`, `both`), languages |
| WiX / MSI (Windows x64) | Banner and dialog images, template, fragments; not built for ARM64 |
| macOS DMG | Background image, window and icon positions |
| Linux deb, rpm, AppImage | Extra files, desktop template, dependencies, maintainer scripts |

NSIS can theme the welcome, finish and header images, colors and page texts, and add pages through `nsDialogs`. It cannot restyle the inner Win32 pages (license, folder, progress).

## The Windows setup

The setup shows one card with one large **Install** button. *Options* unfolds the folder, file types, folder menu, start menu, desktop shortcut and terminal commands. Beside it one line draws the studios and ends in the OpenFini mark: the line is the progress. The same window updates OpenFini, says what went wrong and what is left when something does, and removes OpenFini.

The window is a small Rust program (`setup/`) without WebView2. It carries the NSIS installer inside, unchanged, and runs it silently. So everything tested stays: per user without administrator rights, upgrades, the uninstall entry, `/S`, `/P`, `/UPDATE`, WebView2 installation. It is one file with the same name and signature as before, so in-app updates see no difference.

If the window cannot open or breaks down, the ordinary NSIS pages come instead, or a running installation finishes without it. `%TEMP%\OpenFini-setup.log` says why.

The setup is not signed yet. After a download Windows says *Windows protected your PC*: choose **More info**, then **Run anyway**.

Administrators can add `/S` and the choices `/ASSOC=0`, `/OPENWITH=0`, `/FOLDERMENU=0`, `/STARTMENU=0`, `/DESKTOP=1`, `/CLI=0`, and `/D=C:\Folder` as the last option.

## What was built

Sources are SVG files in `src-tauri/installer/`; `npm run installer:assets` renders the sidebar and header bitmaps and the DMG background (using Edge or Chrome in headless mode, override with `OPENFINI_BROWSER`).

- **Windows NSIS:** a copy of the stock template with marked blocks, inside the window above. Its own pages, seen only in local builds without the window: welcome, license (MIT), install folder, a **Windows integration** page (associate `.ofini` and `.ofext`, offer "Open with" for images, PDF and code files without changing any default program), install, finish. Per-user install into `%LOCALAPPDATA%\OpenFini`, no admin prompt. Silent, passive and updater runs use defaults.
- **macOS DMG:** custom background with the app and Applications icon positions.
- **Linux:** a custom `.desktop` template with the full `MimeType=` list, shared-mime-info registration and a document icon.

File associations are described on [[Platform Support]].

## Verified and not verified

Installer packaging, `makensis` output and the macOS DMG layout are validated only by the release build, not by every maintainer machine. The workflow *Desktop app* installs, upgrades, cancels and removes the Windows setup on x64 and ARM64. The macOS `Info.plist` merge and the Linux desktop template were checked against the Tauri schema and templates but not by installing every bundle. Windows ARM64 and the macOS Intel cross-build have not run on hardware. Please test an installer on each OS before relying on it, and report problems.

## Pitfalls

- Platform config files are merged with JSON merge patch and **arrays are replaced**, so `tauri.macos.conf.json` repeats the whole `app.windows` entry; keep it in sync with `tauri.conf.json`.
- Every window call needs an entry in `src-tauri/capabilities/default.json`; a missing one fails silently in the UI and logs a console warning.
- NSIS images must be uncompressed BMP (24-bit is the safe choice).
- The NSIS installer is an x86 program that runs under emulation on ARM64; the installed app is native ARM64.

## See also

- [[Installation]]
- [[Platform Support]]
- [[Git Workflow and Releases]]
- [[CI and Size Budgets]]
