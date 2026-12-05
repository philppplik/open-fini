// The body of the sample's mesh m1 (tests/world/fixtures/schema-1/sample.json): a unit cube of six quads, as MeshData
// (engine/world/mesh-body.js). Its OFWM encoding is 236 bytes with the SHA-256 the sample records.
export const CUBE = Object.freeze({
  positions: new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1]),
  faceSizes: Uint32Array.of(4, 4, 4, 4, 4, 4),
  corners: Uint32Array.of(0, 3, 2, 1, 4, 5, 6, 7, 0, 1, 5, 4, 1, 2, 6, 5, 2, 3, 7, 6, 3, 0, 4, 7),
});
