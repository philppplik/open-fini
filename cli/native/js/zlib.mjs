// node:zlib: zlib streams through the host's compressor.
import { N, toBytes } from "./native.mjs";
import { Buffer } from "./buffer.mjs";
export const deflateSync = (data, { level = 6 } = {}) => Buffer.from(N.deflate(toBytes(data), level, false));
export const deflateRawSync = (data, { level = 6 } = {}) => Buffer.from(N.deflate(toBytes(data), level, true));
export const inflateSync = (data) => Buffer.from(N.inflate(toBytes(data), false));
export const inflateRawSync = (data) => Buffer.from(N.inflate(toBytes(data), true));
export default { deflateSync, deflateRawSync, inflateSync, inflateRawSync };
