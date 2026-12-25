// What a spoken command does in the app, and what the app looks like to the command parser (voice-commands.js).
// Everything goes through the registry and the app's own functions (app.run, setStudio, dock, core/ops.js), never
// through made-up clicks on the screen. Loaded with the voice bar.
//
//   buildContext(app, lang, names) → ctx of interpret()        names: await labelNames(lang)
//   perform(app, step) → { ok, say, tone?, revert? }           revert() takes exactly this back ("undo that")
//   riskInput(app, step, access) → input of voice-risk.js      accessOf() → Map(command id → access class)
//   topDialog() → { title, message, buttons: [{ label, source, main, run }], close } | null
import { t, N_, loadCatalog, locale } from "../i18n/index.js";
import { hasStudio, listStudios, STUDIOS } from "../studios/index.js";
import { LABS_OF } from "../ui/labs-card.js";
import { paletteEntries } from "../ui/command-palette.js";
import { PANELS } from "../ui/panels/index.js";
import { walk, solid, worldMatrix } from "../core/nodes.js";
import { applyPageDelta, captureTransform, nudge, pageBounds, transformKeys } from "../core/transform.js";
import { scaleAbout } from "../core/math.js";
import { align, arrange, deleteSelection, duplicateSelection, rotateSelection } from "../core/ops.js";
import { applyCharFormat } from "../studios/tools/text.js";

const MAX_OBJECTS = 400;

/** Labels in the interface language, in English and in the language spoken. */
export async function labelNames(lang) {
  const active = locale() === "en" ? {} : await loadCatalog(locale());
  const spoken = lang === "en" ? {} : await loadCatalog(lang);
  const source = new Map(Object.entries(active).map(([en, own]) => [own, en]));
  return (label) => {
    const en = source.get(label) || label;
    return [...new Set([label, en, spoken[en]].filter((x) => typeof x === "string"))];
  };
}

const canvas = (app) => !!app.doc && !!app.page && ["vector", "pixel", "layout"].includes(app.studio);
const deckView = (app) => (app.studio === "office" && app.officeUI?.deck?.slides && app.officeUI.goTo ? app.officeUI : null);

function objects(app) {
  const out = [];
  walk(app.page.root, (n) => {
    if (n === app.page.root || out.length >= MAX_OBJECTS) return;
    const b = pageBounds(n) || { x: 0, y: 0, w: 0, h: 0 };
    const size = n.type === "text" ? (app.doc.stories[n.storyId]?.defaults?.char?.fontSize || 48) * Math.abs(worldMatrix(n)[3] || 1) : undefined;
    out.push({ id: n.id, name: n.name || "", type: n.type, size, ...b, hidden: n.visible === false });
  });
  return out;
}

/** Studios in Labs are not registered while they are switched off; asked for by name, the person learns how to get them. */
const LABS = { world: "World", proto: "Proto" };
const labsOff = () => Object.keys(LABS).filter((id) => !hasStudio(id));

const panelIds = (app) => {
  const p = app.customize?.panelIds?.(app.dockKey?.()) || {};
  return [...new Set([...(p.top || []), ...(p.bottom || []), ...(p.closed || [])])].filter((id) => PANELS[id]);
};

export function buildContext(app, lang, names) {
  const cv = canvas(app);
  const deck = deckView(app);
  const dlg = topDialog();
  return {
    lang,
    studio: app.studio,
    studios: [...listStudios().map((s) => ({ id: s.id, names: names(t(s.label)).flatMap((n) => [n, `${n} Studio`]) })), ...labsOff().map((id) => ({ id, names: [LABS[id], `${LABS[id]} Studio`], off: true }))],
    panels: panelIds(app).map((id) => ({ id, names: names(t(PANELS[id].title)) })),
    docs: app.docs.map((d) => ({ id: d.id, name: d.name })),
    menus: menus().map((id) => ({ id, names: names(t(id)) })),
    commands: paletteEntries(app).filter((c) => !c.id.startsWith("voice.")).map((c) => ({ id: c.id, names: names(c.label), own: !!c.studios, toggle: !!app.commands.get(c.id).checked })),
    dialog: dlg && { buttons: dlg.buttons.map((b) => b.label) },
    objects: cv ? objects(app) : null,
    selection: cv ? app.selection.map((n) => n.id) : [],
    pages: cv ? { n: app.doc.pages.indexOf(app.page) + 1, count: app.doc.pages.length } : deck ? { n: deck.deck.slides.findIndex((s) => s.id === deck.cur) + 1, count: deck.deck.slides.length } : null,
  };
}

