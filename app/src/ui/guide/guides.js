// Prepared guides of "Show me" (docs/show-me.md). Data and small questions to the app; they work without a model.
//   match    what people say, English and German; when it fits, the guide is the answer
//   need     what must be there first; shown as the first step while here(app) is false
//   steps    { control, in?, say, done, mark?, keep? }
//     control  id (controls.js)            in    the panel it is in
//     done(app, m)  has it really happened?   mark(app)  value at the beginning of the step, given to done as m; a step
//              without `mark` describes a state and is skipped when it is already so
//     keep     must stay true: when the person undoes it, the guide goes back to it
//   look     (step) nothing to do: a control is shown with one sentence, Next goes on. Several of them compare tools
//   tour     (guide) ends in this tour of tour-steps.js
//   studio   where it belongs in the list of the dialog; without one it is shown in every studio
//   after    one sentence at the end
// The order follows what laypeople are likely to need most. It is an estimate: OpenFini collects no usage data.
import { N_, t } from "../../i18n/index.js";
import { listStudios } from "../../studios/registry.js";
import { TOURS } from "../tour-steps.js";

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

const design = (app) => !!app.doc && ["vector", "pixel", "layout"].includes(app.studio);
const inDesign = { control: (app) => (app.doc ? "studio:vector" : "cmd:file.new"), say: (app) => (app.doc ? N_("This works in Vector, Pixel and Layout.") : N_("First create a document, or open one.")) };
const inScene = { control: "cmd:file.new", say: N_("First open a scene, or create one.") };
const inSheet = { control: "cmd:file.new", say: N_("First open a spreadsheet, or create one.") };
const anyDocument = { need: { control: "cmd:file.open", say: N_("First open a document, or create one.") }, here: (app) => !!app.doc };
const chosen = (say) => ({ control: "area:canvas", say, done: (app) => (app.selection || []).length > 0, keep: true });
const filledShape = (app) => app.activeNode && "fill" in app.activeNode && !picture(app.activeNode) && app.activeNode.type !== "group";
const count = (app, test) => {
  let n = 0;
  const walk = (x) => (test(x) && n++, x.children?.forEach(walk));
  app.page?.root && walk(app.page.root);
  return n;
};
/** Keyframes in a clip or a scene, wherever they are. */
export const keysIn = (x) => (!x || typeof x !== "object" ? 0 : Object.entries(x).reduce((n, [k, v]) => n + (k === "kf" && Array.isArray(v) ? v.length : keysIn(v)), 0));
const clipKeys = (app) => app.sceneUI.selection().reduce((n, id) => n + keysIn(clips(app)[id]), 0);
const worldKeys = (app) => keysIn(app.worldUI.project.model);
const audioClips = (app) => Object.values(clips(app)).filter((c) => c.type === "audio").length;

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
  {
    id: "vector-tools",
    studio: "vector",
    title: N_("Which drawing tool for what?"),
    match: /(which|what|when|all).{0,25}\b(vector|drawing) ?tools?|vector tools|tools.{0,20}(vector|drawing)|which (drawing )?tool|(welche|was für|wann|alle).{0,30}(vektor|vector|zeichen)[- ]?(tools?|werkzeuge?)|(vektor|zeichen)werkzeuge?|welche werkzeuge/iu,
    need: { control: (app) => (app.doc ? "studio:vector" : "cmd:file.new"), say: (app) => (app.doc ? N_("The drawing tools are in Vector.") : N_("First create a document, or open one.")) },
    here: (app) => !!app.doc && app.studio === "vector",
    task: false,
    steps: [
      { look: true, control: "tool:move", say: N_("selects, moves, resizes and rotates whole objects. You need it most.") },
      { look: true, control: "tool:rect", say: N_("ready-made shapes. Ellipses, stars and more are in the same place.") },
      { look: true, control: "tool:pen", say: N_("exact lines and curves. Click for a corner, drag for a curve.") },
      { look: true, control: "tool:pencil", say: N_("drawing by hand. The line follows your pointer and is smoothed.") },
      { look: true, control: "tool:node", say: N_("changes a shape afterwards: drag its points and curves.") },
      { look: true, control: "tool:shape-builder", say: N_("joins overlapping shapes, or cuts parts away.") },
      { look: true, control: "tool:text", say: N_("writes headlines and short texts.") },
    ],
    after: N_("Rest the pointer on any tool to see its name and its letter on the keyboard."),
  },
  {
    id: "gradients",
    studio: "vector",
    title: N_("How do the gradients differ?"),
    match: /gradient|colou?r (fade|transition)|verlauf(?!spanel|sprotokoll)\w*|verläufe|farbübergang/iu,
    need: { control: (app) => (app.doc ? "studio:vector" : "cmd:file.new"), say: (app) => (app.doc ? N_("Shapes are drawn in Vector.") : N_("First create a document, or open one.")) },
    here: (app) => !!app.doc && app.studio === "vector",
    steps: [
      { control: "area:canvas", say: N_("Click a shape. You can try each gradient on it."), done: filledShape, keep: true },
      { look: true, control: "control:fill.linear", in: "appearance", say: N_("the color changes in a straight line. For skies, backgrounds and buttons.") },
      { look: true, control: "control:fill.radial", in: "appearance", say: N_("the color changes from a center outward. For light, balls and glows.") },
      { look: true, control: "control:fill.conic", in: "appearance", say: N_("the color goes around a center like the hand of a clock. For rings, dials and metal.") },
      { look: true, control: "control:fill.mesh", in: "appearance", say: N_("every point of a net has a color of its own. For soft transitions as if painted.") },
      { look: true, control: "tool:gradient", say: N_("sets direction and length by dragging across the shape.") },
    ],
    after: N_("Click a color stop of the gradient in Appearance to change its color."),
  },
  {
    id: "scene-keyframes",
    studio: "scene",
    title: N_("Set keyframes in a film"),
    match: /^(?!.*\b(3d|world)\b).*(key ?frames?|schlüsselbild\w*|(animate|move|bewegen?|animier\w*).{0,25}(clip|title|text|film|video|titel))/iu,
    need: inScene,
    here: (app) => app.studio === "scene" && !!app.sceneUI,
    steps: [
      { control: "area:timeline", say: N_("Click the clip that should move."), done: (app) => app.sceneUI.selection().length > 0, keep: true },
      { control: "control:scene.animate.x", say: N_("Press the stopwatch beside Position X. It sets the first keyframe where the playhead is."), done: (app) => clipKeys(app) > 0 },
      { control: "area:timeline", say: N_("Drag the playhead to a later time."), mark: (app) => app.sceneUI.time, done: (app, m) => app.sceneUI.time > m + 0.05 },
      { control: "area:canvas", say: N_("Drag the object to its new place. The second keyframe is set by itself."), mark: clipKeys, done: (app, m) => clipKeys(app) > m },
    ],
    after: N_("Press Space to watch it. Between two keyframes OpenFini works out the movement."),
  },
  {
    id: "world-keyframes",
    studio: "world",
    title: N_("Set keyframes in a 3D scene"),
    match: /(key ?frames?|schlüsselbild\w*|animat\w*|animier\w*|move|bewegen?).{0,30}(3d|world)|(3d|world).{0,30}(key ?frames?|schlüsselbild\w*|animat\w*|animier\w*)/iu,
    need: { control: "cmd:file.new", say: N_("First open a 3D scene, or create one.") },
    here: (app) => app.studio === "world" && !!app.worldUI,
    steps: [
      { control: "area:objects", say: N_("Click the object that should move."), done: (app) => app.worldUI.selection.length > 0, keep: true },
      { control: "control:world.key.xf.p.0", in: "world-properties", say: N_("Press the diamond beside Location. It sets the first keyframe where the playhead is."), mark: worldKeys, done: (app, m) => worldKeys(app) > m },
      { control: "area:keys", say: N_("Drag the playhead to a later time."), mark: (app) => app.worldUI.animation.time, done: (app, m) => app.worldUI.animation.time > m },
      { control: "control:world.key.xf.p.0", in: "world-properties", say: N_("Move the object to its new place. Then press the diamond again."), mark: worldKeys, done: (app, m) => worldKeys(app) > m },
    ],
    after: N_("Press play in the timeline to watch it. Between two keyframes OpenFini works out the movement."),
  },
  {
    id: "crop",
    studio: "pixel",
    title: N_("Crop a picture"),
    match: /\bcrop\w*|cut.{0,12}(edges?|borders?) (off|away)|zuschneid|(rand|ränder).{0,15}(ab|weg)schneid|beschneid|bildausschnitt/iu,
    need: { control: (app) => (app.doc && pictures(app) ? "studio:pixel" : "cmd:file.open"), say: (app) => (app.doc && pictures(app) ? N_("Photos are edited in Pixel.") : N_("First open the photo.")) },
    here: (app) => app.studio === "pixel" && !!app.doc,
    steps: [
      { control: "tool:crop", say: N_("Choose the tool for cropping."), done: (app) => app.tool?.id === "crop" },
      { control: "area:canvas", say: N_("Drag a frame around the part that should stay, and press Enter."), mark: (app) => `${app.page.w}x${app.page.h}`, done: (app, m) => `${app.page.w}x${app.page.h}` !== m },
    ],
    after: N_("Too much gone? Undo brings it back."),
  },
  {
    id: "resize",
    title: N_("Change the size of a picture"),
    match: /(resize|re-size|(change|reduce|make).{0,25}(size|smaller|bigger|larger)).{0,25}(picture|image|photo|document|page)|(picture|image|photo|document|page)\w*.{0,20}(size|smaller|bigger|larger|resize)|(bild|foto|dokument|seite)\w*.{0,25}(größe|kleiner|größer|verkleiner|vergrößer)|(größe|verkleiner|vergrößer)\w*.{0,25}(bild|foto|dokument|seite)/iu,
    need: inDesign,
    here: design,
    steps: [{ control: "cmd:doc.resize", say: N_("A window opens where you type the new width or height.") }],
    after: N_("Type one number. As long as the proportions are locked, the other one follows."),
  },
  {
    id: "text",
    title: N_("Write text"),
    match: /(add|insert|write|put|type).{0,20}\b(text|headline|title|words)\b|text tool|(text|überschrift|titel|schrift).{0,20}(einfüg|hinzufüg|schreib|einsetz)|(schreib|füge?).{0,20}(text|überschrift|titel)|textwerkzeug/iu,
    need: inDesign,
    here: design,
    steps: [
      { control: "tool:text", say: N_("Choose the tool for text."), done: (app) => app.tool?.id === "text" },
      { control: "area:canvas", say: N_("Click where the text should begin."), mark: (app) => count(app, (n) => n.type === "text"), done: (app, m) => count(app, (n) => n.type === "text") > m || !!document.activeElement?.closest?.("[contenteditable=true], textarea") },
    ],
    after: N_("Type your text and press Esc when it is finished. Font and size are at the top."),
  },
  {
    id: "color",
    title: N_("Change the color of a shape"),
    match: /(change|set|pick|choose|give).{0,25}colou?r|colou?r.{0,20}(shape|object|rectangle|change)|recolou?r|farbe.{0,25}(änder|wähl|wechsel|setz)|(änder|wechsl?e?|ander\w*).{0,20}farbe|(form|objekt|rechteck).{0,20}(färb|farbe)|umfärb/iu,
    need: inDesign,
    here: (app) => !!app.doc && ["vector", "layout"].includes(app.studio),
    steps: [
      { control: "area:canvas", say: N_("Click the shape."), done: filledShape, keep: true },
      { control: "control:fill.solid", in: "appearance", say: N_("Press this for one plain color, then click the color field below it and choose."), mark: (app) => JSON.stringify(app.activeNode?.fill), done: (app, m) => JSON.stringify(app.activeNode?.fill) !== m },
    ],
    after: N_("The outline has a color of its own: it is under Stroke, right below."),
  },
  {
    id: "align",
    title: N_("Align objects"),
    match: /\balign\w*|line up|(center|centre)\b.{0,20}(object|shape|page|picture)|ausricht|bündig|mittig|(objekt|form|bild)\w*.{0,20}zentrier|zentrier/iu,
    need: inDesign,
    here: design,
    steps: [
      chosen(N_("Click the object. To align several to each other, hold Shift and click them too.")),
      { control: "cmd:align.centerH", say: N_("One object goes to the center of the page, several are lined up with each other.") },
    ],
    after: N_("Left, right, top and bottom are right beside it."),
  },
  {
    id: "insert-picture",
    title: N_("Insert a picture"),
    match: /(insert|add|place|put|import).{0,20}(picture|image|photo|logo)|(bild|foto|logo)\w*.{0,20}(einfüg|hinzufüg|platzier|einsetz|importier)|(füge?|setze?).{0,20}(bild|foto|logo)/iu,
    need: inDesign,
    here: design,
    steps: [{ control: "cmd:file.place", say: N_("Then choose the picture on your device.") }],
    after: N_("You can also drag a picture from a folder straight onto the page."),
  },
  {
    id: "export",
    title: N_("Export as PDF, picture or video"),
    match: /\bexport\w*|(save|make|create|turn).{0,25}\b(pdf|png|jpe?g|mp4|video file)\b|(als|zu|eine?n?) (pdf|png|jpe?g|mp4)|exportier/iu,
    ...anyDocument,
    steps: [{ control: "cmd:file.export", say: N_("A window opens where you choose the kind of file.") }],
    after: N_("PDF is best for printing and sending, PNG or JPEG for the web. Your OpenFini file stays as it is."),
  },
  {
    id: "save",
    title: N_("Save your work"),
    match: /\bsav(e|ing)\b|speicher(n|e|t)?\b|abspeicher|sicher(n|e) (ich )?(mein|die datei)/iu,
    ...anyDocument,
    steps: [{ control: "cmd:file.save", say: N_("The first time, you choose a name and a place.") }],
    after: N_("After that, Ctrl+S is enough. To pass it on as a PDF or picture, use Export."),
  },
  {
    id: "share",
    title: N_("Work on it with others"),
    match: /\bshar(e|ing)\b|(work|edit).{0,25}(together|with (others|somebody|someone))|collaborat|(gemeinsam|zusammen).{0,25}(arbeit|bearbeit)|\bteilen?\b.{0,25}(dokument|datei|link|mit)|(dokument|datei|link)\w*.{0,20}teilen|freigeben/iu,
    ...anyDocument,
    steps: [{ control: "cmd:collab.open", say: N_("A window opens where you start a room and invite others.") }],
    after: N_("Send the invite code only to people you trust: whoever has it can come in."),
  },
  {
    id: "music",
    studio: "scene",
    title: N_("Add music to a film"),
    match: /(add|insert|put|import).{0,20}(music|sound|audio|song|mp3)|(background )?music.{0,20}(film|video|clip|scene)|(musik|ton|sound|song|lied|mp3)\w*.{0,30}(hinzufüg|einfüg|unterleg|leg|import)|(film|video)\w*.{0,20}(musik|vertonen)/iu,
    need: inScene,
    here: (app) => app.studio === "scene" && !!app.sceneUI,
    steps: [
      { control: "cmd:scene.import", say: N_("Then choose the music on your device.") },
      { control: "area:timeline", say: N_("Drag the music from Media onto a sound track, marked with A."), done: (app) => audioClips(app) > 0 },
    ],
    after: N_("Click the music in the timeline to set its volume and to fade it out."),
  },
  {
    id: "table",
    studio: "layout",
    title: N_("Insert a table"),
    match: /(add|insert|create|make|draw).{0,15}\btable\b(?! of contents)|tabelle\w*.{0,20}(einfüg|erstell|anleg|zeichn)|(füge?|erstelle?).{0,15}tabelle/iu,
    need: { control: (app) => (app.doc ? "studio:layout" : "cmd:file.new"), say: (app) => (app.doc ? N_("Pages are laid out in Layout.") : N_("First create a document, or open one.")) },
    here: (app) => !!app.doc && app.studio === "layout",
    steps: [{ control: "cmd:layout.insertTable", say: N_("A window opens where you choose rows and columns.") }],
    after: N_("Double-click a cell to write in it."),
  },
  {
    id: "chart",
    studio: "office",
    title: N_("Make a chart from numbers"),
    match: /\b(chart|graph|diagram)\b|diagramm|(torte|balken|linien|säulen)\w*(grafik|chart)/iu,
    need: inSheet,
    here: (app) => !!sheet(app)?.sheet,
    steps: [
      { control: "area:canvas", say: N_("Click one of your numbers."), done: (app) => isNumber(cellAt(sheet(app), sheet(app).sel.r, sheet(app).sel.c)), keep: true },
      { control: "cmd:sheet.insertChart", say: N_("A window opens where you choose the kind of chart.") },
    ],
    after: N_("The chart changes by itself when you change a number."),
  },
  {
    id: "slides",
    studio: "office",
    title: N_("Add a slide and present"),
    match: /(new|add|insert|another).{0,15}slide|\bpresent(ing)?\b.{0,20}(slides?|presentation|full)|start.{0,15}(presentation|slide ?show)|(neue|weitere) folie|folie\w*.{0,20}(hinzufüg|einfüg)|präsentation.{0,20}(start|zeig|vorführ)|präsentier/iu,
    need: { control: "cmd:file.new", say: N_("First open a presentation, or create one.") },
    here: (app) => app.doc?.office?.kind === "slides" && !!app.officeUI,
    steps: [
      { control: "cmd:slides.newSlide", say: N_("It comes after the slide that you see.") },
      { control: "cmd:slides.present", say: N_("It fills the screen. The arrow keys go on, Esc ends it.") },
    ],
    after: N_("F5 starts it, too."),
  },
];

