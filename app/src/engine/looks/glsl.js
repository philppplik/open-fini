// The WebGL 2 side of the node algebra (docs/concepts/creative-lab.md ▸ One look): the operations the node library
// (engine/world/material/nodes) is written in, as plain GLSL ES 3.00 text. Pure: no DOM, no GPU, no three.js, so Pixel,
// Vector and Proto can run a look without loading World's renderer. engine/world/material/cpu.js is the reference;
// tests/looks/gpu.test.js compares both.
//
// A value is a JavaScript number (known while the shader is written, folded away) or { v: GLSL expression, n: components }.
// Every operation writes one line `floatN tK = …;`, so an expression that is used twice is calculated once. The text
// comes only from the templates below and from checked numbers; nothing of a document is ever pasted into it.
//
// Public API
//   createGlsl({ image?(ref) → { name, linear } | null }) → O (see cpu.js), plus
//     O.uniform(value) → a uniform of the shader, O.uniforms [{ name, n, value }] in order
//     O.luts           [{ name, key, gradient | mesh }] lookup textures the runner must bind
//     O.shader(outputs) → the fragment shader; outputs: values with 4 components, one per target
//   literal(number) → GLSL float
import { MESH_IMAGE, RAMP_SIZE } from "../world/material/cpu.js";

const isNum = (v) => typeof v === "number";
const TYPE = ["", "float", "vec2", "vec3", "vec4"];

/** A finite number as a GLSL float constant. */
export function literal(x) {
  if (!Number.isFinite(x)) return x > 0 ? "3.0e38" : x < 0 ? "-3.0e38" : "0.0";
  const s = String(Math.fround(x));
  return /[.e]/.test(s) ? (s.includes(".") ? s : s.replace("e", ".0e")) : `${s}.0`;
}

const HASH = `vec3 ofHash(vec3 q) {
  uvec3 v = uvec3(ivec3(q)) * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return vec3(v >> 8u) / 16777216.0;
}`;

