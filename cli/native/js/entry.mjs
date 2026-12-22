// Entry point of the bundle inside the `ofini` program (the counterpart of cli/ofini.mjs for Node.js): the platform
// first, then the command line itself.
import "./globals.mjs";

const { main, COMMANDS, VERSION } = await import("../../lib/main.mjs");
const argv = process.argv.slice(2);
if (!argv.length && process.stdin.isTTY && process.stdout.isTTY && !process.env.CI) {
  const { startRepl } = await import("../../lib/repl.mjs");
  process.exitCode = await startRepl({ main, commands: COMMANDS, version: VERSION, io: { stdout: process.stdout, stderr: process.stderr, stdin: process.stdin, env: process.env, cwd: process.cwd() } });
} else {
  process.exitCode = await main(argv);
}
