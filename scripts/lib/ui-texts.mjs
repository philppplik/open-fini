// Finds texts a person reads in the source code (syntax tree, not regular expressions). Used by the translation guard
// (scripts/i18n-lint.mjs) and by the catalog extraction (scripts/i18n-extract.mjs). See docs/i18n.md ▸ The guard.
import { parser } from "@lezer/javascript";

/** Property names and attributes whose value a person reads (or hears: aria-*). */
export const TEXT_KEYS = new Set(["label", "title", "hint", "placeholder", "message", "description", "desc", "tip", "text", "ok", "cancel", "extra", "group", "blurb", "lead", "button", "help", "note", "caption", "subtitle", "heading", "empty", "body", "detail", "reason", "summary", "help-text", "aria-label", "aria-description", "aria-roledescription", "aria-valuetext", "data-tip", "alt"]);
/** Functions (last part of the name) whose text arguments are shown. The number is the first argument that is text. */
const TEXT_CALLS = { toast: 0, button: 0, btn: 0, section: 0, row: 0, field: 0, confirm: 0, alert: 0, announce: 0, setStatus: 0, status: 0, say: 0, note: 0, hint: 0, h: 1, append: 0, prepend: 0, replaceChildren: 0, kept: 0, dropped: 0, flattened: 0, Error: 0, TypeError: 0, RangeError: 0 };
/** Assigning to one of these shows the text. */
const TEXT_PROPS = new Set(["textContent", "innerText", "title", "label", "placeholder", "ariaLabel", "helpText"]);
/** The text argument of these is translated (or marked) already. */
const MARKERS = new Set(["t", "tr", "tm", "N_", "tspan", "ta"]);
/** Functions that change the document: their capitalized text arguments (and `label`) name the step in the History panel. */
const STEP_CALLS = new Set(["tx", "set", "recordSet", "setStyles", "setStory", "setStoryDefaults", "recordPixelEdit", "replacePixels", "commitPixelEdit", "commitTarget", "editStep", "addNodes", "tableEdit", "setMask", "setMarks", "setParagraph", "commit", "commitOffice", "deckOp", "edit", "_do", "newPixelLayer", "transformAll", "editNodes", "arrayRemove", "arrayInsert", "levelOp", "setProp", "setStyle", "patchStyle", "rasterizeToLayer", "push", "record"]);
/** Elements whose content is code or keys, not language. */
const CODE_TAGS = /^(style|code|pre|kbd|samp|script)\b/;
/** Sinks whose texts are kept in English in the data and translated where they are shown (tm() in app/src/i18n/index.js). */
export const STEP = "step name";
/** A whole sentence in any other place, for example in a table of help texts. */
export const SENTENCE = "sentence";
const ERRORS = new Set(["Error()", "RangeError()"]);

