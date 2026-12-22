// Imports into World (docs/concepts/world-studio.md §9, §16.2). Pure: shared by the app's worker, the assistant, MCP
// and the CLI.
//
//   importFile(name, bytes, opts) → Promise<{ model, report, scene }>
//       reads any format of formats/index.js into a new World model (one undo step for the caller when merged with
//       importOps). Options: format (else detected), resolve(path) → bytes | null (sibling files: .bin, .mtl, textures),
//       up ("y" | "z") and units ("m", "cm", "mm", "in", "ft") of the file (defaults per format: STL millimeters and
//       +Z up, the others meters and +Y up), title, created, random (ids), limits, codecs, timeLimit.
//   sceneToModel(scene, opts) → Promise<{ model, report }>      an interchange scene (interchange.js) as a World model
//   importOps(model, imported, { scene?, parent? }) → ops      the operations that add an imported model's nodes and
//       entries to an open document (fresh ids, appended under `parent` or the scene root); apply them as one batch.
//
// Mapping: nodes keep their hierarchy, names and transforms (a glTF quaternion stays in `xf.q` with the Euler angles
// beside it); a node with a mesh and a camera or light becomes a mesh node with a child; instanced meshes
// (EXT_mesh_gpu_instancing) become mesh nodes that share one mesh. Materials become graphs with a PBR output
// (materials.js). Lights convert from glTF's units (candela) to lumen (× 4π). Animations become keyframe tracks on the
// timeline (clips one after another with a marker each); rotations become Euler tracks with enough keys to follow the
// quaternion path; cubic splines are sampled on the frame grid.
import { Report, FormatError, Clock, FORMAT_LIMITS, finite, plural, quatToEuler, slerp, quatAngle, unwrapEuler, normQuat, linearToHex, round6 } from "./common.js";
import { convertScene, conversion } from "./interchange.js";
import { graphFromPbr } from "./materials.js";
import { emptyDocument, lightDefaults, LIMITS, ENTRY_KINDS } from "../schema.js";
import { newId, ID_PREFIX } from "../ids.js";
import { initialKey, keysBetween } from "../../../collab/fractional.js";
import { meshEntry, sha256 } from "../mesh-body.js";
import { validate } from "../validate.js";
import { children as childrenOf } from "../tree.js";
import { detectFormat, FORMATS, readerOf } from "./index.js";

/** Import defaults per format (units and up axis of the file). */
export const IMPORT_DEFAULTS = Object.freeze({ stl: { units: "mm", up: "z" }, obj: { units: "m", up: "y" }, ply: { units: "m", up: "y" }, glb: { units: "m", up: "y" }, gltf: { units: "m", up: "y" } });

/** Reads a file of any supported format into a new World model. */
export async function importFile(name, bytes, opts = {}) {
  const format = opts.format || detectFormat(name, bytes);
  if (!format || !FORMATS[format]?.read) throw new FormatError(`The format of “${String(name).slice(0, 200)}” is not recognized. World imports ${Object.values(FORMATS).filter((f) => f.read).map((f) => f.label).join(", ")}.`, "format");
  const report = new Report(FORMATS[format].label);
  const read = await readerOf(format);
  const clock = new Clock(opts.timeLimit ?? FORMAT_LIMITS.timeMs);
  const { scene } = await read(bytes, { ...opts, name, report, clock });
  clock.check();
  const d = IMPORT_DEFAULTS[format] || { units: "m", up: "y" };
  const up = opts.up || d.up;
  const units = opts.units || d.units;
  convertScene(scene, conversion({ up, units }));
  if (up !== "y" || units !== "m") report.note(`Converted from ${units} with +${up.toUpperCase()} up to meters with +Y up.`);
  const { model } = await sceneToModel(scene, { ...opts, report, title: opts.title || String(name).replace(/^.*[\\/]/, "").replace(/\.[^.]+$/, "") || "Imported" });
  return { model, report, scene };
}

const DEFAULT_FPS = 30;

