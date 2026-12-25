// Proves that the update signing key works before a release depends on it (docs/updates.md):
//   node scripts/check-updater-signature.mjs <signed file>
// Reads <file>.sig as `tauri signer sign` wrote it and TAURI_UPDATER_PUBKEY, and verifies like the app's updater does.
import { createHash, createPublicKey, verify } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const lines = (base64) => Buffer.from(base64.trim(), "base64").toString("utf8").split(/\r?\n/);

/** @returns {string} the key id; throws a plain sentence when the signature does not fit the public key. */
export function checkSignature(data, sig, pubkey) {
  const pub = Buffer.from(lines(pubkey)[1] || "", "base64");
  const signed = Buffer.from(lines(sig)[1] || "", "base64");
  if (pub.length !== 42) throw new Error("TAURI_UPDATER_PUBKEY is not a minisign public key.");
  if (signed.length !== 74) throw new Error("The signature file is not a minisign signature.");
  const id = (b) => Buffer.from(b.subarray(2, 10)).reverse().toString("hex").toUpperCase();
  if (id(pub) !== id(signed)) throw new Error(`The private key (${id(signed)}) and the public key (${id(pub)}) do not belong together.`);
  const key = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: pub.subarray(10).toString("base64url") }, format: "jwk" });
  const message = signed.subarray(0, 2).toString() === "ED" ? createHash("blake2b512").update(data).digest() : data;
  if (!verify(null, message, key, signed.subarray(10))) throw new Error("The signature is wrong.");
  return id(pub);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const file = process.argv[2];
  const id = checkSignature(readFileSync(file), readFileSync(`${file}.sig`, "utf8"), process.env.TAURI_UPDATER_PUBKEY || "");
  console.log(`The update signing key works (key ${id}).`);
}
