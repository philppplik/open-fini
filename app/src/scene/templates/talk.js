// Scene Studio templates: people and words that talk (see kit.js for the words used here).
import { k, E } from "./kit.js";
import { person, swing } from "./figures.js";

/** Two people and a knot of thoughts: one has it, one asks, the thread becomes three steps. */
function explain(S) {
  const { W, H, cx, u, L, dur } = S;
  const back = S.color("back", L("Background", "Hintergrund"), "#FFF3E4");
  const ink = S.color("ink", L("Text", "Schrift"), "#22252E");
  const hot = S.color("accent", L("Thread", "Faden"), "#F0523D");
  const c1 = S.color("c1", L("Shirt left", "Oberteil links"), "#3F6BE0");
  const c2 = S.color("c2", L("Shirt right", "Oberteil rechts"), "#F2A93B");
  const lines = S.words("lines", L("Sentences (one per line)", "Sätze (eine Zeile je Satz)"), L("A head full of ideas.\nOne good question.\nAnd a plan in three steps.", "Ein Kopf voller Ideen.\nEine gute Frage.\nUnd ein Plan in drei Schritten."), { lines: true });
  const steps = S.words("steps", L("Steps (one per line)", "Schritte (eine Zeile je Schritt)"), L("Sort\nTry\nShare", "Ordnen\nTesten\nTeilen"), { lines: true });
  const q = S.words("q", L("Speech bubble", "Sprechblase"), L("What comes first?", "Was kommt zuerst?"));
  const skin1 = S.color("skin1", L("Skin left", "Haut links"), "#8A5238");
  const skin2 = S.color("skin2", L("Skin right", "Haut rechts"), "#F0B892");
  const T = [0.5, 4, 7.4]; // the three sentences

  S.solid(back);
  const floor = H * (S.wide ? 0.845 : S.tall ? 0.72 : 0.79);
  S.circle(Math.min(W * 0.92, 1500 * u), { x: cx, y: floor - 260 * u, sy: 0.72, fill: back.mix("#ffffff", 0.6), s: k([0, 0.6, E.out], [1.2, 1]) });
  S.rect({ x: cx, y: floor, w: W * 0.9, h: 5 * u, radius: 3 * u, fill: ink, sx: k([0.1, 0, E.inOut], [1, 1]) });

  const z = (S.wide ? 1.14 : S.tall ? 1 : 0.86) * u;
  const ax = S.wide ? W * 0.27 : W * 0.22;
  const bx = S.wide ? W * 0.75 : W * 0.8;
  const A = S.group({ x: k([0.2, -200 * u, E.out], [1.1, ax]), y: swing(dur, floor, floor - 3 * u, 1.9), s: z });
  person(S, { parent: A }, { skin: skin1, hair: "#1F1A24", shirt: c1, pants: "#2B2F45", style: "bun", look: 1, dur, arms: [
    { d: "M96 192C60 230 60 270 92 296", hand: [92, 298] },
    // the hand goes from the chin to an open gesture
    { d: "M204 192C250 250 240 262 190 150", d2: "M204 192C236 250 262 254 296 214", morph: k([7.3, 0, E.inOut], [8, 1]), hx: k([7.3, 40, E.inOut], [8, 148]), hy: k([7.3, -416, E.inOut], [8, -350]) },
  ] });
  const B = S.group({ at: 3.3, x: k([0, W + 260 * u, E.out], [1, bx]), y: swing(dur, floor, floor - 3 * u, 2.2, 0.7), s: z });
  person(S, { parent: B, at: 3.3 }, { skin: skin2, hair: "#7A3B1E", shirt: c2, pants: "#3A5A54", style: "short", look: -1, blink: 1.4, dur, arms: [
    { d: "M204 192C238 230 240 270 208 296", hand: [208, 298] },
    { d: "M96 192C60 250 34 246 8 206", d2: "M96 192C54 216 30 190 6 128", morph: k([3.5, 0, E.inOut], [4.2, 1]), hx: k([3.5, -146, E.inOut], [4.2, -148]), hy: k([3.5, -358, E.inOut], [4.2, -436]) },
  ] });

  // the knot above the head: it draws itself, trembles, and is pulled out into a thread
  const ky = floor - 690 * z;
  const KNOT = "M20 150C60 40 180 20 220 90S120 210 70 140S150 -10 230 50S250 200 140 190S-10 110 60 50S260 30 250 130S90 230 40 170S110 60 180 100S200 210 110 170S60 90 130 60S290 90 270 160";
  S.path(KNOT, { at: 0.9, until: 8, x: ax + 20 * z, y: ky, vw: 290, vh: 215, w: 300 * z, stroke: hot, strokeW: 11 * z, trimE: k([0, 0, E.inOut], [2, 1]), trimS: k([6, 0, E.inOut], [7, 1]), rot: swing(8, -4, 5, 0.9) });
  // the thread runs over to the other side and turns into the three steps
  const x1 = ax + 160 * z;
  const x2 = S.wide ? bx - 200 * z : bx - 60 * z;
  const cardsY = S.wide ? floor - 250 * u : S.tall ? H * 0.235 : H * 0.115;
  const gapX = S.wide ? (x2 - x1 - 20 * u) / 3 : W * 0.29;
  const cards = [0, 1, 2].map((i) => (S.wide ? x1 + 24 * u + gapX * (i + 0.5) : cx + (i - 1) * gapX));
  const first = cards[0];
  const last = cards[2];
  const thread = { at: 6.6, stroke: hot, strokeW: 9 * u, trimE: k([0, 0, E.inOut], [1.4, 1]) };
  if (S.wide) S.path("M0 0C60 -60 120 160 200 100H1000", { ...thread, x: (ax + 120 * z + last) / 2, y: cardsY, vw: 1000, vh: 200, w: last - ax - 120 * z, h: 200 * u });
  else S.path("M0 0H1000", { ...thread, x: (first + last) / 2, y: cardsY, vw: 1000, vh: 10, w: last - first });
  cards.forEach((x, i) => {
    const t0 = 7.3 + i * 0.4;
    const r = (S.wide ? 118 : 120) * u;
    const pop = k([t0, 0, E.back], [t0 + 0.55, 1]);
    S.circle(r, { x, y: cardsY, fill: [hot, c1, c2][i], s: pop });
    S.text(String(i + 1), { x, y: cardsY, size: 66 * u, weight: 800, color: "#ffffff", s: pop });
    S.text(steps.line(i), { at: t0 + 0.1, x, y: cardsY + r * 0.5 + 44 * u, size: 46 * u, weight: 700, track: -0.02, color: ink, fitW: gapX * 0.92, ani: [{ by: "char", y: 1.25, clip: true, dur: 0.6, step: 0.03 }] });
  });

  // the question
  const by = floor - (S.wide ? 640 : 680) * z;
  const bub = { at: T[1] + 0.35, until: 7, s: k([0, 0, E.back], [0.45, 1], [2.05, 1, E.in], [2.3, 0]) };
  const bubX = S.wide ? bx - 210 * z : W * 0.63;
  S.path("M0 0H60C54 30 60 46 84 60C40 58 12 40 0 0Z", { ...bub, x: bubX + 100 * z, y: by + 74 * u, vw: 84, vh: 60, w: 74 * u, fill: ink });
  S.rect({ ...bub, x: bubX, y: by, hug: { to: ["bubT"], w: 90 * u, h: 62 * u }, w: 10, h: 10, radius: 60 * u, fill: ink });
  S.text(q, { ...bub, id: "bubT", x: bubX, y: by, size: 48 * u, weight: 700, track: -0.02, color: ink.on(), fitW: (S.wide ? 520 : 560) * u });

  const ty = S.wide ? H * 0.93 : S.tall ? H * 0.8 : H * 0.89;
  T.forEach((t0, i) => {
    const until = i < 2 ? T[i + 1] - 0.15 : dur;
    S.text(lines.line(i), { at: t0, until, x: cx, y: ty, size: (S.wide ? 66 : 68) * u, weight: 700, track: -0.035, color: ink, boxW: S.wide ? undefined : W * 0.86, fitW: S.wide ? W * 0.9 : 0, fitH: S.wide ? 0 : 160 * u, ani: [{ by: "word", y: 1.25, clip: true, dur: 0.7, step: 0.07 }, ...(i < 2 ? [{ by: "word", edge: "out", y: -1.25, clip: true, dur: 0.35, step: 0.02 }] : [])] });
  });
}

