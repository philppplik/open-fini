//! The process host: every program OpenFini starts for a project goes through here (ADR 0037). It owns the whole
//! process tree, not only the program it started:
//!
//! - **Windows:** a job object with "kill on close". Programs are inside the job before their first instruction runs, so
//!   nothing they start can escape, and the system ends the tree even when OpenFini crashes.
//! - **Linux and macOS:** a session of its own. Stop ends every process of the session and every descendant; a small
//!   watchdog ends the process group when OpenFini crashes. A program that detaches itself completely (its own session
//!   *and* a new parent) can outlive a crash.
//!
//! When the started program ends, what it left in the background ends too. Output is either capped (commands of the
//! assistant and the console) or flow-controlled (terminals: reading stops while the page is behind, so the program
//! waits instead of filling memory). This file knows nothing about Tauri, trust or approvals: those are
//! `proc_cmds.rs`, `proc_policy.rs` and `workspace.rs`. Docs: docs/security.md ▸ "Programs and the terminal".

use std::collections::{BTreeSet, HashMap};
use std::ffi::OsString;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::Serialize;

#[cfg(unix)]
#[path = "proc/unix.rs"]
mod os;
#[cfg(windows)]
#[path = "proc/windows.rs"]
mod os;

/// Unacknowledged bytes after which a flow-controlled program has to wait.
const HIGH_WATER: usize = 512 * 1024;
/// Time a stopped program gets to end by itself (Unix; job objects end at once).
const GRACE: Duration = Duration::from_millis(1500);
/// After the program ended: how long a silent pipe held open by an escaped process may delay the exit event.
const DRAIN: Duration = Duration::from_secs(2);
const POLL: Duration = Duration::from_millis(40);
const PORT_POLL: Duration = Duration::from_secs(1);
/// Programs that run at the same time. A page in a loop must not be able to exhaust the computer.
const MAX_RUNNING: usize = 64;

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

// ------------------------------------------------------------------ types

/// Who asked for a program (ADR 0037, point 5).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Origin {
    /// The person typed it.
    Person,
    /// The assistant asked for it.
    Agent,
    /// A fixed command of OpenFini itself (tunnels).
    App,
}

/// What to do with output.
#[derive(Clone, Copy, Debug)]
pub enum Output {
    /// Deliver this many bytes, then read and drop the rest.
    Cap(usize),
    /// Stop reading while more than `HIGH_WATER` bytes are not acknowledged with [`Host::ack`].
    Flow,
}

pub struct Spec {
    pub program: PathBuf,
    pub args: Vec<String>,
    pub cwd: PathBuf,
    /// The complete environment (nothing is inherited).
    pub env: Vec<(OsString, OsString)>,
    /// None runs until the program ends or is stopped.
    pub timeout: Option<Duration>,
    pub output: Output,
}

/// Facts about a run that the host only stores.
#[derive(Clone, Debug)]
pub struct Meta {
    pub origin: Origin,
    /// Workspace id, if the program belongs to one.
    pub workspace: Option<String>,
    /// Label of the window that shows it.
    pub window: String,
    /// The command line for people.
    pub title: String,
    /// Stop the tree as soon as it listens on an address other computers can reach.
    pub loopback_only: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize)]