const menus = () => [...(globalThis.document?.querySelectorAll(".of-menubar sl-dropdown:not(.hidden)") || [])].map((d) => d.dataset.menu);

// ------------------------------------------------------------------ dialogs

/** Buttons that only close, go on or cancel. Every other button of a dialog needs a confirmation that names the thing. */
const HARMLESS = new Set(["Cancel", "Close", "Done", "Back", "Next", "Skip", "Later", "Not now", "No", "Keep"]);

export function topDialog() {
  const dlg = [...(globalThis.document?.querySelectorAll("sl-dialog[open]") || [])].at(-1);
  if (!dlg) return null;
  const { buttons = [], close = () => dlg.hide() } = dlg.ofActions || {};
  return {
    title: dlg.label || "",
    message: dlg.querySelector(".of-dialog__text")?.textContent || "",
    buttons: buttons.map((b) => ({ label: t(b.label), harmless: HARMLESS.has(b.label), run: b.run })),
    close,
  };
}

// ------------------------------------------------------------------ risk

/** Access classes from the capability registry (ADR 0039), by command id. */
export async function accessOf() {
  const [{ CAPABILITY_COMMANDS }, { CATALOG }] = await Promise.all([import("../capabilities/commands.gen.js"), import("../capabilities/catalog.gen.js")]);
  const access = new Map(CATALOG.map((c) => [c.id, c.access]));
  return new Map(CAPABILITY_COMMANDS.map(([command, capability]) => [command, access.get(capability)]));
}

function selectedElsewhere(app) {
  try {
    if (app.studio === "world") return app.worldUI.selection.map((id) => app.worldUI.model().nodes[id]?.name).filter(Boolean);
    if (app.studio === "scene") return app.sceneUI.selection().map((id) => app.sceneUI.seqModel().clips[id]?.name).filter(Boolean);
  } catch {
    /* the studio is still opening */
  }
  return []; // without a name the question is answered with a click
}

export function riskInput(app, step, access) {
  const at = (ids) => ids.map((id) => app.doc?.find(id)?.name).filter(Boolean);
  if (step.do === "studio") return { step: { ...step, off: !hasStudio(step.id) }, names: [`${LABS[step.id] || step.id} Studio`] };
  if (step.do !== "command") return { step, names: step.ids ? at(step.ids) : [] };
  const c = app.commands.get(step.id);
  const names = !canvas(app) ? selectedElsewhere(app) : /^collab\./.test(step.id) ? [] : /page$/i.test(step.id) ? [app.page.name] : app.selection.map((n) => n.name);
  return { step, command: c && { id: step.id, label: c.label, access: access.get(step.id) }, names: /^collab\./.test(step.id) && app.doc ? [app.doc.name] : names };
}

// ------------------------------------------------------------------ doing

const DONE = {
  bigger: N_("“{name}” is bigger now."), smaller: N_("“{name}” is smaller now."), move: N_("Moved “{name}”."), front: N_("“{name}” is in front."), back: N_("“{name}” is behind everything."),
  center: N_("“{name}” is in the middle."), rotate: N_("Turned “{name}”."), paint: N_("Changed the color of “{name}”."), select: N_("“{name}” is selected."), duplicate: N_("Copied “{name}”."),
  delete: N_("Deleted “{name}”."), hide: N_("“{name}” is hidden."), show: N_("“{name}” is visible."),
};

