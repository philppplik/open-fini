// Which control of the interface belongs to an action of the assistant: the way the pointer goes there (ai-cursor.js).
//   controlOf({ name, input }, app, place?) → { rect(), clip? } | null     the first one that is on screen, else none
//   selectorsOf(name, input, place?) → string[]                      the table alone (tests)
//
// Rules: found through stable attributes (data-tool, data-panel, data-cmd, data-menu, data-control, data-node, data-path …),
// never through words. Nothing is opened, clicked or scrolled for it. A menu stands for its commands only when there is no
// closer control. A control that is hidden, covered or outside of the window does not count.
const tool = (id) => `.of-toolbox [data-tool="${id}"]`;
const panel = (id) => `.of-dock__tab[data-panel="${id}"]`;
const cmd = (id) => `.of-layout [data-cmd="${id}"]`;
const menu = (id) => `.of-menubar sl-dropdown[data-menu="${id}"]:not(.is-fit-hidden)`;
const control = (id) => `[data-control="${id}"]`;
const group = (id) => `.of-tk-ribbon__group[data-group="${id}"]`;
const esc = (s) => String(s).replace(/["\\\n]/g, "\\$&");
const one = (o) => (Array.isArray(o.ids) ? o.ids[0] : o.id);
const row = (id) => (typeof id === "string" ? [`.of-layers [data-node="${esc(id)}"]`, `.of-proto-layers [data-id="${esc(id)}"]`] : []);

const SHAPES = { ellipse: ["ellipse"], line: ["line", "pen"], star: ["star"], polygon: ["polygon"] };
const PROTO = { frame: "frame", rect: "rect", ellipse: "ellipse", line: "line", text: "text", image: "image", vector: "pen" };
const BOARD = { ellipse: "ellipse", circle: "ellipse", diamond: "diamond" };
const kindOf = (o) => (o.nodes?.[0] || o).type;

/** Tool names (whole, or a pattern) → selectors, the closest control first. `o` = arguments, `file` = path of the file. */
const TABLE = [
  // canvas studios
  ["add_shape", (o) => [...(SHAPES[o.type] || []).map(tool), tool("rect"), menu("Shape")]],
  ["add_text", () => [tool("text"), tool("frame-text")]],
  ["add_path", () => [tool("pen")]],
  [/^(add|edit)_table$|^import_csv_to_table$/, () => [tool("table"), menu("Table")]],
  [/^(add|edit)_chart$/, () => [tool("chart")]],
  [/^(import_svg|place_asset|download_image|generate_image|generate_asset)$/, () => [tool("image-frame"), menu("File")]],
  ["add_pixel_layer", () => [control("layer.new"), panel("layers")]],
  ["set_style", (o) => ["opacity", "blend", "visible", "locked", "name"].some((k) => k in o) && !("fill" in o) && !("stroke" in o) ? [...row(one(o)), panel("layers")] : "fontSize" in o || "fontFamily" in o ? [panel("type"), tool("text")] : [panel("appearance"), panel("color")]],
  [/^(transform_layers|transform_layer_3d|rotate_image)$/, () => [panel("transform"), tool("move")]],
  ["align_layers", (o) => [cmd(`align.${o.mode}`), menu("Arrange")]],
  [/^(distribute_layers|grid_layout|snap_layers)$/, () => [cmd("align.left"), menu("Arrange")]],
  ["boolean_layers", (o) => [cmd(`bool.${o.op}`), menu("Shape")]],
  ["group_layers", () => [cmd("arrange.group"), control("layer.group")]],
  ["reorder_layers", (o) => [cmd(/back/.test(o.action) ? "arrange.back" : "arrange.front"), ...row(one(o))]],
  ["duplicate_layers", (o) => [...row(one(o)), menu("Edit")]],
  ["delete_layers", (o) => [control("layer.delete"), ...row(one(o)), menu("Edit")]],
  ["select_layers", (o) => [...row(one(o)), tool("move")]],
  ["crop_image", () => [tool("crop")]],
  ["apply_adjustment", () => [panel("adjustments"), menu("Filter")]],
  [/^(select_area|select_subject)$/, () => [tool("marquee"), menu("Select")]],
  [/^(content_aware_fill|patch_area)$/, () => [tool("clone"), menu("Edit")]],
  [/^(remove_background|edit_image|edit_pixels|auto_correct_suggestion)$/, () => [menu("Filter")]],
  [/^(resize_image|trim_edges|straighten_horizon|set_color_mode|convert_colors)$/, () => [tool("crop"), menu("Document")]],
  [/^(make|extract)_palette$/, () => [panel("color")]],
  ["undo", () => [cmd("edit.undo")]],
  ["redo", () => [cmd("edit.redo")]],
  [/^(export_document|office_export|scene_export|world_export|board_export)$/, () => [cmd("file.export")]],
  [/comment/, () => [panel("comments"), control("board.comment"), control("proto.comment"), cmd("collab.open")]],
  // code
  [/^(read|write|edit|format|rename|delete)_file$|^file_search$/, (o, file) => [file && `.of-tree [data-path="${esc(file)}"]`, panel("code-explorer")]],
  [/^git_/, () => [panel("code-git")]],
  ["add_library", () => [panel("code-libs")]],
  ["set_element_style", () => [panel("style")]],
  ["set_element_attributes", () => [panel("element")]],
  [/^(insert_element|insert_html)$/, () => [panel("code-add")]],
  // Office: document, sheet, slides, board
  [/^office_(apply_format|update_style|set_style|apply_design)$/, () => [panel("doc-styles"), group("text")]],
  [/^office_insert_(table|styled_table|toc|caption|reference|text_box|section_break)$/, () => [group("insert"), menu("Insert")]],
  [/^office_(insert_blocks|rewrite_section|replace_text)$/, () => [group("para")]],
  ["sheet_set_formula", () => [".of-tk-formula__input"]],
  [/^sheet_(write_range|paste_special)$/, () => [".of-tk-formula__input", group("cells")]],
  [/^sheet_(format|add_rule|format_table)$/, () => [group("number"), group("font")]],
  [/^sheet_(add_chart|add_sparkline|pivot|chart_data)$/, () => [group("data"), group("tables"), menu("Insert")]],
  ["sheet_add_sheet", () => [control("sheet.add")]],
  [/^slides_(add_slide|reorder|delete)$/, (o) => [`.of-sl-thumbs [data-id="${esc(o.slide ?? o.id ?? "")}"]`, group("slide")]],
  ["slides_add_shape", (o) => [group(o.type === "text" ? "text" : "shape"), group("insert")]],
  [/^slides_(add_image|insert_chart)$/, () => [group("insert")]],
  [/^slides_(set_text|format_text)$/, () => [group("text")]],
  ["board_add_shape", (o) => [control(`board.${BOARD[o.shape || o.type] || "rect"}`), group("shapes")]],
  ["board_add_sticky", () => [control("board.sticky")]],
  ["board_add_text", () => [control("board.text")]],
  ["board_add_connector", () => [control("board.arrow")]],
  ["board_draw", () => [control("board.pen")]],
  [/^board_(add_|import)/, () => [group("insert")]],
  ["board_arrange", () => [group("arrange"), menu("Arrange")]],
  // Scene: a clip on the timeline is its control
  ["scene_split", (o) => [{ clip: o.id ?? one(o) }, control("scene.razor")]],
  [/^scene_(cut_|remove_|highlight_|beat_cuts)/, () => [control("scene.razor")]],
  [/^scene_(trim_clip|move_clips|set_speed|clip_time|delete_clips|update_clips)$/, (o) => [{ clip: o.id ?? one(o) }, control("scene.select")]],
  [/^scene_(keyframe|animate|behavior|set_easing|stagger|parent)/, () => [control("scene.keyframes"), panel("scene-inspector")]],
  [/^scene_(import_media|place_media|slideshow)$/, () => [panel("scene-media")]],
  [/^scene_(effect|transition|title|lower_third)/, () => [panel("scene-effects")]],
  [/^scene_(markers|beat_markers)$/, () => [control("scene.marker")]],
  ["scene_track", () => [control("scene.track")]],
  ["scene_add_layer", () => [control("scene.track"), menu("Clip")]],
  // Proto
  [/^proto_(create|vector)$/, (o) => [control(`proto.${PROTO[kindOf(o)] || "frame"}`)]],
  [/^proto_(update|move|rename|delete|duplicate)$/, (o) => [...row(one(o)), panel("proto-inspector")]],
  [/^proto_(styles|variables|tokens|design_system)$/, () => [panel("proto-variables")]],
  // World
  [/^world_(create|light|camera)$/, () => [menu("Add"), panel("world-outliner")]],
  ["world_material", () => [panel("world-properties"), panel("world-assets")]],
  [/^world_(edit|arrange|mesh|animate)$/, () => [panel("world-properties"), menu("Object")]],
  // the app
  [/^(set_studio|\w+_to_(scene|slides|sheet|document))$/, () => [".of-studios .of-studio[aria-pressed=true], .of-studios .of-studio[aria-selected=true]"]],
  [/^(new_document|create_website|create_app|\w+_new(_document)?|open_attachment)$/, () => [".of-doctabs .of-doctab.active, .of-doctabs [aria-selected=true]"]],
];

export function unwrap({ name = "", input }) {
  const o = input && typeof input === "object" ? input : {};
  return name === "call_tool" && typeof o.name === "string" ? { name: o.name, input: o.args && typeof o.args === "object" ? o.args : {} } : { name, input: o };
}

export function selectorsOf(name, input = {}, place = null) {
  const found = TABLE.find(([k]) => (typeof k === "string" ? k === name : k.test(name)));
  return found ? found[1](input, place?.file?.path || input.path).filter(Boolean) : [];
}

const inside = (r) => r && r.width > 0 && r.height > 0 && r.left >= 0 && r.top >= 0 && r.left + r.width / 2 < innerWidth && r.top + r.height / 2 < innerHeight;

/** Nothing lies over its middle: no dialog, no open menu, no other panel. */
function free(el, r) {
  const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return !!top && (el.contains(top) || top.contains(el));
}

export function controlOf(call, app, place = null) {
  const { name, input } = unwrap(call);
  for (const s of selectorsOf(name, input, place)) {
    if (s.clip !== undefined) {
      const at = () => (app.studio === "scene" && s.clip ? app.sceneUI?.clipRect?.(s.clip) || null : null);
      if (inside(at())) return { rect: at, key: `clip:${s.clip}` };
    } else if (typeof s === "string") {
      const el = document.querySelector(s);
      const r = el?.getBoundingClientRect();
      if (inside(r) && free(el, r)) return { rect: () => (el.isConnected ? el.getBoundingClientRect() : document.querySelector(s)?.getBoundingClientRect() || null), key: s };
    }
  }
  return null;
}
