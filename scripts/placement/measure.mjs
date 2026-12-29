// Numbers about a finished layout, the same for every studio. Pure: boxes from boxes.mjs in, numbers out.
//   overlap    elements that cut into each other (neither apart nor one fully inside the other), px² and pairs
//   spill      words that do not fit their own box, in px
//   outside    elements that leave the page, px beyond the edge
//   aligned    share of elements with an edge or middle on the same line as another one (or the middle of the page)
//   nearMiss   elements that miss such a line by 0.5 to 4 px and are on no other line
//   through    arrows that run across a shape they do not belong to, and arrow labels that lie on other words
//   uneven     rows and columns of three or more like elements: largest gap minus smallest gap, px
const LINES = ["line", "arrow", "pen", "highlighter"];
const r1 = (v) => Math.round(v * 10) / 10;
export const right = (b) => b.x + b.w;
export const bottom = (b) => b.y + b.h;
export const midX = (b) => b.x + b.w / 2;
export const midY = (b) => b.y + b.h / 2;
/** What a person sees of an element: the words of a text without a box of its own, else the box. */
export const seen = (i) => (i.type === "text" && i.ink ? i.ink : i.box);

export const cut = (a, b) => ({ w: Math.min(right(a), right(b)) - Math.max(a.x, b.x), h: Math.min(bottom(a), bottom(b)) - Math.max(a.y, b.y) });
const inside = (a, b, tol = 1) => a.x >= b.x - tol && a.y >= b.y - tol && right(a) <= right(b) + tol && bottom(a) <= bottom(b) + tol;

