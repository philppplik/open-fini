// The node editor of the World Studio: the material of the panel as a graph (docs/world-studio.md ▸ Nodes), on the
// generic canvas of ui/nodes/. Loaded when somebody opens it (“Edit as nodes”), below the viewport.
//
//   createMaterialEditor(ws, { onClose }) → { el, open(materialId, { node?, input? }), material, action(name), destroy() }
//   materialSchema            how ui/nodes/model.js reads material graphs
import { h } from "../../core/util.js";
import { t } from "../../i18n/index.js";
import { showContextMenu } from "../../ui/menus.js";
import { createNodeCanvas } from "../../ui/nodes/view.js";
import { constant, convertible, linkable, outputNode, outputType } from "../../engine/world/material/graph.js";
import { GROUPS, NODES, inputsOf, nodeType } from "../../engine/world/material/nodes/index.js";
import { graphUpdate, nextNodeId } from "../../engine/world/material/edit.js";
import { linearToSrgb } from "../../engine/world/tonemap.js";
import { runJob } from "../../core/workers/index.js";
import { choiceName, GROUP_NAMES, NODE_NAMES, nodeName, problemText, socketName } from "./labels.js";
import { IMAGE_ACCEPT, imagesFor, importImage, isImageFile, thumb } from "./images.js";
import { ballCanvas } from "./thumbs.js";

const inGraph = (graph) => ({ graph });
export const materialSchema = {
  frame: "util.frame",
  reroute: "util.reroute",
  inputs: (node) => inputsOf(node).map(([id, d]) => ({ id, type: d.type, linkable: linkable(d), def: d })),
  outputs: (node) => Object.entries(nodeType(node.type)?.outputs || {}).map(([id, type]) => ({ id, type })),
  typeOf: (graph, id, output) => outputType(inGraph(graph), id, output),
  convertible,
  fixed: (node) => node.type.startsWith("output."),
  group: (node) => nodeType(node.type)?.group || (node.type.startsWith("output.") ? "output" : "util"),
  nextId: (graph) => nextNodeId(inGraph(graph)),
};

const hexOf = (v) => `#${v.map((x) => Math.round(Math.min(1, Math.max(0, linearToSrgb(x))) * 255).toString(16).padStart(2, "0")).join("")}`;
const BINDS = { object: "object", uv: "uv", world: "world" };
/** Inputs of the output node that most materials leave alone. */
const COMMON = new Set(["baseColor", "metallic", "roughness", "normal", "alpha", "emissive", "emissiveStrength", "transmission", "height", "color", "steps", "matcap"]);
/** Fine tuning of the other nodes: behind “More” while it has its default. */
const FINE = new Set(["gain", "lacunarity", "seed", "outLow", "outHigh", "gamma", "clamp", "distance", "smooth", "profile", "jitter", "octaves", "warp", "metric", "projection", "rotation", "offset", "detail"]);
const PICTURES = new Set(["texture", "noise"]);
const hasPicture = (node) => PICTURES.has(nodeType(node.type)?.group) || ["color.mix", "color.ramp", "color.adjust", "color.levels", "math.remap"].includes(node.type);

