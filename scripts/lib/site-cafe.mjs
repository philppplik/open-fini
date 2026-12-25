// The example project of the website's vision page: Café Aurora, a café that does not exist. Every piece is made by the
// real studios from the sources below (scripts/site-stories.mjs): the logo in Vector, the poster in Layout, the 3D scene
// in World (the Aurora Isle template with the poster on a board), the title card in Scene and the page in Code.

import { outline } from "./lettering.mjs";

export const TEXT = {
  en: { sentence: "We are opening a small café by the harbor in May.", kicker: "The harbor has a new light", day: "1 May", open: "Opening day, from 9 am", foot: "Coffee · cinnamon buns · northern lights", film: "Coffee with\nnorthern lights", nav: ["Menu", "Harbor", "Opening day"], lead: "Fresh coffee, warm cinnamon buns and the best seat for the northern lights. Come by on 1 May.", cta: "See the menu", items: [["Filter coffee", "3.20"], ["Cinnamon bun", "2.80"], ["Harbor breakfast", "9.50"]] },
  de: { sentence: "Wir eröffnen im Mai ein kleines Café am Hafen.", kicker: "Der Hafen hat ein neues Licht", day: "1. Mai", open: "Eröffnung ab 9 Uhr", foot: "Kaffee · Zimtschnecken · Nordlicht", film: "Kaffee mit\nNordlicht", nav: ["Karte", "Hafen", "Eröffnung"], lead: "Frischer Kaffee, warme Zimtschnecken und der beste Platz fürs Nordlicht. Kommen Sie am 1. Mai vorbei.", cta: "Zur Karte", items: [["Filterkaffee", "3,20"], ["Zimtschnecke", "2,80"], ["Hafenfrühstück", "9,50"]] },
};

const NIGHT = "#141a3a";
const CREAM = "#f8ecda";

