// The complete OpenFini tool set the Vibe assistant can call.
import { designTools } from "./design.js";
import { pixelTools } from "./pixel.js";
import { pixelAnalysisTools } from "./pixel-analysis.js";
import { webTools } from "./web.js";
import { webViewTools } from "./web-view.js";
import { gitTools } from "./git.js";
import { publishTools } from "./publish.js";
import { metaTools } from "./meta.js";
import { appearanceTools } from "./appearance.js";
import { systemTools } from "./system.js";
import { extensionTools } from "./extensions.js";
import { diagnosticsTools } from "./diagnostics.js";
import { importTools } from "./import.js";
import { layoutDataTools } from "./layout-data.js";
import { frameworkTools } from "./frameworks.js";
import { latexTools } from "./latex.js";
import { officeTools } from "./office.js";
import { officeSuiteTools } from "./office-suite.js";
import { slidesTools } from "./office-slides.js";
import { officeSheetTools } from "./office-sheet.js";
import { officeSheetDepthTools } from "./office-sheet-depth.js";
import { officeBoardTools } from "./office-board.js";
import { officeSemanticTools } from "./office-semantic.js";
import { officeDesignTools } from "./office-design.js";
import { textcodecTools } from "./textcodec.js";
import { customizationTools } from "./customization.js";
import { formatTools } from "./formats.js";
import { exportTools } from "./export.js";
import { powerTools } from "./power.js";
import { agentTools } from "./agents.js";
import { attachmentTools } from "./attachments.js";
import { saveTargetTools } from "./save-target.js";
import { collabTools } from "./collab.js";
import { commentTools } from "./comments.js";
import { vscodeTools } from "./vscode.js";
import { routingTools } from "./routing.js";
import { webAccessTools } from "./web-access.js";
import { colorTools } from "./color.js";
import { pixelEditTools } from "./pixel-edit.js";
import { knowledgeTools } from "./knowledge.js";
import { utilityTools } from "./utility.js";
import { terminalTools } from "./terminal.js";
import { localFileTools } from "./local-files.js";
import { scriptTools } from "./script.js";
import { designAssistTools } from "./design-assist.js";
import { sceneTools } from "./scene.js";
import { sceneUnderstandTools } from "./scene-understand.js";
import { sceneMotionTools } from "./scene-motion.js";
import { sceneDesignTools } from "./scene-design.js";
import { computerTools } from "./computer.js";
import { protoTools } from "./proto.js";
import { capabilityTools } from "./capabilities.js";
import { assetTools } from "./assets.js";
import { appBuilderTools } from "./app-builder.js";

/**
 * @param {import("../../core/app.js").App} app
 * @param {object} ctx session context: { images, knowledge, memory, skills, ask, plan, customTools }
 */
export function createOpenFiniTools(app, ctx = {}) {
  return withVerifyHints([...designTools(app, ctx), ...pixelTools(app, ctx), ...pixelAnalysisTools(app, ctx), ...webTools(app, ctx), ...webViewTools(app, ctx), ...gitTools(app, ctx), ...publishTools(app, ctx), ...metaTools(app, ctx), ...appearanceTools(app, ctx), ...systemTools(app, ctx), ...extensionTools(app, ctx), ...diagnosticsTools(app, ctx), ...importTools(app, ctx), ...layoutDataTools(app, ctx), ...frameworkTools(app, ctx), ...latexTools(app, ctx), ...textcodecTools(app, ctx), ...customizationTools(app, ctx), ...officeTools(app, ctx), ...officeSuiteTools(app, ctx), ...officeSheetTools(app, ctx), ...officeSheetDepthTools(app, ctx), ...slidesTools(app, ctx), ...officeBoardTools(app, ctx), ...officeSemanticTools(app, ctx), ...officeDesignTools(app, ctx), ...formatTools(app, ctx), ...exportTools(app, ctx), ...powerTools(app, ctx), ...agentTools(app, ctx), ...attachmentTools(app, ctx), ...saveTargetTools(app, ctx), ...collabTools(app, ctx), ...commentTools(app, ctx), ...vscodeTools(app, ctx), ...routingTools(app, ctx), ...webAccessTools(app, ctx), ...colorTools(app, ctx), ...pixelEditTools(app, ctx), ...knowledgeTools(app, ctx), ...utilityTools(app, ctx), ...terminalTools(app, ctx), ...localFileTools(app, ctx), ...scriptTools(app, ctx), ...designAssistTools(app, ctx), ...sceneTools(app, ctx), ...sceneUnderstandTools(app, ctx), ...sceneDesignTools(app, ctx), ...sceneMotionTools(app, ctx), ...computerTools(app, ctx), ...protoTools(app, ctx), ...appBuilderTools(app, ctx), ...assetTools(app, ctx), ...capabilityTools(app)]);
}

