// Images of Proto layers for the assistant (proto_screenshot, docs/concepts/proto-studio.md §7, task T11).
//
// The canvas draws the real DOM, which cannot be turned into pixels portably (an SVG foreignObject taints the canvas
// in WebKit and loses the app's fonts). The assistant therefore looks at a render of the pure layout solver
// (engine/proto/layout.js): a display list built here (pure, tested in Node) and painted on a 2D canvas in the app
// (the document's fonts apply). It is labeled approximate, like every solver result.
//
//   paintList(model, id, { measurer?, modes? }) → { w, h, items, approximate: true }        pure
//     items: { k: "layer", key, type, x, y, w, h, rot, alpha, blend, group, ink, radius, border, fills, strokes,
//              shadows, blur, backdrop, text?, d?, rule?, arrows? }   … its children … { k: "end" }
//            { k: "clip", x, y, w, h, radius } … { k: "unclip" }
//     A layer and its children turn, fade, blend and blur together (as in CSS); `group` says that they need a picture of
//     their own for it, `ink` is the box they paint in. Everything a layer paints follows engine/proto/css.js.
//   paintCanvas(ctx, list, { scale, images, background }) draws a list (images: Map media id or mesh fill →
//     CanvasImageSource); the context may be translated.
import { createResolver } from "../engine/proto/resolve.js";
import { layout } from "../engine/proto/layout.js";
import { field, isContainer } from "../engine/proto/schema.js";
import { gradientPaint, isGradient } from "../engine/proto/gradient.js";
import { textStyleOf, fontStack, bordersOf, visibleStrokes, layoutOf, meshMean, nodeCss } from "../engine/proto/css.js";

const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const num = (v, d = 0) => (typeof v === "number" && Number.isFinite(v) ? v : d);
const PATHS = new Set(["vector", "line", "boolean"]);

// ------------------------------------------------------------------------------------------------- geometry