/** A chat runs through the picture: typing dots, bubbles, and the last word big. */
function chat(S) {
  const { W, H, cx, u, L } = S;
  const back = S.color("back", L("Background", "Hintergrund"), "#6C4DF6");
  const mine = S.color("mine", L("Right bubbles", "Blasen rechts"), "#D9FF5B");
  const yours = S.color("yours", L("Left bubbles", "Blasen links"), "#FFFFFF");
  const lines = S.words("lines", L("Messages (one per line, left and right in turn)", "Nachrichten (eine pro Zeile, links und rechts im Wechsel)"), L("Are you awake?\nNow I am.\nLook out of the window!\nWhy?\nSnow. ❄\nOn my way!", "Bist du wach?\nJetzt schon.\nSchau aus dem Fenster!\nWarum?\nSchnee. ❄\nBin unterwegs!"), { lines: true });
  const n = 6;
  const first = 0.3;
  const gap = 1.15;
  S.solid(back, { fill2: back.mix("#000000", 0.28), ang: 90 });
  // large quiet circles breathe behind the talk
  for (const [x, y, d, p] of [[0.12, 0.2, 760, 5], [0.9, 0.85, 980, 6.5]]) S.circle(d * u, { x: W * x, y: H * y, fill: "#ffffff", opacity: 0.06, s: swing(S.dur, 0.92, 1.08, p) });
  const size = (S.wide ? 74 : 72) * u;
  const rowH = size * 2.35;
  const colW = S.wide ? Math.min(W * 0.62, 1240 * u) : W - 110 * u;
  const left = cx - colW / 2;
  const right = cx + colW / 2;
  const bottom = H - (S.tall ? H * 0.2 : S.wide ? 150 * u : 170 * u);
  // every new message pushes the talk up by one row
  const list = [];
  for (let i = 1; i < n; i++) {
    const t0 = first + i * gap;
    list.push([t0 - 0.1, -(i - 1) * rowH, E.out], [t0 + 0.45, -i * rowH]);
  }
  const roll = S.group({ x: 0, y: k(...list) });
  for (let i = 0; i < n; i++) {
    const t0 = first + i * gap;
    const me = i % 2 === 1;
    const x = me ? right : left;
    const y = bottom + i * rowH;
    const c = me ? mine : yours;
    const pin = { x: me ? 1 : 0, y: 0.5 };
    const fresh = { parent: roll, at: t0, opacity: 1 };
    // three dots while the other one types
    if (i) {
      const dx = me ? x - 100 * u : x + 100 * u;
      for (let j = 0; j < 3; j++) S.circle(22 * u, { parent: roll, at: t0 - 0.62, dur: 0.58, x: dx + (j - 1) * 36 * u, y: k([0, y - rowH, E.sway], [0.1 + j * 0.09, y - rowH, E.sway], [0.24 + j * 0.09, y - rowH - 16 * u, E.sway], [0.38 + j * 0.09, y - rowH]), fill: "#ffffff", opacity: 0.75, s: k([0, 0, E.back], [0.2, 1]) });
    }
    const pop = k([0, 0.4, E.back], [0.4, 1]);
    S.rect({ ...fresh, x, y, pin, hug: { to: [`m${i}`], w: 92 * u, h: 66 * u }, w: 10, h: 10, radius: size * 0.86, fill: c, s: pop });
    // the corner towards the speaker is nearly square
    S.rect({ ...fresh, x, y: y + (size * 1.05 + 66 * u) / 2, pin: { x: me ? 1 : 0, y: 1 }, w: size * 0.8, h: size * 0.8, radius: 14 * u, fill: c, s: pop });
    S.text(lines.line(i), { ...fresh, id: `m${i}`, x: x + (me ? -46 : 46) * u, y, pin, align: "left", size, weight: 600, track: -0.025, color: c.on(), fitW: colW * (S.wide ? 0.8 : 0.82), opacity: k([0, 0], [0.14, 1]) });
  }
}

