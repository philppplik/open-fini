// The canvas for node graphs (docs/concepts/world-studio.md §7.6): links and grid on a 2D canvas, nodes as elements so
// that their controls and names work with the keyboard and screen readers. It knows nothing about materials; the host
// describes its node types and stores the graph. The editing rules are in ./model.js.
//
//   createNodeCanvas(host) → { el, render(), select(ids, { focus }), selection, frameAll(ids?), action(name), search(end?),
//                              arrange(), destroy() }
//   host = {
//     schema                         see ./model.js
//     graph() / readOnly()           the graph now, or null
//     edit(graph, label)             stores a new graph as one undo step
//     name(node) / socketName(id)    texts
//     control(node, input) → element | null     name and field of an unlinked input (null: just its name)
//     hidden(node, input) → boolean  rarely used inputs, behind “More”
//     picture(node) → element | null
//     problems(node) → [text]
//     library() → [{ label, items: [{ label, words?, make() → node without id }] }]
//     menu(x, y, items, label) / nodeItems(node) → more entries for a node's menu
//     onSelect(ids)? / announce(text)
//   }
// Pointer: drag a node, drag from socket to socket (into the empty canvas: search), box select, wheel zooms, middle
// button pans, Ctrl and the right button cuts links. Keys: arrows go from node to node, Enter into a node, Escape out;
// Space or Shift+A search, Delete, Shift+D, M mute, H collapse, Ctrl+J frame, Home everything, Alt+arrows move.
import { h, clamp } from "../../core/util.js";
import { t } from "../../i18n/index.js";
import * as M from "./model.js";

const DIR = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" };
const FIELDS = "input, select, textarea, [contenteditable]";
const INNER = "button, input, select, textarea, summary, [tabindex]";
let searches = 0; // makes the ids of the search lists unique

