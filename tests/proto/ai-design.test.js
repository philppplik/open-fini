// Proto Studio assistant generators and checks (proto/ai-design.js): every generator's operations apply as ONE batch
// to the model they were computed for and leave it valid; checks and pictures are pure (plain models built with the
// template builder, synthetic RGBA pixels).
import test from "node:test";
import assert from "node:assert/strict";
import * as D from "../../app/src/proto/ai-design.js";
import { createBuilder, templateModel } from "../../app/src/proto/templates/builder.js";
import { designSystem } from "../../app/src/proto/templates/system.js";
import { apply } from "../../app/src/engine/proto/ops.js";
import { validate } from "../../app/src/engine/proto/validate.js";
import { seededRandom } from "../../app/src/engine/proto/ids.js";
import { variableValue } from "../../app/src/engine/proto/variables.js";
import { contrastRatio } from "../../app/src/engine/proto/lint.js";

const blank = () => templateModel({ created: "2026-01-01T00:00:00.000Z" });
/** Applies a generator's ops as one batch and checks the model is valid. */
function commit(model, r) {
  assert.ok(r.ops.length, "the generator made operations");
  const next = apply(model, { op: "batch", ops: r.ops }).model;
  assert.deepEqual(validate(next).errors, []);
  return next;
}
const page0 = (m) => Object.keys(m.pages)[0];
const byName = (m, name, type) => Object.values(m.nodes).find((n) => n.name === name && (!type || n.type === type));
const varId = (m, name) => Object.entries(m.vars.items).find(([, v]) => v.name === name)?.[0];
const card = (title, extra = {}) => ({ type: "column", name: "Card", w: 300, pad: 16, gap: 8, fill: "#ffffff", ...extra, children: [{ type: "text", name: "Title", text: title, size: 20, weight: 600 }, { type: "text", name: "Body", text: "Lorem ipsum dolor sit amet", size: 14 }] });
const HOME = { name: "Home", device: "desktop", spec: { pad: 80, gap: 48, children: [{ type: "text", ref: "hero", text: "Welcome to Acme", size: 56, weight: 700 }, { type: "row", ref: "cards", name: "Cards", gap: 24, children: [card("One"), card("Two"), card("Three"), card("Four")] }, { type: "instance", ref: "cta", of: "Button", props: { label: "Get started" } }] } };

test("designSystemOps builds tokens, styles and components as one batch, and merges with what exists", () => {
  const m0 = blank();
  const r = D.designSystemOps(m0, { brand: "#0e7490", font: "Manrope", radius: 6, components: ["Button", "Card"] }, { random: seededRandom(2) });
  const m = commit(m0, r);
  assert.deepEqual(Object.keys(r.result.components).sort(), ["Button", "Card"]);
  assert.equal(r.result.created.collections.length, 2);
  const coll = Object.values(m.vars.collections).find((c) => c.name === "Color");
  assert.deepEqual(coll.modes.map((x) => x.name), ["Light", "Dark"]);
  assert.equal(variableValue(m, varId(m, "radius/md")), 6);
  assert.equal(Object.values(m.styles).find((s) => s.name === "Body/Regular").value.font, "Manrope");
  assert.equal(m.nodes[r.result.components.Button].type, "componentSet");
  // again: everything exists, nothing changes
  const again = D.designSystemOps(m, { brand: "#ff0000", components: ["Button", "Card"] });
  assert.equal(again.ops.length, 0);
  assert.match(again.result.notes.join(" "), /reused by name/);
  // more components later: tokens reused, only the new components, placed right of the old ones
  const more = D.designSystemOps(m, { components: ["Button", "Badge"] }, { random: seededRandom(3) });
  const m2 = commit(m, more);
  assert.deepEqual(more.result.skipped, ["Button"]);
  assert.deepEqual(Object.keys(more.result.components), ["Badge"]);
  assert.equal(more.result.created.variables, 0);
  assert.equal(Object.values(m2.vars.collections).filter((c) => c.name === "Color").length, 1);
  assert.ok(m2.nodes[more.result.components.Badge].x > 0, "placed right of the existing components");
  assert.throws(() => D.designSystemOps(m, { components: ["Carousel"] }), /Unknown component/);
});

