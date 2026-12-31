// An illustration for an article or a cover: a house whose roof is an open book, on a winter night. Drawn from flat shapes
// in nine colors; light and dark follow one lamp, the one in the window.
import { kit, line, chance, SERIF, SANS } from "./kit.js";

const C = { night: "#14213d", dusk: "#1f3357", haze: "#2f4a74", pine: "#0f2a33", snow: "#e9edf2", shade: "#a9bbd3", cover: "#c8402f", paper: "#fbf0d9", lamp: "#ffc65c", wood: "#6b2f2a", dark: "#3b1a20" };

/** A fir tree: skirts of branches, one side in the light of the moon. */
function fir(k, parent, x, y, h, dark, light) {
  const g = k.group(parent, "Fir");
  const w = h * 0.36;
  const n = 4;
  let left = `M${x} ${y - h}`;
  let right = "";
  for (let i = 1; i <= n; i++) {
    const yy = y - h + (h * 0.94 * i) / n;
    const ww = (w * i) / n;
    left += `Q${x - ww * 0.35} ${yy - h * 0.09} ${x - ww} ${yy}L${x - (i < n ? ww * 0.45 : 0)} ${yy - (i < n ? h * 0.025 : 0)}`;
    right = `${i < n ? `L${x + ww * 0.45} ${yy - h * 0.025}` : `L${x} ${yy}`}L${x + ww} ${yy}Q${x + ww * 0.35} ${yy - h * 0.09} ${i === 1 ? `${x} ${y - h}` : `${x + ((w * (i - 1)) / n) * 0.45} ${yy - (h * 0.94) / n - h * 0.025}`}${right}`;
  }
  k.path(g, "Trunk", `M${x - h * 0.02} ${y - h * 0.1}H${x + h * 0.02}V${y}H${x - h * 0.02}Z`, C.dark);
  k.path(g, "Dark side", `${left}L${x} ${y - h * 0.06}Z`, dark);
  let r = `M${x} ${y - h}`;
  for (let i = 1; i <= n; i++) {
    const yy = y - h + (h * 0.94 * i) / n;
    const ww = (w * i) / n;
    r += `Q${x + ww * 0.35} ${yy - h * 0.09} ${x + ww} ${yy}L${x + (i < n ? ww * 0.45 : 0)} ${yy - (i < n ? h * 0.025 : 0)}`;
  }
  k.path(g, "Light side", `${r}Z`, light);
  return g;
}

/** A page that flies like a bird. */
const page = (k, parent, i, x, y, s, deg) => {
  const g = k.group(parent, `Flying page ${i}`);
  const a = (deg * Math.PI) / 180;
  const P = (dx, dy) => `${(x + (dx * Math.cos(a) - dy * Math.sin(a)) * s).toFixed(1)} ${(y + (dx * Math.sin(a) + dy * Math.cos(a)) * s).toFixed(1)}`;
  k.path(g, "Left half", `M${P(0, 0)}C${P(-14, -20)} ${P(-34, -22)} ${P(-50, -10)}L${P(-46, 12)}C${P(-32, 2)} ${P(-14, 4)} ${P(0, 20)}Z`, C.shade);
  k.path(g, "Right half", `M${P(0, 0)}C${P(14, -20)} ${P(34, -22)} ${P(50, -10)}L${P(46, 12)}C${P(32, 2)} ${P(14, 4)} ${P(0, 20)}Z`, C.paper);
};

