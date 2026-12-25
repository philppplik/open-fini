// The one row for the floating pills at the bottom: what the assistant does (ui/ai-pill.js) and what is selected or in
// progress (ui/tool-pill.js), side by side and centered as a group over the work area.
//   pillRow().append(el)        styles in styles/tool-pill.css
//   placePills()                another bar at the bottom may have come or gone (Proto has its tools there)
// The row owns the place; a pill has none of its own. Without a visible work area it is centered in the window.
import { h } from "../core/util.js";

let row = null;
let place = () => {};
export const placePills = () => place();

export function pillRow() {
  if (row?.isConnected) return row;
  row = h("div.of-pills");
  document.body.append(row);
  const area = document.querySelector(".of-canvasarea");
  const size = new ResizeObserver(() => place());
  let tools = null;
  place = () => {
    const r = area?.getBoundingClientRect();
    const on = r?.width > 0 && r.height > 0;
    row.style.left = `${on ? Math.round(r.left) : 0}px`;
    row.style.width = `${Math.round(on ? r.width : innerWidth)}px`;
    const bar = document.querySelector(".of-proto-tools");
    if (bar && bar !== tools) size.observe((tools = bar));
    const b = bar?.getBoundingClientRect();
    row.style.bottom = on ? `${Math.round(innerHeight - (b?.height ? b.top : r.bottom)) + (b?.height ? 8 : 12)}px` : "";
  };
  if (area) size.observe(area);
  window.addEventListener("resize", place);
  place();
  return row;
}
