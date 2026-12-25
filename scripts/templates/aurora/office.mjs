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
    p(t("The old boathouse at the end of the jetty is becoming a café. The doors open at 9 am, and the first cinnamon bun is on us.", "aus dem alten Bootshaus am Ende des Stegs wird ein Café. Um 9 Uhr geht die Tür auf, und die erste Zimtschnecke geht auf uns.")),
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
      : i === 1 ? { ...x, style: "Subtitle" } : i === last ? { ...x, style: "Title", props: { spaceBefore: 6 }, runs: x.runs.map((r) => ({ ...r, i: true, font: "${DISPLAY}", size: 20 })) } : x);
    m.blocks = [image("mark", 46, 60, { spaceAfter: 8 }), ...m.blocks, image("harbor", 421, 115.775, { spaceBefore: 26, spaceAfter: 0 })];
    commitOffice(openfini.doc, "Letter", m);
  }
  await sleep(1500);`;
}

/** Office: a price list that calculates, with a chart. */
export function prices(t) {
  const rows = [["Filter coffee", "Filterkaffee", 3.2, 0.55, 60], ["Flat white", "Flat White", 3.9, 0.8, 35], ["Cinnamon bun", "Zimtschnecke", 2.8, 0.7, 45], ["Apple cake", "Apfelkuchen", 4.2, 1.1, 18], ["Harbor breakfast", "Hafenfrühstück", 9.5, 3.4, 14]];
  const last = 4 + rows.length;
  const earned = t("Earned per day", "Verdient am Tag");
  const head = [t("Item", "Was"), earned, t("Price", "Preis"), t("Ingredients", "Zutaten"), t("Margin", "Bleibt übrig"), t("Sold per day", "Verkauft am Tag")];
  return `
  ${run("office_new", { kind: "sheet", title: t("Price list", "Preisliste") })}
  await sleep(1200);
  ${run("sheet_write_range", { start: "A1", values: [[t("What is left over", "Was übrig bleibt")], [t("Example figures. Change a price, the rest follows.", "Beispielzahlen. Ändere einen Preis, der Rest rechnet mit.")], [], head, ...rows.map(([en, de, price, cost, sold], i) => [t(en, de), `=E${5 + i}*F${5 + i}`, price, cost, `=C${5 + i}-D${5 + i}`, sold]), [t("Total", "Summe"), `=SUM(B5:B${last})`, null, null, null, `=SUM(F5:F${last})`]] })}
  ${run("sheet_format", { range: "A1:F2", fill: C.night, color: C.cream })}
  ${run("sheet_format", { range: "A3:F3", fill: C.night })}
  ${run("sheet_format", { range: "A1", fontSize: 26 })}
  ${run("sheet_format", { range: "A4:F4", bold: true, fill: C.coral, color: C.night })}
  ${run("sheet_format", { range: `A5:F${last}`, fill: C.paper, color: C.night })}
  ${run("sheet_format", { range: `C5:E${last}`, numberFormat: '#,##0.00 "€"' })}
  ${run("sheet_format", { range: `B5:B${last + 1}`, numberFormat: '#,##0.00 "€"', bold: true })}
  ${run("sheet_format", { range: `A${last + 1}:F${last + 1}`, bold: true, fill: "#f6d9c4", color: C.night })}
  ${run("sheet_format", { range: "A4:A9", columnWidth: 190 })}
  ${run("sheet_format", { range: "B4:F4", columnWidth: 124, align: "right" })}
  {
    const M = await import("/src/office/sheet/model.js");
    const { commitOffice } = await import("/src/core/office.js");
    const m = openfini.doc.office.model;
    const s = m.sheets[0];
    const put = (key, style) => ({ ...s.cells[key], s: { ...s.cells[key]?.s, ...style } });
    commitOffice(openfini.doc, "Look", M.updateSheet(m, s.id, (x) => ({ ...x, name: ${JSON.stringify(t("Prices", "Preise"))}, rows: { ...x.rows, 0: 58, 1: 24, 2: 14, 3: 30, ...Object.fromEntries([4, 5, 6, 7, 8, 9].map((r) => [r, 28])) }, freeze: { r: 4, c: 0 },
      cells: { ...x.cells, A1: put("A1", { font: "${DISPLAY}", size: 28, va: "middle" }) } })));
  }
  ${run("sheet_add_chart", { range: `A4:B${last}`, type: "bar", title: earned, at: "A12", width: 810, height: 330 })}
  {
    const m = openfini.doc.office.model, s = m.sheets[0];
    (await import("/src/core/office.js")).commitOffice(openfini.doc, "Chart color", { ...m, sheets: [{ ...s, charts: s.charts.map((c) => ({ ...c, color: "${C.coral}" })) }] });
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
    [t("Last week", "Letzte Woche"), t("Letters to\nthe neighbors", "Briefe an\ndie Nachbarn")],
    [t("1 May", "1. Mai"), t("Open from 9 am", "Offen ab 9 Uhr")],
  ];
  const deck = [
    { background: { media: "island" }, elements: [
      title("Café Aurora", 48, 40, 560, 90, 54, C.cream),
      txt(t("Our plan for the opening on 1 May", "Unser Plan für die Eröffnung am 1. Mai"), 52, 134, 420, 40, 17, C.cream),
    ] },
    { background: { color: C.cream }, elements: [
      pic("jetty", 480, 0, 480, 540),
      title(t("Eleven years\nwithout light.", "Elf Jahre\nohne Licht."), 48, 70, 420, 130, 38, C.night),
      txt(t("The old boathouse becomes a café: coffee, buns and a proper breakfast, every day from 9 am.\nTwelve seats inside, one long bench outside.", "Das alte Bootshaus wird ein Café: Kaffee, Schnecken und ein ordentliches Frühstück, täglich ab 9 Uhr.\nZwölf Plätze drinnen, eine lange Bank draußen."), 50, 226, 370, 220, 16, C.night),
    ] },
    { background: { color: C.night }, elements: [
      title(t("Until the opening", "Bis zur Eröffnung"), 48, 48, 860, 70, 36, C.cream),
      box(56, 268, 848, 3, C.violet),
      ...steps.flatMap(([when, what], i) => [
        box(50 + i * 224, 261, 17, 17, i === 3 ? C.coral : C.mint, "ellipse"),
        txt(when, 42 + i * 224, 196, 210, 50, 23, i === 3 ? C.coral : C.peach, { font: DISPLAY }),
        txt(what, 42 + i * 224, 296, 205, 90, 14, C.cream),
      ]),
    ] },
    { background: { color: C.paper }, elements: [
      title(t("The buns pay\nfor the lamp oil.", "Die Schnecken\nzahlen das Lampenöl."), 48, 60, 400, 140, 33, C.night),
      txt(t("This is what we expect to sell on a normal day. Example figures: change them in the chart.", "Das erwarten wir an einem normalen Tag. Beispielzahlen: Du änderst sie im Diagramm."), 50, 226, 300, 150, 15, C.night),
      { type: "chart", x: 430, y: 52, w: 490, h: 440, chart: { type: "bar", title: t("Sold per day", "Verkauft am Tag"), data: { categories: [t("Filter coffee", "Filterkaffee"), t("Cinnamon bun", "Zimtschnecke"), t("Flat white", "Flat White"), t("Apple cake", "Apfelkuchen"), t("Breakfast", "Frühstück")], series: [{ name: t("Sold", "Verkauft"), values: [60, 45, 35, 18, 14], color: C.coral }] }, options: { legend: "none" } } },
    ] },
    { background: { media: "fire" }, elements: [
      box(0, 412, 960, 128, C.night),
      title(t("When it gets dark, we light the fire.", "Wenn es dunkel wird, machen wir Feuer."), 48, 442, 864, 70, 34, C.cream),
    ] },
    { background: { color: C.coral }, elements: [
      title(t("What we need from you", "Was wir von dir brauchen"), 48, 48, 860, 70, 36, C.night),
      txt(t("A permit for the bench outside", "Eine Erlaubnis für die Bank draußen"), 48, 214, 400, 120, 25, C.night, { font: DISPLAY }),
      txt(t("Power on the jetty for one day", "Strom auf dem Steg für einen Tag"), 512, 214, 400, 120, 25, C.night, { font: DISPLAY }),
      box(50, 196, 398, 2, C.night), box(514, 196, 398, 2, C.night),
      txt("hello@cafe-aurora.example", 48, 456, 500, 34, 15, C.night),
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
    .s { position: relative; width: 390px; height: 844px; display: flex; flex-direction: column; gap: 16px; padding: 60px 24px 34px; background: ${C.night}; color: ${C.cream}; font-family: ${TEXT}; font-size: 17px; overflow: hidden; }
    .l { background: ${C.cream}; color: ${C.night}; }
    .c { background: ${C.coral}; color: ${C.night}; }
    .bg { position: absolute; left: 0; top: 0; min-width: 390px; max-width: none; width: 390px; height: 520px; object-fit: cover; }
    h1 { margin: 0; font-family: ${DISPLAY}; font-weight: 400; font-size: 46px; line-height: 48px; }
    p { margin: 0; line-height: 25px; }
    .b { padding: 17px 24px; border-radius: 30px; background: ${C.coral}; color: ${C.night}; font-weight: 700; text-align: center; }
    .n { background: ${C.night}; color: ${C.cream}; }
    .o { background: transparent; color: ${C.cream}; border: 2px solid ${C.cream}; }
    .g { flex: 1; }
    .r { display: flex; justify-content: space-between; align-items: center; padding: 25px 22px; border-radius: 18px; background: #ffffff; }
    .r b, .t b { font-weight: 700; }
    .t { display: flex; justify-content: space-between; padding: 24px 0 8px; font-size: 19px; border-top: 1px solid ${C.line}; }
    .big { font-family: ${DISPLAY}; font-size: 104px; line-height: 104px; }
  </style>`;
  const items = [["Filter coffee", "Filterkaffee", "3.20"], ["Flat white", "Flat White", "3.90"], ["Cinnamon bun", "Zimtschnecke", "2.80"], ["Apple cake", "Apfelkuchen", "4.20"], ["Harbor breakfast", "Hafenfrühstück", "9.50"]];
  const price = (p) => t(`€${p}`, `${p.replace(".", ",")} €`);
  const go = { order: t("Order ahead", "Vorbestellen"), next: t("To the order", "Zur Bestellung"), pay: t("Order for 9:15", "Für 9:15 Uhr bestellen"), back: t("Back to the start", "Zurück zum Anfang") };
  const screens = [
    [t("Home", "Start"), `<div class="s"><img class="bg" alt="${t("Harbor", "Hafen")}" src="PICTURE"><div class="g"></div><h1>${t("Good morning.", "Guten Morgen.")}</h1><p>${t("What can we get ready for you?", "Was dürfen wir dir vorbereiten?")}</p><div class="b">${go.order}</div><div class="b o">${t("Find the jetty", "Weg zum Steg")}</div></div>`],
    [t("Menu", "Karte"), `<div class="s l"><h1>${t("Pick something", "Such dir was aus")}</h1>${items.map(([en, de, p]) => `<div class="r"><span>${t(en, de)}</span><b>${price(p)}</b></div>`).join("")}<div class="g"></div><div class="b">${go.next}</div></div>`],
    [t("Your order", "Deine Bestellung"), `<div class="s l"><h1>${t("Your order", "Deine Bestellung")}</h1><div class="t"><span>${t("1 × Flat white", "1 × Flat White")}</span><b>${price("3.90")}</b></div><div class="t"><span>${t("2 × Cinnamon bun", "2 × Zimtschnecke")}</span><b>${price("5.60")}</b></div><div class="t"><b>${t("Total", "Summe")}</b><b>${price("9.50")}</b></div><p>${t("Pay when you pick it up. We hold it for half an hour.", "Du zahlst beim Abholen. Wir heben alles eine halbe Stunde auf.")}</p><div class="g"></div><div class="b">${go.pay}</div></div>`],
    [t("Done", "Fertig"), `<div class="s c">${mark(210, { one: C.night, crop: true })}<div class="g"></div><p>${t("Ready at", "Fertig um")}</p><div class="big">9:15</div><p>${t("We call your name at the counter.", "Wir rufen dich am Tresen auf.")}</p><div class="b n">${go.back}</div></div>`],
  ];
  return `
  ${run("proto_new", { starter: "blank", title: t("Phone app", "Handy-App") })}
  await sleep(1500);
  const made = [];
  for (const [name, html, x] of ${JSON.stringify(screens.map(([n, h], i) => [n, css + h, i * 470]))}) {
    const { roots } = await tool("proto_write_html", { html: html.replace("PICTURE", uri("phone.jpg")), width: 390, x, y: 0, select: false });
    await tool("proto_rename", { ids: roots });
    await tool("proto_update", { updates: [{ id: roots[0], set: { name } }] });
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
  ${[words(t("Line", "Zeile"), t("The harbor has a new light", "Der Hafen hat ein neues Licht"), 58, C.peach, 640, 210, 0.9, "words", { italic: true, boxW: 900 }), words("Name", "Café Aurora", 178, C.cream, 640, 350, 1.7, "chars", { boxW: 1060 }), words(t("Date", "Datum"), t("1 May, from 9 am", "1. Mai, ab 9 Uhr"), 62, "#ffffff", 640, 490, 3, "slide-up", { boxW: 900 })].map((o) => `await add(${JSON.stringify(o)});`).join("\n  ")}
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
