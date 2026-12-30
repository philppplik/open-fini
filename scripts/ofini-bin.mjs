// Builds the standalone `ofini` program (docs/adr/0038-installed-cli.md): bundles the command line, compiles
// cli/native with it inside, and puts the result where the desktop bundler expects it. For Windows it builds the window of
// the setup (setup/, docs/installer.md) too, because every build of an installer comes through here.
//
//   npm run ofini:bin                                     this computer → src-tauri/binaries/ofini-<target>[.exe]
//   node scripts/ofini-bin.mjs --target aarch64-pc-windows-msvc
//   node scripts/ofini-bin.mjs --bundle-only              only cli/native/gen/bundle.bin
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { ROOT, bundleCli, packArchive } from "./lib/cli-bundle.mjs";

const args = process.argv.slice(2);
const value = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
const kb = (n) => `${(n / 1024).toFixed(0)} KiB`;

const { version } = JSON.parse(readFileSync(resolve(ROOT, "package.json"), "utf8"));
const { files } = await bundleCli({ version });
const archive = packArchive(files);
mkdirSync(resolve(ROOT, "cli/native/gen"), { recursive: true });
writeFileSync(resolve(ROOT, "cli/native/gen/bundle.bin"), archive);
console.log(`bundle: ${files.size} modules, ${kb([...files.values()].reduce((s, b) => s + b.length, 0))} → ${kb(archive.length)}`);
if (args.includes("--bundle-only")) process.exit(0);

const host = /host: (\S+)/.exec(execFileSync("rustc", ["-vV"], { encoding: "utf8" }))[1];
const target = value("--target") || process.env.OFINI_TARGET || host;
const crate = resolve(ROOT, "cli/native");
execFileSync("cargo", ["build", "--release", "--locked", "--target", target], { cwd: crate, stdio: "inherit" });
const ext = target.includes("windows") ? ".exe" : "";
const built = resolve(process.env.CARGO_TARGET_DIR || resolve(crate, "target"), target, "release", `ofini${ext}`);
const out = resolve(ROOT, "src-tauri/binaries", `ofini-${target}${ext}`);
mkdirSync(resolve(out, ".."), { recursive: true });
copyFileSync(built, out);
console.log(`${out} (${kb(statSync(out).size)})`);

if (target.includes("windows")) {
  const to = resolve(ROOT, "src-tauri/binaries", `openfini-setup-${target.startsWith("aarch64") ? "arm64" : "x64"}.exe`);
  rmSync(to, { force: true });
  // the way out when the window makes trouble in a release: the NSIS pages, chosen on purpose (docs/release-process.md)
  if (process.env.OPENFINI_PLAIN_SETUP === "true") {
    console.log("OPENFINI_PLAIN_SETUP: no window for the setup");
    process.exit(0);
  }
  const setup = resolve(ROOT, "setup");
  // crt-static: the setup must open on a computer without the Visual C++ runtime
  const RUSTFLAGS = `${process.env.RUSTFLAGS || ""} -C target-feature=+crt-static`.trim();
  execFileSync("cargo", ["build", "--release", "--locked", "--target", target], { cwd: setup, stdio: "inherit", env: { ...process.env, RUSTFLAGS } });
  const program = resolve(process.env.CARGO_TARGET_DIR || resolve(setup, "target"), target, "release/openfini-setup.exe");
  copyFileSync(program, to);
  console.log(`${to} (${kb(statSync(to).size)})`);
}
