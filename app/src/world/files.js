// Model files of the World Studio: import (File ▸ Import into World, a drop on the viewport), open as a new scene and
// export (glTF, GLB, OBJ, STL, PLY through engine/world/formats/, task T7). Loaded on first use by the commands and the
// host.
//
//   chooseAndImport(app, ws)            file dialog, then importFiles
//   importFiles(app, ws, files, at?)    adds each model under one group as one undo step ([{ name, bytes }])
//   readModel(app, file, files?)        a file as a new World model (host.js ▸ openModelFile)
//   exportScene(app, ws, format)        writes the scene; several files (glTF, OBJ) become one ZIP archive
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

/** Tells what an importer or exporter could not keep. */
function tell(app, name, report) {
  const list = [...(report?.warnings || []), ...(report?.dropped || []), ...(report?.baked || [])];
  if (list.length) app.toast(`${name}: ${list.slice(0, 3).join(" ")}${list.length > 3 ? ` ${t("{n} more notes.", { n: list.length - 3 })}` : ""}`, "warning", 8000);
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
export async function exportScene(app, ws, format, { strict = false } = {}) {
  const name = ws.doc.name || t("Scene");
  const busy = activity.begin({ label: t("Exporting {name}…", { name }) });
  try {
    await busy.painted();
    const { model: flat, meshes, warnings } = await evaluateAll(ws.project.model, stackRunner(() => ws.project.model));
    // glTF and OBJ know images, not nodes
    const { model, baked } = ["glb", "gltf", "obj"].includes(format) ? await bakeForExport(flat, { scene: ws.scene, meshOf: (n) => (meshes.has(n.id) ? fromMeshData(meshes.get(n.id)) : kernelMesh(n, flat)), imagesFor: (m, mat) => imagesFor(m, mat, 2048), ...bakeWorkers, whole: ws.view.bake, onProgress: (p) => busy.update({ label: t("Baking materials…"), progress: p }) }) : { model: flat, baked: [] };
    for (const b of baked) warnings.push(b.layout === "object" ? t("The nodes of “{name}” were baked into images of {n} pixels.", { name: b.name, n: b.size }) : t("The nodes of “{name}” were baked into a repeating image of {n} pixels.", { name: b.name, n: b.size }));
    for (const b of baked) if (b.moves) warnings.push(t("“{name}” moves here; the file shows it as it is at the start of the timeline.", { name: b.name }));
    busy.update({ label: t("Exporting {name}…", { name }) });
    const { files, report } = await exportModel(model, { format, name, scene: ws.scene, evaluate: (node, data) => meshes.get(node.id) || data });
    const ext = files.length > 1 ? "zip" : FORMATS[format].ext[0];
    const bytes = files.length > 1 ? zipSync(Object.fromEntries(files.map((f) => [f.name, [f.bytes, { level: 6 }]]))) : files[0].bytes;
    busy.end(); // the dialog waits for the person
    const res = await platform.saveFile({ suggestedName: downloadName(name, ext), bytes, mime: files.length > 1 ? "application/zip" : files[0].mime, filters: [{ name: files.length > 1 ? t("ZIP archive") : FORMATS[format].label, extensions: [ext] }] });
    if (!res) return null;
    app.toast(t("Exported as {name}", { name: res.name }), "success", 2500);
    tell(app, res.name, { ...report, warnings: [...warnings, ...(report.warnings || [])] });
    return res.name;
  } catch (err) {
    if (strict) throw err;
    app.toast(t("The scene could not be exported: {message}", { message: err.message }), "danger", 7000);
    return null;
  } finally {
    busy.end();
  }
}