/** Turns an interchange scene into a new World model. */
export async function sceneToModel(ir, opts = {}) {
  const report = opts.report || new Report("");
  const random = opts.random || Math.random;
  const model = emptyDocument({ starter: false, title: (opts.title || "Imported").slice(0, 200), created: opts.created || null, random, app: opts.app || "OpenFini" });
  const taken = new Set([...Object.keys(model.scenes), ...Object.keys(model.envs), ...Object.keys(model.renders)]);
  const id = (kind) => {
    const x = newId(ID_PREFIX[kind], taken, random);
    taken.add(x);
    return x;
  };

  // media and textures
  const mediaOf = [];
  for (const [i, im] of ir.images.entries()) {
    const mid = id("media");
    const entry = { id: mid, mime: im.mime, name: (im.name || `image-${i + 1}`).slice(0, 1000), size: im.bytes.length, hash: `sha256-${await sha256(im.bytes)}`, bytes: im.bytes };
    if (Number.isInteger(im.w) && im.w > 0 && im.w <= 100000) entry.w = im.w;
    if (Number.isInteger(im.h) && im.h > 0 && im.h <= 100000) entry.h = im.h;
    model.media[mid] = entry;
    mediaOf[i] = mid;
  }
  const texIds = new Map();
  const textureId = (ti, srgb) => {
    const t = ir.textures[ti];
    if (!t || mediaOf[t.image] === undefined) return null;
    const key = `${ti}:${srgb}`;
    if (!texIds.has(key)) {
      if (Object.keys(model.textures).length >= LIMITS.textures) {
        report.drop(`More than ${LIMITS.textures} textures; the rest were not imported.`);
        return null;
      }
      const tid = id("texture");
      model.textures[tid] = { id: tid, name: (t.name || "Texture").slice(0, 256), media: mediaOf[t.image], color: srgb ? "srgb" : "linear", wrap: t.wrap || ["repeat", "repeat"], filter: t.filter || "linear", mip: t.mip !== false };
      texIds.set(key, tid);
    }
    return texIds.get(key);
  };

  // materials
  const matOf = ir.materials.map((m) => {
    const mid = id("material");
    model.materials[mid] = { id: mid, ...graphFromPbr(m, textureId) };
    return mid;
  });

  // meshes
  const meshOf = [];
  let faces = 0;
  for (const [i, m] of ir.meshes.entries()) {
    faces += m.data.faceSizes.length;
    if (faces > LIMITS.facesPerDocument) throw new FormatError(`The file has more than ${LIMITS.facesPerDocument} faces.`, "limit");
    const mid = id("mesh");
    model.meshes[mid] = await meshEntry(m.data, { id: mid, name: (m.name || `Mesh ${i + 1}`).slice(0, 256) });
    if (m.extras !== undefined) model.meshes[mid].extras = m.extras;
    meshOf[i] = mid;
  }

  // scenes and nodes
  const sceneIds = [];
  const first = Object.keys(model.scenes)[0];
  const base = model.scenes[first];
  ir.scenes.forEach((s, i) => {
    const sid = i === 0 ? first : id("scene");
    model.scenes[sid] = { ...base, id: sid, name: (s.name || `Scene ${i + 1}`).slice(0, 256), ord: initialKey(i, Math.max(1, ir.scenes.length)), camera: null };
    sceneIds.push(sid);
  });
  if (!ir.scenes.length) sceneIds.push(first);
  const targets = new Map(); // interchange node → World node ids (animation targets)
  let count = 0;
  const xfOf = (n) => {
    const q = normQuat(n.q);
    const xf = { p: n.p.map(round6), r: quatToEuler(q).map(round6), s: n.s.map(round6), ro: "XYZ" };
    if (!(q[0] === 0 && q[1] === 0 && q[2] === 0)) xf.q = q;
    return xf;
  };
  const place = (node, sid, parent) => {
    if (++count > LIMITS.nodes) throw new FormatError(`The file has more than ${LIMITS.nodes} nodes.`, "limit");
    model.nodes[node.id] = { ...node, scene: sid, parent };
    return node.id;
  };
  const build = (i, sid, parent, ord, depth) => {
    const n = ir.nodes[i];
    if (!n || depth > LIMITS.depth) return;
    const nid = id("node");
    const extra = {};
    if (n.extras !== undefined) extra.extras = n.extras;
    if (n.extensions) extra.gltfExtensions = n.extensions;
    const name = (n.name || "Node").slice(0, 256);
    const mats = (n.mats || []).slice(0, 256).map((m) => (Number.isInteger(m) && matOf[m] ? matOf[m] : null));
    const hasMesh = Number.isInteger(n.mesh) && meshOf[n.mesh];
    let node;
    if (hasMesh && !n.instances?.length) node = { id: nid, type: "mesh", name, ord, xf: xfOf(n), mesh: meshOf[n.mesh], mods: [], mats, ...extra };
    else if (!hasMesh && n.camera && !n.light) node = { id: nid, type: "camera", name, ord, xf: xfOf(n), cam: camOf(n.camera), ...extra };
    else if (!hasMesh && n.light && !n.camera) node = { id: nid, type: "light", name, ord, xf: xfOf(n), light: lightOf(n.light), ...extra };
    else node = { id: nid, type: "group", name, ord, xf: xfOf(n), ...extra };
    place(node, sid, parent);
    if (!targets.has(i)) targets.set(i, []);
    targets.get(i).push(nid);
    if (node.type === "camera" && !model.scenes[sid].camera) model.scenes[sid].camera = nid;
    const kids = [];
    if (node.type === "group" && hasMesh) for (const t of n.instances?.length ? n.instances : [{ p: [0, 0, 0], q: [0, 0, 0, 1], s: [1, 1, 1] }]) kids.push({ mesh: true, t });
    if (node.type !== "camera" && n.camera) kids.push({ camera: true });
    if (node.type !== "light" && n.light) kids.push({ light: true });
    for (const c of n.children) kids.push({ child: c });
    const keys = kids.map((_, k) => initialKey(k, kids.length));
    kids.forEach((k, j) => {
      if (k.child !== undefined) return build(k.child, sid, nid, keys[j], depth + 1);
      const cid = id("node");
      if (k.mesh) place({ id: cid, type: "mesh", name: `${name} ${j + 1}`.slice(0, 256), ord: keys[j], xf: xfOf({ p: k.t.p, q: k.t.q, s: k.t.s }), mesh: meshOf[n.mesh], mods: [], mats }, sid, nid);
      else if (k.camera) {
        place({ id: cid, type: "camera", name: n.camera.name || `${name} camera`, ord: keys[j], xf: { p: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1], ro: "XYZ" }, cam: camOf(n.camera) }, sid, nid);
        if (!model.scenes[sid].camera) model.scenes[sid].camera = cid;
      } else place({ id: cid, type: "light", name: n.light.name || `${name} light`, ord: keys[j], xf: { p: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1], ro: "XYZ" }, light: lightOf(n.light) }, sid, nid);
    });
  };
  ir.scenes.forEach((s, si) => s.nodes.forEach((r, k) => build(r, sceneIds[si], null, initialKey(k, s.nodes.length), 0)));
  for (const n of Object.values(model.nodes)) if (n.type === "mesh" && !n.mats.length) delete n.mats;
  if (ir.asset?.copyright) model.meta.copyright = ir.asset.copyright;

  animations(ir, model, targets, report);

  const res = validate(model);
  if (!res.ok) throw new FormatError(`The imported scene is not valid (${res.errors[0].path}: ${res.errors[0].message}).`, "invalid");
  report.stats = { ...report.stats, nodes: Object.keys(model.nodes).length, meshes: Object.keys(model.meshes).length, materials: Object.keys(model.materials).length, textures: Object.keys(model.textures).length, faces };
  return { model, report };
}

