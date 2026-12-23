// What is wrong with a scene, for world_lint: the rules of engine/world/lint.js and what a person would see at once
// (things that float, sit in each other or lie outside the picture). Pure. Every finding says what to do.
import { label, listed, nodesOf, round, shapesOf, worldOf } from "./scene.js";
import { aspectOf, subject } from "./look.js";
import { evaluateAt } from "../../../engine/world/evaluate.js";
import { lintModel } from "../../../engine/world/lint.js";
import { subtree, worldMatrix } from "../../../engine/world/tree.js";
import { invert, transformPoint, unionBounds } from "../../../engine/world/math.js";

const FIX = {
  "non-manifold": "Fine for pictures. For 3D printing, build the part again as one closed shape.",
  "degenerate-faces": "world_mesh with a weld step removes them.",
  "negative-scale": "Mirror with world_arrange layout mirror instead of a negative scale.",
  "triangle-budget": "Fewer segments, less detail, or a decimate modifier: world_edit set {\"addModifier\":{\"type\":\"decimate\",\"ratio\":0.5}}.",
  "draw-calls": "Use copies (world_arrange scatter, grid) and fewer materials, or join parts with world_mesh.",
  "missing-material": "Give it one with world_material and to.",
  "no-camera": "Add one with world_camera.",
  animation: "Set the keys again with world_animate, or remove them with motion clear.",
  unused: "Harmless; nothing uses it.",
};
const FLOATS = /cloud|bird|balloon|sun|moon|star|plane|drone|rocket|ufo|fly|float|hang|lamp|wolke|vogel|mond|stern/i;

/** Something that grows from nothing (motion reveal) may be tiny at this moment. */
const growing = (model, n) => subtree(model, [n.id]).some((id) => Object.keys(model.nodes[id].anim || {}).some((k) => k.startsWith("xf.s")));

