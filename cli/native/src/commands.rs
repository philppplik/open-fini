// The first words that make a command line one for `ofini` rather than files for the app. Shared by the `openfini`
// name of this program (route.rs) and by the app's own program on Linux and macOS (src-tauri/src/cli.rs includes this
// file). tests/packaging/ofini-installed.test.js compares it with the command table of cli/lib/main.mjs.
pub const COMMANDS: &[&str] = &[
    "info",
    "layout",
    "validate",
    "doctor",
    "export",
    "extension",
    "convert",
    "formats",
    "extract",
    "ls",
    "new",
    "pack",
    "unpack",
    "diff",
    "proto",
    "world",
    "mcp",
    "setup",
    "studios",
    "version",
    "help",
    "completion",
    "list",
    "check",
];
