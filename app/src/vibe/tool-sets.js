// The tools that are listed for the model at once; script-lib.js ▸ advertisedTools puts the list together.

/**
 * Always listed, whatever the user works on: look, find and call any other tool, batch, undo, skills, the person. A model
 * chooses badly from more than 30 to 50 tools, so the compact list is at most 15 core tools plus 20 per studio.
 */
export const CORE_TOOLS = ["get_document_info", "new_document", "screenshot", "find_tools", "call_tool", "read_result", "run_plan", "run_script", "undo", "use_skill", "ask_user", "show_me", "update_plan", "task_ledger", "spawn_agent", "wait_agent"];
/** Tools of a Labs preview and its preference: while it is off, they are not listed; a call says how to turn it on. */
export const LABS_TOOLS = { board_explain: "labsExplain" };
/** What is listed for the studio or Office app that is open. Everything else is one find_tools call away. */
export const STUDIO_TOOLSETS = {
  // nothing is open yet: ways to begin
  vibe: ["create_website", "create_app", "office_new", "office_formats", "scene_new", "proto_new", "world_new", "set_studio", "generate_image", "search_assets", "list_attachments", "open_attachment", "web_search", "fetch_page", "make_palette", "list_recent_files", "search_knowledge", "remember", "suggest_capability"],
  vector: ["list_layers", "query_layers", "describe_page", "describe_selection", "add_shape", "add_text", "add_path", "import_svg", "set_style", "transform_layers", "delete_layers", "group_layers", "align_layers", "grid_layout", "boolean_layers", "apply_to_many", "generate_asset", "lint_design", "fix_design_issues", "export_document"],
  pixel: ["list_layers", "describe_page", "list_effects", "add_pixel_layer", "apply_adjustment", "crop_image", "resize_image", "rotate_image", "select_area", "select_subject", "remove_background", "content_aware_fill", "edit_pixels", "generate_image", "edit_image", "get_histogram", "auto_correct_suggestion", "set_style", "transform_layers", "export_document"],
  layout: ["layout_page_list", "layout_page", "layout_master_list", "layout_master", "list_layers", "query_layers", "describe_page", "add_shape", "add_text", "set_style", "transform_layers", "delete_layers", "add_table", "edit_table", "add_chart", "column_grid", "lint_design", "preflight_pdf", "export_document"],
  code: ["create_website", "list_files", "read_file", "write_file", "edit_file", "apply_patch", "file_search", "rename_file", "delete_file", "get_page_outline", "inspect_element", "set_element_style", "insert_html", "show_page", "set_viewport", "preview_query", "preview_interact", "check_problems", "search_packages", "add_library"],
  // an app of the app builder, from the plan on
  app: ["propose_plan", "create_app", "check_app", "run_app", "list_files", "read_file", "write_file", "edit_file", "apply_patch", "file_search", "rename_file", "delete_file", "get_page_outline", "inspect_element", "set_element_style", "show_page", "set_viewport", "preview_query", "preview_interact", "check_problems"],
  document: ["office_describe", "office_new", "office_read_document", "office_list_sections", "office_read_section", "office_rewrite_section", "office_find", "office_replace_text", "office_insert_blocks", "office_set_style", "office_apply_format", "office_insert_table", "office_table_edit", "office_insert_toc", "office_set_page_setup", "office_apply_design", "office_track_changes", "office_check_accessibility", "office_screenshot", "office_export"],
  sheet: ["office_describe", "office_screenshot", "sheet_describe", "sheet_read_range", "sheet_write_range", "sheet_set_formula", "sheet_format", "sheet_add_sheet", "sheet_add_chart", "sheet_add_rule", "sheet_format_table", "sheet_define_name", "sheet_set_validation", "sheet_paste_special", "sheet_group", "sheet_page_setup", "sheet_pivot", "sheet_refresh_pivots", "sheet_add_sparkline", "sheet_chart_data"],
  slides: ["office_describe", "office_screenshot", "slides_describe", "slides_add_slide", "slides_delete", "slides_set_text", "slides_add_shape", "slides_add_image", "slides_apply_layout", "slides_apply_theme", "slides_reorder", "slides_set_notes", "slides_set_transition", "slides_format_text", "slides_set_footer", "slides_edit_master", "slides_edit_layout", "slides_apply_design", "slides_insert_chart", "slides_refresh_charts"],
  board: ["office_describe", "office_screenshot", "board_describe", "board_add_shape", "board_add_sticky", "board_add_text", "board_add_connector", "board_update", "board_delete", "board_arrange", "board_page", "board_explain", "board_export", "board_add_table", "board_edit_table", "board_add_chart", "board_add_plot", "board_add_math", "board_add_diagram", "board_draw"],
  scene: ["scene_describe", "scene_import_media", "scene_place_media", "scene_add_layer", "scene_move_clips", "scene_trim_clip", "scene_split", "scene_delete_clips", "scene_set_speed", "scene_update_clips", "scene_transition", "scene_keyframes", "scene_effect", "scene_audio", "scene_captions", "scene_transcript", "scene_cut_transcript", "scene_title", "scene_render_frame", "scene_export"],
  proto: ["proto_describe", "proto_get_node", "proto_search", "proto_screenshot", "proto_create", "proto_write_html", "proto_update", "proto_move", "proto_delete", "proto_duplicate", "proto_component", "proto_variables", "proto_styles", "proto_tokens", "proto_interaction", "proto_design_system", "proto_responsive", "proto_to_code", "proto_lint", "proto_fix"],
  world: ["world_describe", "world_screenshot", "world_lint", "world_materials", "world_new", "world_create", "world_edit", "world_arrange", "world_mesh", "world_material", "world_light", "world_camera", "world_animate", "world_to_scene", "world_export"],
};

