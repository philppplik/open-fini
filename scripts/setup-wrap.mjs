// Puts a finished NSIS installer into the window of our own setup (setup/, docs/installer.md). The NSIS template calls it
// with !finalize, before the bundler signs the file:
//
//   node scripts/setup-wrap.mjs <openfini-setup.exe> <installer.exe> <version> <installed size in KB>
//
// The installer file is replaced by: the window program, then the installer. A block inside the program says where the
// installer starts, how long it is, and its SHA-256, so nothing depends on the end of the file, where a signature may follow.
import { createHash } from "node:crypto";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Marks the block of 128 bytes; the same text is in setup/src/payload.rs. */
export const MARK = "OPENFINI-PAYLOAD";

export function wrap(program, installer, version, kilobytes) {
  if (program.toString("latin1", 0, 2) !== "MZ" || installer.toString("latin1", 0, 2) !== "MZ") throw new Error("not a Windows program");
  const at = program.indexOf(MARK, 0, "latin1");
  if (at < 0 || program.indexOf(MARK, at + 1, "latin1") >= 0) throw new Error("the program must have exactly one place for the installer");
  if (program.readBigUInt64LE(at + 24)) throw new Error("the program has an installer inside already");
  const name = Buffer.from(version, "utf8");
  if (!name.length || name.length > 32) throw new Error(`strange version ${version}`);
  if (!(kilobytes > 0)) throw new Error(`strange size ${kilobytes}`);
  const head = Buffer.from(program);
  const start = Math.ceil(program.length / 512) * 512;
  head.writeBigUInt64LE(BigInt(start), at + 16);
  head.writeBigUInt64LE(BigInt(installer.length), at + 24);
  createHash("sha256").update(installer).digest().copy(head, at + 32);
  head.writeBigUInt64LE(BigInt(Math.round(kilobytes)), at + 64);
  name.copy(head, at + 72);
  return Buffer.concat([head, Buffer.alloc(start - program.length), installer]);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [program, installer, version, kilobytes] = process.argv.slice(2);
  const all = wrap(readFileSync(program), readFileSync(installer), version, Number(kilobytes));
  writeFileSync(`${installer}.new`, all);
  renameSync(`${installer}.new`, installer);
  console.log(`setup window: ${installer} (${(all.length / 1048576).toFixed(1)} MB)`);
}
