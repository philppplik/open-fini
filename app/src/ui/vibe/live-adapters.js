// One small adapter per canvas: where a Place (places.js) is on screen, and how to bring it into view. The live view
// (live-view.js) draws the marks and decides when to follow; a studio without an adapter simply has no marks.
//
//   adapterFor(app, hub) → Adapter | null
//   Adapter  el(app)            the canvas element (marks are clipped to it; input there ends following)
//            rects(app, place)  [{ left, top, width, height }] in window coordinates, [] when it is not on this page
//            reveal(app, place) brings it into view without selecting anything; called only when it is not visible
//            canvas?(app)       the one 2D canvas everything is drawn on, or
//            els?(app, place, ids)  the elements of new things (ai-appear.js: they come in together with the pointer)
//            camera?(app)       [what is shown, position and zoom]: the second part changing alone is the person moving
// Every function may throw (a view can go away at any time); the live view treats that as "not on screen".
import { pageBounds } from "../../core/transform.js";
import { project, frame } from "../../world/camera.js";

const rect = (r) => ({ left: r.left, top: r.top, width: r.width, height: r.height });
const union = (list) => {
  const x = Math.min(...list.map((r) => r.x));
  const y = Math.min(...list.map((r) => r.y));
  return { x, y, w: Math.max(...list.map((r) => r.x + r.w)) - x, h: Math.max(...list.map((r) => r.y + r.h)) - y };
};
const nodesOf = (place) => (place.ids || []).map((id) => place.doc.find(id)).filter((n) => n?._page);

/** Vector, Pixel and Layout share one canvas. */
const page = {
  el: (app) => app.cv.stage,
  canvas: (app) => app.cv.main,
  rects(app, place) {
    const o = app.cv.stage.getBoundingClientRect();
    return nodesOf(place).filter((n) => n._page === app.page).map((n) => {
      const b = pageBounds(n);
      const [x0, y0] = app.pageToScreen(b.x, b.y);
      const [x1, y1] = app.pageToScreen(b.x + b.w, b.y + b.h);
      return { left: o.left + x0, top: o.top + y0, width: x1 - x0, height: y1 - y0 };
    });
  },
  reveal(app, place) {
    let list = nodesOf(place);
    const p = list.some((n) => n._page === app.page) ? app.page : list.map((n) => n._page).find((x) => place.doc.pages.includes(x));
    if (!p) return;
    app.setActivePage(p);
    list = list.filter((n) => n._page === p);
    const b = union(list.map(pageBounds));
    const v = app.view;
    if (b.w * v.zoom > v.w * 0.9 || b.h * v.zoom > v.h * 0.9) v.fit({ x: p.x + b.x, y: p.y + b.y, w: b.w, h: b.h }, 56, v.zoom);
    else v.centerOn(p.x + b.x + b.w / 2, p.y + b.y + b.h / 2);
    app.emit("view");
  },
  camera: (app) => [`${app.page?.id}/${app.view.w}x${app.view.h}`, `${app.view.panX},${app.view.panY},${app.view.zoom}`],
};

