// One operation of a World document as an undo step that also replays when the document changed in between (live
// collaboration). Pure; the studio (world/controller.js) and the assistant's tools commit through it.
import { apply as applyOp } from "./ops.js";

const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** One operation as an undo step : { op, inverse, before, after, result, redo(cur), undo(cur) }. Returns null for a no-op; throws the OpError of a failing op. */
export function opStep(model, op, { apply = applyOp, random } = {}) {
  const res = apply(model, op, random ? { random } : {});
  if (res.model === model) return null;
  if (op?.op === "node.update" && same(model.nodes[op.id], res.model.nodes[op.id])) return null;
  const before = model;
  const after = res.model;
  let again = op;
  const replay = (cur, o) => {
    try {
      return apply(cur, o);
    } catch {
      return null;
    }
  };
  return {
    op,
    inverse: res.inverse,
    before,
    after,
    result: res,
    redo(cur) {
      if (cur === before) return after;
      const r = replay(cur, again);
      return r ? r.model : cur;
    },
    undo(cur) {
      if (cur === after) return before;
      const r = replay(cur, res.inverse);
      if (!r) return cur;
      again = r.inverse;
      return r.model;
    },
  };
}
