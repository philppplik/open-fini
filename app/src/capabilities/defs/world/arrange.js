// Placing objects in relation to each other: the logic of world_arrange. Pure. Everything is measured on the evaluated
// shapes in the world, so a pyramid with its origin at the foot and a box with its origin in the middle line up alike.
import { bad, fail, label, nodesOf, Plan, plural, pointOf, round, shapesOf, topmost, worldOf } from "./scene.js";
import { aim, duplicateAsNodes, LIMITS, meshFor, report, standOn } from "./build.js";
import { children, subtree, worldMatrix } from "../../../engine/world/tree.js";
import { nodeDefaults } from "../../../engine/world/schema.js";
import { axisAngleMatrix, composeMatrix, cross, decompose, dot, eulerToQuat, multiply, norm, quatFromMatrix, quatMul } from "../../../engine/world/math.js";
import { baseMesh } from "../../../engine/world/scene-mesh.js";
import { runOp } from "../../../engine/world/mesh/ops/index.js";
import { rng, selectAll } from "../../../engine/world/mesh/select.js";

const AX = { x: 0, y: 1, z: 2 };

const mid = (b, i) => (b[0][i] + b[1][i]) / 2;
const at = (v, i) => [0, 1, 2].map((k) => (k === i ? v : 0));

/** `count` objects from the ones given: the originals first, then copies (instances; groups are copied whole). */
function enough(plan, ids, count) {
  if (!count || count <= ids.length) return ids;
  const out = [...ids];
  const parts = ids.reduce((n, id) => n + subtree(plan.model, [id]).length, 0) / ids.length;
  if (count * parts > LIMITS.objects * 4) fail("limit", `That makes about ${Math.round(count * parts)} objects; at most ${LIMITS.objects * 4} in one call.`, { path: "count" });
  for (let i = ids.length; i < count; i++) out.push(copyOf(plan, ids[i % ids.length]));
  return out;
}
/** A light copy of an object where it can be one, otherwise a full copy. */
export function copyOf(plan, id) {
  const n = plan.node(id);
  const linked = (n.type === "mesh" || n.type === "shape3d" || n.type === "instance") && !children(plan.model, id).length;
  return duplicateAsNodes(plan, { op: "node.duplicate", ids: [id], linked })[0];
}

