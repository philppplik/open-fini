// What the assistant is doing, in plain words: "Placing the headline on page 2". Pure (no DOM), never a tool name.
//   doing({ name, input }, doc?, page?, { name }?) → string          one tool call; `page` = the page in front.
//                                 With { name: n } the short form of the pointer: names of n characters (0: only the kind), no place
//   nowText({ plan, fixing, waiting, status, last, doc, page }) → { text, step?, detail? }   the Now line of a run
//   stepText(step) → string                                          the same words for a finished step (the list of steps)
// `status`: session.runStatus (docs/vibe-run-events.md). `last` is the latest event of the run: { type: "thinking" | "text" | "tool_start", name?, input? }.
import { t, N_ } from "../../i18n/index.js";
import { touchedNodes } from "../../vibe/step-ops.js";
import { nameOf, pageOf } from "./places.js";

const LOOKING = N_("Looking at what is there");
const CHECKING = N_("Checking the result");
const MANY = N_("Making several changes");
const MOVE = N_("Moving {what}");
const PLACE = N_("Placing {what}");
const CHANGE = N_("Changing {what}");
const LOOK = N_("Working on the look of {what}");
const REMOVE = N_("Removing {what}");

const FILES = [
  [/\.(css|scss)$/i, N_("Working on the look")],
  [/\.(html?|jsx|tsx|vue|svelte|md)$/i, N_("Working on the page")],
  [/\.(sql|sqlite|db)$|(^|\/)(db|data|schema)\.\w+$/i, N_("Working on the data")],
  [/\.(m?js|ts|py)$/i, N_("Working on what it does")],
];