export function build({ lang }) {
  const L = (en, de) => (lang === "de" ? de : en);
  const [W, H] = [1600, 2000];
  const k = kit({ name: L("The reading house", "Das Lesehaus"), studio: "vector", width: W, height: H, dpi: 96, unit: "px", bg: C.night }, {
    swatches: [["Night", C.night], ["Dusk", C.dusk], ["Haze", C.haze], ["Fir", C.pine], ["Snow", C.snow], ["Shade", C.shade], ["Cover", C.cover], ["Paper", C.paper], ["Lamp", C.lamp], ["Wood", C.wood]],
  });
  const p = k.doc.pages[0];
  p.name = L("Illustration", "Illustration");
  const rand = chance(12);

  // sky: rings of light around the moon, made with one stepped gradient
  const sky = k.group(p, "Sky");
  k.rect(sky, "Night sky with rings", 0, 0, W, H, {
    type: "radial", cx: 0.76, cy: 0.2, r: 0.78, fx: 0.76, fy: 0.2, steps: 8,
    stops: [{ o: 0, color: "#46669a", alpha: 1 }, { o: 0.45, color: C.dusk, alpha: 1 }, { o: 1, color: C.night, alpha: 1 }],
  });
  const stars = k.group(sky, "Stars");
  for (let i = 0; i < 46; i++) {
    const [x, y] = [40 + rand() * (W - 80), 40 + rand() * 1080];
    if (Math.hypot(x - 1216, y - 400) < 260 || (x < 850 && y < 640)) continue;
    k.circle(stars, `Star ${i + 1}`, x, y, 1.6 + rand() * 2.8, C.paper, { opacity: 0.45 + rand() * 0.5 });
  }
  const moon = k.group(sky, "Moon");
  k.circle(moon, "Moon", 1216, 400, 128, C.paper);
  for (const [x, y, r] of [[1172, 362, 24], [1254, 432, 34], [1226, 332, 13], [1160, 446, 12]]) k.circle(moon, "Crater", x, y, r, "#eadfc4");

  // hills and firs
  const back = k.group(p, "Hills behind");
  k.path(back, "Far hill", "M0 1190C240 1050 420 1080 640 1170C880 1040 1180 1010 1600 1180V2000H0Z", C.haze);
  k.path(back, "Snow on the far hill", "M0 1240C260 1120 460 1150 660 1230C900 1120 1200 1080 1600 1240V2000H0Z", "#54729d");
  for (const [x, y, h] of [[70, 1370, 300], [190, 1340, 380], [318, 1370, 270], [1360, 1350, 330], [1480, 1340, 430], [1580, 1380, 300]]) fir(k, back, x, y, h, C.pine, "#1d4650");

  // ground
  const ground = k.group(p, "Snow");
  k.path(ground, "Snow field", "M0 1400C300 1310 560 1372 820 1366C1110 1360 1320 1300 1600 1372V2000H0Z", C.shade);
  k.path(ground, "Lit snow", "M0 1470C340 1390 600 1432 860 1430C1140 1428 1340 1380 1600 1440V2000H0Z", C.snow);

  // smoke that turns into pages
  const smoke = k.group(p, "Smoke and pages");
  k.path(smoke, "Smoke", "M1008 700C1002 640 1066 616 1050 556C1034 500 960 500 962 440C964 386 1016 372 1008 326C1036 380 1000 410 1000 446C1002 494 1092 500 1094 566C1096 626 1040 648 1044 700Z", C.snow, { opacity: 0.9 });
  [[940, 300, 0.8, -14], [1046, 236, 1, 12], [900, 196, 1.15, 8], [1010, 118, 1.3, -18], [842, 92, 1, 20]].forEach(([x, y, s, d], i) => page(k, smoke, i + 1, x, y, s, d));

  // the house
  const house = k.group(p, "House");
  const chimney = k.group(house, "Chimney");
  k.path(chimney, "Chimney", "M986 706H1066V980H986Z", C.wood);
  k.path(chimney, "Chimney in shade", "M1040 706H1066V980H1040Z", C.dark);
  k.path(chimney, "Snow cap", "M974 712C974 690 990 688 1000 690C1012 676 1036 680 1044 690C1066 684 1078 696 1078 712Z", C.snow);
  const wall = k.group(house, "Walls");
  k.path(wall, "Front wall", "M470 1000L800 700L1130 1000V1440H470Z", C.wood);
  for (let i = 0; i < 8; i++) k.path(wall, `Board ${i + 1}`, `M470 ${1096 + i * 44}H1130`, null, { stroke: line(C.dark, 4, { cap: "butt" }) });
  // the book: cover, pages, cover; the spine is the ridge
  const book = k.group(house, "Roof: an open book");
  const side = (m, name, cover, sheets) => {
    const X = (v) => 800 + m * v;
    const g = k.group(book, name);
    k.path(g, "Pages", `M${X(0)} 668C${X(30)} 640 ${X(66)} 662 ${X(96)} 690L${X(446)} 1040C${X(462)} 1058 ${X(452)} 1084 ${X(436)} 1100L${X(414)} 1122L${X(0)} 748Z`, C.paper);
    for (let i = 0; i < sheets; i++) k.path(g, `Page edge ${i + 1}`, `M${X(0)} ${692 + i * 11}L${X(438 - i * 4)} ${1078 + i * 8}`, null, { stroke: line("#d9b98c", 2.5) });
    k.path(g, "Cover", `M${X(0)} 612C${X(26)} 604 ${X(48)} 620 ${X(70)} 640L${X(500)} 1052C${X(512)} 1064 ${X(512)} 1076 ${X(502)} 1086L${X(484)} 1104L${X(44)} 684C${X(30)} 670 ${X(14)} 664 ${X(0)} 668Z`, cover);
  };
  side(-1, "Left half", C.cover, 5);
  side(1, "Right half", "#a32f27", 5);
  k.path(book, "Snow on the left cover", "M786 610C772 606 752 622 734 638L330 1024C316 1040 330 1052 346 1040C372 1016 396 1012 420 984C450 962 470 934 506 906C540 872 566 860 596 826C640 790 668 764 700 728C730 700 748 672 786 640Z", C.snow);
  k.path(book, "Bookmark", "M786 640H814V806L800 790L786 806Z", C.lamp);

  // window with somebody who has time
  const win = k.group(house, "Window");
  k.path(win, "Glow", "M640 1296V1080A160 160 0 0 1 960 1080V1296Z", C.lamp);
  const room = k.group(win, "Reader");
  k.path(room, "Shelf", "M664 1040H748V1052H664Z", C.wood);
  [[668, 38, C.cover], [680, 46, C.dusk], [692, 34, C.wood], [704, 44, "#a32f27"], [718, 40, C.haze]].forEach(([x, h, c], i) => k.path(room, `Book ${i + 1}`, `M${x} ${1040 - h}H${x + 10}V1040H${x}Z`, c));
  k.path(room, "Lamp", "M836 1016L864 958H890L918 1016Z", C.cover);
  k.path(room, "Lamp stand", "M877 1016V1290", null, { stroke: line(C.dark, 6) });
  k.path(room, "Armchair", "M700 1296V1172C700 1118 734 1096 768 1100C800 1104 814 1130 814 1164V1208H882C906 1208 912 1226 912 1244V1296Z", C.haze);
  k.path(room, "Body", "M744 1290C738 1220 748 1168 786 1156C826 1150 840 1180 842 1216L890 1226C908 1230 910 1252 890 1254L846 1256V1290Z", C.dark);
  k.circle(room, "Head", 800, 1118, 32, "#e7a27a");
  k.path(room, "Hair", "M766 1122C758 1078 798 1066 820 1080C842 1086 838 1106 822 1104C806 1102 796 1106 792 1124C790 1142 772 1144 766 1122Z", C.dark);
  k.path(room, "Book in the hands", "M846 1176L884 1148L892 1200L854 1224Z", C.paper);
  k.path(room, "Cover of the book", "M884 1148L896 1152L904 1206L892 1200Z", C.cover);
  k.path(win, "Frame", "M640 1296V1080A160 160 0 0 1 960 1080V1296Z", null, { stroke: line(C.paper, 14, { join: "miter" }) });
  k.path(win, "Bars", "M800 920V1040M640 1080H664", null, { stroke: line(C.paper, 8, { cap: "butt" }), visible: false });
  k.path(win, "Sill", "M612 1292H988V1322H612Z", C.paper);
  k.path(win, "Snow on the sill", "M606 1294C616 1274 650 1280 680 1276C730 1270 770 1284 820 1276C880 1270 930 1276 994 1294Z", C.snow);

  // light on the snow, footprints, foreground
  const front = k.group(p, "In front");
  k.path(front, "Snow at the wall", "M396 1452C440 1408 520 1420 600 1412C720 1400 860 1420 980 1410C1080 1402 1160 1416 1204 1452C1100 1470 520 1476 396 1452Z", C.snow);
  k.path(front, "Light of the window", "M640 1440H960L1150 1770C1000 1812 610 1812 450 1770Z", { type: "linear", x0: 0.5, y0: 0, x1: 0.5, y1: 1, stops: [{ o: 0, color: C.lamp, alpha: 0.85 }, { o: 1, color: C.lamp, alpha: 0 }] });
  const steps = k.group(front, "Footprints");
  for (let i = 0; i < 9; i++) {
    const t = i / 8;
    const x = 1120 - 20 * t + Math.sin(t * 2.6) * 190 + (i % 2 ? 24 : -24) * (0.6 + t);
    const y = 1476 + t * t * 330 + t * 60;
    k.circle(steps, `Step ${i + 1}`, x, y, 9 + t * 15, C.shade, { ry: 5 + t * 8 });
  }
  k.path(front, "Bank of snow", "M0 1800C220 1716 420 1770 620 1838C900 1920 1240 1860 1600 1780V2000H0Z", "#c9d5e4");
  fir(k, front, 170, 1850, 560, "#0b1f28", "#17404a");
  fir(k, front, 1470, 1880, 470, "#0b1f28", "#17404a");
  k.path(front, "Snow in front", "M0 1866C260 1812 460 1850 700 1900C1000 1960 1290 1916 1600 1850V2000H0Z", C.snow);
  const flakes = k.group(front, "Falling snow");
  for (let i = 0; i < 90; i++) {
    const [x, y, r, o] = [rand() * W, rand() * 1900, 2.5 + rand() ** 3 * 9, 0.55 + rand() * 0.4];
    if ((x < 850 && y < 640) || Math.hypot(x - 1216, y - 400) < 150) continue; // not on the words, not on the moon
    k.circle(flakes, `Flake ${i + 1}`, x, y, r, "#ffffff", { opacity: o });
  }

  // the words
  const words = k.group(p, "Words (hide for the picture alone)");
  k.text(words, "Title", 110, 236, 760, null, L("The House\nThat Reading\nBuilt", "Das Haus,\ndas Lesen\nbaut"), { font: SERIF, size: 122, lh: 0.98, track: -18, color: C.paper, base: true });
  k.text(words, "Line above", 116, 120, 640, null, L("WINTER STORIES", "WINTERGESCHICHTEN"), { font: SANS, size: 24, weight: 600, track: 160, color: C.lamp, base: true });
  k.text(words, "Line below", 114, 556, 420, null, L("Nine short stories for the long evenings", "Neun kurze Geschichten für die langen Abende"), { font: SERIF, italic: true, size: 38, lh: 1.25, color: C.shade, base: true });
  return k.done();
}
