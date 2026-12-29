// What stands where in the open document, as a person sees it: one shape of data for every visual studio, read by
// engine/place/facts.js. Words are measured with the fonts of the app, line by line, not by the box they were given.
//   canRead(doc) → boolean                       a document with a layout (not a text, a table or code)
//   readBoxes(doc) → Promise<layout | null>      null: nothing to look at, or too large
import { brokenWord, LIMIT } from "../../engine/place/facts.js";

const VISUAL = ["slides", "board", "proto", "scene", "world"];
const MAX = LIMIT * 4; // things in the whole document
export const canRead = (doc) => !!doc && (doc.office ? VISUAL.includes(doc.office.kind) : !doc.web && Array.isArray(doc.pages));

/** A line of words without the empty space above and below its letters: "9" has nothing below the baseline, "g" has. */
const row = (x, baseline, w, size, text) => {
  const [up, down] = [/^[acegmnopqrsuvwxyz\s.,:;–-]*$/.test(text) ? 0.54 : 0.74, /[gjpqyQ,;()[\]{}|@ß]/.test(text) ? 0.2 : 0.01];
  return { x, y: baseline - size * up, w, h: size * (up + down) };
};
const plainBox = (b) => ({ x: b.x, y: b.y, w: b.w, h: b.h });
const opaque = (p) => !!p && (p.type === undefined || p.type === "solid" || /image/.test(p.type)) && (p.alpha ?? 1) > 0.95 && (p.opacity ?? 1) > 0.95;

export async function readBoxes(doc) {
  if (!canRead(doc)) return null;
  const kind = doc.office?.kind;
  return kind ? { studio: kind, ...(await READ[kind](doc)) } : { studio: "design", ...(await design(doc)) };
}

async function design(doc) {
  const [{ worldMatrix }, { rectTransform }, { getStoryLayout, measureTexts }, { pageBounds }, { plainText }] = await Promise.all([import("../../core/nodes.js"), import("../../core/math.js"), import("../../engine/dl.js"), import("../../core/transform.js"), import("../../engine/layout/text-model.js")]);
  const items = [];
  const sizes = [];
  for (const [page, pg] of doc.pages.entries()) {
    measureTexts(doc, pg.root.children);
    let z = 0;
    const walk = (n, parent) => {
      for (const c of n.children || []) {
        if (c.visible === false || (c.opacity ?? 1) < 0.05 || items.length > MAX) continue;
        const b = pageBounds(c);
        const m = worldMatrix(c);
        const item = { id: c.id, name: c.name || "", type: c.type, parent, page, z: z++, box: b && plainBox(b), seen: !!(c.fill || c.stroke?.width), solid: (opaque(c.fill) || c.type === "image") && (c.opacity ?? 1) > 0.95 && (!c.blend || c.blend === "normal"), turned: Math.abs(m[1]) > 0.01 || Math.abs(m[2]) > 0.01 };
        if (c.type === "text") {
          item.seen = false; // the fill of a text is the color of its words
          item.solid = false;
          const entry = doc.stories[c.storyId];
          const lay = getStoryLayout(doc, c, page + 1);
          const lines = (lay?.result.frames[lay.index]?.lines || []).filter((l) => l.width > 0);
          if (entry && lines.length) {
            const text = lines.map((l) => l.runs.map((q) => q.text).join(""));
            const whole = plainText(entry.story);
            item.text = lay.frames.length > 1 ? text.join(" ") : whole;
            item.size = Math.max(...lines[0].runs.map((q) => q.font?.size || 0)) * Math.hypot(m[0], m[1]);
            item.rows = lines.map((l) => rectTransform(row(l.x, l.baseline, l.width, Math.max(1, ...l.runs.map((q) => q.font?.size || 0)), l.runs.map((q) => q.text).join("")), m));
            item.broken = brokenWord(whole, text);
          }
        }
        items.push(item);
        if (c.children) walk(c, c.id);
      }
    };
    walk(pg.root, null);
    sizes.push({ w: pg.w, h: pg.h });
  }
  const same = sizes.every((s) => s.w === sizes[0].w && s.h === sizes[0].h);
  if (same) return { space: sizes[0], items };
  return { space: null, screens: sizes.map((s, i) => ({ id: `p${i}`, x: 0, y: 0, ...s })), items: items.map((i) => ({ ...i, screen: `p${i.page}` })) };
}

