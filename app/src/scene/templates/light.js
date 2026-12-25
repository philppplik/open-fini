// Scene Studio templates: light, grain, calm surfaces and loops (see kit.js for the words used here).
import { k, E } from "./kit.js";
import { swing } from "./figures.js";

const grain = (amount) => ({ effects: [{ type: "grain", p: { amount } }] });

/** Soft light drifts like behind frosted glass; thin large letters. */
function light(S) {
  const { W, H, cx, cy, u, L, dur } = S;
  const back = S.color("back", L("Background", "Hintergrund"), "#120A24");
  const c = [S.color("c1", L("Light 1", "Licht 1"), "#FF5C39"), S.color("c2", L("Light 2", "Licht 2"), "#FF9BD2"), S.color("c3", L("Light 3", "Licht 3"), "#4B3BFF")];
  const ink = S.color("ink", L("Text", "Schrift"), "#FFFFFF");
  const title = S.words("title", L("Title", "Titel"), L("Slow light", "Langsames Licht"));
  const sub = S.words("sub", L("Line below", "Zeile darunter"), L("A film by Noa Berg", "Ein Film von Noa Berg"));
  S.solid(back);
  const R = Math.max(W, H);
  const orb = (color, d, x0, y0, x1, y1, at, o = 1) => S.circle(R * d, { x: k([0, x0 * W, E.sway], [dur, x1 * W]), y: k([0, y0 * H, E.sway], [dur, y1 * H]), fill: color, fill2: color.a("00"), grad: "radial", s: k([at, 0.4, E.out], [at + 2.4, 1, E.sway], [dur, 1.15]), opacity: k([at, 0], [at + 1.4, o]) });
  orb(c[2], 1.25, 0.95, 0.95, 0.7, 0.75, 0);
  orb(c[0], 0.95, 0.1, 0.9, 0.34, 0.66, 0.3);
  orb(c[1], 0.7, 0.72, 0.1, 0.5, 0.3, 0.7, 0.95);
  orb(c[0], 0.42, 0.95, 0.35, 0.8, 0.5, 1, 0.8);
  // ribs of glass: thin bright and dark edges that split the light
  const n = S.wide ? 16 : 9;
  const rib = W / n;
  S.rect({ x: rib / 2, y: cy, w: rib + 1, h: H + 4, fill: "#ffffff", fill2: "#ffffff00", ang: 0, opacity: 0.2, rep: { n, x: rib } });
  S.rect({ x: rib / 2, y: cy, w: rib + 1, h: H + 4, fill: back, fill2: back.a("00"), ang: 180, opacity: 0.5, rep: { n, x: rib } });
  S.rect({ x: 1.5 * u, y: cy, w: 3 * u, h: H + 4, fill: "#ffffff", opacity: 0.12, rep: { n, x: rib } });
  const out = dur - 1.1;
  S.text(title, { x: cx, y: cy, size: (S.wide ? 250 : 190) * u, weight: 300, track: k([0.6, 0.03, E.soft], [dur, -0.045]), color: ink, fitW: W * 0.86, ani: [{ by: "char", o: 0, dur: 1.7, step: 0.07, order: "random", at: 0.6, e: "ease-in-out" }, { by: "char", edge: "out", o: 0, dur: 0.6, step: 0.02, order: "random" }] });
  S.rect({ x: cx, y: H - (S.tall ? H * 0.17 : 150 * u), w: 70 * u, h: 3 * u, fill: ink, sx: k([2, 0, E.inOut], [2.9, 1], [out, 1, E.inOut], [out + 0.6, 0]) });
  S.text(sub, { x: cx, y: H - (S.tall ? H * 0.17 : 150 * u) + 52 * u, size: 38 * u, weight: 400, track: 0.01, color: ink, fitW: W * 0.8, ani: [{ by: "all", o: 0, dur: 1.1, at: 2.4 }, { by: "all", edge: "out", o: 0, dur: 0.6 }] });
  S.solid(back, { at: out + 0.2, dur: dur - out - 0.2, opacity: k([0, 0, E.inOut], [0.9, 1]) });
  S.adjustment(grain(0.05));
}

