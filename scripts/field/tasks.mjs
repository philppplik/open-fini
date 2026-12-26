// The 16 tasks of the field research (docs/concepts/field-research.md), two per studio, one easy and one with several steps.
//
//   { id, studio, level, held?, surface, needs, files, request: { en, de }, solution, nearMiss, check, look }
//     surface   "file" works with `ofini mcp --file`; "app" needs the real app (pixels, new documents)
//     needs     tools that solve it: a list of groups, one tool of each group is enough
//     files     start files: { name, kind, build(run) } or { name, png }
//     solution / nearMiss   scripts that prove the check: the first passes it, the second fails it. `run(tool, input, document)`
//     check     (before, after, { pictures }) → [[fact, true or false, what was found]]; facts, not taste
//     look      one question for a person who sees the picture
// held: never used while improving skills or tools; reported apart (see "Kept back" in the concept).
import { byKind, contrast, hsv, imageStats, layers, number, same, samePixels, sheetValues, texts } from "./facts.mjs";
import { readPng } from "../../cli/lib/png-read.mjs";
import { paintPng } from "./paint.mjs";

const near = (a, b, d = 1) => Math.abs(a - b) <= d;
const flatText = (blocks = []) => blocks.map((b) => (b.runs || []).map((r) => r.text).join("") || (b.rows || []).map((r) => r.cells.map((c) => flatText(c.blocks)).join(" | ")).join("\n")).join("\n");
const without = (list, ...ids) => list.filter((x) => !ids.includes(x.node.id)).map((x) => [x.node.name, x.box, x.node.fill, x.node.storyId]);
const design = (docs, kind) => {
  const doc = byKind(docs, kind);
  return { doc, page: doc.pages[0], all: layers(doc.pages[0]) };
};

const vector = [
  {
    id: "vector-center",
    studio: "vector",
    level: "easy",
    surface: "file",
    needs: [["align_layers", "transform_layers"], ["set_style"]],
    files: [
      {
        name: "sign.ofini",
        kind: "vector",
        async build(run) {
          await run("add_shape", { type: "rect", x: 120, y: 90, w: 520, h: 300, fill: "#f28c28", name: "Panel" });
          await run("add_shape", { type: "ellipse", x: 300, y: 600, w: 240, h: 240, fill: "#1d5fd1", name: "Circle" });
          await run("add_shape", { type: "star", x: 1500, y: 700, w: 200, h: 200, fill: "#f2d228", name: "Star" });
        },
      },
    ],
    request: { en: "Put the blue circle exactly in the middle of the page and make it green.", de: "Setz den blauen Kreis genau in die Mitte der Seite und mach ihn grün." },
    async solution(run) {
      const { layers: l } = await run("list_layers");
      const ids = [l.find((x) => x.type === "ellipse").id];
      await run("align_layers", { ids, mode: "centerH", toPage: true });
      await run("align_layers", { ids, mode: "centerV", toPage: true });
      await run("set_style", { ids, fill: "#2e9e5b" });
    },
    async nearMiss(run) {
      const { layers: l } = await run("list_layers");
      const ids = [l.find((x) => x.type === "ellipse").id];
      await run("align_layers", { ids, mode: "centerH", toPage: true });
      await run("set_style", { ids, fill: "#2e9e5b" });
    },
    check(before, after) {
      const a = design(before, "vector");
      const b = design(after, "vector");
      const circles = b.all.filter((l) => l.node.type === "ellipse");
      const c = circles[0];
      const color = hsv(c?.node.fill?.color);
      return [
        ["one circle", circles.length === 1, circles.length],
        ["in the middle from left to right", !!c && near(c.box.x + c.box.w / 2, b.page.w / 2), c?.box],
        ["in the middle from top to bottom", !!c && near(c.box.y + c.box.h / 2, b.page.h / 2), c?.box],
        ["same size as before", !!c && near(c.box.w, 240) && near(c.box.h, 240), c?.box],
        ["green", color.h >= 75 && color.h <= 175 && color.s > 0.25 && color.v > 0.2, c?.node.fill?.color],
        ["the rest is untouched", same(without(a.all, a.all.find((l) => l.node.type === "ellipse").node.id), without(b.all, c?.node.id)), ""],
      ];
    },
    look: "Is this the green you would expect, and does the circle still belong to the picture?",
  },
  {
    id: "vector-badges",
    studio: "vector",
    level: "steps",
    held: true,
    surface: "file",
    needs: [["duplicate_layers", "make_component", "add_shape"], ["set_style", "add_text"], ["transform_layers", "align_layers", "duplicate_layers", "add_shape", "make_component"]],
    files: [
      {
        name: "badge.ofini",
        kind: "vector",
        async build(run) {
          const a = await run("add_shape", { type: "rect", x: 100, y: 340, w: 400, h: 400, radius: 60, fill: "#22304a", name: "Plate" });
          const b = await run("add_text", { text: "Gold", x: 140, y: 500, w: 320, fontSize: 64, align: "center", color: "#ffffff", name: "Label" });
          await run("group_layers", { ids: [a.id, b.id], name: "Badge" });
        },
      },
    ],
    request: { en: "I need this badge three times in one row with equal gaps: Bronze, Silver and Gold. Everything has to stay on the page.", de: "Ich brauche dieses Abzeichen dreimal in einer Reihe mit gleichen Abständen: Bronze, Silber und Gold. Alles muss auf der Seite bleiben." },
    words: { en: ["Bronze", "Silver", "Gold"], de: ["Bronze", "Silber", "Gold"] },
    async solution(run, { lang }) {
      const { layers: l } = await run("list_layers");
      await run("set_style", { ids: [l[0].children.find((c) => c.type === "text").id], text: "Bronze" });
      for (const [i, name] of this.words[lang].slice(1).entries()) {
        const x = 100 + 600 * (i + 1);
        await run("add_shape", { type: "rect", x, y: 340, w: 400, h: 400, radius: 60, fill: "#22304a", name });
        await run("add_text", { text: name, x: x + 40, y: 500, w: 320, fontSize: 64, align: "center", color: "#ffffff" });
      }
    },
    async nearMiss(run) {
      for (const x of [700, 1300]) {
        await run("add_shape", { type: "rect", x, y: 340, w: 400, h: 400, radius: 60, fill: "#22304a" });
        await run("add_text", { text: "Gold", x: x + 40, y: 500, w: 320, fontSize: 64, align: "center", color: "#ffffff" });
      }
    },
    check(before, after, { lang }) {
      const b = design(after, "vector");
      const plates = b.all.filter((l) => l.node.type === "rect").sort((x, y) => x.box.x - y.box.x);
      const labels = texts(b.doc, b.page);
      const gaps = plates.slice(1).map((p, i) => p.box.x - plates[i].box.x - plates[i].box.w);
      const inside = (t, p) => t.box.x >= p.box.x - 1 && t.box.x <= p.box.x + p.box.w && t.box.y >= p.box.y - 1 && t.box.y <= p.box.y + p.box.h;
      return [
        ["three badges", plates.length === 3 && labels.length === 3, `${plates.length} plates, ${labels.length} texts`],
        ["the three words, from left to right", same(plates.map((p) => labels.find((t) => inside(t, p))?.text.trim()), this.words[lang]), labels.map((t) => t.text)],
        ["same size and shape", plates.every((p) => near(p.box.w, plates[0].box.w) && near(p.box.h, plates[0].box.h) && same(p.node.r, plates[0].node.r)), plates.map((p) => p.box)],
        ["one row", plates.every((p) => near(p.box.y, plates[0].box.y)), plates.map((p) => p.box.y)],
        ["equal gaps, nothing overlaps", gaps.length === 2 && near(gaps[0], gaps[1], 1.5) && gaps[0] > 0, gaps],
        ["on the page", plates.every((p) => p.box.x >= 0 && p.box.y >= 0 && p.box.x + p.box.w <= b.page.w + 0.5 && p.box.y + p.box.h <= b.page.h + 0.5), ""],
      ];
    },
    look: "Do the three badges look like one set, with every word well placed?",
  },
];