export function createGlsl({ image = () => null } = {}) {
  const uniforms = [];
  const luts = [];
  const functions = new Map(); // name → { text, output }
  const samplers = new Map(); // GLSL name of a picture → true
  const geometry = new Map();
  let lines = [];
  let count = 0;
  let usesHash = false;

  const size = (v) => (isNum(v) ? 1 : Array.isArray(v) ? v.length : v.n);
  /** GLSL text of a value; a list of components becomes a vector. */
  const text = (v) => (isNum(v) ? literal(v) : Array.isArray(v) ? `vec${v.length}(${v.map(text).join(", ")})` : v.v);
  const wide = (v, n) => (size(v) === n || n === 1 ? text(v) : `vec${n}(${text(v)})`);
  const put = (n, expr) => {
    const name = `t${count++}`;
    lines.push(`${TYPE[n]} ${name} = ${expr};`);
    return { v: name, n };
  };
  const known = (...list) => list.every(isNum);
  const op = (sign, js) => (a, b) => {
    if (known(a, b)) return js(a, b);
    return put(Math.max(size(a), size(b)), `${text(a)} ${sign} ${text(b)}`);
  };
  const call = (name, js) => (...list) => {
    if (known(...list)) return js(...list);
    const n = Math.max(...list.map(size));
    return put(n, `${name}(${list.map((v) => wide(v, n)).join(", ")})`);
  };
  const many = (f) => (...list) => list.reduce((a, b) => f(a, b));
  const add = op("+", (a, b) => a + b);
  const sub = op("-", (a, b) => a - b);
  const mul = op("*", (a, b) => a * b);
  const div = op("/", (a, b) => a / b);
  const min = call("min", Math.min);
  const max = call("max", Math.max);
  const floor = call("floor", Math.floor);
  const mix = call("mix", (a, b, t) => a + (b - a) * t);
  const clamp = call("clamp", (a, lo, hi) => Math.min(hi, Math.max(lo, a)));
  const comp = (v, i) => (isNum(v) ? v : Array.isArray(v) ? v[i] : v.n === 1 ? v : { v: `${v.v}.${"xyzw"[i]}`, n: 1 });
  const lt = (a, b) => {
    if (known(a, b)) return +(a < b);
    const n = Math.max(size(a), size(b));
    return put(n, n === 1 ? `${text(a)} < ${text(b)} ? 1.0 : 0.0` : `${TYPE[n]}(lessThan(${wide(a, n)}, ${wide(b, n)}))`);
  };
  /** One statement list of its own (a function or a loop body). */
  const scope = (fn) => {
    const outer = lines;
    lines = [];
    try {
      const value = fn();
      return { value, lines };
    } finally {
      lines = outer;
    }
  };
  const table = (key, make) => {
    let l = luts.find((x) => x.key === key);
    if (!l) luts.push((l = { name: `lut${luts.length}`, key, ...make() }));
    return l;
  };

  const O = {
    backend: "glsl",
    uniforms,
    luts,
    uniform(value) {
      const n = size(value);
      const name = `u${uniforms.length}`;
      uniforms.push({ name, n, value });
      return { v: name, n };
    },
    vec: (...list) => (known(...list) ? list : put(list.length, text(list))),
    comp,
    add: many(add),
    sub,
    mul: many(mul),
    div,
    neg: (a) => mul(a, -1),
    min: many(min),
    max: many(max),
    mod: (a, b) => sub(a, mul(b, floor(div(a, b)))),
    pow: (a, b) => call("pow", (x, y) => (x <= 0 ? 0 : Math.pow(x, y)))(max(a, 0), b),
    abs: call("abs", Math.abs),
    sign: call("sign", Math.sign),
    floor,
    ceil: call("ceil", Math.ceil),
    fract: call("fract", (a) => a - Math.floor(a)),
    sqrt: (a) => call("sqrt", Math.sqrt)(max(a, 0)),
    exp: call("exp", Math.exp),
    log: (a) => call("log", Math.log)(max(a, 1e-20)),
    sin: call("sin", Math.sin),
    cos: call("cos", Math.cos),
    atan2: call("atan", Math.atan2),
    sat: (a) => clamp(a, 0, 1),
    clamp,
    mix,
    smoothstep(a, b, x) {
      const t = clamp(div(sub(x, a), sub(b, a)), 0, 1);
      return mul(mul(t, t), sub(3, mul(2, t)));
    },
    lt,
    select: (c, a, b) => mix(b, a, c),
    dot(a, b) {
      const n = Math.max(size(a), size(b));
      return n === 1 ? mul(a, b) : put(1, `dot(${wide(a, n)}, ${wide(b, n)})`);
    },
    length: (a) => (size(a) === 1 ? O.abs(a) : put(1, `length(${text(a)})`)),
    normalize: (a) => div(a, max(O.length(a), 1e-20)),
    cross: (a, b) => put(3, `cross(${text(a)}, ${text(b)})`),
    hash(p) {
      usesHash = true;
      return put(3, `ofHash(${text(p)})`);
    },
    fn(name, inputs, output, body) {
      const id = `of_${name.replace(/[^a-zA-Z0-9_]/g, "_")}`;
      const n = TYPE.indexOf(output);
      const list = Object.entries(inputs);
      return (...args) => {
        if (!functions.has(id)) {
          const params = list.map(([key, type]) => ({ v: `p_${key}`, n: TYPE.indexOf(type) }));
          const made = scope(() => text(body(...params)));
          functions.set(id, `${output} ${id}(${params.map((p) => `${TYPE[p.n]} ${p.v}`).join(", ")}) {\n${made.lines.join("\n")}\nreturn ${made.value};\n}`);
        }
        return put(n, `${id}(${args.map((a, k) => wide(a, TYPE.indexOf(list[k][1]))).join(", ")})`);
      };
    },
    /** A real loop; at most 64 rounds, whatever the document asks for. */
    loop(n, state, body) {
      const vars = state.map((v) => {
        const name = `t${count++}`;
        lines.push(`${TYPE[size(v)]} ${name} = ${text(v)};`);
        return { v: name, n: size(v) };
      });
      const k = `k${count++}`;
      const end = isNum(n) ? String(Math.min(64, Math.max(0, Math.round(n)))) : `min(64, int(floor(${text(n)} + 0.5)))`;
      const made = scope(() => {
        const next = body({ v: `float(${k})`, n: 1 }, ...vars).map((v, i) => put(vars[i].n, wide(v, vars[i].n)));
        next.forEach((v, i) => lines.push(`${vars[i].v} = ${v.v};`));
      });
      lines.push(`for (int ${k} = 0; ${k} < ${end}; ${k}++) {`, ...made.lines, "}");
      return vars;
    },
    /** A picture of an earlier pass: linear light, premultiplied (looks/nodes.js undoes that). */
    image(ref, uv) {
      const img = image(ref);
      if (!img) return null;
      samplers.set(img.name, true);
      return put(4, `textureLod(${img.name}, ${text(uv)}, 0.0)`);
    },
    ramp(g, t, key) {
      const l = table(key, () => ({ gradient: g, size: RAMP_SIZE }));
      return put(4, `textureLod(${l.name}, vec2(${text(t)}, 0.5), 0.0)`);
    },
    meshGradient(g, uv, key) {
      const l = table(key, () => ({ mesh: g, size: MESH_IMAGE }));
      return put(4, `textureLod(${l.name}, ${text(uv)}, 0.0)`);
    },
    geo(name, shift) {
      const key = name + (shift || "");
      if (!geometry.has(key)) {
        if (name === "uv") geometry.set(key, { v: "gUv", n: 2 });
        else if (name === "position") geometry.set(key, { v: "gObject", n: 3 });
        else if (name === "positionWorld") geometry.set(key, { v: "gPage", n: 3 });
        else if (name === "screen") geometry.set(key, { v: "gUv", n: 2 });
        else if (name === "random") geometry.set(key, 0.5);
        else if (name === "vertexColor") geometry.set(key, [1, 1, 1, 1]);
        else if (name === "cameraDistance") geometry.set(key, 5);
        else geometry.set(key, [0, 0, 1]); // normals and view: a flat picture seen from the front
      }
      return geometry.get(key);
    },
    // surfaces: a look has none, the nodes that ask for them are not allowed in looks (looks/format.js)
    normalMap: () => [0, 0, 1],
    bump: () => [0, 0, 1],
    normalMix: () => [0, 0, 1],
    shader(outputs) {
      const targets = outputs.map((v, i) => `o${i} = ${wide(v, 4)};`);
      return [
        "#version 300 es",
        "precision highp float;",
        "precision highp int;",
        "precision highp sampler2D;",
        ...outputs.map((_, i) => `layout(location = ${i}) out vec4 o${i};`),
        "in vec2 gUv;",
        "uniform vec4 gBox;",
        "uniform vec4 gPlace;",
        "vec3 gObject;",
        "vec3 gPage;",
        ...uniforms.map((u) => `uniform ${TYPE[u.n]} ${u.name};`),
        ...[...samplers.keys(), ...luts.map((l) => l.name)].map((n) => `uniform sampler2D ${n};`),
        ...(usesHash ? [HASH] : []),
        ...functions.values(),
        "void main() {",
        "gObject = vec3(gUv * gBox.xy + gBox.zw, 0.0);",
        "gPage = vec3(gUv * gPlace.xy + gPlace.zw, 0.0);",
        ...lines,
        ...targets,
        "}",
      ].join("\n");
    },
  };
  return O;
}
