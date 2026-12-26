// Scene Studio templates: product, app and event promos (see kit.js for the words used here).
import { k, E } from "./kit.js";

/** An app presents itself: a drawn phone, three screens, three claims. */
function app(S) {
  const { W, H, cx, u, L, dur } = S;
  const back = S.color("back", L("Background", "Hintergrund"), "#F6EBDC");
  const ink = S.color("ink", L("Text", "Schrift"), "#16201C");
  const main = S.color("accent", L("Main color", "Hauptfarbe"), "#15694F");
  const warm = S.color("second", L("Second color", "Zweite Farbe"), "#FFA62B");
  const name = S.words("name", L("App name", "Name der App"), L("Your app", "Deine App"));
  const claims = S.words("claims", L("Claims (one per line)", "Aussagen (eine pro Zeile)"), L("Plan your day.\nSee what counts.\nFinish early.", "Plane deinen Tag.\nSieh, was zählt.\nMach früher Schluss."), { lines: true });
  const tasks = S.words("tasks", L("Entries on the screen (one per line)", "Einträge im Display (eine pro Zeile)"), L("Call Mia\nSketch the poster\nWater the plants", "Mia anrufen\nPlakat skizzieren\nPflanzen gießen"), { lines: true });
  const value = S.number("value", L("Percent on the second screen", "Prozent im zweiten Display"), 82, { min: 0, max: 100 });
  const shot = S.media("shot", L("Your screen (picture or video)", "Dein Bildschirm (Bild oder Video)"));
  const cta = S.words("cta", L("Button", "Knopf"), L("Get the app", "App holen"));

  S.solid(back);
  // two slow color clouds
  const R = Math.max(W, H) * 0.9;
  S.circle(R, { x: k([0, W * 0.05, E.sway], [dur, W * 0.35]), y: k([0, H * 0.15, E.sway], [dur, H * 0.02]), fill: main.a("70"), fill2: main.a("00"), grad: "radial" });
  S.circle(R, { x: k([0, W * 0.98, E.sway], [dur, W * 0.72]), y: k([0, H * 0.95, E.sway], [dur, H * 0.8]), fill: warm.a("80"), fill2: warm.a("00"), grad: "radial" });

  // the phone: 400 × 820 units, everything on it moves with it
  const side = S.wide;
  const z = side ? (H * 0.84) / 820 : S.tall ? (H * 0.62) / 820 : (H * 0.66) / 820;
  const px = side ? W * 0.72 : cx;
  const py = side ? H * 0.52 : S.tall ? H * 0.63 : H * 0.66;
  const t = [0.9, 3.4, 5.9]; // the three claims
  const fin = 8.2;
  const phone = S.group({
    x: k([0, px, E.out], [1.4, px]),
    y: k([0.1, H + 480 * z, E.out], [1.5, py], [fin, py, E.inOut], [fin + 0.8, side ? py : py + H * 0.09]),
    rot: k([0.1, 16, E.out], [1.6, -4, E.sway], [t[1], 3, E.sway], [t[2], -3, E.sway], [fin, 0]),
    s: z,
  });
  const P = { parent: phone };
  S.rect({ ...P, x: 26, y: 40, w: 400, h: 820, radius: 66, fill: ink.a("30"), effects: [{ type: "blur", p: { radius: 30 } }] });
  S.rect({ ...P, x: 0, y: 0, w: 412, h: 832, radius: 68, fill: ink });
  S.rect({ ...P, x: 0, y: 0, w: 384, h: 804, radius: 54, fill: "#FFFFFF", id: "screen" });

  const screen = (i, from, to) => {
    const g = S.group({ ...P, at: from, until: to, x: k([0, i ? 384 : 0, E.inOut], [0.6, 0], [to - from - 0.6, 0, E.inOut], [to - from, i < 2 ? -384 : 0]), y: 0 });
    return { parent: g, at: from, until: to, mask: null, clip: g };
  };
  const inside = (p) => ({ ...p, matte: { clip: "screenM", mode: "alpha" } });
  S.rect({ ...P, x: 0, y: 0, w: 384, h: 804, radius: 54, fill: "#FFFFFF", id: "screenM" });
  const pinL = { x: 0, y: 0.5 };
  const tx = (g, str, x, y, size, o = {}) => S.text(str, { parent: g.parent, at: g.at, until: g.until, x, y, size, weight: 700, track: -0.02, color: ink, pin: pinL, align: "left", ...inside(o) });
  const box = (g, x, y, w, h, fill, o = {}) => S.rect({ parent: g.parent, at: g.at, until: g.until, x, y, w, h, radius: 26, fill, ...inside(o) });

  // screen 1: the list ticks itself off
  const s1 = screen(0, 0, t[1] + 0.35);
  tx(s1, name, -158, -300, 46, { fitW: 300 });
  box(s1, 0, -238, 316, 5, main.mix("#ffffff", 0.82), { radius: 3 });
  for (let i = 0; i < 3; i++) {
    const y = -150 + i * 118;
    const d = 0.8 + i * 0.14;
    const pop = { s: k([d, 0.6, E.back], [d + 0.5, 1]), opacity: k([d, 0], [d + 0.2, 1]) };
    box(s1, 0, y, 320, 98, main.mix("#ffffff", 0.9), pop);
    S.circle(40, { parent: s1.parent, at: s1.at, until: s1.until, x: -118, y, fill: null, stroke: main, strokeW: 4, ...inside(pop) });
    const c = 1.95 + i * 0.42;
    S.circle(44, { parent: s1.parent, at: s1.at, until: s1.until, x: -118, y, fill: main, ...inside({ s: k([c, 0, E.back], [c + 0.35, 1]) }) });
    S.path("M0 22L18 40L52 0", { parent: s1.parent, at: s1.at, until: s1.until, vw: 52, vh: 40, w: 20, x: -118, y, stroke: "#ffffff", strokeW: 5, trimE: k([c + 0.12, 0, E.out], [c + 0.45, 1]), ...inside({}) });
    tx(s1, tasks.line(i), -80, y, 27, { ...pop, fitW: 220, weight: 600 });
  }
  box(s1, 0, 300, 320, 96, main, { radius: 48, s: k([1.7, 0, E.back], [2.2, 1]) });
  S.path("M50 0V100M0 50H100", { parent: s1.parent, at: s1.at, until: s1.until, w: 34, x: 0, y: 300, stroke: "#ffffff", strokeW: 6, ...inside({ s: k([1.8, 0, E.back], [2.3, 1]) }) });

  // screen 2: a ring fills up
  const s2 = screen(1, t[1] - 0.25, t[2] + 0.35);
  tx(s2, L("This week", "Diese Woche"), -158, -300, 40, {});
  S.shape("arc", { parent: s2.parent, at: s2.at, until: s2.until, x: 0, y: -84, w: 268, h: 268, inner: 0.76, a0: 0, a1: 360, fill: main.mix("#ffffff", 0.86), ...inside({}) });
  S.shape("arc", { parent: s2.parent, at: s2.at, until: s2.until, x: 0, y: -84, w: 268, h: 268, inner: 0.76, a0: 0, a1: k([0.45, 0, E.inOut], [1.7, value.times(3.6)]), fill: main, fill2: warm, ang: 60, ...inside({}) });
  S.text("{n}", { parent: s2.parent, at: s2.at, until: s2.until, x: 0, y: -84, size: 74, weight: 800, track: -0.05, color: ink, n: k([0.45, 0, E.inOut], [1.7, value]), post: "%", ...inside({}) });
  S.shape("chart", { parent: s2.parent, at: s2.at, until: s2.until, x: 0, y: 222, w: 316, h: 210, fill: main.mix("#ffffff", 0.7), p: k([0.6, 0], [1.9, 1]), chart: { type: "bar", noValues: true, noLabels: true, gap: 0.3, r: 12, hi: warm, data: [["", 30], ["", 52], ["", 40], ["", 68], ["", 57], ["", 88], ["", 74]] }, ...inside({}) });

  // screen 3: done
  const s3 = screen(2, t[2] - 0.25, dur);
  box(s3, 0, 0, 390, 810, main, { radius: 54 });
  S.circle(200, { parent: s3.parent, at: s3.at, until: s3.until, x: 0, y: -60, fill: "#ffffff", ...inside({ s: k([0.4, 0, E.back], [0.9, 1]) }) });
  S.path("M0 22L18 40L52 0", { parent: s3.parent, at: s3.at, until: s3.until, vw: 52, vh: 40, w: 92, x: 0, y: -58, stroke: main, strokeW: 17, trimE: k([0.7, 0, E.out], [1.2, 1]), ...inside({}) });
  S.rect({ parent: s3.parent, at: s3.at, until: s3.until, x: 0, y: -60, w: 14, h: 30, radius: 7, fill: warm, rep: { n: 14, mode: "radial", r: k([0.65, 90, E.out], [1.4, 180]) }, ...inside({ s: k([0.65, 0, E.out], [0.95, 1, E.out], [1.5, 0]) }) });
  tx(s3, L("All done", "Alles erledigt"), 0, 130, 44, { color: "#ffffff", pin: { x: 0.5, y: 0.5 }, align: "center", ani: [{ by: "word", y: 1.25, clip: true, dur: 0.6, step: 0.08, at: 1 }] });
  // a picture or video of the real app covers the drawn screens
  S.rect({ ...P, x: 0, y: 0, w: 384, h: 804, radius: 54, fill: null, pic: shot });
  S.rect({ ...P, x: 0, y: -366, w: 112, h: 30, radius: 15, fill: ink });

  // the claims
  const size = (side ? 146 : S.tall ? 122 : 84) * u;
  const m = 90 * u;
  const cxT = side ? m : cx;
  const cyT = side ? H * 0.5 : S.tall ? H * 0.155 : H * 0.165;
  const area = side ? W * 0.46 : W - m * 2;
  t.forEach((at, i) => {
    const until = i < 2 ? t[i + 1] - 0.32 : fin;
    S.text(claims.line(i), { at: at - 0.4, until, x: cxT, y: cyT, pin: side ? pinL : undefined, align: side ? "left" : "center", size, weight: 800, track: -0.045, lineHeight: 1, color: ink, boxW: area, fitH: side ? H * 0.6 : S.tall ? H * 0.2 : H * 0.24, ani: [{ by: "word", y: 1.25, clip: true, dur: 0.8, step: 0.08 }, { by: "word", edge: "out", y: -1.25, clip: true, dur: 0.35, step: 0.03 }] });
  });
  const nameY = side ? H * 0.4 : S.tall ? H * 0.12 : H * 0.1;
  const nm = S.text(name, { at: fin - 0.1, x: cxT, y: nameY, pin: side ? pinL : undefined, align: side ? "left" : "center", size: size * 1.15, weight: 800, track: -0.05, color: ink, fitW: area, ani: [{ by: "char", y: 1.25, clip: true, dur: 0.8, step: 0.03 }] });
  void nm;
  const btnY = nameY + size * 1.35;
  const pop = k([0.35, 0, E.back], [0.85, 1], [1.5, 1, E.sway], [1.8, 1.05, E.sway], [2.1, 1]);
  const lab = { at: fin, x: side ? cxT + 56 * u : cxT, y: btnY, pin: side ? pinL : undefined };
  S.rect({ ...lab, x: side ? cxT : cxT, hug: { to: ["ctaT"], w: 112 * u, h: 60 * u }, w: 100, h: 100, radius: 90 * u, fill: main, s: pop });
  S.text(cta, { ...lab, id: "ctaT", size: 44 * u, weight: 700, color: main.on(), fitW: area - 120 * u, s: pop });
}

export const promo = {
  app: { build: app, dur: 11, stretch: [9.7, 0.2] },
};