const grown = (b, l, t = l, r = l, bt = t) => ({ x: b.x - l, y: b.y - t, w: b.w + l + r, h: b.h + t + bt });
function union(a, b) {
  if (!a || !b) return a || b;
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}
function meet(a, b) {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  return { x, y, w: Math.max(0, Math.min(a.x + a.w, b.x + b.w) - x), h: Math.max(0, Math.min(a.y + a.h, b.y + b.h) - y) };
}
/** The box around `b` turned by `deg` around the center of `box`. */
function turned(b, box, deg) {
  if (!deg) return b;
  const a = (deg * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const pts = [[b.x, b.y], [b.x + b.w, b.y], [b.x, b.y + b.h], [b.x + b.w, b.y + b.h]].map(([x, y]) => [cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c]);
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
}

/** Corner radii [[rx, ry] × 4] of a layer, made to fit its box as CSS does. */
function radiiOf(r, b) {
  if (r.type === "ellipse") return [0, 1, 2, 3].map(() => [b.w / 2, b.h / 2]);
  const v = field(r.node, "radius");
  const list = r.type === "text" || PATHS.has(r.type) ? [0, 0, 0, 0] : Array.isArray(v) ? [0, 1, 2, 3].map((i) => Math.max(0, num(v[i]))) : [0, 0, 0, 0].map(() => Math.max(0, num(v)));
  const [tl, tr, br, bl] = list;
  const k = Math.min(1, b.w / (tl + tr || 1), b.w / (bl + br || 1), b.h / (tl + bl || 1), b.h / (tr + br || 1));
  return list.map((x) => [x * k, x * k]);
}
/** Radii of the shape `d` = [top, right, bottom, left] px inside another one. */
const insetRadii = (radius, d) => radius.map(([x, y], i) => [Math.max(0, x - d[i === 0 || i === 3 ? 3 : 1]), Math.max(0, y - d[i < 2 ? 0 : 2])]);
/** Radii of a shape grown by `s` px (a small radius stays small, as in CSS shadows). */
const outsetRadii = (radius, s) => {
  if (s <= 0) return insetRadii(radius, [-s, -s, -s, -s]);
  const f = (r) => (r <= 0 ? 0 : r >= s ? r + s : r + s * (1 + (r / s - 1) ** 3));
  return radius.map(([x, y]) => [f(x), f(y)]);
};

// ------------------------------------------------------------------------------------------------- display list

/** Shadows and extra strokes of a box, bottom first (CSS `box-shadow` of css.js ▸ shadowDecls). */
function boxShadows(strokes, effects) {
  const inside = strokes.find((s) => (s.align || "inside") === "inside");
  const center = strokes.find((s) => s.align === "center");
  const rings = [];
  let out = 0;
  for (const s of strokes) {
    if (s === inside || s === center) continue;
    const inset = s.align !== "center" && s.align !== "outside";
    if (!inset) out += s.w;
    rings.unshift({ x: 0, y: 0, blur: 0, spread: inset ? s.w : out, color: s.color, inset });
  }
  return [...effects.filter((e) => e.type === "shadow" && typeof e.color === "string").map((e) => ({ x: num(e.x), y: num(e.y), blur: Math.max(0, num(e.blur)), spread: num(e.spread), color: e.color, inset: e.inset === true })), ...rings];
}

/** The display list of a layer and its subtree (see the header). */
export function paintList(model, id, { measurer, modes } = {}) {
  if (!model.nodes[id]) throw new Error(`There is no layer “${id}”. Call proto_describe for the ids.`);
  const root = createResolver(model, modes ? { modes } : {}).tree(id);
  const { boxes } = layout(root, { measurer, origin: true });
  const rb = boxes.get(root.key) || { w: 0, h: 0 };
  const items = [];
  // → { ink: the box the layer paints in (in its parent's directions), blends: something inside blends with what is below }
  const visit = (r, parent) => {
    const n = r.node;
    const b = boxes.get(r.key);
    if (field(n, "visible") === false || !b) return null;
    const box = { x: b.x, y: b.y, w: b.w, h: b.h };
    const path = PATHS.has(r.type);
    const effects = (n.effects || []).filter((e) => isObj(e) && e.visible !== false);
    const strokes = visibleStrokes(n);
    const radius = radiiOf(r, b);
    const blend = field(n, "blend");
    const item = {
      k: "layer", key: r.key, type: r.type, ...box, rot: num(field(n, "rot")),
      alpha: Math.max(0, Math.min(1, num(field(n, "opacity"), 1))),
      blend: blend && blend !== "normal" ? blend : null,
      radius,
      border: bordersOf(r),
      fills: (n.fills || []).filter((f) => isObj(f) && f.visible !== false),
      strokes,
      shadows: [],
      blur: Math.hypot(...effects.filter((e) => e.type === "blur").map((e) => Math.max(0, num(e.radius)))),
      backdrop: Math.hypot(...effects.filter((e) => e.type === "backgroundBlur").map((e) => Math.max(0, num(e.radius)))),
    };
    items.push(item);
    let ink = box;
    const shade = (s, grow) => (ink = union(ink, grown({ x: b.x + s.x, y: b.y + s.y, w: b.w, h: b.h }, grow + s.blur + 1)));
    if (path || r.type === "text") {
      item.shadows = effects.filter((e) => e.type === "shadow" && !e.inset && typeof e.color === "string").map((e) => ({ x: num(e.x), y: num(e.y), blur: Math.max(0, num(e.blur)), color: e.color }));
      const w = strokes[0]?.w || 0;
      let reach = r.type === "text" ? num(textStyleOf(n).size, 16) / 2 + w : w * 2 + 2;
      if (path) {
        const svg = nodeCss(r, { parent }).svg;
        const s = strokes[0];
        if (r.type !== "line") Object.assign(item, { type: "vector", d: svg.d, rule: svg.rule });
        item.strokes = s ? [{ color: s.color, w: s.w, dash: svg.dash ? s.dash.map((x) => Math.max(0, num(x))) : [], cap: svg.cap || "butt", join: svg.join || "miter" }] : [];
        if (svg.arrows) (item.arrows = svg.arrows), (reach += Math.max(6, w * 3.5));
        // a sharp corner can stick out by its miter
        if (r.type !== "line" && item.strokes[0]?.join === "miter") reach += w * 2;
      }
      ink = grown(box, reach);
      for (const s of item.shadows) shade(s, reach + s.blur);
    } else {
      item.shadows = boxShadows(strokes, effects);
      const center = strokes.find((s) => s.align === "center");
      if (center) ink = grown(box, center.w / 2);
      for (const s of item.shadows) if (!s.inset) shade(s, Math.max(0, s.spread) + s.blur / 2);
    }
    if (r.type === "text") {
      const style = textStyleOf(n);
      const runs = Array.isArray(n.text?.runs) ? n.text.runs : [];
      item.text = (b.lines || []).map((l) => {
        let start = true;
        return {
          x: l.x,
          y: l.y,
          baseline: l.baseline,
          segs: l.segs.map((s) => {
            const st = { ...style, ...(isObj(runs[s.run]?.s) ? runs[s.run].s : {}) };
            const t = st.case === "upper" ? s.text.toUpperCase() : st.case === "lower" ? s.text.toLowerCase() : st.case === "title" && start ? s.text.charAt(0).toUpperCase() + s.text.slice(1) : s.text;
            start = /\s$/.test(s.text);
            return { text: t, x: s.x, w: s.w, font: { family: st.font, size: num(st.size, 16), weight: num(st.weight, 400), italic: !!st.italic }, color: typeof st.color === "string" ? st.color : "#18181b", tracking: num(st.tracking), decoration: st.decoration || "none" };
          }),
        };
      });
    }
    // what frames cut off, they cut inside their border
    const scrolls = isContainer(r.type) && (field(n, "scroll") || "none") !== "none";
    const clips = (field(n, "clip") === true || scrolls) && r.children.length > 0;
    const [t, rt, bt, l] = item.border;
    const pad = { x: b.x + l, y: b.y + t, w: Math.max(0, b.w - l - rt), h: Math.max(0, b.h - t - bt) };
    if (clips) items.push({ k: "clip", ...pad, radius: insetRadii(radius, item.border) });
    let blends = false;
    if (r.type !== "boolean") {
      const lt = layoutOf(n);
      const kids = lt.reverseZ && isContainer(r.type) ? [...r.children].reverse() : r.children;
      for (const c of kids) {
        const k = visit(c, r);
        if (!k) continue;
        blends ||= k.blends;
        ink = union(ink, clips ? meet(k.ink, pad) : k.ink);
      }
    }
    if (clips) items.push({ k: "unclip" });
    items.push({ k: "end" });
    const drops = path && item.shadows.length > 0;
    // one plain fill can fade by itself; everything else fades as a whole
    const simple = !r.children.length && r.type !== "text" && !path && item.fills.length < 2 && !strokes.length && !item.shadows.length;
    item.group = !!(item.blend || item.blur || drops || (item.alpha < 1 && !simple) || (blends && (item.rot || item.alpha < 1 || item.backdrop || layoutOf(n).reverseZ)));
    if (item.blur) ink = grown(ink, item.blur * 3);
    item.ink = ink;
    return { ink: turned(ink, box, item.rot), blends: !!item.blend || (blends && !item.group) };
  };
  if (root) visit(root, null);
  return { w: Math.max(1, Math.ceil(rb.w)), h: Math.max(1, Math.ceil(rb.h)), items, approximate: true };
}

// ------------------------------------------------------------------------------------------------- canvas

const FAR = 40000; // px a shadow's shape is moved off the picture, so that only its shadow shows

function layerCanvas(w, h) {
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(w, h);
  return Object.assign(document.createElement("canvas"), { width: w, height: h });
}

/** Adds a box with elliptical corners to the current path. */
function box(ctx, x, y, w, h, radius) {
  w = Math.max(0, w);
  h = Math.max(0, h);
  if (!radius?.some(([a, b]) => a > 0 && b > 0)) return ctx.rect(x, y, w, h);
  const [tl, tr, br, bl] = radius.map(([a, b]) => (a > 0 && b > 0 ? [a, b] : [0, 0]));
  const k = Math.min(1, w / (tl[0] + tr[0] || 1), w / (bl[0] + br[0] || 1), h / (tl[1] + bl[1] || 1), h / (tr[1] + br[1] || 1));
  const arc = (cx, cy, [a, b], from) => a && ctx.ellipse(cx, cy, a * k, b * k, 0, from, from + Math.PI / 2);
  ctx.moveTo(x + tl[0] * k, y);
  ctx.lineTo(x + w - tr[0] * k, y);
  arc(x + w - tr[0] * k, y + tr[1] * k, tr, -Math.PI / 2);
  ctx.lineTo(x + w, y + h - br[1] * k);
  arc(x + w - br[0] * k, y + h - br[1] * k, br, 0);
  ctx.lineTo(x + bl[0] * k, y + h);
  arc(x + bl[0] * k, y + h - bl[1] * k, bl, Math.PI / 2);
  ctx.lineTo(x, y + tl[1] * k);
  arc(x + tl[0] * k, y + tl[1] * k, tl, Math.PI);
  ctx.closePath();
}
function shape(ctx, it, grow = 0) {
  ctx.beginPath();
  box(ctx, it.x - grow, it.y - grow, it.w + grow * 2, it.h + grow * 2, grow ? outsetRadii(it.radius, grow) : it.radius);
}

/** Runs `draw` so that only its shadow appears; the offset follows the layer's rotation and the picture's scale. */
function castShadow(ctx, s, draw) {
  const m = ctx.getTransform();
  ctx.save();
  ctx.shadowColor = s.color;
  ctx.shadowBlur = s.blur * Math.sqrt(Math.abs(m.a * m.d - m.b * m.c));
  ctx.shadowOffsetX = FAR + m.a * s.x + m.c * s.y;
  ctx.shadowOffsetY = m.b * s.x + m.d * s.y;
  ctx.setTransform(m.a, m.b, m.c, m.d, m.e - FAR, m.f);
  draw();
  ctx.restore();
}

/** Fills `path` with a gradient fill of the box `b`. */
function fillGradient(ctx, f, b, path, rule) {
  const g = gradientPaint(f, b.w, b.h);
  if (!g) return;
  let p;
  ctx.save();
  if (g.type === "linear") p = ctx.createLinearGradient(b.x + g.x0, b.y + g.y0, b.x + g.x1, b.y + g.y1);
  else if (g.type === "conic" && ctx.createConicGradient) p = ctx.createConicGradient(((g.angle - 90) * Math.PI) / 180, b.x + g.cx, b.y + g.cy);
  else if (g.type === "radial") p = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  if (p) for (const s of g.stops) p.addColorStop(Math.max(0, Math.min(1, s.at)), s.color);
  ctx.fillStyle = p || g.stops[0].color;
  if (g.type === "radial") {
    // an ellipse: a circle in a stretched coordinate system, inside the shape
    ctx.clip(path, rule);
    ctx.translate(b.x + g.cx, b.y + g.cy);
    ctx.scale(g.rx, g.ry);
    ctx.fillRect(-g.cx / g.rx - 1, -g.cy / g.ry - 1, b.w / g.rx + 2, b.h / g.ry + 2);
  } else ctx.fill(path, rule);
  ctx.restore();
}

function drawImage(ctx, img, f, b) {
  const iw = img.width || 1;
  const ih = img.height || 1;
  const fit = f.type === "mesh" ? "fill" : f.fit || "cover";
  let w = b.w;
  let h = b.h;
  if (fit === "cover" || fit === "contain") {
    const s = (fit === "cover" ? Math.max : Math.min)(b.w / iw, b.h / ih);
    w = iw * s;
    h = ih * s;
  } else if (fit === "none" || fit === "tile") {
    w = iw;
    h = ih;
  }
  const x = b.x + (b.w - w) * num(f.pos?.[0], 0.5);
  const y = b.y + (b.h - h) * num(f.pos?.[1], 0.5);
  ctx.imageSmoothingQuality = "high";
  if (fit !== "tile") return ctx.drawImage(img, x, y, w, h);
  const p = ctx.createPattern(img, "repeat");
  ctx.translate(x, y);
  ctx.fillStyle = p;
  ctx.fillRect(b.x - x - 1, b.y - y - 1, b.w + 2, b.h + 2);
}

/** Fills of a shape: `path` (a Path2D) with its fill rule; `b` is the box gradients and pictures refer to. */
function paintFills(ctx, it, b, images, path, rule) {
  const base = ctx.globalAlpha;
  for (const f of it.fills) {
    ctx.save();
    ctx.globalAlpha = base * Math.max(0, Math.min(1, num(f.opacity, 1)));
    if (isGradient(f)) fillGradient(ctx, f, b, path, rule);
    else if (f.type === "image" || f.type === "mesh") {
      const img = images.get(f.type === "mesh" ? f : f.media);
      if (img) {
        ctx.clip(path, rule);
        drawImage(ctx, img, f, b);
      } else {
        ctx.fillStyle = (f.type === "mesh" && meshMean(f)) || "#e4e4e7";
        ctx.fill(path, rule);
      }
    } else if (typeof f.color === "string") {
      ctx.fillStyle = f.color;
      ctx.fill(path, rule);
    }
    ctx.restore();
  }
}

/** Dash and gap of a dashed CSS border `w` px wide along a line `len` px long, as browsers space them. */
function cssDash(w, len, closed) {
  const dash = w >= 3 ? w * 2 : w * 3;
  const gap = w >= 3 ? w : w * 2;
  const n = Math.floor((closed ? len : len + gap) / (dash + gap));
  if (n < 1) return [];
  const fit = (k) => (len - k * dash) / (closed ? k : k - 1);
  const a = n > 1 || closed ? fit(n) : Infinity;
  const b = fit(n + 1);
  return [dash, Math.max(0.01, b <= 0 || Math.abs(a - gap) < Math.abs(b - gap) ? a : b)];
}
/** The length of a box's outline (corners as ellipse arcs). */
function outlineLength(w, h, radius) {
  let len = 2 * (w + h);
  for (const [a, b] of radius) len += (Math.PI / 4) * (3 * (a + b) - Math.sqrt((3 * a + b) * (a + 3 * b))) - (a + b) || 0;
  return len;
}

function paintBorder(ctx, it, s) {
  const [t, r, b, l] = it.border;
  const inner = insetRadii(it.radius, it.border);
  const round = it.radius.some(([x]) => x > 0);
  ctx.save();
  if (!s.dash?.length) {
    ctx.fillStyle = s.color;
    shape(ctx, it);
    box(ctx, it.x + l, it.y + t, it.w - l - r, it.h - t - b, inner);
    ctx.fill("evenodd");
  } else if (round && t === r && r === b && b === l) {
    ctx.strokeStyle = s.color;
    ctx.lineWidth = t;
    ctx.beginPath();
    const mid = insetRadii(it.radius, [t / 2, t / 2, t / 2, t / 2]);
    box(ctx, it.x + t / 2, it.y + t / 2, it.w - t, it.h - t, mid);
    ctx.setLineDash(cssDash(t, outlineLength(it.w - t, it.h - t, mid), true));
    ctx.stroke();
  } else {
    // one dashed line per side
    const x1 = it.x + it.w;
    const y1 = it.y + it.h;
    if (round) {
      shape(ctx, it);
      ctx.clip();
    }
    ctx.strokeStyle = s.color;
    for (const [w, ax, ay, bx, by, len] of [[t, it.x, it.y + t / 2, x1, it.y + t / 2, it.w], [r, x1 - r / 2, it.y, x1 - r / 2, y1, it.h], [b, it.x, y1 - b / 2, x1, y1 - b / 2, it.w], [l, it.x + l / 2, it.y, it.x + l / 2, y1, it.h]]) {
      if (!w) continue;
      ctx.lineWidth = w;
      ctx.setLineDash(cssDash(w, len, false));
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.stroke();
    }
  }
  ctx.restore();
}

const opaque = (it) => it.alpha >= 1 && it.fills.some((f) => f.type === "solid" && num(f.opacity, 1) >= 1 && /^#(.{3}|.{6})$/.test(f.color));

function paintBox(ctx, it, images) {
  const outer = it.shadows.filter((s) => !s.inset);
  if (outer.length) {
    ctx.save();
    if (!opaque(it)) {
      // no shadow under the layer itself: it would show through
      ctx.beginPath();
      ctx.rect(it.ink.x - 9, it.ink.y - 9, it.ink.w + 18, it.ink.h + 18);
      box(ctx, it.x, it.y, it.w, it.h, it.radius);
      ctx.clip("evenodd");
    }
    for (const s of outer) {
      const draw = () => {
        shape(ctx, it, s.spread);
        ctx.fill();
      };
      ctx.fillStyle = "#000";
      if (s.blur || s.x || s.y) castShadow(ctx, s, draw);
      else {
        ctx.fillStyle = s.color;
        draw();
      }
    }
    ctx.restore();
  }
  const [t, r, b, l] = it.border;
  const pad = { x: it.x + l, y: it.y + t, w: Math.max(0, it.w - l - r), h: Math.max(0, it.h - t - b), radius: insetRadii(it.radius, it.border) };
  if (it.fills.length) {
    const p = new Path2D();
    box(p, it.x, it.y, it.w, it.h, it.radius);
    paintFills(ctx, it, pad, images, p, "nonzero");
  }
  for (const s of it.shadows) {
    if (!s.inset) continue;
    ctx.save();
    shape(ctx, pad);
    ctx.clip();
    const far = s.blur * 2 + Math.abs(s.x) + Math.abs(s.y) + Math.abs(s.spread) + 10;
    ctx.fillStyle = "#000";
    castShadow(ctx, s, () => {
      ctx.beginPath();
      ctx.rect(pad.x - far, pad.y - far, pad.w + far * 2, pad.h + far * 2);
      box(ctx, pad.x + s.spread, pad.y + s.spread, pad.w - s.spread * 2, pad.h - s.spread * 2, outsetRadii(pad.radius, -s.spread));
      ctx.fill("evenodd");
    });
    ctx.restore();
  }
  const inside = it.strokes.find((s) => (s.align || "inside") === "inside");
  if (inside) paintBorder(ctx, it, inside);
  const center = it.strokes.find((s) => s.align === "center");
  if (center) {
    ctx.save();
    shape(ctx, it);
    ctx.strokeStyle = center.color;
    ctx.lineWidth = center.w;
    if (center.dash?.length) ctx.setLineDash(cssDash(center.w, outlineLength(it.w, it.h, it.radius), true));
    ctx.stroke();
    ctx.restore();
  }
}

function paintPath(ctx, it, images) {
  ctx.save();
  ctx.translate(it.x, it.y);
  const p = it.type === "line" ? new Path2D(`M0 0L${it.w} ${it.h}`) : new Path2D(it.d || "");
  if (it.type !== "line" && it.d) paintFills(ctx, it, { x: 0, y: 0, w: it.w, h: it.h }, images, p, it.rule);
  const s = it.strokes[0];
  if (s) {
    ctx.strokeStyle = s.color;
    ctx.fillStyle = s.color;
    ctx.lineWidth = s.w;
    ctx.lineCap = s.cap;
    ctx.lineJoin = s.join;
    ctx.miterLimit = 4; // the SVG default
    ctx.setLineDash(s.dash);
    ctx.stroke(p);
    ctx.setLineDash([]);
    if (it.arrows?.fill) ctx.fill(new Path2D(it.arrows.fill));
    if (it.arrows?.line) {
      ctx.lineCap = s.cap === "butt" ? "round" : s.cap;
      ctx.lineJoin = "round";
      ctx.stroke(new Path2D(it.arrows.line));
    }
  }
  ctx.restore();
}

function paintText(ctx, it) {
  const stroke = it.strokes[0];
  const draw = () => {
    ctx.textBaseline = "alphabetic";
    for (const l of it.text)
      for (const s of l.segs) {
        ctx.font = `${s.font.italic ? "italic " : ""}${s.font.weight} ${s.font.size}px ${fontStack(s.font.family)}`;
        if ("letterSpacing" in ctx) ctx.letterSpacing = `${s.tracking}px`;
        ctx.fillStyle = s.color;
        const x = it.x + l.x + s.x;
        const y = it.y + l.baseline;
        if (s.decoration === "underline" || s.decoration === "strike") {
          const th = Math.max(1, s.font.size / 14);
          ctx.fillRect(x, y + (s.decoration === "underline" ? s.font.size * 0.12 : -s.font.size * 0.3), ctx.measureText(s.text).width, th);
        }
        ctx.fillText(s.text, x, y);
        if (stroke) {
          ctx.strokeStyle = stroke.color;
          ctx.lineWidth = stroke.w;
          ctx.miterLimit = 4;
          ctx.strokeText(s.text, x, y);
        }
      }
  };
  for (const s of it.shadows) castShadow(ctx, s, draw);
  draw();
}

/** Blurs what is already painted below a layer, inside its shape. */
function paintBackdrop(ctx, it, scale) {
  if (!("filter" in ctx)) return;
  const copy = layerCanvas(ctx.canvas.width, ctx.canvas.height);
  copy.getContext("2d").drawImage(ctx.canvas, 0, 0);
  ctx.save();
  shape(ctx, it);
  ctx.clip();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.filter = `blur(${it.backdrop * scale}px)`;
  ctx.drawImage(copy, 0, 0);
  ctx.restore();
}

/** A box on whole pixels of the picture, as browsers draw it, so that thin borders stay sharp (turned boxes stay as they are). */
function snapped(ctx, it) {
  const m = ctx.getTransform();
  if (m.b || m.c || !(m.a > 0) || !(m.d > 0)) return it;
  const x0 = Math.round(m.a * it.x + m.e);
  const y0 = Math.round(m.d * it.y + m.f);
  const x1 = Math.round(m.a * (it.x + it.w) + m.e);
  const y1 = Math.round(m.d * (it.y + it.h) + m.f);
  const out = { ...it, x: (x0 - m.e) / m.a, y: (y0 - m.f) / m.d, w: (x1 - x0) / m.a, h: (y1 - y0) / m.d };
  // a layer with a size never disappears
  if (!out.w && it.w) out.w = 1 / m.a;
  if (!out.h && it.h) out.h = 1 / m.d;
  return out;
}

/** Paints a display list on a 2D context (the context's transform maps design pixels; `scale` is applied here). */
export function paintCanvas(ctx, list, { scale = 1, images = new Map(), background = null } = {}) {
  ctx.save();
  ctx.scale(scale, scale);
  if (background) {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, list.w, list.h);
  }
  const stack = []; // open layers: { it, parent?: the context a group's picture goes to, x, y }
  let c = ctx;
  for (const it of list.items) {
    if (it.k === "clip") {
      c.save();
      shape(c, snapped(c, it));
      c.clip();
    } else if (it.k === "unclip") c.restore();
    else if (it.k === "end") {
      const top = stack.pop();
      if (top.parent) {
        composite(top.parent, c.canvas, top, scale);
        c = top.parent;
      }
      c.restore();
    } else {
      c.save();
      if (it.rot) {
        c.translate(it.x + it.w / 2, it.y + it.h / 2);
        c.rotate((it.rot * Math.PI) / 180);
        c.translate(-(it.x + it.w / 2), -(it.y + it.h / 2));
      }
      if (it.backdrop) paintBackdrop(c, it, scale);
      const open = { it };
      if (it.group) {
        // the layer and its children on a picture of their own, as large as what they paint
        const m = c.getTransform();
        const at = (x, y) => [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f];
        const { ink } = it;
        const pts = [at(ink.x, ink.y), at(ink.x + ink.w, ink.y), at(ink.x, ink.y + ink.h), at(ink.x + ink.w, ink.y + ink.h)];
        // what a blur or shadow may still bring into the picture
        const edge = Math.ceil((it.blur * 3 + it.shadows.reduce((s, e) => s + e.blur + Math.abs(e.x) + Math.abs(e.y), 0)) * scale) + 2;
        const x0 = Math.max(-edge, Math.floor(Math.min(...pts.map((p) => p[0]))) - 1);
        const y0 = Math.max(-edge, Math.floor(Math.min(...pts.map((p) => p[1]))) - 1);
        const x1 = Math.min(c.canvas.width + edge, Math.ceil(Math.max(...pts.map((p) => p[0]))) + 1);
        const y1 = Math.min(c.canvas.height + edge, Math.ceil(Math.max(...pts.map((p) => p[1]))) + 1);
        const g = layerCanvas(Math.max(1, x1 - x0), Math.max(1, y1 - y0)).getContext("2d");
        g.setTransform(m.a, m.b, m.c, m.d, m.e - x0, m.f - y0);
        Object.assign(open, { parent: c, x: x0, y: y0, m });
        c = g;
      } else if (it.alpha < 1) c.globalAlpha *= it.alpha;
      stack.push(open);
      if (it.type === "vector" || it.type === "line") paintPath(c, it, images);
      else if (it.type === "text") paintText(c, it);
      else paintBox(c, snapped(c, it), images);
    }
  }
  ctx.restore();
}

/** Puts a group's picture on the canvas below: drop shadows, then blur, opacity and blend mode (CSS order). */
function composite(ctx, picture, { it, x, y, m }, scale) {
  if (it.type === "vector" || it.type === "line") {
    for (const s of it.shadows) {
      const next = layerCanvas(picture.width, picture.height);
      const g = next.getContext("2d");
      g.shadowColor = s.color;
      g.shadowBlur = s.blur * scale;
      g.shadowOffsetX = m.a * s.x + m.c * s.y;
      g.shadowOffsetY = m.b * s.x + m.d * s.y;
      g.drawImage(picture, 0, 0);
      picture = next;
    }
  }
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha *= it.alpha;
  if (it.blend) ctx.globalCompositeOperation = it.blend;
  if (it.blur && "filter" in ctx) ctx.filter = `blur(${it.blur * scale}px)`;
  ctx.drawImage(picture, x, y);
  ctx.restore();
}
