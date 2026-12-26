// Keeps element numbers of a page usable while its source changes: whoever remembers an element (the selection, the
// document shown in the preview) takes a mark of the source it belongs to and asks later which element that is now.
//
//   trail.mark(path)          -> mark        the source of `path` as it is now
//   trail.now(mark, id)       -> id | null   the element `id` of that source, in the current source
//   trail.then(mark, id)      -> id | null   the other way: an element of the current source, in the marked one
//   trail.drop(mark)
// The exact edits come from the editor (CodeEditors#takeChanges); an edit it did not see is worked out from the texts.
import { mapElement } from "../../engine/web/index.js";

export class ElementTrail {
  constructor({ web, model, editors }) {
    this.model = model;
    this.marks = new Set();
    this.off = web.on("text", ({ path }) => {
      const step = editors.takeChanges(path);
      for (const m of this.marks) {
        if (m.path !== path) continue;
        // null = no edit yet, false = unknown
        if (m.changes === false || !step || step.length !== m.length) m.changes = false;
        else m.changes = m.changes ? m.changes.composeDesc(step) : step;
        m.length = web.text(path)?.length ?? 0;
      }
    });
  }
  mark(path) {
    const parsed = this.model.html(path);
    if (!parsed) return null;
    const m = { path, parsed, changes: null, length: parsed.source.length };
    this.marks.add(m);
    return m;
  }
  drop(m) {
    this.marks.delete(m);
  }
  now(m, id) {
    if (!m || id == null) return null;
    return mapElement(m.parsed, this.model.html(m.path), id, m.changes || null);
  }
  then(m, id) {
    if (!m || id == null) return null;
    return mapElement(this.model.html(m.path), m.parsed, id, m.changes ? m.changes.invertedDesc : null);
  }
  destroy() {
    this.off?.();
    this.marks.clear();
  }
}
