// Settings sidebar model: sections under group headings, pages of the big sections, the search index. Pure (no DOM), unit tested.

import { N_ } from "../i18n/index.js";

/** Group headings in display order; `ids` are the section ids each one holds. */
export const NAV_GROUPS = [
  { id: "app", title: N_("App"), ids: ["general", "appearance", "accessibility", "shortcuts", "onboarding", "defaults", "profiles"] },
  { id: "studios", title: N_("Studios and tools"), ids: ["studios", "canvas", "code", "toolbox", "layout"] },
  { id: "ai", title: N_("AI"), ids: ["ai"] },
  { id: "privacy", title: N_("Collaboration and privacy"), ids: ["collab", "security"] },
  { id: "advanced", title: N_("Advanced"), ids: ["labs", "extensions", "commandline", "troubleshooting", "about"] },
];

/**
 * Splits `sections` into [{ id, title, sections }] following NAV_GROUPS. A section that no group knows (added by an
 * extension) lands in "Advanced". Empty groups are dropped, so a search shows only the headings that still have rows.
 */
export function groupSections(sections) {
  const known = new Set(NAV_GROUPS.flatMap((g) => g.ids));
  return NAV_GROUPS.map((g) => ({
    id: g.id,
    title: g.title,
    sections: [...g.ids.map((id) => sections.find((s) => s.id === id)).filter(Boolean), ...(g.id === "advanced" ? sections.filter((s) => !known.has(s.id)) : [])],
  })).filter((g) => g.sections.length);
}

// ------------------------------------------------------------------------------------------------ pages

/**
 * Sections with many settings open into pages. `groups`: titles of the section's groups on the page (a group that no
 * page names, for example one added by an extension, stands on the first page). `panel`: a panel of ui/vibe/settings-ai.js.
 * `caption`: a quiet heading above the page in the sidebar. `find`: settings inside panels that load later, for the search.
 */
export const PAGES = {
  code: [
    { id: "editor", label: N_("Editor"), groups: ["Editor", "Syntax colors"] },
    { id: "suggestions", label: N_("Suggestions"), groups: ["Suggestions", "Hover and swatches"] },
    { id: "files", label: N_("Files and source control"), groups: ["Folders and files on disk", "Source control and publishing"] },
    { id: "preview", label: N_("Website preview"), groups: ["Website preview"] },
    { id: "latex", label: N_("LaTeX"), groups: ["LaTeX"] },
  ],
  ai: [
    { id: "features", label: N_("AI features"), groups: ["AI features"] },
    { id: "chat", label: N_("Chat appearance"), groups: ["Chat appearance"], keywords: "bubble font size avatar" },
    { id: "models", caption: N_("Models"), label: N_("Models and connections"), panel: "models", keywords: "provider api key openrouter openai anthropic gemini deepseek xai ollama lm studio account fallback route vault passphrase", find: ["Connections", "Image generation", "Knowledge search (optional)", "Standing instructions", N_("Steps in one run"), "Chats running at the same time", "Sub-agent model", "Steps per sub-agent"] },
    { id: "local", label: N_("On this device"), panel: "local", keywords: "local offline private free download llama gguf model", find: [N_("Private AI on this device")] },
    { id: "skills", caption: N_("Assistant"), label: N_("Skills"), panel: "skills", keywords: "skill instructions import export pack" },
    { id: "knowledge", label: N_("Knowledge"), panel: "knowledge", keywords: "documents search rag embedding index", find: ["Test search"] },
    { id: "memory", label: N_("Memory"), panel: "memory", keywords: "remember preferences facts", find: [N_("Use memory across chats"), N_("Save memories without asking"), N_("Memories per request"), N_("Add a memory")] },
    { id: "voice", label: N_("Voice"), panel: "voice", keywords: "speech read aloud speed engine", find: [N_("Read Vibe's replies aloud"), N_("Expressive reading"), N_("Only voices that run on this device")] },
    { id: "tools", caption: N_("Tools and agents"), label: N_("Tools and MCP"), panel: "tools", keywords: "mcp servers custom tools node extension", find: ["Your tools", "MCP servers"] },
    { id: "mcp", label: N_("MCP server"), panel: "mcp", keywords: "claude code cursor vs code token port agent proto" },
    { id: "web", caption: N_("Permissions"), label: N_("Web access"), panel: "web", keywords: "search internet domain fetch download searxng brave wikipedia", find: [N_("Allow the assistant to use the web"), N_("Web search backend"), N_("Always allowed"), N_("Blocked"), N_("Timeout (seconds)")] },
    { id: "terminal", label: N_("Terminal"), panel: "terminal", keywords: "command program shell run", find: [N_("Allow the assistant to run commands"), N_("Allowed programs"), N_("Denied programs"), N_("Time limit (seconds)")] },
    { id: "files", label: N_("Local files"), panel: "files", keywords: "folder grant read write disk", find: [N_("Allow the assistant to use local files"), N_("Granted folders"), N_("Audit log")] },
    { id: "computer", label: N_("Computer use"), panel: "computer", keywords: "screen mouse keyboard screenshot control", find: [N_("Allow the assistant to use this computer")] },
    { id: "logging", label: N_("Logging and actions"), panel: "logging", keywords: "log runs usage tokens cost right-click", find: [N_("Right-click AI"), N_("Logging")] },
  ],
  security: [
    { id: "overview", label: N_("Security check"), groups: ["Security check", "Network", "Collaboration", "Opening files and links"] },
    { id: "programs", label: N_("Programs and terminal"), groups: ["Programs and terminal"], find: [N_("Ask before programs run in a new folder"), N_("Trusted folders"), N_("Commands of the assistant")] },
    { id: "lock", label: N_("App lock"), groups: ["App lock"] },
    { id: "data", label: N_("Privacy tools"), groups: ["Privacy tools", "Integrity", "Reset"] },
  ],
};