const LAY = {
  align(plan, S, ids, a) {
    const i = AX[a.axis ?? "y"];
    const edge = a.edge ?? "center";
    const all = a.to ? S.bounds(nodesOf(plan, a.to, "to")) : S.bounds(ids);
    if (!all) bad("to", "has no shape to align to.");
    const val = (b) => (edge === "min" ? b[0][i] : edge === "max" ? b[1][i] : mid(b, i));
    for (const id of ids) plan.shift(id, at(val(all) - val(need(plan, S, id)), i));
  },
  distribute(plan, S, ids, a) {
    if (ids.length < 3 && a.gap === undefined) bad("objects", "needs at least three objects, or a gap.");
    const i = AX[a.axis ?? "x"];
    const list = ids.map((id) => ({ id, b: need(plan, S, id) })).sort((p, q) => mid(p.b, i) - mid(q.b, i));
    const size = list.reduce((s, x) => s + x.b[1][i] - x.b[0][i], 0);
    const gap = a.gap ?? (list.at(-1).b[1][i] - list[0].b[0][i] - size) / (list.length - 1);
    let p = list[0].b[0][i];
    for (const { id, b } of list) {
      plan.shift(id, at(p - b[0][i], i));
      p += b[1][i] - b[0][i] + gap;
    }
  },
  row(plan, S, ids, a) {
    const i = AX[a.axis ?? "x"];
    const gap = a.gap ?? 0.2;
    const first = need(plan, S, ids[0]);
    const center = [0, 1, 2].map((k) => mid(first, k));
    let p = first[0][i];
    for (const id of enough(plan, ids, a.count)) {
      const b = S.bounds([id], plan.model) || need(plan, S, ids[0]);
      const d = [0, 1, 2].map((k) => (k === 1 ? 0 : center[k] - mid(b, k)));
      d[i] = p - b[0][i];
      plan.shift(id, d);
      p += b[1][i] - b[0][i] + gap;
    }
  },
  grid(plan, S, ids, a) {
    const list = enough(plan, ids, a.count);
    const cols = Math.max(1, Math.round(a.columns ?? Math.ceil(Math.sqrt(list.length))));
    const size = [0, 2].map((k) => Math.max(...ids.map((id) => need(plan, S, id)).map((b) => b[1][k] - b[0][k])) + (a.gap ?? 0.5));
    const rows = Math.ceil(list.length / cols);
    const c = a.center ? pointOf(plan, S, a.center, "center") : null;
    const first = need(plan, S, ids[0]);
    const o = c ? [c[0] - ((cols - 1) * size[0]) / 2, c[2] - ((rows - 1) * size[1]) / 2] : [mid(first, 0), mid(first, 2)];
    list.forEach((id, k) => {
      const b = S.bounds([id], plan.model);
      plan.shift(id, [o[0] + (k % cols) * size[0] - mid(b, 0), 0, o[1] + Math.floor(k / cols) * size[1] - mid(b, 2)]);
    });
  },
  circle(plan, S, ids, a) {
    const list = enough(plan, ids, a.count);
    const c = a.center ? pointOf(plan, S, a.center, "center") : [0, 0, 0];
    const width = Math.max(...ids.map((id) => need(plan, S, id)).map((b) => Math.hypot(b[1][0] - b[0][0], b[1][2] - b[0][2])));
    const r = a.radius ?? Math.max(width, ((width + (a.gap ?? 0)) * list.length) / (2 * Math.PI));
    const arc = a.arc ?? 360;
    const n = arc % 360 === 0 ? list.length : Math.max(1, list.length - 1);
    list.forEach((id, k) => {
      const t = (((a.start ?? 0) + (arc * k) / n) * Math.PI) / 180;
      const b = S.bounds([id], plan.model);
      plan.shift(id, [c[0] + Math.sin(t) * r - mid(b, 0), 0, c[2] + Math.cos(t) * r - mid(b, 2)]);
      if (a.face !== "keep") aim(plan, id, [c[0] + Math.sin(t) * (a.face === "in" ? 0 : 1e4), 0, c[2] + Math.cos(t) * (a.face === "in" ? 0 : 1e4)], "face", { flat: true });
    });
  },
  stack(plan, S, ids, a) {
    let below = null;
    for (const id of enough(plan, ids, a.count)) {
      const b = S.bounds([id], plan.model) || bad("objects", `${label(plan.node(id))} has no shape.`);
      if (below) plan.shift(id, [mid(below, 0) - mid(b, 0), below[1][1] + (a.gap ?? 0) - b[0][1], mid(below, 2) - mid(b, 2)]);
      below = S.bounds([id], plan.model);
    }
  },
  async ground(plan, S, ids, a) {
    for (const id of ids) await standOn(plan, S, id, a.on ?? "ground", "on", a.gap ?? 0);
  },
  face(plan, S, ids, a) {
    if (a.to === undefined && !a.center) bad("to", "needs the object to face.");
    const p = pointOf(plan, S, a.to ?? a.center, "to");
    for (const id of ids) aim(plan, id, p, "to", { flat: !["camera", "light"].includes(plan.node(id).type) });
  },
};

function need(plan, S, id) {
  return S.bounds([id], plan.model) || bad("objects", `${label(plan.node(id))} has no shape to measure; set its position with world_edit.`);
}

