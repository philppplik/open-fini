// World Studio document model, schema 1: vocabulary, limits, defaults and factories (docs/concepts/world-studio.md §3,
// ADR 0035). Pure: no DOM, no GPU, imports in plain Node.
//
// The model is one immutable JSON value:
//   { schema, meta, scenes, nodes, meshes, materials, shaders, textures, envs, renders, timeline, media }
// Every map is flat and keyed by id. Nodes have `scene`, `parent` (a node id, or null at the scene root) and `ord` (a
// fractional order key, collab/fractional.js); children lists are derived (tree.js). Units are meters, +Y up,
// right-handed, cameras look along −Z (glTF's conventions); rotations are Euler degrees in `xf.r` with order `xf.ro`
// (a quaternion that came in from glTF stays in `xf.q` until the rotation is edited).
//
// Mesh vertex data is binary (mesh-body.js, OFWM) and content-addressed; a mesh entry carries its hash, size, counts,
// bounds, attribute names and 64 KiB chunk hashes, and in memory optionally `body` (the bytes, never serialized).
// A `ref` node names the scene it shows in `sceneRef` (its own `scene` is the scene it lives in).
// Fields with a default may be omitted; FIELD_DEFAULTS lists them and `field(node, key)` reads one with its default.
// Every change goes through ops.js; validate.js checks a model, migrate.js upgrades older schemas.
import { initialKey } from "../../collab/fractional.js";
import { newId, ID_PREFIX } from "./ids.js";

/** The schema this code reads and writes. */
export const SCHEMA_VERSION = 1;
/** The `doc.office` kind of a World document. */
export const KIND = "world";

/** Limits (concept §3.4 and §3.6), checked by validate.js on open, import, MCP writes and collaboration records. */
export const LIMITS = Object.freeze({
  nodes: 50000,
  depth: 256,
  mods: 32,
  graphNodes: 512,
  graphLinks: 2048,
  shaderSource: 32768,
  shaderSockets: 32,
  textures: 256,
  textureSize: 8192,
  hdriWidth: 8192,
  hdriHeight: 4096,
  channels: 10000,
  keyframes: 200000,
  particles: 1000000,
  facesPerMesh: 4000000,
  facesPerDocument: 16000000,
  verticesPerMesh: 16000000,
  cornersPerMesh: 64000000,
  uvSets: 8,
  colorSets: 8,
  scenes: 256,
  entries: 20000,
  nameLength: 256,
  noteLength: 10000,
  listItems: 256,
  markers: 1000,
  postPasses: 32,
  mediaBytes: 512 * 1048576,
});

export const NODE_TYPES = Object.freeze(["group", "mesh", "instance", "camera", "light", "text3d", "shape3d", "particles", "ref", "light-probe"]);
export const ROTATION_ORDERS = Object.freeze(["XYZ", "XZY", "YXZ", "YZX", "ZXY", "ZYX"]);
export const PRIM_KINDS = Object.freeze(["box", "sphere", "icosphere", "cylinder", "cone", "torus", "plane", "grid", "capsule", "disc", "tube", "pyramid", "prism", "stairs", "star", "rounded-box", "heart", "knot", "mascot"]);
export const CAMERA_KINDS = Object.freeze(["persp", "ortho"]);
export const LIGHT_KINDS = Object.freeze(["dir", "point", "spot", "area", "hemi"]);
export const LIGHT_UNITS = Object.freeze(["lux", "lm", "W"]);
export const TEXT_ALIGN = Object.freeze(["left", "center", "right"]);
export const SHAPE_OPS = Object.freeze(["extrude", "lathe", "sweep"]);
export const AXES = Object.freeze(["x", "y", "z"]);
export const EMIT_FROM = Object.freeze(["point", "shape"]);
export const PROBE_KINDS = Object.freeze(["env", "irradiance"]);