const office = {
  document: {
    el: (app) => app.officeUI.scroller,
    paras: (app, { blocks: [a, b] = [0, 0] }) => Array.from({ length: Math.min(40, b - a) }, (_, i) => app.officeUI.editor.paraEl([a + i])).filter(Boolean),
    rects(app, place) {
      const l = office.document.paras(app, place).map((p) => p.getBoundingClientRect());
      if (!l.length) return [];
      const top = Math.min(...l.map((r) => r.top));
      const left = Math.min(...l.map((r) => r.left));
      return [{ left, top, width: Math.max(...l.map((r) => r.right)) - left, height: Math.max(...l.map((r) => r.bottom)) - top }];
    },
    els: (app, place) => office.document.paras(app, place),
    reveal: (app, place) => office.document.paras(app, place)[0]?.scrollIntoView({ block: "center" }),
  },
  sheet: {
    el: (app) => app.officeUI.gridEl,
    rects(app, { cells: g }) {
      const ui = app.officeUI;
      if (!g || !(g.r1 >= 0) || g.sheet !== ui.sheet.id) return [];
      const a = ui.cellRect(g.r0, g.c0);
      const b = ui.cellRect(g.r1, g.c1);
      const o = ui.gridEl.getBoundingClientRect();
      return [{ left: o.left + a.x * ui.zoom, top: o.top + a.y * ui.zoom, width: (b.x + b.w - a.x) * ui.zoom, height: (b.y + b.h - a.y) * ui.zoom }];
    },
    reveal(app, { cells: g }) {
      if (!g) return;
      if (g.sheet !== app.officeUI.sheet.id) app.officeUI.showSheet(g.sheet);
      if (!(g.r1 >= 0)) return;
      app.officeUI.scrollIntoView(Math.min(g.r1, g.r0 + 10) + 2, Math.min(g.c1, g.c0 + 4)); // with some room around
      app.officeUI.scrollIntoView(g.r0, g.c0);
    },
  },
  slides: {
    el: (app) => app.officeUI.stage,
    slideOf: (place) => {
      const list = place.doc.office.model.slides;
      return list.find((s) => place.ids?.includes(s.id)) || list.find((s) => s.elements.some((e) => place.ids?.includes(e.id)));
    },
    rects(app, place) {
      const ui = app.officeUI;
      const s = office.slides.slideOf(place);
      if (!s || s.id !== ui.cur) return [];
      const o = ui.canvas.getBoundingClientRect();
      if (place.ids.includes(s.id)) return [rect(o)];
      return s.elements.filter((e) => place.ids.includes(e.id)).map((e) => ({ left: o.left + e.x * ui.scale, top: o.top + e.y * ui.scale, width: e.w * ui.scale, height: e.h * ui.scale }));
    },
    els: (app, place, ids) => [...app.officeUI.canvas.querySelectorAll(".of-sl-el")].filter((x) => ids.has(x.dataset.id)),
    reveal(app, place) {
      const s = office.slides.slideOf(place);
      if (s && s.id !== app.officeUI.cur) app.officeUI.goTo(s.id);
    },
  },
  board: {
    el: (app) => app.officeUI.stage,
    canvas: (app) => app.officeUI.stage.querySelector(".of-board__scene"),
    rects: (app, place) => (place.ids || []).map((id) => app.officeUI.rectOf(id)).filter(Boolean),
    reveal(app, place) {
      const id = place.ids?.find((x) => place.doc.office.model.elements[x]);
      if (id) app.officeUI.reveal(id, { select: false });
    },
    camera: (app) => app.officeUI.camera(),
  },
};

const scene = {
  el: (app) => app.sceneUI.stage,
  rects: (app, place) => (place.ids || []).map((id) => app.sceneUI.rectOf(id)).filter(Boolean),
  reveal(app, place) {
    const ui = app.sceneUI;
    const c = (place.ids || []).map((id) => ui.seqModel().clips[id]).find(Boolean);
    if (c && !ui.playing && (ui.state.t < c.start || ui.state.t >= c.start + c.dur)) ui.seek(c.start + Math.min(c.dur / 2, 1));
  },
};

const proto = {
  el: (app) => app.protoUI.view.stage,
  ids: (place) => (place.ids || []).filter((id) => place.doc.office.model.nodes[id]),
  rects(app, place) {
    const ui = app.protoUI;
    const o = ui.view.stage.getBoundingClientRect();
    return proto.ids(place).filter((id) => ui.model().nodes[id].page === ui.page).map((id) => ui.box(id)).filter(Boolean).map((b) => {
      const p = ui.toStage(b.x, b.y);
      return { left: o.left + p.x, top: o.top + p.y, width: b.w * ui.view.camera.zoom, height: b.h * ui.view.camera.zoom };
    });
  },
  els: (app, place, ids) => [...ids].filter((id) => !ids.has(place.doc.office.model.nodes[id]?.parent)).map((id) => app.protoUI.view.elementOf(id)),
  reveal(app, place) {
    const ui = app.protoUI;
    const id = proto.ids(place)[0];
    const to = id ? ui.model().nodes[id].page : place.ids?.find((x) => ui.model().pages[x]);
    if (!to) return;
    if (to !== ui.page) return ui.setPage(to); // measured in the next frame; the live view asks again
    const boxes = proto.ids(place).map((x) => ui.box(x)).filter(Boolean);
    if (boxes.length) ui.view.setCamera(ui.view.fitCamera(union(boxes), { maxZoom: ui.view.camera.zoom }));
  },
  camera(app) {
    const { page: p, view } = app.protoUI;
    return [`${p}/${view.size.w}x${view.size.h}`, `${view.camera.x},${view.camera.y},${view.camera.zoom}`];
  },
};

