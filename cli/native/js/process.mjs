// `process` and the standard streams.
import { N, toBytes } from "./native.mjs";

const stream = (fd) => ({
  fd,
  get isTTY() {
    return N.isTTY(fd) || undefined;
  },
  get columns() {
    return this.isTTY ? N.columns() : undefined;
  },
  write(data, a, b) {
    // a closed pipe (`ofini … | head`) ends the program quietly; the host does that
    N.write(fd, toBytes(data));
    const done = typeof a === "function" ? a : b;
    if (typeof done === "function") queueMicrotask(done);
    return true;
  },
  on() {
    return this;
  },
  once() {
    return this;
  },
  end() {},
});

export const process = {
  argv: [N.exe, "ofini", ...N.argv],
  env: N.env(),
  pid: N.pid,
  platform: N.platform,
  arch: N.arch,
  // no `node`: modules ask for it to detect Node.js
  versions: { ofini: globalThis.__OFINI_VERSION__, quickjs: N.quickjs },
  exitCode: undefined,
  cwd: () => N.cwd(),
  exit(code) {
    N.exit(code ?? this.exitCode ?? 0);
  },
  /** Only the question whether a process runs (signal 0), as in Node.js. */
  kill(pid, signal) {
    if (signal !== 0) throw new Error("Only signal 0 is supported.");
    if (!N.alive(pid)) throw Object.assign(new Error("kill ESRCH"), { code: "ESRCH" });
    return true;
  },
  stdout: stream(1),
  stderr: stream(2),
  stdin: { fd: 0, isTTY: N.isTTY(0) || undefined },
  on() {
    return this;
  },
  once() {
    return this;
  },
  off() {
    return this;
  },
  removeAllListeners() {
    return this;
  },
  emitWarning(w) {
    N.write(2, toBytes(`${w?.message || w}\n`));
  },
  nextTick: (fn, ...args) => queueMicrotask(() => fn(...args)),
  hrtime: Object.assign(() => [Math.floor(N.now() / 1000), Math.floor((N.now() % 1000) * 1e6)], { bigint: () => BigInt(Math.floor(N.now() * 1e6)) }),
};
