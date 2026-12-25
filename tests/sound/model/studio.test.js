// The Sound Studio in the app: the Labs switch, routing, commands, menus, the silent runtime and the terminal (SO-A1).
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createStudioRegistry } from "../../../app/src/studios/registry.js";
import { installSoundLabs, SOUND_MENUS, SOUND_STUDIO } from "../../../app/src/studios/sound.js";
import { blankEntries } from "../../../app/src/commands/new-blank.js";
import { registerSoundCommands, SOUND_COMMANDS, soundMenuItems } from "../../../app/src/commands/sound.js";
import { editableStudios, naturalStudio } from "../../../app/src/core/tab-studio.js";
import { labsOff } from "../../../app/src/ui/labs-card.js";
import { createSoundRuntime } from "../../../app/src/platform/sound/index.js";
import { compilePlan } from "../../../app/src/engine/sound/plan.js";
import { decodePlan } from "../../../app/src/engine/sound/plan-bin.js";
import { starterModel } from "../../../app/src/engine/sound/model.js";
import { main } from "../../../cli/lib/main.mjs";

test("the studio exists only with the Labs switch, which is off", () => {
  assert.match(readFileSync(new URL("../../../app/src/core/app.js", import.meta.url), "utf8"), /^ {2}labsSound: false,/m);
  const reg = createStudioRegistry();
  const app = { prefs: { labsSound: false }, on: (_e, fn) => (app.changed = fn) };
  installSoundLabs(app, reg);
  assert.equal(reg.hasStudio("sound"), false);
  assert.deepEqual(blankEntries(reg.listStudios()), []);
  app.prefs.labsSound = true;
  app.changed("labsSound");
  app.changed("*");
  assert.deepEqual(reg.studioIds(), ["sound"]);
  assert.equal(blankEntries(reg.listStudios())[0].label, "Blank Sound");
});

test("a song belongs to the Sound Studio, and with the switch off a card offers to turn it on", () => {
  const doc = { office: { kind: "sound" }, studio: "sound" };
  assert.equal(naturalStudio(doc), "sound");
  assert.deepEqual(editableStudios(doc), ["sound"]);
  assert.deepEqual(labsOff(doc, { labsSound: false }), { studio: "sound", pref: "labsSound" });
  assert.equal(labsOff(doc, { labsSound: true }), null);
});

test("commands belong to the studio, need an open song and stand in the menus once", () => {
  const got = new Map();
  registerSoundCommands({ registerCommand: (id, c) => (assert.ok(!got.has(id), id), got.set(id, c)) });
  assert.equal(got.size, SOUND_COMMANDS.length);
  for (const [id, c] of got) {
    assert.match(id, /^sound\./);
    assert.deepEqual(c.studios, ["sound"]);
    assert.equal(c.enabled({ studio: "vector" }), false);
    assert.equal(c.enabled({ studio: "sound", soundUI: { readOnly: true } }), false);
  }
  for (const m of SOUND_MENUS) {
    const items = soundMenuItems(m.label);
    assert.ok(items.length && items[0] !== "-" && items.at(-1) !== "-", m.label);
  }
  for (const c of SOUND_COMMANDS) if (c.menu) assert.ok(SOUND_MENUS.some((m) => m.label === c.menu), c.id);
  assert.deepEqual(SOUND_STUDIO.tools, []);
});

test("the silent runtime keeps time, loops, survives edits and renders silence of the right length", async () => {
  let clock = 0;
  const rt = createSoundRuntime({ now: () => clock });
  await assert.rejects(rt.start(), /No song/);
  const plan = compilePlan(starterModel("beat"));
  await rt.load(plan, async () => null);
  await rt.start(4800);
  clock = 1000;
  assert.equal(rt.position(), 52800);
  await rt.patch({ ...plan, rate: 96000 });
  assert.equal(rt.position(), 105600);
  await rt.patch(plan);
  assert.equal(rt.stop(), 52800);
  clock = 5000;
  assert.equal(rt.position(), 52800);
  await rt.start(0, { loop: [0, 24000] });
  clock = 5600;
  assert.equal(rt.position(), 28800 % 24000);
  assert.equal(rt.meters().tracks.t1.peak[0], -Infinity);
  const { channels } = await rt.renderOffline(plan, { from: 100, to: 400 });
  assert.equal(channels[1].length, 300);
});

test("ofini makes, describes and validates a song and writes its plan", async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "ofini-sound-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const run = async (...args) => {
    let out = "";
    const stream = { isTTY: false, write: (s) => ((out += s), true) };
    return { code: await main(args, { cwd, tmpdir: cwd, stdout: stream, stderr: stream, env: {} }), out };
  };
  assert.equal((await run("new", "sound", "a.ofini", "--template", "song")).code, 0);
  const d = await run("sound", "describe", "a.ofini", "--json");
  assert.equal(JSON.parse(d.out).tracks.length, 4, d.out);
  assert.equal((await run("sound", "validate", "a.ofini")).code, 0);
  assert.equal((await run("sound", "plan", "a.ofini")).code, 0);
  assert.equal(decodePlan(new Uint8Array(readFileSync(join(cwd, "a.ofsp")))).nodes.at(-1).id, "master");
  await run("new", "vector", "v.ofini");
  assert.equal((await run("sound", "describe", "v.ofini")).code, 4);
});