/** Tools grouped for the UI. */
export const TOOL_GROUPS = {
  Documents: ["get_document_info", "get_save_target", "new_document", "set_studio", "undo", "redo", "add_page"],
  "Layers and vector": ["list_layers", "get_selection", "select_layers", "screenshot", "add_shape", "add_text", "add_path", "import_svg", "set_style", "transform_layers", "group_layers", "delete_layers", "duplicate_layers", "reorder_layers", "reorder_pages", "align_layers", "boolean_layers"],
  "Pages and master pages": ["layout_page_list", "layout_page", "layout_master_list", "layout_master", "layout_master_delete"],
  Pixel: ["list_effects", "add_pixel_layer", "crop_image", "resize_image", "rotate_image", "transform_layer_3d", "trim_edges", "apply_adjustment", "select_area", "generate_image", "edit_image", "get_histogram", "auto_correct_suggestion"],
  "App builder": ["propose_plan", "create_app", "check_app", "run_app"],
  "Code and websites": ["create_website", "list_files", "read_file", "write_file", "edit_file", "format_file", "delete_file", "rename_file", "apply_patch", "file_search", "get_page_outline", "select_element", "inspect_element", "list_elements", "insert_element", "insert_html", "set_element_style", "set_element_attributes", "set_page_meta", "show_page", "check_problems", "set_viewport", "get_viewport", "measure_element", "set_code_layout", "preview_query", "preview_state", "preview_interact"],
  "Image editing": ["edit_pixels", "remove_background", "select_subject", "content_aware_fill", "patch_area", "straighten_horizon"],
  "Frameworks, libraries and documents": ["list_templates", "list_libraries", "search_packages", "add_library", "render_markdown", "convert_latex_preview", "create_markdown_document"],
  LaTeX: ["latex_outline", "latex_compile", "latex_insert_snippet", "latex_insert_table", "latex_insert_figure", "latex_insert_bibliography", "latex_fix_errors"],
  "Git and publishing": ["git_init", "git_status", "git_diff", "git_log", "git_commit", "git_branch", "git_checkout", "git_restore", "git_push", "git_pull", "list_publish_targets", "add_publish_target", "preflight_site", "publish_site"],
  "Tables and charts": ["add_table", "edit_table", "read_table", "list_tables", "import_csv_to_table", "add_chart", "edit_chart", "read_chart"],
  "Office documents": ["office_new_document", "office_read_document", "office_find", "office_insert_blocks", "office_replace_text", "office_set_style", "office_apply_format", "office_insert_table", "office_set_page_setup", "office_export", "office_list_sections", "office_read_section", "office_rewrite_section", "office_move_section", "office_check_accessibility", "office_apply_design", "office_update_style", "office_table_style", "office_insert_section_break", "office_insert_text_box", "office_insert_toc", "office_insert_caption", "office_insert_reference", "office_mail_merge", "office_track_changes", "office_design_info", "office_table_edit", "office_insert_styled_table"],
  "Office suite": ["office_formats", "office_list_documents", "office_describe", "office_new", "office_tables_to_sheet", "office_sheet_to_document", "office_document_to_slides", "office_board_to_document", "office_screenshot"],
  Presentation: ["slides_describe", "slides_add_slide", "slides_delete", "slides_set_text", "slides_add_shape", "slides_add_image", "slides_apply_layout", "slides_apply_theme", "slides_reorder", "slides_set_notes", "slides_set_transition", "slides_animate", "slides_format_text", "slides_set_footer", "slides_edit_master", "slides_edit_layout", "slides_apply_design", "slides_insert_chart", "slides_refresh_charts"],
  Spreadsheets: ["sheet_describe", "sheet_read_range", "sheet_write_range", "sheet_set_formula", "sheet_format", "sheet_add_sheet", "sheet_add_chart", "sheet_add_rule", "sheet_format_table", "sheet_define_name", "sheet_set_validation", "sheet_paste_special", "sheet_group", "sheet_page_setup", "sheet_pivot", "sheet_refresh_pivots", "sheet_add_sparkline", "sheet_chart_data"],
  Scene: ["scene_describe", "scene_catalog", "scene_new", "scene_set_format", "scene_track", "scene_import_media", "scene_place_media", "scene_add_layer", "scene_move_clips", "scene_trim_clip", "scene_split", "scene_delete_clips", "scene_set_speed", "scene_update_clips", "scene_transition", "scene_keyframes", "scene_set_easing", "scene_precompose", "scene_effect", "scene_audio", "scene_markers", "scene_cut_ranges", "scene_captions", "scene_captions_export", "scene_render_frame", "scene_show", "scene_export", "scene_templates", "scene_add_template", "scene_controls", "scene_make_control"],
  "Scene understanding": ["scene_transcribe", "scene_set_transcript", "scene_transcript", "scene_detect_shots", "scene_analyze_audio", "scene_sample_frames", "scene_index_note", "scene_search"],
  "Scene automation": ["scene_cut_transcript", "scene_remove_silences", "scene_remove_fillers", "scene_auto_captions", "scene_highlight_reel", "scene_reframe", "scene_animate_clip", "scene_title", "scene_lower_third", "scene_slideshow", "scene_beat_cuts"],
  "Scene motion": ["scene_parent", "scene_behavior", "scene_stagger", "scene_keyframe_edit", "scene_clip_time", "scene_link", "scene_effect_order", "scene_animate_with_sound", "scene_beat_markers", "scene_text_motion", "scene_draw_path", "scene_add_chart", "scene_repeat", "scene_matte", "scene_motion_path"],
  Proto: ["proto_describe", "proto_get_node", "proto_search", "proto_screenshot", "proto_new", "proto_create", "proto_write_html", "proto_update", "proto_vector", "proto_move", "proto_delete", "proto_duplicate", "proto_component", "proto_variables", "proto_styles", "proto_tokens", "proto_to_code", "proto_code_link", "proto_lint", "proto_fix", "proto_responsive", "proto_content", "proto_rename", "proto_from_screenshot", "proto_interaction", "proto_design_system", "proto_app", "proto_restyle", "proto_responsive_variant", "proto_extract_components", "proto_a11y", "proto_copy", "proto_critique", "proto_template"],
  World: ["world_describe", "world_screenshot", "world_lint", "world_materials", "world_new", "world_create", "world_edit", "world_arrange", "world_mesh", "world_material", "world_light", "world_camera", "world_animate", "world_to_scene", "world_export"],
  Sound: ["sound_describe", "sound_new", "sound_song", "sound_track", "sound_clip", "sound_notes", "sound_play", "sound_export"],
  Whiteboard: ["board_describe", "board_add_shape", "board_add_sticky", "board_add_text", "board_add_connector", "board_update", "board_delete", "board_arrange", "board_page", "board_import", "board_export", "board_add_table", "board_edit_table", "board_add_chart", "board_add_plot", "board_add_math", "board_add_subboard", "board_add_diagram", "board_draw", "board_list_comments", "board_add_comment"],
  "Imported documents": ["get_import_report", "list_pdf_pages", "describe_document_pages", "extract_pdf_text"],
  "System and files": ["get_platform_info", "list_recent_files"],
  Extensions: ["list_extensions", "run_extension_command", "install_extension_from_url", "create_extension"],
  "VS Code extensions": ["search_vscode_extensions", "install_vscode_extension", "list_vscode_extensions", "describe_vscode_extension"],
  Web: ["web_search", "fetch_page", "scrape_page", "crawl_site", "http_request", "download_image"],
  "Knowledge base": ["rag_add_source", "rag_search", "rag_list", "rag_remove"],
  Utilities: ["calculate", "convert_units", "date_calc", "run_code", "clipboard_read"],
  Terminal: ["run_command"],
  "Local files": ["local_list_folders", "local_list_files", "local_read_file", "local_write_file"],
  "Computer use": ["computer", "computer_info"],
  "Model routing": ["get_model_route", "set_model_route"],
  "Appearance and help": ["list_themes", "set_theme", "start_tour", "show_me", "list_commands"],
  Color: ["set_color_mode", "convert_colors", "preflight_pdf"],
  "File formats": ["list_supported_formats", "import_palette_from_text", "export_palette"],
  Export: ["list_export_options", "export_document"],
  Customization: ["get_settings", "set_setting", "list_shortcuts", "set_shortcut", "export_profile"],
  "Diagnostics and security": ["get_app_logs", "get_diagnostics", "get_security_status", "run_doctor"],
  "Text and encoding": ["encode_text", "decode_text", "transform_file_text"],
  Assistant: ["search_knowledge", "remember", "recall_memory", "forget_memory", "use_skill", "create_skill", "ask_user", "update_plan", "task_ledger", "suggest_capability", "create_tool"],
  "Power tools": ["run_plan", "query_layers", "describe_page", "describe_selection", "apply_to_many", "evaluate", "screenshot_layers", "compare_screenshots", "grid_layout", "distribute_layers", "snap_layers", "make_component"],
  "Scripting and checks": ["run_script", "find_tools", "call_tool", "read_result", "checkpoint", "restore_checkpoint", "visual_diff", "measure_layers", "find_replace"],
  "Design checks and assets": ["lint_design", "fix_design_issues", "generate_asset", "make_palette", "extract_palette", "type_scale", "column_grid", "list_merge_fields", "data_merge", "search_assets", "place_asset", "list_asset_credits"],
  Agents: ["spawn_agent", "wait_agent", "list_agents", "cancel_agent", "plan_work", "work_task", "blackboard"],
  Attachments: ["list_attachments", "open_attachment"],
  Comments: ["list_comments", "get_comment_context", "add_comment", "reply_comment", "resolve_comment"],
  Collaboration: ["get_collab_status", "read_chat", "post_chat_message", "list_versions", "save_version", "share_document", "get_sharing_status", "list_shared_documents"],
};

