// Light, sky and camera: the logic of world_light and world_camera. Pure. Looks are recipes that scale with the
// subject, so a ring and a harbor are lit alike.
import { bad, fail, label, listed, nodeOf, nodesOf, Plan, pointOf, round, shapesOf, worldOf } from "./scene.js";
import { aim, color, report } from "./build.js";
import { ENV_BG, entryDefaults, lightDefaults, nodeDefaults, renderDefaults, TONE_MAPPINGS } from "../../../engine/world/schema.js";
import { subtree, worldMatrix } from "../../../engine/world/tree.js";
import { boxCorners, dot, norm, scale, sub, add, unionBounds } from "../../../engine/world/math.js";

/** Lights made by a look; the next look replaces them. */
export const RIG = "light-rig";
const RAD = Math.PI / 180;
/** Direction to the sun as the sky draws it (world/render/env.js ▸ skyImage): azimuth 0 is −Z (north), 90 is +X. */
const sunDir = ([elev, azim]) => [Math.cos(elev * RAD) * Math.sin(azim * RAD), Math.sin(elev * RAD), -Math.cos(elev * RAD) * Math.cos(azim * RAD)];

const steps = (list, o = {}) => ({ type: "gradient", stops: list.map(([at, c]) => ({ at, color: c })), intensity: 1, bg: "env", ...o });
// dir: where the light comes from, seen from the front (x right, y up, z towards the viewer); power for a subject of 1 m
const soft = (dir, c, power, size = 2) => ({ kind: "area", dir, color: c, power, size });
const spot = (dir, c, power, cone = 32) => ({ kind: "spot", dir, color: c, power, cone });
const sun = (c, power) => ({ kind: "dir", color: c, power });

const LOOK = {
  studio: { says: "neutral studio with key, fill and rim light", env: steps([[0, "#1b1b1f"], [0.5, "#5a5a62"], [1, "#b9bcc6"]], { intensity: 0.6, bg: "color", color: "#d9dade" }), lights: [spot([3, 4, 3], "#fff4e6", 1500), soft([-4, 2, 3], "#e6eeff", 90), spot([-1.5, 3.5, -4], "#ffffff", 1000)] },
  product: { says: "bright, soft and almost shadowless, on a light background", env: steps([[0, "#c9ccd2"], [0.5, "#eceef2"], [1, "#ffffff"]], { intensity: 0.6, bg: "color", color: "#f1f2f4" }), lights: [soft([2.5, 4, 3], "#ffffff", 480, 3), soft([-4, 2.5, 2], "#ffffff", 90, 3), soft([0, 3, -4], "#ffffff", 120, 3)] },
  dramatic: { says: "one hard key light, a cold rim, dark background", env: { type: "color", color: "#0b0c10", intensity: 0.5, bg: "env" }, lights: [spot([3.4, 3.6, 1.6], "#ffe2c0", 2600, 26), spot([-3, 2.4, -3.6], "#7fa8ff", 2000, 30)] },
  day: { says: "clear day with a high sun", env: steps([[0, "#7fa3b5"], [0.49, "#c4dbe6"], [0.5, "#d3e8f3"], [0.58, "#a5d0ee"], [0.75, "#5a9ddb"], [1, "#2f6dbd"]], { intensity: 0.8 }), lights: [sun("#fff4e2", 5)], sun: [48, 145] },
  overcast: { says: "soft light from a gray sky", env: steps([[0, "#6b6f70"], [0.49, "#b4bcc2"], [0.5, "#c2cad0"], [1, "#e2e7ea"]], { intensity: 1 }), lights: [sun("#eef3f8", 1.1)], sun: [70, 120], softSun: 6 },
  "golden-hour": { says: "low warm sun with long shadows", env: steps([[0, "#6f5a52"], [0.49, "#dba57c"], [0.5, "#ffca90"], [0.57, "#f5b48c"], [0.7, "#bfa6b6"], [1, "#5b7db4"]], { intensity: 0.9 }), lights: [sun("#ffb066", 4.2)], sun: [16, 118] },
  sunset: { says: "red sun at the horizon", env: steps([[0, "#33242f"], [0.49, "#c8704f"], [0.5, "#ff9a5a"], [0.58, "#e8788a"], [0.75, "#7a63a8"], [1, "#2f4080"]], { intensity: 1 }), lights: [sun("#ff8248", 3.6)], sun: [9, 118] },
  night: { says: "dark blue night; add lamps for warmth", env: steps([[0, "#070b16"], [0.49, "#1a2a4c"], [0.5, "#22365f"], [1, "#0a1430"]], { intensity: 1 }), lights: [sun("#8fb0ff", 0.7)], sun: [40, 210] },
  moonlight: { says: "clear night with strong moonlight", env: steps([[0, "#060a14"], [0.5, "#22345c"], [1, "#0a1230"]], { intensity: 0.9 }), lights: [sun("#a9c4ff", 1.1)], sun: [38, 140] },
  neon: { says: "pink and cyan light in the dark", env: { type: "color", color: "#0a0714", intensity: 0.6, bg: "env" }, lights: [soft([-3.4, 2, 2.4], "#ff2fa0", 260), soft([3.4, 2, 2], "#1fd8ff", 260), soft([0, 3.4, -3.4], "#7a3cff", 200)] },
  clay: { says: "even light to judge shapes", env: steps([[0, "#8a8a8c"], [0.5, "#c8c8ca"], [1, "#ffffff"]], { intensity: 0.8, bg: "color", color: "#b9babd" }), lights: [sun("#ffffff", 1.6)], sun: [50, 140] },
};
export const lookNote = (k) => LOOK[k].says;