export function createMaterialEditor(ws, { onClose = () => {} } = {}) {
  let id = null;
  let shown = null; // the graph object on screen
  let wrapped = null; // what the canvas got for it
  const ball = ballCanvas(96);
  const pictures = new Map(); // node id → { el, key }
  const mat = () => ws.model().materials[id] || null;
  const ro = () => ws.readOnly;

  const node = (nodeId) => mat()?.graph.nodes[nodeId];
  const set = (nodeId, name, v) => ({ op: "material.update", id, set: { [`graph.nodes.${nodeId}.in.${name}`]: v } });
  const live = (op) => {
    const r = ws.preview(op);
    if (r) ball.draw(r.model.materials[id], r.model);
  };
  const done = (op, label) => {
    ws.preview(null);
    ws.apply(op, label);
  };

  // --------------------------------------------------------------------------------------- fields in nodes
  function number(n, name, d, value, at = null) {
    const int = d.type === "int" || d.step === 1;
    const step = d.step || (int ? 1 : 0.01);
    const label = at === null ? socketName(name) : `${socketName(name)} ${"XYZW"[at]}`;
    const whole = (v) => (at === null ? v : constant(d, node(n.id)?.in?.[name]).map((x, k) => (k === at ? v : x)));
    const fit = (v) => Math.min(d.max ?? Infinity, Math.max(d.min ?? -Infinity, int ? Math.round(v) : Math.round(v * 1e4) / 1e4));
    const input = h("input.of-node__num", { type: "number", step: String(step), value: String(Math.round(value * 1000) / 1000), "aria-label": label, title: d.unit || "", disabled: ro(), dataset: { field: `${name}${at ?? ""}` } });
    input.addEventListener("change", () => input.value !== "" && Number.isFinite(Number(input.value)) && done(set(n.id, name, whole(fit(Number(input.value)))), label));
    return { input, label, scrub: (el) => scrub(el, value, d, fit, (v) => ((input.value = String(v)), live(set(n.id, name, whole(v)))), (v) => done(set(n.id, name, whole(v)), label)) };
  }
  /** Dragging a name sideways changes its value. */
  function scrub(el, value, d, fit, onLive, onDone) {
    if (ro()) return el;
    el.classList.add("of-node__scrub");
    el.title = t("Drag sideways to change the value");
    el.addEventListener("pointerdown", (e) => {
      if (e.button) return;
      e.preventDefault();
      e.stopPropagation();
      el.setPointerCapture(e.pointerId);
      const range = Math.min(d.soft ?? (Number.isFinite(d.max) ? d.max : 10), 100) - Math.max(d.min ?? 0, -100);
      let v = value;
      const move = (m) => {
        const next = fit(value + ((m.clientX - e.clientX) / 200) * (range || 1) * (m.shiftKey ? 0.1 : 1));
        if (next !== v) onLive((v = next));
      };
      const end = () => {
        el.removeEventListener("pointermove", move);
        el.removeEventListener("pointerup", end);
        el.removeEventListener("pointercancel", end);
        if (v !== value) onDone(v);
      };
      el.addEventListener("pointermove", move);
      el.addEventListener("pointerup", end);
      el.addEventListener("pointercancel", end);
    });
    return el;
  }
  const line = (label, ...fields) => h("div.of-node__field", h("span.of-node__label", label), ...fields);

  function control(n, s) {
    const d = s.def;
    const name = s.id;
    const label = socketName(name);
    const raw = n.in?.[name];
    const v = constant(d, name === "image" && raw === undefined ? n.in?.texture : raw);
    const base = { "aria-label": label, disabled: ro(), dataset: { field: name } };
    if (d.link || v === null) return d.type === "image" ? imageField(n, name, v) : null; // a constant would mean nothing
    switch (d.type) {
      case "float":
      case "int": {
        const f = number(n, name, d, v);
        return h("div.of-node__field", f.scrub(h("span.of-node__label", label)), f.input);
      }
      case "color": {
        const input = h("input.of-node__color", { ...base, type: "color", value: hexOf(v) });
        input.addEventListener("input", () => live(set(n.id, name, input.value)));
        input.addEventListener("change", () => done(set(n.id, name, input.value), label));
        return line(label, input);
      }
      case "bool": {
        const input = h("input", { ...base, type: "checkbox", checked: v });
        input.addEventListener("change", () => done(set(n.id, name, input.checked), label));
        return line(label, input);
      }
      case "enum":
        return line(label, choice(base, d.of.map((x) => [x, choiceName(x)]), v, (x) => done(set(n.id, name, x), label)));
      case "vec2":
      case "vec3":
      case "vec4": {
        if (v.bind) return line(label, choice(base, d.bind.map((x) => [BINDS[x], x === "uv" ? t("UV map") : x === "object" ? t("Object position") : t("World position")]), v.bind, (x) => done(set(n.id, name, { bind: x }), label)));
        const el = h("div.of-node__field.is-block", h("span.of-node__label", label));
        const row = h("div.of-node__vec");
        v.forEach((x, k) => {
          const f = number(n, name, d, x, k);
          row.append(h("label", f.scrub(h("span", { "aria-hidden": "true" }, "XYZW"[k])), f.input));
        });
        el.append(row);
        return el;
      }
      case "gradient":
        return gradientField(n, name, v, label);
      case "mesh":
        return meshField(n, name, v, label);
      default:
        return null;
    }
  }
  function choice(base, options, value, onPick) {
    const el = h("select.of-node__select", base, ...options.map(([v, l]) => h("option", { value: v, selected: v === value }, l)));
    el.addEventListener("change", () => onPick(el.value));
    return el;
  }
  const open = new Set(); // gradient editors that are open
  function gradientField(n, name, g, label) {
    const key = `${n.id}.${name}`;
    const bar = h("button.of-node__ramp", { type: "button", disabled: ro(), "aria-expanded": String(open.has(key)), "aria-label": t("Edit the gradient"), title: t("Edit the gradient"), dataset: { field: name } }, h("span", { style: { background: `linear-gradient(90deg, ${g.stops.map((s) => `${s.color} ${s.o * 100}%`).join(", ")})` } }));
    const place = h("div.of-node__editor", { hidden: true });
    const show = async () => {
      const { gradientEditor } = await import("../../ui/gradient-editor.js");
      const wrap = (x) => ({ gradient: { stops: x.stops, ...(x.steps ? { steps: x.steps } : {}), ...(x.spread ? { spread: x.spread } : {}), ...(x.space ? { space: x.space } : {}) } });
      place.replaceChildren(gradientEditor({ value: g, compact: true, onInput: (x) => live(set(n.id, name, wrap(x))), onChange: (x) => done(set(n.id, name, wrap(x)), label) }).el);
      place.hidden = false;
    };
    if (open.has(key)) show();
    bar.addEventListener("click", () => {
      const on = !open.has(key);
      on ? open.add(key) : open.delete(key);
      bar.setAttribute("aria-expanded", String(on));
      on ? show() : (place.hidden = true);
    });
    return h("div.of-node__field.is-block", bar, place);
  }
  /** The colors of a mesh gradient at its corners; the full mesh is edited in Vector and Layout. */
  function meshField(n, name, m, label) {
    const last = (r, c) => r * (m.cols + 1) + c;
    const corners = [[last(0, 0), t("Top left")], [last(0, m.cols), t("Top right")], [last(m.rows, 0), t("Bottom left")], [last(m.rows, m.cols), t("Bottom right")]];
    const change = (i, color) => ({ mesh: { ...m, points: m.points.map((p, k) => (k === i ? { ...p, color } : p)) } });
    return h("div.of-node__field.is-block", h("span.of-node__label", label), h("div.of-node__corners", ...corners.map(([i, text]) => {
      const input = h("input.of-node__color", { type: "color", value: m.points[i].color.slice(0, 7), "aria-label": text, title: text, disabled: ro(), dataset: { field: `${name}${i}` } });
      input.addEventListener("input", () => live(set(n.id, name, change(i, input.value))));
      input.addEventListener("change", () => done(set(n.id, name, change(i, input.value)), label));
      return input;
    })));
  }
  function imageField(n, name, tex) {
    const m = ws.model();
    const use = async (file) => {
      try {
        const color = n.type !== "texture.normal" && !feedsData(n.id);
        const r = await importImage(ws, file, { srgb: color });
        if (node(n.id)) ws.apply({ op: "batch", ops: [...r.ops, set(n.id, name, { tex: r.texture })] }, t("Image"));
      } catch (err) {
        ws.app.toast(err.message, "warning", 5000);
      }
    };
    const pick = () => {
      const input = h("input", { type: "file", accept: IMAGE_ACCEPT, style: { display: "none" } });
      input.addEventListener("change", () => (input.files?.[0] && use(input.files[0]), input.remove()));
      input.addEventListener("cancel", () => input.remove());
      document.body.append(input);
      input.click();
    };
    const title = m.textures[tex]?.name || t("Choose an image…");
    const btn = h("button.of-node__image", { type: "button", title, disabled: ro(), "aria-haspopup": "menu", dataset: { field: name } }, tex && m.textures[tex] ? thumb(m, tex, 32) : h("sl-icon", { name: "image" }), h("span", title));
    btn.addEventListener("click", () => {
      const r = btn.getBoundingClientRect();
      showContextMenu(ws.app, r.left, r.bottom + 2, [{ label: t("Image from file…"), icon: "image", run: pick }, ...(m.textures[tex] ? [{ label: t("Edit in Pixel Studio"), icon: "brush", run: () => ws.editTexture(tex) }] : []), "-", ...Object.values(m.textures).slice(0, 30).map((x) => ({ label: x.name || x.id, checked: x.id === tex, run: () => done(set(n.id, name, { tex: x.id }), t("Image")) }))], { label: t("Image") });
    });
    btn.addEventListener("dragover", (e) => (e.preventDefault(), e.stopPropagation()));
    btn.addEventListener("drop", (e) => {
      const f = [...e.dataTransfer.files].find(isImageFile);
      e.preventDefault();
      e.stopPropagation();
      if (f) use(f);
    });
    return h("div.of-node__field.is-block", btn);
  }
  /** Is a node read as data (roughness, height) and not as a color? Then its image is not converted. */
  function feedsData(nodeId) {
    const links = mat().graph.links.filter((l) => l[0] === nodeId);
    return links.length > 0 && links.every((l) => ["float", "normal"].includes(nodeType(node(l[2]).type)?.inputs[l[3]]?.type));
  }

  // --------------------------------------------------------------------------------------- pictures
  /** Everything a node's picture depends on. */
  function upstream(graph, from) {
    const seen = new Set();
    const queue = [from];
    while (queue.length) {
      const x = queue.pop();
      if (seen.has(x)) continue;
      seen.add(x);
      for (const l of graph.links) if (l[2] === x) queue.push(l[0]);
    }
    return seen;
  }
  function drawPicture(n) {
    const m = mat();
    const socket = Object.keys(nodeType(n.type).outputs)[0];
    const ids = [...upstream(m.graph, n.id)];
    const links = m.graph.links.filter((l) => ids.includes(l[0]) && ids.includes(l[2]));
    const nodes = Object.fromEntries(ids.filter((k) => m.graph.nodes[k]).map((k) => [k, m.graph.nodes[k]]));
    const key = JSON.stringify([Object.values(nodes).map(({ at: _a, name: _n, min: _m, show: _s, ...x }) => x), links]);
    const p = pictures.get(n.id) || { el: h("canvas.of-node__picture", { width: 128, height: 128, "aria-hidden": "true" }) };
    pictures.set(n.id, p);
    if (p.key !== key) {
      p.key = key;
      const part = { ...m, graph: { nodes, links } };
      imagesFor(ws.model(), { graph: { nodes: { ...nodes, " o": { id: " o", type: "output.pbr" } }, links: [...links, [n.id, socket, " o", "baseColor"]] } })
        .then((images) => runJob("world.flat", { material: part, id: n.id, socket, size: 128, images }))
        .then((img) => img && p.key === key && p.el.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0))
        .catch(() => {});
    }
    return p.el;
  }
  function picture(n) {
    if (n.type.startsWith("output.")) return h("div.of-node__ball", ball.el);
    return hasPicture(n) ? drawPicture(n) : null;
  }

  // --------------------------------------------------------------------------------------- the canvas
  const items = (type) => ({ label: t(NODE_NAMES[type] || type), words: `${NODE_NAMES[type] || ""} ${type}`, make: () => ({ type, in: {} }) });
  /** Often used variants under names people search for. */
  const more = {
    math: [["math.calc", "add"], ["math.calc", "multiply"], ["math.calc", "power"]],
    color: [["color.mix", "multiply"], ["color.mix", "overlay"]],
  };
  const library = () =>
    GROUPS.map((g) => ({
      label: t(GROUP_NAMES[g]),
      items: [
        ...Object.keys(NODES).filter((k) => NODES[k].group === g).map(items),
        ...(more[g] || []).map(([type, op]) => ({ label: `${t(NODE_NAMES[type])}: ${choiceName(op)}`, words: op, make: () => ({ type, in: { [type === "math.calc" ? "op" : "blend"]: op } }) })),
      ],
    }));

  const canvas = createNodeCanvas({
    schema: materialSchema,
    graph: () => mat()?.graph || null,
    readOnly: ro,
    edit(graph, label) {
      const m = mat();
      if (!m) return;
      const op = graphUpdate(m, graph);
      ws.preview(null);
      if (op.set || op.unset) ws.apply(op, label);
    },
    name: nodeName,
    socketName,
    control,
    hidden: (n, s) => n.in?.[s.id] === undefined && (n.type.startsWith("output.") ? !COMMON.has(s.id) : FINE.has(s.id)),
    picture,
    problems: (n) => (ws.view.materialProblems(id) || []).filter((p) => p.node === n.id).map(problemText),
    library,
    menu: (x, y, list, label) => showContextMenu(ws.app, x, y, list, { label }),
    nodeItems(n) {
      const list = inputsOf(n).filter(([k, d]) => ["float", "int", "color", "enum", "bool", "gradient", "vec2"].includes(d.type) && !d.link && !mat().graph.links.some((l) => l[2] === n.id && l[3] === k));
      if (!list.length || n.type.startsWith("output.")) return [];
      const now = n.show || [];
      return [{
        label: t("Offer in the material panel"),
        disabled: ro(),
        items: list.map(([k]) => ({
          label: socketName(k),
          checked: now.includes(k),
          run: () => {
            const next = now.includes(k) ? now.filter((x) => x !== k) : [...now, k];
            ws.apply({ op: "material.update", id, ...(next.length ? { set: { [`graph.nodes.${n.id}.show`]: next } } : { unset: [`graph.nodes.${n.id}.show`] }) }, t("Offer in the material panel"));
          },
        })),
      }];
    },
    announce: ws.announce,
  });

  const title = h("select.of-world__select", { "aria-label": t("Material") });
  title.addEventListener("change", () => openMaterial(title.value));
  const tool = (icon, label, run, extra = {}) => h("button.of-world__btn", { type: "button", title: label, "aria-label": label, onclick: run, ...extra }, h("sl-icon", { name: icon }), extra.text ? h("span", extra.text) : null);
  const addBtn = h("button.of-world__btn.is-text", { type: "button", title: t("Add node (Shift+A)"), onclick: () => canvas.search() }, h("sl-icon", { name: "plus-lg" }), t("Add node"));
  const bake = h("button.of-world__btn.is-text", { type: "button", title: t("Turn this material into images"), onclick: () => ws.bakeMaterial(id) }, h("sl-icon", { name: "images" }), t("Bake…"));
  const bar = h("div.of-world__bar", { role: "toolbar", "aria-label": t("Node editor") }, title, addBtn, tool("diagram-3", t("Arrange"), () => canvas.arrange()), tool("aspect-ratio", t("Show everything (Home)"), () => canvas.frameAll()), h("div.of-world__spacer"), bake, tool("x-lg", t("Close the node editor"), () => onClose()));
  const el = h("section.of-world__nodes", { "aria-label": t("Node editor") }, bar, canvas.el);

  function render() {
    const m = mat();
    if (!m) return id && onClose();
    const list = Object.values(ws.model().materials);
    const key = JSON.stringify(list.map((x) => [x.id, x.name]));
    if (wrapped !== key + id) {
      wrapped = key + id;
      title.replaceChildren(...list.map((x) => h("option", { value: x.id, selected: x.id === id }, x.name || x.id)));
    }
    addBtn.disabled = ro();
    if (shown !== m) ball.draw(m, ws.model());
    shown = m;
    canvas.render();
    for (const n of Object.values(m.graph.nodes)) if (hasPicture(n) && !n.min && nodeType(n.type)) drawPicture(n);
  }
  function openMaterial(next, { node: at = null, input = null } = {}) {
    if (next !== id) {
      id = next;
      pictures.clear();
      open.clear();
      render();
      canvas.reset();
    } else render();
    const out = mat() && outputNode(mat());
    requestAnimationFrame(() => {
      if (at) canvas.select([at], { focus: true });
      else if (input && out) canvas.search({ id: out.id, input });
      else canvas.el.focus({ preventScroll: true });
    });
  }
  const off = ws.on("change", render);
  return {
    el,
    open: openMaterial,
    render,
    canvas,
    get material() {
      return id;
    },
    destroy() {
      off();
      canvas.destroy();
      el.remove();
    },
  };
}
