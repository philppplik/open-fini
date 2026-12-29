// Live modifier stacks for the World Studio viewport: resolves a mesh node with modifiers to its evaluated geometry in
// the worker pool (job `world.evaluate`, engine/world/mods/). Pure apart from the injected job runner; tested in Node.
//
//   createEvaluator({ run, onReady, mode }) → {   `mode`: "view" (default) or "render" (final renders: render levels)
//     resolve(node, model) → MeshData | null   the geometry to draw now: without modifiers the base; with modifiers
//                                              the last finished result (the base until the first one is there)
//     changed(model) → ids                     nodes whose stack depends on other nodes (cutters, mirror and array
//                                              objects), on a material (displace) or on their own place and is out of date
//     warnings(node) → [{ index, message }]    notes of the last evaluation
//     cutters(model) → Set of ids              boolean cutters the viewport hides (`hideCutter`)
//     setLive(ids, mesh, data)                 the mesh being edited: stands for the base mesh of these nodes until
//                                              setLive(ids, null); `live(node)` → its MeshData
//     idle() → Promise                         resolves when no job runs (tests, captures) }
//   evaluateAll(model, run) → Promise<{ model, meshes: Map<id, MeshData>, warnings }>   every stack at its render levels
//                                              (export); hidden cutters are left out of renders in the returned model
// `run(args)` returns the job's promise; `onReady(id)` is called when a node's result changed. One job per node runs
// at a time; while it runs only the newest request waits, so dragging a cutter never queues up work.
// Referenced nodes take part with their own base mesh (their modifiers are not evaluated first).
import { toMeshData } from "../engine/world/mesh/ofwm.js";
import { concatMeshes, faceCount } from "../engine/world/mesh/mesh.js";
import { transformMesh } from "../engine/world/mods/common.js";
import { meshBounds } from "../engine/world/mesh-body.js";
import { worldMatrix } from "../engine/world/tree.js";
import { imagesOf } from "../engine/world/material/graph.js";
import { materialRefs } from "../engine/world/material/height.js";
import { kernelMesh as kernelOf, nodeGeometry, setEvaluated } from "./geometry.js";
import { invert, multiply } from "./math.js";

const MAX_INSTANCE_FACES = 500000; // scattered copies are merged into one mesh up to this size

const activeMods = (node, mode = "view") => (Array.isArray(node?.mods) ? node.mods.filter((m) => m && m.on !== false && (mode !== "view" || m.view !== false)) : []);

/** Ids of the nodes a stack refers to (a collection tag of a boolean stands for every node that carries it). */
export function stackRefs(node, model, mode = "view") {
  const refs = new Map(); // name in the modifier → node ids
  const add = (name) => {
    if (typeof name !== "string" || !name || refs.has(name)) return;
    if (model.nodes[name]) return name !== node.id && refs.set(name, [name]);
    const ids = Object.values(model.nodes).filter((n) => n.id !== node.id && Array.isArray(n.tags) && n.tags.includes(name)).map((n) => n.id);
    if (ids.length) refs.set(name, ids);
  };
  for (const m of activeMods(node, mode)) {
    for (const v of [m.with, m.pivot, m.instance, m.curve, m.offset?.node, m.caps?.start, m.caps?.end]) add(v);
  }
  return refs;
}

const usesWorld = (node, mode) => activeMods(node, mode).some((m) => m.space === "global");

/** The job of a node's stack and its signature (everything the result depends on, compared by identity). */
function request(node, model, mode = "view", kernelMesh = kernelOf) {
  const refs = stackRefs(node, model, mode);
  const W = worldMatrix(model, node.id);
  const inv = refs.size ? invert(W) : null;
  const sig = [node.mods, kernelMesh(node, model)];
  const args = { node: node.id, base: sig[1], mods: node.mods, mode };
  if (usesWorld(node, mode)) {
    args.matrix = Array.from(W);
    sig.push(args.matrix.join(","));
  }
  // displace and scatter can read a material (material:<id>); the runner adds the pixels of its images
  const used = materialRefs(activeMods(node, mode)).map((id) => model.materials?.[id]).filter(Boolean);
  if (used.length) {
    const images = used.flatMap(imagesOf).map((id) => model.textures?.[id]);
    args.materials = Object.fromEntries(used.map((m) => [m.id, m]));
    args.textureKey = JSON.stringify([used.map((m) => [m.graph, m.time]), images.map((x) => [x, model.media?.[x?.media]?.hash])]);
    sig.push(args.textureKey);
  }
  if (refs.size && inv) {
    args.refs = {};
    for (const [name, ids] of refs) {
      const list = ids.map((id) => ({ mesh: kernelMesh(model.nodes[id], model), matrix: Array.from(multiply(inv, worldMatrix(model, id))) }));
      for (const r of list) sig.push(r.mesh, r.matrix.map((v) => Math.round(v * 1e6) / 1e6).join(","));
      // references that only give a place (a mirror object, a camera) have no mesh
      args.refs[name] = list.length === 1 ? list[0] : list;
    }
  }
  return { sig, args, node };
}

