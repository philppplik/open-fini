// An explanation as part of a board: a frame that knows what is said when, and one ink element per thing the pen draws
// (docs/office-board.md ▸ Explain). So it is moved, copied, undone, saved and exported like everything else. Pure.
import { packInk } from "../../../engine/pen/ink.js";
import { addElements, makeElement, newId, unionBounds, pageElements } from "../model.js";

const GAP = 80;

/** Adds a built explanation (build.js) to a page. at: [x, y], or right of what is there. → { model, frame } (its id) */
export function addExplanation(model, built, { page, at = null, name } = {}) {
  const there = unionBounds(pageElements(model, page));
  const [x, y] = at || (there ? [Math.round(there.x + there.w + GAP), Math.round(there.y)] : [0, 0]);
  const frame = newId();
  const groups = new Map();
  const groupId = (g) => (g ? groups.get(g) || (groups.set(g, newId("g")), groups.get(g)) : null);
  const ids = new Map(); // names in the script → { id, box }
  const steps = built.steps.map((s) => ({ say: s.say, start: r3(s.start), end: r3(s.end) }));
  const els = [makeElement("frame", { id: frame, page, x, y, w: built.w, h: built.h, name: name || built.title, explain: { v: 1, lang: built.lang, duration: steps[steps.length - 1].end, steps } })];
  let tips = null; // of the last arrow, for the name that follows it
  built.steps.forEach((s, step) => {
    for (const p of s.parts) {
      const k = packInk(p.strokes);
      const el = { id: newId(), page, frame, x: r2(x + k.x), y: r2(y + k.y), w: r2(k.w), h: r2(k.h), iw: r2(k.w), ih: r2(k.h), stroke: p.ink, strokes: k.ink, step, at: r3(k.start) };
      if (p.text) el.text = p.text;
      else el.alt = p.alt || p.kind;
      const group = groupId(p.group);
      if (group) el.group = group;
      if (p.id) ids.set(p.id, { id: el.id, box: [k.x, k.y, k.w, k.h] });
      const [a, b] = [ids.get(p.from), ids.get(p.to)];
      if (p.kind === "arrow") {
        const line = p.strokes[0].points;
        tips = [line[0], line[line.length - 1]];
      }
      if (a && b && tips) {
        const share = ([px, py], [bx, by, w, h]) => [r3((px - bx) / (w || 1)), r3((py - by) / (h || 1))];
        Object.assign(el, { start: { id: a.id, at: share(tips[0], a.box) }, end: { id: b.id, at: share(tips[1], b.box) }, tips: tips.map(([tx, ty]) => [r2(tx - k.x), r2(ty - k.y)]) });
      }
      els.push(makeElement("ink", el));
    }
  });
  return { model: addElements(model, els), frame };
}

const r2 = (v) => Math.round(v * 100) / 100;
const r3 = (v) => Math.round(v * 1000) / 1000;