function camOf(c) {
  const cam = { kind: c.kind, fov: round6(c.fov), near: c.near, far: c.far, sensor: 36, dof: { on: false, focus: 5, fstop: 2.8, target: null } };
  if (c.kind === "ortho") cam.size = round6(c.size || 2);
  if (finite(c.aspect)) cam.aspect = round6(c.aspect);
  if (c.infinite) cam.infinite = true;
  return cam;
}

function lightOf(l) {
  const d = lightDefaults(l.kind);
  const out = { ...d, color: linearToHex(l.color || [1, 1, 1]) };
  if (l.kind === "dir") out.power = round6(l.intensity);
  else out.power = round6(l.intensity * 4 * Math.PI);
  if (l.kind !== "dir") out.range = finite(l.range) ? l.range : 0;
  if (l.kind === "spot") {
    out.cone = round6(l.outer ?? 45);
    out.penumbra = l.outer ? round6(Math.min(1, Math.max(0, 1 - (l.inner || 0) / l.outer))) : 0;
  }
  return out;
}

// ------------------------------------------------------------------------------------------------- animations

/** Samples a CUBICSPLINE channel at time t ([in, value, out] triples per key). */
function hermite(times, values, size, t) {
  const n = times.length;
  if (t <= times[0]) return Array.from(values.subarray(size, 2 * size));
  if (t >= times[n - 1]) return Array.from(values.subarray((n - 1) * 3 * size + size, (n - 1) * 3 * size + 2 * size));
  let k = 0;
  while (k < n - 2 && times[k + 1] < t) k++;
  const dt = times[k + 1] - times[k];
  const s = (t - times[k]) / dt;
  const s2 = s * s;
  const s3 = s2 * s;
  const out = [];
  for (let c = 0; c < size; c++) {
    const p0 = values[k * 3 * size + size + c];
    const m0 = values[k * 3 * size + 2 * size + c] * dt;
    const p1 = values[(k + 1) * 3 * size + size + c];
    const m1 = values[(k + 1) * 3 * size + c] * dt;
    out.push((2 * s3 - 3 * s2 + 1) * p0 + (s3 - 2 * s2 + s) * m0 + (-2 * s3 + 3 * s2) * p1 + (s3 - s2) * m1);
  }
  return out;
}

