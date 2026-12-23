// "Aurora Isle", the showcase template of the World Studio: a small island at dusk with a village, a lighthouse, a windmill,
// a harbor and northern lights. Everything is made from the studio's own meshes, node materials and animation operations
// when the template is opened, so it adds a few KB to the app instead of a 5 MB file.
//
//   auroraIsle({ title, created, random }) → model (canonical, ready for doc.office); takes one to two seconds
//
// The layout is always the same (own seeded numbers); `random` only makes the ids of the document. The loop is seamless:
// every movement takes a whole number of turns in LOOP seconds.
import { emptyDocument } from "../../engine/world/schema.js";
import { applyScript } from "../../engine/world/anim-ops.js";
import { storeModel } from "../../engine/world/format.js";
import { expandPresets } from "../../engine/world/material/presets.js";
import { seededRandom } from "../../engine/world/ids.js";
import { meshEntrySync } from "../../engine/world/mesh-body.js";
import { toMeshData } from "../../engine/world/mesh/ofwm.js";
import { primitive } from "../../engine/world/mesh/prims.js";
import { lathe } from "../../engine/world/mesh/shapes.js";
import { LOOP, MATERIALS, PRESETS } from "./aurora-isle-materials.js";
import {
  LH,
  MILL,
  VILLAGE,
  P,
  boat,
  box,
  coast,
  cottage,
  fbm2,
  height,
  join,
  lump,
  mat,
  palm,
  pine,
  poly,
  roundTree,
  shade,
  terrain,
  tf,
  toPath,
} from "./aurora-isle-shapes.js";

