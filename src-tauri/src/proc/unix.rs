//! Linux and macOS half of the process host: sessions, signals, terminals, listening ports and shells.
//!
//! Every program starts in a session of its own (`setsid`). A shell gives each job its own process group, so the group
//! is not enough to find everything; the session id and the parent chain are.

use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::io;
use std::os::fd::{AsRawFd, FromRawFd, OwnedFd};
use std::os::unix::process::{CommandExt, ExitStatusExt};
use std::path::PathBuf;
use std::process::{ChildStderr, ChildStdout, Command, Stdio};
use std::sync::Mutex;

use libc::{c_int, pid_t};

use super::{which, Listener, Shell, Spec};

/// Ends the process group `$1` when its input closes, which happens when OpenFini is gone for any reason. The host ends
/// the watchdog itself when the program ended normally. `-s KILL`, because dash refuses `kill -KILL -- -123`.
const WATCHDOG: &str = r#"read -r _; kill -s KILL -- "-$1""#;

pub struct Tree {
    /// Process id of the program, which is also its session and process group.
    sid: pid_t,
    /// Set once the program is reaped and nothing is left: from then on the number may belong to someone else.
    over: Mutex<bool>,
    watchdog: Mutex<Option<std::process::Child>>,
}

/// (pid, parent, session) of every process this user can see.
fn processes() -> Vec<(pid_t, pid_t, pid_t)> {
    #[cfg(not(target_os = "macos"))]
    {
        let Ok(dir) = std::fs::read_dir("/proc") else {
            return Vec::new();
        };
        dir.flatten()
            .filter_map(|e| {
                let pid: pid_t = e.file_name().to_str()?.parse().ok()?;
                let stat = std::fs::read_to_string(e.path().join("stat")).ok()?;
                parse_stat(&stat).map(|(parent, session)| (pid, parent, session))
            })
            .collect()
    }
    #[cfg(target_os = "macos")]
    // SAFETY: the buffer sizes are passed in bytes; proc_bsdinfo is plain data.
    unsafe {
        let n = libc::proc_listallpids(std::ptr::null_mut(), 0).max(0) as usize + 64;
        let mut pids = vec![0 as pid_t; n];
        let got = libc::proc_listallpids(
            pids.as_mut_ptr() as *mut _,
            (n * std::mem::size_of::<pid_t>()) as c_int,
        );
        pids.truncate(got.max(0) as usize);
        pids.into_iter()
            .filter(|p| *p > 0)
            .filter_map(|pid| {
                let mut info: libc::proc_bsdinfo = std::mem::zeroed();
                let size = std::mem::size_of::<libc::proc_bsdinfo>() as c_int;
                let ok = libc::proc_pidinfo(
                    pid,
                    libc::PROC_PIDTBSDINFO,
                    0,
                    &mut info as *mut _ as *mut _,
                    size,
                );
                (ok == size).then(|| (pid, info.pbi_ppid as pid_t, libc::getsid(pid)))
            })
            .collect()
    }
}

/// Parent and session from `/proc/<pid>/stat`; the program name in parentheses may contain anything. Zombies count as
/// ended.
#[cfg_attr(target_os = "macos", allow(dead_code))]
fn parse_stat(stat: &str) -> Option<(pid_t, pid_t)> {
    let mut f = stat.rsplit_once(')')?.1.split_whitespace();
    if matches!(f.next()?, "Z" | "X") {
        return None;
    }
    let parent = f.next()?.parse().ok()?;
    let _group = f.next()?;
    Some((parent, f.next()?.parse().ok()?))
}

/// Members of the session `sid` and everything below them.
fn members(all: &[(pid_t, pid_t, pid_t)], sid: pid_t) -> HashSet<pid_t> {
    let mut children: HashMap<pid_t, Vec<pid_t>> = HashMap::new();
    for (pid, parent, _) in all {
        children.entry(*parent).or_default().push(*pid);
    }
    let mut todo: Vec<pid_t> = all
        .iter()
        .filter(|(pid, _, s)| *s == sid || *pid == sid)
        .map(|p| p.0)
        .collect();
    let mut out = HashSet::new();
    while let Some(p) = todo.pop() {
        if p > 1 && out.insert(p) {
            todo.extend(children.get(&p).into_iter().flatten());
        }
    }
    out
}

