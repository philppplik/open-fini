// The Outliner of the World Studio (docs/concepts/world-studio.md §6.3, §18): the scene tree as an ARIA tree grid.
// Virtualized (only the rows in view exist, so scenes with 50,000 nodes scroll smoothly), with a search filter,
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

export const NODE_ICONS = { group: "bounding-box-circles", mesh: "box", instance: "boxes", camera: "camera-video", light: "lightbulb", text3d: "fonts", shape3d: "bezier2", particles: "stars", ref: "box-arrow-up-right", "light-probe": "globe" };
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
  let rows = [];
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
    if (!focusId || !rows.some((r) => r.id === focusId)) focusId = ws.active && rows.some((r) => r.id === ws.active) ? ws.active : rows[0]?.id || null;
    const els = [];
    for (let i = first; i < last; i++) els.push(rowEl(m, rows[i], i, sel));
    spacer.replaceChildren(...els);
    list.setAttribute("aria-rowcount", String(rows.length));
  }

  const toggle = (label, icon, on, run) => {
    const b = h("button.of-world-outliner__toggle", { type: "button", title: label, "aria-label": label, "aria-pressed": String(on), tabIndex: -1, onclick: (e) => (e.stopPropagation(), run()) }, h("sl-icon", { name: icon }));
    b.classList.toggle("is-off", !on);
    return h("div", { role: "gridcell" }, b);
  };

  function rowEl(m, r, i, sel) {
    const n = m.nodes[r.id];
    const visible = n.visible !== false;
    const locked = !!n.locked;
    const rendered = n.render !== false;
    const name = n.name || t(NODE_TYPES[n.type] || "Object");
    const label = renaming === r.id ? renameField(n) : h("span.of-world-outliner__name", name);
    const caret = r.kids
      ? h("button.of-world-outliner__caret", { type: "button", tabIndex: -1, "aria-hidden": "true", onclick: (e) => (e.stopPropagation(), setOpen(r.id, !open.has(r.id))) }, h("sl-icon", { name: open.has(r.id) || search.value ? "chevron-down" : "chevron-right" }))
      : h("span.of-world-outliner__caret");
    const row = h(
      "div.of-world-outliner__row",
      {
        role: "row",
        tabIndex: r.id === focusId ? 0 : -1,
        draggable: !ws.readOnly,
        "aria-level": String(r.depth + 1),
        "aria-setsize": String(r.setsize),
        "aria-posinset": String(r.pos),
        "aria-rowindex": String(i + 1),
        "aria-selected": String(sel.has(r.id)),
        ...(r.kids ? { "aria-expanded": String(open.has(r.id) || !!search.value) } : {}),
        "aria-label": `${name}, ${t(NODE_TYPES[n.type] || "Object")}${visible ? "" : `, ${t("hidden")}`}${locked ? `, ${t("locked")}` : ""}`,
        dataset: { id: r.id },
        style: { top: `${i * ROW_H}px`, paddingLeft: `${4 + r.depth * 14}px` },
      },
      h("div.of-world-outliner__label", { role: "gridcell" }, caret, h("sl-icon", { name: NODE_ICONS[n.type] || "box" }), label),
      toggle(visible ? t("Hide in the viewport") : t("Show in the viewport"), visible ? "eye" : "eye-slash", visible, () => ws.setHidden([r.id], visible)),
      toggle(locked ? t("Unlock") : t("Lock"), locked ? "lock" : "unlock", !locked, () => ws.setLocked([r.id], !locked)),
      toggle(rendered ? t("Leave out of renders") : t("Include in renders"), rendered ? "camera" : "camera-video-off", rendered, () => ws.apply({ op: "node.update", id: r.id, set: { render: !rendered } }, t("Render visibility"))),
    );
    row.classList.toggle("is-selected", sel.has(r.id));
    row.classList.toggle("is-active", ws.active === r.id);
    row.classList.toggle("is-hidden", !visible);
    row.addEventListener("click", (e) => {
      focusId = r.id;
      if (e.shiftKey) rangeTo(r.id);
      else if (e.ctrlKey || e.metaKey) ws.select([r.id], { toggle: true });
      else ws.select([r.id]);
    });
    row.addEventListener("dblclick", () => rename(r.id));
    row.addEventListener("dragstart", (e) => {
      dragIds = sel.has(r.id) ? ws.selection.slice() : [r.id];
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", dragIds.join(","));
    });
    row.addEventListener("dragover", (e) => {
      if (!dragIds || dragIds.some((id) => isInside(ws.model(), r.id, id))) return;
      e.preventDefault();
      row.classList.add("is-drop");
    });
    row.addEventListener("dragleave", () => row.classList.remove("is-drop"));
    row.addEventListener("drop", (e) => {
      e.preventDefault();
      e.stopPropagation();
      row.classList.remove("is-drop");
      if (dragIds) ws.parentNodes(dragIds, r.id);
      dragIds = null;
    });
    return row;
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
        return done(), ws.deleteSelection();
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