export function auroraIsle({ title = "Aurora Isle", created = null, random = Math.random } = {}) {
  const rnd = seededRandom(20261223);
  const R = (a, b) => a + (b - a) * rnd(); // a random number between a and b
  const model = emptyDocument({ title, created, random, app: "OpenFini", starter: false });
  const [scene] = Object.values(model.scenes),
    ops = [],
    up = (o) => ops.push(o);
  up({ op: "timeline.update", set: { fps: 30, start: 0, end: LOOP, loop: true } });
  up({
    op: "env.update",
    id: scene.env,
    set: {
      name: "Dusk",
      type: "gradient",
      stops: [
        { at: 0, color: "#0a1c2c" },
        { at: 0.47, color: "#2a3550" },
        { at: 0.5, color: "#e8956f" },
        { at: 0.58, color: "#9a6a9c" },
        { at: 0.75, color: "#4a589c" },
        { at: 1, color: "#1b2a66" },
      ],
      intensity: 1.15,
    },
  });
  up({ op: "render.update", id: scene.render, set: { tier: "balanced", exposure: 0.25, size: [1920, 1080] } });
  for (const [k, m] of Object.entries(MATERIALS))
    up({ op: "material.create", id: `mt${k.toLowerCase()}`, fields: { ...m, name: k[0].toUpperCase() + k.slice(1) } });
  for (const [k, preset] of Object.entries(PRESETS)) up({ op: "material.create", id: `mt${k}`, preset, fields: { name: k[0].toUpperCase() + k.slice(1) } });
  up({ op: "material.update", id: "mtflag", set: { name: "Banner" } });
  let seq = 0;
  const mid = (d, name) => {
    const id = `me${++seq}`;
    const e = meshEntrySync(d.faceSizes ? d : toMeshData(d), { name });
    delete e.id;
    up({ op: "mesh.create", id, fields: { ...e, name } });
    return id;
  };
  const xf = (p = [0, 0, 0], r = [0, 0, 0], s = 1) => ({ p, r, s: Array.isArray(s) ? s : [s, s, s], ro: "XYZ" });
  const node = (type, id, name, parent, x, fields = {}) => {
    up({
      op: "node.create",
      type,
      id,
      scene: scene.id,
      ...(parent ? { parent } : {}),
      fields: { name, xf: { ...xf(...x), ...(type === "light" ? { ro: "YXZ" } : {}) }, ...fields },
    });
    return id;
  };
  const mesh = (id, name, parent, m, mats, x = [], extra = {}) => {
    const e = typeof m === "string" ? m : mid(m, name);
    node("mesh", id, name, parent, x, { mats: mats.map((k) => `mt${k}`), ...extra });
    up({ op: "node.update", id, set: { mesh: e }, unset: ["prim"] });
    return id;
  };
  const still = { shadow: { cast: false, receive: false } },
    onto = (x, z, dy = 0) => [x, height(x, z) + dy, z];
  const spin = (id, axis, turns, from = 0) => {
    for (const k of [0, 1]) up({ op: "anim.key", id, t: k * LOOP, set: { [`xf.r.${axis}`]: from + 360 * turns * k }, ease: "linear" });
  };
  const wave = (id, path, base, amp, periods, phase = 0, steps = 4) => {
    for (let i = 0; i <= periods * steps; i++)
      up({
        op: "anim.key",
        id,
        t: Math.round((i / (periods * steps)) * LOOP * 1000) / 1000,
        set: { [path]: Math.round((base + amp * Math.sin((i / steps) * 2 * Math.PI + phase)) * 1e4) / 1e4 },
      });
  };

  node("group", "nland", "Island", null, []);
  node("group", "nsky", "Sky and sea", null, []);
  node("group", "ntrees", "Trees", "nland", []);
  node("group", "nvillage", "Village", "nland", []);
  node("group", "nharbor", "Harbor", "nland", []);
  node("group", "nlife", "Boats and birds", null, []);
  mesh("nground", "Ground", "nland", terrain(), ["ground"]);
  mesh(
    "nsea",
    "Sea",
    "nsky",
    (() => {
      const n = 96,
        pos = [[0, 0, 0]],
        f = [],
        rs = [3, 6, 9, 12, 18, 30, 55, 92];
      rs.forEach((r) => {
        for (let i = 0; i < n; i++) {
          const a = (i / n) * 2 * Math.PI;
          pos.push([r * Math.cos(a), 0, r * Math.sin(a)]);
        }
      });
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        f.push([0, 1 + j, 1 + i]);
        for (let k = 0; k < rs.length - 1; k++) {
          const a = 1 + k * n,
            b = a + n;
          f.push([a + i, a + j, b + j, b + i]);
        }
      }
      return shade(poly(pos, f), true);
    })(),
    ["sea"],
    [],
    { shadow: { cast: false, receive: true } },
  );
  mesh("nseabed", "Sea bed", "nsky", shade(P("disc", { radius: 93, vertices: 96 }), true), ["deep"], [[0, -2.66, 0]], still);
  mesh("ndome", "Sky dome", "nsky", shade(primitive({ kind: "sphere", radius: 95, segments: 48, rings: 32 }), true), ["sky"], [], still);

  // lighthouse
  {
    const y = height(...LH);
    node("group", "nlight", "Lighthouse", "nland", [[LH[0], y - 0.03, LH[1]]]);
    mesh(
      "nlhbase",
      "Base",
      "nlight",
      shade(
        join(
          P("cylinder", { radius: 0.62, depth: 0.2, vertices: 10 }, { p: [0, 0.06, 0] }),
          P("box", { size: [0.34, 0.12, 0.4] }, { p: [-0.55, 0.08, 0.25], r: [0, -25, 0] }),
        ),
        false,
      ),
      ["stone"],
    );
    mesh(
      "nlhtower",
      "Tower",
      "nlight",
      shade(lathe([0.4, 0.14, 0.375, 0.5, 0.33, 1.1, 0.29, 1.8, 0.265, 2.45, 0.33, 2.52, 0.33, 2.56], { segments: 40 }), true),
      ["tower"],
    );
    const rail = [
      P("cylinder", { radius: 0.44, depth: 0.05, vertices: 40 }, { p: [0, 2.58, 0] }, 0),
      P("torus", { major: 0.41, minor: 0.012, majorSegments: 40, minorSegments: 6 }, { p: [0, 2.79, 0] }, 0),
      P("torus", { major: 0.41, minor: 0.008, majorSegments: 40, minorSegments: 6 }, { p: [0, 2.7, 0] }, 0),
    ];
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * 2 * Math.PI;
      rail.push(P("cylinder", { radius: 0.01, depth: 0.2, vertices: 6 }, { p: [0.41 * Math.cos(a), 2.69, 0.41 * Math.sin(a)] }, 0));
    }
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * 2 * Math.PI;
      rail.push(P("cylinder", { radius: 0.013, depth: 0.42, vertices: 6 }, { p: [0.215 * Math.cos(a), 2.81, 0.215 * Math.sin(a)] }, 0));
    }
    mesh("nlhrail", "Gallery", "nlight", join(rail), ["steel"]);
    mesh(
      "nlhroof",
      "Dome",
      "nlight",
      shade(
        join(
          P("cone", { radius1: 0.3, radius2: 0.03, depth: 0.27, vertices: 32 }, { p: [0, 3.15, 0] }),
          P("icosphere", { radius: 0.05, subdivisions: 2 }, { p: [0, 3.32, 0] }),
        ),
        true,
      ),
      ["redpaint"],
    );
    mesh("nlhlamp", "Lamp", "nlight", P("icosphere", { radius: 0.12, subdivisions: 3 }), ["lamp"], [[0, 2.82, 0]], still);
    const dr = [box([0.2, 0.36, 0.05], [0, 0.34, 0.385], 0)];
    for (const [a, h, r] of [
      [90, 1.15, 0.325],
      [200, 1.55, 0.3],
      [330, 1.95, 0.285],
    ])
      dr.push(tf(box([0.1, 0.16, 0.03], [0, h, r], 1), { r: [0, a, 0] }));
    mesh(
      "nlhdoor",
      "Door and windows",
      "nlight",
      shade(join(dr), false),
      ["walnut", "window"],
      [
        [0, 0, 0],
        [0, -60, 0],
      ],
    );
    node("group", "nbeams", "Light beam", "nlight", [[0, 2.82, 0]]);
    const cone = mid(shade(primitive({ kind: "cone", radius1: 1.15, radius2: 0.06, depth: 9, vertices: 48, cap: "none" }), true), "Beam"); // the wide end is at −Y
    mesh(
      "nbeam1",
      "Beam",
      "nbeams",
      cone,
      ["beam"],
      [
        [4.6, 0, 0],
        [0, 0, 90],
      ],
      still,
    );
    mesh(
      "nbeam2",
      "Beam",
      "nbeams",
      cone,
      ["beam"],
      [
        [-4.6, 0, 0],
        [0, 0, -90],
      ],
      still,
    );
    for (const [i, ry] of [
      [1, -90],
      [2, 90],
    ])
      node(
        "light",
        `nspot${i}`,
        "Beam light",
        "nbeams",
        [
          [0, 0, 0],
          [-7, ry, 0],
        ],
        { light: { kind: "spot", color: "#ffe2a0", power: 700, unit: "lm", range: 13, cone: 9, penumbra: 1, shadow: { on: false } } },
      );
    spin("nbeams", 1, 3);
  }

  // village
  {
    const mats = (roof, wall = "plaster") => [wall, roof, "walnut", "window", "stone"];
    const H = [
      ["Harbor house", 1.95, 2.35, 205, [1.0, 0.62, 1.15], "roof", {}],
      ["Blue door", -0.35, 2.35, 150, [0.85, 0.56, 0.9], "slate", {}],
      ["Bakery", -0.55, 0.75, 50, [0.95, 0.66, 1.05], "roof", {}],
      ["Attic house", 1.0, 0.1, 0, [0.9, 0.86, 0.95], "slate", {}],
      ["Fisher's hut", 2.35, 1.05, 285, [0.75, 0.5, 0.8], "roof", { chimney: 0 }],
    ];
    H.forEach(([name, x, z, ry, [w, h, d], roof, o], i) => {
      mesh(`nhouse${i + 1}`, name, "nvillage", cottage(w, h, d, o), mats(roof), [onto(x, z, -0.05), [0, ry, 0]]);
    });
    for (const [i, x, z] of [
      [1, 1.15, 1.75],
      [2, 0.3, 1.45],
    ])
      node("light", `nwarm${i}`, "Window light", "nvillage", [onto(x, z, 0.75)], {
        light: { kind: "point", color: "#ffab57", power: 22, unit: "lm", range: 4, shadow: { on: false } },
      });
    const [sx, sz] = [0.72, 1.45],
      y = height(sx, sz);
    mesh(
      "nplinth",
      "Plinth",
      "nvillage",
      shade(
        join(
          P("cylinder", { radius: 0.26, depth: 0.12, vertices: 8 }, { p: [0, 0.05, 0] }),
          P("cylinder", { radius: 0.17, depth: 0.22, vertices: 8 }, { p: [0, 0.2, 0] }),
        ),
        false,
      ),
      ["granite"],
      [[sx, y, sz]],
    );
    mesh(
      "nfini",
      "Fini",
      "nvillage",
      shade(primitive({ kind: "mascot", size: 0.46, segments: 64 }), true),
      ["gold"],
      [
        [sx, y + 0.5, sz],
        [0, 20, 0],
      ],
    );
  }

  // windmill
  {
    const y = height(...MILL);
    node("group", "nmill", "Windmill", "nland", [
      [MILL[0], y - 0.03, MILL[1]],
      [0, -115, 0],
    ]);
    mesh(
      "nmilltower",
      "Mill",
      "nmill",
      shade(
        join(
          P("cone", { radius1: 0.44, radius2: 0.28, depth: 1.35, vertices: 8 }, { p: [0, 0.68, 0] }, 0),
          P("cylinder", { radius: 0.48, depth: 0.14, vertices: 8 }, { p: [0, 0.05, 0] }, 1),
          P("cone", { radius1: 0.35, radius2: 0.02, depth: 0.42, vertices: 8 }, { p: [0, 1.55, 0] }, 2),
          box([0.2, 0.36, 0.06], [0, 0.3, 0.42], 3, [-7, 0, 0]),
          box([0.13, 0.15, 0.05], [0, 0.86, 0.35], 4, [-7, 0, 0]),
          P("cylinder", { radius: 0.03, depth: 0.34, vertices: 8 }, { p: [0, 1.36, 0.36], r: [90, 0, 0] }, 3),
        ),
        false,
      ),
      ["plaster", "stone", "slate", "walnut", "window"],
    );
    const b = [P("cylinder", { radius: 0.06, depth: 0.07, vertices: 12 }, { r: [90, 0, 0] }, 0)];
    for (let k = 0; k < 4; k++) {
      const g = [box([0.03, 1.02, 0.025], [0, 0.53, 0], 0), box([0.2, 0.78, 0.01], [0.11, 0.63, 0.004], 1)];
      for (let i = 0; i < 6; i++) g.push(box([0.21, 0.014, 0.022], [0.11, 0.24 + i * 0.156, 0], 0));
      b.push(...g.map((m) => tf(tf(m, { r: [0, 9, 0] }), { r: [0, 0, k * 90 + 20] })));
    }
    mesh("nblades", "Sails", "nmill", shade(join(b), false), ["oak", "sail"], [[0, 1.36, 0.54]]);
    spin("nblades", 2, -4);
  }

  // harbor
  {
    const a = Math.atan2(5.0, 2.7),
      dx = Math.cos(a),
      dz = Math.sin(a),
      [ox, oz] = [2.65, 4.85],
      l = [];
    const L = 2.9;
    for (let i = 0; i < 22; i++)
      l.push(box([0.62 + 0.03 * Math.sin(i * 7), 0.035, 0.118], [0.012 * Math.sin(i * 3.7), 0.3, 0.06 + i * (L / 22)], 0, [0, 1.3 * Math.sin(i * 2.3), 0]));
    for (const s of [-1, 1]) {
      l.push(box([0.05, 0.06, L], [s * 0.24, 0.255, L / 2], 1));
      for (let i = 0; i < 5; i++) l.push(P("cylinder", { radius: 0.042, depth: 1.5, vertices: 9 }, { p: [s * 0.3, -0.27, 0.2 + i * 0.64] }, 1));
    }
    mesh(
      "npier",
      "Pier",
      "nharbor",
      shade(join(l), false),
      ["oak", "bark"],
      [
        [ox, 0.02, oz],
        [0, 90 - (a * 180) / Math.PI, 0],
      ],
    );
    const end = (u, s, y) => [ox + dx * u - dz * s, y, oz + dz * u + dx * s];
    mesh(
      "nlantern",
      "Lantern",
      "nharbor",
      shade(
        join(
          P("cylinder", { radius: 0.018, depth: 0.7, vertices: 8 }, { p: [0, 0.35, 0] }, 0),
          P("icosphere", { radius: 0.034, subdivisions: 2 }, { p: [0, 0.74, 0] }, 1),
          P("cone", { radius1: 0.08, depth: 0.06, vertices: 10 }, { p: [0, 0.81, 0] }, 0),
        ),
        false,
      ),
      ["steel", "lamp"],
      [end(2.8, 0.26, 0.32)],
    );
    node("light", "nlanternlight", "Lantern light", "nharbor", [end(2.8, 0.26, 1.06)], {
      light: { kind: "point", color: "#ffc070", power: 70, unit: "lm", range: 3.5, shadow: { on: false } },
    });
    mesh("nrow", "Rowboat", "nharbor", boat(1.05, 0.46, 0.24, false), ["bluepaint", "oak"], [end(1.9, -0.68, -0.07), [0, 90 - (a * 180) / Math.PI + 6, 0]]);
    wave("nrow", "xf.p.1", -0.07, 0.022, 6);
    wave("nrow", "xf.r.2", 0, 3.2, 8, 1);
    const [fx, fz] = [4.35, 3.35];
    const fy = height(fx, fz);
    node("group", "nfirepit", "Campfire", "nharbor", [[fx, fy, fz]]);
    const pit = [];
    for (let i = 0; i < 9; i++) {
      const t = (i / 9) * 2 * Math.PI;
      pit.push(mat(tf(lump(0.06, 1, 0.5, i), { p: [0.2 * Math.cos(t), 0.03, 0.2 * Math.sin(t)] }), 0));
    }
    for (let i = 0; i < 5; i++)
      pit.push(
        P(
          "cylinder",
          { radius: 0.024, depth: 0.32, vertices: 7 },
          { p: [0.05 * Math.cos(i * 1.26), 0.08, 0.05 * Math.sin(i * 1.26)], r: [38 * Math.cos(i * 1.26 + 1.57), 0, 38 * Math.sin(i * 1.26 + 1.57)] },
          1,
        ),
      );
    for (const [t, r] of [
      [0.4, 0.55],
      [2.3, 0.56],
      [4.2, 0.55],
    ])
      pit.push(
        P("cylinder", { radius: 0.055, depth: 0.42, vertices: 9 }, { p: [r * Math.cos(t), 0.05, r * Math.sin(t)], r: [90, (-t * 180) / Math.PI, 0] }, 1),
      );
    mesh("npit", "Fire pit", "nfirepit", shade(join(pit), false), ["stone", "bark"]);
    mesh(
      "nflame",
      "Flames",
      "nfirepit",
      shade(lathe([0.02, -0.5, 0.34, -0.38, 0.4, -0.15, 0.27, 0.15, 0.12, 0.38, 0.01, 0.5], { segments: 24, caps: false }), true),
      ["flame"],
      [
        [0, 0.33, 0],
        [0, 0, 0],
        [0.46, 0.62, 0.46],
      ],
      still,
    );
    mesh(
      "nflame2",
      "Inner flames",
      "nfirepit",
      shade(lathe([0.02, -0.5, 0.34, -0.38, 0.4, -0.15, 0.27, 0.15, 0.12, 0.38, 0.01, 0.5], { segments: 24, caps: false }), true),
      ["flame"],
      [
        [0, 0.2, 0],
        [0, 70, 0],
        [0.27, 0.34, 0.27],
      ],
      still,
    );
    node("light", "nfirelight", "Firelight", "nfirepit", [[0, 0.32, 0]], {
      light: { kind: "point", color: "#ff8a3c", power: 170, unit: "lm", range: 5, shadow: { on: false } },
    });
    for (let i = 0; i <= 60; i++)
      up({
        op: "anim.key",
        id: "nfirelight",
        t: (i / 60) * LOOP,
        set: { "light.power": Math.round(170 + 60 * Math.sin(i * 2.4 * (i % 60 ? 1 : 0)) + (i % 60 ? R(-25, 25) : 0)) },
      });
    mesh(
      "npole",
      "Flagpole",
      "nharbor",
      shade(
        join(
          P("cylinder", { radius: 0.016, depth: 1.5, vertices: 8 }, { p: [0, 0.72, 0] }),
          P("icosphere", { radius: 0.03, subdivisions: 1 }, { p: [0, 1.48, 0] }),
        ),
        true,
      ),
      ["steel"],
      [onto(1.95, 3.75)],
    );
    const n = 16,
      pos = [],
      f = [];
    for (let j = 0; j <= 6; j++)
      for (let i = 0; i <= n; i++) pos.push([i / n - 0.5, (j / 6 - 0.5) * 0.62 - 0.05 * (i / n) ** 2, 0.09 * Math.sin((i / n) * 7) * (i / n)]);
    for (let j = 0; j < 6; j++) for (let i = 0; i < n; i++) f.push([j * (n + 1) + i, j * (n + 1) + i + 1, (j + 1) * (n + 1) + i + 1, (j + 1) * (n + 1) + i]);
    mesh(
      "nbanner",
      "Banner",
      "nharbor",
      shade(poly(pos, f), true),
      ["flag"],
      [
        [1.95 + 0.27, height(1.95, 3.75) + 1.26, 3.75],
        [0, 0, 0],
        [0.52, 0.52, 0.52],
      ],
    );
  }

  // plants and rocks
  {
    const free = (x, z, r) =>
        toPath(x, z) > r + 0.22 &&
        Math.hypot(x - LH[0], z - LH[1]) > 0.95 &&
        Math.hypot(x - MILL[0], z - MILL[1]) > 0.85 &&
        Math.hypot(x - VILLAGE[0], z - VILLAGE[1]) > 2.15 &&
        Math.hypot(x - 4.35, z - 3.35) > 0.8 &&
        Math.abs((x - 4.35) * 5.25 - (z - 3.35) * 1.85) / 5.57 > (z > 3.35 ? 0.7 : 0),
      slope = (x, z) => Math.hypot(height(x + 0.1, z) - height(x - 0.1, z), height(x, z + 0.1) - height(x, z - 0.1)) / 0.2;
    const put = [],
      far = (x, z, d) => put.every(([a, b]) => Math.hypot(a - x, b - z) > d);
    const pines = [1, 2.4, 4.1].map((s, i) => mid(pine(s), `Pine ${i + 1}`)),
      rounds = [3, 9].map((s, i) => mid(roundTree(s), `Tree ${i + 1}`)),
      palms = [0.4, 2.2].map((s, i) => mid(palm(s), `Palm ${i + 1}`)),
      rocks = [2, 5, 11].map((s, i) => mid(shade(lump(0.2, 2, 1.0, s, [1.15, 0.75, 1]), false), `Rock ${i + 1}`));
    let n = 0;
    for (let k = 0; k < 6000 && n < 118; k++) {
      const x = R(-7, 7),
        z = R(-7, 7),
        y = height(x, z);
      if (
        y < 0.62 ||
        y > 2.75 ||
        slope(x, z) > 1.05 ||
        !free(x, z, 0.1) ||
        !far(x, z, 0.36) ||
        fbm2(x * 0.7 + 40, z * 0.7, 3) < 0.36 ||
        (z > 2.3 && x > -2.6 && x < 3.4)
      )
        continue;
      put.push([x, z]);
      mesh(
        `npine${++n}`,
        "Pine",
        "ntrees",
        pines[n % 3],
        ["bark", "leaf"],
        [[x, y - 0.03, z], [0, R(0, 360), 0], R(0.5, 0.92) * (1 - 0.13 * Math.max(0, y - 1))],
      );
    }
    n = 0;
    for (let k = 0; k < 3000 && n < 17; k++) {
      const x = R(-6, 6),
        z = R(-3, 6),
        y = height(x, z);
      if (y < 0.5 || y > 1.35 || slope(x, z) > 0.5 || !free(x, z, 0.2) || !far(x, z, 0.62) || (z > 2.6 && x > 0.4 && x < 3)) continue;
      put.push([x, z]);
      mesh(`ntree${++n}`, "Tree", "ntrees", rounds[n % 2], ["bark", "broad"], [[x, y - 0.03, z], [0, R(0, 360), 0], R(0.6, 0.9)]);
    }
    n = 0;
    for (let k = 0; k < 6000 && n < 9; k++) {
      const a = R(0.15, 2.2),
        r = coast(a) - R(0.35, 1.1),
        x = r * Math.cos(a),
        z = r * Math.sin(a),
        y = height(x, z);
      if (y < 0.13 || y > 0.5 || !free(x, z, 0.3) || !far(x, z, 0.75)) continue;
      put.push([x, z]);
      mesh(`npalm${++n}`, "Palm", "ntrees", palms[n % 2], ["bark", "palmleaf"], [[x, y - 0.04, z], [0, R(0, 360), 0], R(0.8, 1.15)]);
    }
    n = 0;
    for (let k = 0; k < 3000 && n < 34; k++) {
      const a = R(0, 6.283),
        r = coast(a) + R(-0.7, 0.5),
        x = r * Math.cos(a),
        z = r * Math.sin(a),
        y = height(x, z);
      if (y > 0.45 || y < -0.4 || (x > 1.4 && z > 3.6) || !far(x, z, 0.5)) continue;
      put.push([x, z]);
      mesh(`nrock${++n}`, "Rock", "nland", rocks[n % 3], ["stone"], [[x, y, z], [R(-20, 20), R(0, 360), R(-20, 20)], R(0.5, 1.7)]);
    }
    const fl = [];
    for (let k = 0; k < 4000 && fl.length < 260; k++) {
      const x = R(-6, 6),
        z = R(-2, 6),
        y = height(x, z);
      if (y < 0.55 || y > 1.4 || slope(x, z) > 0.6 || toPath(x, z) < 0.32 || fbm2(x * 1.3, z * 1.3 + 30, 3) < 0.47) continue;
      fl.push(P("icosphere", { radius: R(0.012, 0.024), subdivisions: 1 }, { p: [x, y + 0.02, z] }));
    }
    mesh("nflowers", "Flowers", "nland", join(fl), ["petals"], [], { shadow: { cast: false, receive: true } });
  }

  // chimney smoke: puffs that rise, grow and vanish, each a third of a cycle behind the last
  {
    const puff = mid(shade(lump(0.12, 3, 0.4, 3), true), "Puff"),
      period = 8;
    for (const [h, [w, hh, d], name] of [
      [1, [1.0, 0.62, 1.15], "Harbor house"],
      [3, [0.95, 0.66, 1.05], "Bakery"],
    ])
      for (let k = 0; k < 9; k++) {
        const id = `npuff${h}${k}`,
          x0 = w * 0.24,
          y0 = hh + w * 0.52 * 0.72 + 0.3,
          z0 = -d * 0.2;
        mesh(id, `${name} smoke`, `nhouse${h}`, puff, ["smoke"], [[x0, y0, z0]], still);
        const at = (u) => ({
          "xf.p.0": x0 + 0.28 * u * u,
          "xf.p.1": y0 + 1.0 * u,
          "xf.s.0": 0.02 + 2.5 * Math.sqrt(u) * (1 - u ** 4),
          "xf.s.1": 0.02 + 2.5 * Math.sqrt(u) * (1 - u ** 4),
          "xf.s.2": 0.02 + 2.5 * Math.sqrt(u) * (1 - u ** 4),
        });
        const off = k / 9;
        for (const t of [0, LOOP]) up({ op: "anim.key", id, t, set: at(off), ease: "linear" }); // the same picture at both ends of the loop
        for (let c = 0; c <= LOOP / period; c++)
          for (const u of [0, 0.15, 0.4, 0.7, 0.88, 0.999]) {
            const t = (c - off + u) * period;
            if (t > 0 && t < LOOP) up({ op: "anim.key", id, t: Math.round(t * 1000) / 1000, set: at(u), ease: "linear" });
          }
      }
  }

  // sky life
  {
    node("group", "nclouds", "Clouds", "nsky", []);
    [
      [10.5, 5.6, -8, 1.35],
      [-11, 6.2, -5, 1.6],
      [-8, 5.2, 9.5, 1.15],
      [12, 6.6, 6, 1.2],
      [1, 7.2, -13, 1.7],
    ].forEach(([x, y, z, s], i) => {
      const l = [];
      for (let k = 0; k < 7; k++)
        l.push(
          tf(lump(R(0.55, 0.95) * (1 - Math.abs(k - 3) * 0.12), 3, 0.35, i * 7 + k), { p: [(k - 3) * 0.62, R(-0.1, 0.35), R(-0.35, 0.35)], s: [1.15, 0.5, 1] }),
        );
      mesh(`ncloud${i + 1}`, "Cloud", "nclouds", shade(join(l), true), ["cloud"], [[x, y, z], [0, R(0, 180), 0], s], still);
    });
    wave("nclouds", "xf.r.1", 0, 9, 1);
    node("group", "nsail", "Sailing course", "nlife", []);
    mesh("nsailboat", "Sailboat", "nsail", boat(1.5, 0.5, 0.3, true), ["oak", "walnut", "sail", "jib"], [[9.7, -0.08, 0], [0, 0, 0], 1.15]);
    spin("nsail", 1, -1, 50);
    wave("nsailboat", "xf.p.1", -0.08, 0.035, 7);
    wave("nsailboat", "xf.r.2", 7, 3, 6, 0.7);
    const wing = (s) =>
      poly(
        [
          [0, 0, -0.07],
          [0, 0, 0.09],
          [s * 0.2, 0.03, 0.06],
          [s * 0.2, 0.03, -0.04],
          [s * 0.42, 0, -0.06],
        ],
        s > 0
          ? [
              [0, 1, 2, 3],
              [3, 2, 4],
            ]
          : [
              [3, 2, 1, 0],
              [4, 2, 3],
            ],
      );
    const wl = mid(wing(-1), "Wing left"),
      wr = mid(wing(1), "Wing right"),
      body = mid(shade(tf(primitive({ kind: "capsule", radius: 0.045, length: 0.2, segments: 10, rings: 4 }), { r: [90, 0, 0] }), true), "Gull");
    for (const [i, r, y, a0, turns] of [
      [1, 5.2, 4.9, 20, -2],
      [2, 5.8, 5.3, 42, -2],
      [3, 3.9, 4.3, 200, 2],
    ]) {
      node("group", `nflight${i}`, "Flight", "nlife", [[i === 3 ? -1 : 2.6, y, i === 3 ? 2 : -0.5]]);
      const g = mesh(
        `ngull${i}`,
        "Gull",
        `nflight${i}`,
        body,
        ["gull"],
        [
          [r, 0, 0],
          [0, turns > 0 ? 180 : 0, turns > 0 ? 14 : -14],
        ],
      );
      mesh(`nwl${i}`, "Wing", g, wl, ["gull"]);
      mesh(`nwr${i}`, "Wing", g, wr, ["gull"]);
      spin(`nflight${i}`, 1, turns, a0);
      wave(`nwl${i}`, "xf.r.2", -8, 26, 30, i, 4);
      wave(`nwr${i}`, "xf.r.2", 8, -26, 30, i, 4);
    }
  }

  // light and cameras
  node(
    "light",
    "nsun",
    "Low sun",
    null,
    [
      [-9, 6, 9],
      [-26, -47, 0],
    ],
    {
      xf: { ...xf([-9, 6, 9], [-26, -47, 0]), ro: "YXZ" },
      light: { kind: "dir", color: "#ffb27c", power: 2.6, unit: "lux", shadow: { on: true, res: 2048, bias: -0.0002, normalBias: 0.03, soft: 1 } },
    },
  );
  const cam = (id, name, p, target, fov, extra = {}) =>
    node("camera", id, name, null, [p], {
      cam: { kind: "persp", fov, size: 2, near: 0.1, far: 300, sensor: 36, dof: { on: false, focus: 5, fstop: 2.8, target: null } },
      track: { target, up: [0, 1, 0] },
      ...extra,
    });
  node("group", "nfocus", "Camera target", null, [[0.2, 2.05, 0]]);
  cam("nmain", "Orbit", [10.2, 3.7, 14.6], "nfocus", 34);
  up({ op: "scene.update", id: scene.id, set: { camera: "nmain" } });
  node("group", "nfocus2", "Harbor target", null, [[1.6, 0.9, 2.6]]);
  cam("nharborcam", "Harbor", [6.2, 1.25, 8.6], "nfocus2", 38);
  node("group", "nfocus4", "Square target", null, [[0.72, 1.3, 1.45]]);
  cam("nsquarecam", "Village square", [0.95, 1.5, 3.75], "nfocus4", 40);
  node("group", "nfocus3", "Lighthouse target", null, [[LH[0], 3.2, LH[1]]]);
  cam("nlightcam", "Lighthouse", [9.8, 2.5, 2.6], "nfocus3", 38);
  up({ op: "anim.orbit", camera: "nmain", target: "nfocus" });

  return storeModel(applyScript(model, expandPresets(ops), { random }).model);
}
