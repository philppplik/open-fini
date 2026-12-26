// Presentation app: the look of objects (gradients, crop, masks, shapes, effects) and operations on several objects.
import test from "node:test";
import assert from "node:assert/strict";
import * as M from "../../app/src/office/slides/model.js";
import * as L from "../../app/src/office/slides/look.js";
import { OfficeProject } from "../../app/src/core/office.js";
import { slidesTools } from "../../app/src/vibe/tools/office-slides.js";
import { groundsOf } from "../../app/src/office/slides/contrast.js";
import { chartItems } from "../../app/src/office/slides/render.js";
import * as O from "../../app/src/office/slides/objects.js";
import { morphPairs } from "../../app/src/office/slides/transitions.js";
import * as S from "../../app/src/office/slides/suggest.js";
import { snapMove, snapResize } from "../../app/src/office/slides/guides.js";

const deckWith = (...els) => {
  let deck = M.createDeck({ template: "blank" });
  const slide = deck.slides[0].id;
  const ids = els.map((e) => {
    const r = M.addElement(deck, slide, { type: "shape", shape: "rect", w: 100, h: 50, ...e });
    deck = r.deck;
    return r.id;
  });
  return { deck, slide, ids, el: (d, i) => M.slideById(d, slide).elements.find((e) => e.id === ids[i]) };
};

test("look: every shape stays inside its box and hostile values are dropped", () => {
  for (const s of L.SHAPES) for (const [w, h] of [[200, 100], [60, 240], [1, 1]]) {
    const d = L.shapePath(s, w, h);
    assert.ok(d.length > 1, s);
    for (const [, ...v] of d) v.forEach((n, i) => assert.ok(n >= -0.01 && n <= (i % 2 ? h : w) + 0.01, `${s} ${w}x${h}: ${n}`));
  }
  const e = M.normElement({ type: "shape", shape: "path", path: { d: "M0 0L1 1<script>", w: 1, h: 1 }, gradient: { stops: [{ at: 0, color: "url(x)" }, { at: 1, color: "#fff" }] }, opacity: 7, dash: "x", shadow: { alpha: 0 } });
  assert.equal(e.shape, "rect");
  for (const k of ["path", "gradient", "opacity", "dash", "shadow"]) assert.equal(e[k], undefined, k);
  assert.deepEqual(L.parsePath("M0 0 10 0L10 10Z"), [["M", 0, 0], ["L", 10, 0], ["L", 10, 10], ["Z"]]);
});

test("look: gradients, crop and cover", () => {
  const g = L.normGradient({ angle: -90, stops: [{ at: 1, color: "#FF0000" }, { at: 0, color: "#0000ff" }] });
  assert.equal(g.angle, 270);
  assert.deepEqual(g.stops.map((s) => s.color), ["#0000ff", "#ff0000"]);
  const line = L.gradientLine({ type: "linear", angle: 90 }, 100, 40);
  assert.deepEqual(Object.values(line).map((v) => Math.round(v) + 0), [50, 0, 50, 40]);
  assert.equal(L.gradientCss({ ...g, angle: 0 }), "linear-gradient(90deg, #0000ff 0%, #ff0000 100%)");
  assert.equal(L.normCrop({ l: 0.6, r: 0.6 }), null);
  const c = L.coverCrop(200, 100, 100, 100);
  assert.deepEqual(c, { l: 0.25, t: 0, r: 0.25, b: 0 });
  assert.deepEqual(L.cropBox({ w: 100, h: 100, crop: c }), { x: -50, y: 0, w: 200, h: 100 });
});

test("groups are picked, aligned and copied as one", () => {
  const { deck, slide, ids, el } = deckWith({ x: 10, y: 10 }, { x: 300, y: 80 }, { x: 150, y: 40 });
  const g = O.group(deck, slide, [ids[0], ids[2]]);
  const s = M.slideById(g.deck, slide);
  assert.deepEqual(O.withGroups(s, [ids[0]]).sort(), [ids[0], ids[2]].sort());
  const a = O.align(g.deck, slide, O.withGroups(s, [ids[0]]), "left");
  assert.equal(el(a, 0).x, 0, "a single group goes to the slide's edge");
  assert.equal(el(a, 2).x, 140, "and keeps its inner distances");
  const d = M.duplicateElements(g.deck, slide, [ids[0], ids[2]]);
  const copies = M.slideById(d.deck, slide).elements.filter((e) => d.ids.includes(e.id));
  assert.equal(copies[0].group, copies[1].group);
  assert.notEqual(copies[0].group, g.group);
  assert.ok(M.slideById(O.ungroup(g.deck, slide, [ids[0]]), slide).elements.every((e) => !e.group));
});

