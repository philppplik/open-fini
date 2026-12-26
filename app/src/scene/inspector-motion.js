// Scene Studio inspector, the motion design sections (docs/scene-studio.md ▸ Inspector): template controls, text
// motion, counters, gradients, line drawing, charts, repeaters, mattes, motion paths and layout.
//   createMotionSections(kit) → { controls, textRows, textMotion, shapeRows, shapeSections, layout, matte, curves,
//   setKind, keyOf }      `kit` = the field builders of scene/inspector.js
// Invariant: every change is one undo step (dragging a value coalesces), and keyOf() names everything that decides
// which rows exist, so the panel is rebuilt exactly when its structure changes.
import { h } from "../core/util.js";
import { t, N_ } from "../i18n/index.js";
import * as M from "./model.js";
import { TEXT_PRESETS } from "./type.js";
import { withTextMotion, motionOf } from "./text-motion.js";
import { clipControls, setControls } from "./controls.js";
import { CHART_TYPES, ANI_ORDERS } from "./extras.js";
import { templateLang } from "./template-lang.js";

const BY = [{ value: "char", label: N_("Letters") }, { value: "word", label: N_("Words") }, { value: "line", label: N_("Lines") }, { value: "all", label: N_("Whole text") }];
const ORDER_LABEL = { forward: N_("From the start"), reverse: N_("From the end"), center: N_("From the center"), edges: N_("From the edges"), random: N_("Shuffled") };
const CHART_LABEL = { bar: N_("Columns"), hbar: N_("Bars"), line: N_("Line"), area: N_("Area"), donut: N_("Ring") };
const MATTE = [{ value: "alpha", label: N_("Shape") }, { value: "alpha-inv", label: N_("Shape, inverted") }, { value: "luma", label: N_("Brightness") }, { value: "luma-inv", label: N_("Brightness, inverted") }];
const START = {
  path: { d: "M0 60C40 0 80 0 120 60S200 120 240 60", vw: 240, vh: 120 },
  arc: { a0: 0, a1: 270, inner: 0.7 },
  chart: { chart: { type: "bar", data: [["A", 42], ["B", 58], ["C", 71], ["D", 96]] } },
};
const dataText = (rows) => (rows || []).map((r) => `${r.l}: ${String(r.v).replace(".", ",")}`).join("\n");

