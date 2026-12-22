// The Properties panel of the World Studio (docs/concepts/world-studio.md §6.3): tabs for the active object —
// Object (name, transform, relations, visibility, shadows), Data (primitive parameters, light, camera, mesh
// statistics), Modifiers (the stack: add, toggle, reorder, remove; evaluated by the modifier engine when it is
// present) and Material (the slot's material and its quick PBR fields). Every field commits one operation through the
// workspace (one undo step); every value can be typed (§18).
//
//   createProperties(ws) → { el, render(force?) }
import { h } from "../../core/util.js";
import { t, N_ } from "../../i18n/index.js";
import { field, primDefaults, lightDefaults, modDefaults, materialDefaults, PRIM_KINDS, LIGHT_KINDS, MOD_TYPES, MOD_PARAMS, PRIM_PARAMS } from "../../engine/world/schema.js";
import { newId, ID_PREFIX } from "../../engine/world/ids.js";
import { faceCount } from "../geometry.js";
import { NODE_TYPES } from "./outliner.js";
import { section, numField, vecField, checkField, selectField, colorField, textField, button, note, empty, keepFocus, keyed } from "./form.js";
import { MOD_ANIMATABLE } from "../../engine/world/evaluate.js";
import { isPath } from "../../engine/world/anim-presets.js";

export const PRIM_NAMES = { box: N_("Box"), "rounded-box": N_("Rounded box"), sphere: N_("UV sphere"), icosphere: N_("Icosphere"), cylinder: N_("Cylinder"), cone: N_("Cone"), torus: N_("Torus"), plane: N_("Plane"), grid: N_("Grid"), capsule: N_("Capsule"), disc: N_("Disc"), tube: N_("Tube"), pyramid: N_("Pyramid"), prism: N_("Prism"), stairs: N_("Stairs"), star: N_("Star"), heart: N_("Heart"), knot: N_("Torus knot"), mascot: N_("Mascot") };
export const LIGHT_NAMES = { point: N_("Point"), dir: N_("Sun"), spot: N_("Spot"), area: N_("Area"), hemi: N_("Hemisphere") };
const PARAM_NAMES = {
  size: N_("Size"), segments: N_("Segments"), radius: N_("Radius"), radiusSegments: N_("Radius segments"), rings: N_("Rings"), subdivisions: N_("Subdivisions"), depth: N_("Depth"), vertices: N_("Vertices"), cap: N_("Caps"), fill: N_("Fill"), radius1: N_("Bottom radius"), radius2: N_("Top radius"),
  major: N_("Ring radius"), minor: N_("Tube radius"), majorSegments: N_("Ring segments"), minorSegments: N_("Tube segments"), x: N_("Columns"), y: N_("Rows"), length: N_("Length"), outer: N_("Outer radius"), inner: N_("Inner radius"), height: N_("Height"), width: N_("Width"), sides: N_("Sides"), steps: N_("Steps"), points: N_("Points"), bevel: N_("Bevel"), p: N_("Winds"), q: N_("Turns"), tube: N_("Tube radius"),
};
const PARAM_CHOICES = { ngon: N_("One face"), fan: N_("Triangle fan"), none: N_("None") };
const MOD_NAMES = { subsurf: N_("Subdivision surface"), mirror: N_("Mirror"), array: N_("Array"), solidify: N_("Solidify"), bevel: N_("Bevel"), boolean: N_("Boolean"), displace: N_("Displace"), decimate: N_("Decimate"), weld: N_("Weld"), triangulate: N_("Triangulate"), smooth: N_("Smooth"), wireframe: N_("Wireframe"), remesh: N_("Remesh"), scatter: N_("Scatter") };
const MOD_LABELS = {
  view: N_("Level in the viewport"), render: N_("Level in renders"), creases: N_("Use creases"), uv: N_("UV borders"), pivot: N_("Mirror object"), merge: N_("Merge"), clip: N_("Clip at the mirror plane"), bisect: N_("Cut at the mirror plane"), flipUV: N_("Flip UVs"),
  count: N_("Count"), fitLength: N_("Fit length"), curve: N_("Curve"), thickness: N_("Thickness"), offset: N_("Offset"), rim: N_("Fill rim"), even: N_("Even thickness"), amount: N_("Amount"), segs: N_("Segments"), limit: N_("Limit"), angle: N_("Angle"), profile: N_("Profile"),
  op: N_("Operation"), with: N_("Cutter"), solver: N_("Solver"), hideCutter: N_("Hide the cutter"), strength: N_("Strength"), mid: N_("Middle level"), dir: N_("Direction"), space: N_("Space"), ratio: N_("Ratio"), mode: N_("Mode"), distance: N_("Distance"),
  factor: N_("Factor"), repeat: N_("Repeat"), keepVolume: N_("Keep volume"), replace: N_("Replace the original"), voxel: N_("Voxel size"), smooth: N_("Smooth"), instance: N_("Object to scatter"), seed: N_("Seed"), align: N_("Align to the surface"), scale: N_("Scale range"), rot: N_("Random rotation"), axes: N_("Axes"),
};
const MOD_CHOICES = { "smooth-boundary": N_("Smooth, keep borders"), "smooth-all": N_("Smooth all"), sharp: N_("Sharp"), angle: N_("Angle"), weight: N_("Weight"), none: N_("None"), union: N_("Union"), difference: N_("Difference"), intersect: N_("Intersect"), manifold: N_("Exact"), fast: N_("Fast (convex cutters)"), normal: N_("Normal"), x: "X", y: "Y", z: "Z", local: N_("Local"), global: N_("Global"), collapse: N_("Collapse edges"), planar: N_("Planar") };
const MAX_OPTIONS = 1000; // objects listed in a select; larger scenes parent by dragging in the Outliner
const TABS = [
  { id: "object", label: N_("Object"), icon: "box" },
  { id: "data", label: N_("Data"), icon: "sliders" },
  { id: "modifiers", label: N_("Modifiers"), icon: "wrench" },
  { id: "material", label: N_("Material"), icon: "circle-half" },
];