/** Whole sentences, first match wins. With {what}: the noun or name is filled in. */
const SENTENCES = [
  [/^create_app$/, N_("Setting up the app")],
  [/^create_website$/, N_("Setting up the website")],
  [/^(new_document|office_new|office_new_document|scene_new|proto_new|world_new)$/, N_("Setting up the document")],
  [/^run_app$/, N_("Getting the app to run")],
  [/^check_app$/, N_("Checking the app")],
  [/^(update_plan|propose_plan|task_ledger)$/, N_("Planning the next step")],
  [/^(ask_user)$/, N_("Waiting for your answer")],
  [/^(run_plan|run_script|batch|apply_patch|edit_pixels|data_merge|proto_app)$/, MANY],
  [/screenshot|^scene_render_frame|^(visual_diff|compare_|lint_|preflight|check_|fix_design|world_lint|proto_(lint|a11y|critique|fix))/, CHECKING],
  [/^(web_search|fetch_page|scrape_page|crawl_site|search_assets)$/, N_("Searching the web")],
  [/^(spawn_agent|wait_agent|list_agents|plan_work|work_task|blackboard|cancel_agent)$/, N_("Working on several parts at once")],
  [/^(mcp|ext)_|^run_extension_command$/, N_("Using a connected service")],
  [/^(run_command|git_|add_library)/, N_("Working on the project")],
  [/^(publish_site)$/, N_("Publishing the website")],
  [/^(remember|forget_memory|create_skill|create_tool|use_skill|save_version)$/, N_("Taking notes")],
  [/^(set_(setting|shortcut|theme|model_route|studio|viewport|code_layout)|install_|start_tour|show_me|create_extension|add_publish_target)/, N_("Adjusting the app")],
  [/comment/, N_("Working on the comments")],
  [/^(post_chat_message|share_document)$/, N_("Working with your team")],
  [/^(create_markdown_document|find_replace)$|^office_(insert_blocks|rewrite_section|replace_text)$/, N_("Writing the text")],
  [/^board_explain$/, N_("Preparing the explanation")],
  [/_to_(slides|sheet|document|scene)$/, N_("Setting up the document")],
  [/^(calculate|convert_units|date_calc|evaluate|run_code)$/, N_("Calculating")],
  [/^(read|list|get|find|search|describe|query|inspect|measure|analyze|extract|preview|rag|recall|select|checkpoint$|make_palette|type_scale|column_grid|encode|decode|clipboard|file_search|computer_info|render_|convert_latex|run_doctor|local_(read|list)|latex_(outline|fix)|auto_correct|office_(find|read|list|describe|formats|check|design_info)|layout_page_list|(sheet|slides|board|scene|proto|world)_(describe|materials|read|search|get|transcript|catalog|list|show|detect|sample|index|to_code|chart_data|responsive$))/, LOOKING],
  [/^(generate_image|generate_asset|edit_image)$/, N_("Creating a picture")],
  [/^(apply_adjustment|crop_image|resize_image|rotate_image|trim_edges|remove_background|content_aware_fill|patch_area|straighten_horizon)/, N_("Working on the picture")],
  [/^(sheet_set_formula)$/, N_("Adding a formula")],
  [/^(sheet_write_range|sheet_paste_special)$/, N_("Filling in cells")],
  [/^(sheet_(format|add_rule|format_table|page_setup|group|set_validation))/, N_("Formatting cells")],
  [/^(sheet_(pivot|refresh_pivots|define_name))/, N_("Summing up the data")],
  [/^(office_(set_|apply_|update_|table_style)|slides_(apply_|edit_|format_|set_footer|set_transition)|set_style|set_element_style|world_material$|proto_(styles|variables|tokens|restyle|design_system)|convert_colors|set_color_mode)/, LOOK],
  [/^(align_layers|distribute_layers|grid_layout|snap_layers|reorder_|transform_layers|transform_layer_3d|board_arrange|proto_move|world_arrange|slides_reorder|office_move_section|scene_move_clips)/, MOVE],
  [/^scene_(split|trim|cut|remove_|speed|set_speed|highlight|beat_cuts|clip_time)/, N_("Cutting the video")],
  [/^scene_(keyframe|animate|behavior|set_easing|parent|stagger)/, N_("Animating {what}")],
  [/^world_animate$/, N_("Animating {what}")],
  [/^world_light$/, N_("Setting up the light")],
  [/^world_camera$/, N_("Setting up the camera")],
  [/^scene_(audio|analyze_audio|transcribe|set_transcript)/, N_("Working on the sound")],
  [/export|^latex_compile/, N_("Saving a file")],
  [/(^|_)(delete|remove)(_|$)/, REMOVE],
  [/(^|_)(add|insert|create|place|import|draw|duplicate|title|lower_third|slideshow|captions|auto_captions|transition|write_html|template|layout_page|download_image)(_|$)/, PLACE],
  [/_|^undo$|^redo$/, CHANGE],
];
/** Used as the object of the sentences above. */
const NOUNS = [
  [/heading|headline/, N_("the headline")],
  [/sticky/, N_("a note")],
  [/connector/, N_("a connecting line")],
  [/diagram|subboard/, N_("a diagram")],
  [/math|plot/, N_("a formula")],
  [/chart|sparkline/, N_("a chart")],
  [/table/, N_("a table")],
  [/clip|slideshow/, N_("a clip")],
  [/slide(?!s_)|^slides_(delete|reorder)/, N_("a slide")],
  [/page|master/, N_("a page")],
  [/image|picture|asset|media|figure|svg/, N_("a picture")],
  [/caption/, N_("the captions")],
  [/title|lower_third/, N_("the title")],
  [/text|copy|content/, N_("a text")],
  [/transition/, N_("a transition")],
  [/component/, N_("a component")],
  [/path|draw|vector/, N_("a drawing")],
  [/shape/, N_("a shape")],
  [/file/, N_("a file")],
];
const SHAPES = { rect: N_("a rectangle"), rectangle: N_("a rectangle"), ellipse: N_("a circle"), circle: N_("a circle"), line: N_("a line"), arrow: N_("an arrow"), star: N_("a star"), polygon: N_("a polygon"), text: N_("a text"), image: N_("a picture") };

const quoted = (name) => t("“{name}”", { name });
const short = (s, max = 32) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

