// Keymaps of the World Studio viewport (docs/concepts/world-studio.md §6.2, §18; docs/world-studio.md ▸ Keys). Pure:
// tables and a resolver, tested in Node. The workspace calls `resolveKey` for key presses while the viewport has focus;
// every action is also a command (commands/world.js), so both keymaps reach everything through menus and the palette.
//
// "blender" (the default) uses Blender's keys with modal G / R / S; "simple" has no modal keys: W / E / R pick the
// move, rotate and scale gizmos, Q the select tool, and editing keys follow common design apps. Both share the view
// keys (numpad, Home, arrows orbit, Shift+arrows pan, + / − zoom) and keyboard selection (Tab / Shift+Tab cycle
// objects in outliner order; at the ends focus leaves the viewport).
//
// A binding: { key, action, shift?, mod?, alt?, code? }. `key` is compared case-insensitively with KeyboardEvent.key;
// `code` (KeyboardEvent.code) wins when given (numpad keys). `mod` is Ctrl, or Cmd on macOS.
//
// Public API
// In edit mode a second table (EDIT_KEYMAPS) comes first: element modes, selection and mesh tools. Tab is resolved by the
// workspace: with the Blender-like keys it switches edit mode for people who work with the pointer; people who reached
// the viewport with the keyboard keep Tab for stepping through objects and leaving the viewport (Enter edits).
//
//   KEYMAPS = { blender, simple }      EDIT_KEYMAPS      KEYMAP_IDS
//   resolveKey(keymapId, { key, code, shift, mod, alt }, mode = "object") → action | null
//   describeKey(binding) → "Shift+D"    keysFor(keymapId, action, mode = "object") → ["G"]
const VIEW = [
  { code: "Numpad1", action: "view.front" },
  { code: "Numpad1", mod: true, action: "view.back" },
  { code: "Numpad3", action: "view.right" },
  { code: "Numpad3", mod: true, action: "view.left" },
  { code: "Numpad7", action: "view.top" },
  { code: "Numpad7", mod: true, action: "view.bottom" },
  { code: "Numpad9", action: "view.opposite" },
  { code: "Numpad5", action: "view.ortho" },
  { code: "Numpad0", action: "view.camera" },
  { code: "Numpad0", mod: true, alt: true, action: "view.alignCamera" },
  { code: "NumpadDecimal", action: "view.frameSelected" },
  { code: "Numpad2", action: "view.orbitDown" },
  { code: "Numpad8", action: "view.orbitUp" },
  { code: "Numpad4", action: "view.orbitLeft" },
  { code: "Numpad6", action: "view.orbitRight" },
  { code: "NumpadAdd", action: "view.zoomIn" },
  { code: "NumpadSubtract", action: "view.zoomOut" },
  { key: "Home", action: "view.frameAll" },
  { key: "ArrowLeft", action: "view.orbitLeft" },
  { key: "ArrowRight", action: "view.orbitRight" },
  { key: "ArrowUp", action: "view.orbitUp" },
  { key: "ArrowDown", action: "view.orbitDown" },
  { key: "ArrowLeft", shift: true, action: "view.panLeft" },
  { key: "ArrowRight", shift: true, action: "view.panRight" },
  { key: "ArrowUp", shift: true, action: "view.panUp" },
  { key: "ArrowDown", shift: true, action: "view.panDown" },
  { key: "+", action: "view.zoomIn" },
  { key: "=", action: "view.zoomIn" },
  { key: "-", action: "view.zoomOut" },
  { key: "Tab", action: "select.next" },
  { key: "Tab", shift: true, action: "select.previous" },
  { key: "Enter", action: "mode.edit" },
  { key: "F2", action: "object.rename" },
  { key: "Delete", action: "object.delete" },
  { key: "z", alt: true, action: "shading.xray" },
  { key: "/", action: "view.local" },
  { code: "KeyQ", mod: true, alt: true, action: "view.quad" },
  { code: "Numpad0", mod: true, action: "view.lookThrough" },
  { key: " ", action: "anim.play" },
  { key: "i", action: "anim.key" },
  { key: "j", shift: true, action: "anim.prevKey" },
  { key: "k", shift: true, action: "anim.nextKey" },
];