test("appOps builds the system, screens left to right, links and a flow in one batch", () => {
  const m0 = blank();
  const r = D.appOps(m0, { screens: [HOME, { name: "Details", device: "phone", mode: "Dark", spec: { pad: 24, children: [{ type: "text", ref: "back", text: "Back" }] } }], links: [{ from: "Home", ref: "cta", to: "Details", transition: "smart" }, { from: "Details/back", to: "Home" }], system: { brand: "#7c3aed", components: ["Button"] } }, { random: seededRandom(4) });
  const m = commit(m0, r);
  const [home, details] = r.result.screens;
  assert.equal(m.pages[r.result.page].name, "Screens");
  assert.equal(m.nodes[home.id].w.value, 1440);
  assert.equal(m.nodes[details.id].w.value, 390);
  assert.ok(m.nodes[details.id].x >= 1440 + 100, "screens go left to right");
  assert.equal(m.nodes[home.refs.cta].type, "instance");
  assert.deepEqual(m.nodes[home.id].fills[0].color, { $var: varId(m, "color/bg") }, "the screen background is bound");
  assert.equal(Object.values(m.nodes[details.id].modes)[0], "dark");
  assert.equal(m.nodes[home.refs.cta].proto[0].do[0].to, details.id);
  assert.equal(m.nodes[home.refs.cta].proto[0].do[0].tr.type, "smart");
  assert.equal(m.pages[r.result.page].flows[0].start, home.id);
  assert.deepEqual(r.result.links, ["Home/cta → Details", "Details/back → Home"]);
  // with a system already there, none is created
  const r2 = D.appOps(m, { screens: [{ name: "Settings", device: "tablet" }] }, { random: seededRandom(5) });
  commit(m, r2);
  assert.equal(r2.result.system, null);
  assert.equal(r2.result.page, r.result.page, "the Screens page is reused");
  assert.throws(() => D.appOps(m0, { screens: [{ name: "A" }, { name: "a" }] }), /unique/);
  assert.throws(() => D.appOps(m0, { screens: [HOME], links: [{ from: "Home", ref: "nope", to: "Home" }] }), /no layer with ref or name “nope”/);
});

test("restyleOps changes brand, neutrals, fonts and radius, creates an extending brand and sets modes", () => {
  const m0 = commit(blank(), D.appOps(blank(), { screens: [HOME], system: { brand: "#4f46e5", components: ["Button", "Card"] } }, { random: seededRandom(6) }));
  const home = byName(m0, "Home", "frame").id;
  const brandVar = varId(m0, "color/brand");
  const surface = varId(m0, "color/surface");
  const surface0 = m0.vars.items[surface].values.light;
  const r = D.restyleOps(m0, { brand: "#be123c", font: "Manrope", headingFont: "Fraunces", radius: 12 });
  const m = commit(m0, r);
  assert.notEqual(m.vars.items[brandVar].values.light, m0.vars.items[brandVar].values.light);
  assert.ok(contrastRatio("#ffffff", m.vars.items[brandVar].values.light) >= 4.5, "the brand keeps white text readable");
  assert.equal(m.vars.items[surface].values.light, surface0, "neutrals stay unless neutral is given");
  const styles = Object.values(m.styles);
  assert.equal(styles.find((s) => s.name === "Body/Regular").value.font, "Manrope");
  assert.equal(styles.find((s) => s.name === "Heading/H1").value.font, "Fraunces");
  assert.equal(m.vars.items[varId(m, "radius/lg")].values[Object.keys(m.vars.items[varId(m, "radius/lg")].values)[0]], 18);
  assert.equal(byName(m, "Welcome to Acme", "text").text.style.font, "Fraunces", "text layers without a style follow (heading size)");
  // a brand collection: overrides live on the base variables; the frame selects it
  const b = D.restyleOps(m, { brandName: "Rose", brand: "#e11d48", apply: [home], modes: [{ id: home, mode: "Dark" }] });
  const m2 = commit(m, b);
  const rose = Object.entries(m2.vars.collections).find(([, c]) => c.name === "Rose");
  assert.ok(rose && rose[1].extends);
  assert.ok(m2.vars.items[brandVar].ext[rose[0]].light);
  assert.equal(m2.vars.items[brandVar].values.light, m.vars.items[brandVar].values.light, "the base value stays");
  assert.ok(Object.keys(m2.nodes[home].modes).length >= 1);
  assert.equal(variableValue(m2, brandVar, { [rose[0]]: "light" }), m2.vars.items[brandVar].ext[rose[0]].light);
  assert.throws(() => D.restyleOps(blank(), { brand: "#000000" }), /no color variables/);
  const nothing = D.restyleOps(m, {});
  assert.equal(nothing.ops.length, 0);
});

