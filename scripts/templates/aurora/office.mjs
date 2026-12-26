// Office, Proto and Scene pieces of the Café Aurora templates; see canvas.mjs for how a piece is written.
import { C, DISPLAY, TEXT, mark } from "./brand.mjs";

const run = (name, args) => `await tool(${JSON.stringify(name)}, ${JSON.stringify(args)});`;
const svgUri = (svg) => `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;

/** Office: a letter with letterhead. */
export function letter(t) {
  const p = (text) => ({ type: "paragraph", text });
  const blocks = [
    p("Café Aurora"), // the mark and the picture at the foot are added below
    p(t("Old Boathouse, Jetty 3 · hello@cafe-aurora.example", "Altes Bootshaus, Steg 3 · hallo@cafe-aurora.example")),
    p(t("To everyone on the harbor road", "An alle in der Hafenstraße")),
    { type: "heading", level: 1, text: t("On 1 May we open. You are invited.", "Am 1. Mai machen wir auf. Du bist eingeladen.") },
    p(t("Dear neighbors,", "Liebe Nachbarinnen und Nachbarn,")),
    p(t("The old boathouse at the end of the jetty is becoming a café. The doors open at 9\u00a0am, and the first cinnamon bun is on us.", "aus dem alten Bootshaus am Ende des Stegs wird ein Café. Um 9 Uhr geht die Tür auf, und die erste Zimtschnecke geht auf uns.")),
    p(t("There will be some hammering in the week before. We stop at 6 pm every day. If it gets too loud anyway, please knock.", "In der Woche davor wird noch gehämmert. Um 18 Uhr ist jeden Tag Schluss. Wenn es trotzdem zu laut wird, klopf bitte an.")),
    p(t("This is what you will find from May:", "Das findest du ab Mai:")),
    { type: "bullet", text: t("Coffee, buns and a proper breakfast, every day from 9 am", "Kaffee, Schnecken und ein ordentliches Frühstück, täglich ab 9 Uhr") },
    { type: "bullet", text: t("Twelve seats inside and a long bench with a view of the water", "Zwölf Plätze drinnen und eine lange Bank mit Blick aufs Wasser") },
    { type: "bullet", text: t("A shelf for books that you have read and others have not", "Ein Regal für Bücher, die du schon kennst und andere noch nicht") },
    p(t("We look forward to meeting you.", "Wir freuen uns auf dich.")),
    p("Mila & Jonas"),
  ];
  return `
  ${run("office_new_document", { title: t("Letter", "Brief"), size: "A4", template: "blank" })}
  await sleep(1200);
  ${run("office_insert_blocks", { position: "start", blocks })}
  await sleep(600);
  // the letter's own look: named styles in the café's colors and typefaces, so new text follows them
  {
    const { commitOffice } = await import("/src/core/office.js");
    const c = new OffscreenCanvas(330, 430), g = c.getContext("2d");
    const img = new Image(); img.src = ${JSON.stringify(svgUri(mark(860, { cup: C.night, crop: true })))}; await img.decode(); g.fillStyle = "#ffffff"; g.fillRect(0, 0, 330, 430); g.drawImage(img, 0, 0, 330, 430);
    const bytes = new Uint8Array(await (await c.convertToBlob({ type: "image/jpeg", quality: 0.92 })).arrayBuffer());
    const m = { ...openfini.doc.office.model };
    const style = (id, run, para = {}) => { m.styles = { ...m.styles, [id]: { ...m.styles[id], run: { ...m.styles[id].run, ...run }, para: { ...m.styles[id].para, ...para } } }; };
    style("Normal", { font: "${TEXT}", size: 10.5, color: "${C.night}" }, { spaceAfter: 9, lineHeight: 1.45 });
    style("Title", { font: "${DISPLAY}", size: 30, color: "${C.night}" }, { spaceAfter: 0, lineHeight: 1 });
    style("Subtitle", { font: "${TEXT}", size: 9, color: "${C.rust}" }, { spaceAfter: 34 });
    style("Heading1", { font: "${DISPLAY}", size: 25, b: false, color: "${C.night}" }, { spaceBefore: 22, spaceAfter: 14, lineHeight: 1.1 });
    m.page = { ...m.page, margins: { ...m.page.margins, top: 52, left: 82, right: 92, bottom: 60 } };
    m.media = { ...m.media, mark: { id: "mark", mime: "image/jpeg", name: "mark.jpg", bytes, w: 330, h: 430 }, harbor: { id: "harbor", mime: "image/jpeg", name: "harbor.jpg", bytes: bytesOf("foot.jpg"), w: 1200, h: 330 } };
    const b = m.blocks.filter((x, i) => i < 13);
    const last = b.length - 1;
    const image = (media, width, height, props) => ({ type: "paragraph", style: "Normal", props, runs: [{ type: "image", media, width, height, alt: "" }] });
    m.blocks = b.map((x, i) => i === 0 ? { ...x, style: "Title" }
      : i === 1 ? { ...x, style: "Subtitle" } : i === 10 ? { ...x, props: { ...x.props, spaceAfter: 14 } } : i === last ? { ...x, style: "Title", props: { spaceBefore: 6 }, runs: x.runs.map((r) => ({ ...r, i: true, font: "${DISPLAY}", size: 20 })) } : x);
    m.blocks = [image("mark", 46, 60, { spaceAfter: 8 }), ...m.blocks, image("harbor", 421, 115.775, { spaceBefore: 26, spaceAfter: 0 })];
    commitOffice(openfini.doc, "Letter", m);
  }
  await sleep(1500);`;
}

/** Office: a price list that calculates, with a chart that reads its two columns from a second sheet. */
export function prices(t) {
  const rows = [["Filter coffee", "Filterkaffee", 3.2, 0.55, 60], ["Flat white", "Flat White", 3.9, 0.8, 35], ["Cinnamon bun", "Zimtschnecke", 2.8, 0.7, 45], ["Apple cake", "Apfelkuchen", 4.2, 1.1, 18], ["Harbor breakfast", "Hafenfrühstück", 9.5, 3.4, 14]];
  const last = 4 + rows.length;
  const earned = t("Earned per day", "Verdient am Tag");
  const head = [t("Item", "Was"), t("Price", "Preis"), t("Ingredients", "Zutaten"), t("Margin", "Bleibt übrig"), t("Sold per day", "Verkauft am Tag"), earned];
  const chartData = [0, ...rows].map((_, i) => ["A", "F"].map((c) => `=${t(`Prices!${c}${4 + i}`, `Preise!${c}${4 + i}`)}`));
  return `
  ${run("office_new", { kind: "sheet", title: t("Price list", "Preisliste") })}
  await sleep(1200);
  ${run("sheet_write_range", { start: "A1", values: [[t("What is left over", "Was übrig bleibt")], [t("Example figures. Change a price, the rest follows.", "Beispielzahlen. Ändere einen Preis, der Rest rechnet mit.")], [], head, ...rows.map(([en, de, price, cost, sold], i) => [t(en, de), price, cost, `=B${5 + i}-C${5 + i}`, sold, `=D${5 + i}*E${5 + i}`]), [t("Total", "Summe"), null, null, null, `=SUM(E5:E${last})`, `=SUM(F5:F${last})`]] })}
  ${run("sheet_format", { range: "A1:F2", fill: C.night, color: C.cream })}
  ${run("sheet_format", { range: "A3:F3", fill: C.night })}
  ${run("sheet_format", { range: "A4:F4", bold: true, fill: C.coral, color: C.night })}
  ${run("sheet_format", { range: `A5:F${last}`, fill: C.paper, color: C.night })}
  ${run("sheet_format", { range: `B5:D${last}`, numberFormat: '#,##0.00 "€"' })}
  ${run("sheet_format", { range: `F5:F${last + 1}`, numberFormat: '#,##0.00 "€"', bold: true })}
  ${run("sheet_format", { range: `A${last + 1}:F${last + 1}`, bold: true, fill: "#f6d9c4", color: C.night })}
  ${run("sheet_format", { range: "A4:A9", columnWidth: 190 })}
  ${run("sheet_format", { range: "B4:F4", columnWidth: 124, align: "right" })}
  {
    const M = await import("/src/office/sheet/model.js");
    const { commitOffice } = await import("/src/core/office.js");
    const m = openfini.doc.office.model;
    const s = m.sheets[0];
    commitOffice(openfini.doc, "Look", M.updateSheet(m, s.id, (x) => ({ ...x, name: ${JSON.stringify(t("Prices", "Preise"))}, rows: { ...x.rows, 0: 58, 1: 24, 2: 14, 3: 30, ...Object.fromEntries([4, 5, 6, 7, 8, 9].map((r) => [r, 28])) }, freeze: { r: 4, c: 0 },
      cells: Object.fromEntries(Object.entries(x.cells).map(([key, c]) => [key, { ...c, s: { ...c.s, font: key === "A1" ? "${DISPLAY}" : "${TEXT}", size: key === "A1" ? 28 : 11, va: "middle" } }])) })));
  }
  ${run("sheet_add_sheet", { name: t("For the chart", "Fürs Diagramm") })}
  ${run("sheet_write_range", { start: "A1", values: chartData })}
  ${run("sheet_format", { range: "A1:B1", bold: true, fill: C.coral, color: C.night, columnWidth: 170 })}
  {
    const { commitOffice } = await import("/src/core/office.js");
    const m = openfini.doc.office.model;
    const chart = { id: "earned", type: "bar", sheet: m.sheets[1].name, range: "A1:B${rows.length + 1}", title: ${JSON.stringify(earned)}, seriesIn: "columns", r: 11, c: 0, w: 810, h: 330, color: "${C.coral}" };
    commitOffice(openfini.doc, "Chart", { ...m, active: m.sheets[0].id, sheets: [{ ...m.sheets[0], charts: [chart] }, m.sheets[1]] });
  }
  await sleep(1500);`;
}

/** Office: six slides for the harbor office, 960 × 540. */
export function slides(t) {
  const txt = (text, x, y, w, h, size, color, style = {}, more = {}) => ({ type: "text", x, y, w, h, text, style: { size, color, align: "left", valign: "top", font: TEXT, ...style }, ...more });
  const title = (text, x, y, w, h, size, color, style = {}) => txt(text, x, y, w, h, size, color, { font: DISPLAY, bold: false, ...style }, { ph: "title" });
  const box = (x, y, w, h, fill, shape = "rect") => ({ type: "shape", shape, x, y, w, h, fill, stroke: null });
  const pic = (media, x, y, w, h) => ({ type: "image", media, x, y, w, h });
  const steps = [
    [t("March", "März"), t("Floor, walls, lamps", "Boden, Wände, Lampen")],
    ["April", t("Kitchen, tasting,\nfirst posters", "Küche, Probeessen,\nerste Plakate")],
    [t("Last week", "Kurz davor"), t("Letters to\nthe neighbors", "Briefe an\ndie Nachbarn")],
    [t("1 May", "1. Mai"), t("Open from\n9 am", "Offen ab\n9 Uhr")],
  ];
  const deck = [
    { background: { media: "island" }, elements: [
      title("Café Aurora", 48, 40, 560, 90, 54, C.cream),
      txt(t("Our plan for the opening on 1 May", "Unser Plan für die Eröffnung am 1. Mai"), 52, 132, 620, 44, 22, C.cream),
    ] },
    { background: { color: C.cream }, elements: [
      pic("jetty", 480, 0, 480, 540),
      title(t("Eleven years\nwithout light.", "Elf Jahre\nohne Licht."), 48, 60, 420, 130, 38, C.night),
      txt(t("The old boathouse becomes a café: coffee, buns and a proper breakfast, every day from 9 am.\nTwelve seats inside, one long bench outside.", "Das alte Bootshaus wird ein Café: Kaffee, Schnecken und ein ordentliches Frühstück, täglich ab 9 Uhr.\nZwölf Plätze drinnen, eine lange Bank draußen."), 50, 212, 400, 290, 20, C.night),
    ] },
    { background: { color: C.night }, elements: [
      title(t("Until the opening", "Bis zur Eröffnung"), 48, 48, 860, 70, 36, C.cream),
      box(56, 268, 848, 3, C.violet),
      ...steps.flatMap(([when, what], i) => [
        box(50 + i * 224, 261, 17, 17, i === 3 ? C.coral : C.mint, "ellipse"),
        txt(when, 42 + i * 224, 186, 210, 56, 28, i === 3 ? C.coral : C.peach, { font: DISPLAY }),
        txt(what, 42 + i * 224, 294, 212, 130, 20, C.cream),
      ]),
    ] },
    { background: { color: C.paper }, elements: [
      title(t("The buns pay\nfor the lamp oil.", "Die Schnecken\nzahlen das Öl."), 48, 60, 400, 140, 33, C.night),
      txt(t("This is what we expect to sell on a normal day. Example figures: change them in the chart.", "Das erwarten wir an einem normalen Tag. Beispielzahlen: Du änderst sie im Diagramm."), 50, 226, 330, 230, 20, C.night),
      { type: "chart", x: 410, y: 40, w: 516, h: 460, chart: { type: "bar", title: t("Sold per day", "Verkauft am Tag"), data: { categories: [t("Filter coffee", "Filterkaffee"), t("Cinnamon bun", "Zimtschnecke"), t("Flat white", "Flat White"), t("Apple cake", "Apfelkuchen"), t("Breakfast", "Frühstück")], series: [{ name: t("Sold", "Verkauft"), values: [60, 45, 35, 18, 14], color: C.coral }] }, options: { legend: "none", fontScale: 1.25 } } },
    ] },
    { background: { media: "fire" }, elements: [
      box(0, 412, 960, 128, C.night),
      title(t("When it gets dark, we light the fire.", "Wenn es dunkel wird, machen wir Feuer."), 48, 442, 864, 70, 34, C.cream),
    ] },
    { background: { color: C.coral }, elements: [
      title(t("What we need from you", "Was wir von dir brauchen"), 48, 48, 860, 70, 36, C.night),
      txt(t("A permit for the bench outside", "Eine Erlaubnis für die Bank draußen"), 48, 212, 400, 200, 34, C.night, { font: DISPLAY }),
      txt(t("Power on the jetty for one day", "Strom auf dem Steg für einen Tag"), 512, 212, 400, 200, 34, C.night, { font: DISPLAY }),
      box(50, 196, 398, 2, C.night), box(514, 196, 398, 2, C.night),
      txt("hello@cafe-aurora.example", 48, 452, 500, 40, 20, C.night),
    ] },
  ];
  t("hello@cafe-aurora.example", "hallo@cafe-aurora.example");
  return `
  ${run("office_new", { kind: "slides", title: t("Presentation", "Präsentation") })}
  await sleep(1200);
  {
    const M = await import("/src/office/slides/model.js");
    const { commitOffice } = await import("/src/core/office.js");
    let d = M.applyTheme(openfini.doc.office.model, "paper", { bg: "${C.cream}", text: "${C.night}", accent: "${C.coral}", accent2: "${C.violet}", heading: "${DISPLAY}", body: "${TEXT}" });
    const ids = {};
    for (const [name, w, h] of [["island", 1600, 900], ["jetty", 1000, 1125], ["fire", 1600, 900]]) { const r = M.addMedia(d, { bytes: bytesOf(name + ".slide.jpg"), mime: "image/jpeg", name: name + ".jpg", w, h }); d = r.deck; ids[name] = r.id; }
    const first = d.slides.map((s) => s.id);
    for (const s of ${JSON.stringify(deck)}) {
      const r = M.addSlide(d, { layout: "title-only", after: d.slides.at(-1).id }); d = r.deck;
      d = M.updateSlide(d, r.id, { background: s.background.media ? { media: ids[s.background.media] } : s.background, elements: [] });
      for (const e of s.elements) d = M.addElement(d, r.id, e.media ? { ...e, media: ids[e.media] } : e).deck;
    }
    d = M.deleteSlides(d, first);
    commitOffice(openfini.doc, "Slides", d.deck ?? d);
  }
  await sleep(1500);`;
}

/** Proto: four phone screens that can be clicked through. */
export function prototype(t) {
  const css = `<style>
    .s { width: 390px; height: 844px; display: flex; flex-direction: column; background: ${C.cream}; color: ${C.night}; font-family: ${TEXT}; font-size: 19px; line-height: 27px; overflow: hidden; }
    .d { background: ${C.night}; color: ${C.cream}; }
    .c { background: ${C.coral}; }
    .i { flex: 1; display: flex; flex-direction: column; gap: 16px; padding: 28px 24px 32px; }
    .top { padding-top: 64px; }
    img { width: 390px; object-fit: cover; }
    .p1 { height: 500px; } .p2 { height: 210px; }
    h1 { margin: 0; font-family: ${DISPLAY}; font-weight: 400; font-size: 50px; line-height: 52px; }
    p, h2 { margin: 0; }
    h2 { font-family: ${DISPLAY}; font-weight: 400; font-size: 27px; line-height: 32px; }
    .b { padding: 18px 24px; border-radius: 32px; background: ${C.coral}; color: ${C.night}; font-size: 20px; font-weight: 700; text-align: center; }
    .o { background: transparent; color: ${C.cream}; border: 2px solid ${C.cream}; }
    .g { flex: 1; }
    .r { display: flex; justify-content: space-between; align-items: center; padding: 18px 0; border-bottom: 1px solid ${C.line}; }
    .r b { font-weight: 700; }
    .w { display: flex; gap: 10px; }
    .k { flex: 1; padding: 16px 0; border-radius: 16px; background: ${C.paper}; text-align: center; font-weight: 700; }
    .n { background: ${C.night}; color: ${C.cream}; }
    .big { font-family: ${DISPLAY}; font-size: 150px; line-height: 150px; }
  </style>`;
  const price = (p) => t(`€${p}`, `${p.replace(".", ",")} €`);
  const row = (name, p) => `<div class="r"><h2>${name}</h2><b>${price(p)}</b></div>`;
  const go = { order: t("Order ahead", "Vorbestellen"), next: t("To the order", "Zur Bestellung"), pay: t("Order for 9:15", "Für 9:15 Uhr bestellen"), back: t("Back to the start", "Zurück zum Anfang") };
  const screens = [
    [t("Home", "Start"), `<div class="s d"><img class="p1" alt="${t("Harbor", "Hafen")}" src="PICTURE1"><div class="i"><h1>${t("Good morning.", "Guten Morgen.")}</h1><p>${t("What can we get ready for you?", "Was dürfen wir vorbereiten?")}</p><div class="g"></div><div class="b">${go.order}</div><div class="b o">${t("Find the jetty", "Weg zum Steg")}</div></div></div>`],
    [t("Menu", "Karte"), `<div class="s"><img class="p2" alt="" src="PICTURE2"><div class="i"><h1>${t("Pick something", "Was magst du?")}</h1><div>${row(t("Filter coffee", "Filterkaffee"), "3.20")}${row(t("Flat white", "Flat White"), "3.90")}${row(t("Cinnamon bun", "Zimtschnecke"), "2.80")}${row(t("Apple cake", "Apfelkuchen"), "4.20")}</div><div class="g"></div><div class="b">${go.next}</div></div></div>`],
    [t("Your order", "Deine Bestellung"), `<div class="s"><div class="i top"><h1>${t("Your order", "Deine Bestellung")}</h1><div>${row(t("1 × Flat white", "1 × Flat White"), "3.90")}${row(t("2 × Cinnamon bun", "2 × Zimtschnecke"), "5.60")}${row(t("Total", "Summe"), "9.50")}</div><div class="g"></div><h2>${t("When are you coming?", "Wann kommst du?")}</h2><div class="w"><div class="k">9:00</div><div class="k n">9:15</div><div class="k">9:30</div></div><p>${t("Pay when you pick it up. We hold it for half an hour.", "Du zahlst beim Abholen. Wir heben alles eine halbe Stunde auf.")}</p><div class="b">${go.pay}</div></div></div>`],
    [t("Done", "Fertig"), `<div class="s c"><div class="i top">${mark(250, { one: C.night, crop: true })}<div class="g"></div><h2>${t("Ready at", "Fertig um")}</h2><div class="big">9:15</div><p>${t("We call your name at the counter. The buns are still warm.", "Wir rufen dich am Tresen auf. Die Schnecken sind noch warm.")}</p><div class="g"></div><div class="b n">${go.back}</div></div></div>`],
  ];
  return `
  ${run("proto_new", { starter: "blank", title: t("Phone app", "Handy-App") })}
  await sleep(1500);
  const made = [];
  for (const [name, html, x] of ${JSON.stringify(screens.map(([n, h], i) => [n, css + h, i * 470]))}) {
    const { roots } = await tool("proto_write_html", { html: html.replace("PICTURE1", uri("phone.jpg")).replace("PICTURE2", uri("phone-menu.jpg")), width: 390, x, y: 0, select: false });
    await tool("proto_rename", { ids: roots });
    await tool("proto_update", { updates: [{ id: roots[0], set: { name } }] });
    // on a very busy machine the import can measure a page before it has a size: build again then
    if (openfini.doc.office.model.nodes[roots[0]].h.value !== 844) throw new Error("a screen has no size");
    made.push(roots[0]);
  }
  // a button is the frame around the text with its label
  const button = (text) => Object.values(openfini.doc.office.model.nodes).find((n) => n.type === "text" && n.text.runs.map((r) => r.t).join("") === text).parent;
  for (const [text, to, dir] of ${JSON.stringify([[go.order, 1, "left"], [go.next, 2, "left"], [go.pay, 3, "left"], [go.back, 0, "right"]])}) await tool("proto_interaction", { action: "connect", from: button(text), to: made[to], transition: { type: "slide", dir, dur: 300, ease: "ease-out" } });
  await tool("proto_interaction", { action: "addFlow", start: made[0], name: ${JSON.stringify(go.order)} });
  await sleep(800);`;
}

/** Four screens in one picture. */
export const shootScreens = async (page) => Buffer.from(await page.run(`
  const m = openfini.doc.office.model;
  const top = Object.values(m.nodes).filter((n) => n.type === "frame" && !m.nodes[n.parent]).sort((a, b) => (a.x ?? 0) - (b.x ?? 0));
  const c = new OffscreenCanvas(1720, 900), g = c.getContext("2d"); g.fillStyle = "#e9e2f5"; g.fillRect(0, 0, 1720, 900); g.imageSmoothingQuality = "high";
  for (const [i, n] of top.entries()) {
    const r = await tool("proto_screenshot", { id: n.id, scale: 1.5 });
    const b = await createImageBitmap(await (await fetch("data:image/png;base64," + r.find((x) => x.type === "image").data)).blob());
    g.save(); g.beginPath(); g.roundRect(40 + i * 416, 40, 379, 820, 34); g.clip(); g.drawImage(b, 40 + i * 416, 40, 379, 820); g.restore();
  }
  return toB64(new Uint8Array(await (await c.convertToBlob()).arrayBuffer()));`), "base64");

/** Scene: an opener of eight seconds, 1920 × 1080. */
export function opener(t) {
  const words = (name, text, size, color, x, y, start, anim, more = {}) => ({ type: "text", name, text, start, dur: 8 - start, x, y, style: { font: DISPLAY, size, weight: 400, color, align: "center", anim: { in: anim, inDur: 1.1, out: "fade", outDur: 0.5 }, ...more } });
  return `
  ${run("scene_new", { title: t("Short opener", "Kurzer Vorspann") })}
  await sleep(1200);
  ${run("scene_set_format", { width: 1920, height: 1080, fps: 30, background: C.night })}
  const model = () => openfini.doc.office.model;
  await tool("scene_import_media", { attachment: "opener.jpg" });
  await sleep(800);
  const media = Object.keys(model().media)[0];
  const add = async (o) => { const had = new Set(Object.keys(model().clips)); await tool("scene_add_layer", o); return Object.keys(model().clips).find((k) => !had.has(k)); };
  const pic = await add({ type: "image", media, start: 0, dur: 8, name: ${JSON.stringify(t("Island", "Insel"))}, x: 960, y: 540 });
  // the camera glides closer; the words come one after the other
  for (const prop of ["sx", "sy"]) await tool("scene_keyframes", { id: pic, prop, keys: [{ t: 0, v: 1, easing: "easeInOut" }, { t: 8, v: 1.16 }] });
  await tool("scene_keyframes", { id: pic, prop: "x", keys: [{ t: 0, v: 960, easing: "easeInOut" }, { t: 8, v: 850 }] });
  await tool("scene_keyframes", { id: pic, prop: "opacity", keys: [{ t: 0, v: 0, easing: "easeOut" }, { t: 0.9, v: 1 }, { t: 7.3, v: 1, easing: "easeIn" }, { t: 8, v: 0 }] });
  // calm sky behind the words: a soft, dark cloud
  await add(${JSON.stringify({ type: "shape", name: t("Calm sky", "Ruhiger Himmel"), start: 0.4, dur: 7.6, x: 690, y: 190, opacity: 0.78, shape: { kind: "ellipse", w: 1500, h: 520, fill: C.night }, effects: [{ type: "blur", params: { radius: 130 } }] })});
  ${[words(t("Line", "Zeile"), t("The harbor has a new light", "Der Hafen hat ein neues Licht"), 56, C.peach, 690, 82, 0.9, "words", { italic: true, boxW: 900 }), words("Name", "Café Aurora", 172, C.cream, 690, 210, 1.7, "chars", { boxW: 1200 }), words(t("Date", "Datum"), t("1 May, from 9 am", "1. Mai, ab 9 Uhr"), 60, "#ffffff", 690, 338, 3, "slide-up", { boxW: 900 })].map((o) => `await add(${JSON.stringify(o)});`).join("\n  ")}
  await sleep(1200);`;
}

/** All slides in one picture, for looking at them. */
export const shootSlides = async (page) => Buffer.from(await page.run(`
  const c = new OffscreenCanvas(1920, 1620), g = c.getContext("2d");
  for (let i = 0; i < 6; i++) {
    const r = await tool("office_screenshot", { page: i + 1, maxSize: 960 });
    g.drawImage(await createImageBitmap(await (await fetch("data:image/png;base64," + r.find((x) => x.type === "image").data)).blob()), (i % 2) * 960, Math.floor(i / 2) * 540, 960, 540);
  }
  return toB64(new Uint8Array(await (await c.convertToBlob()).arrayBuffer()));`), "base64");
