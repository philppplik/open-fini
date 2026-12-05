// World mesh bodies (docs/concepts/world-studio.md §3.4 and §14.2, task T1): the OFWM format round trip (every section,
// byte-identical rewrite, unknown sections kept), malformed bodies rejected with a path before allocating, the canonical
// edge order, and SHA-256 content addresses through crypto.subtle and the pure fallback (stable, equal to node:crypto).
import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import * as B from "../../app/src/engine/world/mesh-body.js";
import { CUBE } from "./fixtures/cube.js";

const CUBE_HASH = "sha256-98af18bbcfdf9c4972639a67dc3e8ba010dbfdf7b31588f8f249097e6b06c744";
const nodeHash = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** The cube with every optional section filled. */
function fullCube() {
  const C = CUBE.corners.length;
  const E = B.edgeCount(CUBE.faceSizes, CUBE.corners);
  return {
    positions: CUBE.positions.slice(),
    faceSizes: CUBE.faceSizes.slice(),
    corners: CUBE.corners.slice(),
    uvs: [{ name: "UVMap", data: Float32Array.from({ length: 2 * C }, (_, i) => (i % 7) / 7) }, { name: "Lightmap ü", data: new Float32Array(2 * C).fill(0.5) }],
    colors: [{ name: "Col", data: Uint8Array.from({ length: 4 * C }, (_, i) => i % 256) }, { name: "Linear", data: new Float32Array(4 * C).fill(0.25) }],
    faceMats: Uint16Array.of(0, 1, 0, 1, 0, 1),
    faceSmooth: Uint8Array.of(1, 0, 1, 1, 0, 0),
    edgeCrease: Uint8Array.from({ length: E }, (_, i) => i * 20),
    edgeSeam: Uint8Array.from({ length: E }, (_, i) => i % 2),
    edgeSharp: Uint8Array.from({ length: E }, (_, i) => (i % 3 === 0 ? 1 : 0)),
    normals: Float32Array.from({ length: 3 * C }, (_, i) => (i % 3 === 1 ? 1 : 0)),
    extra: [{ tag: "XTRA", bytes: Uint8Array.of(1, 2, 3) }],
  };
}

const asPlain = (mesh) => JSON.parse(JSON.stringify(mesh, (k, v) => (ArrayBuffer.isView(v) ? { [v.constructor.name]: [...v] } : v)));

test("the sample cube encodes to the bytes and hash the fixture records", async () => {
  const bytes = B.writeBody(CUBE);
  assert.equal(bytes.length, 236);
  assert.deepEqual([...bytes.subarray(0, 4)], [..."OFWM"].map((c) => c.charCodeAt(0)));
  assert.equal(`sha256-${nodeHash(bytes)}`, CUBE_HASH);
  assert.equal((await B.describeBody(bytes)).hash, CUBE_HASH);
  assert.deepEqual(B.meshCounts(CUBE), { v: 8, f: 6, c: 24, e: 12 });
  assert.deepEqual(B.meshBounds(CUBE), [[0, 0, 0], [1, 1, 1]]);
  assert.deepEqual(B.meshBounds({ positions: new Float32Array(0) }), [[0, 0, 0], [0, 0, 0]]);
});

test("OFWM round trip: every section survives and a rewrite is byte-identical", () => {
  const mesh = fullCube();
  const bytes = B.writeBody(mesh);
  const back = B.readBody(bytes, { counts: B.meshCounts(mesh) });
  assert.deepEqual(asPlain(back), asPlain(mesh));
  assert.deepEqual([...B.writeBody(back)], [...bytes]);
  assert.deepEqual(B.meshAttrs(mesh), { uv: ["UVMap", "Lightmap ü"], color: ["Col", "Linear"], crease: true, seam: true, sharp: true, weight: [], normals: true });
  // sections are 4-byte aligned whatever the payload length
  assert.equal(bytes.length % 4, 0);
  // face sizes above 255 switch to 32-bit storage
  const big = { positions: new Float32Array(300 * 3), faceSizes: Uint32Array.of(300), corners: Uint32Array.from({ length: 300 }, (_, i) => i) };
  const bb = B.writeBody(big);
  assert.equal(new DataView(bb.buffer).getUint16(6, true) & B.FLAG_U8_FACE_SIZES, 0);
  assert.deepEqual(asPlain(B.readBody(bb)), asPlain({ ...big, uvs: [], colors: [], faceMats: null, faceSmooth: null, edgeCrease: null, edgeSeam: null, edgeSharp: null, normals: null, extra: [] }));
  // an empty mesh is a valid body
  const empty = B.writeBody({ positions: new Float32Array(0), faceSizes: new Uint32Array(0), corners: new Uint32Array(0) });
  assert.equal(B.readBody(empty).positions.length, 0);
});