test("responsiveVariantOps makes tablet and phone copies with the same name that fit", () => {
  const m0 = commit(blank(), D.appOps(blank(), { screens: [{ ...HOME, spec: { ...HOME.spec, children: [...HOME.spec.children, { type: "frame", name: "Grid", w: "fill", layout: { type: "grid", cols: 4, gap: 24 }, children: [card("A", { w: "fill" }), card("B", { w: "fill" }), card("C", { w: "fill" }), card("D", { w: "fill" })] }, { type: "rect", name: "Banner", w: 1280, h: 320, fill: "#cccccc" }] } }], system: { components: ["Button"] } }, { random: seededRandom(7) }));
  const home = byName(m0, "Home", "frame").id;
  const r = D.responsiveVariantOps(m0, home, { random: seededRandom(8) });
  const m = commit(m0, r);
  const [tab, phone] = r.result.variants;
  assert.deepEqual([tab.width, phone.width], [834, 390]);
  for (const v of r.result.variants) {
    assert.equal(m.nodes[v.id].name, "Home", "the same name: code export merges the breakpoints");
    assert.equal(m.nodes[v.id].w.value, v.width);
    assert.deepEqual(v.overflow, [], `${v.width}: ${v.changes.join("; ")}`);
  }
  const kids = (id) => Object.values(m.nodes).filter((n) => n.parent === id);
  const phoneGrid = kids(phone.id).find((n) => n.name === "Grid");
  assert.equal(phoneGrid.layout.grid.cols.length, 1);
  assert.equal(kids(tab.id).find((n) => n.name === "Grid").layout.grid.cols.length, 3);
  assert.equal(kids(phone.id).find((n) => n.name === "Banner").w.mode, "fill");
  assert.ok(kids(phone.id).find((n) => n.name === "Welcome to Acme").text.style.size < 56);
  assert.ok(kids(phone.id).find((n) => n.name === "Cards").layout.wrap || kids(phone.id).find((n) => n.name === "Cards").layout.dir === "column");
  assert.ok(m.nodes[phone.id].layout.pad[1] < 80, "padding shrinks");
  assert.equal(kids(home).length, kids(phone.id).length, "the source is untouched and the copy complete");
  assert.throws(() => D.responsiveVariantOps(m0, home, { targets: [1600] }), /narrower targets/);
  assert.throws(() => D.responsiveVariantOps(m0, kids(home)[0].id), /top-level frame/);
});

