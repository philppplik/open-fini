// The sound engine (WebAssembly) for exports in the terminal. The standalone program takes it from its archive instead
// (cli/native/js/sound-engine.mjs).
import { readFileSync } from "node:fs";
export const engineCode = () => new Uint8Array(readFileSync(new URL("../../app/vendor/engines/of-sound.wasm", import.meta.url)));
