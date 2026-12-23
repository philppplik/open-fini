// The edit-mode cage drawn over the edited object: edges, vertices, selected faces, marked edges and normals
// (docs/concepts/world-studio.md §4.8, §6.1). Part of the scene pass, so surfaces hide what is behind them (unless
// `through`), and marked as an overlay, so picking, captures and shading overrides skip it. Selected vertices are larger
// and selected edges thicker than the others, so the selection does not depend on color. WebGPU has no wide lines or
// points: both are instanced quads sized in screen pixels.
//
// Public API
//   createCage(THREE, scene) → cage
//     cage.setMesh(mesh, tris)                      kernel mesh and its triangles (edit/screen.js ▸ triangles)
//     cage.setSelection({ sel, mode, active, marks, normals })     bitsets; marks: show seams, sharp edges and creases;
//                                                   normals: length in meters or 0
//     cage.setPositions(positions)                  the same topology at new places (dragging)
//     cage.setMatrix(matrix) / cage.setThrough(on) / cage.setVisible(on)
//     cage.frame({ ortho, size, w, h })             per frame: the projection and the pane size in CSS pixels
//     cage.dispose()
import { topology, edgeFlag } from "../../engine/world/mesh/halfedge.js";
import { faceCenter, faceNormal } from "../../engine/world/mesh/mesh.js";
import { bsHas, bsIndices } from "../../engine/world/mesh/select.js";

const COLORS = { edge: 0x16161a, sel: 0xff8a00, active: 0xffffff, vert: 0x101014, seam: 0xff4d4d, sharp: 0x35c9ff, crease: 0xd16bff, normal: 0x59a6ff };
const PULL = 0.0016; // the cage is drawn this much closer to the eye than the surface it lies on