test("findRepeats and extractOps turn repeated cards into a component with instances", () => {
  const b = createBuilder(blank(), { random: seededRandom(9) });
  const r0 = b.create([{ type: "frame", name: "Page", w: 1200, h: 800, layout: "column", gap: 24, children: [{ type: "row", name: "Cards", gap: 16, children: [card("One"), card("Two", { fill: "#fef3c7" }), card("Three")] }, { type: "row", name: "Tags", gap: 8, children: [{ type: "row", name: "Tag", pad: 4, children: [{ type: "text", text: "New" }] }, { type: "row", name: "Tag", pad: 4, children: [{ type: "text", text: "Sale" }] }] }] }]);
  const m0 = b.model;
  const list = D.findRepeats(m0, { ids: [r0.root] });
  assert.deepEqual(list.map((c) => [c.name, c.count]), [["Card", 3], ["Tag", 2]]);
  assert.ok(!list.some((c) => c.name === "Cards"), "a row that only holds cards is not a candidate");
  const r = D.extractOps(m0, { ids: [r0.root], candidates: [0] }, { random: seededRandom(10) });
  const m = commit(m0, r);
  const [x] = r.result.extracted;
  assert.equal(m.nodes[x.component].type, "component");
  assert.deepEqual(x.props, ["title", "body"]);
  const cards = Object.values(m.nodes).filter((n) => n.parent === byName(m, "Cards").id).sort((p, q) => (p.ord < q.ord ? -1 : 1));
  assert.deepEqual(cards.map((n) => n.type), ["component", "instance", "instance"], "same parent and order");
  assert.deepEqual(cards[1].props, { title: "Two" });
  assert.equal(cards[1].fills[0].color, "#fef3c7", "other differences stay");
  assert.equal(validate(m).errors.length, 0);
  // nothing repeats inside one card
  const none = D.extractOps(m0, { ids: [byName(m0, "Card").id] });
  assert.equal(none.ops.length, 0);
  assert.match(none.result.notes[0], /No repeated structures/);
  assert.throws(() => D.extractOps(m0, { ids: [r0.root], candidates: [7] }), /no candidate 7/);
});

test("a11yAudit finds and fixes contrast, targets, alt text, icon buttons, headings and small text", () => {
  const b = createBuilder(blank(), { random: seededRandom(11) });
  designSystem(b, { components: ["Button"] });
  const r0 = b.create([{ type: "frame", name: "Screen", w: 390, h: 844, layout: "column", gap: 16, pad: 24, fill: "#ffffff", children: [
    { type: "text", ref: "faint", text: "Barely visible", color: "#d4d4d8" },
    { type: "text", ref: "tiny", text: "Fine print", size: 10, color: "#18181b" },
    { type: "text", ref: "title", text: "Account", style: { text: "Heading/H2" } },
    { type: "image", ref: "img", name: "Team photo", w: 200, h: 120 },
    { type: "row", ref: "icon", name: "Search button", tag: "button", w: 20, h: 20, children: [{ type: "vector", name: "Icon/search", w: 16, h: 16, d: "M0 0L16 16" }] },
  ] }], { page: b.firstPage });
  const m0 = b.model;
  const a = D.a11yAudit(m0, { ids: [r0.root] });
  const ids = a.issues.map((i) => i.id);
  for (const id of [`contrast:${r0.refs.faint}`, `small-text:${r0.refs.tiny}`, `heading:${r0.refs.title}`, `alt-text:${r0.refs.img}`, `icon-button-name:${r0.refs.icon}`, `touch-target:${r0.refs.icon}`]) assert.ok(ids.includes(id), `${id} in ${ids.join(", ")}`);
  const contrastFix = a.issues.find((i) => i.id === `contrast:${r0.refs.faint}`).fix;
  assert.equal(contrastFix.ops[0].op, "node.bind", "a passing color variable is preferred");
  const f = D.a11yFixOps(a.issues);
  const m = commit(m0, { ops: f.ops });
  assert.equal(m.nodes[r0.refs.title].tag, "h2");
  assert.equal(m.nodes[r0.refs.img].alt, "Team photo");
  assert.equal(m.nodes[r0.refs.icon].a11y.label, "Search");
  assert.equal(m.nodes[r0.refs.tiny].text.style.size, 12);
  assert.ok(isBindingOf(m.nodes[r0.refs.faint].text.style.color));
  const after = D.a11yAudit(m, { ids: [r0.root] });
  for (const rule of ["contrast", "small-text", "alt-text", "icon-button-name"]) assert.ok(!after.issues.some((i) => i.rule === rule && i.fix), `${rule} fixed`);
  assert.ok(!after.issues.some((i) => i.rule === "touch-target" && i.layer === r0.refs.icon));
  // the outline: two h1 on one screen
  const two = createBuilder(blank(), { random: seededRandom(12) });
  const s = two.create([{ type: "frame", name: "S", w: 390, h: 400, layout: "column", children: [{ type: "text", text: "A", tag: "h1" }, { type: "text", text: "B", tag: "h1" }, { type: "text", text: "C", tag: "h3" }] }]);
  const out = D.a11yAudit(two.model, { ids: [s.root], rules: ["heading"] });
  assert.ok(out.issues.some((i) => /2 level 1 headings/.test(i.message)));
  assert.ok(out.issues.some((i) => /skips from h1 to h3/.test(i.message)));
  // without variables: the same hue, darker
  assert.ok(contrastRatio(D.passingColor("#93c5fd", "#ffffff", 4.5), "#ffffff") >= 4.5);
});
const isBindingOf = (v) => !!v && typeof v === "object" && typeof v.$var === "string";

