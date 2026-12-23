// The background of a Proto page (pages[id].bg). Pure. A transparent canvas is an ordinary #rrggbbaa color with alpha 0,
// so files keep their format and older versions open them; the RGB part remembers the color to go back to.
//
//   pageColor(model, pageId) → "#rrggbb" | "#rrggbbaa"   variables resolved, the default for pages without one
//   backdrop(model, pageId)  → the same, or null when it is fully transparent (nothing to paint)
//   isClear(hex), isTranslucent(hex)                      alpha 0, alpha below 1
//   clearOf(hex), solidOf(hex)                            switch transparency on and off, keeping the color
import { isBinding, variableValue } from "./variables.js";

export const DEFAULT_PAGE_BG = "#f4f4f5";
export const TRANSPARENT = "#00000000";

export const isTranslucent = (c) => /^#[0-9a-f]{8}$/i.test(c || "") && !/ff$/i.test(c);
export const isClear = (c) => /^#[0-9a-f]{6}00$/i.test(c || "");
export const clearOf = (c) => `${String(c || DEFAULT_PAGE_BG).slice(0, 7)}00`;
export const solidOf = (c) => (String(c || "").toLowerCase() === TRANSPARENT ? DEFAULT_PAGE_BG : String(c || DEFAULT_PAGE_BG).slice(0, 7));

export function pageColor(model, pageId) {
  const page = model?.pages?.[pageId];
  const v = isBinding(page?.bg) ? variableValue(model, page.bg.$var, page.modes || {}) : page?.bg;
  return typeof v === "string" && /^#([0-9a-f]{6}|[0-9a-f]{8})$/i.test(v) ? v : DEFAULT_PAGE_BG;
}

export function backdrop(model, pageId) {
  const c = pageColor(model, pageId);
  return isClear(c) ? null : c;
}