/** Modifier types (§3.3) and the parameters this version checks: kind per parameter ("num", "int", "bool", "node", a list of choices …). Unknown parameters are kept. */
export const MOD_PARAMS = Object.freeze({
  subsurf: { render: "level6", creases: "bool", uv: ["smooth-boundary", "smooth-all", "sharp"] },
  mirror: { axes: "bool3", pivot: "node?", merge: "bool", clip: "bool", bisect: "bool", flipUV: "bool" },
  array: { count: "count", offset: "obj", merge: "bool", caps: "obj", fitLength: "num?", curve: "node?" },
  solidify: { thickness: "num", offset: "num", rim: "bool", even: "bool" },
  bevel: { amount: "num+", segs: "count", limit: ["angle", "weight", "none"], angle: "num", profile: "num" },
  boolean: { op: ["union", "difference", "intersect"], with: "str", solver: ["manifold", "fast"], hideCutter: "bool" },
  displace: { texture: "str?", strength: "num", mid: "num", dir: ["normal", "x", "y", "z"], space: ["local", "global"] },
  decimate: { ratio: "unit", mode: ["collapse", "planar"], angle: "num", preserve: "strs" },
  weld: { distance: "num+" },
  triangulate: { quads: "str", ngons: "str" },
  smooth: { factor: "num", repeat: "count", keepVolume: "bool" },
  wireframe: { thickness: "num+", even: "bool", replace: "bool" },
  remesh: { voxel: "num+", smooth: "num+" },
  scatter: { instance: "node?", count: "count", density: "str?", seed: "int", align: "bool", scale: "num2", rot: "num" },
});
export const MOD_TYPES = Object.freeze(Object.keys(MOD_PARAMS));

export const TEXTURE_COLOR = Object.freeze(["srgb", "linear"]);
export const TEXTURE_WRAP = Object.freeze(["repeat", "clamp", "mirror"]);
export const TEXTURE_FILTER = Object.freeze(["linear", "nearest"]);
export const ENV_TYPES = Object.freeze(["hdri", "sky", "gradient", "color"]);
export const ENV_BG = Object.freeze(["env", "blur", "color", "transparent"]);
export const RENDER_TIERS = Object.freeze(["draft", "balanced", "quality"]);
export const TONE_MAPPINGS = Object.freeze(["none", "linear", "reinhard", "aces", "agx", "neutral"]);
export const SHADOW_KINDS = Object.freeze(["off", "hard", "pcf", "pcss"]);
export const POST_TYPES = Object.freeze(["ssao", "gtao", "bloom", "dof", "ssr", "motion-blur", "color-grade", "vignette", "chromatic-aberration", "grain", "outline", "sharpen", "fog", "pixelate", "custom"]);
export const MATERIAL_MODELS = Object.freeze(["pbr", "unlit", "toon", "matcap"]);
export const MATERIAL_SIDES = Object.freeze(["front", "back", "double"]);
export const MATERIAL_BLENDS = Object.freeze(["opaque", "mask", "blend", "add"]);
export const MATERIAL_SHADOWS = Object.freeze(["opaque", "mask", "blend", "none"]);
export const SOCKET_TYPES = Object.freeze(["float", "vec2", "vec3", "color", "vec4", "bool", "int", "texture", "closure"]);
export const SHADER_KINDS = Object.freeze(["node", "post"]);
/** Media types of `media` items (§3.5): images, KTX2, Radiance HDR and OpenEXR. */
export const MEDIA_TYPES = Object.freeze(["image/png", "image/jpeg", "image/webp", "image/avif", "image/ktx2", "image/vnd.radiance", "image/x-exr"]);
export const HDR_TYPES = Object.freeze(["image/vnd.radiance", "image/x-exr"]);

/** Canonical order of node fields (serialize.js); also the list of fields this schema knows. */
export const NODE_FIELDS = Object.freeze([
  "id", "type", "name", "scene", "parent", "ord",
  "visible", "locked", "render",
  "xf", "track",
  "mesh", "prim", "mods", "mats", "shadow",
  "of",
  "cam", "light", "text", "path", "op", "emit", "doc", "sceneRef", "probe",
  "anim", "tags", "note",
]);
/** Fields that structure the tree: changed only by moves (`node.move` / `node.place`), never by updates. */
export const STRUCTURE_FIELDS = Object.freeze(["id", "type", "scene", "parent", "ord"]);
/** Fields `node.update` may change (the allow-list of the operation layer). `anim` tracks change through `anim.set`. */
export const UPDATABLE_FIELDS = Object.freeze(NODE_FIELDS.filter((f) => !STRUCTURE_FIELDS.includes(f)));
export const TOP_FIELDS = Object.freeze(["schema", "meta", "scenes", "nodes", "meshes", "materials", "shaders", "textures", "envs", "renders", "timeline", "media"]);
export const META_FIELDS = Object.freeze(["title", "created", "unit", "up", "app"]);
export const SCENE_FIELDS = Object.freeze(["id", "name", "ord", "env", "camera", "render"]);
export const TIMELINE_FIELDS = Object.freeze(["fps", "start", "end", "loop", "markers"]);

/**
 * The id maps besides `nodes`: kind → { map, fields (canonical order; also the allow-list of `<kind>.update`) }.
 * `scene` entries are ordered (`ord`) and own nodes; the others are shared resources.
 */