const WHERE = /where('s| is| are)? (what|everything|the (tools|panels))|what is (what|where)|find my way|(show|explain).{0,15}\b(studio|interface)\b|getting started|get started|first steps|overview|wo ist (hier )?was|wo ist (alles|was)|wo (sind|finde ich) .{0,12}(werkzeuge|bedienfelder|alles)|zurechtfind|überblick|erste schritte|erklär.{0,15}(studio|oberfläche)/iu;

/** "Where is what?": the tour of a studio, after the way into it. */
export function whereIs(studio) {
  const s = listStudios().find((x) => x.id === studio);
  if (!s || !TOURS[studio]) return null;
  return {
    id: `where-${studio}`,
    title: N_("Where is what?"),
    need: { control: (app) => (!app.doc || (s.document && !["vector", "pixel", "layout"].includes(app.studio)) ? "cmd:file.new" : `studio:${studio}`), say: () => t("Create or open something in {studio} first.", { studio: t(s.label) }) },
    here: (app) => app.studio === studio && (studio === "vibe" || !!app.doc),
    steps: [],
    tour: studio,
    task: false,
  };
}

/** The words of a text with a space around each, so that includes() finds whole words only. */
const wordsOf = (text) => ` ${text.toLowerCase().split(/[^\p{L}]+/u).filter(Boolean).join(" ")} `;

/** The prepared guide for a question, or null. Only when the words really fit. `app`: for "Where is what?" */
export function guideFor(question, app = null) {
  const q = String(question || "").slice(0, 200); // a question is short; the patterns would take seconds for a pasted page
  const studios = listStudios();
  if (WHERE.test(q)) {
    const words = wordsOf(q);
    const named = studios.find((s) => words.includes(wordsOf(s.id)) || words.includes(wordsOf(t(s.label))));
    const g = whereIs(named?.id || (app?.doc || app?.studio === "vibe" ? app.studio : ""));
    if (g) return g;
  }
  return GUIDES.find((g) => g.match.test(q)) || null;
}
