// Pictures of prototype handwriting. The ink outline is the Whiteboard's own (render.js), so a stroke looks here as it
// would look on a board.
import { inkOutline, smoothPath } from "../../../app/src/office/board/render.js";

const n = (v) => Math.round(v * 100) / 100;
export const outlinePath = (stroke) =>
  smoothPath(inkOutline(stroke.points, stroke.width), true).map(([c, ...v]) => c + v.map(n).join(" ")).join("");

export const strokesSvg = (strokes, color = "#1d2433") => strokes.map((s) => `<path d="${outlinePath(s)}" fill="${color}"/>`).join("\n");

export const page = (w, h, body, background = "#fdfcf8") =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n(w)} ${n(h)}" width="${n(w)}" height="${n(h)}"><rect width="100%" height="100%" fill="${background}"/>\n${body}\n</svg>\n`;
