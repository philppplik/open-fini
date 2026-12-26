// Finance templates: nothing is smaller than a phone can show, in every format, language and style.
import test from "node:test";
import assert from "node:assert/strict";
import { TEMPLATE_LIST as TEMPLATES, buildTemplate } from "../../app/src/scene/templates/index.js";
import { STYLE_IDS } from "../../app/src/scene/templates/styles.js";
import { drawPlot } from "../../app/src/scene/plot.js";
import { normalizeScene, duration, resolveClip } from "../../app/src/scene/model.js";

const sizeOf = (font) => Number(/([\d.]+)px/.exec(font)[1]);
/** A canvas that only notes the words it is asked to draw; a letter counts as 0.56 of the size. */
function paper(said) {
  const own = { font: "10px x", globalAlpha: 1, measureText: (s) => ({ width: String(s).length * sizeOf(own.font) * 0.56 }), fillText: (s) => said.push([s, sizeOf(own.font)]) };
  return new Proxy(own, { get: (o, k) => (k in o ? o[k] : () => {}), set: (o, k, v) => ((o[k] = v), true) });
}
const FORMATS = [[1920, 1080], [1080, 1920], [1080, 1080], [1080, 1350]];
const min = (w, h) => h * (h > w * 1.3 ? 0.02 : h > w * 1.1 ? 0.024 : 0.027);

for (const [w, h] of FORMATS)
  test(`finance charts are readable at ${w} x ${h}`, async () => {
    const small = [];
    for (const { id } of TEMPLATES.filter((t) => t.category === "finance"))
      for (const lang of ["en", "de"])
        for (const style of STYLE_IDS) {
          const k = await buildTemplate(id, { w, h, lang, style });
          const m = normalizeScene({ width: w, height: h, fps: 30, tracks: k.tracks, clips: k.clips });
          const t = Math.min(duration(m) * 0.6, 8);
          for (const c of Object.values(m.clips)) {
            if (c.kind === "text" && c.text.size < min(w, h) - 1) small.push(`${id} ${lang} ${style}: "${c.text.text}" ${c.text.size}`);
            if (c.kind === "text" && c.text.fitW > 0) {
              const wide = Math.max(...c.text.text.split("\n").map((q) => q.length)) * c.text.size * 0.53;
              const size = c.text.size * Math.min(1, c.text.fitW / wide);
              if (size < min(w, h) - 1) small.push(`${id} ${lang} ${style}: "${c.text.text}" shrinks to ${size.toFixed(1)}`);
            }
            if (c.kind !== "shape" || !c.shape.chart?.table) continue;
            const said = [];
            const r = resolveClip(c, t);
            drawPlot(paper(said), { ...r.shape, w: r.shape.w, h: r.shape.h }, { font: (weight, size) => `${weight} ${size}px x` });
            for (const [s, size] of said) if (size < min(w, h) - 1) small.push(`${id} ${lang} ${style}: "${s}" ${size.toFixed(1)}`);
            assert.ok(said.length || c.shape.chart.type === "spark", `${id} draws words`);
          }
        }
    assert.deepEqual([...new Set(small)].slice(0, 20), []);
  });