function onObject(app, step) {
  const { doc } = app;
  const nodes = step.ids.map((id) => doc.find(id)).filter(Boolean);
  if (!nodes.length) return { ok: false, say: t("This object is not there any more.") };
  const name = nodes.length === 1 ? nodes[0].name || nodes[0].type : t("{n, plural, one {# object} other {# objects}}", { n: nodes.length });
  if (step.op !== "select" && nodes.every((n) => n.locked)) return { ok: false, say: t("“{name}” is locked. Unlock it first.", { name }) };
  const before = app.selection.slice();
  const at = doc.history.index;
  if (step.op !== "show") app.select(nodes);
  const factor = step.op === "bigger" ? (step.much ? 1.6 : 1.25) : step.much ? 1 / 1.6 : 0.8;
  const transform = (label, change) => doc.tx(label, () => {
    for (const n of nodes) {
      if (n.locked) continue;
      const snap = doc.snapshot(n, transformKeys(n));
      change(n);
      doc.touch(n);
      doc.recordSet(n, snap, label);
    }
  });
  switch (step.op) {
    case "bigger":
    case "smaller":
      transform("Scale", (n) => {
        const b = pageBounds(n);
        // a frame of text keeps its width: the letters grow
        if (n.type === "text" && n.w != null) return;
        if (b) applyPageDelta(n, scaleAbout(factor, factor, b.x + b.w / 2, b.y + b.h / 2), captureTransform(n));
      });
      for (const n of nodes) {
        if (n.type !== "text" || n.w == null) continue;
        const size = doc.stories[n.storyId]?.defaults?.char?.fontSize || 48;
        app.select([n]);
        applyCharFormat(app, { fontSize: Math.max(1, Math.round(size * factor * 10) / 10) }, "Text Size");
      }
      app.select(nodes);
      break;
    case "move": {
      const d = step.n ?? Math.round(Math.min(app.page.w, app.page.h) * (step.much ? 0.15 : 0.05));
      const [x, y] = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] }[step.dir] || [0, 0];
      transform("Move", (n) => nudge(n, x * d, y * d));
      break;
    }
    case "front":
    case "back":
      arrange(app, step.op);
      break;
    case "center":
      doc.tx("Align", () => (align(app, "centerH", { toPage: true }), align(app, "centerV", { toPage: true })));
      break;
    case "rotate":
      rotateSelection(app, (step.n || 90) * (step.dir === "left" ? -1 : 1));
      break;
    case "paint": {
      const texts = nodes.filter((n) => n.type === "text");
      const fills = nodes.filter((n) => "fill" in n && !["image", "pixel", "group"].includes(n.type));
      if (!fills.length && !texts.length) return { ok: false, say: t("“{name}” is a picture and has no color to change. The assistant can edit it: say “ask the assistant to …”.", { name }) };
      doc.tx("Fill", () => fills.forEach((n) => doc.set(n, { fill: solid(step.color) })));
      if (texts.length) {
        app.select(texts);
        applyCharFormat(app, { color: step.color }, "Text Color");
        app.select(nodes);
      }
      break;
    }
    case "duplicate":
      duplicateSelection(app, { offset: 20 });
      break;
    case "delete":
      deleteSelection(app);
      break;
    case "hide":
    case "show":
      doc.tx(step.op === "hide" ? "Hide" : "Show", () => nodes.forEach((n) => doc.set(n, { visible: step.op === "show" })));
      break;
    default:
  }
  const say = t(DONE[step.op], { name });
  return step.op === "select" ? { ok: true, say, revert: () => app.select(before) } : { ok: true, say, revert: () => undoTo(app, doc, at) };
}

/** Takes back everything since `at`, which one spoken command may have written in several entries. */
function undoTo(app, doc, at) {
  if (app.doc !== doc) app.activateDoc(doc);
  let left = 5;
  while (doc.history.index > at && left-- > 0) doc.undo();
}

const NO_UNDO = N_("This cannot be taken back by voice.");

async function onCommand(app, step) {
  const c = app.commands.get(step.id);
  const name = String(c?.label || step.id).replace(/…$/, "");
  if (!app.isEnabled(step.id)) return { ok: false, say: t("“{name}” is not possible right now.", { name }) };
  if (step.state !== undefined && c.checked) {
    if (!!c.checked(app) === step.state) return { ok: true, say: step.state ? t("“{name}” is on already.", { name }) : t("“{name}” is off already.", { name }), revert: async () => {} };
    await app.run(step.id);
    return { ok: true, say: step.state ? t("“{name}” is on.", { name }) : t("“{name}” is off.", { name }), revert: () => void app.run(step.id) };
  }
  let changed = false;
  const off = app.on("docchange", () => (changed = true));
  const { doc } = app;
  try {
    const r = app.run(step.id);
    // a dialog keeps its command open: do not wait for the answer
    const v = await Promise.race([Promise.resolve(r).catch(() => false), new Promise((done) => setTimeout(done, 400))]);
    if (v === false) return { ok: false, say: t("“{name}” did not work.", { name }) };
  } finally {
    off();
  }
  const back = changed && app.doc === doc ? () => void app.run("edit.undo") : () => t(NO_UNDO);
  return { ok: true, say: t("Done: {name}", { name }), revert: back };
}

