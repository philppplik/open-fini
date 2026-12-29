#!/usr/bin/env node
// What the tools of OpenFini place badly by themselves, without any model (docs/concepts/precise-placement.md ▸ Study).
//   node scripts/placement/defaults.mjs [--out file.json] [--only vector,slides]
// Four questions for every studio, asked in the real app:
//   three    three new things without a position: how many of the three pairs lie on each other?
//   answer   does the answer to "create" say where the thing is and how large it is?
//   long     an ordinary sentence in a new box of the standard size: how many px do the words stick out?
//   plan     "add a text, then center it / put a box below it" in ONE plan: how far is the result from what was asked?
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { caller } from "../field/runs.mjs";
import { openApp } from "../field/surface-app.mjs";
import { readBoxes } from "./boxes.mjs";
import { bottom, cut, measure, midX, seen } from "./measure.mjs";

const CLI = fileURLToPath(new URL("../../cli/ofini.mjs", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "ofini-defaults-"));
const SENTENCE = "Too many meetings on Monday mornings, we should move at least two of them to Thursday";
const r1 = (v) => (v == null ? null : Math.round(v * 10) / 10);
const text = (d, w) => d.items.find((i) => i.text?.startsWith(w));

const slide = "1";
const STUDIOS = {
  vector: {
    three: { shape: [1, 2, 3].map(() => ["add_shape", { type: "rect" }]), text: ["One", "Two", "Three"].map((t) => ["add_text", { text: t }]) },
    long: ["add_text", { text: SENTENCE }],
    plan: [
      ["centered on the page", [["a", "add_text", { text: "Summer Night", fontSize: 120, y: 300 }], ["b", "align_layers", { ids: [{ $ref: "a.id" }], mode: "centerH", toPage: true }]], (d) => midX(seen(text(d, "Summer"))) - d.space.w / 2],
      ["box 24 px below a text", [["a", "add_text", { text: "Summer Night", fontSize: 120, x: 100, y: 300 }], ["b", "add_shape", { type: "rect", x: 100, y: 800 }], ["c", "distribute_layers", { ids: [{ $ref: "a.id" }, { $ref: "b.id" }], axis: "y", gap: 24 }]], (d) => d.items.find((i) => i.type === "rect").box.y - bottom(seen(text(d, "Summer"))) - 24],
      ["centered again after a new font size", [["a", "add_text", { text: "Summer Night", fontSize: 40, y: 300 }], ["b", "set_style", { ids: [{ $ref: "a.id" }], fontSize: 120 }], ["c", "align_layers", { ids: [{ $ref: "a.id" }], mode: "centerH", toPage: true }]], (d) => midX(seen(text(d, "Summer"))) - d.space.w / 2],
    ],
    lint: ["lint_design", {}],
  },
  layout: { three: { table: [1, 2, 3].map(() => ["add_table", { data: [["A", "B"], ["1", "2"]] }]) } },
  slides: {
    three: { shape: [1, 2, 3].map(() => ["slides_add_shape", { slide, shape: "roundRect" }]), text: ["One", "Two", "Three"].map((t) => ["slides_add_shape", { slide, shape: "textbox", text: t }]) },
    long: ["slides_add_shape", { slide, shape: "textbox", text: SENTENCE, size: 28 }],
  },
  board: { long: ["board_add_sticky", { text: SENTENCE, x: 0, y: 0 }], long2: ["board_add_shape", { shape: "diamond", text: "Is the article still in stock?", x: 600, y: 0 }], three: { diagram: [1, 2, 3].map((n) => ["board_add_diagram", { kind: "timeline", items: [{ text: `A${n}` }, { text: `B${n}` }] }]) } },
  proto: {
    three: { shape: [1, 2, 3].map(() => ["proto_create", { nodes: [{ type: "rect", w: 100, h: 60 }] }]), "shape in the phone": [1, 2, 3].map(() => ["proto_create", { parent: "PHONE", nodes: [{ type: "rect", w: 100, h: 60 }] }]) },
    long: ["proto_create", { nodes: [{ type: "text", text: SENTENCE }], parent: "PHONE" }],
  },
  scene: { three: { title: ["One", "Two", "Three"].map((t) => ["scene_title", { text: t, start: 0, dur: 3 }]) }, long: ["scene_title", { text: SENTENCE, start: 5, dur: 3 }] },
  world: { three: { object: ["box", "sphere", "cone"].map((type) => ["world_create", { objects: [{ type }] }]) } },
};
const KIND_ARGS = { proto: ["--template", "phone"], world: ["--template", "studio"] };
const HELLO = { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "defaults", version: "1" } };

