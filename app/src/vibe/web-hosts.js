// Tiny host helpers of the web tools, kept separate so the approval policy loads without the rest of web-access.js.

import { locale } from "../i18n/index.js";
import { nativeWebAvailable } from "./native-web.js";

/** Splits a host list (one per line or comma separated) into clean lowercase entries. */
export function parseDomainList(text) {
  return [...new Set(String(text || "").split(/[\s,;]+/).map((s) => s.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "")).filter(Boolean))];
}

/** "example.com" matches itself and subdomains; "*.example.com" also matches the bare domain. */
export function hostMatches(host, pattern) {
  const h = host.toLowerCase();
  const p = pattern.toLowerCase().replace(/^\*\./, "");
  return h === p || h.endsWith(`.${p}`);
}

/**
 * Open knowledge services that anybody may ask without a key or an account (vibe/web-open.js). `about` keeps the number of
 * services that see the question small.
 */
export function openHosts(about, lang = locale()) {
  const l = /^[a-z]{2}/.exec(lang || "")?.[0] || "en";
  if (about === "technical") return ["api.stackexchange.com", "en.wikipedia.org"];
  if (about === "research") return ["api.crossref.org", "en.wikipedia.org"];
  return [...new Set([`${l}.wikipedia.org`, "en.wikipedia.org"])];
}

/** Hosts a web tool call would contact. Throws for an unusable URL. */
export function hostsOf(name, input, web = {}, { native = nativeWebAvailable() } = {}) {
  if (name === "web_search") {
    if (input?.kind === "images") return ["api.openverse.org"];
    const b = web.searchBackend || "open";
    if (b === "open") return openHosts(input?.about);
    if (b.startsWith("engine:")) return [`search engine “${b.slice(7)}”`];
    if (b === "duckduckgo" && native) return ["html.duckduckgo.com"];
    if (b === "searxng") return [new URL(web.searxngUrl).hostname.toLowerCase()];
    return [{ brave: "api.search.brave.com", tavily: "api.tavily.com" }[b] || "en.wikipedia.org"];
  }
  return [new URL(String(input?.url)).hostname.toLowerCase()];
}

/** True when every host is on the allowlist. */
export const allAllowed = (hosts, web) => hosts.length > 0 && hosts.every((h) => (web.allowDomains || []).some((p) => hostMatches(h, p)));

/** Hosts for the "Always allow this domain" button of a web tool approval (empty for other tools). */
export const WEB_TOOL_NAMES = new Set(["web_search", "fetch_page", "download_image", "scrape_page"]);

/** Tools whose approval card offers no "Always allow": every call is approved on its own. */
export const ONCE_ONLY_TOOLS = new Set(["crawl_site", "http_request", "run_command", "clipboard_read", "rag_add_source", "call_tool", "computer", "preview_interact", "run_plan", "git_push", "git_pull", "publish_site", "post_chat_message", "share_document"]);