test("copyList and copyOps read and write texts, instance properties and name paths", () => {
  const m0 = commit(blank(), D.appOps(blank(), { screens: [HOME], system: { components: ["Button"] } }, { random: seededRandom(13) }));
  const home = byName(m0, "Home", "frame").id;
  const list = D.copyList(m0, { ids: [home] });
  const hero = list.find((x) => x.text === "Welcome to Acme");
  assert.equal(hero.role, "heading");
  assert.equal(hero.path, "Home/Welcome to Acme");
  assert.ok(list.find((x) => x.text === "Lorem ipsum dolor sit amet").placeholder);
  const cta = list.find((x) => x.id.endsWith("#label"));
  assert.equal(cta.role, "button");
  const body = list.find((x) => x.text === "Lorem ipsum dolor sit amet");
  const r = D.copyOps(m0, { [hero.id]: "Ship faster", [cta.id]: "Start free trial", "Home/Cards/Card/Title": "First" , [body.id]: "Real copy" });
  const m = commit(m0, r);
  assert.equal(m.nodes[hero.id].text.runs[0].t, "Ship faster");
  assert.equal(m.nodes[hero.id].text.runs.length, 1);
  assert.equal(m.nodes[cta.id.split("#")[0]].props.label, "Start free trial");
  assert.ok(Object.values(m.nodes).some((n) => n.type === "text" && n.text.runs[0].t === "First"));
  assert.throws(() => D.copyOps(m0, { nope: "x" }), /Not a text layer/);
  assert.throws(() => D.copyOps(m0, { [`${cta.id.split("#")[0]}#missing`]: "x" }), /text properties: label/);
});

test("critiqueReport collects facts and a rubric", () => {
  const b = createBuilder(blank(), { random: seededRandom(14) });
  const r0 = b.create([{ type: "frame", name: "Messy", w: 600, h: 400, fill: "#ffffff", children: [
    { type: "text", text: "Title", size: 22, x: 20, y: 20 }, { type: "text", text: "Sub", size: 21, x: 22, y: 60 }, { type: "text", text: "Body", size: 16, x: 20, y: 100, color: "#f4f4f5" },
    { type: "frame", name: "Box", x: 300, y: 20, w: 200, h: 100, layout: { type: "flex", dir: "column", gap: 13, pad: 7 }, children: [card("x"), card("y")] },
  ] }]);
  const r = D.critiqueReport(b.model, { ids: [r0.root] });
  const f = r.frames[0];
  assert.deepEqual(f.typography.sizes.slice(0, 3), [22, 21, 20]);
  assert.ok(f.alignment.some((x) => /2 px apart/.test(x)), f.alignment.join("; "));
  assert.ok(f.spacing.offScale.includes(13) && f.spacing.offScale.includes(7));
  assert.ok(f.accessibility.contrast >= 1);
  assert.ok(f.components.repeatedNotComponents.length >= 1);
  assert.ok(f.tokens.unboundRatio > 0.5);
  assert.ok(r.rubric.length >= 6);
  assert.ok(f.typography.hierarchy > 1 && f.typography.hierarchy < 2, String(f.typography.hierarchy));
  assert.ok(r.hints.some((h) => /spacing off the scale: 7, 13/.test(h)), r.hints.join("; "));
});

