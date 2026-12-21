// The World Studio file formats: registry, detection and lazy entry points (docs/concepts/world-studio.md §9). Pure
// and small: the shell's file pickers and drop handling, the Code studio's file tree (T5), the assistant, MCP and the
// CLI (T16) read this table; the readers and writers load on first use.
//
//   FORMATS                       id → { label, ext, mime, read, write, aux? }
//   IMPORT_EXTENSIONS / EXPORT_EXTENSIONS / IMPORT_ACCEPT   for file pickers (".glb,.gltf,…")
//   detectFormat(name, bytes?)    "glb" | "gltf" | "obj" | "stl" | "ply" | null (extension first, then content)
//   isWorldFile(name)             a file World opens or imports (drop handling, "Open in World")
//   importFile(name, bytes, opts) → Promise<{ model, report, scene }>     (import.js)
//   exportModel(model, opts)      → Promise<{ files, report }>            (export.js)
//   optimizeModel(model, opts)    → Promise<{ model, report }>            (../optimize.js)
//   readerOf(format)              → the reader function (interchange scene) of a format
/** Formats World reads and writes. `aux` files are sidecars that come with another format (resolved, not opened). */
export const FORMATS = Object.freeze({
  glb: Object.freeze({ label: "GLB", ext: ["glb"], mime: "model/gltf-binary", read: true, write: true }),
  gltf: Object.freeze({ label: "glTF", ext: ["gltf"], mime: "model/gltf+json", read: true, write: true }),
  obj: Object.freeze({ label: "OBJ", ext: ["obj"], mime: "model/obj", read: true, write: true }),
  stl: Object.freeze({ label: "STL", ext: ["stl"], mime: "model/stl", read: true, write: true }),
  ply: Object.freeze({ label: "PLY", ext: ["ply"], mime: "application/x-ply", read: true, write: true }),
});

/** Sidecar files that importers ask for through `resolve` (never opened on their own). */
export const SIDECAR_EXTENSIONS = Object.freeze(["bin", "mtl", "png", "jpg", "jpeg", "webp", "avif", "ktx2"]);

export const IMPORT_EXTENSIONS = Object.freeze(Object.values(FORMATS).filter((f) => f.read).flatMap((f) => f.ext));
export const EXPORT_EXTENSIONS = Object.freeze(Object.values(FORMATS).filter((f) => f.write).flatMap((f) => f.ext));
/** The `accept` attribute of an import file picker. */
export const IMPORT_ACCEPT = IMPORT_EXTENSIONS.map((e) => `.${e}`).join(",");

const extOf = (name) => {
  const m = /\.([^./\\]+)$/.exec(String(name || ""));
  return m ? m[1].toLowerCase() : "";
};

/** True for a file World can open or import (by extension). */
export const isWorldFile = (name) => IMPORT_EXTENSIONS.includes(extOf(name));

/** The format of a file from its extension, else from its first bytes. */
export function detectFormat(name = "", bytes = null) {
  const ext = extOf(name);
  for (const [id, f] of Object.entries(FORMATS)) if (f.ext.includes(ext)) return id;
  if (!bytes || bytes.length < 4) return null;
  if (bytes[0] === 0x67 && bytes[1] === 0x6c && bytes[2] === 0x54 && bytes[3] === 0x46) return "glb";
  const head = new TextDecoder().decode(bytes.subarray(0, Math.min(bytes.length, 4096)));
  if (/^ply\r?\n/.test(head)) return "ply";
  if (/^\s*solid\s/i.test(head) && /facet\s+normal/i.test(head)) return "stl";
  if (/^\s*\{/.test(head) && /"asset"\s*:/.test(head)) return "gltf";
  if (bytes.length >= 84 && 84 + new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(80, true) * 50 === bytes.length) return "stl";
  if (/^(?:\s*(?:#[^\n]*|v|vt|vn|f|o|g|mtllib|usemtl|s)(?:\s[^\n]*)?\n){2}/.test(head)) return "obj";
  return null;
}

/** The reader of a format: (bytes, opts) → Promise<{ scene, report }>. */
export async function readerOf(format) {
  switch (format) {
    case "glb":
    case "gltf":
      return (await import("./gltf.js")).readGltf;
    case "obj":
      return (await import("./obj.js")).readObj;
    case "stl":
      return (await import("./stl.js")).readStl;
    case "ply":
      return (await import("./ply.js")).readPly;
    default:
      return null;
  }
}

/** Reads a file into a new World model (import.js ▸ importFile). */
export async function importFile(name, bytes, opts) {
  return (await import("./import.js")).importFile(name, bytes, opts);
}

/** Writes a World model to a format (export.js ▸ exportModel). */
export async function exportModel(model, opts) {
  return (await import("./export.js")).exportModel(model, opts);
}

/** Optimizes a World model (../optimize.js). */
export async function optimizeModel(model, opts) {
  return (await import("../optimize.js")).optimize(model, opts);
}
