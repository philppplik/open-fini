// The Material tab of the Properties panel (docs/world-studio.md ▸ Materials): the simple way to a material. A picture
// that follows every change, the usual values, an image per value by drop or choice, the controls a starter material
// offers, and the starters themselves. Everything here edits the material's graph (engine/world/material/edit.js);
// “Edit as nodes” shows the same graph as nodes, and the values that no node drives stay editable here.
//
//   createMaterialPanel(ws) → { build(model, node, repaint) → elements }
//   createGallery(ws, { size? }) → element      the starter materials (also in the Assets panel): click or drag
//   applyPreset(ws, id, targets?) / newMaterial(ws)
import { h } from "../../core/util.js";
import { t, N_ } from "../../i18n/index.js";
import { showContextMenu } from "../../ui/menus.js";
import { materialDefaults } from "../../engine/world/schema.js";
import { newId, ID_PREFIX } from "../../engine/world/ids.js";
import { outputNode, constant, graphLinks } from "../../engine/world/material/graph.js";
import { nodeType } from "../../engine/world/material/nodes/index.js";
import { findPresets, materialSources, presetMaterial } from "../../engine/world/material/presets.js";
import { IMAGE_SLOTS, assign, linkImage, pinned, setInput, setTiling, slotOf, tiling, unlink, users } from "../../engine/world/material/edit.js";
import { linearToSrgb } from "../../engine/world/tonemap.js";
import { isMoving } from "../../engine/world/material/graph.js";
import { animatedTargets, isAnimatable } from "../../engine/world/evaluate.js";
import { section, selectField, checkField, textField, button, note, keyed } from "../panels/form.js";
import { choiceName, nodeName, presetName, problemText, socketName } from "./labels.js";
import { IMAGE_ACCEPT, importImage, isImageFile, thumb } from "./images.js";
import { ballCanvas, presetBall } from "./thumbs.js";

export const PRESET_TYPE = "application/x-ofini-material";
const GROUPS = { basic: N_("Basic"), metal: N_("Metal"), glass: N_("Glass"), wood: N_("Wood"), stone: N_("Stone"), ground: N_("Ground and water"), built: N_("Built"), soft: N_("Fabric and leather"), special: N_("Special"), moving: N_("Moving") };

const editIds = (m) => new Set([...Object.keys(m.materials), ...Object.keys(m.nodes), ...Object.keys(m.meshes)]);
const meshes = (ws) => ws.selection.filter((id) => ["mesh", "instance", "shape3d"].includes(ws.model().nodes[id]?.type));
/** Solid and wireframe shading show no materials: the first look at one switches to the material preview. */
function reveal(ws) {
  if (ws.shading === "solid" || ws.shading === "wireframe") ws.setShading("material");
}

/** Gives the selection (faces in edit mode, else objects) a material that `ops` create or that exists. */
export function give(ws, id, label, ops = [], { targets = null, slot = 0 } = {}) {
  let ok;
  if (ws.edit && !targets) ok = ws.edit.assignMaterial(id, label, ops);
  else {
    const ids = targets || meshes(ws);
    if (!ids.length) return ws.app.toast(t("Select an object first."), "primary", 3000), false;
    const list = [...ops, ...assign(ws.model(), ids, id, slot)];
    ok = list.length ? !!ws.apply({ op: "batch", ops: list }, label) : true;
  }
  if (ok) reveal(ws);
  return ok;
}

export function applyPreset(ws, preset, targets = null, slot = 0) {
  if (ws.readOnly) return false;
  const p = materialSources().flatMap((s) => s.list()).find((x) => x.id === preset);
  if (!p) return false;
  const name = presetName(preset);
  const m = ws.model();
  // the same untouched starter once more is the same material
  const fields = presetMaterial(preset, name) || { ...structuredClone(p.material), name };
  const same = Object.values(m.materials).find((x) => x.name === name && JSON.stringify(x.graph) === JSON.stringify(fields.graph) && x.model === fields.model);
  const id = same?.id || newId(ID_PREFIX.material, editIds(m));
  const ok = give(ws, id, t("Material {name}", { name }), same ? [] : [{ op: "material.create", id, fields }], { targets, slot });
  if (ok) ws.announce(t("{name} material", { name }));
  if (ok) showMovement(ws, fields);
  return ok;
}

