// The World Studio's ground grid and workplanes on the shared grid engine (engine/grid/grid.js, docs/grids.md;
// contract in docs/concepts/world-studio.md §6.2 ▸ Grids, snapping and workplanes). Pure: no DOM; tested in Node.
//
// A workplane is { origin, normal, xAxis } (meters, unit vectors); plane coordinates (u, v) run along xAxis and
// yAxis = xAxis × normal, so the default ground plane maps (u, v) to (u, 0, v). The grid spec is the engine's, in
// meters (WORLD_GRID: a square 1 m grid with 4 subdivisions); the studio keeps it as view state for now.
//
// Public API
//   GROUND, WORLD_GRID, GRID_TYPE_IDS
//   planeAxes(plane) → { u, v, n }        toPlane(plane, p) → [u, v, h]     fromPlane(plane, u, v, h = 0) → point
//   planeFromView(lens, through) → plane (facing the camera)                 alignedPlane("xy" | "yz" | "xz", origin)
//   snapPoint(spec, plane, p, tol) → { point, kind, feature } the point snapped on the plane (its height kept): a grid
//       vertex or line within `tol` meters, else the increment size / subdivisions
//   gridLines(spec, plane, center, extent, ppm) → { major, minor, majorAlpha, minorAlpha } as 3D segment lists
//       ([[a, b], …]) covering a square of `extent` meters around `center`, with the engine's density fade
import { normalizeGrid, compileGrid, snapToGrid, gridGeometry, GRID_TYPES } from "../engine/grid/grid.js";
import { add, sub, scale, dot, cross, norm } from "./math.js";

export const GROUND = Object.freeze({ origin: [0, 0, 0], normal: [0, 1, 0], xAxis: [1, 0, 0] });
export const WORLD_GRID = Object.freeze({ type: "square", size: 1, sizeY: 1, subdivisions: 4, angleA: 30, angleB: 30, rotation: 0, originX: 0, originY: 0, spokes: 12 });
export const GRID_TYPE_IDS = GRID_TYPES;

export function planeAxes(plane = GROUND) {
  const n = norm(plane.normal);
  const u = norm(sub(plane.xAxis, scale(n, dot(plane.xAxis, n))));
  return { u, v: cross(u, n), n };
}

export function toPlane(plane, p) {
  const { u, v, n } = planeAxes(plane);
  const d = sub(p, plane.origin);
  return [dot(d, u), dot(d, v), dot(d, n)];
}

export function fromPlane(plane, a, b, hgt = 0) {
  const { u, v, n } = planeAxes(plane);
  return add(add(add(plane.origin, scale(u, a)), scale(v, b)), scale(n, hgt));
}

/** A plane facing the camera through `through` (Workplane from view). */
export function planeFromView(l, through = [0, 0, 0]) {
  return { origin: through.slice(), normal: l.back.slice(), xAxis: l.right.slice() };
}

/** The plane of two world axes through `origin`. */
export function alignedPlane(axes = "xz", origin = [0, 0, 0]) {
  if (axes === "xy") return { origin: origin.slice(), normal: [0, 0, 1], xAxis: [1, 0, 0] };
  if (axes === "yz") return { origin: origin.slice(), normal: [1, 0, 0], xAxis: [0, 0, -1] };
  return { origin: origin.slice(), normal: [0, 1, 0], xAxis: [1, 0, 0] };
}

/** Snaps a point on the plane (its distance from the plane is kept). */
export function snapPoint(spec, plane, p, tol) {
  const g = compileGrid(normalizeGrid({ ...WORLD_GRID, ...spec }));
  const [a, b, hgt] = toPlane(plane, p);
  const hit = snapToGrid(g, a, b, tol);
  if (hit) return { point: fromPlane(plane, hit.x, hit.y, hgt), kind: hit.kind, feature: hit.feature };
  const s = normalizeGrid({ ...WORLD_GRID, ...spec });
  const step = s.size / Math.max(1, s.subdivisions || 1);
  const r = (x) => Math.round(x / step) * step;
  return { point: fromPlane(plane, r(a), r(b), hgt), kind: "increment", feature: null };
}

/** Grid lines of the plane around `center` (extent meters wide) at `ppm` screen pixels per meter. */
export function gridLines(spec, plane, center, extent, ppm, out) {
  const g = compileGrid(normalizeGrid({ ...WORLD_GRID, ...spec }));
  const [cu, cv] = toPlane(plane, center);
  const geo = gridGeometry(g, { x: cu - extent / 2, y: cv - extent / 2, w: extent, h: extent }, ppm, out?.geo);
  const lift = (list) => {
    const segs = [];
    for (let i = 0; i + 3 < list.length; i += 4) segs.push([fromPlane(plane, list[i], list[i + 1]), fromPlane(plane, list[i + 2], list[i + 3])]);
    return segs;
  };
  const rings = (list) => {
    const segs = [];
    for (let i = 0; i + 2 < list.length; i += 3) {
      const [cx, cy, r] = [list[i], list[i + 1], list[i + 2]];
      const n = 64;
      for (let k = 0; k < n; k++) {
        const a0 = (k / n) * Math.PI * 2;
        const a1 = ((k + 1) / n) * Math.PI * 2;
        segs.push([fromPlane(plane, cx + Math.cos(a0) * r, cy + Math.sin(a0) * r), fromPlane(plane, cx + Math.cos(a1) * r, cy + Math.sin(a1) * r)]);
      }
    }
    return segs;
  };
  return { geo, major: [...lift(geo.major), ...rings(geo.majorCircles)], minor: [...lift(geo.minor), ...rings(geo.minorCircles)], majorAlpha: geo.majorAlpha, minorAlpha: geo.minorAlpha };
}
