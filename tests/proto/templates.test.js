// Starter templates of the Proto Studio (proto/templates/): every template builds a valid, deterministic design with
// Light/Dark color variables, component sets with variants, instances, connections and flows, original copy and a
// bounded size, quickly.
import test from "node:test";
import assert from "node:assert/strict";
import { TEMPLATES, buildTemplate } from "../../app/src/proto/templates/index.js";
import { validate } from "../../app/src/engine/proto/validate.js";
import { connections } from "../../app/src/engine/proto/interactions.js";
import { stringify } from "../../app/src/engine/proto/serialize.js";
import { createResolver } from "../../app/src/engine/proto/resolve.js";
import { layout } from "../../app/src/engine/proto/layout.js";
import { icon } from "../../app/src/proto/templates/system.js";

const CREATED = "2027-01-01T00:00:00.000Z";
const textOf = (n) => (n.text?.runs || []).map((r) => r.t).join("");
const strings = (v, out = []) => {
  if (typeof v === "string") out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => strings(x, out));
  else if (v && typeof v === "object") Object.values(v).forEach((x) => strings(x, out));
  return out;
};
const EMOJI = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/u;

test("the catalog lists five templates with labels, descriptions, icons and sizes", () => {
  assert.deepEqual(TEMPLATES.map((t) => t.id), ["marketing", "mobile", "dashboard", "design-system", "portfolio"]);
  for (const t of TEMPLATES) {
    assert.ok(t.label && t.description && t.icon, t.id);
    assert.ok(["desktop", "phone", "mixed"].includes(t.size), t.id);
  }
});

test("an unknown template id is refused with the list of ids", async () => {
  await assert.rejects(buildTemplate("nope"), /marketing, mobile, dashboard, design-system, portfolio/);
});

for (const { id } of TEMPLATES) {
  test(`template ${id} builds a valid, rich and deterministic design`, async () => {
    const t0 = performance.now();
    const m = await buildTemplate(id, { created: CREATED, title: "Starter" });
    const ms = performance.now() - t0;
    assert.ok(ms < 2000, `built in ${Math.round(ms)} ms`);
    assert.equal(m.meta.title, "Starter");
    const v = validate(m);
    assert.deepEqual(v.errors, []);

    const nodes = Object.values(m.nodes);
    assert.ok(nodes.length > 150 && nodes.length < 2000, `${nodes.length} layers`);

    // variables: a Color collection with Light and Dark modes, and a Space collection
    const colls = Object.values(m.vars.collections);
    const color = colls.find((c) => c.name === "Color");
    assert.deepEqual(color.modes.map((x) => x.name), ["Light", "Dark"]);
    assert.ok(colls.some((c) => c.name === "Space"));
    assert.ok(Object.keys(m.vars.items).length >= 40);

    // components with variants, and instances of them
    const sets = nodes.filter((n) => n.type === "componentSet");
    assert.ok(sets.length >= 8, `${sets.length} component sets`);
    assert.ok(nodes.filter((n) => n.type === "instance").length >= 12);

    // pages: the template's own page first, then Components
    const pages = Object.values(m.pages).sort((a, b) => (a.ord < b.ord ? -1 : 1));
    assert.ok(pages.length >= 2);
    assert.equal(pages[1].name, "Components");
    const first = pages[0];
    const tops = nodes.filter((n) => n.page === first.id && n.parent == null);
    assert.ok(tops.length >= 3);
    for (const n of tops) assert.equal(n.layout?.type, "flex", `${n.name} uses auto layout`);

    // prototype: flows and connections between screens
    assert.ok((first.flows || []).length >= 1);
    for (const f of first.flows) assert.ok(m.nodes[f.start], `flow ${f.name} starts on a frame`);
    assert.ok(connections(m, first.id).length >= 5);

    // copy: no placeholder text, no emoji
    const copy = [...nodes.map(textOf), ...nodes.flatMap((n) => strings(n.props || {}))].join("\n");
    assert.doesNotMatch(copy, /lorem|ipsum/i);
    assert.doesNotMatch(copy, EMOJI);

    // deterministic for a seed and a date; another seed gives other ids
    const again = await buildTemplate(id, { created: CREATED, title: "Starter" });
    assert.equal(stringify(again), stringify(m));
    const other = await buildTemplate(id, { created: CREATED, title: "Starter", seed: 2 });
    assert.notEqual(stringify(other), stringify(m));
  });
}

test("the mobile template sets the Dark mode on its dark screens", async () => {
  const m = await buildTemplate("mobile", { created: CREATED });
  const color = Object.entries(m.vars.collections).find(([, c]) => c.name === "Color");
  const dark = Object.values(m.nodes).filter((n) => n.parent == null && n.modes?.[color[0]] === "dark");
  assert.deepEqual(dark.map((n) => n.name).sort(), ["Home (dark)", "Plant detail (dark)", "Settings (dark)"]);
  for (const n of dark) assert.deepEqual([n.w.value, n.h.value], [390, 844]);
});

test("icons keep the flags of arc commands when they are scaled", () => {
  const d = icon("users", { size: 20 }).d;
  assert.match(d, /a 2\.92 2\.92 0 1 0 0 5\.83/);
});

test("no template places top-level layers over each other", async () => {
  for (const { id } of TEMPLATES) {
    const m = await buildTemplate(id);
    const res = createResolver(m);
    const boxes = Object.values(m.nodes).filter((n) => n.parent == null).map((n) => {
      const r = res.tree(n.id);
      const b = layout(r, { origin: true }).boxes.get(r.key);
      return { name: n.name, page: n.page, x: n.x, y: n.y, w: b.w, h: b.h };
    });
    for (const a of boxes) for (const b of boxes) if (a !== b && a.page === b.page) assert.ok(a.x >= b.x + b.w || b.x >= a.x + a.w || a.y >= b.y + b.h || b.y >= a.y + a.h, `${id}: ${a.name} and ${b.name} overlap`);
  }
});