/**
 * What light and camera are about: { bounds, points, tops }. A ground plane or an ocean much larger than the rest does
 * not count, nor what lies under it (the foot of an island).
 */
export function subject(w, S, ids = null) {
  const all = listed(w.model, w.scene).filter((n) => n.parent == null && !["camera", "light"].includes(n.type)).map((n) => ({ n, b: S.bounds([n.id], w.model) })).filter((x) => x.b);
  if (!all.length) return null;
  const size = (b) => Math.hypot(...sub(b[1], b[0]));
  const flat = ({ b }) => b[1][1] - b[0][1] < 0.02 * Math.max(b[1][0] - b[0][0], b[1][2] - b[0][2]);
  const rest = all.filter((x) => !flat(x));
  const wide = rest.length && rest.length < all.length && size(unionBounds(all.map((x) => x.b))) > 1.6 * size(unionBounds(rest.map((x) => x.b)));
  const tops = wide ? rest : all;
  const cover = wide ? all.filter(flat).map((x) => x.b) : [];
  const under = (p) => cover.some((b) => p[1] < b[0][1] - 1e-6 && p[0] > b[0][0] && p[0] < b[1][0] && p[2] > b[0][2] && p[2] < b[1][2]);
  let points = S.points(ids || tops.map((x) => x.n.id), w.model).filter((p) => !under(p));
  if (!points.length) points = boxCorners(ids ? S.bounds(ids, w.model) || unionBounds(tops.map((x) => x.b)) : unionBounds(tops.map((x) => x.b)));
  return { points, bounds: unionBounds(points.map((p) => [p, p])), tops: tops.map((x) => x.n) };
}

function envOf(plan) {
  const sc = plan.model.scenes[plan.scene];
  if (plan.model.envs[sc.env]) return sc.env;
  const id = plan.do({ op: "env.create", fields: entryDefaults("env") })[0];
  plan.do({ op: "scene.update", id: plan.scene, set: { env: id } });
  return id;
}
function renderOf(plan) {
  const sc = plan.model.scenes[plan.scene];
  if (plan.model.renders[sc.render]) return sc.render;
  const id = plan.do({ op: "render.create", fields: renderDefaults("balanced") })[0];
  plan.do({ op: "scene.update", id: plan.scene, set: { render: id } });
  return id;
}