/** [{ t, v: number[] }] keys of a channel, resampled where World's linear Euler tracks need it. */
function channelKeys(ch, fps) {
  const size = ch.path === "rotation" ? 4 : 3;
  const times = Array.from(ch.times);
  const at = (k) => Array.from(ch.values.subarray(k * size, k * size + size));
  if (ch.interp === "CUBICSPLINE") {
    const out = [];
    const t0 = times[0];
    const t1 = times[times.length - 1];
    const steps = Math.max(1, Math.ceil((t1 - t0) * fps));
    for (let i = 0; i <= steps; i++) {
      const t = i === steps ? t1 : t0 + i / fps;
      let v = hermite(ch.times, ch.values, size, t);
      if (size === 4) v = normQuat(v);
      out.push({ t, v });
    }
    return out;
  }
  const keys = [];
  for (let k = 0; k < times.length; k++) {
    if (k && times[k] <= times[k - 1]) continue;
    const v = size === 4 ? normQuat(at(k)) : at(k);
    if (size === 4 && ch.interp === "LINEAR" && keys.length) {
      // a slerp segment becomes Euler keys at most 10 degrees apart
      const prev = keys[keys.length - 1];
      const steps = Math.min(64, Math.ceil(quatAngle(prev.v, v) / 10));
      for (let s = 1; s < steps; s++) keys.push({ t: prev.t + ((times[k] - prev.t) * s) / steps, v: slerp(prev.v, v, s / steps), extra: true });
    }
    keys.push({ t: times[k], v });
  }
  return keys;
}