impl Tree {
    fn new(sid: pid_t) -> Self {
        let watchdog = Command::new("/bin/sh")
            .args(["-c", WATCHDOG, "openfini-watchdog", &sid.to_string()])
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .current_dir("/")
            .process_group(0)
            .spawn()
            .ok();
        Tree {
            sid,
            over: Mutex::new(false),
            watchdog: Mutex::new(watchdog),
        }
    }

    fn pids(&self) -> HashSet<pid_t> {
        if *super::lock(&self.over) {
            return HashSet::new();
        }
        members(&processes(), self.sid)
    }

    fn signal(&self, sig: c_int) -> usize {
        let over = super::lock(&self.over);
        if *over {
            return 0;
        }
        let pids = members(&processes(), self.sid);
        for p in &pids {
            // SAFETY: a signal to a process id has no memory effects.
            unsafe {
                libc::kill(*p, sig);
            }
        }
        pids.len()
    }

    /// Asks every program of the tree to end. Interactive shells ignore SIGTERM but not a hang-up.
    pub fn terminate(&self, terminal: bool) {
        self.signal(if terminal {
            libc::SIGHUP
        } else {
            libc::SIGTERM
        });
        self.signal(libc::SIGCONT);
    }

    /// Ends the tree. Repeats while new members appear, so a program that forks in a loop does not get away.
    pub fn kill(&self) {
        for _ in 0..50 {
            if self.signal(libc::SIGKILL) == 0 {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
    }

    pub fn alive(&self) -> bool {
        !self.pids().is_empty()
    }

    /// Collects the exit code of the ended program. The number of the session is not used any more afterwards: until
    /// here the unreaped program keeps the system from giving it to someone else.
    pub fn finish(&self, child: &mut Child) -> Option<i32> {
        let mut over = super::lock(&self.over);
        let code = child
            .0
            .wait()
            .ok()
            .and_then(|s| s.code().or_else(|| s.signal().map(|n| 128 + n)));
        *over = true;
        if let Some(mut w) = super::lock(&self.watchdog).take() {
            let _ = w.kill(); // before its input closes, so it never fires
            let _ = w.wait();
        }
        code
    }

    pub fn listeners(&self) -> Vec<Listener> {
        let pids = self.pids();
        if pids.is_empty() {
            return Vec::new();
        }
        #[cfg(not(target_os = "macos"))]
        {
            let mut inodes = HashSet::new();
            for p in pids {
                let Ok(dir) = std::fs::read_dir(format!("/proc/{p}/fd")) else {
                    continue;
                };
                for fd in dir.flatten() {
                    if let Ok(t) = std::fs::read_link(fd.path()) {
                        if let Some(i) = t
                            .to_str()
                            .and_then(|s| s.strip_prefix("socket:["))
                            .and_then(|s| s.strip_suffix(']'))
                        {
                            inodes.insert(i.to_string());
                        }
                    }
                }
            }
            ["/proc/net/tcp", "/proc/net/tcp6"]
                .iter()
                .filter_map(|f| std::fs::read_to_string(f).ok())
                .flat_map(|t| parse_net_tcp(&t, &inodes))
                .collect()
        }
        #[cfg(target_os = "macos")]
        {
            let list: Vec<String> = pids.iter().map(|p| p.to_string()).collect();
            Command::new("/usr/sbin/lsof")
                .args(["-nP", "-a", "-iTCP", "-sTCP:LISTEN", "-Fn", "-p"])
                .arg(list.join(","))
                .stdin(Stdio::null())
                .stderr(Stdio::null())
                .output()
                .map(|o| parse_lsof(&String::from_utf8_lossy(&o.stdout)))
                .unwrap_or_default()
        }
    }
}

/// Listening sockets of `/proc/net/tcp` or `tcp6` that belong to one of `inodes`.
#[cfg_attr(target_os = "macos", allow(dead_code))]
fn parse_net_tcp(table: &str, inodes: &HashSet<String>) -> Vec<Listener> {
    table
        .lines()
        .skip(1)
        .filter_map(|l| {
            let f: Vec<&str> = l.split_whitespace().collect();
            if *f.get(3)? != "0A" || !inodes.contains(*f.get(9)?) {
                return None;
            }
            let (addr, port) = f[1].split_once(':')?;
            // each 32-bit word is printed in the byte order of the processor
            let mut bytes = Vec::new();
            for w in addr.as_bytes().chunks(8) {
                let word = u32::from_str_radix(std::str::from_utf8(w).ok()?, 16).ok()?;
                bytes.extend(word.to_ne_bytes());
            }
            let loopback = match <[u8; 16]>::try_from(bytes.as_slice()) {
                Ok(v6) => super::loopback6(&v6),
                Err(_) => bytes.first() == Some(&127),
            };
            Some(Listener {
                port: u16::from_str_radix(port, 16).ok()?,
                exposed: !loopback,
            })
        })
        .collect()
}

/// Lines such as `n127.0.0.1:5173`, `n[::1]:5173` or `n*:3000` of `lsof -Fn`.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn parse_lsof(out: &str) -> Vec<Listener> {
    out.lines()
        .filter_map(|l| l.strip_prefix('n')?.rsplit_once(':'))
        .filter_map(|(addr, port)| {
            Some(Listener {
                port: port.parse().ok()?,
                exposed: !(addr.starts_with("127.") || addr == "[::1]" || addr == "localhost"),
            })
        })
        .collect()
}

// ------------------------------------------------------------------ programs

pub struct Child(std::process::Child);

impl Child {
    pub fn pipes(&mut self) -> (Option<ChildStdout>, Option<ChildStderr>) {
        (self.0.stdout.take(), self.0.stderr.take())
    }