export const ENTRY_KINDS = Object.freeze({
  scene: Object.freeze({ map: "scenes", fields: SCENE_FIELDS }),
  mesh: Object.freeze({ map: "meshes", fields: Object.freeze(["id", "name", "hash", "size", "counts", "bounds", "attrs", "chunks"]) }),
  material: Object.freeze({ map: "materials", fields: Object.freeze(["id", "name", "model", "graph", "side", "blend", "alphaCutoff", "shadow", "anim"]) }),
  shader: Object.freeze({ map: "shaders", fields: Object.freeze(["id", "name", "kind", "inputs", "outputs", "wgsl", "glsl", "fallback"]) }),
  texture: Object.freeze({ map: "textures", fields: Object.freeze(["id", "name", "media", "color", "wrap", "filter", "mip"]) }),
  env: Object.freeze({ map: "envs", fields: Object.freeze(["id", "name", "type", "media", "intensity", "rot", "bg", "blur", "color", "sky", "stops"]) }),
  render: Object.freeze({ map: "renders", fields: Object.freeze(["id", "name", "tier", "size", "aspect", "samples", "tone", "exposure", "bg", "transparent", "post", "shadows", "ao", "ssr", "motionBlur", "dof"]) }),
  media: Object.freeze({ map: "media", fields: Object.freeze(["id", "mime", "name", "size", "hash", "w", "h"]) }),
});
export const ENTRY_MAPS = Object.freeze(Object.values(ENTRY_KINDS).map((k) => k.map));
/** Every id map of the model. */
export const ALL_MAPS = Object.freeze(["nodes", ...ENTRY_MAPS]);

/** Values of omitted node fields. */
export const FIELD_DEFAULTS = Object.freeze({
  visible: true,
  locked: false,
  render: true,
  xf: Object.freeze({ p: Object.freeze([0, 0, 0]), r: Object.freeze([0, 0, 0]), s: Object.freeze([1, 1, 1]), ro: "XYZ" }),
  track: null,
  mods: Object.freeze([]),
  mats: Object.freeze([]),
  shadow: Object.freeze({ cast: true, receive: true }),
  anim: Object.freeze({}),
  tags: Object.freeze([]),
  note: "",
});

/** A node field with its default. */
export const field = (node, key) => (node?.[key] !== undefined ? node[key] : FIELD_DEFAULTS[key]);

/** A fresh identity transform. */
export const identityXf = () => ({ p: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1], ro: "XYZ" });

const TYPE_NAMES = { group: "Group", mesh: "Mesh", instance: "Instance", camera: "Camera", light: "Light", text3d: "Text", shape3d: "Shape", particles: "Particles", ref: "Reference", "light-probe": "Light Probe" };

/** Light parameters per kind (physical units as glTF's KHR_lights_punctual: lux for sun, lumen for point and spot, watt for area). */
export function lightDefaults(kind = "point") {
  const base = { kind, color: "#ffffff", shadow: { on: kind !== "hemi", res: 2048, bias: -0.0001, normalBias: 0.02, soft: 1 } };
  switch (kind) {
    case "dir":
      return { ...base, power: 3, unit: "lux" };
    case "spot":
      return { ...base, power: 800, unit: "lm", range: 0, cone: 30, penumbra: 0.2 };
    case "area":
      return { ...base, power: 40, unit: "W", size: [1, 1] };
    case "hemi":
      return { ...base, power: 1, unit: "lux", ground: "#444444" };
    default:
      return { ...base, power: 800, unit: "lm", range: 0 };
  }
}

