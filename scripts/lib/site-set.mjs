// The rest of the website's example project, Café Aurora (see site-cafe.mjs for logo, poster, World scene, film and
// website): the retouched picture in Pixel, the menu card in Layout, the order app in Vibe, letter, price list and slides
// in Office and the clickable prototype in Proto. The café, its prices and its numbers are invented.
import { outline } from "./lettering.mjs";
import { TEXT, markSvg } from "./site-cafe.mjs";

const NIGHT = "#141a3a";
const CREAM = "#f8ecda";
const CORAL = "#f2785c";

const COPY = {
  en: {
    menu: "Menu", groups: [["Coffee", [["Filter coffee", "3.20"], ["Flat white", "3.90"], ["Oat cappuccino", "4.10"], ["Hot chocolate", "3.80"]]], ["From the oven", [["Cinnamon bun", "2.80"], ["Cardamom bun", "2.90"], ["Apple cake", "4.20"]]], ["Harbor breakfast", [["Bread, cheese, smoked salmon, egg", "9.50"], ["Porridge with berries", "6.40"]]]],
    menuFoot: "Open daily from 9 am, at the end of the jetty",
    letterTitle: "Letter to the neighbors", letter: ["Dear neighbors,", "on 1 May we open **Café Aurora** in the old boathouse at the end of the jetty. The doors open at 9 am, and the first cinnamon bun is on us.", "During the week before, there will be some hammering. We stop at 6 pm every day. If it gets too loud anyway, please knock.", "What you can expect from May:"], bullets: ["Coffee, buns and a proper breakfast, every day from 9 am", "Twelve seats inside and a long bench with a view of the water", "A shelf for books that you have read and others have not"], end: ["We look forward to meeting you.", "Your team at Café Aurora"],
    pricesTitle: "Price list", sheet: "Prices", head: ["Item", "Price", "Ingredients", "Margin", "Sold per day", "Earned per day"], rows: [["Filter coffee", 3.2, 0.55, 60], ["Flat white", 3.9, 0.8, 35], ["Cinnamon bun", 2.8, 0.7, 45], ["Apple cake", 4.2, 1.1, 18], ["Harbor breakfast", 9.5, 3.4, 14]], total: "Total", chart: "Earned per day", hint: "Example figures. Change a price and everything else follows.", title: "What is left over",
    slidesTitle: "Plan for the opening", slides: [["Café Aurora", "Our plan for the opening on 1 May"], ["What we are", "A café in the old boathouse\nCoffee, buns and breakfast\nOpen every day from 9 am"], ["Until the opening", "March: floor, walls, lamps\nApril: kitchen, tasting, first posters\nLast week: letters to the neighbors\n1 May, 9 am: open"], ["What we need from you", "Permission for the bench outside\nPower on the jetty for one day"]],
    app: { title: "Order ahead", lead: "Pick it up on the jetty, no waiting.", name: "Your name", send: "Order", mine: "Ordered", none: "Nothing ordered yet.", people: ["Mila", "Jonas"], sum: "Total", dec: "." },
    proto: { home: "Good morning.", sub: "What can we get ready for you?", order: "Order ahead", way: "Find the jetty", pick: "Pick something", pay: "Order for 9:15", done: "It is on its way.", doneSub: "We will call your name at 9:15.", back: "Back to the start", flow: "Order ahead" },
  },
  de: {
    menu: "Karte", groups: [["Kaffee", [["Filterkaffee", "3,20"], ["Flat White", "3,90"], ["Cappuccino mit Hafer", "4,10"], ["Heiße Schokolade", "3,80"]]], ["Aus dem Ofen", [["Zimtschnecke", "2,80"], ["Kardamomknoten", "2,90"], ["Apfelkuchen", "4,20"]]], ["Hafenfrühstück", [["Brot, Käse, Räucherlachs, Ei", "9,50"], ["Porridge mit Beeren", "6,40"]]]],
    menuFoot: "Täglich ab 9 Uhr, am Ende des Stegs",
    letterTitle: "Brief an die Nachbarn", letter: ["Liebe Nachbarinnen und Nachbarn,", "am 1. Mai eröffnen wir im alten Bootshaus am Ende des Stegs das **Café Aurora**. Um 9 Uhr geht die Tür auf, und die erste Zimtschnecke geht auf uns.", "In der Woche davor wird noch gehämmert. Um 18 Uhr ist jeden Tag Schluss. Wenn es trotzdem zu laut wird, klopfen Sie bitte an.", "Das erwartet Sie ab Mai:"], bullets: ["Kaffee, Schnecken und ein ordentliches Frühstück, täglich ab 9 Uhr", "Zwölf Plätze drinnen und eine lange Bank mit Blick aufs Wasser", "Ein Regal für Bücher, die Sie schon kennen und andere noch nicht"], end: ["Wir freuen uns auf Sie.", "Ihr Team vom Café Aurora"],
    pricesTitle: "Preisliste", sheet: "Preise", head: ["Was", "Preis", "Zutaten", "Bleibt übrig", "Verkauft am Tag", "Verdient am Tag"], rows: [["Filterkaffee", 3.2, 0.55, 60], ["Flat White", 3.9, 0.8, 35], ["Zimtschnecke", 2.8, 0.7, 45], ["Apfelkuchen", 4.2, 1.1, 18], ["Hafenfrühstück", 9.5, 3.4, 14]], total: "Summe", chart: "Verdient am Tag", hint: "Beispielzahlen. Ändern Sie einen Preis, der Rest rechnet mit.", title: "Was übrig bleibt",
    slidesTitle: "Plan für die Eröffnung", slides: [["Café Aurora", "Unser Plan für die Eröffnung am 1. Mai"], ["Wer wir sind", "Ein Café im alten Bootshaus\nKaffee, Schnecken und Frühstück\nTäglich ab 9 Uhr"], ["Bis zur Eröffnung", "März: Boden, Wände, Lampen\nApril: Küche, Probeessen, erste Plakate\nLetzte Woche: Briefe an die Nachbarn\n1. Mai, 9 Uhr: offen"], ["Was wir von Ihnen brauchen", "Eine Erlaubnis für die Bank draußen\nStrom auf dem Steg für einen Tag"]],
    app: { title: "Vorbestellen", lead: "Auf dem Steg abholen, ohne zu warten.", name: "Ihr Name", send: "Bestellen", mine: "Bestellt", none: "Noch nichts bestellt.", people: ["Mila", "Jonas"], sum: "Summe", dec: "," },
    proto: { home: "Guten Morgen.", sub: "Was dürfen wir vorbereiten?", order: "Vorbestellen", way: "Weg zum Steg", pick: "Suchen Sie aus", pay: "Für 9:15 Uhr bestellen", done: "Ist unterwegs.", doneSub: "Um 9:15 Uhr rufen wir Ihren Namen.", back: "Zurück zum Anfang", flow: "Vorbestellen" },
  },
};