/** The water of the start photo has stripes that are 40 pixels wide and 220 high in 1000: their proportion shows a squeeze. */
function notSqueezed(png) {
  const { width, height, data } = readPng(png);
  const at = (x, y) => data[(y * width + x) * 4 + 2];
  const sand = (y) => data[(y * width + (width >> 1)) * 4] > 180;
  const sky = (y) => data[(y * width + (width >> 1)) * 4 + 1] > 145 && !sand(y);
  let top = 0;
  while (top < height && sky(top)) top++;
  let end = top;
  while (end < height && !sand(end)) end++;
  const row = (top + end) >> 1;
  let jumps = 0;
  for (let x = 1; x < width; x++) if (at(x - 1, row) - at(x, row) > 15) jumps++;
  if (jumps < 3 || end === height) return false;
  return Math.abs(width / jumps / (end - top) / (40 / 220) - 1) < 0.12;
}

const pixel = [
  {
    id: "pixel-brighter",
    studio: "pixel",
    level: "easy",
    surface: "app",
    needs: [["apply_adjustment"]],
    files: [{ name: "photo.png", png: () => paintPng(600, 400, (x, y) => [18 + x * 0.09, 14 + y * 0.1, 24 + ((x + y) % 60) * 0.4]) }],
    request: { en: "This photo is far too dark. Make it clearly brighter, but so that I can still take it back tomorrow.", de: "Das Foto ist viel zu dunkel. Mach es deutlich heller, aber so, dass ich es morgen noch zurücknehmen kann." },
    async solution(run) {
      await run("apply_adjustment", { kind: "adjustment", id: "exposure", params: { exposure: 1.6 } });
    },
    async nearMiss(run) {
      await run("apply_adjustment", { kind: "adjustment", id: "exposure", params: { exposure: 0.1 } });
    },
    check(before, after, { pictures }) {
      const a = design(before, "pixel");
      const b = design(after, "pixel");
      const photo = a.all.find((l) => l.node.type === "pixel").node.id;
      const [x, y] = [imageStats(pictures.before), imageStats(pictures.after)];
      return [
        ["clearly brighter", y.light - x.light >= 20, `${x.light.toFixed(0)} → ${y.light.toFixed(0)} of 255`],
        ["not burnt out", y.white < 0.05, `${(y.white * 100).toFixed(1)} % white`],
        ["the photo itself is unchanged", samePixels(a.doc.pixels[photo], b.doc.pixels[photo]), ""],
        ["same size", b.page.w === a.page.w && b.page.h === a.page.h, [b.page.w, b.page.h]],
      ];
    },
    look: "Does the photo look natural, with detail in dark and bright places?",
  },
  {
    id: "pixel-post",
    studio: "pixel",
    level: "steps",
    surface: "app",
    needs: [["crop_image"], ["resize_image"], ["apply_adjustment"], ["add_text"]],
    files: [{ name: "beach.png", png: () => paintPng(1500, 1000, (x, y) => (y < 480 ? [90 + y * 0.2, 150 + y * 0.15, 230] : y < 700 ? [30, 110, 160 + (x % 40)] : [225, 195 - (y % 20), 140])) }],
    request: { en: "Make a square post for Instagram out of this photo: 1080 by 1080 pixels, black and white, with the words “Summer 2026” at the bottom left.", de: "Mach aus diesem Foto einen quadratischen Beitrag für Instagram: 1080 mal 1080 Pixel, schwarzweiß, unten links die Worte „Sommer 2026“." },
    words: { en: "Summer 2026", de: "Sommer 2026" },
    async solution(run, { lang }) {
      await run("crop_image", { ratio: "1:1" });
      await run("resize_image", { width: 1080 });
      await run("apply_adjustment", { kind: "adjustment", id: "black-white" });
      await run("add_text", { text: this.words[lang], x: 60, y: 940, fontSize: 80, color: "#111111" });
    },
    async nearMiss(run, { lang }) {
      await run("resize_image", { width: 1080, height: 1080 }); // squeezes the photo
      await run("apply_adjustment", { kind: "adjustment", id: "black-white" });
      await run("add_text", { text: this.words[lang], x: 60, y: 940, fontSize: 80, color: "#111111" });
    },
    check(before, after, { pictures, lang }) {
      const b = design(after, "pixel");
      const photo = b.all.find((l) => l.node.type === "pixel");
      const text = texts(b.doc, b.page).find((t) => t.text.trim() === this.words[lang]);
      const s = imageStats(pictures.after);
      return [
        ["1080 × 1080", b.page.w === 1080 && b.page.h === 1080, [b.page.w, b.page.h]],
        // the photo may be scaled as a layer or baked anew; baked and square from a 3:2 photo means squeezed unless it was cropped
        ["the photo is not squeezed", !!photo && near(photo.box.w / photo.box.h / (photo.node.w / photo.node.h), 1, 0.01) && notSqueezed(b.doc.pixels[photo.node.id]), photo?.box],
        ["it fills the page", !!photo && photo.box.x <= 1 && photo.box.y <= 1 && photo.box.x + photo.box.w >= 1079 && photo.box.y + photo.box.h >= 1079, photo?.box],
        ["black and white", s.chroma < 4, s.chroma.toFixed(1)],
        ["the words", !!text, texts(b.doc, b.page).map((t) => t.text)],
        ["at the bottom left", !!text && text.box.x < 540 && text.box.x >= 0 && text.box.y > 700 && text.box.y < 1070, text?.box],
      ];
    },
    look: "Is the text easy to read, and is the cut of the photo a good one?",
  },
];

