// The Outliner of the World Studio (docs/concepts/world-studio.md §6.3, §18): the scene tree as an ARIA tree grid.
// Virtualized (only the rows in view exist and their elements are reused, so scenes with 50,000 nodes scroll smoothly), with a search filter,
// visibility, lock and render toggles per row, rename (double-click or F2), drag a row onto another to parent it (onto
// the empty area: back to the scene root; world transforms are kept), and full keyboard use: a roving focus on the
// rows, Up / Down, Home / End, Shift to extend, Left / Right to close and open, Enter or Space to select, F2 to
// rename, Delete. Every change is one operation through the workspace (one undo step).
//
//   createOutliner(ws) → { el, render(force?), rename(id), reveal(id), revealSelection() }
//   outlinerRows(model, sceneId, open, filter) → [{ id, depth, kids, setsize, pos }]   (pure)
import { h } from "../../core/util.js";
import { t, N_ } from "../../i18n/index.js";
import { roots, children, ancestors, isInside } from "../../engine/world/tree.js";

export const NODE_ICONS = { group: "bounding-box-circles", mesh: "box", instance: "files", camera: "camera-reels", light: "lightbulb", text3d: "fonts", shape3d: "bezier2", particles: "stars", ref: "box-arrow-up-right", "light-probe": "globe" };
export const NODE_TYPES = { group: N_("Group"), mesh: N_("Mesh"), instance: N_("Linked duplicate"), camera: N_("Camera"), light: N_("Light"), text3d: N_("3D text"), shape3d: N_("Shape"), particles: N_("Particles"), ref: N_("Reference"), "light-probe": N_("Light probe") };
const ROW_H = 26;
const OVERSCAN = 10;

/** Visible rows of a scene's tree in outliner order. With a `filter`: matches and their ancestors, all open. */
export function outlinerRows(model, sceneId, open, filter = "") {
  const rows = [];
  const q = filter.trim().toLowerCase();
  let keep = null;
  if (q) {
    keep = new Set();
    for (const n of Object.values(model.nodes)) {
      if (n.scene !== sceneId || !String(n.name || "").toLowerCase().includes(q)) continue;
      keep.add(n.id);
      for (const a of ancestors(model, n.id)) keep.add(a);
    }
  }
  const visit = (ids, depth) => {
    const list = keep ? ids.filter((id) => keep.has(id)) : ids;
    list.forEach((id, i) => {
      const kids = children(model, id).length;
      rows.push({ id, depth, kids, setsize: list.length, pos: i + 1 });
      if (kids && (keep || open.has(id))) visit(children(model, id), depth + 1);
    });
  };
  visit(roots(model, sceneId), 0);
  return rows;
}

