// World Studio host: mounts the workspace (world/workspace.js) of the active World document into the studio's area, or
// the start screen when the active document is not a scene. Mounted by ui/shell.js on studio and document changes
// (lazy: nothing of the World Studio is start-up code except its registration in studios/world.js).
//
// Public API: syncWorld(app, area), newWorld(app, { starter, title }), newIsle(app) (the showcase template, built on
// demand), openModelFile(app, file) (a GLB, glTF, OBJ, STL
// or PLY file as a new scene), isWorld(doc)
// App state it owns: app.worldUI (the workspace of the active scene, or null). Emits "worldstatus".
// Invariants: one workspace per document, created on first activation and destroyed when the document closes; a
// document that is not a World scene never mounts a workspace. Edits are undo steps of the document (doc.tx), so
// Undo, the History panel, autosave and session restore work as for every other document.
import { mounted } from "../studios/mounted.js";
import { h } from "../core/util.js";
import { t } from "../i18n/index.js";
import { Doc } from "../core/doc.js";
import { OfficeProject } from "../core/office.js";
import { starterModel } from "./template.js";
import { WORLD_TEMPLATES } from "./templates/index.js";
import { mountWorld, clearWorldPanels } from "./workspace.js";
import { registerWorldCommands } from "../commands/world.js";
import { fillWorldMenus } from "./menus.js";
import { WORLD_MENUS } from "../studios/world.js";
import { activity } from "../core/activity.js";
import { runJob } from "../core/workers/index.js";
import { platform } from "../platform/index.js";
import { IMPORT_EXTENSIONS } from "../engine/world/formats/index.js";

export const KIND = "world";
/** World scenes use the generic project container of core/office.js with kind "world" (docs/file-format.md). */
export const isWorld = (doc) => doc?.office?.kind === KIND;

const mounts = new WeakMap(); // doc → { el, inst }
const live = new Set();
let area = null;
let commands = false;

/** Creates a new scene ("studio": ground, camera, three lights, HDRI and a box; "empty") and opens it. */
export function newWorld(app, { starter = "studio", title = "" } = {}) {
  const name = title || t("Untitled scene");
  return openModel(app, starterModel({ starter, title: name, created: new Date().toISOString() }), name);
}

/** Opens a new copy of the Aurora Isle template through its camera, with light and materials. */
export async function newIsle(app, { wanted = () => true } = {}) {
  const name = t("Aurora Isle");
  // one to five seconds of work: in a worker, so the app stays usable
  const model = await activity.run({ label: t("Building the island…") }, () => runJob("world.isle", { title: name, created: new Date().toISOString() }));
  if (!wanted()) return null; // the person changed their mind while it was built
  return openModel(app, model, name, { shading: "rendered", cameraView: true });
}

function openModel(app, model, name, view) {
  const doc = new Doc({ name, studio: "world", width: 1920, height: 1080, pages: 1 });
  doc.office = new OfficeProject(model, KIND);
  if (view) doc.office.view.world = view;
  doc.history.clear();
  doc.saved = false;
  app.setStudio("world");
  app.openDoc(doc);
  return doc;
}

/** Opens a 3D model file as a new scene. */
export async function openModelFile(app, file, files) {
  const { model, name } = await (await import("./files.js")).readModel(app, file, files);
  const doc = openModel(app, model, name);
  // a file rarely has lights: show it with the studio light of the material preview
  if (!Object.values(model.nodes).some((n) => n.type === "light")) doc.office.view.world = { shading: "material" };
  return doc;
}

async function chooseModel(app) {
  const files = await platform.openFiles({ accept: [{ description: t("3D models"), extensions: [...IMPORT_EXTENSIONS] }], multiple: false });
  for (const f of files || []) await activity.run({ label: t("Opening “{name}”…", { name: f.name }) }, async (a) => (await a.painted(), openModelFile(app, f))).catch((err) => app.toast(err.message, "danger", 7000));
}

async function openIsle(app, button) {
  if (button.disabled) return;
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  try {
    await newIsle(app);
  } catch (err) {
    app.toast(err.message, "danger", 7000);
  } finally {
    button.disabled = false;
    button.removeAttribute("aria-busy");
  }
}

function startScreen(app) {
  const card = (icon, label, text, run, id) => h("button.of-world-start__card", { type: "button", dataset: { starter: id }, onclick: run }, h("sl-icon", { name: icon }), h("b", label), h("span", text));
  const scenes = app.docs.filter(isWorld);
  return h(
    "div.of-world-start",
    h("h2", t("World Studio"), h("span.of-world-start__badge", t("Labs preview"))),
    h("p", t("Build, light and render 3D scenes. Everything runs on your device.")),
    h(
      "div.of-world-start__grid",
      card("box", t("Studio scene"), t("Ground, camera, three lights and a box to start from."), () => newWorld(app, { starter: "studio" }), "studio"),
      ...WORLD_TEMPLATES.map((x) => card(x.icon, t(x.label), t(x.description), (e) => openIsle(app, e.currentTarget), x.id)),
      card("file-earmark", t("Empty scene"), t("A camera and a light."), () => newWorld(app, { starter: "empty" }), "empty"),
      card("folder2-open", t("Open a 3D model"), t("GLB, glTF, OBJ, STL or PLY."), () => chooseModel(app), "model"),
    ),
    scenes.length
      ? h(
          "div.of-world-start__open",
          h("h3", t("Open scenes")),
          ...scenes.map((d) => h("button.of-world-start__doc", { type: "button", onclick: () => app.activateDoc(d) }, h("sl-icon", { name: "box" }), d.name)),
        )
      : null,
  );
}

/** Mounts (or refreshes) the studio for the active document. */
export async function syncWorld(app, into = area) {
  if (!into) return;
  area = into;
  if (!commands) {
    commands = true;
    registerWorldCommands(app);
    fillWorldMenus(WORLD_MENUS);
  }
  for (const doc of [...live]) {
    if (app.docs.includes(doc)) continue;
    const m = mounts.get(doc);
    live.delete(doc);
    mounts.delete(doc);
    mounted.delete(doc);
    if (app.worldUI === m?.inst) app.worldUI = null;
    try {
      m?.inst?.destroy();
    } catch {
      /* cleanup must not break the studio */
    }
  }
  const doc = app.doc;
  if (app.studio !== "world") {
    app.worldUI?.deactivate();
    app.worldUI = null; // the commands and the status bar belong to a visible scene; the mount stays
    return;
  }
  if (!isWorld(doc)) {
    app.worldUI?.deactivate();
    app.worldUI = null;
    clearWorldPanels(app);
    area.replaceChildren(startScreen(app));
    app.emit("worldstatus");
    return;
  }
  let m = mounts.get(doc);
  if (!m) {
    const el = h("div.of-world-host");
    area.replaceChildren(el); // the viewport measures its stage, so it mounts attached
    m = { el, inst: mountWorld(el, doc, app) };
    mounts.set(doc, m);
    mounted.set(doc, m.inst);
    live.add(doc);
  }
  if (app.worldUI && app.worldUI !== m.inst) app.worldUI.deactivate();
  if (area.firstChild !== m.el) area.replaceChildren(m.el);
  if (app.worldUI !== m.inst) {
    app.worldUI = m.inst;
    m.inst.activate();
  }
  app.emit("commands");
  app.emit("worldstatus");
}
