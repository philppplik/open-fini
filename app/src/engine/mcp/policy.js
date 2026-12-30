// What an external agent may do (docs/mcp-server.md ▸ Permissions, ADR 0045). Pure data and one decision function, so
// the rules can be read and tested in one place. The person chooses a profile per agent; nothing here can be changed
// by an agent, and no tool leads to this file's state.
//
// Every assistant tool has exactly one class:
//   read     looks at one document                         write   changes one document (undo, or a file journal)
//   create   opens a new document                          ask     leaves the document: saving to disk, sending, network
//   never    not offered to agents in any profile (settings, keys, shell, files of the computer, other agents …)
// A tool this table does not know is "never": a new tool has to be placed here on purpose (tests/mcp/policy.test.js).

export const PROFILES = Object.freeze({
  /** Read shared documents only, whatever a document's own grant says. */
  look: { rank: 0, elevated: false },
  /** The default: change shared documents, ask for everything else. */
  work: { rank: 1, elevated: false },
  /** As work, but exports and steps without undo in the chosen documents do not ask. Needs a time limit. */
  docs: { rank: 2, elevated: true },
  /** As docs, for every open document. Needs a time limit; off unless the person chooses it. */
  free: { rank: 3, elevated: true },
});
export const DEFAULT_PROFILE = "work";

const R = "read";
const W = "write";
const C = "create";
const ask = (kind) => `ask:${kind}`;
const NO = "never";

/** Kinds of "ask" that a person can waive with an elevated profile. Everything else asks every time, in every profile. */
const WAIVABLE = new Set(["export", "history"]);
/** Kinds that change the document or act in its name, so the agent needs the right to change it before it may even ask. */
const NEEDS_WRITE = new Set(["history", "network", "publish", "programs"]);
/** What the approval prompt and the refusal say about a kind. */
export const ASK_REASON = Object.freeze({
  create: "it opens a new document in your window",
  export: "it saves a file on this computer",
  history: "it cannot be undone with Edit ▸ Undo",
  network: "it uses the internet",
  send: "other people would see it",
  publish: "it publishes on the internet",
  logs: "it reads the app's own log",
  programs: "other programs on this computer run such a file or follow it",
});

/** Group (vibe/tools/index.js ▸ TOOL_GROUPS) → [class of its reading tools, class of its changing tools], or "never". */
const GROUPS = {
  Documents: [R, W], "Layers and vector": [R, W], "Pages and master pages": [R, W], Pixel: [R, W], "Image editing": [R, W],
  "Code and websites": [R, W], "Frameworks, libraries and documents": [R, W], LaTeX: [R, W], "Git and publishing": [R, ask("history")],
  "Tables and charts": [R, W], "Office documents": [R, W], "Office suite": [R, W], Presentation: [R, W], Spreadsheets: [R, W],
  Scene: [R, W], "Scene understanding": [R, W], "Scene automation": [R, W], "Scene motion": [R, W], Proto: [R, W], World: [R, W],
  Whiteboard: [R, W], "Imported documents": [R, NO], "System and files": [NO, NO], Color: [R, W], "File formats": [R, W], Export: [R, ask("export")],
  "Power tools": [R, W], "Scripting and checks": [R, W], "Design checks and assets": [R, W], Comments: [R, ask("send")], Collaboration: [NO, NO],
  // the person's own things: settings, keys, memory, files, screen, shell, other programs and models
  Assistant: NO, Extensions: NO, "VS Code extensions": NO, Web: NO, "Knowledge base": NO, Utilities: NO, Terminal: NO, "Local files": NO,
  "Computer use": NO, "App builder": NO, "Model routing": NO, "Appearance and help": NO, Customization: NO, "Diagnostics and security": NO, Agents: NO, Attachments: NO,
};

/** Exceptions from the group rule. */
const TOOLS = {
  // new documents
  new_document: C, start_from: C, office_new_document: C, office_new: C, office_tables_to_sheet: C, office_document_to_slides: C, office_board_to_document: C,
  create_website: C, scene_new: C, proto_new: C, world_new: C, world_to_scene: C,
  // the server has its own versions: undo reaches the agent's own steps only, the front document changes with show_document
  undo: NO, redo: NO, set_studio: NO, find_tools: NO, call_tool: NO, read_result: NO, restore_checkpoint: NO,
  // the path of the file on this computer
  get_save_target: NO,
  // need the chat's attachments or the person's paid image model
  generate_image: NO, edit_image: NO, proto_from_screenshot: NO,
  // runs code against the live app object
  evaluate: NO,
  // starts a TeX engine on the project's files, whose settings files can run any program
  latex_compile: NO,
  // clicks and types in the page of an app, whose code can write its data and send it
  preview_interact: W,
  // files on disk
  office_export: ask("export"), scene_export: ask("export"), world_export: ask("export"),
  // steps that the document's undo does not cover, or that other people see
  delete_file: W, git_push: ask("network"), git_pull: ask("network"), publish_site: ask("publish"), list_publish_targets: NO, add_publish_target: NO,
  search_packages: ask("network"), add_library: ask("network"), scene_import_media: ask("network"), scene_transcribe: ask("network"),
  board_add_comment: ask("send"), post_chat_message: ask("send"),
  resolve_comment: W, list_versions: R, save_version: W, get_collab_status: R,
  // the app's log, redacted (core/log.js)
  get_app_logs: ask("logs"), get_diagnostics: ask("logs"),
};

/** Access class of the capability registry (capabilities/define.js) → class here. */
const ACCESS = { read: R, write: W, destructive: ask("history"), external: ask("network"), exec: NO };

/**
 * The class of a tool: "read", "write", "create", "ask:<kind>" or "never". A tool of the capability registry brings its
 * access class (`access`), which decides unless the table names the tool.
 */
export function toolClass(name, group, readOnly, access = null) {
  if (Object.hasOwn(TOOLS, name)) return TOOLS[name];
  if (access) return Object.hasOwn(ACCESS, access) ? ACCESS[access] : NO;
  const g = Object.hasOwn(GROUPS, group || "") ? GROUPS[group] : NO;
  if (g === NO) return NO;
  return g[readOnly ? 0 : 1];
}


/**
 * Decides one call.
 * @param {string} cls class of the tool
 * @param {{ profile?: string, access?: "read"|"write"|"deny"|null, canChange?: boolean }} o `access`: the grant of the
 *   document the call is for; `canChange`: the agent may change at least one document
 * @returns {{ do: "run"|"ask"|"refuse", kind?: string, why?: string }}
 */
export function decide(cls, { profile = DEFAULT_PROFILE, access = null, canChange = false } = {}) {
  const p = Object.hasOwn(PROFILES, profile) ? PROFILES[profile] : PROFILES.look;
  if (cls === NO || typeof cls !== "string") return { do: "refuse", why: "never" };
  if (access === "deny") return { do: "refuse", why: "document" };
  if (cls === R) return { do: "run" };
  if (p.rank === 0) return { do: "refuse", why: "profile" };
  if (cls === W) return access === "write" ? { do: "run" } : { do: "refuse", why: "document" };
  if (cls === C) return canChange ? { do: "run" } : { do: "ask", kind: "create" };
  const kind = cls.slice(4);
  if (NEEDS_WRITE.has(kind) && access !== "write") return { do: "refuse", why: "document" };
  if (p.elevated && access === "write" && WAIVABLE.has(kind)) return { do: "run" };
  if (kind === "logs" && p === PROFILES.free) return { do: "run" };
  return { do: "ask", kind };
}
