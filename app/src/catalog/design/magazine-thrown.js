// An issue of a magazine about pottery: cover, contents, a story over two spreads, back cover. Eight pages, stapled.
// A4-like format with 3 mm bleed. The story is one text that runs through linked frames; page numbers and the line at the
// foot come from the master spread; everything uses the paragraph styles below.
import { kit, line, points, SERIF, SANS } from "./kit.js";
import { magazineText } from "./magazine-thrown.text.js";

const DPI = 300;
const [W, H] = [210, 280]; // mm
const BLEED = 3;
const C = { clay: "#b4532f", ember: "#d9693a", chalk: "#f6f0e4", ink: "#231d1a", pine: "#24443f", sage: "#8fb09f", stone: "#8b8177" };
const pt = points(DPI);

const STYLES = {
  body: { name: "Body", attrs: { align: "left", lineHeight: 1.42, hyphenate: true, indentFirst: pt(11), widowOrphan: 2 }, char: { fontFamily: SERIF, fontSize: pt(9.4), color: C.ink } },
  first: { name: "Body, first paragraph", basedOn: "body", next: "body", attrs: { indentFirst: 0, dropCap: { lines: 3, chars: 1 } }, char: {} },
  after: { name: "Body, after a heading", basedOn: "body", next: "body", attrs: { indentFirst: 0 }, char: {} },
  sub: { name: "Heading in the text", next: "after", attrs: { lineHeight: 1.42, spaceBefore: pt(9), keepWithNext: true, align: "left" }, char: { fontFamily: SANS, fontWeight: 650, fontSize: pt(8.4), color: C.clay } },
  title: { name: "Title", next: "stand", attrs: { lineHeight: 0.98, align: "left" }, char: { fontFamily: SERIF, fontSize: pt(76), tracking: -24, color: C.ink } },
  stand: { name: "Introduction", next: "first", attrs: { lineHeight: 1.3, align: "left" }, char: { fontFamily: SERIF, fontStyle: "italic", fontSize: pt(16), color: C.clay } },
  kicker: { name: "Small line", attrs: { lineHeight: 1.45, align: "left" }, char: { fontFamily: SANS, fontWeight: 600, fontSize: pt(8), color: C.ink } },
  caption: { name: "Caption", attrs: { lineHeight: 1.45, align: "left" }, char: { fontFamily: SANS, fontWeight: 400, fontSize: pt(7.4), color: C.ink } },
  quote: { name: "Quote", attrs: { lineHeight: 1.08, align: "left" }, char: { fontFamily: SERIF, fontStyle: "italic", fontSize: pt(27), tracking: -8, color: C.clay } },
  folio: { name: "Foot of the page", attrs: { lineHeight: 1.3 }, char: { fontFamily: SANS, fontWeight: 500, fontSize: pt(7.2), color: C.ink } },
};

