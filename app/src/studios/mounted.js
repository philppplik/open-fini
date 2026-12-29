// The workspace of a document that a studio has mounted, also while another studio is open: whoever shows the document
// elsewhere (ui/vibe/canvas-views.js) uses its renderer or player instead of starting a second one. The hosts keep it.
/** @type {WeakMap<object, object>} doc → workspace */
export const mounted = new WeakMap();
