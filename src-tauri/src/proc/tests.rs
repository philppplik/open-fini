//! Tests with real programs: this test binary starts itself again in a helper role, so they need nothing installed.

use super::*;
use std::net::{Ipv4Addr, SocketAddr, TcpListener, TcpStream};
use std::sync::mpsc::{channel, Receiver, Sender};

const ROLE: &str = "OPENFINI_TEST_ROLE";
const FILE: &str = "OPENFINI_TEST_FILE";
const HELPER: &str = "proc::tests::helper_role";
const LONG: Duration = Duration::from_secs(20);

fn me(role: &str, file: &Path) -> Spec {
    let mut env: Vec<(OsString, OsString)> = std::env::vars_os()
        .filter(|(k, _)| k != ROLE && k != FILE)
        .collect();
    env.push((ROLE.into(), role.into()));
    env.push((FILE.into(), file.into()));
    Spec {
        program: std::env::current_exe().unwrap(),
        args: [HELPER, "--exact", "--ignored", "--nocapture"]
            .map(String::from)
            .to_vec(),
        cwd: std::env::temp_dir(),
        env,
        timeout: None,
        output: Output::Cap(1 << 20),
    }
}

fn meta() -> Meta {
    Meta {
        origin: Origin::Person,
        workspace: Some("w1".into()),
        window: "main".into(),
        title: "test".into(),
        loopback_only: false,
    }
}

fn sink() -> (Sink, Receiver<Event>) {
    let (tx, rx): (Sender<Event>, _) = channel();
    let tx = Mutex::new(tx);
    (
        Arc::new(move |e| {
            let _ = lock(&tx).send(e);
        }),
        rx,
    )
}

/// Everything until the exit event: output, code, reason.
fn finish(rx: &Receiver<Event>) -> (Vec<u8>, Option<i32>, Reason) {
    let mut out = Vec::new();
    loop {
        match rx.recv_timeout(LONG).expect("the program should end") {
            Event::Data(_, d) => out.extend(d),
            Event::Port(..) => {}
            Event::Exit { code, reason } => return (out, code, reason),
        }
    }
}

