// A change of a Sound document as an undo step that also replays when the song changed in between (live editing). The
// studio (sound/workspace.js) and the assistant's tools commit through it. No DOM.
//
//   runStep(doc, op | ops, name, { coalesce }?) → ids      nothing happens when the song stays the same; throws an OpError
//   keepLoop(doc, loop)                                    the loop of the song (loop.js): saved, but no undo step
import { apply, applyAll } from "./ops.js";

/** Applies an operation to a model that may have changed since; null when it no longer fits. */
const replay = (model, op) => {
  try {
    return apply(model, op);
  } catch {
    return null;
  }
};

export function runStep(doc, op, name, { coalesce = null } = {}) {
  const prj = doc.office;
  const before = prj.model;
  const res = Array.isArray(op) ? applyAll(before, op) : apply(before, op);
  if (res.model === before) return res.ids;
  let again = Array.isArray(op) ? { op: "batch", ops: op } : op;
  const go = (origin, from, to, step, done) => () => {
    const cur = prj.model;
    // edited together: only the records of this step go back, on top of what others did since (sound/collab.js)
    const r = cur === from ? { model: to } : prj.rebase ? { model: prj.rebase(cur, from, to) } : replay(cur, step());
    if (!r) return;
    done?.(r);
    prj.set(r.model, { origin, label: name });
  };
  doc.tx(
    name,
    () =>
      doc._do({
        redo: go("redo", before, res.model, () => again),
        undo: go("undo", res.model, before, () => res.inverse, (r) => r.inverse && (again = r.inverse)),
        meta: true,
        bytes: 256 + JSON.stringify(res.inverse, (k, v) => (ArrayBuffer.isView(v) ? v.byteLength : v)).length,
      }),
    coalesce ? { coalesce: `sound:${coalesce}` } : {},
  );
  return res.ids;
}

export function keepLoop(doc, loop) {
  doc.office.set({ ...doc.office.model, loop }, { origin: "loop" });
  doc.markChanged();
}