pub struct Listener {
    pub port: u16,
    /// True when other computers can reach it (not bound to a loopback address).
    pub exposed: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Reason {
    Ended,
    Stopped,
    Timeout,
    /// It listened on an address other computers can reach although the settings forbid that.
    Exposed,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Stream {
    Out,
    Err,
}

#[derive(Debug)]
pub enum Event {
    Data(Stream, Vec<u8>),
    /// A port was opened (true) or closed.
    Port(Listener, bool),
    Exit {
        code: Option<i32>,
        reason: Reason,
    },
}

pub type Sink = Arc<dyn Fn(Event) + Send + Sync>;

/// A running program as listed in the settings.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Running {
    pub id: u64,
    pub origin: Origin,
    pub workspace: Option<String>,
    pub title: String,
    pub terminal: bool,
    pub started: u64,
    pub ports: Vec<Listener>,
}

// ------------------------------------------------------------------ flow control

#[derive(Default)]
struct Flow {
    waiting: Mutex<usize>,
    wake: Condvar,
    /// The program was stopped: read and drop what is left, never wait.
    closing: AtomicBool,
    /// Milliseconds of the last output, for the drain limit.
    last: AtomicU64,
    /// True while the reader waits for the page.
    blocked: AtomicBool,
}

impl Flow {
    /// Waits until there is room. False when the program is being stopped.
    fn admit(&self) -> bool {
        let mut n = lock(&self.waiting);
        while *n >= HIGH_WATER && !self.closing.load(Ordering::SeqCst) {
            self.blocked.store(true, Ordering::SeqCst);
            n = self.wake.wait(n).unwrap_or_else(PoisonError::into_inner);
        }
        self.blocked.store(false, Ordering::SeqCst);
        self.last.store(now_ms(), Ordering::SeqCst);
        !self.closing.load(Ordering::SeqCst)
    }
    fn sent(&self, n: usize) {
        *lock(&self.waiting) += n;
    }
    fn ack(&self, n: usize) {
        let mut w = lock(&self.waiting);
        *w = w.saturating_sub(n);
        drop(w);
        self.wake.notify_all();
    }
    fn close(&self) {
        // take the lock so a reader between its check and its wait cannot miss the wake-up
        let guard = lock(&self.waiting);
        self.closing.store(true, Ordering::SeqCst);
        drop(guard);
        self.wake.notify_all();
    }
}

fn pump(
    mut src: impl Read,
    stream: Stream,
    flow: &Flow,
    budget: Option<&Mutex<usize>>,
    sink: &Sink,
) {
    let mut buf = vec![0u8; 32 * 1024];
    loop {
        let n = match src.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => n,
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(_) => break, // a closed terminal reports an error instead of an end of file (Linux: EIO)
        };
        match budget {
            Some(b) => {
                flow.last.store(now_ms(), Ordering::SeqCst);
                let mut left = lock(b);
                let take = n.min(*left);
                *left -= take;
                drop(left);
                if take > 0 {
                    sink(Event::Data(stream, buf[..take].to_vec()));
                }
            }
            None => {
                if flow.admit() {
                    flow.sent(n);
                    sink(Event::Data(stream, buf[..n].to_vec()));
                }
            }
        }
    }
}

// ------------------------------------------------------------------ host

struct Session {
    meta: Meta,
    started: u64,
    tree: os::Tree,
    pty: Option<os::Pty>,
    input: Mutex<Option<mpsc::SyncSender<Vec<u8>>>>,
    /// Secret of the view that opened it; needed to type into it.
    key: String,
    flow: Arc<Flow>,
    stop: Mutex<Option<Reason>>,
    ports: Mutex<BTreeSet<Listener>>,
}

impl Session {
    /// The first reason wins.
    fn request_stop(&self, why: Reason) {
        lock(&self.stop).get_or_insert(why);
        self.flow.close();
    }
}

#[derive(Default)]
struct Table {
    sessions: HashMap<u64, Arc<Session>>,
    /// Set on exit: nothing may start any more.
    closed: bool,
}

#[derive(Clone, Default)]
pub struct Host {
    next: Arc<AtomicU64>,
    table: Arc<Mutex<Table>>,
}

impl Host {
    fn get(&self, id: u64) -> Option<Arc<Session>> {
        lock(&self.table).sessions.get(&id).cloned()
    }

    fn room(&self) -> Result<(), String> {
        let t = lock(&self.table);
        if t.closed {
            return Err("OpenFini is closing.".into());
        }
        if t.sessions.len() >= MAX_RUNNING {
            return Err(format!(
                "{MAX_RUNNING} programs are already running. Stop one first."
            ));
        }
        Ok(())
    }

