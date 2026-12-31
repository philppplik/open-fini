// Capability checks for extension calls. Pure: maps every RPC method to the permission it needs and decides
// whether a granted set allows a call. Also classifies Vibe tools for the `document` API.
import { normalizeOrigin } from "./manifest.js";

/** Does an origin pattern from a `network:` permission match this origin? */
export function originMatches(pattern, origin) {
  const p = normalizeOrigin(pattern);
  const o = normalizeOrigin(origin);
  if (!p || !o) return false;
  if (p === o) return true;
  const pm = /^(https?):\/\/\*\.([^:/]+)(:\d+)?$/.exec(p);
  const om = /^(https?):\/\/([^:/]+)(:\d+)?$/.exec(o);
  return !!pm && !!om && pm[1] === om[1] && (pm[3] || "") === (om[3] || "") && om[2].endsWith(`.${pm[2]}`);
}

/** Origin of an absolute http(s) URL string, or null. */
export function originOf(url) {
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? u.origin : null;
  } catch {
    return null;
  }
}

/** Is the permission granted? `network:<origin>` is checked with {@link originMatches}. */
export function hasPermission(granted, perm) {
  const set = granted instanceof Set ? granted : new Set(granted || []);
  if (!perm.startsWith("network:")) return set.has(perm);
  for (const g of set) if (g.startsWith("network:") && originMatches(g.slice(8), perm.slice(8))) return true;
  return false;
}

/** RPC method → permission needed ("" = none). Methods missing here do not exist. */
export const METHOD_PERMISSIONS = {
  "ext.hello": "",
  log: "",
  "commands.register": "",
  "commands.execute": "",
  "ui.showMessage": "ui",
  "ui.confirm": "ui",
  "ui.prompt": "ui",
  "ui.form": "ui",
  "ui.openPanel": "ui",
  "ui.setStatus": "ui",
  "document.info": "document.read",
  "document.pageInfo": "document.read",
  "document.readSelection": "document.read",
  "document.readLayers": "document.read",
  "document.listTools": "document.read",
  "document.callTool": "", // decided per tool: read-only tools need document.read, all others document.write
  "document.beginGroup": "document.write",
  "document.endGroup": "document.write",
  "panel.getState": "", // what a panel remembers while OpenFini runs (kit-src.js); nobody else can read it
  "panel.setState": "",
  "studio.current": "",
  "studio.list": "",
  "studio.set": "ui",
  "storage.get": "storage",
  "storage.set": "storage",
  "storage.delete": "storage",
  "storage.keys": "storage",
  "storage.clear": "storage",
  "settings.get": "",
  "settings.getAll": "",
  "network.fetch": "", // decided per URL origin
  "files.open": "files",
  "files.save": "files",
  "document.place": "document.write",
  "document.export": "export",
  "events.subscribe": "", // decided per event
  "vibe.registerTool": "vibe",
  "vibe.registerSkill": "vibe",
  "engines.register": "vibe", // speech, search, knowledge-base loader and OCR engines (platform/engines.js)
  "assets.registerSource": "assets", // a source of the Assets panel (assets/extension-source.js)
  "messages.post": "",
  "theme.get": "",
};

export const EVENT_PERMISSIONS = { documentChanged: "document.read", selectionChanged: "document.read", studioChanged: "" };

/**
 * Decides whether a call is allowed.
 * @returns {{ok: true} | {ok: false, code: string, needed?: string, message: string}}
 */
export function checkPermission(granted, method, params = {}, { toolKind } = {}) {
  if (!(method in METHOD_PERMISSIONS)) return { ok: false, code: "UNKNOWN_METHOD", message: `Unknown method “${method}”.` };
  let need = METHOD_PERMISSIONS[method];
  if (method === "document.callTool") need = toolKind === "read" ? "document.read" : "document.write";
  else if (method === "network.fetch") {
    const o = originOf(params?.url);
    if (!o) return { ok: false, code: "BAD_REQUEST", message: "network.fetch needs an absolute http(s) URL." };
    need = `network:${o}`;
  } else if (method === "events.subscribe") {
    if (!(params?.event in EVENT_PERMISSIONS)) return { ok: false, code: "BAD_REQUEST", message: `Unknown event “${params?.event}”.` };
    need = EVENT_PERMISSIONS[params.event];
  }
  if (!need || hasPermission(granted, need)) return { ok: true };
  return { ok: false, code: "PERMISSION_DENIED", needed: need, message: `This extension is not allowed to call ${method}: it needs the “${need}” permission${need.startsWith("network:") ? " (declare it in the manifest and approve it)" : ""}.` };
}

