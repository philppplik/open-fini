// Polygon triangulation by ear clipping, with holes joined to the outline by bridges (Eberly, "Triangulation by
// Ear Clipping"). Triangles stay inside the outline: every ear is checked against the remaining reflex vertices.
// Used for n-gon faces, text glyphs and SVG shapes. Output is deterministic and has n - 2 + 2h triangles for an
// outline of n points with h holes (degenerate input is still covered: a stalled polygon is cut at its most convex
// vertex instead of looping).

/** Signed area of a flat [x0, y0, x1, y1, …] ring (positive = counter-clockwise). */
export function ringArea(pts, start = 0, end = pts.length) {
  let a = 0;
  for (let i = start, j = end - 2; i < end; j = i, i += 2) a += (pts[j] - pts[i]) * (pts[i + 1] + pts[j + 1]);
  return a / 2;
}

function node(i, x, y) {
  return { i, x, y, prev: null, next: null, reflex: false };
}

function link(pts, start, end, offset, ccw) {
  const area = ringArea(pts, start, end);
  const keep = area > 0 === ccw;
  let first = null;
  let last = null;
  const n = (end - start) / 2;
  for (let k = 0; k < n; k++) {
    const j = keep ? k : n - 1 - k;
    const p = start + j * 2;
    const nd = node(offset + j, pts[p], pts[p + 1]);
    if (!first) first = nd;
    else {
      last.next = nd;
      nd.prev = last;
    }
    last = nd;
  }
  if (!first) return null;
  last.next = first;
  first.prev = last;
  return first;
}

const cross = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);

function inTriangle(a, b, c, p) {
  return cross(a, b, p) >= 0 && cross(b, c, p) >= 0 && cross(c, a, p) >= 0;
}

const same = (a, b) => a.x === b.x && a.y === b.y;

/**
 * Triangulates an outline with holes.
 * @param {ArrayLike<number>} outer flat x, y
 * @param {ArrayLike<number>[]} holes flat x, y each
 * @returns {Uint32Array} triangle vertex indices into the concatenation outer + holes (counter-clockwise)
 */
export function triangulatePolygon(outer, holes = []) {
  const all = [];
  for (const v of outer) all.push(v);
  const holeStarts = [];
  for (const h of holes) {
    holeStarts.push(all.length);
    for (const v of h) all.push(v);
  }
  let head = link(all, 0, outer.length, 0, true);
  if (!head) return new Uint32Array(0);
  if (holes.length) head = eliminateHoles(all, holes, holeStarts, head);
  const tris = [];
  clip(head, tris);
  return Uint32Array.from(tris);
}

function eliminateHoles(all, holes, holeStarts, head) {
  const list = [];
  for (let k = 0; k < holes.length; k++) {
    const h = link(all, holeStarts[k], holeStarts[k] + holes[k].length, holeStarts[k] / 2, false);
    if (!h) continue;
    // rightmost point of the hole
    let m = h;
    let p = h.next;
    while (p !== h) {
      if (p.x > m.x || (p.x === m.x && p.y < m.y)) m = p;
      p = p.next;
    }
    list.push(m);
  }
  list.sort((a, b) => b.x - a.x || a.y - b.y || a.i - b.i);
  for (const m of list) {
    const bridge = findBridge(m, head);
    if (!bridge) continue;
    // splice: bridge -> m … m -> bridge' (duplicates of m and bridge)
    const b2 = node(bridge.i, bridge.x, bridge.y);
    const m2 = node(m.i, m.x, m.y);
    const bn = bridge.next;
    const mp = m.prev;
    bridge.next = m;
    m.prev = bridge;
    mp.next = m2;
    m2.prev = mp;
    m2.next = b2;
    b2.prev = m2;
    b2.next = bn;
    bn.prev = b2;
  }
  return head;
}

function findBridge(m, head) {
  // ray from m to +x: nearest edge crossing
  let best = null;
  let bx = Infinity;
  let p = head;
  do {
    const q = p.next;
    if ((p.y <= m.y && q.y >= m.y) || (q.y <= m.y && p.y >= m.y)) {
      if (q.y !== p.y) {
        const x = p.x + ((m.y - p.y) * (q.x - p.x)) / (q.y - p.y);
        if (x >= m.x && x < bx) {
          bx = x;
          best = p.x > q.x ? p : q;
          if (x === m.x) return p.y === m.y ? p : q;
        }
      } else if (p.x >= m.x || q.x >= m.x) {
        const x = Math.max(Math.min(p.x, q.x), m.x);
        if (x < bx) {
          bx = x;
          best = p.x < q.x ? p : q;
          if (best.x < m.x) best = p.x < q.x ? q : p;
        }
      }
    }
    p = q;
  } while (p !== head);
  if (!best) return null;
  // reflex vertices inside triangle (m, i, best) may block: pick the one with the smallest angle to the ray
  const ix = bx;
  const iy = m.y;
  const tA = { x: m.x, y: m.y };
  const tB = { x: ix, y: iy };
  const tC = { x: best.x, y: best.y };
  const ccw = cross(tA, tB, tC) >= 0;
  let pick = best;
  let bestTan = Infinity;
  p = head;
  do {
    if (p !== best && p.x >= m.x && !same(p, m)) {
      const inside = ccw ? inTriangle(tA, tB, tC, p) : inTriangle(tA, tC, tB, p);
      if (inside && cross(p.prev, p, p.next) <= 0) {
        const tan = Math.abs(p.y - m.y) / (p.x - m.x || 1e-30);
        if (tan < bestTan || (tan === bestTan && p.x > pick.x)) {
          bestTan = tan;
          pick = p;
        }
      }
    }
    p = p.next;
  } while (p !== head);
  return pick;
}