export async function build({ lang, media }) {
  const X = magazineText(lang);
  const mm = DPI / 25.4;
  const k = kit({ name: X.file, studio: "layout", width: Math.round(W * mm), height: Math.round(H * mm), dpi: DPI, unit: "mm", pages: 8, bg: "#ffffff" }, {
    unit: mm, styles: STYLES,
    swatches: [["Clay", C.clay], ["Ember", C.ember], ["Chalk", C.chalk], ["Ink", C.ink], ["Pine", C.pine], ["Sage", C.sage], ["Stone", C.stone], ["White", "#ffffff"]],
  });
  const { doc, u } = k;
  const margins = { top: u(18), right: u(15), bottom: u(20), left: u(15) };
  const master = doc.addMaster(X.master, { spread: true, w: doc.pages[0].w * 2, margins, bleed: u(BLEED) });
  doc.pages.forEach((p, i) => Object.assign(p, { name: X.pages[i], margins: { ...margins }, bleed: u(BLEED), columns: 3, gutter: u(5), bg: C.chalk, masterId: [2, 4, 5, 6].includes(i) ? master.id : null }));
  doc.setFacing(true);
  const [cover, left, contents, open, story, wideL, wideR, back] = doc.pages;
  const style = (s) => ({ size: STYLES[s].char.fontSize || pt(9.4), font: STYLES[s].char.fontFamily || SERIF, lh: STYLES[s].attrs.lineHeight || 1.42 });

  // ---- master spread
  const foot = H - 11;
  const num = [{ runs: [{ text: "#", attrs: { field: "pageNumber" } }], s: "folio" }];
  k.text(master, "Page number (left)", 15, foot, 20, 5, num, { ...style("folio"), base: true });
  k.text(master, "Running line (left)", 27, foot, 120, 5, [{ s: "folio", t: X.running[0] }], { ...style("folio"), base: true });
  k.text(master, "Page number (right)", W + W - 35, foot, 20, 5, [{ ...num[0], a: { align: "right" } }], { ...style("folio"), align: "right", base: true });
  k.text(master, "Running line (right)", W + W - 147, foot, 120, 5, [{ s: "folio", t: X.running[1], a: { align: "right" } }], { ...style("folio"), align: "right", base: true });

  const vase = await k.asset(media, "clay-vase.jpg", 2551, 3378);
  const bowl = await k.asset(media, "clay-bowl.jpg", 2551, 3378);
  const shelf = await k.asset(media, "clay-shelf.jpg", 5031, 1807);
  const stack = await k.asset(media, "clay-stack.jpg", 1181, 1575);

  // ---- 1 cover
  k.picture(cover, "Cover picture", vase, -BLEED, -BLEED, W + 2 * BLEED, H + 2 * BLEED);
  const head = k.group(cover, "Title of the magazine");
  k.text(head, "Masthead", 9, 62, W - 18, 75, X.name, { font: SERIF, size: pt(178), track: -38, lh: 1, color: C.chalk, base: true });
  k.text(head, "Issue", 12, 13, 60, 6, X.issue, { size: pt(8.4), weight: 600, color: C.chalk, base: true });
  k.text(head, "Claim", 70, 13, 80, 6, X.claim, { size: pt(8.4), weight: 500, color: C.chalk, base: true });
  k.text(head, "Price", W - 72, 13, 60, 6, X.price, { size: pt(8.4), weight: 500, color: C.chalk, align: "right", base: true });
  const lines = k.group(cover, "What is inside");
  k.text(lines, "Main story", 12, 241, 110, 34, X.coverTitle, { font: SERIF, size: pt(37), lh: 0.98, track: -14, color: C.chalk, base: true });
  k.text(lines, "Other stories", W - 72, 233.5, 60, 38, X.coverMore, { size: pt(9), weight: 500, lh: 1.5, color: C.chalk, base: true });

  // ---- 2 and 3 contents
  left.bg = C.sage;
  k.rect(left, "Color field", -BLEED, -BLEED, W + BLEED, H + 2 * BLEED, C.sage);
  k.picture(left, "Picture", stack, 55, 60, 100, 133.3);
  k.text(left, "Caption", 55, 200, 100, 12, [{ s: "caption", t: X.stackCaption }], { ...style("caption"), base: true });
  k.text(left, "Letter line", 15, 24, 120, 8, [{ s: "kicker", t: X.editorLine }], { ...style("kicker"), base: true });

  k.text(contents, "Heading", 15, 47, 180, 28, X.contents, { font: SERIF, size: pt(66), track: -24, lh: 1, color: C.ink, base: true });
  X.list.forEach(([n, title, about], i) => {
    const y = 78 + i * 27;
    const g = k.group(contents, `Story ${n}`);
    k.path(g, "Rule", `M15 ${y - 10}H${W - 15}`, null, { stroke: line(C.ink, pt(0.5), { cap: "butt" }) });
    k.text(g, "Page", 15, y, 30, 16, n, { font: SERIF, size: pt(30), lh: 1, color: C.clay, base: true });
    k.text(g, "Title", 50, y - 1.6, 62, 18, title, { font: SERIF, size: pt(17), lh: 1.12, color: C.ink, base: true });
    k.text(g, "About", 121, y - 3, 74, 18, about, { size: pt(8.6), lh: 1.5, color: C.ink, base: true });
  });
  k.path(contents, "Rule", `M15 215H${W - 15}`, null, { stroke: line(C.ink, pt(0.5), { cap: "butt" }) });
  k.text(contents, "Imprint", 15, 222, 180, 16, X.imprint.map((t) => ({ s: "caption", t })), { ...style("caption"), columns: 3, gutter: 6, base: true });

  // ---- 4 and 5 the story begins
  k.picture(open, "Full-page picture", bowl, -BLEED, -BLEED, W + BLEED, H + 2 * BLEED);
  k.text(story, "Section", 15, 24, 100, 7, [{ s: "kicker", t: X.section }], { ...style("kicker"), color: C.clay, base: true });
  k.text(story, "Title", 15, 58, 190, 66, [{ s: "title", t: X.title }], { ...style("title"), base: true });
  k.text(story, "Introduction", 15, 122, 120, 34, [{ s: "stand", t: X.stand }], { ...style("stand"), base: true });
  k.text(story, "Words and pictures", 145, 122, 50, 18, X.by.map((t) => ({ s: "caption", t })), { ...style("caption"), base: true });
  const body = k.text(story, "Story, part 1", 15, 166, 180, 91, X.story, { ...style("body"), columns: 2, gutter: 6 });

  // ---- 6 and 7 one picture over both pages, the story goes on below
  const picH = 150;
  const wide = 2 * W + 2 * BLEED;
  const scale = Math.max(u(wide) / 5031, u(picH + BLEED) / 1807);
  for (const [page, name, x, w, dx] of [[wideL, "Wide picture, left half", -BLEED, W + BLEED, 0], [wideR, "Wide picture, right half", 0, W + BLEED, -(W + BLEED)]]) {
    const f = k.rect(page, name, x, -BLEED, w, picH + BLEED, C.chalk);
    f.children = [];
    k.put(f, "image", { name: "Picture (same on both pages)", assetId: shelf, w: 5031 * scale, h: 1807 * scale, m: [1, 0, 0, 1, u(dx) - (5031 * scale - u(wide)) / 2, u(picH + BLEED) - 1807 * scale] });
  }
  k.text(wideL, "Eight pieces", 15, 164, 54, 90, [{ s: "kicker", t: X.eightTitle, a: { spaceAfter: pt(5) } }, ...X.eight.map((t) => ({ s: "caption", t }))], { ...style("kicker") });
  k.flow(body, wideL, "Story, part 2", 78, 163, 117, 94, { columns: 2, gutter: 5 });
  k.flow(body, wideR, "Story, part 3", 15, 163, 56, 94);
  k.path(wideR, "Rule above the quote", `M84 165.4H${W - 15}`, null, { stroke: line(C.clay, pt(1), { cap: "butt" }) });
  k.text(wideR, "Quote", 84, 180, 111, 62, [{ s: "quote", t: X.quote }], { ...style("quote"), base: true });
  k.text(wideR, "Who said it", 84, 250, 111, 7, [{ s: "caption", t: X.quoteBy }], { ...style("caption"), base: true });

  // ---- 8 back cover
  back.bg = C.pine;
  k.rect(back, "Color field", -BLEED, -BLEED, W + 2 * BLEED, H + 2 * BLEED, C.pine);
  const shape = [[.42, 0], [.5, .03], [.78, .45], [.86, .85], [.66, 1.28], [.36, 1.6], [.33, 1.82], [.5, 2.1], [.54, 2.36], [.36, 2.66], [.2, 2.9], [.2, 3.2], [.27, 3.42]].map((p) => p.map((v) => v * 40));
  const outline = (m) => shape.map(([r, y]) => [105 + m * r, 196 - y]);
  const curve = (pts) => pts.slice(1).map((p, i) => {
    const [a, b, c, d] = [pts[Math.max(0, i - 1)], pts[i], p, pts[Math.min(pts.length - 1, i + 2)]];
    return `C${(b[0] + (c[0] - a[0]) / 6).toFixed(2)} ${(b[1] + (c[1] - a[1]) / 6).toFixed(2)} ${(c[0] - (d[0] - b[0]) / 6).toFixed(2)} ${(c[1] - (d[1] - b[1]) / 6).toFixed(2)} ${c[0]} ${c[1]}`;
  }).join("");
  const rightSide = outline(1);
  const leftSide = outline(-1).reverse();
  k.path(back, "Vase", `M${rightSide[0].join(" ")}${curve(rightSide)}L${leftSide[0].join(" ")}${curve(leftSide)}Z`, C.ember);
  k.text(back, "Next issue", 15, 24, 180, 8, [{ s: "kicker", t: X.next[0] }], { ...style("kicker"), base: true });
  k.text(back, "Next title", 15, 243, 180, 26, X.next[1], { font: SERIF, size: pt(56), track: -18, lh: 1, color: C.chalk, base: true });
  k.text(back, "Next lines", 15, 256, 120, 14, X.next[2], { size: pt(9), lh: 1.5, weight: 500, color: C.chalk, base: true });
  doc.stories[back.root.children.find((n) => n.name === "Next issue").storyId].story.paragraphs[0].runs[0].attrs = { color: C.chalk };
  return k.done();
}
