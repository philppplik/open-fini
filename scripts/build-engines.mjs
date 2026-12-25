// Builds the Rust engines to WebAssembly and puts them where the app loads them (docs/adr/0044-sound-engine.md).
//
//   npm run engines:build               writes app/vendor/engines/of-sound.wasm, of-sound.json (version, hash) and the
//                                       list of effects and controls, app/src/platform/sound/catalog.js
//   npm run engines:build -- --check    builds and compares with these files, changes nothing; exit code 1 when different
//
// Needs Rust in the version below with the target wasm32-unknown-unknown, and downloads what engines/Cargo.lock names
// from crates.io. The result depends on the version of the compiler, so it is pinned; paths of this computer are kept
// out of the file, so every system builds the same bytes.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

export const RUST = "1.99.1";
const TARGET = "wasm32-unknown-unknown";
const root = dirname(dirname(fileURLToPath(import.meta.url)));
const engines = join(root, "engines");
const check = process.argv.includes("--check");

const run = (cmd, args, env = {}) => execFileSync(cmd, args, { cwd: engines, encoding: "utf8", env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "inherit"], maxBuffer: 1 << 26 });
const sha256 = (data) => createHash("sha256").update(data).digest("hex");

const version = run("rustc", ["--version"]).trim();
if (version.split(" ")[1] !== RUST) {
  console.error(`The engines are built with Rust ${RUST}, this is "${version}". Another version gives another file.`);
  process.exit(1);
}

/** Every source file gets a name that does not depend on the computer; on Windows this also turns the separators. */
function* rustFiles(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory() && e.name !== "target") yield* rustFiles(join(dir, e.name));
    else if (e.name.endsWith(".rs")) yield join(dir, e.name);
  }
}
const posix = (p) => p.split(sep).join("/");
const registry = join(process.env.CARGO_HOME || join(homedir(), ".cargo"), "registry", "src");
run("cargo", ["fetch", "--locked", "--target", TARGET]);
const wanted = new Set([...readFileSync(join(engines, "Cargo.lock"), "utf8").matchAll(/name = "([^"]+)"\r?\nversion = "([^"]+)"\r?\nsource = /g)].map((m) => `${m[1]}-${m[2]}`));
const names = [];
for (const file of rustFiles(engines)) {
  const rel = relative(engines, file);
  names.push([file, posix(rel)], [rel, posix(rel)]);
}
for (const index of readdirSync(registry))
  for (const crate of readdirSync(join(registry, index))) if (wanted.has(crate)) for (const file of rustFiles(join(registry, index, crate))) names.push([file, `crates.io/${posix(relative(join(registry, index), file))}`]);
const flags = ["-Ctarget-feature=+simd128", ...names.map(([from, to]) => `--remap-path-prefix=${from}=${to}`)];

const jobs = ["-j", process.env.CARGO_BUILD_JOBS || "2"];
run("cargo", ["build", "--release", "--locked", ...jobs, "--target", TARGET, "-p", "of-sound-wasm"], { CARGO_ENCODED_RUSTFLAGS: flags.join("\x1f") });
const wasm = readFileSync(join(engines, "target", TARGET, "release", "of_sound_wasm.wasm"));
const text = wasm.toString("latin1");
const leak = [homedir(), root].find((p) => text.includes(p) || text.includes(posix(p)));
if (leak) throw new Error(`The module names a folder of this computer: ${leak}`);

const crate = readFileSync(join(engines, "Cargo.toml"), "utf8").match(/^version = "([^"]+)"/m)[1];
const pin = `${JSON.stringify({ engine: "of-sound", version: crate, rust: RUST, bytes: wasm.length, sha256: sha256(wasm) }, null, 2)}\n`;
const catalog = `// Made by scripts/build-engines.mjs from the engine itself (engines/crates/of-sound/src/catalog.rs); do not edit.
// Every effect with its controls and the one that belongs on a big knob ("main"), the drum voices, the controls of a
// drum pad and those of the synthesizer.
export default ${run("cargo", ["run", "--release", "--locked", "--quiet", ...jobs, "-p", "of-sound", "--example", "catalog"]).trim()};
`;

const files = [
  [join(root, "app", "vendor", "engines", "of-sound.wasm"), wasm],
  [join(root, "app", "vendor", "engines", "of-sound.json"), Buffer.from(pin)],
  [join(root, "app", "src", "platform", "sound", "catalog.js"), Buffer.from(catalog)],
];
console.log(`of-sound ${crate}: ${wasm.length} bytes, ${(gzipSync(wasm, { level: 9 }).length / 1024).toFixed(1)} KiB gzip, SHA-256 ${sha256(wasm)}`);
let different = 0;
for (const [file, data] of files) {
  if (!check) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, data);
  } else if (!data.equals(Buffer.from(readFileSync(file)))) {
    different++;
    console.error(`${posix(relative(root, file))} is not what the source gives. Run "npm run engines:build" and commit the result.`);
  }
}
process.exitCode = different ? 1 : 0;