/** A split-flap board turns its letters until the words stand. */
function board(S) {
  const { W, H, cx, cy, u, L, dur } = S;
  const wall = S.color("wall", L("Board", "Tafel"), "#17181A");
  const flap = S.color("flap", L("Flaps", "Klappen"), "#2A2C2F");
  const ink = S.color("ink", L("Text", "Schrift"), "#F7F3E8");
  const hot = S.color("accent", L("Last line", "Letzte Zeile"), "#FFC400");
  const cols = S.wide ? 16 : 8;
  const text = S.words("text", S.wide ? L("Rows (up to 16 letters)", "Reihen (bis 16 Zeichen)") : L("Rows (up to 8 letters)", "Reihen (bis 8 Zeichen)"), S.wide ? L("NEXT STOP\nSOMEWHERE ELSE\nLEAVES 08:15\nGATE OPEN", "NÄCHSTER HALT\nGANZ WOANDERS\nABFAHRT 08:15\nTOR OFFEN") : L("TONIGHT\nWE GO\nFAR AWAY\n08:15", "WEITER\nNACH\nWOANDERS\n08:15"), { lines: true });
  const rows = 4;
  const m = (S.wide ? 90 : 56) * u;
  const cw = (W - m * 2) / cols;
  const ch = Math.min(cw * 1.62, (H - m * 2) / rows);
  const top = cy - (ch * rows) / 2;
  S.solid(wall, { fill2: wall.mix("#000000", 0.55), ang: 90 });
  const grid = (o) => ({ rep: { n: cols, x: cw }, ...o });
  for (let r = 0; r < rows; r++) {
    const y = top + ch * (r + 0.5);
    S.rect(grid({ x: m + cw / 2, y: y - ch * 0.225, w: cw - 8 * u, h: ch * 0.45, radius: 9 * u, fill: flap.mix("#ffffff", 0.05) }));
    S.rect(grid({ x: m + cw / 2, y: y + ch * 0.225, w: cw - 8 * u, h: ch * 0.45, radius: 9 * u, fill: flap }));
  }
  const size = Math.min(cw * 0.98, ch * 0.64);
  // letters that rush through before the right one stands
  const NOISE = "KVTRNAXHEOSMZLGBUPDCFIJQWY048527";
  for (let r = 0; r < rows; r++) {
    const y = top + ch * (r + 0.5);
    for (let c = 0; c < cols; c++) {
      const x = m + cw * (c + 0.5);
      const from = 0.25 + r * 0.32 + c * 0.045;
      const turns = 5 + ((c * 7 + r * 3) % 4);
      const each = 0.075;
      const stop = from + turns * each;
      for (let i = 0; i < 3; i++) {
        // three glyphs per cell stand for the many that rush by; they flash in turn
        const keys = [[0, 0, E.hold]];
        for (let q = i; q < turns; q += 3) keys.push([from + q * each, 1, E.hold], [from + (q + 1) * each, 0, E.hold]);
        S.text(NOISE[(c * 5 + r * 11 + i * 13) % NOISE.length], { until: stop + 0.05, x, y, size, weight: 600, color: ink, opacity: k(...keys) });
      }
      S.text(text.cell(r, c), { at: stop, x, y, size, weight: 600, color: r === rows - 1 ? hot : ink, sy: k([0, 0.25, E.out], [0.12, 1]) });
    }
  }
  // the split and the pins of every flap
  for (let r = 0; r < rows; r++) S.rect(grid({ x: m + cw / 2, y: top + ch * (r + 0.5), w: cw - 8 * u, h: 5 * u, fill: wall.mix("#000000", 0.35) }));
  S.adjustment({ effects: [{ type: "vignette", p: { amount: 0.45, size: 0.6, softness: 0.8 } }, { type: "grain", p: { amount: 0.05 } }] });
}