struct Temp(PathBuf);
impl Temp {
    fn new() -> Self {
        static N: AtomicU64 = AtomicU64::new(0);
        Temp(std::env::temp_dir().join(format!(
            "of-proc-{}-{}-{}",
            std::process::id(),
            now_ms(),
            N.fetch_add(1, Ordering::Relaxed)
        )))
    }
}
impl Drop for Temp {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

/// The port the innermost helper wrote to its file.
fn port_of(file: &Path) -> u16 {
    let start = Instant::now();
    while start.elapsed() < LONG {
        if let Some(p) = std::fs::read_to_string(file)
            .ok()
            .and_then(|s| s.strip_suffix('\n').and_then(|s| s.parse().ok()))
        {
            return p;
        }
        thread::sleep(Duration::from_millis(20));
    }
    panic!("the helper did not start");
}

fn answers(port: u16) -> bool {
    let addr = SocketAddr::from((Ipv4Addr::LOCALHOST, port));
    TcpStream::connect_timeout(&addr, Duration::from_millis(500)).is_ok()
}

fn gone_within(port: u16, limit: Duration) -> bool {
    let start = Instant::now();
    while start.elapsed() < limit {
        if !answers(port) {
            return true;
        }
        thread::sleep(Duration::from_millis(50));
    }
    false
}

/// Not a test: what this binary does when a test starts it with a role.
#[test]
#[ignore = "started by the other tests"]
#[allow(clippy::zombie_processes)] // "abandon" leaves its child behind on purpose
fn helper_role() {
    let Ok(role) = std::env::var(ROLE) else {
        return;
    };
    let file = PathBuf::from(std::env::var_os(FILE).unwrap());
    let child = |role: &str| {
        let s = me(role, &file);
        let mut c = command(&s);
        c.stdin(Stdio::null());
        c
    };
    match role.as_str() {
        // a dev server two levels down: parent -> middle -> server
        "parent" => drop(child("middle").status()),
        "middle" => drop(child("server").status()),
        // starts a server and ends without waiting for it
        "abandon" => {
            child("server")
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .unwrap();
            port_of(&file);
        }
        "server" | "open-server" => {
            let ip = if role == "server" {
                Ipv4Addr::LOCALHOST
            } else {
                Ipv4Addr::UNSPECIFIED
            };
            let l = TcpListener::bind((ip, 0)).unwrap();
            std::fs::write(&file, format!("{}\n", l.local_addr().unwrap().port())).unwrap();
            for c in l.incoming() {
                drop(c);
            }
        }
        // 24 MiB of output
        "flood" => {
            let mut out = std::io::stdout().lock();
            for _ in 0..384 {
                out.write_all(&[b'x'; 65536]).unwrap();
            }
            std::fs::write(&file, "done").unwrap();
        }
        "fail" => std::process::exit(7),
        // an app with a host that is then killed from outside
        "app" => {
            let host = Host::default();
            let (s, _rx) = sink();
            host.spawn(meta(), me("parent", &file), String::new(), s)
                .unwrap();
            thread::sleep(Duration::from_secs(120));
        }
        other => panic!("unknown role {other}"),
    }
}

#[test]
fn stop_ends_the_child_of_a_child_and_frees_its_port() {
    let (host, file) = (Host::default(), Temp::new());
    let (s, rx) = sink();
    let id = host
        .spawn(meta(), me("parent", &file.0), String::new(), s)
        .unwrap();
    let port = port_of(&file.0);
    assert!(answers(port));
    assert!(host.stop(id));
    let (_, _, reason) = finish(&rx);
    assert_eq!(reason, Reason::Stopped);
    assert!(gone_within(port, Duration::from_secs(3)));
    assert!(!host.stop(id) && host.list().is_empty());
}

#[test]
fn what_a_program_leaves_behind_ends_with_it() {
    let (host, file) = (Host::default(), Temp::new());
    let (s, rx) = sink();
    host.spawn(meta(), me("abandon", &file.0), String::new(), s)
        .unwrap();
    let port = port_of(&file.0);
    let (_, code, reason) = finish(&rx);
    assert_eq!((code, reason), (Some(0), Reason::Ended));
    assert!(gone_within(port, Duration::from_secs(3)));
}

#[test]
fn a_crash_of_the_app_ends_the_tree() {
    let file = Temp::new();
    let mut app = command(&me("app", &file.0))
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let port = port_of(&file.0);
    assert!(answers(port));
    app.kill().unwrap(); // no destructor, no exit handler
    app.wait().unwrap();
    assert!(gone_within(port, Duration::from_secs(5)));
}

#[test]
fn shutdown_ends_everything_and_refuses_new_programs() {
    let (host, file) = (Host::default(), Temp::new());
    let (s, rx) = sink();
    host.spawn(meta(), me("parent", &file.0), String::new(), s.clone())
        .unwrap();
    let port = port_of(&file.0);
    host.shutdown();
    assert!(gone_within(port, Duration::from_secs(3)));
    finish(&rx);
    assert!(host
        .spawn(meta(), me("fail", &file.0), String::new(), s)
        .is_err());
}

#[test]
fn exit_codes_and_the_time_limit() {
    let (host, file) = (Host::default(), Temp::new());
    let (s, rx) = sink();
    host.spawn(meta(), me("fail", &file.0), String::new(), s)
        .unwrap();
    let (_, code, reason) = finish(&rx);
    assert_eq!((code, reason), (Some(7), Reason::Ended));

    let (s, rx) = sink();
    let mut spec = me("parent", &file.0);
    spec.timeout = Some(Duration::from_secs(3));
    host.spawn(meta(), spec, String::new(), s).unwrap();
    let port = port_of(&file.0);
    assert_eq!(finish(&rx).2, Reason::Timeout);
    assert!(gone_within(port, Duration::from_secs(3)));
}

#[test]
fn capped_output_is_dropped_and_the_program_still_ends() {
    let (host, file) = (Host::default(), Temp::new());
    let (s, rx) = sink();
    let mut spec = me("flood", &file.0);
    spec.output = Output::Cap(100_000);
    host.spawn(meta(), spec, String::new(), s).unwrap();
    let (out, _, reason) = finish(&rx);
    assert_eq!((out.len(), reason), (100_000, Reason::Ended));
    assert_eq!(std::fs::read_to_string(&file.0).unwrap(), "done");
}

#[test]
fn a_flood_waits_for_the_page_and_nothing_is_lost() {
    let (host, file) = (Host::default(), Temp::new());
    let (s, rx) = sink();
    let mut spec = me("flood", &file.0);
    spec.output = Output::Flow;
    let id = host.spawn(meta(), spec, String::new(), s).unwrap();
    // nobody acknowledges: delivery stops near the limit and the program is held
    thread::sleep(Duration::from_secs(2));
    let mut got = 0;
    let mut most = 0;
    while let Ok(Event::Data(_, d)) = rx.try_recv() {
        got += d.len();
        most = most.max(d.len());
    }
    assert!(
        got >= HIGH_WATER && got < HIGH_WATER + most.max(1) * 2,
        "{got}"
    );
    assert!(!file.0.exists(), "the program should still be writing");
    host.ack(id, got);
    let mut x = 0;
    loop {
        match rx.recv_timeout(LONG).unwrap() {
            Event::Data(_, d) => {
                x += d.len();
                host.ack(id, d.len());
            }
            Event::Exit { reason, .. } => {
                assert_eq!(reason, Reason::Ended);
                break;
            }
            Event::Port(..) => {}
        }
    }
    assert!(got + x >= 384 * 65536);
}

#[test]
fn stopping_a_held_program_works() {
    let (host, file) = (Host::default(), Temp::new());
    let (s, rx) = sink();
    let mut spec = me("flood", &file.0);
    spec.output = Output::Flow;
    let id = host.spawn(meta(), spec, String::new(), s).unwrap();
    thread::sleep(Duration::from_secs(1));
    host.stop(id);
    assert_eq!(finish(&rx).2, Reason::Stopped);
}

#[test]
fn ports_are_found_and_open_ones_are_stopped() {
    let (host, file) = (Host::default(), Temp::new());
    let (s, rx) = sink();
    let id = host
        .spawn(meta(), me("parent", &file.0), String::new(), s)
        .unwrap();
    let port = port_of(&file.0);
    let found = loop {
        if let Event::Port(l, true) = rx.recv_timeout(LONG).unwrap() {
            break l;
        }
    };
    let want = Listener {
        port,
        exposed: false,
    };
    assert_eq!(found, want);
    assert_eq!(host.list()[0].ports, [want]);
    host.stop(id);
    finish(&rx);

    let file = Temp::new();
    let (s, rx) = sink();
    let mut m = meta();
    m.loopback_only = true;
    host.spawn(m, me("open-server", &file.0), String::new(), s)
        .unwrap();
    let port = port_of(&file.0);
    assert_eq!(finish(&rx).2, Reason::Exposed);
    assert!(gone_within(port, Duration::from_secs(3)));
}

#[test]
fn stop_where_picks_by_facts() {
    let (host, file) = (Host::default(), Temp::new());
    let (s, rx) = sink();
    host.spawn(meta(), me("server", &file.0), String::new(), s)
        .unwrap();
    port_of(&file.0);
    host.stop_where(|m| m.window == "other");
    thread::sleep(Duration::from_millis(300));
    assert_eq!(host.list().len(), 1);
    host.stop_where(|m| m.workspace.as_deref() == Some("w1"));
    assert_eq!(finish(&rx).2, Reason::Stopped);
}

// ------------------------------------------------------------------ terminal

fn terminal(host: &Host, shell: Shell, sink: Sink) -> u64 {
    let spec = Spec {
        program: shell.program,
        args: shell.args,
        cwd: std::env::temp_dir(),
        env: std::env::vars_os().filter(|(k, _)| k != ROLE).collect(),
        timeout: None,
        output: Output::Flow,
    };
    host.open_pty(meta(), spec, "key".into(), (100, 30), sink)
        .unwrap()
}

/// Reads until the output contains `text`, acknowledging everything and answering the cursor question of ConPTY.
fn until(host: &Host, id: u64, rx: &Receiver<Event>, text: &str) {
    let mut all = String::new();
    let start = Instant::now();
    while start.elapsed() < LONG {
        if let Ok(Event::Data(_, d)) = rx.recv_timeout(Duration::from_millis(200)) {
            host.ack(id, d.len());
            let s = String::from_utf8_lossy(&d);
            if s.contains("\x1b[6n") {
                host.write(id, "key", b"\x1b[1;1R".to_vec()).unwrap();
            }
            all.push_str(&s);
            if all.contains(text) {
                return;
            }
        }
    }
    panic!("{text:?} not found in {all:?}");
}

fn simple_shell() -> Shell {
    let all = shells();
    assert!(!all.is_empty(), "no shell found");
    let want = if cfg!(windows) { "cmd" } else { "bash" };
    all.iter().find(|s| s.id == want).unwrap_or(&all[0]).clone()
}

#[test]
fn a_terminal_takes_input_only_with_its_key() {
    let host = Host::default();
    let (s, rx) = sink();
    let id = terminal(&host, simple_shell(), s);
    assert!(host.write(id, "wrong", b"echo no\r".to_vec()).is_err());
    let line: &[u8] = if cfg!(windows) {
        b"set /a 6*7*1000+7\r"
    } else {
        b"echo $((6*7*1000+7))\r"
    };
    host.write(id, "key", line.to_vec()).unwrap();
    until(&host, id, &rx, "42007");
    host.resize(id, "key", 77, 20);
    let ask: &[u8] = if cfg!(windows) {
        b"mode con\r"
    } else {
        b"stty size\r"
    };
    host.write(id, "key", ask.to_vec()).unwrap();
    until(&host, id, &rx, if cfg!(windows) { "77" } else { "20 77" });
    assert!(host.list()[0].terminal);
    host.write(id, "key", b"exit 3\r".to_vec()).unwrap();
    let (_, code, reason) = loop_exit(&host, id, &rx);
    assert_eq!((code, reason), (Some(3), Reason::Ended));
}

fn loop_exit(host: &Host, id: u64, rx: &Receiver<Event>) -> (Vec<u8>, Option<i32>, Reason) {
    let mut out = Vec::new();
    loop {
        match rx.recv_timeout(LONG).expect("the terminal should end") {
            Event::Data(_, d) => {
                host.ack(id, d.len());
                out.extend(d);
            }
            Event::Port(..) => {}
            Event::Exit { code, reason } => return (out, code, reason),
        }
    }
}

#[test]
fn closing_a_terminal_ends_what_was_started_in_it() {
    let (host, file) = (Host::default(), Temp::new());
    let (s, rx) = sink();
    let id = terminal(&host, simple_shell(), s);
    let exe = std::env::current_exe().unwrap();
    let (exe, f) = (exe.display(), file.0.display());
    let run = format!("\"{exe}\" {HELPER} --exact --ignored --nocapture");
    let line = if cfg!(windows) {
        format!("set {ROLE}=parent&& set {FILE}={f}&& {run}\r")
    } else {
        format!("export {ROLE}=parent {FILE}='{f}'; {run}\r")
    };
    host.write(id, "key", line.into_bytes()).unwrap();
    let start = Instant::now();
    while !file.0.exists() && start.elapsed() < LONG {
        if let Ok(Event::Data(_, d)) = rx.recv_timeout(Duration::from_millis(50)) {
            host.ack(id, d.len());
            if String::from_utf8_lossy(&d).contains("\x1b[6n") {
                host.write(id, "key", b"\x1b[1;1R".to_vec()).unwrap();
            }
        }
    }
    let port = port_of(&file.0);
    assert!(answers(port));
    host.stop(id);
    assert_eq!(loop_exit(&host, id, &rx).2, Reason::Stopped);
    assert!(gone_within(port, Duration::from_secs(3)));
}

// ------------------------------------------------------------------ finding programs

#[test]
fn names_and_paths() {
    assert_eq!(program_name("C:\\Tools\\Git.EXE"), "git");
    assert_eq!(program_name("/usr/bin/npm"), "npm");
    assert_eq!(program_name("npm.cmd"), "npm");
    for bad in ["a/b", "a\\b", "", "C:x"] {
        assert!(which(bad).is_none(), "{bad}");
    }
    assert!(which(if cfg!(windows) { "cmd" } else { "sh" }).is_some_and(|p| p.is_absolute()));
}