/** The mark: a cup whose steam is an aurora. `draft` is the version before the designer went over it by hand. */
export function markSvg({ draft = false } = {}) {
  const ribbon = draft
    ? ["M392 470 C350 390 440 340 398 250 C376 204 400 160 430 130 C424 180 432 210 450 256 C480 340 400 396 440 470 Z",
       "M500 470 C470 380 540 330 500 220 C486 170 500 110 540 70 C536 130 545 170 560 226 C584 320 520 390 552 470 Z",
       "M620 470 C590 400 650 360 616 280 C600 240 612 200 640 170 C640 210 650 240 664 284 C690 360 630 410 664 470 Z"]
    : ["M386 468 C338 392 424 330 388 236 C372 194 384 150 420 116 C414 158 424 190 440 230 C476 320 398 384 434 468 Z",
       "M476 468 C424 376 520 304 480 190 C462 138 476 84 520 40 C512 94 524 134 542 184 C584 296 490 372 532 468 Z",
       "M574 468 C526 392 612 330 576 236 C560 194 572 150 608 116 C602 158 612 190 628 230 C664 320 586 384 622 468 Z"];
  const handle = draft ? "M716 560 C800 540 830 600 800 650 C776 690 720 700 676 690 L690 650 C720 656 750 650 762 630 C776 604 760 590 712 600 Z"
    : "M716 552 C806 534 846 590 818 650 C794 700 734 716 668 704 L690 662 C730 668 764 658 778 628 C792 598 768 584 708 596 Z";
  const cup = draft ? "M270 520 L734 520 C734 640 676 770 560 770 L444 770 C328 770 270 640 270 520 Z"
    : "M272 516 L728 516 C728 652 664 772 548 772 L452 772 C336 772 272 652 272 516 Z";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="1000" viewBox="0 0 1000 1000">
  <defs><linearGradient id="a" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#ffb27c"/><stop offset=".42" stop-color="#7fe3c8"/><stop offset="1" stop-color="#9d8cf8"/></linearGradient></defs>
  ${ribbon.map((d) => `<path d="${d}" fill="url(#a)"/>`).join("")}
  <path d="${handle}" fill="${CREAM}"/><path d="${cup}" fill="${CREAM}"/>
  <path d="${draft ? "M250 812 L760 812 L740 838 L272 838 Z" : "M232 808 C400 822 600 822 768 808 C748 848 704 858 660 858 L340 858 C296 858 252 848 232 808 Z"}" fill="#f2785c"/>
</svg>`;
}

const add = (svg, x, y, name) => `await tool("import_svg", ${JSON.stringify({ svg, x, y, name })});`;
const text = (o) => `await tool("add_text", ${JSON.stringify(o)});`;
/** Display words are outlines of Domitian (lettering.mjs), so the files look the same on every computer. */
const letters = (words, x, y, size, color, name) => `await tool("add_path", ${JSON.stringify({ d: outline(words, { x, y, size, align: "center" }).d, name, fill: color })});`;

/** Vector Studio: mark and name on a night square, 1000 × 1000. */
export const logoSetup = ({ draft = false } = {}) => `
  await tool("new_document", { name: "Café Aurora logo", width: 1000, height: 1000, studio: "vector" });
  await tool("add_shape", { type: "rect", x: 0, y: 0, w: 1000, h: 1000, radius: 0, name: "Night", fill: "${NIGHT}" });
  ${add(markSvg({ draft }).replace('width="1000" height="1000"', 'width="700" height="700"'), 500, 385, "Mark")}
  ${draft ? text({ text: "Café Aurora", x: 0, y: 768, w: 1000, fontFamily: "Inter", fontSize: 112, fontWeight: 600, color: CREAM, align: "center", name: "Name" }) : letters("Café Aurora", 500, 878, 132, CREAM, "Name (lettering)")}
  await sleep(300); openfini.run("edit.deselect");`;

/** Layout Studio: the opening poster, 1000 × 1414. The logo page lies on it at 94.3 % (x 28.5, y 127). */
export const posterSetup = (lang) => {
  const t = TEXT[lang];
  // curtains of light that fade out before they reach the cup; from the page's top edge, so nothing is cut off
  const curtain = (d, from, to, name) => `await tool("add_path", ${JSON.stringify({ d, name, fill: { type: "linear", angle: 90, stops: [{ offset: 0, color: `${from}00` }, { offset: 0.45, color: `${to}99` }, { offset: 1, color: `${to}00` }] } })});`;
  const aurora = [
    curtain("M0 0 L170 0 C130 200 260 330 190 560 C160 660 80 760 0 780 Z", "#3a3f8f", "#5fd3b8", "Northern lights 1"),
    curtain("M150 0 L330 0 C290 160 370 250 300 420 C260 520 200 600 170 720 C200 420 90 260 150 0 Z", "#2a2f6e", "#8b7cf6", "Northern lights 2"),
    curtain("M1000 0 L800 0 C850 180 720 330 800 540 C840 680 920 760 1000 780 Z", "#3a3f8f", "#5fd3b8", "Northern lights 3"),
    curtain("M830 0 L640 0 C680 150 620 240 690 400 C730 500 790 600 830 720 C800 420 900 250 830 0 Z", "#2a2f6e", "#8b7cf6", "Northern lights 4"),
  ].join("\n  ");
  return `
  await tool("new_document", { name: "Café Aurora poster", width: 1000, height: 1414, studio: "layout" });
  await tool("add_shape", { type: "rect", x: 0, y: 0, w: 1000, h: 1414, radius: 0, name: "Sky", fill: { type: "linear", angle: 90, stops: [{ offset: 0, color: "${NIGHT}" }, { offset: 0.62, color: "#2b2559" }, { offset: 0.86, color: "#b04a63" }, { offset: 1, color: "#f29a5c" }] } });
  ${aurora}
  ${letters(t.kicker, 500, 134, 40, CREAM, "Kicker (lettering)")}
  ${add(markSvg().replace('width="1000" height="1000"', 'width="660" height="660"'), 500, 490, "Mark")}
  ${letters("Café Aurora", 500, 955, 124.5, CREAM, "Name (lettering)")}
  ${letters(t.day, 500, 1158, 150, "#ffffff", "Date (lettering)")}
  ${text({ text: t.open, x: 0, y: 1206, w: 1000, fontFamily: "Inter", fontSize: 34, fontWeight: 600, color: "#ffffff", align: "center", name: "Opening" })}
  ${text({ text: t.foot, x: 0, y: 1318, w: 1000, fontFamily: "Inter", fontSize: 27, fontWeight: 600, color: "${NIGHT}", align: "center", name: "Footer" })}
  await sleep(300); openfini.run("edit.deselect");`;
};

// Where one piece lies inside the next, as fractions [x, y, w, h] of the outer one.
export const LOGO_RECT = [0.0285, 127 / 1414, 0.943, 943 / 1414];

/** The film: six seconds that begin and end at the same place; the still is its middle. */
export const FILM = { seconds: 6, still: 3 };

// The board stands parallel to the picture plane of the Harbor camera, so the poster is an exact rectangle in the shot.
const CAM = { eye: [6.2, 1.25, 8.6], fov: 38, yaw: 37.47, forward: [-0.6084, -0.7936], D: 4.3, right: 0.62, y: 1.06, w: 0.78 };
export const BOARD_RECT = (() => {
  const px = 0.5 / (Math.tan((CAM.fov * Math.PI) / 360) * (CAM.D - 0.002)); // share of the height per meter
  const w = (CAM.w * px * 9) / 16;
  const h = CAM.w * 1.414 * px;
  return [0.5 + (CAM.right * px * 9) / 16 - w / 2, 0.5 - (CAM.y - CAM.eye[1]) * px - h / 2, w, h];
})();

/** World Studio: a wooden board with the poster on the beach of Aurora Isle, seen by the template's Harbor camera. */
export const boardSetup = (posterPng) => `
  const ws = openfini.worldUI, W = ${CAM.w}, H = W * 1.414, y = ${CAM.y};
  const at = (d, r, y) => [${CAM.eye[0]} + ${CAM.forward[0]} * d - ${CAM.forward[1]} * r, y, ${CAM.eye[2]} + ${CAM.forward[1]} * d + ${CAM.forward[0]} * r];
  const rotation = [0, ${CAM.yaw}, 0];
  await tool("world_create", { group: "Poster board", objects: [
    { type: "box", name: "Post left", size: [0.06, 1.9, 0.06], position: at(${CAM.D} + 0.06, ${CAM.right} - W / 2 - 0.07, y - 0.12), rotation, material: "oak" },
    { type: "box", name: "Post right", size: [0.06, 1.9, 0.06], position: at(${CAM.D} + 0.06, ${CAM.right} + W / 2 + 0.07, y - 0.12), rotation, material: "oak" },
    { type: "box", name: "Board", size: [W + 0.08, H + 0.08, 0.04], position: at(${CAM.D} + 0.04, ${CAM.right}, y), rotation, material: "walnut" },
    { type: "box", name: "Poster", size: [W, H, 0.004], position: at(${CAM.D}, ${CAM.right}, y), rotation, material: { color: "#ffffff", roughness: 0.8 } }] });
  // images on basic shapes start with their bottom row in 1.4.0-beta.2, so the picture is turned over first
  const bmp = await createImageBitmap(await (await fetch("data:image/png;base64,${posterPng}")).blob(), { imageOrientation: "flipY" });
  const cv = new OffscreenCanvas(bmp.width, bmp.height); cv.getContext("2d").drawImage(bmp, 0, 0);
  const file = new File([await cv.convertToBlob({ type: "image/png" })], "poster.png", { type: "image/png" });
  const { importImage } = await import("/src/world/material/images.js");
  const E = await import("/src/engine/world/material/edit.js");
  const node = Object.values(ws.model().nodes).find((n) => n.name === "Poster");
  const im = await importImage(ws, file, { srgb: true });
  ws.apply({ op: "batch", ops: [...im.ops, E.linkImage(ws.model().materials[node.mats[0]], "baseColor", im.texture, { alpha: false })] }, "Poster");
  await tool("world_edit", { action: "update", objects: ["Harbor target"], set: { position: at(7, 0, ${CAM.eye[1]}) } });
  // six seconds along the jetty and back: the camera passes its place on the still in the middle of the film
  const keys = [];
  for (let i = 0; i <= 24; i++) { const p = at(0, 0.34 * Math.sin((2 * Math.PI * (i / 4 - ${FILM.still})) / ${FILM.seconds}), ${CAM.eye[1]}); keys.push({ op: "anim.key", id: "nharborcam", t: i / 4, set: { "xf.p.0": p[0], "xf.p.2": p[2] }, ease: "linear" }); }
  const A = await import("/src/engine/world/anim-ops.js");
  ws.apply({ op: "batch", ops: A.applyScript(ws.model(), keys, {}).ops ?? keys }, "Camera along the jetty");
  ws.lookThrough("nharborcam"); ws.animation.seek(${FILM.still});`;

export const FILM_RECT = [70 / 1920, 209 / 1080, 1160 / 1920, 652.5 / 1080];

/** World Studio's own way into Scene Studio: renders the camera move and opens a new scene with the clip. */
export const toSceneSetup = () => `
  const { toScene } = await import("/src/world/to-scene.js");
  await toScene(openfini, openfini.worldUI, { camera: "nharborcam", start: 0, end: ${FILM.seconds}, width: 960, fps: 24 });
  await sleep(1500);`;

/** Scene Studio: the moving harbor with three titles; returns the middle frame as PNG and the film as MP4, both base64. */
export const filmSetup = (lang) => {
  const t = TEXT[lang];
  const svg = (lines, size, color, lead = 1.12) => {
    const w = 640;
    const h = Math.round(size * lead * lines.length + size * 0.3);
    return { w, h, svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><path fill="${color}" d="${lines.map((l, i) => outline(l, { x: w / 2, y: size * (0.95 + i * lead), size, align: "center" }).d).join("")}"/></svg>` };
  };
  const titles = [["name", "Name (lettering)", svg(["Café Aurora"], 84, "#ffb27c"), 322, 0.3], ["line", "Line (lettering)", svg(t.film.split("\n"), 76, CREAM), 508, 0.8], ["date", "Date (lettering)", svg([t.day], 128, "#ffffff"), 724, 1.4]];
  return `
  const S = await import("/src/scene/ai-runtime.js");
  const T = (await import("/src/vibe/tools/index.js")).createOpenFiniTools(openfini, { attachments: () => files.map((file) => ({ name: file.name, type: file.type, file })) });
  const files = ${JSON.stringify(titles.map(([id, , g]) => [id, g.svg]))}.map(([id, s]) => new File([s], id + ".svg", { type: "image/svg+xml" }));
  await tool("scene_set_format", { width: 1920, height: 1080, background: "${NIGHT}", title: "Café Aurora film" });
  const m = () => openfini.doc.office.model;
  const clip = Object.values(m().clips)[0];
  await tool("scene_update_clips", { ids: [clip.id], props: { x: 650, y: 535.25, scale: 1160 / 960 } });
  for (const [id, name, y, at] of ${JSON.stringify(titles.map(([id, name, , y, at]) => [id, name, y, at]))}) {
    const before = new Set(Object.keys(m().media));
    await T.find((x) => x.name === "scene_import_media").run({ attachment: id + ".svg" });
    const media = Object.keys(m().media).find((k) => !before.has(k));
    const had = new Set(Object.keys(m().clips));
    await tool("scene_add_layer", { type: "image", media, start: 0, dur: ${FILM.seconds}, name, x: 1572, y });
    const c = Object.keys(m().clips).find((k) => !had.has(k));
    await tool("scene_keyframes", { id: c, prop: "opacity", keys: [{ t: at, v: 0, easing: "easeOut" }, { t: at + 0.7, v: 1 }, { t: ${FILM.seconds} - 0.6, v: 1, easing: "easeIn" }, { t: ${FILM.seconds} - 0.1, v: 0 }] });
    await tool("scene_keyframes", { id: c, prop: "y", keys: [{ t: at, v: y + 26, easing: "easeOut" }, { t: at + 0.7, v: y }] });
  }
  await tool("scene_add_layer", { type: "shape", shape: { kind: "rect", w: 1920, h: 10, fill: "#f2785c" }, x: 960, y: 1075, start: 0, dur: ${FILM.seconds}, name: "Line below" });
  await sleep(1500);
  const frame = await tool("scene_render_frame", { times: [${FILM.still}], maxSize: 1600 });
  const ctx = await S.sceneTarget(openfini);
  const { exportScene } = await import("/src/scene/export.js");
  const film = await exportScene(ctx.store, ctx.model(), { format: "mp4", scale: 0.5, quality: 0.62, audio: false });
  // a lighter copy for the café's own website file
  const light = await exportScene(ctx.store, ctx.model(), { format: "mp4", scale: 0.5, quality: 0.25, audio: false });
  const b64 = (bytes) => { let b = ""; for (let i = 0; i < bytes.length; i += 32768) b += String.fromCharCode(...bytes.subarray(i, i + 32768)); return btoa(b); };
  return { frame: frame[1].data, film: b64(film.bytes), light: b64(light.bytes), ext: film.ext };`;
};