/** A record turns while the song runs: the cover, the arm, bars that follow a drawn rhythm. */
function vinyl(S) {
  const { W, H, cx, cy, u, L, dur } = S;
  const back = S.color("back", L("Background", "Hintergrund"), "#F2B705");
  const ink = S.color("ink", L("Text", "Schrift"), "#201A12");
  const label = S.color("label", L("Label on the record", "Etikett der Platte"), "#E5442B");
  const song = S.words("song", L("Song", "Titel"), L("Late summer", "Spätsommer"));
  const artist = S.words("artist", L("Artist", "Künstler"), "Noa Berg");
  const pic = S.media("cover", L("Cover (picture)", "Cover (Bild)"));
  const D = S.wide ? H * 0.9 : W * 0.9;
  const x = S.wide ? W * 0.31 : cx;
  const y = S.wide ? cy : S.tall ? H * 0.36 : H * 0.39;
  const K = S.wide || S.tall ? 1 : 0.8;
  const d = D * K;
  S.solid(back);
  for (let i = 0; i < 3; i++) S.circle(d * (1.24 + i * 0.3), { x, y, fill: "#ffffff", opacity: 0.16 - i * 0.04, s: swing(dur, 0.97, 1.03, 1, i * 0.12) });
  const turn = k([0, 0, E.lin], [dur, 200 * dur]); // 33 1/3 rounds a minute
  const g = S.group({ x, y, s: k([0, 0, E.out], [0.9, 1]) });
  const P = { parent: g, x: 0, y: 0 };
  S.circle(d, { ...P, fill: "#17130F", effects: [{ type: "shadow", p: { x: 0, y: 26 * u, blur: 60 * u, color: "#3A2500", opacity: 0.45 } }] });
  for (let i = 0; i < 9; i++) S.circle(d * (0.95 - i * 0.062), { ...P, fill: null, stroke: "#ffffff", strokeW: 1.6 * u, opacity: i % 3 === 2 ? 0.2 : 0.09 });
  // two cones of light stand still while the record turns
  for (const a of [28, 208]) S.shape("arc", { ...P, w: d * 0.97, h: d * 0.97, a0: a - 11, a1: a + 11, inner: 0.42, fill: "#ffffff", opacity: 0.13, effects: [{ type: "blur", p: { radius: 14 * u } }] });
  const spin = S.group({ ...P, rot: turn });
  const T = { parent: spin, x: 0, y: 0 };
  S.circle(d * 0.38, { ...T, fill: label });
  S.shape("arc", { ...T, w: d * 0.38, h: d * 0.38, a0: 0, a1: 180, inner: 0, fill: label.mix("#ffffff", 0.18) });
  S.circle(d * 0.09, { ...T, y: -d * 0.12, fill: back });
  S.rect({ ...T, y: d * 0.115, w: d * 0.17, h: d * 0.014, fill: ink, opacity: 0.8 });
  S.rect({ ...T, y: d * 0.145, w: d * 0.1, h: d * 0.012, fill: ink, opacity: 0.5 });
  S.circle(d * 0.38, { ...T, fill: null, pic });
  S.circle(d * 0.03, { ...P, fill: back });
  // the arm comes down and wanders slowly inwards
  const arm = S.group({ x: x + d * (S.wide ? 0.55 : 0.47), y: y - d * (S.wide ? 0.43 : 0.5), rot: k([0.4, -9, E.inOut], [1.4, 6, E.lin], [dur, 14]) });
  const A = { parent: arm };
  S.path("M0 0L6 250C8 320 -20 350 -70 392", { ...A, vw: 100, vh: 400, w: d * 0.165, pin: { x: 0, y: 0 }, x: 0, y: 0, stroke: "#FBF7EC", strokeW: 15 * u, effects: [{ type: "shadow", p: { x: 8 * u, y: 16 * u, blur: 14 * u, color: "#000000", opacity: 0.35 } }] });
  S.rect({ ...A, x: -d * 0.13, y: d * 0.66, w: d * 0.05, h: d * 0.09, radius: 8 * u, rot: 46, fill: "#FBF7EC" });
  S.circle(d * 0.115, { ...A, x: 0, y: 0, fill: "#FBF7EC", effects: [{ type: "shadow", p: { x: 0, y: 8 * u, blur: 14 * u, color: "#000000", opacity: 0.3 } }] });
  S.circle(d * 0.05, { ...A, x: 0, y: 0, fill: ink });
  // words and bars
  const tx = S.wide ? W * 0.62 : 80 * u;
  const room = W - tx - 80 * u;
  const pin = { x: 0, y: 0.5 };
  const ty = S.wide ? H * 0.38 : S.tall ? H * 0.68 : H * 0.8;
  S.text(song, { x: tx, y: ty, pin, align: "left", size: (S.wide ? 128 : S.tall ? 132 : 92) * u, weight: 800, track: -0.05, color: ink, fitW: S.wide || S.tall ? room : room * 0.62, ani: [{ by: "char", y: 1.25, clip: true, dur: 0.9, step: 0.03, at: 0.7 }] });
  S.text(artist, { x: tx, y: ty + (S.wide || S.tall ? 104 : 74) * u, pin, align: "left", size: 46 * u, weight: 500, track: -0.01, color: ink, opacity: 0.75, fitW: room * 0.6, ani: [{ by: "all", y: 1.25, clip: true, dur: 0.8, at: 1 }] });
  const by = S.wide ? H * 0.72 : S.tall ? H * 0.86 : H * 0.94;
  const bx = S.wide || S.tall ? tx : W * 0.64;
  const bw = W - bx - 80 * u;
  const bars = S.wide || S.tall ? 26 : 14;
  const bh = (S.wide ? 210 : S.tall ? 190 : 150) * u;
  const beat = 0.5;
  for (let i = 0; i < bars; i++) {
    const keys = [[0, 0, E.hold], [0.7, 0.03, E.out]];
    for (let t = 0.9; t < dur; t += beat / 2) {
      const on = Math.round((t - 0.9) / (beat / 2)) % 4;
      const wave = 0.5 + 0.5 * Math.sin(i * 0.9 + t * 2.1) * Math.sin(i * 0.37 - t * 1.3);
      keys.push([t, Math.max(0.05, Math.min(1, (on === 0 ? 0.95 : on === 2 ? 0.65 : 0.32) * (0.35 + 0.75 * wave) * (1 - Math.abs(i / bars - 0.35) * 0.55))), E.sway]);
    }
    S.rect({ x: bx + (bw * (i + 0.5)) / bars, y: by, pin: { x: 0.5, y: 1 }, w: (bw / bars) * 0.56, h: bh, fill: i % 7 === 3 ? label : ink, sy: k(...keys) });
  }
}

