// Can a website project send something to another place when somebody clicks, presses a key or submits a form? Pure.
//   sendsOut(files) → { can: boolean, hosts: string[] }      files: [[path, text]]
//
// Reads the code for requests to an address that is not a file of the project, or that is worked out while the page runs.
// Forms alone send nothing in the preview: ui/code/bridge.js stops them. This is a look at the text, no guard: code that
// hides its requests is not found. (A page an external agent wrote has no internet at all, ui/code/preview-frame.js.)

const CODE = /\.(html?|m?js|jsx|tsx?|vue|svelte)$/i;
const OUTSIDE = /^(?:[a-z][a-z\d+.-]*:|\/\/)/i;
const LOCAL = /^(?:data|blob|about):/i;
/** Where libraries come from: loading one is no sending. */
const LIBRARIES = /^(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|esm\.sh|cdn\.skypack\.dev|cdn\.tailwindcss\.com|ajax\.googleapis\.com|code\.jquery\.com)$/i;
// the address is the text group; none means it is worked out
const CALLS = [
  /\b(?:fetch|sendBeacon|new\s+(?:WebSocket|EventSource))\s*\(\s*(?:(["'`])(.*?)\1)?/g,
  /\.open\s*\(\s*["'`](?:GET|POST|PUT|PATCH|DELETE)["'`]\s*,\s*(?:(["'`])(.*?)\1)?/gi,
  /\$\.(?:ajax|post|get|getJSON)\s*\(\s*(?:(["'`])(.*?)\1)?/g,
  /\baxios(?:\.\w+)?\s*\(\s*(?:(["'`])(.*?)\1)?/g,
];
// only with an address outside: location = "mailto:…", new Image().src = "https://…"
const JUMPS = /(?:\blocation(?:\.href)?\s*=|\blocation\.(?:assign|replace)\s*\(|\bwindow\.open\s*\(|\.src\s*=)\s*(["'`])(.*?)\1/g;
const SERVICES = /\b(?:firebase|supabase|emailjs|formspree)\b/i;

const hostOf = (url) => /^(?:[a-z][a-z\d+.-]*:)?\/\/([^/?#:"'`$\s]+)/i.exec(url)?.[1] || /^(mailto|tel|sms):/i.exec(url)?.[1] || "";

export function sendsOut(files) {
  const hosts = new Set();
  let can = false;
  const out = (url) => {
    can = true;
    const host = hostOf(url);
    if (host) hosts.add(host);
  };
  for (const [path, text] of files) {
    if (!CODE.test(path) || !text) continue;
    for (const re of CALLS) for (const [, quote, url] of text.matchAll(re)) if (!quote || url.startsWith("${") || (OUTSIDE.test(url) && !LOCAL.test(url))) out(url || "");
    for (const [, , url] of text.matchAll(JUMPS)) if (OUTSIDE.test(url) && !LOCAL.test(url) && !/^javascript:/i.test(url)) out(url);
    // form.submit() goes past the stop in the preview
    if (/\.submit\s*\(\s*\)/.test(text)) for (const [, f] of files) for (const [, , url] of String(f || "").matchAll(/\b(?:form)?action\s*=\s*(["'])(.*?)\1/gi)) if (OUTSIDE.test(url)) out(url);
    for (const [, , url] of text.matchAll(/(?:<script\b[^>]*\ssrc\s*=|\bimport\s*\(?|\bfrom)\s*(["'])(.*?)\1/gi)) if (OUTSIDE.test(url) && !LOCAL.test(url) && !LIBRARIES.test(hostOf(url))) out(url);
    if (SERVICES.test(text)) can = true;
  }
  return { can, hosts: [...hosts].slice(0, 6) };
}
