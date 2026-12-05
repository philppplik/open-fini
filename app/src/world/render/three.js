// The one door to three.js (docs/concepts/world-studio.md §4.1, ADR 0035). The vendored WebGPU build (with its WebGL 2
// backend, TSL and a few addons, app/vendor/three/) is loaded on demand the first time the World Studio renders, never
// at start-up; the service worker caches it on first use. Nothing outside world/render/ imports three.js
// (tests/world/render/boundary.test.js checks it); the other render modules receive the namespace as a parameter.
//
// Public API
//   loadThree() → Promise<THREE namespace>   (memoized; a failed load can be retried)
//   THREE_VERSION                             the pinned version (package.json devDependency "three")
export const THREE_VERSION = "0.187.0";

let pending = null;

/** Loads the vendored three.js once. */
export function loadThree() {
  if (!pending) {
    pending = import("../../../vendor/three/three.webgpu.js").catch((err) => {
      pending = null;
      throw err;
    });
  }
  return pending;
}
