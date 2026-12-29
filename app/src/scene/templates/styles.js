// Scene Studio styles for templates that share the controls back, ink, accent, up and down (docs/scene-studio.md ▸
// Styles). A style is a complete set: colors, how a headline is set and how charts are drawn. Templates read it as
// S.style (templates/kit.js); scene/look.js changes the style of clips that are already in a film.
//   { back, ink, accent, up, down, pal (further series), head { weight, track, caps?, italic? }, mark, radius, lw }
//     mark: how a page begins   "bar" a short bar · "rule" a line across · "band" a color along the edge · "block" the
//     headline on a ground of its own
import { colorDistance, contrast } from "../color.js";

export const STYLES = {
  night: {
    name: ["Night", "Nacht"], about: ["Dark and calm, one bright color", "Dunkel und ruhig, eine helle Farbe"],
    back: "#0F1715", ink: "#F2F5EF", accent: "#B8F04A", up: "#2FC28B", down: "#FF6A55",
    pal: ["#338ced", "#e76624", "#d28e05", "#e24d8b", "#8a9691"], head: { weight: 700, track: -0.032 }, mark: "bar", radius: 0.14, lw: 1,
  },
  paper: {
    name: ["Paper", "Papier"], about: ["Light and editorial, fine lines", "Hell wie eine Zeitung, feine Linien"],
    back: "#F6F1E6", ink: "#1C1A17", accent: "#1D3F72", up: "#1E7B58", down: "#C2371F",
    pal: ["#B57500", "#7A4E8C", "#2E7D6B", "#A8492F", "#8B857A"], head: { weight: 500, track: -0.042 }, mark: "rule", radius: 0, lw: 0.75,
  },
  bank: {
    name: ["Sober", "Sachlich"], about: ["White and blue, for banks and reports", "Weiß und Blau, für Banken und Berichte"],
    back: "#FFFFFF", ink: "#13233A", accent: "#1F5FBF", up: "#16805A", down: "#C53A3A",
    pal: ["#C9661A", "#0E8F8A", "#8A5AB8", "#A67C00", "#8793A3"], head: { weight: 600, track: -0.025 }, mark: "band", radius: 0.06, lw: 0.9,
  },
  loud: {
    name: ["Loud", "Laut"], about: ["Bold and large, for social media", "Kräftig und groß, für Social Media"],
    back: "#FFDD2D", ink: "#141414", accent: "#5A1FD1", up: "#0B7A4B", down: "#D42A1C",
    pal: ["#E5195F", "#0B7A4B", "#0F62C9", "#B4530A", "#6B6350"], head: { weight: 900, track: 0.004, caps: true }, mark: "block", radius: 0.32, lw: 1.5,
  },
};
export const STYLE_IDS = Object.keys(STYLES);
/** Controls that carry the look; every other control of a template holds content. */
export const LOOK_CONTROLS = ["back", "ink", "accent", "up", "down"];

/** Two colors at least this far apart (OKLab) are not taken for each other. */
export const CLEAR = 0.13;
const UP = ["#1E8E5A", "#2FC28B", "#0E8F8A", "#2BB8C4", "#1F6FD0", "#5AA9FF"];
const DOWN = ["#C93434", "#FF6A55", "#D9730D", "#FFA23A", "#A32C8E", "#F07AD8"];
/** Colors for good and bad news that nobody takes for the accent: the style's own, or the nearest ones that differ. */
export function meaning({ back, accent, up, down }) {
  const pick = (own, list, other) => {
    const ok = (c, seen) => colorDistance(c, accent) >= CLEAR && (!other || colorDistance(c, other) >= CLEAR) && contrast(c, back) >= seen;
    return ok(own, 1.6) ? own : list.find((c) => ok(c, 3)) || list.find((c) => ok(c, 2)) || own;
  };
  const good = pick(up, UP);
  return { up: good, down: pick(down, DOWN, good) };
}

/** The style with the colors and the font of a brand on top: { colors: { back … }, font }. */
export function styleOf(id, brand = null) {
  const s = STYLES[id] || STYLES.night;
  const colors = Object.fromEntries(Object.entries(brand?.colors || {}).filter(([k, v]) => LOOK_CONTROLS.includes(k) && /^#[0-9a-f]{6}$/i.test(v || "")));
  return { ...s, id: STYLES[id] ? id : "night", ...colors, ...meaning({ ...s, ...colors }), ...(brand?.font ? { font: brand.font } : {}) };
}
