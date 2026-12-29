// Twelve short placement jobs over seven studios (docs/concepts/precise-placement.md ▸ Study). Every request names relations
// a designer would name; `wanted` measures how far the finished document is from each of them.
//   { id, studio, start: { kind, args, steps }, request, wanted(boxes) → [[relation, error, unit?]], allow? }
import { bottom, midX, midY, right, seen } from "./measure.mjs";

const has = (d, words) => d.items.filter((i) => i.text?.toLowerCase().includes(words.toLowerCase())).sort((a, b) => a.text.length - b.text.length)[0];
const box = (d, words) => {
  const i = has(d, words);
  return i ? { ...seen(i), item: i } : null;
};
const shapes = (d, ...types) => d.items.filter((i) => types.includes(i.type) && i.box && !i.empty);
const area = (i) => i.box.w * i.box.h;
/** The smallest box that holds the middle of the words, other than the words themselves; or the element that has them as its label. */
const holder = (d, words) => {
  const t = has(d, words);
  if (!t) return null;
  if (t.type !== "text" || t.box.h > t.ink?.h + 4) return t.box;
  const c = seen(t);
  return d.items.filter((i) => i.id !== t.id && i.box && i.type !== "text" && i.type !== "group" && i.id !== i.screen && midX(c) > i.box.x && midX(c) < right(i.box) && midY(c) > i.box.y && midY(c) < bottom(i.box)).sort((a, b) => area(a) - area(b))[0]?.box || null;
};
const off = (a, b) => (a == null || b == null || Number.isNaN(a - b) ? null : Math.abs(a - b));
const spread = (list) => (list.some((v) => v == null) || list.length < 2 ? null : Math.max(...list) - Math.min(...list));
const gapsOf = (list, axis) => {
  if (list.some((b) => !b)) return [null];
  const [p, s] = axis === "x" ? ["x", "w"] : ["y", "h"];
  const l = [...list].sort((a, b) => a[p] - b[p]);
  return l.slice(1).map((b, i) => b[p] - l[i][p] - l[i][s]);
};

