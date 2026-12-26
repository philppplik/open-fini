// Vibe tools of the Presentation app (Office Suite kind "slides", docs/office-slides.md ▸ Vibe). They work on the
// active deck and refuse other documents; every edit is one undoable step (commitOffice "Vibe: …"). Slides are
// addressed by 1-based number (as the user sees them) or by id; elements by placeholder role or id from
// slides_describe. Creating decks is office_new (kind "slides"), exporting is office_export.
import { tool, S, withPlainText } from "./helpers.js";
import { commitOffice } from "../../core/office.js";
import * as M from "../../office/slides/model.js";
import * as O from "../../office/slides/objects.js";
import * as A from "../../office/slides/anim.js";
import { DASHES, ENDS, MASKS, inkOn } from "../../office/slides/look.js";
import { COLOR_SETS, FONT_PAIRS, applyColors, applyFonts, suggest, textSize } from "../../office/slides/suggest.js";

const LAYOUT_IDS = M.LAYOUTS.map((l) => l.id);
const PH = ["title", "subtitle", "body", "body2"];
const SHADOWS = { none: null, soft: { x: 0, y: 6, blur: 18, alpha: 0.22 }, strong: { x: 0, y: 12, blur: 32, alpha: 0.4 } };
const HEX = /^#[0-9a-f]{6}$/i;
const COLORS = { type: "array", items: { type: "string" }, minItems: 2, maxItems: 6, description: "Gradient: 2 to 6 colors #rrggbb, evenly spread" };
const ANGLE = S.num("Gradient direction in degrees: 0 left to right, 90 top to bottom (default 90)");
function gradientOf(colors, angle = 90, radial = false) {
  const bad = colors.find((c) => !HEX.test(c));
  if (bad || colors.length < 2) throw new Error(`gradient needs 2 to 6 colors like #1d4ed8${bad ? `; “${bad}” is none` : ""}.`);
  return { type: radial ? "radial" : "linear", angle, stops: colors.map((color, i) => ({ at: i / (colors.length - 1), color })) };
}

