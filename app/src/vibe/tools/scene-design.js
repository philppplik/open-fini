// Vibe tools of the Scene Studio for designed pictures (docs/scene-studio.md ▸ Assistant): templates and single assets
// with named controls, text per letter, drawn paths, charts, repeaters, mattes and motion paths. Static definitions; the
// logic loads on the first call (scene/ai-design.js, pure and unit-tested). Every write tool is ONE undoable step.
import { tool, S } from "./helpers.js";
import { sceneEdit, T, IDS } from "./scene.js";

const de = () => import("../../scene/ai-design.js");
const lang = async () => (await import("../../scene/template-panel.js")).templateLang();
const VALUES = { type: "object", description: "Control values by id, e.g. { title: \"Night market\", accent: \"#ff5a36\", data: \"Mon: 12\\nTue: 18\" }. Text of several lines uses line breaks; a media control takes a media id" };

export function sceneDesignTools(app) {
  return [
    tool("scene_templates", "Lists the designed, animated templates (title openers, moving type, lower thirds and overlays, logo reveals, promos, charts, explainers, short animations, loops) and single assets (figures, marks such as arrows and speech bubbles, counters, charts) of the Scene Studio. id: one of them with its controls (names, types, values). Prefer a template over building a title or an overlay by hand. For 3D: scenes are made and animated in the World Studio (world_* tools, world_to_scene) and arrive in Scene as clips.", {
      query: S.str("Words to search in English or German, e.g. chart, Logo"), kind: S.str("templates, assets or all (default)", { enum: ["templates", "assets", "all"] }), id: S.str("Template or asset id: returns its controls"),
    }, [], async (a) => {
      const m = app.doc?.office?.kind === "scene" ? app.doc.office.model : null;
      return (await de()).library(a, { w: m?.width || 1920, h: m?.height || 1080, lang: await lang() });
    }, { readOnly: true }),

    tool("scene_add_template", "Adds a template or asset (id from scene_templates) to the scene, drawn for its format, with values for its controls. It arrives as one composition clip and stays editable. Overlays and assets are transparent and lie on a track above what is there.", {
      id: S.str("Template or asset id"), values: VALUES, start: T("Timeline start (default: the end)"), dur: S.num("Length in seconds (default: its own; only some can be longer)"),
      x: S.num("Center x in pixels (default: middle)"), y: S.num("Center y in pixels"), scale: S.num("1 = designed size"), rot: S.num("Degrees"), track: S.str("Track id or name (default: a free one)"), lang: S.str("Language of the example words", { enum: ["en", "de"] }),
    }, ["id"], async (a) => {
      const l = await lang();
      return sceneEdit(app, "Add Template", async (m) => (await de()).addTemplate(m, a, { lang: l }));
    }),

    tool("scene_controls", "Reads (without values) or sets the named controls of a template clip: words, colors, numbers, chart data (a table: CSV text or { cols, rows }), choices, pictures. A template used several times keeps its own values at each place.", {
      id: S.str("Clip id of the template"), values: VALUES, seq: S.str("Composition id the clip is in (default: the main sequence)"),
    }, ["id"], (a) => sceneEdit(app, "Template Values", async (m) => (await de()).controls(m, a))),

    tool("scene_make_control", "Turns a composition into a template: adds a named control that writes to properties of its clips (or removes one). Make the composition with scene_precompose; scene_describe with seq shows its clip ids. The user can save it with Clip ▸ Save Composition as Template.", {
      comp: S.str("Composition id"), action: S.str("add (default, also replaces) or remove", { enum: ["add", "remove"] }), id: S.str("Short id, e.g. title"), label: S.str("Name shown to the user"),
      type: S.str("Kind of value", { enum: ["text", "color", "number", "choice", "bool", "data", "table", "media"] }),
      targets: { type: "array", items: { type: "object", properties: { clip: S.str("Clip id inside the composition"), path: S.str("Property: text.text, text.color, text.size, shape.fill, shape.stroke, shape.chart.data, color, x, y, opacity, off …"), line: S.num("Text: only the n-th line (0 = first)"), mix: S.str("Color: mixed with this color"), on: S.bool("Color: black or white, whichever reads on it"), k: S.num("Number: factor; mix: share 0-1"), b: S.num("Number: added after the factor"), inv: S.bool("bool: the other way round"), map: { type: "object", description: "choice: value written for each option" } }, required: ["clip", "path"] }, description: "What the control changes" },
      options: { type: "array", items: { type: "string" }, description: "Options of a choice" }, min: S.num("Smallest number"), max: S.num("Largest number"), value: { description: "New value (default: what the clip has now)" },
    }, ["comp", "id"], (a) => sceneEdit(app, a.action === "remove" ? "Remove Control" : "Template Control", async (m) => (await de()).makeControl(m, a))),

    tool("scene_text_motion", "Animates text clips per letter, word or line: edge in, out or loop (continuous) with a preset; none removes it. count lets a text count up ({n} in the text stands for the number). accent colors the *words between stars*.", {
      ids: IDS("Text clip ids"), edge: S.str("in (default), out or loop", { enum: ["in", "out", "loop"] }),
      preset: S.str("Animation", { enum: ["rise-letters", "rise-words", "rise-lines", "drop-letters", "soft-words", "focus-letters", "pop-words", "pop-letters", "swing-letters", "slam-words", "from-center", "slide-lines", "typewriter", "highlight-words", "wave", "sway", "none"] }),
      by: S.str("Piece", { enum: ["char", "word", "line", "all"] }), order: S.str("Order of the pieces", { enum: ["forward", "reverse", "center", "edges", "random"] }),
      dur: S.num("Seconds each piece takes"), step: S.num("Seconds between pieces"), at: S.num("Delay in seconds"),
      count: { type: "object", description: "Counts from one number to another", properties: { from: S.num("Start (default 0)"), to: S.num("End"), dur: S.num("Seconds"), delay: S.num("Seconds before it starts"), dec: S.num("Decimals"), pre: S.str("Before the number"), post: S.str("After the number"), grp: S.str("Thousands separator") }, required: ["to"] },
      accent: S.str("Color of *marked* words"), caps: S.bool("Capital letters"),
    }, ["ids"], (a) => sceneEdit(app, "Text Animation", async (m) => (await de()).textMotion(m, a))),

    tool("scene_draw_path", "Adds a free shape from SVG path data: filled, or an outline that draws itself (drawIn) and leaves again (drawOut); morphTo turns it into a second path with the same commands.", {
      d: S.str("SVG path data"), box: { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2, description: "[width, height] of the coordinate system of d, starting at 0,0" },
      width: S.num("Width in the picture in pixels (height follows)"), height: S.num("Height in pixels"), x: S.num("Center x"), y: S.num("Center y"), start: T("Timeline start (default 0)"), dur: S.num("Seconds (default 5)"),
      fill: S.str("#rrggbb or none"), stroke: S.str("#rrggbb or none"), strokeW: S.num("Line width in pixels"), drawIn: S.num("Seconds in which the line draws itself"), drawOut: S.num("Seconds in which it leaves at the end"),
      morphTo: S.str("Second path"), morphAt: S.num("Morph start, seconds from the clip start"), morphDur: S.num("Morph length in seconds"), name: S.str("Layer name"), track: S.str("Track id or name"),
    }, ["d", "box"], (a) => sceneEdit(app, "Draw Path", async (m) => (await de()).drawPath(m, a))),

    tool("scene_add_chart", "Adds an animated chart that builds up from values. One series: columns (bar), bars (hbar), line, area, ring (donut) with data. Several columns or a finance chart: pass table (stack, waterfall, candles, race, heat, tiles map, list, cards, circles, ticker). For a whole page with headline, unit, period and source use a finance template instead (scene_templates query finance): numbers without a source are not honest.", {
      type: S.str("bar (default), hbar, line, area, donut; with table also stack, waterfall (an empty value is a sum), candles (open, high, low, close), race (one column per bar), heat, tiles (a map), list, cards, circles, value, spark, ticker", { enum: ["bar", "hbar", "line", "area", "donut", "stack", "waterfall", "candles", "race", "heat", "tiles", "list", "cards", "circles", "value", "spark", "ticker"] }),
      table: { anyOf: [{ type: "string" }, { type: "object" }], description: "Table as CSV or pasted cells, first row names, first column labels or ISO dates; or { cols, rows }" },
      format: S.str("Table charts: how numbers are written", { enum: ["", "eur", "usd", "gbp", "chf", "pct", "pts", "short", "eurshort", "usdshort"] }), numbers: S.str("en (1,234.5) or de (1.234,5)", { enum: ["en", "de"] }), rise: S.str("Whether a rise is good news: decides the color", { enum: ["good", "bad", "neutral"] }),
      live: S.bool("Line and candles: the axis runs along with the course"), goal: S.num("Dashed reference line at this value"), goalName: S.str("Name of that line"), map: S.str("tiles: German states or the EU", { enum: ["de", "eu"] }), background: S.str("Color behind the chart (default dark); labels are mixed with it"),
      data: { anyOf: [{ type: "string" }, { type: "array", items: { type: "object", properties: { l: S.str("Label"), v: S.num("Value"), c: S.str("Own color") }, required: ["l", "v"] } }], description: "Rows “Label: value”, one per line, or [{ l, v, c }]" },
      start: T("Timeline start (default 0)"), dur: S.num("Seconds (default 6)"), build: S.num("Seconds in which it builds up (default 1.6)"), x: S.num("Center x"), y: S.num("Center y"), width: S.num("Pixels"), height: S.num("Pixels"),
      color: S.str("Color of the values"), highlight: S.str("Color of the largest value"), ink: S.str("Color of the text"), palette: { type: "array", items: { type: "string" }, description: "One color per value" }, fontSize: S.num("Pixels"),
      prefix: S.str("Before each number"), suffix: S.str("After each number, e.g. %"), decimals: S.num("Decimals"), max: S.num("Top of the scale"), grid: S.bool("Grid lines"), track: S.str("Track id or name"), name: S.str("Layer name"),
    }, [], (a) => sceneEdit(app, "Add Chart", async (m) => (await de()).addChart(m, a))),

    tool("scene_look", "Reads (no arguments) or sets the look of the whole film: one style and one brand for every template that follows them (the finance templates). Words, numbers and tables stay. The colors for good and bad news keep clear of the accent.", {
      style: S.str("night (dark), paper (editorial), bank (sober) or loud (social media)", { enum: ["night", "paper", "bank", "loud"] }),
      brand: { anyOf: [{ type: "object", properties: { name: S.str("Name of the brand"), back: S.str("Background #rrggbb"), ink: S.str("Text #rrggbb"), accent: S.str("Main color #rrggbb"), up: S.str("Good news #rrggbb"), down: S.str("Bad news #rrggbb"), font: S.str("Font family installed on this computer"), logo: S.str("Media id of a picture") } }, { type: "string", enum: ["none"] }], description: "Own colors, font and logo on top of the style; none removes them" },
    }, [], (a) => sceneEdit(app, "Look of the Film", async (m) => (await de()).look(m, a))),

    tool("scene_chart_data", "Fills the chart of a template from an open spreadsheet and remembers the source, or reads all linked tables again (refresh). Web addresses are entered by the user in Edit data… ▸ Address…; this tool only reads those again that the user has confirmed.", {
      id: S.str("Clip id of the template"), control: S.str("Table control (default: the first)"), seq: S.str("Composition id the clip is in"), spreadsheet: S.str("Name of an open spreadsheet"), sheet: S.str("Sheet name"), range: S.str("Range such as A1:C13 (default: everything)"), refresh: S.bool("Read every linked table of the film again"),
    }, [], (a) => sceneEdit(app, "Chart Data", async (m) => {
      const [D, L] = await Promise.all([de(), import("../../scene/links.js")]);
      if (!a.refresh) {
        if (!a.id || !a.spreadsheet) throw new Error("Pass id and spreadsheet, or refresh: true.");
        return D.setData(m, a, await L.sheetTable(app, { doc: a.spreadsheet, sheet: a.sheet, range: a.range }));
      }
      const done = [];
      let next = m;
      for (const p of D.linked(m)) {
        const name = L.linkName(p.link);
        if (p.link.kind === "url" && !L.trusted(p.link.url)) {
          done.push(`${p.clip}: not read, the user has to confirm ${name} (select the clip, Refresh)`);
          continue;
        }
        try {
          next = D.setData(next, { id: p.clip, seq: p.seq, control: p.control }, { table: await L.refreshTable(app, p.link, { loc: await lang() }), link: p.link }).model;
          done.push(`${p.clip}: ${name}`);
        } catch (err) {
          done.push(`${p.clip}: ${err.message}`);
        }
      }
      return { model: next, result: { tables: done.length ? done : "No table of this film has a source." } };
    })),

    tool("scene_repeat", "Repeats a layer in a line, a grid or a circle, each copy a little different: patterns, rays, rain, confetti, rows of dots. Animate it with scene_keyframes on rep.x, rep.y, rep.rot, rep.s, rep.o or rep.r.", {
      id: S.str("Clip id"), n: S.num("Copies, 2-400"), mode: S.str("line (default), grid or radial", { enum: ["line", "grid", "radial"] }), dx: S.num("Step x in pixels"), dy: S.num("Step y in pixels"), columns: S.num("Grid: columns"), radius: S.num("Radial: pixels"),
      turn: S.num("Degrees per copy; radial: turns the ring"), scale: S.num("Size factor per copy"), opacity: S.num("Opacity factor per copy"), delay: S.num("Seconds each copy runs later"), scatterX: S.num("Random offset x"), scatterY: S.num("Random offset y"), scatterTurn: S.num("Random degrees"), scatterSize: S.num("Random size 0-1"), scatterTime: S.num("Random seconds"), seed: S.num("Another random order"),
      colors: { type: "array", items: { type: "string" }, description: "Colors the copies take in turn" }, off: S.bool("Remove the repetition"),
    }, ["id"], (a) => sceneEdit(app, "Repeat Layer", async (m) => (await de()).repeat(m, a))),

    tool("scene_matte", "Shows a layer only where another layer covers it (video inside letters or a shape), or where that layer is bright. The matte layer itself is hidden.", {
      id: S.str("Clip that is shown"), by: S.str("Clip that gives the form"), mode: S.str("alpha (default), alpha-inv, luma or luma-inv", { enum: ["alpha", "alpha-inv", "luma", "luma-inv"] }), off: S.bool("Remove the matte"),
    }, ["id"], (a) => sceneEdit(app, "Matte", async (m) => (await de()).matte(m, a))),

    tool("scene_motion_path", "Moves a layer along a curve, optionally turning with it. The path starts where the layer is.", {
      id: S.str("Clip id"), d: S.str("SVG path data in pixels, e.g. M0 0C300 -200 600 200 900 0"), from: S.num("Start, seconds from the clip start"), to: S.num("Arrival, seconds from the clip start (default: the end)"),
      orient: S.bool("Turn with the path"), easing: S.str("easyEase (default), linear, easyEaseIn, easyEaseOut, back …"), off: S.bool("Remove the path"),
    }, ["id"], (a) => sceneEdit(app, "Motion Path", async (m) => (await de()).motionPath(m, a))),
  ];
}
