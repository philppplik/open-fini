// Whiteboard UI: the infinite canvas of the board app (docs/office-board.md). Mounted by office/board/app.js; one
// instance per document becomes `app.officeUI`. Two stacked canvases: the scene (elements of the current page through
// render.js display lists and engine/backends/canvas.js, redrawn when the model or camera changes) and the overlay
// (selection, handles, ink in progress, laser, eraser; redrawn every animation frame while something moves).
//
// Input: pointer events (pen pressure, coalesced samples, palm rejection: once a stylus was seen, touch only pans and
// zooms), two-finger pinch, wheel (Ctrl/⌘ = zoom), Space or the middle button to pan, keyboard shortcuts while the
// board has focus (single-key tools, Delete, Mod+D/G/A, arrows). Every finished gesture is one commitOffice step.
// Comments: pins over the stage (one DOM button per open thread, clustered where they overlap) for the document's
// comment threads anchored with comments.js; the Comment tool (C) and "Add comment" place new ones. The sidebar
// (sidebar.js: Comments, Outline, Properties, Library) docks on the right and becomes a drawer on narrow windows.
// Instance API (used by commands/office-board.js and the Vibe tools): see the object returned by mountBoard().
import { mergeText } from "../../collab/merge3.js";
import { h } from "../../core/util.js";
import { t, N_ } from "../../i18n/index.js";
import { commitOffice } from "../../core/office.js";
import { registerEditor } from "../../core/open-edit.js";
import { ribbon, button, colorPicker, zoomControl, officeContextMenu, promptDialog } from "../toolkit/ui.js";
import { drawDisplayList, CanvasPool } from "../../engine/backends/canvas.js";
import { elementItems, inkOutline, rotationStemStart, wrapText, fitTextSize, stickyBox } from "./render.js";
import { measureText } from "./app.js";
import { pinNumbers } from "../../collab/anchors.js";
import { elementAnchor, pointAnchor, resolvePin, clusterPins, isBoardAnchor, anchorElementId, isUnread } from "./comments.js";
import { createBoardSidebar, anchorText } from "./sidebar.js";
import { setPanelSlot } from "../../ui/panels/slots.js";
import * as M from "./model.js";
import { snapToGrid, gridGeometry } from "../../engine/grid/grid.js";

const TOOLS = [
  { id: "select", icon: "cursor", label: N_("Select"), key: "V" },
  { id: "hand", icon: "hand-index-thumb", label: N_("Hand (pan)"), key: "H" },
  { id: "pen", icon: "pen", label: N_("Pen"), key: "P" },
  { id: "highlighter", icon: "brush", label: N_("Highlighter"), key: "M" },
  { id: "eraser", icon: "eraser", label: N_("Eraser"), key: "E" },
  { id: "laser", icon: "record", label: N_("Laser pointer"), key: "K" },
  { id: "rect", icon: "square", label: N_("Rectangle"), key: "R" },
  { id: "ellipse", icon: "circle", label: N_("Ellipse"), key: "O" },
  { id: "diamond", icon: "diamond", label: N_("Diamond"), key: "D" },
  { id: "line", icon: "slash-lg", label: N_("Line"), key: "L" },
  { id: "arrow", icon: "arrow-right", label: N_("Arrow (connector)"), key: "A" },
  { id: "text", icon: "fonts", label: N_("Text"), key: "T" },
  { id: "sticky", icon: "sticky", label: N_("Sticky note"), key: "N" },
  { id: "image", icon: "image", label: N_("Image"), key: "I" },
  { id: "frame", icon: "bounding-box", label: N_("Frame"), key: "F" },
  { id: "comment", icon: "chat-quote", label: N_("Comment"), key: "C" },
];
const SEEN_KEY = "openfini.board.seen."; // + document id: { threadId: ms } (this device only)
const GRID = 20;
const ISO_GRID = { type: "isometric", size: GRID * 2, subdivisions: 1 };
const HANDLE = 8;
const CLIP_MARK = "openfini-board";
const mod = (e) => (/Mac|iPhone|iPad/.test(navigator.platform || "") ? e.metaKey : e.ctrlKey);

