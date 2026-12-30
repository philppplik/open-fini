// Formulas in handwriting: the board's TeX subset (objects.js ▸ parseTex) laid out as strokes, written in the order a
// person writes them. Pure.
import { parseTex } from "../objects.js";
import { inkBox, inOrder, shift, unwritable } from "../../../engine/pen/draw.js";

const SIGNS = { "∑": "Σ", "∏": "Π", "−": "–", "÷": ":", "ϵ": "ε", "⋅": "·", "∗": "·", "ϕ": "φ", "ϑ": "θ" };

/** → { strokes, w, up, down }: ink from [0, 0] with the baseline at y = 0; `up` and `down` are the reach around it. */
export function writeFormula(pen, tex, size) {
  const missing = new Set();
  const box = (jobs, w) => {
    const strokes = inOrder(jobs.filter((j) => j.length));
    const [, y, , h] = strokes.length ? inkBox(strokes) : [0, -size, 0, size];
    return { strokes, w, up: Math.max(0, -y), down: Math.max(0, y + h) };
  };
  const word = (s, px) => {
    const go = [...s.trim()].map((c) => SIGNS[c] || c).join("");
    if (!go) return { strokes: [], w: px * 0.3, up: 0, down: 0 };
    unwritable(go).forEach((c) => missing.add(c));
    const r = pen.text(go, { px });
    const low = r.base;
    const b = box([shift(r.strokes, 0, -low)], r.box[2]);
    return b;
  };
  /** Letters and digits that belong together become one word; signs of relation stand free. */
  const row = (items, px) => {
    const jobs = [];
    let x = 0;
    let run = "";
    const add = (b, before, after) => {
      if (x) x += before;
      jobs.push(shift(b.strokes, x, 0));
      x += b.w + after;
    };
    const flush = () => {
      if (run) add(word(run, px), px * 0.28, px * 0.1);
      run = "";
    };
    for (const it of items) {
      if (it.k === "t" && !/^ .* $/.test(it.s) && !/[∑∫]/.test(it.s) && it.s.length === 1) {
        run += it.s;
        continue;
      }
      flush();
      if (it.k === "t" && /^ .* $/.test(it.s)) add(word(it.s, px), px * 0.45, px * 0.35);
      else add(node(it, px), px * 0.28, px * 0.15);
    }
    flush();
    return box(jobs, x);
  };
  const isBig = (n) => n?.k === "t" && /^[∑∫∏]$/.test(n.s.trim());
  const node = (n, px) => {
    switch (n.k) {
      case "t":
        return word(n.s, isBig(n) ? px * 1.3 : px);
      case "row":
        return n.items.length === 1 ? node(n.items[0], px) : row(n.items, px);
      case "sup":
      case "sub": {
        // \sum_{k=1}^{n} arrives as sup(sub(∑, k=1), n)
        const inner = n.base.k === "sup" || n.base.k === "sub" ? n.base : null;
        if (isBig(n.base) || (inner && isBig(inner.base))) {
          const sign = word((inner?.base || n.base).s, px * 1.3);
          const low = [n, inner].find((q) => q?.k === "sub");
          const top = [n, inner].find((q) => q?.k === "sup");
          const isInt = /∫/.test((inner?.base || n.base).s);
          const jobs = [shift(sign.strokes, 0, px * 0.25)];
          let w = sign.w;
          for (const [q, up] of [[low, false], [top, true]]) {
            if (!q) continue;
            const b = node(q.arg, px * 0.55);
            const sx = isInt ? sign.w * (up ? 1.05 : 0.7) : sign.w / 2 - b.w / 2;
            const y = up ? -sign.up + px * 0.05 - (isInt ? -px * 0.45 : b.down) : sign.down + px * (isInt ? 0.35 : 0.5) + b.up;
            jobs.push(shift(b.strokes, sx, y));
            w = Math.max(w, sx + b.w);
          }
          return box(jobs, w + px * 0.2);
        }
        const base = node(n.base, px);
        const arg = node(n.arg, px * 0.62);
        const y = n.k === "sup" ? -Math.max(px * 1.15, base.up - px * 0.75) : px * 0.45;
        return box([base.strokes, shift(arg.strokes, base.w + px * 0.16, y)], base.w + px * 0.16 + arg.w);
      }
      case "frac": {
        const [a, b] = [node(n.n, px * 0.85), node(n.d, px * 0.85)];
        const w = Math.max(a.w, b.w) + px * 0.7;
        const y = -px * 0.82; // the line of + and =
        return box([shift(a.strokes, (w - a.w) / 2, y - px * 0.5 - a.down), pen.line([[0, y], [w, y]]), shift(b.strokes, (w - b.w) / 2, y + px * 0.5 + b.up)], w);
      }
      case "sqrt": {
        const a = node(n.arg, px);
        const up = -Math.max(a.up, px * 1.6) - px * 0.45;
        const w = a.w + px * 1.7;
        return box([pen.line([[0, -px * 0.75], [px * 0.26, -px * 0.95], [px * 0.62, a.down + px * 0.1], [px * 1.1, up], [w, up]]), shift(a.strokes, px * 1.4, 0)], w + px * 0.1);
      }
      case "delim": {
        const a = node(n.body, px);
        const [o, c] = [word(n.open || "", px), word(n.close || "", px)];
        const x = n.open ? o.w + px * 0.2 : 0;
        return box([o.strokes, shift(a.strokes, x, 0), shift(c.strokes, x + a.w + px * 0.2, 0)], x + a.w + px * 0.2 + (n.close ? c.w : 0));
      }
      default:
        throw new Error("Matrices cannot be written by hand yet. Use board_add_math for them.");
    }
  };
  return { ...node(parseTex(tex), size), missing: [...missing] };
}
