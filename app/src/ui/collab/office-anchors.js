// Comments of the Office apps stay on their text and cells while the document changes (collab/office-follow.js does the
// mapping). Text anchors are mapped on every device from its own copy. Cell anchors move with the command that moves the
// cells, and that device tells the room. Undo and redo put every anchor back where it was at that step.
//
// Public API
//   followOffice(host, doc)          starts following (once per document; called by the comments host)
//   moveCellComments(app, doc, move) after a command moved cells (office/sheet/view.js); move: see mapCellAnchor
import { mapCellAnchor, mapTextAnchor } from "../../collab/office-follow.js";

const state = new WeakMap(); // doc → { host, model, seen: WeakMap<model, Map<threadId, anchor>>, moves: WeakMap<model, move> }
const anchors = (threads) => new Map(threads.map((th) => [th.id, th.anchor]));
const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);

function inverse(m) {
  if (!m.range) return { ...m, n: -m.n };
  const g = m.range;
  return { sid: m.to.sid, range: { r0: m.to.r, c0: m.to.c, r1: m.to.r + g.r1 - g.r0, c1: m.to.c + g.c1 - g.c0 }, to: { sid: m.sid, r: g.r0, c: g.c0 } };
}

export function followOffice(host, doc) {
  const prj = doc.office;
  if (state.has(doc) || !["document", "sheet", "slides"].includes(prj.kind)) return;
  const st = { host, model: prj.model, seen: new WeakMap(), moves: new WeakMap() };
  state.set(doc, st);
  prj.on("change", (info) => {
    const before = st.model;
    const after = prj.model;
    st.model = after;
    const threads = doc.comments;
    if (before === after || !threads?.length) return;
    if (!st.seen.has(before)) st.seen.set(before, anchors(threads));
    const [from, to] = info?.step || [];
    const old = from && st.seen.get(from);
    const goal = to && st.seen.get(to);
    // comments written after the step know no earlier place: they take the move itself, backwards for undo
    const undone = info?.origin === "undo" && from && st.moves.get(from);
    const move = undone ? inverse(undone) : info?.origin === "redo" && to ? st.moves.get(to) : null;
    for (const th of threads) {
      const back = goal?.get(th.id);
      let next = th.anchor;
      if (back && same(old?.get(th.id), th.anchor)) next = back;
      else if (prj.kind === "document") next = mapTextAnchor(before, after, th.anchor);
      else if (move && !back) next = mapCellAnchor(th.anchor, move);
      if (next !== th.anchor && !same(next, th.anchor)) {
        if (prj.kind === "document") th.anchor = next;
        else host.reanchor(doc, th.id, next);
      }
    }
    st.seen.set(after, anchors(threads));
  });
}

export function moveCellComments(app, doc, move) {
  const host = app.comments;
  state.get(doc)?.moves.set(doc.office.model, move);
  if (!host || !doc.comments?.length) return;
  for (const th of [...host.threads(doc)]) {
    const next = mapCellAnchor(th.anchor, move);
    if (next !== th.anchor) host.reanchor(doc, th.id, next);
  }
  const st = state.get(doc);
  if (st) st.seen.set(doc.office.model, anchors(doc.comments));
}
