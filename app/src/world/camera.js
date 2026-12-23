// The editor camera of the World Studio viewport (docs/concepts/world-studio.md §6.2 View, §18 keyboard camera). Pure:
// no DOM, no three.js; tested in Node. The camera is view state (never saved in the model): an orbit around `target`
// at `dist` meters with `yaw` and `pitch` in degrees, a vertical field of view, perspective or orthographic.
//
// A *lens* is what projection needs: { eye, target, right, up, back, fov, ortho, size, near, far } (`back` points from
// the target to the eye; cameras look down −back like the model's −Z). Lenses come from the orbit camera (`lensOf`) or
// from a scene camera's world matrix (`lensFromMatrix`, the camera view of Numpad 0).
//
// Public API
//   defaultCamera() → cam                 lensOf(cam) → lens            lensFromMatrix(m, camField) → lens
//   orbit(cam, dYaw, dPitch) / pan(cam, dx, dy, height) / zoom(cam, steps) / flyMove(cam, [f, r, u]) / flyLook(cam, dYaw, dPitch)
//   viewPreset(cam, name, { ortho }) → cam   names: front, back, right, left, top, bottom
//   camFromLens(lens, bounds) → cam       the editor camera that looks from a lens (without its roll)
//   readyToShow(model) → boolean          a finished scene: opens in camera view with rendered shading
//   opposite(cam) → cam                   frame(cam, bounds, aspect) → cam
//   project(lens, point, w, h) → { x, y, depth, visible }      ray(lens, sx, sy, w, h) → { origin, dir }
//   worldPerPixel(lens, point, h) → meters per screen pixel at the depth of `point`
//   cameraXf(lens, order?) → { p, r, s, ro }   a scene camera transform that looks like the lens (Align Camera to View)
import { add, sub, scale, dot, cross, norm, len, linear, quatFromMatrix, quatToEuler } from "./math.js";

const RAD = Math.PI / 180;
const MIN_DIST = 0.01;
const MAX_DIST = 100000;

export const defaultCamera = () => ({ target: [0, 0.4, 0], yaw: 35, pitch: 22, dist: 6.5, fov: 40, ortho: false, auto: false });

/** Whether the first scene has something to see, a camera and light: then it opens in camera view, rendered. */
export function readyToShow(model) {
  const [sid, sc] = Object.entries(model.scenes || {})[0] || [];
  const all = Object.values(model.nodes || {}).filter((n) => n.scene === sid && n.visible !== false);
  return all.some((n) => n.id === sc.camera && n.type === "camera") && all.some((n) => n.type === "light") && all.some((n) => n.type === "mesh");
}

const clampPitch = (p) => Math.max(-90, Math.min(90, p));
const wrap = (y) => ((((y + 180) % 360) + 360) % 360) - 180;

/** The lens of an orbit camera. */
export function lensOf(cam) {
  const y = cam.yaw * RAD;
  const p = clampPitch(cam.pitch) * RAD;
  const back = [Math.cos(p) * Math.sin(y), Math.sin(p), Math.cos(p) * Math.cos(y)];
  const right = [Math.cos(y), 0, -Math.sin(y)];
  const up = cross(back, right);
  const eye = add(cam.target, scale(back, cam.dist));
  const size = cam.dist * Math.tan((cam.fov * RAD) / 2);
  return { eye, target: cam.target.slice(), right, up, back, fov: cam.fov, ortho: !!cam.ortho, size, near: cam.ortho ? -1000 : Math.max(0.01, cam.dist / 2000), far: Math.max(1000, cam.dist * 50) };
}

/** An orbit camera at the place of a lens; it orbits the point in front of it nearest to the middle of `bounds`. */
export function camFromLens(l, bounds = null) {
  const mid = bounds ? scale(add(bounds[0], bounds[1]), 0.5) : l.target;
  const dist = Math.max(0.5, dot(sub(l.eye, mid), l.back));
  const deg = 180 / Math.PI;
  return { ...defaultCamera(), target: sub(l.eye, scale(l.back, dist)), yaw: Math.atan2(l.back[0], l.back[2]) * deg, pitch: Math.asin(Math.max(-1, Math.min(1, l.back[1]))) * deg, dist };
}

/** The lens of a scene camera node (`m` its world matrix, `c` its `cam` field). */
export function lensFromMatrix(m, c = {}) {
  const [x, y, z] = linear(m).map(norm);
  const eye = [m[12], m[13], m[14]];
  const fov = Number.isFinite(c.fov) ? c.fov : 40;
  const focus = Number.isFinite(c.dof?.focus) ? c.dof.focus : 5;
  return { eye, target: sub(eye, scale(z, focus)), right: x, up: y, back: z, fov, ortho: c.kind === "ortho", size: (Number.isFinite(c.size) ? c.size : 2) / 2, near: Number.isFinite(c.near) ? c.near : 0.1, far: Number.isFinite(c.far) ? c.far : 1000 };
}

export function orbit(cam, dYaw, dPitch) {
  return { ...cam, yaw: wrap(cam.yaw + dYaw), pitch: clampPitch(cam.pitch + dPitch), ortho: cam.auto ? false : cam.ortho, auto: false };
}