const run = (name, args) => `await tool(${JSON.stringify(name)}, ${JSON.stringify(args)});`;
const text = (o) => run("add_text", o);
const letters = (words, x, y, size, color, name, align = "center") => run("add_path", { d: outline(words, { x, y, size, align }).d, name, fill: color });
const mark = (size) => markSvg().replace('width="1000" height="1000"', `width="${size}" height="${size}"`);

/** Pixel Studio: the harbor picture with the retouching on layers of its own; the picture below stays as it was. */
export const photoSetup = (jpg) => `
  await dropFile("data:image/jpeg;base64,${jpg}", "harbor.jpg", "image/jpeg");
  await sleep(1500);
  ${run("apply_adjustment", { kind: "adjustment", id: "exposure", params: { exposure: 0.45 } })}
  ${run("apply_adjustment", { kind: "adjustment", id: "curves", params: { master: [[0, 0], [0.25, 0.19], [0.7, 0.78], [1, 1]] } })}
  ${run("apply_adjustment", { kind: "adjustment", id: "vibrance", params: { vibrance: 38 } })}
  ${run("apply_adjustment", { kind: "adjustment", id: "white-balance", params: { temperature: 16 } })}
  ${run("apply_adjustment", { kind: "filter", id: "vignette", params: {} })}
  await sleep(600);`;

