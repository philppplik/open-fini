// Narrow windows (960 px and less, styles/docking.css): the left and right docks are drawers over the canvas. One button
// at each end of the document tabs opens the drawer of that side; only one is open at a time. A click beside it, Escape
// and switching the studio or the document close it.
import { h } from "../../core/util.js";
import { N_ } from "../../i18n/index.js";
import { iconButton } from "../controls.js";

const SIDES = ["left", "right"];

export function createDrawers(app, layout, { onChange }) {
  const media = window.matchMedia("(max-width: 960px)");
  let open = null; // the side whose drawer is open
  let used = {}; // side -> has panels
  const buttons = {
    left: iconButton({ icon: "layout-sidebar-inset", label: N_("Left panels"), cls: "of-dktoggle of-dktoggle--left", onClick: () => toggle("left") }),
    right: iconButton({ icon: "layout-sidebar-inset-reverse", label: N_("Right panels"), cls: "of-dktoggle of-dktoggle--right", onClick: () => toggle("right") }),
  };
  const scrim = h("div.of-dkscrim", { "aria-hidden": "true" });
  scrim.addEventListener("pointerdown", () => set(null));
  layout.append(scrim, buttons.left, buttons.right);

  function set(side) {
    open = media.matches && used[side] ? side : null;
    for (const s of SIDES) {
      layout.classList.toggle(`drawer-${s}`, open === s);
      buttons[s].setAttribute("aria-expanded", String(open === s));
    }
  }
  const toggle = (side) => set(open === side ? null : side);

  /** Tells the drawers which sides have panels in the layout that is drawn now. */
  function sync(next) {
    used = next;
    for (const s of SIDES) layout.classList.toggle(`has-dock-${s}`, !!used[s]);
    set(open);
  }

  layout.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !open || e.defaultPrevented) return;
    const b = buttons[open];
    set(null);
    b.focus();
  });
  media.addEventListener("change", () => (set(null), onChange()));
  for (const ev of ["studio", "doc"]) app.on(ev, () => set(null));

  return {
    get narrow() {
      return media.matches;
    },
    sync,
    set,
    toggle,
    /** The header's "panels" button: opens the panels on the right, or the only side there is. */
    toggleAny: () => (open ? set(null) : set(used.right ? "right" : "left")),
  };
}