/** Parameters of a primitive with its defaults (the kernel, engine/world/mesh/, reads the same names). */
export function primDefaults(kind = "box") {
  switch (kind) {
    case "box":
      return { kind, size: [1, 1, 1], segs: [1, 1, 1] };
    case "rounded-box":
      return { kind, size: [1, 1, 1], radius: 0.1, segs: 4 };
    case "sphere":
      return { kind, radius: 0.5, segs: 32, rings: 16 };
    case "icosphere":
      return { kind, radius: 0.5, detail: 2 };
    case "cylinder":
    case "prism":
      return { kind, radius: 0.5, height: 1, segs: kind === "prism" ? 6 : 32, caps: true };
    case "cone":
    case "pyramid":
      return { kind, radius: 0.5, height: 1, segs: kind === "pyramid" ? 4 : 32 };
    case "torus":
      return { kind, radius: 0.5, tube: 0.2, segs: 48, sides: 16 };
    case "plane":
      return { kind, size: [1, 1] };
    case "grid":
      return { kind, size: [1, 1], segs: [10, 10] };
    case "capsule":
      return { kind, radius: 0.25, height: 1, segs: 16 };
    case "disc":
      return { kind, radius: 0.5, segs: 32 };
    case "tube":
      return { kind, radius: 0.5, inner: 0.4, height: 1, segs: 32 };
    case "stairs":
      return { kind, steps: 8, size: [1, 1, 2] };
    case "star":
      return { kind, points: 5, radius: 0.5, inner: 0.25, depth: 0.1 };
    case "heart":
      return { kind, size: 1, depth: 0.3 };
    case "knot":
      return { kind, radius: 0.5, tube: 0.15, p: 2, q: 3, segs: 128, sides: 12 };
    case "mascot":
      return { kind, size: 1, detail: 2 };
    default:
      throw new Error(`Unknown World primitive “${kind}”.`);
  }
}

/** Default parameters of a modifier of `type` (without id). */
export function modDefaults(type) {
  const on = { type, on: true };
  switch (type) {
    case "subsurf":
      return { ...on, view: 2, render: 3, creases: true, uv: "smooth-boundary" };
    case "mirror":
      return { ...on, axes: [true, false, false], pivot: null, merge: true, clip: true, bisect: false, flipUV: false };
    case "array":
      return { ...on, count: 2, offset: { rel: [1, 0, 0], abs: [0, 0, 0], node: null }, merge: false };
    case "solidify":
      return { ...on, thickness: 0.01, offset: -1, rim: true, even: false };
    case "bevel":
      return { ...on, amount: 0.02, segs: 2, limit: "angle", angle: 30, profile: 0.5 };
    case "boolean":
      return { ...on, op: "difference", with: "", solver: "manifold", hideCutter: true };
    case "displace":
      return { ...on, texture: null, strength: 0.1, mid: 0.5, dir: "normal", space: "local" };
    case "decimate":
      return { ...on, ratio: 0.5, mode: "collapse", angle: 5, preserve: ["border"] };
    case "weld":
      return { ...on, distance: 0.001 };
    case "triangulate":
      return { ...on, quads: "beauty", ngons: "beauty" };
    case "smooth":
      return { ...on, factor: 0.5, repeat: 1, keepVolume: false };
    case "wireframe":
      return { ...on, thickness: 0.02, even: true, replace: true };
    case "remesh":
      return { ...on, voxel: 0.05, smooth: 0 };
    case "scatter":
      return { ...on, instance: null, count: 100, density: null, seed: 1, align: true, scale: [1, 1], rot: 0 };
    default:
      throw new Error(`Unknown World modifier “${type}”.`);
  }
}

/**
 * Fields a new node of `type` starts with (besides id, type, scene, parent and ord). Plain, fresh objects.
 * @param {string} type
 */
export function nodeDefaults(type) {
  const name = TYPE_NAMES[type];
  switch (type) {
    case "group":
    case "instance":
      return { name, xf: identityXf() };
    case "mesh":
      return { name: "Cube", xf: identityXf(), prim: primDefaults("box"), mods: [], mats: [] };
    case "camera":
      return { name, xf: { ...identityXf(), p: [0, 1.5, 5] }, cam: { kind: "persp", fov: 39.6, size: 2, near: 0.1, far: 1000, sensor: 36, dof: { on: false, focus: 5, fstop: 2.8, target: null } } };
    case "light":
      return { name, xf: { ...identityXf(), p: [2, 4, 2] }, light: lightDefaults("point") };
    case "text3d":
      return { name, xf: identityXf(), text: { runs: [{ t: "Text" }], font: "Inter", size: 0.2, depth: 0.05, bevel: { size: 0, segs: 0 }, align: "left" }, mats: [] };
    case "shape3d":
      return { name, xf: identityXf(), path: { svg: "M0 0 L1 0 L1 1 L0 1 Z", closed: true }, op: { kind: "extrude", depth: 0.1, bevel: 0, segs: 1, axis: "y" }, mats: [] };
    case "particles":
      return { name, xf: identityXf(), emit: { from: "point", rate: 50, count: 1000, life: 2, speed: 1, spread: 15, gravity: [0, -9.81, 0], drag: 0, size: 0.05, color: "#ffffff", seed: 1, sprite: null } };
    case "ref":
      return { name, xf: identityXf(), doc: "", sceneRef: null };
    case "light-probe":
      return { name, xf: identityXf(), probe: { kind: "env", size: 256, box: [2, 2, 2] } };
    default:
      throw new Error(`Unknown World node type “${type}”.`);
  }
}

