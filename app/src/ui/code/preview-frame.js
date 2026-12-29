// The frame a website preview runs in. Normally that is the page itself in a sandboxed frame. After an external agent
// changed the project (mcp/runner.js sets `web.settings.agentChanged`), the page has no internet until the person allows
// it for this preview: what an agent wrote could otherwise send away what is in the project.
//
//   previewSource(web, source) → source
//   previewFrame(app, doc, html, { sandbox }) → { sandbox, srcdoc }
//
// A policy inside the page cannot stop the page from opening another address in its own frame. So the page is put into a
// second frame, whose policy allows no address at all, and messages between the page and the app are passed on.
import { OFFLINE_PREVIEW_CSP, withOfflinePreviewCsp } from "../../core/network.js";
import { internetBlocked } from "../../core/security.js";
import { secretFile } from "../../engine/mcp/files.js";

/**
 * What a page can load from the project. A page that an agent wrote gets no files with keys: a tool that looks at the
 * page would show them to the agent.
 */
export function previewSource(web, source) {
  if (!web.settings.agentChanged) return source;
  const open = (fn) => fn && ((p, ...more) => (secretFile(String(p)) ? null : fn.call(source, p, ...more)));
  return { ...source, list: () => source.list().filter((p) => !secretFile(p)), readText: open(source.readText), readBytes: open(source.readBytes) };
}

const LOCKED_SANDBOX = "allow-scripts allow-forms"; // no popups, no dialogs, no downloads
const LOCKED_CSP = OFFLINE_PREVIEW_CSP.replace(/frame-src [^;]*/, "frame-src 'none'");
const RELAY = "addEventListener('message',function(e){var f=window[0];if(e.source===parent){if(f)f.postMessage(e.data,'*')}else if(f&&e.source===f)parent.postMessage(e.data,'*')})";
const attr = (s) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;");

export function lockedPage(html) {
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${LOCKED_CSP}"><style>html,body,iframe{margin:0;border:0;width:100%;height:100%;display:block;overflow:hidden}</style><script src="data:text/javascript;charset=utf-8,${encodeURIComponent(RELAY)}"></script></head><body><iframe sandbox="${LOCKED_SANDBOX}" referrerpolicy="no-referrer" srcdoc="${attr(withOfflinePreviewCsp(html, true))}"></iframe></body></html>`;
}

export function previewFrame(app, doc, html, { sandbox }) {
  if (internetBlocked(doc)) return { sandbox: LOCKED_SANDBOX, srcdoc: lockedPage(html) };
  return { sandbox, srcdoc: withOfflinePreviewCsp(html, app.network?.offline) };
}