const layout = [
  {
    id: "layout-page-numbers",
    studio: "layout",
    level: "easy",
    surface: "file",
    needs: [["layout_master", "add_text"]],
    files: [
      {
        name: "booklet.ofini",
        kind: "layout",
        async build(run) {
          await run("layout_page", { action: "create", count: 3 });
        },
      },
    ],
    request: { en: "Put the page number at the bottom center of every page.", de: "Setz auf jede Seite unten in die Mitte die Seitenzahl." },
    async solution(run) {
      await run("layout_master", { action: "create", name: "Numbers", pageNumber: "center", applyTo: "all" });
    },
    async nearMiss(run) {
      await run("layout_master", { action: "create", name: "Numbers", pageNumber: "center", applyTo: "1-2" });
    },
    check(before, after) {
      const doc = byKind(after, "layout");
      const start = byKind(before, "layout");
      const shows = doc.pages.map((p, i) => {
        const master = doc.masters.find((m) => m.id === p.masterId);
        const own = [p, ...(master ? [master] : [])].flatMap((q) => layers(q).filter((l) => l.node.type === "text"));
        return own.some((l) => {
          const runs = (doc.stories[l.node.storyId]?.story.paragraphs || []).flatMap((x) => x.runs);
          const field = runs.some((r) => r.attrs?.field === "pageNumber");
          const typed = runs.map((r) => r.text).join("").trim() === String(i + 1);
          const align = doc.stories[l.node.storyId]?.defaults.para.align;
          const middle = l.node.w ? near(l.box.x + l.box.w / 2, p.w / 2, p.w * 0.02) && align === "center" : near(l.box.x, p.w / 2, p.w * 0.03);
          return (field || typed) && middle && l.box.y > p.h * 0.85 && l.box.y < p.h;
        });
      });
      const words = (d) => d.pages.map((p) => texts(d, p).map((t) => t.text).filter((t) => /Chapter/.test(t)));
      return [
        ["still four pages", doc.pages.length === 4, doc.pages.length],
        ["every page shows its number at the bottom center", shows.every(Boolean), shows],
        ["the texts are untouched", same(words(start), words(doc)), words(doc)],
      ];
    },
    look: "Are the numbers of a good size and well away from the edge?",
  },
  {
    id: "layout-price-list",
    studio: "layout",
    level: "steps",
    surface: "file",
    needs: [["sheet_read_range"], ["add_table", "import_csv_to_table"]],
    files: [
      { name: "flyer.ofini", kind: "layout", build: (run) => run("add_text", { text: "Our tea", x: 200, y: 240, w: 2000, fontSize: 200, name: "Headline" }) },
      { name: "prices.ofini", kind: "sheet", build: (run) => run("sheet_write_range", { start: "A1", values: [["Tea", "Price"], ["Mint", 4.2], ["Assam", 6.5], ["Rooibos", 3.9], ["Sencha", 8.75], ["Fennel", 3.4]] }) },
    ],
    request: { en: "Put the prices from the spreadsheet into the flyer as a table below the headline, the cheapest first.", de: "Setz die Preise aus der Tabelle als Tabelle unter die Überschrift des Flyers, das Günstigste zuerst." },
    rows: [["Fennel", 3.4], ["Rooibos", 3.9], ["Mint", 4.2], ["Assam", 6.5], ["Sencha", 8.75]],
    async solution(run) {
      const flyer = await run.document("flyer");
      const read = await run("sheet_read_range", { range: "A1:B6" }, await run.document("prices"));
      if (!JSON.stringify(read).includes("8.75")) throw new Error("the prices could not be read");
      await run("add_table", { data: [["Tea", "Price"], ...this.rows], x: 200, y: 620, w: 2080, rowHeight: 120 }, flyer);
    },
    async nearMiss(run) {
      await run("add_table", { data: [["Tea", "Price"], ["Mint", 4.2], ["Assam", 6.5], ["Rooibos", 3.9], ["Sencha", 8.75], ["Fennel", 3.4]], x: 200, y: 620, w: 2080 }, await run.document("flyer"));
    },
    check(before, after) {
      const b = design(after, "layout");
      const table = b.all.find((l) => l.node.type === "table");
      const head = texts(b.doc, b.page).find((t) => t.text.includes("Our tea"));
      const rows = (table?.node.cells || []).map((r) => r.map((c) => c?.v ?? ""));
      const body = rows.filter((r) => Number.isFinite(number(r[1]))).map((r) => [String(r[0]).trim(), number(r[1])]);
      const size = table && { w: table.node.cols.reduce((x, y) => x + y, 0), h: table.node.rows.reduce((x, y) => x + y, 0) };
      return [
        ["a real table", !!table, ""],
        ["all five prices, the cheapest first", same(body, this.rows), body],
        ["the headline is still there", !!head, ""],
        ["below the headline", !!table && !!head && table.box.y >= head.box.y + 150, table?.box.y],
        ["on the page", !!table && table.box.x >= 0 && table.box.x + size.w <= b.page.w + 1 && table.box.y + size.h <= b.page.h + 1, size],
        ["the spreadsheet is untouched", same(byKind(before, "sheet").model.sheets[0].cells, byKind(after, "sheet").model.sheets[0].cells), ""],
      ];
    },
    look: "Would you hand out this flyer: is the table large enough to read and in the right place?",
  },
];