export const JOBS = [
  {
    id: "place-poster", studio: "vector", start: { kind: "vector", args: ["--size", "1080x1350"] },
    request: "Make a concert poster on this page. The headline is “Summer Night”, large. Below it “Open air concert at the lake”, below that “Saturday, July 18, 8 pm”. There are 24 px between these three lines, and everything is centered from left to right on the page. At the bottom is a rounded colored box with the words “Free entry” exactly in its middle. The box ends 80 px above the lower edge of the page.",
    wanted(d) {
      const [a, b, c, f] = ["Summer Night", "Open air", "Saturday", "Free entry"].map((w) => box(d, w));
      const h = holder(d, "Free entry");
      return [["headline in the middle", off(a && midX(a), 540)], ["second line in the middle", off(b && midX(b), 540)], ["third line in the middle", off(c && midX(c), 540)], ["24 px between line 1 and 2", off(a && b && b.y - bottom(a), 24)], ["24 px between line 2 and 3", off(b && c && c.y - bottom(b), 24)], ["words in the middle of the box, across", off(f && h && midX(f), h && midX(h))], ["words in the middle of the box, down", off(f && h && midY(f), h && midY(h))], ["box 80 px above the edge", off(h && bottom(h), 1270)], ["box in the middle", off(h && midX(h), 540)]];
    },
  },
  {
    id: "place-card", studio: "vector", start: { kind: "vector", args: ["--size", "1050x600"] },
    request: "Design a business card on this page. Top left the name “Mara Lind”, right below it “Architect”. Bottom left three lines: “+49 221 5550142”, “mara@lind.example”, “lind.example”. Top right a circle as a logo. Keep 60 px to all edges. All texts begin on the same line at the left. The upper edge of the name is level with the upper edge of the circle, and the last line ends at the lower margin.",
    wanted(d) {
      const t = ["Mara Lind", "Architect", "+49", "mara@", "lind.example"].map((w) => (w === "lind.example" ? d.items.filter((i) => i.text?.trim() === w || i.text?.trim().endsWith("\nlind.example")).map(seen)[0] : box(d, w)));
      const logo = shapes(d, "ellipse", "group", "path").sort((a, b) => right(b.box) - right(a.box))[0]?.box;
      return [["name 60 px from the left", off(t[0]?.x, 60)], ["all texts on one left line", t.every(Boolean) ? spread(t.map((b) => b.x)) : null], ["name level with the logo", off(t[0]?.y, logo?.y)], ["logo 60 px from the top", off(logo?.y, 60)], ["logo 60 px from the right", off(logo && right(logo), 990)], ["last line at the lower margin", off(t[4] && bottom(t[4]), 540)], ["same distance between the three lines", t[2] && t[4] ? (new Set([t[2].y, t[3].y, t[4].y]).size === 1 ? 0 : spread(gapsOf(t.slice(2), "y"))) : null]];
    },
  },
  {
    id: "place-captions", studio: "vector",
    start: { kind: "vector", args: ["--size", "1920x1080"], steps: [["add_shape", { type: "rect", x: 137, y: 220, w: 420, h: 300, fill: "#8fb3c9", name: "Picture 1" }], ["add_shape", { type: "rect", x: 641, y: 220, w: 545, h: 300, fill: "#c9a88f", name: "Picture 2" }], ["add_shape", { type: "rect", x: 1270, y: 220, w: 367, h: 300, fill: "#9fc98f", name: "Picture 3" }]] },
    request: "Under the three pictures there should be captions, from left to right: “Harbor at dawn”, “Old town”, “Farmers market”. Font size 28. Each caption is centered under its picture, 16 px below it.",
    wanted(d) {
      const p = [1, 2, 3].map((n) => d.items.find((i) => i.name === `Picture ${n}`)?.box);
      return ["Harbor", "Old town", "Farmers"].flatMap((w, i) => {
        const b = box(d, w);
        return [[`${w}: centered under its picture`, off(b && midX(b), p[i] && midX(p[i]))], [`${w}: 16 px below`, off(b && p[i] && b.y - bottom(p[i]), 16)]];
      });
    },
  },
  {
    id: "place-cards", studio: "slides", start: { kind: "slides" },
    request: "On the slide of this presentation I want the title “Our plan” at the top and below it three cards next to each other. The cards say “Listen”, “Design” and “Build”, each with one short sentence below its heading. All cards have the same size and the same gap, and the row is exactly as wide as the title box. No empty boxes may be left over.",
    wanted(d) {
      const page = has(d, "Listen")?.page ?? 0;
      const here = { ...d, items: d.items.filter((i) => i.page === page) };
      const t = has(here, "Our plan")?.box;
      const c = ["Listen", "Design", "Build"].map((w) => holder(here, w));
      const ok = c.every(Boolean);
      return [["cards on one line", ok ? spread(c.map((b) => b.y)) : null], ["cards have one width", ok ? spread(c.map((b) => b.w)) : null], ["cards have one height", ok ? spread(c.map((b) => b.h)) : null], ["same gaps", ok ? spread(gapsOf(c, "x")) : null], ["row starts with the title box", off(ok ? Math.min(...c.map((b) => b.x)) : null, t?.x)], ["row ends with the title box", off(ok ? Math.max(...c.map(right)) : null, t && right(t))], ["empty boxes left over", here.items.filter((i) => i.empty).length * 100]];
    },
  },
  {
    id: "place-quote", studio: "slides", start: { kind: "slides" },
    request: "Make the slide of this presentation a quote slide: the left half is one gray rectangle from top to bottom for a photo. In the right half stands “Good design is as little design as possible.”, large, and below it “Dieter Rams”, small, 16 px below the quote. Quote and name together are in the middle of the right half from top to bottom, and both begin on the same line at the left. No empty boxes may be left over.",
    wanted(d) {
      const g = shapes(d, "shape").sort((a, b) => area(b) - area(a))[0]?.box;
      const [q, n] = ["Good design", "Dieter"].map((w) => box(d, w));
      return [["rectangle fills the left half", g ? Math.max(off(g.x, 0), off(g.y, 0), off(right(g), 480), off(bottom(g), 540)) : null], ["16 px between quote and name", off(q && n && n.y - bottom(q), 16)], ["both in the middle, down", q && n ? off((q.y + bottom(n)) / 2, 270) : null], ["same left line", off(q?.x, n?.x)], ["words stay in the right half", q && n ? Math.max(0, 480 - Math.min(q.x, n.x), Math.max(right(q), right(n)) - 960) : null], ["empty boxes left over", d.items.filter((i) => i.empty).length * 100]];
    },
  },
  {
    id: "place-process", studio: "board", start: { kind: "board" },
    request: "Draw a small process on this whiteboard: “Order arrives”, then “Check the stock”, then the question “Is it in stock?” as a diamond, then “Ship the parcel”. Arrows connect them from left to right. If the answer is no, an arrow leads from the question to “Order more from the supplier”, directly below the question. The four steps of the main path are on one line with the same gaps. All words must fit into their shapes.",
    wanted(d) {
      const m = ["Order arrives", "Check the stock", "in stock?", "Ship the parcel"].map((w) => holder(d, w));
      const b = holder(d, "Order more");
      const ok = m.every(Boolean);
      return [["main path on one line", ok ? spread(m.map(midY)) : null], ["same gaps", ok ? spread(gapsOf(m, "x")) : null], ["“Order more” centered below the question", off(b && midX(b), m[2] && midX(m[2]))], ["“Order more” is below it", b && m[2] ? Math.max(0, bottom(m[2]) + 20 - b.y) : null], ["arrows that connect two shapes, missing", Math.max(0, 4 - d.items.filter((i) => i.link?.every(Boolean)).length) * 100]];
    },
  },
  {
    id: "place-retro", studio: "board", start: { kind: "board" },
    request: "Prepare our review on this whiteboard: three columns with the headings “Went well”, “Went badly” and “Ideas”. Below each heading three sticky notes. Went well: “New customers from the fair”, “Release was on time”, “Great mood in the team”. Went badly: “Too many meetings on Monday mornings”, “The test server was down for two whole days”, “Nobody knew who decides”. Ideas: “One morning without meetings”, “A second test server that takes over automatically”, “Write down who decides what”. The headings are centered above their column, the notes of a column are exactly below each other, all with the same distance, and nothing overlaps.",
    wanted(d) {
      const cols = [["Went well", "New customers", "Release was", "Great mood"], ["Went badly", "Too many", "The test server", "Nobody"], ["Ideas", "One morning", "A second test", "Write down"]].map((c) => c.map((w, i) => (i ? holder(d, w) : box(d, w))));
      const ok = cols.flat().every(Boolean);
      const gaps = ok ? cols.flatMap((c) => gapsOf(c.slice(1), "y")) : null;
      return [["headings centered above the column", ok ? Math.max(...cols.map((c) => off(midX(c[0]), midX(c[1])))) : null], ["notes exactly below each other", ok ? Math.max(...cols.map((c) => spread(c.slice(1).map((b) => b.x)))) : null], ["same distance everywhere", ok ? spread(gaps) : null], ["rows on one line", ok ? Math.max(...[1, 2, 3].map((r) => spread(cols.map((c) => c[r].y)))) : null], ["same distance between columns", ok ? spread(gapsOf(cols.map((c) => c[1]), "x")) : null]];
    },
  },
  {
    id: "place-login", studio: "proto", start: { kind: "proto", args: ["--template", "phone"] },
    request: "Design a login screen in the phone frame of this design. From top to bottom: the heading “Welcome back”, an input field with “Email”, an input field with “Password”, and at the bottom of the screen a button “Log in”. Heading, fields and button keep 24 px to the left and right edge of the screen, the fields are 16 px apart, and the button ends 32 px above the lower edge. The words are in the middle of the button.",
    wanted(d) {
      const s = d.screens.find((x) => d.items.some((i) => i.screen === x.id && i.text?.includes("Log in"))) || d.screens[0];
      const h = box(d, "Welcome back");
      const [e, p, b] = ["Email", "Password", "Log in"].map((w) => holder(d, w));
      const l = box(d, "Log in");
      const side = (x) => (x ? Math.max(off(x.x - s.x, 24), off(right(s) - right(x), 24)) : null);
      return [["heading 24 px from the left", off(h && h.x - s.x, 24)], ["email field 24 px left and right", side(e)], ["password field 24 px left and right", side(p)], ["button 24 px left and right", side(b)], ["16 px between the fields", off(e && p && p.y - bottom(e), 16)], ["button 32 px above the edge", off(b && bottom(s) - bottom(b), 32)], ["words in the middle of the button", l && b ? Math.max(off(midX(l), midX(b)), off(midY(l), midY(b))) : null]];
    },
  },
  {
    id: "place-badge", studio: "proto", allow: (a, b) => [a, b].some((i) => i.box.w <= 20 && i.box.h <= 20),
    start: { kind: "proto", args: ["--template", "phone"], async more(run) {
      const { lines } = await run("proto_describe");
      await run("proto_create", { parent: lines[0].trim().split(" ")[0], nodes: [{ type: "rect", name: "Avatar", x: 37, y: 143, w: 88, h: 88, fill: "#6d8cf2", radius: 12 }] });
    } },
    request: "On this phone screen there is an avatar, a blue square. Put a red dot of 16 px on its top right corner, so that the middle of the dot is exactly on the corner. To the right of the avatar write “Mara Lind” in size 20 and directly below it “Online” in size 14; both texts together are level with the middle of the avatar, and they begin 12 px to the right of it.",
    wanted(d) {
      const a = d.items.find((i) => i.name === "Avatar")?.box;
      const dot = d.items.filter((i) => i.box && !i.text && off(i.box.w, 16) < 2 && off(i.box.h, 16) < 2)[0]?.box;
      const [n, o] = ["Mara Lind", "Online"].map((w) => box(d, w));
      return [["dot on the corner, across", off(dot && midX(dot), a && right(a))], ["dot on the corner, down", off(dot && midY(dot), a?.y)], ["name 12 px to the right", off(n && a && n.x - right(a), 12)], ["“Online” on the same left line", off(n?.x, o?.x)], ["both level with the avatar", n && o && a ? off((n.y + bottom(o)) / 2, midY(a)) : null]];
    },
  },
  {
    id: "place-flyer", studio: "layout", start: { kind: "layout", args: ["--size", "a4"] },
    request: "Lay out a flyer on this page. Margins of 56 px on all sides. At the top the headline “Repair Café” from margin to margin, 24 px below it a gray picture box from margin to margin, 300 px high. 24 px below that two text columns of the same width with a gap of 24 px: the left one says “Bring your broken toaster, your favorite lamp or your bicycle. Our volunteers repair it together with you, and you learn how it is done.”, the right one says “Every first Saturday of the month from 10 am to 2 pm in the community center. Coffee and cake are free, donations are welcome.” The line “www.repair-cafe.example” ends exactly at the lower margin.",
    wanted(d) {
      const { w, h } = d.space;
      const t = has(d, "Repair Caf");
      const p = shapes(d, "rect", "image").sort((a, b) => area(b) - area(a)).find((i) => i.box.h < h * 0.8)?.box;
      const [l, r] = ["Bring your", "Every first"].map((x) => has(d, x));
      const f = box(d, "www.repair");
      const sides = (b) => (b ? Math.max(off(b.x, 56), off(right(b), w - 56)) : null);
      return [["headline at the top margin", off(t && seen(t).y, 56)], ["24 px between headline and picture", off(t && p && p.y - bottom(seen(t)), 24)], ["picture from margin to margin", sides(p)], ["picture 300 px high", off(p?.h, 300)], ["columns 24 px below the picture", l && r && p ? Math.max(off(l.box.y - bottom(p), 24), off(r.box.y - bottom(p), 24)) : null], ["columns of the same width", off(l?.box.w, r?.box.w)], ["24 px between the columns", off(l && r && r.box.x - right(l.box), 24)], ["columns reach the right margin", off(r && right(r.box), w - 56)], ["last line ends at the margin", off(f && bottom(f), h - 56)]];
    },
  },
  {
    id: "place-titles", studio: "scene", start: { kind: "scene" },
    request: "This film is still empty. Show the title “Our River” exactly in the middle of the picture for the first three seconds. One second after it has gone, show the name “Mara Lind” and right below it, 12 px lower, “Biologist” in a smaller size, both for four seconds. The name block is at the bottom left: both texts begin 96 px from the left edge, and the lower text ends 96 px above the lower edge.",
    wanted(d) {
      const [t, n, b] = ["Our River", "Mara Lind", "Biologist"].map((w) => box(d, w));
      const { w, h } = d.space;
      return [["title in the middle, across", off(t && midX(t), w / 2)], ["title in the middle, down", off(t && midY(t), h / 2)], ["name 96 px from the left", off(n?.x, 96)], ["job 96 px from the left", off(b?.x, 96)], ["12 px between them", off(n && b && b.y - bottom(n), 12)], ["job ends 96 px above the edge", off(b && bottom(b), h - 96)], ["title from 0 to 3 s", t ? Math.max(t.item.from, off(t.item.to, 3)) : null, "s"], ["name from 4 to 8 s", n && b ? Math.max(off(n.item.from, 4), off(b.item.from, 4), off(n.item.to, 8), off(b.item.to, 8)) : null, "s"]];
    },
  },
  {
    id: "place-table", studio: "world",
    start: { kind: "world", args: ["--template", "empty"], steps: [["world_create", { objects: [{ type: "box", name: "Table", size: [1.6, 0.05, 0.9], position: [0.4, 0.735, -0.3] }] }]] },
    request: "There is a table top in this scene. Put a plate in the middle of it (a flat cylinder, 26 cm across, 2 cm high), a cup to the right of the plate (a cylinder, 8 cm across, 10 cm high) with 5 cm of space between them, and a book to the left of the plate (a box, 15 cm wide, 3 cm high, 21 cm deep), also with 5 cm of space. All three stand on the table, in one line from left to right.",
    wanted(d) {
      const find = (re) => d.items.find((i) => re.test(i.name))?.box3;
      const [t, p, c, b] = [/table/i, /plate/i, /cup|mug/i, /book/i].map(find);
      const m = (x, i) => (x[0][i] + x[1][i]) / 2;
      const cm = (v) => (v == null ? null : v * 100);
      return [["plate in the middle of the table", p && t ? cm(Math.max(off(m(p, 0), m(t, 0)), off(m(p, 2), m(t, 2)))) : null, "cm"], ["plate stands on the table", p && t ? cm(off(p[0][1], t[1][1])) : null, "cm"], ["cup stands on the table", c && t ? cm(off(c[0][1], t[1][1])) : null, "cm"], ["book stands on the table", b && t ? cm(off(b[0][1], t[1][1])) : null, "cm"], ["5 cm between plate and cup", c && p ? cm(off(c[0][0] - p[1][0], 0.05)) : null, "cm"], ["5 cm between book and plate", b && p ? cm(off(p[0][0] - b[1][0], 0.05)) : null, "cm"], ["in one line", p && c && b ? cm(spread([m(p, 2), m(c, 2), m(b, 2)])) : null, "cm"]];
    },
  },
  // Open requests, the way people really ask: no numbers, more things on the page. Only the general numbers of measure.mjs count.
  {
    id: "open-festival", studio: "vector", start: { kind: "vector", args: ["--size", "1080x1350"] },
    request: "Make a poster for our street festival “Lindenfest” on Saturday, June 20. Program: 2 pm Children’s circus (Meadow), 3 pm Brass band Rhine Brass (Main stage), 4 pm Pottery workshop (Courtyard), 5 pm Poetry slam (Library), 6 pm Folk dance for everyone (Main stage), 7 pm Dinner at the long table (Lime Street), 9 pm The Night Owls live (Main stage), 11 pm Fire show (Meadow). Three sponsors: City Bakery, Lind Bicycles, Rhine Bank. Address: Lime Street 4 to 20, and lindenfest.example. It should look like a designer made it.",
    wanted: () => [],
  },
  {
    id: "open-plans", studio: "slides", start: { kind: "slides" },
    request: "Turn the slide of this presentation into an overview of our three plans. Basic, 9 euros a month: 1 person, 10 projects, help by email, 5 GB of storage. Team, 29 euros a month, our recommendation: up to 10 people, unlimited projects, help by chat within one working day, 200 GB of storage, shared libraries. Company, 99 euros a month: unlimited people, a contact person of your own, single sign-on, 2 TB of storage, contract and invoice once a year. Below them a note: All plans can be canceled every month, prices without value-added tax. It should look like a designer made it.",
    wanted: () => [],
  },
  {
    id: "open-returns", studio: "board", start: { kind: "board" },
    request: "Draw on this whiteboard how a return works in our shop, so that new people understand it: the customer fills in the return form, the shop checks whether the 30 days are over. If yes, the customer gets a friendly refusal. If no, the shop sends a label, the customer sends the parcel, the warehouse checks the goods. If they are damaged, the shop asks the customer for photos and decides about a part of the money. If they are fine, the warehouse puts them back on the shelf and the shop pays the money back within three working days. At the end the customer gets an email with a voucher. Show who does what: customer, shop, warehouse.",
    wanted: () => [],
  },
];
