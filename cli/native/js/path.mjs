// node:path for both families of systems (posix and win32), checked against Node's own in
// tests/packaging/ofini-native-shims.test.js.
import { N } from "./native.mjs";

/** Collapses "." and ".." in a list of segments. `above` keeps leading "..". */
function collapse(parts, above) {
  const out = [];
  for (const p of parts) {
    if (!p || p === ".") continue;
    if (p !== "..") out.push(p);
    else if (out.length && out[out.length - 1] !== "..") out.pop();
    else if (above) out.push("..");
  }
  return out;
}

function make({ win, cwd }) {
  const sep = win ? "\\" : "/";
  const isSep = win ? (c) => c === "/" || c === "\\" : (c) => c === "/";
  const splitRe = win ? /[\\/]+/ : /\/+/;

  /** → { device, rooted, rest }: "C:" or "\\server\share", whether it starts at the root, and what follows. */
  function parseRoot(p) {
    if (!win) return { device: "", rooted: p.startsWith("/"), rest: p.replace(/^\/+/, "") };
    let m = /^[\\/]{2}([^\\/]+)[\\/]+([^\\/]+)(.*)$/s.exec(p);
    if (m && m[1] !== "." && m[1] !== "?") return { device: `\\\\${m[1]}\\${m[2]}`, rooted: true, rest: m[3].replace(/^[\\/]+/, ""), unc: true };
    m = /^([\\/]{2}[.?])[\\/]+([^\\/]+)(.*)$/s.exec(p);
    if (m) return { device: `\\\\${m[1].slice(2)}\\${m[2]}`, rooted: true, rest: m[3].replace(/^[\\/]+/, ""), unc: true };
    m = /^([A-Za-z]:)(.*)$/s.exec(p);
    const device = m ? m[1] : "";
    const tail = m ? m[2] : p;
    return { device, rooted: isSep(tail[0]), rest: tail.replace(/^[\\/]+/, "") };
  }

  const isAbsolute = (p) => (win ? /^([A-Za-z]:)?[\\/]/.test(p) : p.startsWith("/"));

  function normalize(p) {
    if (!p) return ".";
    const { device, rooted, rest } = parseRoot(p);
    let body = collapse(rest.split(splitRe), !rooted).join(sep);
    if (!body && !rooted) body = ".";
    if (body && isSep(p[p.length - 1]) && rest) body += sep;
    // a relative path must not turn into one with a drive ("./C:/x"), as in Node.js
    if (win && !rooted && !device && (body[1] === ":" || /:(\\|$)/.test(body))) return `.\\${body}`;
    return device + (rooted ? sep : "") + body;
  }

  function join(...parts) {
    const list = parts.filter((p) => p !== "");
    if (!list.length) return ".";
    let joined = list.join(sep);
    // a joined path must not turn into a network path by accident
    if (win && !/^[\\/]{2}[^\\/]/.test(list[0])) joined = joined.replace(/^[\\/]{2,}/, "\\");
    return normalize(joined);
  }

  function resolve(...parts) {
    let device = "";
    let tail = [];
    let rooted = false;
    for (let i = parts.length - 1; i >= -1 && !(rooted && (device || !win)); i--) {
      const p = i >= 0 ? parts[i] : cwd();
      if (!p) continue;
      const r = parseRoot(p);
      if (r.device && device && r.device.toLowerCase() !== device.toLowerCase()) continue;
      if (!device) device = r.device;
      if (!rooted) {
        tail = [...r.rest.split(splitRe), ...tail];
        rooted = r.rooted;
      }
    }
    const body = collapse(tail, false).join(sep);
    return device + sep + body;
  }

  function dirname(p) {
    if (!p) return ".";
    const { device, rooted, rest } = parseRoot(p);
    const lead = p.slice(0, p.length - rest.length);
    let end = rest.length;
    while (end > 0 && isSep(rest[end - 1])) end--;
    while (end > 0 && !isSep(rest[end - 1])) end--;
    if (end > 1) end--; // Node drops one separator only
    if (end === 0 || (end === 1 && isSep(rest[0]))) return rooted ? (win && !device ? lead.slice(0, 1) : win ? lead : "/") : lead || ".";
    return lead + rest.slice(0, end);
  }

  function basename(p, ext) {
    let s = p;
    if (win && /^[A-Za-z]:/.test(s)) s = s.slice(2);
    let end = s.length;
    while (end > 0 && isSep(s[end - 1])) end--;
    let start = end;
    while (start > 0 && !isSep(s[start - 1])) start--;
    const name = s.slice(start, end);
    return ext && name !== ext && name.endsWith(ext) ? name.slice(0, -ext.length) : name;
  }

  function extname(p) {
    const name = basename(p);
    const i = name.lastIndexOf(".");
    return i <= 0 || name === ".." ? "" : name.slice(i);
  }

  function relative(from, to) {
    const a = resolve(from);
    const b = resolve(to);
    const same = win ? (x, y) => x.toLowerCase() === y.toLowerCase() : (x, y) => x === y;
    if (same(a, b)) return "";
    const ra = parseRoot(a);
    const rb = parseRoot(b);
    if (!same(ra.device, rb.device)) return b;
    const pa = ra.rest.split(sep).filter(Boolean);
    const pb = rb.rest.split(sep).filter(Boolean);
    let i = 0;
    while (i < pa.length && i < pb.length && same(pa[i], pb[i])) i++;
    return [...pa.slice(i).map(() => ".."), ...pb.slice(i)].join(sep);
  }

  return { sep, delimiter: win ? ";" : ":", isAbsolute, normalize, join, resolve, dirname, basename, extname, relative };
}

const cwd = () => (N ? N.cwd() : process.cwd());
const isWin = N ? N.platform === "win32" : process.platform === "win32";
export const posix = make({ win: false, cwd: () => (isWin ? "/" : cwd()) });
export const win32 = make({ win: true, cwd: () => (isWin ? cwd() : "C:\\") });

const p = isWin ? win32 : posix;
export const { sep, delimiter, isAbsolute, normalize, join, resolve, dirname, basename, extname, relative } = p;
export default { ...p, posix, win32 };