/** Layout Studio: the menu card, A5 at 1000 × 1414. */
export const menuSetup = (lang) => {
  const c = COPY[lang];
  const out = [
    run("new_document", { name: `Café Aurora ${c.menu}`, width: 1000, height: 1414, studio: "layout" }),
    run("add_shape", { type: "rect", x: 0, y: 0, w: 1000, h: 1414, radius: 0, name: "Paper", fill: CREAM }),
    run("add_shape", { type: "rect", x: 0, y: 0, w: 1000, h: 330, radius: 0, name: "Night", fill: NIGHT }),
    run("import_svg", { svg: mark(230), x: 235, y: 160, name: "Mark" }),
    letters(c.menu, 400, 205, 128, CREAM, "Title (lettering)", "left"),
  ];
  let y = 430;
  for (const [title, items] of c.groups) {
    out.push(letters(title, 110, y, 50, "#b8432a", `${title} (lettering)`, "left"));
    y += 34;
    for (const [name, price] of items) {
      out.push(text({ text: name, x: 110, y, w: 640, fontFamily: "Inter", fontSize: 29, color: NIGHT, name }), text({ text: `${price} €`, x: 740, y, w: 150, fontFamily: "Inter", fontSize: 29, fontWeight: 600, color: NIGHT, align: "right", name: `${name}: price` }));
      y += 60;
      out.push(run("add_shape", { type: "rect", x: 110, y: y - 10, w: 780, h: 1.5, radius: 0, name: "Rule", fill: "#d9c9b2" }));
      y += 8;
    }
    y += 62;
  }
  out.push(text({ text: c.menuFoot, x: 110, y: 1330, w: 780, fontFamily: "Inter", fontSize: 23, fontWeight: 600, color: NIGHT, align: "left", name: "Footer" }));
  return `${out.join("\n")} await sleep(300); openfini.run("edit.deselect");`;
};

/** Office Studio: the letter to the neighbors. */
export const letterSetup = (lang) => {
  const c = COPY[lang];
  const p = (t) => ({ type: "paragraph", text: t });
  return `
  ${run("office_new_document", { title: `Café Aurora: ${c.letterTitle}`, size: "A4", template: "blank" })}
  await sleep(1200);
  ${run("office_apply_design", { theme: "elegant", styleSet: "airy" })}
  ${run("office_insert_blocks", { position: "start", blocks: [{ type: "title", text: "Café Aurora" }, ...c.letter.map(p), ...c.bullets.map((t) => ({ type: "bullet", text: t })), ...c.end.map(p)] })}
  await sleep(1500);`;
};

