// Undo over every command: on a small document with one of everything, each command that changes the document must be
// undone completely by the steps it recorded, and repeated by redo. A command that changes something without a step,
// or that needs several undo steps for one click, fails. A new command is covered without any change here.
import { installState, officeFixture, pageCheckUndo, pageDesignFixture } from "./lib.mjs";

// Not edits: how the document is shown, opening and saving, other windows, help, and the undo commands themselves.
const NOT_EDITS = /^(view|help|studio|file|vibe|voice|ext|window|workspace|customize|collab|settings|security|tool|comments|world)\.|^edit\.(undo|redo|preferences)$|^(office|scene|proto|board|sheet|slides|code)\.(home|undo|redo|export.*|import.*|present.*|play.*|zoom.*|find|replace|properties|open.*)$/;

/** Runs every enabled command once with `select` applied first. Collects all problems before failing. */
async function sweep(j, { fixture, args = [], select, selections, only = /./, allow = {} }) {
  const problems = [];
  let edits = 0;
  // a command that was undone well with one selection is not repeated with the others (JOURNEY_FULL=1 repeats it)
  const done = new Set();
  await j.eval((src) => void Object.assign(window.jt, new Function(`return { fixture: ${src[0]}, select: ${src[1]}, check: ${src[2]} }`)()), [String(fixture), String(select), String(pageCheckUndo)]);
  for (const s of selections) {
    await j.eval((a) => window.jt.fixture(...a), args);
    const ids = (await j.eval(() => [...window.openfini.commands.keys()])).filter((id) => !NOT_EDITS.test(id) && only.test(id) && !done.has(id));
    // in slices, so a command that never returns is named instead of running into the time limit of the journey
    for (let i = 0; i < ids.length; i += 25) {
      const results = await j.eval(async (list, sel, fixtureArgs) => {
        const out = [];
        for (const id of list) {
          window.jt.select(sel);
          const r = await Promise.race([window.jt.check(id, true), new Promise((ok) => setTimeout(ok, 8000, { error: "does not finish", left: true }))]);
          if (r.skipped) continue;
          out.push([id, r]);
          if (r.error || r.left) await window.jt.fixture(...fixtureArgs);
        }
        return out;
      }, ids.slice(i, i + 25), s, args);
      for (const [id, r] of results) {
        if (r.steps > 0) edits++;
        if (r.steps > 0 && !r.error && !process.env.JOURNEY_FULL) done.add(id);
        if (process.env.JOURNEY_VERBOSE) console.log(`    ${s} ▸ ${id}: ${JSON.stringify(r)}`);
        const error = r.error || (r.many ? `takes several undo steps: ${r.many}` : r.toasts?.find((t) => t.startsWith("danger")));
        if (error && !(allow[id] && error.includes(allow[id]))) problems.push(`${s || "no selection"} ▸ ${id}: ${error.split("\n")[0]}`);
      }
    }
  }
  if (problems.length) throw new Error(`${problems.length} command(s) cannot be undone cleanly:\n    ${problems.join("\n    ").slice(0, 6000)}`);
  return edits;
}

const selectByName = (names) => {
  const app = window.openfini;
  const want = names.split(",");
  app.state.pixelMask = null;
  app.select(app.page.root.children.filter((n) => want.includes(n.name) || want.includes(n.type)));
  if (want.includes("mask")) app.run("select.all");
};

const design = (studio, selections) => ({
  name: `undo-${studio}`,
  timeout: 120000, // hundreds of commands; the other journeys take seconds
  options: { studio },
  async run(j) {
    await installState(j);
    const edits = await sweep(j, { fixture: pageDesignFixture, args: [studio], select: selectByName, selections });
    j.ok(edits > 30, `only ${edits} commands changed the document: the fixture or the selection is broken`);
  },
});

const office = (kind, selections = [""], extra = {}) => ({
  name: `undo-${kind}`,
  options: { studio: kind === "scene" || kind === "proto" ? kind : "office", prefs: { labsProto: true } },
  async run(j) {
    await installState(j);
    // commands of the other studios act on the page behind the document; the palette does not offer them here
    const only = new RegExp(`^(edit|${{ document: "office" }[kind] || kind})\\.`);
    const edits = await sweep(j, { only, fixture: officeFixture, args: [kind], select: (s) => void s, selections, ...extra });
    j.ok(edits > 3, `only ${edits} commands changed the document: the fixture or the selection is broken`);
  },
});

export const journeys = [
  design("vector", ["", "Rect", "Rect,Ellipse,Star", "Text"]),
  design("pixel", ["pixel", "pixel,mask", "Rect"]),
  design("layout", ["", "Text", "table", "chart"]),
  office("document"),
  office("sheet"),
  office("slides"),
  office("board"),
  office("scene"),
  office("proto"),
];