/** Mirrored copies without a negative scale: turned objects with mirrored meshes, so faces and exports stay right. */
function mirror(plan, ids, a, S) {
  const i = AX[a.axis ?? "x"];
  const c = a.center ? pointOf(plan, S, a.center, "center")[i] : 0;
  const made = [];
  const flip = (m) => {
    // local reflection in X: columns 0 change sign
    const r = m.slice();
    for (let k = 0; k < 3; k++) r[k] = -r[k];
    return r;
  };
  const meshes = new Map();
  const mirrored = (key, mesh, name) => {
    if (!meshes.has(key)) meshes.set(key, meshFor(plan, runOp("mirror", mesh, selectAll(mesh), { axis: 0 }).mesh, name, "objects"));
    return meshes.get(key);
  };
  for (const id of ids) {
    const W = worldMatrix(plan.model, id);
    const [copy] = duplicateAsNodes(plan, { op: "node.duplicate", ids: [id], linked: false });
    const M = W.slice();
    for (let k = 0; k < 4; k++) M[k * 4 + i] = -M[k * 4 + i];
    M[12 + i] = 2 * c - W[12 + i];
    plan.place(copy, flip(M), "objects");
    for (const x of subtree(plan.model, [copy])) {
      const n = plan.node(x);
      const set = {};
      const unset = [];
      if (x !== copy) {
        const { p, r } = n.xf.q ? decompose(composeMatrix(n.xf.p, n.xf.q, [1, 1, 1]), n.xf.ro) : n.xf;
        set.xf = { p: [-p[0], p[1], p[2]], r: [r[0], -r[1], -r[2]], s: n.xf.s, ro: n.xf.ro || "XYZ" };
      }
      if (n.type === "mesh" && n.mesh) set.mesh = mirrored(n.mesh, baseMesh(plan.model, n), n.name);
      // simple shapes are symmetric; these are not
      if (n.prim && ["stairs", "star", "mascot", "knot", "prism"].includes(n.prim.kind)) {
        set.mesh = mirrored(JSON.stringify(n.prim), baseMesh(plan.model, n), n.name);
        unset.push("prim");
      }
      if (n.mods?.some((m) => m.type === "array")) set.mods = n.mods.map((m) => (m.type === "array" ? { ...m, offset: { ...m.offset, rel: [-(m.offset?.rel?.[0] || 0), ...(m.offset?.rel || [0, 0, 0]).slice(1)], abs: [-(m.offset?.abs?.[0] || 0), ...(m.offset?.abs || [0, 0, 0]).slice(1)] } } : m));
      if (n.type === "instance") plan.note(`${label(n)} is a copy of another object and was turned, not mirrored.`);
      if (Object.keys(set).length) plan.update(x, set, "objects", unset);
      for (const path of Object.keys(n.anim || {})) if (path.startsWith("xf.")) plan.do({ op: "anim.set", id: x, path, track: null }), plan.note("The mirrored copies do not move; give them their own animation.");
    }
    made.push(copy);
  }
  return made;
}

