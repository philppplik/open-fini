// File ▸ Export in the World Studio: which model format, how large the images in it are, and its name. A picture or a film
// of the scene is a render and has a dialog of its own (render-dialog.js). The work: files.js ▸ sceneFile.
import { t, N_ } from "../i18n/index.js";
import { FORMATS } from "../engine/world/formats/index.js";
import { askExport } from "../ui/export-ask.js";
import { sceneFile } from "./files.js";
import { renderDialog } from "./render-dialog.js";

const ZIP = "application/zip";
const LIST = [
  { id: "glb", label: N_("GLB: one file with everything"), ext: "glb", mime: "model/gltf-binary", hint: N_("For Blender, game engines and the web. Materials, images and animation are kept.") },
  { id: "gltf", label: N_("glTF with its files (ZIP)"), ext: "zip", mime: ZIP, hint: N_("The same as GLB, as readable text with the images beside it.") },
  { id: "obj", label: N_("OBJ with its materials (ZIP)"), ext: "zip", mime: ZIP, hint: N_("For older 3D programs. Shapes and simple materials, no animation.") },
  { id: "stl", label: N_("STL: for 3D printing"), ext: "stl", mime: "model/stl", hint: N_("Shapes only, without colors and materials.") },
  { id: "ply", label: N_("PLY: shapes with point colors"), ext: "ply", mime: "application/octet-stream", hint: N_("Shapes only, for scans and measuring programs.") },
];
const last = { format: "glb", images: 2048 }; // for this session

export function worldExportDialog(app, ws, format = last.format) {
  const gpu = app.isEnabled("world.render.still");
  const to = (what) => (close) => (close(), renderDialog(app, ws, { what }));
  return askExport(app, {
    title: N_("Export the 3D scene"),
    name: ws.doc.name || t("Scene"),
    formats: LIST.map((f) => ({ ...f, filter: f.ext === "zip" ? N_("ZIP archive") : FORMATS[f.id].label })),
    format,
    fields: [{ key: "images", label: N_("Images up to"), value: last.images, options: [512, 1024, 2048, 4096].map((n) => ({ value: n, label: `${n} × ${n}` })), when: (st) => ["glb", "gltf", "obj"].includes(st.format) }],
    more: gpu ? [{ label: N_("Picture…"), onClick: to("still") }, { label: N_("Film…"), onClick: to("video") }] : [],
    async make({ format: f, images, name }, { signal, progress }) {
      Object.assign(last, { format: f, images });
      return sceneFile(ws, f, { name, images, zip: f === "gltf" || f === "obj", signal, progress });
    },
  });
}
