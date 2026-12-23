// The GPU side of the material algebra (docs/concepts/world-studio.md §7.3): the operations that the node library
// (engine/world/material/nodes) is written in, as three.js shading language (TSL) expressions. three.js turns them into
// WGSL or GLSL, so WebGPU and WebGL 2 get the same material. The CPU side is engine/world/material/cpu.js; both must
// give the same values (tests/world/render/gpu.test.js).
//
// Public API
//   createTsl(THREE, { texture(id) → THREE.Texture | null }) → O (see cpu.js), plus
//     O.uniform(value) → a uniform node; `.value` changes it without compiling
//     O.luts                 [{ key, gradient, texture }] lookup tables of the gradients used
//     O.dispose()
//   setUniform(node, value), rampTexture(THREE, gradient)
import { RAMP_SIZE, meshImage, rampTable } from "../../engine/world/material/cpu.js";

const shared = new WeakMap(); // THREE → Map of shader functions
const isNum = (v) => typeof v === "number";

/** A lookup texture of a gradient: linear color, half floats (they filter on every backend). */
export function rampTexture(THREE, g, texture = null) {
  const half = Uint16Array.from(rampTable(g), (v) => THREE.DataUtils.toHalfFloat(v));
  if (texture) {
    texture.image.data.set(half);
    texture.needsUpdate = true;
    return texture;
  }
  const t = new THREE.DataTexture(half, RAMP_SIZE, 1, THREE.RGBAFormat, THREE.HalfFloatType);
  t.magFilter = t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}
export function setUniform(node, value) {
  if (isNum(value)) node.value = value;
  else node.value.fromArray(value);
}