export async function planLight(ctx, a) {
  const plan = new Plan(worldOf(ctx));
  const S = await shapesOf(plan.model, plan.scene);
  if (!Object.keys(a).length) bad("look", "choose a look, or name what to change (sun, exposure, background, strength).");
  const box = subject(plan, S, a.around ? nodesOf(plan, a.around, "around") : null)?.bounds;
  const b = box || [[-1, 0, -1], [1, 2, 1]];
  const c = [0, 1, 2].map((i) => (b[0][i] + b[1][i]) / 2);
  const R = Math.max(0.01, Math.hypot(...sub(b[1], b[0])) / 2);
  const said = [];
  const L = a.look ? LOOK[a.look] : null;
  const env = envOf(plan);
  const now = () => plan.model.envs[env];
  const lights = () => listed(plan.model, plan.scene).filter((n) => n.type === "light");
  const placeSun = (id, dir) => {
    const at = add(c, scale(norm(dir), R * 3 + 1));
    plan.update(id, { "xf.p": at.map((v) => round(v)) });
    aim(plan, id, c, "sun");
  };
  if (L) {
    const old = lights().filter((n) => a.replace || n.tags?.includes(RIG));
    if (old.length) plan.do({ op: "node.delete", ids: old.map((n) => n.id) });
    const left = lights();
    if (left.length) plan.note(`The scene keeps ${left.map(label).join(", ")}. Use replace: true to remove every other light.`);
    const { stops, color: bg, ...rest } = L.env;
    const set = { type: L.env.type, name: a.look, intensity: rest.intensity, bg: rest.bg, blur: 0, rot: 0, ...(stops && { stops }), ...(bg && { color: bg }) };
    plan.do({ op: "env.update", id: env, set, unset: ["media", "sky", ...(stops ? [] : ["stops"])].filter((k) => now()[k] !== undefined) }, "look");
    L.lights.forEach((l, i) => {
      const base = lightDefaults(l.kind);
      const k = R / 0.87;
      const light = { ...base, color: l.color, power: l.kind === "dir" ? l.power : round(l.power * k * k, 3), ...(l.kind === "area" && { unit: "lm" }), ...(l.size && { size: [round(l.size * k, 3), round(l.size * k, 3)] }), ...(l.cone && { cone: l.cone, penumbra: 0.6 }) };
      if (l.kind === "area" && i > 0) light.shadow = { ...light.shadow, on: false };
      if (L.softSun) light.shadow = { ...light.shadow, soft: L.softSun };
      const id = plan.do({ op: "node.create", type: "light", scene: plan.scene, parent: null, fields: { ...nodeDefaults("light"), name: l.kind === "dir" ? (/night|moon/.test(a.look) ? "Moon" : "Sun") : ["Key light", "Fill light", "Rim light"][i], tags: [RIG], light } }, "look")[0];
      if (l.kind === "dir") placeSun(id, sunDir(a.sun || L.sun || [45, 135]));
      else {
        plan.update(id, { "xf.p": add(c, scale(l.dir, k)).map((v) => round(v)) });
        aim(plan, id, c, "look");
      }
    });
    said.push(`${a.look} (${L.says})`);
  } else if (a.sun) {
    if (now().type === "sky") plan.do({ op: "env.update", id: env, set: { "sky.sun": a.sun } }, "sun");
    let s = lights().find((n) => n.light.kind === "dir");
    if (!s) s = plan.node(plan.do({ op: "node.create", type: "light", scene: plan.scene, parent: null, fields: { ...nodeDefaults("light"), name: "Sun", tags: [RIG], light: lightDefaults("dir") } }, "sun")[0]);
    if (Object.keys(s.anim || {}).some((k) => k.startsWith("xf."))) plan.note(`${label(s)} is animated; its keys win over the new direction.`);
    placeSun(s.id, sunDir(a.sun));
    said.push(`sun at ${a.sun[0]}° height`);
  }
  if (a.strength !== undefined) {
    const list = lights().filter((n) => (a.lights ? nodesOf(plan, a.lights, "lights").includes(n.id) : L ? n.tags?.includes(RIG) : true));
    if (!list.length) bad("strength", "there is no light to change.");
    for (const n of list) plan.update(n.id, { "light.power": round(n.light.power * a.strength, 4) }, "strength");
    said.push(`lights × ${a.strength}`);
  }
  if (a.ambient !== undefined) plan.do({ op: "env.update", id: env, set: { intensity: a.ambient } }, "ambient"), said.push(`light of the surroundings ${a.ambient}`);
  if (a.background !== undefined) {
    const v = a.background;
    if (v[0] === "#") plan.do({ op: "env.update", id: env, set: { bg: "color", color: color(v, "background") } }, "background");
    else if (ENV_BG.includes(v) && v !== "color") plan.do({ op: "env.update", id: env, set: { bg: v, ...(v === "blur" && { blur: now().blur || 0.5 }) } }, "background");
    else bad("background", "is a color #rrggbb, env (the surroundings), blur or transparent.");
    if (v[0] === "#" && now().type === "color") plan.note("The surroundings are one plain color, so the background color also lights the scene.");
    said.push(`background ${v}`);
  }
  if (a.exposure !== undefined || a.tone !== undefined) {
    plan.do({ op: "render.update", id: renderOf(plan), set: { ...(a.exposure !== undefined && { exposure: a.exposure }), ...(a.tone && { tone: a.tone }) } }, "exposure");
    said.push(a.exposure !== undefined ? `exposure ${a.exposure}` : `tone ${a.tone}`);
  }
  return { plan, result: { summary: said.length ? `Set the light: ${said.join(", ")}.` : "Nothing had to change.", lights: lights().map((n) => ({ id: n.id, name: n.name, kind: n.light.kind, color: n.light.color, power: round(n.light.power), unit: n.light.unit })) } };
}
export { TONE_MAPPINGS };