/** Sources whose texts are not the interface. Every entry says why. */
export const NOT_INTERFACE = [
  [/^i18n\//, "the runtime itself"],
  [/^(vibe\/tools|capabilities)\//, "tool names, descriptions and results: read by the model, in English by design"],
  [/^ai\/(skills|studio-map|tool-args|packs|agent|local|mcp|ollama-transport|providers\/openai)|^collab\/crypto\.js$|^(proto|scene|world)\/ai-|^collab\/comment-context\.js$|^vibe\/(utility-lib|design-lib|script-lib|context-items|session|orchestrator|agents|custom-tools|query|web-access|web-scrape|locks|memory)\.js$/, "instructions to the model and its reports"],
  [/^mcp\/(host|runner)\.js$|^vibe\/(completion|ledger|call-help|attach)\.js$/, "answers to an external agent and notes to the model"],
  [/^extensions\/place-api\.js$/, "errors for the author of an extension"],
  [/^engine\/sound\/plan-bin\.js$/, "names of the sections in a binary format"],
  [/^ai\/providers\/mock\.js$/, "the scripted demo assistant"],
  [/^engine\/(mcp|proto\/(mcp|plugins|codegen))\/|^proto\/mcp-host\.js$|^engine\/world\/lint\.js$/, "protocol answers and generated code"],
  [/^engine\/web\/(tpl\/|ssg)|^proto\/templates\//, "contents of project templates"],
  [/^office\/(templates-de|slides\/model|sheet\/model)\.js$|^world\/templates\//, "contents of document templates (office/template-language.js translates them)"],
  [/^scene\/templates\//, "contents of video templates: each text stands there in English and German, the video decides"],
  [/^office\/board\/explain\/(samples|words|build)\.js$/, "explanations: each text stands there in English and German; errors go to the model and the terminal"],
  [/^platform\/format-verdicts\.js$/, "facts for the documentation and the assistant"],
  [/^core\/log-capture\.js$/, "the log is in English"],
  [/^bootguard(-de)?\.js$/, "runs before the catalogs load; has its own German texts"],
  [/^ui\/vibe\/logo\.js$/, "the path of a drawing"],
  [/runtime-src\.js$|^appdata\/|^world\/render\/backend\.js$/, "source code that runs elsewhere"],
];

/** Sources whose errors reach a person (a message, not a mistake of a programmer, an extension author or the model). */
const SHOWN_ERRORS = /^(ui|commands|core)\/|^office\/(\w+\/(app|ods|odp|xlsx|pptx|formats|sheet-link|depth)|board\/objects)\.js$|^platform\/(web|programs|disk-handle|common)\.js$|^scene\/(export|gif|media|mux|edit-ops|model)\.js$|^extensions\/(catalog|host|sandbox|zip)\.js$|^vscode\/(host|openvsx|vsix|zip-index|theme)\.js$|^engine\/(formats|export|office|publish)\/|^engine\/git\/repo\.js$|^engine\/web\/(texttools|charcodec|libs)\.js$|^collab\/(session|transport)\.js$|^vibe\/(speech[\w-]*|rag-pdf|hub|knowledge-sources)\.js$|^ai\/(providers\/|ollama-transport|mcp|local)/;

/** Pure modules and protocols: they report in English (also to the model, the terminal and the log), the interface translates. */
const ENGLISH_DATA = /^(engine|ai|collab|vscode|platform\/sound)\/|^core\/(import-(?!report)|network|pdf-source|integrity|table-actions|source-format)|^office\/\w+\/(xlsx|ods|odp|pptx|formats|anim-io|export|depth|app)\.js$|^extensions\/(rpc|permissions|sandbox|zip|html)|^studios\/tools\/\w[\w-]*-ops\.js$|^platform\/(native-net|engines|disk-handle)|^customize\/schema\.js$|^proto\/player\//;

/**
 * How the text gets translated: "mark" (t() or N_() in the source), "show" (English in the data or in a pure engine,
 * collected for the catalog and translated where it is shown) or null (not the interface).
 */
export function handling(path, { sink, helper, value }) {
  if (NOT_INTERFACE.some(([re]) => re.test(path))) return null;
  if (path === "ui/office/dialogs.js" && (sink === "text:" || sink === SENTENCE)) return null; // contents of document templates
  if (/^(ai|vibe)\/|\/manifest\.js$/.test(path) && sink === SENTENCE) return null; // instructions to the model
  if (sink === "TypeError()") return null; // a mistake of a programmer
  if (sink === STEP) return path === "vibe/voice-control.js" ? null : "show"; // there: lines of a message to the model
  if (ERRORS.has(sink)) return SHOWN_ERRORS.test(path) ? "show" : null;
  if (sink === SENTENCE && path.startsWith("engine/")) return null;
  // a helper of an engine with a parameter `message` or `text` builds reports for the model and the terminal
  if (helper && ENGLISH_DATA.test(path) && !/^(label|title|hint|group|description):$/.test(sink)) return isSentence(value) ? handling(path, { sink: SENTENCE }) : null;
  return ENGLISH_DATA.test(path) ? "show" : "mark";
}

/** Names, formats and code that are the same in every language. */
const NAMES = new Set(["OpenFini", "MIT", "README", "AI", "JSON", "Markdown", "Tailwind", "Bootstrap", "Google Fonts", "cdnjs", "Shift", "Alt", "Esc", "Backspace", "JPEG", "JPG", "PNG", "HTML", "OpenRaster", "WebP", "SVG", "GLB", "OBJ", "STL", "PLY", "ZIP", "RGB", "OKLab", "OpenRouter", "Vibe", "Proto", "Aa", "ID", "URL", "TaxRate", "BPM", "HEX", "Hugging Face", "Open VSX", "CMYK", "HSL ", "SwiftUI", "React (Tailwind)"]);
const FONTS = /, (sans-)?serif$|^(Comic Sans MS|Calibri|Segoe UI|Georgia|Verdana|Arial|Trebuchet MS|Cambria|Garamond|Times New Roman|Consolas|Courier New|Inter|Franklin Gothic[\w ]*|Century Gothic|Palatino Linotype|Candara|Corbel|Constantia|Tahoma|Bookman Old Style|Rockwell|Gill Sans MT|Book Antiqua)$/;
export const isName = (value) => NAMES.has(value) || /^Mod\+/.test(value) || /^CC BY|^(HTML \+ (CSS|Tailwind)|React \(CSS Modules\)|System Volume Information|The Bootstrap Authors|BSD Zero Clause|MIT No Attribution|Open Font License 1\.1|HEIC \/ HEIF)$|^(RGB|HSL|HSB|Lab) \{/.test(value) || FONTS.test(value);

const TRANSPARENT = new Set(["Interpolation", "TemplateString", "ParenthesizedExpression", "ConditionalExpression", "ArrayExpression", "SpreadElement"]);

const children = (node) => {
  const out = [];
  for (let c = node.firstChild; c; c = c.nextSibling) out.push(c);
  return out;
};

export function parse(text) {
  return parser.parse(text);
}

/**
 * Helpers that take a text by position: `const range = (key, label, min, max) => …` is called as `range("reds", "Reds", …)`.
 * A parameter named like a property that a person reads (TEXT_KEYS) makes that argument a text; the second half of the
 * pairs given as `options` is one too. Helpers of the same file are found by themselves, those of other files are here.
 */
export const SHARED_HELPERS = {
  "engine/pixel/effect.js": { defineEffect: ["id", "label", "group"], rangeControl: ["key", "label"], intControl: ["key", "label"], boolControl: ["key", "label"], colorControl: ["key", "label"], angleControl: ["key", "label"], pointControl: ["key", "label"], selectControl: ["key", "label", "options"] },
};

/** Map: name of a helper in this file → names of its parameters. */
function helpersOf(text, tree) {
  const out = new Map();
  const src = (n) => text.slice(n.from, n.to);
  for (const m of text.matchAll(/^import \{([^}]*)\} from "([^"]+)"/gm))
    for (const [file, list] of Object.entries(SHARED_HELPERS)) {
      if (file.split("/").pop() !== m[2].split("/").pop()) continue;
      for (const one of m[1].split(",")) {
        const [name, as = name] = one.trim().split(" as ");
        if (Object.hasOwn(list, name)) out.set(as, list[name]);
      }
    }
  tree.iterate({
    enter({ node }) {
      const fn = node.name === "FunctionDeclaration" ? node : node.name === "VariableDeclaration" && node.getChild("ArrowFunction");
      const name = fn && node.getChild("VariableDefinition");
      const params = fn && fn.getChild("ParamList");
      if (!name || !params) return;
      const names = [];
      let depthAt = null;
      for (const c of children(params)) {
        if (c.name === "," || c.name === "(") depthAt = null;
        else if (!depthAt && c.name !== ")" && !/Comment/.test(c.name)) names.push((depthAt = c.name === "VariableDefinition" ? src(c) : "?"));
      }
      if (names.some((x) => TEXT_KEYS.has(x) || x === "options")) out.set(src(name), names);
    },
  });
  return out;
}

const NOT_A_NAME = new Set("Math Number String JSON Object Array Boolean Date Intl round floor ceil abs min max pow stringify parse toFixed toPrecision toLocaleString toUpperCase toLowerCase toString trim slice join map filter keys values entries split pop replace replaceAll get at from first last find some reduce sort flatMap concat charAt basename value fmt format num text str out res result opts options this app doc state data el node null undefined true false typeof new if else".split(" "));

/** Name of a placeholder for the expression in `${…}`: the most telling identifier in it. */
export function paramName(code) {
  const s = code.trim().replace(/"[^"]*"|'[^']*'|`[^`]*`|\/(?:[^/\\\n]|\\.)+\/\w*/g, " ");
  if (/\.(length|size)\)*$/.test(s)) return "n";
  if (/^[\w$]+$/.test(s) && s.length > 1) return s;
  const words = (s.match(/[A-Za-z_$][\w$]*/g) || []).filter((w) => w.length > 2 && !NOT_A_NAME.has(w));
  const args = /^[\w$.?]+\(([\w$.?]+)[,)]/.exec(s);
  const best = args && !args[1].startsWith("this.") ? words.filter((w) => args[1].includes(w)).pop() || words[0] : s.includes("(") || s.includes(" ") ? words[0] : words.pop();
  if (/^[A-Z][A-Z\d_]+$/.test(best || "")) return best.toLowerCase().replace(/_(\w)/g, (_, c) => c.toUpperCase()); // MAX_CELLS → maxCells
  return best ? best[0].toLowerCase() + best.slice(1).replace(/\$/g, "") : "value";
}

/** The source text of a string or template: "Saved {name}." for `Saved ${file.name}.`, and the expressions in it. */
export function readText(node, text) {
  if (node.name === "String") {
    const raw = text.slice(node.from, node.to);
    return { value: unescapeJs(raw.slice(1, -1)), params: [] };
  }
  const params = [];
  let value = "";
  let at = node.from + 1;
  const literal = (s) => unescapeJs(s).replace(/[\\{}]/g, "\\$&");
  for (const c of node.getChildren("Interpolation")) {
    const code = text.slice(c.from + 2, c.to - 1);
    let p = params.find((x) => x.code === code);
    if (!p) {
      const base = paramName(code);
      let name = base;
      for (let i = 2; params.some((x) => x.name === name); i++) name = base + i;
      params.push((p = { name, code }));
    }
    value += `${literal(text.slice(at, c.from))}{${p.name}}`;
    at = c.to;
  }
  const rest = text.slice(at, node.to - 1);
  return { value: value + (params.length ? literal(rest) : unescapeJs(rest)), params };
}

const PLURAL = /^\(?([^?]+?)\)? ?(===|==|!==|!=|>) ?1 ?\? ?("[^"]*") ?: ?("[^"]*")$/; // on code in one line

/** `${n} layer${n === 1 ? "" : "s"}` is one plural message: "{n, plural, one {# layer} other {# layers}}". */
export function mergePlurals({ value, params }) {
  let plural = false;
  const line = (code) => code.trim().replace(/\s+/g, " ");
  for (const q of params.filter((p) => PLURAL.test(line(p.code)))) {
    const m = PLURAL.exec(line(q.code));
    let [one, other] = [JSON.parse(m[3]), JSON.parse(m[4])];
    if (m[2] === "!==" || m[2] === "!=" || m[2] === ">") [one, other] = [other, one];
    const count = params.find((p) => line(p.code) === m[1].trim());
    const found = count && new RegExp(`\\{${count.name}\\}((?:(?!\\{)[\\s\\S])*?)\\{${q.name}\\}([\\p{L}]*)`, "u").exec(value);
    if (found) {
      value = `${value.slice(0, found.index)}{${count.name}, plural, one {#${found[1]}${one}${found[2]}} other {#${found[1]}${other}${found[2]}}}${value.slice(found.index + found[0].length)}`;
      plural = true;
    }
    // the count belongs to an earlier word: "3 images or media elements"
    if (count) value = value.replace(new RegExp(`(\\p{L}+)\\{${q.name}\\}`, "gu"), (_, word) => `{${count.name}, plural, one {${word}${one}} other {${word}${other}}}`);
    if (!value.includes(`{${q.name}}`)) params = params.filter((p) => p !== q);
  }
  return { value, params, plural };
}

export function unescapeJs(s) {
  return s.replace(/\\(u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|[\s\S])/g, (_, c) => {
    if (c[0] === "u" && c.length > 1) return String.fromCodePoint(parseInt(c.replace(/^u\{?|\}$/g, ""), 16));
    if (c[0] === "x" && c.length > 1) return String.fromCharCode(parseInt(c.slice(1), 16));
    return { n: "\n", t: "\t", r: "\r", "\n": "" }[c] ?? c;
  });
}

/**
 * Every unmarked text in a place where a person reads it.
 * @returns {{node:object, from:number, to:number, line:number, sink:string, direct:boolean, value:string, params:object[], inFunction:boolean}[]}
 *   `direct`: the text goes straight to the page (nothing translates it on the way); `sink`: "label:", "h()", "Error()" …
 */
export function findTexts(text, tree = parse(text)) {
  const out = [];
  const helpers = helpersOf(text, tree);
  tree.iterate({
    enter(ref) {
      if (ref.name !== "String" && ref.name !== "TemplateString") return;
      const node = ref.node;
      if (/\/\* i18n-ignore: [^*]+\*\/\s*$/.test(text.slice(Math.max(0, ref.from - 120), ref.from))) return;
      const { value, params, plural } = mergePlurals(readText(node, text));
      const sink = sinkOf(node, text, helpers) || ((plural || isSentence(value)) && !isCode(node, text) ? { name: SENTENCE } : null);
      if (!sink) return;
      if (!isLanguage(value, sink)) return;
      out.push({ node, from: node.from, to: node.to, line: text.slice(0, node.from).split("\n").length, sink: sink.name, helper: !!sink.helper, direct: !!sink.direct, value, params, inFunction: inFunction(node) });
    },
  });
  return out;
}

/** `{ studio: studio.label }`, `{ kind: KINDS[id] }`: names from a table of the app that go into a sentence as they are. */
const TABLE_READ = /(^|[^\w$.])[A-Z][A-Z_]{2,}\[[^\]]*\](\??\.\w+)?$|\.label$/;

/**
 * Values that t() inserts into a message without translating them: words in quotation marks and labels of the app.
 * @returns {{line:number, sink:string, value:string, from:number, to:number, fn:string}[]}
 */
export function findInserts(text, tree = parse(text)) {
  const out = [];
  tree.iterate({
    enter(ref) {
      if (ref.name !== "CallExpression") return;
      const src = (n) => text.slice(n.from, n.to);
      const fn = src(ref.node.firstChild);
      if (!["t", "tr"].includes(fn)) return;
      const params = ref.node.getChild("ArgList")?.getChildren("ObjectExpression").pop();
      for (const p of params?.getChildren("Property") || []) {
        const v = p.lastChild;
        if (/\/\* i18n-ignore: [^*]+\*\/\s*$/.test(text.slice(Math.max(0, v.from - 120), v.from))) continue;
        const word = v.name === "String" && readText(v, text).value;
        if (word ? !/^\p{Lu}\p{Ll}{2,}/u.test(word) || isName(word) : !TABLE_READ.test(src(v)) || v.name !== "MemberExpression") continue;
        out.push({ line: text.slice(0, v.from).split("\n").length, sink: "insert in t()", value: word || src(v), from: v.from, to: v.to, fn });
      }
    },
  });
  return out;
}

const SCOPE = /^(Block|For\w*Statement|\w*Function\w*|MethodDeclaration)$/;
/** Calls of t(), tr(), … where the name means something else, because a variable or parameter around it is called the same. */
export function findShadowed(text, tree = parse(text)) {
  const line = /^import \{([^}]*)\} from "[^"]*i18n\/index\.js"/m.exec(text);
  if (!line) return [];
  const imported = new Set(line[1].split(",").map((x) => x.trim().split(" as ").pop()));
  const names = (node) => (node.name === "VariableDefinition" ? [text.slice(node.from, node.to)] : /^(Block|ParamList|ArgList|\w*Function\w*|Class\w*)$/.test(node.name) ? [] : children(node).flatMap(names));
  const scope = (node) => {
    if (node.name === "Block") return children(node).filter((c) => c.name === "VariableDeclaration").flatMap(names);
    if (/^For\w*Statement$/.test(node.name)) return children(node).filter((c) => /^For\w*Spec$/.test(c.name)).flatMap(names);
    if (/Function|MethodDeclaration/.test(node.name)) return children(node).flatMap((c) => (c.name === "ParamList" ? children(c).flatMap(names) : c.name === "VariableDefinition" ? names(c) : []));
    return [];
  };
  const out = [];
  const around = []; // names of the scopes around the current place
  tree.iterate({
    enter(ref) {
      if (SCOPE.test(ref.name)) around.push(new Set(scope(ref.node)));
      if (ref.name !== "CallExpression") return;
      const called = ref.node.firstChild;
      const fn = text.slice(called.from, called.to);
      if (called.name === "VariableName" && imported.has(fn) && around.some((x) => x.has(fn))) out.push({ line: text.slice(0, ref.from).split("\n").length, sink: "shadowed name", value: `${fn}()` });
    },
    leave(ref) {
      if (SCOPE.test(ref.name)) around.pop();
    },
  });
  return out;
}

export function inFunction(node) {
  for (let n = node.parent; n; n = n.parent) if (["ArrowFunction", "FunctionDeclaration", "FunctionExpression", "MethodDeclaration"].includes(n.name)) return true;
  return false;
}

function sinkOf(node, text, helpers) {
  const src = (n) => text.slice(n.from, n.to);
  let at = node;
  for (let up = node.parent; up; at = up, up = up.parent) {
    if (TRANSPARENT.has(up.name)) {
      if (up.name === "ConditionalExpression" && up.firstChild.from === at.from) return null;
      continue;
    }
    if (up.name === "BinaryExpression") {
      const op = children(up).filter((c) => /Op$/.test(c.name)).map(src)[0];
      if (op === "+" || op === "||" || op === "??" || (op === "&&" && up.lastChild.from === at.from)) continue;
      return null;
    }
    if (up.name === "ArrowFunction" && up.lastChild.from === at.from) continue;
    // const SEL_LABELS = ["Reds", "Yellows"], const SCOPE_LABELS = { all: "Everything" }
    const table = labelTable(up, at, src);
    if (table !== undefined) return table;
    if (up.name === "Property") {
      if (up.firstChild.from === at.from) return null;
      const key = src(up.firstChild).replace(/^["']|["']$/g, "");
      if (key === "label" && STEP_CALLS.has(calleeOf(up.parent?.parent, src))) return { name: STEP };
      if (key === "extra" && !/confirm/i.test(calleeOf(up.parent?.parent, src) || "")) return null;
      if (key === "value" && src(up.parent.parent?.parent).startsWith("promptDialog(")) return { name: "suggested name" };
      return TEXT_KEYS.has(key) ? { name: `${key}:`, direct: /^(aria-|data-tip|help-text)/.test(key) || attributeOf(up, src) } : null;
    }
    if (up.name === "ArgList") {
      const call = up.parent;
      const callee = src(call.name === "NewExpression" ? call.firstChild.nextSibling : call.firstChild).split(/[.?]+/).pop();
      const args = children(up).filter((c) => !["(", ")", ","].includes(c.name) && !/Comment/.test(c.name));
      const i = args.findIndex((a) => a.from === at.from);
      if (MARKERS.has(callee)) return null;
      if (STEP_CALLS.has(callee)) return /^["'`]\p{Lu}\p{Ll}/u.test(src(node)) ? { name: STEP } : null;
      if (callee === "setAttribute") return i === 1 && TEXT_KEYS.has(src(args[0]).slice(1, -1)) ? { name: "setAttribute()", direct: true } : null;
      if (callee === "h" && args[0] && CODE_TAGS.test(src(args[0]).slice(1))) return null;
      const param = helpers.get(callee)?.[i];
      if (param === "options") return isSecondOfPair(node, text) ? { name: "options:" } : null;
      if (TEXT_KEYS.has(param)) return { name: `${param}:`, helper: true };
      if (!Object.hasOwn(TEXT_CALLS, callee) || i < TEXT_CALLS[callee]) return null;
      return { name: `${callee}()`, direct: /^(h|append|prepend|replaceChildren)$/.test(callee) };
    }
    if (up.name === "PropertyDeclaration") {
      const key = up.getChild("PropertyDefinition");
      return key && key.from !== at.from && TEXT_KEYS.has(src(key)) ? { name: `static ${src(key)} =` } : null;
    }
    if (up.name === "AssignmentExpression") {
      const left = up.firstChild;
      const prop = left.name === "MemberExpression" && src(left).split(".").pop();
      return left.from !== at.from && TEXT_PROPS.has(prop) ? { name: `.${prop} =`, direct: true } : null;
    }
    return null;
  }
  return null;
}

/** `["relative", "Relative"]`: a value and the text for it. */
function isSecondOfPair(node, text) {
  const items = node.parent.name === "ArrayExpression" ? children(node.parent).filter((c) => !["[", "]", ","].includes(c.name)) : [];
  return items.length === 2 && items[1].from === node.from && items[0].name === "String" && text[node.from] !== "`";
}

/** `const X_LABELS = [ … ]` and `const X_LABELS = { id: … }`: undefined when this place is no such table. */
function labelTable(up, at, src) {
  let decl = up;
  if (up.name === "Property") {
    if (up.firstChild.from === at.from) return undefined;
    decl = up.parent.parent;
    if (decl?.name === "ArgList" && src(decl.parent.firstChild) === "Object.freeze") decl = decl.parent.parent;
  }
  if (decl?.name !== "VariableDeclaration") return undefined;
  const name = decl.getChild("VariableDefinition");
  return name && /(^|_)(LABELS|TITLES)$/.test(src(name)) ? { name: "label:", helper: true } : undefined;
}

const calleeOf = (list, src) => (list?.name === "ArgList" && list.parent.name === "CallExpression" ? src(list.parent.firstChild).split(/[.?]+/).pop() : null);

/** Is this property an attribute in h("tag", { … })? */
function attributeOf(property, src) {
  const object = property.parent;
  const list = object?.parent;
  return list?.name === "ArgList" && src(list.parent.firstChild) === "h";
}

const isSentence = (value) => /^\p{Lu}[\p{L}\d’']*,? (?:[^<>=;]*\s)?[^<>=;]*\p{L}{2,}/u.test(value) && value.trim().split(/\s+/).length >= 3;

/** Marked already, written to the log, compared, or part of an error. */
function isCode(node, text) {
  for (let up = node.parent, at = node; up; at = up, up = up.parent) {
    if (up.name === "ArgList") {
      const callee = text.slice(up.parent.firstChild.from, up.parent.firstChild.to);
      const name = up.parent.name === "NewExpression" ? text.slice(up.parent.firstChild.nextSibling.from, up.parent.firstChild.nextSibling.to) : callee.split(/[.?]+/).pop();
      if (MARKERS.has(name) || STEP_CALLS.has(name) || /Error$/.test(name) || /^(console|log)\b|\blog$/.test(callee) || /^(includes|startsWith|endsWith|test|match|indexOf)$/.test(name)) return true;
      if (name === "h" && CODE_TAGS.test(text.slice(up.firstChild.nextSibling.from + 1, up.firstChild.nextSibling.to))) return true;
      return false;
    }
    if (up.name === "BinaryExpression" && /CompareOp/.test(children(up).map((c) => c.name).join())) return true;
    if (up.name === "Property" && up.firstChild.from === at.from) return true;
    if (up.name === "ArrowFunction" || up.name === "Block" || up.name === "ImportDeclaration" || up.name === "ExportDeclaration" || up.name === "MemberExpression") return up.name === "ImportDeclaration";
  }
  return false;
}

/** Words, not identifiers, class names, units, paths or colors. */
function isLanguage(value, sink) {
  if (value.includes(", plural, one {")) return true;
  const s = value.replace(/\\?\{\w+\}/g, " ").replace(/<[^>]*>/g, " ").trim();
  if (!/\p{L}{2}/u.test(s)) return false;
  if (/^\p{Lu}/u.test(s)) return true;
  return /\p{L}{2,}\s+\S*\p{L}/u.test(s) || (value !== s && /(^|\s)\p{L}{3,}/u.test(s)) || (sink.direct && /^\p{Ll}{3,}$/u.test(s));
}
