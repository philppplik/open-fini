// Which top-level menus the menubar shows. Pure (no DOM) so it can be unit-tested.
//
// Public API: MINIMAL_MENUS, isMinimalMenubar(state), menuVisible(entry, state), pixelItems(items, state)
// Invariant: the start page (no document open, not the Vibe studio) shows only the menus in MINIMAL_MENUS; as soon as a
// document opens the normal per-studio menus come back. Studio filters (`entry.studios`) still apply, so the "View" of
// the current studio is the one that shows. Office Suite menus may carry `officeKinds`: they show only while an app of
// one of those kinds is mounted (state.officeKind, null on the Office launcher); World menus may carry `mode` (state.worldMode).

/** English source labels of the menus that stay on the start page (the menubar keeps its own order). */
export const MINIMAL_MENUS = Object.freeze(["File", "View", "Studio", "Help"]);

/** True when the start page is showing: no active document and the studio is not Vibe (which has no documents). */
export function isMinimalMenubar({ doc, studio }) {
  return !doc && studio !== "vibe";
}

/**
 * @param {{label:string, studios?:string[], officeKinds?:string[]}} entry a MENUS entry
 * @param {{doc:any, studio:string, officeKind?:string|null}} state
 */
export function menuVisible(entry, state) {
  if (entry.studios && !entry.studios.includes(state.studio)) return false;
  if (entry.officeKinds && !entry.officeKinds.includes(state.officeKind)) return false;
  if (entry.mode && entry.mode !== (state.worldMode || "object")) return false;
  if (isMinimalMenubar(state) && !MINIMAL_MENUS.includes(entry.label)) return false;
  return true;
}

// Commands of Layout and Vector that Pixel leaves out of its menus, by what makes them useful: they come back while such
// an object is selected or the document has pages. The command palette always has them.
const SHAPES = ["path", "rect", "ellipse", "polygon", "star"];
const PIXEL_GUESTS = [
  [/^doc\.(add|delete)(Page|Master)$|^layout\..*([mM]aster|facingPages)|^layout\.(toc|dataMerge)$|^text\.insert/, (s) => s.paged],
  [/^layout\.(link|unlink|addFlow|autoflow)/, (s) => s.types.includes("text")],
  [/^layout\.insert(Table|Chart)$/, (s) => s.types.some((t) => t === "table" || t === "chart")],
  [/^shape\.(convert|expandStroke|builder|offset|simplify|smooth|reverse|pixelGrid)$|^bool\./, (s) => s.types.some((t) => t === "text" || SHAPES.includes(t))],
  [/^text\.outlines$/, (s) => s.types.includes("text")],
];

/**
 * Menu items without the commands that do not belong in Pixel. Submenus that end up empty go too.
 * @param {any[]} items
 * @param {{paged:boolean, types:string[]}} state several pages or masters; types of the selected objects
 */
export function pixelItems(items, state) {
  const keep = (id) => PIXEL_GUESTS.every(([re, on]) => !re.test(id) || on(state));
  return items.flatMap((it) => {
    if (typeof it === "string") return keep(it) ? [it] : [];
    if (!it?.items) return [it];
    const sub = pixelItems(it.items, state);
    return sub.some((x) => x !== "-") ? [{ ...it, items: sub }] : [];
  });
}

/** The state for pixelItems from the app. */
export const pixelState = (app) => ({ paged: (app.doc?.pages.length || 0) > 1 || !!app.doc?.masters?.length, types: (app.selection || []).map((n) => n.type) });
