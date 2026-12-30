// Joins still WebP pictures into one animated WebP (RIFF container, https://developers.google.com/speed/webp/docs/riff_container).
// Only the container is written here; the pictures are encoded by the browser's canvas. No dependencies.

const u24 = (n) => [n & 255, (n >> 8) & 255, (n >> 16) & 255];
const u32 = (n) => [...u24(n), (n >>> 24) & 255];
const chunk = (id, data) => Buffer.concat([Buffer.from(id, "latin1"), Buffer.from(u32(data.length)), data, Buffer.alloc(data.length & 1)]);

/** The picture chunks (VP8, VP8L, ALPH) of a still WebP file, without its header. */
export function pictureChunks(webp) {
  if (webp.toString("latin1", 0, 4) !== "RIFF" || webp.toString("latin1", 8, 12) !== "WEBP") throw new Error("not a WebP picture");
  const out = [];
  for (let at = 12; at + 8 <= webp.length; ) {
    const size = webp.readUInt32LE(at + 4);
    const end = at + 8 + size + (size & 1);
    if (["VP8 ", "VP8L", "ALPH"].includes(webp.toString("latin1", at, at + 4))) out.push(webp.subarray(at, end));
    at = end;
  }
  return Buffer.concat(out);
}

/**
 * @param {{ width: number, height: number, frames: { x: number, y: number, w: number, h: number, ms: number, webp: Buffer }[] }} o
 *   each frame replaces the part of the picture at x, y (even numbers) and stays for `ms`
 */
export function animatedWebp({ width, height, frames }) {
  const body = [
    chunk("VP8X", Buffer.from([0x02, 0, 0, 0, ...u24(width - 1), ...u24(height - 1)])),
    chunk("ANIM", Buffer.from([...u32(0xffffffff), 0, 0])), // loops for ever
    ...frames.map((f) => {
      if (f.x & 1 || f.y & 1) throw new Error("a frame must start at even numbers");
      return chunk("ANMF", Buffer.concat([Buffer.from([...u24(f.x / 2), ...u24(f.y / 2), ...u24(f.w - 1), ...u24(f.h - 1), ...u24(Math.round(f.ms)), 0x02]), pictureChunks(f.webp)]));
    }),
  ];
  const data = Buffer.concat([Buffer.from("WEBP", "latin1"), ...body]);
  return Buffer.concat([Buffer.from("RIFF", "latin1"), Buffer.from(u32(data.length)), data]);
}