export function createProperties(ws) {
  let tab = "object";
  const tabs = h("div.of-world-props__tabs", { role: "tablist", "aria-label": t("Properties") });
  const body = h("div.of-world-props__body", { role: "tabpanel" });
  const el = h("div.of-world-props", tabs, body);
  const refresh = keepFocus(body);
  let shown = null; // [node object, tab, model maps] of the last render

  function setTab(id) {
    tab = id;
    render(true);
    tabs.querySelector(`[data-tab="${id}"]`)?.focus();
  }

  function renderTabs(n) {
    const list = TABS.filter((x) => n && (x.id !== "modifiers" && x.id !== "material" ? true : n.type === "mesh"));
    if (!list.some((x) => x.id === tab)) tab = "object";
    tabs.replaceChildren(
      ...list.map((x, i) => {
        const b = h("button.of-world-props__tab", { type: "button", role: "tab", "aria-selected": String(x.id === tab), tabIndex: x.id === tab ? 0 : -1, dataset: { tab: x.id }, title: t(x.label), onclick: () => setTab(x.id) }, h("sl-icon", { name: x.icon }), h("span", t(x.label)));
        b.addEventListener("keydown", (e) => {
          if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
          e.preventDefault();
          e.stopPropagation();
          setTab(list[(i + (e.key === "ArrowRight" ? 1 : list.length - 1)) % list.length].id);
        });
        return b;
      }),
    );
  }

  function render(force = false) {
    const m = ws.model();
    if (!m) return;
    const id = ws.active;
    const n = id ? m.nodes[id] : null;
    // the diamonds follow the playhead and the document's keys
    const key = [n, tab, m.materials, ws.selection.length, ws.readOnly, ws.project.model.nodes[id], ws.animation?.time];
    if (!force && shown && key.every((v, i) => v === shown[i])) return;
    if (refresh(() => build(m, n))) shown = key;
  }

  function build(m, n) {
    if (tabs.contains(document.activeElement)) requestAnimationFrame(() => tabs.querySelector("[aria-selected=true]")?.focus());
    renderTabs(n);
    if (!n) {
      body.replaceChildren(empty(t("Select an object to see its properties.")));
      return;
    }
    const lead = ws.selection.length > 1 ? note(t("{n} objects selected; the fields edit the active object, {name}.", { n: ws.selection.length, name: n.name || "" })) : null;
    const content = tab === "data" ? dataTab(m, n) : tab === "modifiers" ? modifiersTab(m, n) : tab === "material" ? materialTab(m, n) : objectTab(m, n);
    body.replaceChildren(...[lead, ...content].filter(Boolean));
  }

  const ro = () => ws.readOnly;
  const key = (n, el, ...paths) => keyed(ws, el, "node", n, paths);
  const axes = (p) => [`${p}.0`, `${p}.1`, `${p}.2`];
  const upd = (id, set, label, unset) => ws.apply({ op: "node.update", id, set, ...(unset ? { unset } : {}) }, label);

  function objectTab(m, n) {
    const xf = field(n, "xf");
    const out = [
      section(
        t("Object"),
        textField(t("Name"), n.name, (v) => ws.rename(n.id, v), { disabled: ro() }),
        h("p.of-world-form__note", t(NODE_TYPES[n.type] || "Object")),
      ),
      section(
        t("Transform"),
        n.track?.path ? null : key(n, vecField(t("Location"), xf.p || [0, 0, 0], (v) => upd(n.id, { "xf.p": v }, t("Move")), { step: 0.1, unit: "m", disabled: ro() }), ...axes("xf.p")),
        n.track?.target || (n.track?.path && n.track.align) ? null : key(n, vecField(t("Rotation"), xf.r || [0, 0, 0], (v) => upd(n.id, { "xf.r": v }, t("Rotate"), ["xf.q"]), { step: 5, unit: "°", disabled: ro() }), ...axes("xf.r")),
        key(n, vecField(t("Scale"), xf.s || [1, 1, 1], (v) => upd(n.id, { "xf.s": v }, t("Scale")), { step: 0.1, disabled: ro() }), ...axes("xf.s")),
        selectField(t("Rotation order"), xf.ro || "XYZ", ["XYZ", "XZY", "YXZ", "YZX", "ZXY", "ZYX"].map((v) => ({ value: v, label: v })), (v) => upd(n.id, { "xf.ro": v }, t("Rotation order")), { disabled: ro() }),
      ),
      section(
        t("Relations"),
        selectField(
          t("Parent"),
          n.parent || "",
          [{ value: "", label: t("None (scene root)") }, ...objectOptions(m, n, n.parent)],
          (v) => ws.parentNodes([n.id], v || null),
          { disabled: ro() },
        ),
        ...followRows(m, n),
      ),
      section(
        t("Visibility"),
        key(n, checkField(t("Show in the viewport"), n.visible !== false, (v) => ws.setHidden([n.id], !v), { disabled: ro() }), "visible"),
        checkField(t("Show in renders"), n.render !== false, (v) => upd(n.id, { render: v }, t("Render visibility")), { disabled: ro() }),
        checkField(t("Locked"), !!n.locked, (v) => ws.setLocked([n.id], v), { disabled: ro() }),
        n.type === "mesh" || n.type === "instance" ? checkField(t("Casts shadows"), field(n, "shadow").cast !== false, (v) => upd(n.id, { "shadow.cast": v }, t("Shadows")), { disabled: ro() }) : null,
        n.type === "mesh" || n.type === "instance" ? checkField(t("Receives shadows"), field(n, "shadow").receive !== false, (v) => upd(n.id, { "shadow.receive": v }, t("Shadows")), { disabled: ro() }) : null,
      ),
    ];
    return out;
  }

  /** Look-at target and path: what holds the object, in place of a fixed rotation and location. */
  function followRows(m, n) {
    const tr = n.track || {};
    const set = (o, label) => {
      const next = { ...tr, ...o };
      ws.apply({ op: "batch", ops: [...(tr.path && !next.path && n.anim?.["track.along"] ? [{ op: "anim.set", id: n.id, path: "track.along", track: null }] : []), { op: "node.update", id: n.id, set: { track: next.target || next.path ? next : null } }] }, label, { raw: true });
    };
    const others = objectOptions(m, n, tr.target);
    const paths = Object.values(m.nodes).filter((x) => x.id !== n.id && x.scene === n.scene && (x.id === tr.path || isPath(x)));
    return [
      selectField(t("Look at"), tr.target || "", [{ value: "", label: t("None") }, ...others], (v) => set({ target: v || null }, t("Look at")), { disabled: ro() }),
      paths.length ? selectField(t("Follow path"), tr.path || "", [{ value: "", label: t("None") }, ...paths.map((x) => ({ value: x.id, label: x.name || x.id }))], (v) => (v && !tr.path ? ws.animation.followPath(v, [n.id]) : set({ path: v || null }, t("Follow path"))), { disabled: ro() }) : null,
      tr.path ? key(n, numField(t("Position on the path"), tr.along ?? 0, (v) => upd(n.id, { "track.along": v }, t("Follow path")), { step: 0.05, disabled: ro() }), "track.along") : null,
      tr.path && !tr.target ? checkField(t("Face along the path"), !!tr.align, (v) => set({ align: v }, t("Follow path")), { disabled: ro() }) : null,
    ];
  }

  function dataTab(m, n) {
    if (n.type === "mesh" && n.prim) {
      const p = n.prim;
      const rows = [selectField(t("Shape"), p.kind, PRIM_KINDS.map((k) => ({ value: k, label: t(PRIM_NAMES[k] || k) })), (v) => upd(n.id, { prim: primDefaults(v) }, t("Change shape")), { disabled: ro() })];
      const all = { ...primDefaults(p.kind), ...p };
      for (const [k, d] of Object.entries(PRIM_PARAMS[p.kind])) {
        const label = t(PARAM_NAMES[k] || k);
        const commit = (x) => upd(n.id, { [`prim.${k}`]: x }, t("Shape"));
        const fit = (x) => Math.max(d.min, Math.min(d.max, d.type.startsWith("int") ? Math.round(x) : x));
        const o = { step: d.type.startsWith("int") ? 1 : 0.05, disabled: ro() };
        if (d.type === "enum") rows.push(selectField(label, all[k], d.of.map((x) => ({ value: x, label: t(PARAM_CHOICES[x] || x) })), commit, o));
        else if (Array.isArray(d.def)) rows.push(vecField(label, Array.isArray(all[k]) ? all[k] : d.def.map(() => all[k]), (x) => commit(x.map(fit)), { ...o, names: d.def.length === 2 ? ["X", "Z"] : ["X", "Y", "Z"] }));
        else rows.push(numField(label, all[k], (x) => commit(fit(x)), { ...o, min: d.min < 1e-3 ? 0 : d.min, max: d.max }));
      }
      rows.push(note(t("{n, plural, one {# face} other {# faces}}", { n: faceCount(m, n.id) })));
      return [section(t("Primitive"), ...rows)];
    }
    if (n.type === "mesh" && n.mesh) {
      const e = m.meshes[n.mesh] || {};
      const c = e.counts || {};
      return [section(t("Mesh"), note(t("{v} vertices, {f} faces, {e} edges", { v: c.v ?? 0, f: c.f ?? 0, e: c.e ?? 0 })), note(t("UV sets: {list}", { list: (e.attrs?.uv || []).join(", ") || t("none") })))];
    }
    if (n.type === "light") return [lightSection(n)];
    if (n.type === "camera") return [cameraSection(m, n)];
    return [empty(t("This object has no data to edit."))];
  }

  function lightSection(n) {
    const L = n.light || {};
    const set = (path, v, label = t("Light")) => upd(n.id, { [`light.${path}`]: v }, label);
    const unit = { lux: "lx", lm: "lm", W: "W" }[L.unit] || "";
    return section(
      t("Light"),
      selectField(t("Type"), L.kind, LIGHT_KINDS.map((k) => ({ value: k, label: t(LIGHT_NAMES[k] || k) })), (v) => upd(n.id, { light: { ...lightDefaults(v), color: L.color || "#ffffff" } }, t("Light type")), { disabled: ro() }),
      key(n, colorField(t("Color"), L.color, (v) => set("color", v), { disabled: ro() }), ...axes("light.color")),
      key(n, numField(t("Power"), L.power ?? 0, (v) => set("power", v), { step: L.unit === "lux" ? 0.1 : 10, min: 0, unit, disabled: ro() }), "light.power"),
      L.kind === "point" || L.kind === "spot" ? key(n, numField(t("Range"), L.range ?? 0, (v) => set("range", v), { step: 0.5, min: 0, unit: "m", disabled: ro() }), "light.range") : null,
      L.kind === "spot" ? key(n, numField(t("Cone angle"), L.cone ?? 30, (v) => set("cone", v), { step: 1, min: 1, max: 89, unit: "°", disabled: ro() }), "light.cone") : null,
      L.kind === "spot" ? key(n, numField(t("Penumbra"), L.penumbra ?? 0, (v) => set("penumbra", v), { step: 0.05, min: 0, max: 1, disabled: ro() }), "light.penumbra") : null,
      L.kind === "area" ? vecField(t("Size"), Array.isArray(L.size) ? L.size : [1, 1], (v) => set("size", v), { names: ["W", "H"], unit: "m", disabled: ro() }) : null,
      L.kind === "hemi" ? colorField(t("Ground color"), L.ground, (v) => set("ground", v), { disabled: ro() }) : null,
      L.kind !== "hemi" ? checkField(t("Casts shadows"), L.shadow?.on !== false, (v) => set("shadow.on", v, t("Shadows")), { disabled: ro() }) : null,
    );
  }

  function cameraSection(m, n) {
    const c = n.cam || {};
    const set = (path, v) => upd(n.id, { [`cam.${path}`]: v }, t("Camera"));
    const active = m.scenes[ws.scene]?.camera === n.id;
    return section(
      t("Camera"),
      selectField(t("Projection"), c.kind || "persp", [{ value: "persp", label: t("Perspective") }, { value: "ortho", label: t("Orthographic") }], (v) => set("kind", v), { disabled: ro() }),
      c.kind === "ortho" ? key(n, numField(t("Size"), c.size ?? 2, (v) => set("size", v), { step: 0.1, min: 0.01, unit: "m", disabled: ro() }), "cam.size") : key(n, numField(t("Field of view"), c.fov ?? 40, (v) => set("fov", v), { step: 1, min: 1, max: 170, unit: "°", disabled: ro() }), "cam.fov"),
      numField(t("Clip start"), c.near ?? 0.1, (v) => set("near", v), { step: 0.01, min: 0.001, unit: "m", disabled: ro() }),
      numField(t("Clip end"), c.far ?? 1000, (v) => set("far", v), { step: 10, min: 0.01, unit: "m", disabled: ro() }),
      checkField(t("Depth of field"), !!c.dof?.on, (v) => set("dof.on", v), { disabled: ro() }),
      c.dof?.on ? key(n, numField(t("Focus distance"), c.dof.focus ?? 5, (v) => set("dof.focus", v), { step: 0.1, min: 0, unit: "m", disabled: ro() }), "cam.dof.focus") : null,
      c.dof?.on ? key(n, numField(t("F-stop"), c.dof.fstop ?? 2.8, (v) => set("dof.fstop", v), { step: 0.1, min: 0.5, disabled: ro() }), "cam.dof.fstop") : null,
      h("div.of-world-form__buttons", active ? note(t("This is the active camera of the scene.")) : button(t("Make active camera"), "camera-reels", () => ws.apply({ op: "scene.update", id: ws.scene, set: { camera: n.id } }, t("Active camera")), { disabled: ro() }), button(t("Look through"), "eye", () => ws.lookThrough(n.id))),
    );
  }

  function modifiersTab(m, n) {
    const mods = field(n, "mods");
    const setMods = (next, label) => upd(n.id, { mods: next }, label);
    const add = selectField(t("Add modifier"), "", [{ value: "", label: t("Choose…") }, ...MOD_TYPES.map((k) => ({ value: k, label: t(MOD_NAMES[k] || k) }))], (v) => {
      if (!v) return;
      const taken = new Set(mods.map((x) => x.id));
      setMods([...mods, { id: newId(ID_PREFIX.modifier, taken), ...modDefaults(v) }], t("Add modifier"));
    }, { disabled: ro() });
    const notes = ws.view.warnings(n);
    const list = mods.flatMap((md, i) => [
      h(
        "div.of-world-mod",
        { role: "group", "aria-label": t(MOD_NAMES[md.type] || md.type) },
        h("input", { type: "checkbox", checked: md.on !== false, disabled: ro(), "aria-label": t("Enabled"), onchange: (e) => setMods(mods.map((x, j) => (j === i ? { ...x, on: e.target.checked } : x)), t("Toggle modifier")) }),
        h("span.of-world-mod__name", t(MOD_NAMES[md.type] || md.type)),
        h("button.of-world-form__icon", { type: "button", title: t("Move up"), "aria-label": t("Move up"), disabled: ro() || i === 0, onclick: () => setMods(swap(mods, i, i - 1), t("Reorder modifiers")) }, h("sl-icon", { name: "arrow-up" })),
        h("button.of-world-form__icon", { type: "button", title: t("Move down"), "aria-label": t("Move down"), disabled: ro() || i === mods.length - 1, onclick: () => setMods(swap(mods, i, i + 1), t("Reorder modifiers")) }, h("sl-icon", { name: "arrow-down" })),
        h("button.of-world-form__icon", { type: "button", title: t("Remove"), "aria-label": t("Remove"), disabled: ro(), onclick: () => setMods(mods.filter((_, j) => j !== i), t("Remove modifier")) }, h("sl-icon", { name: "x-lg" })),
      ),
      ...modParams(m, n, md, (set) => setMods(mods.map((x, j) => (j === i ? { ...x, ...set } : x)), t(MOD_NAMES[md.type] || md.type))),
      ...notes.filter((w) => w.index === i || (i === 0 && !(w.index >= 0))).map((w) => note(w.message)),
    ]);
    return [section(t("Modifiers"), add, ...(list.length ? list : [note(t("No modifiers. A modifier changes the shape without touching the mesh (subdivision, mirror, array, bevel …)."))]))];
  }

  /** Fields for a modifier's parameters, from the schema's parameter kinds. */
  function modParams(m, n, md, set) {
    const out = [];
    const o = { disabled: ro() };
    const params = md.type === "subsurf" ? { view: "level6", ...MOD_PARAMS.subsurf } : md.type === "array" ? { count: "count", merge: "bool" } : MOD_PARAMS[md.type] || {};
    if (md.type === "array") {
      const off = md.offset || {};
      out.push(vecField(t("Relative offset"), off.rel || [0, 0, 0], (v) => set({ offset: { ...off, rel: v } }), { step: 0.1, ...o }), vecField(t("Offset"), off.abs || [0, 0, 0], (v) => set({ offset: { ...off, abs: v } }), { step: 0.1, unit: "m", ...o }));
    }
    for (const [k, kind] of Object.entries(params)) {
      const label = t(MOD_LABELS[k] || k);
      const v = md[k];
      if (Array.isArray(kind)) out.push(selectField(label, v, kind.map((x) => ({ value: x, label: t(MOD_CHOICES[x] || x) })), (x) => set({ [k]: x }), o));
      else if (kind === "bool") out.push(checkField(label, v !== false && v != null, (x) => set({ [k]: x }), o));
      else if (kind === "bool3") ["X", "Y", "Z"].forEach((a, i) => out.push(checkField(a, !!v?.[i], (x) => set({ [k]: [0, 1, 2].map((j) => (j === i ? x : !!v?.[j])) }), o)));
      else if (kind === "node?" || k === "with") out.push(selectField(label, v || "", [{ value: "", label: t("None") }, ...objectOptions(m, n, v)], (x) => set({ [k]: x || (k === "with" ? "" : null) }), o));
      else if (kind === "num2" && Array.isArray(v)) out.push(vecField(label, v, (x) => set({ [k]: x }), { names: [t("Min"), t("Max")], step: 0.1, ...o }));
      else if (typeof v === "number") {
        const int = kind === "int" || kind === "count" || kind === "level6";
        const lim = kind === "level6" ? { min: 0, max: 6 } : kind === "count" ? { min: 1 } : kind === "unit" ? { min: 0, max: 1 } : kind === "num+" ? { min: 0 } : {};
        const el = numField(label, v, (x) => set({ [k]: int ? Math.round(x) : x }), { step: int ? 1 : 0.05, ...lim, ...o });
        out.push(MOD_ANIMATABLE[md.type]?.includes(k) ? key(n, el, `mods.${md.id}.${k}`) : el);
      }
    }
    return out;
  }

  /** The other objects of the scene for a select (never the node itself or something inside it). */
  function objectOptions(m, n, current) {
    const ids = [];
    for (const id of ws.controller.order()) {
      if (id === n.id || isDescendant(m, id, n.id)) continue;
      ids.push(id);
      if (ids.length >= MAX_OPTIONS) break;
    }
    if (current && m.nodes[current] && !ids.includes(current)) ids.push(current);
    return ids.map((id) => ({ value: id, label: m.nodes[id].name || id }));
  }

  function materialTab(m, n) {
    const mats = field(n, "mats");
    const mid = mats[0] || "";
    const mat = mid ? m.materials[mid] : null;
    const options = [{ value: "", label: t("Default material") }, ...Object.values(m.materials).map((x) => ({ value: x.id, label: x.name || x.id }))];
    const rows = [
      selectField(t("Material"), mid, options, (v) => upd(n.id, { mats: v ? [v, ...mats.slice(1)] : mats.slice(1) }, t("Material")), { disabled: ro() }),
      h("div.of-world-form__buttons", button(t("New material"), "plus-lg", () => newMaterial(m, n), { disabled: ro() })),
    ];
    if (mat) {
      const outId = Object.keys(mat.graph?.nodes || {}).find((k) => String(mat.graph.nodes[k].type).startsWith("output."));
      const inp = outId ? mat.graph.nodes[outId].in || {} : {};
      const mkey = (el, ...inputs) => keyed(ws, el, "material", mat, inputs.map((k) => `${outId}.in.${k}`));
      const set = (k, v) => ws.apply({ op: "material.update", id: mat.id, set: { [`graph.nodes.${outId}.in.${k}`]: v } }, t("Material"));
      rows.push(
        textField(t("Name"), mat.name, (v) => v.trim() && ws.apply({ op: "material.update", id: mat.id, set: { name: v.trim().slice(0, 200) } }, t("Rename material")), { disabled: ro() }),
        typeof inp.baseColor === "string" ? mkey(colorField(t("Base color"), inp.baseColor, (v) => set("baseColor", v), { disabled: ro() }), "baseColor.0", "baseColor.1", "baseColor.2") : note(t("The base color comes from a node graph.")),
        typeof inp.metallic === "number" ? mkey(numField(t("Metallic"), inp.metallic, (v) => set("metallic", v), { step: 0.05, min: 0, max: 1, disabled: ro() }), "metallic") : null,
        typeof inp.roughness === "number" ? mkey(numField(t("Roughness"), inp.roughness, (v) => set("roughness", v), { step: 0.05, min: 0, max: 1, disabled: ro() }), "roughness") : null,
      );
    }
    return [section(t("Material"), ...rows)];
  }

  function newMaterial(m, n) {
    const id = newId(ID_PREFIX.material, new Set([...Object.keys(m.materials), ...Object.keys(m.nodes)]));
    const mats = field(n, "mats");
    ws.apply({ op: "batch", ops: [{ op: "material.create", id, fields: materialDefaults("pbr", { name: t("Material"), baseColor: "#cccccc" }) }, { op: "node.update", id: n.id, set: { mats: [id, ...mats.slice(1)] } }] }, t("New material"));
  }

  return { el, render };
}

function swap(list, i, j) {
  const out = list.slice();
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

function isDescendant(m, id, ancestor) {
  for (let cur = m.nodes[id]; cur; cur = cur.parent ? m.nodes[cur.parent] : null) if (cur.parent === ancestor) return true;
  return false;
}
