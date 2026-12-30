// What a person is typing and has not finished with Enter or a click elsewhere: a cell, a text box, a name in a list, a
// number in a panel. Saving, exporting, closing and handing a document to an assistant first take it into the document.
//
//   registerEditor(doc, take) → off()   an editor with a text of its own (cell, text box, note). `take()` puts the text
//                                       into the document and leaves the caret where it is if it can; it returns false
//                                       when the text is refused (a validation rule) or not finished (half a formula). Its
//                                       field has the attribute data-open-edit, so the document counts as unsaved from the
//                                       first key.
//   takeOpenEdits(doc, how) → boolean   takes all of them now; false when something is still only in its field. `how`
//                                       reaches the take functions: { saving } the person saves and should hear why
//                                       something stays behind; { leaving } the field goes away: also take what is not finished
//   openEditsTaken(doc, how) → Promise  the same, and waits for the end of an IME composition first
//   watchOpenEdits(app)                 once at start. Fields without a hook commit when they are left, so they are left
//                                       and focused again.
import { log } from "./log.js";

const editors = new WeakMap(); // Doc → Set of take functions
const OWN = "[data-open-edit]";
// what is typed here belongs to no document, or is confirmed with a button
const ELSEWHERE = `${OWN}, sl-dialog, [role="dialog"], [type="search"], .cm-editor, .of-vibe, .of-vchat`;
const COMPOSITION_MS = 3000;
let field = null; // { el, doc }: a field without a hook with typed text
let composing = null;

export function registerEditor(doc, take) {
  if (!editors.has(doc)) editors.set(doc, new Set());
  const set = editors.get(doc);
  set.add(take);
  return () => set.delete(take);
}

function leaveField() {
  const { el } = field;
  field = null;
  if (!el.isConnected) return;
  let caret = null;
  try {
    caret = [el.selectionStart, el.selectionEnd, el.selectionDirection];
  } catch {
    /* number fields have no caret position */
  }
  el.blur();
  if (!el.isConnected || el.disabled) return; // a name in a list: its field is gone now
  el.focus({ preventScroll: true });
  try {
    if (caret && caret[0] !== null) el.setSelectionRange(...caret);
  } catch {
    /* see above */
  }
}

export function takeOpenEdits(doc, how = {}) {
  if (!doc) return true;
  if (composing?.isConnected) return false;
  let ok = true;
  const h = doc.history;
  const tag = h?.tag;
  if (tag) h.tag = null; // typed by the person, also while an assistant holds the document
  try {
    for (const take of [...(editors.get(doc) || [])]) {
      try {
        if (take(how) === false) ok = false;
      } catch (err) {
        ok = false; // the document stays unsaved, the others are still taken
        log.error("document", "An open edit could not be taken over", err);
      }
    }
    if (field?.doc === doc) leaveField();
  } finally {
    if (tag) h.tag = tag;
  }
  return ok;
}

export async function openEditsTaken(doc, how) {
  const end = Date.now() + COMPOSITION_MS;
  while (composing?.isConnected && Date.now() < end) await new Promise((r) => setTimeout(r, 30));
  return takeOpenEdits(doc, how);
}

export function watchOpenEdits(app, root = globalThis.document) {
  if (!root) return; // scripts and tests register the commands without a page
  const on = (type, fn) => root.addEventListener(type, fn, true);
  const inner = (e) => e.composedPath?.()[0] || e.target; // the input inside a web component
  const within = (e, selector) => (e.composedPath?.() || [e.target]).some((el) => el.matches?.(selector));
  on("input", (e) => {
    if (!app.doc) return;
    const el = inner(e);
    if (within(e, OWN)) app.doc.markTyped();
    else if (/^(INPUT|TEXTAREA)$/.test(el.tagName) && !/^(checkbox|radio|range|color|file)$/.test(el.type) && !within(e, ELSEWHERE)) field = { el, doc: app.doc };
  });
  on("focusout", (e) => {
    if (field?.el === inner(e)) field = null;
    if (composing === inner(e)) composing = null;
  });
  on("compositionstart", (e) => (composing = inner(e)));
  on("compositionend", () => (composing = null));
}