export function createTsl(THREE, { texture = () => null } = {}) {
  const T = THREE.TSL;
  if (!shared.has(THREE)) shared.set(THREE, new Map());
  const functions = shared.get(THREE);
  const owned = [];
  const luts = [];
  const node = (v) => (isNum(v) ? T.float(v) : v);
  const op = (name, js) => (a, b) => (isNum(a) && isNum(b) ? js(a, b) : T[name](node(a), node(b)));
  const fun = (name, js) => (a) => (isNum(a) ? js(a) : T[name](a));
  const many = (f) => (...list) => list.reduce((a, b) => f(a, b));
  const add = op("add", (a, b) => a + b);
  const sub = op("sub", (a, b) => a - b);
  const mul = op("mul", (a, b) => a * b);
  const div = op("div", (a, b) => a / b);
  const min = op("min", Math.min);
  const max = op("max", Math.max);
  const floor = fun("floor", Math.floor);
  const lt = (a, b) => (isNum(a) && isNum(b) ? +(a < b) : sub(1, T.step(node(b), node(a))));
  const mix = (a, b, t) => T.mix(node(a), node(b), node(t));
  const comp = (v, i) => (isNum(v) ? v : v["xyzw"[i]]);
  const shiftBy = (v, shift) => (shift === "x" ? v.add(T.dFdx(v)) : shift === "y" ? v.add(T.dFdy(v)) : v);
  const GEO = {
    uv: () => T.uv(),
    position: () => T.positionLocal,
    positionWorld: () => T.positionWorld,
    normal: () => T.normalLocal.normalize(),
    normalWorld: () => T.normalWorldGeometry,
    viewDir: () => T.positionViewDirection.transformDirection(T.cameraWorldMatrix),
    cameraDistance: () => T.positionView.length(),
    random: () => T.uniform(0.5).onObjectUpdate(({ object }) => object?.userData?.random ?? 0.5),
    vertexColor: () => T.vertexColor(),
    screen: () => T.screenUV,
  };
  const geo = new Map();

  const O = {
    backend: "gpu",
    luts,
    uniform(value) {
      if (isNum(value)) return T.uniform(value);
      const v = value.length === 2 ? new THREE.Vector2() : value.length === 4 ? new THREE.Vector4() : new THREE.Vector3();
      return T.uniform(v.fromArray(value));
    },
    vec: (...list) => T[`vec${list.length}`](...list),
    comp,
    add: many(add),
    sub,
    mul: many(mul),
    div,
    neg: (a) => mul(a, -1),
    min: many(min),
    max: many(max),
    mod: (a, b) => sub(a, mul(b, floor(div(a, b)))),
    pow: (a, b) => T.pow(T.max(node(a), 0), node(b)),
    abs: fun("abs", Math.abs),
    sign: fun("sign", Math.sign),
    floor,
    ceil: fun("ceil", Math.ceil),
    fract: fun("fract", (a) => a - Math.floor(a)),
    sqrt: (a) => (isNum(a) ? Math.sqrt(Math.max(0, a)) : T.sqrt(T.max(a, 0))),
    exp: fun("exp", Math.exp),
    log: (a) => T.log(T.max(node(a), 1e-20)),
    sin: fun("sin", Math.sin),
    cos: fun("cos", Math.cos),
    atan2: (a, b) => T.atan(node(a), node(b)),
    sat: (a) => (isNum(a) ? Math.min(1, Math.max(0, a)) : T.clamp(a, 0, 1)),
    clamp: (a, lo, hi) => T.clamp(node(a), node(lo), node(hi)),
    mix,
    smoothstep(a, b, x) {
      const t = T.clamp(div(sub(node(x), a), sub(b, a)), 0, 1);
      return t.mul(t).mul(sub(3, t.mul(2)));
    },
    lt,
    select: (c, a, b) => mix(b, a, c),
    dot: (a, b) => T.dot(node(a), node(b)),
    length: (a) => T.length(node(a)),
    normalize: (a) => T.normalize(a),
    cross: (a, b) => T.cross(a, b),
    hash(p) {
      if (!functions.has("pcg3")) {
        functions.set(
          "pcg3",
          T.Fn(([q]) => {
            const v = T.uvec3(T.ivec3(q)).mul(T.uint(1664525)).add(T.uint(1013904223)).toVar();
            v.x.addAssign(v.y.mul(v.z));
            v.y.addAssign(v.z.mul(v.x));
            v.z.addAssign(v.x.mul(v.y));
            v.assign(v.bitXor(v.shiftRight(T.uvec3(16))));
            v.x.addAssign(v.y.mul(v.z));
            v.y.addAssign(v.z.mul(v.x));
            v.z.addAssign(v.x.mul(v.y));
            return T.vec3(v.shiftRight(T.uvec3(8))).div(16777216);
          }).setLayout({ name: "world_hash", type: "vec3", inputs: [{ name: "q", type: "vec3" }] })
        );
      }
      return functions.get("pcg3")(p);
    },
    fn(name, inputs, output, body) {
      if (!functions.has(name)) {
        const f = T.Fn((args) => node(body(...args))).setLayout({ name: `world_${name}`, type: output, inputs: Object.entries(inputs).map(([n, type]) => ({ name: n, type })) });
        functions.set(name, f);
      }
      return (...args) => functions.get(name)(...args.map(node));
    },
    loop(n, state, body) {
      const vars = state.map((v) => node(v).toVar());
      T.Loop({ start: T.int(0), end: isNum(n) ? T.int(n) : T.int(T.round(n)), type: "int", condition: "<" }, ({ i }) => {
        const next = body(T.float(i), ...vars).map((v) => node(v).toVar());
        vars.forEach((v, k) => v.assign(next[k]));
      });
      return vars;
    },
    image(id, uv) {
      const t = texture(id);
      return t ? T.texture(t, uv) : null;
    },
    ramp(g, t, key) {
      let lut = luts.find((l) => l.key === key);
      if (!lut) {
        lut = { key, gradient: g, texture: rampTexture(THREE, g) };
        luts.push(lut);
        owned.push(lut.texture);
      }
      return T.texture(lut.texture, T.vec2(node(t), 0.5));
    },
    meshGradient(g, uv, key) {
      let lut = luts.find((l) => l.key === key);
      if (!lut) {
        const img = meshImage(g);
        const t = new THREE.DataTexture(new Uint8Array(img.data), img.width, img.height, THREE.RGBAFormat);
        t.colorSpace = THREE.SRGBColorSpace;
        t.magFilter = t.minFilter = THREE.LinearFilter;
        t.needsUpdate = true;
        lut = { key, mesh: g, texture: t };
        luts.push(lut);
        owned.push(t);
      }
      return T.texture(lut.texture, uv);
    },
    geo(name, shift) {
      const key = name + (shift || "");
      if (!geo.has(key)) {
        const base = GEO[name] ? GEO[name]() : /^uv[1-7]$/.test(name) ? T.uv(Number(name[2])) : T.float(0);
        // the neighbors of bump mapping are one pixel to the side
        geo.set(key, shift && /^(uv\d?|position|positionWorld)$/.test(name) ? shiftBy(base, shift) : base);
      }
      return geo.get(key);
    },
    // Normals are view-space vectors here. Tangents come from the change of the UV map over the pixel; `y` points up in
    // the image, against v.
    normalMap(rgb, strength) {
      const N = T.normalView;
      const [q0, q1, s0, s1] = [T.dFdx(T.positionView), T.dFdy(T.positionView), T.dFdx(T.uv()), T.dFdy(T.uv())];
      const a = T.cross(q1, N);
      const b = T.cross(N, q0);
      const t = a.mul(s0.x).add(b.mul(s1.x));
      const u = a.mul(s0.y).add(b.mul(s1.y));
      const size = T.max(T.dot(t, t), T.dot(u, u));
      // the sign of the area keeps the directions right where the image is mirrored or the back is seen
      const side = T.sign(T.dot(q0, a));
      const k = side.div(T.sqrt(T.max(size, 1e-20)));
      const n = rgb.xyz.mul(2).sub(1);
      return T.normalize(t.mul(k).mul(n.x.mul(strength)).sub(u.mul(k).mul(n.y.mul(strength))).add(N.mul(n.z)));
    },
    /** Bump mapping of unparametrized surfaces (Mikkelsen 2010): no UV map needed, the height is in meters. */
    bump(height, strength, distance) {
      const N = T.normalView;
      const h = node(height(null));
      const k = mul(strength, distance);
      const [dx, dy] = [T.dFdx(T.positionView), T.dFdy(T.positionView)];
      const r1 = T.cross(dy, N);
      const r2 = T.cross(N, dx);
      const det = T.dot(dx, r1);
      const grad = T.sign(det).mul(r1.mul(sub(height("x"), h)).add(r2.mul(sub(height("y"), h)))).mul(k);
      return T.normalize(T.max(T.abs(det), 1e-20).mul(N).sub(grad));
    },
    normalMix: (a, b, t) => T.normalize(mix(a, b, t)),
    dispose() {
      for (const t of owned) t.dispose();
    },
  };
  return O;
}
