// Opening and leaving an adjustment in Pixel. Opening one puts its layer on the picture so that its controls have
// something to show; leaving it without a change takes the layer away again, together with its undo step.
import { addEffectLayer } from "../../core/raster.js";
import { getEffect } from "../../engine/pixel/registry.js";

const drafts = new WeakMap(); // app → { doc, node, entry, before }

/** The picture an adjustment belongs to in the list: the layer below it. */
export function pictureBelow(app, node) {
  const kids = node?._parent?.children || app.page?.root.children || [];
  const from = node?._parent ? kids.indexOf(node) - 1 : kids.length - 1;
  for (let i = from; i >= 0; i--) if (kids[i].type !== "adjust") return kids[i];
  return node?._parent && node._parent.type !== "group" && node._parent._parent ? node._parent : null;
}

/** Adds an adjustment and shows its controls. */
export async function startEffect(app, kind, id) {
  leaveDraft(app);
  const before = app.activeNode;
  // on top of the adjustments the picture has already, not between them
  const kids = before?._parent?.children;
  let top = kids ? kids.indexOf(before) : -1;
  while (kids && before.type !== "adjust" && kids[top + 1]?.type === "adjust") top++;
  if (kids && kids[top] !== before) app.select([kids[top]]);
  const node = await addEffectLayer(app, kind, id);
  if (!node) return before && app.select([before]), null;
  const { doc } = app;
  drafts.set(app, { doc, node, entry: doc.history.entries[doc.history.index - 1], before });
  if (app.activeNode !== node) app.select([node]);
  app.dock?.reveal("adjustments");
  return node;
}

/** Opened and not touched yet? A change of the layer makes it stay. */
export function isDraft(app, node) {
  const d = drafts.get(app);
  return d?.node === node && !touched(node);
}
export const keepDraft = (app) => drafts.delete(app);

function touched(node) {
  const eff = getEffect(node.effect.group, node.effect.id);
  if (!eff || node.mask || node.opacity !== 1 || node.blend !== "normal" || !node.visible) return true;
  return JSON.stringify({ ...eff.defaults, ...node.params }) !== JSON.stringify(eff.defaults);
}

/** Does the layer change the picture? A blur does with its first values, a straight curve does not. */
export function inUse(node) {
  if (touched(node)) return true;
  const eff = getEffect(node.effect.group, node.effect.id);
  const data = new Uint8ClampedArray(16 * 16 * 4).map((_, i) => (i % 4 === 3 ? 255 : (i * 37 + (i >> 5) * 91) % 256));
  const img = { width: 16, height: 16, data: data.slice() };
  const out = eff.apply(img, eff.defaults, { scale: 1 })?.data || img.data;
  return out.some((v, i) => v !== data[i]);
}

/** Takes an adjustment that was opened and not touched off the picture again. `back`: also when it shows something. */
export function leaveDraft(app, back = false) {
  const d = drafts.get(app);
  if (!d) return false;
  drafts.delete(app);
  if (!d.doc.find(d.node.id) || (back ? touched(d.node) : inUse(d.node))) return false;
  const { history } = d.doc;
  if (history.entries[history.index - 1] === d.entry) {
    d.doc.undo();
    history.dropRedo();
  } else d.doc.tx("Delete", () => d.doc.remove(d.node));
  return true;
}

/** Back to the list: the picture below is selected again. */
export function closeEffect(app, node) {
  const d = drafts.get(app);
  const next = d?.node === node && d.before && d.before.type !== "adjust" ? d.before : pictureBelow(app, node);
  leaveDraft(app, true);
  app.select(next ? [next] : []);
}

/** Another layer, document or studio: the opened adjustment is left. */
export function watchDraft(app) {
  const check = () => {
    const d = drafts.get(app);
    if (d && (app.doc !== d.doc || app.studio !== "pixel" || app.activeNode !== d.node)) leaveDraft(app);
  };
  for (const ev of ["selection", "doc", "studio"]) app.on(ev, check);
}