function animations(ir, model, targets, report) {
  if (!ir.animations.length) return;
  const fps = model.timeline.fps || DEFAULT_FPS;
  let offset = 0;
  let total = 0;
  const markers = [];
  const budget = { keys: 0 };
  ir.animations.forEach((a) => {
    let start = Infinity;
    let end = 0;
    for (const ch of a.channels) {
      start = Math.min(start, ch.times[0] ?? 0);
      end = Math.max(end, ch.times[ch.times.length - 1] ?? 0);
    }
    if (!finite(start)) return;
    const shift = ir.animations.length > 1 ? offset - start : 0;
    if (ir.animations.length > 1) markers.push({ id: `k${markers.length + 1}`, t: round6(offset), name: (a.name || `Clip ${markers.length + 1}`).slice(0, 256) });
    for (const ch of a.channels) {
      const ids = targets.get(ch.node) || [];
      if (!ids.length) continue;
      const keys = channelKeys(ch, fps);
      const hold = ch.interp === "STEP";
      const tracks = [[], [], []];
      let prev = null;
      for (const k of keys) {
        let v = k.v;
        if (ch.path === "rotation") {
          v = unwrapEuler(quatToEuler(v), prev);
          prev = v;
        }
        for (let c = 0; c < 3; c++) tracks[c].push({ t: round6(k.t + shift), v: round6(v[c]), ...(hold ? { e: "hold" } : {}) });
      }
      const prefix = ch.path === "translation" ? "xf.p" : ch.path === "rotation" ? "xf.r" : "xf.s";
      for (const nid of ids) {
        const node = model.nodes[nid];
        if (ch.path === "rotation" && node.xf.q) {
          const { q: _q, ...rest } = node.xf;
          node.xf = rest;
        }
        node.anim = node.anim || {};
        for (let c = 0; c < 3; c++) {
          const path = `${prefix}.${c}`;
          const kf = node.anim[path]?.kf || [];
          const last = kf.length ? kf[kf.length - 1].t : -Infinity;
          const add = tracks[c].filter((k) => k.t > last);
          if (budget.keys + add.length > LIMITS.keyframes) {
            report.drop(`More than ${LIMITS.keyframes} keyframes; the rest of the animation was not imported.`);
            continue;
          }
          budget.keys += add.length;
          node.anim[path] = { kf: kf.concat(add) };
        }
      }
    }
    total = Math.max(total, end + shift);
    offset = total + 1 / fps;
  });
  if (total > 0) model.timeline = { ...model.timeline, start: 0, end: round6(total), markers };
  report.note(`${plural(ir.animations.length, "animation")} imported as keyframes on the timeline${markers.length ? " (one marker per clip)" : ""}.`);
}

// ------------------------------------------------------------------------------------------------- merging

/**
 * Operations that add an imported model to `model`: entries with fresh ids, then the nodes of the imported model's
 * first scene under `parent` (or the root of `scene`). Animations keep their times: the timeline grows to hold them
 * and takes over the import's markers.
 */
