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
    if (e.isDirectory()) yield* rustFiles(join(dir, e.name));
    else if (e.name.endsWith(".rs")) yield join(dir, e.name);
  }
}
const posix = (p) => p.split(sep).join("/");

// Cargo fetches the libraries and checks them against Cargo.lock, but it mixes the kind of this computer into the names
// of the compiled functions, and with them their order in the file. So the four crates are compiled directly.
const jobs = ["-j", process.env.CARGO_BUILD_JOBS || "2"];
run("cargo", ["fetch", "--locked", "--target", TARGET]);
const packages = JSON.parse(run("cargo", ["metadata", "--format-version", "1", "--locked", "--offline", "--filter-platform", TARGET])).packages;
const wasmDir = join(engines, "target", "vendor-wasm");
mkdirSync(wasmDir, { recursive: true });
const done = [];
function compile(name, flags = []) {
  const p = packages.find((x) => x.name === name);
  const dir = dirname(p.manifest_path);
  const crate = name.replaceAll("-", "_");
  const own = dir.startsWith(engines);
  const names = [...rustFiles(join(dir, "src"))].map((file) => `--remap-path-prefix=${file}=${own ? posix(relative(engines, file)) : `crates.io/${name}-${p.version}/${posix(relative(dir, file))}`}`);
  const known = p.dependencies.filter((d) => !d.kind).map((d) => d.name.replaceAll("-", "_")).filter((d) => done.includes(d)).flatMap((d) => ["--extern", `${d}=${join(wasmDir, `lib${d}.rlib`)}`]);
  run("rustc", ["--crate-name", crate, `--edition=${p.edition}`, join(dir, "src", "lib.rs"), "--target", TARGET, "--out-dir", wasmDir, "-L", `dependency=${wasmDir}`, "-Copt-level=3", "-Ccodegen-units=1", "-Cpanic=abort", "-Ctarget-feature=+simd128", `-Cmetadata=${name}-${p.version}`, ...known, ...names, ...flags]);
  done.push(crate);
}
// libm: the only switch its build script sets for an optimized build without features
compile("libm", ["--crate-type=lib", "--cap-lints=allow", "--cfg=optimizations_enabled"]);
compile("of-sound-dsp", ["--crate-type=lib"]);
compile("of-sound", ["--crate-type=lib"]);
compile("of-sound-wasm", ["--crate-type=cdylib", "-Clto=fat", "-Cstrip=symbols"]);
const wasm = readFileSync(join(wasmDir, "of_sound_wasm.wasm"));
const text = wasm.toString("latin1");
const leak = [homedir(), root].find((p) => text.includes(p) || text.includes(posix(p)));
if (leak) throw new Error(`The module names a folder of this computer: ${leak}`);

const crate = packages.find((p) => p.name === "of-sound").version;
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
/** Where two files differ, for the log of a computer nobody can look at. */
function explain(old, now) {
  const places = [];
  for (let i = 0; i < Math.max(old.length, now.length) && places.length < 6; i++) if (old[i] !== now[i]) places.push(i), (i += 64);
  const show = (b, i) => b.subarray(Math.max(0, i - 24), i + 40).toString("latin1").replace(/[^ -~]/g, ".");
  for (const i of places) console.error(`  at ${i}: ${show(old, i)}\n     now: ${show(now, i)}`);
}
for (const [file, data] of files) {
  if (!check) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, data);
  } else if (!data.equals(Buffer.from(readFileSync(file)))) {
    different++;
    explain(readFileSync(file), data);
    console.error(`${posix(relative(root, file))} is not what the source gives. Run "npm run engines:build" and commit the result.`);
  }
}
process.exitCode = different ? 1 : 0;