// ------------------------------------------------------------------------------------------------ camera

/** Yaw (0 = from the front, +Z; 90 = from the right) and height angle of a view. */
const ANGLES = { hero: [32, 14], front: [0, 2], back: [180, 2], left: [-90, 2], right: [90, 2], top: [0, 88], low: [28, -4], high: [35, 42], close: [24, 10], isometric: [45, 35.264], camera: [32, 14] };

/** Eye and target that show `b` whole from a direction. `aspect` = width / height, `fov` vertical degrees. */
export function fitView(b, { yaw, pitch, fov, aspect, margin = 1.12, ortho = false, points = boxCorners(b) }) {
  const [y, p] = [yaw * RAD, pitch * RAD];
  const back = [Math.cos(p) * Math.sin(y), Math.sin(p), Math.cos(p) * Math.cos(y)];
  const right = [Math.cos(y), 0, -Math.sin(y)];
  const up = [-Math.sin(p) * Math.sin(y), Math.cos(p), -Math.sin(p) * Math.cos(y)];
  let target = [0, 1, 2].map((i) => (b[0][i] + b[1][i]) / 2);
  const tv = Math.tan((fov * RAD) / 2) / margin;
  const th = tv * aspect;
  // two rounds: first the distance, then the picture is centered on what the perspective shows
  let dist = 0;
  let size = 0;
  for (let k = 0; k < 3; k++) {
    const q = points.map((x) => sub(x, target)).map((d) => [dot(d, right), dot(d, up), dot(d, back)]);
    if (ortho) {
      size = Math.max(...q.map((d) => Math.max(Math.abs(d[1]), Math.abs(d[0]) / aspect))) * margin;
      dist = Math.max(...q.map((d) => d[2])) + Math.max(1, size * 2);
      break;
    }
    dist = Math.max(...q.map((d) => d[2] + Math.max(Math.abs(d[0]) / th, Math.abs(d[1]) / tv)));
    const seen = q.map((d) => [d[0] / (dist - d[2]), d[1] / (dist - d[2])]);
    const off = [0, 1].map((i) => ((Math.max(...seen.map((s) => s[i])) + Math.min(...seen.map((s) => s[i]))) / 2) * dist);
    target = add(target, add(scale(right, off[0]), scale(up, off[1])));
  }
  return { eye: add(target, scale(back, dist)), target, dist, size, back, right, up };
}
export const anglesOf = (view) => ANGLES[view];
export const aspectOf = (model, scene) => {
  const s = model.renders[model.scenes[scene].render]?.size || [16, 9];
  return s[0] / s[1];
};

