//! The command line tool that ships with the app (`ofini`, ADR 0038): a separate small program next to this one. The
//! app only asks it to look after its own installation (`ofini setup`, cli/native/src/setup.rs) for Settings and keeps
//! the copy an AppImage made in step with the version of the app.

use std::path::PathBuf;
use std::process::{Command, Stdio};

use serde_json::Value;

const ACTIONS: [&str; 4] = ["status", "install", "repair", "remove"];

/// The program next to this one; None in a development build that was made without it.
pub fn program() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let exe = exe.canonicalize().unwrap_or(exe);
    let file = exe.with_file_name(format!("ofini{}", std::env::consts::EXE_SUFFIX));
    file.is_file().then_some(file)
}

fn setup(action: &str) -> Result<Value, String> {
    let Some(program) = program() else {
        return Ok(Value::Null);
    };
    let mut command = Command::new(program);
    command
        .args(["setup", action, "--json"])
        .stdin(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    let out = command.output().map_err(|e| e.to_string())?;
    // a failed action still answers with the status and its error
    serde_json::from_slice(&out.stdout)
        .map_err(|_| String::from_utf8_lossy(&out.stderr).trim().to_string())
}

/// Settings: the state of the installed commands, or a change to them. Null when this build has no command line tool.
/// On macOS a change may show the system's password dialog, so this waits on a thread of its own.
#[tauri::command]
pub async fn cli_setup(action: String) -> Result<Value, String> {
    if !ACTIONS.contains(&action.as_str()) {
        return Err(format!("unknown action {action}"));
    }
    tauri::async_runtime::spawn_blocking(move || setup(&action))
        .await
        .map_err(|e| e.to_string())?
}

/// An AppImage cannot run a step after an update, so every start brings the copy in ~/.local/bin up to date (only if
/// the user installed it before).
pub fn refresh_appimage_copy() {
    if cfg!(target_os = "linux") && std::env::var_os("APPIMAGE").is_some() {
        std::thread::spawn(|| {
            let _ = setup("refresh");
        });
    }
}

/// `openfini export …` where `openfini` is the app itself (Linux packages, inside OpenFini.app): becomes the command
/// line tool, with the same terminal, pipes and exit code. Returns when it is not a command or the tool is missing.
#[cfg(unix)]
pub fn run_instead(args: &[String]) {
    use std::os::unix::process::CommandExt;
    if args.first().is_some_and(|a| crate::cli::is_command(a)) {
        if let Some(program) = program() {
            let error = Command::new(program).args(args).exec();
            eprintln!("openfini: could not start the command line tool: {error}");
            std::process::exit(1);
        }
    }
}