/** Office Studio: a price list that calculates, with a chart. */
export const pricesSetup = (lang) => {
  const c = COPY[lang];
  const last = 4 + c.rows.length;
  return `
  ${run("office_new", { kind: "sheet", title: `Café Aurora: ${c.pricesTitle}` })}
  await sleep(1200);
  ${run("sheet_write_range", { start: "A1", values: [[c.title], [c.hint], [], c.head, ...c.rows.map(([n, price, cost, sold], i) => [n, price, cost, `=B${5 + i}-C${5 + i}`, sold, `=D${5 + i}*E${5 + i}`]), [c.total, null, null, null, `=SUM(E5:E${last})`, `=SUM(F5:F${last})`]] })}
  ${run("sheet_format", { range: "A1", bold: true, fontSize: 20, color: NIGHT })}
  ${run("sheet_format", { range: "A4:F4", bold: true, fill: NIGHT, color: CREAM })}
  ${run("sheet_format", { range: `A5:F${last}`, fill: "#fdf6ec" })}
  ${run("sheet_format", { range: `B5:D${last}`, numberFormat: '#,##0.00 "€"' })}
  ${run("sheet_format", { range: `F5:F${last + 1}`, numberFormat: '#,##0.00 "€"' })}
  ${run("sheet_format", { range: `A${last + 1}:F${last + 1}`, bold: true, fill: "#f6d9c4" })}
  ${run("sheet_format", { range: "A4:A9", columnWidth: 150 })}
  ${run("sheet_format", { range: "B4:F4", columnWidth: 118, align: "right" })}
  ${run("sheet_write_range", { start: "H4", values: [[c.head[0], c.chart], ...c.rows.map((r, i) => [`=A${5 + i}`, `=F${5 + i}`])] })}
  ${run("sheet_add_chart", { range: `H4:I${last}`, type: "column", title: c.chart, at: "A12" })}
  await sleep(1500);`;
};

/** Office Studio: four slides for the harbor office. `photo` is the finished picture from Pixel Studio, `tall` a part of it for the first slide. */
export const slidesSetup = (lang, photo, tall) => {
  const c = COPY[lang];
  return `
  ${run("office_new", { kind: "slides", title: `Café Aurora: ${c.slidesTitle}` })}
  await sleep(1200);
  ${run("slides_apply_theme", { theme: "paper", bg: CREAM, text: NIGHT, accent: CORAL, heading: "Inter", body: "Inter" })}
  ${run("slides_set_footer", { text: "Café Aurora", number: true })}
  ${run("slides_edit_layout", { layout: "title", placeholder: "title", x: 520, y: 290, w: 400, h: 64 })}
  ${run("slides_edit_layout", { layout: "title", placeholder: "subtitle", x: 520, y: 356, w: 400, h: 80 })}
  ${run("slides_set_text", { slide: "1", placeholder: "title", text: c.slides[0][0] })}
  ${run("slides_set_text", { slide: "1", placeholder: "subtitle", text: c.slides[0][1] })}
  await tool("slides_add_image", { slide: "1", data_uri: "data:image/jpeg;base64,${tall}", x: 0, y: 0, w: 460, h: 540 });
  await tool("slides_add_image", { slide: "1", data_uri: "data:image/svg+xml;base64,${Buffer.from(markSvg().replaceAll(CREAM, NIGHT)).toString("base64")}", x: 620, y: 80, w: 200, h: 200 });
  ${run("slides_add_slide", { layout: "two-content", title: c.slides[1][0], body: c.slides[1][1] })}
  await tool("slides_add_image", { slide: "2", data_uri: "data:image/jpeg;base64,${photo}", x: 480, y: 150, w: 432, h: 243 });
  ${c.slides.slice(2).map(([title, body]) => run("slides_add_slide", { layout: "title-content", title, body })).join("\n")}
  await sleep(1200);`;
};