export async function planCamera(ctx, a) {
  const plan = new Plan(worldOf(ctx));
  const S = await shapesOf(plan.model, plan.scene);
  const sc = () => plan.model.scenes[plan.scene];
  let id = null;
  if (a.camera && !a.create) id = nodeOf(plan, a.camera, "camera");
  else if (!a.create) id = plan.node(sc().camera)?.id || listed(plan.model, plan.scene).find((n) => n.type === "camera")?.id || null;
  if (id && plan.node(id).type !== "camera") bad("camera", `${label(plan.node(id))} is not a camera.`);
  const fresh = !id;
  if (!id) id = plan.do({ op: "node.create", type: "camera", scene: plan.scene, parent: null, fields: { ...nodeDefaults("camera"), name: a.name || a.camera || "Camera" } })[0];
  else if (a.name) plan.update(id, { name: a.name }, "name");
  const n = () => plan.node(id);
  const set = {};
  if (a.fov !== undefined) Object.assign(set, { "cam.kind": "persp", "cam.fov": a.fov });
  if (a.lens !== undefined) Object.assign(set, { "cam.kind": "persp", "cam.fov": round((2 * Math.atan(12 / a.lens)) / RAD, 2) });
  if (a.flat !== undefined) set["cam.kind"] = a.flat ? "ortho" : "persp";
  if (a.view === "isometric" && a.flat === undefined) set["cam.kind"] = "ortho";
  if (fresh && a.fov === undefined && a.lens === undefined) set["cam.fov"] = 35;
  if (Object.keys(set).length) plan.update(id, set, "fov");
  const pose = a.view || a.fit || a.position || a.target || a.distance;
  if (pose || fresh) {
    if (n().track?.path || n().track?.target || Object.keys(n().anim || {}).some((k) => /^(xf|track)\./.test(k))) plan.note(`${label(n())} is animated or follows something, which wins over the new place. Use world_animate with motion clear first.`);
    const ids = a.fit ? nodesOf(plan, a.fit, "fit") : null;
    if (ids && !S.bounds(ids, plan.model)) bad("fit", "has no shape.");
    const sub0 = subject(plan, S, ids);
    const b = sub0?.bounds || [[-1, 0, -1], [1, 2, 1]];
    if (a.position) {
      plan.place(id, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, ...a.position, 1], "position");
      aim(plan, id, a.target !== undefined ? pointOf(plan, S, a.target, "target") : [0, 1, 2].map((i) => (b[0][i] + b[1][i]) / 2), "target");
    } else {
      let [yaw, pitch] = ANGLES[a.view || (fresh ? "hero" : "")] || (() => {
        // keep the direction the camera has
        const m = worldMatrix(plan.model, id);
        const l = Math.hypot(m[8], m[9], m[10]) || 1;
        return [Math.atan2(m[8], m[10]) / RAD, Math.asin(Math.max(-1, Math.min(1, m[9] / l))) / RAD];
      })();
      if (a.yaw !== undefined) yaw = a.yaw;
      if (a.pitch !== undefined) pitch = a.pitch;
      const v = fitView(b, { yaw, pitch, fov: n().cam.fov, aspect: aspectOf(plan.model, plan.scene), margin: a.margin ?? (a.view === "close" ? 0.6 : 1.12), ortho: n().cam.kind === "ortho", points: sub0?.points });
      const t = a.target !== undefined ? pointOf(plan, S, a.target, "target") : v.target;
      const eye = a.distance ? add(t, scale(v.back, a.distance)) : add(v.eye, sub(t, v.target));
      // never under the floor by accident
      if (a.view === "low" && eye[1] < b[0][1] + 0.02) eye[1] = b[0][1] + 0.02 * Math.max(1, v.dist);
      plan.place(id, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, ...eye, 1], "view");
      aim(plan, id, t, "view");
      if (n().cam.kind === "ortho") plan.update(id, { "cam.size": round(v.size * 2, 4) }, "view");
    }
    // clip planes that fit the scene
    const all = S.bounds(listed(plan.model, plan.scene).filter((x) => x.parent == null).map((x) => x.id), plan.model) || b;
    const m = worldMatrix(plan.model, id);
    const far = Math.max(...boxCorners(all).map((p) => Math.hypot(...sub(p, [m[12], m[13], m[14]]))));
    if (far * 1.1 > n().cam.far) plan.update(id, { "cam.far": round(far * 1.5, 1) });
  }
  if (a.focus !== undefined || a.blur !== undefined) {
    const f = a.focus !== undefined ? pointOf(plan, S, a.focus, "focus") : null;
    const m = worldMatrix(plan.model, id);
    const d = f ? Math.hypot(...sub(f, [m[12], m[13], m[14]])) : n().cam.dof?.focus ?? 5;
    plan.update(id, { "cam.dof": { ...n().cam.dof, on: a.blur !== 0, focus: round(d), fstop: a.blur ? round(Math.max(0.7, 16 * (1 - a.blur) ** 2), 2) : n().cam.dof?.fstop ?? 2.8, target: null } }, "focus");
  }
  if (a.active !== false && sc().camera !== id) plan.do({ op: "scene.update", id: plan.scene, set: { camera: id } });
  const m = worldMatrix(plan.model, id);
  if (!plan.ops.length) fail("invalid_input", "Say what the camera should do: view, fit, position and target, fov, lens, focus.");
  return { plan, result: { summary: `${fresh ? "Added" : "Moved"} the camera ${label(n())}.`, id, position: m.slice(12, 15).map((v) => round(v)), fov: round(n().cam.fov, 1), kind: n().cam.kind, active: sc().camera === id }, look: a.lookThrough ? id : null };
}
export { report, subtree };