/** Spreads objects over a surface. The originals take the first places. */
async function scatter(plan, S, ids, a) {
  if (!a.on) bad("on", "needs the surface to spread the objects on (or “ground”).");
  const flat = a.on === "ground";
  const base = flat ? [] : nodesOf(plan, a.on, "on");
  if (base.some((b) => ids.includes(b))) bad("on", "the surface cannot be one of the scattered objects.");
  await S.load(plan.model, subtree(plan.model, base));
  const surface = flat ? null : S.surface(base, plan.model);
  const box = flat ? null : S.bounds(base, plan.model);
  const center = a.center ? pointOf(plan, S, a.center, "center") : box ? [mid(box, 0), 0, mid(box, 2)] : [0, 0, 0];
  const r = a.radius ?? (box ? null : 5);
  const area = r !== null ? [center[0] - r, center[2] - r, center[0] + r, center[2] + r] : [box[0][0], box[0][2], box[1][0], box[1][2]];
  const count = a.count ?? 20;
  const rand = rng(a.seed ?? 1);
  const width = ids.map((id) => need(plan, S, id)).map((b) => Math.max(b[1][0] - b[0][0], b[1][2] - b[0][2]));
  const [s0, s1] = a.scale ?? [0.8, 1.2];
  const gap = a.gap ?? 0;
  const avoid = a.avoid ? nodesOf(plan, a.avoid, "avoid").map((id) => S.bounds([id], plan.model)).filter(Boolean) : [];
  const spots = [];
  const cell = Math.max(1e-3, Math.max(...width) * s1 + gap);
  const grid = new Map();
  const why = { off: 0, height: 0, slope: 0, close: 0 };
  for (let tries = 0; spots.length < count && tries < count * 60; tries++) {
    const x = area[0] + rand() * (area[2] - area[0]);
    const z = area[1] + rand() * (area[3] - area[1]);
    const k = spots.length % ids.length;
    const scale = s0 + rand() * (s1 - s0);
    const turn = rand() * 360;
    if (r !== null && Math.hypot(x - center[0], z - center[2]) > r) continue;
    const hit = flat ? { y: 0, normal: [0, 1, 0] } : surface.at(x, z);
    if (!hit) why.off++;
    else if (a.height && (hit.y < a.height[0] || hit.y > a.height[1])) why.height++;
    else if (Math.acos(Math.min(1, hit.normal[1])) * (180 / Math.PI) > (a.slope ?? 40)) why.slope++;
    else {
      const w = (width[k] * scale) / 2;
      const [i, j] = [Math.floor(x / cell), Math.floor(z / cell)];
      const near = [-1, 0, 1].flatMap((p) => [-1, 0, 1].flatMap((q) => grid.get(`${i + p},${j + q}`) || []));
      // crowns may touch a little, trunks may not
      if (near.some((s) => Math.hypot(s.x - x, s.z - z) < (s.w + w) * (a.gap === undefined ? 0.75 : 1) + gap) || avoid.some((b) => x > b[0][0] - w - gap && x < b[1][0] + w + gap && z > b[0][2] - w - gap && z < b[1][2] + w + gap)) why.close++;
      else {
        const s = { x, z, w, k, scale, turn, hit };
        spots.push(s);
        const key = `${i},${j}`;
        grid.set(key, [...(grid.get(key) || []), s]);
      }
    }
  }
  if (!spots.length) {
    const most = Object.entries(why).sort((p, q) => q[1] - p[1])[0][0];
    bad("on", { off: "the area lies beside the surface.", height: `no place lies between the heights ${a.height?.join(" and ")}${box ? ` (the surface goes from ${round(box[0][1])} to ${round(box[1][1])})` : ""}.`, slope: "everything is steeper than slope; raise it.", close: "there is no room; make gap, scale or avoid smaller." }[most]);
  }
  if (spots.length < count) plan.note(`Only ${spots.length} of ${count} fit. Make the objects or the gap smaller, or the area larger.`);
  const group = plan.do({ op: "node.create", type: "group", scene: plan.scene, parent: null, fields: { ...nodeDefaults("group"), name: a.name || `${plan.node(ids[0]).name}s` } })[0];
  const lift = ids.map((id) => {
    const b = need(plan, S, id);
    const m = worldMatrix(plan.model, id);
    const own = decompose(m);
    return { foot: m[13] - b[0][1], off: [m[12] - mid(b, 0), m[14] - mid(b, 2)], q: quatFromMatrix(composeMatrix([0, 0, 0], eulerToQuat(own.r, "XYZ"), [1, 1, 1])), s: own.s };
  });
  const parts = ids.reduce((n, id) => n + subtree(plan.model, [id]).length, 0) / ids.length;
  if (parts * spots.length > LIMITS.objects * 4) fail("limit", `That makes about ${Math.round(parts * spots.length)} objects; at most ${LIMITS.objects * 4} in one call.`, { path: "count" });
  const used = new Set();
  // copies first: they are taken from the objects as they are now
  const placed = spots.map((s) => {
    const src = ids[s.k];
    if (!used.has(s.k) && !a.keep) {
      used.add(s.k);
      return { id: src, s, own: true };
    }
    return { id: copyOf(plan, src), s };
  });
  for (const { id, s } of placed) {
    plan.do({ op: "node.move", ids: [id], parent: group });
    const L = lift[s.k];
    let q = quatMul(eulerToQuat([0, s.turn, 0], "XYZ"), L.q);
    if (a.tilt) {
      const n = s.hit.normal;
      const ax = cross([0, 1, 0], n);
      if (Math.hypot(...ax) > 1e-6) q = quatMul(quatFromMatrix(axisAngleMatrix(norm(ax), (Math.acos(Math.min(1, dot([0, 1, 0], n))) * 180 * a.tilt) / Math.PI)), q);
    }
    const c = Math.cos((s.turn * Math.PI) / 180);
    const d = Math.sin((s.turn * Math.PI) / 180);
    const [ox, oz] = L.off;
    // a little into the ground, so that nothing floats on a slope
    const sink = flat ? 0 : Math.min(0.04 * s.w, 0.05) + (1 - s.hit.normal[1]) * s.w * 0.15;
    plan.place(id, composeMatrix([s.x + (ox * c + oz * d) * s.scale, s.hit.y + L.foot * s.scale - sink, s.z + (oz * c - ox * d) * s.scale], q, L.s.map((v) => v * s.scale)), "objects");
  }
  return { group, n: spots.length };
}

