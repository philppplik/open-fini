// Goals and pages of the export dialogs (engine/export/contract.js, studios/) and what a person has chosen (choice.js).
import test from "node:test";
import assert from "node:assert/strict";
import { defineExport, goalSettings, goalFormats, isOld, searchEntries, MAX_SHOWN } from "../../app/src/engine/export/contract.js";
import { createChoices, rememberDoc } from "../../app/src/engine/export/choice.js";
import { exportStudio, EXPORT_STUDIOS } from "../../app/src/engine/export/studios/index.js";
import { EXPORT_OPTIONS, EXPORT_FORMATS, availableFormats, normalizeExportSettings, visibleOptions, changedSettings } from "../../app/src/engine/export/options.js";
import { searchSettings } from "../../app/src/ui/settings-nav.js";

const ALL = new Set(["image/png", "image/jpeg", "image/webp", "image/avif"]);
const envOf = (studio, more = {}) => ({ pages: 3, hasSelection: true, layers: 2, facing: true, cmykDoc: false, wideGamut: false, encoders: ALL, userFonts: true, hasText: true, studio, dpi: 72, ...more });
const ENV = envOf("pixel");
const PIXEL = await exportStudio("pixel");
const choices = (o = {}) => createChoices({ def: PIXEL, env: ENV, ...o });

const small = (over = {}) => ({ studio: "x", goals: [{ id: "a", label: "A", icon: "i", hint: "h", settings: {}, formats: ["png"], show: ["format"] }], pages: [{ id: "p", label: "P", icon: "i", hint: "h", groups: [{ options: ["format"] }] }], ...over });

test("a registration that breaks a rule is refused with a sentence that says which", () => {
  assert.ok(defineExport(small()));
  const goal = small().goals[0];
  const page = small().pages[0];
  assert.throws(() => defineExport(small({ goals: [] })), /at least one goal/);
  assert.throws(() => defineExport(small({ goals: [goal, goal] })), /two goals are called a/);
  assert.throws(() => defineExport(small({ goals: [{ ...goal, label: "P" }] })), /names two entries/);
  assert.throws(() => defineExport(small({ goals: [{ ...goal, show: ["a", "b", "c", "d", "e", "f"] }] })), /more than 5 fields/);
  assert.throws(() => defineExport(small({ goals: [{ ...goal, checked: "2026-12-30" }] })), /date and the source/);
  assert.throws(() => defineExport(small({ pages: [page, { ...page, id: "q", label: "Q" }] })), /stands on two pages/);
  assert.throws(() => defineExport(small({ goals: ["a", "b", "c", "d", "e"].map((id) => ({ ...goal, id, label: id })) })), /more than 4 goals/);
});

for (const id of EXPORT_STUDIOS) {
  test(`${id}: every option of the schema stands on exactly one page, and nothing else does`, async () => {
    const def = await exportStudio(id);
    const env = envOf(id);
    const on = new Set(def.pages.flatMap((p) => (p.groups || []).flatMap((g) => g.options)));
    const known = new Set(["format", ...EXPORT_OPTIONS.map((o) => o.key)]);
    for (const k of on) assert.ok(known.has(k), `${k} is no option`);
    for (const f of availableFormats(env)) {
      for (const o of EXPORT_OPTIONS.filter((x) => x.formats.includes(f.id))) assert.ok(on.has(o.key), `${o.key} (${f.id}) is on no page`);
    }
  });

  test(`${id}: goals start with settings that are used as they are, and show only fields that apply`, async () => {
    const def = await exportStudio(id);
    for (const encoders of [ALL, new Set(["image/png", "image/jpeg"])]) {
      const env = envOf(id, { encoders });
      for (const g of def.goals) {
        const can = goalFormats(g, availableFormats(env));
        assert.ok(can.length, `${g.id} has no format here`);
        for (const format of can) {
          const want = goalSettings(g, env, availableFormats(env), format);
          const st = normalizeExportSettings(want, env);
          for (const [k, v] of Object.entries(want)) assert.deepEqual(st[k], v, `${g.id}/${format}: ${k}`);
        }
        for (const k of g.show) assert.ok(k === "format" || can.some((format) => visibleOptions(normalizeExportSettings(goalSettings(g, env, availableFormats(env), format), env), env).some((o) => o.key === k)), `${g.id} shows ${k}, which never applies`);
        assert.ok(g.show.length <= MAX_SHOWN);
      }
    }
  });
}

test("a change on top of a goal is an edit; the same value as the goal is none", () => {
  const c = choices();
  let x = c.start();
  assert.equal(x.goal, "web");
  assert.equal(c.settings(x).format, "webp");
  assert.equal(c.settings(x).width, 1600);
  x = c.set(x, "quality", 60);
  assert.deepEqual([...c.changed(x)], ["quality"]);
  assert.equal(c.settings(x).quality, 60);
  assert.deepEqual(c.set(x, "quality", 82).edits, {});
  assert.deepEqual(c.set(x, "quality", 900).edits, { quality: 100 }, "kept as it is used");
  assert.deepEqual(c.reset(x), { goal: "web", preset: null, format: null, edits: {} });
});

