// h() builds the interface from text that comes from documents, websites, rooms, extensions and AI answers. A value that
// is an object where text belongs ({ innerHTML: … } as the name of a layer) lands in the place of the attributes, so the
// helper itself refuses everything that is read as HTML or code (docs/security.md).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

class Node {}
class Element extends Node {
  constructor(tag) {
    super();
    Object.assign(this, { tag, attrs: {}, events: [], style: { setProperty: (k, v) => (this.style[k] = v) }, dataset: {}, children: [], innerHTML: "", href: "", src: "", srcdoc: "", title: "", value: "", onclick: null });
  }
  setAttribute(k, v) {
    this.attrs[k.toLowerCase()] = v;
  }
  addEventListener(type) {
    this.events.push(type);
  }
  append(...c) {
    this.children.push(...c);
  }
}
Object.assign(globalThis, { Node, document: { createElement: (t) => new Element(t), createTextNode: (text) => Object.assign(new Node(), { text }) } });
const { h } = await import("../../app/src/core/util.js");
const { renderMarkdown } = await import("../../app/src/ui/vibe/markdown.js");

test("an object in the place of a text never becomes HTML or code", () => {
  const el = h("span.name", { innerHTML: "<img src=x onerror=alert(1)>", OUTERHTML: "x", srcdoc: "<script>", onclick: "alert(1)", ONmouseover: "alert(1)", "onfocus ": "alert(1)", cssText: "x", title: "kept" });
  assert.deepEqual([el.innerHTML, el.srcdoc, el.onclick, el.title], ["", "", null, "kept"]);
  assert.deepEqual([el.attrs, el.events], [{}, []]);
});

test("script addresses are left out, also the ways browsers still read them", () => {
  for (const url of ["javascript:alert(1)", " JavaScript:alert(1)", "java\nscript:alert(1)", "\u0001javascript:alert(1)", "vbscript:x"])
    for (const k of ["href", "src", "action", "formAction", "xlink:href"]) {
      const el = h("a", { [k]: url });
      assert.deepEqual([el.href, el.src, el.attrs], ["", "", {}], `${k}=${JSON.stringify(url)}`);
    }
  for (const url of ["https://example.org/javascript:x", "blob:x", "data:image/png;base64,AA", "#a"]) assert.equal(h("a", { href: url }).href, url);
  assert.equal(h("input", { value: "javascript:alert(1)" }).value, "javascript:alert(1)", "a text stays a text");
});

test("style as text cannot load anything; colors and sizes work", () => {
  for (const style of ["background:url(https://example.org/seen)", "background:u\\72l(//example.org)", "background:image-set('//example.org' 1x)", "background:URL (x)", "@import 'x'"]) assert.deepEqual(h("i", { style }).attrs, {}, style);
  const el = new Element("i");
  assert.equal(typeof el.style, "object");
  assert.equal(h("i", { style: "background:#ff0000;width:10px" }).style, "background:#ff0000;width:10px");
  assert.equal(h("i", { style: { cssText: "x", color: "red", "--a": "1" } }).style.cssText, undefined);
  assert.equal(h("i", { style: { color: "red", "--a": "1" } }).style["--a"], "1");
});

test("elements that run or load code are not made", () => {
  for (const tag of ["script", "SCRIPT", "object", "embed.x", "base", "meta"]) assert.throws(() => h(tag), TypeError, tag);
});

test("functions stay event handlers, children stay text", () => {
  const el = h("button", { onClick: () => {}, oninput: () => {} }, "<b>", ["a", null, 1]);
  assert.deepEqual(el.events, ["click", "input"]);
  assert.deepEqual(el.children.map((c) => c.text), ["<b>", "a", "1"]);
});

test("Markdown of an answer: its text never lands in the place of a name or of attributes", () => {
  const tags = [];
  const walk = (n) => n.tag && (tags.push(n.tag), n.children.forEach(walk));
  walk(renderMarkdown("# script\n\nscript **a** [x](https://example.org)\n\n- script\n\n> script"));
  assert.deepEqual(tags, ["div", "h2", "p", "strong", "a", "ul", "li", "blockquote"]);
});

test("no caller hands h() an attribute that it leaves out", () => {
  const root = fileURLToPath(new URL("../../app/src", import.meta.url));
  const bad = [];
  for (const f of readdirSync(root, { recursive: true })) {
    if (!f.endsWith(".js") || /gen\.js$|engine[\\/]web/.test(f)) continue;
    readFileSync(join(root, f), "utf8").split("\n").forEach((line, i) => {
      if (/\bh\(["`'].*[{,]\s*(innerHTML|outerHTML|srcdoc|cssText)\s*[:,}]/.test(line) || /\bh\(["'`](script|object|embed|base|meta)\b/.test(line)) bad.push(`${f}:${i + 1}`);
    });
  }
  assert.deepEqual(bad, []);
});