test("distribute gives equal gaps, resizeTo scales text only with a corner", () => {
  const { deck, slide, ids, el } = deckWith({ x: 0 }, { x: 110 }, { x: 400, w: 200 });
  const d = O.distribute(deck, slide, ids, "horizontal");
  assert.deepEqual([0, 1, 2].map((i) => el(d, i).x), [0, 200, 400]);
  const els = M.slideById(deck, slide).elements.filter((e) => ids.includes(e.id));
  const from = M.bounds(els);
  assert.equal(O.resizeTo(els, from, { ...from, w: from.w * 2, h: from.h * 2 }).get(ids[0]).style.size, els[0].style.size * 2);
  assert.equal(O.resizeTo(els, from, { ...from, w: from.w * 2 }).get(ids[0]).style, undefined);
});

test("the format painter carries the look, not content or place", () => {
  const { deck, slide, ids, el } = deckWith({ x: 0, fill: "#ff0000", opacity: 0.5, style: { size: 40, bold: true } }, { x: 200, text: "Keep" });
  const d = O.applyFormat(deck, slide, [ids[1]], O.takeFormat(el(deck, 0)));
  const e = el(d, 1);
  assert.deepEqual([e.fill, e.opacity, e.style.size, e.style.bold, e.text, e.x], ["#ff0000", 0.5, 40, true, "Keep", 200]);
  assert.equal(el(O.applyFormat(d, slide, [ids[1]], O.takeFormat(M.normElement({ type: "shape" }))), 1).opacity, undefined, "effects are taken off again");
});

test("a new theme recolors objects in the old theme's colors, other colors stay", () => {
  const { deck, slide, ids, el } = deckWith({ fill: M.createDeck({}).theme.accent }, { fill: "#123456" });
  const to = M.THEMES.find((t) => t.accent !== deck.theme.accent);
  const d = M.applyTheme(deck, to.id);
  assert.equal(el(d, 0).fill, to.accent);
  assert.equal(el(d, 1).fill, "#123456");
  const tint = L.mixColor(deck.theme.accent, deck.theme.bg, 0.22);
  const y = deckWith({ fill: tint }, { fill: deck.theme.accent, style: { color: "#ffffff" } });
  const bold = M.applyTheme(y.deck, "bold");
  assert.equal(y.el(bold, 0).fill, L.mixColor(bold.theme.accent, bold.theme.bg, 0.22), "steps of a color follow");
  assert.equal(y.el(bold, 1).style.color, "#111827", "lettering stays readable on yellow");
});

test("pictures: a side handle crops instead of distorting, crop mode keeps the picture in place", () => {
  const e = M.normElement({ type: "image", media: "m", x: 0, y: 0, w: 200, h: 100 }); // a 400×200 picture
  const c = L.refitCrop(e, 400, 200, 100, 100);
  assert.deepEqual(c, { l: 0.25, t: 0, r: 0.25, b: 0 });
  assert.equal(L.refitCrop({ ...e, w: 100, h: 100, crop: c }, 400, 200, 200, 100), null, "and back again");
  assert.deepEqual(L.refitCrop(e, 400, 200, 400, 100), { l: 0, t: 0.25, r: 0, b: 0.25 }, "it grows when there is no more picture");
  assert.deepEqual(L.cropSides(e, { L: 50 }), { l: 0.25, t: 0, r: 0, b: 0 });
  assert.deepEqual(L.cropSides({ ...e, flipH: true }, { L: 50 }), { l: 0, t: 0, r: 0.25, b: 0 });
  assert.deepEqual(L.cropShift({ ...e, w: 100, crop: c }, 500, 0), { l: 0, t: 0, r: 0.5, b: 0 }, "it cannot leave its frame");
});

test("smart guides: edges, centers and equal spacing", () => {
  const slide = { w: 960, h: 540 };
  const a = { x: 100, y: 100, w: 100, h: 50 }, b = { x: 240, y: 100, w: 100, h: 50 };
  const s = snapMove({ x: 377, y: 113, w: 90, h: 50 }, [a, b], slide, 6);
  assert.deepEqual([s.dx, s.dy], [3, 0], "beside two objects with a gap of 40");
  assert.deepEqual(s.gaps.map((g) => g.value), [40, 40]);
  const mid = snapMove({ x: 202, y: 110, w: 37, h: 20 }, [a, b], slide, 6);
  assert.deepEqual(mid.gaps.length ? mid.gaps[0].value === mid.gaps[1].value : mid.guides.length > 0, true);
  const r = snapResize({ x: 100, y: 300, w: 137, h: 50 }, "e", [a, b], slide, 6);
  assert.equal(r.dx, 3);
  assert.equal(r.guides[0].v, 240);
});

