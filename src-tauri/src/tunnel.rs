//! The optional tunnel of the Collaboration window: starts cloudflared, ngrok or tailscale for the built-in relay with
//! a fixed argv built here, never one from the page. Runs in the process host (`proc.rs`), so stopping it ends
//! everything it started.

use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::{State, WebviewWindow};

use crate::proc::{which, Host, Meta, Origin, Output, Spec};
use crate::proc_cmds::to_page;
use crate::proc_policy::{environment, Policy};

/// Which tunnel programs are installed: [(name, path)].
#[tauri::command(async)]
pub fn tunnel_detect() -> Vec<(String, String)> {
    ["cloudflared", "ngrok", "tailscale"]
        .iter()
        .filter_map(|n| which(n).map(|p| (n.to_string(), p.to_string_lossy().into_owned())))
        .collect()
}

/// Fixed argv of each supported tunnel for a local port.
pub fn tunnel_args(kind: &str, port: u16) -> Option<Vec<String>> {
    let url = format!("http://127.0.0.1:{port}");
    let v: Vec<String> = match kind {
        "cloudflared" => vec![
            "tunnel".into(),
            "--no-autoupdate".into(),
            "--url".into(),
            url,
        ],
        "ngrok" => vec!["http".into(), url, "--log".into(), "stdout".into()],
        "tailscale" => vec!["funnel".into(), port.to_string()],
        _ => return None,
    };
    Some(v)
}

/// Starts a tunnel to the built-in relay's port (the UI asks first and shows the public URL with a warning).
#[tauri::command(async)]
pub fn tunnel_start(
    host: State<'_, Host>,
    window: WebviewWindow,
    kind: String,
    port: u16,
    channel: Channel<InvokeResponseBody>,
) -> Result<u64, String> {
    let args = tunnel_args(&kind, port).ok_or("Unknown tunnel.")?;
    let program = which(&kind).ok_or_else(|| format!("{kind} is not installed."))?;
    let meta = Meta {
        origin: Origin::App,
        workspace: None,
        window: window.label().into(),
        title: kind,
        loopback_only: false,
    };
    let spec = Spec {
        program,
        args,
        cwd: std::env::temp_dir(),
        env: environment(std::env::vars_os(), &Policy::default(), false, &[]),
        timeout: None,
        output: Output::Cap(64 * 1024),
    };
    host.spawn(meta, spec, String::new(), to_page(channel, |_| {}))
}

/// Stops a tunnel, and only a tunnel.
#[tauri::command]
pub fn tunnel_stop(host: State<'_, Host>, id: u64) -> bool {
    host.meta(id).is_some_and(|m| m.origin == Origin::App) && host.stop(id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tunnels() {
        assert_eq!(
            tunnel_args("ngrok", 8787).unwrap()[1],
            "http://127.0.0.1:8787"
        );
        assert!(tunnel_args("rm", 1).is_none());
    }
}