    /// True when the program ended. It is not reaped here (see [`Tree::finish`]).
    pub fn exited(&mut self) -> bool {
        // SAFETY: siginfo_t is plain data that waitid fills in.
        unsafe {
            let mut info: libc::siginfo_t = std::mem::zeroed();
            let rc = libc::waitid(
                libc::P_PID,
                self.0.id() as libc::id_t,
                &mut info,
                libc::WEXITED | libc::WNOHANG | libc::WNOWAIT,
            );
            // no change: success with an untouched structure; an error means there is nothing to wait for
            rc != 0 && io::Error::last_os_error().kind() != io::ErrorKind::Interrupted
                || rc == 0 && info.si_signo == libc::SIGCHLD
        }
    }
}

/// Starts a prepared command in a session of its own.
pub fn spawn(cmd: &mut Command) -> io::Result<(Child, Tree)> {
    // SAFETY: setsid is async-signal-safe.
    unsafe {
        cmd.pre_exec(|| {
            if libc::setsid() < 0 {
                return Err(io::Error::last_os_error());
            }
            Ok(())
        });
    }
    let child = cmd.spawn()?;
    let tree = Tree::new(child.id() as pid_t);
    Ok((Child(child), tree))
}

// ------------------------------------------------------------------ terminals

pub struct Pty {
    main: OwnedFd,
}

impl Pty {
    pub fn resize(&self, cols: u16, rows: u16) {
        let ws = size(cols, rows);
        // SAFETY: the descriptor is open and the structure matches the request. The system tells the program (SIGWINCH).
        unsafe {
            libc::ioctl(self.main.as_raw_fd(), libc::TIOCSWINSZ as _, &ws);
        }
    }