/** Every place the dialog can show: a section without pages, or the pages of a section ("ai.models"). Nothing is dropped. */
export function settingsPages(sections, defs = PAGES) {
  return sections.flatMap((s) => {
    const pages = defs[s.id];
    if (!pages) return [{ ...s, section: s.id }];
    const named = new Set(pages.flatMap((p) => p.groups || []));
    return pages.map((p, i) => ({
      ...p,
      id: `${s.id}.${p.id}`,
      section: s.id,
      parent: s.label,
      icon: s.icon,
      lead: i === 0 ? s.lead : "",
      keywords: i === 0 ? `${s.keywords || ""} ${p.keywords || ""}` : p.keywords || "",
      groups: s.groups.filter((g) => (p.groups || []).includes(g.title) || (i === 0 && !named.has(g.title))),
    }));
  });
}

/** The page for a link: a page id ("ai.web"), a section with a tab ("ai", "web"), a section, or nothing. */
export function resolvePage(pages, section, tab = null) {
  return pages.find((p) => tab && p.id === `${section}.${tab}`) || pages.find((p) => p.id === section) || pages.find((p) => p.section === section) || null;
}

/**
 * One entry per setting and page for the search. `tr` translates; the English text is found in every language too.
 * → [{ page, label, hint, path, text }]
 */
export function searchIndex(pages, tr = (s) => s) {
  const out = [];
  const both = (...l) => l.filter((s) => typeof s === "string" && s).flatMap((s) => [s, tr(s)]).join(" ").toLowerCase();
  for (const p of pages) {
    const path = [p.parent, p.label].filter(Boolean).map(tr).join(" ▸ ");
    out.push({ page: p.id, label: tr(p.label), hint: p.parent ? tr(p.parent) : "", path, isPage: true, title: both(p.label), text: both(p.label, p.parent, p.keywords, p.lead) });
    for (const g of p.groups) {
      for (const i of g.items) {
        if (i.when && !i.when()) continue;
        const name = i.label || { language: "Language", storage: "Storage" }[i.type] || (i.type === "note" ? "" : g.title);
        if (!name) continue;
        out.push({ page: p.id, label: tr(name), source: name, hint: i.hint || i.text ? tr(i.hint || i.text) : "", path, title: both(name), text: both(name, i.hint, i.text, i.button, i.keywords, g.title, ...(i.options || []).flatMap((o) => [o.label])) });
      }
    }
    for (const f of p.find || []) out.push({ page: p.id, label: tr(f), source: f, hint: "", path, title: both(f), text: both(f) });
  }
  return out;
}

/** The hits for what was typed: all words must occur; names before descriptions. */
export function searchSettings(index, query, limit = 40) {
  const words = String(query).toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const rank = (e) => (words.every((w) => e.title.includes(w)) ? (e.title.startsWith(words[0]) || e.title.includes(` ${words[0]}`) ? 0 : 1) : 2) + (e.isPage ? 0.5 : 0);
  return index
    .filter((e) => words.every((w) => e.text.includes(w)))
    .map((e, i) => [rank(e), i, e])
    .sort((a, b) => a[0] - b[0] || a[1] - b[1])
    .slice(0, limit)
    .map((x) => x[2]);
}