const EDIT = [
  { key: "1", action: "edit.mode.v" },
  { key: "2", action: "edit.mode.e" },
  { key: "3", action: "edit.mode.f" },
  { key: "Escape", action: "edit.escape" },
  { key: "PageDown", action: "edit.next" },
  { key: "PageUp", action: "edit.previous" },
  { key: "PageDown", shift: true, action: "edit.nextAdd" },
  { key: "PageUp", shift: true, action: "edit.previousAdd" },
  { key: "+", mod: true, action: "edit.more" },
  { key: "=", mod: true, action: "edit.more" },
  { code: "NumpadAdd", mod: true, action: "edit.more" },
  { key: "-", mod: true, action: "edit.less" },
  { code: "NumpadSubtract", mod: true, action: "edit.less" },
  { key: "l", action: "edit.linkedHere" },
  { key: "l", mod: true, action: "edit.linked" },
  { key: "i", action: "edit.tool.inset" },
  { key: "k", action: "edit.tool.knife" },
  { key: "o", action: "edit.proportional" },
  { key: "o", shift: true, action: "edit.falloffMenu" },
  { key: "n", shift: true, action: "edit.tool.recalcNormals" },
  { key: "F9", action: "edit.adjust" },
];

export const EDIT_KEYMAPS = Object.freeze({
  blender: Object.freeze([
    ...EDIT,
    { key: "g", shift: true, action: "edit.selectMenu" },
    { key: "e", action: "edit.tool.extrude" },
    { key: "e", alt: true, action: "edit.extrudeMenu" },
    { key: "b", mod: true, action: "edit.bevel" },
    { key: "b", mod: true, shift: true, action: "edit.tool.bevelVertices" },
    { key: "r", mod: true, action: "edit.tool.loopCut" },
    { key: "m", action: "edit.mergeMenu" },
    { key: "x", action: "edit.deleteMenu" },
    { key: "Delete", action: "edit.deleteMenu" },
    { key: "x", mod: true, action: "edit.dissolve" },
    { key: "f", action: "edit.tool.fill" },
    { key: "d", shift: true, action: "edit.tool.duplicate" },
    { key: "p", action: "edit.separateMenu" },
    { key: "y", action: "edit.tool.split" },
    { key: "v", action: "edit.tool.rip" },
    { key: "n", alt: true, action: "edit.normalsMenu" },
    { key: "j", alt: true, action: "edit.tool.trisToQuads" },
    { key: "t", mod: true, action: "edit.tool.triangulate" },
    { key: "v", mod: true, action: "edit.vertexMenu" },
    { key: "e", mod: true, action: "edit.edgeMenu" },
    { key: "f", mod: true, action: "edit.faceMenu" },
  ]),
  simple: Object.freeze([
    ...EDIT,
    { key: "e", mod: true, action: "edit.tool.extrude" },
    { key: "b", action: "edit.bevel" },
    { key: "c", action: "edit.tool.loopCut" },
    { key: "m", action: "edit.tool.mergeCenter" },
    { key: "f", shift: true, action: "edit.tool.fill" },
    { key: "d", mod: true, action: "edit.tool.duplicate" },
    { key: "Delete", action: "edit.delete" },
    { key: "Backspace", action: "edit.delete" },
    { key: "x", action: "edit.dissolve" },
  ]),
});

