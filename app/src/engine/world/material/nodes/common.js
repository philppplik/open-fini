// Shared pieces of the node definitions.
/** A position input: unlinked it takes the UV map, the object or the world coordinates ({ bind }). */
export const VECTOR = (bind) => ({ type: "vec3", def: { bind }, bind: ["object", "uv", "world"] });
export const UNIT = (def) => ({ type: "float", def, min: 0, max: 1 });
export const COLOR = (def) => ({ type: "color", def });
/** Turns a position by Euler degrees (X, then Y, then Z). */
export function rotate(O, p, deg) {
  const [ax, ay, az] = [0, 1, 2].map((k) => O.mul(O.comp(deg, k), Math.PI / 180));
  let [x, y, z] = [0, 1, 2].map((k) => O.comp(p, k));
  const turn = (a, u, v) => [O.sub(O.mul(u, O.cos(a)), O.mul(v, O.sin(a))), O.add(O.mul(u, O.sin(a)), O.mul(v, O.cos(a)))];
  [y, z] = turn(ax, y, z);
  [z, x] = turn(ay, z, x);
  [x, y] = turn(az, x, y);
  return O.vec(x, y, z);
}
export const luminance = (O, c) => O.dot(c, O.vec(0.2126, 0.7152, 0.0722));