function onPage(app, to) {
  const deck = deckView(app);
  const list = deck ? deck.deck.slides : app.doc?.pages || [];
  const at = deck ? list.findIndex((s) => s.id === deck.cur) : list.indexOf(app.page);
  const i = { next: at + 1, prev: at - 1, first: 0, last: list.length - 1 }[to] ?? to - 1;
  if (!list[i]) return { ok: false, say: to === "next" ? t("This is the last page.") : to === "prev" ? t("This is the first page.") : t("There is no page with this number.") };
  const go = (k) => (deck ? deck.goTo(list[k].id) : app.setActivePage(list[k]));
  go(i);
  if (!deck) app.run("view.fit");
  return { ok: true, say: t("Page {n} of {total}", { n: i + 1, total: list.length }), revert: () => go(at) };
}

export async function perform(app, step) {
  // a question of the app comes first
  const dlg = topDialog();
  if (dlg && !["dialog", "cancel", "help"].includes(step.do)) return { ok: false, tone: "ask", say: t("A dialog is open: “{title}”. Say one of its buttons, or “cancel”.", { title: dlg.title }) };
  switch (step.do) {
    case "studio": {
      const was = { studio: app.studio };
      if (!hasStudio(step.id)) {
        app.setPref(LABS_OF[step.id], true); // confirmed by name before (voice-risk.js)
        for (let i = 0; i < 40 && !hasStudio(step.id); i++) await new Promise((r) => setTimeout(r, 50));
        if (!hasStudio(step.id)) return { ok: false, say: t("“{name}” did not work.", { name: `${LABS[step.id]} Studio` }) };
      }
      const { label } = STUDIOS[step.id];
      if (was.studio === step.id) return { ok: true, say: t("{studio} Studio is open already.", { studio: t(label) }), revert: async () => {} };
      await app.setStudio(step.id, { user: true });
      return { ok: true, say: t("{studio} Studio is open.", { studio: t(label) }), revert: () => app.setStudio(was.studio, { user: true }) };
    }
    case "doc":
    case "tab": {
      const was = app.doc;
      const n = app.docs.length;
      const doc = step.do === "doc" ? app.docs.find((d) => d.id === step.id) : app.docs[(app.docs.indexOf(was) + (step.to === "next" ? 1 : -1) + n) % n];
      if (!doc || (doc === was && step.do === "tab")) return { ok: false, say: t("There is no other tab.") };
      app.activateDoc(doc);
      return { ok: true, say: t("“{name}” is in front.", { name: doc.name }), revert: () => was && app.docs.includes(was) && app.activateDoc(was) };
    }
    case "panel": {
      const { dock } = app;
      const was = dock.isOpen(step.id);
      const title = t(PANELS[step.id].title);
      const set = (open) => (open ? dock.reveal(step.id) : dock.hidePanel(step.id));
      set(step.open);
      return { ok: true, say: step.open ? t("The panel “{name}” is open.", { name: title }) : t("The panel “{name}” is closed.", { name: title }), revert: () => set(was) };
    }
    case "menu":
      app.emit("openmenu", step.id);
      return { ok: true, say: t("The menu “{name}” is open.", { name: t(step.id) }), revert: () => app.emit("openmenu", null) };
    case "page":
      return onPage(app, step.to);
    case "command":
      return onCommand(app, step);
    case "object":
      return onObject(app, step);
    case "undo":
    case "redo": {
      if (!app.isEnabled(`edit.${step.do}`)) return { ok: false, say: step.do === "undo" ? t("Nothing to undo.") : t("Nothing to redo.") };
      await app.run(`edit.${step.do}`);
      return { ok: true, say: step.do === "undo" ? t("Undone.") : t("Done again.") };
    }
    case "dialog": {
      const b = dlg?.buttons.find((x) => x.label === step.button);
      if (!b) return { ok: false, say: t("This button is not there any more.") };
      b.run();
      return { ok: true, say: t("Done: {name}", { name: t(b.label) }), revert: () => t(NO_UNDO) };
    }
    case "cancel":
      if (dlg) dlg.close();
      else app.emit("openmenu", null);
      return { ok: true, say: t("Okay.") };
    case "help":
      return { ok: true, say: t("Say for example “open World Studio”, “make the headline bigger”, “undo that”, “next page” or “save”. Anything else goes to the assistant.") };
    default:
      return { ok: false, say: t("I cannot do this yet.") };
  }
}