test("layout suggestions keep the text, one after another", () => {
  let deck = M.createDeck({ template: "pitch" });
  const id = deck.slides[1].id;
  const before = S.contentOf(deck.slides[1]);
  const seen = new Set();
  for (const name of ["cards", "steps", "panel", "cards-color", "classic"]) {
    const o = S.suggest(deck, id).find((x) => x.id === name);
    seen.add(name);
    deck = M.updateSlide(deck, id, o.slide);
    const c = S.contentOf(M.slideById(deck, id));
    assert.equal(c.title.text, before.title.text, name);
    assert.deepEqual(c.paras, before.paras, name);
    for (const e of M.slideById(deck, id).elements) assert.ok(e.x >= 0 && e.y >= 0 && e.x + e.w <= 961 && e.y + e.h <= 541, `${name}: inside the slide`);
  }
  assert.ok(!M.slideById(deck, id).elements.some((e) => e.part), "back to title and text without leftovers");
  const m = M.addMedia(deck, { bytes: new Uint8Array([1]), mime: "image/png", w: 800, h: 600 });
  deck = M.addElement(m.deck, id, { type: "image", media: m.id, x: 0, y: 0, w: 80, h: 60 }).deck;
  const right = S.suggest(deck, id).find((x) => x.id === "picture-right").slide.elements.find((e) => e.type === "image");
  assert.ok(right.crop && right.w === 480 && right.h === 540, "the picture fills its half without distortion");
});

test("colors and fonts change the whole deck", () => {
  const deck = M.createDeck({ template: "pitch" });
  const d = S.applyFonts(S.applyColors(deck, "berry"), "georgia-inter");
  assert.deepEqual([d.theme.bg, d.theme.accent, d.theme.heading, d.theme.body], ["#fdf2f8", "#a21caf", "Georgia", "Inter"]);
  assert.equal(d.master.elements[0].fill, "#a21caf", "master graphics follow");
  const b = M.updateSlide(d, M.MASTER_ID, { background: { color: "#123456" } });
  assert.deepEqual(M.backgroundOf(b, b.slides[0]), { color: "#123456" });
  assert.deepEqual(M.exportDeck(b).slides[0].background, { color: "#123456" });
});

test("sections: the name stays with the section when its first slide goes, sections move as a whole", () => {
  let d = M.createDeck({ template: "report" });
  const ids = d.slides.map((s) => s.id);
  d = M.updateSlide(d, ids[2], { section: "Results" });
  d = M.updateSlide(d, ids[4], { section: "End" });
  assert.deepEqual(M.sectionsOf(d).map((x) => [x.name, x.slides.length]), [["", 2], ["Results", 2], ["End", 2]]);
  assert.deepEqual(M.sectionsOf(M.deleteSlides(d, [ids[2]])).map((x) => [x.name, x.slides.length]), [["", 2], ["Results", 1], ["End", 2]]);
  const moved = M.moveSlides(d, [ids[2]], 0);
  assert.deepEqual(M.sectionsOf(moved).map((x) => [x.name, x.slides.length]), [["", 3], ["Results", 1], ["End", 2]]);
  assert.deepEqual(M.moveSection(d, ids[4], -1).slides.map((s) => ids.indexOf(s.id)), [0, 1, 4, 5, 2, 3]);
  assert.equal(M.deleteSlides(d, [ids[2], ids[3]]).slides.some((s) => s.section === "Results"), false);
});

test("morph finds the same object on both slides", () => {
  const { deck, slide, ids } = deckWith({ text: "A" }, { text: "B", shape: "ellipse" });
  const r = M.duplicateSlide(deck, slide);
  const twice = M.duplicateSlide(r.deck, r.id);
  const a = M.slideById(twice.deck, r.id).elements, b = M.slideById(twice.deck, twice.id).elements;
  assert.deepEqual(morphPairs(a, [...b].reverse()).map(([x, y]) => [x.text, y.text]).sort(), a.map((e) => [e.text, e.text]).sort());
  assert.equal(morphPairs(a, [M.normElement({ type: "text", text: "other" })]).length, 0);
  assert.ok(ids.length);
});