export function measure({ space, items, screens }, { allow = () => false } = {}) {
  const parents = new Map(items.map((i) => [i.id, i.parent]));
  const isAncestor = (a, b) => {
    for (let p = parents.get(b); p; p = parents.get(p)) if (p === a) return true;
    return false;
  };
  const list = items.filter((i) => i.box && !i.empty && !LINES.includes(i.type) && i.type !== "group" && !(i.type === "rect" && i.box.h <= 3));
  const pairs = [];
  for (let i = 0; i < list.length; i++)
    for (let j = i + 1; j < list.length; j++) {
      const [a, b] = [list[i], list[j]];
      if ((a.page ?? 0) !== (b.page ?? 0) || (a.screen ?? 0) !== (b.screen ?? 0) || isAncestor(a.id, b.id) || isAncestor(b.id, a.id) || (a.to !== undefined && (a.to <= b.from || b.to <= a.from))) continue;
      const [p, q] = [seen(a), seen(b)];
      const c = cut(p, q);
      if (c.w <= 1 || c.h <= 1 || allow(a, b)) continue;
      const words = a.text && b.text;
      if (!words && (inside(p, q) || inside(q, p))) continue; // lies on it: a background
      pairs.push({ a: a.text || a.name || a.type, b: b.text || b.name || b.type, area: r1(c.w * c.h), w: r1(c.w), h: r1(c.h) });
    }
  const spill = list.filter((i) => i.ink && (i.type !== "text" || i.box.h > 0)).map((i) => ({ text: i.text.slice(0, 30), px: r1(Math.max(0, i.box.x - i.ink.x, i.box.y - i.ink.y, right(i.ink) - right(i.box), bottom(i.ink) - bottom(i.box))) })).filter((s) => s.px > 1);
  const pageOf = (i) => (i.screen ? screens.find((s) => s.id === i.screen) : space);
  const outside = list.filter((i) => pageOf(i) && i.id !== i.screen).map((i) => {
    const s = { x: 0, y: 0, ...pageOf(i) };
    const b = seen(i);
    return { what: i.text?.slice(0, 30) || i.name || i.type, px: r1(Math.max(0, s.x - b.x, s.y - b.y, right(b) - right(s), bottom(b) - bottom(s))) };
  }).filter((o) => o.px > 1);

  const parts = list.filter((i) => i.id !== i.screen && i.type !== "frame");
  const edges = { x: [(b) => b.x, midX, right], y: [(b) => b.y, midY, bottom] };
  let exact = 0;
  let near = 0;
  const misses = [];
  for (const i of parts) {
    let best = Infinity;
    for (const axis of ["x", "y"])
      for (const f of edges[axis]) {
        const v = f(seen(i));
        for (const o of parts) if (o !== i && (o.page ?? 0) === (i.page ?? 0) && (o.screen ?? 0) === (i.screen ?? 0)) best = Math.min(best, Math.abs(f(seen(o)) - v));
        const s = pageOf(i);
        if (s && f(s.x === undefined ? { x: 0, y: 0, ...s } : s) && (f === midX || f === midY)) best = Math.min(best, Math.abs(f({ x: 0, y: 0, ...s }) - v));
      }
    if (best <= 0.5) exact++;
    else if (best <= 4) (near++, misses.push({ what: i.text?.slice(0, 30) || i.name || i.type, px: r1(best) }));
  }

  const hits = (p, q, b) => { // does the line from p to q cross the box, a little inside its edge?
    let [t0, t1] = [0, 1];
    for (const [k, lo, hi] of [[0, b.x + 4, right(b) - 4], [1, b.y + 4, bottom(b) - 4]]) {
      const d = q[k] - p[k];
      if (Math.abs(d) < 1e-9) {
        if (p[k] < lo || p[k] > hi) return false;
        continue;
      }
      const [u, v] = [(lo - p[k]) / d, (hi - p[k]) / d].sort((x, y) => x - y);
      [t0, t1] = [Math.max(t0, u), Math.min(t1, v)];
    }
    return t0 < t1;
  };
  const arrows = items.filter((i) => i.link && i.points);
  const through = [];
  for (const a of arrows) {
    const name = a.text || "arrow";
    const others = list.filter((i) => i.type !== "frame" && (i.page ?? 0) === (a.page ?? 0));
    for (const i of others) if (!a.link.includes(i.id) && a.points.slice(1).some((q, k) => hits(a.points[k], q, i.box))) through.push({ arrow: name, across: i.text || i.name || i.type });
    if (a.ink) for (const i of [...others, ...arrows]) if (i !== a && i.ink && ((c) => c.w > 1 && c.h > 1)(cut(a.ink, i.ink)) && !(arrows.includes(i) && i.id < a.id)) through.push({ label: name, on: i.text });
  }

  const uneven = [];
  for (const [pos, size, cross, other] of [["x", "w", "y", "h"], ["y", "h", "x", "w"]]) {
    const rows = [];
    for (const i of parts) {
      const b = seen(i);
      const row = rows.find((r) => r[0].type === i.type && (r[0].page ?? 0) === (i.page ?? 0) && (r[0].screen ?? 0) === (i.screen ?? 0) && Math.abs(seen(r[0])[cross] - b[cross]) <= 6 && Math.abs(seen(r[0])[other] - b[other]) <= 6);
      if (row) row.push(i);
      else rows.push([i]);
    }
    for (const row of rows.filter((r) => r.length >= 3)) {
      const s = row.map(seen).sort((a, b) => a[pos] - b[pos]);
      // something else stands between two of them: it is not a row of three like things
      const between = (a, b) => parts.some((i) => !row.includes(i) && i.text && seen(i)[pos] >= a[pos] + a[size] - 1 && seen(i)[pos] + seen(i)[size] <= b[pos] + 1 && cut({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.max(right(a), right(b)) - Math.min(a.x, b.x), h: Math.max(bottom(a), bottom(b)) - Math.min(a.y, b.y) }, seen(i)).w > 0);
      if (s.slice(1).some((b, k) => between(s[k], b))) continue;
      const gaps = s.slice(1).map((b, k) => r1(b[pos] - s[k][pos] - s[k][size]));
      if (gaps.every((g) => g > -1)) uneven.push(r1(Math.max(...gaps) - Math.min(...gaps)));
    }
  }
  return { elements: parts.length, overlaps: pairs.length, overlapArea: r1(pairs.reduce((s, p) => s + p.area, 0)), pairs, spill, outside, aligned: parts.length ? r1((exact / parts.length) * 100) : null, nearMiss: near, misses, through, rows: uneven.length, uneven: uneven.length ? Math.max(...uneven) : null };
}