function object(name, input, doc, whole, max) {
  const ids = Array.isArray(input.ids) ? input.ids : [input.id, input.node, input.element].filter((x) => typeof x === "string");
  if (ids.length > 1) return t("{n, plural, one {# object} other {# objects}}", { n: ids.length });
  // 3D tools: names, or the objects to make
  const objects = [].concat(input.objects ?? []).map((o) => (typeof o === "string" ? o : o?.name)).filter((s) => typeof s === "string" && s.trim());
  if (objects.length > 1) return t("{n, plural, one {# object} other {# objects}}", { n: objects.length });
  if (max && objects.length) return quoted(short(objects[0].trim(), max));
  const own = max && ids.length ? nameOf(doc, ids[0]) : "";
  if (own) return quoted(short(own, max));
  if (max && typeof input.name === "string" && input.name.trim()) return quoted(short(input.name.trim(), max));
  if (name === "add_text" && input.fontSize >= 32) return t("the headline");
  const shape = SHAPES[input.type] || SHAPES[input.shape];
  if (/shape|layer/.test(name) && shape) return t(shape);
  const noun = NOUNS.find(([re]) => re.test(name));
  return t(noun ? noun[1] : whole ? N_("the design") : N_("a part of the design"));
}

function where(name, input, doc, page) {
  let p = null;
  const ref = input.slide ?? input.pageId ?? input.page;
  const n = Number(ref);
  if (ref != null && ref !== "" && Number.isInteger(n)) p = n > 0 && { kind: "slide" in input ? "slide" : "page", n };
  else if (typeof ref === "string") p = pageOf(doc, ref);
  else {
    const id = Array.isArray(input.ids) ? input.ids[0] : input.id;
    if (typeof id === "string") p = pageOf(doc, id);
    else if (/^add_(text|shape|path|table|chart|pixel_layer)$/.test(name) && page) p = pageOf(doc, page.id);
  }
  return p || null;
}

export function doing({ name = "", input }, doc = null, page = null, brief = null) {
  let args = input && typeof input === "object" ? input : {};
  if (name === "call_tool" && typeof args.name === "string") {
    name = args.name;
    args = args.args && typeof args.args === "object" ? args.args : {};
  }
  if (/^(write|edit|format|delete|rename)_file$/.test(name)) return t(FILES.find(([re]) => re.test(typeof args.path === "string" ? args.path : ""))?.[1] || N_("Working on the files"));
  const sentence = SENTENCES.find(([re]) => re.test(name))?.[1];
  if (!sentence) return t("Working on it");
  if (!sentence.includes("{what}")) return t(sentence);
  const text = t(sentence, { what: object(name, args, doc, sentence === LOOK, brief ? brief.name : 32) });
  if (brief) return text;
  const at = where(name, args, doc, page);
  if (!at || /(^|_)(page|slide)$/.test(name)) return text;
  if (at.kind === "slide") return t("{doing} on slide {n}", { doing: text, n: at.n });
  return at.kind === "page" ? t("{doing} on page {n}", { doing: text, n: at.n }) : t("{doing} in “{name}”", { doing: text, name: at.name });
}

/** What a state means when there is nothing more to say about it. */
const STATES = { preparing: N_("Getting ready"), checking: N_("Checking the result"), network: N_("Waiting for the AI service") };

export function nowText({ plan, fixing, waiting, status, last, doc, page }) {
  if (waiting) return { text: status?.state === "approval" ? t("Waiting for your OK") : t("Waiting for your answer") };
  if (fixing?.state === "checking") return { text: t("Checking the app") };
  if (STATES[status?.state]) return { text: t(STATES[status.state]) };
  const busy = status?.state === "agents" ? status.agents.filter((a) => a.status === "running" || a.status === "queued").length : 0;
  if (busy) return { text: t("{n, plural, one {# helper is working} other {# helpers are working}}", { n: busy }) };
  const list = plan || [];
  const at = list.findIndex((s) => s.status === "active");
  const text = last?.type === "thinking" ? (status && status.progress.steps <= 1 ? t("Thinking about your request") : t("Thinking about the next part")) : last?.type === "text" ? t("Writing an answer") : last?.type === "tool_start" ? doing(last, doc, page) : t("Working on it");
  if (fixing?.state === "fixing") return { text: t("Fixing a problem"), detail: text };
  return at >= 0 ? { text: String(list[at].text).slice(0, 160), step: t("Step {n} of {total}", { n: at + 1, total: list.length }), detail: text } : { text };
}

export function stepText(step) {
  if (step.text) return step.text;
  const { doc, ops } = step.parts.at(-1);
  const node = ops && !doc.office ? touchedNodes(doc.history.entries.filter((e) => e.tag?.step === step.id).flatMap((e) => e.ops))[0] : null;
  return (step.text = doing(step, doc, node?._page));
}