export async function check(ctx, a) {
  const w = worldOf(ctx);
  const model = evaluateAt(w.model, w.time);
  const out = [];
  const add = (rule, severity, message, more = {}) => out.push({ rule, severity, message, ...more });
  for (const f of lintModel(w.model, { profile: a.profile })) {
    if (f.severity === "note" && !a.notes) continue;
    add(f.rule, f.severity, f.message, { ...(f.id && { object: f.id }), ...(FIX[f.rule] && { fix: FIX[f.rule] }) });
  }
  const S = await shapesOf(model, w.scene);
  const all = listed(model, w.scene);
  const only = a.objects ? new Set(subtree(model, nodesOf(w, a.objects))) : null;
  // whole things: what is inside a group belongs to it
  const tops = all.filter((n) => n.parent == null && !["camera", "light"].includes(n.type)).map((n) => ({ n, b: S.bounds([n.id]) })).filter((x) => x.b);
  const whole = unionBounds(tops.map((x) => x.b));
  if (!whole) add("empty", "warning", "The scene has nothing to see yet.", { fix: "Add objects with world_create." });
  else {
    const size = Math.hypot(...whole[1].map((v, i) => v - whole[0][i]));
    const tol = Math.max(0.002, size * 0.004);
    for (const { n, b } of tops) {
      if (only && !only.has(n.id)) continue;
      const own = Math.hypot(...b[1].map((v, i) => v - b[0][i]));
      if (own < size / 2000 && !growing(model, n)) add("tiny", "warning", `${label(n)} is only ${round(own, 5)} m large, in a scene of ${round(size, 1)} m.`, { object: n.id, fix: "Sizes are in meters; set size with world_edit." });
      const others = tops.filter((x) => x.n !== n);
      if (n.type === "group" || Object.keys(n.anim || {}).length || n.track || FLOATS.test(n.name || "") || !others.length) continue;
      const touch = others.some((x) => [0, 1, 2].every((i) => x.b[0][i] <= b[1][i] + tol && x.b[1][i] >= b[0][i] - tol));
      const c = [(b[0][0] + b[1][0]) / 2, (b[0][2] + b[1][2]) / 2];
      const under = S.surface(others.map((x) => x.n.id));
      const hit = under.at(c[0], c[1], touch ? Infinity : b[0][1] + tol);
      if (touch) {
        if (hit && hit.y > b[1][1] + tol && others.some((x) => [0, 1, 2].every((i) => x.b[0][i] <= b[0][i] && x.b[1][i] >= b[1][i]))) add("buried", "warning", `${label(n)} is completely inside something else and cannot be seen.`, { object: n.id, fix: `world_edit {"objects":"${n.id}","set":{"on":"<what it stands on>"}}` });
        continue;
      }
      const floor = hit ? hit.y : 0;
      if (b[0][1] - floor > tol) add("floating", "warning", `${label(n)} floats ${round(b[0][1] - floor)} m above ${hit ? "what is below it" : "the ground"}.`, { object: n.id, fix: `world_edit {"objects":"${n.id}","set":{"on":"ground"}} or the object it stands on.` });
    }
    const seen = new Map();
    for (const n of all) {
      if (!["mesh", "instance"].includes(n.type)) continue;
      const m = worldMatrix(model, n.id);
      const key = `${n.mesh || n.of || JSON.stringify(n.prim)}|${m.map((v) => round(v, 3)).join()}`;
      if (seen.has(key)) add("double", "warning", `${label(n)} lies exactly on ${label(seen.get(key))}.`, { object: n.id, fix: "Delete or move one of them." });
      else seen.set(key, n);
    }
    const lights = all.filter((n) => n.type === "light" && n.visible !== false && n.light.power > 0);
    const env = model.envs[model.scenes[w.scene].env];
    if (!lights.length && (!env || env.type === "color" || env.intensity < 0.05)) add("no-light", "warning", "Nothing lights the scene.", { fix: "world_light with a look, for example day or studio." });
    const cam = model.nodes[model.scenes[w.scene].camera];
    if (cam?.type === "camera") {
      const m = worldMatrix(model, cam.id);
      const eye = m.slice(12, 15);
      const inv = invert(m);
      const main = subject({ model, scene: w.scene }, S).tops;
      const inside = main.find((n) => {
        const hit = n.type !== "group" && S.surface([n.id]).at(eye[0], eye[2]);
        const b = S.bounds([n.id]);
        return hit && eye[1] < hit.y && eye[1] > b[0][1] && b[1][1] - b[0][1] > size * 0.02;
      });
      if (inside) add("camera-inside", "warning", `The camera is inside or under ${label(inside)}.`, { object: cam.id, fix: "world_camera {\"view\":\"hero\"}" });
      const aspect = aspectOf(model, w.scene);
      const tan = Math.tan((cam.cam.fov * Math.PI) / 360);
      const shown = main.map((n) => {
        const p = subject({ model, scene: w.scene }, S, [n.id]).points.map((q) => transformPoint(inv, q));
        return { n, k: p.filter((q) => (cam.cam.kind === "ortho" ? Math.abs(q[1]) <= cam.cam.size * 0.505 && Math.abs(q[0]) <= cam.cam.size * 0.505 * aspect : q[2] < 0 && Math.abs(q[1]) <= -q[2] * tan * 1.01 && Math.abs(q[0]) <= -q[2] * tan * aspect * 1.01)).length / p.length };
      });
      const cut = shown.filter((s) => s.k > 0 && s.k < 0.98);
      if (shown.every((s) => s.k === 0) && !inside) add("camera-empty", "warning", "The camera shows nothing: every object lies outside its picture.", { object: cam.id, fix: "world_camera {\"view\":\"hero\"}, or fit with what it should show." });
      else if (cut.length) add("camera-cut", "note", `The picture cuts off ${cut.slice(0, 4).map((s) => label(s.n)).join(", ")}. Fine if it is meant.`, { object: cam.id, fix: "world_camera {\"view\":\"hero\"} shows everything; fit takes a list." });
    }
  }
  const list = only ? out.filter((f) => !f.object || only.has(f.object)) : out;
  const n = (s) => list.filter((f) => f.severity === s).length;
  return { summary: list.length ? `${n("error")} errors, ${n("warning")} warnings, ${n("note")} notes.` : "Nothing to complain about.", passed: !n("error") && !n("warning"), findings: list.slice(0, 40), ...(list.length > 40 && { more: list.length - 40 }) };
}
