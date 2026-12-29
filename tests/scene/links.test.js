import test from "node:test";
import assert from "node:assert/strict";
import { urlTable, checkUrl, tableOf, setLink, linkedTables, refreshTable, trusted } from "../../app/src/scene/links.js";
import { createNetwork } from "../../app/src/core/network.js";
import { buildTemplate } from "../../app/src/scene/templates/index.js";
import { sceneFromTemplate } from "../../app/src/scene/templates/use.js";
import { normalizeScene } from "../../app/src/scene/model.js";

const answer = (text, over = {}) => async (url, o) => ((answer.last = { url, ...o }), { ok: true, status: 200, headers: { get: () => null }, text: async () => text, ...over });

test("an address gives CSV or JSON; nothing personal is sent", async () => {
  const r = await urlTable(null, "https://example.org/a.csv", { get: answer("Month,A\nJan,1.5\nFeb,2") });
  assert.deepEqual(r.table, { cols: ["Month", "A"], rows: [["Jan", 1.5], ["Feb", 2]] });
  assert.equal(answer.last.credentials, "omit");
  assert.equal(answer.last.referrerPolicy, "no-referrer");
  assert.ok(trusted("https://example.org/a.csv"));
  assert.deepEqual(tableOf('[{"date":"2026-01-05T00:00:00Z","close":10.5,"note":"x"},{"date":"2026-01-06","close":11}]'), { cols: ["", "close"], rows: [["2026-01-05", 10.5], ["2026-01-06", 11]] });
  assert.deepEqual(tableOf('{"data":[["Jan",1],["Feb",2]]}').rows, [["Jan", 1], ["Feb", 2]]);
  assert.deepEqual(await refreshTable(null, r.link, { get: answer("Jan: 3") }), { cols: ["", ""], rows: [["Jan", 3]] });
});

test("addresses that are not safe or not useful are refused with a reason", async () => {
  for (const u of ["file:///etc/passwd", "javascript:1", "", "example.org"]) assert.throws(() => checkUrl(u), /https/);
  assert.throws(() => checkUrl("https://me:secret@example.org/"), /password/);
  assert.throws(() => checkUrl("http://example.org/a.csv"), /https/);
  assert.equal(checkUrl("http://localhost:8080/a.csv"), "http://localhost:8080/a.csv");
  const url = "https://example.org/";
  await assert.rejects(urlTable(null, url, { get: answer("<html>hello</html>") }), /No table/);
  await assert.rejects(urlTable(null, url, { get: answer("", { ok: false, status: 404 }) }), /answered with an error/);
  await assert.rejects(urlTable(null, url, { get: async () => new Response("a,1\n".repeat(600000)) }), /larger than 2 MB/, "without a stated length too");
  await assert.rejects(urlTable(null, url, { get: answer("a".repeat(2e6 + 1)) }), /2 MB/);
  await assert.rejects(urlTable(null, url, { get: async () => { throw new TypeError("x"); } }), /CSV file/);
  await assert.rejects(urlTable({ network: createNetwork(() => true) }, url, { get: () => assert.fail("nothing may be sent") }), /Offline mode/);
});

test("a link is stored with the clip and survives saving", async () => {
  let m = sceneFromTemplate(await buildTemplate("columns"));
  const id = Object.keys(m.clips)[0];
  m = normalizeScene(JSON.parse(JSON.stringify(setLink(m, "main", id, "data", { kind: "url", url: "https://example.org/a.csv" }))));
  assert.deepEqual(linkedTables(m), [{ seq: "main", clip: id, control: "data", link: { kind: "url", url: "https://example.org/a.csv" } }]);
  assert.deepEqual(linkedTables(setLink(m, "main", id, "data", null)), []);
});
