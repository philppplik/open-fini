// Finds user-visible texts in app/src that are not marked for translation, and calls of t() that would call something else. See docs/i18n.md ▸ The guard.
//
//   node scripts/i18n-lint.mjs              list them; exits 1 when there are any
//   node scripts/i18n-lint.mjs ui/menus     only files whose path contains one of the words
//   node scripts/i18n-lint.mjs --summary    number of findings per file
import { readFileSync } from "node:fs";
import { relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { extract, sourceFiles, SRC } from "./i18n-extract.mjs";
import { findInserts, findShadowed, findTexts, handling, isName, parse } from "./lib/ui-texts.mjs";

export function lint(files = sourceFiles(), known = new Set(Object.values(extract().catalog))) {
  return files.flatMap(({ path, text }) => {
    const rel = relative(SRC, path).split(sep).join("/");
    const tree = parse(text);
    const inserts = handling(rel, { sink: "h()" }) ? findInserts(text, tree).map(({ line, sink, value }) => ({ path: rel, line, sink, value })) : [];
    return findTexts(text, tree)
      .filter((x) => handling(rel, x) === "mark" && (x.direct || !known.has(x.value)) && !isName(x.value))
      .map(({ line, sink, value }) => ({ path: rel, line, sink, value }))
      .concat(inserts, findShadowed(text, tree).map((x) => ({ path: rel, ...x })));
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const words = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  const found = lint().filter((x) => !words.length || words.some((w) => x.path.includes(w)));
  if (process.argv.includes("--summary")) {
    const per = {};
    for (const x of found) per[x.path] = (per[x.path] || 0) + 1;
    for (const [p, n] of Object.entries(per).sort((a, b) => b[1] - a[1])) console.log(`${String(n).padStart(4)}  ${p}`);
  } else for (const x of found) console.log(`${x.path}:${x.line}  ${x.sink}  ${JSON.stringify(x.value)}`);
  console.log(`${found.length} texts are not marked for translation.`);
  process.exitCode = found.length ? 1 : 0;
}
