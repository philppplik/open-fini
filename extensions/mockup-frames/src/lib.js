// Shows a design on a device or in a picture frame. The frames are generic shapes, not real products.
import { tr } from "../../_shared/text.js";
import { circle, f, group, path, poly, rect, svg } from "../../_shared/svg.js";
import { canvas, encode, pageBitmap } from "../../_shared/picture.js";
import {} from "../../_shared/tools.js";

/** Rounded rectangle; a radius of 0 gives sharp corners. */
export const round = (x, y, w, h, r) => (r <= 0 ? rect(x, y, w, h) : `M${f(x + r)} ${f(y)}h${f(w - 2 * r)}a${f(r)} ${f(r)} 0 0 1 ${f(r)} ${f(r)}v${f(h - 2 * r)}a${f(r)} ${f(r)} 0 0 1 ${f(-r)} ${f(r)}h${f(-(w - 2 * r))}a${f(r)} ${f(r)} 0 0 1 ${f(-r)} ${f(-r)}v${f(-(h - 2 * r))}a${f(r)} ${f(r)} 0 0 1 ${f(r)} ${f(-r)}z`);

const BODY = { dark: ["#1d1f24", "#33363d", "#0c0d10"], light: ["#e8eaee", "#c9cdd4", "#f8f9fb"] };

/**
 * A frame: outer size, the screen { x, y, w, h, r } and the shapes behind and in front of it.
 * `c` = [body, detail, edge]; `turn` puts phones and tablets on their side.
 */
export const FRAMES = {
  phone: ({ c, turn }) => {
    const [w, h] = turn ? [884, 430] : [430, 884];
    const pill = turn ? round(34, h / 2 - 46, 18, 92, 9) : round(w / 2 - 46, 34, 92, 18, 9);
    const keys = turn ? rect(210, h, 90, 4) + rect(320, h, 56, 4) : rect(w, 210, 4, 90) + rect(-4, 180, 4, 56) + rect(-4, 256, 4, 56);
    return { w: w + 8, h: h + (turn ? 4 : 0), dx: 4, screen: { x: 18, y: 18, w: w - 36, h: h - 36, r: 48 }, back: path(keys, { fill: c[1], id: "Buttons" }) + path(round(0, 0, w, h, 66), { fill: c[0], id: "Body" }), front: path(pill, { fill: "#000000", id: "Camera" }) };
  },
  tablet: ({ c, turn }) => {
    const [w, h] = turn ? [1120, 840] : [840, 1120];
    return { w, h, screen: { x: 38, y: 38, w: w - 76, h: h - 76, r: 16 }, back: path(round(0, 0, w, h, 48), { fill: c[0], id: "Body" }), front: path(turn ? circle(19, h / 2, 6) : circle(w / 2, 19, 6), { fill: c[1], id: "Camera" }) };
  },
  laptop: ({ c }) => ({ w: 1480, h: 866, screen: { x: 166, y: 30, w: 1148, h: 718, r: 6 }, back: path(round(136, 0, 1208, 790, 26), { fill: c[0], id: "Lid" }) + path(poly([[0, 790], [1480, 790], [1480, 822], [1440, 846], [40, 846], [0, 822]]), { fill: c[1], id: "Base" }) + path(poly([[640, 790], [840, 790], [826, 804], [654, 804]]), { fill: c[0], id: "Notch" }), front: "" }),
  monitor: ({ c }) => ({ w: 1400, h: 1080, screen: { x: 24, y: 24, w: 1352, h: 760, r: 4 }, back: path(poly([[590, 800], [810, 800], [830, 1030], [570, 1030]]), { fill: c[1], id: "Stand" }) + path(round(480, 1026, 440, 26, 13), { fill: c[0], id: "Foot" }) + path(round(0, 0, 1400, 828, 22), { fill: c[0], id: "Body" }), front: "" }),
  browser: ({ c }) => ({ w: 1280, h: 860, screen: { x: 0, y: 60, w: 1280, h: 800, r: 0 }, back: path(round(0, 0, 1280, 90, 14), { fill: c[0], id: "Window" }) + path(circle(28, 30, 7) + circle(52, 30, 7) + circle(76, 30, 7), { fill: c[1], id: "Buttons" }) + path(round(220, 13, 840, 34, 17), { fill: c[2], id: "Address" }), front: "" }),
  poster: ({ c, aspect }) => {
    const [w, h] = aspect > 1 ? [900, 900 / aspect] : [900 * aspect, 900];
    const [b, m] = [22, 60];
    return { w: w + 2 * (b + m), h: h + 2 * (b + m), screen: { x: b + m, y: b + m, w, h, r: 0 }, back: path(rect(0, 0, w + 2 * (b + m), h + 2 * (b + m)), { fill: c[0], id: "Frame" }) + path(rect(b, b, w + 2 * m, h + 2 * m), { fill: "#ffffff", id: "Mat" }), front: "" };
  },
};

/** Part of the picture that fills the screen: from the top, like a page that has not been scrolled. */
export function crop(pic, screen, fit) {
  if (fit === "all") {
    const k = Math.min(screen.w / pic.width, screen.h / pic.height);
    return { x: (screen.w - pic.width * k) / 2, y: (screen.h - pic.height * k) / 2, w: pic.width * k, h: pic.height * k };
  }
  const k = Math.max(screen.w / pic.width, screen.h / pic.height);
  return { x: (screen.w - pic.width * k) / 2, y: 0, w: pic.width * k, h: pic.height * k };
}

