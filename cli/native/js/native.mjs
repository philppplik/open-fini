// The primitives of the Rust host (cli/native/src/host.rs), taken off the global object before any other code runs.
export const N = globalThis.__ofini;

/** Bytes of anything a write accepts: a string (UTF-8), a typed array, a DataView or an ArrayBuffer. */
export function toBytes(data) {
  if (typeof data === "string") return new Uint8Array(N.utf8Encode(data));
  if (data instanceof Uint8Array) return data;
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  return new Uint8Array(N.utf8Encode(String(data)));
}
