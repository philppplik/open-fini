import { test } from "node:test";
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import { TEMPLATE_LIST, ASSET_LIST, CATEGORIES, ASSET_CATEGORIES, buildTemplate } from "../../app/src/scene/templates/index.js";
import { insertTemplate, sceneFromTemplate, toTemplateFile, readTemplateFile } from "../../app/src/scene/templates/use.js";
import { clipControls, setControls } from "../../app/src/scene/controls.js";
import { frameState } from "../../app/src/scene/evaluate.js";
import { withTextMotion, motionOf } from "../../app/src/scene/text-motion.js";
import { TEXT_PRESETS } from "../../app/src/scene/type.js";
import * as M from "../../app/src/scene/model.js";

const FORMATS = [[1920, 1080], [1080, 1920], [1080, 1080], [1080, 1350]];
const other = { text: "Etwas\nganz\nanderes", color: "#123456", number: 7, bool: false, data: "A: 1\nB: 2" };

for (const x of [...TEMPLATE_LIST, ...ASSET_LIST])
  test(`template ${x.id}: builds in every format and language, keeps its shape, and every control reaches a clip`, async () => {
    assert.ok((x.asset ? ASSET_CATEGORIES : CATEGORIES)[x.category], x.category);
    for (const s of [...x.name, ...x.about]) assert.ok(s.length > 2);
    for (const [w, h] of FORMATS)
      for (const lang of ["en", "de"]) {
        const comp = await buildTemplate(x.id, { w, h, lang });
        if (x.asset) assert.deepEqual([comp.width, comp.height], x.size, "its own frame, the same at 1080 lines");
        const model = sceneFromTemplate(comp);
        const id = Object.keys(model.clips)[0];
        const k = Object.values(model.comps)[0];
        assert.ok(Math.abs(M.duration(model) - x.dur) < 1e-6, `${M.duration(model)} s, listed ${x.dur} s`);
        assert.equal(Object.keys(k.clips).length, Object.keys(comp.clips).length);
        const text = JSON.stringify(comp);
        assert.ok(text.length < 90000 || gzipSync(text).length < 30000, `small in a project file: ${text.length} bytes, ${gzipSync(text).length} packed`);
        // no clip refers to a clip that is not there
        for (const c of Object.values(k.clips)) for (const ref of [c.parent, c.matte?.clip, c.stick?.to, ...(c.hug?.to || [])]) if (ref) assert.ok(k.clips[ref], `${c.id} → ${ref}`);
        for (let i = 0; i < 8; i++) assert.ok(frameState(model, (x.dur * (i + 0.5)) / 8).layers.length);
        const list = clipControls(model, "main", id);
        for (const ctl of list) {
          assert.ok(ctl.targets.length, `${ctl.id} is not connected`);
          for (const [cid, path] of ctl.targets) assert.ok(k.clips[cid], `${ctl.id} → ${cid}.${path}`);
        }
        const vals = Object.fromEntries(list.filter((c) => other[c.type] !== undefined).map((c) => [c.id, c.type === "number" ? Math.max(c.min ?? 1, Math.min(c.max ?? 99, 7)) : other[c.type]]));
        const next = setControls(model, "main", id, vals);
        assert.notEqual(JSON.stringify(Object.values(next.comps)[0].clips), JSON.stringify(k.clips));
        for (const c of clipControls(next, "main", id)) if (c.type === "color") assert.equal(c.value, "#123456");
      }
  });

test("the list has unique ids, and an unknown id is named", async () => {
  const ids = [...TEMPLATE_LIST, ...ASSET_LIST].map((x) => x.id);
  assert.equal(new Set(ids).size, ids.length);
  await assert.rejects(buildTemplate("nope"), /There is no template “nope”/);
});

test("a template is placed as one clip with values, twice with different ones", async () => {
  const comp = await buildTemplate("beat", { w: 1080, h: 1080 });
  let m = M.emptyScene({ width: 1080, height: 1080 });
  const a = insertTemplate(m, "main", comp, { start: 1, values: { accent: "#00ff00" } });
  const b = insertTemplate(a.model, "main", comp, { start: 20 });
  assert.equal(b.model.clips[a.id].start, 1);
  assert.notEqual(a.comp, b.comp);
  assert.equal(b.model.comps[b.comp].name, "On the beat 2");
  assert.equal(clipControls(b.model, "main", a.id).find((c) => c.id === "accent").value, "#00ff00");
  assert.notEqual(clipControls(b.model, "main", b.id).find((c) => c.id === "accent").value, "#00ff00");
});

test("an asset keeps its share of the picture in a larger film", async () => {
  const a = await buildTemplate("a-sticker", { w: 1920, h: 1080 });
  const b = await buildTemplate("a-sticker", { w: 3840, h: 2160 });
  assert.deepEqual([b.width, b.height], [a.width * 2, a.height * 2]);
  const r = insertTemplate(M.emptyScene({ width: 3840, height: 2160 }), "main", b, { start: 0 });
  assert.equal(r.model.comps[r.comp].width, 840);
});

test("template files: round trip, and clear errors", async () => {
  const comp = await buildTemplate("growth", {});
  const m = sceneFromTemplate(comp);
  const back = readTemplateFile(toTemplateFile(m, Object.keys(m.comps)[0]));
  assert.deepEqual(Object.keys(back.clips), Object.keys(comp.clips));
  assert.deepEqual(back.controls, Object.values(m.comps)[0].controls);
  assert.throws(() => readTemplateFile("x"), /not a Scene template file/);
  assert.throws(() => readTemplateFile("{}"), /not a Scene template file/);
  assert.throws(() => toTemplateFile(m, "zz"), /no composition/);
});

test("text motion: a preset per edge, recognized again, removed again", () => {
  const r = M.addClip(M.emptyScene({}), { type: "text", start: 0, dur: 4, text: { text: "Hello there", anim: { in: "fade" } } });
  for (const [id, p] of Object.entries(TEXT_PRESETS)) {
    const edge = p.loop ? "loop" : "in";
    const m = withTextMotion(r.model, r.id, edge, id);
    assert.equal(motionOf(m.clips[r.id], edge).id, id);
    if (!p.loop) assert.equal(m.clips[r.id].text.anim.in, "none");
    assert.equal(withTextMotion(m, r.id, edge, null).clips[r.id].text.ani, undefined);
  }
  assert.throws(() => withTextMotion(r.model, r.id, "in", "zap"), /Unknown text animation “zap”/);
  assert.throws(() => withTextMotion(r.model, r.id, "in", "wave"), /continuously/);
});