const READ = {
  async slides(doc) {
    const [{ layoutText }, { measurer }] = await Promise.all([import("../../office/slides/render.js"), import("../../core/fonts.js")]);
    const deck = doc.office.model;
    const items = [];
    deck.slides.forEach((slide, page) =>
      slide.elements.forEach((e, z) => {
        if (items.length > MAX) return;
        const words = typeof e.text === "string" && e.text.trim();
        if (e.ph && !words && e.type === "text") return; // an empty placeholder is not shown
        const line = ["line", "arrow"].includes(e.shape);
        const item = { id: e.id, name: e.name || e.ph || "", type: line ? "line" : e.type, page, z, box: { x: e.x, y: e.y, w: e.w, h: e.h }, seen: !!(e.fill || e.stroke) || e.type === "image", solid: !!e.fill && (e.style?.opacity ?? e.opacity ?? 1) > 0.95 && e.type !== "text", turned: !!(e.rot % 360) };
        if (words) {
          const { lines } = layoutText(deck, e, (f, s) => measurer.measure(f, s));
          item.text = e.text;
          item.size = Math.max(...lines.map((l) => l.size));
          item.rows = lines.filter((l) => l.text).map((l) => row(e.x + l.x, e.y + l.y, l.width, l.size, l.text));
          item.broken = brokenWord(e.text, lines.map((l) => l.text));
        }
        items.push(item);
      }));
    return { space: deck.size, items };
  },

  async board(doc) {
    const [M, R, A] = await Promise.all([import("../../office/board/model.js"), import("../../office/board/render.js"), import("../../office/board/app.js")]);
    const items = [];
    M.sortedPages(doc.office.model).forEach((p, page) =>
      [...M.pageElements(doc.office.model, p.id)].sort(M.byZ).forEach((e, z) => {
        if (items.length > MAX) return;
        const item = { id: e.id, name: e.name || "", type: e.type, parent: e.frame || null, page, z, box: plainBox(M.bounds(e)), seen: e.type !== "text", solid: e.type === "sticky" || e.type === "image" || (!!e.fill && e.fillStyle === "solid" && (e.opacity ?? 1) > 0.95), turned: !!e.angle };
        if (e.start?.id || e.end?.id) item.link = [e.start?.id || null, e.end?.id || null];
        if (M.LINEAR.includes(e.type)) item.points = M.absPoints(e);
        const words = M.elementText(e);
        if (words && e.type !== "frame" && e.type !== "table") {
          const runs = (R.elementItems(e, { measure: (s, size, font) => A.measureText(s, size, font) }) || []).flatMap((it) => (it.t === "text" ? it.runs.map((q) => ({ ...q, x: q.x + it.m[4], y: q.y + it.m[5] })) : [])).filter((q) => q.text?.trim());
          if (runs.length) {
            item.text = words;
            item.size = runs[0].font.size;
            item.rows = runs.map((q) => row(q.x, q.y, q.width, q.font.size, q.text));
            item.broken = brokenWord(words, runs.map((q) => q.text));
          }
        }
        items.push(item);
      }));
    return { space: null, items };
  },

  async proto(doc) {
    const [L, { createResolver }, { fontMeasurer }] = await Promise.all([import("../../engine/proto/layout.js"), import("../../engine/proto/resolve.js"), import("../../proto/ai-runtime.js")]);
    const model = doc.office.model;
    const measurer = await fontMeasurer();
    const items = [];
    const screens = [];
    let z = 0;
    for (const root of Object.values(model.nodes).filter((n) => n.parent == null && n.type !== "page")) {
      if (items.length > MAX) break;
      const tree = createResolver(model, { measurer }).tree(root.id);
      const { boxes } = L.layout(tree, { measurer });
      const top = boxes.get(tree.key);
      if (!top) continue;
      const walk = (n, parent) => {
        const b = boxes.get(n.key);
        const node = n.node;
        if (!b || node.visible === false) return;
        const fills = (node.fills || []).filter((f) => f.visible !== false);
        const item = { id: n.key, name: node.name || "", type: node.type === "frame" && n !== tree ? "rect" : node.type, parent, screen: root.id, z: z++, box: plainBox(b), seen: !!(fills.length || node.strokes?.length), solid: node.type !== "text" && fills.some(opaque) && (node.opacity ?? 1) > 0.95, turned: !!node.rotation };
        if (b.lines?.length) {
          const lines = b.lines.map((l) => l.segs.map((s) => s.text).join(""));
          item.text = lines.join(" ");
          item.seen = false;
          item.size = Math.max(node.text?.style?.size || 16, ...(node.text?.runs || []).map((q) => q.s?.size || 0));
          item.rows = b.lines.map((l, i) => row(b.x + l.x, b.y + l.baseline, l.w, item.size, lines[i]));
          item.broken = brokenWord((node.text?.runs || []).map((r) => r.t).join("") || item.text, lines);
        }
        items.push(item);
        for (const c of n.children || []) walk(c, n.key);
      };
      walk(tree, null);
      screens.push({ id: root.id, ...plainBox(top) });
    }
    return { space: null, screens, items };
  },

  async scene(doc) {
    const [M, D] = await Promise.all([import("../../scene/model.js"), import("../../scene/draw.js")]);
    const m = doc.office.model;
    const order = new Map(M.videoTracks(m).map((t, i) => [t.id, i]));
    const items = [];
    for (const raw of Object.values(m.clips || {})) {
      if (raw.type === "audio" || raw.type === "adjustment" || !order.has(raw.track)) continue;
      const c = M.resolveClip(raw, raw.dur / 2); // in the middle, when moves in and out are over
      const s = M.layerSize(m, c, D.textSize);
      const [w, h] = [s.w * Math.abs(c.sx ?? 1), s.h * Math.abs(c.sy ?? 1)];
      const box = { x: (c.x ?? m.width / 2) - w / 2, y: (c.y ?? m.height / 2) - h / 2, w, h };
      const item = { id: raw.id, name: raw.name || "", type: raw.type, z: -order.get(raw.track), box, from: raw.start, to: raw.start + raw.dur, seen: raw.type !== "text", solid: ["solid", "image", "video"].includes(raw.type) || (raw.type === "shape" && !!c.shape?.fill), turned: !!c.rot };
      if ((c.opacity ?? 1) < 0.95) item.solid = false;
      if (raw.type === "text" && c.text.text.trim()) {
        const size = c.text.size * Math.abs(c.sy ?? 1);
        const lh = size * (c.text.lineHeight || 1.2);
        const n = Math.max(1, Math.round(h / lh));
        item.text = c.text.text;
        item.size = size;
        item.rows = Array.from({ length: n }, (_, i) => ({ x: box.x, y: box.y + (i + 0.5) * (h / n) - size * 0.45, w, h: size * 0.9 }));
      }
      items.push(item);
    }
    return { space: { w: m.width, h: m.height }, items };
  },

  async world(doc) {
    const S = await import("../../capabilities/defs/world/scene.js");
    const m = doc.office.model;
    const nodes = Object.values(m.nodes).filter((n) => ["mesh", "shape3d", "instance"].includes(n.type) && n.visible !== false);
    if (nodes.length > LIMIT) return { space: null, items: [] };
    const shapes = await new S.Shapes(m).load(m, nodes.map((n) => n.id));
    return { space: null, items: nodes.map((n, z) => ({ id: n.id, name: n.name || "", type: n.type, parent: n.parent || null, z, box3: shapes.bounds([n.id]) })).filter((i) => i.box3) };
  },
};
