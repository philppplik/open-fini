// Path functions shared by the Vector and Proto Studios (pure; tests/vector/pathops.test.js). Each takes a VPath
// (path.js) and returns a new one; the input is never changed.
//
//   offsetPath(path, distance, { join?, rule? })   grows (> 0) or shrinks (< 0) closed outlines; open paths become the
//                                                  outline around them (shrinking leaves them out)
//   simplifyPath(path, tolerance?)                 fewer nodes within `tolerance`; corners stay
//   smoothPath(path)                               every node becomes smooth (ends of open paths stay)
//   reversePath(path)                              runs every subpath the other way
//   pixelAlign(path, fx?, fy?)                     nodes on whole pixels; (fx, fy) is the fraction of the path's origin
import { clonePath, flattenPath, autoSmoothNode, reverseSubpath, moveNode } from "./path.js";
import { booleanPaths, expandStroke } from "./boolean.js";
import { fitSubpath } from "./fit.js";

export function offsetPath(path, distance, { join = "miter", rule = "nonzero" } = {}) {
  const d = Math.abs(distance || 0);
  if (!(d > 0)) return clonePath(path);
  const closed = { subpaths: path.subpaths.filter((s) => s.closed) };
  const open = { subpaths: path.subpaths.filter((s) => !s.closed) };
  const curved = path.subpaths.some((s) => s.nodes.some((n) => n.ix != null || n.ox != null));
  const out = [];
  if (closed.subpaths.length) {
    const band = expandStroke(closed, { width: d * 2, join, miterLimit: 4 });
    const res = band.subpaths.length ? booleanPaths(distance > 0 ? "union" : "subtract", [{ path: closed, rule }, { path: band }], { fit: curved || join === "round" })[0] : null;
    if (res) out.push(...res.subpaths);
  }
  if (open.subpaths.length && distance > 0) {
    const band = expandStroke(open, { width: d * 2, join, cap: "butt" });
    const res = band.subpaths.length ? booleanPaths("union", [{ path: band }], { fit: curved || join === "round" })[0] : null;
    if (res) out.push(...res.subpaths);
  }
  return { subpaths: out };
}

export function simplifyPath(path, tolerance = 1) {
  const subpaths = path.subpaths.map((s) => {
    if (s.nodes.length < 3) return clonePath({ subpaths: [s] }).subpaths[0];
    const f = flattenPath({ subpaths: [s] }, Math.min(0.1, tolerance / 4))[0];
    const pts = [];
    for (let i = 0; f && i < f.pts.length; i += 2) pts.push([f.pts[i], f.pts[i + 1]]);
    const fit = pts.length > 1 ? fitSubpath(pts, { closed: s.closed, tolerance }) : null;
    // never more nodes than before
    return fit && fit.nodes.length < s.nodes.length && fit.nodes.length >= 2 ? fit : clonePath({ subpaths: [s] }).subpaths[0];
  });
  return { subpaths };
}

export function smoothPath(path) {
  const out = clonePath(path);
  for (const s of out.subpaths) {
    const last = s.nodes.length - 1;
    if (last < 2 && !s.closed) continue;
    s.nodes.forEach((n, i) => {
      if (s.closed || (i > 0 && i < last)) autoSmoothNode(s, i);
    });
  }
  return out;
}

/** The path run the other way. */
export function reversePath(path) {
  const out = clonePath(path);
  out.subpaths.forEach(reverseSubpath);
  return out;
}

export function pixelAlign(path, fx = 0, fy = 0) {
  const out = clonePath(path);
  for (const s of out.subpaths) for (const n of s.nodes) moveNode(n, Math.round(n.x + fx) - fx - n.x, Math.round(n.y + fy) - fy - n.y);
  return out;
}