/** Default output node of a material graph per material model. */
const OUTPUT_OF = { pbr: "output.pbr", unlit: "output.unlit", toon: "output.toon", matcap: "output.matcap" };

/**
 * Fields a new entry of `kind` starts with (besides its id). Plain, fresh objects.
 * @param {keyof typeof ENTRY_KINDS} kind
 */
export function entryDefaults(kind) {
  switch (kind) {
    case "scene":
      return { name: "Scene", env: null, camera: null, render: null };
    case "material":
      return materialDefaults("pbr");
    case "shader":
      return { name: "Shader", kind: "node", inputs: [{ name: "uv", type: "vec2" }], outputs: [{ name: "color", type: "vec3" }], glsl: "vec3 shade(vec2 uv) { return vec3(uv, 0.5); }" };
    case "texture":
      return { name: "Texture", media: null, color: "srgb", wrap: ["repeat", "repeat"], filter: "linear", mip: true };
    case "env":
      return { name: "Environment", type: "color", color: "#202024", intensity: 1, rot: 0, bg: "env", blur: 0 };
    case "render":
      return renderDefaults("balanced");
    case "mesh":
      return { name: "Mesh" };
    case "media":
      return { mime: "image/png", name: "" };
    default:
      throw new Error(`Unknown World entry kind “${kind}”.`);
  }
}

/** A material with a single output node (most materials never open the node editor). */
export function materialDefaults(model = "pbr", { name = "Material", baseColor = "#cccccc" } = {}) {
  const out = { id: "g1", type: OUTPUT_OF[model] || "output.pbr", at: [600, 120], in: model === "pbr" ? { baseColor, metallic: 0, roughness: 0.5 } : { baseColor } };
  return { name, model, graph: { nodes: { g1: out }, links: [] }, side: "front", blend: "opaque", alphaCutoff: 0.5, shadow: "opaque" };
}

/** Render settings of a quality tier (§4.4). */
export function renderDefaults(tier = "balanced") {
  const q = tier === "quality";
  const d = tier === "draft";
  return {
    name: tier === "draft" ? "Draft" : q ? "Quality" : "Balanced",
    tier,
    size: [1920, 1080],
    samples: q ? 64 : d ? 1 : 4,
    tone: "agx",
    exposure: 0,
    bg: "env",
    transparent: false,
    post: [],
    shadows: { kind: d ? "hard" : q ? "pcss" : "pcf", res: d ? 1024 : q ? 4096 : 2048, cascades: d ? 1 : q ? 4 : 3, soft: d ? 0 : 1 },
    ao: !d,
    ssr: q,
    motionBlur: false,
    dof: q,
  };
}

/** The default timeline (§8): seconds on a frame grid. */
export const defaultTimeline = () => ({ fps: 30, start: 0, end: 4, loop: true, markers: [] });

/**
 * A new World model with one scene, a camera, a key light, a default environment and render settings. With
 * `starter: false` the scene is empty (no nodes).
 * @param {{ title?: string, created?: string|null, app?: string, random?: () => number, starter?: boolean }} [o]
 */
export function emptyDocument({ title = "Untitled world", created = null, app = "OpenFini", random = Math.random, starter = true } = {}) {
  const taken = new Set();
  const id = (kind) => {
    const x = newId(ID_PREFIX[kind], taken, random);
    taken.add(x);
    return x;
  };
  const scene = id("scene");
  const env = id("env");
  const render = id("render");
  const nodes = {};
  let camera = null;
  if (starter) {
    camera = id("node");
    const light = id("node");
    nodes[camera] = { id: camera, type: "camera", scene, parent: null, ord: initialKey(0, 2), ...nodeDefaults("camera") };
    nodes[light] = { id: light, type: "light", scene, parent: null, ord: initialKey(1, 2), ...nodeDefaults("light"), name: "Key light" };
  }
  return {
    schema: SCHEMA_VERSION,
    meta: { title, created: created || new Date().toISOString(), unit: "m", up: "+Y", app },
    scenes: { [scene]: { id: scene, name: "Scene", ord: initialKey(0, 1), env, camera, render } },
    nodes,
    meshes: {},
    materials: {},
    shaders: {},
    textures: {},
    envs: { [env]: { id: env, ...entryDefaults("env") } },
    renders: { [render]: { id: render, ...renderDefaults("balanced") } },
    timeline: defaultTimeline(),
    media: {},
  };
}