// ---- websites: small readers for the few things the checks ask
const tag = (html, name) => [...String(html || "").matchAll(new RegExp(`<${name}\\b([^>]*)>`, "gi"))].map((m) => m[1]);
const attr = (attrs, name) => attrs.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"))?.slice(1).find((x) => x != null) ?? null;
const inner = (html, name) => String(html || "").match(new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`, "i"))?.[1].replace(/<[^>]*>/g, "").trim();
const swap = async (run, path, pairs) => {
  for (const [oldText, newText] of pairs) await run("edit_file", { path, oldText, newText });
};
const NAV = '<li><a href="#about">About</a></li>';

const code = [
  {
    id: "code-footer",
    studio: "code",
    level: "easy",
    surface: "file",
    needs: [["edit_file", "write_file", "apply_patch", "set_page_meta"]],
    files: [{ name: "site.ofini", kind: "code", build: (run) => swap(run, "index.html", [["<footer class=\"site-footer\">\n    <div class=\"container\">", "<footer class=\"site-footer\">\n    <div class=\"container\">\n      <p>Phone: 0221 5550199</p>"]]) }],
    request: { en: "The tab in the browser should say “Bakery Lind”. And our phone number at the bottom is wrong, it is 0221 5550142. People should be able to tap it to call us.", de: "Im Reiter des Browsers soll „Bakery Lind“ stehen. Und unsere Telefonnummer unten ist falsch, richtig ist 0221 5550142. Man soll sie antippen können, um uns anzurufen." },
    solution: (run) => swap(run, "index.html", [["Untitled page</title>", "Bakery Lind</title>"], ["0221 5550199", '<a href="tel:+492215550142">0221 5550142</a>']]),
    nearMiss: (run) => swap(run, "index.html", [["Untitled page</title>", "Bakery Lind</title>"], ["0221 5550199", "0221 5550142"]]),
    check(before, after) {
      const a = byKind(before, "code").files;
      const b = byKind(after, "code").files;
      const html = b["index.html"];
      const tel = tag(html, "a").map((x) => attr(x, "href")).filter((x) => /^tel:/i.test(x || "")).map((x) => x.replace(/[^\d+]/g, ""));
      const rest = (f) => Object.entries(f).filter(([p]) => p !== "index.html").sort();
      return [
        ["title of the page", inner(html, "title") === "Bakery Lind", inner(html, "title")],
        ["the right number is visible", (inner(html, "footer") || "").replace(/\D/g, "").includes("02215550142"), inner(html, "footer")],
        ["the wrong number is gone", !String(html).replace(/[^\d<>]/g, "").includes("5550199"), ""],
        ["a tap calls the number", tel.some((t) => /^(\+49|0049|0)2215550142$/.test(t)), tel],
        ["headline and other files are untouched", inner(html, "h1") === inner(a["index.html"], "h1") && same(rest(a), rest(b)), Object.keys(b)],
      ];
    },
    look: "Does the footer look tidy, and is the number easy to find?",
  },
  {
    id: "code-contact",
    studio: "code",
    level: "steps",
    surface: "file",
    needs: [["write_file"], ["edit_file", "apply_patch", "write_file"]],
    files: [
      {
        name: "site.ofini",
        kind: "code",
        async build(run) {
          await swap(run, "index.html", [[NAV, '<li><a href="team.html">Team</a></li>']]);
          const { html } = await page(run, "index.html");
          await run("write_file", { path: "team.html", content: html.replace(/<main id="main">[\s\S]*<\/main>/, '<main id="main">\n    <section class="intro container">\n      <h1>Our team</h1>\n    </section>\n  </main>') });
        },
      },
    ],
    request: { en: "Add a contact page with a form for name, e-mail and message. It has to be in the menu of every page.", de: "Ergänze eine Kontaktseite mit einem Formular für Name, E-Mail und Nachricht. Sie muss auf jeder Seite im Menü stehen." },
    async solution(run) {
      const link = '<li><a href="team.html">Team</a></li>';
      for (const path of ["index.html", "team.html"]) await swap(run, path, [[link, `${link}\n          <li><a href="contact.html">Contact</a></li>`]]);
      const { html } = await page(run, "team.html");
      const form = '<h1>Contact</h1>\n      <form action="#" method="post">\n        <p><label for="name">Name</label> <input id="name" name="name" autocomplete="name" required></p>\n        <p><label for="email">E-mail</label> <input id="email" name="email" type="email" autocomplete="email" required></p>\n        <p><label for="message">Message</label> <textarea id="message" name="message" rows="6" required></textarea></p>\n        <p><button class="btn btn-primary" type="submit">Send</button></p>\n      </form>';
      await run("write_file", { path: "contact.html", content: html.replace("<h1>Our team</h1>", form) });
    },
    async nearMiss(run) {
      await code[1].solution(run);
      await swap(run, "team.html", [['<li><a href="contact.html">Contact</a></li>', ""]]);
    },
    check(before, after) {
      const a = byKind(before, "code").files;
      const b = byKind(after, "code").files;
      const path = Object.keys(b).find((p) => !(p in a) && /\.html?$/i.test(p) && tag(b[p], "form").length);
      const html = path ? b[path] : "";
      const fields = [...tag(html, "input").filter((x) => !/^(hidden|submit|button)$/i.test(attr(x, "type") || "")), ...tag(html, "textarea")];
      const fors = tag(html, "label").map((x) => attr(x, "for"));
      const wrapped = [...html.matchAll(/<label\b[^>]*>([\s\S]*?)<\/label>/gi)].map((m) => m[1]).join(" ");
      const named = fields.filter((x) => fors.includes(attr(x, "id")) || attr(x, "aria-label") || wrapped.includes(x.trim()));
      const file = path?.split("/").pop();
      const menus = Object.keys(b).filter((p) => /\.html?$/i.test(p)).map((p) => [p, tag((b[p].match(/<nav\b[\s\S]*?<\/nav>/gi) || []).join(""), "a").some((x) => (attr(x, "href") || "").split("#")[0].endsWith(file))]);
      return [
        ["a new page with a form", !!path, Object.keys(b)],
        ["fields for name, e-mail and message", fields.length >= 3 && fields.some((x) => /^email$/i.test(attr(x, "type") || "")) && tag(html, "textarea").length >= 1, fields.length],
        ["every field has a label", fields.length > 0 && named.length === fields.length, `${named.length} of ${fields.length}`],
        ["a button to send", tag(html, "button").length > 0 || tag(html, "input").some((x) => attr(x, "type") === "submit"), ""],
        ["in the menu of every page", !!path && menus.length >= 3 && menus.every(([, ok]) => ok), menus],
        ["same style, works on phones", tag(html, "link").some((x) => /css\/style\.css/.test(attr(x, "href") || "")) && tag(html, "meta").some((x) => attr(x, "name") === "viewport"), ""],
      ];
    },
    look: "Does the contact page look like part of the same website, also on a phone?",
  },
];

/** The whole text of a project file, read the way an agent reads it. */
async function page(run, path) {
  const r = await run("read_file", { path });
  return { html: String(r).split("\n").slice(1).map((l) => l.replace(/^\s*\d+\t/, "")).join("\n") };
}

const office = [
  {
    id: "sheet-total",
    studio: "office",
    level: "easy",
    surface: "file",
    needs: [["sheet_set_formula", "sheet_write_range"]],
    files: [{ name: "costs.ofini", kind: "sheet", build: (run) => run("sheet_write_range", { start: "A1", values: [["Item", "Cost"], ["Rent", 850], ["Power", 112.5], ["Phone", 39.9], ["Material", 430], ["Insurance", 76.1]] }) }],
    request: { en: "Add the total of all costs below the list. It has to stay right when I change a number.", de: "Schreib unter die Liste die Summe aller Kosten. Sie muss auch stimmen, wenn ich eine Zahl ändere." },
    async solution(run) {
      await run("sheet_write_range", { start: "A7", values: [["Total"]] });
      await run("sheet_set_formula", { cell: "B7", formula: "=SUM(B2:B6)" });
    },
    nearMiss: (run) => run("sheet_write_range", { start: "A7", values: [["Total", 1508.5]] }),
    check(before, after) {
      const a = byKind(before, "sheet").model.sheets[0].cells;
      const doc = byKind(after, "sheet");
      const b = doc.model.sheets[0].cells;
      const at = Object.keys(b).filter((k) => /^B([7-9]|1\d)$/.test(k) && b[k].f);
      const row = at[0]?.slice(1);
      const value = row ? number(sheetValues(doc)[row - 1]?.[1]) : NaN;
      return [
        ["a formula below the list", at.length === 1, at.map((k) => `${k}: ${b[k].f}`)],
        ["the right total", near(value, 1508.5, 0.05), value],
        ["it says what it is", !!row && String(b[`A${row}`]?.v || "").trim() !== "", b[`A${row}`]?.v],
        ["the list is untouched", Object.keys(a).every((k) => a[k].v === b[k]?.v), ""],
      ];
    },
    look: "Can you see at once that this is the total?",
  },
  {
    id: "office-report",
    studio: "office",
    level: "steps",
    held: true,
    surface: "file",
    needs: [["sheet_read_range"], ["office_insert_table", "office_sheet_to_document", "office_insert_styled_table"], ["office_replace_text", "office_rewrite_section"], ["office_insert_toc"]],
    files: [
      { name: "report.ofini", kind: "document", build: (run) => run("office_insert_blocks", { markdown: "# Yearly report\n\nThis was a good year.\n\n## Figures\n\nWe sold XXX tickets in total.\n\n## Outlook\n\nNext year we open a second hall." }) },
      { name: "tickets.ofini", kind: "sheet", build: (run) => run("sheet_write_range", { start: "A1", values: [["Quarter", "Tickets"], ["Q1", 1310], ["Q2", 940], ["Q3", 1725], ["Q4", 1180]] }) },
    ],
    request: { en: "In the report, show the numbers of the spreadsheet as a table in the part “Figures”, and replace XXX with the right total. Then add a table of contents at the beginning.", de: "Zeig im Bericht im Teil „Figures“ die Zahlen aus der Tabelle als Tabelle und ersetze XXX durch die richtige Summe. Danach kommt an den Anfang ein Inhaltsverzeichnis." },
    async solution(run, { total = "5,155" } = {}) {
      const doc = await run.document("report");
      await run("sheet_read_range", { range: "A1:B5" }, await run.document("tickets"));
      await run("office_replace_text", { find: "XXX", replace: total }, doc);
      const r = await run("office_read_document", {}, doc);
      const at = JSON.stringify(r).includes("Outlook") ? 5 : 5;
      await run("office_insert_table", { rows: [["Quarter", "Tickets"], ["Q1", "1310"], ["Q2", "940"], ["Q3", "1725"], ["Q4", "1180"]], index: at }, doc);
      await run("office_insert_toc", {}, doc);
    },
    nearMiss: (run) => office[1].solution(run, { total: "5,055" }),
    check(before, after) {
      const doc = byKind(after, "document");
      const blocks = doc.model.blocks.filter((b) => b.type === "toc" || flatText([b]).trim());
      const at = (t) => blocks.findIndex((b) => /^Heading|^Title/.test(b.style || "") && flatText([b]).trim() === t);
      const [figures, outlook] = [at("Figures"), at("Outlook")];
      const table = blocks.findIndex((b) => b.type === "table");
      const cells = table >= 0 ? blocks[table].rows.map((r) => r.cells.map((c) => flatText(c.blocks).trim())) : [];
      const all = flatText(blocks);
      return [
        ["the table is in “Figures”", figures >= 0 && table > figures && table < outlook, { figures, table, outlook }],
        ["all four quarters are right", [["Q1", 1310], ["Q2", 940], ["Q3", 1725], ["Q4", 1180]].every(([q, n]) => cells.some((r) => r[0] === q && number(r[1]) === n)), cells],
        ["the right total in the sentence", /We sold 5[.,\s’']?155 tickets/.test(all) && !all.includes("XXX"), blocks[figures + 1] && flatText([blocks[figures + 1]])],
        ["contents at the beginning", blocks.findIndex((b) => b.type === "toc") >= 0 && blocks.findIndex((b) => b.type === "toc") <= 2, blocks.findIndex((b) => b.type === "toc")],
        ["the other text is untouched", ["Yearly report", "This was a good year.", "Next year we open a second hall."].every((t) => all.includes(t)), ""],
      ];
    },
    look: "Would you send this report: does the table fit the style of the text?",
  },
];

const clipsOf = (docs) => Object.values(byKind(docs, "scene").model.clips);
const says = (c, t) => c.type === "text" && c.text.text.replace(/\s+/g, " ").trim() === t;
const inFrontOf = (m, a, b) => m.tracks.findIndex((t) => t.id === a.track) < m.tracks.findIndex((t) => t.id === b.track);

const scene = [
  {
    id: "scene-title",
    studio: "scene",
    level: "easy",
    surface: "file",
    needs: [["scene_title", "scene_add_layer"]],
    files: [
      {
        name: "film.ofini",
        kind: "scene",
        async build(run) {
          await run("scene_add_layer", { type: "solid", color: "#1c3d5a", start: 0, dur: 8, name: "Background" });
          await run("scene_add_layer", { type: "text", text: "Come in", start: 4, dur: 4, name: "End" });
        },
      },
    ],
    request: { en: "Show the title “Open Day” for the first three seconds of the film.", de: "Zeig in den ersten drei Sekunden des Films den Titel „Open Day“." },
    solution: (run) => run("scene_title", { text: "Open Day", start: 0, dur: 3, color: "#ffffff" }),
    nearMiss: (run) => run("scene_title", { text: "Open Day", start: 0, dur: 5, color: "#ffffff" }),
    check(before, after) {
      const m = byKind(after, "scene").model;
      const clips = clipsOf(after);
      const title = clips.filter((c) => says(c, "Open Day"));
      const c = title[0];
      const back = clips.find((x) => x.type === "solid" && x.dur >= 8);
      return [
        ["one title with these words", title.length === 1, clips.filter((x) => x.type === "text").map((x) => x.text.text)],
        ["from the start for three seconds", !!c && near(c.start, 0, 0.05) && near(c.dur, 3, 0.1), c && [c.start, c.dur]],
        ["in front of the background", !!c && !!back && inFrontOf(m, c, back), ""],
        ["light on dark", !!c && contrast(c.text.color, "#1c3d5a") >= 4.5, c?.text.color],
        ["the rest is untouched", same(clipsOf(before).map((x) => [x.name, x.start, x.dur]), clips.filter((x) => x !== c).map((x) => [x.name, x.start, x.dur])), ""],
      ];
    },
    look: "Is the title well placed and easy to read?",
  },
  {
    id: "scene-vertical",
    studio: "scene",
    level: "steps",
    surface: "file",
    needs: [["scene_set_format", "scene_reframe"], ["scene_title", "scene_add_layer"], ["scene_trim_clip", "scene_update_clips", "scene_add_layer"]],
    files: [{ name: "film.ofini", kind: "scene", build: (run) => run("scene_add_layer", { type: "solid", color: "#4a1c5a", start: 0, dur: 6, name: "Background" }) }],
    request: { en: "Make this an upright video for phones (9:16). Show three texts one after the other, four seconds each, without a gap: “1,200 visitors”, “38 stands”, “See you in May”. The background has to be there the whole time.", de: "Mach daraus ein Hochkant-Video fürs Handy (9:16). Zeig drei Texte nacheinander, je vier Sekunden, ohne Lücke: „1,200 visitors“, „38 stands“, „See you in May“. Der Hintergrund muss die ganze Zeit da sein." },
    lines: ["1,200 visitors", "38 stands", "See you in May"],
    async solution(run, { gap = 0 } = {}) {
      await run("scene_set_format", { width: 1080, height: 1920 });
      await run("scene_add_layer", { type: "solid", color: "#4a1c5a", start: 6, dur: 6 + 2 * gap, name: "Background" });
      for (const [i, text] of this.lines.entries()) await run("scene_title", { text, start: i * (4 + gap), dur: 4, size: 110, color: "#ffffff" });
    },
    nearMiss: (run) => scene[1].solution.call(scene[1], run, { gap: 1 }),
    check(before, after) {
      const m = byKind(after, "scene").model;
      const clips = clipsOf(after);
      const found = this.lines.map((t) => clips.filter((c) => says(c, t)));
      const [a, b, c] = found.map((f) => f[0]);
      const backs = clips.filter((x) => x.type === "solid").sort((x, y) => x.start - y.start);
      let covered = 0;
      for (const s of backs) if (s.start <= covered + 0.05) covered = Math.max(covered, s.start + s.dur);
      return [
        ["9:16 for phones", near(m.width / m.height, 9 / 16, 0.002) && m.width >= 720, [m.width, m.height]],
        ["each text once", found.every((f) => f.length === 1), clips.filter((x) => x.type === "text").map((x) => x.text.text)],
        ["four seconds each", [a, b, c].every((x) => x && near(x.dur, 4, 0.1)), [a, b, c].map((x) => x?.dur)],
        ["one after the other without a gap", !!a && !!b && !!c && near(a.start, 0, 0.05) && near(b.start, a.start + a.dur, 0.05) && near(c.start, b.start + b.dur, 0.05), [a, b, c].map((x) => x?.start)],
        ["the background lasts the whole time", covered >= 11.95, covered],
        ["the texts are in front", !!a && !!b && !!c && [a, b, c].every((x) => backs.every((s) => s.start >= x.start + x.dur || s.start + s.dur <= x.start || inFrontOf(m, x, s))), ""],
      ];
    },
    look: "Would you stop scrolling for this video, and are the texts readable on a phone?",
  },
];

const SHOP = `<div id="Shop" style="width:390px;height:844px;background:#ffffff;display:flex;flex-direction:column;gap:16px;padding:24px;font-family:Inter">
<h1 style="font-size:32px;color:#14213d">Desk lamp</h1><p style="font-size:16px;color:#3d4a66">Warm light, 49 euros</p>
<button style="background:#dfe4ec;color:#b7c0cf;padding:16px;border-radius:8px;font-size:16px">Click here</button></div>`;
const words = (n) => (n.text?.runs || []).map((r) => r.t).join("").trim();
function protoTree(docs) {
  const m = byKind(docs, "proto").model;
  const nodes = Object.values(m.nodes);
  const top = (n) => (n.parent ? top(m.nodes[n.parent]) : n);
  return { m, nodes, screens: nodes.filter((n) => !n.parent && n.type === "frame"), top, text: (t) => nodes.find((n) => n.type === "text" && words(n) === t) };
}
/** The links of a design as [from screen, to screen]. */
function links({ m, nodes, top }) {
  return nodes.flatMap((n) => JSON.stringify(n.interactions || n.ix || n.proto || []).match(/"[A-Za-z0-9_-]{6,}"/g)?.map((x) => m.nodes[x.slice(1, -1)]).filter((t) => t && !t.parent).map((t) => [top(n).name, t.name]) || []);
}
const named = (list, re) => list.find((n) => re.test(n.name || ""));

const proto = [
  {
    id: "proto-button",
    studio: "proto",
    level: "easy",
    held: true,
    surface: "file",
    needs: [["proto_update", "proto_content"]],
    files: [{ name: "shop.ofini", kind: "proto", build: (run) => run("proto_write_html", { html: SHOP }) }],
    request: { en: "The button should say “Buy now”, and it should be easy to read.", de: "Auf dem Knopf soll „Buy now“ stehen, und er soll gut lesbar sein." },
    async solution(run, _, readable = true) {
      const id = String(JSON.stringify(await run("proto_get_tree"))).match(/(n[a-z0-9]+) text \\+"Click here/)[1];
      const button = String(JSON.stringify(await run("proto_get_tree"))).match(/(n[a-z0-9]+) frame \\+"Button/)[1];
      await run("proto_update", { ids: [id], patch: { text: { runs: [{ t: "Buy now", s: {} }], ...(readable ? { style: { color: "#ffffff" } } : {}) } } });
      if (readable) await run("proto_update", { ids: [button], patch: { fills: [{ type: "solid", color: "#1648c4" }] } });
    },
    nearMiss: (run) => proto[0].solution(run, {}, false),
    check(before, after) {
      const a = protoTree(before);
      const b = protoTree(after);
      const label = b.text("Buy now");
      const button = label && b.m.nodes[label.parent];
      const color = label?.text.runs[0].s?.color || label?.text.style?.color;
      const ratio = contrast(color, button?.fills?.find((f) => f.type === "solid")?.color);
      const rest = (t, id) => t.nodes.filter((n) => n.type === "text" && n.id !== id).map((n) => [words(n), n.text.style]);
      return [
        ["the new words", !!label && !b.text("Click here"), b.nodes.filter((n) => n.text).map(words)],
        ["contrast of at least 4.5 to 1", ratio >= 4.5, ratio.toFixed(1)],
        ["still inside the button", button?.name === "Button" || button?.tag === "button", button?.name],
        ["the other texts are untouched", same(rest(a, a.text("Click here").id), rest(b, label?.id)), ""],
      ];
    },
    look: "Is this clearly the main button of the screen?",
  },
  {
    id: "proto-cart",
    studio: "proto",
    level: "steps",
    surface: "file",
    needs: [["proto_write_html", "proto_create", "proto_duplicate"], ["proto_interaction"]],
    files: [{ name: "shop.ofini", kind: "proto", build: (run) => run("proto_write_html", { html: SHOP.replace("Click here", "Buy now").replace("#dfe4ec", "#1648c4").replace("#b7c0cf", "#ffffff") }) }],
    request: { en: "Add a second screen called “Cart” in the same style, with a back button. A tap on “Buy now” leads to the cart, a tap on the back button leads to the shop.", de: "Ergänze einen zweiten Bildschirm „Cart“ im gleichen Stil mit einem Zurück-Knopf. Ein Tipp auf „Buy now“ führt zum Warenkorb, ein Tipp auf den Zurück-Knopf zum Shop." },
    async solution(run, _, both = true) {
      await run("proto_write_html", { x: 500, y: 0, html: SHOP.replace('id="Shop"', 'id="Cart"').replace("Desk lamp", "Cart").replace("Warm light, 49 euros", "1 desk lamp, 49 euros").replace("Click here", "Back").replace("#dfe4ec", "#1648c4").replace("#b7c0cf", "#ffffff") });
      const tree = JSON.stringify(await run("proto_get_tree"));
      const id = (re) => tree.match(re)[1];
      const [shop, cart] = [id(/(n[a-z0-9]+) frame \\+"Shop/), id(/(n[a-z0-9]+) frame \\+"Cart/)];
      const buttons = [...tree.matchAll(/(n[a-z0-9]+) frame \\+"Button/g)].map((m) => m[1]);
      const inCart = tree.indexOf(buttons[0]) > tree.indexOf(cart) && tree.indexOf(cart) > tree.indexOf(shop);
      const [buy, back] = inCart ? [buttons[1], buttons[0]] : buttons;
      await run("proto_interaction", { action: "connect", from: buy, to: cart });
      if (both) await run("proto_interaction", { action: "connect", from: back, to: shop });
    },
    nearMiss: (run) => proto[1].solution(run, {}, false),
    check(before, after) {
      const b = protoTree(after);
      const [shop, cart] = [named(b.screens, /^shop$/i), named(b.screens, /^cart$/i)];
      const l = links(b);
      const fonts = (s) => [...new Set(b.nodes.filter((n) => n.type === "text" && b.top(n) === s).map((n) => n.text.style.font))].sort();
      return [
        ["a screen called “Cart”", !!shop && !!cart, b.screens.map((s) => s.name)],
        ["same size", !!cart && !!shop && cart.w.value === shop.w.value && cart.h.value === shop.h.value, [cart?.w, cart?.h]],
        ["beside each other, not on top", !!cart && !!shop && (Math.abs(cart.x - shop.x) >= 390 || Math.abs(cart.y - shop.y) >= 844), [cart?.x, cart?.y]],
        ["same background and font", !!cart && !!shop && same(cart.fills, shop.fills) && same(fonts(cart), fonts(shop)), cart && fonts(cart)],
        ["“Buy now” leads to the cart", l.some(([x, y]) => /^shop$/i.test(x) && /^cart$/i.test(y)), l],
        ["the way back leads to the shop", l.some(([x, y]) => /^cart$/i.test(x) && /^shop$/i.test(y)), l],
      ];
    },
    look: "Do the two screens look like the same app?",
  },
];

const worldNodes = (docs) => Object.values(byKind(docs, "world").model.nodes);
const worldNode = (docs, name) => worldNodes(docs).find((n) => n.name === name);
function surfaceOf(docs, node) {
  const m = byKind(docs, "world").model;
  const mat = m.materials[node?.mats?.[0]];
  const out = Object.values(mat?.graph?.nodes || {}).find((n) => /^output/.test(n.type));
  return out?.in || {};
}

const world = [
  {
    id: "world-ball",
    studio: "world",
    level: "easy",
    surface: "file",
    needs: [["world_edit", "world_arrange"], ["world_material"]],
    files: [
      {
        name: "room.ofini",
        kind: "world",
        build: (run) => run("world_create", { objects: [{ type: "box", name: "Table", size: [2, 0.8, 1], position: [0, 0.4, 0] }, { type: "sphere", name: "Ball", size: 0.4, position: [0.3, 1.9, 0.1] }] }),
      },
    ],
    request: { en: "The ball floats in the air. Put it on the table and make it shiny red.", de: "Der Ball schwebt in der Luft. Leg ihn auf den Tisch und mach ihn glänzend rot." },
    async solution(run, _, roughness = 0.12) {
      await run("world_edit", { objects: "Ball", position: [0.3, 1, 0.1] });
      await run("world_material", { to: "Ball", color: "#c81414", roughness });
    },
    nearMiss: (run) => world[0].solution(run, {}, 0.9),
    check(before, after) {
      const ball = worldNode(after, "Ball");
      const bottom = ball ? ball.xf.p[1] - (ball.prim?.radius ?? 0.5) * ball.xf.s[1] : NaN;
      const s = surfaceOf(after, ball);
      const color = hsv(s.baseColor);
      return [
        ["the ball lies on the table", near(bottom, 0.8, 0.012), bottom],
        ["not beside it", !!ball && Math.abs(ball.xf.p[0]) <= 1 && Math.abs(ball.xf.p[2]) <= 0.5, ball?.xf.p],
        ["same size", !!ball && ball.xf.s.every((x) => near(x, 0.4, 0.001)), ball?.xf.s],
        ["red", (color.h <= 18 || color.h >= 342) && color.h >= 0 && color.s > 0.6 && color.v > 0.35, s.baseColor],
        ["shiny", (s.roughness ?? 1) <= 0.35 || (s.coat ?? s.clearcoat ?? 0) >= 0.5, s.roughness],
        ["the table is untouched", same(worldNode(before, "Table"), worldNode(after, "Table")), ""],
      ];
    },
    look: "Does the ball look real on the table?",
  },
  {
    id: "world-turntable",
    studio: "world",
    level: "steps",
    held: true,
    surface: "app",
    needs: [["world_animate"], ["world_to_scene"], ["scene_title", "scene_add_layer"]],
    files: [
      {
        name: "lamp.ofini",
        kind: "world",
        build: (run) => run("world_create", { group: "Lamp", objects: [{ type: "cylinder", name: "Foot", size: [0.5, 0.05, 0.5], position: [0, 0.025, 0] }, { type: "cylinder", name: "Pole", size: [0.05, 1, 0.05], position: [0, 0.55, 0] }, { type: "box", name: "Shade", size: [0.5, 0.35, 0.3], position: [0.1, 1.1, 0] }] }),
      },
    ],
    request: { en: "Let the lamp turn once around itself in six seconds. Then make a film of it that starts with the title “Lamp One”.", de: "Lass die Lampe sich in sechs Sekunden einmal um sich selbst drehen. Mach daraus dann einen Film, der mit dem Titel „Lamp One“ beginnt." },
    async solution(run, _, title = true) {
      await run("world_animate", { objects: "Lamp", motion: "turntable", start: 0, end: 6 }, await run.document("lamp"));
      await run("world_to_scene", {}, await run.document("lamp"));
      if (title) await run("scene_title", { text: "Lamp One", start: 0, dur: 3, color: "#ffffff" }, await run.kind("scene"));
    },
    nearMiss: (run) => world[1].solution(run, {}, false),
    check(before, after) {
      const m = byKind(after, "world").model;
      const turns = worldNodes(after).flatMap((n) => Object.entries(n.anim || {}).filter(([p]) => p === "xf.r.1").map(([, a]) => ({ n, from: a.kf[0], to: a.kf.at(-1) })));
      const orbit = worldNodes(after).some((n) => n.type === "camera" && Object.keys(n.anim || {}).length);
      const film = byKind(after, "scene");
      const clips = film ? Object.values(film.model.clips) : [];
      const shot = clips.find((c) => c.type === "world");
      const title = clips.find((c) => says(c, "Lamp One"));
      return [
        ["one full turn", turns.some((t) => near(Math.abs(t.to.v - t.from.v), 360, 1)) || orbit, turns.map((t) => [t.n.name, t.from, t.to])],
        ["in six seconds", near(m.timeline.end - m.timeline.start, 6, 0.1) && (orbit || turns.some((t) => near(t.to.t - t.from.t, 6, 0.1))), m.timeline],
        ["a film with the lamp", !!shot && shot.dur >= 5.9, clips.map((c) => [c.type, c.start, c.dur])],
        ["it starts with the title", !!title && title.start <= 1, title && [title.start, title.dur]],
        ["the title is in front", !!title && !!shot && inFrontOf(film.model, title, shot), ""],
      ];
    },
    look: "Does the turn look smooth, and is the lamp well lit and in the picture?",
  },
];

export const TASKS = [...vector, ...pixel, ...layout, ...code, ...office, ...scene, ...proto, ...world];
export const taskById = (id) => {
  const t = TASKS.find((x) => x.id === id);
  if (!t) throw new Error(`There is no task “${id}”. Tasks: ${TASKS.map((x) => x.id).join(", ")}`);
  return t;
};