    /// Starts a program with pipes and without input.
    pub fn spawn(&self, meta: Meta, spec: Spec, key: String, sink: Sink) -> Result<u64, String> {
        self.room()?;
        let mut cmd = command(&spec);
        cmd.stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        let (mut child, tree) = os::spawn(&mut cmd).map_err(start_error)?;
        let (out, err) = child.pipes();
        let mut readers: Vec<(Stream, Box<dyn Read + Send>)> = Vec::new();
        if let Some(o) = out {
            readers.push((Stream::Out, Box::new(o)));
        }
        if let Some(e) = err {
            readers.push((Stream::Err, Box::new(e)));
        }
        self.supervise(meta, spec, key, sink, child, tree, None, readers, None)
    }

    /// Starts a program in a terminal of `cols` × `rows` characters.
    pub fn open_pty(
        &self,
        meta: Meta,
        spec: Spec,
        key: String,
        (cols, rows): (u16, u16),
        sink: Sink,
    ) -> Result<u64, String> {
        self.room()?;
        let p =
            os::spawn_pty(&spec, cols.clamp(2, 1000), rows.clamp(1, 1000)).map_err(start_error)?;
        self.supervise(
            meta,
            spec,
            key,
            sink,
            p.child,
            p.tree,
            Some(p.pty),
            vec![(Stream::Out, Box::new(p.output))],
            Some(Box::new(p.input)),
        )
    }

    #[allow(clippy::too_many_arguments)]
    fn supervise(
        &self,
        meta: Meta,
        spec: Spec,
        key: String,
        sink: Sink,
        child: os::Child,
        tree: os::Tree,
        pty: Option<os::Pty>,
        readers: Vec<(Stream, Box<dyn Read + Send>)>,
        writer: Option<Box<dyn Write + Send>>,
    ) -> Result<u64, String> {
        let id = self.next.fetch_add(1, Ordering::Relaxed) + 1;
        let flow = Arc::new(Flow::default());
        // input goes through a thread: a program that does not read must not block the caller
        let input = writer.map(|mut w| {
            let (tx, rx) = mpsc::sync_channel::<Vec<u8>>(256);
            thread::spawn(move || {
                while let Ok(bytes) = rx.recv() {
                    if w.write_all(&bytes).and_then(|_| w.flush()).is_err() {
                        break;
                    }
                }
            });
            tx
        });
        let session = Arc::new(Session {
            meta,
            started: now_ms(),
            tree,
            pty,
            input: Mutex::new(input),
            key,
            flow: Arc::clone(&flow),
            stop: Mutex::new(None),
            ports: Mutex::new(BTreeSet::new()),
        });
        {
            let mut t = lock(&self.table);
            if t.closed {
                session.tree.kill();
                return Err("OpenFini is closing.".into());
            }
            t.sessions.insert(id, Arc::clone(&session));
        }
        let budget = match spec.output {
            Output::Cap(n) => Some(Arc::new(Mutex::new(n))),
            Output::Flow => None,
        };
        let (done_tx, done_rx) = mpsc::channel::<()>();
        let count = readers.len();
        for (stream, src) in readers {
            let (flow, sink, budget, done) = (
                Arc::clone(&flow),
                Arc::clone(&sink),
                budget.clone(),
                done_tx.clone(),
            );
            thread::spawn(move || {
                pump(src, stream, &flow, budget.as_deref(), &sink);
                let _ = done.send(());
            });
        }
        let host = self.clone();
        thread::spawn(move || {
            let (code, reason) = watch(&session, child, spec.timeout, &sink);
            // every program is gone: close the terminal, let the readers finish, then report
            lock(&session.input).take();
            if let Some(p) = &session.pty {
                p.close();
            }
            let mut open = count;
            let start = Instant::now();
            while open > 0 {
                if done_rx.recv_timeout(POLL).is_ok() {
                    open -= 1;
                    continue;
                }
                let idle = now_ms().saturating_sub(flow.last.load(Ordering::SeqCst));
                if !flow.blocked.load(Ordering::SeqCst)
                    && start.elapsed() > DRAIN
                    && idle > DRAIN.as_millis() as u64
                {
                    break; // a process outside the tree still holds the pipe
                }
            }
            lock(&host.table).sessions.remove(&id);
            sink(Event::Exit { code, reason });
        });
        Ok(id)
    }

