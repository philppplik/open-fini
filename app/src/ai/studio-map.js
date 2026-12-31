// What each studio is for, what it is not for, and how work moves between them. The one source for the assistant's system
// prompt, the task planner, the MCP server and the terminal (ofini studios), so that no two of them explain it differently.
// Pure data and text; plain English for models. docs/vibe-studio.md shows the table (npm test compares it).
//
//   makes    what it is the right place for           not      what people and models mistake it for -> where that belongs
//   start    tools that begin work there              look     tools that show the result
//   note     what the assistant has to know while it works in this studio

export const STUDIO_MAP = [
  {
    id: "vector", name: "Vector", makes: "logos, icons, illustrations, posters, social graphics: shapes, paths and text that stay sharp at every size",
    not: [["photo editing", "pixel"], ["documents of many pages", "layout"], ["app or website interfaces", "proto"]],
    start: ["new_document"], look: ["describe_page", "screenshot"],
    note: "Prefer clean geometry, few nodes, shared styles and a consistent grid. Everything stays editable.",
  },
  {
    id: "pixel", name: "Pixel", makes: "photos and painted or generated pictures: correction, retouching, cutting out, filters",
    not: [["logos and icons", "vector"], ["moving pictures", "scene"]],
    start: ["open_attachment", "new_document"], look: ["get_histogram", "screenshot"],
    note: "Work non-destructively: keep the original layer, put corrections on adjustment layers and use moderate values.",
  },
  {
    id: "layout", name: "Layout", makes: "designed pages for print and PDF: brochures, magazines, flyers with several pages, master pages, merged certificates",
    not: [["running text such as letters and reports", "document"], ["presentations", "slides"]],
    start: ["new_document", "layout_page"], look: ["describe_page", "screenshot", "preflight_pdf"],
    note: "Respect margins, bleed, baseline rhythm and a clear typographic hierarchy. Repeated elements belong on master pages.",
  },
  {
    id: "code", name: "Code", makes: "websites and web apps that run: HTML, CSS, JavaScript, Markdown and LaTeX files with a live preview",
    not: [["trying out how an interface looks", "proto"], ["a website as a picture", "vector"]],
    start: ["create_website", "create_app"], look: ["check_problems", "preview_state", "screenshot"],
    note: "A project of files with a live preview. Write semantic, accessible, dependency-free code unless the user asks otherwise.",
  },
  {
    id: "document", name: "Office document", makes: "text to read and edit: letters, reports, contracts, papers (Word files)",
    not: [["pages where the design leads", "layout"], ["calculations", "sheet"]],
    start: ["office_new"], look: ["office_read_document", "office_screenshot"],
  },
  {
    id: "sheet", name: "Office spreadsheet", makes: "numbers: tables with formulas, budgets, analysis, charts from data (Excel files)",
    not: [["a table inside a text or a page", "document"]],
    start: ["office_new"], look: ["sheet_describe", "sheet_read_range"],
  },
  {
    id: "slides", name: "Office slides", makes: "presentations a person gives, with notes, transitions and object animations (PowerPoint files)",
    not: [["videos", "scene"], ["one single graphic", "vector"]],
    start: ["office_new"], look: ["slides_describe", "office_screenshot"],
  },
  {
    id: "board", name: "Office whiteboard", makes: "thinking together: sticky notes, mind maps, flow charts, diagrams, plots",
    not: [["finished illustrations", "vector"], ["clickable interfaces", "proto"]],
    start: ["office_new"], look: ["board_describe", "office_screenshot"],
  },
  {
    id: "proto", name: "Proto", labs: true, makes: "interfaces of apps and websites as a design: screens, components, variables, clickable prototypes",
    not: [["code that runs", "code"], ["posters and logos", "vector"], ["presentations", "slides"]],
    start: ["proto_new", "proto_app"], look: ["proto_describe", "proto_screenshot", "proto_lint"],
    note: "The canvas is real HTML and CSS (frames with auto layout, components with variants, variables with modes). Build whole screens with one proto_create call (whole apps: proto_design_system, then proto_app), look with proto_screenshot and finish with proto_lint and proto_a11y.",
  },
  {
    id: "world", name: "World", labs: true, makes: "everything in 3D: objects, rooms, products, materials, light, cameras, and ALL movement of 3D objects and 3D cameras",
    not: [["titles, sound, cuts, video files", "scene"], ["flat drawings that only look like 3D", "vector"]],
    start: ["world_new"], look: ["world_describe", "world_screenshot", "world_lint"],
    note: "Meters, Y up. Build in steps a person can follow, look with world_screenshot after each larger one, and finish with world_lint. Movement is made here with world_animate; world_to_scene puts it into a film.",
  },
  {
    id: "scene", name: "Scene", makes: "video on a timeline: cutting footage, sound, captions, titles, transitions, 2D motion graphics, video export",
    not: [["building or animating 3D objects and 3D cameras: it only shows a World scene as a finished clip", "world"], ["slides a person presents", "slides"], ["one still picture", "pixel"]],
    start: ["scene_new"], look: ["scene_describe", "scene_render_frame"],
    note: "Video editing and 2D motion on a timeline (tracks, clips, keyframes, effects, captions, sound). Look at your work with scene_render_frame; understand footage with scene_transcribe, scene_analyze_audio, scene_detect_shots and scene_sample_frames before you cut. Something 3D that has to move is changed in World (world_animate), never with keyframes here.",
  },
];

