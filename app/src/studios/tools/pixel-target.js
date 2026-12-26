// Which picture a Pixel tool works on (loaded with the tools). The selected pixel layer or its mask; without one, the
// topmost visible, unlocked picture under the pointer, which is then selected so that everybody sees what changes; with
// an adjustment selected, the picture below it. When nothing fits, a message says what to do. Painting tools may start
// a new layer, which belongs to the undo step of the stroke and disappears again when the stroke changed nothing.
import { t as tr, N_ } from "../../i18n/index.js";
import { invert, apply } from "../../core/math.js";
import { ctx2d } from "../../core/doc.js";
import { worldMatrix } from "../../core/nodes.js";
import { paintTarget, commitPixelEdit, newPixelLayer } from "../../core/pixel.js";
import { addNodes } from "../../core/ops.js";
import { pick } from "../../engine/hit.js";

const contents = new WeakMap(); // canvas → { rev, any }

/** Has the layer no visible pixel at all? */
function isEmpty(doc, node) {
  const canvas = doc.getPixels(node);
  const known = contents.get(canvas);
  if (known && known.rev === node._rev) return !known.any;
  const { data } = ctx2d(canvas).getImageData(0, 0, canvas.width, canvas.height);
  let any = false;
  for (let i = 3; i < data.length && !any; i += 4) any = data[i] > 0;
  contents.set(canvas, { rev: node._rev, any });
  return !any;
}

/** Visible layers in paint order, everything below `until`. Locked ones only with `locked`. */
function pictures(root, until, locked) {
  const list = [];
  const walk = (parent) => {
    for (const n of parent.children || []) {
      if (n === until) return true;
      if (!n.visible || (n.locked && !locked)) continue;
      if (n.type === "pixel") list.push(n);
      if (walk(n)) return true;
    }
    return false;
  };
  walk(root);
  return list;
}

/** The topmost picture at a page point (without one: anywhere), preferring a layer that has a pixel there. */
function pictureAt(app, e, locked = false) {
  const { doc, page } = app;
  const adjust = app.activeNode?.type === "adjust" ? app.activeNode : null;
  const list = pictures(page.root, adjust, locked).reverse();
  if (!e) return list.find((n) => !isEmpty(doc, n)) || null;
  // a stroke may start next to the page
  const x = Math.max(0.5, Math.min(page.w - 0.5, e.x));
  const y = Math.max(0.5, Math.min(page.h - 0.5, e.y));
  let around = null;
  for (const n of list) {
    const [u, v] = apply(invert(worldMatrix(n)) || [1, 0, 0, 1, 0, 0], x, y);
    if (u < 0 || v < 0 || u >= n.w || v >= n.h) continue;
    if (ctx2d(doc.getPixels(n)).getImageData(Math.floor(u), Math.floor(v), 1, 1).data[3]) return n;
    if (!around && !isEmpty(doc, n)) around = n;
  }
  return around;
}

/**
 * The layer a tool works on, selected; null after a message.
 * @param {{x:number, y:number}|null} e the pointer in page units, null for a tool that takes the whole layer
 * @param {{create?: "new"|"over", read?: boolean}} [o] create: a new layer when there is no picture ("over": also when
 *   something else covers it). read: the tool only looks at the pixels, so the layer may be locked
 */
export function toolTarget(app, e, { create, read = false } = {}) {
  const warn = (text, vars) => (app.toast(tr(text, vars), "warning"), null);
  const node = app.activeNode;
  if (node?.mask && app.state.maskTarget) return usable(paintTarget(app, { create: false }));
  function usable(t) {
    if (t.locked && !read) return warn(N_("The layer “{name}” is locked. Unlock it in the Layers panel first."), { name: t.owner.name });
    if (!t.owner.visible) return warn(N_("The layer “{name}” is hidden. Show it in the Layers panel first."), { name: t.owner.name });
    return t;
  }
  // an empty layer is a place to paint, but nothing to retouch
  if (node?.type === "pixel" && (create || !isEmpty(app.doc, node))) return usable(paintTarget(app, { create: false }));
  const covered = create === "over" && ((top) => top && top.type !== "pixel")(pick(app.page.root, e.x, e.y, 0, { deep: true }));
  const found = covered ? null : pictureAt(app, e, read);
  if (found) {
    app.select([found]);
    return paintTarget(app, { create: false });
  }
  if (create) {
    const layer = newPixelLayer(app);
    const { history } = app.doc;
    const home = { parent: layer._parent, index: layer._parent.children.indexOf(layer) };
    return { ...paintTarget(app, { create: false }), home, step: history.entries[history.index - 1] };
  }
  const locked = pictureAt(app, e, true);
  if (locked) return warn(N_("The layer “{name}” is locked. Unlock it in the Layers panel first."), { name: locked.name });
  return warn(N_("There is no picture layer here. Select a pixel layer, or turn the object into one with Layer ▸ Rasterize."));
}

/** Is the new layer of this target still the newest undo step? */
const fresh = (app, t) => !!t?.step && app.doc.history.entries[app.doc.history.index - 1] === t.step;

/** Takes back the new layer of a stroke that changed nothing. */
export function dropTarget(app, t) {
  if (!fresh(app, t)) return;
  const { history } = app.doc;
  app.doc.undo();
  history.dropRedo();
  t.step = null;
}

/** Puts the new layer back after an undo that is followed by a changed version of the same edit. */
export function renewTarget(app, t) {
  const { doc } = app;
  if (!t.home || doc.find(t.node.id) === t.node) return;
  doc.pixels.set(t.node.id, t.canvas);
  addNodes(app, t.node, { ...t.home, label: "New Pixel Layer" });
  t.step = doc.history.entries[doc.history.index - 1];
}

/** Records the edit; the new layer it was made on is part of the same undo step. */
export function commitTarget(app, t, edit, label) {
  if (!edit) return dropTarget(app, t);
  const joined = fresh(app, t);
  commitPixelEdit(app, t, edit, label);
  if (joined) app.doc.history.joinLast();
  t.step = null;
}