test("segment and skeleton read bands, text, buttons and images from pixels", () => {
  const W = 200;
  const H = 300;
  const d = new Uint8ClampedArray(W * H * 4).fill(255);
  const put = (x, y, [r, g, bl]) => {
    const i = (y * W + x) * 4;
    d[i] = r;
    d[i + 1] = g;
    d[i + 2] = bl;
  };
  const rect = (x0, y0, x1, y1, c) => {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) put(x, y, c);
  };
  const text = (x0, y0, x1, y1, c) => {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (x % 3 === 0 && y % 4 !== 3) put(x, y, c);
  };
  rect(0, 0, W - 1, 30, [30, 41, 59]);
  text(10, 10, 60, 20, [255, 255, 255]);
  text(150, 10, 190, 20, [255, 255, 255]);
  text(20, 60, 150, 75, [17, 24, 39]);
  rect(40, 100, 160, 130, [37, 99, 235]);
  text(70, 110, 130, 120, [255, 255, 255]);
  for (let y = 160; y <= 260; y++) for (let x = 20; x <= 180; x++) put(x, y, [(x * 37 + y * 11) % 256, (x * 13 + y * 29) % 256, (x * 7 + y * 3) % 256]);
  const seg = D.segment(d, W, H);
  assert.equal(seg.background, "#ffffff");
  assert.equal(seg.bands.length, 4);
  assert.equal(seg.bands[0].filled, true);
  assert.equal(seg.bands[0].color, "#1e293b");
  assert.deepEqual(seg.bands[0].blocks.map((b) => b.kind), ["text", "text"]);
  assert.equal(seg.bands[1].blocks[0].kind, "text");
  assert.equal(seg.bands[2].blocks[0].kind, "box");
  assert.equal(seg.bands[2].blocks[0].label, "#ffffff");
  assert.equal(seg.bands[3].blocks[0].kind, "image");
  const sk = D.skeleton(seg, { width: 400, ocrLines: ["Acme", "Menu", "Welcome back", "Sign in"] });
  assert.equal(sk.fromOcr, true);
  assert.equal(sk.spec.w, 400);
  assert.equal(sk.spec.children.length, 4);
  assert.equal(sk.spec.children[0].fill, "#1e293b");
  assert.equal(sk.spec.children[0].layout.justify, "space-between");
  assert.deepEqual(sk.spec.children[0].children.map((c) => c.text), ["Acme", "Menu"]);
  assert.equal(sk.spec.children[2].children[0].name, "Button");
  assert.equal(sk.spec.children[2].children[0].children[0].text, "Sign in");
  assert.equal(sk.spec.children[3].children[0].type, "rect");
  // the skeleton is a valid proto_create spec
  const b = createBuilder(blank(), { random: seededRandom(15) });
  b.create([sk.spec]);
  assert.deepEqual(validate(b.model).errors, []);
  assert.equal(D.skeleton(seg, { ocrLines: ["only one"] }).fromOcr, false, "texts are used only when the counts match");
  assert.throws(() => D.segment(new Uint8ClampedArray(4), 10, 10), /RGBA/);
});
