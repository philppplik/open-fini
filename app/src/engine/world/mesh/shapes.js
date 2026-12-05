// SVG paths made solid (concept 3.2 `shape3d` and `text3d`, 5.1): path data -> flattened outlines grouped into
// shapes with holes -> extrude (with a rounded bevel), lathe (revolve) or sweep along a path. Curves are parsed and
// flattened by the Vector engine (engine/vector/path.js) so Vector, Proto and World agree on the geometry.

import { MeshError } from "./mesh.js";
import { Writer, extrudeOutlines, normalizeOutline, orientOutward, revolve, sweep } from "./build.js";
import { ringArea } from "./triangulate.js";
import { dataToPath, flattenPath, parseSvgPathData } from "../../vector/path.js";

/**
 * Flattens SVG path data into closed rings (flat x, y). Options: tolerance (flattening, in path units), scale
 * (path units to meters), flipY (SVG y points down; true turns it up), center (move the bounds center to 0, 0).
 */
export function svgToRings(d, { tolerance = 0.25, scale = 1, flipY = true, center = false, closeOpen = true } = {}) {
  const vp = dataToPath(parseSvgPathData(String(d || "")));
  const polys = flattenPath(vp, tolerance);
  const rings = [];
  for (const p of polys) {
    if (!p.closed && !closeOpen) continue;
    const pts = [];
    for (let i = 0; i < p.pts.length; i += 2) pts.push(p.pts[i] * scale, (flipY ? -p.pts[i + 1] : p.pts[i + 1]) * scale);
    if (pts.length >= 6 && Math.abs(ringArea(pts)) > 1e-12) rings.push(pts);
  }
  if (center && rings.length) {
    let minx = Infinity;
    let miny = Infinity;
    let maxx = -Infinity;
    let maxy = -Infinity;
    for (const r of rings) {
      for (let i = 0; i < r.length; i += 2) {
        minx = Math.min(minx, r[i]);
        maxx = Math.max(maxx, r[i]);
        miny = Math.min(miny, r[i + 1]);
        maxy = Math.max(maxy, r[i + 1]);
      }
    }
    const cx = (minx + maxx) / 2;
    const cy = (miny + maxy) / 2;
    for (const r of rings) {
      for (let i = 0; i < r.length; i += 2) {
        r[i] -= cx;
        r[i + 1] -= cy;
      }
    }
  }
  return rings;
}

/** Flattens SVG path data into polylines (open or closed) with the same options as svgToRings. */
export function svgToPolylines(d, { tolerance = 0.25, scale = 1, flipY = true } = {}) {
  const polys = flattenPath(dataToPath(parseSvgPathData(String(d || ""))), tolerance);
  return polys.map((p) => {
    const pts = [];
    for (let i = 0; i < p.pts.length; i += 2) pts.push(p.pts[i] * scale, (flipY ? -p.pts[i + 1] : p.pts[i + 1]) * scale);
    return { closed: p.closed, pts };
  });
}

