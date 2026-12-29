// One small file per change instead of everybody writing into the same lines of CHANGELOG.md.
//
//   changes/<any-name>.md                  "### Fixed" (or Added, Changed, Docs, Removed, Security) and list items below it
//   node scripts/changes.mjs check         is every file readable?
//   node scripts/changes.mjs collect       moves all of them into CHANGELOG.md under [Unreleased] (when a release is prepared)
import { readFile, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DIR = join(root, "changes");
const KINDS = ["Added", "Changed", "Removed", "Docs", "Fixed", "Security"];
const START = "## [Unreleased]\n";

/** `{ Added: ["- item", ...] }` of one text; an item keeps its following lines. Throws when something would get lost. */
export function parseChanges(text, name = "change") {
  const kinds = {};
  let items = null;
  for (const line of text.replace(/\r\n/g, "\n").split("\n")) {
    if (!line.trim()) continue;
    const kind = line.match(/^### (.+?)\s*$/)?.[1];
    if (kind) {
      if (!KINDS.includes(kind)) throw new Error(`${name}: "### ${kind}" is not one of ${KINDS.join(", ")}`);
      items = kinds[kind] ??= [];
    } else if (items && line.startsWith("- ")) items.push(line.trimEnd());
    else if (items?.length && /^\s/.test(line)) items[items.length - 1] += `\n${line.trimEnd()}`;
    else throw new Error(`${name}: "${line.slice(0, 60)}" is neither a heading like "### Fixed" nor a list item below one`);
  }
  if (!Object.values(kinds).some((list) => list.length)) throw new Error(`${name}: no list item`);
  return kinds;
}

/** The changelog with the changes added at the end of their headings in [Unreleased]. */
export function addChanges(changelog, changes) {
  const text = changelog.replace(/\r\n/g, "\n");
  const from = text.indexOf(START) + START.length;
  if (from < START.length) throw new Error('CHANGELOG.md has no "## [Unreleased]"');
  const next = text.indexOf("\n## ", from - 1);
  const end = next < 0 ? text.length : next;
  const old = text.slice(from, end).trim();
  const all = [...(old ? [parseChanges(old, "CHANGELOG.md [Unreleased]")] : []), ...changes];
  const body = KINDS.map((kind) => [kind, all.flatMap((c) => c[kind] ?? [])]).filter(([, items]) => items.length);
  return `${text.slice(0, from)}\n${body.map(([kind, items]) => `### ${kind}\n${items.join("\n")}\n`).join("\n")}${text.slice(end)}`;
}

/** The waiting files as `[{ name, changes }]`, in the order of their names. */
export async function waitingChanges(dir = DIR) {
  const names = (await readdir(dir).catch(() => [])).filter((n) => n.endsWith(".md") && n !== "README.md").sort();
  return Promise.all(names.map(async (name) => ({ name, changes: parseChanges(await readFile(join(dir, name), "utf8"), `changes/${name}`) })));
}

async function main(command) {
  if (command !== "check" && command !== "collect") throw new Error("Usage: node scripts/changes.mjs check | collect");
  const waiting = await waitingChanges();
  if (command === "collect" && waiting.length) {
    const log = join(root, "CHANGELOG.md");
    await writeFile(log, addChanges(await readFile(log, "utf8"), waiting.map((w) => w.changes)));
    for (const { name } of waiting) await rm(join(DIR, name));
  }
  console.log(`changes: ${waiting.length} ${command === "collect" ? "moved into CHANGELOG.md" : "waiting"}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv[2]).catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
