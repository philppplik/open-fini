// Guarded regions of generated code (docs/concepts/proto-studio.md §10.3, task T14): markers, hashes, the merge of
// regenerated code into files the developer edits (unchanged, edited by hand, conflicts, markers removed, stale
// regions), conflict resolution and the line diff. Nothing outside the markers may ever change.
import test from "node:test";
import assert from "node:assert/strict";
import { hashText, commentStyle, wrapRegion, parseRegions, mergeFile, resolveRegion, regionAt, lineDiff } from "../../app/src/engine/proto/regions.js";

const CSS = "styles.css";

test("hash and comment styles", () => {
  assert.equal(hashText(""), "811c9dc5");
  assert.equal(hashText("a"), "e40c292c");
  assert.notEqual(hashText("a\n"), hashText("a"));
  assert.deepEqual(commentStyle("x.tsx"), { open: "/*", close: "*/" });
  assert.deepEqual(commentStyle("x.HTML"), { open: "<!--", close: "-->" });
  assert.equal(commentStyle("tokens.json"), null);
  assert.throws(() => wrapRegion("a", "x", "a.json"), /cannot hold/);
  assert.throws(() => wrapRegion("bad id", "x", CSS), /not a valid region id/);
});

test("wrap and parse round trip, in CSS and HTML, with CRLF", () => {
  for (const path of [CSS, "index.html", "Button.tsx"]) {
    const text = `before\n${wrapRegion("n1", ".a {\n  color: red;\n}\n", path)}\nafter\n`;
    const { regions, problems } = parseRegions(text, path);
    assert.deepEqual(problems, []);
    assert.equal(regions.length, 1);
    assert.equal(regions[0].id, "n1");
    assert.equal(regions[0].body, ".a {\n  color: red;\n}\n");
    assert.equal(regions[0].edited, false);
    assert.equal(text.slice(regions[0].start, regions[0].end).startsWith(commentStyle(path).open), true);
  }
  const crlf = wrapRegion("n1", "x\n", CSS).replace(/\n/g, "\r\n");
  const r = parseRegions(crlf, CSS).regions[0];
  assert.equal(r.body, "x\r\n");
  assert.equal(r.edited, true, "CRLF line endings count as an edit of the generated text");
});

test("malformed regions are reported and never written into", () => {
  const p = parseRegions("/* @ofini-proto begin a hash=1 */\nx\n/* @ofini-proto begin b hash=2 */\ny\n/* @ofini-proto end b */\n/* @ofini-proto end z */", CSS);
  assert.deepEqual(p.regions.map((r) => r.id), ["b"]);
  assert.equal(p.problems.length, 2);
  const dup = `${wrapRegion("a", "1\n", CSS)}\n${wrapRegion("a", "2\n", CSS)}`;
  assert.equal(parseRegions(dup, CSS).regions.length, 1);
  assert.equal(parseRegions(dup, CSS).problems.length, 1);
  const open = "/* @ofini-proto begin a hash=1 */\nx\n";
  const m = mergeFile({ path: CSS, current: open, regions: [{ id: "a", body: "y\n" }] });
  assert.equal(m.text, open);
  assert.equal(m.results[0].status, "detached");
});

test("merge: a new file, then unchanged, updated, and code outside the markers kept byte for byte", () => {
  const first = mergeFile({ path: CSS, current: null, regions: [{ id: "styles", body: ".a { color: red; }" }] });
  assert.deepEqual(first.results, [{ id: "styles", status: "created" }]);
  assert.match(first.text, /^\/\* @ofini-proto begin styles hash=[0-9a-f]{8} \*\/\n\.a \{ color: red; \}\n\/\* @ofini-proto end styles \*\/\n$/);
  const mine = `/* my header */\n${first.text}\n.mine { margin: 0; }\r\n`;
  const same = mergeFile({ path: CSS, current: mine, regions: [{ id: "styles", body: ".a { color: red; }\n" }] });
  assert.equal(same.text, mine);
  assert.equal(same.results[0].status, "unchanged");
  const upd = mergeFile({ path: CSS, current: mine, regions: [{ id: "styles", body: ".a { color: blue; }\n" }] });
  assert.equal(upd.results[0].status, "updated");
  assert.ok(upd.text.startsWith("/* my header */\n"));
  assert.ok(upd.text.endsWith("\n.mine { margin: 0; }\r\n"));
  assert.match(upd.text, /color: blue/);
  assert.equal(parseRegions(upd.text, CSS).regions[0].edited, false);
});

