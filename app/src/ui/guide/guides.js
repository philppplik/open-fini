// Prepared guides of "Show me" (docs/show-me.md). Data and small questions to the app; they work without a model.
//   match    what people say, English and German; when it fits, the guide is the answer
//   need     what must be there first; shown as the first step while here(app) is false
//   steps    { control, in?, say, done, mark?, keep? }
//     control  id (controls.js)            in    the panel it is in
//     done(app, m)  has it really happened?   mark(app)  value at the beginning of the step, given to done as m; a step
//              without `mark` describes a state and is skipped when it is already so
//     keep     must stay true: when the person undoes it, the guide goes back to it
//   after    one sentence at the end
import { N_, t } from "../../i18n/index.js";

const picture = (n) => n?.type === "pixel" || n?.type === "image";
const pictures = (app) => !!app.page?.root?.children?.some(function has(n) {
  return picture(n) || !!n.children?.some(has);
});
const hasRect = (app) => !!app.page?.root.children.some(function has(n) {
  return n.type === "rect" || !!n.children?.some(has);
});
const sheet = (app) => (app.doc?.office?.kind === "sheet" ? app.officeUI : null);
const cellOf = (r, c) => {
  let s = "";
  for (let n = c + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s + (r + 1);
};
const cellAt = (v, r, c) => v?.sheet?.cells?.[cellOf(r, c)];
const filled = (x) => !!x && (x.f !== undefined || (x.v !== undefined && x.v !== null && x.v !== ""));
const isNumber = (x) => !!x && (typeof x.v === "number" || x.f !== undefined);
/** The numbers directly above a cell, such as A1:A3; "" without any. */
export const numbersAbove = (v) => {
  let r = v.sel.r;
  while (r > 0 && isNumber(cellAt(v, r - 1, v.sel.c))) r--;
  return r < v.sel.r ? `${cellOf(r, v.sel.c)}:${cellOf(v.sel.r - 1, v.sel.c)}` : "";
};
const formulas = (v) => Object.values(v?.sheet?.cells || {}).filter((x) => x?.f).length;
const clips = (app) => app.sceneUI?.seqModel?.().clips || {};
const radius = (n) => Math.max(0, ...(Array.isArray(n?.r) ? n.r : [n?.r || 0]));

export const GUIDES = [
  {
    id: "cut-out",
    studio: "pixel",
    title: N_("Cut somebody out of a photo"),
    match: /cut\b.{0,30}\bout|cut-?out|isolat|(remove|delete|erase|get rid of).{0,20}background|background.{0,20}(away|gone|transparent)|transparent background|freistell|freizustell|stell\w*.{0,40}\bfrei\b|ausschneid|hintergrund.{0,25}(weg|entfern|lösch|transparent)|(entfern|lösch)\w*.{0,20}hintergrund/iu,
    need: { control: (app) => (app.doc && pictures(app) ? "studio:pixel" : "cmd:file.open"), say: (app) => (app.doc && pictures(app) ? N_("Photos are edited in Pixel.") : N_("First open the photo.")) },
    here: (app) => app.studio === "pixel" && pictures(app),
    steps: [
      { control: "area:canvas", say: N_("Click the photo to select it."), done: (app) => picture(app.activeNode), keep: true },
      { control: "cmd:select.subject", say: N_("OpenFini finds the person or the thing in the photo and selects it."), done: (app) => !!app.state?.pixelMask || !!app.activeNode?.mask },
      { control: "control:layer.mask", in: "layers", say: N_("Press this button: the mask hides everything that is not selected. Is a part of the person not selected? First circle it with the Freehand Lasso while you hold Shift."), done: (app) => !!app.activeNode?.mask },
    ],
    after: N_("Correct the edge with the brush on the mask: black hides, white shows."),
  },
  {
    id: "round-corners",
    studio: "vector",
    title: N_("Round the corners of a rectangle"),
    match: /round\w*.{0,30}(corner|edge|box|rect)|(corner|edge)s?.{0,20}round|corner radius|(ecke|kante|rechteck|kasten)n?.{0,25}(rund|abrund|abgerund)|(rund|abgerundet)\w*.{0,20}(ecke|kante)|eckenradius/iu,
    need: { control: (app) => (app.doc ? "studio:vector" : "cmd:file.new"), say: (app) => (app.doc ? N_("Shapes are drawn in Vector.") : N_("First create a document, or open one.")) },
    here: (app) => !!app.doc && app.studio === "vector",
    steps: [
      { control: (app) => (hasRect(app) || app.tool?.id === "rect" ? "area:canvas" : "tool:rect"), say: (app) => (app.tool?.id === "rect" ? N_("Draw a rectangle: press the mouse button and drag.") : hasRect(app) ? N_("Click a rectangle to select it.") : N_("Choose the tool for rectangles.")), done: (app) => app.activeNode?.type === "rect", keep: true },
      { control: "field:Corner radius", in: "appearance", say: N_("Type a number, for example 24, and press Enter."), mark: (app) => radius(app.activeNode), done: (app, m) => radius(app.activeNode) !== m && radius(app.activeNode) > 0 },
    ],
    after: N_("You can change the number at any time. 0 makes the corners sharp again."),
  },
  {
    id: "page-number",
    studio: "layout",
    title: N_("Add a page number"),
    match: /page number|number\w* (the |my |all )?pages|seitenzahl|seitennummer|seiten? nummerier/iu,
    need: { control: (app) => (app.doc ? "studio:layout" : "cmd:file.new"), say: (app) => (app.doc ? N_("Pages are laid out in Layout.") : N_("First create a document, or open one.")) },
    here: (app) => !!app.doc && app.studio === "layout",
    steps: [{ control: "cmd:text.insertPageNumber", say: N_("The number is added at the foot of the page, or where you are writing.") }],
    after: N_("To have it on every page, put it on a master page."),
  },
  {
    id: "sum",
    studio: "office",
    title: N_("Add up a column"),
    match: /(add|sum|total)\w*.{0,15}(up|column|cells|numbers|values)|sum of|(total|sum).{0,15}(below|under)|(spalte|zahlen|zellen|werte).{0,30}(summ|zusammen|addier)|(summ|addier)\w*.{0,30}(spalte|zahlen|zellen|werte|unten|bilden)|summe/iu,
    need: { control: "cmd:file.new", say: N_("First open a spreadsheet, or create one.") },
    here: (app) => !!sheet(app)?.sheet,
    steps: [
      { control: "area:canvas", say: N_("Click the empty cell below your numbers."), done: (app) => {
        const v = sheet(app);
        return !!v?.sel && v.sel.r > 0 && !!numbersAbove(v) && !filled(cellAt(v, v.sel.r, v.sel.c));
      }, keep: true },
      { control: "area:formula", say: (app) => t("Type =SUM({range}) and press Enter.", { range: numbersAbove(sheet(app)) }), mark: (app) => formulas(sheet(app)), done: (app, m) => formulas(sheet(app)) > m },
    ],
    after: N_("The total changes by itself when you change a number."),
  },
  {
    id: "cut-clip",
    studio: "scene",
    title: N_("Cut a clip in two"),
    match: /(cut|split)\w*.{0,25}(clip|video|film|scene)|(clip|video|film)\w*.{0,30}(cut|split|in two|schneid|teil|trenn|zerschneid)|(schneid|teil|trenn|zerschneid)\w*.{0,25}(clip|video|film)/iu,
    need: { control: "cmd:file.new", say: N_("First open a scene, or create one.") },
    here: (app) => app.studio === "scene" && !!app.sceneUI,
    steps: [
      { control: "area:timeline", say: N_("Click the clip that you want to cut."), done: (app) => app.sceneUI.selection().length > 0, keep: true },
      { control: "area:timeline", say: N_("Drag the playhead to the place of the cut."), mark: (app) => app.sceneUI.time, done: (app, m) => {
        const at = app.sceneUI.time;
        return at !== m && app.sceneUI.selection().some((id) => clips(app)[id] && at > clips(app)[id].start + 0.05 && at < clips(app)[id].start + clips(app)[id].dur - 0.05);
      } },
      { control: "control:scene.split", say: N_("Cut the clip here."), mark: (app) => Object.keys(clips(app)).length, done: (app, m) => Object.keys(clips(app)).length > m },
    ],
    after: N_("Both parts are clips of their own now: move, shorten or delete one of them."),
  },
];

/** The prepared guide for a question, or null. Only when the words really fit. */
export const guideFor = (question) => GUIDES.find((g) => g.match.test(String(question || ""))) || null;