const b64 = (bytes) => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

export async function make(v, api, quality = 1) {
  const { bitmap, info } = await pageBitmap(api, 1600 * quality, { selection: v.source === "selection" });
  const colors = v.color === "own" ? [v.own, shade(v.own, 0.8), shade(v.own, 1.25)] : BODY[v.color];
  const frame = FRAMES[v.kind]({ c: colors, turn: v.turn, aspect: bitmap.width / bitmap.height });
  const s = frame.screen;
  // the screen as one picture with round corners: 2 pixels for 1, as sharp as the design allows
  const k = Math.min(2, Math.max(1, (bitmap.width / s.w) * 1.2)) * quality;
  const { c: shot, x } = canvas(Math.round(s.w * k), Math.round(s.h * k));
  x.scale(k, k);
  x.beginPath();
  if (s.r) x.roundRect(0, 0, s.w, s.h, s.r);
  else x.rect(0, 0, s.w, s.h);
  x.clip();
  x.fillStyle = v.empty;
  x.fillRect(0, 0, s.w, s.h);
  const p = crop(bitmap, s, v.kind === "poster" ? "all" : v.fit);
  x.drawImage(bitmap, p.x, p.y, p.w, p.h);
  let data = await encode(shot);
  let mime = "image/png";
  if (data.length > 2_300_000 && !s.r) (data = await encode(shot, "image/jpeg", 0.9)), (mime = "image/jpeg");
  if (data.length > 2_500_000) throw new Error(tr("The picture is too large. Use a smaller page or choose another frame."));
  const gap = v.backdrop ? Math.round(Math.max(frame.w, frame.h) * 0.12) : 0;
  const [W, H] = [frame.w + 2 * gap, frame.h + 2 * gap];
  const shadow = v.shadow ? [0.05, 0.05, 0.07].map((a, i) => path(round(-10 + i * 8, 24 + i * 4, (v.kind === "phone" ? frame.w - 8 : frame.w) + 20 - i * 16, frame.h - 10, v.kind === "phone" ? 70 : v.kind === "tablet" ? 50 : 24), { fill: "#000000", opacity: a })).join("") : "";
  const inner = (shadow && !["laptop", "monitor"].includes(v.kind) ? group("Shadow", shadow) : "") + frame.back + `<image id="Screen" x="${f(s.x)}" y="${f(s.y)}" width="${f(s.w)}" height="${f(s.h)}" preserveAspectRatio="none" href="data:${mime};base64,${b64(data)}"/>` + frame.front;
  const body = (v.backdrop ? path(rect(0, 0, W, H), { fill: v.background, id: "Background" }) : "") + `<g id="Device" transform="translate(${f(gap + (frame.dx || 0))} ${f(gap)})">${inner}</g>`;
  const notes = [];
  const lost = v.fit === "fill" && v.kind !== "poster" ? 1 - Math.min(1, (s.w * s.h) / (p.w * p.h)) : 0;
  if (lost > 0.3) notes.push({ kind: "warning", text: tr("Your design has another shape than the screen: {n} % is not visible. Show everything or choose another frame.", { n: Math.round(lost * 100) }) });
  if (info.width < s.w * 0.4 && v.source === "page") notes.push({ kind: "warning", text: tr("Your page is small for this frame, so photos can look blurry.") });
  return { svg: svg(W, H, body), name: "Mockup", title: tr("Mockup"), width: W, height: H, fresh: true, notes };
}

const shade = (hex, k) => `#${[1, 3, 5].map((i) => Math.min(255, Math.round(parseInt(hex.slice(i, i + 2), 16) * k)).toString(16).padStart(2, "0")).join("")}`;

export const CONTROLS = [
  { name: "kind", label: "Show it on", type: "select", default: "phone", options: [{ value: "phone", label: "Phone" }, { value: "tablet", label: "Tablet" }, { value: "laptop", label: "Laptop" }, { value: "monitor", label: "Monitor" }, { value: "browser", label: "Browser window" }, { value: "poster", label: "Picture frame" }] },
  { name: "source", label: "Your design", type: "segmented", options: [{ value: "page", label: "This page" }, { value: "selection", label: "Selected layers" }] },
  { name: "fit", label: "When the shape differs", type: "segmented", options: [{ value: "fill", label: "Fill the screen" }, { value: "all", label: "Show everything" }], when: (v) => v.kind !== "poster" },
  { name: "color", label: "Color of the frame", type: "segmented", options: [{ value: "dark", label: "Dark" }, { value: "light", label: "Light" }, { value: "own", label: "My color" }] },
  { name: "own", label: "My color", type: "color", default: "#8a4b1f", when: (v) => v.color === "own" },
  { name: "turn", label: "On its side", type: "switch", default: false, when: (v) => ["phone", "tablet"].includes(v.kind) },
  { name: "backdrop", label: "Colored background", type: "switch", default: true },
  { name: "background", label: "Background", type: "color", default: "#dfe6ee", when: (v) => v.backdrop },
  { name: "shadow", label: "Shadow", type: "switch", default: true, more: true, when: (v) => !["laptop", "monitor"].includes(v.kind) },
  { name: "empty", label: "Color of empty areas", type: "color", default: "#ffffff", more: true },
];
export const TOOLS = { make: { description: "Shows the open page or the selected layers on a phone, tablet, laptop, monitor, in a browser window or in a picture frame. Opens the result as a new document with separate layers for frame, screen and background.", controls: CONTROLS, app: true, run: make, preview: (v, api) => make(v, api, 0.4) } };