test("readBody decodes into fresh, aligned arrays (also from an unaligned slice of a larger buffer)", () => {
  const bytes = B.writeBody(fullCube());
  const host = new Uint8Array(bytes.length + 3);
  host.set(bytes, 3);
  const back = B.readBody(host.subarray(3));
  assert.equal(back.positions.byteOffset, 0);
  assert.deepEqual([...back.positions], [...CUBE.positions]);
  host.fill(0);
  assert.equal(back.positions[3], 1, "no aliasing of the input");
});

test("canonical edge order: first appearance walking faces and corners, each edge once", () => {
  const e = B.deriveEdges(Uint32Array.of(3, 3), Uint32Array.of(0, 1, 2, 2, 1, 3));
  assert.deepEqual([...e], [0, 1, 1, 2, 0, 2, 1, 3, 2, 3]);
  assert.equal(B.edgeCount(CUBE.faceSizes, CUBE.corners), 12);
});

/** [description, bytes mutation (DataView, Uint8Array) or new bytes, expected path] */
function patched(fn) {
  const bytes = B.writeBody(CUBE).slice();
  const dv = new DataView(bytes.buffer);
  return fn(dv, bytes) || bytes;
}
// layout of the cube body: header 12 | POSN 8+96 | VFSZ 8+6(+2 pad) | CORN 8+96
const POSN = 12;
const VFSZ = POSN + 8 + 96;
const CORN = VFSZ + 8 + 8;
const MALFORMED = [
  ["not bytes", () => [1, 2, 3], ""],
  ["too short", () => new Uint8Array(4), ""],
  ["wrong magic", (dv, b) => void (b[0] = 0x58), ""],
  ["newer version", (dv) => dv.setUint16(4, 2, true), ""],
  ["too many sections", (dv) => dv.setUint32(8, 100000, true), ""],
  ["section header past the end", (dv) => dv.setUint32(8, 4, true), "section[3]"],
  ["section longer than the body", (dv) => dv.setUint32(POSN + 4, 1 << 30, true), "POSN"],
  ["bad tag", (dv, b) => void (b[POSN] = 0x20), "section[0]"],
  ["duplicate section", (dv, b) => void b.set([..."POSN"].map((c) => c.charCodeAt(0)), CORN), "POSN"],
  ["missing positions", (dv, b) => void b.set([..."QOSN"].map((c) => c.charCodeAt(0)), POSN), "POSN"],
  ["trailing bytes", (dv, b) => Uint8Array.from([...b, 0, 0, 0, 0]), ""],
  ["positions not whole vertices", (dv) => dv.setUint32(POSN + 4, 94, true), "POSN"],
  ["face too small", (dv, b) => void (b[VFSZ + 8] = 2), "VFSZ[0]"],
  ["corner sum wrong", (dv, b) => void (b[VFSZ + 8] = 5), "CORN"],
  ["vertex index out of range", (dv) => dv.setUint32(CORN + 8 + 4 * 5, 99, true), "CORN[5]"],
];

test("malformed bodies are rejected with a path, never a crash", () => {
  for (const [what, fn, path] of MALFORMED) {
    const bytes = patched(fn);
    assert.throws(
      () => B.readBody(bytes),
      (e) => e instanceof B.BodyError && e.path === path && typeof e.detail === "string",
      what,
    );
  }
  // a face size below three is named as such when the sum still matches
  const tri = B.writeBody({ positions: new Float32Array(12), faceSizes: Uint32Array.of(3, 3), corners: Uint32Array.of(0, 1, 2, 1, 2, 3) });
  const dv = new DataView(tri.buffer);
  const vfsz = 12 + 8 + 48;
  tri[vfsz + 8] = 2;
  tri[vfsz + 9] = 4;
  void dv;
  assert.throws(() => B.readBody(tri), (e) => e.path === "VFSZ[0]");
  // counts of the mesh entry must match
  const ok = B.writeBody(CUBE);
  for (const [k, path] of [["v", "POSN"], ["f", "VFSZ"], ["c", "CORN"]]) assert.throws(() => B.readBody(ok, { counts: { ...B.meshCounts(CUBE), [k]: 1 } }), (e) => e.path === path, k);
  const crease = B.writeBody({ ...CUBE, edgeCrease: new Uint8Array(12) });
  assert.throws(() => B.readBody(crease, { counts: { ...B.meshCounts(CUBE), e: 11 } }), (e) => e.path === "counts.e");
  // attribute sections with the wrong length
  const uv = B.writeBody({ ...CUBE, uvs: [{ name: "UV", data: new Float32Array(48) }] });
  new DataView(uv.buffer).setUint8(236 + 10, 0); // UV kind byte → not f32
  assert.throws(() => B.readBody(uv), (e) => e.path === "UV00");
  // limits are checked before decoding
  assert.throws(() => B.readBody(B.writeBody(CUBE), { limits: { ...B.LIMITS, faces: 5 } }), (e) => e.path === "VFSZ");
  // writers refuse inconsistent data
  assert.throws(() => B.writeBody({ ...CUBE, corners: Uint32Array.of(0, 1, 2) }), (e) => e.path === "CORN");
  assert.throws(() => B.writeBody({ ...CUBE, faceMats: new Uint16Array(2) }), (e) => e.path === "FMAT");
  assert.throws(() => B.writeBody({ ...CUBE, uvs: Array.from({ length: 9 }, () => ({ name: "x", data: new Float32Array(48) })) }), (e) => e.path === "UV0");
  assert.throws(() => B.writeBody({ ...CUBE, extra: [{ tag: "no", bytes: new Uint8Array(1) }] }), B.BodyError);
});

