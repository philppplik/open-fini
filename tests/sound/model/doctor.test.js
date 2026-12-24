// `ofini doctor`, `ofini validate` and `ofini info` for songs (core/doctor/file.js ▸ checkSound).
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { VALID } from "./make-fixtures.mjs";
import { Doc } from "../../../app/src/core/doc.js";
import { OfficeProject } from "../../../app/src/core/office.js";
import { diagnoseFile, repairFile } from "../../../app/src/core/doctor/file.js";
import { readOfini, writeOfini } from "../../../cli/lib/project.mjs";

const pack = (model) => {
  const doc = new Doc({ name: "Song", studio: "sound", width: 10, height: 10, pages: 1 });
  doc.office = new OfficeProject(model, "sound");
  return writeOfini(doc);
};
const withFiles = (m) => {
  for (const x of Object.values(m.media)) x.bytes = new Uint8Array([1, 2, 3]);
  return m;
};
const serious = (r) => r.findings.filter((f) => f.severity !== "info");

test("a good song has no findings and a summary", () => {
  for (const [name, make] of Object.entries(VALID)) {
    const r = diagnoseFile(pack(withFiles(make())), { name: "s.ofini" });
    assert.deepEqual(serious(r), [], name);
  }
  const { info } = diagnoseFile(pack(VALID.beat()), { name: "s.ofini" });
  assert.equal(info.kind, "sound");
  assert.equal(info.sound.tracks, 2);
  assert.ok(info.sound.notes > 5 && info.sound.seconds > 5);
});

test("every broken fixture is an error with its path, and a repair never changes the song", () => {
  const dir = new URL("./fixtures/broken/", import.meta.url);
  for (const file of readdirSync(dir)) {
    const { expect, model } = JSON.parse(readFileSync(new URL(file, dir), "utf8"));
    const bytes = pack(model);
    const r = diagnoseFile(bytes, { name: "s.ofini" });
    assert.ok(r.findings.some((f) => f.code === "sound-invalid" && f.severity === "error" && !f.fix && f.params.where === (expect.path || "office")), `${file}: ${JSON.stringify(r.findings)}`);
    const fixed = repairFile(bytes, { name: "s.ofini", fixes: "all" });
    assert.deepEqual(readOfini(fixed.bytes || bytes, "s.ofini").doc.office.model, readOfini(bytes, "s.ofini").doc.office.model, file);
  }
});

test("a newer song is no damage, and a lost sound file is one warning that keeps the entry", () => {
  const newer = diagnoseFile(pack({ ...VALID.beat(), schema: 7 }), { name: "s.ofini" });
  assert.deepEqual(serious(newer).map((f) => f.code), ["sound-newer"]);
  const bytes = pack(VALID.audio());
  const lost = serious(diagnoseFile(bytes, { name: "s.ofini" }));
  assert.ok(lost.length && lost.every((f) => f.code === "office-media-missing" && !f.fix), JSON.stringify(lost));
});