export function createNodeCanvas(host) {
  const { schema } = host;
  const canvas = h("canvas.of-nodes__links", { "aria-hidden": "true" });
  const layer = h("div.of-nodes__layer");
  const box = h("div.of-nodes__box", { hidden: true });
  const el = h("div.of-nodes", { tabIndex: 0, role: "application", "aria-roledescription": t("node editor"), "aria-label": t("Nodes") }, canvas, layer, box);

  let view = { x: 40, y: 40, k: 1 };
  let graph = null;
  let built = new Map(); // id → { el, node, key, w, h, spots: { "i:name" | "o:name": [x, y] } }
  let places = {}; // id → [x, y] (stored, or arranged until the first edit)
  let sel = new Set();
  let link = -1; // the selected link
  let active = null; // the node with the focus
  let drag = null;
  let fresh = true; // show everything at the first drawing
  let popup = null;
  let mouse = null;
  const open = new Set(); // nodes that show all inputs
  let frameId = 0;

  // ------------------------------------------------------------------------------------------ drawing
  const isFrame = (n) => n.type === schema.frame;
  const isDot = (n) => n.type === schema.reroute;
  const keyOf = (id) => graph.links.filter((l) => l[2] === id).map((l) => `${l[3]}<${l[0]}.${l[1]}`).join() + (open.has(id) ? "+" : "");
  const rects = () => Object.fromEntries([...built].map(([id, b]) => [id, [...(places[id] || [0, 0]), b.w, b.h]]));
  const nodeRects = () => Object.fromEntries(Object.entries(rects()).filter(([id]) => !isFrame(graph.nodes[id])));

  function render() {
    const next = host.graph();
    if (!next) return;
    const changed = next !== graph;
    graph = next;
    const old = document.activeElement?.closest?.(".of-node");
    const back = old && el.contains(old) ? { id: old.dataset.id, field: document.activeElement.dataset.field, label: document.activeElement.getAttribute("aria-label") } : null;
    let rebuilt = false;
    for (const [id, b] of built)
      if (!graph.nodes[id]) {
        sizes.unobserve(b.el);
        b.el.remove();
        built.delete(id);
        sel.delete(id);
      }
    for (const [id, node] of Object.entries(graph.nodes)) {
      const problems = host.problems(node);
      const key = `${keyOf(id)}|${problems.join("|")}|${host.readOnly()}`;
      const b = built.get(id);
      if (b && b.node === node && b.key === key) continue;
      const made = build(node, problems);
      rebuilt = true;
      if (b) {
        sizes.unobserve(b.el);
        b.el.replaceWith(made);
      } else layer.append(made);
      built.set(id, { el: made, node, key, w: b?.w || 0, h: b?.h || 0, spots: b?.spots || {} });
      sizes.observe(made);
      measure(id);
    }
    if (changed) link = -1;
    if (rebuilt || changed) place();
    marks();
    if (back && built.has(back.id) && !el.contains(document.activeElement)) {
      const n = built.get(back.id).el;
      activate(back.id);
      ([...n.querySelectorAll(INNER)].find((x) => (back.field ? x.dataset.field === back.field : back.label && x.getAttribute("aria-label") === back.label)) || n).focus({ preventScroll: true });
    }
    draw();
    if (fresh && el.clientWidth) {
      fresh = false;
      frameAll(null, 0.6);
    }
  }

  function measure(id) {
    const b = built.get(id);
    b.w = b.el.offsetWidth;
    b.h = b.el.offsetHeight;
    const r = b.el.getBoundingClientRect();
    const k = view.k || 1;
    b.spots = {};
    for (const s of b.el.querySelectorAll(".of-node__socket")) {
      const q = s.getBoundingClientRect();
      if (q.width) b.spots[s.dataset.end] = [(q.left + q.width / 2 - r.left) / k, (q.top + q.height / 2 - r.top) / k];
    }
  }
  const sizes = new ResizeObserver((list) => {
    for (const e of list) if (built.get(e.target.dataset.id)?.el === e.target) measure(e.target.dataset.id);
    if (graph && Object.values(graph.nodes).some((n) => !n.at)) place();
    draw();
  });

  function place() {
    const loose = Object.values(graph.nodes).some((n) => !Array.isArray(n.at));
    const from = loose ? M.arrange(graph, schema, Object.fromEntries([...built].map(([id, b]) => [id, [b.w, b.h]]))) : graph;
    places = Object.fromEntries(Object.entries(from.nodes).map(([id, n]) => [id, n.at || [0, 0]]));
    for (const [id, b] of built) b.el.style.transform = `translate(${places[id][0]}px, ${places[id][1]}px)`;
  }
  /** The graph with the places on screen written into it: what every edit starts from. */
  const placed = () => {
    if (Object.values(graph.nodes).every((n) => Array.isArray(n.at))) return graph;
    return { nodes: Object.fromEntries(Object.entries(graph.nodes).map(([id, n]) => [id, { ...n, at: places[id].slice() }])), links: graph.links };
  };

  function draw() {
    cancelAnimationFrame(frameId);
    frameId = requestAnimationFrame(paint);
  }
  const color = (type) => getComputedStyle(el).getPropertyValue(`--node-${type}`).trim() || "#999";
  function endOf(id, end) {
    const b = built.get(id);
    if (!b) return null;
    const [x, y] = places[id] || [0, 0];
    const s = b.spots[end] || [end[0] === "i" ? 0 : b.w, Math.min(b.h / 2, 14)];
    return [x + s[0], y + s[1]];
  }
  const ends = () => graph.links.map((l) => (graph.nodes[l[0]] && graph.nodes[l[2]] ? [endOf(l[0], `o:${l[1]}`), endOf(l[2], `i:${l[3]}`)] : null));
  function paint() {
    if (!graph) return;
    const dpr = window.devicePixelRatio || 1;
    const [w, hh] = [el.clientWidth, el.clientHeight];
    if (!w) return;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(hh * dpr)) (canvas.width = Math.round(w * dpr)), (canvas.height = Math.round(hh * dpr));
    layer.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.k})`;
    const step = 20 * view.k * (view.k < 0.5 ? 4 : 1);
    el.style.backgroundSize = `${step}px ${step}px`;
    el.style.backgroundPosition = `${view.x}px ${view.y}px`;
    const c = canvas.getContext("2d");
    c.setTransform(dpr * view.k, 0, 0, dpr * view.k, dpr * view.x, dpr * view.y);
    c.clearRect(-view.x / view.k, -view.y / view.k, w / view.k, hh / view.k);
    c.lineCap = "round";
    const stroke = (a, b, style, width, dash = []) => {
      const [p, q, r, s] = M.curve(a, b);
      c.beginPath();
      c.moveTo(...p);
      c.bezierCurveTo(...q, ...r, ...s);
      c.setLineDash(dash);
      c.strokeStyle = style;
      c.lineWidth = width;
      c.stroke();
    };
    const back = color("back");
    ends().forEach((e, i) => {
      if (!e || drag?.lifted === i) return;
      const l = graph.links[i];
      const type = schema.typeOf(graph, l[0], l[1]) || "any";
      const lit = i === link || sel.has(l[0]) || sel.has(l[2]);
      const bad = !!M.fits({ nodes: graph.nodes, links: graph.links.filter((x) => x !== l) }, schema, l);
      stroke(...e, back, lit ? 6 : 5);
      stroke(...e, bad ? color("bad") : i === link ? color("lit") : color(type), lit ? 3 : 2, bad || graph.nodes[l[0]].off ? [6, 6] : []);
    });
    if (drag?.kind === "link") {
      const a = endOf(drag.end.id, drag.end.output ? `o:${drag.end.output}` : `i:${drag.end.input}`);
      const b = drag.over ? endOf(drag.over.id, drag.over.end) : drag.at;
      if (a && b) stroke(...(drag.end.output ? [a, b] : [b, a]), color(drag.type), 2.5);
    }
    if (drag?.kind === "cut") {
      c.beginPath();
      c.setLineDash([5, 5]);
      c.moveTo(...drag.from);
      c.lineTo(...drag.at);
      c.strokeStyle = color("bad");
      c.lineWidth = 2 / view.k;
      c.stroke();
    }
    c.setLineDash([]);
  }

  // ------------------------------------------------------------------------------------------ nodes
  function build(node, problems) {
    const ro = host.readOnly();
    const name = host.name(node);
    const linked = new Map(graph.links.filter((l) => l[2] === node.id).map((l) => [l[3], l]));
    const base = { dataset: { id: node.id }, tabIndex: -1, role: "group" };
    if (isFrame(node)) {
      const [w, hh] = node.in?.size || [320, 220];
      return h("div.of-node.is-frame", { ...base, style: { width: `${w}px`, height: `${hh}px` }, "aria-label": t("Frame {name}", { name }) }, h("div.of-node__head", name), ro ? null : h("div.of-node__size", { "aria-hidden": "true" }));
    }
    const socket = (s, dir) => {
      const label = host.socketName(s.id);
      const l = linked.get(s.id);
      return h("button.of-node__socket", { type: "button", class: `is-${s.type}`, dataset: { end: `${dir}:${s.id}` }, disabled: ro, "aria-haspopup": "menu", title: label, "aria-label": dir === "o" ? t("Output {name}", { name: label }) : l ? t("Input {name}, connected to {node}", { name: label, node: graph.nodes[l[0]] ? host.name(graph.nodes[l[0]]) : l[0] }) : t("Input {name}, not connected", { name: label }) });
    };
    const inputs = schema.inputs(node);
    const outputs = schema.outputs(node);
    const typed = outputs.map((o) => ({ ...o, type: schema.typeOf(graph, node.id, o.id) || o.type }));
    if (isDot(node)) return h("div.of-node.is-dot", { ...base, class: node.off ? "is-off" : "", "aria-label": name }, socket({ ...inputs[0], type: typed[0].type }, "i"), socket(typed[0], "o"));
    const shown = inputs.filter((s) => open.has(node.id) || linked.has(s.id) || !host.hidden(node, s));
    const more = inputs.length - inputs.filter((s) => linked.has(s.id) || !host.hidden(node, s)).length;
    const row = (s) => {
      const field = linked.has(s.id) ? null : host.control(node, s);
      return h("div.of-node__row", { class: field?.classList.contains("is-block") ? "is-block" : "" }, s.linkable ? socket(s, "i") : null, field || h("span.of-node__label", host.socketName(s.id)));
    };
    const parts = node.min
      ? []
      : [
          problems.length ? h("div.of-node__problem", { role: "note" }, h("sl-icon", { name: "exclamation-triangle" }), h("span", problems[0])) : null,
          host.picture(node),
          ...typed.map((o) => h("div.of-node__row.is-out", h("span.of-node__label", host.socketName(o.id)), socket(o, "o"))),
          ...shown.map(row),
          more > 0 ? h("button.of-node__more", { type: "button", "aria-expanded": String(open.has(node.id)), onclick: () => ((open.has(node.id) ? open.delete(node.id) : open.add(node.id)), render()) }, open.has(node.id) ? t("Less") : t("More")) : null,
        ];
    const fold = h("button.of-node__fold", { type: "button", title: node.min ? t("Expand") : t("Collapse"), "aria-label": node.min ? t("Expand") : t("Collapse"), "aria-expanded": String(!node.min), disabled: ro, onclick: () => toggle("min", [node.id]) }, h("sl-icon", { name: node.min ? "chevron-right" : "chevron-down" }));
    const feeds = [...linked.values()].map((l) => `${host.socketName(l[3])}: ${graph.nodes[l[0]] ? host.name(graph.nodes[l[0]]) : l[0]}`);
    return h("div.of-node", { ...base, class: `is-group-${schema.group(node)}${node.off ? " is-off" : ""}${node.min ? " is-min" : ""}${problems.length ? " is-bad" : ""}`, "aria-label": [name, node.off ? t("muted") : "", problems[0], feeds.join(", ")].filter(Boolean).join(". ") }, h("div.of-node__head", fold, h("span", name)), ...parts);
  }

  function marks() {
    for (const [id, b] of built) {
      b.el.classList.toggle("is-selected", sel.has(id));
      const on = id === active;
      b.el.tabIndex = on ? 0 : -1;
      for (const x of b.el.querySelectorAll(INNER)) x.tabIndex = on ? 0 : -1;
    }
  }
  function activate(id) {
    if (active === id) return;
    active = id;
    marks();
  }
  function select(ids, { focus = false } = {}) {
    sel = new Set([...ids].filter((id) => graph?.nodes[id]));
    link = -1;
    const last = [...sel].pop();
    if (last) active = last;
    marks();
    draw();
    host.onSelect?.([...sel]);
    if (focus && last) focusNode(last);
  }
  function focusNode(id) {
    activate(id);
    built.get(id).el.focus({ preventScroll: true });
    reveal(id);
  }
  function reveal(id) {
    const [x, y, w, hh] = rects()[id];
    const [a, b] = [x * view.k + view.x, y * view.k + view.y];
    const pad = 16;
    const shift = (from, size, room) => (from < pad ? pad - from : from + size > room - pad ? Math.max(pad - from, room - pad - from - size) : 0);
    view = { ...view, x: view.x + shift(a, w * view.k, el.clientWidth), y: view.y + shift(b, hh * view.k, el.clientHeight) };
    draw();
  }
  /** `readable`: the smallest scale; the first look stays legible, the command shows everything. */
  function frameAll(ids = null, readable = 0.2) {
    const all = rects();
    const r = M.rectOf(ids?.length ? Object.fromEntries(ids.filter((id) => all[id]).map((id) => [id, all[id]])) : all);
    if (!r || !el.clientWidth) return;
    const k = clamp(Math.min((el.clientWidth - 48) / r[2], (el.clientHeight - 48) / r[3]), readable, 1);
    // what does not fit starts at its end: the result is the part to keep in sight
    view = { k, x: r[2] * k > el.clientWidth - 32 ? el.clientWidth - 24 - (r[0] + r[2]) * k : (el.clientWidth - r[2] * k) / 2 - r[0] * k, y: r[3] * k > el.clientHeight - 32 ? 16 - r[1] * k : (el.clientHeight - r[3] * k) / 2 - r[1] * k };
    draw();
  }

  // ------------------------------------------------------------------------------------------ edits
  function edit(next, label) {
    if (!next || host.readOnly()) return false;
    host.edit(next.nodes ? next : next.graph, label);
    return true;
  }
  const picked = () => (sel.size ? [...sel] : active && el.contains(document.activeElement) && document.activeElement !== el ? [active] : []);
  function toggle(key, ids) {
    const g = placed();
    const list = ids.filter((id) => g.nodes[id] && !isFrame(g.nodes[id]) && (key !== "off" || !schema.fixed(g.nodes[id])));
    if (!list.length) return false;
    const on = !list.every((id) => g.nodes[id][key]);
    const nodes = { ...g.nodes };
    for (const id of list) {
      const { [key]: _, ...rest } = nodes[id];
      nodes[id] = on ? { ...rest, [key]: true } : rest;
    }
    return edit({ nodes, links: g.links }, key === "off" ? (on ? t("Mute nodes") : t("Unmute nodes")) : on ? t("Collapse nodes") : t("Expand nodes"));
  }
  function add(item, where, end = null, on = null) {
    const g = placed();
    const id = schema.nextId(g);
    const node = { ...item.make(), id, at: where.map(Math.round) };
    let next = { nodes: { ...g.nodes, [id]: node }, links: g.links };
    if (end) {
      const s = M.socketFor(next, schema, node, end);
      if (s) next = M.connect(next, schema, end.output ? [end.id, end.output, id, s] : [id, s, end.id, end.input]) || next;
    } else if (on) next = M.insertOn(next, schema, id, on) || next;
    if (!edit(next, t("Add {name}", { name: t(item.label) }))) return;
    if (built.has(id)) {
      // a node that feeds a socket goes left of it
      select([id], { focus: true });
      host.announce(t("{name} added", { name: t(item.label) }));
    }
  }
  function action(name) {
    if (!graph) return false;
    const ids = picked();
    const g = placed();
    switch (name) {
      case "delete": {
        if (link >= 0) return edit(M.disconnect(g, [graph.links[link]]), t("Remove link"));
        const next = M.remove(g, schema, ids);
        if (!next) return false;
        const near = active && nodeRects()[active] ? ["left", "up", "down", "right"].map((d) => M.nearest(nodeRects(), active, d)).find((id) => id && next.nodes[id]) : null;
        edit(next, t("Delete nodes"));
        select([]);
        if (near) focusNode(near);
        else el.focus({ preventScroll: true });
        return true;
      }
      case "duplicate": {
        const r = M.duplicate(g, schema, ids);
        return !!r && edit(r.graph, t("Duplicate nodes")) && (select(r.ids, { focus: true }), true);
      }
      case "copy":
      case "cut": {
        const text = M.copy(g, schema, ids);
        if (!text) return false;
        clip = text;
        navigator.clipboard?.writeText(text).catch(() => {});
        host.announce(t("Copied"));
        return name === "cut" ? action("delete") : true;
      }
      case "paste":
        (navigator.clipboard?.readText?.() || Promise.resolve("")).catch(() => "").then((text) => {
          const r = M.paste(g, schema, text, mouse && el.matches(":hover") ? mouse : null) || M.paste(g, schema, clip);
          if (r && edit(r.graph, t("Paste nodes"))) select(r.ids, { focus: true });
        });
        return true;
      case "mute":
        return toggle("off", ids);
      case "collapse":
        return toggle("min", ids);
      case "all":
        return select(sel.size === Object.keys(graph.nodes).length ? [] : Object.keys(graph.nodes)), true;
      case "frame": {
        const r = M.frame(g, schema, ids, rects());
        return !!r && edit(r.graph, t("Add frame")) && (select([r.id]), true);
      }
      case "arrange":
        return edit(M.arrange(g, schema, Object.fromEntries([...built].map(([id, b]) => [id, [b.w, b.h]]))), t("Arrange nodes")) && (frameAll(), true);
      case "home":
        return frameAll(), true;
      case "view":
        return frameAll(ids), true;
    }
    return false;
  }
  let clip = "";

  // ------------------------------------------------------------------------------------------ pointer
  const toGraph = (e) => {
    const r = el.getBoundingClientRect();
    return [(e.clientX - r.left - view.x) / view.k, (e.clientY - r.top - view.y) / view.k];
  };
  const endFrom = (id, end) => (end[0] === "o" ? { id, output: end.slice(2) } : { id, input: end.slice(2) });
  /** The socket near the pointer that the dragged link fits. */
  function socketAt(p, end, g) {
    let best = null;
    let min = 26 / view.k;
    for (const [id, b] of built)
      for (const [key] of Object.entries(b.spots)) {
        if ((key[0] === "o") === !!end.output || id === end.id) continue;
        const [x, y] = endOf(id, key);
        const d = Math.hypot(x - p[0], y - p[1]);
        const name = key.slice(2);
        if (d < min && !M.fits(g, schema, end.output ? [end.id, end.output, id, name] : [id, name, end.id, end.input])) (min = d), (best = { id, end: key });
      }
    if (best) return best;
    // over the body of a node: its first socket that fits
    const hit = Object.entries(nodeRects()).find(([id, r]) => id !== end.id && p[0] > r[0] && p[0] < r[0] + r[2] && p[1] > r[1] && p[1] < r[1] + r[3])?.[0];
    const s = hit && M.socketFor(g, schema, graph.nodes[hit], end);
    return s ? { id: hit, end: `${end.output ? "i" : "o"}:${s}` } : null;
  }

  el.addEventListener("pointerdown", (e) => {
    if (popup && !popup.el.contains(e.target)) closeSearch();
    if (popup?.el.contains(e.target) || !graph) return;
    const p = toGraph(e);
    const nodeEl = e.target.closest(".of-node");
    const id = nodeEl?.dataset.id;
    const start = (d) => {
      drag = { ...d, from: p, at: p, sx: e.clientX, sy: e.clientY };
      el.setPointerCapture(e.pointerId);
      e.preventDefault();
    };
    if (e.button === 1) return start({ kind: "pan", view });
    if (e.button === 2) return e.ctrlKey && !host.readOnly() ? start({ kind: "cut" }) : undefined;
    if (e.button) return;
    const socket = e.target.closest(".of-node__socket");
    if (socket && !host.readOnly()) {
      activate(id);
      socket.focus({ preventScroll: true });
      const g = placed();
      const at = graph.links.findIndex((l) => l[2] === id && `i:${l[3]}` === socket.dataset.end);
      // a connected input gives its link away
      const end = at >= 0 ? { id: graph.links[at][0], output: graph.links[at][1] } : endFrom(id, socket.dataset.end);
      const type = end.output ? schema.typeOf(graph, end.id, end.output) : schema.inputs(graph.nodes[id]).find((s) => s.id === end.input).type;
      return start({ kind: "link", end, type: type || "any", lifted: -1, held: at, socket, id, graph: at >= 0 ? M.disconnect(g, [graph.links[at]]) : g });
    }
    if (e.target.closest(FIELDS) || (nodeEl && e.target.closest("button, summary, canvas.is-live, .of-node__scrub, .of-gradient-editor"))) return void (id && !sel.has(id) && select([id]));
    if (nodeEl) {
      if (e.shiftKey || e.ctrlKey) {
        const next = new Set(sel);
        next.has(id) ? next.delete(id) : next.add(id);
        select(next);
      } else if (!sel.has(id)) select([id]);
      activate(id);
      nodeEl.focus({ preventScroll: true });
      if (host.readOnly()) return;
      if (e.target.closest(".of-node__size")) return start({ kind: "size", id, size: graph.nodes[id].in?.size || [320, 220] });
      const all = rects();
      const ids = new Set(sel);
      for (const k of sel) if (isFrame(graph.nodes[k])) for (const x of M.inFrame(k, all)) ids.add(x);
      return start({ kind: "move", ids: [...ids], click: id });
    }
    el.focus({ preventScroll: true });
    if (e.pointerType === "touch" || e.altKey) return start({ kind: "pan", view });
    const hit = M.hitLink(ends(), p, 7 / view.k);
    if (hit >= 0) {
      select([]);
      link = hit;
      return draw();
    }
    start({ kind: "box", keep: e.shiftKey ? [...sel] : [] });
  });

  el.addEventListener("pointermove", (e) => {
    mouse = toGraph(e);
    if (!drag) return;
    drag.at = mouse;
    const [dx, dy] = [mouse[0] - drag.from[0], mouse[1] - drag.from[1]];
    const far = Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) > 4;
    drag.moved ||= far;
    if (!drag.moved) return;
    if (drag.kind === "pan") view = { ...drag.view, x: drag.view.x + e.clientX - drag.sx, y: drag.view.y + e.clientY - drag.sy };
    if (drag.kind === "move")
      for (const id of drag.ids) {
        const n = graph.nodes[id].at || places[id];
        drag.home ||= Object.fromEntries(drag.ids.map((k) => [k, places[k].slice()]));
        places[id] = [Math.round((drag.home[id] || n)[0] + dx), Math.round((drag.home[id] || n)[1] + dy)];
        built.get(id).el.style.transform = `translate(${places[id][0]}px, ${places[id][1]}px)`;
      }
    if (drag.kind === "size") {
      drag.next = [Math.max(120, Math.round(drag.size[0] + dx)), Math.max(80, Math.round(drag.size[1] + dy))];
      Object.assign(built.get(drag.id).el.style, { width: `${drag.next[0]}px`, height: `${drag.next[1]}px` });
    }
    if (drag.kind === "link") {
      drag.lifted = drag.held;
      drag.over = socketAt(mouse, drag.end, drag.graph);
      for (const s of layer.querySelectorAll(".of-node__socket.is-over")) s.classList.remove("is-over");
      if (drag.over) built.get(drag.over.id).el.querySelector(`[data-end="${CSS.escape(drag.over.end)}"]`)?.classList.add("is-over");
    }
    if (drag.kind === "box") {
      const r = [Math.min(drag.from[0], mouse[0]), Math.min(drag.from[1], mouse[1]), Math.abs(dx), Math.abs(dy)];
      box.hidden = false;
      Object.assign(box.style, { left: `${r[0] * view.k + view.x}px`, top: `${r[1] * view.k + view.y}px`, width: `${r[2] * view.k}px`, height: `${r[3] * view.k}px` });
      const hit = M.inRect(nodeRects(), r);
      sel = new Set([...drag.keep, ...hit]);
      marks();
    }
    draw();
  });

  function endDrag(e, cancel = false) {
    const d = drag;
    drag = null;
    if (!d) return;
    box.hidden = true;
    for (const s of layer.querySelectorAll(".of-node__socket.is-over")) s.classList.remove("is-over");
    if (cancel) {
      place();
      render();
      if (d.kind === "size") Object.assign(built.get(d.id).el.style, { width: `${d.size[0]}px`, height: `${d.size[1]}px` });
      return draw();
    }
    if (d.kind === "move") {
      if (!d.moved) return void (sel.size > 1 && !e.shiftKey && !e.ctrlKey && select([d.click]));
      const [dx, dy] = [places[d.click][0] - d.home[d.click][0], places[d.click][1] - d.home[d.click][1]];
      const moved = places;
      places = { ...places, ...d.home };
      const g = placed();
      places = moved;
      let next = M.move(g, d.ids, dx, dy);
      if (!next) return place(), draw();
      // a single loose node dropped on a link goes between
      if (d.ids.length === 1) {
        const all = ends();
        const r = rects()[d.click];
        const hit = M.hitLink(all.map((x, i) => (graph.links[i].includes(d.click) ? null : x)), [r[0] + r[2] / 2, r[1] + Math.min(r[3] / 2, 40)], 24);
        if (hit >= 0) next = M.insertOn(next, schema, d.click, graph.links[hit]) || next;
      }
      edit(next, t("Move nodes"));
    } else if (d.kind === "size" && d.next) {
      const g = placed();
      edit({ nodes: { ...g.nodes, [d.id]: { ...g.nodes[d.id], in: { ...g.nodes[d.id].in, size: d.next } } }, links: g.links }, t("Resize frame"));
    } else if (d.kind === "link") {
      if (!d.moved) return openSocket(d.id, d.socket);
      if (d.over) {
        const n = d.over.end.slice(2);
        edit(M.connect(d.graph, schema, d.end.output ? [d.end.id, d.end.output, d.over.id, n] : [d.over.id, n, d.end.id, d.end.input]), t("Connect nodes")) || draw();
      } else if (d.held >= 0) edit(d.graph, t("Remove link"));
      else openSearch({ at: d.at, end: d.end });
    } else if (d.kind === "cut") {
      const hit = M.crossed(ends(), d.from, d.at);
      if (hit.length) edit(M.disconnect(placed(), hit.map((i) => graph.links[i])), t("Cut links"));
      else if (!d.moved) nodeMenu(e);
    } else if (d.kind === "box") {
      if (!d.moved) select(d.keep);
      else select([...sel]);
    }
    draw();
  }
  el.addEventListener("pointerup", (e) => endDrag(e));
  el.addEventListener("pointercancel", (e) => endDrag(e, true));

  el.addEventListener(
    "wheel",
    (e) => {
      if (popup?.el.contains(e.target)) return;
      e.preventDefault();
      // a trackpad moves the canvas, a mouse wheel (and pinching) zooms
      if (!e.ctrlKey && (e.shiftKey || e.deltaX || (e.deltaMode === 0 && Math.abs(e.deltaY) < 40))) view = { ...view, x: view.x - (e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX), y: view.y - (e.shiftKey ? 0 : e.deltaY) };
      else {
        const r = el.getBoundingClientRect();
        zoom(Math.exp(-clamp(e.deltaMode ? e.deltaY * 30 : e.deltaY, -120, 120) * 0.0018), e.clientX - r.left, e.clientY - r.top);
      }
      draw();
    },
    { passive: false }
  );
  function zoom(by, x = el.clientWidth / 2, y = el.clientHeight / 2) {
    const k = clamp(view.k * by, 0.2, 2);
    view = { k, x: x - ((x - view.x) / view.k) * k, y: y - ((y - view.y) / view.k) * k };
    draw();
  }

  // ------------------------------------------------------------------------------------------ menus
  el.addEventListener("contextmenu", (e) => {
    if (e.target.closest(FIELDS)) return;
    e.preventDefault();
    e.stopPropagation();
    if (!e.ctrlKey) nodeMenu(e);
  });
  function nodeMenu(e) {
    const r = el.getBoundingClientRect();
    const id = e.target.closest?.(".of-node")?.dataset.id || (e.button !== 2 ? active : null);
    const at = e.clientX ? [e.clientX, e.clientY] : [r.left + 60, r.top + 60];
    const ro = host.readOnly();
    const spot = e.clientX ? toGraph(e) : null;
    if (id && graph.nodes[id]) {
      if (!sel.has(id)) select([id]);
      const node = graph.nodes[id];
      const fixed = schema.fixed(node);
      return host.menu(at[0], at[1], [
        { label: t("Duplicate"), icon: "copy", shortcut: "Shift+D", disabled: ro || fixed, run: () => action("duplicate") },
        { label: t("Copy"), shortcut: "Mod+C", disabled: fixed, run: () => action("copy") },
        { label: t("Mute"), shortcut: "M", checked: !!node.off, disabled: ro || fixed, run: () => action("mute") },
        { label: t("Collapse"), shortcut: "H", checked: !!node.min, disabled: ro, run: () => action("collapse") },
        { label: t("Rename…"), disabled: ro, run: () => rename(id) },
        { label: t("Frame around the selection"), shortcut: "Mod+J", disabled: ro, run: () => action("frame") },
        ...host.nodeItems(node),
        "-",
        { label: t("Delete"), icon: "trash", shortcut: "Delete", disabled: ro || fixed, run: () => action("delete") },
      ], t("Node {name}", { name: host.name(node) }));
    }
    host.menu(at[0], at[1], [
      { label: t("Add node…"), icon: "plus-lg", shortcut: "Shift+A", disabled: ro, run: () => openSearch({ at: spot }) },
      { label: t("Paste"), shortcut: "Mod+V", disabled: ro, run: () => action("paste") },
      { label: t("Select all"), shortcut: "Mod+A", run: () => action("all") },
      "-",
      { label: t("Arrange"), icon: "diagram-3", disabled: ro, run: () => action("arrange") },
      { label: t("Show everything"), shortcut: "Home", run: () => action("home") },
    ], t("Nodes"));
  }
  function rename(id) {
    const node = graph.nodes[id];
    const head = built.get(id).el.querySelector(".of-node__head");
    const input = h("input.of-node__rename", { type: "text", maxLength: 80, value: host.name(node), "aria-label": t("Name") });
    let done = false;
    const end = (keep) => {
      if (done) return;
      done = true;
      const v = input.value.trim();
      const g = placed();
      const old = g.nodes[id];
      let next = null;
      if (keep && v !== host.name(node)) {
        if (isFrame(node)) next = { ...old, in: { ...old.in, title: v } };
        else {
          const { name: _, ...rest } = old;
          next = v ? { ...rest, name: v } : rest;
        }
      }
      input.remove();
      if (next) edit({ nodes: { ...g.nodes, [id]: next }, links: g.links }, t("Rename node"));
      focusNode(id);
    };
    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") end(true);
      if (e.key === "Escape") end(false);
    });
    input.addEventListener("blur", () => end(true));
    head.append(input);
    input.select();
    input.focus();
  }
  el.addEventListener("dblclick", (e) => {
    const id = e.target.closest(".of-node__head")?.closest(".of-node").dataset.id;
    if (id && !e.target.closest("button, input") && !host.readOnly()) rename(id);
  });

  /** What a socket can connect to, as a menu: the way without dragging. */
  function openSocket(id, socket) {
    const end = endFrom(id, socket.dataset.end);
    const g = placed();
    const items = [];
    const mine = graph.links.filter((l) => (end.output ? l[0] === id && l[1] === end.output : l[2] === id && l[3] === end.input));
    const list = Object.values(graph.nodes).flatMap((n) => (end.output ? schema.inputs(n).filter((s) => s.linkable) : schema.outputs(n)).map((s) => ({ n, l: end.output ? [id, end.output, n.id, s.id] : [n.id, s.id, id, end.input], s })));
    for (const { n, l, s } of list) if (n.id !== id && !M.fits(g, schema, l)) items.push({ label: `${host.name(n)} ▸ ${host.socketName(s.id)}`, checked: mine.some((x) => x.join() === l.join()), run: () => edit(M.connect(g, schema, l), t("Connect nodes")) });
    const r = socket.getBoundingClientRect();
    host.menu(r.right + 4, r.top, [
      { label: t("Add node…"), icon: "plus-lg", run: () => openSearch({ at: null, end }) },
      ...(mine.length ? [{ label: t("Remove link"), icon: "x-lg", run: () => edit(M.disconnect(g, mine), t("Remove link")) }] : []),
      ...(items.length ? ["-", ...items.slice(0, 40)] : []),
    ], t("Connect {name}", { name: host.socketName(socket.dataset.end.slice(2)) }));
  }

  // ------------------------------------------------------------------------------------------ search
  function closeSearch(focus = false) {
    popup?.el.remove();
    popup = null;
    if (focus) (active && built.get(active)?.el ? built.get(active).el : el).focus({ preventScroll: true });
  }
  /** `at`: where the node goes (graph units; null: a free place), `end`: the socket it connects to. */
  function openSearch({ at = null, end = null } = {}) {
    closeSearch();
    if (!graph || host.readOnly()) return;
    const on = link >= 0 && !end ? graph.links[link] : null;
    if (!at && end) {
      const [x, y] = endOf(end.id, end.output ? `o:${end.output}` : `i:${end.input}`);
      at = [x + (end.output ? 80 : -270), y - 40];
    }
    at ||= [(el.clientWidth / 2 - view.x) / view.k - 90, (el.clientHeight / 2 - view.y) / view.k - 60];
    const groups = host
      .library()
      .map((g) => ({ label: g.label, items: g.items.filter((it) => !end || M.socketFor(graph, schema, { ...it.make(), id: " new" }, end)) }))
      .filter((g) => g.items.length);
    const uid = `of-nodes-${++searches}`;
    const list = h("div.of-nodes__results", { role: "listbox", id: uid, "aria-label": t("Nodes") });
    const input = h("input", { type: "text", placeholder: t("Search nodes"), "aria-label": t("Search nodes"), role: "combobox", "aria-expanded": "true", "aria-controls": uid, "aria-autocomplete": "list" });
    let rows = [];
    let cur = 0;
    const mark = () => {
      rows.forEach((r, i) => r.el.setAttribute("aria-selected", String(i === cur)));
      if (rows[cur]) input.setAttribute("aria-activedescendant", rows[cur].el.id);
      rows[cur]?.el.scrollIntoView({ block: "nearest" });
    };
    const run = (item) => {
      closeSearch();
      add(item, at, end, on);
    };
    const fill = () => {
      const q = input.value.trim().toLowerCase();
      rows = [];
      cur = 0;
      const kids = [];
      for (const g of groups) {
        const hit = g.items.filter((it) => !q || `${it.label} ${it.words || ""} ${g.label}`.toLowerCase().includes(q));
        if (!hit.length) continue;
        kids.push(h("div.of-nodes__group", { role: "presentation" }, g.label));
        for (const it of hit) {
          const row = h("div.of-nodes__result", { role: "option", id: `${uid}-${rows.length}`, onpointerdown: (e) => (e.preventDefault(), e.stopPropagation()), onclick: () => run(it) }, it.label);
          rows.push({ el: row, it });
          kids.push(row);
        }
      }
      // names that start with the text come first when choosing with Enter
      const start = q ? rows.findIndex((r) => r.it.label.toLowerCase().startsWith(q)) : 0;
      cur = Math.max(0, start);
      list.replaceChildren(...(kids.length ? kids : [h("p", t("No node fits."))]));
      mark();
    };
    input.addEventListener("input", fill);
    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        cur = (cur + (e.key === "ArrowDown" ? 1 : -1) + rows.length) % (rows.length || 1);
        mark();
      } else if (e.key === "Enter" && rows[cur]) {
        e.preventDefault();
        run(rows[cur].it);
      } else if (e.key === "Escape" || e.key === "Tab") {
        e.preventDefault();
        closeSearch(true);
      }
    });
    const pop = h("div.of-nodes__search", { role: "dialog", "aria-label": t("Add node") }, input, list);
    popup = { el: pop };
    el.append(pop);
    fill();
    const [x, y] = [at[0] * view.k + view.x, at[1] * view.k + view.y];
    pop.style.left = `${clamp(x, 8, Math.max(8, el.clientWidth - 248))}px`;
    pop.style.top = `${clamp(y, 8, Math.max(8, el.clientHeight - pop.offsetHeight - 8))}px`;
    input.focus({ preventScroll: true });
  }

  // ------------------------------------------------------------------------------------------ keys
  el.addEventListener("focusin", (e) => {
    const id = e.target.closest(".of-node")?.dataset.id;
    if (id) activate(id);
  });
  el.addEventListener("keydown", (e) => {
    if (popup?.el.contains(e.target) || !graph) return;
    const mod = e.ctrlKey || e.metaKey;
    const field = e.target.matches(FIELDS);
    const inside = e.target !== el && !e.target.classList.contains("of-node");
    const stop = () => (e.preventDefault(), e.stopPropagation(), true);
    if (e.key === "Escape") {
      if (drag) return stop(), endDrag(e, true);
      if (inside) return stop(), focusNode(active);
      if (sel.size || link >= 0) return stop(), select([]);
      return;
    }
    if (field) return void (mod && ["z", "y"].includes(e.key.toLowerCase()) ? null : e.stopPropagation());
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const socket = e.target.classList.contains("of-node__socket") ? e.target : null;
    if (socket && (key === "Enter" || key === " ")) return stop(), openSocket(active, socket);
    if (inside && (key === "Enter" || key === " ")) return e.stopPropagation();
    if (DIR[key] && !mod) {
      stop();
      if (inside && !e.altKey) {
        // up and down go through the sockets and fields of a node
        const all = [...built.get(active).el.querySelectorAll(INNER)].filter((x) => x.offsetParent);
        const i = all.indexOf(e.target) + (key === "ArrowDown" || key === "ArrowRight" ? 1 : -1);
        return all[clamp(i, 0, all.length - 1)].focus();
      }
      if (e.altKey) {
        const step = e.shiftKey ? 50 : 10;
        const [dx, dy] = { left: [-step, 0], right: [step, 0], up: [0, -step], down: [0, step] }[DIR[key]];
        return void (picked().length && edit(M.move(placed(), picked(), dx, dy), t("Move nodes")));
      }
      const all = nodeRects();
      const next = active && all[active] ? M.nearest(all, active, DIR[key]) : Object.keys(all)[0];
      if (next) select(e.shiftKey ? [...sel, next] : [next], { focus: true });
      return;
    }
    if (key === "Enter" && active) return stop(), built.get(active)?.el.querySelector(INNER)?.focus();
    if ((key === " " && !mod) || (key === "a" && e.shiftKey && !mod)) return stop(), openSearch({ at: el.matches(":hover") ? mouse : null });
    if (key === "ContextMenu" || (key === "F10" && e.shiftKey)) return stop(), nodeMenu({ target: active && document.activeElement !== el ? built.get(active).el : el, button: 2 });
    if (key === "F2" && active && !host.readOnly()) return stop(), rename(active);
    if (key === "+" || key === "=" || key === "-") return stop(), zoom(key === "-" ? 0.8 : 1.25);
    const name = mod ? { c: "copy", x: "cut", v: "paste", a: "all", d: "duplicate", j: "frame" }[key] : e.shiftKey ? { d: "duplicate" }[key] : { Delete: "delete", Backspace: "delete", x: "delete", m: "mute", h: "collapse", a: "all", Home: "home", f: "view", ".": "view" }[key];
    if (name) return stop(), void action(name);
    // single letters are tools of the viewport; here they do nothing
    if (!mod && e.key.length === 1) e.stopPropagation();
  });

  const room = new ResizeObserver(() => (fresh ? render() : draw()));
  room.observe(el);
  return {
    el,
    render,
    select,
    get selection() {
      return [...sel];
    },
    frameAll,
    action,
    arrange: () => action("arrange"),
    /** Another graph: forget the view of the last one. */
    reset() {
      for (const b of built.values()) b.el.remove();
      built = new Map();
      graph = null;
      sel = new Set();
      active = null;
      fresh = true;
      open.clear();
      closeSearch();
      render();
    },
    /** Opens the search; `end` = { id, input } or { id, output } connects what is chosen. */
    search: (end = null) => openSearch({ end }),
    destroy() {
      cancelAnimationFrame(frameId);
      sizes.disconnect();
      room.disconnect();
      el.remove();
    },
  };
}