    /// Types into a terminal. `key` is the secret returned to the view that opened it.
    pub fn write(&self, id: u64, key: &str, bytes: Vec<u8>) -> Result<(), String> {
        let s = self.get(id).ok_or("This program has ended.")?;
        if s.key != key {
            return Err("This terminal belongs to someone else.".into());
        }
        let input = lock(&s.input);
        let tx = input.as_ref().ok_or("This program takes no input.")?;
        tx.try_send(bytes)
            .map_err(|_| "The program is not reading its input.".into())
    }

    pub fn resize(&self, id: u64, key: &str, cols: u16, rows: u16) {
        if let Some(s) = self.get(id).filter(|s| s.key == key) {
            if let Some(p) = &s.pty {
                p.resize(cols.clamp(2, 1000), rows.clamp(1, 1000));
            }
        }
    }

    /// The page processed `n` bytes of output.
    pub fn ack(&self, id: u64, n: usize) {
        if let Some(s) = self.get(id) {
            s.flow.ack(n);
        }
    }

    /// Ends a program and everything it started. False when it is not running.
    pub fn stop(&self, id: u64) -> bool {
        self.get(id)
            .map(|s| s.request_stop(Reason::Stopped))
            .is_some()
    }

    /// Ends every program that matches.
    pub fn stop_where(&self, pick: impl Fn(&Meta) -> bool) {
        for s in lock(&self.table).sessions.values() {
            if pick(&s.meta) {
                s.request_stop(Reason::Stopped);
            }
        }
    }

    pub fn meta(&self, id: u64) -> Option<Meta> {
        self.get(id).map(|s| s.meta.clone())
    }

    pub fn list(&self) -> Vec<Running> {
        let mut v: Vec<Running> = lock(&self.table)
            .sessions
            .iter()
            .map(|(id, s)| Running {
                id: *id,
                origin: s.meta.origin,
                workspace: s.meta.workspace.clone(),
                title: s.meta.title.clone(),
                terminal: s.pty.is_some(),
                started: s.started,
                ports: lock(&s.ports).iter().copied().collect(),
            })
            .collect();
        v.sort_by_key(|r| r.id);
        v
    }

    /// The app is closing: ends everything now and refuses new programs.
    pub fn shutdown(&self) {
        let all: Vec<_> = {
            let mut t = lock(&self.table);
            t.closed = true;
            t.sessions.values().cloned().collect()
        };
        for s in &all {
            s.request_stop(Reason::Stopped);
            s.tree.terminate(s.pty.is_some());
        }
        let start = Instant::now();
        while start.elapsed() < Duration::from_millis(400) && all.iter().any(|s| s.tree.alive()) {
            thread::sleep(Duration::from_millis(20));
        }
        for s in &all {
            s.tree.kill();
        }
    }
}

/// Waits for the program and ends its tree: on its own end, on a stop request, on the time limit, or when it opens a
/// port to the network although that is not allowed.
fn watch(
    s: &Session,
    mut child: os::Child,
    timeout: Option<Duration>,
    sink: &Sink,
) -> (Option<i32>, Reason) {
    let start = Instant::now();
    let mut next_ports = Instant::now() + Duration::from_millis(300);
    loop {
        if child.exited() {
            s.tree.kill();
            let code = s.tree.finish(&mut child);
            let why = lock(&s.stop).unwrap_or(Reason::Ended);
            return (code, why);
        }
        if timeout.is_some_and(|t| start.elapsed() > t) {
            s.request_stop(Reason::Timeout);
        }
        if lock(&s.stop).is_some() {
            break;
        }
        if Instant::now() >= next_ports {
            // often at the start, when a server comes up, then rarely
            next_ports = Instant::now()
                + if start.elapsed() < Duration::from_secs(120) {
                    PORT_POLL
                } else {
                    PORT_POLL * 4
                };
            let now: BTreeSet<Listener> = s.tree.listeners().into_iter().collect();
            let before = std::mem::replace(&mut *lock(&s.ports), now.clone());
            for l in before.difference(&now) {
                sink(Event::Port(*l, false));
            }
            for l in now.difference(&before) {
                sink(Event::Port(*l, true));
                if l.exposed && s.meta.loopback_only {
                    s.request_stop(Reason::Exposed);
                }
            }
        }
        thread::sleep(POLL);
    }
    s.tree.terminate(s.pty.is_some());
    let asked = Instant::now();
    while asked.elapsed() < GRACE && s.tree.alive() {
        thread::sleep(POLL);
    }
    s.tree.kill();
    s.tree.finish(&mut child);
    let why = lock(&s.stop).unwrap_or(Reason::Stopped);
    (None, why)
}

