# ADR 0042: OpenFini downloads and runs local models itself with llama.cpp

- Status: Accepted
- Date: 2026-12-23
- Guide: [local-models.md](../local-models.md). Builds on the process host of [ADR 0037](0037-project-processes-and-trust.md).

## Context

A private assistant without an account needed another program (Ollama, LM Studio) until now, and knowledge about model names, sizes and
quantizations. People should get from "Private AI on this device" to a working chat with one click, and nothing should weaken what the
app promises: no hidden downloads, no server others can reach, no surprise about licenses or disk space.

## Decision

1. **Engine:** the `llama-server` program from the official llama.cpp releases (MIT), one pinned version. It is not part of the installer
   (which would grow several times over); it is fetched with the first model.
2. **Catalog in the repository:** `src-tauri/local-models.json` names every file with source, exact version (release tag or commit), size,
   SHA-256, license and the memory its conversation needs. It is compiled into the app. The page passes only the id of an entry, never an
   address or a checksum. Only open licenses: Apache-2.0 and MIT, and for speech models also CC-BY-4.0 (decided 2026-12-29). CC-BY-4.0
   needs the name of the maker and the license next to the download and in the third-party notices, and the edition without voice cloning. `node scripts/local-models.mjs --check` reads every value at its source
   again.
3. **Downloads:** after a click next to which source, size and license are named. https only, from the hosts of the catalog, redirects
   followed by hand, space checked first, resumable, SHA-256 at the end. A wrong file is deleted under its temporary name and so never
   used. Offline mode blocks them.
4. **Running it:** under the process host, on 127.0.0.1, with a new port and a new random key per start (passed in the environment, not in
   the arguments, which other programs can read). Port and key stay in the native side; the page sends the body of a chat request and gets
   the answer. The host stops a program that listens to the network.
5. **The faster device, processor as the safe way:** Metal on Apple silicon and Vulkan on graphics cards with memory of their own; chips that
   share the main memory start on the processor (see *Measured*). A person can switch the graphics chip on; OpenFini then measures both and
   keeps it only if it is at least a fifth faster. If the engine is not ready on the graphics chip within two minutes, or ends while it
   works there, it starts again on the processor, and that is remembered.
6. **A normal provider:** it appears in the model picker. As its context is small (8,192 to 32,768 tokens, by free memory), the assistant
   sends short instructions and only the tools for what is open; the others stay reachable through `find_tools` and `call_tool`.
7. **Three plain words instead of numbers:** *fits well*, *tight*, *too large for this device*. The limits (45 % and 75 % of the memory, 90 %
   of a graphics card) are careful guesses of ours and live in one function, `verdict` in `app/src/ai/local.js`.

## Measured

2026-12-23, the pinned release b13638 (Windows arm64, Vulkan) with Qwen3.5 0.8B from the catalog on one laptop (Snapdragon X, Adreno X1-85,
16 GB shared memory, other programs running). Both checksums matched. The key, a wrong key, no web page, foreign origins, streaming, a tool
call and a request that is too long passed on both devices.

| | Processor | Graphics chip |
| --- | --- | --- |
| Start | 3 to 4 s | 39 s the first time, then 5 to 16 s |
| Writing 64 tokens | 45 to 53 tokens/s | 41 to 54 tokens/s |

Both numbers move with the load of the computer: in a run with about 2 GB of free memory the processor wrote 16 to 26 tokens per second, and
the graphics chip was still starting when the run was ended after 150 seconds in total.

Single short answers varied between 14 and 62 tokens per second, so the speed test writes a fixed number of tokens. Why the first start on
the graphics chip takes longer was not examined; preparing the shaders is likely. OpenFini says so when a start takes more than 8 seconds.

Not tested yet: the desktop app itself with a real download, graphics cards with memory of their own, macOS and Linux, and the four larger
models.

## Consequences

- One click works without any knowledge; Ollama, LM Studio and other servers stay as they are.
- New models and engine versions need an app release. Updating the catalog without one needs a signature and a decision of its own; it is
  left out on purpose.
- OpenFini has to follow security fixes of llama.cpp with releases of its own.
- Macs with an Intel processor have no engine build in the catalog; the section says so.
- In a browser the section explains that it needs the desktop app.

## Alternatives considered

- **Bundle the engine or a model:** no download, but every installer pays for it. Rejected.
- **Link llama.cpp into the app:** a crash in it, or in a graphics driver, would take the open documents along. Rejected.
- **Install Ollama for the person:** a second app with its own service, updates and storage. Rejected; connecting to it stays.
- **WebGPU in the page:** would also work in the PWA, but with smaller models and a second engine. Not now.
- **Any model address from the page:** flexible, but the check of source, license and checksum would be gone. Rejected; Ollama covers it.
