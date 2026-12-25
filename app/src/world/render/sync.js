// Model revision → three.js scene graph (docs/concepts/world-studio.md §4.1). The model is the truth; this is a
// projection with keyed, incremental updates.
//
// `apply(model, sceneId)` compares the new revision with the last one by identity (ops.js shares unchanged parts), so
// an unchanged node keeps its three.js object untouched; a changed node is updated in place (transform, visibility,
// light and camera parameters, geometry, material slots) or recreated when its type changed; removed nodes are
// detached and their geometries and materials released. Geometries are shared by content (mesh hash) and
// reference-counted; materials go through materials.js's cache. `stats()` reports what is held for the GPU memory
// meter (§17.2). `rebuild(model)` drops everything and projects again (after a device or context loss).
//
// Geometry: a mesh node's body (model.meshes[id].body, OFWM) is decoded and triangulated (engine/world/drawable.js).
// Primitives, text, shapes and nodes with modifiers need the kernel's evaluated mesh: pass `geometry(node, model) →
// MeshData | null` (world/evaluate.js in the studio; without it such nodes are empty groups, and mesh bodies show
// without their modifiers). `invalidate(ids)` makes the next `apply` ask the resolver again, for results that arrive
// later. `live(node) → MeshData | null` replaces a node's stored mesh while it is edited. Instances share the geometry of the node they show.
//
// Public API
//   createSync(THREE, { geometry?, live?, texture?, settings? }) → {
//     root: THREE.Group, apply(model, sceneId), rebuild(model, sceneId), invalidate(ids), objectFor(id), idOf(object),
//     prepare(model, sceneId, onStep(done, total)) → Promise<release()>   builds the geometries and materials of a scene in
//                                     short slices, so the page stays alive; `apply` then finds them. Call release() after it.
//     moveGeometry(mesh, positions)   new vertex positions for a MeshData of the resolver, in place (dragging)
//     camera(aspect) → THREE.Camera | null (the scene camera), stats(), dispose() }
//   lightIntensity(light) → the three.js intensity of a model light (physical units, glTF's KHR_lights_punctual)
import { readBody } from "../../engine/world/mesh-body.js";
import { drawable, refreshDrawable } from "../../engine/world/drawable.js";
import { imagesOf, objectRandom } from "../../engine/world/material/graph.js";
import { createMaterialCache } from "./materials.js";

const RAD = Math.PI / 180;
const SLICE = 24; // ms of work between two breaths of the page
let ltcReady = false;
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** three.js intensity of a model light: lux for sun and hemisphere, candela (lm / 4π) for point and spot, nits for area. */
export function lightIntensity(light) {
  const power = Number.isFinite(light?.power) ? Math.max(0, light.power) : 0;
  switch (light?.kind) {
    case "point":
    case "spot":
      return light.unit === "W" ? (power * 683) / (4 * Math.PI) : power / (4 * Math.PI);
    case "area": {
      const [w, h] = Array.isArray(light.size) ? light.size : [1, 1];
      const lm = light.unit === "lm" ? power : power * 683;
      return lm / (Math.PI * Math.max(1e-4, w * h));
    }
    default:
      return power;
  }
}

/**
 * @param {any} THREE
 * @param {{ geometry?: (node: object, model: object) => object|null, live?: (node: object) => object|null, texture?: (id: string) => any, settings?: object }} [o]
 */
