// Which paths members of a room may send each other (Code studio). Pure; tests: tests/collab/file-tree.test.js.
// The desktop side checks again on every access to a folder (src-tauri/src/workspace_files.rs); these rules are the same
// on every system, so a name that works here also works for the others.
//
//   checkShared(path) → path in Unicode form NFC, or throws      foldPath(path) → the same for names Windows and Mac take as one
//   shareable(path) → boolean                                    runsPrograms(path) → does this file decide what runs?
//   isCode(path) → source code of a program
//   freePath(path, taken, mark) → "name (mark).ext" that is not taken (taken(fold) → boolean)
import { secret } from "../core/disk-text.js";

const RESERVED = /^(con|prn|aux|nul|conin\$|conout\$|clock\$|(com|lpt)[0-9¹²³])$/i;
const VCS = /^\.(git|hg|svn)$/i;
// control characters, what Windows reserves, and invisible characters that hide a name or turn it around
const BAD = /[\u0000-\u001f\u007f-\u009f<>:"|?*\\\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]/;
export const SHARED_PATH_CHARS = 512;

export function checkShared(path) {
  if (typeof path !== "string" || !path || path.length > SHARED_PATH_CHARS) throw new Error("the path is empty or too long");
  const p = path.normalize("NFC");
  if (p.length > SHARED_PATH_CHARS || BAD.test(p) || !p.isWellFormed()) throw new Error("the path has characters that are not allowed");
  for (const name of p.split("/")) {
    if (!name || name === "." || name === ".." || name.length > 200) throw new Error("the path leaves the project or has an empty or too long name");
    if (/[. ]$/.test(name) || name.startsWith(" ")) throw new Error("a name begins or ends with a space, or ends with a dot");
    if (RESERVED.test(name.split(".")[0].trimEnd())) throw new Error("Windows does not allow this name");
    if (VCS.test(name) || /^\.?git~\d+$/i.test(name)) throw new Error("the data of version control is off limits");
  }
  if (secret(p)) throw new Error("files with keys are not shared");
  return p;
}
export const shareable = (path) => {
  try {
    return checkShared(path) === path;
  } catch {
    return false;
  }
};
export const foldPath = (path) => path.normalize("NFC").toUpperCase().toLowerCase().normalize("NFC");

// package managers, build and task files, editors, shells, hooks of tools: they are read when a program starts
const RUNS = [
  /(^|\/)(package|composer|deno|bunfig|turbo|nx|lerna|project|tasks|launch|settings)\.(json|jsonc|toml)$/i,
  /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|requirements[^/]*\.txt|pipfile(\.lock)?|poetry\.lock|pyproject\.toml|setup\.(py|cfg)|gemfile(\.lock)?|rakefile|cargo\.(toml|lock)|build\.rs|go\.(mod|sum)|pom\.xml|[^/]*\.(gradle|gradle\.kts|csproj|sln|targets|props))$/i,
  /(^|\/)(makefile|gnumakefile|justfile|taskfile\.ya?ml|procfile|dockerfile[^/]*|(docker-)?compose[^/]*\.ya?ml|cmakelists\.txt|vagrantfile|latexmkrc|\.latexmkrc|\.envrc|\.editorconfig|\.gitattributes|\.gitmodules)$/i,
  // task runners, hooks before a commit, versions of tools, tests and tools of Python that load by name
  /(^|\/)((gulp|grunt|jake)file(\.[^/]+)?|\.pnpmfile\.[cm]?js|pnpm-workspace\.yaml|\.?lefthook(-local)?\.(ya?ml|toml|json)|\.pre-commit-config\.yaml|\.?mise(\.[^/]+)?\.toml|\.tool-versions|conftest\.py|manage\.py|noxfile\.py|tox\.ini|sitecustomize\.py)$/i,
  // AI agents take orders from these and start programs from them
  /(^|\/)(\.?mcp\.json|(claude|agents|gemini)(\.local)?\.md)$/i,
  /(^|\/)[^/]*\.(sh|bash|zsh|fish|command|bat|cmd|ps1|psm1|psd1|vbs|vbe|wsf|wsh|hta|js?se|scr|com|exe|msi|dll|so|dylib|node|jar|app|lnk|url|desktop|reg|inf|cpl|pif|mk)$/i,
  /(^|\/)[^/]*(\.|-)?(config|conf|rc|setup|plugin|preload)\.[cm]?[jt]s$/i,
  /(^|\/)\.[^/]*rc(\.[^/]+)?$/i,
  /(^|\/)(\.vscode|\.claude|\.cursor|\.config|\.idea|\.husky|\.github|\.gitlab|\.circleci|\.devcontainer|\.cargo|\.yarn|\.pnp|node_modules|scripts?|bin|hooks|tasks)\//i,
];
export const runsPrograms = (path) => RUNS.some((r) => r.test(path));
export const isCode = (path) => /\.([cm]?[jt]sx?|vue|svelte|astro|pyw?|rb|php\d?|pl|pm|lua|go|rs|java|kts?|scala|groovy|clj|cs|fs|vb|swift|dart|exs?|erl|r|jl|c|cc|cpp|cxx|h|hpp|zig|nim|sql|ipynb|wasm)$/i.test(path);

export function freePath(path, taken, mark) {
  const slash = path.lastIndexOf("/") + 1;
  const dot = path.lastIndexOf(".");
  const end = dot > slash ? dot : path.length;
  const clean = String(mark).replace(/[^\p{L}\p{N} _-]/gu, "").trim().slice(0, 24) || "2";
  for (let i = 1; ; i++) {
    const p = `${path.slice(0, end)} (${clean}${i > 1 ? ` ${i}` : ""})${path.slice(end)}`;
    if (!taken(foldPath(p))) return p;
  }
}