function isEar(ear) {
  const a = ear.prev;
  const b = ear;
  const c = ear.next;
  if (cross(a, b, c) <= 0) return false;
  let p = c.next;
  while (p !== a) {
    if (!same(p, a) && !same(p, b) && !same(p, c) && inTriangle(a, b, c, p) && cross(p.prev, p, p.next) <= 0) return false;
    p = p.next;
  }
  return true;
}

function clip(head, tris) {
  let count = 1;
  for (let p = head.next; p !== head; p = p.next) count++;
  let ear = head;
  let stall = 0;
  while (count > 3) {
    if (isEar(ear)) {
      tris.push(ear.prev.i, ear.i, ear.next.i);
      ear.prev.next = ear.next;
      ear.next.prev = ear.prev;
      ear = ear.next;
      count--;
      stall = 0;
      continue;
    }
    ear = ear.next;
    if (++stall >= count) {
      // no clean ear (degenerate or self-touching input): cut the most convex vertex
      let best = ear;
      let bv = -Infinity;
      let p = ear;
      do {
        const v = cross(p.prev, p, p.next);
        if (v > bv) {
          bv = v;
          best = p;
        }
        p = p.next;
      } while (p !== ear);
      tris.push(best.prev.i, best.i, best.next.i);
      best.prev.next = best.next;
      best.next.prev = best.prev;
      ear = best.next;
      count--;
      stall = 0;
    }
  }
  if (count === 3) tris.push(ear.prev.i, ear.i, ear.next.i);
}

/**
 * Projects a planar-ish 3D polygon onto its dominant plane (by the Newell normal) and returns flat 2D coordinates
 * oriented so that the polygon is counter-clockwise when the normal is towards the viewer.
 */
export function projectPolygon(positions, idx) {
  let nx = 0;
  let ny = 0;
  let nz = 0;
  const n = idx.length;
  for (let i = 0; i < n; i++) {
    const a = idx[i] * 3;
    const b = idx[(i + 1) % n] * 3;
    nx += (positions[a + 1] - positions[b + 1]) * (positions[a + 2] + positions[b + 2]);
    ny += (positions[a + 2] - positions[b + 2]) * (positions[a] + positions[b]);
    nz += (positions[a] - positions[b]) * (positions[a + 1] + positions[b + 1]);
  }
  const ax = Math.abs(nx);
  const ay = Math.abs(ny);
  const az = Math.abs(nz);
  const out = new Float64Array(n * 2);
  for (let i = 0; i < n; i++) {
    const p = idx[i] * 3;
    let u;
    let v;
    if (az >= ax && az >= ay) {
      u = positions[p];
      v = positions[p + 1];
      if (nz < 0) u = -u;
    } else if (ax >= ay) {
      u = positions[p + 1];
      v = positions[p + 2];
      if (nx < 0) u = -u;
    } else {
      u = positions[p + 2];
      v = positions[p];
      if (ny < 0) u = -u;
    }
    out[i * 2] = u;
    out[i * 2 + 1] = v;
  }
  return out;
}

/**
 * Triangulates face f of a mesh. Returns local corner offsets (0 .. size-1) in triples, keeping the face winding.
 * Quads are split along the shorter diagonal ("beauty"), or 0-2 with quadMethod "fixed".
 */
export function triangulateFaceLocal(m, f, quadMethod = "beauty") {
  const s = m.faceStart[f];
  const n = m.faceStart[f + 1] - s;
  if (n === 3) return [0, 1, 2];
  const p = m.positions;
  if (n === 4) {
    const v = (k) => m.corners[s + k] * 3;
    const d02 = dist2(p, v(0), v(2));
    const d13 = dist2(p, v(1), v(3));
    // both splits must be valid for a convex quad; for a concave quad use the diagonal through the reflex corner
    const idx = [m.corners[s], m.corners[s + 1], m.corners[s + 2], m.corners[s + 3]];
    const pts = projectPolygon(p, idx);
    const cr = (i) => {
      const a = ((i + 3) % 4) * 2;
      const b = i * 2;
      const c = ((i + 1) % 4) * 2;
      return (pts[b] - pts[a]) * (pts[c + 1] - pts[a + 1]) - (pts[b + 1] - pts[a + 1]) * (pts[c] - pts[a]);
    };
    const reflex = [0, 1, 2, 3].find((i) => cr(i) < 0);
    let use13 = quadMethod === "fixed" ? false : d13 < d02;
    if (reflex !== undefined) use13 = reflex === 1 || reflex === 3;
    return use13 ? [0, 1, 3, 1, 2, 3] : [0, 1, 2, 0, 2, 3];
  }
  const idx = [];
  for (let k = 0; k < n; k++) idx.push(m.corners[s + k]);
  return Array.from(triangulatePolygon(projectPolygon(p, idx)));
}

function dist2(p, a, b) {
  const x = p[a] - p[b];
  const y = p[a + 1] - p[b + 1];
  const z = p[a + 2] - p[b + 2];
  return x * x + y * y + z * z;
}
