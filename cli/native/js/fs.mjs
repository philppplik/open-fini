// node:fs, the synchronous part `ofini` uses. Errors carry Node's `code` (ENOENT, EACCES, EEXIST, …).
import { N, toBytes } from "./native.mjs";
import { Buffer } from "./buffer.mjs";
import { resolve } from "./path.mjs";

const abs = (p) => resolve(String(p));

class Stats {
  constructor([type, size, mtimeMs, mode]) {
    Object.assign(this, { size, mtimeMs, mode, mtime: new Date(mtimeMs) });
    Object.defineProperty(this, "_type", { value: type });
  }
  isFile() {
    return this._type === "file";
  }
  isDirectory() {
    return this._type === "dir";
  }
  isSymbolicLink() {
    return this._type === "link";
  }
}

class Dirent extends Stats {
  constructor(name, type, parentPath) {
    super([type, 0, 0, 0]);
    this.name = name;
    this.parentPath = parentPath;
  }
}

const encodingOf = (o) => (typeof o === "string" ? o : o?.encoding);

export function readFileSync(path, options) {
  const buf = Buffer.from(path === 0 ? N.readStdin() : N.readFile(abs(path)));
  const enc = encodingOf(options);
  return enc ? buf.toString(enc) : buf;
}

export function writeFileSync(path, data, options) {
  const bytes = toBytes(data);
  if (typeof path === "number") return N.fdWrite(path, bytes);
  const flag = (typeof options === "object" && options?.flag) || "w";
  N.writeFile(abs(path), bytes, flag, (typeof options === "object" && options?.mode) || 0o666);
}

export const appendFileSync = (path, data) => writeFileSync(path, data, { flag: "a" });
export const openSync = (path, flags = "r", mode = 0o666) => N.fdOpen(abs(path), flags, mode);
export const closeSync = (fd) => N.fdClose(fd);

export function statSync(path, options) {
  try {
    return new Stats(N.stat(abs(path), true));
  } catch (e) {
    if (options?.throwIfNoEntry === false && e.code === "ENOENT") return undefined;
    throw e;
  }
}
export const lstatSync = (path) => new Stats(N.stat(abs(path), false));

export function existsSync(path) {
  try {
    N.stat(abs(path), true);
    return true;
  } catch {
    return false;
  }
}

export function readdirSync(path, options) {
  const dir = abs(path);
  const list = N.readdir(dir).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return options?.withFileTypes ? list.map(([name, type]) => new Dirent(name, type, dir)) : list.map(([name]) => name);
}

export const mkdirSync = (path, options) => void N.mkdir(abs(path), !!options?.recursive);
export const renameSync = (from, to) => N.rename(abs(from), abs(to));
export const rmSync = (path, options) => N.rm(abs(path), !!options?.recursive, !!options?.force);
export const unlinkSync = (path) => N.rm(abs(path), false, false);
export const copyFileSync = (from, to) => N.copy(abs(from), abs(to));
export const realpathSync = (path) => N.realpath(abs(path));

export default { readFileSync, writeFileSync, appendFileSync, openSync, closeSync, statSync, lstatSync, existsSync, readdirSync, mkdirSync, renameSync, rmSync, unlinkSync, copyFileSync, realpathSync };