/** A terminal window types its commands and answers. */
function terminal(S) {
  const { W, H, cx, cy, u, L, dur } = S;
  const back = S.color("back", L("Background", "Hintergrund"), "#FF7A59");
  const second = S.color("second", L("Second color", "Zweite Farbe"), "#7B5CFF");
  const win = S.color("window", L("Window", "Fenster"), "#15131F");
  const hot = S.color("accent", L("Highlight", "Hervorhebung"), "#5CF2B8");
  const bar = S.words("bar", L("Window title", "Fenstertitel"), "ofini");
  const cmd = S.words("cmd", L("Commands (one per line)", "Befehle (einer pro Zeile)"), "ofini new poster\nofini export --all", { lines: true });
  const res = S.words("out", L("Answers (three per command)", "Antworten (drei pro Befehl)"), L("Page 1 ready\nColors loaded\nFonts loaded\nposter.pdf\nposter.png\nposter.svg", "Seite 1 bereit\nFarben geladen\nSchriften geladen\nposter.pdf\nposter.png\nposter.svg"), { lines: true });
  const last = S.words("last", L("Last line", "Letzte Zeile"), L("Done in 0.8 s", "Fertig in 0,8 s"));
  S.solid(back, { fill2: second, ang: k([0, 30, E.sway], [dur, 70]) });
  const R = Math.max(W, H);
  S.circle(R * 0.8, { x: k([0, W * 0.9, E.sway], [dur, W * 0.7]), y: H * 0.1, fill: "#FFD37A", fill2: "#FFD37A00", grad: "radial", opacity: 0.7 });
  const ww = S.wide ? 1360 * u : W - 90 * u;
  const wh = S.wide ? 800 * u : S.tall ? 1180 * u : 900 * u;
  const g = S.group({ x: cx, y: k([0, H * 1.5, E.out], [1, cy]), rot: k([0, 9, E.out], [1.1, 0]), s: k([1, 1, E.sway], [dur, 1.03]) });
  const P = { parent: g };
  S.rect({ ...P, x: 0, y: 0, w: ww, h: wh, radius: 34 * u, fill: win, effects: [{ type: "shadow", p: { x: 0, y: 40 * u, blur: 90 * u, color: "#1A0B2E", opacity: 0.5 } }] });
  S.rect({ ...P, x: 0, y: -wh / 2 + 88 * u, w: ww, h: 2 * u, fill: "#ffffff", opacity: 0.1 });
  ["#FF6058", "#FFBE2E", "#2ACA44"].forEach((c, i) => S.circle(24 * u, { ...P, x: -ww / 2 + (52 + i * 42) * u, y: -wh / 2 + 45 * u, fill: c }));
  S.text(bar, { ...P, x: 0, y: -wh / 2 + 45 * u, size: 30 * u, weight: 600, color: "#ffffff", opacity: 0.55, fitW: ww * 0.5 });
  const size = (S.wide ? 46 : 48) * u;
  const x0 = -ww / 2 + 62 * u;
  const lh = (S.wide ? 67 : S.tall ? 112 : 77) * u;
  let y = -wh / 2 + 88 * u + lh * 0.85;
  const pin = { x: 0, y: 0.5 };
  const row = (str, at, o = {}) => S.text(str, { ...P, at, x: x0, y, pin, align: "left", size, weight: 500, color: "#ffffff", fitW: ww - 170 * u, ...o });
  const starts = [1.1, 4];
  starts.forEach((t0, c) => {
    S.path("M0 0L50 50L0 100", { ...P, at: t0 - 0.1, x: x0 + 10 * u, y, vw: 50, vh: 100, w: 17 * u, stroke: hot, strokeW: 7 * u });
    row(cmd.line(c), t0, { x: x0 + 52 * u, weight: 600, ani: [{ by: "char", o: 0, dur: 0.02, step: 0.055, e: "hold" }] });
    y += lh;
    for (let i = 0; i < 3; i++) {
      const t1 = t0 + 1.35 + i * 0.32;
      S.circle(size * 0.62, { ...P, at: t1, x: x0 + 14 * u, y, fill: hot.a("30"), s: k([0, 0, E.back], [0.35, 1]) });
      S.path("M0 22L18 40L52 0", { ...P, at: t1 + 0.1, x: x0 + 14 * u, y, vw: 52, vh: 40, w: 17 * u, stroke: hot, strokeW: 5 * u, trimE: k([0, 0, E.out], [0.3, 1]) });
      row(res.line(c * 3 + i), t1, { x: x0 + 52 * u, opacity: 0.72, ani: [{ by: "all", x: -0.4, o: 0, dur: 0.4 }] });
      y += lh * 0.92;
    }
    y += lh * 0.12;
  });
  // the result, with a line that fills
  const t2 = 6.7;
  row(last, t2, { id: "last", color: hot, weight: 700, ani: [{ by: "char", o: 0, dur: 0.02, step: 0.04, e: "hold" }] });
  S.rect({ ...P, at: 5, x: x0, y: wh / 2 - 46 * u, pin, h: 8 * u, radius: 4 * u, w: ww - 124 * u, sx: k([0, 0, E.inOut], [1.6, 1]), fill: hot });
  // the block cursor waits behind the last line
  S.rect({ ...P, at: t2 + 0.9, stick: { to: "last", x: 1, y: 0.5 }, x: x0 + 16 * u, y, pin, w: size * 0.5, h: size * 1.05, fill: "#ffffff", opacity: k(...Array.from({ length: 8 }, (_, i) => [i * 0.42, i % 2 ? 0 : 0.9, E.hold])) });
}