/** How work goes from one studio to the next. `tools` do it; without tools it needs nothing. */
export const HANDOFFS = [
  { from: ["vector"], to: ["pixel", "layout"], how: "one document with the same layers: go on working, nothing to convert" },
  { from: ["world"], to: ["scene"], how: "a linked clip that follows the 3D scene; then titles, sound and scene_export", tools: ["world_to_scene"] },
  { from: ["proto"], to: ["code"], how: "tokens and components stay linked with the web project, or are written once", tools: ["proto_code_link", "proto_to_code"] },
  { from: ["sheet"], to: ["document", "slides"], how: "a range as a table, or as data for a chart", tools: ["office_sheet_to_document", "sheet_chart_data"] },
  { from: ["document"], to: ["slides", "sheet"], how: "the outline as a draft of slides, tables as sheets", tools: ["office_document_to_slides", "office_tables_to_sheet"] },
  { from: ["board"], to: ["document"], how: "the notes as a raw text", tools: ["office_board_to_document"] },
];

/** The studio ids tasks can be given to. "office" is the open Office app; "vibe" stands for the assistant itself. */
export const STUDIO_IDS = STUDIO_MAP.map((s) => s.id);
const by = new Map(STUDIO_MAP.map((s) => [s.id, s]));
const nameOf = (id) => by.get(id)?.name || id;
const not = (s, sep = "; ") => s.not.map(([what, where]) => `${what} -> ${nameOf(where)}`).join(sep);

/** The table for the system prompt, one line per studio. */
export function studioTable() {
  return [
    ...STUDIO_MAP.map((s) => `- ${s.name}: ${s.makes}. Not for: ${not(s)}.`),
    `Moving on: ${HANDOFFS.map((h) => `${h.from.map(nameOf).join(", ")} to ${h.to.map(nameOf).join(" or ")}: ${h.how}${h.tools ? ` (${h.tools.join(", ")})` : ""}`).join(". ")}.`,
  ].join("\n");
}

/** One line for small models and tool descriptions. */
export const STUDIO_LINE = "Which studio: logo, icon, graphic = vector; photo = pixel; pages for print = layout; running website or app = code; text = document; numbers = sheet; presentation = slides; diagram, notes = board; interface design = proto; 3D objects and their movement = world; video, titles, sound = scene (a 3D scene gets there with world_to_scene).";

/** What the assistant has to know while this studio is open. */
export function studioNote(studio) {
  if (studio === "office") return "You are working in the Office studio, an office suite: text documents, and every other Office app this version has (office_formats lists them: spreadsheets, presentations, whiteboards). Call office_describe first to see the active document and its kind, then use that app's tools; create documents with office_new. Every edit is one undoable step; never claim a format or app that office_formats does not list.";
  // not in the table yet: tasks go only to studios with tools
  if (studio === "sound") return "You are working in the Sound Studio (Labs preview): beats and songs with drum pads and a step grid. A person can play them there and export them as WAV, but this version has no assistant tools for sound: say that plainly instead of promising a result; you can still help with ideas, chords, rhythms and structure in words.";
  if (studio === "export") return "You are working in the Export studio: choosing formats, sizes and quality. Explain trade-offs briefly.";
  const s = by.get(studio);
  if (!s) return "The user is in Vibe Studio and sees the open document next to the chat. You can drive every studio through tools. Pick the studio that fits the task and say what you are doing.";
  return `You are working in the ${s.name} studio${s.labs ? " (Labs preview)" : ""}: ${s.makes}. ${s.note || ""}${["scene", "proto", "world"].includes(s.id) ? ` Call ${s.look[0]} first and load studio-guide-${s.id}; every tool call is one undo step.` : ""}`;
}

/** What one studio is for and not for, in two sentences (MCP server). */
export function studioScope(id) {
  const s = by.get(id);
  return `For ${s.makes}. Not for: ${not(s)} (other studios of OpenFini).`;
}

/** Studios that people can use and the assistant has no tools for: they are listed, and get no tasks. */
const WITHOUT_TOOLS = [{ id: "sound", name: "Sound", labs: true, makes: "beats and songs with drum pads, a step grid and a timeline, exported as WAV; the assistant has no tools for it yet", not: [["the sound of a film: voice, music under a video, captions", "scene"]], start: [], look: [] }].filter((s) => !by.has(s.id));

/** For people in a terminal and for documentation. */
export function studioRows() {
  return [...STUDIO_MAP, ...WITHOUT_TOOLS].map((s) => ({ id: s.id, name: s.name, makes: s.makes, notFor: s.not.map(([what, where]) => ({ what, use: where })), start: s.start, look: s.look, goesTo: HANDOFFS.filter((h) => h.from.includes(s.id)).flatMap((h) => h.to.map((to) => ({ studio: to, how: h.how, tools: h.tools || [] }))), ...(s.labs ? { labs: true } : {}) }));
}
