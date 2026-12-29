// board.explanation.create: something explained on the whiteboard, written by hand and drawn step by step. The words of a
// script are in office/board/explain/words.js, its rules in docs/office-board.md ▸ Explain.
import { CapabilityError } from "../../errors.js";
import { commitOffice } from "../../../core/office.js";
import { ACTIONS, DRAWINGS, FIGURES, HAND_NAMES, INKS, SAMPLE_NAMES } from "../../../office/board/explain/words.js";

const text = (description, extra = {}) => ({ type: "string", description, ...extra });

const EXAMPLE = {
  title: "Symmetry of a rectangle",
  steps: [
    { say: "This is a rectangle.", draw: "rect", id: "r", size: [8, 4.4] },
    { say: "We fold it in the middle. Both halves match.", pen: "red", do: [{ axis: "vertical", of: "r" }, { fold: "vertical", of: "r" }] },
    { say: "It works the other way too.", pen: "blue", axis: "horizontal", of: "r" },
    { say: "So it has two axes of symmetry.", pen: "black", write: "A rectangle has {axes(r) in words} axes of symmetry.", as: "result", id: "end" },
    { pen: "red", underline: "end" },
  ],
};

async function plan(ctx, a) {
  const { app, doc } = ctx;
  if (app?.prefs && !app.prefs.labsExplain) throw new CapabilityError("not_allowed", "Explaining on the whiteboard is a Labs preview and is switched off.", { hint: "Ask the person to turn on Settings ▸ Labs ▸ Explain on the Whiteboard. Only they can do that. Until then, use board_add_shape, board_add_text and board_add_connector." });
  if (doc.office?.kind !== "board") throw new CapabilityError("unsupported", "The active document is not a whiteboard.", { hint: "Open or create one first (office_new with kind board), then call this again." });
  if (!a.sample && !a.steps?.length) throw new CapabilityError("invalid_input", "Give “steps” (or “sample” for a ready explanation).", { path: "steps", hint: `Example: ${JSON.stringify(EXAMPLE)}` });
  const [{ buildExplanation, ExplainError }, { addExplanation }, { sampleScript }, M] = await Promise.all([
    import("../../../office/board/explain/build.js"), import("../../../office/board/explain/insert.js"), import("../../../office/board/explain/samples.js"), import("../../../office/board/model.js"),
  ]);
  const model = doc.office.model;
  const pages = M.sortedPages(model);
  const shown = doc.office.view?.boardPage;
  const page = a.page ? pages.find((p) => p.id === a.page || p.name === a.page) : pages.find((p) => p.id === shown) || pages[0];
  if (!page) throw new CapabilityError("not_found", `There is no page “${a.page}”.`, { path: "page", candidates: pages.map((p) => ({ ref: p.id, name: p.name })) });
  const old = a.replace ? model.elements[a.replace] : null;
  if (a.replace && !old?.explain) {
    throw new CapabilityError("not_found", `“${a.replace}” is not an explanation on this board.`, { path: "replace", candidates: Object.values(model.elements).filter((e) => e.explain).map((e) => ({ ref: e.id, name: e.name })) });
  }
  const script = a.sample ? sampleScript(a.sample, a.lang) : { title: a.title, lang: a.lang, hand: a.hand, titleHand: a.titleHand, unit: a.unit, steps: a.steps };
  let built;
  try {
    built = buildExplanation(script, { seed: a.seed ?? (Math.random() * 1e6) | 0 });
  } catch (err) {
    if (!(err instanceof ExplainError)) throw err;
    throw new CapabilityError("invalid_input", err.message, { path: err.step ? `steps[${err.step - 1}]` : "steps", hint: "Nothing was drawn. Correct this step and send the whole script again." });
  }
  const base = old ? M.removeElements(model, M.expandSelection(model, [old.id])) : model;
  const added = addExplanation(base, built, { page: old ? old.page : page.id, at: old ? [old.x, old.y] : null });
  return { ...added, built };
}

export default {
  id: "board.explanation.create",
  label: "Explain",
  undoLabel: "Explain",
  summary: `Explains something on the open whiteboard like a teacher: a pen writes by hand and draws, step by step, and the person can pause, go back and replay. You say what is meant, never coordinates; places, sums and geometry are computed, and a wrong sum, axis or right angle is refused. The skill explain-on-board lists every word.`,
  keywords: ["teach", "show how", "handwriting", "write by hand", "lesson", "tutorial", "step by step", "blackboard", "chalkboard", "draw and explain", "whiteboard explanation"],
  input: {
    type: "object",
    properties: {
      title: text("Short heading, written first", { maxLength: 80 }),
      lang: text("Language of the text", { enum: ["en", "de"], default: "en" }),
      steps: {
        type: "array",
        maxItems: 60,
        description: `The script in order. A step is { say: one short spoken sentence, pen: ${Object.keys(INKS).join("|")}, and one action or do: [actions] }. Actions: write: "text" (as: text|result|note) · math: TeX such as "\\\\frac{1}{2}+\\\\frac{1}{4}=\\\\frac{3}{4}" · draw: ${[...FIGURES, ...DRAWINGS].join("|")} (id, size, sides, label) · from + to: arrow between ids (label) · ${ACTIONS.filter((k) => !["write", "math", "draw"].includes(k)).join(", ")}. Optional place: { below|above|leftOf|rightOf|beside|in: id }.`,
        items: { type: "object", description: "One step" },
      },
      unit: text("Unit for measured lengths, such as cm", { maxLength: 12 }),
      hand: text("Handwriting of the text; clear is the easiest to read", { enum: HAND_NAMES, default: "clear" }),
      titleHand: text("Handwriting of the heading", { enum: HAND_NAMES }),
      sample: text("A ready explanation instead of steps", { enum: SAMPLE_NAMES }),
      page: text("Page id or name; default: the page that is shown"),
      replace: text("Id of an explanation on this board that the new one replaces, in the same place"),
      seed: { type: "integer", minimum: 0, description: "Same number, same strokes; default: different every time" },
    },
    additionalProperties: false,
  },
  output: { type: "object", properties: { id: { type: "string" }, steps: { type: "integer" }, seconds: { type: "integer" }, checked: { type: "array", items: { type: "string" } }, notChecked: { type: "integer" }, next: { type: "string" } } },
  access: "write",
  undo: "step",
  surfaces: { tool: "board_explain", cli: "explain" },
  examples: [
    { says: "Explain the symmetry of a rectangle", input: EXAMPLE },
    { says: "Show the ready explanation of the water cycle in German", input: { sample: "water", lang: "de" } },
  ],
  prepare: plan,
  run(ctx, a, { model, frame, built }) {
    commitOffice(ctx.doc, "Explain", model);
    for (const w of built.warnings) ctx.warn(w);
    ctx.after((app) => app.officeUI?.playExplanation?.(frame));
    const steps = built.steps.length;
    return {
      summary: `Explained “${built.title || "without a title"}” in ${steps} steps, ${Math.round(built.duration)} seconds to watch.`,
      id: frame,
      steps,
      seconds: Math.round(built.duration),
      checked: built.checked,
      notChecked: built.open,
      next: built.warnings.length ? "Look at it with office_screenshot. To correct it, call this again with replace set to this id." : "It plays now. Facts beyond sums and geometry were not checked: be sure of them, and do not repeat the explanation in the chat.",
    };
  },
};