export function slidesTools(app, ctx = {}) {
  const deckDoc = () => {
    const d = app.doc;
    if (d?.office?.kind !== "slides") throw new Error("The active document is not a presentation. Create one with office_new (kind slides) or switch to one (office_list_documents).");
    if (d.office.model?.version !== M.SLIDES_VERSION || d.office.model._raw) d.office.model = M.normalizeDeck(d.office.model);
    return d;
  };
  const slideOf = (deck, ref) => {
    const s = typeof ref === "number" || /^\d+$/.test(String(ref ?? "")) ? deck.slides[Number(ref) - 1] : M.slideById(deck, String(ref ?? ""));
    if (!s) throw new Error(`There is no slide ${ref}; the deck has ${deck.slides.length} slides (numbered from 1).`);
    return s;
  };
  const commit = (doc, label, next) => {
    commitOffice(doc, `Vibe: ${label}`, next);
    app.officeUI?.refresh?.();
  };
  const num = (deck, id) => M.slideIndex(deck, id) + 1;
  const slideArg = S.str("Slide number (1-based) or slide id");
  const box = { x: S.num("Left in px (the slide is size.w × size.h, usually 960 × 540)"), y: S.num("Top in px"), w: S.num("Width in px"), h: S.num("Height in px") };

  /** Text of a model for a box: marks become formats, "- " in a box with bullets becomes a level. */
  const boxText = async (raw, role, box) => {
    const { aiLines } = await import("../../engine/office/ai-text.js");
    const title = role === "title" || role === "subtitle";
    const r = aiLines(raw, { bullets: box?.style?.bullets || /^body/.test(role || "") ? "level" : "dot" });
    if (r.changed && (r.spans.length || r.levels.length || !/^\t/m.test(r.text))) return { text: r.text, levels: r.levels, ...(title ? {} : { spans: r.spans }) };
    return M.textWithLevels(raw);
  };

  return withPlainText([
    tool("slides_describe", "Describes the active presentation: size, theme, and per slide its number, id, layout, title, elements (id, type, placeholder, box [x, y, w, h], text) and speaker notes, plus footer and master info. Call this before editing.", { slide: S.str("Only this slide (number or id), or @master for the master graphics, footer and edited layouts; default all") }, [], ({ slide } = {}) => {
      const deck = deckDoc().office.model;
      const d = M.describeDeck(deck, { full: true });
      if (slide != null) d.slides = d.slides.filter((s) => s.id === slideOf(deck, slide).id);
      if (slide === M.MASTER_ID) return { master: deck.master, layouts: deck.layouts };
      return { ...d, layouts: LAYOUT_IDS, themes: M.THEMES.map((t) => t.id), colorSets: COLOR_SETS.map((c) => c.id), fontPairs: FONT_PAIRS.map((f) => f.id), designs: Object.keys(M.DESIGNS) };
    }, { readOnly: true }),

    tool("slides_add_slide", "Adds a slide with a layout and optional placeholder texts. Body text: one bullet per line.", {
      layout: S.str("Layout", { enum: LAYOUT_IDS }),
      after: S.str("Insert after this slide (number or id); default at the end"),
      title: S.str("Title text"), subtitle: S.str("Subtitle text (title and section layouts)"), body: S.str("Body text; lines become bullets"), body2: S.str("Right column text (two-content layout)"),
    }, [], async ({ layout = "title-content", after, title, subtitle, body, body2 } = {}) => {
      const doc = deckDoc();
      const deck = doc.office.model;
      const r = M.addSlide(deck, { layout, after: after != null ? slideOf(deck, after).id : null, text: {} });
      for (const [role, raw] of Object.entries({ title, subtitle, body, body2 })) {
        const el = raw == null || raw === "" ? null : M.slideById(r.deck, r.id).elements.find((e) => e.ph === role);
        if (el) r.deck = M.updateElements(r.deck, r.id, [el.id], await boxText(raw, role, el));
      }
      commit(doc, "Add Slide", r.deck);
      return { ok: true, slide: num(r.deck, r.id), id: r.id };
    }),

    tool("slides_delete", "Deletes slides from the active presentation (at least one slide always remains).", { slides: { type: "array", items: { type: "string" }, minItems: 1, description: "Slide numbers or ids" } }, ["slides"], ({ slides }) => {
      const doc = deckDoc();
      const deck = doc.office.model;
      const ids = slides.map((r) => slideOf(deck, r).id);
      commit(doc, "Delete Slides", M.deleteSlides(deck, ids));
      return { ok: true, deleted: ids.length, slideCount: doc.office.model.slides.length };
    }),

    tool("slides_set_text", "Sets the text of a placeholder (title, subtitle, body, body2) or of an element by id. Missing placeholders are added in the layout position. Sub-bullets: start a line with one tab per list level (\\t\\t = level 2) or pass levels. Watch out: levels count paragraphs (lines), 0 = top level, at most 8.", {
      slide: slideArg, placeholder: S.str("Placeholder role", { enum: PH }), element: S.str("Element id from slides_describe (instead of placeholder)"), text: S.str("New text; \\n separates paragraphs, leading tabs set the list level"),
      levels: { type: "array", items: { type: "number" }, description: "List level (0-8) per paragraph, instead of leading tabs" },
    }, ["slide", "text"], async ({ slide, placeholder, element, text: raw, levels: given }) => {
      const doc = deckDoc();
      let deck = doc.office.model;
      const s = slideOf(deck, slide);
      let el = element ? s.elements.find((e) => e.id === element) : s.elements.find((e) => e.ph === (placeholder || "title"));
      if (element && !el) throw new Error(`Slide ${num(deck, s.id)} has no element ${element}.`);
      if (el && typeof el.text !== "string") throw new Error(`Element ${el.id} is a ${el.type} and has no text.`);
      const content = await boxText(raw, el ? el.ph : placeholder || "title", el);
      if (Array.isArray(given)) content.levels = given;
      if (!el) {
        const role = placeholder || "title";
        const proto = M.layoutElements(M.LAYOUTS.find((l) => l.ph.some((p) => p[0] === role))?.id || "title-content", deck.size).find((e) => e.ph === role) || { type: "text", x: 60, y: 60, w: 400, h: 80 };
        const r = M.addElement(deck, s.id, { ...proto, ph: role, ...content });
        commit(doc, "Set Text", r.deck);
        return { ok: true, element: r.id, added: true };
      }
      deck = M.updateElements(deck, s.id, [el.id], content);
      commit(doc, "Set Text", deck);
      return { ok: true, element: el.id };
    }),

    tool("slides_add_shape", "Adds a shape or a text box to a slide. shape \"textbox\" makes a text box without outline.", {
      slide: slideArg, shape: S.str("Shape", { enum: ["textbox", ...M.SHAPES] }), ...box,
      fill: S.str("Fill color #rrggbb (none for transparent)"), stroke: S.str("Outline color #rrggbb"), text: S.str("Text inside"),
      size: S.num("Font size in points (default: as large as fits into the shape)"), color: S.str("Text color #rrggbb"), bold: S.bool("Bold text"), align: S.str("Text alignment", { enum: ["left", "center", "right"] }), rotation: S.num("Rotation in degrees, clockwise"),
    }, ["slide", "shape"], async (a) => {
      const doc = deckDoc();
      const deck = doc.office.model;
      const s = slideOf(deck, a.slide);
      const isText = a.shape === "textbox";
      const size = a.size ?? (!isText && a.text && a.shape !== "line" ? textSize(String(a.text).split("\n"), { w: (a.w ?? 200) * 0.8, h: (a.h ?? 120) * 0.7 }, 48) : undefined);
      const style = Object.fromEntries(Object.entries({ size, color: a.color, bold: a.bold, align: a.align ?? (isText ? undefined : "center"), valign: isText ? undefined : "middle" }).filter(([, v]) => v !== undefined));
      const r = M.addElement(deck, s.id, { type: isText ? "text" : "shape", shape: isText ? undefined : a.shape, x: a.x ?? deck.size.w / 2 - 100, y: a.y ?? deck.size.h / 2 - 60, w: a.w ?? 200, h: a.h ?? (a.shape === "line" ? 0 : 120), rot: a.rotation || 0, fill: a.fill === "none" ? null : a.fill ?? (isText ? null : deck.theme.accent), stroke: a.stroke ?? (isText ? null : undefined), ...(await boxText(a.text || "")), style });
      commit(doc, isText ? "Add Text Box" : "Add Shape", r.deck);
      return { ok: true, element: r.id };
    }),

    tool("slides_edit_elements", "Changes objects that are already on a slide: place, size, rotation, colors, gradient, transparency, shadow, outline, shape, picture mask, order, alignment, spacing, groups, or deletes them. Everything passed applies to every object in elements, as one undo step. Use it to refine a slide instead of deleting and adding objects again. For text use slides_set_text and slides_format_text, for movement slides_animate.", {
      slide: slideArg, elements: { type: "array", items: { type: "string" }, minItems: 1, description: "Element ids or placeholder roles from slides_describe" }, ...box, rotation: S.num("Degrees, clockwise"),
      fill: S.str("Fill color #rrggbb, or none"), gradient: COLORS, angle: ANGLE, radial: S.bool("Gradient from the middle outwards"),
      opacity: S.num("0 (invisible) to 1", { minimum: 0, maximum: 1 }), shadow: S.str("Shadow", { enum: Object.keys(SHADOWS) }),
      stroke: S.str("Outline color #rrggbb, or none"), strokeWidth: S.num("Outline width in px"), dash: S.str("Outline style", { enum: ["solid", ...DASHES] }), arrows: S.str("Arrowheads of a line", { enum: ["none", ...ENDS] }),
      shape: S.str("Turn a shape into another one", { enum: M.SHAPES.filter((s) => s !== "path") }), mask: S.str("Cut a picture to this shape", { enum: ["none", ...MASKS] }),
      order: S.str("Stacking order", { enum: ["front", "forward", "backward", "back"] }), align: S.str("Align the objects with each other; a single one with the slide", { enum: ["left", "center", "right", "top", "middle", "bottom"] }), distribute: S.str("Equal gaps between three or more objects", { enum: ["horizontal", "vertical"] }),
      group: S.str("group makes one unit of the objects, ungroup takes it apart", { enum: ["group", "ungroup"] }), remove: S.bool("Delete the objects"),
    }, ["slide", "elements"], (a) => {
      const doc = deckDoc();
      let deck = doc.office.model;
      const s = slideOf(deck, a.slide);
      const ids = a.elements.map((ref) => {
        const e = s.elements.find((x) => x.id === ref) || s.elements.find((x) => x.ph === ref);
        if (!e) throw new Error(`Slide ${num(deck, s.id)} has no element “${ref}”. It has: ${s.elements.map((x) => x.ph || x.id).join(", ") || "none"}.`);
        return e.id;
      });
      if (a.remove) {
        commit(doc, "Delete Objects", M.deleteElements(deck, s.id, ids));
        return { ok: true, deleted: ids.length };
      }
      const color = (v, name) => {
        if (v === "none") return null;
        if (!HEX.test(v)) throw new Error(`${name} must be a color like #1d4ed8, or none.`);
        return v;
      };
      const patch = {};
      for (const k of ["x", "y", "w", "h", "opacity", "strokeWidth", "shape"]) if (a[k] !== undefined) patch[k] = a[k];
      if (a.rotation !== undefined) patch.rot = a.rotation;
      if (a.fill !== undefined) Object.assign(patch, { fill: color(a.fill, "fill"), gradient: null });
      if (a.gradient) patch.gradient = gradientOf(a.gradient, a.angle, a.radial);
      if (a.shadow) patch.shadow = SHADOWS[a.shadow];
      if (a.stroke !== undefined) patch.stroke = color(a.stroke, "stroke");
      if (a.dash) patch.dash = a.dash === "solid" ? null : a.dash;
      if (a.arrows) patch.ends = a.arrows === "none" ? null : a.arrows;
      if (a.mask) patch.mask = a.mask === "none" ? null : a.mask;
      if (!Object.keys(patch).length && !a.order && !a.align && !a.distribute && !a.group) throw new Error("Nothing to change: pass at least one property besides slide and elements.");
      if (Object.keys(patch).length) deck = M.updateElements(deck, s.id, ids, (e) => ({ ...patch, ...(patch.stroke && !e.strokeWidth && !patch.strokeWidth ? { strokeWidth: 2 } : {}) }));
      if (a.align) deck = O.align(deck, s.id, ids, a.align);
      if (a.distribute) deck = O.distribute(deck, s.id, ids, a.distribute);
      if (a.order) deck = M.arrange(deck, s.id, ids, a.order);
      if (a.group === "group") deck = O.group(deck, s.id, ids).deck;
      if (a.group === "ungroup") deck = O.ungroup(deck, s.id, ids);
      commit(doc, "Edit Objects", deck);
      return { ok: true, elements: M.slideById(deck, s.id).elements.filter((e) => ids.includes(e.id)).map((e) => ({ id: e.id, box: [e.x, e.y, e.w, e.h].map(Math.round), ...(e.group ? { group: e.group } : {}) })) };
    }),

    tool("slides_suggest_layout", "Designs a slide from its present content: without apply it lists the arrangements that fit (cards, numbered steps, picture beside or behind the text, color panel, large statement); with apply it uses one. The words stay the same and stay editable. Best way to make a plain bullet slide look designed; vary the arrangement from slide to slide.", {
      slide: slideArg, apply: S.str("Id of an arrangement from the list"),
    }, ["slide"], ({ slide, apply }) => {
      const doc = deckDoc();
      const deck = doc.office.model;
      const s = slideOf(deck, slide);
      const ideas = suggest(deck, s.id);
      const list = ideas.map((x) => ({ id: x.id, name: x.name }));
      if (!apply) return { suggestions: list };
      const pick = ideas.find((x) => x.id === apply);
      if (!pick) throw new Error(`“${apply}” does not fit this slide. Fitting: ${list.map((x) => x.id).join(", ") || "none, the slide has no text yet"}.`);
      commit(doc, "Layout Suggestion", M.updateSlide(deck, s.id, { elements: pick.slide.elements, background: pick.slide.background }));
      return { ok: true, applied: apply };
    }),

    tool("slides_set_look", "Changes the colors or fonts of the whole deck, or the background of slides. colors and fonts are ready-made sets (ids in slides_describe: colorSets, fontPairs) and leave the arrangement alone; slides_apply_design also replaces the master graphics.", {
      colors: S.str("Color set", { enum: COLOR_SETS.map((c) => c.id) }), fonts: S.str("Pair of heading and body font", { enum: FONT_PAIRS.map((f) => f.id) }),
      slide: S.str("Background: slide number or id, or all"), background: S.str("Background color #rrggbb, or theme for the theme's color"), gradient: COLORS, angle: ANGLE, radial: S.bool("Gradient from the middle outwards"),
    }, [], (a = {}) => {
      const doc = deckDoc();
      let deck = doc.office.model;
      if (a.colors) deck = applyColors(deck, a.colors);
      if (a.fonts) deck = applyFonts(deck, a.fonts);
      let hint = null;
      if (a.background || a.gradient) {
        if (a.slide == null) throw new Error("Pass slide (a number, an id or all) with a background.");
        if (a.background && a.background !== "theme" && !HEX.test(a.background)) throw new Error("background must be a color like #1d4ed8, or theme.");
        const background = a.gradient ? { gradient: gradientOf(a.gradient, a.angle, a.radial) } : a.background === "theme" ? null : { color: a.background };
        for (const id of a.slide === "all" ? deck.slides.map((s) => s.id) : [slideOf(deck, a.slide).id]) deck = M.updateSlide(deck, id, { background });
        const c = a.gradient?.[0] || (background ? a.background : null);
        if (c && inkOn(c) !== inkOn(deck.theme.bg)) hint = `The text color of the theme (${deck.theme.text}) may be hard to read on ${c}. Set a text color such as ${inkOn(c)} with slides_format_text.`;
      }
      if (deck === doc.office.model) throw new Error("Pass colors, fonts, or slide with background or gradient.");
      commit(doc, "Look", deck);
      return { ok: true, theme: { bg: deck.theme.bg, text: deck.theme.text, accent: deck.theme.accent, accent2: deck.theme.accent2, heading: deck.theme.heading, body: deck.theme.body }, ...(hint ? { hint } : {}) };
    }),

    tool("slides_set_sections", "Divides the deck into named sections (headings in the slide list and sorter, sections in PowerPoint). Replaces the present ones; an empty list removes them all.", {
      sections: { type: "array", maxItems: 100, description: "The sections in order, each with its first slide", items: { type: "object", additionalProperties: false, required: ["slide", "name"], properties: { slide: S.str("First slide of the section (number or id)"), name: S.str("Name") } } },
    }, ["sections"], ({ sections }) => {
      const doc = deckDoc();
      let deck = doc.office.model;
      const names = new Map(sections.map((x) => [slideOf(deck, x.slide).id, x.name]));
      for (const s of deck.slides) if ((s.section || "") !== (names.get(s.id) || "")) deck = M.updateSlide(deck, s.id, { section: names.get(s.id) || null });
      commit(doc, "Sections", deck);
      return { ok: true, sections: M.sectionsOf(deck).filter((x) => x.name).map((x) => ({ name: x.name, from: x.start + 1, slides: x.slides.length })) };
    }),

    tool("slides_add_image", "Adds a picture to a slide from a file attached in this chat (attachment name) or a data: URI (PNG, JPEG, GIF, SVG, WebP).", {
      slide: slideArg, attachment: S.str("Name of an attached image"), data_uri: S.str("data:image/...;base64,... image"), ...box,
    }, ["slide"], async (a) => {
      const doc = deckDoc();
      let bytes = null;
      let name = "image";
      if (a.attachment) {
        const f = (ctx.attachments?.() || []).find((x) => x.name === a.attachment) || (ctx.attachments?.() || []).find((x) => x.name.toLowerCase().includes(String(a.attachment).toLowerCase()));
        if (!f) throw new Error(`No attached file matches "${a.attachment}". Use list_attachments.`);
        bytes = new Uint8Array(await f.file.arrayBuffer());
        name = f.name;
      } else if (a.data_uri) {
        const m = /^data:[^;,]+;base64,(.+)$/s.exec(a.data_uri);
        if (!m) throw new Error("data_uri must be a base64 data: URI.");
        bytes = Uint8Array.from(atob(m[1]), (c) => c.charCodeAt(0));
      } else throw new Error("Pass attachment or data_uri.");
      const { sniffImage, imageSize } = await import("../../engine/office/media.js");
      const mime = sniffImage(bytes, name);
      if (!mime) throw new Error("That is not a PNG, JPEG, GIF, SVG or WebP image.");
      const deck = doc.office.model;
      const s = slideOf(deck, a.slide);
      const sz = imageSize(bytes, mime) || { w: 400, h: 300 };
      const fit = Math.min(1, (deck.size.w * 0.6) / (sz.w || 1), (deck.size.h * 0.6) / (sz.h || 1));
      const w = a.w ?? Math.round((sz.w || 400) * fit);
      const h = a.h ?? Math.round((sz.h || 300) * (a.w ? a.w / (sz.w || 1) : fit));
      const media = M.addMedia(deck, { bytes, mime, name, w: sz.w, h: sz.h });
      const r = M.addElement(media.deck, s.id, { type: "image", media: media.id, x: a.x ?? Math.round((deck.size.w - w) / 2), y: a.y ?? Math.round((deck.size.h - h) / 2), w, h });
      commit(doc, "Add Image", r.deck);
      return { ok: true, element: r.id };
    }),

    tool("slides_apply_layout", "Applies a layout to a slide: placeholders move to the layout's boxes and keep their text; other elements stay.", { slide: slideArg, layout: S.str("Layout", { enum: LAYOUT_IDS }) }, ["slide", "layout"], ({ slide, layout }) => {
      const doc = deckDoc();
      const deck = doc.office.model;
      commit(doc, "Apply Layout", M.applyLayout(deck, slideOf(deck, slide).id, layout));
      return { ok: true };
    }),

    tool("slides_apply_theme", "Applies a theme (background, text and accent colors, heading and body fonts) to the whole deck. Optional overrides change single colors or fonts.", {
      theme: S.str("Theme", { enum: M.THEMES.map((t) => t.id) }), bg: S.str("Background color #rrggbb"), text: S.str("Text color #rrggbb"), accent: S.str("Accent color #rrggbb"), heading: S.str("Heading font"), body: S.str("Body font"),
    }, ["theme"], ({ theme, ...over }) => {
      const doc = deckDoc();
      commit(doc, "Apply Theme", M.applyTheme(doc.office.model, theme, Object.fromEntries(Object.entries(over).filter(([, v]) => v))));
      return { ok: true, theme };
    }),

    tool("slides_reorder", "Moves a slide to a new position (1-based).", { slide: slideArg, to: S.num("New position, 1-based", { minimum: 1 }) }, ["slide", "to"], ({ slide, to }) => {
      const doc = deckDoc();
      const deck = doc.office.model;
      const s = slideOf(deck, slide);
      commit(doc, "Move Slide", M.moveSlides(deck, [s.id], Math.round(to) - 1));
      return { ok: true, slide: num(doc.office.model, s.id) };
    }),

    tool("slides_set_notes", "Sets the speaker notes of a slide (shown in presenter view).", { slide: slideArg, notes: S.str("Notes text") }, ["slide", "notes"], ({ slide, notes }) => {
      const doc = deckDoc();
      const deck = doc.office.model;
      commit(doc, "Speaker Notes", M.updateSlide(deck, slideOf(deck, slide).id, { notes }));
      return { ok: true };
    }),

    tool("slides_format_text", "Formats part of the text in one text box (mixed formatting): bold, italic, underline, color, font or size for the characters of `match` (or start/end offsets). Pass null-like false to remove bold/italic/underline. Watch out: match is case-sensitive and formats only the given occurrence; formatting the whole box uses slides_add_shape/slides_set_text styles instead. Verify with slides_describe (spans).", {
      slide: slideArg, placeholder: S.str("Placeholder role", { enum: PH }), element: S.str("Element id (instead of placeholder)"),
      match: S.str("Exact text to format"), occurrence: S.num("Which occurrence of match (1-based, default 1)"), start: S.num("Start offset (instead of match; \\n counts as one character)"), end: S.num("End offset (exclusive)"),
      bold: S.bool("Bold"), italic: S.bool("Italic"), underline: S.bool("Underline"), color: S.str("Text color #rrggbb, or none to remove"),
      font: S.str("Font family, or none to remove"), size: S.num("Font size in points (0 removes it)"),
    }, ["slide"], ({ slide, placeholder, element, match, occurrence = 1, start, end, ...f }) => {
      const doc = deckDoc();
      const deck = doc.office.model;
      const s = slideOf(deck, slide);
      const el = element ? s.elements.find((e) => e.id === element) : s.elements.find((e) => e.ph === (placeholder || "title"));
      if (!el || typeof el.text !== "string") throw new Error(`Slide ${num(deck, s.id)} has no text element ${element || placeholder || "title"}.`);
      let a = start, b = end;
      if (match != null) {
        a = -1;
        for (let k = 0, from = 0; k < Math.max(1, occurrence); k++) {
          a = el.text.indexOf(String(match), from);
          if (a < 0) break;
          from = a + 1;
        }
        if (a < 0) throw new Error(`“${match}” does not occur ${occurrence > 1 ? `${occurrence} times ` : ""}in the text: “${el.text.slice(0, 120)}”.`);
        b = a + String(match).length;
      }
      if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) throw new Error("Pass match, or start and end offsets with end > start.");
      const patch = Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined).map(([k, v]) => [k, ((k === "color" || k === "font") && (v === "none" || v === "")) || (k === "size" && !v) ? null : v]));
      if (!Object.keys(patch).length) throw new Error("Pass at least one of bold, italic, underline, color, font or size.");
      commit(doc, "Format Text", M.formatText(deck, s.id, el.id, a, b, patch));
      return { ok: true, element: el.id, start: a, end: b, text: el.text.slice(a, b) };
    }),

    tool("slides_set_footer", "Sets the footer of every slide (master): footer text, a fixed date text or an automatic date (today, a date field in PowerPoint and Impress), slide numbers and whether title slides skip them. Watch out: this is deck-wide; autoDate wins over date; slide numbers count hidden slides too.", {
      text: S.str("Footer text (empty to remove)"), date: S.str("Fixed date or any short text shown at the left (empty to remove)"),
      autoDate: S.bool("Show today's date, updated automatically"), dateFormat: S.str("Format of the automatic date", { enum: M.DATE_FORMATS }), number: S.bool("Show slide numbers"), skipTitle: S.bool("Leave title-layout slides without footer (default true)"),
    }, [], (a = {}) => {
      const doc = deckDoc();
      const patch = Object.fromEntries(Object.entries(a).filter(([, v]) => v !== undefined));
      commit(doc, "Header and Footer", M.setFooter(doc.office.model, patch));
      return { ok: true, footer: doc.office.model.master.footer };
    }),

    tool("slides_edit_master", "Edits the slide master: graphics that appear behind every slide (logo text, accent bars, shapes). action add adds a shape or text box; remove deletes master elements by id; clear removes all; hide/show toggles master graphics on one slide. Watch out: keep master graphics small and at the edges so they do not cover placeholders; ids come from slides_describe slide \"@master\".", {
      action: S.str("What to do", { enum: ["add", "remove", "clear", "hide", "show"] }),
      shape: S.str("For add: textbox or a shape", { enum: ["textbox", ...M.SHAPES] }), ...box, fill: S.str("Fill #rrggbb"), text: S.str("Text"), size: S.num("Font size in points"), color: S.str("Text color #rrggbb"),
      ids: { type: "array", items: { type: "string" }, description: "For remove: master element ids" }, slide: S.str("For hide/show: slide number or id"),
    }, ["action"], (a) => {
      const doc = deckDoc();
      const deck = doc.office.model;
      if (a.action === "add") {
        const isText = !a.shape || a.shape === "textbox";
        const r = M.addElement(deck, M.MASTER_ID, { type: isText ? "text" : "shape", shape: isText ? undefined : a.shape, x: a.x ?? 20, y: a.y ?? 20, w: a.w ?? 160, h: a.h ?? (a.shape === "line" ? 0 : 40), fill: a.fill ?? (isText ? null : deck.theme.accent), text: a.text || "", style: Object.fromEntries(Object.entries({ size: a.size, color: a.color }).filter(([, v]) => v !== undefined)) });
        commit(doc, "Edit Master", r.deck);
        return { ok: true, element: r.id };
      }
      if (a.action === "remove") {
        commit(doc, "Edit Master", M.deleteElements(deck, M.MASTER_ID, a.ids || []));
        return { ok: true, remaining: doc.office.model.master.elements.length };
      }
      if (a.action === "clear") {
        commit(doc, "Edit Master", M.deleteElements(deck, M.MASTER_ID, deck.master.elements.map((e) => e.id)));
        return { ok: true };
      }
      const s = slideOf(deck, a.slide);
      commit(doc, "Hide Master Graphics", M.updateSlide(deck, s.id, { hideMaster: a.action === "hide" }));
      return { ok: true, slide: num(deck, s.id) };
    }),

    tool("slides_edit_layout", "Moves or resizes a placeholder of a layout (for example a wider title on every Title and content slide). Slides using the layout follow; reset restores the built-in layout. Watch out: boxes are slide px (deck size from slides_describe); placeholders that were moved by hand on a slide snap back to the layout box.", {
      layout: S.str("Layout", { enum: LAYOUT_IDS }), placeholder: S.str("Placeholder role", { enum: PH }), ...box, reset: S.bool("Restore the built-in layout instead"),
    }, ["layout"], ({ layout, placeholder, reset, ...b }) => {
      const doc = deckDoc();
      const deck = doc.office.model;
      if (reset) {
        commit(doc, "Reset Layout", M.resetLayout(deck, layout));
        return { ok: true };
      }
      const pseudo = M.slideById(deck, M.LAYOUT_PREFIX + layout);
      const el = pseudo.elements.find((e) => e.ph === placeholder);
      if (!el) throw new Error(`The layout ${layout} has no ${placeholder} placeholder. It has: ${pseudo.elements.map((e) => e.ph).join(", ") || "none"}.`);
      const patch = Object.fromEntries(["x", "y", "w", "h"].filter((k) => b[k] !== undefined).map((k) => [k, b[k]]));
      if (!Object.keys(patch).length) throw new Error("Pass x, y, w and/or h (slide px), or reset.");
      commit(doc, "Edit Layout", M.updateElements(deck, pseudo.id, [el.id], patch));
      return { ok: true, layout, placeholders: M.layoutPh(doc.office.model, layout) };
    }),

    tool("slides_apply_design", "Applies a designed look to the whole deck: theme colors and fonts plus master graphics and footer (pitch: midnight with an accent bar; report: slate with a band; lesson: warm with circles; project: aurora with a stripe; roadmap: forest with a bottom band; portfolio: paper with a thin frame). Watch out: it replaces the current master graphics; slide content stays.", { design: S.str("Design", { enum: Object.keys(M.DESIGNS) }) }, ["design"], ({ design }) => {
      const doc = deckDoc();
      commit(doc, "Apply Design", M.applyDesign(doc.office.model, design));
      return { ok: true, theme: doc.office.model.theme.id };
    }),

    tool("slides_insert_chart", "Inserts a chart built from a range of an OPEN spreadsheet (first row: series names, first column: categories; computed values). The slide keeps a copy of the data that follows the spreadsheet while both are open; slides_refresh_charts updates it on demand. PowerPoint and OpenDocument exports write it as a real chart. Watch out: name the spreadsheet exactly as office_list_documents shows it; check the range with sheet_describe first; ranges over 500 rows or 40 columns are cut.", {
      slide: slideArg, spreadsheet: S.str("Name of the open spreadsheet document"), range: S.str("A1 range, e.g. A1:C6 (default: the used range)"), sheet: S.str("Sheet name (default: active sheet)"),
      type: S.str("Chart type", { enum: M.CHART_KINDS }), title: S.str("Chart title"), ...box,
    }, ["slide", "spreadsheet"], async (a) => {
      const doc = deckDoc();
      const { chartFromSheet } = await import("../../office/slides/sheet-link.js");
      const r = await chartFromSheet(app, { spreadsheet: a.spreadsheet, sheet: a.sheet, range: a.range, type: a.type || "column", title: a.title || "" });
      const deck = doc.office.model;
      const s = slideOf(deck, a.slide);
      const { w, h } = deck.size;
      const res = M.addElement(deck, s.id, { type: "chart", x: a.x ?? Math.round(w * 0.1), y: a.y ?? Math.round(h * 0.22), w: a.w ?? Math.round(w * 0.8), h: a.h ?? Math.round(h * 0.66), chart: r.chart, source: r.source });
      commit(doc, "Insert Chart", res.deck);
      return { ok: true, element: res.id, source: r.source, categories: r.rows, series: r.chart.data.series.map((x) => x.name) };
    }),

    tool("slides_refresh_charts", "Re-reads the data of every chart in the deck from its spreadsheet (the spreadsheets must be open). Watch out: charts whose spreadsheet is closed keep their old data; the result lists them.", {}, [], async () => {
      const doc = deckDoc();
      const { refreshDeckCharts } = await import("../../office/slides/sheet-link.js");
      const r = await refreshDeckCharts(app, doc.office.model);
      if (r.updated) commit(doc, "Refresh Chart Data", r.deck);
      return { ok: true, updated: r.updated, missing: r.missing };
    }),

    tool("slides_set_transition", "Sets how a slide replaces the one before it. morph moves objects that are on both slides from place to place: duplicate a slide (slides_duplicate), move or resize its objects with slides_edit_elements and set morph on the copy.", {
      slide: S.str("Slide number (1-based) or id, or all"), type: S.str("Transition", { enum: M.TRANSITIONS }), duration: S.num("Seconds (0.1 – 5); default 0.5, morph 1"),
      direction: S.str("slide, wipe, cover: where things move to (default left)", { enum: ["left", "right", "up", "down"] }), after: S.num("Go on to the next slide by itself after this many seconds"),
    }, ["slide", "type"], ({ slide, type, duration = type === "morph" ? 1 : 0.5, direction, after }) => {
      const doc = deckDoc();
      let deck = doc.office.model;
      for (const id of slide === "all" ? deck.slides.map((s) => s.id) : [slideOf(deck, slide).id]) deck = M.updateSlide(deck, id, { transition: { type, duration, dir: direction, after } });
      commit(doc, "Transition", deck);
      return { ok: true };
    }),

    tool("slides_duplicate", "Copies a slide with everything on it and puts the copy right after it. The copied objects stay paired with the originals for the morph transition.", { slide: slideArg }, ["slide"], ({ slide }) => {
      const doc = deckDoc();
      const r = M.duplicateSlide(doc.office.model, slideOf(doc.office.model, slide).id);
      commit(doc, "Duplicate Slide", r.deck);
      return { ok: true, slide: num(r.deck, r.id), id: r.id, elements: M.slideById(r.deck, r.id).elements.map((e) => ({ id: e.id, type: e.type, ...(e.ph ? { placeholder: e.ph } : {}) })) };
    }),

    tool("slides_animate", "Sets the object animations of a slide in playing order (one undo step). Each entry: element (id or placeholder), kind in (entrance), emphasis, out (exit) or path, and an effect. start: click (default), with or after the previous one. paragraphs: true animates a text line by line, one click each. Use few, short, consistent animations. slides_describe lists the existing ones.", {
      slide: slideArg,
      animations: { type: "array", maxItems: 100, description: "In playing order", items: { type: "object", additionalProperties: false, required: ["element"], properties: {
        element: S.str("Element id or placeholder role (title, body …)"), kind: S.str("Default in", { enum: Object.keys(A.EFFECTS) }), effect: S.str("in and out: appear, fade, fly, wipe, zoom; emphasis: pulse, grow, spin, teeter"),
        start: S.str("Default click", { enum: A.STARTS }), duration: S.num("Seconds"), delay: S.num("Seconds"), direction: S.str("fly, wipe: the side", { enum: A.DIRS }), amount: S.num("grow: scale factor, spin: degrees"),
        path: S.str("kind path: right, left, up, down, arc, circle or SVG path data in px from the object's place, starting with M0 0"), paragraph: S.num("Only this paragraph (1-based)"), paragraphs: S.bool("One animation per paragraph"),
      } } },
      mode: S.str("replace (default) the slide's animations or append", { enum: ["replace", "append"] }),
    }, ["slide", "animations"], ({ slide, animations, mode = "replace" }) => {
      const doc = deckDoc();
      const deck = doc.office.model;
      const s = slideOf(deck, slide);
      const add = animations.flatMap((a) => {
        const e = s.elements.find((x) => x.id === a.element) || s.elements.find((x) => x.ph === a.element);
        if (!e) throw new Error(`Slide ${num(deck, s.id)} has no element “${a.element}”. Call slides_describe for the ids.`);
        const kind = a.kind || "in";
        if (a.effect && kind !== "path" && !A.EFFECTS[kind].includes(a.effect)) throw new Error(`“${a.effect}” is not an effect of ${kind}. Use ${A.EFFECTS[kind].join(", ")}.`);
        if (kind === "path" && a.path && !A.PATHS[a.path] && !A.parsePath(a.path)) throw new Error("path must be right, left, up, down, arc, circle or path data with M, L, C, H, V and Z.");
        const lines = (e.text || "").split("\n").length;
        if (a.paragraph && a.paragraph > lines) throw new Error(`“${a.element}” has ${lines} paragraphs.`);
        const one = A.makeAnim(kind, a.effect, e.id, { id: "x", start: a.start, dur: a.duration, delay: a.delay, dir: a.direction, amount: a.amount, path: A.PATHS[a.path] || a.path, ...(a.paragraph ? { para: Math.round(a.paragraph) - 1 } : {}) });
        return (a.paragraphs ? A.splitParagraphs([one], "x", e) : [one]).map((x) => ({ ...x, id: undefined }));
      });
      const next = M.updateSlide(deck, s.id, { anims: [...(mode === "append" ? s.anims || [] : []), ...add] });
      commit(doc, "Animations", next);
      const steps = A.showSteps(M.slideById(next, s.id));
      return { ok: true, animations: steps.reduce((n, x) => n + x.items.length, 0), clicks: steps.filter((x) => !x.auto).length };
    }),
  ], { slides_set_notes: { notes: "lines" }, slides_set_footer: { text: "cell", date: "cell" }, slides_edit_master: { text: "lines" } });
}
