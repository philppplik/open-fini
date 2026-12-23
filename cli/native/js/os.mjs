// node:os: what `ofini` asks for.
import { N } from "./native.mjs";
export const homedir = () => N.homedir();
export const tmpdir = () => N.tmpdir();
export const platform = () => N.platform;
export const EOL = N.platform === "win32" ? "\r\n" : "\n";
export default { homedir, tmpdir, platform, EOL };
