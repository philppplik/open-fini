// Files of a website project that external agents get differently from other files (docs/security.md). Pure.
//
//   secretFile(path)      usually holds keys or passwords: no tool reads, writes, moves or deletes it
//   programFile(path)     another program runs it or takes orders from it (editors, AI agents, Git, build services,
//                         package managers): in a folder on disk each change asks the person
//   filesOf(web, input)   every path a call means, as source or target, with the files below a named folder
//
// The names are compared the way Windows and macOS open them: without case, and without dots and spaces at the end.
import { normalizePath } from "../web/paths.js";
import { secret } from "../../core/disk-text.js";

const canonical = (path) => normalizePath(path).toLowerCase().split("/").map((x) => x.replace(/:.*$/, "").replace(/[. ]+$/, "")).join("/");
/** `VSCODE~1`: the short name Windows keeps for a longer one, which could be any of the names below. */
const short = (path) => /~\d/.test(path);

const DIRS = /(^|\/)\.(git|husky|githooks|github|gitlab|circleci|vscode|idea|zed|claude|cursor|codex|gemini|windsurf|devcontainer|cargo|yarn)(\/|$)/;
const FILES = /(^|\/)(\.mcp\.json|mcp\.json|\.envrc|\.cursorrules|claude\.md|agents\.md|gemini\.md|package\.json|\.npmrc|\.yarnrc(\.yml)?|\.pnpmfile\.cjs|makefile|justfile|\.?latexmkrc|\.gitmodules|\.gitattributes|\.gitlab-ci\.yml|azure-pipelines\.yml|jenkinsfile|\.pre-commit-config\.yaml|\.?lefthook\.ya?ml|[^/]+\.(bat|cmd|ps1|sh|vbs|lnk|url|desktop|command))$/;

export const secretFile = (path) => secret(canonical(path)) || (short(path) && /(^|\/)[^/]*(env|npmrc|netrc|pypirc|id_)[^/]*~\d/i.test(path));
export const programFile = (path) => DIRS.test(canonical(path)) || FILES.test(canonical(path)) || short(path);

const KEYS = new Set(["path", "paths", "from", "to", "page", "file", "files", "dir", "folder", "tokensFile"]);
export function filesOf(web, input) {
  const out = new Set();
  const below = (p) => web.paths.filter((f) => f.startsWith(`${p}/`));
  const add = (v) => {
    const p = normalizePath(v);
    if (!p) return;
    out.add(p);
    for (const f of below(p)) out.add(f);
  };
  const visit = (v, key, depth) => {
    if (typeof v === "string") KEYS.has(key) && v.length <= 4096 && add(v);
    else if (Array.isArray(v)) for (const x of v) visit(x, key, depth);
    else if (v && typeof v === "object" && depth < 3) for (const [k, x] of Object.entries(v)) visit(x, k, depth + 1);
  };
  visit(input, "", 0);
  if (typeof input?.from === "string" && typeof input.to === "string") {
    const [from, to] = [normalizePath(input.from), normalizePath(input.to)];
    for (const f of below(from)) out.add(to + f.slice(from.length)); // where the files of a moved folder go
  }
  return [...out];
}
