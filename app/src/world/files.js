// Model files of the World Studio: import (File ▸ Import into World, a drop on the viewport), open as a new scene and
// export (glTF, GLB, OBJ, STL, PLY through engine/world/formats/, task T7). Loaded on first use by the commands and the
// host.
//
//   chooseAndImport(app, ws)            file dialog, then importFiles
//   importFiles(app, ws, files, at?)    adds each model under one group as one undo step ([{ name, bytes }])
//   readModel(app, file, files?)        a file as a new World model (host.js ▸ openModelFile)
//   sceneFile(ws, format, o)            the scene as bytes; several files (glTF, OBJ) become one ZIP archive
//   exportScene(app, ws, format)        writes it at once (the assistant); people get export-dialog.js first
// Sidecars (.bin, .mtl, textures) are found among the files picked or dropped together, never fetched.
import { zipSync } from "../../vendor/fflate/fflate.js";
import { t } from "../i18n/index.js";
import { activity } from "../core/activity.js";
import { platform } from "../platform/index.js";
import { downloadName } from "../core/util.js";
import { bakeForExport } from "../engine/world/material/bake-run.js";
import { fromMeshData } from "../engine/world/mesh/ofwm.js";
import { kernelMesh } from "./geometry.js";
import { bakeWorkers, imagesFor, stackRunner } from "./material/images.js";
import { importFile, exportModel, isWorldFile, FORMATS, IMPORT_EXTENSIONS, SIDECAR_EXTENSIONS } from "../engine/world/formats/index.js";
import { importOps } from "../engine/world/formats/import.js";
import { evaluateAll } from "./evaluate.js";

const base = (name) => String(name).replace(/^.*[\\/]/, "");
const stem = (name) => base(name).replace(/\.[^.]+$/, "");

const resolver = (files) => (path) => {
  let name = base(path);
  try {
    name = decodeURIComponent(name);
  } catch {
    /* a name that is not percent-encoded */
  }
  return files.find((f) => base(f.name).toLowerCase() === name.toLowerCase())?.bytes || null;
};

/** What an importer or exporter could not keep, in at most three sentences and a count. */
function shortNotes(report) {
  const list = [...(report?.warnings || []), ...(report?.dropped || []), ...(report?.baked || [])];
  return [...list.slice(0, 3), ...(list.length > 3 ? [t("{n} more notes.", { n: list.length - 3 })] : [])];
}
function tell(app, name, report) {
  const notes = shortNotes(report);
  if (notes.length) app.toast(`${name}: ${notes.join(" ")}`, "warning", 8000);
}

export async function chooseAndImport(app, ws) {
  const files = await platform.openFiles({ accept: [{ description: t("3D models"), extensions: [...IMPORT_EXTENSIONS, ...SIDECAR_EXTENSIONS] }], multiple: true });
  if (files?.length) await importFiles(app, ws, files);
}

export async function importFiles(app, ws, files, at = null) {
  const models = files.filter((f) => isWorldFile(f.name));
  if (!models.length) return app.toast(t("World imports GLB, glTF, OBJ, STL and PLY files."), "warning", 5000);
  if (ws.readOnly) return;
  for (const file of models) {
    const busy = activity.begin({ label: t("Importing {name}…", { name: file.name }) });
    try {
      await busy.painted(); // reading a model blocks the page
      const { model, report } = await importFile(file.name, file.bytes, { resolve: resolver(files) });
      ws.addImported((m, scene, parent) => importOps(m, model, { scene, parent }), stem(file.name), at);
      tell(app, file.name, report);
    } catch (err) {
      app.toast(t("“{name}” could not be imported: {message}", { name: file.name, message: err.message }), "danger", 7000);
    } finally {
      busy.end();
    }
  }
}

export async function readModel(app, file, files = [file]) {
  const { model, report } = await importFile(file.name, file.bytes, { resolve: resolver(files) });
  tell(app, file.name, report);
  return { model, name: stem(file.name) };
}

/** Returns the name of the file, or null when nobody chose one. `strict`: throws instead of telling the person. */
/**
 * The scene as a file: { bytes, ext, mime, label, notes }. Several files (glTF, OBJ) become one ZIP archive, with `zip` always.
 * `images`: the longest side of images in it; `stage(label, part?)` and `progress(part)` tell how far it is.
 */
export async function sceneFile(ws, format, { name, images = 2048, zip = false, signal, progress, stage } = {}) {
  const { model: flat, meshes, warnings } = await evaluateAll(ws.project.model, stackRunner(() => ws.project.model));
  signal?.throwIfAborted();
  // glTF and OBJ know images, not nodes
  const onProgress = (p) => {
    signal?.throwIfAborted();
    progress?.(p * 0.9);
    stage?.(t("Baking materials…"), p);
  };
  const { model, baked } = ["glb", "gltf", "obj"].includes(format) ? await bakeForExport(flat, { scene: ws.scene, meshOf: (n) => (meshes.has(n.id) ? fromMeshData(meshes.get(n.id)) : kernelMesh(n, flat)), imagesFor: (m, mat) => imagesFor(m, mat, images), ...bakeWorkers, whole: ws.view.bake, onProgress }) : { model: flat, baked: [] };
  for (const b of baked) warnings.push(b.layout === "object" ? t("The nodes of “{name}” were baked into images of {n} pixels.", { name: b.name, n: b.size }) : t("The nodes of “{name}” were baked into a repeating image of {n} pixels.", { name: b.name, n: b.size }));
  for (const b of baked) if (b.moves) warnings.push(t("“{name}” moves here; the file shows it as it is at the start of the timeline.", { name: b.name }));
  signal?.throwIfAborted();
  stage?.(t("Exporting {name}…", { name }));
  const { files, report } = await exportModel(model, { format, name, scene: ws.scene, evaluate: (node, data) => meshes.get(node.id) || data });
  const many = zip || files.length > 1;
  return {
    bytes: many ? zipSync(Object.fromEntries(files.map((f) => [f.name, [f.bytes, { level: 6 }]]))) : files[0].bytes,
    ext: many ? "zip" : FORMATS[format].ext[0],
    mime: many ? "application/zip" : files[0].mime,
    label: many ? t("ZIP archive") : FORMATS[format].label,
    notes: shortNotes({ ...report, warnings: [...warnings, ...(report.warnings || [])] }),
  };
}

/** Writes the scene without a dialog of its own: the way of the assistant. People get world/export-dialog.js first. */
export async function exportScene(app, ws, format, { strict = false } = {}) {
  const name = ws.doc.name || t("Scene");
  const busy = activity.begin({ label: t("Exporting {name}…", { name }) });
  try {
    await busy.painted();
    const out = await sceneFile(ws, format, { name, stage: (label, progress) => busy.update({ label, progress }) });
    busy.end(); // the save window waits for the person
    const res = await platform.saveFile({ suggestedName: downloadName(name, out.ext), bytes: out.bytes, mime: out.mime, filters: [{ name: out.label, extensions: [out.ext] }] });
    if (!res) return null;
    app.toast(t("Exported as {name}", { name: res.name }), "success", 2500);
    if (out.notes.length) app.toast(`${res.name}: ${out.notes.join(" ")}`, "warning", 8000);
    return res.name;
  } catch (err) {
    if (strict) throw err;
    app.toast(t("The scene could not be exported: {message}", { message: err.message }), "danger", 7000);
    return null;
  } finally {
    busy.end();
  }
}
