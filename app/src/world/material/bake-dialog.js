// “Bake…” of the node editor: a material as images (docs/world-studio.md ▸ Baking). The preview shows the pattern side by
// side, so that a border is seen before the large images are made.
//
//   openBake(ws, materialId)
import { h } from "../../core/util.js";
import { N_, t } from "../../i18n/index.js";
import { platform } from "../../platform/index.js";
import { openDialog } from "../../ui/dialogs.js";
import { zipSync } from "../../../vendor/fflate/fflate.js";
import { bakePlan, surface, uvOverlap } from "../../engine/world/material/bake.js";
import { bakeImages, bakeOps } from "../../engine/world/material/bake-run.js";
import { assign, users } from "../../engine/world/material/edit.js";
import { fromMeshData } from "../../engine/world/mesh/ofwm.js";
import { evaluateAll } from "../evaluate.js";
import { kernelMesh } from "../geometry.js";
import { bakeWorkers, imagesFor, stackRunner } from "./images.js";
import { nodeName } from "./labels.js";

const SIZES = [512, 1024, 2048, 4096];
const LIST = ["baseColor", "roughness", "metalness", "normal", "emissive", "height"];
const FILE = { baseColor: "base-color", roughness: "roughness", metalness: "metalness", normal: "normal", emissive: "emission", height: "height" };
const PREVIEW = 96;

