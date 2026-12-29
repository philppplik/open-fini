// Pictures of the open design for extensions that draw with pixels. Works in panels and in the background worker.
import { tr } from "./text.js";

export function canvas(w, h) {
  const c = typeof OffscreenCanvas === "function" ? new OffscreenCanvas(w, h) : Object.assign(document.createElement("canvas"), { width: w, height: h });
  const x = c.getContext("2d");
  x.imageSmoothingQuality = "high";
  return { c, x };
}

export async function encode(c, type = "image/png", quality = 0.92) {
  const blob = c.convertToBlob ? await c.convertToBlob({ type, quality }) : await new Promise((ok) => c.toBlob(ok, type, quality));
  return new Uint8Array(await blob.arrayBuffer());
}

/** The page of the open design; an error says what to open when there is none. */
export async function designPage(api) {
  const info = await api?.document.pageInfo();
  if (!info || info.kind !== "design") throw new Error(tr("Open a design first (Vector, Pixel or Layout)."));
  return info;
}

/** The open page (or the selected layers) as a bitmap whose longer side has about `side` pixels. */
export async function pageBitmap(api, side, { selection = false, background } = {}) {
  const info = await designPage(api);
  let ids;
  let box = info;
  if (selection) {
    const list = (await api.document.readSelection()).selection || [];
    if (!list.length) throw new Error(tr("Select something in your design first."));
    ids = list.map((l) => l.id);
    const b = list.map((l) => l.bounds || l).filter((l) => l.w > 0 && l.h > 0);
    if (b.length) box = { width: Math.max(...b.map((l) => l.x + l.w)) - Math.min(...b.map((l) => l.x)), height: Math.max(...b.map((l) => l.y + l.h)) - Math.min(...b.map((l) => l.y)) };
  }
  const scale = Math.min(8, Math.max(0.05, side / Math.max(box.width, box.height)));
  const r = await api.document.export({ format: "png", scale, ...(ids && { ids }), ...(background !== undefined && { background }) });
  return { bitmap: await createImageBitmap(new Blob([r.data], { type: r.mime })), info, width: r.width, height: r.height };
}

/** Draws a bitmap much smaller in halves: one big step would skip pixels and lose thin lines. */
export function shrink(source, w, h) {
  let from = source;
  let [cw, ch] = [source.width, source.height];
  while (cw / 2 > w && ch / 2 > h) {
    [cw, ch] = [Math.ceil(cw / 2), Math.ceil(ch / 2)];
    const half = canvas(cw, ch);
    half.x.drawImage(from, 0, 0, cw, ch);
    from = half.c;
  }
  const out = canvas(w, h);
  out.x.drawImage(from, 0, 0, w, h);
  return out.c;
}

/** A canvas as an element for the preview of a panel. */
export function shown(kit, c, label, css = {}) {
  const el = kit.h("canvas", { role: "img", "aria-label": label, style: css });
  el.width = c.width;
  el.height = c.height;
  el.getContext("2d").drawImage(c, 0, 0);
  return el;
}