export function mountBoard(host, doc, app) {
  const prj = doc.office;
  const view = (prj.view.board ||= { x: -40, y: -40, zoom: 1, grid: false, snap: false });
  const model = () => draft || prj.model;
  if (!prj.model.pages.some((p) => p.id === prj.view.boardPage)) prj.view.boardPage = M.sortedPages(prj.model)[0].id;
  const page = () => prj.view.boardPage;

  let draft = null; // model shown while a gesture runs (committed at its end)
  let tool = "select";
  const sel = new Set();
  const style = { stroke: "#1e1e1e", fill: null, fillStyle: "hachure", width: 2, dash: "solid", rough: 1, font: "hand", fontSize: 24, sticky: M.STICKY_COLORS[0], penWidth: 3 };
  let gesture = null;
  let laser = [];
  let isoGeo = null; // reused line buffers of isometric paper
  let editing = null; // { id, ta, created }
  let penSeen = false;
  let spaceDown = false;
  let hoverBind = null;
  let destroyed = false;
  let player = null; // an explanation being played (explain/player.js)

  // ------------------------------------------------------------------------------------------- DOM
  const scene = h("canvas.of-board__scene", { "aria-hidden": "true" });
  const overlay = h("canvas.of-board__overlay", { "aria-hidden": "true" });
  const stage = h("div.of-board__stage", { tabindex: "0", role: "application", "aria-label": t("Whiteboard canvas"), "aria-roledescription": t("whiteboard") }, scene, overlay);
  const live = h("div.of-board__live", { role: "status", "aria-live": "polite" });
  const toolButtons = new Map();
  const toolBtn = (d) => {
    const b = button({ icon: d.icon, label: `${t(d.label)} (${d.key})`, toggle: true, pressed: d.id === tool, onClick: () => setTool(d.id) });
    b.dataset.control = `board.${d.id}`;
    toolButtons.set(d.id, b);
    return b;
  };
  const strokePick = colorPicker({ label: N_("Stroke color"), icon: "pencil", value: style.stroke, onPick: (c) => applyStyle({ stroke: c || "#1e1e1e" }) });
  const fillPick = colorPicker({ label: N_("Fill color"), icon: "paint-bucket", value: null, allowNone: true, onPick: (c) => applyStyle({ fill: c || null }) });
  const widthSel = h("select.of-tk-input.of-board__select", { "aria-label": t("Stroke width"), "data-tip": t("Stroke width") }, [1, 2, 4, 8].map((w) => h("option", { value: String(w) }, t("{n} px", { n: w }))));
  widthSel.value = "2";
  widthSel.addEventListener("change", () => applyStyle({ width: +widthSel.value }));
  const dashSel = h("select.of-tk-input.of-board__select", { "aria-label": t("Line style"), "data-tip": t("Line style") }, h("option", { value: "solid" }, t("Solid")), h("option", { value: "dashed" }, t("Dashed")), h("option", { value: "dotted" }, t("Dotted")));
  dashSel.addEventListener("change", () => applyStyle({ dash: dashSel.value }));
  const fillSel = h("select.of-tk-input.of-board__select", { "aria-label": t("Fill style"), "data-tip": t("Fill style") }, h("option", { value: "hachure" }, t("Hatched")), h("option", { value: "cross" }, t("Cross-hatched")), h("option", { value: "solid" }, t("Solid fill")));
  fillSel.addEventListener("change", () => applyStyle({ fillStyle: fillSel.value }));
  const fontSel = h("select.of-tk-input.of-board__select", { "aria-label": t("Font"), "data-tip": t("Font") }, h("option", { value: "hand" }, t("Handwritten")), h("option", { value: "sans" }, t("Sans serif")), h("option", { value: "serif" }, t("Serif")), h("option", { value: "mono" }, t("Monospace")));
  fontSel.addEventListener("change", () => applyStyle({ font: fontSel.value }));
  const roughBtn = button({ icon: "feather", label: N_("Hand-drawn style"), toggle: true, pressed: true, onClick: () => toggleRough() });
  const gridBtn = button({ icon: "grid-3x3", label: N_("Show grid"), toggle: true, pressed: view.grid, onClick: () => toggleGrid() });
  const snapBtn = button({ icon: "magnet", label: N_("Snap to grid"), toggle: true, pressed: view.snap, onClick: () => toggleSnap() });
  const sideBtn = button({ icon: "layout-sidebar-inset-reverse", label: N_("Show or hide the sidebar"), shortcut: "Mod+\\", toggle: true, pressed: false, onClick: () => toggleSidebar() });
  const explainBtn = button({ icon: "mortarboard", label: N_("Explain…"), onClick: () => app.run("board.explain") });
  explainBtn.dataset.control = "board.explain";
  const syncLabs = () => (explainBtn.hidden = !app.prefs.labsExplain);
  syncLabs();
  const offPrefs = app.on("prefs", syncLabs);
  const zoom = zoomControl({ value: view.zoom, min: 0.1, max: 8, onChange: (z) => zoomAt(z, null) });
  const bar = ribbon([
    { id: "tools", label: N_("Tools"), items: TOOLS.slice(0, 6).map(toolBtn) },
    { id: "shapes", label: N_("Shapes"), items: TOOLS.slice(6, 11).map(toolBtn) },
    { id: "insert", label: N_("Insert"), items: [...TOOLS.slice(11, 15).map(toolBtn), explainBtn] },
    { id: "review", label: N_("Review"), items: [toolBtn(TOOLS[15]), sideBtn] },
    { id: "style", label: N_("Style"), items: [strokePick.el, fillPick.el, fillSel, widthSel, dashSel, roughBtn] },
    { id: "text", label: N_("Text"), items: [fontSel] },
    {
      id: "arrange",
      label: N_("Arrange"),
      items: [
        button({ icon: "collection", label: N_("Group"), onClick: () => group() }),
        button({ icon: "view-stacked", label: N_("Ungroup"), onClick: () => ungroup() }),
        button({ icon: "front", label: N_("Bring to front"), onClick: () => order("front") }),
        button({ icon: "back", label: N_("Send to back"), onClick: () => order("back") }),
        button({ icon: "align-start", label: N_("Align left"), onClick: () => align("left") }),
        button({ icon: "align-center", label: N_("Align centers"), onClick: () => align("center") }),
        button({ icon: "align-top", label: N_("Align top"), onClick: () => align("top") }),
        button({ icon: "distribute-horizontal", label: N_("Distribute horizontally"), onClick: () => distribute("horizontal") }),
        button({ icon: "trash", label: N_("Delete"), onClick: () => deleteSelection() }),
      ],
    },
    { id: "view", label: N_("View"), items: [gridBtn, snapBtn, zoom.el, button({ icon: "arrows-expand", label: N_("Zoom to fit"), onClick: () => fit() })] },
  ]);
  const pagesBar = h("div.of-board__pages", { role: "tablist", "aria-label": t("Pages") });
  const pinLayer = h("div.of-board__pins", { role: "group", "aria-label": t("Comment pins") });
  stage.append(pinLayer);
  const body = h("div.of-board__body", stage);
  const root = h("div.of-board", bar, body, pagesBar, live);
  host.replaceChildren(root);

  // ------------------------------------------------------------------------------------------- comments (state)
  let cm = null; // the comments host (ui/collab/comments-host.js), loaded with the board
  let cui = null; // the inline comment UI (composer, thread popover, pins), loaded on first use
  const lastPin = new Map(); // thread id -> last board point where its element was seen (pins of deleted elements stay there)
  const playEls = new Map(); // frame id -> Play button of an explanation
  const pinEls = new Map(); // thread id (or cluster key) -> pin button
  const seenStore = (() => {
    let map = {};
    try {
      map = JSON.parse(localStorage.getItem(SEEN_KEY + doc.id) || "{}") || {};
    } catch {
      map = {};
    }
    return {
      get: (id) => map[id] || 0,
      mark(id) {
        map[id] = Date.now();
        try {
          localStorage.setItem(SEEN_KEY + doc.id, JSON.stringify(map));
        } catch {
          /* private mode: unread marks last for this session */
        }
      },
    };
  })();
  const threads = () => (cm ? cm.threads(doc) : []);
  const onComments = () => {
    invalidate();
    sidebar.refresh("comments");
  };
  import("../../ui/collab/comments-host.js")
    .then((m) => {
      if (destroyed) return;
      cm = m.getComments(app);
      cm.events.addEventListener("change", onComments);
      return cm.commentUI().then((u) => {
        cui = u;
        onComments();
      });
    })
    .catch(() => {});

  // ------------------------------------------------------------------------------------------- sidebar
  const sidebar = createBoardSidebar({
    app,
    model: () => model(),
    page: () => page(),
    selection: () => [...sel],
    select: (ids) => setSelection(ids),
    reveal: (id) => inst.reveal(id, { zoom: true }),
    gotoPage: (id) => gotoPage(id),
    commit: (label, next) => commit(label, next),
    measure: measureText,
    threads,
    pinNumbers: () => pinNumbers(threads()),
    openThread: (id) => openThread(id),
    setResolved: (id, on) => cm?.setResolved(doc, id, on),
    addComment: () => addComment(),
    canComment: () => !!cm,
    myId: () => cm?.myId || "",
    seenAt: (id) => seenStore.get(id),
    markSeen: (id) => seenStore.mark(id),
    insertItem: (it) => insertItem(it),
    focusBoard: () => stage.focus({ preventScroll: true }),
    onToggle: (on) => {
      sideBtn.setAttribute("aria-pressed", String(on));
      requestAnimationFrame(resize);
    },
  });
  root.addEventListener("keydown", (e) => {
    if (mod(e) && e.key === "\\" && e.target !== stage) {
      e.preventDefault();
      e.stopPropagation();
      toggleSidebar();
    }
  });

  // ------------------------------------------------------------------------------------------- camera
  const toWorld = (sx, sy) => [sx / view.zoom + view.x, sy / view.zoom + view.y];
  const toScreen = (wx, wy) => [(wx - view.x) * view.zoom, (wy - view.y) * view.zoom];
  const eventPoint = (e) => {
    const r = stage.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  const snapV = (v) => (view.snap ? Math.round(v / GRID) * GRID : v);
  // on isometric paper, snapping goes to the nearest corner of the triangle grid (engine/grid/grid.js)
  const isoPaper = () => prj.model.pages.find((p) => p.id === page())?.paper === "iso";
  const snapP = (w) => {
    if (!view.snap || !isoPaper()) return [snapV(w[0]), snapV(w[1])];
    const s = snapToGrid(ISO_GRID, w[0], w[1], Infinity);
    return s ? [s.x, s.y] : [w[0], w[1]];
  };
  function zoomAt(z, at) {
    z = Math.max(0.1, Math.min(8, z));
    const r = stage.getBoundingClientRect();
    const [sx, sy] = at || [r.width / 2, r.height / 2];
    const [wx, wy] = toWorld(sx, sy);
    view.zoom = z;
    view.x = wx - sx / z;
    view.y = wy - sy / z;
    zoom.set(z);
    invalidate(true);
    app.emit("officestatus");
  }
  function fit(els = M.pageElements(model(), page())) {
    const b = M.unionBounds(els);
    const r = stage.getBoundingClientRect();
    if (!b || r.width < 10) {
      view.x = -40;
      view.y = -40;
      return zoomAt(1, [0, 0]);
    }
    const z = Math.max(0.1, Math.min(2, Math.min((r.width - 80) / Math.max(1, b.w), (r.height - 80) / Math.max(1, b.h))));
    view.zoom = z;
    view.x = b.x + b.w / 2 - r.width / 2 / z;
    view.y = b.y + b.h / 2 - r.height / 2 / z;
    zoom.set(z);
    invalidate(true);
    app.emit("officestatus");
  }

  // ------------------------------------------------------------------------------------------- images
  const images = new Map(); // media id → { bytes, ref | null, pending }
  function imageRef(id) {
    const md = model().media?.[id];
    if (!md?.bytes) return null;
    let c = images.get(id);
    if (c && c.bytes !== md.bytes) c = null;
    if (!c) {
      c = { bytes: md.bytes, ref: null };
      images.set(id, c);
      createImageBitmap(new Blob([md.bytes], { type: md.mime }))
        .then((bmp) => {
          c.ref = { id, width: bmp.width, height: bmp.height, source: bmp };
          invalidate(true);
        })
        .catch(() => {});
    }
    return c.ref;
  }
  const rctx = { measure: measureText, image: imageRef, key: "screen" };

  // ------------------------------------------------------------------------------------------- rendering
  const pool = new CanvasPool();
  let sceneDirty = true;
  let frame = 0;
  let size = { w: 0, h: 0, dpr: 1 };
  function invalidate(sceneToo = false) {
    if (sceneToo) sceneDirty = true;
    if (!frame && !destroyed) frame = requestAnimationFrame(paint);
  }
  function resize() {
    const r = stage.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(r.width));
    const hh = Math.max(1, Math.round(r.height));
    if (w === size.w && hh === size.h && dpr === size.dpr) return;
    size = { w, h: hh, dpr };
    for (const c of [scene, overlay]) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(hh * dpr);
    }
    invalidate(true);
  }
  const ro = new ResizeObserver(resize);
  ro.observe(stage);

  function paint() {
    frame = 0;
    if (destroyed) return;
    if (sceneDirty) {
      paintScene();
      editing?.place(); // the text field stays on its element while the board scrolls or zooms
    }
    paintOverlay();
    placePins();
    placePlays();
    if (laser.length) invalidate();
  }

  function paintScene() {
    sceneDirty = false;
    const ctx = scene.getContext("2d");
    const { dpr } = size;
    const m = model();
    rctx.board = m; // sub-board cards preview their page
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = m.background || "#ffffff";
    ctx.fillRect(0, 0, scene.width, scene.height);
    const pg = m.pages.find((p) => p.id === page());
    paintPaper(ctx, view.grid && pg?.paper === "plain" ? "grid" : pg?.paper || "plain");
    const [vx0, vy0] = toWorld(0, 0);
    const [vx1, vy1] = toWorld(size.w, size.h);
    const items = [];
    for (const el of M.pageElements(m, page())) {
      if (el.hidden || player?.hides(el)) continue;
      const b = M.bounds(el);
      if (b.x > vx1 || b.y > vy1 || b.x + b.w < vx0 || b.y + b.h < vy0) continue;
      const shown = editing?.id === el.id ? { ...el, text: "", name: el.type === "frame" ? el.name : undefined } : el;
      items.push(...elementItems(shown, rctx));
    }
    const z = view.zoom * dpr;
    drawDisplayList(ctx, { items }, { base: [z, 0, 0, z, -view.x * z, -view.y * z], pool, region: { x: 0, y: 0, w: scene.width, h: scene.height } });
  }

  function paintPaper(ctx, paper) {
    if (paper === "plain") return;
    const { dpr } = size;
    if (paper === "iso") {
      // isometric paper: lines at ±30° and vertical lines through the triangle corners
      const [x0, y0] = toWorld(0, 0);
      isoGeo = gridGeometry(ISO_GRID, { x: x0, y: y0, w: size.w / view.zoom, h: size.h / view.zoom }, view.zoom, isoGeo);
      if (!isoGeo.major.length) return;
      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.globalAlpha = isoGeo.majorAlpha;
      ctx.strokeStyle = "rgba(120, 130, 150, 0.35)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      const g = isoGeo.major;
      for (let i = 0; i < g.length; i += 4) {
        const [ax, ay] = toScreen(g[i], g[i + 1]);
        const [bx, by] = toScreen(g[i + 2], g[i + 3]);
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
      }
      ctx.stroke();
      ctx.restore();
      return;
    }
    const step = (paper === "lines" ? 32 : GRID) * view.zoom;
    if (step < 6) return;
    ctx.save();
    ctx.scale(dpr, dpr);
    const ox = (-view.x * view.zoom) % step;
    const oy = (-view.y * view.zoom) % step;
    ctx.fillStyle = ctx.strokeStyle = "rgba(120, 130, 150, 0.35)";
    ctx.lineWidth = 1;
    if (paper === "dots") {
      for (let x = ox; x < size.w; x += step) for (let y = oy; y < size.h; y += step) ctx.fillRect(x - 1, y - 1, 2, 2);
    } else {
      ctx.beginPath();
      if (paper === "grid") for (let x = ox; x < size.w; x += step) (ctx.moveTo(Math.round(x) + 0.5, 0), ctx.lineTo(Math.round(x) + 0.5, size.h));
      for (let y = oy; y < size.h; y += step) (ctx.moveTo(0, Math.round(y) + 0.5), ctx.lineTo(size.w, Math.round(y) + 0.5));
      ctx.stroke();
    }
    ctx.restore();
  }

  /** Handles of the selection: { box (world, unrotated), angle, center, handles: [{ id, x, y }] (screen) }. */
  function selectionFrame() {
    const m = model();
    const els = [...sel].map((id) => m.elements[id]).filter(Boolean);
    if (!els.length) return null;
    if (els.length === 1 && M.LINEAR.includes(els[0].type)) {
      const pts = M.absPoints(els[0]);
      return { linear: els[0], handles: [{ id: "p0", ...xy(toScreen(...pts[0])) }, { id: `p${pts.length - 1}`, ...xy(toScreen(...pts[pts.length - 1])) }] };
    }
    const single = els.length === 1 && !els[0].group;
    const box = single ? { x: els[0].x, y: els[0].y, w: els[0].w, h: els[0].h } : M.unionBounds(els);
    const angle = single ? els[0].angle || 0 : 0;
    const c = [box.x + box.w / 2, box.y + box.h / 2];
    const at = (fx, fy) => xy(toScreen(...M.rotate([box.x + box.w * fx, box.y + box.h * fy], c, angle)));
    const handles = [
      { id: "nw", ...at(0, 0) }, { id: "n", ...at(0.5, 0) }, { id: "ne", ...at(1, 0) }, { id: "e", ...at(1, 0.5) },
      { id: "se", ...at(1, 1) }, { id: "s", ...at(0.5, 1) }, { id: "sw", ...at(0, 1) }, { id: "w", ...at(0, 0.5) },
    ];
    const top = M.rotate([c[0], box.y], c, angle);
    const dir = [Math.sin(angle), -Math.cos(angle)];
    const [tx, ty] = toScreen(...top);
    handles.push({ id: "rot", x: tx + dir[0] * 24, y: ty + dir[1] * 24 });
    const locked = els.some((e) => e.locked);
    return { box, angle, center: c, handles: locked ? [] : els.length === 1 && els[0].type === "text" ? handles.filter((x) => ["nw", "ne", "se", "sw", "rot"].includes(x.id)) : handles, els };
  }
  const xy = ([x, y]) => ({ x, y });

  function paintOverlay() {
    const ctx = overlay.getContext("2d");
    const { dpr } = size;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, overlay.width, overlay.height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const accent = getComputedStyle(root).getPropertyValue("--of-accent").trim() || "#6b58e8";
    // ink in progress
    if (gesture?.kind === "ink" && gesture.points.length) {
      const pts = gesture.points.map(([x, y, p]) => [...toScreen(x, y), p]);
      ctx.save();
      if (gesture.type === "highlighter") {
        ctx.globalAlpha = 0.45;
        ctx.globalCompositeOperation = "multiply";
        ctx.strokeStyle = style.highlight || "#ffd43b";
        ctx.lineWidth = 18 * view.zoom;
        ctx.lineCap = ctx.lineJoin = "round";
        ctx.beginPath();
        pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        ctx.stroke();
      } else {
        ctx.fillStyle = style.stroke;
        const poly = inkOutline(pts, style.penWidth * view.zoom);
        ctx.beginPath();
        poly.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }
    if (player) {
      ctx.save();
      player.paint(ctx);
      ctx.restore();
    }
    // selection
    const f = gesture?.kind === "ink" ? null : selectionFrame();
    if (f) {
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1;
      if (!f.linear) {
        if (f.els.length > 1) for (const el of f.els) outline(ctx, el, accent, 0.45);
        const corners = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([fx, fy]) => toScreen(...M.rotate([f.box.x + f.box.w * fx, f.box.y + f.box.h * fy], f.center, f.angle)));
        ctx.beginPath();
        corners.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        ctx.closePath();
        ctx.stroke();
        const rot = f.handles.find((x) => x.id === "rot");
        const n = rot && rotationStemStart(f.handles);
        if (n) {
          ctx.beginPath();
          ctx.moveTo(n.x, n.y);
          ctx.lineTo(rot.x, rot.y);
          ctx.stroke();
        }
      }
      for (const hd of f.handles) {
        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        if (hd.id === "rot" || f.linear) ctx.arc(hd.x, hd.y, HANDLE / 2 + 1, 0, Math.PI * 2);
        else ctx.rect(hd.x - HANDLE / 2, hd.y - HANDLE / 2, HANDLE, HANDLE);
        ctx.fill();
        ctx.stroke();
      }
    }
    if (hoverBind) outline(ctx, hoverBind, accent, 1, 4);
    if (gesture?.kind === "marquee") {
      const { a, b } = gesture;
      const [x0, y0] = toScreen(Math.min(a[0], b[0]), Math.min(a[1], b[1]));
      const [x1, y1] = toScreen(Math.max(a[0], b[0]), Math.max(a[1], b[1]));
      ctx.fillStyle = "rgba(107, 88, 232, 0.08)";
      ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
      ctx.strokeStyle = accent;
      ctx.strokeRect(x0 + 0.5, y0 + 0.5, x1 - x0, y1 - y0);
    }
    if (gesture?.kind === "erase" && gesture.at) {
      const [x, y] = toScreen(...gesture.at);
      ctx.strokeStyle = "rgba(120,120,120,0.8)";
      ctx.beginPath();
      ctx.arc(x, y, 10, 0, Math.PI * 2);
      ctx.stroke();
    }
    // laser: a fading red trail
    const now = performance.now();
    laser = laser.filter((p) => now - p[2] < 900);
    if (laser.length > 1) {
      ctx.save();
      ctx.lineCap = ctx.lineJoin = "round";
      for (let i = 1; i < laser.length; i++) {
        const a = laser[i - 1];
        const b = laser[i];
        const life = 1 - (now - b[2]) / 900;
        ctx.strokeStyle = `rgba(255, 40, 40, ${Math.max(0, life)})`;
        ctx.lineWidth = 2 + 5 * life;
        ctx.beginPath();
        ctx.moveTo(...toScreen(a[0], a[1]));
        ctx.lineTo(...toScreen(b[0], b[1]));
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  function outline(ctx, el, color, alpha = 1, pad = 2) {
    const c = M.center(el);
    const pts = [[el.x - pad, el.y - pad], [el.x + el.w + pad, el.y - pad], [el.x + el.w + pad, el.y + el.h + pad], [el.x - pad, el.y + el.h + pad]].map((p) => toScreen(...M.rotate(p, c, el.angle || 0)));
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    ctx.stroke();
    ctx.restore();
  }

  // ------------------------------------------------------------------------------------------- model changes
  function commit(label, next, opts) {
    draft = null;
    if (next && next !== prj.model) commitOffice(doc, label, next, opts);
    invalidate(true);
  }
  const offChange = prj.on("change", () => {
    if (!prj.model.pages.some((p) => p.id === page())) prj.view.boardPage = M.sortedPages(prj.model)[0].id;
    for (const id of [...sel]) if (!prj.model.elements[id] || prj.model.elements[id].page !== page()) sel.delete(id);
    player?.update();
    renderPages();
    syncStyleControls();
    invalidate(true);
    sidebar.refresh();
    app.emit("officestatus");
  });

  function setSelection(ids, { announce = true } = {}) {
    sel.clear();
    for (const id of ids) if (model().elements[id]) sel.add(id);
    syncStyleControls();
    invalidate();
    sidebar.refresh("outline");
    sidebar.refresh("properties");
    app.emit("officestatus");
    if (announce) live.textContent = sel.size ? t("{n} selected", { n: sel.size }) : "";
  }

  function setTool(id) {
    if (!TOOLS.some((x) => x.id === id)) return;
    if (id === "image") return insertImage();
    tool = id;
    for (const [k, b] of toolButtons) b.setAttribute("aria-pressed", String(k === id));
    stage.dataset.tool = id;
    if (id !== "select") setSelection([], { announce: false });
    stage.focus({ preventScroll: true });
  }

  /** Style controls follow the selection; changing them restyles the selection and sets the default for new items. */
  function syncStyleControls() {
    const el = model().elements[[...sel][0]];
    if (!el) return;
    strokePick.set(el.stroke || null);
    fillPick.set(el.fill || null);
    if (el.width) widthSel.value = [1, 2, 4, 8].includes(el.width) ? String(el.width) : widthSel.value;
    dashSel.value = el.dash || "solid";
    fillSel.value = el.fillStyle || "hachure";
    if (el.font) fontSel.value = el.font;
    roughBtn.setAttribute("aria-pressed", String(!!el.rough));
  }

  function applyStyle(p) {
    Object.assign(style, p);
    if ("width" in p) style.penWidth = p.width + 1;
    if (!sel.size) return;
    const patches = {};
    for (const id of sel) {
      const el = prj.model.elements[id];
      if (!el || el.locked) continue;
      const q = { ...p };
      if (el.type === "sticky" && "fill" in q) q.fill = q.fill || M.STICKY_COLORS[0];
      if (el.type === "sticky" && "stroke" in q) delete q.stroke;
      if (el.type === "text" && "font" in q) Object.assign(q, M.textBox(el.text, el.fontSize, (s, z) => measureText(s, z, q.font)));
      patches[id] = q;
    }
    commit("Change Style", M.updateElements(prj.model, patches));
  }

  // ------------------------------------------------------------------------------------------- creation helpers
  /** Adds elements; what lies in a frame belongs to it and moves with it. */
  const added = (m, els) => M.assignFrames(M.addElements(m, els), els.map((e) => e.id));
  function newEl(type, props) {
    const base = { page: page(), stroke: style.stroke, width: style.width, dash: style.dash, rough: style.rough, font: style.font };
    if (M.SHAPES.includes(type)) Object.assign(base, { fill: style.fill, fillStyle: style.fillStyle });
    if (type === "sticky") Object.assign(base, { fill: style.sticky, stroke: "#1e1e1e" });
    if (type === "pen") Object.assign(base, { width: style.penWidth, rough: 0 });
    if (type === "highlighter") Object.assign(base, { stroke: style.highlight || "#ffd43b", width: 18, rough: 0 });
    if (type === "text") Object.assign(base, { fontSize: style.fontSize, fill: null });
    if (type === "frame") Object.assign(base, { stroke: "#868e96", width: 1, rough: 0 });
    return M.makeElement(type, { ...base, ...props });
  }

  // ------------------------------------------------------------------------------------------- pointer input
  const pointers = new Map();
  let pinch = null;
  stage.addEventListener("pointerdown", onDown);
  stage.addEventListener("pointermove", onMove);
  stage.addEventListener("pointerup", onUp);
  stage.addEventListener("pointercancel", onCancel);
  stage.addEventListener("lostpointercapture", (e) => gesture?.pointer === e.pointerId && onUp(e));
  stage.addEventListener("wheel", onWheel, { passive: false });
  stage.addEventListener("dblclick", onDouble);
  stage.addEventListener("contextmenu", onContext);

  const inEditor = (e) => !!editing?.ta.contains(e.target);
  const groupOf = (el) => (el.group ? Object.values(prj.model.elements).filter((x) => x.group === el.group).map((x) => x.id) : [el.id]);

  function onDown(e) {
    if (inEditor(e)) return; // a click into the text being written places the caret
    delete stage.dataset.ring;
    if (editing) finishEditing();
    stage.focus({ preventScroll: true });
    if (e.pointerType === "pen") penSeen = true;
    pointers.set(e.pointerId, eventPoint(e));
    if (pointers.size === 2 && e.pointerType === "touch") {
      // a second finger: pinch zoom and pan, the current gesture is dropped
      cancelGesture();
      const [a, b] = [...pointers.values()];
      pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], zoom: view.zoom, cam: [view.x, view.y] };
      return;
    }
    if (pointers.size > 2) return;
    const [sx, sy] = eventPoint(e);
    const w = toWorld(sx, sy);
    try {
      stage.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic or already released pointers */
    }
    const palm = e.pointerType === "touch" && penSeen; // palm rejection: with a stylus around, fingers navigate
    if (e.button === 1 || spaceDown || tool === "hand" || palm) {
      gesture = { kind: "pan", pointer: e.pointerId, start: [sx, sy], cam: [view.x, view.y] };
      stage.dataset.panning = "1";
      return;
    }
    if (e.button === 2) return;
    e.preventDefault();
    if (player && !player.done && tool === "select") return player.toggle(); // like a video: a click pauses and goes on
    const m = prj.model;
    const pt = snapP(w);
    switch (tool) {
      case "pen":
      case "highlighter":
        gesture = { kind: "ink", type: tool, pointer: e.pointerId, points: [[w[0], w[1], pressure(e)]] };
        break;
      case "eraser":
        gesture = { kind: "erase", pointer: e.pointerId, ids: new Set(), at: w };
        eraseAt(w);
        break;
      case "laser":
        gesture = { kind: "laser", pointer: e.pointerId };
        laser.push([w[0], w[1], performance.now()]);
        break;
      case "rect":
      case "ellipse":
      case "diamond":
      case "frame":
        gesture = { kind: "create", type: tool, pointer: e.pointerId, a: pt, b: pt };
        break;
      case "line":
      case "arrow": {
        const target = bindTarget(m, w);
        gesture = { kind: "connector", type: tool, pointer: e.pointerId, a: pt, b: pt, start: target ? { id: target.id } : null };
        break;
      }
      case "text": {
        gesture = null;
        const under = M.elementAt(m, page(), w[0], w[1], 6 / view.zoom);
        setTool("select"); // one text per press of T: the next click finishes it and does not start another
        if (under && !under.locked && (under.type === "text" || under.type === "sticky")) editText(under.id);
        else createText(pt);
        break;
      }
      case "sticky":
        gesture = null;
        createSticky(pt);
        break;
      case "comment":
        gesture = null;
        commentAt(w, M.elementAt(m, page(), w[0], w[1], 6 / view.zoom), { x: e.clientX, y: e.clientY });
        break;
      default:
        startSelectGesture(e, [sx, sy], w);
    }
    invalidate();
  }

  const pressure = (e) => (e.pointerType === "pen" && e.pressure > 0 ? e.pressure : 0.5);

  function startSelectGesture(e, s, w) {
    const m = prj.model;
    const f = selectionFrame();
    const reach = e.pointerType === "touch" ? HANDLE * 2.5 : HANDLE;
    const hd = f?.handles.filter((x) => Math.abs(x.x - s[0]) <= reach && Math.abs(x.y - s[1]) <= reach)
      .sort((p, q) => Math.hypot(p.x - s[0], p.y - s[1]) - Math.hypot(q.x - s[0], q.y - s[1]))[0];
    if (hd && f.linear) {
      gesture = { kind: "endpoint", pointer: e.pointerId, id: f.linear.id, end: hd.id === "p0" ? 0 : -1, base: m };
      return;
    }
    if (hd) {
      gesture = hd.id === "rot" ? { kind: "rotate", pointer: e.pointerId, f, start: Math.atan2(w[1] - f.center[1], w[0] - f.center[0]), base: m } : { kind: "resize", pointer: e.pointerId, handle: hd.id, f, base: m };
      return;
    }
    // an element under the pointer comes first, also inside a selected frame or a wide selection; elsewhere in the box of
    // the current selection (hollow shapes, gaps) the selection is dragged
    const inSel = f && !f.linear && !e.shiftKey && (() => {
      const [lx, ly] = M.rotate(w, f.center, -f.angle);
      return lx >= f.box.x && lx <= f.box.x + f.box.w && ly >= f.box.y && ly <= f.box.y + f.box.h;
    })();
    const under = M.elementAt(m, page(), w[0], w[1], 6 / view.zoom);
    const hit = under || (inSel ? m.elements[[...sel][0]] : null);
    if (hit) {
      if (e.shiftKey) {
        const ids = new Set(sel);
        const grp = M.expandSelection(m, [hit.id]).filter((id) => m.elements[id].group === hit.group || id === hit.id);
        for (const id of grp) ids.has(id) ? ids.delete(id) : ids.add(id);
        setSelection([...ids]);
      } else if (!sel.has(hit.id)) setSelection(groupOf(hit));
      gesture = { kind: "move", pointer: e.pointerId, start: w, base: m, ids: M.expandSelection(m, [...sel]), moved: false, dup: e.altKey, under: e.shiftKey ? null : under };
      return;
    }
    if (!e.shiftKey) setSelection([], { announce: false });
    gesture = { kind: "marquee", pointer: e.pointerId, a: w, b: w, keep: e.shiftKey ? [...sel] : [] };
  }

  function onMove(e) {
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, eventPoint(e));
    if (pinch && pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const z = Math.max(0.1, Math.min(8, (pinch.zoom * d) / Math.max(1, pinch.d)));
      // keep the world point under the start midpoint under the current midpoint
      const wx = pinch.mid[0] / pinch.zoom + pinch.cam[0];
      const wy = pinch.mid[1] / pinch.zoom + pinch.cam[1];
      view.zoom = z;
      view.x = wx - mid[0] / z;
      view.y = wy - mid[1] / z;
      zoom.set(z);
      invalidate(true);
      return;
    }
    const s = eventPoint(e);
    const w = toWorld(...s);
    if (!gesture) {
      if (tool === "line" || tool === "arrow") {
        const tgt = bindTarget(prj.model, w);
        if (tgt !== hoverBind) {
          hoverBind = tgt;
          invalidate();
        }
      }
      stage.style.cursor = tool === "select" ? hoverCursor(s, w) : "";
      return;
    }
    if (gesture.pointer !== e.pointerId) return;
    const g = gesture;
    const m = prj.model;
    switch (g.kind) {
      case "pan":
        view.x = g.cam[0] - (s[0] - g.start[0]) / view.zoom;
        view.y = g.cam[1] - (s[1] - g.start[1]) / view.zoom;
        invalidate(true);
        return;
      case "ink": {
        const samples = e.getCoalescedEvents?.() || [e];
        for (const ce of samples.length ? samples : [e]) {
          const [x, y] = toWorld(...eventPoint(ce));
          const last = g.points[g.points.length - 1];
          // light streamlining: follow the pointer at 65 %, removes jitter without lag
          const k = g.type === "pen" ? 0.65 : 0.5;
          const nx = last[0] + (x - last[0]) * k;
          const ny = last[1] + (y - last[1]) * k;
          if (Math.hypot(nx - last[0], ny - last[1]) * view.zoom > 0.75) g.points.push([nx, ny, pressure(ce)]);
        }
        invalidate();
        return;
      }
      case "erase":
        g.at = w;
        eraseAt(w);
        invalidate();
        return;
      case "laser":
        laser.push([w[0], w[1], performance.now()]);
        invalidate();
        return;
      case "create": {
        let b = snapP(w);
        if (e.shiftKey) {
          const d = Math.max(Math.abs(b[0] - g.a[0]), Math.abs(b[1] - g.a[1]));
          b = [g.a[0] + Math.sign(b[0] - g.a[0] || 1) * d, g.a[1] + Math.sign(b[1] - g.a[1] || 1) * d];
        }
        g.b = b;
        const el = newEl(g.type, { id: "draft", x: Math.min(g.a[0], b[0]), y: Math.min(g.a[1], b[1]), w: Math.abs(b[0] - g.a[0]), h: Math.abs(b[1] - g.a[1]), seed: 7 });
        draft = M.addElements(m, [el]);
        invalidate(true);
        return;
      }
      case "connector": {
        const tgt = bindTarget(m, w, g.start?.id);
        hoverBind = tgt;
        let b = snapP(w);
        if (e.shiftKey) b = snapAngle(g.a, b);
        g.b = b;
        g.end = tgt ? { id: tgt.id } : null;
        const el = newEl(g.type, { id: "draft", points: [g.a, b], start: g.start, end: g.end, seed: 7 });
        draft = M.addElements(m, [el]);
        invalidate(true);
        return;
      }
      case "endpoint": {
        const el = g.base.elements[g.id];
        const pts = M.absPoints(el);
        const i = g.end === 0 ? 0 : pts.length - 1;
        const other = el[g.end === 0 ? "end" : "start"]?.id;
        const tgt = bindTarget(g.base, w, other || g.id);
        hoverBind = tgt;
        pts[i] = snapP(w);
        g.bind = tgt ? { id: tgt.id } : null;
        const next = M.withAbsPoints({ ...el, [g.end === 0 ? "start" : "end"]: g.bind }, pts);
        draft = M.layoutConnectors({ ...g.base, elements: { ...g.base.elements, [g.id]: next } });
        invalidate(true);
        return;
      }
      case "move": {
        let dx = w[0] - g.start[0];
        let dy = w[1] - g.start[1];
        if (!g.moved && Math.hypot(dx, dy) * view.zoom < 3) return;
        if (e.shiftKey) Math.abs(dx) > Math.abs(dy) ? (dy = 0) : (dx = 0);
        if (view.snap) {
          const b = M.unionBounds(g.ids.map((id) => g.base.elements[id]));
          const [sx, sy] = snapP([b.x + dx, b.y + dy]);
          dx = sx - b.x;
          dy = sy - b.y;
        }
        g.moved = true;
        let base = g.base;
        let ids = g.ids;
        if (g.dup && !g.copy) {
          const r = M.duplicateElements(g.base, [...sel], 0, 0);
          g.copy = r;
        }
        if (g.copy) {
          base = g.copy.model;
          ids = M.expandSelection(base, g.copy.ids);
        }
        draft = M.moveElements(base, ids, dx, dy);
        invalidate(true);
        return;
      }
      case "resize":
        draft = resizeDraft(g, w, e.shiftKey);
        invalidate(true);
        return;
      case "rotate": {
        let a = Math.atan2(w[1] - g.f.center[1], w[0] - g.f.center[0]) - g.start;
        if (e.shiftKey) a = Math.round((g.f.angle + a) / (Math.PI / 12)) * (Math.PI / 12) - g.f.angle;
        draft = M.rotateElements(g.base, M.expandSelection(g.base, [...sel]), g.f.center, a);
        invalidate(true);
        return;
      }
      case "marquee": {
        g.b = w;
        const r = { x: Math.min(g.a[0], w[0]), y: Math.min(g.a[1], w[1]), w: Math.abs(w[0] - g.a[0]), h: Math.abs(w[1] - g.a[1]) };
        const inside = M.elementsInRect(m, page(), r).map((x) => x.id);
        setSelection([...new Set([...g.keep, ...inside])], { announce: false });
        return;
      }
    }
  }

  function onUp(e) {
    pointers.delete(e.pointerId);
    if (pinch) {
      if (pointers.size < 2) pinch = null;
      app.emit("officestatus");
      return;
    }
    const g = gesture;
    if (!g || (g.pointer !== e.pointerId && e.type !== "lostpointercapture")) return;
    gesture = null;
    hoverBind = null;
    delete stage.dataset.panning;
    const m = prj.model;
    switch (g.kind) {
      case "pan":
        app.emit("officestatus");
        break;
      case "ink": {
        const pts = simplify(g.points, 0.6 / view.zoom);
        const el = newEl(g.type, { x: 0, y: 0, points: pts.map(([x, y, p]) => [Math.round(x * 100) / 100, Math.round(y * 100) / 100, Math.round(p * 100) / 100]) });
        commit(g.type === "pen" ? "Draw" : "Highlight", added(m, [el]));
        break;
      }
      case "erase":
        commit("Erase", g.ids.size ? M.removeElements(m, [...g.ids]) : null);
        break;
      case "create": {
        let { a, b } = g;
        if (Math.hypot(b[0] - a[0], b[1] - a[1]) * view.zoom < 6) {
          const [dw, dh] = g.type === "frame" ? [480, 320] : [160, 100];
          a = [a[0] - dw / 2, a[1] - dh / 2];
          b = [a[0] + dw, a[1] + dh];
        }
        const el = newEl(g.type, { x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(b[0] - a[0]), h: Math.abs(b[1] - a[1]) });
        let next = M.addElements(m, [el]);
        next = g.type === "frame" ? M.assignFrames(next, M.pageElements(next, page()).map((x) => x.id)) : M.assignFrames(next, [el.id]);
        commit(g.type === "frame" ? "Add Frame" : "Add Shape", next);
        setTool("select");
        setSelection([el.id]);
        break;
      }
      case "connector": {
        const { a, b } = g;
        if (Math.hypot(b[0] - a[0], b[1] - a[1]) * view.zoom < 6) {
          draft = null;
          invalidate(true);
          break;
        }
        const el = newEl(g.type, { points: [a, b], start: g.start, end: g.end && g.end.id !== g.start?.id ? g.end : null });
        commit(g.type === "arrow" ? "Add Arrow" : "Add Line", added(m, [el]));
        setTool("select");
        setSelection([el.id]);
        break;
      }
      case "endpoint":
      case "resize":
      case "rotate":
        commit(g.kind === "rotate" ? "Rotate" : g.kind === "resize" ? "Resize" : "Connect", draft);
        break;
      case "move":
        if (!g.moved) {
          draft = null;
          if (g.under && sel.size > 1 && m.elements[g.under.id]) setSelection(groupOf(m.elements[g.under.id])); // a plain click picks one out of many
          break;
        }
        {
          const ids = g.copy ? M.expandSelection(draft, g.copy.ids) : g.ids;
          commit(g.copy ? "Duplicate" : "Move", M.assignFrames(draft, ids));
          if (g.copy) setSelection(g.copy.ids);
        }
        break;
      case "marquee":
        invalidate();
        break;
    }
    app.emit("officestatus");
  }

  function onCancel(e) {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    if (gesture?.pointer === e.pointerId) cancelGesture();
  }
  function cancelGesture() {
    gesture = null;
    draft = null;
    hoverBind = null;
    delete stage.dataset.panning;
    invalidate(true);
  }

  function onWheel(e) {
    e.preventDefault();
    const s = eventPoint(e);
    if (e.ctrlKey || e.metaKey) zoomAt(view.zoom * Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0025)), s);
    else {
      const k = e.deltaMode ? 20 : 1;
      view.x += ((e.shiftKey ? e.deltaY : e.deltaX) * k) / view.zoom;
      view.y += (e.shiftKey ? 0 : e.deltaY * k) / view.zoom;
      invalidate(true);
    }
  }

  function hoverCursor(s, w) {
    const f = selectionFrame();
    const hd = f?.handles.find((x) => Math.abs(x.x - s[0]) <= HANDLE && Math.abs(x.y - s[1]) <= HANDLE);
    if (hd) return hd.id === "rot" ? "grab" : f.linear ? "crosshair" : { n: "ns-resize", s: "ns-resize", e: "ew-resize", w: "ew-resize", nw: "nwse-resize", se: "nwse-resize", ne: "nesw-resize", sw: "nesw-resize" }[hd.id];
    return M.elementAt(prj.model, page(), w[0], w[1], 6 / view.zoom) ? "move" : "";
  }

  const bindTarget = (m, w, except = null) => M.bindTargetAt(m, page(), w[0], w[1], { pad: 12 / view.zoom, except });

  const snapAngle = (a, b) => {
    const ang = Math.round(Math.atan2(b[1] - a[1], b[0] - a[0]) / (Math.PI / 12)) * (Math.PI / 12);
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return [a[0] + Math.cos(ang) * d, a[1] + Math.sin(ang) * d];
  };

  function eraseAt(w) {
    const g = gesture;
    const base = prj.model;
    let changed = false;
    for (const el of M.pageElements(base, page())) {
      if (g.ids.has(el.id) || el.locked || el.hidden || el.type === "frame") continue;
      if (M.hitTest(el, w[0], w[1], 10 / view.zoom)) {
        g.ids.add(el.id);
        changed = true;
      }
    }
    if (changed) {
      const faded = {};
      for (const id of g.ids) faded[id] = { opacity: 0.2 };
      draft = { ...base, elements: { ...base.elements, ...Object.fromEntries(Object.entries(faded).map(([id, p]) => [id, { ...base.elements[id], ...p }])) } };
      invalidate(true);
    }
  }

  function resizeDraft(g, w, keepRatio) {
    const { f, handle } = g;
    const ids = M.expandSelection(g.base, [...sel]);
    const single = f.els.length === 1 && ids.length === 1;
    // pointer in the selection's unrotated frame
    const [lx, ly] = M.rotate(w, f.center, -f.angle);
    const b = f.box;
    let x0 = b.x;
    let y0 = b.y;
    let x1 = b.x + b.w;
    let y1 = b.y + b.h;
    if (handle.includes("w")) x0 = snapV(lx);
    if (handle.includes("e")) x1 = snapV(lx);
    if (handle.includes("n")) y0 = snapV(ly);
    if (handle.includes("s")) y1 = snapV(ly);
    const textOnly = single && f.els[0].type === "text";
    if ((keepRatio || textOnly || f.els[0].type === "image") && b.w && b.h && handle.length === 2) {
      const sx = (x1 - x0) / b.w;
      const sy = (y1 - y0) / b.h;
      const s = Math.abs(sx) > Math.abs(sy) ? sx : sy;
      if (handle.includes("w")) x0 = x1 - b.w * s * Math.sign(sx || 1) * Math.sign(s);
      else x1 = x0 + b.w * Math.abs(s) * Math.sign(sx || 1);
      if (handle.includes("n")) y0 = y1 - b.h * Math.abs(s) * Math.sign(sy || 1);
      else y1 = y0 + b.h * Math.abs(s) * Math.sign(sy || 1);
    }
    const nb = { x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.max(1, Math.abs(x1 - x0)), h: Math.max(1, Math.abs(y1 - y0)) };
    if (single) {
      // keep the opposite corner fixed in world space under rotation
      const lc = [nb.x + nb.w / 2, nb.y + nb.h / 2];
      const wc = M.rotate(lc, f.center, f.angle);
      const box = { x: wc[0] - nb.w / 2, y: wc[1] - nb.h / 2, w: nb.w, h: nb.h };
      const el = g.base.elements[ids[0]];
      return M.updateElements(g.base, { [el.id]: M.resizeElement(el, box) });
    }
    return M.resizeElements(g.base, ids, b, nb);
  }

  /** Ramer–Douglas–Peucker on ink samples (keeps pressure). */
  function simplify(pts, tol) {
    if (pts.length < 3) return pts;
    const keep = new Uint8Array(pts.length);
    keep[0] = keep[pts.length - 1] = 1;
    const stack = [[0, pts.length - 1]];
    while (stack.length) {
      const [a, b] = stack.pop();
      let best = -1;
      let bd = tol;
      for (let i = a + 1; i < b; i++) {
        const d = M.distToPolyline(pts[i][0], pts[i][1], [pts[a], pts[b]]);
        if (d > bd) [best, bd] = [i, d];
      }
      if (best > 0) {
        keep[best] = 1;
        stack.push([a, best], [best, b]);
      }
    }
    return pts.filter((_, i) => keep[i]);
  }

  // ------------------------------------------------------------------------------------------- text editing
  function createText(pt) {
    const el = newEl("text", { x: pt[0], y: pt[1] - style.fontSize * 0.6, text: "", ...M.textBox("", style.fontSize) });
    draft = M.addElements(prj.model, [el]);
    editText(el.id, true);
  }
  function createSticky(pt) {
    const el = newEl("sticky", { x: pt[0] - 100, y: pt[1] - 100 });
    const next = M.assignFrames(M.addElements(prj.model, [el]), [el.id]);
    commit("Add Sticky Note", next);
    setTool("select");
    setSelection([el.id]);
    editText(el.id);
  }

  function onDouble(e) {
    if (inEditor(e)) return;
    const w = toWorld(...eventPoint(e));
    if (player && !player.done) return;
    const hit = M.elementAt(prj.model, page(), w[0], w[1], 6 / view.zoom);
    if (hit?.type === "frame" && hit.explain) return playExplanation(hit.id);
    if (hit?.type === "portal" && prj.model.pages.some((p) => p.id === hit.target)) return gotoPage(hit.target);
    if (hit && !hit.locked && M.OBJECT_TYPES.includes(hit.type)) return editObject(hit.id);
    if (hit && !hit.locked && hit.type !== "image" && hit.type !== "ink" && !M.INK.includes(hit.type)) return editText(hit.id);
    if (!hit && tool === "select") createText(snapP(w));
  }

  function editText(id, created = false) {
    if (editing) finishEditing();
    const el = model().elements[id];
    if (!el || el.type === "ink" || el.type === "image") return;
    setSelection([id], { announce: false });
    const frame = el.type === "frame";
    const value = frame ? el.name || "" : el.text || "";
    const ta = h("textarea.of-board__editor", { "data-open-edit": "", "aria-label": frame ? t("Frame name") : t("Text"), spellcheck: "true", value });
    ta.value = value;
    const place = () => {
      const cur = model().elements[id] || el;
      const z = view.zoom;
      const measure = (s, sz) => measureText(s, sz, cur.font);
      const wish = frame ? 14 : cur.fontSize || 20;
      const size = (cur.type === "sticky" ? fitTextSize(ta.value, stickyBox(cur), wish, measure) : wish) * z;
      const fam = { hand: '"Comic Sans MS", "Segoe Print", cursive', sans: "Helvetica, Arial, sans-serif", serif: "Georgia, serif", mono: '"Courier New", monospace' }[frame ? "sans" : cur.font] || "sans-serif";
      let box;
      let top = 0; // the text of shapes and notes is centered, also while it is written
      if (cur.type === "text") {
        const tb = M.textBox(ta.value || " ", cur.fontSize, (s, sz) => measureText(s, sz, cur.font));
        box = { x: cur.x, y: cur.y, w: Math.max(tb.w + cur.fontSize, 40), h: tb.h + 4 };
      } else if (frame) box = { x: cur.x, y: cur.y - 22, w: Math.max(cur.w, 120), h: 20 };
      else if (M.LINEAR.includes(cur.type)) {
        const pts = M.absPoints(cur);
        const mid = pts[Math.floor((pts.length - 1) / 2)];
        const nx = pts[Math.min(pts.length - 1, Math.floor((pts.length - 1) / 2) + 1)];
        box = { x: (mid[0] + nx[0]) / 2 - 80, y: (mid[1] + nx[1]) / 2 - size / z, w: 160, h: (size / z) * 2 };
      } else {
        const k = { ellipse: 0.15, diamond: 0.22 }[cur.type];
        const [px, py] = cur.type === "sticky" ? [12, 12] : k ? [cur.w * k, cur.h * k] : [8, 6];
        box = { x: cur.x + px, y: cur.y + py, w: cur.w - px * 2, h: cur.h - py * 2 };
        top = Math.max(0, (box.h - (wrapText(ta.value, box.w, size / z, measure).length * size * 1.25) / z) / 2);
      }
      const [sx, sy] = toScreen(box.x, box.y);
      Object.assign(ta.style, { left: `${sx}px`, top: `${sy}px`, width: `${box.w * z}px`, height: `${box.h * z}px`, paddingTop: `${top * z}px`, fontSize: `${size}px`, fontFamily: fam, color: cur.type === "sticky" ? "#1e1e1e" : frame ? "#868e96" : cur.stroke, textAlign: frame ? "left" : cur.align || (cur.type === "text" ? "left" : "center"), transform: cur.angle && !M.LINEAR.includes(cur.type) ? `rotate(${cur.angle}rad)` : "", transformOrigin: `${(cur.x + cur.w / 2 - box.x) * z}px ${(cur.y + cur.h / 2 - box.y) * z}px` });
    };
    ta.addEventListener("input", place);
    ta.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Escape" || (e.key === "Enter" && (mod(e) || frame))) {
        e.preventDefault();
        finishEditing();
        stage.focus({ preventScroll: true });
      }
    });
    ta.addEventListener("blur", () => editing?.ta === ta && finishEditing());
    editing = { id, ta, created, place, was: value };
    stage.append(ta);
    place();
    invalidate(true);
    requestAnimationFrame(() => {
      ta.focus();
      ta.select();
    });
  }

  const offEdit = registerEditor(doc, () => {
    const ed = editing;
    const el = ed && (draft || prj.model).elements[ed.id];
    if (!el) return;
    const text = ed.ta.value.replace(/\s+$/, "");
    if (el.type === "text" && !text.trim()) return ed.created ? undefined : finishEditing(); // nothing typed yet, or emptied: the text goes
    const base = draft || prj.model;
    const next = withText(base, el, ed, text);
    ed.was = text;
    if (!next) return;
    commit(ed.created ? "Add Text" : "Edit Text", next);
    ed.created = false;
  });

  /** The model `base` with the text typed in `ed`, or null when that changes nothing. */
  function withText(base, el, ed, text) {
    const now = (el.type === "frame" ? el.name : el.text) || "";
    if (now !== ed.was) text = mergeText(ed.was, text, now); // somebody else wrote in it meanwhile: both changes stay
    const patch = el.type === "frame" ? { name: text || t("Frame") } : { text };
    if (el.type === "text") Object.assign(patch, M.textBox(text, el.fontSize, (s, sz) => measureText(s, sz, el.font)));
    if (now === text && !ed.created) return null;
    const next = M.updateElements(base, { [el.id]: patch });
    return ed.created ? M.assignFrames(next, [el.id]) : next;
  }

  function finishEditing() {
    const ed = editing;
    if (!ed) return;
    editing = null;
    ed.ta.remove();
    const base = draft || prj.model;
    const el = base.elements[ed.id];
    draft = null;
    if (!el) return invalidate(true);
    const text = ed.ta.value.replace(/\s+$/, "");
    const next = withText(base, el, ed, text);
    if (el.type === "text" && !(next ? next.elements[el.id].text : text).trim()) {
      commit("Delete Text", ed.created ? null : M.removeElements(prj.model, [el.id]));
      setSelection([]);
      return;
    }
    if (!next) return doc.unmarkTyped(), invalidate(true); // nothing changed
    commit(ed.created ? "Add Text" : "Edit Text", next);
  }

  // ------------------------------------------------------------------------------------------- keyboard
  stage.addEventListener("keydown", (e) => {
    if (e.target !== stage) return;
    const k = e.key;
    const m = prj.model;
    const ids = [...sel];
    const done = () => (e.preventDefault(), e.stopPropagation());
    if (player?.key(e)) return done();
    if (k === " " && !e.repeat) {
      spaceDown = true;
      stage.dataset.space = "1";
      return done();
    }
    if (mod(e)) {
      const lk = k.toLowerCase();
      if (k === "\\") return done(), toggleSidebar();
      if (lk === "a") return done(), setSelection(M.pageElements(m, page()).map((x) => x.id));
      if (lk === "d") return done(), duplicate();
      if (lk === "g") return done(), e.shiftKey ? ungroup() : group();
      if (k === "]" || k === "}") return done(), order(e.shiftKey ? "front" : "forward");
      if (k === "[" || k === "{") return done(), order(e.shiftKey ? "back" : "backward");
      if (k === "0") return done(), zoomAt(1, null);
      if (k === "=" || k === "+") return done(), zoomAt(view.zoom * 1.25, null);
      if (k === "-") return done(), zoomAt(view.zoom / 1.25, null);
      return;
    }
    if (e.altKey) return;
    if (k === "Escape" && gesture) return done(), cancelGesture(); // Escape takes back what is being drawn or dragged
    if (k === "Delete" || k === "Backspace") return done(), deleteSelection();
    if (k === "Escape") return done(), sel.size ? setSelection([]) : setTool("select");
    if (k === "Enter" && ids.length === 1) return done(), editText(ids[0]);
    if (k === "!" || (e.shiftKey && e.code === "Digit1")) return done(), fit();
    if (k.startsWith("Arrow") && ids.length) {
      const d = e.shiftKey ? 10 : 1;
      const [dx, dy] = { ArrowLeft: [-d, 0], ArrowRight: [d, 0], ArrowUp: [0, -d], ArrowDown: [0, d] }[k];
      done();
      return commit("Nudge", M.moveElements(m, M.expandSelection(m, ids), dx, dy), { coalesce: "board-nudge" });
    }
    if (k === "PageDown" || k === "PageUp") return done(), gotoPage(k === "PageDown" ? 1 : -1);
    const tl = TOOLS.find((x) => x.key === k.toUpperCase());
    if (tl && !e.shiftKey) return done(), setTool(tl.id);
  });
  // the focus frame is for people who arrive with the Tab key; shortcuts and clicks do not draw it around the board
  stage.addEventListener("blur", () => delete stage.dataset.ring);
  stage.addEventListener("keyup", (e) => {
    if (e.key === "Tab" && e.target === stage) stage.dataset.ring = "1";
    if (e.key === " ") {
      spaceDown = false;
      delete stage.dataset.space;
    }
  });

  // ------------------------------------------------------------------------------------------- clipboard and files
  const selectedEls = () => M.expandSelection(prj.model, [...sel]).map((id) => prj.model.elements[id]).sort(M.byZ);
  function clipPayload() {
    const els = selectedEls();
    if (!els.length) return null;
    const media = {};
    for (const e of els) if (e.media && prj.model.media[e.media]?.bytes) media[e.media] = { ...prj.model.media[e.media], bytes: undefined, data: M.toBase64(prj.model.media[e.media].bytes) };
    return { text: els.map(M.elementText).filter(Boolean).join("\n"), json: JSON.stringify({ [CLIP_MARK]: 1, elements: els, media }) };
  }
  let internalClip = null;
  root.addEventListener("copy", (e) => {
    if (editing || e.target !== stage) return;
    const p = clipPayload();
    if (!p) return;
    internalClip = p.json;
    e.clipboardData.setData("text/plain", p.json);
    e.preventDefault();
  });
  root.addEventListener("cut", (e) => {
    if (editing || e.target !== stage) return;
    const p = clipPayload();
    if (!p) return;
    internalClip = p.json;
    e.clipboardData.setData("text/plain", p.json);
    e.preventDefault();
    deleteSelection("Cut");
  });
  root.addEventListener("paste", (e) => {
    if (editing || e.target !== stage) return;
    const files = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith("image/"));
    e.preventDefault();
    if (files.length) return files.forEach((f) => insertImageFile(f));
    pasteText(e.clipboardData?.getData("text/plain") || "");
  });
  const LIB_MIME = "application/x-openfini-board-item";
  stage.addEventListener("dragover", (e) => {
    const types = e.dataTransfer?.types || [];
    if (types.includes("Files") || types.includes(LIB_MIME)) e.preventDefault();
  });
  stage.addEventListener("drop", (e) => {
    const lib = e.dataTransfer?.getData(LIB_MIME);
    if (lib) {
      e.preventDefault();
      try {
        insertItem(JSON.parse(lib), toWorld(...eventPoint(e)));
      } catch {
        /* not ours */
      }
      return;
    }
    const files = [...(e.dataTransfer?.files || [])].filter((f) => f.type.startsWith("image/"));
    if (!files.length) return;
    e.preventDefault();
    e.stopPropagation();
    const w = toWorld(...eventPoint(e));
    files.forEach((f, i) => insertImageFile(f, [w[0] + i * 24, w[1] + i * 24]));
  });

  async function pasteText(text) {
    if (!text) return;
    let json = null;
    try {
      json = text.trim().startsWith("{") ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    const m = prj.model;
    const at = toWorld(size.w / 2, size.h / 2);
    if (json?.[CLIP_MARK] && Array.isArray(json.elements)) {
      const media = { ...m.media };
      for (const [id, md] of Object.entries(json.media || {})) if (!media[id] && md.data) media[id] = { id, mime: md.mime, name: md.name || "", w: md.w, h: md.h, bytes: M.fromBase64(md.data) };
      const src = M.normalizeBoard({ pages: [{ id: page() }], elements: Object.fromEntries(json.elements.map((x) => [x.id, { ...x, page: page() }])) });
      const box = M.unionBounds(Object.values(src.elements)) || { x: 0, y: 0, w: 0, h: 0 };
      const merged = { ...m, media, elements: { ...m.elements } };
      // paste into a scratch model, then copy with fresh ids next to the viewport center
      const scratch = { ...merged, elements: { ...merged.elements, ...src.elements } };
      const r = M.duplicateElements(scratch, Object.keys(src.elements), at[0] - box.x - box.w / 2, at[1] - box.y - box.h / 2, page());
      const elements = { ...r.model.elements };
      for (const id of Object.keys(src.elements)) if (!m.elements[id]) delete elements[id];
      commit("Paste", { ...r.model, elements });
      setSelection(r.ids);
      return;
    }
    if (json?.type === "excalidraw/clipboard" || json?.type === "excalidraw") {
      const { readExcalidraw } = await import("./formats.js");
      const src = readExcalidraw({ elements: json.elements || [], files: json.files || {} });
      const els = Object.values(src.elements);
      const box = M.unionBounds(els) || { x: 0, y: 0, w: 0, h: 0 };
      const moved = els.map((x) => ({ ...x, page: page(), z: "", id: M.newId(), x: x.x + at[0] - box.x - box.w / 2, y: x.y + at[1] - box.y - box.h / 2, start: null, end: null }));
      commit("Paste", added({ ...m, media: { ...m.media, ...src.media } }, moved));
      setSelection(moved.map((x) => x.id));
      return;
    }
    const el = newEl("text", { x: at[0], y: at[1], text: text.slice(0, 5000), ...M.textBox(text.slice(0, 5000), style.fontSize, (s, sz) => measureText(s, sz, style.font)) });
    commit("Paste", added(m, [el]));
    setSelection([el.id]);
  }

  function insertImage() {
    const input = h("input", { type: "file", accept: "image/png,image/jpeg,image/gif,image/webp,image/svg+xml", multiple: true, style: { display: "none" } });
    input.addEventListener("change", () => {
      [...input.files].forEach((f, i) => insertImageFile(f, null, i));
      input.remove();
    });
    root.append(input);
    input.click();
  }

  /** `known`: the size of a picture that createImageBitmap cannot measure (SVG). */
  async function insertImageFile(file, at = null, i = 0, known = null) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.length > 20 * 1024 * 1024) return app.toast(t("“{name}” is larger than 20 MB.", { name: file.name }), "warning");
    let w = 320;
    let hh = 240;
    let natural = [w, hh];
    if (known) {
      natural = [known.w, known.h];
      [w, hh] = natural;
    } else try {
      const bmp = await createImageBitmap(new Blob([bytes], { type: file.type }));
      const s = Math.min(1, 480 / Math.max(bmp.width, bmp.height));
      w = bmp.width * s;
      hh = bmp.height * s;
      natural = [bmp.width, bmp.height];
      bmp.close?.();
    } catch {
      return app.toast(t("“{name}” is not an image this app can show.", { name: file.name }), "warning");
    }
    const id = M.newId("m");
    const c = at || toWorld(size.w / 2 + i * 24, size.h / 2 + i * 24);
    const m = prj.model;
    const el = newEl("image", { x: c[0] - w / 2, y: c[1] - hh / 2, w, h: hh, media: id, stroke: null, fill: null });
    commit("Insert Image", added({ ...m, media: { ...m.media, [id]: { id, mime: file.type || "image/png", name: file.name || "", w: natural[0], h: natural[1], bytes } } }, [el]));
    setTool("select");
    setSelection([el.id]);
  }

  // ------------------------------------------------------------------------------------------- rich objects
  const OBJECT_SIZE = { table: [320, 120], chart: [480, 320], plot: [480, 360], math: [260, 80], portal: [240, 140] };
  /** Insert ▸ Table / Chart / Graph / Formula / Sub-board: a dialog, then the object at the view center. */
  async function insertObject(kind) {
    const { objectDialog } = await import("./object-dialogs.js");
    const props = await objectDialog(kind);
    if (!props) return;
    const c = toWorld(size.w / 2, size.h / 2);
    let [w, hh] = OBJECT_SIZE[kind];
    if (kind === "math") {
      const { mathSize } = await import("./objects.js");
      ({ w, h: hh } = mathSize(props.tex, 28, (s, z) => measureText(s, z, "serif")));
    }
    if (kind === "table") [w, hh] = [Math.max(160, props.rows[0].length * 130), Math.max(40, props.rows.length * 36)];
    let m = prj.model;
    const extra = {};
    if (kind === "portal") {
      const r = M.addPage(m, { name: props.name, after: page() });
      m = r.model;
      extra.target = r.page;
    }
    const el = newEl(kind, { x: c[0] - w / 2, y: c[1] - hh / 2, w, h: hh, ...props, ...extra });
    commit(kind === "portal" ? "Add Sub-board" : "Insert", added(m, [el]));
    setTool("select");
    setSelection([el.id]);
  }
  async function editObject(id) {
    const el = prj.model.elements[id];
    if (!el) return;
    const { objectDialog } = await import("./object-dialogs.js");
    const props = await objectDialog(el.type, el);
    if (!props) return;
    let patch = props;
    if (el.type === "math") {
      const { mathSize } = await import("./objects.js");
      patch = { ...props, ...mathSize(props.tex, el.fontSize, (s, z) => measureText(s, z, "serif")) };
    }
    let m = prj.model;
    if (el.type === "portal" && m.pages.some((p) => p.id === el.target)) m = M.updatePage(m, el.target, { name: props.name });
    commit("Edit", M.updateElements(m, { [id]: patch }));
  }

  // ------------------------------------------------------------------------------------------- operations
  function deleteSelection(label = "Delete") {
    if (!sel.size) return;
    const ids = M.expandSelection(prj.model, [...sel]).filter((id) => !prj.model.elements[id].locked);
    commit(label, M.removeElements(prj.model, ids));
    setSelection([]);
  }
  function duplicate() {
    if (!sel.size) return;
    const r = M.duplicateElements(prj.model, [...sel]);
    commit("Duplicate", r.model);
    setSelection(r.ids);
  }
  function group() {
    if (sel.size < 2) return;
    commit("Group", M.groupElements(prj.model, [...sel]));
  }
  function ungroup() {
    if (!sel.size) return;
    commit("Ungroup", M.ungroupElements(prj.model, [...sel]));
  }
  function order(how) {
    if (!sel.size) return;
    commit({ front: "Bring to Front", back: "Send to Back", forward: "Bring Forward", backward: "Send Backward" }[how], M.reorderElements(prj.model, M.expandSelection(prj.model, [...sel]), how));
  }
  function align(how) {
    if (sel.size < 2) return;
    commit("Align", M.alignElements(prj.model, [...sel], how));
  }
  function distribute(axis) {
    if (sel.size < 3) return;
    commit("Distribute", M.distributeElements(prj.model, [...sel], axis));
  }
  function arrange(layout) {
    const ids = sel.size >= 2 ? [...sel] : M.pageElements(prj.model, page()).filter((e) => !M.LINEAR.includes(e.type) && !M.INK.includes(e.type) && e.type !== "frame").map((e) => e.id);
    commit("Arrange", M.arrangeElements(prj.model, ids, { layout }));
  }
  function toggleLock() {
    if (!sel.size) return;
    const lock = ![...sel].every((id) => prj.model.elements[id]?.locked);
    commit(lock ? "Lock" : "Unlock", M.updateElements(prj.model, Object.fromEntries([...sel].map((id) => [id, { locked: lock }]))));
  }
  function toggleRough() {
    const on = roughBtn.getAttribute("aria-pressed") !== "true";
    roughBtn.setAttribute("aria-pressed", String(on));
    applyStyle({ rough: on ? 1 : 0 });
  }
  function toggleGrid() {
    view.grid = !view.grid;
    gridBtn.setAttribute("aria-pressed", String(view.grid));
    invalidate(true);
  }
  function toggleSnap() {
    view.snap = !view.snap;
    snapBtn.setAttribute("aria-pressed", String(view.snap));
  }

  // ------------------------------------------------------------------------------------------- pages
  function gotoPage(target) {
    const pages = M.sortedPages(prj.model);
    const i = pages.findIndex((p) => p.id === page());
    const next = typeof target === "number" ? pages[Math.max(0, Math.min(pages.length - 1, i + target))] : pages.find((p) => p.id === target);
    if (!next || next.id === page()) return;
    if (editing) finishEditing();
    player?.close();
    prj.view.boardPage = next.id;
    setSelection([], { announce: false });
    renderPages();
    invalidate(true);
    sidebar.refresh();
    live.textContent = t("Page {n} of {total}", { n: pages.indexOf(next) + 1, total: pages.length });
    app.emit("officestatus");
  }
  function addPage() {
    const cur = prj.model.pages.find((p) => p.id === page());
    const r = M.addPage(prj.model, { after: page(), paper: cur?.paper || "plain" });
    commit("Add Page", r.model);
    gotoPage(r.page);
  }
  async function renamePage(id = page()) {
    const p = prj.model.pages.find((x) => x.id === id);
    if (!p) return;
    const name = await promptDialog({ title: t("Rename page"), label: t("Name"), value: p.name });
    if (name && name.trim() && name !== p.name) commit("Rename Page", M.updatePage(prj.model, id, { name: name.trim().slice(0, 120) }));
  }
  function deletePage(id = page()) {
    if (prj.model.pages.length < 2) return app.toast(t("A whiteboard keeps at least one page."), "warning");
    const pages = M.sortedPages(prj.model);
    const i = pages.findIndex((p) => p.id === id);
    if (id === page()) prj.view.boardPage = (pages[i + 1] || pages[i - 1]).id;
    commit("Delete Page", M.removePage(prj.model, id));
  }
  function setPaper(paper) {
    commit("Page Paper", M.updatePage(prj.model, page(), { paper }));
  }
  function renderPages() {
    const pages = M.sortedPages(prj.model);
    const tabs = pages.map((p, i) => {
      const b = h("button.of-board__page", { type: "button", role: "tab", "aria-selected": String(p.id === page()), title: p.name }, h("span", p.name || t("Page {n}", { n: i + 1 })));
      b.addEventListener("click", () => gotoPage(p.id));
      b.addEventListener("dblclick", () => renamePage(p.id));
      b.addEventListener("contextmenu", (e) => officeContextMenu(app, e, "office-board", { doc, board: inst, page: p.id }));
      return b;
    });
    const cur = prj.model.pages.find((p) => p.id === page());
    const paper = h("select.of-tk-input.of-board__select", { "aria-label": t("Paper"), "data-tip": t("Paper") }, h("option", { value: "plain" }, t("Plain")), h("option", { value: "dots" }, t("Dotted")), h("option", { value: "grid" }, t("Squared")), h("option", { value: "lines" }, t("Lined")), h("option", { value: "iso" }, t("Isometric")));
    paper.value = cur?.paper || "plain";
    paper.addEventListener("change", () => setPaper(paper.value));
    const add = button({ icon: "plus-lg", label: N_("Add page"), onClick: () => addPage() });
    pagesBar.replaceChildren(h("div.of-board__tabs", ...tabs), add, paper);
  }

  // ------------------------------------------------------------------------------------------- context menu
  function onContext(e) {
    if (inEditor(e)) return e.stopPropagation(); // the text field keeps its own menu (spelling, paste)
    const w = toWorld(...eventPoint(e));
    const hit = M.elementAt(prj.model, page(), w[0], w[1], 6 / view.zoom);
    if (hit && !sel.has(hit.id)) setSelection(groupOf(hit));
    if (!hit) setSelection([]);
    officeContextMenu(app, e, "office-board", { doc, board: inst, at: w, element: hit?.id || null });
  }

  // ------------------------------------------------------------------------------------------- comments (pins, compose)
  /** Opens the composer for a new thread at a board point (on `el` when given). `at` = viewport point for the popover. */
  async function commentAt(w, el = null, at = null) {
    if (editing) finishEditing();
    if (tool === "comment") setTool("select");
    const anchor = el ? elementAnchor(el, { x: w[0], y: w[1] }) : pointAnchor(page(), { x: w[0], y: w[1] });
    if (!at) {
      const r = stage.getBoundingClientRect();
      const [sx, sy] = toScreen(w[0], w[1]);
      at = { x: r.left + sx, y: r.top + sy };
    }
    const u = cui || (cm ? await cm.commentUI() : null);
    if (!u) return app.toast(t("Comments are still loading. Try again in a moment."), "warning", 2500);
    u.compose({ anchor, at });
  }

  /** "Add comment": on the selected element (its top right corner) or at the center of the view. */
  function addComment() {
    const el = model().elements[[...sel][0]];
    if (el) {
      const a = elementAnchor(el);
      return commentAt([a.pin.x, a.pin.y], el);
    }
    return commentAt(toWorld(size.w / 2, size.h / 2), null);
  }

  /** Shows a thread: switches to its page, brings its pin into view and opens the thread popover there. */
  function openThread(id) {
    const th = threads().find((x) => x.id === id);
    if (!th) return;
    seenStore.mark(id);
    const p = resolvePin(th.anchor, model(), { lastKnown: lastPin.get(id) });
    if (p) {
      if (p.page !== page()) gotoPage(p.page);
      const [sx, sy] = toScreen(p.x, p.y);
      if (sx < 40 || sy < 40 || sx > size.w - 40 || sy > size.h - 40) {
        view.x = p.x - size.w / 2 / view.zoom;
        view.y = p.y - size.h / 2 / view.zoom;
      }
      const elId = anchorElementId(th.anchor);
      if (elId && model().elements[elId]) setSelection([elId], { announce: false });
      invalidate(true);
    }
    sidebar.refresh("comments");
    if (!cui) return;
    if (th.resolved || !cui.pinsVisible()) {
      const r = stage.getBoundingClientRect();
      const [sx, sy] = p ? toScreen(p.x, p.y) : [size.w / 2, size.h / 3];
      return cui.openThread(id, { at: { x: r.left + sx, y: r.top + sy }, focus: true });
    }
    // after the pins were placed for the new camera
    requestAnimationFrame(() => requestAnimationFrame(() => cui.openThread(id, { focus: true })));
  }

  /** A Play button above the right corner of every explanation on the page (none while one is open). */
  function placePlays() {
    const films = player ? [] : M.pageElements(model(), page()).filter((e) => e.type === "frame" && e.explain && !e.hidden);
    for (const [id, b] of playEls) if (!films.some((f) => f.id === id)) (b.remove(), playEls.delete(id));
    for (const f of films) {
      let b = playEls.get(f.id);
      if (!b) {
        b = h("button.of-board__play", { type: "button" }, h("sl-icon", { name: "anim-play", library: "of", "aria-hidden": "true" }), t("Play"));
        b.addEventListener("pointerdown", (e) => e.stopPropagation());
        b.addEventListener("click", (e) => (e.stopPropagation(), playExplanation(f.id)));
        playEls.set(f.id, b);
        stage.append(b);
      }
      b.setAttribute("aria-label", t("Play “{name}”", { name: f.name || t("Frame") }));
      const [x, y] = toScreen(f.x + f.w, f.y);
      b.hidden = x < 60 || x > size.w + 60 || y < -20 || y > size.h + 40;
      b.style.transform = `translate(${Math.round(x)}px, ${Math.round(y) - 6}px) translate(-100%, -100%)`;
    }
  }

  /** Pins of the open threads on this page, clustered where they would overlap. Runs with every paint. */
  function placePins() {
    if (!cui || !cm || !cui.pinsVisible()) {
      if (pinLayer.childElementCount) pinLayer.replaceChildren();
      pinEls.clear();
      return;
    }
    const all = threads();
    const nums = pinNumbers(all);
    const m = model();
    const pins = [];
    for (const th of all) {
      if (th.resolved || !isBoardAnchor(th.anchor)) continue;
      const p = resolvePin(th.anchor, m, { lastKnown: lastPin.get(th.id) });
      if (!p) continue;
      if (p.attached) lastPin.set(th.id, { x: p.x, y: p.y });
      if (p.page !== page()) continue;
      pins.push({ ...p, th, n: nums.get(th.id) });
    }
    const clusters = clusterPins(pins, { zoom: view.zoom, radius: 24 });
    const keep = new Set();
    const me = cm.myId;
    for (const c of clusters) {
      const [sx, sy] = toScreen(c.x, c.y);
      if (sx < -40 || sy < -40 || sx > size.w + 40 || sy > size.h + 40) continue;
      if (c.items.length > 1) {
        const key = `cluster:${c.items.map((x) => x.th.id).join(",")}`;
        keep.add(key);
        let b = pinEls.get(key);
        if (!b) {
          b = h("button.of-board__cluster", { type: "button" });
          b.addEventListener("pointerdown", (e) => e.stopPropagation());
          b.addEventListener("click", (e) => {
            e.stopPropagation();
            zoomToPoints(c.items);
          });
          pinEls.set(key, b);
          pinLayer.append(b);
        }
        const unread = c.items.some((q) => isUnread(q.th, seenStore.get(q.th.id), me));
        b.textContent = String(c.items.length);
        b.classList.toggle("is-unread", unread);
        const label = t("{n} comments here. Click to zoom in.", { n: c.items.length });
        b.title = label;
        b.setAttribute("aria-label", label);
        b.style.transform = `translate(${Math.round(sx) - 14}px, ${Math.round(sy) - 14}px)`;
        continue;
      }
      const { th, n, orphan } = c.items[0];
      keep.add(th.id);
      let b = pinEls.get(th.id);
      if (!b) {
        b = cui.makePin(th, n, { draggable: false });
        b.classList.add("of-board__pin");
        b.addEventListener("pointerdown", (e) => startPinDrag(e, b));
        b.addEventListener("click", () => {
          seenStore.mark(b.dataset.thread);
          b.classList.remove("is-unread");
          sidebar.refresh("comments");
        });
        pinEls.set(th.id, b);
        pinLayer.append(b);
      }
      cui.refreshPin(b, th, n);
      b.classList.toggle("is-orphan", !!orphan);
      b.classList.toggle("is-unread", isUnread(th, seenStore.get(th.id), me));
      if (orphan) b.title = `${b.title} · ${t("The element was deleted; the comment stays here.")}`;
      if (!b.classList.contains("is-dragging")) b.style.transform = `translate(${Math.round(sx) - 11}px, ${Math.round(sy) - 28}px)`;
    }
    for (const [k, b] of pinEls) {
      if (keep.has(k)) continue;
      if (b.contains(document.activeElement)) stage.focus({ preventScroll: true });
      b.remove();
      pinEls.delete(k);
    }
  }

  /** Zooms so a group of pins (a cluster) spreads out (at least 2.5x closer). */
  function zoomToPoints(pts) {
    const xs = pts.map((q) => q.x);
    const ys = pts.map((q) => q.y);
    const box = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
    const fitZ = Math.min((size.w - 160) / Math.max(1, box.w), (size.h - 160) / Math.max(1, box.h));
    const z = Math.max(0.1, Math.min(8, Math.max(view.zoom * 2.5, Math.min(fitZ, 2))));
    view.zoom = z;
    view.x = box.x + box.w / 2 - size.w / 2 / z;
    view.y = box.y + box.h / 2 - size.h / 2 / z;
    zoom.set(z);
    invalidate(true);
    app.emit("officestatus");
  }

  /** Dragging a pin moves the comment (its author or the room host): onto an element, or to a point of the board. */
  function startPinDrag(e, b) {
    if (e.button !== 0 || !cm) return;
    const th = threads().find((x) => x.id === b.dataset.thread);
    if (!th || !(cm.isMine(th.author) || cm.session?.isHost)) return;
    const x0 = e.clientX;
    const y0 = e.clientY;
    const base = b.style.transform;
    const r0 = b.getBoundingClientRect();
    const tip = [x0 - (r0.left + 11), y0 - (r0.top + 28)]; // pointer offset from the pin's tip
    let moved = false;
    b.setPointerCapture(e.pointerId);
    const move = (ev) => {
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
      moved = true;
      cui?.closePopover(false);
      b.classList.add("is-dragging");
      b.style.transform = `${base} translate(${ev.clientX - x0}px, ${ev.clientY - y0}px)`;
    };
    const up = (ev) => {
      b.removeEventListener("pointermove", move);
      b.removeEventListener("pointerup", up);
      b.removeEventListener("pointercancel", up);
      b.classList.remove("is-dragging");
      if (!moved || ev.type === "pointercancel") return invalidate();
      b.dataset.dragged = "1";
      setTimeout(() => delete b.dataset.dragged, 50);
      const r = stage.getBoundingClientRect();
      const w = toWorld(ev.clientX - tip[0] - r.left, ev.clientY - tip[1] - r.top);
      const hit = M.elementAt(model(), page(), w[0], w[1], 6 / view.zoom);
      lastPin.delete(th.id);
      cm.reanchor(doc, th.id, hit ? elementAnchor(hit, { x: w[0], y: w[1] }) : pointAnchor(page(), { x: w[0], y: w[1] }));
      invalidate();
    };
    b.addEventListener("pointermove", move);
    b.addEventListener("pointerup", up);
    b.addEventListener("pointercancel", up);
  }

  // ------------------------------------------------------------------------------------------- sidebar and library
  function toggleSidebar(force) {
    sidebar.toggle(force);
  }

  /** Library item ({ type, fill? }) at a board point (default: the center of the view). */
  function insertItem(it, at = null) {
    const c = at || toWorld(size.w / 2, size.h / 2);
    const type = ["rect", "ellipse", "diamond", "text", "frame", "sticky"].includes(it?.type) ? it.type : null;
    if (!type) return;
    let el;
    if (type === "text") el = newEl("text", { x: c[0] - 40, y: c[1] - 15, text: t("Text"), ...M.textBox(t("Text"), style.fontSize, (s2, z) => measureText(s2, z, style.font)) });
    else if (type === "sticky") el = newEl("sticky", { x: c[0] - 100, y: c[1] - 100, ...(/^#[0-9a-f]{6}$/i.test(it.fill || "") ? { fill: it.fill } : {}) });
    else if (type === "frame") el = newEl("frame", { x: c[0] - 240, y: c[1] - 160, w: 480, h: 320 });
    else el = newEl(type, { x: c[0] - 80, y: c[1] - 50, w: 160, h: 100 });
    let next = M.addElements(prj.model, [el]);
    next = type === "frame" ? M.assignFrames(next, M.pageElements(next, page()).map((x) => x.id)) : M.assignFrames(next, [el.id]);
    commit(type === "frame" ? "Add Frame" : type === "sticky" ? "Add Sticky Note" : type === "text" ? "Add Text" : "Add Shape", next);
    setTool("select");
    setSelection([el.id]);
  }

  // ------------------------------------------------------------------------------------------- explanations
  async function playExplanation(id) {
    const el = prj.model.elements[id];
    if (!el?.explain) return false;
    const { createPlayer } = await import("./explain/player.js");
    if (destroyed) return false;
    player?.close();
    if (editing) finishEditing();
    if (el.page !== page()) gotoPage(el.page);
    setSelection([], { announce: false });
    // the whole frame in view, with room for the bar below it
    const b = M.bounds(el);
    const z = Math.max(0.1, Math.min(1.5, (size.w - 48) / b.w, (size.h - 150) / b.h));
    view.zoom = z;
    view.x = b.x + b.w / 2 - size.w / 2 / z;
    view.y = b.y + b.h / 2 - (size.h - 110) / 2 / z;
    zoom.set(z);
    invalidate(true);
    player = createPlayer({
      stage,
      model: () => prj.model,
      invalidate,
      toScreen,
      zoom: () => view.zoom,
      say: (text) => (live.textContent = text),
      onClose: (focusBack) => {
        player = null;
        invalidate(true);
        if (focusBack) stage.focus({ preventScroll: true });
      },
    }, id);
    stage.focus({ preventScroll: true });
    return true;
  }
  /** The explanation that is meant: the selected frame, the frame of the selected ink, or the only one on the page. */
  function explanationId() {
    const els = [...sel].map((id) => prj.model.elements[id]);
    const film = (id) => (prj.model.elements[id]?.explain ? id : null);
    for (const e of els) {
      const id = film(e?.id) || film(e?.frame);
      if (id) return id;
    }
    const all = M.pageElements(prj.model, page()).filter((e) => e.type === "frame" && e.explain);
    return all.length === 1 ? all[0].id : null;
  }

  const inst = {
    playExplanation: (id = explanationId()) => playExplanation(id),
    explanationId,
    isInk: () => prj.model.elements[[...sel][0]]?.type === "ink",
    get player() {
      return player;
    },
    insertImageFile,
    kind: "board",
    doc,
    el: root,
    get selection() {
      return [...sel];
    },
    get page() {
      return page();
    },
    get tool() {
      return tool;
    },
    setTool,
    select: (ids) => setSelection(ids),
    deleteSelection,
    duplicate,
    group,
    ungroup,
    order,
    align,
    distribute,
    arrange,
    toggleLock,
    toggleRough,
    toggleGrid,
    toggleSnap,
    isGrid: () => view.grid,
    isSnap: () => view.snap,
    zoomBy: (f) => zoomAt(view.zoom * f, null),
    zoomTo: (z) => zoomAt(z, null),
    fit: () => fit(),
    gotoPage,
    addPage,
    renamePage,
    deletePage,
    setPaper,
    insertImage,
    insertObject,
    editObject: (id = [...sel][0]) => id && editObject(id),
    editText:(id = [...sel][0]) => id && editText(id),
    copy: () => (stage.focus(), document.execCommand?.("copy")),
    cut: () => (stage.focus(), document.execCommand?.("cut")),
    async paste() {
      try {
        if (navigator.clipboard?.read) {
          for (const item of await navigator.clipboard.read()) {
            const img = item.types.find((x) => x.startsWith("image/"));
            if (img) return insertImageFile(new File([await item.getType(img)], "Pasted image", { type: img }));
          }
        }
        pasteText((await navigator.clipboard.readText()) || internalClip || "");
      } catch {
        if (internalClip) pasteText(internalClip);
        else app.toast(t("Use Ctrl+V to paste (the browser blocked clipboard access)."), "warning", 3500);
      }
    },
    /** Where an element is in the window, or null when another page is shown (marks of the assistant). */
    rectOf(id) {
      const el = prj.model.elements[id];
      if (!el || el.page !== page()) return null;
      const b = M.bounds(el);
      const [x, y] = toScreen(b.x, b.y);
      const r = stage.getBoundingClientRect();
      return { left: r.left + x, top: r.top + y, width: b.w * view.zoom, height: b.h * view.zoom };
    },
    stage,
    camera: () => [`${page()}/${size.w}`, `${view.x},${view.y},${view.zoom}`],
    /** Shows an element (comments, Vibe): switches to its page and centers it. */
    reveal(id, { zoom: fitIt = false, select = true } = {}) {
      const el = prj.model.elements[id];
      if (!el) return false;
      gotoPage(el.page);
      const b = M.bounds(el);
      if (fitIt) {
        const z = Math.max(0.1, Math.min(2, Math.min((size.w - 120) / Math.max(1, b.w), (size.h - 120) / Math.max(1, b.h))));
        view.zoom = z;
        zoom.set(z);
      }
      view.x = b.x + b.w / 2 - size.w / 2 / view.zoom;
      view.y = b.y + b.h / 2 - size.h / 2 / view.zoom;
      if (select) setSelection([id]);
      invalidate(true);
      app.emit("officestatus");
      return true;
    },
    // comments and sidebar (docs/office-board.md ▸ Comments, Sidebar)
    addComment,
    commentAt: (w, elId = null, at = null) => commentAt(w, elId ? model().elements[elId] || null : null, at),
    openThread,
    toggleSidebar,
    showSidebar: (tab) => sidebar.show(tab),
    isSidebarOpen: () => sidebar.isOpen(),
    /** Comments panel for this app: the sidebar's Comments tab (and the thread when given). */
    showComments(threadId) {
      sidebar.show("comments");
      if (threadId) openThread(threadId);
    },
    insertItem,
    /** Comment mode (Shift+C): a click on the board places a comment. Returns true when the event was handled. */
    commentModeClick(e) {
      if (!stage.contains(e.target) || e.target.closest?.(".of-cpin, .of-board__cluster")) return false;
      const r = stage.getBoundingClientRect();
      const w = toWorld(e.clientX - r.left, e.clientY - r.top);
      commentAt(w, M.elementAt(model(), page(), w[0], w[1], 6 / view.zoom), { x: e.clientX, y: e.clientY });
      return true;
    },
    /** Label of a board anchor for the comment popover ("Sticky note “Ideas”"). */
    anchorLabel: (a) => (a?.kind === "item" ? anchorText(a, model()) : null),
    activate() {
      for (const [id, c] of Object.entries(sidebar.slots)) setPanelSlot(app, id, c);
      resize();
      renderPages();
      invalidate(true);
      requestAnimationFrame(() => stage.focus({ preventScroll: true }));
    },
    deactivate() {
      player?.pause();
      if (editing) finishEditing();
    },
    destroy() {
      destroyed = true;
      offChange?.();
      offEdit();
      offPrefs?.();
      player?.close();
      ro.disconnect();
      cm?.events.removeEventListener("change", onComments);
      sidebar.destroy();
      bar.destroy?.();
      for (const c of images.values()) c.ref?.source?.close?.();
      root.remove();
    },
    statusText() {
      const pages = M.sortedPages(prj.model);
      const n = pages.findIndex((p) => p.id === page()) + 1;
      const count = M.pageElements(prj.model, page()).length;
      const parts = [t("Page {n} of {total}", { n, total: pages.length }), t("{n} elements", { n: count })];
      if (sel.size) parts.push(t("{n} selected", { n: sel.size }));
      parts.push(`${Math.round(view.zoom * 100)}%`);
      return parts.join(" · ");
    },
    commentAnchor() {
      const el = prj.model.elements[[...sel][0]];
      if (el) return elementAnchor(el);
      const [x, y] = toWorld(size.w / 2, size.h / 2);
      return pointAnchor(page(), { x, y });
    },
    revealAnchor(anchor) {
      const key = JSON.stringify(anchor);
      const th = threads().find((x) => x.anchor === anchor || JSON.stringify(x.anchor) === key);
      if (th) {
        openThread(th.id);
        return true;
      }
      const id = anchorElementId(anchor);
      return id ? inst.reveal(id) : false;
    },
  };
  stage.dataset.tool = tool;
  renderPages();
  resize();
  if (!Object.keys(prj.model.elements).length) {
    view.x = -60;
    view.y = -60;
  } else if (!view.fitted) requestAnimationFrame(() => fit());
  view.fitted = true;
  import("../../commands/office-board.js").then((m) => m.registerBoardCommands(app)).catch(() => {});
  return inst;
}