export function importOps(model, imported, { scene = null, parent = null, random = Math.random } = {}) {
  const sid = scene || parentScene(model, parent) || Object.keys(model.scenes)[0];
  const taken = new Set();
  for (const map of ["nodes", "scenes", "meshes", "materials", "shaders", "textures", "envs", "renders", "media"]) for (const k of Object.keys(model[map] || {})) taken.add(k);
  const map = new Map();
  const fresh = (old, kind) => {
    if (!map.has(old)) {
      const x = newId(ID_PREFIX[kind], taken, random);
      taken.add(x);
      map.set(old, x);
    }
    return map.get(old);
  };
  const ops = [];
  const entry = (kind, e, fix = (x) => x) => {
    const { id: old, ...fields } = e;
    // the create operations take the schema's fields (plus binary data); glTF extras stay with the imported file
    const allowed = new Set([...ENTRY_KINDS[kind].fields, "body", "bytes"]);
    const kept = Object.fromEntries(Object.entries(fix(fields)).filter(([k]) => allowed.has(k)));
    ops.push({ op: `${kind}.create`, id: fresh(old, kind), fields: kept });
  };
  for (const m of Object.values(imported.media)) entry("media", m);
  for (const t of Object.values(imported.textures)) entry("texture", t, (f) => ({ ...f, media: f.media ? map.get(f.media) ?? null : null }));
  for (const m of Object.values(imported.materials))
    entry("material", m, (f) => {
      const nodes = {};
      for (const [gid, g] of Object.entries(f.graph?.nodes || {})) {
        const inp = {};
        for (const [k, v] of Object.entries(g.in || {})) inp[k] = v && typeof v === "object" && typeof v.tex === "string" ? { tex: map.get(v.tex) ?? v.tex } : v;
        nodes[gid] = { ...g, in: inp };
      }
      return { ...f, graph: { ...f.graph, nodes } };
    });
  for (const m of Object.values(imported.meshes)) entry("mesh", m);
  const firstScene = Object.values(imported.scenes).sort((a, b) => (a.ord < b.ord ? -1 : 1))[0]?.id;
  const nodes = Object.values(imported.nodes).filter((n) => n.scene === firstScene);
  for (const n of nodes) fresh(n.id, "node");
  const roots = nodes.filter((n) => n.parent === null).sort((a, b) => (a.ord < b.ord ? -1 : 1));
  const siblings = parent ? childrenOf(model, parent) : Object.values(model.nodes).filter((n) => n.scene === sid && n.parent === null).map((n) => n.id);
  const lastKey = siblings.length ? siblings.map((x) => model.nodes[x].ord).sort().pop() : null;
  const keys = roots.length ? keysBetween(lastKey, null, roots.length) : [];
  const rootKey = new Map(roots.map((r, i) => [r.id, keys[i]]));
  const out = nodes.map((n) => {
    const c = { ...n, id: map.get(n.id), scene: sid, parent: n.parent === null ? parent : map.get(n.parent) };
    if (rootKey.has(n.id)) c.ord = rootKey.get(n.id);
    if (c.mesh) c.mesh = map.get(c.mesh);
    if (c.mats) c.mats = c.mats.map((m) => (m ? map.get(m) ?? null : null));
    if (c.of) c.of = map.get(c.of) ?? c.of;
    if (c.cam?.dof?.target) c.cam = { ...c.cam, dof: { ...c.cam.dof, target: map.get(c.cam.dof.target) ?? null } };
    if (c.track) c.track = { ...c.track, ...Object.fromEntries(["target", "path"].filter((k) => c.track[k]).map((k) => [k, map.get(c.track[k]) ?? null])) };
    return c;
  });
  if (out.length) ops.push({ op: "node.insert", nodes: out });
  if (nodes.some((n) => n.anim && Object.keys(n.anim).length)) {
    const own = model.timeline || {};
    const marks = own.markers || [];
    const ids = new Set(marks.map((m) => m.id));
    const add = (imported.timeline?.markers || []).slice(0, Math.max(0, LIMITS.markers - marks.length)).map((m) => {
      const id = newId(ID_PREFIX.marker, ids, random);
      ids.add(id);
      return { ...m, id, ...(m.camera ? { camera: map.get(m.camera) ?? null } : {}) };
    });
    // a document without any animation takes the length of the import; otherwise the range only grows
    const still = ![model.nodes, model.materials, model.envs].some((x) => Object.values(x || {}).some((e) => e.anim && Object.keys(e.anim).length)) && !marks.length;
    const end = imported.timeline?.end;
    const set = { ...(finite(end) && end > (own.start ?? 0) && (still || end > (own.end ?? 0)) ? { end } : {}), ...(add.length ? { markers: [...marks, ...add].sort((a, b) => a.t - b.t) } : {}) };
    if (Object.keys(set).length) ops.push({ op: "timeline.update", set });
  }
  return ops;
}

function parentScene(model, parent) {
  return parent ? model.nodes[parent]?.scene || null : null;
}