export const KEYMAPS = Object.freeze({
  blender: Object.freeze([
    ...VIEW,
    { key: "g", action: "transform.move" },
    { key: "r", action: "transform.rotate" },
    { key: "s", action: "transform.scale" },
    { key: "a", action: "select.all" },
    { key: "a", alt: true, action: "select.none" },
    { key: "i", mod: true, action: "select.invert" },
    { key: "x", action: "object.delete" },
    { key: "d", shift: true, action: "object.duplicate" },
    { key: "d", alt: true, action: "object.duplicateLinked" },
    { key: "a", shift: true, action: "add.menu" },
    { key: "h", action: "object.hide" },
    { key: "h", alt: true, action: "object.unhideAll" },
    { key: "p", mod: true, action: "object.parent" },
    { key: "p", alt: true, action: "object.clearParent" },
    { key: "g", mod: true, action: "object.group" },
    { key: "j", mod: true, action: "object.join" },
    { key: "a", mod: true, action: "object.applyMenu" },
    { key: "s", shift: true, action: "snap.toggle" },
    { key: ".", action: "pivot.menu" },
    { key: "z", action: "shading.menu" },
    { key: "`", action: "view.menu" },
    { key: "~", action: "view.fly", shift: true },
    { key: "c", shift: true, action: "cursor.reset" },
    { key: "b", action: "select.box" },
    { key: "c", action: "select.circle" },
    { key: "w", action: "select.shape" },
  ]),
  simple: Object.freeze([
    ...VIEW,
    { key: "q", action: "tool.select" },
    { key: "w", action: "tool.move" },
    { key: "e", action: "tool.rotate" },
    { key: "r", action: "tool.scale" },
    { key: "a", mod: true, action: "select.all" },
    { key: "Escape", action: "select.none" },
    { key: "Backspace", action: "object.delete" },
    { key: "d", mod: true, action: "object.duplicate" },
    { key: "g", mod: true, action: "object.group" },
    { key: "j", mod: true, action: "object.join" },
    { key: "f", action: "view.frameSelected" },
    { key: "h", action: "object.hide" },
    { key: "h", shift: true, action: "object.unhideAll" },
    { key: "a", shift: true, action: "add.menu" },
    { key: "s", shift: true, action: "snap.toggle" },
  ]),
});

export const KEYMAP_IDS = Object.freeze(Object.keys(KEYMAPS));

const eq = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

function matches(b, e) {
  if (!!b.shift !== !!e.shift || !!b.mod !== !!e.mod || !!b.alt !== !!e.alt) {
    // "~" and "+" come with Shift on most layouts: accept the shifted character without requiring the flag
    if (!(b.key && (b.key === "~" || b.key === "+" || b.key === "/") && !!b.mod === !!e.mod && !!b.alt === !!e.alt && e.key === b.key)) return false;
  }
  if (b.code) return b.code === e.code;
  if (e.code?.startsWith("Numpad") && /^Numpad\d$|NumpadDecimal/.test(e.code)) return false; // numpad digits only through `code`
  return eq(b.key, e.key);
}

/** The action of a key press in a keymap, or null. */
export function resolveKey(keymap, e, mode = "object") {
  const k = KEYMAPS[keymap] ? keymap : "blender";
  if (mode === "edit") for (const b of EDIT_KEYMAPS[k]) if (matches(b, e)) return b.action;
  for (const b of KEYMAPS[k]) if (matches(b, e)) return b.action;
  return null;
}

const NAMES = { " ": "Space", "`": "`", Numpad0: "Numpad 0", NumpadDecimal: "Numpad .", NumpadAdd: "Numpad +", NumpadSubtract: "Numpad −", PageDown: "Page Down", PageUp: "Page Up" };
/** A readable key name ("Shift+D", "Numpad 7"). */
export function describeKey(b) {
  const k = b.code ? NAMES[b.code] || b.code.replace(/^Numpad(\d)$/, "Numpad $1").replace(/^Key/, "") : NAMES[b.key] || (b.key.length === 1 ? b.key.toUpperCase() : b.key);
  return [b.mod ? "Ctrl" : "", b.alt ? "Alt" : "", b.shift && b.key !== "~" ? "Shift" : "", k].filter(Boolean).join("+");
}

/** Readable keys of an action in a keymap. */
export const keysFor = (keymap, action, mode = "object") =>
  [...(mode === "edit" ? EDIT_KEYMAPS[keymap] || EDIT_KEYMAPS.blender : []), ...(KEYMAPS[keymap] || KEYMAPS.blender)].filter((b) => b.action === action).map(describeKey);
