// The menu of a restaurant with one long table. The table runs through all four pages at the same height, seen from above,
// with the dishes on it; the words stand around it. A5, four pages: print it on A4, both sides, and fold it once.
import { kit, line, points, chance, SERIF, SANS } from "./kit.js";
import { menuText } from "./menu-long-table.text.js";

const DPI = 300;
const [W, H] = [148, 210]; // mm
const B = 3;
const C = { ink: "#22302c", cloth: "#f5ede0", wood: "#c96f4a", rose: "#eeb9a6", leaf: "#5f7f52", lemon: "#f2c14e", beet: "#8f2f4b", white: "#fffaf1", sky: "#a9c4c9" };
const pt = points(DPI);

const STYLES = {
  course: { name: "Course", next: "dish", attrs: { lineHeight: 1, align: "left", spaceBefore: pt(15), spaceAfter: pt(5), keepWithNext: true }, char: { fontFamily: SERIF, fontStyle: "italic", fontSize: pt(20), color: C.beet } },
  dish: { name: "Dish and price", next: "about", attrs: { lineHeight: 1.3, align: "left", spaceBefore: pt(5.5), keepWithNext: true }, char: { fontFamily: SANS, fontWeight: 650, fontSize: pt(8.8), color: C.ink } },
  about: { name: "What is in it", next: "dish", attrs: { lineHeight: 1.35, align: "left", indentRight: pt(24) }, char: { fontFamily: SERIF, fontSize: pt(9.2), color: C.ink } },
  note: { name: "Small print", attrs: { lineHeight: 1.45, align: "left" }, char: { fontFamily: SANS, fontWeight: 400, fontSize: pt(7.2), color: C.ink } },
};

