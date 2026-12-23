// node:crypto: random bytes from the operating system.
import { N } from "./native.mjs";
import { Buffer } from "./buffer.mjs";
export const randomBytes = (n) => Buffer.from(N.random(n));
export default { randomBytes };
