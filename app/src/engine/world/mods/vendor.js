// On-demand loaders for the WebAssembly libraries of the modifier stack (concept 5.2 and 17.2):
//
//   manifold      app/vendor/manifold/  (Apache-2.0) booleans and the level set of the voxel remesh
//   meshoptimizer app/vendor/meshopt/   (MIT)        the simplifier of decimate
//
// Both are plain ES modules loaded with a dynamic import, so the same code works in a browser worker, in the app
// thread (the pool's fallback) and in Node. Nothing here runs at start-up: the files are fetched the first time a
// boolean, decimate or remesh modifier runs. The manifold instance is freed after 60 s without use (17.2); the
// meshoptimizer module is small and stays.

const IDLE_MS = 60_000;

let manifoldPromise = null;
let manifoldTimer = null;
let meshoptPromise = null;
const loaded = { manifold: false, meshopt: false };

function touchManifold() {
  if (manifoldTimer) clearTimeout(manifoldTimer);
  manifoldTimer = setTimeout(() => {
    manifoldPromise = null;
    manifoldTimer = null;
    loaded.manifold = false;
  }, IDLE_MS);
  // never keep a Node process (tests, the CLI) alive just to free the module
  manifoldTimer?.unref?.();
}

/** The manifold module ({ Manifold, Mesh, … }), instantiated once per worker. */
export async function loadManifold() {
  if (!manifoldPromise) {
    manifoldPromise = (async () => {
      const { default: Module } = await import("../../../../vendor/manifold/manifold.js");
      const wasm = await Module();
      wasm.setup();
      loaded.manifold = true;
      return wasm;
    })();
    manifoldPromise.catch(() => {
      manifoldPromise = null;
    });
  }
  const wasm = await manifoldPromise;
  touchManifold();
  return wasm;
}

/** meshoptimizer's simplifier (MeshoptSimplifier), ready to use. */
export async function loadMeshopt() {
  if (!meshoptPromise) {
    meshoptPromise = (async () => {
      const { MeshoptSimplifier } = await import("../../../../vendor/meshopt/meshopt_simplifier.js");
      await MeshoptSimplifier.ready;
      loaded.meshopt = true;
      return MeshoptSimplifier;
    })();
    meshoptPromise.catch(() => {
      meshoptPromise = null;
    });
  }
  return meshoptPromise;
}

/** Which vendor modules are loaded in this thread (tests check that they load only on demand). */
export function vendorStatus() {
  return { ...loaded };
}

/** Drops the manifold instance now (tests; the idle timer does this after 60 s). */
export function releaseManifold() {
  if (manifoldTimer) clearTimeout(manifoldTimer);
  manifoldTimer = null;
  manifoldPromise = null;
  loaded.manifold = false;
}