/** The dishes, seen from above. Each is a group that can be moved, copied and colored. */
function dishes(k, rand) {
  const plate = (parent, name, x, y, r, rim = C.white, inner = C.cloth) => {
    const g = k.group(parent, name);
    k.circle(g, "Shadow", x + 0.9, y + 1.1, r, { type: "solid", color: "#5b2b1c", alpha: 0.28 });
    k.circle(g, "Plate", x, y, r, rim);
    k.circle(g, "Middle", x, y, r * 0.76, inner);
    return g;
  };
  const wedge = (g, name, x, y, r, deg, peel = C.lemon) => {
    const a = (deg * Math.PI) / 180;
    const P = (t, q) => `${(x + Math.cos(a + t) * q).toFixed(2)} ${(y + Math.sin(a + t) * q).toFixed(2)}`;
    k.path(g, name, `M${P(-1.5708, r)}A${r} ${r} 0 0 1 ${P(1.5708, r)}Z`, peel);
    k.path(g, `${name}, fruit`, `M${P(-1.5708, r * 0.76)}A${r * 0.76} ${r * 0.76} 0 0 1 ${P(1.5708, r * 0.76)}Z`, "#fbe39a");
  };
  return {
    radish(p, x, y, r) {
      const g = plate(p, "Radishes and butter", x, y, r);
      [[-0.3, -0.28, 0.2], [0.14, -0.36, 0.17], [0.38, -0.02, 0.2], [-0.02, 0.05, 0.21], [-0.42, 0.14, 0.16], [0.2, 0.38, 0.18], [-0.17, 0.45, 0.15]].forEach(([dx, dy, q], i) => {
        k.circle(g, `Radish ${i + 1}`, x + dx * r, y + dy * r, q * r, "#d8435f");
        k.circle(g, `Slice ${i + 1}`, x + dx * r, y + dy * r, q * r * 0.8, C.white);
        k.circle(g, `Heart ${i + 1}`, x + dx * r, y + dy * r, q * r * 0.26, C.rose);
      });
    },
    eggs(p, x, y, r) {
      const g = plate(p, "Eggs in tomato", x, y, r, C.ink, "#d5502f");
      [[-0.26, -0.22, 0.29], [0.3, -0.1, 0.27], [-0.05, 0.36, 0.28]].forEach(([dx, dy, q], i) => {
        const [cx, cy, s] = [x + dx * r, y + dy * r, q * r];
        k.path(g, `Egg white ${i + 1}`, `M${cx - s} ${cy}C${cx - s * 1.05} ${cy - s * 0.8} ${cx - s * 0.2} ${cy - s * 1.15} ${cx + s * 0.4} ${cy - s * 0.85}C${cx + s * 1.2} ${cy - s * 0.6} ${cx + s * 1.05} ${cy + s * 0.5} ${cx + s * 0.5} ${cy + s * 0.8}C${cx - s * 0.1} ${cy + s * 1.15} ${cx - s} ${cy + s * 0.8} ${cx - s} ${cy}Z`, C.white);
        k.circle(g, `Yolk ${i + 1}`, cx, cy, s * 0.46, C.lemon);
      });
      for (let i = 0; i < 12; i++) { const a = rand() * 6.28, q = r * (0.15 + rand() * 0.5); k.circle(g, `Herb ${i + 1}`, x + Math.cos(a) * q, y + Math.sin(a) * q, r * 0.03, C.leaf, { ry: r * 0.055, deg: rand() * 180 }); }
    },
    fish(p, x, y, r) {
      const g = k.group(p, "Whole fish");
      k.circle(g, "Shadow", x + 0.9, y + 1.1, r * 1.5, { type: "solid", color: "#5b2b1c", alpha: 0.28 }, { ry: r * 0.86 });
      k.circle(g, "Platter", x, y, r * 1.5, C.white, { ry: r * 0.86 });
      k.circle(g, "Middle", x, y, r * 1.28, C.sky, { ry: r * 0.66 });
      const X = (v) => (x + v * r).toFixed(2), Y = (v) => (y + v * r).toFixed(2);
      k.path(g, "Fish", `M${X(-1.02)} ${Y(0.02)}C${X(-0.7)} ${Y(-0.4)} ${X(0.1)} ${Y(-0.42)} ${X(0.66)} ${Y(-0.06)}L${X(1.06)} ${Y(-0.32)}C${X(0.98)} ${Y(-0.1)} ${X(0.98)} ${Y(0.12)} ${X(1.06)} ${Y(0.34)}L${X(0.66)} ${Y(0.1)}C${X(0.1)} ${Y(0.44)} ${X(-0.7)} ${Y(0.42)} ${X(-1.02)} ${Y(0.02)}Z`, C.ink);
      for (let i = 0; i < 4; i++) k.path(g, `Cut ${i + 1}`, `M${X(-0.34 + i * 0.24)} ${Y(-0.2)}Q${X(-0.22 + i * 0.24)} ${Y(0)} ${X(-0.34 + i * 0.24)} ${Y(0.2)}`, null, { stroke: line(C.sky, pt(1.4)) });
      k.circle(g, "Eye", x - 0.76 * r, y - 0.07 * r, r * 0.05, C.white);
      wedge(g, "Lemon", x + 0.1 * r, y + 0.34 * r, r * 0.21, 70);
      wedge(g, "Lemon 2", x - 0.42 * r, y - 0.33 * r, r * 0.19, -110);
    },
    peas(p, x, y, r) {
      const g = plate(p, "Peas and mint", x, y, r, C.lemon, C.white);
      for (let i = 0; i < 40; i++) { const a = i * 2.39996, q = r * 0.095 * Math.sqrt(i) * 1.12; k.circle(g, `Pea ${i + 1}`, x + Math.cos(a) * q, y + Math.sin(a) * q, r * 0.082, i % 3 ? C.leaf : "#89a86f"); }
    },
    beet(p, x, y, r) {
      const g = plate(p, "Beetroot", x, y, r, C.white, C.rose);
      [[-0.24, -0.2, 0.33], [0.3, -0.16, 0.28], [0.02, 0.32, 0.31]].forEach(([dx, dy, q], i) => {
        k.circle(g, `Beet ${i + 1}`, x + dx * r, y + dy * r, q * r, C.beet);
        for (const f of [0.74, 0.48, 0.22]) k.circle(g, "Ring", x + dx * r, y + dy * r, q * r * f, null, { stroke: line("#c76a83", pt(0.9)) });
      });
      for (let i = 0; i < 7; i++) { const a = i * 0.9 + 0.3; k.circle(g, `Cheese ${i + 1}`, x + Math.cos(a) * r * 0.55, y + Math.sin(a) * r * 0.55, r * 0.06, C.white); }
    },
    bread(p, x, y, r, deg) {
      const g = k.group(p, "Bread on a board");
      const a = (deg * Math.PI) / 180;
      k.rect(g, "Shadow", x - r * 1.35 + 0.9, y - r * 0.6 + 1.1, r * 2.7, r * 1.2, { type: "solid", color: "#5b2b1c", alpha: 0.28 }, { r: r * 0.2, deg });
      k.rect(g, "Board", x - r * 1.35, y - r * 0.6, r * 2.7, r * 1.2, "#8a4a2f", { r: r * 0.2, deg });
      for (let i = -1; i <= 1; i++) {
        const [cx, cy] = [x + Math.cos(a) * i * r * 0.74, y + Math.sin(a) * i * r * 0.74];
        k.rect(g, `Crust ${i + 2}`, cx - r * 0.31, cy - r * 0.45, r * 0.62, r * 0.9, "#b06a35", { r: [r * 0.3, r * 0.3, r * 0.1, r * 0.1], deg: deg + 8 * i });
        k.rect(g, `Slice ${i + 2}`, cx - r * 0.25, cy - r * 0.39, r * 0.5, r * 0.78, "#f0d6a4", { r: [r * 0.24, r * 0.24, r * 0.07, r * 0.07], deg: deg + 8 * i });
      }
    },
    tart(p, x, y, r) {
      const g = plate(p, "Lemon tart", x, y, r, C.sky, C.white);
      const S = (t, q) => `${(x + Math.cos(t) * q * r).toFixed(2)} ${(y + Math.sin(t) * q * r).toFixed(2)}`;
      k.path(g, "Crust", `M${x} ${y}L${S(-0.6, 0.64)}A${r * 0.64} ${r * 0.64} 0 1 1 ${S(-1.5, 0.64)}Z`, "#c98a4b");
      k.path(g, "Lemon cream", `M${x} ${y}L${S(-0.6, 0.55)}A${r * 0.55} ${r * 0.55} 0 1 1 ${S(-1.5, 0.55)}Z`, C.lemon);
      for (let i = 0; i < 6; i++) k.path(g, `Cut ${i + 1}`, `M${x} ${y}L${S(0.2 + i * 0.75, 0.55)}`, null, { stroke: line("#dba52f", pt(0.8)) });
    },
    glass(p, x, y, r, color) {
      const g = k.group(p, "Glass");
      k.circle(g, "Shadow", x + 0.7, y + 0.9, r, { type: "solid", color: "#5b2b1c", alpha: 0.25 });
      k.circle(g, "Glass", x, y, r, C.white, { opacity: 0.85 });
      k.circle(g, "Drink", x, y, r * 0.78, color);
      k.path(g, "Light", `M${x - r * 0.5} ${y - r * 0.1}A${r * 0.52} ${r * 0.52} 0 0 1 ${x - r * 0.05} ${y - r * 0.51}`, null, { stroke: line(C.white, pt(1.3)), opacity: 0.8 });
    },
    fork(p, x, y, l, deg) {
      const g = k.group(p, "Fork");
      const w = l * 0.13;
      k.path(g, "Fork", `M${x - w / 2} ${y}V${y + l * 0.24}Q${x - w / 2} ${y + l * 0.34} ${x - w * 0.16} ${y + l * 0.36}L${x - w * 0.22} ${y + l}H${x + w * 0.22}L${x + w * 0.16} ${y + l * 0.36}Q${x + w / 2} ${y + l * 0.34} ${x + w / 2} ${y + l * 0.24}V${y}H${x + w * 0.3}V${y + l * 0.2}H${x + w * 0.1}V${y}H${x - w * 0.1}V${y + l * 0.2}H${x - w * 0.3}V${y}Z`, C.white);
      spin(k, g, x, y + l / 2, deg);
    },
    knife(p, x, y, l, deg) {
      const g = k.group(p, "Knife");
      const w = l * 0.1;
      k.path(g, "Knife", `M${x} ${y}C${x + w * 0.9} ${y + l * 0.08} ${x + w * 0.9} ${y + l * 0.4} ${x + w * 0.5} ${y + l * 0.52}L${x + w * 0.4} ${y + l}H${x - w * 0.2}L${x} ${y}Z`, C.white);
      spin(k, g, x, y + l / 2, deg);
    },
    napkin(p, x, y, w, h, deg, color) {
      const g = k.group(p, "Napkin");
      k.rect(g, "Cloth", x, y, w, h, color, { deg });
      const a = (deg * Math.PI) / 180;
      for (const o of [-0.34, 0.34]) {
        const [cx, cy] = [x + w / 2 + Math.cos(a) * o * w, y + h / 2 + Math.sin(a) * o * w];
        k.path(g, "Stripe", `M${cx + Math.sin(a) * h * 0.5} ${cy - Math.cos(a) * h * 0.5}L${cx - Math.sin(a) * h * 0.5} ${cy + Math.cos(a) * h * 0.5}`, null, { stroke: line(C.white, pt(1.2), { cap: "butt" }) });
      }
    },
  };
}
function spin(k, g, cx, cy, deg) {
  const a = (deg * Math.PI) / 180;
  const [c, s, x, y] = [Math.cos(a), Math.sin(a), k.u(cx), k.u(cy)];
  g.m = [c, s, -s, c, x - c * x + s * y, y - s * x - c * y];
}