function pointInRing(x, y, r) {
  let inside = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    const xi = r[i];
    const yi = r[i + 1];
    const xj = r[j];
    const yj = r[j + 1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * Groups rings into outlines { outer, holes } by nesting depth (even depth = filled outline, odd = hole of its
 * nearest container), which matches both fill rules for well-formed glyphs and icons.
 */
export function ringsToOutlines(rings) {
  const items = rings.map((r) => ({ r, area: Math.abs(ringArea(r)), parent: -1, depth: 0 }));
  const order = items.map((_, i) => i).sort((a, b) => items[b].area - items[a].area || a - b);
  for (let k = 0; k < order.length; k++) {
    const it = items[order[k]];
    // a test point: midpoint of the first edge nudged inside is overkill; vertices of disjoint rings work
    const x = it.r[0];
    const y = it.r[1];
    for (let j = k - 1; j >= 0; j--) {
      const cand = items[order[j]];
      if (cand.area > it.area && pointInRing(x, y, cand.r)) {
        it.parent = order[j];
        it.depth = cand.depth + 1;
        break;
      }
    }
  }
  const outlines = new Map();
  items.forEach((it, i) => {
    if (it.depth % 2 === 0) outlines.set(i, { outer: it.r, holes: [] });
  });
  items.forEach((it) => {
    if (it.depth % 2 === 1 && outlines.has(it.parent)) outlines.get(it.parent).holes.push(it.r);
  });
  return [...outlines.values()].map(normalizeOutline);
}

/** SVG path data -> outlines with holes. */
export function svgToOutlines(d, opts) {
  return ringsToOutlines(svgToRings(d, opts));
}

/** Extrudes outlines ({ outer, holes } with flat x, y rings) along Z: depth, bevel, bevelSegments, caps. */
export function extrudeShape(outlines, { depth = 0.1, bevel = 0, bevelSegments = 2, capFront = true, capBack = true, smooth = false } = {}) {
  if (!outlines.length) throw new MeshError("extrude: the path has no closed outline");
  return extrudeOutlines(new Writer(), outlines, { depth, bevel, bevelSegments, capFront, capBack, smooth }).toMesh();
}

/**
 * Revolves a profile polyline (flat x, y: x is the distance from the axis, y the height) around Y (or X with
 * axis "x"). Options: segments, angle (degrees), caps for ends off the axis.
 */
export function lathe(profile, { segments = 32, angle = 360, axis = "y", caps = true } = {}) {
  const prof = [];
  for (let i = 0; i < profile.length; i += 2) {
    const r = axis === "x" ? profile[i + 1] : profile[i];
    const y = axis === "x" ? profile[i] : profile[i + 1];
    prof.push([Math.abs(r) < 1e-9 ? 0 : Math.abs(r), y]);
  }
  if (prof.length < 2) throw new MeshError("lathe: the profile needs at least two points");
  if (prof[0][1] > prof[prof.length - 1][1]) prof.reverse();
  // remove repeated points
  const clean = prof.filter((p, i) => i === 0 || Math.hypot(p[0] - prof[i - 1][0], p[1] - prof[i - 1][1]) > 1e-9);
  // interior points on the axis would pinch the surface: lift them slightly
  for (let i = 1; i < clean.length - 1; i++) if (clean[i][0] === 0) clean[i][0] = 1e-6;
  const cap = caps ? "ngon" : "none";
  let m = revolve(new Writer(), clean, { segments, angle, capStart: cap, capEnd: cap }).toMesh();
  if (axis === "x") {
    // (x, y, z) -> (y, -x, z): the revolve axis Y becomes X (a proper rotation)
    const p = m.positions;
    for (let i = 0; i < p.length; i += 3) {
      const x = p[i];
      p[i] = p[i + 1];
      p[i + 1] = -x;
    }
  }
  if (Math.abs(angle) >= 360 && (caps || (clean[0][0] === 0 && clean[clean.length - 1][0] === 0))) m = orientOutward(m);
  return m;
}

/**
 * Sweeps a cross-section (outline rings, or a circle of `radius` with `sides`) along a path (flat x, y, z, or SVG
 * path data in the XY plane). Options: closed (path), twist (degrees), scaleEnd, caps.
 */
export function sweepShape(path, { section = null, radius = 0.05, sides = 12, closed = false, twist = 0, scaleEnd = 1, caps = true, tolerance = 0.25, scale = 1 } = {}) {
  let pts = path;
  let isClosed = closed;
  if (typeof path === "string") {
    const pl = svgToPolylines(path, { tolerance, scale })[0];
    if (!pl) throw new MeshError("sweep: the path is empty");
    pts = [];
    for (let i = 0; i < pl.pts.length; i += 2) pts.push(pl.pts[i], pl.pts[i + 1], 0);
    isClosed = closed || pl.closed;
  }
  const clean = [];
  for (let i = 0; i < pts.length; i += 3) {
    const n = clean.length;
    if (n && Math.hypot(pts[i] - clean[n - 3], pts[i + 1] - clean[n - 2], pts[i + 2] - clean[n - 1]) < 1e-9) continue;
    clean.push(pts[i], pts[i + 1], pts[i + 2]);
  }
  if (isClosed && clean.length > 6 && Math.hypot(clean[0] - clean[clean.length - 3], clean[1] - clean[clean.length - 2], clean[2] - clean[clean.length - 1]) < 1e-9) clean.length -= 3;
  if (clean.length < 6) throw new MeshError("sweep: the path needs at least two points");
  let rings;
  if (section) rings = Array.isArray(section[0]) ? section : [section.outer, ...(section.holes || [])];
  else {
    const ring = [];
    for (let k = 0; k < sides; k++) {
      const a = (2 * Math.PI * k) / sides;
      ring.push(radius * Math.cos(a), radius * Math.sin(a));
    }
    rings = [ring];
  }
  const m = sweep(new Writer(), rings, clean, { closedPath: isClosed, caps, twist, scaleEnd }).toMesh();
  return isClosed || caps ? orientOutward(m) : m;
}

/**
 * The mesh of a `shape3d` node: path { svg, closed } and op { kind: "extrude" | "lathe" | "sweep", depth, bevel,
 * segs, axis }. Path units are taken as meters times `scale` (default 0.01: 100 px = 1 m) and centered.
 */
export function shapeMesh(path, op = {}, { scale = 0.01, tolerance = 0.5 } = {}) {
  const svg = path?.svg || "";
  const kind = op.kind || "extrude";
  if (kind === "extrude") {
    const outlines = svgToOutlines(svg, { scale, tolerance, center: true });
    const segs = Math.max(1, Math.min(32, op.segs | 0 || 2));
    return extrudeShape(outlines, { depth: Math.max(0, op.depth ?? 0.1), bevel: Math.max(0, op.bevel || 0), bevelSegments: segs });
  }
  if (kind === "lathe") {
    const pl = svgToPolylines(svg, { scale, tolerance })[0];
    if (!pl) throw new MeshError("lathe: the path is empty");
    return lathe(pl.pts, { segments: Math.max(3, Math.min(512, op.segs | 0 || 32)), axis: op.axis === "x" ? "x" : "y" });
  }
  if (kind === "sweep") {
    return sweepShape(svg, { radius: Math.max(1e-4, (op.depth ?? 0.05) / 2), sides: Math.max(3, Math.min(128, op.segs | 0 || 12)), closed: !!path?.closed, scale, tolerance });
  }
  throw new MeshError(`Unknown shape operation "${kind}"`);
}