export function createSync(THREE, o = {}) {
  const root = new THREE.Group();
  root.name = "world";
  const recs = new Map(); // node id → { node, obj, geomKey, matList, meshEntry, matEntries }
  const geoms = new Map(); // key → { geometry, refs, bytes, triangles }
  const bodies = new WeakMap(); // body bytes → MeshData
  const resolved = new WeakMap(); // MeshData from the resolver → key
  let resolvedSeq = 0;
  const mats = createMaterialCache(THREE, { texture: o.texture ? (id) => o.texture(id, model) : undefined });
  let model = null;
  let sceneId = null;
  let settings = o.settings || { shadows: { res: 2048, cascades: 1, kind: "pcf", soft: 1 } };

  // ------------------------------------------------------------------ geometry

  function meshDataOf(node) {
    if (o.geometry && Array.isArray(node.mods) && node.mods.length) {
      const e = resolvedData(o.geometry(node, model));
      if (e) return e;
    }
    const live = o.live?.(node);
    if (live) return resolvedData(live);
    if (typeof node.mesh === "string") {
      const entry = model.meshes?.[node.mesh];
      if (entry?.body instanceof Uint8Array) {
        let m = bodies.get(entry.body);
        if (!m) bodies.set(entry.body, (m = readBody(entry.body)));
        return { key: entry.hash || `body:${node.mesh}`, mesh: m };
      }
      return null;
    }
    return resolvedData(o.geometry ? o.geometry(node, model) : null);
  }

  function resolvedData(m) {
    if (!m) return null;
    let key = resolved.get(m);
    if (!key) resolved.set(m, (key = `eval:${++resolvedSeq}`));
    return { key, mesh: m };
  }

  function acquireGeometry(src) {
    let g = geoms.get(src.key);
    if (!g) {
      const d = drawable(src.mesh);
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(d.positions, 3));
      geometry.setAttribute("normal", new THREE.BufferAttribute(d.normals, 3));
      if (d.uvs) geometry.setAttribute("uv", new THREE.BufferAttribute(d.uvs, 2));
      if (d.colors) geometry.setAttribute("color", new THREE.BufferAttribute(d.colors, 4));
      geometry.setIndex(new THREE.BufferAttribute(d.index, 1));
      for (const gr of d.groups) geometry.addGroup(gr.start, gr.count, gr.mat);
      geometry.computeBoundingSphere();
      const bytes = d.positions.byteLength + d.normals.byteLength + (d.uvs?.byteLength || 0) + (d.colors?.byteLength || 0) + d.index.byteLength;
      g = { geometry, drawable: d, refs: 0, bytes, triangles: d.triangles, groups: d.groups.length ? Math.max(...d.groups.map((x) => x.mat)) + 1 : 1 };
      geoms.set(src.key, g);
    }
    g.refs++;
    return g;
  }

  function releaseGeometry(key) {
    const g = key && geoms.get(key);
    if (!g || --g.refs > 0) return;
    geoms.delete(key);
    g.geometry.dispose();
  }

  // ------------------------------------------------------------------ objects

  function makeObject(node) {
    let obj;
    switch (node.type) {
      case "light":
        obj = makeLight(node.light || {});
        break;
      case "camera":
        obj = node.cam?.kind === "ortho" ? new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 1000) : new THREE.PerspectiveCamera(40, 1, 0.1, 1000);
        break;
      case "mesh":
      case "instance":
      case "text3d":
      case "shape3d":
        obj = new THREE.Mesh(new THREE.BufferGeometry(), []);
        obj.visible = false;
        break;
      default:
        obj = new THREE.Group();
    }
    obj.userData.worldId = node.id;
    obj.userData.random = objectRandom(node.id);
    obj.matrixAutoUpdate = true;
    return obj;
  }

  function makeLight(l) {
    switch (l.kind) {
      case "dir":
      case "spot": {
        const light = l.kind === "dir" ? new THREE.DirectionalLight() : new THREE.SpotLight();
        light.position.set(0, 0, 0);
        light.target.position.set(0, 0, -1); // lights shine down −Z (glTF)
        light.add(light.target);
        return light;
      }
      case "area":
        if (!ltcReady && THREE.RectAreaLightNode?.setLTC && THREE.RectAreaLightTexturesLib) {
          THREE.RectAreaLightNode.setLTC(THREE.RectAreaLightTexturesLib.init()); // area light lookup tables, once
          ltcReady = true;
        }
        return new THREE.RectAreaLight();
      case "hemi":
        return new THREE.HemisphereLight();
      default:
        return new THREE.PointLight();
    }
  }

  function updateLight(obj, l) {
    obj.color?.set(l.color || "#ffffff");
    obj.intensity = lightIntensity(l);
    if (l.kind === "hemi") obj.groundColor?.set(l.ground || "#444444");
    if (l.kind === "point" || l.kind === "spot") {
      obj.distance = Number.isFinite(l.range) ? l.range : 0;
      obj.decay = 2;
    }
    if (l.kind === "spot") {
      obj.angle = Math.min(89, Math.max(1, Number.isFinite(l.cone) ? l.cone : 30)) * RAD;
      obj.penumbra = Math.min(1, Math.max(0, l.penumbra ?? 0.2));
    }
    if (l.kind === "area") {
      const [w, h] = Array.isArray(l.size) ? l.size : [1, 1];
      obj.width = w;
      obj.height = h;
    }
    if (!obj.shadow) return;
    const sh = isObj(l.shadow) ? l.shadow : {};
    obj.castShadow = sh.on !== false && settings.shadows.kind !== "off";
    const res = Math.min(Number.isInteger(sh.res) ? sh.res : 2048, settings.shadows.res);
    if (obj.shadow.mapSize.x !== res) {
      obj.shadow.mapSize.set(res, res);
      obj.shadow.map?.dispose();
      obj.shadow.map = null;
    }
    obj.shadow.bias = Number.isFinite(sh.bias) ? sh.bias : -0.0001;
    obj.shadow.normalBias = Number.isFinite(sh.normalBias) ? sh.normalBias : 0.02;
    obj.shadow.radius = settings.shadows.kind === "hard" ? 0 : Math.max(0, (sh.soft ?? 1) * settings.shadows.soft * 3);
    if (l.kind === "dir") {
      const cam = obj.shadow.camera;
      cam.left = cam.bottom = -10;
      cam.right = cam.top = 10;
      cam.near = 0.1;
      cam.far = 200;
      cam.updateProjectionMatrix();
      const cascades = settings.shadows.cascades;
      if (cascades > 1 && THREE.CSMShadowNode && !obj.shadow.shadowNode) obj.shadow.shadowNode = new THREE.CSMShadowNode(obj, { cascades, maxFar: 100, mode: "practical" });
      else if (cascades <= 1 && obj.shadow.shadowNode) obj.shadow.shadowNode = null;
    }
  }

  function updateCamera(obj, c = {}) {
    obj.near = Number.isFinite(c.near) && c.near > 0 ? c.near : 0.1;
    obj.far = Number.isFinite(c.far) && c.far > obj.near ? c.far : 1000;
    if (obj.isPerspectiveCamera) {
      obj.fov = Number.isFinite(c.fov) ? c.fov : 39.6;
      obj.filmGauge = Number.isFinite(c.sensor) ? c.sensor : 36;
    } else obj.userData.size = Number.isFinite(c.size) ? c.size : 2;
    obj.updateProjectionMatrix();
  }

  function setTransform(obj, xf) {
    const x = isObj(xf) ? xf : {};
    const p = Array.isArray(x.p) ? x.p : [0, 0, 0];
    const s = Array.isArray(x.s) ? x.s : [1, 1, 1];
    obj.position.set(p[0], p[1], p[2]);
    obj.scale.set(s[0], s[1], s[2]);
    if (Array.isArray(x.q) && x.q.length === 4) obj.quaternion.set(x.q[0], x.q[1], x.q[2], x.q[3]);
    else {
      const r = Array.isArray(x.r) ? x.r : [0, 0, 0];
      obj.rotation.set(r[0] * RAD, r[1] * RAD, r[2] * RAD, /^[XYZ]{3}$/.test(x.ro) ? x.ro : "XYZ");
    }
  }

  function setGeometry(rec, node) {
    const src = node.type === "instance" ? model.nodes?.[node.of] : node;
    const data = src && src.type !== "instance" ? meshDataOf(src) : null;
    const key = data?.key || null;
    if (key !== rec.geomKey) {
      const g = data ? acquireGeometry(data) : null;
      releaseGeometry(rec.geomKey);
      rec.geomKey = key;
      rec.obj.geometry = g ? g.geometry : new THREE.BufferGeometry();
      rec.slots = g ? g.groups : 1;
    }
    rec.meshEntry = typeof src?.mesh === "string" ? model.meshes?.[src.mesh] : null;
    // material slots: the node's own, an instance's overrides, else the source's
    const ids = Array.isArray(node.mats) && node.mats.length ? node.mats : Array.isArray(src?.mats) ? src.mats : [];
    const entries = Array.from({ length: Math.max(1, rec.slots || 1) }, (_, i) => model.materials?.[ids[i] ?? ids[0]] || null);
    if (!rec.matEntries || entries.some((e, i) => e !== rec.matEntries[i]) || entries.length !== rec.matEntries.length) {
      const next = entries.map((e) => mats.acquire(e));
      for (const m of rec.matList || []) mats.release(m);
      rec.matList = next;
      rec.matEntries = entries;
      rec.obj.material = next.length === 1 ? next[0] : next;
    }
    const shadow = isObj(node.shadow) ? node.shadow : {};
    rec.obj.castShadow = shadow.cast !== false;
    rec.obj.receiveShadow = shadow.receive !== false;
    rec.obj.visible = !!key && node.visible !== false;
    rec.source = src || null;
  }

  function remove(id) {
    const rec = recs.get(id);
    if (!rec) return;
    rec.obj.removeFromParent();
    releaseGeometry(rec.geomKey);
    for (const m of rec.matList || []) mats.release(m);
    if (rec.obj.shadow?.map) rec.obj.shadow.map.dispose();
    rec.obj.shadow?.shadowNode?.dispose?.(); // cascades add helper objects next to the light
    rec.obj.dispose?.();
    recs.delete(id);
  }

  /** Materials that read one of these textures are built again at the next `apply`. */
  function refreshTextures(ids) {
    if (!ids.length) return;
    const uses = (entry) => imagesOf(entry).some((id) => ids.includes(id));
    mats.forget(uses);
    for (const rec of recs.values())
      if (rec.matEntries?.some((e) => e && uses(e))) {
        rec.matEntries = null;
        rec.stale = true;
      }
  }

  async function prepare(next, sid, onStep = () => {}) {
    model ||= next;
    const list = Object.values(next.nodes || {}).filter((n) => n?.scene === sid && ["mesh", "text3d", "shape3d"].includes(n.type) && !recs.has(n.id));
    const keys = [];
    const held = [];
    let slice = performance.now();
    for (let i = 0; i < list.length && model === next; i++) {
      const data = meshDataOf(list[i]);
      if (data) {
        acquireGeometry(data);
        keys.push(data.key);
      }
      for (const id of list[i].mats || []) if (next.materials?.[id]) held.push(mats.acquire(next.materials[id]));
      if (performance.now() - slice < SLICE) continue;
      onStep(i + 1, list.length);
      await new Promise((r) => setTimeout(r));
      slice = performance.now();
    }
    return () => {
      keys.forEach(releaseGeometry);
      held.forEach((m) => mats.release(m));
    };
  }

  /** Projects a model revision of one scene. */
  function apply(next, sid) {
    const before = model;
    model = next;
    if (before && (before.textures !== next.textures || before.media !== next.media)) {
      const same = (id) => before.textures?.[id] === next.textures?.[id] && before.media?.[next.textures?.[id]?.media] === next.media?.[next.textures?.[id]?.media];
      refreshTextures([...new Set([...Object.keys(before.textures || {}), ...Object.keys(next.textures || {})])].filter((id) => !same(id)));
    }
    sceneId = sid || Object.keys(next.scenes || {})[0];
    const nodes = isObj(next.nodes) ? next.nodes : {};
    const live = new Set();
    for (const id of Object.keys(nodes)) {
      const node = nodes[id];
      if (!isObj(node) || node.scene !== sceneId) continue;
      live.add(id);
      let rec = recs.get(id);
      if (rec && rec.node.type !== node.type) {
        remove(id);
        rec = null;
      }
      if (!rec) {
        rec = { node: null, obj: makeObject(node), geomKey: null, matList: null, matEntries: null };
        recs.set(id, rec);
      }
      const geometric = rec.obj.isMesh;
      const src = node.type === "instance" ? nodes[node.of] : node;
      const deps = geometric && (rec.source !== src || (typeof src?.mesh === "string" && next.meshes?.[src.mesh] !== rec.meshEntry) || (rec.matEntries || []).some((e, i) => e && e !== next.materials?.[e.id]));
      if (rec.node === node && !deps && !rec.stale) continue;
      rec.stale = false;
      setTransform(rec.obj, node.xf);
      rec.obj.name = typeof node.name === "string" ? node.name : "";
      if (geometric) setGeometry(rec, node);
      else rec.obj.visible = node.visible !== false;
      if (node.type === "light") updateLight(rec.obj, node.light || {});
      if (node.type === "camera") updateCamera(rec.obj, node.cam || {});
      rec.node = node;
    }
    for (const id of [...recs.keys()]) if (!live.has(id)) remove(id);
    // hierarchy
    for (const [id, rec] of recs) {
      const parent = rec.node.parent != null ? recs.get(rec.node.parent)?.obj : root;
      if (rec.obj.parent !== (parent || root)) (parent || root).add(rec.obj);
      void id;
    }
    // cameras that track a target
    root.updateMatrixWorld(true);
    for (const rec of recs.values()) {
      const t = rec.node.type === "camera" && rec.node.track?.target ? recs.get(rec.node.track.target)?.obj : null;
      if (!t) continue;
      const up = Array.isArray(rec.node.track.up) ? rec.node.track.up : [0, 1, 0];
      rec.obj.up.set(up[0], up[1], up[2]);
      rec.obj.lookAt(new THREE.Vector3().setFromMatrixPosition(t.matrixWorld));
    }
    return root;
  }

  return {
    root,
    apply,
    prepare,
    rebuild(next, sid) {
      for (const id of [...recs.keys()]) remove(id);
      return apply(next, sid);
    },
    invalidate(ids) {
      const set = new Set(ids);
      for (const [id, rec] of recs) if (set.has(id) || (rec.node?.type === "instance" && set.has(rec.node.of))) rec.stale = true;
    },
    refreshTextures,
    /** What the materials of the scene could not show: { [materialId]: problem[] } */
    problems: () => mats.problems(),
    setSettings(s) {
      settings = s;
      for (const rec of recs.values()) if (rec.node.type === "light") updateLight(rec.obj, rec.node.light || {});
    },
    moveGeometry(mesh, positions) {
      const g = geoms.get(resolved.get(mesh));
      if (!g) return;
      refreshDrawable(g.drawable, mesh, positions);
      g.geometry.attributes.position.needsUpdate = g.geometry.attributes.normal.needsUpdate = true;
      g.geometry.computeBoundingSphere();
    },
    objectFor: (id) => recs.get(id)?.obj || null,
    idOf(object) {
      for (let o2 = object; o2; o2 = o2.parent) if (o2.userData?.worldId) return o2.userData.worldId;
      return null;
    },
    camera(aspect = 1) {
      const id = model?.scenes?.[sceneId]?.camera;
      const cam = id ? recs.get(id)?.obj : null;
      if (!cam) return null;
      if (cam.isPerspectiveCamera) cam.aspect = aspect;
      else {
        const h = (cam.userData.size || 2) / 2;
        Object.assign(cam, { left: -h * aspect, right: h * aspect, top: h, bottom: -h });
      }
      cam.updateProjectionMatrix();
      return cam;
    },
    stats() {
      let geometryBytes = 0;
      let triangles = 0;
      for (const g of geoms.values()) geometryBytes += g.bytes;
      for (const rec of recs.values()) if (rec.geomKey && rec.obj.visible) triangles += geoms.get(rec.geomKey)?.triangles || 0;
      return { objects: recs.size, geometries: geoms.size, geometryBytes, materials: mats.size, compiled: mats.compiled, triangles };
    },
    dispose() {
      for (const id of [...recs.keys()]) remove(id);
      mats.dispose();
    },
  };
}