/** How to check the result of a write tool, per UI group (appended as "Verify with ..." unless the tool says it). */
export const VERIFY_WITH = {
  Documents: "get_document_info",
  "Layers and vector": "describe_page or screenshot",
  "Pages and master pages": "layout_page_list or screenshot",
  Pixel: "screenshot or get_histogram",
  "Image editing": "screenshot",
  "App builder": "check_app",
  "Code and websites": "check_problems and screenshot",
  "Frameworks, libraries and documents": "list_files and check_problems",
  "Git and publishing": "git_status",
  "Tables and charts": "read_table or read_chart",
  "Office documents": "office_read_document",
  "Office suite": "office_describe",
  Presentation: "slides_describe",
  Spreadsheets: "sheet_read_range",
  Scene: "scene_describe or scene_render_frame",
  "Scene understanding": "scene_describe or scene_search",
  "Scene automation": "scene_describe and scene_render_frame",
  "Scene motion": "scene_describe and scene_render_frame",
  Proto: "proto_describe and proto_screenshot",
  World: "world_screenshot and world_lint",
  Sound: "sound_describe",
  Whiteboard: "board_describe",
  "Imported documents": "get_import_report",
  "System and files": "get_platform_info",
  Extensions: "list_extensions",
  "VS Code extensions": "list_vscode_extensions",
  Web: "the returned data",
  "Model routing": "get_model_route",
  "Appearance and help": "list_themes",
  Color: "preflight_pdf or screenshot",
  "File formats": "export_palette",
  Export: "list_export_options",
  Customization: "get_settings or list_shortcuts",
  "Diagnostics and security": "get_diagnostics",
  "Text and encoding": "read_file",
  Assistant: "the returned result",
  "Power tools": "describe_page or screenshot_layers",
  "Scripting and checks": "checkpoint (action diff), visual_diff or describe_page",
  "Design checks and assets": "lint_design, describe_page or screenshot",
  Agents: "work_task or list_agents",
  Attachments: "list_attachments",
  Comments: "list_comments",
  Collaboration: "get_collab_status or list_versions",
  LaTeX: "latex_outline and check_problems",
  "Knowledge base": "rag_list or rag_search",
  Utilities: "the returned result",
  Terminal: "the exit code and output",
  "Local files": "local_read_file",
  "Computer use": "the screenshot that comes back",
};

function withVerifyHints(tools) {
  const groupOf = new Map();
  for (const [g, names] of Object.entries(TOOL_GROUPS)) for (const n of names) groupOf.set(n, g);
  for (const t of tools) {
    if (t.readOnly || /\bverif/i.test(t.description)) continue;
    const hint = VERIFY_WITH[groupOf.get(t.name)];
    if (hint) t.description = `${t.description.trimEnd()} Verify with ${hint}.`;
  }
  return tools;
}
