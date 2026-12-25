// The title and text of a GitHub release, made from the CHANGELOG.md section of that version, so that every
// release looks the same: the highlights that the app shows in "What's new", how to install it, and folded below
// them every change in detail and the pull requests.
//
//   node scripts/release-notes.mjs --tag v1.4.0 --title                  "OpenFini 1.4.0 — Theme of the version"
//   node scripts/release-notes.mjs --tag v1.4.0 [--pulls <file>]         the text in Markdown
//
// --changelog <file> reads another changelog; --pulls takes the notes that GitHub generates from pull requests.
import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { whatsNewFor } from "../app/src/ui/whats-new.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPO = "https://github.com/philppplik/open-fini";

/** The heading text and body of one version: `{ theme, body }`, or null when the changelog does not know it. */
export function changelogSection(changelog, version) {
  const lines = changelog.replace(/\r\n/g, "\n").split("\n");
  const at = lines.findIndex((l) => l.startsWith(`## [${version}]`));
  if (at < 0) return null;
  const end = lines.findIndex((l, i) => i > at && l.startsWith("## "));
  const theme = lines[at].slice(`## [${version}]`.length).replace(/^\s*[—–-]\s*/, "").trim();
  return { theme, body: lines.slice(at + 1, end < 0 ? undefined : end).join("\n").trim() };
}

/** One line per paragraph and list item: GitHub shows every line end of a release text as a line break. */
export function unwrap(markdown) {
  const out = [];
  let code = false;
  for (const line of markdown.split("\n")) {
    const fence = /^\s*```/.test(line);
    const starts = /^\s*([-*+] |\d+\. |#|>|\||<)/.test(line);
    const prev = out.at(-1);
    if (!code && !fence && !starts && line.trim() && prev?.trim() && !/^\s*(#|\||<|```)/.test(prev)) out[out.length - 1] = `${prev.trimEnd()} ${line.trim()}`;
    else out.push(line.trimEnd());
    if (fence) code = !code;
  }
  return out.join("\n");
}

/** Links into the repository work on a release page only when they are complete; they point at the files of that tag. */
export const absoluteLinks = (markdown, tag) =>
  markdown.replace(/(!?)\]\((?!https?:|mailto:|#)([^)\s]+)\)/g, (_, image, path) => `${image}](${REPO}/blob/${tag}/${path.replace(/^\.?\//, "")})`);

/** `@name` outside code would notify a GitHub account of that name, so it becomes code. */
export const noMentions = (markdown) => markdown.split(/(`[^`]*`)/).map((part, i) => (i % 2 ? part : part.replace(/(^|[\s(])(@[\w-]+)/g, "$1`$2`"))).join("");

export const releaseTitle = (version, section) => `OpenFini ${version}${section?.theme ? ` — ${section.theme[0].toUpperCase()}${section.theme.slice(1)}` : ""}`;

/** The notes GitHub generates, folded, without their heading and comment. */
export function foldPulls(pulls) {
  // Without a comment's start mark nothing of it can be left, also when it is nested or never closed.
  const text = pulls.replace(/\r\n/g, "\n").split("<!--").map((part, i) => (i ? part.split("-->").slice(1).join("-->") : part)).join("").trim();
  const link = text.match(/\*\*Full Changelog\*\*: (\S+)/)?.[1];
  const list = text.replace(/^## What's Changed\s*$/m, "").replace(/\*\*Full Changelog\*\*: \S+/, "").trim();
  return [list && `<details>\n<summary>Pull requests in this version</summary>\n\n${list}\n\n</details>`, link && `[Compare all changes](${link})`].filter(Boolean).join("\n\n");
}

const LONG = 1500; // characters of a changelog section that is folded when there are highlights to show instead

/** The complete text of a release. `highlights` are the items of app/src/ui/whats-new.js for this version. */
export function releaseNotes({ tag, section, install, pulls = "", intro = "", highlights = [] }) {
  const changes = section?.body ? noMentions(absoluteLinks(unwrap(section.body), tag)) : "";
  const fold = highlights.length > 0 && changes.length > LONG;
  const top = fold ? noMentions(highlights.map((h) => `- **${h.title}**: ${h.text}`).join("\n")) : changes;
  const news = [top && `## What's new\n\n${top}`, fold && `<details>\n<summary>All changes in detail</summary>\n\n${changes}\n\n</details>`].filter(Boolean).join("\n\n");
  return `${[intro.trim(), news, install.replace(/\r\n/g, "\n").trim(), foldPulls(pulls)].filter(Boolean).join("\n\n")}\n`;
}

async function main(argv) {
  const value = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : null);
  const tag = value("--tag");
  if (!tag) throw new Error("Which version? For example --tag v1.4.0");
  const version = tag.replace(/^v/, "");
  const section = changelogSection(await readFile(value("--changelog") ?? join(root, "CHANGELOG.md"), "utf8"), version);
  if (!section?.body) throw new Error(`CHANGELOG.md has no section for ${version}. Add "## [${version}] — Theme" with what is new.`);
  if (argv.includes("--title")) return console.log(releaseTitle(version, section));
  const pulls = value("--pulls") ? await readFile(value("--pulls"), "utf8") : "";
  process.stdout.write(releaseNotes({ tag, section, install: await readFile(join(root, ".github", "release-body.md"), "utf8"), pulls, highlights: whatsNewFor(version)?.items }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