/**
 * The list for a small job ("change this headline"): what every job needs plus the ten most used tools of the studio that
 * is open. A free or local model reads the whole list before its first word, with every request, so each tool costs time.
 * Larger jobs, and small ones that turn out larger, get CORE_TOOLS and STUDIO_TOOLSETS.
 */
export const ESSENTIAL_TOOLS = ["find_tools", "call_tool", "screenshot", "undo", "ask_user", "use_skill"];
export const ESSENTIAL_STUDIO = {
  vector: ["list_layers", "describe_page", "add_shape", "add_text", "set_style", "transform_layers", "delete_layers", "align_layers", "export_document"],
  pixel: ["list_layers", "describe_page", "apply_adjustment", "crop_image", "resize_image", "select_subject", "remove_background", "generate_image", "edit_image", "add_text"],
  layout: ["layout_page", "list_layers", "describe_page", "add_text", "set_style", "transform_layers", "delete_layers", "export_document"],
  code: ["list_files", "read_file", "write_file", "edit_file", "file_search", "get_page_outline", "set_element_style", "insert_html", "show_page", "check_problems"],
  document: ["office_describe", "office_read_section", "office_find", "office_replace_text", "office_rewrite_section", "office_insert_blocks", "office_set_style", "office_insert_table", "office_list_sections"],
  sheet: ["sheet_describe", "sheet_read_range", "sheet_write_range", "sheet_set_formula", "sheet_format", "sheet_add_chart", "sheet_add_rule", "sheet_format_table", "sheet_add_sheet", "office_screenshot"],
  slides: ["slides_describe", "slides_add_slide", "slides_delete", "slides_set_text", "slides_add_shape", "slides_add_image", "slides_apply_layout", "slides_apply_theme", "slides_format_text", "office_screenshot"],
  board: ["board_describe", "board_add_shape", "board_add_sticky", "board_add_text", "board_add_connector", "board_update", "board_delete", "board_arrange", "office_screenshot"],
  scene: ["scene_describe", "scene_add_layer", "scene_place_media", "scene_move_clips", "scene_trim_clip", "scene_split", "scene_delete_clips", "scene_update_clips", "scene_transition"],
  proto: ["proto_describe", "proto_get_node", "proto_search", "proto_screenshot", "proto_create", "proto_update", "proto_move", "proto_delete", "proto_duplicate", "proto_styles"],
  world: ["world_describe", "world_screenshot", "world_create", "world_edit", "world_material", "world_light", "world_export"],
};
