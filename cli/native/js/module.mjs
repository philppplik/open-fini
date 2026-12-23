// node:module: only named by library code paths for Node.js that never run here.
export function createRequire() {
  throw new Error("require() is not available in this program.");
}
