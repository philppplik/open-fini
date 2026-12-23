// `ofini world render`: the software preview (engine/world/raster.js, approximate) written as PNG with Node's zlib,
// and turntable frames.
import { deflateSync } from "node:zlib";
import { renderPreview as renderFrames } from "../../app/src/engine/world/preview.js";
import { crc32 } from "../../app/src/core/doctor/zip.js";

function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "latin1");
  out.set(data, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)) >>> 0, 8 + data.length);
  return out;
}

/** An 8-bit RGBA PNG. */
export function encodePng(width, height, data) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) raw.set(data.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 6, 0, 0, 0], 8);
  return new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]));
}

/** The preview frames of a scene as PNG files (options: engine/world/preview.js). */
export async function renderPreview(model, o) {
  const r = await renderFrames(model, o);
  return { ...r, images: r.images.map((x) => encodePng(x.width, x.height, x.data)) };
}