/** A moving starter shows what it does, unless the person asked for less motion or something is animated already. */
function showMovement(ws, material) {
  if (!isMoving(material) || ws.animation.playing || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const m = ws.project.model;
  if (animatedTargets(m).length || m.timeline?.markers?.length) return;
  ws.animation.play();
}

export function newMaterial(ws, slot = 0, fields = null) {
  const id = newId(ID_PREFIX.material, editIds(ws.model()));
  return give(ws, id, t("New material"), [{ op: "material.create", id, fields: fields || materialDefaults("pbr", { name: t("Material"), baseColor: "#cccccc" }) }], { slot }) && id;
}

export function createGallery(ws, { size = 52, onPick = (id) => applyPreset(ws, id) } = {}) {
  const el = h("div.of-world-gallery");
  const sections = [];
  const none = h("p.of-world-form__note", { hidden: true, role: "status" }, t("No material fits."));
  const search = h("input.of-world-gallery__search", { type: "search", placeholder: t("Search materials"), "aria-label": t("Search materials") });
  search.addEventListener("input", () => {
    let any = false;
    for (const s of sections) {
      const hit = new Set(findPresets(search.value, "", (p) => `${presetName(p.id)} ${s.title}`, s.list).map((p) => p.id));
      for (const b of s.grid.children) b.hidden = !hit.has(b.dataset.preset);
      s.head.hidden = s.grid.hidden = !hit.size;
      any ||= !!hit.size;
    }
    none.hidden = any;
  });
  search.addEventListener("keydown", (e) => e.stopPropagation());
  el.append(search, none);
  for (const source of materialSources()) {
    const byGroup = Map.groupBy ? Map.groupBy(source.list(), (p) => p.group) : source.list().reduce((m, p) => m.set(p.group, [...(m.get(p.group) || []), p]), new Map());
    for (const [group, list] of byGroup) {
      const title = t(GROUPS[group] || group);
      const head = h("h5", title);
      const grid = h(
          "div.of-world-gallery__grid",
          { role: "group", "aria-label": title },
          ...list.map((p) =>
            h(
              "button.of-world-gallery__item",
              { type: "button", title: presetName(p.id), draggable: !ws.readOnly, disabled: ws.readOnly, dataset: { preset: p.id }, onclick: () => onPick(p.id), ondragstart: (e) => (e.dataTransfer.setData(PRESET_TYPE, p.id), (e.dataTransfer.effectAllowed = "copy")) },
              presetBall(p, size),
              h("span", presetName(p.id))
            )
          )
        );
      sections.push({ title, list, head, grid });
      el.append(head, grid);
    }
  }
  return el;
}

const hexOf = (v) => (typeof v === "string" ? v : `#${v.map((x) => Math.round(Math.min(1, Math.max(0, linearToSrgb(x))) * 255).toString(16).padStart(2, "0")).join("")}`);

export function createMaterialPanel(ws) {
  let slot = 0;
  let last = null; // the object the slot belongs to
  let galleryOpen = false;
  let moreOpen = false;
  let gallery = null;
  const ball = ballCanvas(88);
  const ro = () => ws.readOnly;

  /** Shows an operation in the viewport and in the picture without recording it. */
  function preview(id, op) {
    const r = ws.preview(op);
    if (r) ball.draw(r.model.materials[id], r.model);
  }
  const commit = (op, label) => {
    ws.preview(null);
    if (op) ws.apply(op, label);
  };

  /** A slider with its number; it shows live while dragging and is one step when let go. */
  function slider(label, value, d, { live, done, extra = null, disabled = false }) {
    const int = d.type === "int" || d.step === 1;
    const hi = d.soft ?? (Number.isFinite(d.max) ? d.max : Math.max(1, Math.abs(value) * 2));
    const lo = d.min !== undefined && d.min > -1e3 ? (d.soft && d.min < 0 ? -d.soft : d.min) : -hi;
    const step = d.step || (int ? 1 : hi - lo > 20 ? 0.1 : hi - lo > 2 ? 0.01 : 0.005);
    const show = (v) => String(Math.round(v * 1000) / 1000);
    const range = h("input.of-world-slider__range", { type: "range", min: String(lo), max: String(Math.max(hi, value)), step: String(step), value: String(value), "aria-label": label, disabled });
    const num = h("input.of-world-form__num", { type: "number", step: String(step), min: d.min !== undefined ? String(d.min) : null, max: d.max !== undefined ? String(d.max) : null, value: show(value), "aria-label": label, title: d.unit || "", disabled });
    const fit = (v) => Math.min(d.max ?? Infinity, Math.max(d.min ?? -Infinity, int ? Math.round(v) : v));
    range.addEventListener("input", () => {
      num.value = show(Number(range.value));
      live(fit(Number(range.value)));
    });
    range.addEventListener("change", () => done(fit(Number(range.value))));
    num.addEventListener("change", () => Number.isFinite(Number(num.value)) && num.value !== "" && done(fit(Number(num.value))));
    for (const el of [range, num]) el.addEventListener("keydown", (e) => e.stopPropagation());
    return h("div.of-world-slot", { role: "group", "aria-label": label }, h("span.of-world-slot__label", label), h("span.of-world-slot__value", range, num), extra);
  }
  function color(label, value, { live, done, extra = null, disabled = false }) {
    const input = h("input.of-world-form__color", { type: "color", value: hexOf(value), "aria-label": label, disabled });
    input.addEventListener("input", () => live(input.value));
    input.addEventListener("change", () => done(input.value));
    return h("div.of-world-slot", { role: "group", "aria-label": label }, h("span.of-world-slot__label", label), h("span.of-world-slot__value", input), extra);
  }

  function pickImage(run) {
    const input = h("input", { type: "file", accept: IMAGE_ACCEPT, style: { display: "none" } });
    input.addEventListener("change", () => (input.files?.[0] && run(input.files[0]), input.remove()));
    input.addEventListener("cancel", () => input.remove());
    document.body.append(input);
    input.click();
  }
  async function setImage(mat, input, file) {
    try {
      const { ops, texture, alpha } = await importImage(ws, file, { srgb: !!IMAGE_SLOTS[input].srgb });
      const now = ws.model().materials[mat.id];
      if (now && ws.apply({ op: "batch", ops: [...ops, linkImage(now, input, texture, { alpha })] }, t("Texture for {name}", { name: socketName(input) }))) {
        reveal(ws);
        ws.announce(t("{image} is now the texture for {name}", { image: file.name, name: socketName(input) }));
      }
    } catch (err) {
      ws.app.toast(err.message, "warning", 5000);
    }
  }

  /** The button at the end of a value: an image for it, or what drives it now. */
  function source(m, mat, input) {
    const s = slotOf(mat, input);
    const name = socketName(input);
    const off = () => commit(unlink(mat, input), t("Remove texture"));
    if (s.kind === "nodes") {
      const from = mat.graph.nodes[s.from[0]];
      return h("span.of-world-slot__driven", h("button.of-world-slot__chip", { type: "button", title: t("{name} comes from the node “{node}”. Click to edit the nodes.", { name, node: nodeName(from) }), disabled: !ws.openNodes, onclick: () => ws.openNodes(mat.id, from.id) }, h("sl-icon", { name: "diagram-3" }), h("span", nodeName(from))), h("button.of-world-form__icon", { type: "button", title: t("Use a plain value"), "aria-label": t("{name}: use a plain value", { name }), disabled: ro(), onclick: off }, h("sl-icon", { name: "x-lg" })));
    }
    const existing = Object.values(m.textures);
    const choose = (e) => {
      const items = [
        { label: t("Image from file…"), icon: "image", run: () => pickImage((f) => setImage(mat, input, f)) },
        ...(existing.length ? ["-", ...existing.slice(0, 12).map((x) => ({ label: x.name || x.id, icon: "file-earmark-image", checked: x.id === s.texture, run: () => commit(linkImage(mat, input, x.id), t("Texture for {name}", { name })) }))] : []),
        ...(ws.openNodes ? ["-", { label: t("Pattern with nodes…"), icon: "diagram-3", run: () => ws.openNodes(mat.id, null, input) }] : []),
        ...(s.kind === "image" ? ["-", ...(m.textures[s.texture] ? [{ label: t("Edit in Pixel Studio"), icon: "brush", run: () => ws.editTexture(s.texture) }] : []), { label: t("Remove texture"), icon: "x-lg", run: off }] : []),
      ];
      const r = e.currentTarget.getBoundingClientRect();
      showContextMenu(ws.app, r.left, r.bottom + 2, items, { label: t("Texture for {name}", { name }) });
    };
    const has = s.kind === "image";
    return h("button.of-world-slot__tex", { type: "button", class: has ? "is-set" : "", disabled: ro(), title: has ? t("Texture for {name}: {image}. Click to change it, or drop an image.", { name, image: m.textures[s.texture]?.name || t("missing") }) : t("Add a texture for {name}: click, or drop an image here", { name }), "aria-label": t("Texture for {name}", { name }), "aria-haspopup": "menu", onclick: choose }, has && s.texture ? thumb(m, s.texture, 40) : h("sl-icon", { name: has ? "exclamation-triangle" : "image" }));
  }

  /** The diamond that sets a key, for values that can be animated. */
  function diamond(el, mat, id, name, d) {
    const paths = d.type === "float" ? [`${id}.in.${name}`] : [0, 1, 2, 3].map((c) => `${id}.in.${name}.${c}`);
    const list = paths.filter((p) => isAnimatable("material", mat, p));
    return list.length ? keyed(ws, el, "material", mat, list) : el;
  }
  /** One input of the output node with its texture. */
  function value(m, mat, input, { label = socketName(input), tex = true } = {}) {
    const out = outputNode(mat);
    const d = nodeType(out.type).inputs[input];
    if (!d) return null;
    const s = slotOf(mat, input);
    const extra = tex && IMAGE_SLOTS[input] ? source(m, mat, input) : null;
    const o = { live: (v) => preview(mat.id, setInput(mat, input, v)), done: (v) => commit(setInput(mat, input, v), label), extra, disabled: ro() };
    let el;
    if (s.kind !== "value" || d.type === "normal") el = h("div.of-world-slot", { role: "group", "aria-label": label }, h("span.of-world-slot__label", label), h("span.of-world-slot__value", s.kind === "image" ? strength(mat, s) || h("span.of-world-slot__from", ws.model().textures[s.texture]?.name || "") : s.kind === "value" ? h("span.of-world-slot__from", t("None")) : null), extra);
    else if (d.type === "color") el = color(label, constant(d, out.in?.[input]), o);
    else el = slider(label, constant(d, out.in?.[input]), d, o);
    if (tex && IMAGE_SLOTS[input] && !ro()) dropZone(el, (f) => setImage(mat, input, f));
    return diamond(el, mat, out.id, input, d);
  }
  /** The strength of a normal map sits in its node. */
  function strength(mat, s) {
    const node = mat.graph.nodes[s.from[0]];
    if (node.type !== "texture.normal") return null;
    return graphControl(mat, node, "strength", nodeType(node.type).inputs.strength).querySelector(".of-world-slot__value");
  }
  function dropZone(el, run) {
    const over = (e) => [...(e.dataTransfer?.items || [])].some((x) => x.kind === "file");
    el.addEventListener("dragover", (e) => {
      if (!over(e)) return;
      e.preventDefault();
      e.stopPropagation();
      el.classList.add("is-drop");
    });
    el.addEventListener("dragleave", () => el.classList.remove("is-drop"));
    el.addEventListener("drop", (e) => {
      el.classList.remove("is-drop");
      const f = [...(e.dataTransfer?.files || [])].find(isImageFile);
      if (!over(e) && !f) return;
      e.preventDefault();
      e.stopPropagation();
      if (f) run(f);
      else ws.app.toast(t("Drop a PNG, JPEG, WebP or AVIF image."), "primary", 3000);
    });
  }

  /** A constant of a graph node as a control (what a starter material offers). */
  function graphControl(mat, node, name, d) {
    const path = `graph.nodes.${node.id}.in.${name}`;
    const op = (v) => ({ op: "material.update", id: mat.id, set: { [path]: v } });
    const label = name.length === 1 ? `${nodeName(node)} ${socketName(name)}` : socketName(name); // “Mix colors A”
    const o = { live: (v) => preview(mat.id, op(v)), done: (v) => commit(op(v), label), disabled: ro() };
    const v = constant(d, node.in?.[name]);
    if (nodeType(node.type).time && name === "amount") o.extra = h("button.of-world-slot__tex.is-set", { type: "button", title: t("Play or pause (Space)"), "aria-label": t("Play or pause (Space)"), onclick: () => ws.animation.toggle() }, h("sl-icon", { name: "anim-play", library: "of" }));
    if (d.type === "color") return diamond(color(label, v, o), mat, node.id, name, d);
    if (d.type === "float" || d.type === "int") return diamond(slider(label, v, d, o), mat, node.id, name, d);
    if (d.type === "enum") return selectField(label, v, d.of.map((x) => ({ value: x, label: choiceName(x) })), (x) => commit(op(x), label), { disabled: ro() });
    if (d.type === "bool") return checkField(label, v, (x) => commit(op(x), label), { disabled: ro() });
    if (d.type === "gradient") return gradientRow(label, v, op, o);
    if (d.type === "vec2") return h("div", ...["from", "to"].map((k, i) => slider(i ? t("{name}, to", { name: label }) : t("{name}, from", { name: label }), v[i], { type: "float", min: -1000, soft: 1 }, { ...o, live: (x) => o.live(v.map((y, j) => (j === i ? x : y))), done: (x) => o.done(v.map((y, j) => (j === i ? x : y))) })));
    return null;
  }
  function gradientRow(label, g, op, o) {
    const bar = h("span.of-world-slot__ramp", { style: { background: `linear-gradient(90deg, ${g.stops.map((s) => `${s.color} ${s.o * 100}%`).join(", ")})` } });
    const box = h("div.of-world-slot__editor", { hidden: true });
    const btn = h("button.of-world-slot__rampbtn", { type: "button", "aria-expanded": "false", "aria-label": t("Edit the gradient"), title: t("Edit the gradient"), disabled: ro() }, bar);
    btn.addEventListener("click", async () => {
      if (box.firstChild) {
        box.hidden = !box.hidden;
        return btn.setAttribute("aria-expanded", String(!box.hidden));
      }
      const { gradientEditor } = await import("../../ui/gradient-editor.js");
      const wrap = (x) => ({ gradient: { stops: x.stops, ...(x.steps ? { steps: x.steps } : {}), ...(x.spread ? { spread: x.spread } : {}), ...(x.space ? { space: x.space } : {}) } });
      box.append(gradientEditor({ value: g, compact: true, onInput: (x) => o.live(wrap(x)), onChange: (x) => o.done(wrap(x)) }).el);
      box.hidden = false;
      btn.setAttribute("aria-expanded", "true");
    });
    return h("div", h("div.of-world-slot", { role: "group", "aria-label": label }, h("span.of-world-slot__label", label), h("span.of-world-slot__value", btn)), box);
  }

  // ------------------------------------------------------------------------------------------- the tab
  function build(m, n) {
    if (last !== n.id) (last = n.id), (slot = 0);
    const mats = Array.isArray(n.mats) ? n.mats : [];
    slot = Math.min(slot, Math.max(0, mats.length - 1));
    if (ws.edit) followFace(mats);
    const mat = m.materials[mats[slot]] || null;
    return [slotList(m, n, mats), head(m, n, mat), ...(mat ? fields(m, mat) : []), starters(!mat)].filter(Boolean);
  }
  let followed = null;
  /** In edit mode the slot of the active face is the one to look at. */
  function followFace(mats) {
    const s = ws.edit.session;
    if (followed === s.sel) return;
    followed = s.sel;
    const f = s.faces()[0];
    if (f !== undefined && s.mesh.faceMat[f] < Math.max(1, mats.length)) slot = s.mesh.faceMat[f];
  }

  function slotList(m, n, mats) {
    if (mats.length < 2) return null;
    const pick = (i) => {
      slot = i;
      repaint();
    };
    return section(
      t("Materials of this object"),
      h(
        "div.of-world-slots",
        { role: "listbox", "aria-label": t("Materials of this object") },
        ...mats.map((id, i) => {
          const mat = m.materials[id];
          const pic = ballCanvas(22);
          if (mat) pic.draw(mat, m);
          return h("button.of-world-slots__row", { type: "button", role: "option", "aria-selected": String(i === slot), onclick: () => pick(i) }, pic.el, h("span", mat?.name || t("Default material")));
        })
      )
    );
  }

  function head(m, n, mat) {
    const faces = ws.edit ? ws.edit.session.faces().length : 0;
    const options = [{ value: "", label: t("Default material") }, ...Object.values(m.materials).map((x) => ({ value: x.id, label: x.name || x.id }))];
    const setSlot = (v) => {
      if (v) return give(ws, v, t("Material"), [], { targets: ws.edit ? [n.id] : meshes(ws), slot });
      const mats = (n.mats || []).slice();
      mats[slot] = null;
      while (mats.length && !mats[mats.length - 1]) mats.pop();
      ws.apply({ op: "node.update", id: n.id, set: { mats } }, t("Material"));
    };
    const count = mat ? users(m, mat.id).length : 0;
    if (mat) ball.draw(mat, m);
    return section(
      t("Material"),
      mat
        ? h(
            "div.of-world-mathead",
            ball.el,
            h(
              "div",
              textField(t("Name"), mat.name, (v) => v.trim() && ws.apply({ op: "material.update", id: mat.id, set: { name: v.trim().slice(0, 200) } }, t("Rename material")), { disabled: ro() }),
              ws.openNodes && h("button.of-world-form__button.is-wide", { type: "button", title: t("Shows this material as a graph of nodes, for patterns and mixtures of your own"), onclick: () => ws.openNodes(mat.id) }, h("sl-icon", { name: "diagram-3" }), t("Edit as nodes"))
            )
          )
        : note(t("This object has the plain default material. Pick a starter below, or make a new one.")),
      selectField(t("Use"), mat?.id || "", options, setSlot, { disabled: ro() }),
      ws.edit && mat ? h("div.of-world-form__buttons", button(faces ? t("Assign to {n, plural, one {# face} other {# faces}}", { n: faces }) : t("Assign to selected faces"), "check-lg", () => give(ws, mat.id, t("Assign material")), { disabled: ro() || !faces })) : null,
      h(
        "div.of-world-form__buttons",
        button(ws.edit && faces ? t("New for the faces") : t("New"), "plus-lg", () => newMaterial(ws, slot), { disabled: ro() }),
        count > 1 ? button(t("Make its own copy"), "copy", () => copy(m, n, mat), { disabled: ro() }) : null
      ),
      count > 1 ? note(t("{n} objects use this material; a change shows on all of them.", { n: count })) : null
    );
  }
  function copy(m, n, mat) {
    const id = newId(ID_PREFIX.material, editIds(m));
    const { id: _id, anim: _anim, time: _time, ...rest } = structuredClone(mat);
    ws.apply({ op: "batch", ops: [{ op: "material.create", id, fields: { ...rest, name: t("{name} copy", { name: mat.name }) } }, ...assign(m, [n.id], id, slot)] }, t("Copy material"));
  }

  function fields(m, mat) {
    const out = outputNode(mat);
    if (!out || !nodeType(out.type)) return [note(t("This material cannot be edited here."))];
    const v = (name, o) => value(m, mat, name, o);
    const problems = ws.view.materialProblems(mat.id);
    const pins = pinned(mat);
    const links = graphLinks(mat);
    const glowing = links.has(`${out.id}.emissive`) || constant(nodeType(out.type).inputs.emissive || { type: "color", def: "#000000" }, out.in?.emissive).some((x) => x > 0);
    const set = (k, x, label) => ws.apply({ op: "material.update", id: mat.id, set: { [k]: x } }, label);
    const n = tiling(mat);
    const tiles = n === null ? null : slider(t("Image repeats"), n, { type: "float", min: 0.01, max: 1000, soft: 10, step: 0.05 }, { live: (x) => preview(mat.id, setTiling(mat, x)), done: (x) => commit(setTiling(mat, x), t("Image repeats")), disabled: ro() });
    const pbr = out.type === "output.pbr";
    const more = h(
      "details.of-world-more",
      { open: moreOpen, ontoggle: (e) => (moreOpen = e.target.open) },
      h("summary", t("More")),
      ...(pbr ? [v("occlusion", { label: t("Occlusion (from an image)") }), v("clearcoat"), v("clearcoatRoughness"), v("sheenColor"), v("specular"), v("ior"), v("thickness"), v("iridescence")] : [v("steps")]),
      checkField(t("Show both sides"), mat.side === "double", (x) => set("side", x ? "double" : "front", t("Show both sides")), { disabled: ro() }),
      selectField(t("Transparency"), mat.blend || "opaque", [{ value: "opaque", label: t("Opaque") }, { value: "mask", label: t("Cut out") }, { value: "blend", label: t("Blend") }, { value: "add", label: t("Add light") }], (x) => set("blend", x, t("Transparency")), { disabled: ro() })
    );
    return [
      problems.length ? h("div.of-world-problems", { role: "status" }, h("sl-icon", { name: "exclamation-triangle" }), h("ul", ...problems.slice(0, 4).map((p) => h("li", `${mat.graph.nodes[p.node] ? `${nodeName(mat.graph.nodes[p.node])}: ` : ""}${problemText(p)}`)))) : null,
      pins.length ? section(t("Pattern"), ...pins.map((p) => graphControl(mat, p.node, p.name, p.def))) : null,
      section(t("Surface"), v("baseColor"), v("metallic"), v("roughness"), v("normal", { label: t("Relief") }), v("alpha"), v("transmission", { label: t("Glass") }), v("emissive", { label: t("Glow") }), glowing ? v("emissiveStrength", { label: t("Glow strength") }) : null, tiles, more),
    ].filter(Boolean);
  }

  function starters(open) {
    gallery ||= createGallery(ws, { onPick: (id) => applyPreset(ws, id, null, slot) });
    const el = h("details.of-world-more.is-gallery", { open: open || galleryOpen }, h("summary", t("Starter materials")), gallery);
    el.addEventListener("toggle", () => !open && (galleryOpen = el.open));
    return h("div.of-world-form__section", el);
  }

  let repaint = () => {};
  return {
    build(m, n, again) {
      repaint = again;
      return build(m, n);
    },
    get slot() {
      return slot;
    },
  };
}