test("unknown sections are kept in order and written back unchanged", () => {
  const a = B.writeBody({ ...CUBE, extra: [{ tag: "ZZZ1", bytes: Uint8Array.of(9) }, { tag: "AAA2", bytes: new Uint8Array(70) }] });
  const back = B.readBody(a);
  assert.deepEqual(back.extra.map((x) => [x.tag, x.bytes.length]), [["ZZZ1", 1], ["AAA2", 70]]);
  assert.deepEqual([...B.writeBody(back)], [...a]);
});

test("SHA-256: pure fallback equals node:crypto and crypto.subtle across block boundaries", async () => {
  for (const n of [0, 1, 55, 56, 63, 64, 65, 119, 120, 127, 128, 1000, 65536, 65537, 200003]) {
    const bytes = new Uint8Array(randomBytes(n));
    const want = nodeHash(bytes);
    assert.equal(B.sha256Sync(bytes), want, `pure ${n}`);
    assert.equal(await B.sha256(bytes), want, `subtle ${n}`);
    assert.equal(await B.sha256(bytes, { subtle: null }), want, `fallback ${n}`);
  }
  assert.equal(B.sha256Sync(new TextEncoder().encode("abc")), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  // a failing subtle (an insecure context) falls back
  const broken = { digest: async () => { throw new Error("insecure"); } };
  assert.equal(await B.sha256(new Uint8Array(3), { subtle: broken }), nodeHash(new Uint8Array(3)));
});

test("content addresses: whole-body hash, one hash per 64 KiB chunk, stable and identical sync and async", async () => {
  const n = 3 * B.CHUNK_SIZE + 17;
  const positions = Float32Array.from({ length: Math.ceil(n / 12) * 3 }, (_, i) => Math.sin(i));
  const V = positions.length / 3;
  const corners = Uint32Array.from({ length: 3 * Math.floor(V / 3) }, (_, i) => i);
  const mesh = { positions, faceSizes: new Uint32Array(corners.length / 3).fill(3), corners };
  const bytes = B.writeBody(mesh);
  const d = await B.describeBody(bytes);
  assert.equal(d.size, bytes.length);
  assert.equal(d.chunks.length, Math.ceil(bytes.length / B.CHUNK_SIZE));
  assert.equal(d.hash, `sha256-${nodeHash(bytes)}`);
  assert.equal(d.chunks[1], `sha256-${nodeHash(bytes.subarray(B.CHUNK_SIZE, 2 * B.CHUNK_SIZE))}`);
  assert.deepEqual(B.describeBodySync(bytes), d);
  assert.deepEqual(await B.describeBody(B.writeBody(mesh)), d, "the same geometry gives the same address");
  const e1 = await B.meshEntry(mesh, { id: "m1", name: "Strip" });
  const e2 = B.meshEntrySync(bytes, { id: "m1", name: "Strip" });
  assert.deepEqual(asPlain(e1), asPlain(e2));
  assert.deepEqual(Object.keys(e1), ["id", "name", "hash", "size", "counts", "bounds", "attrs", "chunks", "body"]);
  assert.deepEqual(B.verifyBody(e1, bytes), []);
  const changed = bytes.slice();
  changed[100] ^= 1;
  assert.deepEqual(B.verifyBody(e1, changed).map((p) => p.path), ["hash"]);
  assert.deepEqual(B.verifyBody(e1, changed, { hash: false }), []);
  assert.deepEqual(B.verifyBody(e1, bytes.subarray(1)).map((p) => p.path), ["size"]);
  assert.deepEqual(B.verifyBody({ ...e1, chunks: e1.chunks.slice(1) }, bytes).map((p) => p.path), ["chunks"]);
  assert.deepEqual(B.verifyBody({ ...e1, counts: { ...e1.counts, v: 1 } }, bytes, { hash: false }).map((p) => p.path), ["body.POSN"]);
  assert.deepEqual(B.verifyBody(e1, null).map((p) => p.path), ["body"]);
});

test("part names come from the hash", () => {
  assert.equal(B.partName(CUBE_HASH), `office/world/mesh/${CUBE_HASH.slice(7)}.ofwm`);
  for (const bad of ["sha256-xyz", "../x", null, `sha256-${"A".repeat(64)}`]) assert.equal(B.partName(bad), null);
});