/** Endless hills of stripes: a background that loops. */
function dunes(S) {
  const { W, H, u, L, dur } = S;
  const sky = S.color("sky", L("Sky", "Himmel"), "#FFD9C2");
  const near = S.color("near", L("Front", "Vorne"), "#3A1D5C");
  const far = S.color("far", L("Back", "Hinten"), "#FF8C61");
  const sun = S.color("sun", L("Sun", "Sonne"), "#FFF3D6");
  S.solid(sky, { fill2: far.mix("#ffffff", 0.35), ang: 90 });
  const d = Math.min(W, H) * 0.42;
  S.circle(d, { x: W * 0.68, y: k([0, H * 0.34, E.sway], [dur / 2, H * 0.31, E.sway], [dur, H * 0.34]), fill: sun, effects: [{ type: "glow", p: { intensity: 0.5, radius: 60 * u } }] });
  const n = 7;
  for (let i = 0; i < n; i++) {
    const q = i / (n - 1);
    const len = W * (1.5 - q * 0.5);
    const amp = (40 + q * 96) * u;
    const y = H * (0.42 + q * 0.42);
    const h = H - y + 260 * u;
    // two whole waves, shifted by exactly one of them, so that the end meets the start
    let p = `M0 ${amp}`;
    for (let j = 0; j < 3; j++) p += `C${len * (j + 0.25)} ${-amp * 0.9} ${len * (j + 0.3)} ${amp * (1.2 + q)} ${len * (j + 0.5)} ${amp * 1.5}S${len * (j + 0.8)} ${amp * (1.9 - q * 0.6)} ${len * (j + 1)} ${amp}`;
    p += `V${h}H0Z`;
    const w = len * 3;
    const off = -len * ((i * 0.37) % 1);
    const o = { vw: w, vh: h, w, pin: { x: 0, y: 0 }, x: k([0, off, E.lin], [dur, off - len]), y };
    S.path(p, { ...o, fill: far.mix(near, Math.pow(q, 0.8)), fill2: far.mix(near, Math.min(1, q + 0.3)), ang: 90, effects: [{ type: "shadow", p: { x: 0, y: -8 * u, blur: 40 * u, color: "#2A0F3D", opacity: 0.25 } }] });
  }
  S.adjustment(grain(0.05));
}

/** A field of dots; a ring of size runs through it. It loops. */
function dots(S) {
  const { W, H, cx, cy, u, L, dur } = S;
  const back = S.color("back", L("Background", "Hintergrund"), "#0A33FF");
  const dot = S.color("dot", L("Dots", "Punkte"), "#FFFFFF");
  const text = S.words("text", L("Text (may stay empty)", "Text (darf leer bleiben)"), "");
  S.solid(back);
  const cell = 76 * u;
  const cols = Math.ceil(W / cell / 2);
  const rows = Math.ceil(H / cell / 2);
  // dots with the same distance to the middle move together: one layer per quarter position, mirrored
  for (let i = 0; i <= cols; i++) {
    for (let j = 0; j <= rows; j++) {
      const r = Math.hypot(i, j) / Math.hypot(cols, rows);
      const ph = 1 - r;
      const steps = 8;
      const keys = Array.from({ length: steps + 1 }, (_, q) => {
        const a = (q / steps + ph) * Math.PI * 2;
        return [(q / steps) * dur, 0.16 + 0.84 * Math.pow(0.5 + 0.5 * Math.sin(a), 2.4), E.sway];
      });
      const o = { x: cx - i * cell, y: cy - j * cell, fill: dot, s: k(...keys) };
      const nx = i ? 2 : 1;
      if (j) for (const s of [-1, 1]) S.circle(cell * 0.62, { ...o, y: cy + s * j * cell, ...(nx > 1 ? { rep: { n: 2, x: 2 * i * cell } } : {}) });
      else S.circle(cell * 0.62, { ...o, ...(nx > 1 ? { rep: { n: 2, x: 2 * i * cell } } : {}) });
    }
  }
  S.text(text, { x: cx, y: cy, size: 190 * u, weight: 800, track: -0.05, color: dot, fitW: W * 0.86, stroke: back, strokeW: 60 * u });
}

export const lights = {
  light: { build: light, dur: 7, stretch: [3.6, 1.3] },
  board: { build: board, dur: 6, stretch: [3.2, 0.1] },
  vinyl: { build: vinyl, dur: 10, stretch: null },
  dunes: { build: dunes, dur: 8, stretch: null },
  dots: { build: dots, dur: 4, stretch: null },
};