/** Vibe: a small app that takes orders and keeps them in its own database. */
export const appFiles = (lang) => {
  const { app: a } = COPY[lang];
  const items = TEXT[lang].items;
  return {
    "index.html": `<!doctype html>
<html lang="${lang}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Café Aurora: ${a.title}</title>
  <link rel="stylesheet" href="style.css">
  <script type="module" src="app.js"></script>
</head>
<body>
  <header>${markSvg().replace('width="1000" height="1000"', 'width="64" height="64" aria-hidden="true"')}<h1>${a.title}</h1><p>${a.lead}</p></header>
  <form id="order">
    <ul id="items"></ul>
    <p class="sum"><span>${a.sum}</span><output id="sum"></output></p>
    <label for="name">${a.name}</label>
    <input id="name" autocomplete="given-name" required>
    <button>${a.send}</button>
  </form>
  <section><h2>${a.mine}</h2><ul id="orders"></ul><p id="none">${a.none}</p></section>
</body>
</html>
`,
    "style.css": `:root { --night: ${NIGHT}; --cream: ${CREAM}; --coral: ${CORAL}; }
* { box-sizing: border-box; }
body { margin: 0; background: var(--cream); color: var(--night); font: 17px/1.5 Inter, system-ui, sans-serif; }
header { padding: 22px 24px 26px; background: var(--night); color: var(--cream); }
header svg { margin-left: -8px; }
h1 { margin: 6px 0 0; font-size: 30px; line-height: 1.15; }
header p { margin: 4px 0 0; }
form, section { padding: 20px 24px 0; }
ul { margin: 0; padding: 0; list-style: none; }
#items li { display: grid; grid-template-columns: 1fr auto; align-items: center; padding: 10px 0; border-bottom: 1px solid #d9c9b2; }
#items b { display: block; font-size: 14px; font-weight: 400; }
.count { display: flex; align-items: center; gap: 12px; }
.count button { width: 36px; height: 36px; border: 1.5px solid var(--night); border-radius: 50%; background: none; color: inherit; font: inherit; }
.count output { min-width: 1ch; text-align: center; font-weight: 650; }
.sum { display: flex; justify-content: space-between; margin: 14px 0; font-weight: 650; }
label { display: block; font-size: 14px; }
input { width: 100%; padding: 11px 13px; border: 1.5px solid var(--night); border-radius: 9px; background: #fff; font: inherit; }
form > button { width: 100%; margin-top: 12px; padding: 13px; border: 0; border-radius: 99px; background: var(--coral); color: var(--night); font: inherit; font-weight: 650; }
h2 { margin: 4px 0 6px; font-size: 18px; }
#orders li { display: flex; justify-content: space-between; gap: 16px; padding: 7px 0; border-top: 1px solid #d9c9b2; }
#orders b { white-space: nowrap; }
`,
    "app.js": `import { db } from "./data.js";

const ITEMS = ${JSON.stringify(items.map(([n, p]) => ({ name: n, price: Number(p.replace(",", ".")) })))};
const count = ITEMS.map(() => 0);
const euro = (n) => n.toFixed(2).replace(".", "${a.dec}") + " €";
const $ = (id) => document.getElementById(id);

await db.run("CREATE TABLE IF NOT EXISTS orders (id INTEGER PRIMARY KEY, name TEXT NOT NULL, what TEXT NOT NULL, total REAL NOT NULL)");

function el(tag, text, props = {}) {
  return Object.assign(document.createElement(tag), { textContent: text }, props);
}

function drawItems() {
  $("items").replaceChildren(...ITEMS.map((item, i) => {
    const li = document.createElement("li");
    const name = el("span", item.name);
    name.append(el("b", euro(item.price)));
    const box = el("div", "", { className: "count" });
    const change = (by) => { count[i] = Math.max(0, count[i] + by); drawItems(); };
    box.append(
      el("button", "−", { type: "button", ariaLabel: item.name + " −1", onclick: () => change(-1) }),
      el("output", String(count[i])),
      el("button", "+", { type: "button", ariaLabel: item.name + " +1", onclick: () => change(1) }),
    );
    li.append(name, box);
    return li;
  }));
  $("sum").textContent = euro(total());
}

const total = () => ITEMS.reduce((sum, item, i) => sum + item.price * count[i], 0);

async function drawOrders() {
  const rows = await db.all("SELECT name, what, total FROM orders ORDER BY id DESC");
  $("orders").replaceChildren(...rows.map((row) => {
    const li = document.createElement("li");
    li.append(el("span", row.name + ": " + row.what), el("b", euro(row.total)));
    return li;
  }));
  $("none").hidden = rows.length > 0;
}

$("order").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!total()) return;
  const what = ITEMS.map((item, i) => count[i] && count[i] + " × " + item.name).filter(Boolean).join(", ");
  await db.run("INSERT INTO orders (name, what, total) VALUES (?, ?, ?)", [$("name").value.trim(), what, total()]);
  count.fill(0);
  $("name").value = "";
  drawItems();
  await drawOrders();
});

drawItems();
await drawOrders();
`,
  };
};
export const appSetup = (lang) => `${run("create_app", { name: `Café Aurora ${COPY[lang].app.title}`, kind: "simple", files: appFiles(lang) })} await sleep(1500); ${run("set_code_layout", { layout: "bottom" })} ${run("set_viewport", { width: 390, height: 844 })} await sleep(3500);`;