/** Code Studio: the café's page (text files). The film, its still and the font are added as files of the project. */
export const siteFiles = (lang) => {
  const t = TEXT[lang];
  const name = lang === "de" ? "karte" : "menu";
  return {
    "index.html": `<!doctype html>
<html lang="${lang}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Café Aurora</title>
  <link rel="stylesheet" href="css/style.css">
</head>
<body>
  <header>
    <a class="brand" href="#"><img src="img/mark.svg" alt="">Café Aurora</a>
    <nav>
      ${t.nav.map((n) => `<a href="#">${n}</a>`).join("\n      ")}
    </nav>
  </header>
  <main>
    <video class="film" src="media/film.mp4" poster="media/film.jpg" width="960" height="540" autoplay muted loop playsinline aria-label="${t.film.replaceAll("\n", " ")}"></video>
    <section class="intro">
      <h1>${t.kicker}</h1>
      <p>${t.lead}</p>
      <a class="button" href="#${name}">${t.cta}</a>
    </section>
  </main>
  <ul class="menu" id="${name}">
    ${t.items.map(([a, b]) => `<li><span>${a}</span><b>${b} €</b></li>`).join("\n    ")}
  </ul>
  <script>
    // people who asked for less motion see the still and start the film themselves
    const film = document.querySelector(".film");
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) { film.autoplay = false; film.pause(); film.controls = true; }
  </script>
</body>
</html>
`,
    "css/style.css": `/* Domitian, SIL Open Font License 1.1: see fonts/Domitian-OFL.txt */
@font-face { font-family: Domitian; src: url("../fonts/domitian.woff2") format("woff2"); }
:root {
  --night: ${NIGHT};
  --cream: ${CREAM};
  --coral: #f2785c;
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--cream); color: var(--night); font: 20px/1.5 Inter, system-ui, sans-serif; }
header { display: flex; align-items: center; justify-content: space-between; padding: 18px 60px; background: var(--night); color: var(--cream); }
.brand { display: flex; align-items: center; gap: 12px; color: inherit; font: 34px Domitian, Georgia, serif; text-decoration: none; }
.brand img { width: 52px; }
nav { display: flex; gap: 34px; }
nav a { color: inherit; text-decoration: none; }
main { display: grid; grid-template-columns: 820px 1fr; gap: 56px; align-items: center; padding: 60px; }
.film { display: block; width: 100%; height: auto; border-radius: 14px; }
h1 { margin: 0; font: 400 58px/1.05 Domitian, Georgia, serif; }
.intro p { margin: 22px 0 30px; }
.button { padding: 14px 26px; border-radius: 99px; background: var(--coral); color: var(--night); font-weight: 650; text-decoration: none; display: inline-block; }
.menu { display: grid; grid-template-columns: repeat(3, 1fr); gap: 60px; margin: 10px 0 0; padding: 0 60px; list-style: none; }
.menu li { display: flex; justify-content: space-between; border-top: 2px solid var(--night); padding-top: 14px; font-size: 24px; }
`,
    "img/mark.svg": markSvg(),
  };
};
