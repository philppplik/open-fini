// Tables of the Document app: selected cells, inserting, splitting, moving and resizing, row heights in every format.
import test from "node:test";
import assert from "node:assert/strict";
import * as M from "../../app/src/engine/office/model.js";
import * as D from "../../app/src/engine/office/design.js";
import { importOffice, exportOffice } from "../../app/src/engine/office/index.js";

const table = (rows, cols, width = 450) => {
  const t = M.createTable(rows, cols, width);
  t.rows.forEach((row, r) => row.cells.forEach((c, k) => (c.blocks = [M.para(`${String.fromCharCode(65 + k)}${r + 1}`)])));
  return t;
};
const doc = (...blocks) => M.normalizeDoc({ ...M.createDocument(), blocks });
const text = (t) => D.tableText(t).map((r) => r.join(" ").trim());
const pos = (path, offset = 0) => ({ path, offset });
const sum = (l) => Math.round(l.reduce((a, b) => a + b, 0));

test("several cells: Delete empties the rectangle, formatting and copies stay inside it", () => {
  const d = doc(M.para("before"), table(3, 3), M.para("after"));
  const [a, b] = [pos([1, 0, 1, 0], 1), pos([1, 1, 2, 0], 1)];
  assert.deepEqual(M.pathsBetween(d, a.path, b.path), [[1, 0, 1, 0], [1, 0, 2, 0], [1, 1, 1, 0], [1, 1, 2, 0]]);
  const r = M.deleteRange(d, b, a);
  assert.deepEqual(text(r.doc.blocks[1]), ["A1", "A2", "A3 B3 C3"]);
  assert.deepEqual(r.pos, pos([1, 0, 1, 0]));
  const bold = M.formatRange(d, a, b, { b: true }).blocks[1];
  assert.deepEqual(bold.rows.map((x) => x.cells.map((c) => !!c.blocks[0].runs[0].b)), [[false, true, true], [false, true, true], [false, false, false]]);
  const tracked = D.trackDelete(d, a, b, "A").doc.blocks[1];
  assert.equal(tracked.rows[1].cells[0].blocks[0].runs[0].del, undefined);
  assert.equal(tracked.rows[1].cells[1].blocks[0].runs[0].del, "A");
});

test("a selection that covers a whole table removes it, one that leaves it part way empties the cells", () => {
  const d = doc(table(2, 2), M.para("after"));
  assert.deepEqual(M.deleteRange(d, pos([0, 0, 0, 0]), pos([1], 5)).doc.blocks.map((b) => b.type), ["paragraph"]);
  const part = M.deleteRange(d, pos([0, 1, 0, 0]), pos([1], 2)).doc;
  assert.deepEqual([text(part.blocks[0]), M.paraText(part.blocks[1])], [["A1 B1", ""], "ter"]);
  const above = doc(M.para("x"), table(1, 1), M.para("y"));
  assert.deepEqual(M.deleteRange(above, pos([0], 0), pos([1, 0, 0, 0], 2)).doc.blocks.map((b) => b.type), ["paragraph", "paragraph"]);
  assert.equal(M.deleteRange(above, pos([0], 0), pos([1, 0, 0, 0], 1)).doc.blocks[1].type, "table");
});

test("a new column stays inside the page and keeps the row settings", () => {
  const t = M.tableRowHeight({ ...table(2, 3), rows: table(2, 3).rows.map((r, i) => ({ ...r, header: !i })) }, 1, 40);
  const n = M.tableInsertCol(t, 1, true, 450);
  assert.equal(n.cols.length, 4);
  assert.equal(sum(n.cols), 450);
  assert.deepEqual([n.rows[0].header, n.rows[1].height], [true, 40]);
  assert.equal(sum(M.tableInsertCol(table(1, 2, 100), 0, true, 450).cols), 150);
});

test("splitting an unmerged cell makes two, the rest of the column spans both", () => {
  const n = M.tableSplit(table(3, 2), 1, 0);
  assert.deepEqual(n.rows.map((r) => r.cells.map((c) => c.colspan || 1)), [[2, 1], [1, 1, 1], [2, 1]]);
  assert.equal(sum(n.cols), 450);
  assert.deepEqual(n.rows[1].cells.map((c) => M.paraText(c.blocks[0])), ["A2", "", "B2"]);
  const merged = M.tableMerge(table(2, 2), 0, 0, 1, 1);
  assert.deepEqual(M.tableSplit(merged, 0, 0).rows.map((r) => r.cells.length), [2, 2]);
  // splitting again inside a column that is already split
  const twice = M.tableSplit(n, 0, 0);
  assert.equal(M.tableGrid(twice).every((r) => r.every(Boolean)), true);
});

test("rows and columns move; merged cells are not torn apart", () => {
  const t = { ...table(3, 2), cols: [100, 200] };
  t.rows[0].header = true;
  const up = M.tableMove(t, "row", 1, -1);
  assert.deepEqual([text(up), !!up.rows[0].header, !!up.rows[1].header], [["A2 B2", "A1 B1", "A3 B3"], true, false]);
  const right = M.tableMove(t, "col", 0, 1);
  assert.deepEqual([text(right)[0], right.cols], ["B1 A1", [200, 100]]);
  assert.equal(M.tableMove(t, "row", 0, -1), null);
  assert.equal(M.tableMove(M.tableMerge(t, 0, 0, 1, 0), "row", 1, 1), null);
});

test("dragging a border: the neighbor gives way, nothing gets narrower than a letter, the last one ends at the page", () => {
  const t = { ...table(1, 3), cols: [100, 100, 100] };
  assert.deepEqual(M.tableMoveBorder(t, 0, 30, 450).cols, [130, 70, 100]);
  assert.deepEqual(M.tableMoveBorder(t, 0, 500, 450).cols, [188, 12, 100]);
  assert.deepEqual(M.tableMoveBorder(t, 2, 500, 450).cols, [100, 100, 250]);
  assert.deepEqual(M.tableMoveBorder(t, 2, -500, 450).cols, [100, 100, 12]);
});

test("sorting leaves a first row that names a column of numbers", () => {
  const t = table(4, 1);
  ["Amount", "30", "4", "12"].forEach((v, r) => (t.rows[r].cells[0].blocks = [M.para(v)]));
  assert.deepEqual(text(D.tableSort(t, 0)), ["Amount", "4", "12", "30"]);
});

for (const fmt of ["docx", "odt", "rtf", "html"]) {
  test(`${fmt} keeps column widths and row heights`, () => {
    const t = M.tableRowHeight({ ...table(3, 3), cols: [80, 200, 120] }, 1, 48);
    t.rows[0].header = true;
    const back = importOffice(`x.${fmt}`, exportOffice(doc(M.para("a"), t, M.para("b")), fmt).bytes).doc.blocks.find((b) => b.type === "table");
    assert.deepEqual(back.cols.map(Math.round), [80, 200, 120]);
    assert.deepEqual(back.rows.map((r) => Math.round(r.height || 0)), [0, 48, 0]);
    assert.equal(back.rows[0].header, true);
  });
}
