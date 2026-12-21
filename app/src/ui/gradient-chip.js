// A context-bar chip that previews a gradient and opens the shared gradient editor (ui/gradient-editor.js, loaded on
// first use) in a popover. Used by the Gradient tool in Vector, Layout and Pixel.
//
//   gradientChip({ get, set(g, final), label?, onClose? }) → element      get() → the gradient; set: an edit (final:
//                                                                          undoable)
//   withGeometry(fill, g) → the stops and options of `g` on the geometry of `fill` (handles may have moved meanwhile)
import { h } from "../core/util.js";
import { cssColor } from "../core/color.js";
import { t, N_ } from "../i18n/index.js";

const CHECKER = "repeating-conic-gradient(#808080 0% 25%, #b0b0b0 0% 50%) 0 0 / 8px 8px";

/** A quick preview of the stops (the editor draws the exact ramp once it has loaded). */
function previewCss(g) {
  const stops = [...(g?.stops || [])].sort((a, b) => a.o - b.o).map((s) => `${cssColor(typeof s.color === "string" ? s.color : "#808080", s.alpha ?? 1)} ${(s.o * 100).toFixed(1)}%`);
  return stops.length >= 2 ? `linear-gradient(90deg, ${stops.join(", ")}), ${CHECKER}` : CHECKER;
}

export function withGeometry(fill, g) {
  const { stops: _s, steps: _n, spread: _r, space: _c, ...geo } = fill;
  const out = { ...geo, stops: g.stops };
  for (const k of ["steps", "spread", "space"]) if (g[k] !== undefined) out[k] = g[k];
  return out;
}

export function gradientChip({ get, set, label = N_("Edit gradient"), onClose = null }) {
  const chip = h("button.of-grad-chip", { type: "button", slot: "trigger", "aria-label": t(label), "data-tip": t(label) });
  const body = h("div.of-popover.of-grad-pop");
  const dd = h("sl-dropdown", { distance: 6, hoist: true, placement: "bottom-start" }, chip, body);
  let ed = null;
  const paint = () => {
    const g = get();
    chip.style.background = previewCss(g);
  };
  // selects inside the popover fire the same events: only the popover's own count
  dd.addEventListener("sl-after-hide", (e) => e.target === dd && onClose?.());
  dd.addEventListener("sl-show", (e) => {
    if (e.target !== dd) return;
    import("./gradient-editor.js").then((m) => {
      const g = get();
      if (!g) return;
      ed = m.gradientEditor({
        value: g,
        onInput: (v) => {
          set(v, false);
          paint();
        },
        onChange: (v) => {
          set(v, true);
          paint();
        },
      });
      body.replaceChildren(ed.el);
    });
  });
  // keep the stop bar's keys (Delete, arrows) inside the popover
  body.addEventListener("keydown", (e) => e.stopPropagation());
  paint();
  return dd;
}
