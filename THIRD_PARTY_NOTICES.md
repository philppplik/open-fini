# Third-party notices

OpenFini itself is MIT-licensed (see [LICENSE](LICENSE)). It includes or builds on the following
third-party software and data. Each component keeps its own license; the full texts of the vendored
libraries are shipped next to them in `app/vendor/**`.

## Shipped with the application

| Component | Version | License | Where | Copyright / source |
| --- | --- | --- | --- | --- |
| [Shoelace](https://shoelace.style) | 2.20.1 | MIT | `app/vendor/shoelace` | © 2020 A Beautiful Site, LLC |
| ↳ [Lit](https://lit.dev) | ^3.2 (bundled in Shoelace chunks) | BSD-3-Clause | `app/vendor/shoelace/chunks` | © Google LLC |
| ↳ [@floating-ui/dom](https://floating-ui.com) | ^1.6 (bundled) | MIT | `app/vendor/shoelace/chunks` | © Floating UI contributors |
| ↳ [@ctrl/tinycolor](https://github.com/scttcper/tinycolor) | ^4.1 (bundled) | MIT | `app/vendor/shoelace/chunks` | © Scott Cooper |
| ↳ composed-offset-position, qr-creator, @shoelace-style/animations, @shoelace-style/localize | bundled | MIT | `app/vendor/shoelace/chunks` | their respective authors |
| [Bootstrap Icons](https://icons.getbootstrap.com) (subset of ~240 icons) | 1.11 (as shipped by Shoelace) | MIT | `app/vendor/shoelace/assets/icons` | © 2019-2024 The Bootstrap Authors |
| [CodeMirror 6](https://codemirror.net) (`@codemirror/state`, `view`, `commands`, `language`, `autocomplete`, `search`, `lint`, `lang-html`, `lang-css`, `lang-javascript`, `lang-json`, `lang-markdown`, `lang-xml`) | see `package.json` (6.x) | MIT | `app/vendor/codemirror` (one bundle, Code studio only) | © Marijn Haverbeke and others |
| ↳ [Lezer](https://lezer.codemirror.net) parser system and grammars (`@lezer/*`), style-mod, w3c-keyname, crelt | bundled | MIT | `app/vendor/codemirror` | © Marijn Haverbeke and others |
| [KaTeX](https://katex.org) (math in the Markdown and LaTeX previews, loaded only when a document has formulas; woff2 fonts only) | 0.19.0 | MIT | `app/vendor/katex` | © 2013-2020 Khan Academy and other contributors |
| [xterm.js](https://xtermjs.org) with `@xterm/addon-fit` 0.11.0, `@xterm/addon-search` 0.16.0 and `@xterm/addon-web-links` 0.12.0 (the Code studio's terminal, loaded with the first terminal, desktop app) | 6.0.0 | MIT | `app/vendor/xterm` | © 2017-2019 The xterm.js authors, © 2014-2016 SourceLair, © 2012-2013 Christopher Jeffrey |
| ↳ `@codemirror/legacy-modes` (stex, yaml, toml, properties stream modes, part of the CodeMirror bundle) | 6.5.5 | MIT | `app/vendor/codemirror` | © Marijn Haverbeke and others |
| ↳ `@codemirror/legacy-modes` (Python, shell, PowerShell, C family, Go, Rust, Ruby, Lua, SQL, Swift and about 30 more stream modes, loaded on demand) | 6.5.5 | MIT | `app/vendor/codemirror-modes` | © Marijn Haverbeke and others |
| [pdf.js](https://mozilla.github.io/pdf.js/) (legacy build, loaded only when a PDF is opened) | 6.4.299 | Apache-2.0 | `app/vendor/pdfjs` (worker, WebAssembly decoders for JPEG 2000 / JBIG2 / color management with their own licenses in `wasm/`, ICC profile) | © Mozilla Foundation and pdf.js contributors; OpenJPEG (BSD-2-Clause), the PDFium-derived JBIG2 decoder (BSD-3-Clause) and qcms (MIT), see `app/vendor/pdfjs/wasm/LICENSE_*` |
| [three.js](https://threejs.org) (WebGPU build with its WebGL 2 backend, TSL and the TRAA, FXAA, CSM shadow and area-light addons, bundled into one file; loaded only by the World Studio) | 0.187.0 | MIT | `app/vendor/three` | © 2010-2026 three.js authors |
| [manifold](https://github.com/elalish/manifold) (`manifold-3d` npm package: ES module and WebAssembly; World Studio booleans and voxel remesh, loaded only when such a modifier runs) | 3.5.5 | Apache-2.0 | `app/vendor/manifold` (`manifold.js`, `manifold.wasm`, `LICENSE`) | © The Manifold Authors |
| ↳ [Clipper2](https://github.com/AngusJohnson/Clipper2) (compiled into `manifold.wasm`) | as built by manifold 3.5.5 | BSL-1.0 | `app/vendor/manifold/manifold.wasm` | © Angus Johnson |
| ↳ [linalg.h](https://github.com/sgorsten/linalg) (compiled into `manifold.wasm`) | as built by manifold 3.5.5 | Unlicense | `app/vendor/manifold/manifold.wasm` | Sterling Orsten |
| ↳ [Emscripten](https://emscripten.org) runtime glue (in `manifold.js`) | as built by manifold 3.5.5 | MIT | `app/vendor/manifold/manifold.js` | © Emscripten authors |
| [meshoptimizer](https://github.com/zeux/meshoptimizer) (`meshopt_simplifier.js` from the `meshoptimizer` npm package, WebAssembly embedded; World Studio decimate, loaded only when it runs) | 1.3.0 | MIT | `app/vendor/meshopt` (`meshopt_simplifier.js`, `LICENSE`) | © 2016-2026 Arseny Kapoulkine |
| [SQLite](https://sqlite.org) with [sqlite-wasm](https://github.com/sqlite/sqlite-wasm) (`@sqlite.org/sqlite-wasm` npm package: ES module and WebAssembly; the database of apps built in the Vibe Studio, loaded only when such an app stores data, and copied into its export) | 3.55.0-build1 | SQLite: public domain; package: Apache-2.0 | `app/vendor/sqlite` (`sqlite3.js`, `sqlite3.wasm`, `LICENSE`) | D. Richard Hipp and the SQLite contributors |
| [fflate](https://github.com/101arrowz/fflate) | 0.8.3 | MIT | `app/vendor/fflate` | © 2023 Arjun Barrett |
| [polygon-clipping](https://github.com/mfogel/polygon-clipping) | 0.15.7 | MIT | `app/vendor/polygon-clipping` (bundled) | © 2018 Mike Fogel |
| ↳ [splaytree](https://github.com/w8r/splay-tree) | 3.2.3 (bundled) | MIT | `app/vendor/polygon-clipping` | © Alexander Milevski |
| ↳ [robust-predicates](https://github.com/mourner/robust-predicates) | 3.0.3 (bundled) | Unlicense | `app/vendor/polygon-clipping` | Vladimir Agafonkin and contributors |
| [Inter](https://rsms.me/inter/) (variable, Latin subset, via Fontsource) | 5.3.0 | SIL OFL 1.1 | `app/vendor/fonts` | © The Inter Project Authors — license text in `app/vendor/fonts/Inter-OFL.txt` |
| [Domitian](https://ctan.org/pkg/domitian) (Roman and Italic, Latin subset; a serif face for documents and the design templates; also headlines of the project website and outlined lettering in its example files) | 1.0.1 | SIL OFL 1.1 (chosen from AGPL 3 with font exception, LPPL 1.3c and OFL 1.1) | `app/vendor/fonts`, `site/fonts`, `scripts/lib/lettering.json` | © 2014, 2015 (URW)++ Design & Development; © 2019–2020 Daniel Benjamin Miller — license text in `app/vendor/fonts/Domitian-OFL.txt` |
| TeX hyphenation patterns for American English (`hyph-en-us`) | 2005-05-30 | Permissive TeX Hyphen license (MIT-style) | `app/src/engine/layout/hyphenation-en-us.js` | Frank Liang et al., [tex-hyphen](https://github.com/hyphenation/tex-hyphen) — notice in `app/src/engine/layout/HYPHENATION_LICENSE.txt` |

### Pinned WebAssembly packages and checksums

Downloaded from the npm registry at the pinned versions; the tarballs were checked against the registry's
`integrity` (SHA-512) before the files were copied unchanged. `tests/world/mods/vendor.test.js` checks the
SHA-256 of the shipped files against this table.

| Package | Tarball SHA-512 (npm integrity) | Shipped file | SHA-256 |
| --- | --- | --- | --- |
| `manifold-3d@3.5.5` | `sha512-IinnMlac/DNvde+nJTqxmqeyAA9fmFVZ9Vupqgl5juXLbh0lw5KNaPIh8BEwWIORu240D5YvH0FGw9f10uW7Yg==` | `app/vendor/manifold/manifold.js` | `ca3c8a88df63bb3083013d1eb7f700bf23216594f6e98a2566e34f55d7341ce8` |
| | | `app/vendor/manifold/manifold.wasm` | `b172438703ef72dea983481a9a0328d43a9f09e224f6ab093e7bbc99f4372314` |
| `meshoptimizer@1.3.0` | `sha512-2oZqMAcEEiCtXWUjIGtZ71oPx1B0ZxYGTqIKsXB1wzWFhleNsCFxQuUJzgCV706bRcwPWtMGf1odmQvAcqKkIw==` | `app/vendor/meshopt/meshopt_simplifier.js` | `c3098ee4cb4fc242b84f064c88898e76e44bf58b0e1f693507f323c08cdbb5ed` |
| `@sqlite.org/sqlite-wasm@3.55.0-build1` | `sha512-2ajHNbyUy2uYQRSRJzHOV/AofeV2Cf0EuXg/3oCvlvJa7QXurx2BEn5YiDsCpnUcilXbtc178Tf5um1ZpYZ5BA==` | `app/vendor/sqlite/sqlite3.js` | `c4c41428a69c7c34a38f36cc87c7ddd511250ee5bd5a9f03c53d787ade5a69f4` |
| | | `app/vendor/sqlite/sqlite3.wasm` | `179b9ead9276152427a51ff88a9e670fb35a13ff432713f9fdf0a4788ecdb3b5` |

Clipper2's Boost Software License and linalg's Unlicense do not require a notice for compiled object code
such as `manifold.wasm`; they are listed for completeness.

### Engines built from this repository

OpenFini builds these from `engines/` with `npm run engines:build`; `app/vendor/engines/*.json` pins the compiler and the
SHA-256, and `tests/sound/engine/engine.test.js` checks the shipped file against this table.

| Module | Built with | SHA-256 |
| --- | --- | --- |
| `app/vendor/engines/of-sound.wasm` (the sound engine) | Rust 1.99.1, `wasm32-unknown-unknown` | `23456cd7bff2dc24fd9a1208f07575828c3dc5b682c9b26e01040157a3f28b74` |

The sound engine contains code of other projects, changed and condensed. All of it is under the MIT license (full text below);
every file names its origin in its first lines.

| Component | Version | License | Where | Copyright / source |
| --- | --- | --- | --- | --- |
| [FilmCraft](https://github.com/storytold/filmcraft): filters, smoothed values, oversampling, loudness, dynamics, reverb network (`crates/audio-dsp/src/{biquad,smooth,oversample,loudness}.rs`, `effects/{dynamics,time}.rs`) | commit `323d3456cd12bc3e4134421c413b636dd5064d9b` | MIT OR Apache-2.0, used under MIT | `engines/crates/of-sound-dsp/src`: `filter.rs`, `gain.rs`, `oversample.rs`, `loudness.rs`, `effects/dynamics.rs`, `effects/reverb.rs` | Copyright (c) 2026 ArtCraft Team and the FilmCraft contributors |
| [LoopCraft](https://github.com/storytold/loopcraft): oscillators, noise, envelope, state-variable filter (`crates/dsp/src/lib.rs`) | commit `e456d56931fcd4a1f4af742370f46c0fc076e8d1` | MIT OR Apache-2.0, used under MIT | `engines/crates/of-sound-dsp/src`: `osc.rs`, `filter.rs` | Copyright (c) 2026 ArtCraft Team and the LoopCraft contributors |
| [libm](https://github.com/rust-lang/compiler-builtins) (sine, logarithm and power functions that give the same bits on every system) | 0.2.16 | MIT | compiled into `of-sound.wasm` | © 2018 Jorge Aparicio and the Rust libm contributors; parts derived from musl, © 2005-2020 Rich Felker and others: full text in `app/vendor/engines/libm-LICENSE.txt` |

## Credits (no code included)

- **Sea glass** look: design inspiration from [mweinbach/SeaGlass](https://github.com/mweinbach/SeaGlass) (Android; the
  repository has no license, so no code, assets or text were used).

OpenFini's own interface glyphs (`app/assets/icons`) and application logo (`app/icons`) were created for this
project and are covered by the project license.

## Desktop shell (compiled into the installers)

| Component | License | Notes |
| --- | --- | --- |
| [Tauri](https://tauri.app) 2.x and its plugins (dialog, fs, opener, single-instance, global-shortcut) | MIT or Apache-2.0 | `src-tauri/Cargo.toml`; the full Rust dependency license list is produced by `cargo about` / `cargo license` at release time |
| [xcap](https://github.com/nashaofu/xcap) (screen capture, displays and windows for computer use; Windows and macOS builds only) | Apache-2.0 | `src-tauri/Cargo.toml` |
| [enigo](https://github.com/enigo-rs/enigo) (synthetic mouse and keyboard input for computer use; Windows and macOS builds only) | MIT | `src-tauri/Cargo.toml` |
| [image](https://github.com/image-rs/image) (scaling and JPEG encoding of screenshots; Windows and macOS builds only) | MIT or Apache-2.0 | `src-tauri/Cargo.toml` |
| [QuickJS-ng](https://github.com/quickjs-ng/quickjs) through [rquickjs](https://github.com/DelSkayn/rquickjs) (the JavaScript engine of the `ofini` command line tool) | MIT | `cli/native/Cargo.toml`; © Fabrice Bellard, Charlie Gordon, the QuickJS-ng contributors, Mees Delzenne |
| [wasmi](https://github.com/wasmi-labs/wasmi) (WebAssembly interpreter of the `ofini` command line tool) | MIT or Apache-2.0 | `cli/native/Cargo.toml` |
| [windows-rs](https://github.com/microsoft/windows-rs) (`windows`, `windows-numerics`: Windows interfaces for the window of the Windows setup) | MIT or Apache-2.0 | `setup/Cargo.toml`; © Microsoft Corporation |
| [AccessKit](https://github.com/AccessKit/accesskit) (`accesskit`, `accesskit_windows`: screen readers in the Windows setup) | MIT or Apache-2.0 | `setup/Cargo.toml`; © The AccessKit Authors |
| [Inter](https://github.com/rsms/inter) (three weights inside the Windows setup, renamed "OpenFini Setup") | OFL-1.1 | `setup/fonts/`; license in `setup/fonts/Inter-OFL.txt` |
| Operating-system WebView (WebView2, WKWebView, WebKitGTK) | OS vendor terms | Not redistributed |

## Build and test tooling (not shipped)

[esbuild](https://esbuild.github.io) (MIT), [Tauri CLI](https://tauri.app) (MIT / Apache-2.0),
[Node.js](https://nodejs.org) (MIT and others), [winresource](https://github.com/BenjaminRi/winresource) (MIT). The vendored `pdfjs-dist` files are copied from the npm package `pdfjs-dist@6.4.299` (not a project dependency).

## MIT license (applies to the MIT components above)

```
Permission is hereby granted, free of charge, to any person obtaining a copy of this software and
associated documentation files (the "Software"), to deal in the Software without restriction, including
without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the
following conditions: the above copyright notice and this permission notice shall be included in all copies
or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT
LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO
EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN
AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE
OR OTHER DEALINGS IN THE SOFTWARE.
```

Each component's copyright line is listed in the table above; its full license file is included in the
corresponding `app/vendor/**` directory.

## Adding a dependency

New third-party code must have a license compatible with MIT distribution, must be vendored (or declared as
a build-time tool) and must be added to this file in the same pull request. See
[docs/clean-room.md](docs/clean-room.md).
