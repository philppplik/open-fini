// The capabilities of World Studio: what the assistant, MCP and `ofini world` can do with a 3D scene
// (docs/world-studio.md ▸ The assistant). Few and strong: an object is a short spec, not a chain of calls. This file holds
// the definitions only; the logic beside it (build, arrange, shape, look, animate, check, picture) and the 3D engine
// load with the first call.
//
// Every change plans its operations on a copy (`prepare`) and commits them as one operation (`run`): one undo step, or
// nothing at all when a part of the input does not work.
import { CapabilityError } from "../../errors.js";
import { LAYOUTS, LOOKS, MOTIONS, OBJECT_FACES, PICTURES, STEP_OPS, VIEWS } from "./words.js";

const S = (description, more = {}) => ({ type: "string", description, ...more });
const N = (description, minimum, maximum) => ({ type: "number", description, ...(minimum !== undefined && { minimum }), ...(maximum !== undefined && { maximum }) });
const B = (description, more = {}) => ({ type: "boolean", description, ...more });
const V3 = (description) => ({ type: "array", items: { type: "number" }, minItems: 3, maxItems: 3, description });
const V2 = (description) => ({ type: "array", items: { type: "number" }, minItems: 2, maxItems: 2, description });
const E = (list, description, more = {}) => ({ type: "string", enum: [...list], description, ...more });
const REFS = { anyOf: [{ type: "string" }, { type: "array", items: { type: "string" }, minItems: 1 }] };
const O = (description) => ({ ...REFS, description: `${description}: id, name, name*, tag:x, "selection" or "all"; one or a list` });
const PLACE = (description) => ({ anyOf: [{ type: "string" }, { type: "array", items: { type: "number" }, minItems: 3, maxItems: 3 }], description: `${description}: an object, or a point [x,y,z]` });
const schema = (properties, required = []) => ({ type: "object", properties, required, additionalProperties: false });
const out = (properties) => ({ type: "object", properties });
const IDS = { ids: { type: "array", items: { type: "string" } } };
const MADE = out({ ...IDS, objects: { type: "array", items: { type: "object" } } });

/** A change: `plan(ctx, input)` works out { plan, result, select?, look? }, the step commits it. */
const change = (load, name) => ({
  access: "write",
  undo: "step",
  async prepare(ctx, input) {
    const [logic, scene] = await Promise.all([load(), import("./scene.js")]);
    return { ...(await logic[name](ctx, input)), commit: scene.commit };
  },
  run(ctx, _input, r) {
    r.commit(ctx, r.plan, { select: r.select, look: r.look, lit: name === "planLight" });
    return r.result;
  },
});
const build = () => import("./build.js");
const editing = { tool: "world_edit", toolTitle: "Change objects", toolSummary: "Changes objects of the World scene." };

