// Proto Studio host: mounts the workspace (proto/workspace.js) of the active Proto design into the studio's area, or
// the start screen when the active document is not a design. Mounted by ui/shell.js on studio and document changes
// (lazy: nothing of the Proto Studio is start-up code except its registration in studios/proto.js).
//
// Public API: syncProto(app, area), newProto(app, { starter, title }), newProtoFromTemplate(app, id, { title }),
// newDesignDialog(app) (File ▸ New: starters and templates), isProto(doc)
// App state it owns: app.protoUI (the workspace of the active design, or null). Emits "protostatus".
// Invariants: one workspace per document, created on first activation and destroyed when the document closes; a
// document that is not a design never mounts a workspace. Edits are undo steps of the document (doc.tx), so Undo,
// the History panel, autosave and session restore work as for every other document.
import { mounted } from "../studios/mounted.js";
import { h } from "../core/util.js";
import { t, N_ } from "../i18n/index.js";
import { Doc } from "../core/doc.js";
import { OfficeProject } from "../core/office.js";
import { emptyDocument, KIND } from "../engine/proto/schema.js";
import { apply } from "../engine/proto/ops.js";
import { storeModel } from "../engine/proto/format.js";
import { mountProto, clearProtoPanels, FRAME_PRESETS } from "./workspace.js";
import { registerProtoCommands } from "../commands/proto.js";
import { TEMPLATES } from "./templates/index.js";
import { openDialog } from "../ui/dialogs.js";

/** Proto designs use the generic project container of core/office.js with kind "proto" (docs/file-format.md). */
export const isProto = (doc) => doc?.office?.kind === KIND;

const mounts = new WeakMap(); // doc → { el, inst }
const live = new Set();
let area = null;
let commands = false;

/**
 * A new Proto model: `blank` (an empty page) or `desktop` / `phone` (one frame of that size). Pure.
 * @param {{ starter?: string, title?: string }} [o]
 */
export function starterModel({ starter = "blank", title = "" } = {}) {
  let model = emptyDocument({ title: title || t("Untitled design"), pageName: t("Page {n}", { n: 1 }) });
  const p = FRAME_PRESETS[starter];
  if (p) {
    const page = Object.keys(model.pages)[0];
    model = apply(model, { op: "node.create", type: "frame", page, fields: { name: t(p.name), x: 0, y: 0, w: { mode: "fixed", value: p.w }, h: { mode: "fixed", value: p.h } } }).model;
  }
  return storeModel(model);
}

/** Creates a new design and opens it in the Proto Studio. */
export function newProto(app, { starter = "blank", title = "" } = {}) {
  const name = title || t("Untitled design");
  return openModel(app, starterModel({ starter, title: name }), name);
}

/** Creates a new design from a starter template (proto/templates/; built on demand) and opens it. */
export async function newProtoFromTemplate(app, id, { title = "" } = {}) {
  const tpl = TEMPLATES.find((x) => x.id === id);
  if (!tpl) throw new Error(t("Unknown template “{id}”.", { id }));
  const name = title || t(tpl.label);
  const { buildTemplate } = await import("./templates/index.js");
  return openModel(app, await buildTemplate(id, { title: name }), name);
}

function openModel(app, model, name) {
  const doc = new Doc({ name, studio: "proto", width: 1440, height: 1024, pages: 1 });
  doc.office = new OfficeProject(model, KIND);
  doc.history.clear();
  doc.saved = false;
  app.setStudio("proto");
  app.openDoc(doc);
  return doc;
}

const fromTemplate = (app, id, done) => {
  done?.();
  newProtoFromTemplate(app, id).catch((err) => app.toast(err.message, "danger", 6000));
};