test("Vibe: designs a slide, edits objects, sets look, sections and a morph", async () => {
  const doc = { office: new OfficeProject(M.createDeck({ template: "blank" }), "slides"), tx: (label, fn) => fn(), _do: (op) => op.redo() };
  const tools = Object.fromEntries(slidesTools({ doc, docs: [doc], officeUI: null }).map((x) => [x.name, x]));
  const run = (name, a) => tools[name].run(a);
  const deck = () => doc.office.model;
  await run("slides_add_slide", { layout: "title-content", title: "Plan", body: "Dig\nPlant\nHarvest" });
  const { suggestions } = await run("slides_suggest_layout", { slide: 2 });
  assert.ok(suggestions.some((x) => x.id === "cards"));
  await run("slides_suggest_layout", { slide: 2, apply: "cards" });
  assert.equal(deck().slides[1].elements.filter((e) => e.part === "item").length, 3);
  await assert.rejects(async () => run("slides_suggest_layout", { slide: 2, apply: "nope" }), /Fitting: .*cards/);

  const ids = deck().slides[1].elements.filter((e) => e.part === "item").map((e) => e.id);
  await run("slides_edit_elements", { slide: 2, elements: ids, gradient: ["#1d4ed8", "#0f766e"], angle: 0, shadow: "soft", group: "group" });
  const card = () => deck().slides[1].elements.find((e) => e.id === ids[0]);
  assert.deepEqual([card().gradient.stops.length, card().shadow.blur, !!card().group], [2, 18, true]);
  await assert.rejects(async () => run("slides_edit_elements", { slide: 2, elements: ["nope"], x: 1 }), /It has: title/);
  await assert.rejects(async () => run("slides_edit_elements", { slide: 2, elements: ids }), /Nothing to change/);

  const copy = await run("slides_duplicate", { slide: 2 });
  await run("slides_set_transition", { slide: copy.slide, type: "morph" });
  assert.deepEqual(deck().slides[2].transition, { type: "morph", duration: 1 });
  assert.equal(morphPairs(deck().slides[1].elements, deck().slides[2].elements).length, deck().slides[1].elements.length);

  await run("slides_set_sections", { sections: [{ slide: "2", name: "Work" }] });
  assert.equal(M.sectionsOf(deck())[1].name, "Work");
  const r = await run("slides_set_look", { colors: "midnight", fonts: "inter", slide: "1", background: "#ffffff" });
  assert.equal(deck().theme.heading, "Inter");
  assert.match(r.hint, /#111827/);
});

test("suggestions: headings and numbers of cards come back as the paragraphs they were", () => {
  let deck = M.createDeck({ template: "blank" });
  for (const [body, idea] of [["12,000 roofs in the city\n38 % less water\n4 partners", "numbers"], ["Fast: opens in one second\nSafe: stays on your device", "cards"]]) {
    const r = M.addSlide(deck, { layout: "title-content", text: { title: "T", body } });
    const o = S.suggest(r.deck, r.id).find((x) => x.id === idea);
    assert.ok(o, idea);
    assert.ok(o.slide.elements.filter((e) => e.part === "item").every((e) => e.text.includes("\n") && e.spans[0].size > e.style.size));
    deck = M.updateSlide(r.deck, r.id, o.slide);
    assert.equal(S.contentOf(M.slideById(deck, r.id)).paras.join("\n"), body);
  }
  assert.equal(S.suggest(deck, M.addSlide(deck, { layout: "title-content", text: { title: "T", body: "One\n2 things" } }).id).length, 0);
});

test("suggestions stand out from their ground in every color set, also when the colors change afterwards", () => {
  const bodies = ["Nothing great was ever achieved without enthusiasm and patience", "Before: by hand\nAfter: by itself", "12,000 roofs in the city\n38 % less water\n4 partners", "Mina: gardening\nJo: software\nKim: sales", "2024: first roof\n2025: ten roofs\n2026: the whole city\n2027: the next city", ""];
  const check = (deck, id, what) => {
    const s = M.slideById(deck, id);
    const back = M.backgroundOf(deck, s);
    const ground = back?.gradient ? back.gradient.stops.map((x) => x.color) : [back?.color || deck.theme.bg];
    s.elements.forEach((e, i) => {
      assert.ok(e.x >= 0 && e.y >= 0 && e.x + e.w <= 961 && e.y + e.h <= 541, `${what}: ${e.id} inside the slide`);
      const g = groundsOf(s.elements, i, ground);
      if (!g) return;
      const own = e.fill ? [e.fill] : g;
      const low = (c, on) => Math.min(...on.map((x) => L.contrast(c, x)));
      if (e.text) assert.ok(low(e.style.color || deck.theme.text, own) >= (e.style.size >= 24 ? 3 : 4.4), `${what}: “${e.text.slice(0, 20)}” ${e.style.color} on ${own}`);
      for (const x of e.spans || []) if (x.color) assert.ok(low(x.color, own) >= 3, `${what}: ${x.color} on ${own}`);
      if (e.part === "deco" && e.fill && e.h <= 10 && e.w < 200) assert.ok(low(e.fill, g) >= 3, `${what}: the bar ${e.fill} on ${g}`);
    });
  };
  const seen = new Set();
  for (const set of S.COLOR_SETS) for (const body of bodies) {
    const r = M.addSlide(S.applyColors(M.createDeck({ template: "blank" }), set.id), { layout: "title-content", text: { title: "The city garden", body } });
    for (const o of S.suggest(r.deck, r.id)) {
      seen.add(o.id);
      const deck = M.updateSlide(r.deck, r.id, o.slide);
      check(deck, r.id, `${set.id} ${o.id}`);
      for (const other of ["bold", "forest", "midnight"]) check(S.applyColors(deck, other), r.id, `${set.id} ${o.id} to ${other}`);
    }
  }
  assert.deepEqual([...seen].sort(), ["cards", "cards-color", "classic", "compare", "number-hero", "numbers", "panel", "quote", "split", "statement", "statement-center", "statement-center-color", "statement-color", "steps", "team", "timeline"]);
});

test("suggestions with pictures: portraits, scrim and pictures up to the edge", () => {
  const m = M.addMedia(M.createDeck({ template: "blank" }), { bytes: new Uint8Array([1]), mime: "image/png", w: 800, h: 600 });
  let r = M.addSlide(m.deck, { layout: "title-content", text: { title: "Team", body: "Mina: gardening\nJo: software" } });
  for (const x of [500, 100]) r = { id: r.id, deck: M.addElement(r.deck, r.id, { type: "image", media: m.id, x, y: 0, w: 80, h: 60 }).deck };
  const team = S.suggest(r.deck, r.id).find((x) => x.id === "team").slide;
  assert.deepEqual(team.elements.filter((e) => e.type === "image").map((e) => e.mask), ["ellipse", "ellipse"]);
  assert.equal(team.elements.filter((e) => e.type === "image").length, 2, "the pictures are used, not copied");
  let one = M.addSlide(m.deck, { layout: "title-content", text: { title: "Hello", body: "" } });
  one = { id: one.id, deck: M.addElement(one.deck, one.id, { type: "image", media: m.id, x: 0, y: 0, w: 80, h: 60 }).deck };
  const ideas = S.suggest(one.deck, one.id);
  const full = ideas.find((x) => x.id === "picture-full").slide.elements;
  assert.ok(full.find((e) => e.part === "deco").gradient.stops[0].alpha < 0.5);
  for (const id of ["picture-right", "picture-left", "picture-bleed", "picture-top", "picture-round"]) assert.ok(ideas.some((x) => x.id === id), id);
});

test("a timeline spreads its steps over the width of the slide", () => {
  for (const n of [3, 4, 6]) {
    const r = M.addSlide(M.createDeck({ template: "blank" }), { layout: "title-content", text: { title: "Way", body: Array.from({ length: n }, (_, i) => `Step ${i + 1}: work`).join("\n") } });
    const { elements } = S.suggest(r.deck, r.id).find((x) => x.id === "timeline").slide;
    const at = elements.filter((e) => e.shape === "ellipse").map((e) => e.x + e.w / 2);
    assert.equal(at.length, n);
    assert.ok(Math.abs(at[0] - (960 - at.at(-1))) < 4, "as much room on the left as on the right");
    assert.ok(at.at(-1) - at[0] > 960 * (1 - 1 / n) * 0.9, "the whole width is used");
  }
});

test("chart labels are readable from the back of a room", () => {
  const deck = M.createDeck({ template: "blank" });
  const chart = { type: "column", data: { categories: ["A", "B"], series: [{ name: "S", values: [1, 2] }] } };
  for (const [w, h] of [[566, 454], [380, 270], [864, 380]]) {
    const e = M.normElement({ type: "chart", x: 0, y: 0, w, h, chart });
    const sizes = chartItems(deck, e, () => 40).filter((x) => x.t === "text").flatMap((x) => x.runs.map((r) => r.font.size / M.PT));
    assert.ok(sizes.length && Math.min(...sizes) >= 13.9, `${w} x ${h}: ${Math.min(...sizes)} pt`);
  }
});