/** Moves the target with the screen (dx, dy in pixels of a viewport `height` pixels tall). */
export function pan(cam, dx, dy, height) {
  const l = lensOf(cam);
  const wpp = (2 * l.size) / Math.max(1, height);
  return { ...cam, target: add(cam.target, add(scale(l.right, -dx * wpp), scale(l.up, dy * wpp))) };
}

/** Zooms in (steps < 0) or out (steps > 0) by 1.12 per step. */
export function zoom(cam, steps) {
  return { ...cam, dist: Math.max(MIN_DIST, Math.min(MAX_DIST, cam.dist * Math.pow(1.12, steps))) };
}

/** Fly mode: moves eye and target along forward, right and up (meters). */
export function flyMove(cam, [f = 0, r = 0, u = 0]) {
  const l = lensOf(cam);
  const d = add(add(scale(l.back, -f), scale(l.right, r)), scale([0, 1, 0], u));
  return { ...cam, target: add(cam.target, d) };
}

/** Fly mode: turns the view around the eye. */
export function flyLook(cam, dYaw, dPitch) {
  const eye = lensOf(cam).eye;
  const next = { ...cam, yaw: wrap(cam.yaw + dYaw), pitch: Math.max(-89, Math.min(89, cam.pitch + dPitch)), ortho: false, auto: false };
  const l = lensOf({ ...next, target: [0, 0, 0] });
  return { ...next, target: sub(eye, scale(l.back, cam.dist)) };
}

const PRESETS = { front: [0, 0], back: [180, 0], right: [90, 0], left: [-90, 0], top: [0, 90], bottom: [0, -90] };
export const VIEW_PRESETS = Object.freeze(Object.keys(PRESETS));

/** A numpad view (front, back, right, left, top, bottom); `ortho` switches to orthographic until the next orbit. */
export function viewPreset(cam, name, { ortho = true } = {}) {
  const v = PRESETS[name];
  if (!v) return cam;
  // `auto`: the orthographic projection came with the view, so the next orbit goes back to perspective
  return { ...cam, yaw: v[0], pitch: v[1], ortho: ortho || cam.ortho, auto: ortho ? cam.auto || !cam.ortho : cam.auto };
}

/** Numpad 9: the view from the other side. */
export const opposite = (cam) => ({ ...cam, yaw: wrap(cam.yaw + 180), pitch: -cam.pitch });

/** Frames `bounds` ([[min], [max]]) in a viewport of `aspect` (width / height). */
export function frame(cam, bounds, aspect = 1) {
  if (!bounds) return cam;
  const center = scale(add(bounds[0], bounds[1]), 0.5);
  const r = Math.max(0.05, len(sub(bounds[1], bounds[0])) / 2);
  const vf = cam.fov * RAD;
  const hf = 2 * Math.atan(Math.tan(vf / 2) * aspect);
  const f = Math.min(vf, hf);
  return { ...cam, target: center, dist: Math.max(MIN_DIST, Math.min(MAX_DIST, (r / Math.sin(f / 2)) * 1.05)) };
}

/** Screen position of a world point (pixels, y down) and its depth in front of the eye. */
export function project(l, p, w, h) {
  const v = sub(p, l.eye);
  const cx = dot(v, l.right);
  const cy = dot(v, l.up);
  const cz = -dot(v, l.back);
  const aspect = w / Math.max(1, h);
  let nx, ny;
  if (l.ortho) {
    nx = cx / (l.size * aspect);
    ny = cy / l.size;
  } else {
    if (cz <= 1e-6) return { x: NaN, y: NaN, depth: cz, visible: false };
    const t = Math.tan((l.fov * RAD) / 2);
    nx = cx / (cz * t * aspect);
    ny = cy / (cz * t);
  }
  return { x: ((nx + 1) / 2) * w, y: ((1 - ny) / 2) * h, depth: cz, visible: l.ortho || cz > l.near };
}

/** The ray through a screen point (pixels). */
export function ray(l, sx, sy, w, h) {
  const aspect = w / Math.max(1, h);
  const nx = (sx / Math.max(1, w)) * 2 - 1;
  const ny = 1 - (sy / Math.max(1, h)) * 2;
  const fwd = scale(l.back, -1);
  if (l.ortho) {
    const origin = add(add(l.eye, scale(l.right, nx * l.size * aspect)), scale(l.up, ny * l.size));
    return { origin: add(origin, scale(l.back, 1000)), dir: fwd };
  }
  const t = Math.tan((l.fov * RAD) / 2);
  return { origin: l.eye.slice(), dir: norm(add(fwd, add(scale(l.right, nx * t * aspect), scale(l.up, ny * t)))) };
}

/** Meters per pixel at the depth of `p`. */
export function worldPerPixel(l, p, h) {
  if (l.ortho) return (2 * l.size) / Math.max(1, h);
  const depth = Math.max(1e-3, -dot(sub(p, l.eye), l.back));
  return (2 * depth * Math.tan((l.fov * RAD) / 2)) / Math.max(1, h);
}

/** A scene camera transform that sees what the lens sees (Align Camera to View). */
export function cameraXf(l, order = "XYZ") {
  const m = [...l.right, 0, ...l.up, 0, ...l.back, 0, 0, 0, 0, 1];
  return { p: l.eye.slice(), r: quatToEuler(quatFromMatrix(m), order), s: [1, 1, 1], ro: order };
}