export function createOutliner(ws) {
  const search = h("input.of-world-outliner__search", { type: "search", placeholder: t("Filter objects"), "aria-label": t("Filter objects"), spellcheck: false });
  const spacer = h("div.of-world-outliner__spacer");
  const list = h("div.of-world-outliner__list", { role: "treegrid", "aria-label": t("Outliner"), "aria-multiselectable": "true", tabIndex: -1 }, spacer);
  const empty = h("div.of-empty", { hidden: true }, t("This scene is empty. Add objects with Shift+A or the Add menu."));
  const el = h("div.of-world-outliner", search, list, empty);
  const open = new Set();
  const pool = [];
  let rows = [];
  let indexOf = new Map();
  let key = null;
  let nodesSeen = null;
  let focusId = null;
  let renaming = null;
  let dragIds = null;

  search.addEventListener("input", () => render(true));
  list.addEventListener("scroll", () => paint());
  new ResizeObserver(() => paint()).observe(list);

  function render(force = false) {
    const m = ws.model();
    if (!m) return;
    // the rows depend on the node map (replaced on every change, kept otherwise), the scene, open rows and the filter
    const k = [ws.scene, [...open].join(","), search.value].join("|");
    if (force || k !== key || m.nodes !== nodesSeen) {
      rows = outlinerRows(m, ws.scene, open, search.value);
      indexOf = new Map(rows.map((r, i) => [r.id, i]));
      key = k;
      nodesSeen = m.nodes;
    }
    empty.hidden = rows.length > 0 || !!search.value;
    spacer.style.height = `${rows.length * ROW_H}px`;
    paint();
  }

  function paint() {
    const m = ws.model();
    if (!m) return;
    const top = list.scrollTop;
    const height = list.clientHeight || 300;
    const first = Math.max(0, Math.floor(top / ROW_H) - OVERSCAN);
    const last = Math.min(rows.length, Math.ceil((top + height) / ROW_H) + OVERSCAN);
    const sel = new Set(ws.selection);
    if (!focusId || !indexOf.has(focusId)) focusId = indexOf.has(ws.active) ? ws.active : rows[0]?.id || null;
    // row i always uses element i % pool size, so a row keeps its element (and the focus) while it is in view
    const size = Math.ceil(height / ROW_H) + 2 * OVERSCAN + 1;
    if (pool.length < size) {
      while (pool.length < size) pool.push(makeRow());
      spacer.replaceChildren(...pool.map((p) => p.el));
    }
    const used = new Set();
    const hadFocus = pool.find((p) => p.el === document.activeElement);
    for (let i = first; i < last; i++) {
      const p = pool[i % pool.length];
      used.add(p);
      bindRow(p, m, rows[i], i, sel);
    }
    for (const p of pool) if (!used.has(p)) (p.el.hidden = true), (p.id = null);
    // the focused row scrolled away: the list holds the focus until the row is back
    if (hadFocus && hadFocus.id !== focusId) list.focus({ preventScroll: true });
    else if (document.activeElement === list) pool.find((p) => p.id === focusId)?.el.focus({ preventScroll: true });
    list.setAttribute("aria-rowcount", String(rows.length));
  }

  const attr = (el, k, v) => el.getAttribute(k) !== v && (v === null ? el.removeAttribute(k) : el.setAttribute(k, v));

  function makeToggle(run) {
    const icon = h("sl-icon");
    const b = h("button.of-world-outliner__toggle", { type: "button", tabIndex: -1, onclick: (e) => (e.stopPropagation(), run()) }, icon);
    return { cell: h("div", { role: "gridcell" }, b), set(label, name, on) {
      attr(b, "title", label);
      attr(b, "aria-label", label);
      attr(b, "aria-pressed", String(on));
      attr(icon, "name", name);
      b.classList.toggle("is-off", !on);
    } };
  }

  /** A reusable row element; the handlers read the row it shows at the moment. */
  function makeRow() {
    const p = { id: null };
    const node = () => ws.model().nodes[p.id];
    p.caretIcon = h("sl-icon", { name: "chevron-right" });
    p.caret = h("button.of-world-outliner__caret", { type: "button", tabIndex: -1, "aria-hidden": "true", onclick: (e) => (e.stopPropagation(), setOpen(p.id, !open.has(p.id))) }, p.caretIcon);
    p.icon = h("sl-icon", { name: "box" });
    p.name = h("span.of-world-outliner__name");
    p.label = h("div.of-world-outliner__label", { role: "gridcell" }, p.caret, p.icon, p.name);
    p.eye = makeToggle(() => ws.setHidden([p.id], node().visible !== false));
    p.lock = makeToggle(() => ws.setLocked([p.id], !node().locked));
    p.cam = makeToggle(() => ws.apply({ op: "node.update", id: p.id, set: { render: node().render === false } }, t("Render visibility")));
    const row = (p.el = h("div.of-world-outliner__row", { role: "row" }, p.label, p.eye.cell, p.lock.cell, p.cam.cell));
    row.addEventListener("click", (e) => {
      if (renaming === p.id) return;
      focusId = p.id;
      if (e.shiftKey) rangeTo(p.id);
      else if (e.ctrlKey || e.metaKey) ws.select([p.id], { toggle: true });
      else ws.select([p.id]);
    });
    row.addEventListener("dblclick", () => rename(p.id));
    row.addEventListener("dragstart", (e) => {
      dragIds = ws.selection.includes(p.id) ? ws.selection.slice() : [p.id];
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", dragIds.join(","));
    });
    row.addEventListener("dragend", () => (dragIds = null));
    row.addEventListener("dragover", (e) => {
      if (!dragIds || dragIds.some((id) => isInside(ws.model(), p.id, id))) return;
      e.preventDefault();
      row.classList.add("is-drop");
    });
    row.addEventListener("dragleave", () => row.classList.remove("is-drop"));
    row.addEventListener("drop", (e) => {
      e.preventDefault();
      e.stopPropagation();
      row.classList.remove("is-drop");
      if (dragIds) ws.parentNodes(dragIds, p.id);
      dragIds = null;
    });
    return p;
  }

  function bindRow(p, m, r, i, sel) {
    const n = m.nodes[r.id];
    const row = p.el;
    const visible = n.visible !== false;
    const locked = !!n.locked;
    const rendered = n.render !== false;
    const type = t(NODE_TYPES[n.type] || "Object");
    const name = n.name || type;
    const expanded = open.has(r.id) || !!search.value;
    p.id = r.id;
    row.hidden = false;
    row.tabIndex = r.id === focusId ? 0 : -1;
    row.draggable = !ws.readOnly;
    attr(row, "data-id", r.id);
    attr(row, "aria-level", String(r.depth + 1));
    attr(row, "aria-setsize", String(r.setsize));
    attr(row, "aria-posinset", String(r.pos));
    attr(row, "aria-rowindex", String(i + 1));
    attr(row, "aria-selected", String(sel.has(r.id)));
    attr(row, "aria-expanded", r.kids ? String(expanded) : null);
    attr(row, "aria-label", `${name}, ${type}${visible ? "" : `, ${t("hidden")}`}${locked ? `, ${t("locked")}` : ""}`);
    row.style.top = `${i * ROW_H}px`;
    row.style.paddingLeft = `${4 + r.depth * 14}px`;
    p.caret.style.visibility = r.kids ? "" : "hidden";
    attr(p.caretIcon, "name", expanded ? "chevron-down" : "chevron-right");
    attr(p.icon, "name", NODE_ICONS[n.type] || "box");
    if (renaming === r.id) {
      if (p.field?.id !== r.id) {
        p.field = { id: r.id, el: renameField(n) };
        p.label.replaceChildren(p.caret, p.icon, p.field.el);
      }
    } else {
      if (p.field) {
        p.field = null;
        p.label.replaceChildren(p.caret, p.icon, p.name);
      }
      if (p.name.textContent !== name) p.name.textContent = name;
    }
    p.eye.set(visible ? t("Hide in the viewport") : t("Show in the viewport"), visible ? "eye" : "eye-slash", visible);
    p.lock.set(locked ? t("Unlock") : t("Lock"), locked ? "lock" : "unlock", !locked);
    p.cam.set(rendered ? t("Leave out of renders") : t("Include in renders"), rendered ? "camera" : "slash-circle", rendered);
    row.classList.toggle("is-selected", sel.has(r.id));
    row.classList.toggle("is-active", ws.active === r.id);
    row.classList.toggle("is-hidden", !visible);
  }

  list.addEventListener("dragover", (e) => dragIds && e.preventDefault());
  list.addEventListener("drop", (e) => {
    if (!dragIds) return;
    e.preventDefault();
    ws.parentNodes(dragIds, null);
    dragIds = null;
  });

  function renameField(n) {
    const input = h("input.of-world-outliner__rename", { value: n.name || "", "aria-label": t("Name"), spellcheck: false });
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      renaming = null;
      if (ok) ws.rename(n.id, input.value);
      render(true);
      focusRow();
    };
    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") finish(true);
      if (e.key === "Escape") finish(false);
    });
    input.addEventListener("blur", () => finish(true));
    input.addEventListener("click", (e) => e.stopPropagation());
    requestAnimationFrame(() => {
      input.focus();
      input.select();
    });
    return input;
  }

  function rename(id) {
    if (ws.readOnly || !ws.model().nodes[id]) return;
    renaming = id;
    focusId = id;
    reveal(id);
    paint();
  }

  function setOpen(id, on) {
    if (on) open.add(id);
    else open.delete(id);
    render(true);
  }

  function rangeTo(id) {
    const a = rows.findIndex((r) => r.id === (ws.active || id));
    const b = rows.findIndex((r) => r.id === id);
    if (a < 0 || b < 0) return ws.select([id]);
    const [lo, hi] = a < b ? [a, b] : [b, a];
    const ids = rows.slice(lo, hi + 1).map((r) => r.id);
    // keep the clicked row active
    ws.select([...ids.filter((x) => x !== id), id]);
  }

  function reveal(id) {
    const i = rows.findIndex((r) => r.id === id);
    if (i < 0) return;
    const y = i * ROW_H;
    if (y < list.scrollTop) list.scrollTop = y;
    else if (y + ROW_H > list.scrollTop + list.clientHeight) list.scrollTop = y + ROW_H - list.clientHeight;
  }

  function focusRow() {
    requestAnimationFrame(() => spacer.querySelector(`[data-id="${CSS.escape(focusId || "")}"]`)?.focus({ preventScroll: true }));
  }

  function moveFocus(i, extend) {
    const r = rows[Math.max(0, Math.min(rows.length - 1, i))];
    if (!r) return;
    focusId = r.id;
    if (extend) rangeTo(r.id);
    else ws.select([r.id]);
    reveal(r.id);
    paint();
    focusRow();
  }

  list.addEventListener("keydown", (e) => {
    if (renaming || e.target.tagName === "INPUT") return;
    const i = rows.findIndex((r) => r.id === focusId);
    const r = rows[i];
    const done = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    switch (e.key) {
      case "ArrowDown":
        return done(), moveFocus(i + 1, e.shiftKey);
      case "ArrowUp":
        return done(), moveFocus(i - 1, e.shiftKey);
      case "Home":
        return done(), moveFocus(0, e.shiftKey);
      case "End":
        return done(), moveFocus(rows.length - 1, e.shiftKey);
      case "PageDown":
        return done(), moveFocus(i + Math.max(1, Math.floor(list.clientHeight / ROW_H) - 1), e.shiftKey);
      case "PageUp":
        return done(), moveFocus(i - Math.max(1, Math.floor(list.clientHeight / ROW_H) - 1), e.shiftKey);
      case "ArrowRight":
        if (r?.kids && !open.has(r.id)) return done(), setOpen(r.id, true), focusRow();
        if (r?.kids) return done(), moveFocus(i + 1, false);
        return;
      case "ArrowLeft": {
        if (r?.kids && open.has(r.id)) return done(), setOpen(r.id, false), focusRow();
        const parent = r && ws.model().nodes[r.id]?.parent;
        if (parent) return done(), moveFocus(rows.findIndex((x) => x.id === parent), false);
        return;
      }
      case "Enter":
      case " ":
        if (!r) return;
        done();
        if (e.ctrlKey || e.metaKey) ws.select([r.id], { toggle: true });
        else ws.select([r.id]);
        return;
      case "F2":
        if (r) return done(), rename(r.id);
        return;
      case "Delete":
      case "Backspace":
        done();
        ws.deleteSelection();
        // the focus moves to the row that took the place of the deleted one
        render(true);
        focusId = rows[Math.min(i, rows.length - 1)]?.id || null;
        paint();
        return focusId ? focusRow() : list.focus();
      case "a":
        if (e.ctrlKey || e.metaKey) return done(), ws.selectAll();
        return;
    }
  });

  /** Opens the ancestors of the selection and scrolls the active row into view (after a selection in the viewport). */
  function revealSelection() {
    const m = ws.model();
    if (!m) return;
    let changed = false;
    for (const id of ws.selection) for (const a of ancestors(m, id)) if (!open.has(a)) (open.add(a), (changed = true));
    render(changed);
    if (ws.active) {
      focusId = ws.active;
      reveal(ws.active);
      paint();
    }
  }

  return { el, render, rename, reveal, revealSelection };
}