async function open(kind) {
  const file = join(dir, `${kind}.ofini`);
  execFileSync(process.execPath, [CLI, "new", kind, file, "-f", ...(KIND_ARGS[kind] || [])], { stdio: "pipe" });
  const app = await openApp([{ name: `${kind}.ofini`, bytes: readFileSync(file) }]);
  await app.rpc("initialize", HELLO);
  return { run: caller(app.rpc), boxes: () => app.journey.eval(readBoxes), close: app.close };
}

const cut3 = (a, b) => [0, 1, 2].every((k) => Math.min(a[1][k], b[1][k]) - Math.max(a[0][k], b[0][k]) > 1e-3);
function onEachOther(list) {
  let n = 0;
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const [a, b] = [list[i], list[j]];
    if (a.box3 ? cut3(a.box3, b.box3) : ((c) => c.w > 1 && c.h > 1)(cut(a.box, b.box))) n++;
  }
  return n;
}
/** Does an answer hold a position and a size of the new thing? */
const saysWhere = (r) => /"(x|min|bounds|box)":/.test(JSON.stringify(r)) && /"(w|max|bounds|box|width)":/.test(JSON.stringify(r));

const results = [];
const only = process.argv.includes("--only") ? process.argv[process.argv.indexOf("--only") + 1].split(",") : Object.keys(STUDIOS);
for (const studio of only) {
  const probe = STUDIOS[studio];
  const fresh = async (fn) => {
    const o = await open(studio);
    try {
      const phone = studio === "proto" ? (await o.run("proto_describe")).lines[0].trim().split(" ")[0] : null;
      return await fn((tool, input) => o.run(tool, JSON.parse(JSON.stringify(input).replaceAll("PHONE", phone))), o.boxes);
    } finally {
      await o.close();
    }
  };
  const note = (r) => (results.push({ studio, ...r }), console.log(studio, JSON.stringify(r)));
  for (const [what, steps] of Object.entries(probe.three || {}))
    await fresh(async (run, boxes) => {
      const old = new Set((await boxes()).items.map((i) => i.id));
      const tops = [];
      let answer;
      for (const [tool, input] of steps) {
        const before = new Set([...old, ...tops.flatMap((t) => t.ids)]);
        answer = await run(tool, input);
        const made = (await boxes()).items.filter((i) => !before.has(i.id) && (i.box || i.box3));
        const b = made[0]?.box3 ? made[0] : made.length > 1 ? { box: made.reduce((u, i) => { const x = Math.min(u.x, i.box.x); const y = Math.min(u.y, i.box.y); return { x, y, w: Math.max(u.x + u.w, i.box.x + i.box.w) - x, h: Math.max(u.y + u.h, i.box.y + i.box.h) - y }; }, made[0].box) } : made[0];
        tops.push({ ids: made.map((i) => i.id), ...b });
      }
      note({ probe: "three", what, tool: steps[0][0], pairsOnEachOther: onEachOther(tops), of: 3, at: tops.map((t) => (t.box3 ? t.box3[0] : [t.box.x, t.box.y])), answerSaysWhere: saysWhere(answer) });
    }).catch((e) => note({ probe: "three", what, error: e.message.slice(0, 300) }));
  for (const key of ["long", "long2"].filter((k) => probe[k]))
    await fresh(async (run, boxes) => {
      const [tool, input] = probe[key];
      const answer = await run(tool, input);
      const d = await boxes();
      const words = (input.text || input.nodes?.[0].text).slice(0, 12);
      const i = d.items.find((x) => x.text?.startsWith(words));
      const m = measure({ ...d, items: d.items.filter((x) => x === i || x.id === i.screen) });
      note({ probe: "long", tool, box: i.box, words: i.ink, sticksOutOfBox: m.spill[0]?.px ?? 0, sticksOutOfPage: m.outside[0]?.px ?? 0, answerWarns: /overflow|fit|long|outside/i.test(JSON.stringify(answer)) });
    }).catch((e) => note({ probe: "long", error: e.message.slice(0, 300) }));
  for (const [what, steps, error] of probe.plan || [])
    for (const how of ["one plan", "single calls"])
      await fresh(async (run, boxes) => {
        if (how === "one plan") await run("run_plan", { steps: steps.map(([id, tool, args]) => ({ id, tool, args })) });
        else {
          const got = {};
          for (const [id, tool, args] of steps) got[id] = await run(tool, JSON.parse(JSON.stringify(args).replace(/\{"\$ref":"(\w+)\.id"\}/g, (_, k) => JSON.stringify(got[k].id))));
        }
        note({ probe: "plan", what, how, error: r1(error(await boxes())) });
      }).catch((e) => note({ probe: "plan", what, how, failed: e.message.slice(0, 300) }));
}
if (process.argv.includes("--out")) writeFileSync(process.argv[process.argv.indexOf("--out") + 1], `${JSON.stringify(results, null, 1)}\n`);
