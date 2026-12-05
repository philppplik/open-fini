// The World model inside an OpenFini document (docs/concepts/world-studio.md §14, docs/file-format.md ▸ World scenes).
// Pure.
//
// A World document is an `.ofini` file whose `document.json` has `"studio": "world"` and `"office": { "kind": "world",
// …model }`; core/office.js (OfficeProject) stores it like every other kind: media bytes under
// `office/world/media/<id>.<ext>` and mesh bodies (OFWM, mesh-body.js) under `office/world/mesh/<hex>.ofwm`, named by
// their SHA-256, so meshes with the same geometry share one part and an unchanged mesh is an unchanged file. In memory
// a mesh entry carries its bytes as `body`. This module is the bridge between that container and the engine:
//
//   loadModel(raw) → { model, readOnly, newer, from, notes, errors, warnings }
//       `raw` is `doc.office.model` (or the parsed `office` object of document.json); container-only fields (`kind`,
//       `_raw`, the `file` of media items) are removed, the schema is migrated and the result validated. A model with
//       errors is still returned (the caller decides: the studio opens it read-only, the Doctor reports it).
//   storeModel(model) → object   the canonical model to put into `doc.office` (serialize.js), so saved files are stable
//   bodyProblems(model, { hash? }) → [{ path, code, message }]   mesh bodies that are missing or do not match their entry
import { KIND, SCHEMA_VERSION } from "./schema.js";
import { migrate } from "./migrate.js";
import { validate } from "./validate.js";
import { canonical } from "./serialize.js";
import { MESH_DIR, verifyBody } from "./mesh-body.js";

export { KIND, MESH_DIR };
/** Archive folder of World media (core/office.js ▸ officeMediaDir("world")). */
export const MEDIA_DIR = `office/${KIND}/media/`;

const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);

/** Removes the container's bookkeeping from a raw model. */
function strip(raw) {
  const { kind: _kind, _raw, ...model } = raw;
  if (isObj(model.media)) {
    const media = {};
    for (const [id, m] of Object.entries(model.media)) {
      if (!isObj(m)) {
        media[id] = m;
        continue;
      }
      const { file: _file, ...rest } = m;
      media[id] = rest;
    }
    model.media = media;
  }
  return model;
}

/**
 * Reads the World model of a document. Throws only when `raw` is not a World model at all (no object, no schema).
 * @param {object} raw
 * @param {{ validate?: boolean }} [o]
 */
export function loadModel(raw, { validate: check = true } = {}) {
  if (!isObj(raw)) throw new Error("The document has no World scene.");
  const mig = migrate(strip(raw));
  const res = check && !mig.newer ? validate(mig.model) : { ok: true, errors: [], warnings: [] };
  return { model: mig.model, readOnly: mig.readOnly || !res.ok, newer: mig.newer, from: mig.from, notes: mig.notes, errors: res.errors, warnings: res.warnings, schema: SCHEMA_VERSION };
}

/** The model to store in `doc.office` (canonical key order; see serialize.js). Mesh bodies stay as `body`. */
export function storeModel(model) {
  return canonical(model);
}

/**
 * Mesh bodies that are missing or do not match their entry (size, SHA-256 and chunk hashes with `hash`, counts and
 * structure). Bodies are hashed synchronously in pure JavaScript, so large documents take a moment.
 * @param {object} model
 * @param {{ hash?: boolean }} [o]
 */
export function bodyProblems(model, { hash = true } = {}) {
  const out = [];
  for (const [id, m] of Object.entries(isObj(model?.meshes) ? model.meshes : {})) {
    if (!isObj(m)) continue;
    if (!(m.body instanceof Uint8Array)) {
      out.push({ path: `meshes.${id}.body`, code: "mesh-missing", message: "The mesh body is missing from the file." });
      continue;
    }
    for (const p of verifyBody(m, m.body, { hash })) out.push({ path: `meshes.${id}.${p.path}`, code: "mesh-body", message: p.message });
  }
  return out;
}
