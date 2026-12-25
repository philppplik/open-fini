// Presentation app: icons from the asset sources and picture or video backgrounds. Loaded when first used.
//
//   iconDialog(view)                              search the sources the person switched on (docs/assets.md), place one
//   insertIcon(view, item) → id                   one-color icons become a shape with the deck's accent color, others
//                                                 (and icons drawn with strokes) a picture
//   setBackgroundPicture(view, bytes, name)       setBackgroundVideo(view, bytes, name)
import { h } from "../../core/util.js";
import { t } from "../../i18n/index.js";
import { openDialog } from "../toolkit/ui.js";
import * as M from "./model.js";

const VIDEO_MAX = 100 * 1024 * 1024;

/** The filled outlines of an SVG as one path in a w×h box, or null when it needs strokes or more than one color. */
async function svgPath(svg) {
  const [{ importSVG }, { pathToData }, { mul }] = await Promise.all([import("../../engine/vector/svg-import.js"), import("../../engine/vector/path.js"), import("../../core/math.js")]);
  const { root, width, height } = importSVG(svg);
  const parts = [];
  const colors = new Set();
  let plain = true;
  const walk = (n, m) => {
    if (n.type === "group") return n.children.forEach((c) => walk(c, mul(m, n.m)));
    if (n.stroke?.width && n.stroke.paint !== null) plain = false;
    if (!n.path) return void (plain = false);
    if (n.fill?.type === "solid") colors.add(n.fill.color);
    else plain = false;
    parts.push(...pathToData(n.path, mul(m, n.m)));
  };
  for (const c of root.children) walk(c, root.m);
  if (!plain || !parts.length || colors.size > 1) return null;
  const r = (v) => Math.round(v * 100) / 100;
  return { d: parts.map(([c, ...a]) => c + a.map(r).join(" ")).join(""), w: width || root.w, h: height || root.h };
}

export async function insertIcon(view, item) {
  const { assetSources } = await import("../../assets/sources.js");
  const color = view.deck.theme.accent;
  const asset = await assetSources(view.app).asset(item, { color });
  const k = 120 / Math.max(asset.width, asset.height);
  const w = Math.round(asset.width * k), hh = Math.round(asset.height * k);
  const at = view.freeSpot(w, hh);
  const path = await svgPath(asset.svg).catch(() => null);
  const shape = path && M.normElement({ type: "shape", shape: "path", path: { ...path, w: path.w || asset.width, h: path.h || asset.height } });
  if (shape?.shape === "path") return view.insertElement("Insert Icon", { type: "shape", shape: "path", path: shape.path, ...at, w, h: hh, fill: color });
  const m = M.addMedia(view.deck, { bytes: new TextEncoder().encode(asset.svg), mime: "image/svg+xml", name: item.name, w: asset.width, h: asset.height });
  const r = M.addElement(m.deck, view.slide.id, { type: "image", media: m.id, ...at, w, h: hh });
  view.commit("Insert Icon", r.deck);
  view.select([r.id]);
  return r.id;
}

export async function iconDialog(view) {
  const { assetSources, describeItem } = await import("../../assets/sources.js");
  const sources = assetSources(view.app);
  const search = h("sl-input", { type: "search", placeholder: t("Search icons"), "aria-label": t("Search icons"), autofocus: true });
  const grid = h("div.of-sl-icons", { role: "group", "aria-label": t("Icons") });
  const note = h("p.of-hint", { role: "status" });
  let ctl = null;
  let close = () => {};
  const run = async () => {
    ctl?.abort();
    const mine = (ctl = new AbortController());
    await sources.ready;
    const groups = await sources.search({ query: (search.value || "").trim(), limit: 60, signal: mine.signal }).catch(() => null);
    if (!groups || mine.signal.aborted) return;
    const items = groups.flatMap((g) => g.items).filter((i) => !i.local).slice(0, 180);
    // one-colored icons in the text color of the dialog
    const ink = `#${(getComputedStyle(grid).color.match(/\d+/g) || [0, 0, 0]).slice(0, 3).map((v) => Number(v).toString(16).padStart(2, "0")).join("")}`;
    grid.replaceChildren(...items.map((item) => {
      const b = h("button.of-tk-btn", { type: "button", "aria-label": describeItem(item), "data-tip": item.name });
      sources.asset(item, { color: ink, signal: mine.signal }).then((a) => {
        const svg = document.importNode(new DOMParser().parseFromString(a.svg, "image/svg+xml").documentElement, true);
        svg.setAttribute("width", "24");
        svg.setAttribute("height", "24");
        svg.setAttribute("aria-hidden", "true");
        b.append(svg);
      }, () => b.remove());
      b.addEventListener("click", () => {
        close();
        insertIcon(view, item).catch((e) => view.app.toast(e.message, "danger", 6000));
      });
      return b;
    }));
    note.textContent = items.length ? t("More sources can be switched on in the Assets panel.") : t("Nothing found.");
  };
  let timer = 0;
  search.addEventListener("sl-input", () => {
    clearTimeout(timer);
    timer = setTimeout(run, 200);
  });
  ({ close } = openDialog({ title: t("Insert icon"), body: h("div.of-oform", search, grid, note), width: 520, buttons: [{ label: t("Cancel"), onClick: (c) => c() }] }));
  run();
}

const setBackground = (view, deck, background) => view.commit("Slide Background", M.updateSlide(deck, view.slide.id, { background }));

export async function setBackgroundPicture(view, bytes, name) {
  const { sniffImage, imageSize } = await import("../../engine/office/media.js");
  const mime = sniffImage(bytes, name);
  if (!mime) return view.app.toast(t("“{name}” is not a picture OpenFini can place.", { name }), "warning");
  const sz = imageSize(bytes, mime) || {};
  const m = M.addMedia(view.deck, { bytes, mime, name, w: sz.w, h: sz.h });
  setBackground(view, m.deck, { media: m.id });
}

/** A silent, repeating video behind the slide. Its first picture stands in wherever a video cannot play. */
export async function setBackgroundVideo(view, bytes, name) {
  const mime = /\.webm$/i.test(name) ? "video/webm" : "video/mp4";
  if (bytes.length > VIDEO_MAX) return view.app.toast(t("This video is larger than {n} MB. Shorten or compress it first.", { n: 100 }), "warning", 6000);
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  try {
    const { still, w, h: hh } = await firstPicture(url);
    let m = M.addMedia(view.deck, { bytes: still, mime: "image/jpeg", name: `${name}.jpg`, w, h: hh });
    const media = m.id;
    m = M.addMedia(m.deck, { bytes, mime, name, w, h: hh });
    setBackground(view, m.deck, { media, video: m.id });
  } catch {
    view.app.toast(t("“{name}” is not a video this computer can play.", { name }), "warning", 6000);
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function firstPicture(url) {
  const v = h("video", { muted: true, playsInline: true, preload: "auto", src: url });
  await new Promise((ok, no) => {
    v.addEventListener("loadeddata", ok, { once: true });
    v.addEventListener("error", no, { once: true });
    setTimeout(no, 15000);
  });
  const c = document.createElement("canvas");
  c.width = v.videoWidth;
  c.height = v.videoHeight;
  c.getContext("2d").drawImage(v, 0, 0);
  const blob = await new Promise((ok) => c.toBlob(ok, "image/jpeg", 0.88));
  return { still: new Uint8Array(await blob.arrayBuffer()), w: c.width, h: c.height };
}
