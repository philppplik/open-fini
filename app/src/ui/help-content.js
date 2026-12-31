// One-line explanations used by tooltips (second line) and by the "What's this?" mode (Shift+F1).
// Pure data plus a resolver; loaded on demand.

import { t, N_, tm } from "../i18n/index.js";
import { STUDIOS } from "../studios/registry.js";
export const TOOL_HELP = {
  table: N_("Draw a table frame, then choose rows and columns. Double-click a cell to write in it."),
  chart: N_("Draw a chart frame and enter the numbers in the Data panel. The chart follows them."),
  move: N_("Select, move, scale and rotate layers. Drag a box to select several; hold Shift to add to the selection."),
  node: N_("Edit the points and handles of a path. Click a point to select it; drag handles to reshape curves."),
  pen: N_("Draw precise paths: click for corners, click and drag for smooth curves. Click the first point to close."),
  pencil: N_("Draw freehand and let OpenFini smooth the stroke into a clean path."),
  rect: N_("Draw rectangles and squares (hold Shift). Drag the corner handles to round them."),
  ellipse: N_("Draw ellipses and circles (hold Shift for a circle)."),
  polygon: N_("Draw regular polygons. Change the number of sides in the context bar."),
  star: N_("Draw stars. Change the points and inner radius in the context bar."),
  shapes: N_("Insert ready-made shapes such as arrows, speech bubbles and hearts."),
  line: N_("Draw straight lines. Hold Shift to snap to 15 degree steps."),
  text: N_("Click the canvas and type. Artistic text stays a single line you can scale like a shape."),
  "frame-text": N_("Drag a text frame for body copy that wraps, flows between linked frames and hyphenates."),
  "image-frame": N_("Drag a frame and place a picture in it. The picture can be panned and scaled inside the frame."),
  gradient: N_("Drag across a shape to fill it with a gradient; edit stops on the canvas or in the Appearance panel."),
  fill: N_("Click to fill a shape or, in Pixel, a region of similar color."),
  eyedropper: N_("Click anywhere to pick a color. Alt-click picks the background color."),
  crop: N_("Crop the image. Drag the handles, drag outside the box to straighten, press O to cycle composition guides and Enter to apply."),
  "transform-3d": N_("Tilt the layer or the selected pixels in 3D, skew it, or drag the corner and grid handles; press Enter to apply."),
  "perspective-crop": N_("Drag the four corners onto the corners of a tilted rectangle, then press Enter to straighten it."),
  "magic-eraser": N_("Click to erase every pixel of a similar color from the layer. Tolerance and contiguous are in the context bar."),
  slice: N_("Draw export slices around parts of the page to export them as separate files."),
  hand: N_("Pan the canvas. Hold Space with any tool for a temporary hand."),
  zoom: N_("Click to zoom in, Alt-click to zoom out, or drag to zoom into an area."),
  marquee: N_("Select a rectangular area of pixels. Hold Shift for a square."),
  "marquee-ellipse": N_("Select an elliptical area of pixels. Hold Shift for a circle."),
  lasso: N_("Draw a freehand selection around anything."),
  "poly-lasso": N_("Click to make a selection with straight edges; double-click to close it."),
  wand: N_("Click to select all neighboring pixels of a similar color. Tolerance is in the context bar."),
  "color-range": N_("Select every pixel in the image that matches a sampled color."),
  brush: N_("Paint with a soft or hard brush. [ and ] change the size; pen pressure is supported."),
  "pixel-pencil": N_("Draw hard-edged pixels with no anti-aliasing, for pixel art."),
  eraser: N_("Erase pixels from the active pixel layer."),
  clone: "Alt-click a source area, then paint to copy it somewhere else.",
  heal: N_("Like Clone Stamp, but blends texture into the surrounding light and color."),
  "spot-heal": N_("Click or paint over a blemish and it is repaired from the surroundings."),
  patch: N_("Draw around a flaw, then drag the selection to a clean area: its texture replaces the flaw and blends in."),
  "object-eraser": N_("Paint over an object or person and it is removed and filled from the surroundings."),
  redeye: N_("Click an eye with red-eye to restore a natural pupil."),
  smudge: N_("Drag to smear pixels as if the paint were wet."),
  blur: N_("Paint to soften an area locally."),
  sharpen: N_("Paint to bring out detail locally."),
  dodge: N_("Paint to lighten areas of the image."),
  burn: N_("Paint to darken areas of the image."),
  sponge: N_("Paint to increase or decrease color saturation locally."),
  liquify: N_("Push, pull and twirl pixels to reshape them."),
};

export const PANEL_HELP = {
  Layers: N_("Every object in the document, top to bottom. Drag to reorder; click the eye or lock to hide or protect a layer."),
  Appearance: N_("Fill, stroke, opacity, blend mode and effects of the selected object."),
  Transform: N_("Exact position, size, rotation and skew of the selection."),
  Color: N_("Pick colors with sliders or the spectrum; swatches keep favorites."),
  History: N_("Every step you took. Click a step to go back to it; your later steps stay until you do something new."),
  Navigator: N_("A small overview of the page. Drag the box to move around the canvas."),
  Type: N_("Font, size, spacing and alignment of the selected text."),
  Brush: N_("Size, hardness, opacity and flow of the paint tools."),
  Adjust: "Non-destructive adjustments such as curves, levels and hue/saturation.",
  Histogram: N_("The distribution of tones in the image, for judging exposure."),
  Style: N_("CSS properties of the selected element, grouped by topic."),
  Settings: N_("Attributes, links and element-specific options of the selected element."),
  Pages: N_("All pages and master pages; drag to reorder, double-click to open."),
  Styles: N_("Reusable text styles: change one style and every use updates."),
};