/** The cards of the start screen and of File ▸ New: three starters and the templates. */
function cards(app, done) {
  const card = (icon, label, text, run, id) => {
    const b = h("button.of-proto-start__card", { type: "button", dataset: { starter: id } }, h("sl-icon", { name: icon }), h("b", label), h("span", text));
    b.addEventListener("click", run);
    return b;
  };
  const starters = [
    card("display", t("Desktop design"), t("A 1440 × 1024 frame to start from."), () => (done?.(), newProto(app, { starter: "desktop" })), "desktop"),
    card("phone", t("Phone design"), t("A 390 × 844 frame to start from."), () => (done?.(), newProto(app, { starter: "phone" })), "phone"),
    card("file-earmark", t("Blank design"), t("An empty page."), () => (done?.(), newProto(app, { starter: "blank" })), "blank"),
  ];
  const templates = TEMPLATES.map((x) => card(x.icon, t(x.label), t(x.description), () => fromTemplate(app, x.id, done), x.id));
  return { starters, templates };
}

/** File ▸ New in the Proto Studio: choose a starter or a template. */
export function newDesignDialog(app) {
  let close = null;
  const c = cards(app, () => close?.());
  const body = h("div.of-proto-start.is-dialog", h("h3", t("Start from")), h("div.of-proto-start__grid", ...c.starters), h("h3", t("Templates")), h("div.of-proto-start__grid.is-templates", ...c.templates));
  ({ close } = openDialog({ title: N_("New design"), body, width: 820, buttons: [{ label: "Cancel", onClick: (x) => x() }] }));
}

function startScreen(app) {
  const designs = app.docs.filter(isProto);
  const c = cards(app);
  return h(
    "div.of-proto-start",
    h("h2", t("Proto Studio"), h("span.of-proto-start__badge", t("Labs preview"))),
    h("p", t("Design application interfaces on a canvas that is real HTML and CSS: frames, auto layout and grids, ready for prototypes and code.")),
    h("div.of-proto-start__grid", ...c.starters),
    h("h3", t("Templates")),
    h("p", t("Complete designs with variables in light and dark mode, components with variants, auto layout and prototype flows.")),
    h("div.of-proto-start__grid.is-templates", ...c.templates),
    designs.length
      ? h(
          "div.of-proto-start__open",
          h("h3", t("Open designs")),
          ...designs.map((d) => {
            const b = h("button.of-proto-start__doc", { type: "button" }, h("sl-icon", { name: "window-stack" }), d.name);
            b.addEventListener("click", () => app.activateDoc(d));
            return b;
          }),
        )
      : null,
  );
}

/** Mounts (or refreshes) the studio for the active document. */
export async function syncProto(app, into = area) {
  if (!into) return;
  area = into;
  if (!commands) {
    commands = true;
    registerProtoCommands(app);
  }
  for (const doc of [...live]) {
    if (app.docs.includes(doc)) continue;
    const m = mounts.get(doc);
    live.delete(doc);
    mounts.delete(doc);
    mounted.delete(doc);
    try {
      m?.inst?.destroy();
    } catch {
      /* cleanup must not break the studio */
    }
    if (app.protoUI === m?.inst) app.protoUI = null;
  }
  const doc = app.doc;
  if (app.studio !== "proto") {
    app.protoUI?.deactivate();
    return;
  }
  if (!isProto(doc)) {
    app.protoUI?.deactivate();
    app.protoUI = null;
    clearProtoPanels(app);
    area.replaceChildren(startScreen(app));
    app.emit("protostatus");
    return;
  }
  let m = mounts.get(doc);
  if (!m) {
    const el = h("div.of-proto-host");
    area.replaceChildren(el); // the workspace measures its stage, so it mounts attached
    m = { el, inst: mountProto(el, doc, app) };
    mounts.set(doc, m);
    mounted.set(doc, m.inst);
    live.add(doc);
  }
  if (app.protoUI && app.protoUI !== m.inst) app.protoUI.deactivate();
  if (area.firstChild !== m.el) area.replaceChildren(m.el);
  app.protoUI = m.inst;
  m.inst.activate();
  app.emit("protostatus");
}