const world = {
  el: (app) => app.worldUI.stage,
  rects(app, place) {
    const ui = app.worldUI;
    const q = ui.pane;
    const o = ui.stage.getBoundingClientRect();
    return (place.ids || []).filter((id) => ui.model().nodes[id]).map((id) => {
      const b = ui.boundsOf([id]);
      if (!b) return null;
      const pts = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => project(q.lens, [b[i & 1][0], b[(i >> 1) & 1][1], b[(i >> 2) & 1][2]], q.w, q.h));
      if (pts.some((p) => !p.visible)) return null;
      const u = union(pts.map((p) => ({ x: p.x, y: p.y, w: 0, h: 0 })));
      return { left: o.left + q.x + u.x, top: o.top + q.y + u.y, width: u.w, height: u.h };
    }).filter(Boolean);
  },
  reveal(app, place) {
    const ui = app.worldUI;
    const ids = (place.ids || []).filter((id) => ui.model().nodes[id]);
    const b = ids.length && ui.boundsOf(ids); // leaves the camera view, as orbiting does; the camera of the scene stays
    if (b) ui.setCamera(frame(ui.camera, b, ui.pane.w / Math.max(1, ui.pane.h)));
  },
  camera: (app) => [`${app.worldUI.scene}/${app.worldUI.view.size.w}`, JSON.stringify(app.worldUI.camera)],
};

const code = {
  el: (app) => app.codeUI.editors.view.scrollDOM,
  lines(app, { file: f }) {
    const { view, active } = app.codeUI.editors;
    if (!f || active !== f.path || !f.from) return null;
    const { doc } = view.state;
    const at = (n) => doc.line(Math.max(1, Math.min(doc.lines, n)));
    return { view, from: at(f.from), to: at(f.to) };
  },
  rects(app, place) {
    const l = code.lines(app, place);
    if (!l) return [];
    const o = l.view.scrollDOM.getBoundingClientRect();
    if (!o.height) return [];
    const a = l.view.lineBlockAt(l.from.from);
    const b = l.view.lineBlockAt(l.to.from);
    const top = l.view.documentTop;
    return [{ left: o.left + 2, top: top + a.top, width: o.width - 6, height: b.bottom - a.top }];
  },
  reveal(app, place) {
    const { editors } = app.codeUI;
    if (place.file && editors.active !== place.file.path && place.doc.web.has(place.file.path)) app.codeUI.openFile(place.file.path);
    const l = code.lines(app, place);
    if (l) l.view.dispatch({ effects: l.view.constructor.scrollIntoView(l.from.from, { y: "center" }) });
  },
};

/** The Canvas panel of the Vibe Studio. Changed layers have their rings there already; it follows page by page. */
const panel = (canvas) => ({
  el: () => canvas.el,
  rects(app, place) {
    if (place.doc.office?.kind !== "slides") return [];
    const { slides } = place.doc.office.model;
    const s = office.slides.slideOf(place);
    if (!s || slides.indexOf(s) !== canvas.index()) return [];
    return s.elements.filter((e) => place.ids.includes(e.id)).map((e) => canvas.toWindow(e));
  },
  async reveal(app, place) {
    const { office: o } = place.doc;
    if (!o) {
      const p = nodesOf(place).map((n) => n._page).find((x) => place.doc.pages.includes(x));
      if (p) app.setActivePage(p);
    } else if (o.kind === "slides") canvas.showIndex(o.model.slides.indexOf(office.slides.slideOf(place)));
    else if (o.kind === "sheet") canvas.showIndex(o.model.sheets.findIndex((s) => s.id === place.cells?.sheet));
    else if (o.kind === "board") {
      const { sortedPages } = await import("../../office/board/model.js");
      const id = place.ids?.map((x) => o.model.elements[x]?.page || x).find((x) => o.model.pages.some((p) => p.id === x));
      canvas.showIndex(sortedPages(o.model).findIndex((p) => p.id === id));
    }
  },
});

export function adapterFor(app, hub) {
  const doc = app.doc;
  if (!doc) return null;
  const mine = (ui, a) => (ui?.doc === doc ? a : null);
  switch (app.studio) {
    case "vector":
    case "pixel":
    case "layout":
      return app.cv ? page : null;
    case "office":
      return mine(app.officeUI, office[doc.office?.kind] || null);
    case "scene":
      return mine(app.sceneUI, scene);
    case "proto":
      return mine(app.protoUI, proto);
    case "world":
      return mine(app.worldUI, world);
    case "code":
      return app.codeUI?.editors?.view ? mine(app.codeUI, code) : null;
    case "vibe":
      return hub.canvas?.visible() ? panel(hub.canvas) : null;
    default:
      return null;
  }
}