export const STUDIO_HELP = {
  vector: N_("Draw logos, icons and illustrations from curves, shapes and type. Everything stays sharp at any size."),
  pixel: N_("Edit photos and paint with layers, selections, masks and adjustments."),
  layout: N_("Set pages with text frames that flow, styles, master pages and print output."),
  code: N_("Build a website with an HTML, CSS and JavaScript editor and a visual designer on a live preview."),
  office: N_("Write documents, calculate in spreadsheets, build presentations and sketch on whiteboards."),
  scene: N_("Cut videos and animate titles, pictures and shapes on a timeline."),
  proto: N_("Design apps and websites screen by screen and click through them like the real thing."),
  world: N_("Build scenes in 3D from objects, materials, light and cameras."),
  sound: N_("Arrange music, voice and sounds on tracks and mix them."),
  vibe: N_("Describe what you want and an AI assistant builds it with the same tools you have. Needs an AI connection you add yourself."),
};

/** Areas of the interface: [selector, title, text]. The first match walking up from the clicked element wins. */
export const AREA_HELP = [
  [".of-brand", "Application menu", N_("Settings, Save All, keyboard shortcuts, documentation and the About box.")],
  [".of-menubar", "Menu bar", N_("Every command of the current studio, with its shortcut. Press Ctrl+K to search them all.")],
  [".of-studios", "Studio switcher", N_("Each studio brings its own tools and panels. Alt+1, Alt+2 and so on open them in this order; More holds the rest.")],
  [".of-export-btn", "Export", "Save the page, a selection, slices or a whole website as PNG, JPEG, WebP, SVG, PDF and more."],
  [".of-doctabs", "Documents", N_("Your open documents. Click to switch, the dot marks unsaved changes, the plus makes a new one.")],
  [".of-contextbar", "Context bar", N_("Options for the active tool or the selected object.")],
  [".of-toolbox", "Toolbox", N_("Pick a tool. A small triangle marks a group: press and hold or right-click to see the others.")],
  [".of-dock", "Panels", N_("Layers, color, history and more for the current studio. Click a tab to switch panels; drag a tab to dock, group or float it, and save the arrangement in Window ▸ Workspace.")],
  [".of-status", "Status bar", N_("Zoom, cursor position and messages.")],
  [".of-wl", N_("Welcome window"), N_("Choose what you want to make: a template, an empty document of any size, or a file you worked on. It closes when something opens; the OpenFini menu brings it back.")],
  [".of-bare", N_("Empty workspace"), N_("Nothing is open. Open the welcome window or a file, or drop a file here.")],
  [".of-dockhost--left", N_("Code studio sidebar"), N_("Explorer, elements to insert, the page outline and assets.")],
  [".of-vibe", "Vibe Studio", N_("Chat with the assistant on the left; canvas, models, tools and skills on the right.")],
  [".of-canvasarea", "Canvas", N_("Your page. Scroll to pan, Ctrl+scroll to zoom, hold Space to drag. Right-click for more commands.")],
];

/** PANEL_HELP is keyed by the English titles; the tabs show translated ones. */
const panelHelp = (name) => PANEL_HELP[name] ?? PANEL_HELP[Object.keys(PANEL_HELP).find((k) => t(k) === name)];

/** What's this? for an element: {title, text, shortcut?} or null. */
export function describeElement(el, app) {
  if (!el?.closest) return null;
  const tool = el.closest("[data-tool]");
  if (tool) {
    const id = tool.dataset.tool;
    const C = app?.toolClasses?.get(id);
    return { title: C?.label ? t(C.label) : id, text: tm(TOOL_HELP[id]) || t("A tool for the current studio."), shortcut: C?.shortcut };
  }
  const studio = el.closest(".of-studio[data-studio]");
  if (studio) return { title: t("{name} Studio", { name: studio.textContent.trim() }), text: tm(STUDIO_HELP[studio.dataset.studio] || STUDIOS[studio.dataset.studio]?.blurb), shortcut: studio.getAttribute("data-shortcut") };
  const tab = el.closest(".of-dock__tab");
  if (tab) {
    const name = tab.getAttribute("aria-label");
    return { title: t("{name} panel", { name }), text: tm(panelHelp(name)) || t("A panel of the current studio.") };
  }
  const own = el.closest("[data-help]");
  if (own) return { title: own.getAttribute("data-help-title") || own.getAttribute("aria-label") || "", text: own.getAttribute("data-help") };
  const tip = el.closest("[data-tip]");
  for (const [sel, title, text] of AREA_HELP) {
    const hit = el.closest(sel);
    if (hit) {
      if (tip && tip !== hit && hit.contains(tip)) return { title: tip.getAttribute("aria-label") || tip.getAttribute("data-tip"), text: t("Part of the {title}. {text}", { title, text }), shortcut: tip.getAttribute("data-shortcut") };
      return { title, text };
    }
  }
  if (tip) return { title: tip.getAttribute("data-tip"), text: "", shortcut: tip.getAttribute("data-shortcut") };
  return null;
}

/** Second tooltip line for tools, panels and studios (null elsewhere). */
export function tipDescription(el) {
  const tool = el.closest?.("[data-tool]");
  if (tool) return tm(TOOL_HELP[tool.dataset.tool]) || null;
  const tab = el.closest?.(".of-dock__tab");
  if (tab) return tm(panelHelp(tab.getAttribute("aria-label"))) || null;
  return el.getAttribute?.("data-tip-desc") || null;
}
