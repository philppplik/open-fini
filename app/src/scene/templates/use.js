// Scene Studio templates in a project (docs/scene-studio.md ▸ Templates). Pure; tested in tests/scene/templates.test.js.
//   insertTemplate(model, seqId, comp, { start, track, values, use }) → { model, id (clip), comp (id) }
//   sceneFromTemplate(comp, { values }) → a new scene model that shows the template
//   toTemplateFile(model, compId) → JSON text      readTemplateFile(text) → composition (checked, media dropped)
import * as M from "../model.js";
import { setControls } from "../controls.js";

/** What a new template needs to know about the look of the film (scene/look.js). */
export const lookOf = (model) => ({ style: model.look?.style, brand: model.look?.brand || null });

/** Adds a template composition to the project and places it on a sequence (default: at `start`, on a free track). */
export function insertTemplate(model, seqId, comp, { start = null, track = null, values = null, use = null } = {}) {
  const cid = M.newId("k");
  const names = new Set(Object.values(model.comps).map((k) => k.name));
  let name = comp.name;
  for (let i = 2; names.has(name); i++) name = `${comp.name} ${i}`;
  const next = { ...model, comps: { ...model.comps, [cid]: { ...comp, id: cid, name, markers: comp.markers || [] } } };
  const r = M.placeComp(M.sequence(next, seqId), cid, { start, track });
  // `use`: how much of a long template (a countdown of an hour) the clip shows at first
  const placed = use && use < r.model.clips[r.id].dur ? M.trimClip(r.model, r.id, "end", r.model.clips[r.id].start + use) : r.model;
  let out = M.commitSequence(next, seqId, placed);
  if (values && Object.keys(values).length) out = setControls(out, seqId, r.id, values);
  return { model: out, id: r.id, comp: cid };
}

export function sceneFromTemplate(comp, { values = null } = {}) {
  const base = M.normalizeScene({ width: comp.width, height: comp.height, fps: 30, background: "#000000" });
  return M.normalizeScene(insertTemplate(base, "main", comp, { start: 0, values }).model);
}

const KIND = "openfini-scene-template";
export function toTemplateFile(model, compId) {
  const k = model.comps[compId];
  if (!k) throw new Error(`There is no composition “${compId}”.`);
  if (Object.values(k.clips).some((c) => c.media !== undefined)) throw new Error("A template holds text, shapes and settings, not media files. Take the video, sound and picture clips out first.");
  if (Object.values(k.clips).some((c) => c.type === "comp")) throw new Error("A template cannot hold other compositions. Take them out first.");
  const { id: _id, ...rest } = k;
  return JSON.stringify({ kind: KIND, version: M.SCENE_VERSION, template: rest });
}
export function readTemplateFile(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("This is not a Scene template file (JSON expected).");
  }
  if (raw?.kind !== KIND || !raw.template?.clips) throw new Error("This is not a Scene template file.");
  if (raw.version > M.SCENE_VERSION) throw new Error("This template was made with a newer version of OpenFini.");
  const m = M.normalizeScene({ comps: { t: { ...raw.template, id: "t" } } });
  const { id: _id, ...comp } = m.comps.t;
  if (!Object.keys(comp.clips).length) throw new Error("This template is empty.");
  return comp;
}