export function build({ lang }) {
  const X = menuText(lang);
  const mm = DPI / 25.4;
  const k = kit({ name: X.file, studio: "layout", width: Math.round(W * mm), height: Math.round(H * mm), dpi: DPI, unit: "mm", pages: 4, bg: C.cloth }, {
    unit: mm, styles: STYLES,
    swatches: [["Ink", C.ink], ["Cloth", C.cloth], ["Table", C.wood], ["Rose", C.rose], ["Leaf", C.leaf], ["Lemon", C.lemon], ["Beetroot", C.beet], ["White", C.white], ["Sky", C.sky]],
  });
  const { doc, u } = k;
  const margins = { top: u(12), right: u(12), bottom: u(12), left: u(12) };
  doc.pages.forEach((p, i) => Object.assign(p, { name: X.pages[i], margins: { ...margins }, bleed: u(B), columns: i === 1 || i === 2 ? 2 : 1, gutter: u(6) }));
  // the table is on the master, so it is at the same height everywhere
  const [T0, T1] = [66, 132];
  const master = doc.addMaster(X.master, { margins, bleed: u(B) });
  k.rect(master, "Table", -B, T0, W + 2 * B, T1 - T0, C.wood);
  k.path(master, "Joints of the boards", `M${-B} ${T0 + 22}H${W + B}M${-B} ${T0 + 44}H${W + B}`, null, { stroke: line("#b45f3d", pt(0.8), { cap: "butt" }) });
  for (const p of doc.pages) p.masterId = master.id;
  doc.setFacing(true);
  const [cover, inL, inR, back] = doc.pages;
  const d = dishes(k, chance(5));
  const mid = (T0 + T1) / 2;

  // cover
  cover.bg = C.ink;
  k.text(cover, "Name", 11, 40, 130, 40, "Long\u2009Table", { font: SERIF, size: pt(66), track: -30, lh: 1, color: C.cloth, base: true });
  k.text(cover, "Line above", 12, 15.5, 124, 6, X.above, { size: pt(8), weight: 600, color: C.lemon, base: true });
  k.text(cover, "Line below", 12, 151, 90, 30, X.below, { font: SERIF, italic: true, size: pt(21), lh: 1.12, color: C.cloth, base: true });
  k.text(cover, "Address", 12, 194, 124, 9, X.address, { size: pt(8), weight: 500, lh: 1.5, color: C.cloth, base: true });
  let g = k.group(cover, "Laid table");
  d.napkin(g, 6, 73, 17, 24, -8, C.sky);
  d.fork(g, 14.5, 74, 22, -8);
  d.eggs(g, 42, 88, 17);
  d.glass(g, 67, 76, 5.6, C.beet);
  d.bread(g, 82, 107, 12, -14);
  d.beet(g, 118, 86, 14.5);
  d.glass(g, 30, 118, 5.6, "#f0cf7a");
  d.peas(g, 128, 119, 11);
  d.knife(g, 52, 109, 22, 62);

  // inside: dishes on the table, words above and below, one text per page in two columns
  g = k.group(inL, "Laid table");
  d.radish(g, 24, 87, 14);
  d.glass(g, 46, 76, 5.4, "#f0cf7a");
  d.bread(g, 63, 112, 11.5, 12);
  d.eggs(g, 92, 86, 14.5);
  d.fork(g, 113, 74, 21, 14);
  d.peas(g, 128, 113, 13);
  d.knife(g, 26, 111, 20, 78);
  g = k.group(inR, "Laid table");
  d.fish(g, 36, 91, 19);
  d.glass(g, 74, 78, 5.4, C.beet);
  d.beet(g, 85, 113, 13);
  d.napkin(g, 106, 72, 15, 21, 9, C.sky);
  d.knife(g, 112, 72, 20, 9);
  d.tart(g, 128, 112, 14);
  d.glass(g, 14, 120, 5, "#f0cf7a");

  const priceTab = (w) => ({ tabs: [{ pos: u(w), align: "right" }] });
  const list = (items) => items.flatMap((x) => (typeof x === "string" ? [{ s: "course", t: x }] : [{ s: "dish", a: priceTab(59), runs: [{ text: `${x[0]}\t` }, { text: x[1], attrs: { fontWeight: 500 } }] }, { s: "about", t: x[2] }]));
  const opts = { font: SERIF, size: pt(9.2), lh: 1.35 };
  for (const [page, top, a, b] of [[inL, X.left, X.leftA, X.leftB], [inR, X.right, X.rightA, X.rightB]]) {
    k.text(page, "Headline", 12, 32, 124, 40, top[0], { font: SERIF, size: pt(39), track: -18, lh: 1, color: C.ink, base: true });
    k.text(page, "Note", 12, 43, 96, 16, top[1], { font: SERIF, italic: true, size: pt(12), lh: 1.3, color: C.beet, base: true });
    k.text(page, "Dishes, left column", 12, 137, 59, 66, list(a), opts);
    k.text(page, "Dishes, right column", 77, 137, 59, 66, list(b), opts);
  }

  // back
  g = k.group(back, "After dinner");
  d.napkin(g, 14, 82, 19, 26, 16, C.rose);
  d.tart(g, 58, 92, 14);
  d.fork(g, 80, 80, 20, -20);
  d.glass(g, 102, 81, 5.6, C.beet);
  d.glass(g, 117, 87, 5.6, C.ink);
  d.radish(g, 122, 114, 11);
  k.text(back, "Heading", 12, 32, 124, 18, X.back[0], { font: SERIF, size: pt(30), track: -14, lh: 1, color: C.ink, base: true });
  k.text(back, "Text", 12, 42, 104, 20, X.back[1], { font: SERIF, size: pt(10.6), lh: 1.4, color: C.ink, base: true });
  k.text(back, "Hours", 12, 146, 58, 50, X.hours.map((t) => ({ s: "note", t })), { size: pt(7.2), lh: 1.45, base: true });
  k.text(back, "Allergies", 77, 146, 59, 50, X.allergies.map((t) => ({ s: "note", t })), { size: pt(7.2), lh: 1.45, base: true });
  return k.done();
}
