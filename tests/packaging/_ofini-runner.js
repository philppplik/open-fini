// `main()` for the tests of the command line. Normally the function itself, in this process. With OFINI_BIN set to a
// built program (scripts/ofini-bin.mjs), every call runs that program instead, so CI holds the installed `ofini` to the
// same tests as the one that runs on Node.js: OFINI_BIN=… node --test tests/packaging/ofini-cli.test.js
import { spawnSync } from "node:child_process";
import { main as nodeMain } from "../../cli/lib/main.mjs";

export { COMMANDS, EXIT_CODES } from "../../cli/lib/main.mjs";

export const OFINI_BIN = process.env.OFINI_BIN || null;

/** The few variables a program needs to start; the test's own on top. */
const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(PATH|HOME|USERPROFILE|SYSTEMROOT|TEMP|TMP|TMPDIR|APPDATA|OFINI_BUNDLE_FILE)$/i.test(k)));

async function binMain(argv, io) {
  const r = spawnSync(OFINI_BIN, argv, { cwd: io.cwd, env: { ...base, ...io.env, ...(io.stdout.isTTY ? { FORCE_COLOR: "1" } : {}) }, input: io.readStdin ? io.readStdin() : "", maxBuffer: 1 << 28 });
  if (r.error) throw r.error;
  io.stdout.write(r.stdout);
  io.stderr.write(r.stderr.toString("utf8"));
  return r.status;
}

export const main = OFINI_BIN ? binMain : nodeMain;
