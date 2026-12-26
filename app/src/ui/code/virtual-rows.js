// A list that draws only the rows a person can see. Short lists are drawn whole, so nothing changes for them. All rows
// have the same height (.of-tree__row in styles/code.css). Explorer and Navigator use it: a folder can have thousands of
// files, a page thousands of elements, and each row has an icon element of its own.
import { h, empty } from "../../core/util.js";

const ALL = 300; // up to here every row is drawn
const MORE = 15; // rows drawn above and below the visible ones

/** The rows [from, to) to draw for a scroll position. Pure. */
export function visibleRows(count, height, scrollTop, viewHeight, { all = ALL, more = MORE } = {}) {
  if (count <= all) return [0, count];
  const seen = Math.ceil((viewHeight || 600) / height) + 1;
  const first = Math.min(Math.max(0, Math.floor(scrollTop / height)), Math.max(0, count - seen));
  return [Math.max(0, first - more), Math.min(count, first + seen + more)];
}

/**
 * @param {HTMLElement} list the scrolling element; `make(item)` creates a row, `drawn(rows)` runs after each drawing
 * @returns {{ clear(), set(items), show(index), rows: { item, row }[] }} call clear() before the list is filled again
 */
export function virtualRows(list, { make, drawn = () => {}, height = 24 }) {
  const top = h("div", { "aria-hidden": "true" });
  const bottom = h("div", { "aria-hidden": "true" });
  let items = [];
  let range = [0, 0];
  let keep = 0;
  const api = { rows: [], clear, set, show };

  function clear() {
    keep = list.scrollTop;
    empty(list);
  }
  function set(next) {
    items = next;
    list.prepend(top, bottom);
    fill(visibleRows(items.length, height, keep, list.clientHeight));
    if (keep) list.scrollTop = keep;
  }
  function fill(to) {
    range = to;
    for (const r of api.rows) r.row.remove();
    api.rows = items.slice(...range).map((item) => ({ item, row: make(item) }));
    top.style.height = `${range[0] * height}px`;
    bottom.style.height = `${(items.length - range[1]) * height}px`;
    top.after(...api.rows.map((r) => r.row));
    drawn(api.rows);
  }
  function follow() {
    if (range[1] - range[0] >= items.length) return;
    const want = visibleRows(items.length, height, list.scrollTop, list.clientHeight, { more: 0 });
    if (want[0] >= range[0] && want[1] <= range[1]) return;
    // a name being edited ends like a click elsewhere: the row it is in goes away
    const field = list.ownerDocument.activeElement;
    if (field && field !== list && list.contains(field)) field.blur();
    fill(visibleRows(items.length, height, list.scrollTop, list.clientHeight));
  }
  list.addEventListener("scroll", follow, { passive: true });

  /** Scrolls as little as possible to show a row. */
  function show(i) {
    if (i < 0) return;
    if (range[1] - range[0] >= items.length) return api.rows[i]?.row.scrollIntoView({ block: "nearest" });
    const y = i * height;
    if (y < list.scrollTop) list.scrollTop = y;
    else if (y + height > list.scrollTop + list.clientHeight) list.scrollTop = y + height - list.clientHeight;
    follow();
  }
  return api;
}
