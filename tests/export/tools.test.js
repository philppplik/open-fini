// Goals for the assistant and other programs (vibe/tools/export.js): the same settings as in the dialog.
import test from "node:test";
import assert from "node:assert/strict";
import { resolveExport, exportTools } from "../../app/src/vibe/tools/export.js";
import { PIXEL } from "../../app/src/engine/export/studios/pixel.js";
import { goalSettings } from "../../app/src/engine/export/contract.js";
import { normalizeExportSettings, availableFormats } from "../../app/src/engine/export/options.js";

const env = { studio: "pixel", pages: 1, dpi: 96, encoders: new Set(["image/webp", "image/avif"]) };
const app = { studio: "pixel", prefs: { exportPresets: [{ name: "Shop", settings: { format: "jpeg", quality: 60 } }] } };

test("a goal gives the settings of the dialog, in each of its formats", async () => {
  const formats = availableFormats(env);
  for (const g of PIXEL.goals) {
    for (const f of [undefined, ...g.formats]) {
      const { settings } = await resolveExport(app, { goal: g.id, format: f }, env);
      assert.deepEqual(settings, normalizeExportSettings(goalSettings(g, env, formats, f), env), `${g.id} ${f}`);
    }
  }
});

test("format and settings change a goal or a preset", async () => {
  const a = (await resolveExport(app, { goal: "web", format: "png", settings: { width: 800 } }, env)).settings;
  assert.deepEqual([a.format, a.sizeMode, a.width, a.keepSmall, a.metadata], ["png", "width", 800, true, false]);
  const b = (await resolveExport(app, { preset: "Shop", settings: { quality: 40 } }, env)).settings;
  assert.deepEqual([b.format, b.quality], ["jpeg", 40]);
  assert.equal((await resolveExport(app, { goal: "print", format: "jpg" }, env)).settings.format, "jpeg");
});

test("what is not there is said with what there is", async () => {
  await assert.rejects(resolveExport(app, { goal: "tiktok" }, env), /Unknown goal "tiktok"\. Goals: web, instagram/);
  await assert.rejects(resolveExport(app, { goal: "web", preset: "Shop" }, env), /not both/);
  await assert.rejects(resolveExport(app, { preset: "Nope" }, env), /Unknown preset/);
  await assert.rejects(resolveExport(app, { format: "bmp" }, env), /cannot be written here\. Formats: png/);
  await assert.rejects(resolveExport({ ...app, studio: "vector" }, { goal: "web" }, { ...env, studio: "vector" }), /vector studio has no export goals yet/);
});

test("the descriptions name the goals", () => {
  const doc = exportTools(app).find((t) => t.name === "export_document");
  for (const g of PIXEL.goals) assert.match(doc.description, new RegExp(`\\b${g.id}\\b`));
});