export async function openBake(ws, id) {
  const { app } = ws;
  const model = ws.model();
  const material = model.materials[id];
  if (!material) return;
  const plan = bakePlan(material);
  const names = { baseColor: t("Base color"), roughness: t("Roughness"), metalness: t("Metallic"), normal: t("Normal"), emissive: t("Emission"), height: t("Height") };
  const objects = users(model, id).filter((k) => model.nodes[k].type === "mesh");
  const object = objects.find((k) => ws.selection.includes(k)) || objects[0] || null;

  // the UV map of the object, with its modifiers
  let mesh = null;
  let usable = false;
  if (object) {
    const node = model.nodes[object];
    const only = { ...model, nodes: { ...model.nodes, [object]: node } };
    let m = kernelMesh(node, model);
    if (node.mods?.some((x) => x.on !== false)) {
      const r = await evaluateAll(only, stackRunner(() => model)).catch(() => null);
      if (r?.meshes.has(object)) m = fromMeshData(r.meshes.get(object));
    }
    mesh = m && surface(m, node.mats.indexOf(id));
    usable = !!mesh && uvOverlap(mesh) <= 0.01;
  }

  const o = { layout: "tile", size: 1024, seam: 0.12, maps: new Set(["baseColor", "roughness", "metalness", "normal"].filter((m) => plan.linked.has(m) || m === "baseColor")), view: "baseColor" };
  for (const m of ["emissive"]) if (plan.linked.has(m)) o.maps.add(m);

  const canvas = h("canvas.of-world-bake__preview", { width: PREVIEW * 3, height: PREVIEW * 3, role: "img", "aria-label": t("Preview, three by three tiles") });
  const images = await imagesFor(model, material, 4096);
  const small = await imagesFor(model, material, 256);
  let drawing = 0;
  async function preview() {
    const run = ++drawing;
    const tile = o.layout === "tile";
    const size = tile ? PREVIEW : PREVIEW * 3;
    try {
      const { rows, cover } = await bakeWorkers.rows({ material, images: small, maps: [o.view], size, seam: tile ? o.seam : 0, mesh: tile ? null : mesh });
      if (run !== drawing) return;
      const data = rows[o.view];
      if (cover) cover.forEach((c, i) => c || (data[i * 4 + 3] = 0));
      const bmp = await createImageBitmap(new ImageData(data, size, size));
      const ctx = canvas.getContext("2d");
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (tile) for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) ctx.drawImage(bmp, x * PREVIEW, y * PREVIEW);
      else ctx.drawImage(bmp, 0, 0);
    } catch {
      /* the last preview stays */
    }
  }

  const radio = (name, value, label, hint, on, run, disabled = false) => {
    const input = h("input", { type: "radio", name, value, checked: on, disabled });
    input.addEventListener("change", () => input.checked && run(value));
    return h("label.of-world-bake__radio", { class: disabled ? "is-disabled" : "" }, input, h("span", label, h("small", hint)));
  };
  const seam = h("input", { type: "range", min: "0", max: "0.4", step: "0.02", value: String(o.seam), "aria-label": t("Soften the border") });
  seam.addEventListener("input", () => ((o.seam = Number(seam.value)), preview()));
  const seamRow = h("label.of-world-bake__row", h("span", t("Soften the border")), seam);
  const size = h("select", { "aria-label": t("Size") }, ...SIZES.map((s) => h("option", { value: String(s), selected: s === o.size }, `${s} × ${s}`)));
  size.addEventListener("change", () => (o.size = Number(size.value)));
  const show = h("select", { "aria-label": t("Preview of") }, ...LIST.map((m) => h("option", { value: m }, names[m])));
  show.addEventListener("change", () => ((o.view = show.value), preview()));
  const maps = h("fieldset.of-world-bake__maps", h("legend", t("Images")), ...LIST.map((m) => {
    const input = h("input", { type: "checkbox", checked: o.maps.has(m) });
    input.addEventListener("change", () => {
      input.checked ? o.maps.add(m) : o.maps.delete(m);
      if (input.checked) (show.value = o.view = m), preview();
    });
    return h("label", input, names[m]);
  }));
  const camera = plan.notes.filter((n) => n.code === "view").map((n) => nodeName(material.graph.nodes[n.node]));
  const bar = h("sl-progress-bar", { value: 0, hidden: true, label: t("Baking") });
  const status = h("p.of-world-bake__status", { role: "status" }, "");
  const body = h("div.of-world-bake",
    h("div", canvas, h("label.of-world-bake__row", h("span", t("Preview of")), show)),
    h("div",
      h("fieldset", { role: "radiogroup", "aria-label": t("Layout") },
        radio("of-bake-layout", "tile", t("Repeating tile"), t("A square image for any object"), true, (v) => ((o.layout = v), (seamRow.hidden = false), preview())),
        radio("of-bake-layout", "object", t("For this object"), !object ? t("No object uses the material") : usable ? t("Exactly as “{name}” looks now", { name: model.nodes[object].name }) : t("“{name}” needs a UV map without overlaps", { name: model.nodes[object].name }), false, (v) => ((o.layout = v), (seamRow.hidden = true), preview()), !usable)),
      seamRow,
      h("label.of-world-bake__row", h("span", t("Size")), size),
      maps,
      camera.length ? h("p.of-world-form__note", t("{names} depends on the camera and is baked as seen straight on.", { names: camera.join(", ") })) : null,
      plan.notes.some((n) => n.code === "time") ? h("p.of-world-form__note", t("The material moves. The images show it as it is now, at {s} s; move the playhead for another moment.", { s: Math.round((ws.animation?.time || 0) * 100) / 100 })) : null,
      bar, status));

  let stop = null;
  async function run(work) {
    if (stop) return;
    if (!o.maps.size) return void (status.textContent = t("Choose at least one image."));
    stop = new AbortController();
    bar.hidden = false;
    for (const b of dlg.querySelectorAll("sl-button[data-run]")) b.disabled = true;
    const started = performance.now();
    try {
      await work({ size: o.size, seam: o.layout === "tile" ? o.seam : 0, mesh: o.layout === "object" ? mesh : null, images, ...bakeWorkers, whole: ws.view.bake, signal: stop.signal, onProgress: (p) => ((bar.value = Math.round(p * 100)), (status.textContent = t("Baking… {n} %", { n: Math.round(p * 100) }))) });
      status.textContent = t("Done in {n} s.", { n: Math.max(0.1, Math.round((performance.now() - started) / 100) / 10) });
    } catch (err) {
      if (err?.name !== "AbortError") status.textContent = t("Baking failed: {message}", { message: err.message });
    } finally {
      stop = null;
      bar.hidden = true;
      for (const b of dlg.querySelectorAll("sl-button[data-run]")) b.disabled = false;
    }
  }
  /** Roughness and metal share one image in a material, as glTF wants it. */
  const packed = () => [...new Set([...o.maps].filter((m) => m !== "height").map((m) => (m === "roughness" || m === "metalness" ? "orm" : m)))];
  const asMaterial = () =>
    run(async (options) => {
      if (!packed().length) throw new Error(t("Choose at least one image."));
      const name = t("{name} (baked)", { name: material.name });
      const now = ws.model();
      const r = await bakeOps(now, id, { ...options, maps: packed(), name, labels: { ...names, orm: t("Roughness and metallic") } });
      const ids = o.layout === "object" ? [object] : users(now, id);
      const ops = ids.flatMap((k) => now.nodes[k].mats.flatMap((m, slot) => (m === id ? [slot] : []))).length ? ids.map((k) => ({ op: "node.update", id: k, set: { mats: now.nodes[k].mats.map((m) => (m === id ? r.id : m)) } })) : assign(now, ws.selection, r.id);
      if (ws.model() !== now && !ws.model().materials[id]) throw new Error(t("The material was removed meanwhile."));
      if (ws.apply({ op: "batch", ops: [...r.ops, ...ops] }, t("Bake material"))) {
        close();
        if (ws.nodes) ws.openNodes(r.id);
        app.toast(t("“{name}” now uses images. The material with the nodes is still in the list.", { name }), "success", 5000);
      }
    });
  const save = () =>
    run(async (options) => {
      const png = await bakeImages(material, { ...options, maps: [...o.maps] });
      const base = (material.name || "material").replace(/[\\/:*?"<>|]+/g, "-");
      const files = Object.entries(png).map(([m, bytes]) => [`${base}-${FILE[m]}.png`, bytes]);
      const one = files.length === 1;
      await platform.saveFile({ suggestedName: one ? files[0][0] : `${base}.zip`, bytes: one ? files[0][1] : zipSync(Object.fromEntries(files.map(([n, b]) => [n, [b, { level: 0 }]]))), mime: one ? "image/png" : "application/zip", filters: [{ name: one ? "PNG" : t("ZIP archive"), extensions: [one ? "png" : "zip"] }] });
    });

  const { dlg, close } = openDialog({
    key: "world-bake",
    title: t("Bake “{name}”", { name: material.name }),
    width: 640,
    body,
    buttons: [
      { label: "Cancel", onClick: (hide) => (stop ? stop.abort() : hide()) },
      { label: N_("Save images…"), onClick: save },
      { label: N_("Bake to a material"), variant: "primary", onClick: asMaterial },
    ],
    onClose: () => stop?.abort(),
  });
  [...dlg.querySelectorAll("[slot=footer] sl-button")].slice(1).forEach((b) => (b.dataset.run = "1"));
  preview();
}