/**
 * The assistant's tools an extension may call through `document.callTool`: those that read or change open documents.
 * It is a list of what is allowed on purpose. The assistant also has tools that run programs, write files, use the
 * network, the clipboard, the mouse or other tools; each asks the person first, and that question does not exist here.
 * A new tool is closed to extensions until it is added.
 */
const ALLOWED_TOOLS = new Set(
  `get_document_info new_document set_studio undo redo add_page reorder_pages
  list_layers get_selection select_layers screenshot screenshot_layers add_shape add_text add_path import_svg set_style transform_layers group_layers
  delete_layers duplicate_layers reorder_layers align_layers boolean_layers query_layers describe_page describe_selection apply_to_many grid_layout
  distribute_layers snap_layers make_component measure_layers find_replace lint_design fix_design_issues
  layout_page_list layout_page layout_master_list layout_master type_scale column_grid list_merge_fields data_merge layout_merge_list layout_merge_update
  list_effects add_pixel_layer crop_image resize_image rotate_image transform_layer_3d trim_edges apply_adjustment select_area get_histogram
  auto_correct_suggestion edit_pixels remove_background select_subject content_aware_fill patch_area straighten_horizon
  create_website list_files read_file write_file edit_file format_file delete_file rename_file apply_patch file_search get_page_outline select_element
  inspect_element list_elements insert_element insert_html set_element_style set_element_attributes set_page_meta show_page check_problems set_viewport
  get_viewport measure_element set_code_layout preview_query preview_state render_markdown convert_latex_preview create_markdown_document
  latex_outline latex_insert_snippet latex_insert_table latex_insert_figure latex_insert_bibliography latex_fix_errors
  add_table edit_table read_table list_tables import_csv_to_table add_chart edit_chart read_chart
  office_new_document office_read_document office_find office_insert_blocks office_replace_text office_set_style office_apply_format office_insert_table
  office_set_page_setup office_list_sections office_read_section office_rewrite_section office_move_section office_check_accessibility
  office_apply_design office_update_style office_table_style office_insert_section_break office_insert_text_box office_insert_toc
  office_insert_caption office_insert_reference office_track_changes office_design_info office_table_edit office_insert_styled_table office_formats
  office_describe office_new office_tables_to_sheet office_sheet_to_document office_document_to_slides office_board_to_document office_screenshot
  set_color_mode convert_colors preflight_pdf list_supported_formats import_palette_from_text export_palette make_palette extract_palette
  encode_text decode_text transform_file_text calculate convert_units date_calc list_asset_credits`.split(/\s+/),
);
const ALLOWED_STUDIOS = /^(slides|sheet|board|scene|proto|world)_/; // their tools work on the open document ...
const CLOSED_IN_STUDIOS = new Set(["scene_import_media", "scene_transcribe", "scene_export", "world_export", "proto_code_link", "board_add_comment"]); // ... except these: network, speech service, files, other documents, comments in the person's name

/** "read" | "write" | "denied" for a Vibe tool definition. */
export function classifyTool(tool) {
  if (!tool || !(ALLOWED_TOOLS.has(tool.name) || (ALLOWED_STUDIOS.test(tool.name) && !CLOSED_IN_STUDIOS.has(tool.name)))) return "denied";
  return tool.readOnly ? "read" : "write";
}

/** Vibe tool name for an extension tool: ext_<publisher>_<name>_<tool>, at most 64 characters. */
export function vibeToolName(extId, tool) {
  const slug = extId.toLowerCase().replace(/[^a-z0-9]+/g, "_");
  const name = `ext_${slug}_${tool}`;
  if (name.length <= 64) return name;
  let h = 5381;
  for (const ch of extId) h = ((h << 5) + h + ch.charCodeAt(0)) >>> 0;
  return `ext_${slug.slice(0, 64 - 4 - 9 - tool.length - 1)}${h.toString(36).slice(0, 6)}_${tool}`.slice(0, 64);
}

/** Does a shortcut collide with an existing command's shortcut in an overlapping studio scope? */
export function findShortcutConflict(commands, key, studios) {
  const norm = (s) => String(s).toLowerCase();
  for (const c of commands) {
    for (const sc of [c.shortcut, c.altShortcut]) {
      if (!sc || norm(sc) !== norm(key)) continue;
      if (!c.studios || !studios || c.studios.some((s) => studios.includes(s))) return c.id;
    }
  }
  return null;
}
