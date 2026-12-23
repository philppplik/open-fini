// world_new: a new scene as an open document, with a camera and one of the assistant's looks.
import { CapabilityError } from "../../errors.js";
import { Doc } from "../../../core/doc.js";
import { OfficeProject } from "../../../core/office.js";
import { emptyDocument } from "../../../engine/world/schema.js";
import { storeModel } from "../../../engine/world/format.js";
import { apply } from "../../../engine/world/ops.js";
import { planCamera, planLight } from "./look.js";

/** An empty scene with light and a camera, ready to be opened or saved. */
export async function newModel({ title, look = "studio", size }) {
  let model = emptyDocument({ title, starter: false, created: new Date().toISOString() });
  if (size) model = apply(model, { op: "render.update", id: Object.keys(model.renders)[0], set: { size } }).model;
  const doc = { name: title, office: new OfficeProject(model, "world") };
  for (const [plan, input] of [[planLight, { look }], [planCamera, { view: "hero", active: true }]]) doc.office.set((await plan({ doc, app: null }, input)).plan.model);
  return storeModel(doc.office.model);
}

export async function create(ctx, a) {
  const { app } = ctx;
  if (app.prefs && !app.prefs.labsWorld) throw new CapabilityError("not_allowed", "World Studio is a Labs preview and is switched off.", { hint: "Ask the person to turn on Settings ▸ Labs ▸ World Studio. Only they can do that." });
  const doc = new Doc({ name: a.title, studio: "world", width: 1920, height: 1080, pages: 1 });
  doc.office = new OfficeProject(await newModel(a), "world");
  doc.history.clear();
  doc.saved = false;
  app.setStudio("world");
  app.openDoc(doc);
  return { summary: `Opened the new scene “${a.title}”.`, title: a.title, next: "Build with world_create, look with world_screenshot. Set world_light and world_camera again when the subject is there: they fit themselves to it." };
}