/// `::1` or an IPv4 loopback address written as IPv6.
fn loopback6(a: &[u8; 16]) -> bool {
    let ip = std::net::Ipv6Addr::from(*a);
    ip.is_loopback() || ip.to_ipv4_mapped().is_some_and(|v4| v4.is_loopback())
}

fn start_error(e: std::io::Error) -> String {
    format!("Could not start the program: {e}")
}

fn command(spec: &Spec) -> Command {
    let mut cmd = Command::new(&spec.program);
    cmd.args(&spec.args)
        .current_dir(&spec.cwd)
        .env_clear()
        .envs(spec.env.iter().map(|(k, v)| (k, v)));
    cmd
}

/// Runs a prepared command to its end with a time limit; the whole tree ends with it. For fixed commands of OpenFini
/// that collect their output themselves (LaTeX). Returns the exit code and whether the time limit was hit.
pub fn run_to_end(cmd: &mut Command, timeout: Duration) -> std::io::Result<(Option<i32>, bool)> {
    let (mut child, tree) = os::spawn(cmd)?;
    let start = Instant::now();
    while !child.exited() {
        if start.elapsed() > timeout {
            tree.kill();
            tree.finish(&mut child);
            return Ok((None, true));
        }
        thread::sleep(POLL);
    }
    tree.kill();
    Ok((tree.finish(&mut child), false))
}

// ------------------------------------------------------------------ finding programs

/// Lower-case program name without directories and Windows extensions.
pub fn program_name(p: &str) -> String {
    let base = p.rsplit(['/', '\\']).next().unwrap_or(p).to_lowercase();
    for ext in [".exe", ".cmd", ".bat", ".com", ".ps1"] {
        if let Some(s) = base.strip_suffix(ext) {
            return s.to_string();
        }
    }
    base
}

/// Finds a program on PATH (with PATHEXT on Windows). Relative PATH entries are skipped: they would depend on the
/// current folder, so a project could plant a program there.
pub fn which(name: &str) -> Option<PathBuf> {
    if name.is_empty() || name.contains(['/', '\\', ':']) {
        return None;
    }
    let exts: Vec<String> = if cfg!(windows) {
        let known = std::env::var("PATHEXT")
            .unwrap_or_else(|_| ".EXE;.CMD;.BAT;.COM".into())
            .to_lowercase();
        let has = known
            .split(';')
            .any(|e| !e.is_empty() && name.to_lowercase().ends_with(e));
        if has {
            vec![String::new()]
        } else {
            known.split(';').map(String::from).collect()
        }
    } else {
        vec![String::new()]
    };
    let path = std::env::var_os("PATH")?;
    std::env::split_paths(&path)
        .filter(|d| d.is_absolute())
        .flat_map(|d| {
            exts.iter()
                .map(move |e| d.join(format!("{name}{e}")))
                .collect::<Vec<_>>()
        })
        .find(|p| is_program(p))
}

#[cfg(windows)]
fn is_program(p: &Path) -> bool {
    p.is_file()
}
#[cfg(unix)]
fn is_program(p: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    p.metadata()
        .map(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
        .unwrap_or(false)
}

/// A shell the person can open.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Shell {
    pub id: String,
    pub label: String,
    #[serde(skip)]
    pub program: PathBuf,
    #[serde(skip)]
    pub args: Vec<String>,
}

/// The shells found on this computer, the best default first.
pub fn shells() -> Vec<Shell> {
    os::shells()
}

#[cfg(test)]
#[path = "proc/tests.rs"]
mod tests;