test("another format of a goal brings that format's values, keeps the changes, and is no change itself", () => {
  const c = choices();
  let x = c.set(c.start(), "format", "avif");
  assert.equal(x.format, "avif");
  assert.equal(c.settings(x).quality, 65);
  assert.equal(c.changed(x).size, 0);
  x = c.set(c.set(x, "width", 800), "format", "webp");
  assert.equal(x.format, null);
  assert.equal(c.settings(x).width, 800);
  assert.equal(c.settings(x, "jpeg").format, "jpeg", "for the size on a tile");
  x = c.set(x, "format", "png"); // not among the formats of this goal
  assert.equal(c.settings(x).format, "png");
  assert.deepEqual(c.set(x, "format", "webp").edits, { width: 800 });
});

test("remembered per document, then per studio; damaged and old entries still start", () => {
  const c = choices();
  const doc = { goal: "print", preset: null, format: "jpeg", edits: { quality: 70 }, at: 5 };
  const last = c.last({ goal: "email", preset: null, format: null, edits: {} });
  assert.equal(c.settings(c.start({ remembered: doc, last })).quality, 70);
  assert.equal(c.start({ remembered: { goal: "gone" }, last }).goal, "email");
  assert.equal(c.start({ remembered: "x", last: null }).goal, "web");
  // exportLast of 1.4.0-beta.5 and older: plain settings
  const old = c.start({ last: { format: "png", scale: 2, metadata: false } });
  assert.deepEqual([old.goal, c.settings(old).format, c.settings(old).scale, c.settings(old).metadata], [null, "png", 2, false]);
  // and the new entry is read by older versions as plain settings
  const st = normalizeExportSettings(last, ENV);
  assert.deepEqual([st.format, st.maxKB, st.width], ["jpeg", 1000, 1600]);
  assert.equal(c.start({ defaults: { format: "jpg", quality: 0.7 } }).goal, null);
  assert.equal(c.settings(c.start({ defaults: { format: "jpg", quality: 0.7 } })).quality, 70);
});

test("“Export as PNG…” uses the person's own settings in that format, not those of the last goal", () => {
  const c = choices();
  const x = c.start({ last: c.last(c.start()), format: "png" });
  assert.deepEqual([x.goal, c.settings(x).format, c.settings(x).sizeMode], [null, "png", "scale"]);
});

test("presets start from their settings and survive being deleted", () => {
  const presets = [{ name: "Shop", settings: { format: "jpeg", quality: 55, sizes: "1x, 2x" } }];
  const c = choices({ presets: () => presets });
  const x = c.set({ goal: null, preset: "Shop", format: null, edits: {} }, "quality", 60);
  assert.deepEqual([c.settings(x).quality, c.settings(x).sizes, [...c.changed(x)].join()], [60, "1x, 2x", "quality"]);
  const last = c.last(x);
  assert.equal(c.start({ last }).preset, "Shop");
  presets.length = 0;
  assert.equal(c.start({ last }).goal, "web");
});

test("the list of documents stays short and drops the oldest", () => {
  let all = {};
  for (let i = 0; i < 60; i++) all = rememberDoc(all, `d${i}`, { goal: "web", at: i });
  assert.equal(Object.keys(all).length, 50);
  assert.ok(all.d59 && all.d10 && !all.d9);
  assert.deepEqual(Object.keys(rememberDoc("broken", "a", { at: 1 })), ["a"]);
});

test("the search finds options by the words people use", () => {
  const index = searchEntries(PIXEL, EXPORT_OPTIONS, (s) => s, PIXEL.words);
  const first = (q) => searchSettings(index, q).map((e) => e.label);
  assert.ok(first("dpi").includes("Resolution"));
  assert.ok(first("transparent").includes("Background"));
  assert.equal(first("instagram")[0], "For Instagram");
  assert.ok(first("exif").includes("Include metadata"));
});

test("limits that were looked up more than a year ago are marked", () => {
  const g = PIXEL.goals.find((x) => x.id === "instagram");
  assert.equal(isOld(g, new Date("2027-06-01")), false);
  assert.equal(isOld(g, new Date("2028-01-15")), true);
  assert.equal(isOld({}, new Date()), false);
});

test("OpenRaster is offered in Pixel only; formats have a short name and a note", () => {
  assert.ok(!availableFormats(envOf("vector")).some((f) => f.id === "ora"));
  assert.ok(availableFormats(ENV).some((f) => f.id === "ora"));
  for (const f of EXPORT_FORMATS) assert.ok(f.name && f.note, f.id);
  assert.deepEqual(changedSettings(normalizeExportSettings({}, ENV), ENV), { format: "png" }, "the new options are off by default");
});
