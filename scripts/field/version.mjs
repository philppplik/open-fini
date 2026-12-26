// Which OpenFini a result was measured with: version, commit, and whether files outside the runner were changed.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

export function sourceVersion() {
  const version = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")).version;
  if (process.env.FIELD_COMMIT) return { version, commit: process.env.FIELD_COMMIT, changed: false }; // an unpacked copy without git
  try {
    const git = (...a) => execFileSync("git", ["-C", ROOT, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    // the last commit that changed the product, so that commits of the runner itself do not look like another version
    return { version, commit: git("log", "-1", "--format=%h", "--", "app", "cli"), changed: git("status", "--porcelain", "--", "app", "cli") !== "" };
  } catch {
    return { version, commit: null, changed: null };
  }
}
