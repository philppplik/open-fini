// The ways into "Show me": the question of a person or of the assistant → a guide, or an honest "not found".
//   showMe(app, { question, steps? }) → what the assistant is told      (tool show_me)
//   openShowMe(app, question?)                                           Help ▸ Show Me How…, the command search
//   findControls(app, question) → { sure, list: [{ id, label }] }
//
// Order: a prepared guide; the steps the model wrote, without those whose control does not exist; one control that has all
// the words of the question. Anything less is not shown: the nearest controls are named, and the person decides.
import { h } from "../../core/util.js";
import { t, tm, N_ } from "../../i18n/index.js";
import { openDialog } from "../dialogs.js";
import { paletteEntries } from "../command-palette.js";
import { searchTools, stem } from "../../vibe/tool-search.js";
import { PANELS } from "../panels/index.js";
import { exists } from "./controls.js";
import { GUIDES, guideFor } from "./guides.js";
import { startGuide, stepsGuide } from "./show.js";

// words of a question that say nothing about the thing itself
const FILLER = new Set("how do i to can we you where is are the a an my me show please find what with of on in it this that wie wo ich man ist sind der die das den dem ein eine einen kann mach mache geht mir zeig zeige bitte finde was mit auf im es hier und and for für from aus zum zur".split(" "));
const words = (s) => String(s || "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w && !FILLER.has(w)).map((w) => stem(w.normalize("NFD").replace(/\p{M}/gu, "").replace(/ß/g, "ss")));

export function findControls(app, question) {
  const asked = [...new Set(words(question))];
  if (!asked.length) return { sure: false, list: [] };
  const entries = [
    ...paletteEntries(app, { onlyEnabled: false }).filter((c) => !/^help\.(showMe|palette)$/.test(c.id)).map((c) => ({ id: `cmd:${c.id}`, label: c.label })),
    ...[...app.toolClasses].filter(([, C]) => C.label).map(([id, C]) => ({ id: `tool:${id}`, label: tm(C.label) })),
    ...Object.entries(PANELS).filter(([, p]) => p.title).map(([id, p]) => ({ id: `panel:${id}`, label: tm(p.title) })),
  ];
  const full = entries.filter((x) => {
    const own = new Set(words(x.label));
    return asked.every((w) => own.has(w));
  }).sort((a, b) => a.label.length - b.label.length);
  if (full.length) return { sure: true, list: full.slice(0, 5) };
  const near = searchTools(entries.map((x) => ({ name: x.id.replace(/^\w+:/, "").replace(/[.-]/g, "_"), description: x.label, inputSchema: {}, x })), question, { limit: 5 });
  return { sure: false, list: near.map((r) => r.tool.x) };
}

/** The guide for a question, or null and the nearest controls. */
export function answerFor(app, { question, steps } = {}) {
  const ready = guideFor(question);
  if (ready) return { guide: ready };
  const given = (Array.isArray(steps) ? steps : []).filter((s) => s && typeof s.control === "string");
  const real = given.filter((s) => exists(app, s.control)).map((s) => ({ control: s.control, say: String(s.say || "").slice(0, 200) }));
  const dropped = given.filter((s) => !exists(app, s.control)).map((s) => s.control);
  const title = String(question || "").trim().slice(0, 80);
  if (real.length) return { guide: stepsGuide(app, title, real, { ask: title }), dropped };
  const found = findControls(app, question);
  if (found.sure) return { guide: stepsGuide(app, title, [{ control: found.list[0].id, say: t("“{name}” is here.", { name: found.list[0].label }) }], { ask: title }), dropped };
  return { guide: null, dropped, near: found.list };
}

export function showMe(app, input) {
  const { guide, dropped = [], near = [] } = answerFor(app, input);
  if (!guide) {
    return { ok: false, found: false, near: near.map((x) => ({ control: x.id, label: x.label })), ...(dropped.length && { doNotExist: dropped }), note: "Nothing is shown. Tell the person that there is no guide for this and that Ctrl+K searches all commands. Do not guess. If controls of `near` really do it, call show_me again with them as `steps`." };
  }
  startGuide(app, guide);
  return { ok: true, showing: tm(guide.title), steps: guide.steps.length, ...(dropped.length && { leftOut: dropped, note: "These controls do not exist, so their steps were left out: say so." }), hint: "The pointer leads the person now; they click by themselves. Answer with one short sentence and do nothing else." };
}

export function openShowMe(app, question = "") {
  if (question && guideFor(question)) return startGuide(app, guideFor(question));
  const input = h("sl-input", { value: question, placeholder: t("How do I cut somebody out?"), "aria-label": t("What do you want to do?"), autofocus: true });
  const out = h("div.of-guidelist", { "aria-live": "polite" });
  let dialog = null;
  const start = (g) => {
    dialog.close();
    setTimeout(() => startGuide(app, g), 0); // the dialog is gone, and the focus is back
  };
  const row = (label, run) => h("button.of-guidelist__item", { type: "button", onclick: run }, label);
  const list = () => out.replaceChildren(...GUIDES.map((g) => row(tm(g.title), () => start(g))));
  const find = (asked) => {
    const q = (typeof asked === "string" ? asked : String(input.value || "")).trim(); // sl-input has no value before it is defined
    if (!q) return list();
    const a = answerFor(app, { question: q });
    if (a.guide) return start(a.guide);
    out.replaceChildren(
      h("p.of-hint", t("There is no guide for this yet.")),
      ...(a.near.length ? [h("p.of-hint", t("This may be close. Choose one to see where it is:")), ...a.near.map((x) => row(x.label, () => start(stepsGuide(app, x.label, [{ control: x.id, say: t("“{name}” is here.", { name: x.label }) }], { task: false }))))] : []),
      row(t("Search all commands"), () => (dialog.close(), setTimeout(() => app.run("help.palette"), 0))),
    );
  };
  input.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter" && !e.isComposing) (e.preventDefault(), find());
  });
  list();
  dialog = openDialog({ title: N_("Show me how"), width: 420, body: h("div.of-form", input, out), buttons: [{ label: N_("Close"), onClick: (c) => c() }, { label: N_("Show Me"), variant: "primary", onClick: () => find() }] });
  if (question) find(question);
  return dialog;
}