/** Calm: a quotation is read word by word. */
function quote(S) {
  const { W, H, cx, u, L, dur } = S;
  const paper = S.color("paper", L("Background", "Hintergrund"), "#ECE7DD");
  const ink = S.color("ink", L("Text", "Schrift"), "#26231E");
  const hot = S.color("accent", L("Quotation mark", "Anführungszeichen"), "#B4532A");
  const text = S.words("text", L("Quotation", "Zitat"), L("Simple is not where you start. It is where you arrive when you stay with it.", "Einfach ist nicht der Anfang. Einfach ist, wo man ankommt, wenn man dranbleibt."), { lines: true });
  const who = S.words("who", L("Name", "Name"), "Ada Winter");
  const role = S.words("role", L("What the person does", "Was die Person macht"), L("Furniture maker", "Möbelbauerin"));
  const pic = S.media("pic", L("Portrait (picture)", "Porträt (Bild)"));
  const m = (S.wide ? 180 : 100) * u;
  const read = dur - 3; // reading time
  S.solid(paper);
  // light from a window wanders over the wall
  const win = S.group({ x: k([0, W * 0.62, E.lin], [dur, W * 0.74]), y: H * 0.5, rot: 14 });
  for (const [x, y] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) S.rect({ parent: win, x: x * 210 * u, y: y * 330 * u, w: 390 * u, h: 630 * u, fill: "#ffffff", opacity: k([0, 0, E.soft], [2, 0.42]), effects: [{ type: "blur", p: { radius: 26 * u } }] });
  const MARK = "M0 100V58C0 24 18 4 44 0V20C30 24 24 34 24 50H44V100ZM56 100V58C56 24 74 4 100 0V20C86 24 80 34 80 50H100V100Z";
  const top = S.wide ? H * 0.17 : S.tall ? H * 0.2 : H * 0.13;
  S.path(MARK, { x: m, y: top, pin: { x: 0, y: 0 }, w: 120 * u, fill: hot, s: k([0.2, 0, E.out], [1.1, 1]), rot: k([0.2, -20, E.out], [1.1, 0]) });
  const words = 15;
  S.text(text, { x: m, y: top + 180 * u, pin: { x: 0, y: 0 }, align: "left", size: (S.wide ? 96 : S.tall ? 98 : 78) * u, weight: 500, track: -0.035, lineHeight: 1.14, color: ink, boxW: W - m * 2, fitH: H * (S.wide ? 0.4 : S.tall ? 0.42 : 0.44), ani: [{ by: "word", o: 0.14, dur: 0.5, step: read / words / 1.25, at: 0.9, e: [0.33, 1, 0.68, 1] }, { by: "all", edge: "out", o: 0, dur: 0.5 }] });
  const by = H - (S.tall ? H * 0.17 : 150 * u);
  const t1 = Math.min(read, 3.4);
  const d = 120 * u;
  S.circle(d, { at: t1, x: m + d / 2, y: by, fill: hot, s: k([0, 0, E.out], [0.8, 1]) });
  S.circle(d * 0.34, { at: t1, x: m + d / 2, y: by - d * 0.13, fill: paper, s: k([0.2, 0, E.out], [0.9, 1]) });
  S.path("M0 50C0 18 20 0 50 0S100 18 100 50Z", { at: t1, x: m + d / 2, y: by + d * 0.25, vw: 100, vh: 50, w: d * 0.6, fill: paper, s: k([0.2, 0, E.out], [0.9, 1]) });
  S.circle(d, { at: t1, x: m + d / 2, y: by, fill: null, pic, s: k([0, 0, E.out], [0.8, 1]) });
  const tx = m + d + 34 * u;
  const pin = { x: 0, y: 0.5 };
  S.text(who, { at: t1 + 0.2, x: tx, y: by - 24 * u, pin, align: "left", size: 42 * u, weight: 700, track: -0.02, color: ink, fitW: W - tx - m, ani: [{ by: "all", x: -0.4, o: 0, dur: 0.8 }] });
  S.text(role, { at: t1 + 0.35, x: tx, y: by + 28 * u, pin, align: "left", size: 36 * u, weight: 400, color: ink.mix("#ECE7DD", 0.35), fitW: W - tx - m, ani: [{ by: "all", x: -0.4, o: 0, dur: 0.8 }] });
  S.adjustment({ effects: [{ type: "grain", p: { amount: 0.05 } }] });
}

export const talk = {
  explain: { build: explain, dur: 11, stretch: null },
  chat: { build: chat, dur: 8.6, stretch: null },
  terminal: { build: terminal, dur: 9, stretch: null },
  quote: { build: quote, dur: 9, stretch: [5.5, 0.6] },
};