function cuttersOf(n, model, mode, out) {
  const refs = stackRefs(n, model, mode);
  for (const m of activeMods(n, mode)) if (m.type === "boolean" && m.hideCutter !== false) for (const c of refs.get(m.with) || []) out.add(c);
}

export async function evaluateAll(model, run) {
  const meshes = new Map();
  const warnings = [];
  const cutters = new Set();
  await Promise.all(
    Object.values(model.nodes)
      .filter((n) => n.type === "mesh" && activeMods(n, "render").length && kernelOf(n, model))
      .map(async (n) => {
        cuttersOf(n, model, "render", cutters);
        const { args } = request(n, model, "render");
        const r = await run(args);
        meshes.set(n.id, toMeshData(withInstances(r.mesh, r.instances, args.refs)));
        for (const w of r.warnings || []) warnings.push(`${n.name || n.id}: ${w.message}`);
      }),
  );
  if (!cutters.size) return { model, meshes, warnings };
  const nodes = { ...model.nodes };
  for (const id of cutters) nodes[id] = { ...nodes[id], render: false };
  return { model: { ...model, nodes }, meshes, warnings };
}

export function createEvaluator({ run, onReady = () => {}, mode = "view" }) {
  const states = new Map(); // node id → { sig, data, warnings, running, next }
  const lives = new Map(); // node id → { mesh, data }
  let pending = 0;
  let waiters = [];
  const kernelMesh = (node, model) => lives.get(node.id)?.mesh || kernelOf(node, model);
  const baseData = (node, model) => lives.get(node.id)?.data || nodeGeometry(node, model);

  const sameSig = (a, b) => !!a && !!b && a.length === b.length && a.every((v, i) => v === b[i]);

  function start(st, req) {
    st.running = req.sig;
    pending++;
    Promise.resolve()
      .then(() => run(req.args))
      .then(
        (r) => {
          const data = toMeshData(withInstances(r.mesh, r.instances, req.args.refs));
          st.data = data;
          st.warnings = r.warnings || [];
          st.sig = req.sig;
          if (mode === "view") setEvaluated(req.node, { data, bounds: meshBounds(data) });
        },
        (err) => {
          st.data = null;
          st.warnings = [{ index: -1, message: err?.message || String(err) }];
          st.sig = req.sig;
        },
      )
      .then(() => {
        st.running = null;
        pending--;
        const next = st.next;
        st.next = null;
        if (next && !sameSig(next.sig, st.sig)) start(st, next);
        onReady(req.node.id);
        if (!pending) {
          for (const w of waiters) w();
          waiters = [];
        }
      });
  }

  function resolve(node, model) {
    if (node?.type !== "mesh") return null;
    if (!activeMods(node, mode).length) {
      states.delete(node.id);
      return baseData(node, model);
    }
    const base = kernelMesh(node, model);
    if (!base) return null;
    let st = states.get(node.id);
    if (!st) states.set(node.id, (st = { sig: null, data: null, warnings: [], running: null, next: null }));
    const req = request(node, model, mode, kernelMesh);
    if (!sameSig(req.sig, st.sig)) {
      if (!st.running) start(st, req);
      else st.next = sameSig(req.sig, st.running) ? null : req;
    } else st.next = null;
    return st.data || baseData(node, model);
  }

  return {
    resolve,
    setLive(ids, mesh, data) {
      for (const id of ids) mesh ? lives.set(id, { mesh, data }) : lives.delete(id);
    },
    live: (node) => lives.get(node.id)?.data || null,
    changed(model) {
      const out = [];
      for (const [id, st] of states) {
        const n = model.nodes[id];
        if (!n) {
          states.delete(id);
          continue;
        }
        if (!stackRefs(n, model, mode).size && !usesWorld(n, mode) && !materialRefs(n.mods).length) continue;
        const { sig } = request(n, model, mode, kernelMesh);
        if (!sameSig(sig, st.next?.sig || st.running || st.sig)) out.push(id);
      }
      return out;
    },
    warnings: (node) => (node ? states.get(node.id)?.warnings || [] : []),
    cutters(model) {
      const out = new Set();
      for (const id of states.keys()) {
        const n = model.nodes[id];
        if (n) cuttersOf(n, model, mode, out);
      }
      return out;
    },
    idle: () => (pending ? new Promise((done) => waiters.push(done)) : Promise.resolve()),
  };
}

/** The evaluated mesh with scattered copies merged in (as many as fit MAX_INSTANCE_FACES). */
function withInstances(mesh, instances, refs) {
  const list = [mesh];
  let faces = faceCount(mesh);
  for (const inst of instances || []) {
    const src = refs?.[inst.node];
    const m = (Array.isArray(src) ? src[0] : src)?.mesh;
    if (!m) continue;
    for (let i = 0; i < inst.count; i++) {
      faces += faceCount(m);
      if (faces > MAX_INSTANCE_FACES) return concatMeshes(list);
      list.push(transformMesh(m, Array.from(inst.matrices.subarray(i * 16, i * 16 + 16))));
    }
  }
  return list.length > 1 ? concatMeshes(list) : mesh;
}