export function createCage(THREE, scene) {
  const { TSL } = THREE;
  const u = { ortho: TSL.uniform(0), size: TSL.uniform(1), view: TSL.uniform(new THREE.Vector2(1, 1)), blend: TSL.uniform(0) };
  const group = new THREE.Group();
  group.matrixAutoUpdate = false;
  group.userData.overlay = true;
  scene.add(group);

  /** View-space position moved toward the eye: along the view ray, so its place on screen does not change. */
  const pulled = (pos) => {
    const p = TSL.modelViewMatrix.mul(TSL.vec4(pos, 1)).xyz;
    return TSL.mix(p.mul(1 - PULL), p.add(TSL.vec3(0, 0, u.size.mul(PULL * 2))), u.ortho);
  };
  const clip = (p) => TSL.cameraProjectionMatrix.mul(TSL.vec4(p, 1));
  // brighter than the picture: the tone mapping of the whole pass would gray the colors out
  const rgbOf = (hex) => new THREE.Color(hex).multiplyScalar(1.6).toArray();
  const color = (hex) => TSL.vec3(...rgbOf(hex));
  const common = { transparent: true, depthWrite: false, side: THREE.DoubleSide };
  const materials = [];
  const make = (Type, extra = {}) => {
    const m = new Type({ ...common, ...extra });
    m.allowOverride = false;
    m.toneMapped = false;
    materials.push(m);
    return m;
  };
  const add = (obj, order) => {
    obj.userData.overlay = true;
    obj.frustumCulled = false;
    obj.renderOrder = order;
    group.add(obj);
    return obj;
  };

  // all edges, one pixel; in vertex mode they fade into the color of selected vertices
  const flag = TSL.attribute("flag", "float");
  const edgeMat = make(THREE.LineBasicNodeMaterial, { opacity: 0.75 });
  edgeMat.vertexNode = clip(pulled(TSL.positionGeometry));
  edgeMat.colorNode = TSL.mix(color(COLORS.edge), color(COLORS.sel), flag.min(1).mul(u.blend));
  const edges = add(new THREE.LineSegments(new THREE.BufferGeometry(), edgeMat), 10);

  // selected faces
  const faceMat = make(THREE.MeshBasicNodeMaterial, { opacity: 0.3 });
  faceMat.vertexNode = clip(pulled(TSL.positionGeometry));
  faceMat.colorNode = color(COLORS.sel);
  const faces = add(new THREE.Mesh(new THREE.BufferGeometry(), faceMat), 9);

  // selected and marked edges and normals: quads from a to b
  const quad = (x0) => {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(Float32Array.from([x0, -1, 0, 1, -1, 0, 1, 1, 0, x0, 1, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.instanceCount = 0;
    return g;
  };
  const wideMat = make(THREE.MeshBasicNodeMaterial);
  {
    const a = pulled(TSL.attribute("a", "vec3"));
    const b = pulled(TSL.attribute("b", "vec3"));
    // ends behind the eye move to just in front of it
    const near = TSL.float(-1e-3);
    const fix = (p, q) => TSL.select(p.z.greaterThan(near).and(u.ortho.lessThan(0.5)), TSL.mix(p, q, near.sub(p.z).div(q.z.sub(p.z)).clamp(0, 1)), p);
    const ca = clip(fix(a, b));
    const cb = clip(fix(b, a));
    const dir = cb.xy.div(cb.w).sub(ca.xy.div(ca.w)).mul(u.view).add(TSL.vec2(1e-6, 0)).normalize();
    const c = TSL.mix(ca, cb, TSL.positionGeometry.x);
    const off = TSL.vec2(dir.y.negate(), dir.x).mul(TSL.positionGeometry.y).mul(TSL.attribute("width", "float")).div(u.view).mul(c.w);
    wideMat.vertexNode = TSL.vec4(c.xy.add(off), c.z, c.w);
    wideMat.colorNode = TSL.attribute("tint", "vec3");
  }
  const wide = add(new THREE.Mesh(quad(0), wideMat), 11);

  // vertices: 5 px, selected 8 px
  const dotMat = make(THREE.MeshBasicNodeMaterial);
  {
    const f = TSL.attribute("flag", "float");
    const c = clip(pulled(TSL.attribute("at", "vec3")));
    const px = TSL.select(f.greaterThan(0.5), TSL.float(8), TSL.float(5));
    dotMat.vertexNode = TSL.vec4(c.xy.add(TSL.positionGeometry.xy.mul(px).div(u.view).mul(c.w)), c.z, c.w);
    dotMat.colorNode = TSL.select(f.greaterThan(1.5), color(COLORS.active), TSL.select(f.greaterThan(0.5), color(COLORS.sel), color(COLORS.vert)));
  }
  const dots = add(new THREE.Mesh(quad(-1), dotMat), 12);

  let mesh = null;
  let tris = null;
  let state = null;
  let pos = null; // shared by edges and faces
  let segs = null; // [vertex a, vertex b] per wide segment, or null for free segments (normals)
  let flags = null;

  function setGeometry(obj, g) {
    obj.geometry.dispose();
    obj.geometry = g;
  }

  function setMesh(next, triangles) {
    mesh = next;
    tris = triangles;
    const t = topology(mesh);
    pos = new THREE.BufferAttribute(mesh.positions.slice(), 3);
    flags = new THREE.BufferAttribute(new Float32Array(t.nv), 1);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", pos);
    g.setAttribute("flag", flags);
    g.setIndex(new THREE.BufferAttribute(t.edgeV, 1));
    setGeometry(edges, g);
    edges.visible = t.ne > 0;
    const d = quad(-1);
    d.setAttribute("at", new THREE.InstancedBufferAttribute(pos.array, 3));
    d.setAttribute("flag", new THREE.InstancedBufferAttribute(flags.array, 1));
    d.instanceCount = t.nv;
    setGeometry(dots, d);
  }

  function setSelection(next) {
    state = next;
    const { sel, mode, active } = state;
    const t = topology(mesh);
    for (let v = 0; v < t.nv; v++) flags.array[v] = bsHas(sel.v, v) ? 1 : 0;
    if (mode === "v" && active) flags.array[active.id] = 2;
    flags.needsUpdate = true;
    dots.geometry.attributes.flag.needsUpdate = true;
    dots.visible = mode === "v" && t.nv > 0;
    u.blend.value = mode === "v" ? 1 : 0;
    drawFaces(sel, mode);
    drawWide();
  }

  function drawFaces(sel, mode) {
    const n = tris.face.length;
    const idx = [];
    if (sel.f) for (let k = 0; k < n; k++) if (bsHas(sel.f, tris.face[k])) idx.push(tris.index[k * 3], tris.index[k * 3 + 1], tris.index[k * 3 + 2]);
    faces.visible = idx.length > 0;
    faceMat.opacity = mode === "f" ? 0.42 : 0.22;
    if (!idx.length) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", pos);
    g.setIndex(new THREE.BufferAttribute(Uint32Array.from(idx), 1));
    // the position buffer belongs to the edges: only the index of the old geometry goes
    faces.geometry.deleteAttribute("position");
    setGeometry(faces, g);
  }

  function drawWide() {
    const { sel, mode, active, marks, normals } = state;
    const t = topology(mesh);
    const width = [];
    const tint = [];
    const list = [];
    const rgb = Object.fromEntries(Object.entries(COLORS).map(([k, v]) => [k, rgbOf(v)]));
    const push = (e, w, c) => {
      list.push(t.edgeV[e * 2], t.edgeV[e * 2 + 1]);
      width.push(w);
      tint.push(...c);
    };
    if (marks) {
      for (const name of ["crease", "sharp", "seam"]) if (mesh[name].some((x) => x > 0)) for (let e = 0; e < t.ne; e++) if (edgeFlag(mesh, t, e, name) > 0) push(e, 4, rgb[name]);
    }
    if (mode === "e" && sel.e) for (const e of bsIndices(sel.e, t.ne)) push(e, active?.id === e ? 3.5 : 2.5, active?.id === e ? rgb.active : rgb.sel);
    if (mode === "f" && sel.f) {
      // the outline of the selected faces; the active face in white
      const face = active?.id ?? -1;
      for (const f of bsIndices(sel.f, t.nf)) for (let c = mesh.faceStart[f]; c < mesh.faceStart[f + 1]; c++) if (t.twin[c] < 0 || !bsHas(sel.f, t.cFace[t.twin[c]])) push(t.cEdge[c], 2, f === face ? rgb.active : rgb.sel);
    }
    const n = list.length / 2;
    const free = normals > 0 ? normalLines(sel, normals) : [];
    segs = { list: Uint32Array.from(list), free };
    const total = n + free.length / 6;
    for (let i = 0; i < free.length / 6; i++) {
      width.push(1.5);
      tint.push(...rgb.normal);
    }
    wide.visible = total > 0;
    if (!total) return;
    const g = quad(0);
    g.setAttribute("a", new THREE.InstancedBufferAttribute(new Float32Array(total * 3), 3));
    g.setAttribute("b", new THREE.InstancedBufferAttribute(new Float32Array(total * 3), 3));
    g.setAttribute("width", new THREE.InstancedBufferAttribute(Float32Array.from(width), 1));
    g.setAttribute("tint", new THREE.InstancedBufferAttribute(Float32Array.from(tint), 3));
    g.instanceCount = total;
    setGeometry(wide, g);
    placeWide();
  }

  function normalLines(sel, length) {
    const t = topology(mesh);
    const out = [];
    const m = { ...mesh, positions: pos.array };
    const some = sel.f?.some((x) => x);
    for (let f = 0; f < t.nf && out.length < 600000; f++) {
      if (some && !bsHas(sel.f, f)) continue;
      const c = faceCenter(m, f);
      const n = faceNormal(m, f);
      out.push(c[0], c[1], c[2], c[0] + n[0] * length, c[1] + n[1] * length, c[2] + n[2] * length);
    }
    return out;
  }

  function placeWide() {
    if (!wide.visible) return;
    const { a, b } = wide.geometry.attributes;
    const p = pos.array;
    const n = segs.list.length / 2;
    for (let i = 0; i < n; i++) {
      const va = segs.list[i * 2] * 3;
      const vb = segs.list[i * 2 + 1] * 3;
      for (let k = 0; k < 3; k++) {
        a.array[i * 3 + k] = p[va + k];
        b.array[i * 3 + k] = p[vb + k];
      }
    }
    for (let i = 0; i < segs.free.length / 6; i++)
      for (let k = 0; k < 3; k++) {
        a.array[(n + i) * 3 + k] = segs.free[i * 6 + k];
        b.array[(n + i) * 3 + k] = segs.free[i * 6 + 3 + k];
      }
    a.needsUpdate = b.needsUpdate = true;
  }

  return {
    setMesh,
    setSelection,
    setPositions(p) {
      pos.array.set(p);
      pos.needsUpdate = true;
      dots.geometry.attributes.at.needsUpdate = true;
      if (state?.normals > 0) segs.free = normalLines(state.sel, state.normals);
      placeWide();
    },
    setMatrix(m) {
      group.matrix.fromArray(m);
      group.updateMatrixWorld(true);
    },
    setThrough(on) {
      for (const m of materials) {
        if (m.depthTest === !on) continue;
        m.depthTest = !on;
        m.needsUpdate = true;
      }
    },
    setVisible(on) {
      group.visible = on;
    },
    frame({ ortho, size, w, h }) {
      u.ortho.value = ortho ? 1 : 0;
      u.size.value = size;
      u.view.value.set(w, h);
    },
    dispose() {
      scene.remove(group);
      for (const o of group.children) o.geometry.dispose();
      for (const m of materials) m.dispose();
    },
  };
}