export async function planArrange(ctx, a) {
  const plan = new Plan(worldOf(ctx));
  const ids = topmost(plan.model, nodesOf(plan, a.objects)).filter((id, _, all) => all.length);
  // the order the caller gave, not that of the tree
  const order = nodesOf(plan, a.objects).filter((id) => ids.includes(id));
  const S = await shapesOf(plan.model, plan.scene);
  if (a.layout === "scatter") {
    const { group, n } = await scatter(plan, S, order, a);
    return { plan, select: [group], result: { summary: `Spread ${plural(n, "object")} on ${a.on === "ground" ? "the ground" : `“${a.on}”`} in the group ${label(plan.node(group))}.`, ids: [group], count: n } };
  }
  const before = new Set(Object.keys(plan.model.nodes));
  // copies measure like their originals
  const shapes = new Proxy(S, { get: (o, k) => (k === "bounds" ? (list, m) => measure(plan, o, list, m) : typeof o[k] === "function" ? o[k].bind(o) : o[k]) });
  let made = [];
  if (a.layout === "mirror") made = mirror(plan, order, a, S);
  else {
    await LAY[a.layout](plan, shapes, order, a);
    made = Object.keys(plan.model.nodes).filter((id) => !before.has(id));
  }
  const tops = topmost(plan.model, [...(a.layout === "mirror" ? [] : order), ...made]);
  if (!plan.ops.length) return { plan, result: { summary: "Everything was already in place.", ids: order } };
  return { plan, select: tops, result: { summary: `${{ align: "Aligned", distribute: "Spaced out", row: "Lined up", grid: "Put in a grid", circle: "Put in a circle", stack: "Stacked", ground: "Put on the surface", face: "Turned", mirror: "Mirrored" }[a.layout]}: ${plural(tops.length, "object")}.`, ids: tops, objects: await report(plan, tops) } };
}

/** Bounds of nodes that may be copies made in this plan. */
function measure(plan, S, ids, model = plan.model) {
  for (const id of subtree(model, ids)) {
    if (S.meshes.has(id)) continue;
    const n = model.nodes[id];
    const src = n.type === "instance" ? n.of : [...S.meshes.keys()].find((k) => model.nodes[k] && n.mesh && model.nodes[k].mesh === n.mesh && model.nodes[k].mods?.length === n.mods?.length) || [...S.meshes.keys()].find((k) => n.prim && JSON.stringify(model.nodes[k]?.prim) === JSON.stringify(n.prim));
    if (src && S.meshes.get(src)) S.meshes.set(id, S.meshes.get(src));
  }
  return S.bounds(ids, model);
}
export { multiply };
