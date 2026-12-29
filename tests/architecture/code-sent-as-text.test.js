// Some functions are sent into another page or worker as text (`(${fn})()`). There, nothing of their own module exists:
// a call of an imported function such as t() fails at run time, and only in the case nobody tried.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "../../app/src");
const files = fs.readdirSync(root, { recursive: true }).map(String).filter((f) => f.endsWith(".js") && !f.startsWith("vendor"));

/** Source of `function name(…) {…}` in `text`, by counting braces: enough for the few functions this is about. */
function body(text, name) {
  const m = new RegExp(`(?:async )?function\\*? ${name}\\(`).exec(text);
  if (!m) return null;
  let depth = 0;
  for (let i = text.indexOf("{", m.index + m[0].length), start = i; i < text.length; i++) {
    if (text[i] === "{") depth++;
    else if (text[i] === "}" && !--depth) return text.slice(start, i + 1);
  }
  return null;
}

/** [file, function, imported names it calls] of every function that is sent as text. */
function sent(file, text) {
  const imported = [...text.matchAll(/^import \{([^}]*)\} from/gm)].flatMap((m) => m[1].split(",").map((s) => s.trim().split(" as ").pop()).filter(Boolean));
  const names = new Set([...text.matchAll(/\(\$\{([A-Za-z_]\w*)(?:\.toString\(\))?\}\)\(|\$\{([A-Za-z_]\w*)\.toString\(\)\}/g)].map((m) => m[1] || m[2]));
  return [...names].map((name) => [file, name, body(text, name)]).filter((x) => x[2])
    .map(([f, name, code]) => [f, name, imported.filter((i) => new RegExp(`(?<![\\w.$])${i}\\(`).test(code) && !new RegExp(`(?:const|let|var|function) ${i}\\b`).test(code))]);
}

test("functions that are sent as text call nothing of their module", () => {
  const all = files.flatMap((f) => sent(f, fs.readFileSync(path.join(root, f), "utf8")));
  assert.ok(all.some(([, name]) => name === "reporter"), "finds the error reporter of generated apps");
  assert.deepEqual(all.filter(([, , calls]) => calls.length), []);
});

test("the check notices such a call", () => {
  const text = 'import { t } from "./i18n.js";\nfunction inFrame() {\n  send(t("Hello"));\n}\nconst CODE = `(${inFrame})();`;\n';
  assert.deepEqual(sent("x.js", text), [["x.js", "inFrame", ["t"]]]);
});