    /// Nothing to do: when the last program closes the other side, the reader sees the end.
    pub fn close(&self) {}
}

fn size(cols: u16, rows: u16) -> libc::winsize {
    libc::winsize {
        ws_row: rows,
        ws_col: cols,
        ws_xpixel: 0,
        ws_ypixel: 0,
    }
}

pub struct PtyChild {
    pub child: Child,
    pub tree: Tree,
    pub pty: Pty,
    pub output: File,
    pub input: File,
}

pub fn spawn_pty(spec: &Spec, cols: u16, rows: u16) -> io::Result<PtyChild> {
    let (mut main, mut side): (c_int, c_int) = (-1, -1);
    let mut ws = size(cols, rows);
    // SAFETY: on success both descriptors are new and owned from here on.
    let (main, side) = unsafe {
        if libc::openpty(
            &mut main,
            &mut side,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            // a raw pointer fits both signatures: *const on Linux, *mut on macOS
            std::ptr::addr_of_mut!(ws),
        ) != 0
        {
            return Err(io::Error::last_os_error());
        }
        let owned = (OwnedFd::from_raw_fd(main), OwnedFd::from_raw_fd(side));
        for fd in [main, side] {
            if libc::fcntl(fd, libc::F_SETFD, libc::FD_CLOEXEC) < 0 {
                return Err(io::Error::last_os_error());
            }
        }
        owned
    };
    let mut cmd = super::command(spec);
    cmd.stdin(side.try_clone()?)
        .stdout(side.try_clone()?)
        .stderr(side);
    // SAFETY: setsid and ioctl are async-signal-safe; descriptor 0 is the terminal at this point.
    unsafe {
        cmd.pre_exec(|| {
            if libc::setsid() < 0 || libc::ioctl(0, libc::TIOCSCTTY as _, 0) < 0 {
                return Err(io::Error::last_os_error());
            }
            Ok(())
        });
    }
    let child = cmd.spawn()?;
    drop(cmd); // closes our copies of the program's side
    let tree = Tree::new(child.id() as pid_t);
    Ok(PtyChild {
        output: File::from(main.try_clone()?),
        input: File::from(main.try_clone()?),
        child: Child(child),
        tree,
        pty: Pty { main },
    })
}

// ------------------------------------------------------------------ shells

/// The login shell first (`$SHELL`, if the system lists it), then other shells people use.
pub fn shells() -> Vec<Shell> {
    let listed: Vec<PathBuf> = std::fs::read_to_string("/etc/shells")
        .unwrap_or_default()
        .lines()
        .map(str::trim)
        .filter(|l| l.starts_with('/'))
        .map(PathBuf::from)
        .collect();
    let own = std::env::var_os("SHELL")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute() && (listed.is_empty() || listed.contains(p)));
    let mut out: Vec<Shell> = Vec::new();
    let candidates = own
        .into_iter()
        .chain(["zsh", "bash", "fish"].iter().filter_map(|n| which(n)))
        .chain(["/bin/zsh", "/bin/bash", "/bin/sh"].map(PathBuf::from));
    for program in candidates.filter(|p| p.is_file()) {
        let id = super::program_name(&program.to_string_lossy());
        if out.iter().any(|s| s.id == id) || (id == "sh" && !out.is_empty()) {
            continue;
        }
        // a login shell reads the profile, which sets PATH for apps started from the Dock or a menu
        let args = match id.as_str() {
            "zsh" | "bash" | "fish" => vec!["-l".to_string()],
            _ => Vec::new(),
        };
        out.push(Shell {
            label: id.clone(),
            id,
            program,
            args,
        });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stat_lines_with_odd_names() {
        assert_eq!(parse_stat("12 (a) b) S 7 12 9 0 -1"), Some((7, 9)));
        assert_eq!(parse_stat("12 (x) Z 7 12 9 0"), None);
        assert_eq!(parse_stat("nonsense"), None);
    }

    #[test]
    fn members_are_the_session_and_its_descendants() {
        // 10 leads session 10; 11 has its own session but 10 as parent; 12 lost its parent but is in the session
        let all = [
            (1, 0, 1),
            (10, 5, 10),
            (11, 10, 11),
            (13, 11, 11),
            (12, 1, 10),
            (20, 1, 20),
        ];
        assert_eq!(members(&all, 10), HashSet::from([10, 11, 12, 13]));
    }

    #[test]
    #[cfg(target_endian = "little")]
    fn listening_sockets_of_linux() {
        let table = "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n\
            0: 0100007F:1435 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 77 1\n\
            1: 00000000:0BB8 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 78 1\n\
            2: 00000000:0BB9 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 99 1\n\
            3: 0100007F:1436 00000000:0000 01 00000000:00000000 00:00000000 00000000  1000        0 77 1\n";
        let mine = HashSet::from(["77".to_string(), "78".to_string()]);
        let l = |port, exposed| Listener { port, exposed };
        assert_eq!(parse_net_tcp(table, &mine), [l(5173, false), l(3000, true)]);
        let six = "head\n 0: 00000000000000000000000001000000:1435 0:0 0A 0:0 0:0 0 0 0 77 1\n";
        assert_eq!(parse_net_tcp(six, &mine), [l(5173, false)]);
    }

    #[test]
    fn listening_sockets_of_macos() {
        let l = |port, exposed| Listener { port, exposed };
        assert_eq!(
            parse_lsof("p1\nf3\nn127.0.0.1:5173\nn[::1]:5174\nn*:3000\n"),
            [l(5173, false), l(5174, false), l(3000, true)]
        );
    }
}
