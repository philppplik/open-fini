// Files of a website project that external agents get differently from other files (docs/security.md). Pure.
//
//   secretFile(path)      usually holds keys or passwords: no tool reads, writes, moves or deletes it
//   programFile(path)     another program runs it or takes orders from it (editors, AI agents, Git, build services,
//                         package managers): in a folder on disk each change asks the person
//   filesOf(web, input)   every path a call means, as source or target, with the files below a named folder; throws
//                         UnclearPath when it cannot tell which file is meant, so the call is refused
//
// The decision and the project use the same path: both go through normalizePath. The names in it are compared more
// loosely than any file system does it: without case, invisible characters, and dots and spaces at the end.
import { normalizePath } from "../web/paths.js";
import { secret } from "../../core/disk-text.js";

const MAX_PATH = 1024;

export class UnclearPath extends Error {}

/** The path as the project takes it. Refuses what could stand for another file. */
export function pathOf(v) {
  if (typeof v !== "string") throw new UnclearPath("A path has to be a text.");
  if (v.length > MAX_PATH) throw new UnclearPath(`A path can have at most ${MAX_PATH} characters.`);
  if (/\p{Cc}/u.test(v)) throw new UnclearPath("A path cannot have control characters.");
  const p = normalizePath(v);
  // VSCODE~1: the short name that Windows keeps for a longer one
  const names = p.split("/");
  if (names.some((n) => /~\d+\s*(\.|$)/.test(fold(n)))) throw new UnclearPath(`“${p}” can be the short name of another file. Use the full name.`);
  if (names.some((n) => n.normalize("NFKC").includes(":"))) throw new UnclearPath("A path cannot have a colon.");
  return p;
}

// each name by itself: a character that looks like a dot or slash must not change which folders the path has
const fold = (name) => name.normalize("NFKC").replace(/\p{Default_Ignorable_Code_Point}/gu, "").toUpperCase().toLowerCase().replace(/:.*$/, "").replace(/[. ]+$/, "");
const canonical = (path) => normalizePath(path).split("/").map(fold).join("/");

const SECRETS = /(^|\/)(\.(aws|ssh|gnupg|azure|gcloud|kube)(\/.*)?|\.docker\/config\.json|\.git-credentials|\.envrc|\.dev\.vars(\.[^/]*)?|[_.]netrc|\.pgpass|\.my\.cnf|\.htpasswd|\.vault-token|credentials(\.(json|ya?ml|toml|ini))?|(client[_-]?)?secrets?(\.[^/]*)?\.(json|ya?ml|toml|ini|env)|(gcp-|google-)?service[_-]?account[^/]*\.json|(secrets?|tokens?|passwords?|api[_-]?keys?)\.txt|(api[_-]?)?keys\.json|service[_-]?accountkey\.json|[^/]*firebase-adminsdk[^/]*\.json|[^/]+\.(env|tfvars|tfvars\.json|tfstate|tfstate\.backup|ppk|kdbx|gpg|asc))$/;
export const secretFile = (path) => {
  const p = canonical(path);
  return secret(p) || SECRETS.test(p);
};

/** Names that begin with a dot belong to programs. These are only lists or empty. */
const HARMLESS = /^(\.well-known|\.nojekyll|\.gitignore|\.gitkeep|\.keep|\.prettierignore|\.eslintignore|\.npmignore|\.dockerignore|\.env\.(example|sample|template))$/;
/** Files without a dot in front that programs run or obey. */
const FILES = /(^|\/)(mcp\.json|(claude|agents|gemini)(\.[^/]+)?\.md|copilot-instructions\.md|opencode\.jsonc?|package\.json|package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-(lock|workspace)\.yaml|bun\.lockb?|bunfig\.toml|deno\.jsonc?|deno\.lock|composer\.(json|lock)|gemfile(\.lock)?|[^/]+\.gemspec|rakefile|cargo\.toml|build\.rs|pyproject\.toml|setup\.(py|cfg)|conftest\.py|noxfile\.py|tox\.ini|requirements[^/]*\.txt|pom\.xml|(build|settings)\.gradle(\.kts)?|gradlew|gradle-wrapper\.[^/]+|cmakelists\.txt|(gnu)?makefile|[^/]+\.mk|justfile|taskfile\.ya?ml|procfile[^/]*|vagrantfile|dockerfile[^/]*|(docker-)?compose[^/]*\.ya?ml|jenkinsfile|azure-pipelines\.ya?ml|lefthook\.ya?ml|latexmkrc|mise(\.[^/]+)?\.toml|(flake|default|shell)\.nix|(grunt|gulp)file(\.[^/]+)*|[^/]+\.config\.[cm]?[jt]s|(netlify|wrangler)\.toml|wrangler\.jsonc?|vercel\.json|autorun\.inf|crontab|skill\.md|tsconfig[^/]*\.json|(nodemon|lerna|turbo|nx)\.json|manage\.py|sitecustomize\.py|pipfile(\.lock)?|poetry\.lock|cargo\.lock|go\.(mod|work)|workspace(\.bazel)?|build\.bazel|[^/]+\.conf\.[cm]?[jt]s|desktop\.ini|[^/]+\.(code-workspace|pth|pbxproj|xcscheme|bat|cmd|com|exe|scr|msi|ps1|psm1|sh|bash|zsh|fish|vbs|wsf|hta|reg|lnk|url|desktop|command|csproj|vcxproj|sln))$/;

export const programFile = (path) => {
  const p = canonical(path);
  return p.split("/").some((name) => name.startsWith(".") && !HARMLESS.test(name)) || FILES.test(p);
};

/** The inputs that name files. tests/mcp/hardening.test.js knows every other text input of the website tools. */
export const PATH_INPUTS = new Set(["path", "paths", "from", "to", "page", "file", "files", "dir", "folder", "tokensFile"]);

export function filesOf(web, input) {
  const out = new Set();
  const below = (p) => web.paths.filter((f) => f.startsWith(`${p}/`));
  const add = (v) => {
    const p = pathOf(v);
    if (!p) return;
    out.add(p);
    for (const f of below(p)) out.add(f);
  };
  const visit = (v, key, depth) => {
    if (depth > 32) throw new UnclearPath("The input is nested too deeply.");
    if (typeof v === "string") PATH_INPUTS.has(key) && add(v);
    else if (Array.isArray(v)) for (const x of v) visit(x, key, depth + 1);
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) visit(x, k, depth + 1);
  };
  visit(input, "", 0);
  if (typeof input?.from === "string" && typeof input.to === "string") {
    const [from, to] = [pathOf(input.from), pathOf(input.to)];
    for (const f of below(from)) out.add(pathOf(to + f.slice(from.length))); // where the files of a moved folder go
  }
  return [...out];
}
