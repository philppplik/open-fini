//! What `openfini …` means: the app or the command line. `ofini …` is always the command line.

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use crate::setup::Place;

include!("commands.rs");

#[derive(Debug, PartialEq, Eq)]
pub enum Route {
    /// Open the app, with the arguments as files.
    App,
    /// Run the command line.
    Cli,
    /// This names a file that does not exist.
    Missing(String),
}

pub fn called_as_openfini() -> bool {
    std::env::args_os().next().is_some_and(|a| {
        Path::new(&a)
            .file_stem()
            .is_some_and(|s| s.eq_ignore_ascii_case("openfini"))
    })
}

/// A command wins over a file or folder of the same name (`openfini ./info` opens the file).
pub fn route(args: &[String], exists: impl Fn(&str) -> bool) -> Route {
    let Some(first) = args.first() else {
        return Route::App;
    };
    if COMMANDS.contains(&first.as_str()) {
        return Route::Cli;
    }
    if first == "--" || first.starts_with("file://") || exists(first) {
        return Route::App;
    }
    let looks_like_a_file = !first.starts_with('-')
        && (first.contains(['/', '\\']) || Path::new(first).extension().is_some());
    if looks_like_a_file {
        Route::Missing(first.clone())
    } else {
        Route::Cli
    }
}

/// The files of `ofini open <file…>`. Help and a missing file name are answered by the command line (cli/lib/setup.mjs).
pub fn files_to_open(args: &[String]) -> Option<&[String]> {
    let files = args.strip_prefix(&["open".to_string()])?;
    let asks = files.iter().any(|a| a.starts_with('-'));
    (!files.is_empty() && !asks).then_some(files)
}

pub fn is_there(file: &str) -> bool {
    file.starts_with("file://") || Path::new(file).exists()
}

/// Starts the app with files and returns at once: the terminal stays free.
pub fn open_app(args: &[String]) -> i32 {
    let Some(app) = Place::here().app() else {
        eprintln!("error: The OpenFini app was not found next to this command. Reinstall OpenFini, or run “ofini setup” for details.");
        return 3;
    };
    let mut cmd = start_command(&app, args);
    cmd.stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const DETACHED_PROCESS: u32 = 8;
        const CREATE_NEW_PROCESS_GROUP: u32 = 0x200;
        cmd.creation_flags(DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP);
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        // its own group, so Ctrl+C in this terminal does not end the app
        cmd.process_group(0);
    }
    match cmd.spawn() {
        Ok(_) => 0,
        Err(e) => {
            eprintln!("error: {} could not be started: {e}", app.display());
            3
        }
    }
}

fn start_command(app: &Path, args: &[String]) -> Command {
    if app.extension().is_some_and(|e| e == "app") {
        // LaunchServices hands the files to a running app, or starts it
        let mut cmd = Command::new("/usr/bin/open");
        cmd.arg("-a").arg(app);
        cmd.args(args.iter().filter(|a| *a != "--").map(|a| {
            if a.starts_with("file://") {
                PathBuf::from(a)
            } else {
                std::path::absolute(a).unwrap_or_else(|_| a.into())
            }
        }));
        return cmd;
    }
    let mut cmd = Command::new(app);
    cmd.args(args);
    cmd
}

#[cfg(test)]
mod tests {
    use super::*;

    fn r(list: &[&str]) -> Route {
        let args: Vec<String> = list.iter().map(|s| s.to_string()).collect();
        route(&args, |p| p == "poster.ofini" || p == "site" || p == "info")
    }

    #[test]
    fn opens_the_app_without_arguments_and_for_files() {
        assert_eq!(r(&[]), Route::App);
        assert_eq!(r(&["poster.ofini"]), Route::App);
        assert_eq!(r(&["site"]), Route::App);
        assert_eq!(r(&["file:///tmp/a.ofini"]), Route::App);
        assert_eq!(r(&["--", "-odd.png"]), Route::App);
    }

    #[test]
    fn runs_commands_and_options() {
        assert_eq!(r(&["info", "poster.ofini"]), Route::Cli);
        assert_eq!(r(&["mcp"]), Route::Cli);
        assert_eq!(r(&["--version"]), Route::Cli);
        assert_eq!(r(&["--help"]), Route::Cli);
        // a typo gets the command line's suggestion
        assert_eq!(r(&["inof"]), Route::Cli);
    }

    #[test]
    fn the_open_command() {
        let files = |list: &[&str]| {
            let args: Vec<String> = list.iter().map(|s| s.to_string()).collect();
            files_to_open(&args).map(<[String]>::len)
        };
        assert_eq!(files(&["open", "a.mp4", "b.mp3"]), Some(2));
        for cli in [
            &["open"][..],
            &["open", "--help"],
            &["info", "a.ofini"],
            &[],
        ] {
            assert_eq!(files(cli), None, "{cli:?}");
        }
        assert_eq!(r(&["open", "a.mp4"]), Route::Cli);
    }

    #[test]
    fn says_so_when_a_file_is_missing() {
        assert_eq!(r(&["nope.ofini"]), Route::Missing("nope.ofini".into()));
        assert_eq!(r(&["./nope"]), Route::Missing("./nope".into()));
    }
}
