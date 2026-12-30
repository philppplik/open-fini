import { test } from "node:test";
import assert from "node:assert/strict";
import { atStart } from "../../app/src/ui/welcome/when.js";
import { ago, nearest, recentGroup, kindOfRecent } from "../../app/src/ui/welcome/parts.js";
import { number, sheetSize } from "../../app/src/ui/welcome/new.js";
import { homePicks, mixed } from "../../app/src/ui/welcome/pages.js";
import { results } from "../../app/src/ui/welcome/search.js";
import { listTemplates } from "../../app/src/catalog/index.js";
import { usableKinds } from "../../app/src/catalog/kinds.js";
import { pinRecent, pushRecent, recentKind } from "../../app/src/core/recents.js";
import { isProtectedKey } from "../../app/src/core/storage.js";

const at = (o = {}, q = "") => atStart({ prefs: {}, params: new URLSearchParams(q), ...o });

test("the window appears at a start with nothing to do, and only then", () => {
  assert.equal(at(), "window");
  assert.equal(at({ docs: 1 }), "empty", "a session came back or a file was opened");
  assert.equal(at({ popout: true }), "empty", "a second window");
  assert.equal(at({ safeMode: true }), "empty");
  assert.equal(at({ automated: true }), "empty", "tests");
  for (const q of ["notour", "fresh", "studio=code", "share=1", "vibe_oauth=mcp"]) assert.equal(at({}, q), "empty", q);
  assert.equal(at({ automated: true }, "notour&welcome"), "window", "asked for");
  assert.equal(at({ docs: 1 }, "welcome"), "empty");
});

test("switched off: the empty workspace, or the kind of document that was chosen", () => {
  assert.equal(at({ prefs: { showWelcome: false } }), "empty");
  assert.equal(at({ prefs: { showWelcome: false, emptyStart: "document" } }), "document");
  assert.equal(at({ prefs: { showWelcome: false, emptyStart: "document" }, docs: 2 }), "empty");
});

test("arrow keys go to the nearest item, and on to the next line at the end of a row", () => {
  const box = (c, r) => ({ left: c * 110, top: r * 90, width: 100, height: 80 });
  const grid = [box(0, 0), box(1, 0), box(2, 0), box(0, 1), box(1, 1)];
  assert.equal(nearest(grid, 0, "ArrowRight"), 1);
  assert.equal(nearest(grid, 1, "ArrowDown"), 4);
  assert.equal(nearest(grid, 2, "ArrowDown"), 4, "the last line is shorter");
  assert.equal(nearest(grid, 2, "ArrowRight"), 3);
  assert.equal(nearest(grid, 3, "ArrowUp"), 0);
  assert.equal(nearest(grid, 0, "ArrowUp"), 0);
  assert.equal(nearest(grid, 1, "End"), 4);
  assert.equal(nearest(grid, 1, "a"), null);
});

test("numbers as people type them, and sheets in proportion", () => {
  assert.equal(number("8,5"), 8.5);
  assert.equal(number("210/2"), 105);
  assert.ok(Number.isNaN(number("alert(1)")) && Number.isNaN(number("")));
  const [w, h] = sheetSize({ w: 210, h: 297, unit: "mm" }, 420);
  assert.ok(Math.abs(h / w - 297 / 210) < 0.01);
  assert.ok(sheetSize({ w: 297, h: 420, unit: "mm" }, 420)[1] > h, "A3 is drawn larger than A4");
});

test("Home shows different things first, only what can be used", async () => {
  const list = await listTemplates({ prefs: {} });
  const picks = homePicks(list, 5);
  assert.equal(picks.length, 5);
  assert.ok(new Set(picks.map((e) => e.studio)).size >= 3);
  assert.equal(picks.some((e) => e.labs), false);
  const all = mixed(list);
  assert.equal(new Set(all).size, list.length);
  assert.notEqual(all[0].studio, all[1].studio);
});

test("search results: a size opens in the kind that was named, and Vibe is never a result of its own", async () => {
  const templates = await listTemplates({ prefs: {} });
  const find = (q, more = {}) => results(q, { templates, kinds: usableKinds({ aiEnabled: true }), ...more });
  const label = find("sourdough label 60 mm round");
  assert.deepEqual([label.templates.length, label.empty.map((e) => [e.kind.id, e.size.w, e.size.unit])], [0, [["drawing", 60, "mm"]]]);
  assert.equal(find("photo 10 x 15 cm").empty[0].kind.id, "photo");
  assert.equal(find("a4").empty[0].size.id, "a4");
  assert.equal(find("excel").empty[0].kind.id, "sheet");
  assert.equal(find("build").empty.some((e) => e.kind.id === "vibe"), false);
  const file = { id: "1", name: "Invoice master.docx", time: 1 };
  assert.deepEqual(find("invoice", { recents: [file] }).files, [file]);
});

test("recent files: kinds, groups and dates", () => {
  const now = new Date(2026, 11, 30, 12).getTime();
  assert.equal(kindOfRecent({ name: "a.xlsx" }).id, "sheet");
  assert.equal(kindOfRecent({ name: "a.ofini", kind: "scene" }).id, "scene");
  assert.equal(recentGroup({ time: now - 3600e3 * 20 }, now), "new");
  assert.equal(recentGroup({ time: now - 86400e3 * 3 }, now), "old");
  assert.equal(recentGroup({ time: 1, pin: true }, now), "pinned");
  assert.equal(ago(now - 20 * 60000, now), "20 minutes ago");
  assert.equal(ago(new Date(2026, 11, 29, 9).getTime(), now), "yesterday");
  assert.equal(ago(new Date(2026, 11, 28, 9).getTime(), now), "Monday");
  assert.equal(recentKind({ studio: "vector" }), "drawing");
  assert.equal(recentKind({ studio: "office", office: { kind: "slides" } }), "slides");
});

test("a pinned file stays when others push the list, and when it is saved again", () => {
  const e = (id) => ({ id, name: id, path: id, time: 1 });
  let list = pinRecent([e("a"), e("b")], "b", true);
  for (const x of ["c", "d", "e"]) list = pushRecent(list, e(x), 2);
  assert.deepEqual(list.map((r) => r.id), ["e", "d", "b"]);
  list = pushRecent(list, { ...e("b"), time: 5 }, 2);
  assert.deepEqual([list[0].id, list[0].pin, list[0].time], ["b", true, 5]);
  assert.equal(pinRecent(list, "b", false)[0].pin, undefined);
});

test("small pictures of recent files are encrypted with the app lock", () => assert.equal(isProtectedKey("recent-pic:C:/x.ofini"), true));
