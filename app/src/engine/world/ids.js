// Ids of the World document model (docs/concepts/world-studio.md §3.1). Pure.
//
// A new id is a type prefix plus 8 base-36 characters ("n" + "k3x9a0qz"), unique per document across every map and
// never reused by the operation layer. Ids read from files may be shorter ("n7", "mt1"). The generator, the syntax
// check and the seeded random source are Proto's (engine/proto/ids.js), so both studios agree on what an id is.
export { isId, newId, seededRandom } from "../proto/ids.js";

/** Prefixes of new ids per kind of entry. Modifier ids ("d") and material graph node ids ("g") are local to their node or material. */
export const ID_PREFIX = Object.freeze({
  scene: "s",
  node: "n",
  mesh: "m",
  material: "mt",
  shader: "sh",
  texture: "t",
  env: "e",
  render: "r",
  media: "md",
  modifier: "d",
  graphNode: "g",
  pass: "pp",
  marker: "k",
});
