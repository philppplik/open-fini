// Runs in the page of the real app: the boxes of the active document as the person sees them, one shape for every studio.
//   { studio, space: { w, h } | null, items: [{ id, name, type, parent, box, ink?, text?, size?, z, from?, to?, box3? }] }
// box is the frame of an element; ink is where its words really are, measured with the fonts of the app.
export async function readBoxes() {
  const app = window.openfini;
  const doc = app.doc;
  const { studioOf } = await import("/src/mcp/runner.js");
  const studio = studioOf(doc);
  const items = [];
  const r = (v) => Math.round(v * 100) / 100;
  const rect = (b) => ({ x: r(b.x), y: r(b.y), w: r(b.w), h: r(b.h) });
  const union = (list) => {
    const l = list.filter((b) => b && Number.isFinite(b.x) && b.w >= 0);
    if (!l.length) return null;
    const x = Math.min(...l.map((b) => b.x));
    const y = Math.min(...l.map((b) => b.y));
    return rect({ x, y, w: Math.max(...l.map((b) => b.x + b.w)) - x, h: Math.max(...l.map((b) => b.y + b.h)) - y });
  };
  await document.fonts.ready;

  if (["vector", "pixel", "layout"].includes(studio)) {
    const { pageBounds } = await import("/src/core/transform.js");
    const { worldMatrix } = await import("/src/core/nodes.js");
    const { rectTransform } = await import("/src/core/math.js");
    const T = await import("/src/vibe/tools/helpers.js");
    const { getStoryLayout } = await import("/src/engine/dl.js");
    const page = app.page;
    await new Promise((ok) => setTimeout(ok, 400));
    let z = 0;
    const walk = (n, parent) => {
      for (const c of n.children || []) {
        if (c.visible === false) continue;
        const b = pageBounds(c);
        const item = { id: c.id, name: c.name || "", type: c.type, parent, z: z++, box: b ? rect(b) : null };
        if (c.type === "text") {
          item.text = T.nodeText(doc, c);
          item.size = doc.stories[c.storyId]?.defaults?.char?.fontSize;
          const lay = getStoryLayout(doc, c, 1); // measured here and now, not what the app remembers
          const f = lay?.result.frames[lay.index];
          const lines = (f?.lines || []).filter((l) => l.width > 0);
          if (lines.length) item.ink = rect(rectTransform({ ...union(lines.map((l) => ({ x: l.x, y: 0, w: l.width, h: 0 }))), y: 0, h: f.usedHeight }, worldMatrix(c)));
          if (c.w == null && item.ink) item.box = rect(rectTransform({ x: 0, y: 0, w: lay.result.artisticWidth || 0, h: f.usedHeight }, worldMatrix(c)));
          else if (item.ink) item.box = rect(rectTransform({ x: 0, y: 0, w: c.w, h: c.h ?? f.usedHeight }, worldMatrix(c)));
          item.said = b ? rect(b) : null; // what the tools say its bounds are
        }
        items.push(item);
        if (c.children) walk(c, c.id);
      }
    };
    walk(page.root, null);
    return { studio, space: { w: page.w, h: page.h }, items };
  }

  if (studio === "slides") {
    const { layoutText, LINE_HEIGHT } = await import("/src/office/slides/render.js");
    const { measurer } = await import("/src/core/fonts.js");
    const deck = doc.office.model;
    const width = (f, s) => measurer.measure(f, s);
    deck.slides.forEach((slide, page) => {
      slide.elements.forEach((e, z) => {
        const item = { id: e.id, name: e.name || e.ph || "", type: e.type, parent: null, page, z, box: rect(e) };
        if (typeof e.text === "string" && e.text.trim()) {
          const { lines, look } = layoutText(deck, e, width);
          item.text = e.text;
          item.size = look.size;
          item.ink = union(lines.filter((l) => l.text).map((l) => ({ x: e.x + l.x, y: e.y + l.y - l.size * 0.95, w: l.width, h: l.size * LINE_HEIGHT })));
        } else if (e.ph) item.empty = true;
        items.push(item);
      });
    });
    return { studio, space: deck.size, items };
  }

  if (studio === "board") {
    const [M, R, A] = await Promise.all([import("/src/office/board/model.js"), import("/src/office/board/render.js"), import("/src/office/board/app.js")]);
    M.sortedPages(doc.office.model).forEach((p, page) => {
      [...M.pageElements(doc.office.model, p.id)].sort(M.byZ).forEach((e, z) => {
        const item = { id: e.id, name: e.name || "", type: e.type, parent: e.frame || null, page, z, box: rect(M.bounds(e)) };
        if (e.start?.id || e.end?.id) item.link = [e.start?.id || null, e.end?.id || null];
        if (M.LINEAR.includes(e.type)) item.points = M.absPoints(e);
        const words = M.elementText(e);
        if (words) {
          item.text = words;
          const runs = (R.elementItems(e, { measure: (s, size, font) => A.measureText(s, size, font) }) || []).flatMap((it) => (it.t === "text" ? it.runs.map((q) => ({ x: q.x + it.m[4], y: q.y + it.m[5], w: q.width, size: q.font.size })) : []));
          item.size = runs[0]?.size;
          if (runs.length) item.ink = union(runs.map((q) => ({ x: q.x, y: q.y - q.size * 0.96, w: q.w, h: q.size * 1.25 })));
        }
        items.push(item);
      });
    });
    return { studio, space: null, items };
  }

  if (studio === "proto") {
    const L = await import("/src/engine/proto/layout.js");
    const { createResolver } = await import("/src/engine/proto/resolve.js");
    const { fontMeasurer } = await import("/src/proto/ai-runtime.js");
    const model = doc.office.model;
    const measurer = await fontMeasurer();
    const roots = Object.values(model.nodes).filter((n) => n.parent == null && n.type !== "page");
    let z = 0;
    const screens = [];
    for (const root of roots) {
      const tree = createResolver(model, { measurer }).tree(root.id);
      const { boxes } = L.layout(tree, { measurer });
      if (!boxes.size) continue;
      const walk = (n, parent, screen) => {
        const b = boxes.get(n.key);
        if (b) {
          const item = { id: n.key, name: n.node.name || "", type: n.node.type, parent, screen, z: z++, box: rect(b), layout: n.node.layout?.type || null };
          if (b.lines) {
            item.text = b.lines.map((l) => l.segs.map((s) => s.text).join("")).join(" ");
            item.size = n.node.text?.style?.size;
            item.ink = union(b.lines.map((l) => ({ x: b.x + l.x, y: b.y + l.y, w: l.w, h: l.h })));
          }
          items.push(item);
        }
        for (const c of n.children || []) walk(c, n.key, screen);
      };
      walk(tree, null, root.id);
      screens.push({ id: root.id, ...rect(boxes.get(tree.key)) });
    }
    return { studio, space: screens[0] || null, screens, items };
  }

  if (studio === "scene") {
    const [M, R] = await Promise.all([import("/src/scene/model.js"), import("/src/scene/render.js")]);
    const m = doc.office?.model || doc.scene;
    Object.values(m.clips || {}).forEach((c, z) => {
      if (c.type === "audio") return;
      const s = M.layerSize(m, c, R.textSize);
      const val = (v, d) => (v && typeof v === "object" ? (v.keys?.at(-1)?.v ?? v.v ?? d) : v ?? d);
      const w = s.w * val(c.transform?.sx ?? c.sx, 1);
      const h = s.h * val(c.transform?.sy ?? c.sy, 1);
      const cx = val(c.transform?.x ?? c.x, m.width / 2);
      const cy = val(c.transform?.y ?? c.y, m.height / 2);
      items.push({ id: c.id, name: c.name || "", type: c.type, parent: null, z, box: rect({ x: cx - w / 2, y: cy - h / 2, w, h }), from: c.start, to: c.start + c.dur, ...(c.type === "text" && { text: c.text.text, size: c.text.size, ink: rect({ x: cx - w / 2, y: cy - h / 2, w, h }) }), raw: { transform: c.transform, x: c.x, y: c.y, anchor: c.anchor, align: c.text?.align } });
    });
    return { studio, space: { w: m.width, h: m.height }, items };
  }

  if (studio === "world") {
    const S = await import("/src/capabilities/defs/world/scene.js");
    const m = doc.office?.model || doc.world;
    const scene = m.active || Object.keys(m.scenes || {})[0] || m.order?.[0];
    const nodes = Object.values(m.nodes);
    const shapes = await new S.Shapes(m).load(m, nodes.map((n) => n.id));
    nodes.forEach((n, z) => {
      const b = shapes.bounds([n.id]);
      if (b) items.push({ id: n.id, name: n.name || "", type: n.type, parent: n.parent || null, z, box3: b.map((p) => p.map((v) => Math.round(v * 1e4) / 1e4)) });
    });
    return { studio, space: null, scene, items };
  }
  return { studio, space: null, items };
}