test("merge: edited by hand (kept), conflicts (kept until resolved), markers removed, stale regions", () => {
  const gen = mergeFile({ path: CSS, current: null, regions: [{ id: "s", body: ".a { color: red; }\n" }, { id: "old", body: ".o {}\n" }] }).text;
  const edited = gen.replace("color: red", "color: hotpink");
  // the design did not change: the hand edit stays, no question
  const keep = mergeFile({ path: CSS, current: edited, regions: [{ id: "s", body: ".a { color: red; }\n" }] });
  assert.equal(keep.text, edited);
  assert.deepEqual(keep.results.map((r) => r.status), ["edited", "stale"]);
  // the design changed too: a conflict, the file is not changed
  const c = mergeFile({ path: CSS, current: edited, regions: [{ id: "s", body: ".a { color: green; }\n" }] });
  assert.equal(c.text, edited);
  const conflict = c.results.find((r) => r.id === "s");
  assert.equal(conflict.status, "conflict");
  assert.equal(conflict.mine, ".a { color: hotpink; }\n");
  assert.equal(conflict.design, ".a { color: green; }\n");
  // resolve with the design
  const useDesign = resolveRegion(edited, CSS, "s", "design", conflict.design);
  assert.match(useDesign, /color: green/);
  assert.equal(mergeFile({ path: CSS, current: useDesign, regions: [{ id: "s", body: conflict.design }] }).results[0].status, "unchanged");
  // keep mine: the next export with the same design does not ask again; a later design change does
  const kept = resolveRegion(edited, CSS, "s", "keep", conflict.design);
  assert.match(kept, /color: hotpink/);
  assert.equal(mergeFile({ path: CSS, current: kept, regions: [{ id: "s", body: conflict.design }] }).results[0].status, "edited");
  assert.equal(mergeFile({ path: CSS, current: kept, regions: [{ id: "s", body: ".a { color: navy; }\n" }] }).results[0].status, "conflict");
  // the developer typed exactly the new design: acknowledged, no conflict
  assert.equal(mergeFile({ path: CSS, current: edited, regions: [{ id: "s", body: ".a { color: hotpink; }\n" }] }).results[0].status, "updated");
  // markers removed: the developer owns the code
  const owned = ".a { color: hotpink; }\n";
  const d = mergeFile({ path: CSS, current: owned, regions: [{ id: "s", body: ".a { color: green; }\n" }] });
  assert.equal(d.text, owned);
  assert.equal(d.results[0].status, "detached");
});

test("merge: HTML skeleton keeps the head outside the guards", () => {
  const skeleton = (region) => `<!doctype html>\n<html>\n<head><title>T</title></head>\n<body>\n${region}\n</body>\n</html>\n`;
  const a = mergeFile({ path: "index.html", current: null, regions: [{ id: "n1", body: '<main data-proto-id="n1"></main>\n' }], skeleton });
  assert.match(a.text, /<body>\n<!-- @ofini-proto begin n1 hash=\w+ -->\n<main/);
  const mine = a.text.replace("<title>T</title>", '<title>T</title><script src="app.js"></script>');
  const b = mergeFile({ path: "index.html", current: mine, regions: [{ id: "n1", body: '<main data-proto-id="n1"><p>Hi</p></main>\n' }] });
  assert.equal(b.results[0].status, "updated");
  assert.match(b.text, /app\.js/);
  assert.match(b.text, /<p>Hi<\/p>/);
  assert.equal(regionAt(b.text, "index.html", b.text.indexOf("<p>")).id, "n1");
  assert.equal(regionAt(b.text, "index.html", 3), null);
});

test("property: random hand edits outside the markers always survive a regeneration", () => {
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  for (let i = 0; i < 200; i++) {
    const body = `.x${i} { width: ${i}px; }\n`;
    const region = wrapRegion("r", body, CSS);
    const pre = `/* pre ${Math.floor(rnd() * 1e6)} */\n`.repeat(Math.floor(rnd() * 3));
    const post = `\n.after${Math.floor(rnd() * 1e6)} {}`.repeat(Math.floor(rnd() * 3));
    const m = mergeFile({ path: CSS, current: pre + region + post, regions: [{ id: "r", body: `.y${i} {}\n` }] });
    assert.ok(m.text.startsWith(pre));
    assert.ok(m.text.endsWith(post));
    assert.equal(m.results[0].status, "updated");
  }
});

test("line diff", () => {
  const d = lineDiff("a\nb\nc\nd", "a\nB\nc\nd\ne");
  assert.deepEqual(d.map((x) => x.op + x.text), [" a", "-b", "+B", " c", " d", "+e"]);
  assert.deepEqual(lineDiff("x", "x"), [{ op: " ", text: "x" }]);
  const big = lineDiff("1\n2", "3\n4", { max: 1 });
  assert.deepEqual(big.map((x) => x.op), ["-", "-", "+", "+"]);
});
