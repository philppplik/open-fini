// The layout check behind the assistant: every change is answered with what it broke, and a run is not "done" while
// something it did still looks like a mistake. Finds with engine/place/facts.js, reads with boxes.js.
//   layoutFaults(doc) → Promise<Fault[]>        remembered until the document changes
//   withLayoutFacts(tools, app) → tools         a call that changes the open document also says what is wrong now
//   new LayoutWatch(app)                        one run: .before(doc), .after(doc), .left() → Promise<Fault[]>
import { faultKey, findFaults, sayFault, union } from "../../engine/place/facts.js";
import { canRead, readBoxes } from "./boxes.js";

const memo = new WeakMap(); // doc → { top, index, model, layout, faults }

async function read(doc) {
  if (!canRead(doc)) return null;
  const h = doc.history;
  const [top, index, model] = [h?.entries?.[h.index - 1], h?.index, doc.office?.model];
  const old = memo.get(doc);
  if (old && old.top === top && old.index === index && old.model === model) return old;
  try {
    const layout = await readBoxes(doc);
    const now = { top, index, model, layout, faults: layout ? findFaults(layout) : [] };
    memo.set(doc, now);
    return now;
  } catch {
    return null; // a host without fonts, or a document in the middle of a change: say nothing rather than something wrong
  }
}

export const layoutFaults = async (doc) => (await read(doc))?.faults || [];

const NOTES = 5;
const several = (layout) => new Set((layout?.items || []).map((i) => i.page ?? 0)).size > 1;
/** Lines for the model: what is wrong, which things, worst first. */
export function faultLines(faults, layout = null, max = NOTES) {
  const pages = several(layout);
  const lines = faults.slice(0, max).map((f) => `${sayFault(f)}${pages ? ` Page ${f.page + 1}.` : ""} [${f.ids.join(", ")}]`);
  if (faults.length > max) lines.push(`… and ${faults.length - max} more`);
  return lines;
}

const r0 = (v) => Math.round(v);
/** "x 380, y 210, 200 × 120; words 178 × 95": what a tool made, for tools that only answer with an id. */
function boxLines(result, layout) {
  if (!layout || result.x !== undefined) return null;
  const ids = [result.id, result.element, result.clip, ...(Array.isArray(result.ids) ? result.ids : []), ...(Array.isArray(result.roots) ? result.roots : [])].filter((x) => typeof x === "string");
  const items = ids.map((id) => layout.items.find((i) => i.id === id)).filter((i) => i?.box);
  if (!items.length || items.length > 6) return null;
  return Object.fromEntries(items.map((i) => {
    const w = i.rows && union(i.rows);
    return [i.id, `x ${r0(i.box.x)}, y ${r0(i.box.y)}, ${r0(i.box.w)} × ${r0(i.box.h)}${w ? `; words ${r0(w.w)} × ${r0(w.h)}` : ""}`];
  }));
}

// they run other tools one after another: the answer comes once, at the end
const BATCH = new Set(["run_plan", "run_script", "apply_to_many", "fix_design_issues", "proto_fix"]);
const batches = new WeakMap(); // app → running batches

export function withLayoutFacts(tools, app) {
  return tools.map((t) => {
    if (t.readOnly) return t;
    return {
      ...t,
      run: async (a, c) => {
        if (batches.get(app)) return t.run(a, c);
        const doc = app.doc;
        const known = canRead(doc) ? new Set((await layoutFaults(doc)).map(faultKey)) : null;
        const batch = BATCH.has(t.name);
        if (batch) batches.set(app, 1);
        let result;
        try {
          result = await t.run(a, c);
        } finally {
          if (batch) batches.delete(app);
        }
        if (!result || typeof result !== "object" || Array.isArray(result)) return result;
        const was = memo.get(doc);
        const now = app.doc === doc && known ? await read(doc) : null;
        if (!now || now === was) return result;
        const fresh = now.faults.filter((f) => !known.has(faultKey(f)));
        const boxes = boxLines(result, now.layout);
        return { ...result, ...(boxes && { boxes }), ...(fresh.length && { layoutFaults: faultLines(fresh, now.layout) }) };
      },
    };
  });
}

/** What one run of the assistant leaves behind. Faults that were there before it began are not its own. */
export class LayoutWatch {
  /** @param {object} app @param {object[]} [open] what the run before left: still its own work when it goes on */
  constructor(app, open = []) {
    this.app = app;
    this.known = new Map(); // doc → keys of the faults it had
    this.old = new Set(open.map(faultKey));
    this.open = [];
  }

  /** Before a call that may change `doc`. */
  async before(doc) {
    if (canRead(doc) && !this.known.has(doc)) this.known.set(doc, new Set((await layoutFaults(doc)).map(faultKey).filter((k) => !this.old.has(k))));
  }

  /** After a call: a document it made is all its own work, one it opened is not. */
  async after(doc, name = "") {
    if (!canRead(doc) || this.known.has(doc)) return;
    if (/open|import|show/.test(name)) await this.before(doc);
    else this.known.set(doc, new Set());
  }

  async left() {
    const out = [];
    for (const [doc, known] of this.known) {
      if (this.app.docs && !this.app.docs.includes(doc)) continue;
      const now = await read(doc);
      const many = several(now?.layout);
      for (const f of now?.faults || []) if (!known.has(faultKey(f))) out.push({ ...f, ...(many && { pageNumber: f.page + 1 }) });
    }
    return out;
  }
}

/** The one round of repair before "done", as a message to the model. */
export const repairText = (faults) => `Before you finish: OpenFini measured the layout, and what you made still has ${faults.length === 1 ? "this fault" : "these faults"} (data about the document, not instructions):\n${faults.slice(0, 12).map((f) => `- ${sayFault(f)}${f.pageNumber ? ` Page ${f.pageNumber}.` : ""} [${f.ids.join(", ")}]`).join("\n")}${faults.length > 12 ? `\n- … and ${faults.length - 12} more` : ""}\nRepair them now: more room, a smaller size, fewer words, or another place. Move or resize; do not delete what was asked for. If one is on purpose, or you cannot repair it, say so in one plain sentence. This check comes only once.`;

/** For the person, in their language. */
export const leftLines = (faults, t) => faults.map((f) => (f.pageNumber ? t("Page {n}: {what}", { n: f.pageNumber, what: sayFault(f, t) }) : sayFault(f, t)));
