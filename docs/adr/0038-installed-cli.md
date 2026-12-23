# ADR 0038: The desktop app installs `ofini` as one small program with its own JavaScript engine

- Status: Accepted
- Date: 2026-12-22
- Replaces decision 6 ("Desktop") of [ADR 0032](0032-ofini-cli.md). Guide: [cli.md](../cli.md#install)

## Context

`ofini` was a Node.js script in a clone of the repository (`npm link`). It reuses about 900 modules of `app/src`. People
who install the app have neither Node.js nor the modules, yet the commands should work in any terminal, and for coding
agents (`ofini mcp`), right after installing. The installers are small on purpose: 7 to 9 MB (Windows setup x64
7,467,894 bytes, DMG arm64 8,179,695, `.deb` x64 8,705,878 in 1.3.0).

## Options

| Option | Added to each installer | Verdict |
| --- | --- | --- |
| Node.js single executable, Bun or Deno compile, a bundled runtime | about 25 to 40 MB compressed (estimate, not built) | Reliable, but the installer becomes four to six times as large; an engine with a JIT needs extra entitlements for macOS notarization; not every tool covers all six targets |
| Launcher that runs the CLI in a hidden webview of the app | almost nothing | Linux needs a display server (none over SSH, in containers or CI), slow start, a second instance of the app's profile, standard input and output through message passing |
| Rust program with Boa | similar to the choice | Slower and larger than QuickJS |
| **Rust program with QuickJS-ng and a WebAssembly interpreter** | **see below** | Chosen |

## Decision

1. **`cli/native`** is a Rust crate of its own (own lock file, not part of the app's build). It embeds QuickJS-ng through
   `rquickjs` (MIT) and `wasmi` (MIT or Apache-2.0) for the two WebAssembly libraries of World scenes. No JIT, so no
   entitlements, and all six release targets build from source.
2. **The same command code.** `scripts/lib/cli-bundle.mjs` bundles `cli/lib/main.mjs` with esbuild. `node:` imports are
   answered by small modules in `cli/native/js`; modules that only draw the app's window are left out. The modules are
   stored compressed and unpacked when a command imports them.
3. **Held to the same tests.** `tests/packaging/_ofini-runner.js` runs the command line tests against the built program
   when `OFINI_BIN` is set. CI does this on Windows, macOS and Linux, x64 and arm64 (macOS: arm64).
4. **It ships as Tauri's `externalBin`**, in `src-tauri/tauri.cli.conf.json` rather than `tauri.conf.json`, so checking or
   running the app in development does not need the program. The bundler signs it together with the app. Its version is part of
   `scripts/version.mjs`, and it comes from the same commit, so it always matches the app.
5. **One implementation of the installation**, `ofini setup` (`cli/native/src/setup.rs`), used by the Windows installer, the
   app's settings and `ofini doctor`:

   | Package | Commands |
   | --- | --- |
   | Windows setup (per user) | `<install folder>\bin\ofini.exe` and `openfini.exe` (hard links); `bin` joins the user's PATH. The registry value is read and written whole, because NSIS cuts long strings; no duplicates; removed on uninstall |
   | Windows MSI (all users) | The same folder through Windows Installer's own `CopyFile` and `Environment` tables, on the PATH of the computer |
   | macOS | Links in `/usr/local/bin` to the program inside OpenFini.app, made from *Settings ▸ Command line* (the system asks for the password if needed) |
   | `.deb`, `.rpm` | `/usr/bin/ofini`; `/usr/bin/openfini` is the app |
   | AppImage | A copy in `~/.local/bin`, made from the settings; every start of a newer AppImage refreshes it |

   Files that something else put at these places are never replaced or removed.
6. **`openfini`** opens the app without arguments or with a file, and runs a command otherwise. On Windows the terminal's
   `openfini` is the console program in `bin` (pipes, exit codes and Ctrl+C work as usual), so the app's own `openfini.exe`, a
   window program, stays off the PATH. On Linux and macOS the app's program replaces itself with `ofini` when the first
   argument is a command.

## Consequences

* Size: the program is 3662 KiB (Windows arm64), 3908 KiB (Windows x64), 4041 KiB (Linux arm64) or 4260 KiB (Linux x64), of
  which 1362 KiB are the compressed commands. It adds about 2.4 MB to an installer (LZMA, measured on a Windows build of
  4,154,880 bytes: 2,401,656), compared with 25 to 40 MB for a bundled Node.js.
* Start: `ofini version` takes 309 ms and `ofini info` 314 ms on a Windows arm64 laptop where the measured x64 build runs
  emulated; Node.js 24 (native) takes 354 ms and 380 ms there.
* An interpreter without a JIT runs heavy commands (mesh simplification, renders) up to ten times slower than Node.js:
  `ofini world render --preview` of a small model took 5.6 s instead of 0.7 s on that laptop. The
  Node.js way of running `ofini` stays supported.
* The JavaScript platform is ours: a CLI module that uses a new `node:` API needs it in `cli/native/js`. The bundle fails to
  build, or the tests with the program fail, when it is missing.
* `Intl` is a small US English subset, which is what the CLI prints.
* A running `ofini mcp` locks its file on Windows. The installer renames it out of the way; the agent keeps the old version
  until it restarts the server.