export default [
  {
    id: "world.scene.get",
    label: "Read the Scene",
    summary: "Reads the open 3D scene as a short outline: every object with id, type, name, position, size, materials and movement, plus light, camera and timeline. Call it first, and again when you are unsure where things are.",
    keywords: ["3d", "outline", "objects", "scene graph", "inspect"],
    input: schema({ object: S("Only this object and what is inside it"), depth: { type: "integer", minimum: 1, maximum: 10, default: 3, description: "Levels of groups to open" }, max: { type: "integer", minimum: 10, maximum: 1000, default: 150, description: "Most lines" }, json: B("Also the full data of `object`") }),
    output: out({ text: { type: "string" }, bounds: { type: "array", items: { type: "array", items: { type: "number" } } }, objects: { type: "integer" } }),
    access: "read",
    surfaces: { tool: "world_describe", toolTitle: "Read the 3D scene" },
    examples: [{ says: "What is in this scene?", input: {} }],
    async run(ctx, a) {
      const { describe, nodeOf, worldOf } = await import("./scene.js");
      const w = worldOf(ctx);
      const root = a.object ? nodeOf(w, a.object, "object") : undefined;
      const r = await describe(w, { root, depth: a.depth, max: a.max });
      return { summary: `${r.objects} objects.`, ...r, ...(a.json && root && { data: w.model.nodes[root] }) };
    },
  },
  {
    id: "world.scene.render",
    label: "Look at the Scene",
    summary: "Shows you a picture of the 3D scene: through its camera, from a side, or as a sheet of four views. Look after every larger step and correct what you see.",
    keywords: ["screenshot", "preview", "picture", "render", "see", "camera"],
    input: schema({ view: E(PICTURES, "camera (default), a direction, or sheet: hero, front, right and top in one picture"), objects: O("Look closely at these"), camera: S("Through this camera"), time: N("Moment of the animation in seconds", 0), width: { type: "integer", minimum: 128, maximum: 1600, default: 768, description: "Pixels" } }),
    output: out({ view: { type: "string" }, width: { type: "integer" }, height: { type: "integer" }, engine: { type: "string" } }),
    access: "read",
    surfaces: { tool: "world_screenshot", toolTitle: "Look at the 3D scene", cli: false },
    examples: [{ says: "How does it look?", input: { width: 160 } }, { says: "Check the tower from all sides", input: { view: "sheet", width: 160 } }],
    run: async (ctx, a) => (await import("./picture.js")).picture(ctx, a),
  },
  {
    id: "world.scene.check",
    label: "Check the Scene",
    summary: "Finds mistakes in the 3D scene: objects that float, are buried or doubled, a camera that shows nothing, missing light, broken meshes, too many triangles. Every finding says how to fix it. Run it before you finish.",
    keywords: ["lint", "validate", "problems", "floating", "budget"],
    input: schema({ objects: O("Only these"), profile: E(["web", "print", "realtime"], "Budgets: web page, 3D printing or a game", { default: "web" }), notes: B("Also small remarks") }),
    output: out({ passed: { type: "boolean" }, findings: { type: "array", items: { type: "object" } } }),
    access: "read",
    surfaces: { tool: "world_lint", toolTitle: "Check the 3D scene", cli: false },
    examples: [{ says: "Is anything wrong with the scene?", input: {} }],
    run: async (ctx, a) => (await import("./check.js")).check(ctx, a),
  },
  {
    id: "world.material.list",
    label: "List Materials",
    summary: "Searches the built-in starter materials (metal, glass, wood, stone, ground, moving water and more) and lists those of the scene, with the settings each one has.",
    keywords: ["material", "texture", "library", "shader", "surface"],
    input: schema({ search: S("Words such as “old wood” or “gold”"), group: E(["basic", "metal", "glass", "wood", "stone", "ground", "built", "soft", "special", "moving"], "Only this group") }),
    output: out({ starters: { type: "array", items: { type: "object" } }, scene: { type: "array", items: { type: "object" } } }),
    access: "read",
    surfaces: { tool: "world_materials", toolTitle: "Find 3D materials", cli: false },
    examples: [{ says: "Which kinds of metal are there?", input: { group: "metal" } }],
    run: async (ctx, a) => (await build()).listMaterials(ctx, a),
  },
  {
    id: "world.scene.create",
    label: "New World Scene",
    summary: "Opens a new, empty 3D scene with a camera and light. Use it when no World scene is open; keep the open one when the person wants to change it.",
    keywords: ["3d", "new", "scene", "world"],
    input: schema({ title: S("Name of the scene", { minLength: 1, maxLength: 120 }), look: E(LOOKS, "Light to start with", { default: "studio" }), size: { type: "array", items: { type: "integer", minimum: 16, maximum: 8192 }, minItems: 2, maxItems: 2, description: "Picture size [width, height], default 1920 × 1080" } }, ["title"]),
    access: "write",
    undo: "none",
    undoReason: "The clip is one undo step of the film; a new film can be closed",
    needsDoc: false,
    headless: false,
    headlessReason: "without a window use “ofini new world”",
    surfaces: { tool: "world_new", toolTitle: "New 3D scene" },
    examples: [{ says: "Start a 3D scene for an island", input: { title: "Island", look: "day" } }],
    run: async (ctx, a) => (await import("./new.js")).create(ctx, a),
  },
  {
    id: "world.object.create",
    label: "Create Objects",
    summary:
      "Adds objects to the 3D scene; many at once, nested with children. Each has a type: box, rounded-box, sphere, icosphere, cylinder, cone, torus, tube, capsule, pyramid, prism, plane, grid, disc, stairs, star, heart, knot; terrain (shape island, hills, mountain, dunes, valley), rock, tree (style round, pine, palm, bare), bush, cloud; extrude (svg outline, depth), lathe (profile [[radius, height]…]), pipe (points, radius); group, light (kind), sun, spot, camera, copy (of). " +
      "Fields: name, size [x,y,z] in meters (or radius, height, radius1/radius2 for cone, inner/outer for tube), position [x,y,z] of the middle, rotation in degrees, on (\"ground\" or an object it stands on: then position only needs x and z, y lifts it), material (starter name, #rrggbb, or {color, roughness, metallic, glow, glowStrength, glass}), materials per part of a terrain (grass, sand, rock) or tree (bark, leaves), modifiers, shading flat or smooth, children (placed inside their group). Give good names; you refer to objects by them later.",
    keywords: ["add", "mesh", "primitive", "model", "build", "terrain", "tree", "3d"],
    input: schema({ objects: { type: "array", minItems: 1, maxItems: 200, description: "Objects to add; see the fields above", items: { type: "object" } }, group: S("Put everything into a new group with this name"), on: S("The new group stands on this (ground or an object)"), position: V3("Where the new group goes; its children are placed inside it"), parent: S("Existing group to add to") }, ["objects"]),
    output: MADE,
    surfaces: { tool: "world_create", toolTitle: "Create 3D objects" },
    examples: [
      { says: "Put a red ball on a wooden table", input: { objects: [{ type: "group", name: "Table", on: "ground", children: [{ type: "box", name: "Top", size: [1.4, 0.05, 0.8], position: [0, 0.72, 0], material: "oak" }, { type: "cylinder", name: "Leg", radius: 0.04, height: 0.7, position: [0, 0.35, 0], material: "oak" }] }, { type: "sphere", name: "Ball", radius: 0.12, on: "Table", material: { color: "#c0392b", roughness: 0.3 } }] } },
      { says: "Make a small island", input: { objects: [{ type: "terrain", name: "Island", shape: "island", size: [24, 24], height: 4, seed: 3 }, { type: "plane", name: "Sea", size: [120, 120], position: [0, 0, 0], material: "waves" }] } },
    ],
    ...change(build, "planCreate"),
  },
  {
    id: "world.object.update",
    label: "Change Objects",
    summary: "Sets fields of objects: name, position, rotation, scale, size (whole size in meters), move [x,y,z] by a distance, turn (degrees), grow (factor), on (stand on), material, modifiers (all) or addModifier, visible, shadow, tags; a simple shape also takes its own values (radius, height), a light color, power, cone, a camera fov.",
    keywords: ["move", "rotate", "scale", "resize", "rename", "modifier", "hide"],
    input: schema({ objects: O("What to change"), set: { type: "object", description: "Fields with their new values" } }, ["objects", "set"]),
    output: MADE,
    surfaces: editing,
    examples: [{ says: "Make the ball twice as big and blue", input: { objects: "Ball", set: { grow: 2, material: "#2f6fde", on: "ground" } } }],
    ...change(build, "planUpdate"),
  },
  {
    id: "world.object.duplicate",
    label: "Duplicate Objects",
    summary: "Copies objects; linked copies follow their original.",
    keywords: ["copy", "clone", "repeat"],
    input: schema({ objects: O("What to copy"), count: { type: "integer", minimum: 1, maximum: 500, default: 1, description: "How many copies" }, offset: V3("Distance from one copy to the next"), linked: B("Light copies that follow the original", { default: false }) }, ["objects"]),
    output: MADE,
    surfaces: editing,
    examples: [{ says: "Three more of these to the right", input: { objects: "Ball", count: 3, offset: [0.5, 0, 0] } }],
    ...change(build, "planDuplicate"),
  },
  {
    id: "world.object.move",
    label: "Group Objects",
    summary: "Puts objects into another group, or a new one, without moving them in the world.",
    keywords: ["group", "parent", "hierarchy"],
    input: schema({ objects: O("What to move"), into: { anyOf: [{ type: "string" }, { type: "null" }], description: "Existing group; null: out of every group" }, group: S("Name of a new group") }, ["objects"]),
    output: MADE,
    surfaces: editing,
    examples: [{ says: "Group the ball and the cube", input: { objects: ["Ball", "Cube"], group: "Toys" } }],
    ...change(build, "planMove"),
  },
  {
    id: "world.object.delete",
    label: "Delete Objects",
    summary: "Deletes objects with everything inside them.",
    keywords: ["remove", "clear"],
    input: schema({ objects: O("What to delete") }, ["objects"]),
    output: out({ deleted: { type: "integer" } }),
    surfaces: editing,
    examples: [{ says: "Remove the cube", input: { objects: "Cube" } }],
    ...change(build, "planDelete"),
  },
  {
    id: "world.arrangement.apply",
    label: "Arrange Objects",
    summary:
      "Places objects in relation to each other, measured on their real size: align (axis, edge, to), distribute (axis, gap), row (axis, gap, count), grid (columns, gap, count), circle (radius, center, count, face), stack (gap), ground (on), face (to), mirror (axis, center: makes mirrored copies), scatter (on a surface: count, radius, scale, slope, height, avoid, seed). count makes light copies until there are that many, so a forest, a fence or a colonnade is one call.",
    keywords: ["align", "distribute", "scatter", "row", "grid", "circle", "mirror", "stack", "forest", "array"],
    input: schema(
      {
        objects: O("What to arrange; for scatter, the kinds of things to spread"),
        layout: E(LAYOUTS, "How"),
        axis: E(["x", "y", "z"], "Direction (align: y, others: x)"),
        edge: E(["min", "center", "max"], "align: which side"),
        to: S("align, face: the object to go by"),
        on: S("ground, scatter: the object to stand on, or ground"),
        gap: N("Meters between objects"),
        count: { type: "integer", minimum: 1, maximum: 2000, description: "Total number; the rest are copies" },
        columns: { type: "integer", minimum: 1, maximum: 500, description: "grid" },
        radius: N("circle, scatter: meters", 0),
        center: PLACE("circle, grid, scatter, mirror"),
        arc: N("circle: degrees, default 360"),
        start: N("circle: first angle; 0 is the front"),
        face: E(["out", "in", "keep"], "circle: where fronts point, default out"),
        scale: V2("scatter: smallest and largest factor, default [0.8, 1.2]"),
        slope: N("scatter: steepest ground in degrees, default 40", 0, 90),
        height: V2("scatter: only between these heights of the ground"),
        avoid: O("scatter: keep away from these"),
        tilt: N("scatter: 0 upright to 1 along the ground", 0, 1),
        seed: { type: "integer", description: "scatter: another number gives another arrangement" },
        keep: B("scatter: leave the originals where they are"),
        name: S("scatter: name of the new group"),
      },
      ["objects", "layout"],
    ),
    output: MADE,
    surfaces: { tool: "world_arrange", toolTitle: "Arrange 3D objects" },
    examples: [
      { says: "Spread 30 trees over the island, but not on the beach", input: { objects: "Tree", layout: "scatter", on: "Island", count: 30, height: [0.8, 10] } },
      { says: "Eight columns in a circle", input: { objects: "Column", layout: "circle", count: 8, radius: 3 } },
    ],
    ...change(() => import("./arrange.js"), "planArrange"),
  },
  {
    id: "world.mesh.update",
    label: "Edit a Mesh",
    summary:
      "Edits the geometry of one object in steps; each works on the result of the one before. A step has op and faces (all, top, bottom, front, back, left, right, sides, last) or facing [x,y,z], above, below, ratio. extrude and inset (amount), bevel (amount, segments: rounds sharp edges), subdivide and smooth (count), move (offset), scale (factor), rotate, twist and bend (angle), taper (factor at the top), roughen (amount), cut (axis, at, keep above or below), delete, solidify (amount), symmetrize, shade (smooth), material (material, on these faces), boolean (with, mode difference, union, intersect), join (with), apply (modifiers). Lengths are meters along the object's own axes.",
    keywords: ["extrude", "bevel", "boolean", "subtract", "union", "polygon", "modeling", "sculpt", "low poly"],
    input: schema(
      {
        object: S("The object, by id or name"),
        steps: {
          type: "array",
          minItems: 1,
          maxItems: 40,
          description: "What to do, in order",
          items: schema(
            {
              op: E(STEP_OPS, "Operation"),
              faces: E(OBJECT_FACES, "Which faces"),
              facing: V3("Faces that point this way"),
              angle: N("Degrees: tolerance of facing, or how far to rotate, twist or bend"),
              above: N("Only faces above this height"),
              below: N("Only faces below this height"),
              ratio: N("Only this random part", 0, 1),
              seed: { type: "integer", description: "Another random choice" },
              amount: N("Distance, width or strength"),
              depth: N("inset: how deep"),
              factor: { anyOf: [{ type: "number" }, { type: "array", items: { type: "number" }, minItems: 3, maxItems: 3 }], description: "scale, taper" },
              offset: V3("move, extrude: distance"),
              axis: E(["x", "y", "z"], "rotate, twist, taper, cut, symmetrize"),
              at: N("cut: place on the axis"),
              keep: { anyOf: [{ type: "boolean" }, { type: "string", enum: ["above", "below"] }], description: "cut: the side that stays; boolean, join: true keeps the other object" },
              fill: B("cut: close the opening, default true"),
              count: { type: "integer", minimum: 1, maximum: 20, description: "subdivide, smooth" },
              segments: { type: "integer", minimum: 1, maximum: 12, description: "bevel" },
              individual: B("extrude, inset: every face for itself"),
              smooth: B("shade: false for flat"),
              material: { anyOf: [{ type: "string" }, { type: "object" }], description: "material: name, starter, #rrggbb or values; other steps: only faces with it" },
              with: O("boolean, join: the other object"),
              mode: E(["difference", "union", "intersect"], "boolean"),
            },
            ["op"],
          ),
        },
      },
      ["object", "steps"],
    ),
    output: out({ id: { type: "string" }, faces: { type: "integer" } }),
    surfaces: { tool: "world_mesh", toolTitle: "Edit a 3D mesh" },
    examples: [
      { says: "Turn the cube into a stepped tower with a gold top", input: { object: "Cube", steps: [{ op: "inset", faces: "top", amount: 0.1 }, { op: "extrude", faces: "last", amount: 0.4 }, { op: "material", faces: "top", above: 0.5, material: "gold" }] } },
    ],
    ...change(() => import("./shape.js"), "planMesh"),
  },
  {
    id: "world.material.apply",
    label: "Apply a Material",
    summary: "Makes a material and puts it on objects, or changes one of the scene. Start from a preset (world_materials finds them) or from values; settings are the preset's own controls, such as scale or colors.",
    keywords: ["material", "color", "texture", "metal", "glass", "paint", "shader"],
    input: schema({
      to: O("Objects that get it"),
      preset: S("Starter material, for example oak, gold, glass, waves"),
      material: S("Existing material of the scene to change instead of making one"),
      name: S("Its name"),
      color: S("#rrggbb"),
      metallic: N("0 or 1; between only for worn metal", 0, 1),
      roughness: N("0 mirror to 1 matte", 0, 1),
      opacity: N("0 to 1", 0, 1),
      glass: N("How much light passes, 0 to 1", 0, 1),
      ior: N("Glass: 1.33 water, 1.5 glass, 2.4 diamond", 1, 3),
      coat: N("Clear varnish, 0 to 1", 0, 1),
      glow: S("Color of its own light, #rrggbb"),
      glowStrength: N("1 is bright, 5 to 20 a lamp", 0),
      settings: { type: "object", description: "The preset's own controls by name" },
    }),
    output: out({ id: { type: "string" }, name: { type: "string" }, users: { type: "integer" } }),
    surfaces: { tool: "world_material", toolTitle: "Make or change a 3D material" },
    examples: [{ says: "Paint the cube with glossy red varnish", input: { to: "Cube", name: "Red varnish", color: "#b3121d", roughness: 0.35, coat: 1 } }, { says: "Wooden ball", input: { to: "Ball", preset: "oak" } }],
    ...change(build, "planMaterial"),
  },
  {
    id: "world.light.update",
    label: "Light the Scene",
    summary: "Sets light and sky for the whole 3D scene, sized to its subject: a look (studio, product, dramatic, day, overcast, golden-hour, sunset, night, moonlight, neon, clay), the sun, exposure, background. A new look replaces the lights of the one before. Single lamps are objects: world_create with type light or spot.",
    keywords: ["lighting", "sun", "sky", "hdri", "environment", "mood", "exposure", "background"],
    input: schema({ look: E(LOOKS, "Ready-made light"), sun: V2("[height 0–90°, compass 0–360°]: 90 is right of the picture, 180 in front (behind the viewer), 270 left, 0 behind the scene"), strength: N("Factor for the lights, 1 keeps them", 0, 1000), lights: O("Only these lights, with strength"), ambient: N("Brightness of the surroundings, about 0.3 to 1.5", 0, 100), exposure: N("Brightness of the picture in stops: 1 is twice as bright", -10, 10), tone: E(["agx", "aces", "neutral", "reinhard", "linear", "none"], "How bright colors are drawn; neutral keeps product colors"), background: S("#rrggbb, env (the surroundings), blur or transparent"), around: O("The subject to light, default the scene"), replace: B("Also remove the lights that no look made") }),
    output: out({ lights: { type: "array", items: { type: "object" } } }),
    surfaces: { tool: "world_light", toolTitle: "Light the 3D scene" },
    examples: [{ says: "Warm evening light", input: { look: "golden-hour" } }],
    ...change(() => import("./look.js"), "planLight"),
  },
  {
    id: "world.camera.update",
    label: "Place the Camera",
    summary: "Places the camera of the 3D scene, or adds one: from a side (view) so that the subject or `fit` fills the picture, or at a position with a target. Also lens, depth of field and which camera is active.",
    keywords: ["camera", "view", "shot", "lens", "framing", "depth of field", "angle"],
    input: schema({ view: E(VIEWS, "Direction to look from; hero is front right, a little above"), fit: O("Fill the picture with these"), margin: N("Room around it: 1 tight, 1.12 normal, 1.5 a lot", 0.2, 10), yaw: N("Degrees around: 0 front, 90 right"), pitch: N("Degrees above", -89, 89), distance: N("Meters to the target", 0.001), position: V3("Place of the camera"), target: PLACE("What it looks at"), fov: N("Vertical angle: 20 tele, 35 normal, 60 wide", 1, 170), lens: N("Focal length in mm instead of fov: 24 wide, 50 normal, 85 portrait", 4, 1200), flat: B("Without perspective"), focus: PLACE("Sharp here"), blur: N("Blur in front of and behind the focus, 0 none to 1", 0, 1), camera: S("Which camera, default the active one"), create: B("Add another camera"), name: S("Its name"), active: B("Make it the camera of the scene", { default: true }), lookThrough: B("Show the person this view") }),
    output: out({ id: { type: "string" }, position: { type: "array", items: { type: "number" } }, fov: { type: "number" } }),
    surfaces: { tool: "world_camera", toolTitle: "Place the 3D camera" },
    examples: [{ says: "Show the table from the front right", input: { view: "hero" } }, { says: "A close shot of the ball with a soft background", input: { fit: "Ball", view: "low", lens: 85, focus: "Ball", blur: 0.7 } }],
    ...change(() => import("./look.js"), "planCamera"),
  },
  {
    id: "world.animation.apply",
    label: "Animate",
    summary:
      "Makes things move: turntable, spin (axis, times), bounce, float, sway, pulse (amount, times), reveal (objects appear one after the other), path (points, or in a circle around target), look-at (target); for the camera orbit, dolly, cut (from start on this camera); keys sets your own [{t, position, rotation, scale, visible, power, color, fov, ease}]; marker, clear. Without motion it only sets duration, fps and loop. The movement fills the timeline unless start and end are given.",
    keywords: ["animation", "keyframe", "motion", "timeline", "loop", "rotate", "camera move"],
    input: schema({
      objects: O("What moves; for camera motions a camera, default the active one"),
      motion: E(MOTIONS, "How"),
      start: N("Seconds, default the start of the timeline", 0),
      end: N("Seconds, default its end", 0),
      times: N("Turns, bounces or swings", -1000, 1000),
      amount: N("bounce, float: meters; sway: degrees; pulse: part of the size; dolly: part of the way, negative moves away"),
      axis: E(["x", "y", "z"], "spin, sway"),
      target: { anyOf: [{ type: "string" }, { type: "array", items: { type: "number" }, minItems: 3, maxItems: 3 }, { type: "null" }], description: "orbit, dolly, path, look-at: an object or a point; null stops looking" },
      path: { type: "array", minItems: 2, maxItems: 200, items: { type: "array", items: { type: "number" }, minItems: 3, maxItems: 3 }, description: "path: points in the object's group" },
      keys: { type: "array", minItems: 1, maxItems: 200, items: schema({ t: N("Seconds", 0), position: V3("Meters"), rotation: V3("Degrees"), scale: { anyOf: [{ type: "number" }, { type: "array", items: { type: "number" }, minItems: 3, maxItems: 3 }] }, visible: B("Shown"), power: N("Light"), color: S("Light, #rrggbb"), fov: N("Camera"), focus: N("Camera, meters"), along: N("Place on its path, 0 to 1"), ease: { anyOf: [{ type: "string" }, { type: "array", items: { type: "number" }, minItems: 4, maxItems: 4 }] }, set: { type: "object", description: "Other values by path, such as {\"mods.d1.thickness\": 0.2}" } }, ["t"]), description: "keys: values at moments" },
      ease: { anyOf: [{ type: "string" }, { type: "array", items: { type: "number" }, minItems: 4, maxItems: 4 }], description: "linear, easeIn, easeOut, easeInOut, back, bounce, elastic, hold; default soft" },
      name: S("marker: its name"),
      duration: N("Length of the timeline in seconds", 0.1, 3600),
      fps: N("Frames per second", 1, 240),
      loop: B("Repeat"),
    }),
    output: out({ ...IDS, timeline: { type: "object" } }),
    surfaces: { tool: "world_animate", toolTitle: "Animate the 3D scene" },
    examples: [{ says: "Let the ball bounce three times", input: { objects: "Ball", motion: "bounce", times: 3 } }, { says: "Turn the cube once in six seconds", input: { objects: "Cube", motion: "turntable", duration: 6 } }],
    ...change(() => import("./animate.js"), "planAnimate"),
  },
  {
    id: "world.scene.convert",
    label: "Send to Scene Studio",
    summary: "Puts the 3D scene into a film as a linked clip, ready for titles, sound, cuts and video export. The clip follows the World scene and is drawn in final quality when the film is exported, so nothing is rendered now. A film that shows this scene already gets the new version instead of a second clip; without a film a new one opens.",
    keywords: ["video", "movie", "clip", "mp4", "render", "film", "scene studio"],
    input: schema({
      still: B("One moment (start), held for five seconds, instead of the movement"),
      start: N("First second of the 3D timeline, default its start", 0),
      end: N("Last second of the 3D timeline, default its end", 0),
      camera: S("Another camera than the active one with its cuts"),
      transparent: B("Empty background, to put the objects over footage or a color"),
      film: S("Name or id of an open film, or new; default the film used last"),
      at: N("Second of the film where the clip starts; adds a further clip", 0),
      linked: B("false: an independent copy that does not follow the World scene", { default: true }),
      world: S("Name or id of another open World document than the active one"),
    }),
    output: out({ film: { type: "string" }, clip: { type: "string" }, seconds: { type: "number" }, created: { type: "boolean" }, updated: { type: "boolean" } }),
    access: "write",
    undo: "none",
    undoReason: "It opens a new document; close it to undo",
    headless: false,
    headlessReason: "without a window use “ofini world send”",
    surfaces: { tool: "world_to_scene", toolTitle: "Send the 3D animation to Scene Studio" },
    examples: [{ says: "I want to put music under it", input: {} }],
    async run(ctx, { camera, transparent, start, end, film, at, world, still, linked }) {
      const [{ nodeOf, worldOf }, { sendToScene }] = await Promise.all([import("./scene.js"), import("../../../world/render-out.js")]);
      const open = (kind, ref, path) => {
        const list = ctx.app.docs.filter((d) => d.office?.kind === kind);
        const hit = list.find((d) => d.id === ref) || list.find((d) => d.name.toLowerCase() === ref.toLowerCase());
        if (!hit) throw new CapabilityError("not_found", `${path}: no open document is called “${ref}”.`, { path, candidates: list.map((d) => ({ ref: d.id, name: d.name })) });
        return hit;
      };
      const w = worldOf(world ? { ...ctx, doc: open("world", world, "world") } : ctx);
      const target = !film ? null : film.toLowerCase() === "new" ? "new" : open("scene", film, "film");
      let r;
      try {
        r = await sendToScene(ctx.app, { doc: w.doc, model: w.model, film: target, view: { scene: w.scene, camera: camera ? nodeOf(w, camera, "camera") : null, transparent }, from: start ?? null, to: end ?? null, start: at ?? null, linked: linked !== false, still: !!still });
      } catch (e) {
        if (e instanceof CapabilityError) throw e;
        throw new CapabilityError("failed", e.message);
      }
      const seconds = r.film.office.model.clips[r.clip].dur;
      return { summary: r.updated ? `“${r.film.name}” shows the new version of the scene.` : `The scene is on the timeline of “${r.film.name}” for ${seconds} s${r.created ? " (a new film)" : ""}.`, film: r.film.name, clip: r.clip, seconds, created: r.created, updated: r.updated, next: "The scene_ tools work on it now: scene_describe first." };
    },
  },
  {
    id: "world.scene.export",
    label: "Export the Scene",
    summary: "Saves the 3D scene as a file the person chooses a place for: glb (web, games, other 3D programs), gltf, obj, stl (3D printing) or ply. The World document itself stays open.",
    keywords: ["save", "glb", "gltf", "stl", "obj", "print", "game engine"],
    input: schema({ format: E(["glb", "gltf", "obj", "stl", "ply"], "File format", { default: "glb" }) }),
    access: "external",
    undo: "external",
    headless: false,
    headlessReason: "without a window use “ofini world export”",
    surfaces: { tool: "world_export", toolTitle: "Export the 3D scene" },
    examples: [{ says: "Save it for Blender", input: { format: "glb" } }],
    async run(ctx, { format }) {
      const { worldOf } = await import("./scene.js");
      const w = worldOf(ctx);
      if (!w.ws?.exportAs) throw new CapabilityError("needs_window", "The scene is not shown. Ask the person to switch to it in World Studio.");
      const name = await w.ws.exportAs(format);
      return { summary: name ? `Saved as ${name}.` : "The person did not save the file.", saved: !!name, ...(name && { name }) };
    },
  },
];