/** Proto Studio: three phone screens that can be clicked through. */
export const protoSetup = (lang) => {
  const c = COPY[lang].proto;
  const css = `<style>
    .s { width: 390px; height: 844px; display: flex; flex-direction: column; gap: 16px; padding: 56px 24px 32px; background: ${NIGHT}; color: ${CREAM}; font-family: Inter; font-size: 17px; }
    .l { background: ${CREAM}; color: ${NIGHT}; }
    h1 { margin: 0; font-size: 34px; line-height: 40px; font-weight: 700; }
    p { margin: 0; line-height: 25px; }
    .b { padding: 16px 24px; border-radius: 28px; background: ${CORAL}; color: ${NIGHT}; font-weight: 700; text-align: center; }
    .o { background: transparent; color: ${CREAM}; border: 2px solid ${CREAM}; }
    .g { flex: 1; }
    .r { display: flex; justify-content: space-between; padding: 18px 20px; border-radius: 16px; background: #ffffff; }
    .r b { font-weight: 700; }
  </style>`;
  const scr = [
    ["Home", `<div class="s">${mark(200)}<h1>${c.home}</h1><p>${c.sub}</p><div class="g"></div><div class="b">${c.order}</div><div class="b o">${c.way}</div></div>`],
    ["Order", `<div class="s l"><h1>${c.pick}</h1>${TEXT[lang].items.map(([n, p]) => `<div class="r"><span>${n}</span><b>${p} €</b></div>`).join("")}<div class="g"></div><div class="b">${c.pay}</div></div>`],
    ["Done", `<div class="s">${mark(260)}<h1>${c.done}</h1><p>${c.doneSub}</p><div class="g"></div><div class="b o">${c.back}</div></div>`],
  ];
  return `
  ${run("proto_new", { starter: "blank", title: `Café Aurora ${COPY[lang].app.title}` })}
  await sleep(1500);
  const made = [];
  for (const [name, html, x] of ${JSON.stringify(scr.map(([n, h], i) => [n, css + h, i * 470]))}) {
    const { roots } = await tool("proto_write_html", { html, width: 390, x, y: 0, select: false });
    await tool("proto_update", { updates: [{ id: roots[0], set: { name } }] });
    await tool("proto_rename", { ids: roots });
    await tool("proto_update", { updates: [{ id: roots[0], set: { name } }] });
    made.push(roots[0]);
  }
  // a button is the frame around the text with its label
  const button = (text) => Object.values(openfini.doc.office.model.nodes).find((n) => n.type === "text" && n.text.runs.map((r) => r.t).join("") === text).parent;
  const [home, order, done] = made;
  for (const [text, to, dir] of ${JSON.stringify([[c.order, 1, "left"], [c.pay, 2, "left"], [c.back, 0, "right"]])}) await tool("proto_interaction", { action: "connect", from: button(text), to: [home, order, done][to], transition: { type: "slide", dir, dur: 300, ease: "ease-out" } });
  await tool("proto_interaction", { action: "addFlow", start: home, name: ${JSON.stringify(c.flow)} });
  await tool("proto_update", { updates: ${JSON.stringify([c.order, c.pay, c.back, c.way])}.map((t) => ({ id: button(t), set: { name: t } })) });
  return { made, check: await tool("proto_interaction", { action: "list" }) };`;
};