export function createMotionSections({ ui, section, row, num, color, select, check, btn, animRow, clipNow, keep, rebuild }) {
  const patch = (id, p, label, key = "") => ui.commitSeq(label, M.updateClip(ui.seqModel(), id, p), { coalesce: `scene:${id}:${key || Object.keys(p).join()}` });
  const text = (id, p, label = N_("Change Text Style")) => patch(id, { text: p }, label, `text:${Object.keys(p).join()}`);
  const shape = (id, p, label = N_("Change Shape")) => patch(id, { shape: p }, label, `shape:${Object.keys(p).join()}`);
  const others = (id, ok = () => true) => M.clipList(ui.seqModel()).filter((c) => c.id !== id && c.type !== "audio" && c.type !== "adjustment" && ok(c));
  const pick = (list, none) => [{ value: "", label: none }, ...list.map((c) => ({ value: c.id, label: c.name || c.type }))];
  // a text field (one line, or a box of `rows` lines) that follows undo and changes made elsewhere
  const words = (get, label, set, rows = 0) => {
    const inp = rows ? h("textarea.of-scene-insp__area", { rows: String(rows), "aria-label": label }) : h("input.of-scene-insp__text", { type: "text", "aria-label": label });
    const show = () => {
      if (document.activeElement !== inp) inp.value = get();
    };
    inp.addEventListener("input", () => set(inp.value));
    keep(show);
    show();
    return inp;
  };

  // ------------------------------------------------------------------------------------------- template controls
  function controls(c) {
    if (c.type !== "comp") return [];
    // what is said and shown first, then how it is written, then the colors
    const all = clipControls(ui.model(), ui.seq, c.id);
    const rank = (x) => (x.type === "color" ? 2 : x.type === "text" || x.type === "table" || x.type === "data" ? 0 : 1);
    const list = [0, 1, 2].flatMap((r) => all.filter((x) => rank(x) === r));
    if (!list.length) return [];
    const now = (cid) => clipControls(ui.model(), ui.seq, c.id).find((x) => x.id === cid)?.value;
    const set = (ctl, v) => {
      try {
        ui.commit("Change Template", setControls(ui.model(), ui.seq, c.id, { [ctl.id]: v }), { coalesce: `scene:ctl:${c.id}:${ctl.id}` });
      } catch (err) {
        ui.toast(err.message);
      }
    };
    // the first rows of a table, and where it is edited and read again
    const tableField = (clip, ctl, get) => {
      const loc = templateLang();
      const pic = h("table.of-scene-insp__table", { "aria-hidden": "true" });
      const from = h("span.of-scene-insp__hint");
      const again = btn("Refresh", () => ui.refreshData([{ seq: ui.seq, clip: clip.id, control: ctl.id, link: clipNow(clip.id).links[ctl.id] }]), "arrow-repeat");
      const show = () => {
        const tb = get();
        if (!tb?.rows) return;
        const rows = [...(tb.cols.some(Boolean) ? [tb.cols] : []), ...tb.rows].slice(0, 5).map((r) => r.slice(0, 4));
        pic.replaceChildren(...rows.map((r) => h("tr", ...r.map((v) => h("td", v === null ? "" : typeof v === "number" ? v.toLocaleString(loc) : v)))));
        const link = clipNow(clip.id)?.links?.[ctl.id];
        from.textContent = link ? (link.kind === "url" ? link.url.replace(/^https?:\/\//, "") : link.doc) : t("{r} rows, {c} columns", { r: tb.rows.length, c: tb.cols.length });
        from.title = from.textContent;
        again.hidden = !link;
      };
      keep(show);
      show();
      const box = h("div.of-scene-insp__tablebox", pic, from, h("div.of-scene-insp__btns", btn("Edit data…", () => ui.editData(clip.id, ctl.id), "table"), again));
      pic.addEventListener("click", () => ui.editData(clip.id, ctl.id));
      return box;
    };
    const field = (ctl) => {
      const get = () => now(ctl.id);
      if (ctl.type === "color") return color({ get, set: (v) => set(ctl, v) });
      if (ctl.type === "number") return num({ get, set: (v) => set(ctl, v), min: ctl.min, max: ctl.max, step: ctl.step || 1 });
      if (ctl.type === "bool") return check(N_("On"), get, (v) => set(ctl, v));
      if (ctl.type === "choice") return select({ get, set: (v) => set(ctl, ctl.options.find((o) => String(o.v) === v).v), options: ctl.options.map((o) => ({ value: o.v, label: o.label })) });
      if (ctl.type === "data") return words(() => dataText(get()), ctl.label, (v) => /\d/.test(v) && set(ctl, v), Math.min(8, Math.max(3, ctl.value.length)));
      if (ctl.type === "table") return tableField(c, ctl, get);
      if (ctl.type === "media") {
        const kinds = Object.values(ui.model().media).filter((x) => x.kind === "image" || x.kind === "video");
        if (!kinds.length) return btn("Import a picture…", () => ui.importDialog().then(rebuild));
        return select({ get: () => get() || "", set: (v) => set(ctl, v), options: [{ value: "", label: N_("None") }, ...kinds.map((x) => ({ value: x.id, label: x.name }))] });
      }
      if (ctl.lines || String(ctl.value).includes("\n")) return words(get, ctl.label, (v) => set(ctl, v), Math.min(7, Math.max(2, String(ctl.value).split("\n").length)));
      return words(get, ctl.label, (v) => set(ctl, v));
    };
    return [section(N_("Template"), ...list.map((ctl) => (ctl.type === "table" ? h("div.of-scene-insp__wide", h("span", ctl.label), field(ctl)) : row(ctl.label, field(ctl)))), h("p.of-scene-insp__hint", t("Open the composition to change more than these.")))];
  }

  // ------------------------------------------------------------------------------------------- text
  function textRows(c) {
    const id = c.id;
    const tx = (k) => () => clipNow(id)?.text[k];
    const counter = c.text.n !== undefined;
    return [
      row("Fit into width", num({ get: () => clipNow(id)?.text.fitW || 0, set: (v) => text(id, { fitW: v || undefined }), min: 0, max: 16000, step: 10, title: N_("Longer text becomes smaller instead of wider (0 = off)") })),
      check(N_("Capital letters"), tx("caps"), (v) => text(id, { caps: v || undefined })),
      row("Second color", color({ get: tx("color2"), set: (v) => text(id, { color2: v || undefined }), none: true })),
      c.text.color2 ? animRow(id, "Gradient angle", "text.ang", { step: 5, unit: "°" }) : null,
      row("Accent color", color({ get: tx("accent"), set: (v) => text(id, { accent: v || undefined }), none: true })),
      c.text.accent ? h("p.of-scene-insp__hint", t("Put words between *stars* to show them in the accent color.")) : null,
      check(N_("Counter"), () => clipNow(id)?.text.n !== undefined, (on) => {
        const q = clipNow(id);
        if (!on) return text(id, { n: undefined, text: q.text.text.replace("{n}", "100") }, N_("Counter"));
        const end = +(/\d+/.exec(q.text.text)?.[0] ?? 100);
        const words = q.text.text.includes("{n}") ? q.text.text : /\d+/.test(q.text.text) ? q.text.text.replace(/\d+/, "{n}") : "{n}";
        let m = M.updateClip(ui.seqModel(), id, { text: { text: words, n: { kf: [{ t: 0, v: 0, e: [0.16, 1, 0.3, 1] }, { t: Math.min(2, q.dur * 0.6), v: end }] } } });
        ui.commitSeq("Counter", m);
        rebuild();
      }, N_("Counts to a number: {n} in the text shows it")),
      counter ? animRow(id, "Number", "text.n", {}) : null,
      counter ? row("Decimals", num({ get: () => clipNow(id)?.text.dec || 0, set: (v) => text(id, { dec: Math.round(v) }), min: 0, max: 6 }), select({ get: () => clipNow(id)?.text.grp ?? "", set: (v) => text(id, { grp: v }), options: [{ value: "", label: "1000" }, { value: ",", label: "1,000" }, { value: ".", label: "1.000" }, { value: " ", label: "1 000" }], title: N_("Thousands") })) : null,
    ];
  }

  function textMotion(c) {
    const id = c.id;
    const edgeRows = (edge, label) => {
      const now = () => motionOf(clipNow(id) || c, edge);
      const options = [{ value: "", label: N_("None") }, ...Object.entries(TEXT_PRESETS).filter(([, p]) => !!p.loop === (edge === "loop")).map(([value, p]) => ({ value, label: p.label })), ...(now().id === "custom" ? [{ value: "custom", label: N_("Own settings") }] : [])];
      const change = (p) => {
        const list = (clipNow(id).text.ani || []).map((a) => ((a.edge || "in") === edge ? { ...a, ...p } : a));
        text(id, { ani: list }, N_("Animate Text"));
      };
      const get = (k, d) => () => now().ani?.[k] ?? d;
      return [
        row(label, select({ get: () => now().id || "", set: (v) => v !== "custom" && ui.commitSeq("Animate Text", withTextMotion(ui.seqModel(), id, edge, v || null)), options })),
        now().ani ? row("", select({ get: get("by", "word"), set: (v) => change({ by: v }), options: BY, title: N_("Animate by") }), select({ get: get("order", "forward"), set: (v) => change({ order: v }), options: ANI_ORDERS.map((o) => ({ value: o, label: ORDER_LABEL[o] })), title: N_("Order") })) : null,
        now().ani ? row("Time and delay", num({ get: get("dur", 0.6), set: (v) => change({ dur: v }), min: 0.02, max: 60, step: 0.05, unit: "s", title: N_("Time of each piece") }), num({ get: get("step", 0), set: (v) => change({ step: v }), min: 0, max: 10, step: 0.01, unit: "s", title: N_("Delay from piece to piece") })) : null,
      ];
    };
    return section(N_("Text motion"), ...edgeRows("in", N_("Comes in")), ...edgeRows("loop", N_("Keeps moving")), ...edgeRows("out", N_("Goes out")));
  }

  // ------------------------------------------------------------------------------------------- shapes
  function setKind(id, kind) {
    const s = clipNow(id).shape;
    const p = { kind, ...(kind === "path" && !s.d ? START.path : kind === "chart" && !s.chart ? START.chart : kind === "arc" && s.a1 === undefined ? START.arc : {}) };
    if (kind === "path" && !s.d) Object.assign(p, { fill: null, stroke: s.fill || "#3b82f6", strokeW: 12 });
    shape(id, p);
  }
  function shapeRows(c) {
    const id = c.id;
    const s = c.shape;
    const now = (k) => () => clipNow(id)?.shape[k];
    const pics = Object.values(ui.model().media).filter((x) => x.kind === "image" || x.kind === "video");
    return [
      s.kind === "path" ? h("div.of-scene-insp__btns", btn("Edit points", () => ui.editPath({ id, what: "shape" }), "bezier2")) : null,
      s.fill && s.kind !== "chart" ? row("Second color", color({ get: now("fill2"), set: (v) => shape(id, { fill2: v || undefined }), none: true })) : null,
      s.fill && s.fill2 ? row("Gradient", select({ get: () => now("grad")() || "linear", set: (v) => shape(id, { grad: v }), options: [{ value: "linear", label: N_("Straight") }, { value: "radial", label: N_("Round") }] })) : null,
      s.fill && s.fill2 && s.grad !== "radial" ? animRow(id, "Gradient angle", "shape.ang", { step: 5, unit: "°" }) : null,
      pics.length && s.kind !== "chart" && s.kind !== "line" ? row("Picture", select({ get: () => now("pic")() || "", set: (v) => shape(id, { pic: v || undefined }), options: [{ value: "", label: N_("None") }, ...pics.map((x) => ({ value: x.id, label: x.name }))] })) : null,
      s.kind === "arc" ? animRow(id, "Start angle", "shape.a0", { step: 5, unit: "°" }) : null,
      s.kind === "arc" ? animRow(id, "End angle", "shape.a1", { step: 5, unit: "°" }) : null,
      s.kind === "arc" ? animRow(id, "Hole", "shape.inner", { min: 0, max: 0.99, step: 1, unit: "%", scale: 100 }) : null,
    ];
  }
  function shapeSections(c) {
    const id = c.id;
    const s = c.shape;
    const out = [];
    if (s.kind === "chart") {
      const chart = (p) => shape(id, { chart: { ...clipNow(id).shape.chart, ...p } }, N_("Change Chart"));
      const now = (k) => () => clipNow(id)?.shape.chart[k];
      out.push(section(N_("Chart"),
        row("Kind", select({ get: now("type"), set: (v) => chart({ type: v }), options: CHART_TYPES.map((x) => ({ value: x, label: CHART_LABEL[x] })) })),
        words(() => dataText(now("data")()), t("Values"), (v) => chart({ data: v }), 5),
        h("p.of-scene-insp__hint", t("One row per line: name, colon, value.")),
        animRow(id, "Progress", "shape.p", { min: 0, max: 1, step: 1, unit: "%", scale: 100 }),
        h("div.of-scene-insp__btns", btn("Build up", () => {
          let m = M.setKeyframe(ui.seqModel(), id, "shape.p", c.start, 0);
          m = M.setKeyframe(m, id, "shape.p", c.start + Math.min(2, c.dur * 0.6), 1);
          ui.commitSeq("Build Up Chart", m);
        }, "play-circle")),
        row("Text color", color({ get: () => now("ink")() || "#ffffff", set: (v) => chart({ ink: v }) }), num({ get: () => now("size")() || 28, set: (v) => chart({ size: v }), min: 4, max: 400, title: N_("Font size") })),
        row("Highest value", color({ get: now("hi"), set: (v) => chart({ hi: v || undefined }), none: true })),
        h("div.of-scene-insp__btns", check(N_("Names"), () => !now("noLabels")(), (v) => chart({ noLabels: !v })), check(N_("Values"), () => !now("noValues")(), (v) => chart({ noValues: !v })), check(N_("Grid"), now("grid"), (v) => chart({ grid: v })))));
    } else if (s.stroke || s.kind === "line") {
      const pc = { min: 0, max: 1, step: 1, unit: "%", scale: 100 };
      out.push(section(N_("Line drawing"),
        h("div.of-scene-insp__btns", btn("Draw in", () => {
          let m = M.setKeyframe(ui.seqModel(), id, "shape.trimE", c.start, 0);
          m = M.setKeyframe(m, id, "shape.trimE", c.start + Math.min(1.5, c.dur * 0.6), 1);
          m = M.setEasing(m, id, "shape.trimE", [0.76, 0, 0.24, 1], { at: c.start });
          ui.commitSeq("Draw Line", m);
        }, "play-circle"), check(N_("One after another"), () => clipNow(id)?.shape.trimSeq, (v) => shape(id, { trimSeq: v || undefined }), N_("Several lines of one path are drawn one after another"))),
        animRow(id, "Start", "shape.trimS", pc),
        animRow(id, "End", "shape.trimE", pc),
        animRow(id, "Offset", "shape.trimO", { step: 1, unit: "%", scale: 100 }),
        row("Dashes and gaps", num({ get: () => clipNow(id)?.shape.dash || 0, set: (v) => shape(id, { dash: v || undefined }), min: 0, max: 4000 }), num({ get: () => clipNow(id)?.shape.gap ?? clipNow(id)?.shape.dash ?? 0, set: (v) => shape(id, { gap: v }), min: 0, max: 4000 })),
        s.dash ? animRow(id, "Dash offset", "shape.dashO", {}) : null,
        row("Line ends", select({ get: () => clipNow(id)?.shape.cap || "round", set: (v) => shape(id, { cap: v }), options: [{ value: "round", label: N_("Round") }, { value: "butt", label: N_("Flat") }, { value: "square", label: N_("Square") }] }))));
    }
    return out;
  }

  // ------------------------------------------------------------------------------------------- every layer
  function layout(c) {
    const id = c.id;
    const rep = () => clipNow(id)?.rep;
    const setRep = (p) => patch(id, { rep: p === null ? null : { n: 5, mode: "line", x: 80, y: 0, ...rep(), ...p } }, N_("Repeat Layer"), `rep:${Object.keys(p || {}).join()}`);
    const r = c.rep;
    const pin = (axis) => ({ get: () => (clipNow(id)?.pin?.[axis] ?? 0.5) * 100, set: (v) => patch(id, { pin: { x: 0.5, y: 0.5, ...clipNow(id).pin, [axis]: v / 100 } }, N_("Pin Layer")), min: 0, max: 100, step: 50, unit: "%" });
    const hugTo = () => clipNow(id)?.hug?.to[0] || "";
    const setHug = (p) => patch(id, { hug: p && { to: [hugTo()], w: 60, h: 30, ...clipNow(id).hug, ...p } }, N_("Fit Around"));
    const list = others(id);
    return [
      section(N_("Copies"),
        row("Number", num({ get: () => rep()?.n || 1, set: (v) => setRep(v > 1 ? { n: Math.round(v) } : null), min: 1, max: 400 }), r ? select({ get: () => rep()?.mode || "line", set: (v) => setRep({ mode: v }), options: [{ value: "line", label: N_("In a row") }, { value: "grid", label: N_("Grid") }, { value: "radial", label: N_("Circle") }] }) : null),
        r?.mode === "grid" ? row("Columns", num({ get: () => rep()?.cols ?? 4, set: (v) => setRep({ cols: Math.round(v) }), min: 1, max: 100 })) : null,
        r && r.mode !== "radial" ? animRow(id, "Step X", "rep.x", {}) : null,
        r && r.mode !== "radial" ? animRow(id, "Step Y", "rep.y", {}) : null,
        r?.mode === "radial" ? animRow(id, "Radius", "rep.r", { min: 0 }) : null,
        r ? animRow(id, "Turn", "rep.rot", { step: 5, unit: "°" }) : null,
        r ? animRow(id, "Scale", "rep.s", { min: 0, max: 10, step: 1, unit: "%", scale: 100 }) : null,
        r ? animRow(id, "Last opacity", "rep.o", { min: 0, max: 1, step: 5, unit: "%", scale: 100 }) : null,
        r ? row("Delay", num({ get: () => rep()?.dt || 0, set: (v) => setRep({ dt: v }), step: 0.02, unit: "s", title: N_("Each copy starts this much later") })) : null,
        r ? row("Scatter", num({ get: () => rep()?.jx || 0, set: (v) => setRep({ jx: v }), min: 0, title: N_("Scatter X") }), num({ get: () => rep()?.jy || 0, set: (v) => setRep({ jy: v }), min: 0, title: N_("Scatter Y") }), num({ get: () => rep()?.jr || 0, set: (v) => setRep({ jr: v }), min: 0, unit: "°", title: N_("Scatter turn") })) : null),
      section(N_("Path and layout"),
        c.mp ? animRow(id, "Progress", "mp.p", { step: 1, unit: "%", scale: 100 }) : null,
        c.mp ? check(N_("Turn along the path"), () => clipNow(id)?.mp?.orient, (v) => patch(id, { mp: { ...clipNow(id).mp, orient: v || undefined } }, N_("Motion Path"))) : null,
        h("div.of-scene-insp__btns", ...(c.mp ? [btn("Edit points", () => ui.editPath({ id, what: "motion" }), "bezier2"), btn("Remove path", () => patch(id, { mp: null }, N_("Remove Motion Path")))] : [btn("Draw motion path", () => ui.editPath({ id, what: "motion-new" }), "bezier2")])),
        row("Anchored at", num({ ...pin("x"), title: N_("0 % keeps the left edge in place, 100 % the right one") }), num({ ...pin("y"), title: N_("0 % keeps the top edge in place, 100 % the bottom one") })),
        c.type === "shape" && c.shape.kind === "rect" && list.length ? row("Fits around", select({ get: hugTo, set: (v) => (v ? setHug({ to: [v] }) : setHug(null)), options: pick(list, N_("Nothing")), title: N_("The rectangle takes the size of another layer plus a margin") })) : null,
        c.hug ? row("Margin", num({ get: () => clipNow(id)?.hug?.w ?? 0, set: (v) => setHug({ w: v }) }), num({ get: () => clipNow(id)?.hug?.h ?? 0, set: (v) => setHug({ h: v }) })) : null),
    ];
  }

  function matte(c) {
    const id = c.id;
    const now = () => clipNow(id)?.matte;
    const list = others(id, (x) => x.start < M.clipEnd(c) && M.clipEnd(x) > c.start && x.matte?.clip !== id);
    return section(N_("Matte"),
      row("Shown through", select({ get: () => now()?.clip || "", set: (v) => patch(id, { matte: v ? { mode: "alpha", ...now(), clip: v } : null }, N_("Set Matte")), options: pick(list, N_("Nothing")) })),
      c.matte ? row("Uses", select({ get: () => now()?.mode, set: (v) => patch(id, { matte: { ...now(), mode: v } }, N_("Set Matte")), options: MATTE })) : h("p.of-scene-insp__hint", t("Shows this layer only where another layer is, for example a video inside a text.")));
  }

  /** Buttons with small drawings of easing curves. */
  function curves(set, list) {
    return h("div.of-scene-insp__curves", ...list.map(([label, e]) => {
      const p = (x, y) => `${(3 + x * 22).toFixed(1)} ${(22 - y * 16).toFixed(1)}`;
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("viewBox", "0 0 28 28");
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", `M${p(0, 0)}C${p(e[0], e[1])} ${p(e[2], e[3])} ${p(1, 1)}`);
      svg.append(path);
      const b = h("button.of-scene-insp__curve", { type: "button", title: t(label), "aria-label": t(label) }, svg);
      b.addEventListener("click", () => set(e));
      return b;
    }));
  }

  /** What decides which rows the sections of a clip have. */
  function keyOf(c) {
    const x = c.text;
    const s = c.shape;
    const comp = c.type === "comp" ? ui.model().comps[c.comp] : null;
    return [
      comp?.controls?.map((k) => k.id).join() || "",
      Object.keys(ui.model().media).length,
      x ? `${x.anim.in === "none" && x.anim.out === "none"}${!!x.color2}${!!x.accent}${x.n !== undefined}${["in", "loop", "out"].map((e) => motionOf(c, e).id).join()}` : "",
      s ? `${!!s.fill2}${s.grad}${!!s.stroke}${!!s.dash}` : "",
      c.rep ? c.rep.mode : "", !!c.mp, !!c.hug, !!c.matte, c.tin?.type, c.tout?.type,
    ].join(":");
  }

  return { controls, textRows, textMotion, setKind, shapeRows, shapeSections, layout, matte, curves, keyOf };
}
