//! Windows half of the process host: job objects, pseudo consoles (ConPTY), listening ports and shells.
//!
//! ConPTY is called directly instead of through a crate: a program must be in the job object before it runs, which
//! needs the job in the same attribute list as the pseudo console, and nothing here may load a `conpty.dll` found on
//! the library search path.

use std::collections::HashSet;
use std::ffi::{c_void, OsStr, OsString};
use std::fs::File;
use std::io;
use std::mem::{size_of, zeroed};
use std::os::windows::ffi::{OsStrExt, OsStringExt};
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{ChildStderr, ChildStdout, Command};
use std::ptr::{null, null_mut};
use std::sync::Mutex;

use windows_sys::Win32::Foundation::{
    CloseHandle, HANDLE, INVALID_HANDLE_VALUE, NO_ERROR, WAIT_OBJECT_0,
};
use windows_sys::Win32::NetworkManagement::IpHelper::{
    GetExtendedTcpTable, MIB_TCP6ROW_OWNER_PID, MIB_TCPROW_OWNER_PID, TCP_TABLE_OWNER_PID_LISTENER,
};
use windows_sys::Win32::System::Console::{
    ClosePseudoConsole, CreatePseudoConsole, ResizePseudoConsole, COORD, HPCON,
};
use windows_sys::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, Thread32First, Thread32Next, TH32CS_SNAPTHREAD, THREADENTRY32,
};
use windows_sys::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JobObjectBasicProcessIdList,
    JobObjectExtendedLimitInformation, QueryInformationJobObject, SetInformationJobObject,
    TerminateJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
};
use windows_sys::Win32::System::Pipes::CreatePipe;
use windows_sys::Win32::System::Registry::{
    RegGetValueW, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, RRF_RT_REG_SZ,
};
use windows_sys::Win32::System::SystemInformation::GetSystemDirectoryW;
use windows_sys::Win32::System::Threading::{
    CreateProcessW, DeleteProcThreadAttributeList, GetExitCodeProcess,
    InitializeProcThreadAttributeList, OpenThread, ResumeThread, UpdateProcThreadAttribute,
    WaitForSingleObject, CREATE_NO_WINDOW, CREATE_SUSPENDED, CREATE_UNICODE_ENVIRONMENT,
    EXTENDED_STARTUPINFO_PRESENT, INFINITE, LPPROC_THREAD_ATTRIBUTE_LIST, PROCESS_INFORMATION,
    PROC_THREAD_ATTRIBUTE_JOB_LIST, PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE, STARTF_USESTDHANDLES,
    STARTUPINFOEXW, THREAD_SUSPEND_RESUME,
};

use super::{which, Listener, Shell, Spec};

fn check(ok: i32) -> io::Result<()> {
    if ok == 0 {
        Err(io::Error::last_os_error())
    } else {
        Ok(())
    }
}

fn wide(s: impl AsRef<OsStr>) -> Vec<u16> {
    s.as_ref().encode_wide().chain(Some(0)).collect()
}

// ------------------------------------------------------------------ the tree: a job object

pub struct Tree {
    job: OwnedHandle,
}

impl Tree {
    fn new() -> io::Result<Self> {
        // SAFETY: plain calls with valid pointers; the handle is owned from here on.
        unsafe {
            let raw = CreateJobObjectW(null(), null());
            if raw.is_null() {
                return Err(io::Error::last_os_error());
            }
            let job = OwnedHandle::from_raw_handle(raw as _);
            let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = zeroed();
            // no "breakaway" flag: a child cannot leave the job
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            check(SetInformationJobObject(
                raw,
                JobObjectExtendedLimitInformation,
                &info as *const _ as *const c_void,
                size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            ))?;
            Ok(Tree { job })
        }
    }

    fn raw(&self) -> HANDLE {
        self.job.as_raw_handle() as HANDLE
    }

    /// Windows has no polite way to end a tree without a window; `kill` follows at once.
    pub fn terminate(&self, _terminal: bool) {
        self.kill();
    }

    pub fn kill(&self) {
        // SAFETY: the job handle is valid for the life of self.
        unsafe {
            TerminateJobObject(self.raw(), 1);
        }
    }

    pub fn alive(&self) -> bool {
        !self.pids().is_empty()
    }

    /// Collects the exit code of the ended program.
    pub fn finish(&self, child: &mut Child) -> Option<i32> {
        child.reap()
    }

    fn pids(&self) -> HashSet<u32> {
        // JOBOBJECT_BASIC_PROCESS_ID_LIST: two u32 counters, then pointer-sized ids
        let mut buf = vec![0usize; 1 + 256];
        loop {
            // SAFETY: the buffer is aligned for usize and its size in bytes is passed.
            let ok = unsafe {
                QueryInformationJobObject(
                    self.raw(),
                    JobObjectBasicProcessIdList,
                    buf.as_mut_ptr() as *mut c_void,
                    (buf.len() * size_of::<usize>()) as u32,
                    null_mut(),
                )
            };
            // SAFETY: the header is two u32 at the start of the buffer.
            let (assigned, listed) = unsafe {
                let head = buf.as_ptr() as *const u32;
                (*head as usize, *head.add(1) as usize)
            };
            let first = 8 / size_of::<usize>();
            let room = buf.len() - first;
            if (ok == 0 || listed < assigned) && assigned > room && room < 65536 {
                buf = vec![0usize; first + assigned + 64];
                continue;
            }
            return buf[first..]
                .iter()
                .take(listed.min(room))
                .map(|p| *p as u32)
                .collect();
        }
    }

    pub fn listeners(&self) -> Vec<Listener> {
        let pids = self.pids();
        if pids.is_empty() {
            return Vec::new();
        }
        let mut out = Vec::new();
        for r in tcp_table::<MIB_TCPROW_OWNER_PID>(2) {
            if pids.contains(&r.dwOwningPid) {
                out.push(Listener {
                    port: u16::from_be(r.dwLocalPort as u16),
                    // the address is in network order, so the first byte in memory is the first octet
                    exposed: r.dwLocalAddr.to_ne_bytes()[0] != 127,
                });
            }
        }
        for r in tcp_table::<MIB_TCP6ROW_OWNER_PID>(23) {
            if pids.contains(&r.dwOwningPid) {
                out.push(Listener {
                    port: u16::from_be(r.dwLocalPort as u16),
                    exposed: !super::loopback6(&r.ucLocalAddr),
                });
            }
        }
        out
    }
}

/// The rows of the system's table of listening TCP sockets (`family` 2 = IPv4, 23 = IPv6).
fn tcp_table<T: Copy>(family: u32) -> Vec<T> {
    let mut size = 0u32;
    let mut buf: Vec<u64> = Vec::new();
    for _ in 0..5 {
        let ptr = if buf.is_empty() {
            null_mut()
        } else {
            buf.as_mut_ptr() as *mut c_void
        };
        // SAFETY: `size` is the size of the buffer in bytes (0 on the first call, which only asks for the size).
        let rc = unsafe {
            GetExtendedTcpTable(ptr, &mut size, 0, family, TCP_TABLE_OWNER_PID_LISTENER, 0)
        };
        if rc == NO_ERROR && !buf.is_empty() {
            // SAFETY: on success the buffer starts with a u32 count followed by that many rows (4-byte aligned).
            return unsafe {
                let base = buf.as_ptr() as *const u8;
                let n = *(base as *const u32) as usize;
                let room = (size as usize).saturating_sub(4) / size_of::<T>();
                let rows = base.add(4) as *const T;
                (0..n.min(room))
                    .map(|i| rows.add(i).read_unaligned())
                    .collect()
            };
        }
        size += 4096;
        buf = vec![0u64; (size as usize).div_ceil(8)];
        size = (buf.len() * 8) as u32;
    }
    Vec::new()
}

// ------------------------------------------------------------------ programs

pub enum Child {
    Std(std::process::Child),
    Raw(OwnedHandle),
}

impl Child {
    pub fn pipes(&mut self) -> (Option<ChildStdout>, Option<ChildStderr>) {
        match self {
            Child::Std(c) => (c.stdout.take(), c.stderr.take()),
            Child::Raw(_) => (None, None),
        }
    }

    fn handle(&self) -> HANDLE {
        match self {
            Child::Std(c) => c.as_raw_handle() as HANDLE,
            Child::Raw(h) => h.as_raw_handle() as HANDLE,
        }
    }

    pub fn exited(&mut self) -> bool {
        // SAFETY: the process handle is valid for the life of self.
        unsafe { WaitForSingleObject(self.handle(), 0) == WAIT_OBJECT_0 }
    }

    /// Waits for the end (it was reached or requested) and returns the exit code.
    fn reap(&mut self) -> Option<i32> {
        let mut code = 0u32;
        // SAFETY: as above.
        unsafe {
            WaitForSingleObject(self.handle(), INFINITE);
            (GetExitCodeProcess(self.handle(), &mut code) != 0).then_some(code as i32)
        }
    }
}

/// Starts a prepared command inside a new job. The program is created suspended, so it cannot start a child before it
/// belongs to the job. `std` quotes the arguments, including the special rules for `.cmd` and `.bat` files.
pub fn spawn(cmd: &mut Command) -> io::Result<(Child, Tree)> {
    let tree = Tree::new()?;
    let mut child = cmd
        .creation_flags(CREATE_NO_WINDOW | CREATE_SUSPENDED)
        .spawn()?;
    // SAFETY: both handles are valid.
    let started = unsafe {
        check(AssignProcessToJobObject(
            tree.raw(),
            child.as_raw_handle() as HANDLE,
        ))
    }
    .and_then(|_| resume(child.id()));
    if let Err(e) = started {
        let _ = child.kill();
        let _ = child.wait();
        return Err(e);
    }
    Ok((Child::Std(child), tree))
}

/// Resumes the threads of a process created suspended (`std` does not hand out the thread handle).
fn resume(pid: u32) -> io::Result<()> {
    // SAFETY: the snapshot and thread handles are checked and closed; the entry has its size set.
    unsafe {
        let snap = CreateToolhelp32Snapshot(TH32CS_SNAPTHREAD, 0);
        if snap == INVALID_HANDLE_VALUE {
            return Err(io::Error::last_os_error());
        }
        let mut e: THREADENTRY32 = zeroed();
        e.dwSize = size_of::<THREADENTRY32>() as u32;
        let mut resumed = false;
        let mut more = Thread32First(snap, &mut e);
        while more != 0 {
            if e.th32OwnerProcessID == pid {
                let t = OpenThread(THREAD_SUSPEND_RESUME, 0, e.th32ThreadID);
                if !t.is_null() {
                    resumed |= ResumeThread(t) != u32::MAX;
                    CloseHandle(t);
                }
            }
            more = Thread32Next(snap, &mut e);
        }
        CloseHandle(snap);
        if resumed {
            Ok(())
        } else {
            Err(io::Error::other("the program could not be resumed"))
        }
    }
}

// ------------------------------------------------------------------ terminals

pub struct Pty {
    /// None after closing.
    console: Mutex<Option<HPCON>>,
}

impl Pty {
    pub fn resize(&self, cols: u16, rows: u16) {
        if let Some(h) = *super::lock(&self.console) {
            // SAFETY: the handle is open while it is in the option.
            unsafe {
                ResizePseudoConsole(h, size(cols, rows));
            }
        }
    }

    /// Ends the terminal; the output reader then sees the end of the stream.
    pub fn close(&self) {
        let h = super::lock(&self.console).take();
        if let Some(h) = h {
            // SAFETY: taken out of the option, so it is closed once.
            unsafe { ClosePseudoConsole(h) }
        }
    }
}

impl Drop for Pty {
    fn drop(&mut self) {
        self.close();
    }
}

fn size(cols: u16, rows: u16) -> COORD {
    COORD {
        X: cols as i16,
        Y: rows as i16,
    }
}

pub struct PtyChild {
    pub child: Child,
    pub tree: Tree,
    pub pty: Pty,
    pub output: File,
    pub input: File,
}

fn pipe() -> io::Result<(File, File)> {
    let (mut r, mut w): (HANDLE, HANDLE) = (null_mut(), null_mut());
    // SAFETY: on success both handles are new and owned by the files.
    unsafe {
        check(CreatePipe(&mut r, &mut w, null(), 0))?;
        Ok((File::from_raw_handle(r as _), File::from_raw_handle(w as _)))
    }
}

/// Quotes one argument the way the C runtime splits it. Only used for the fixed arguments of shells.
fn quote(arg: &str) -> String {
    if !arg.is_empty() && !arg.contains([' ', '\t', '"']) {
        return arg.to_string();
    }
    let mut out = String::from("\"");
    let mut slashes = 0;
    for c in arg.chars() {
        if c == '\\' {
            slashes += 1;
            continue;
        }
        let n = if c == '"' { slashes * 2 + 1 } else { slashes };
        out.extend(std::iter::repeat_n('\\', n));
        slashes = 0;
        out.push(c);
    }
    out.extend(std::iter::repeat_n('\\', slashes * 2));
    out.push('"');
    out
}

/// A `CREATE_UNICODE_ENVIRONMENT` block: sorted `NAME=value` strings, each ended by NUL, with a final NUL.
fn env_block(env: &[(OsString, OsString)]) -> Vec<u16> {
    let mut rows: Vec<_> = env.iter().collect();
    rows.sort_by_key(|(k, _)| k.to_string_lossy().to_uppercase());
    let mut out = Vec::new();
    for (k, v) in rows {
        out.extend(k.encode_wide());
        out.push(b'=' as u16);
        out.extend(v.encode_wide());
        out.push(0);
    }
    if out.is_empty() {
        out.push(0);
    }
    out.push(0);
    out
}

pub fn spawn_pty(spec: &Spec, cols: u16, rows: u16) -> io::Result<PtyChild> {
    let tree = Tree::new()?;
    let (in_read, in_write) = pipe()?;
    let (out_read, out_write) = pipe()?;
    let mut console: HPCON = 0 as _;
    // SAFETY: the pipe ends are valid; ConPTY duplicates them.
    let hr = unsafe {
        CreatePseudoConsole(
            size(cols, rows),
            in_read.as_raw_handle() as HANDLE,
            out_write.as_raw_handle() as HANDLE,
            0,
            &mut console,
        )
    };
    if hr != 0 {
        return Err(io::Error::from_raw_os_error(hr));
    }
    let pty = Pty {
        console: Mutex::new(Some(console)),
    };
    drop((in_read, out_write));

    let mut line = quote(&spec.program.to_string_lossy());
    for a in &spec.args {
        line.push(' ');
        line.push_str(&quote(a));
    }
    let app = wide(&spec.program);
    let mut line = wide(line);
    let dir = wide(&spec.cwd);
    let env = env_block(&spec.env);
    let job = tree.raw();

    // SAFETY: the attribute list lives in `list` until it is deleted; `job` outlives the call; all strings end with
    // NUL; no handle is inherited; the returned handles are owned or closed.
    let process = unsafe {
        let mut bytes = 0usize;
        InitializeProcThreadAttributeList(null_mut(), 2, 0, &mut bytes);
        let mut list = vec![0usize; bytes.div_ceil(size_of::<usize>())];
        let attrs = list.as_mut_ptr() as LPPROC_THREAD_ATTRIBUTE_LIST;
        check(InitializeProcThreadAttributeList(attrs, 2, 0, &mut bytes))?;
        let mut si: STARTUPINFOEXW = zeroed();
        si.StartupInfo.cb = size_of::<STARTUPINFOEXW>() as u32;
        // empty standard handles: without this a redirected handle of OpenFini itself would be used
        si.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
        si.lpAttributeList = attrs;
        let mut pi: PROCESS_INFORMATION = zeroed();
        let made = check(UpdateProcThreadAttribute(
            attrs,
            0,
            PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE as usize,
            console as *const c_void,
            size_of::<HPCON>(),
            null_mut(),
            null(),
        ))
        .and_then(|_| {
            check(UpdateProcThreadAttribute(
                attrs,
                0,
                PROC_THREAD_ATTRIBUTE_JOB_LIST as usize,
                &job as *const HANDLE as *const c_void,
                size_of::<HANDLE>(),
                null_mut(),
                null(),
            ))
        })
        .and_then(|_| {
            check(CreateProcessW(
                app.as_ptr(),
                line.as_mut_ptr(),
                null(),
                null(),
                0,
                EXTENDED_STARTUPINFO_PRESENT | CREATE_UNICODE_ENVIRONMENT,
                env.as_ptr() as *const c_void,
                dir.as_ptr(),
                &si.StartupInfo,
                &mut pi,
            ))
        });
        DeleteProcThreadAttributeList(attrs);
        made?;
        CloseHandle(pi.hThread);
        OwnedHandle::from_raw_handle(pi.hProcess as _)
    };
    Ok(PtyChild {
        child: Child::Raw(process),
        tree,
        pty,
        output: out_read,
        input: in_write,
    })
}

// ------------------------------------------------------------------ shells

fn system_dir() -> PathBuf {
    let mut buf = [0u16; 260];
    // SAFETY: the length of the buffer is passed.
    let n = unsafe { GetSystemDirectoryW(buf.as_mut_ptr(), buf.len() as u32) } as usize;
    if n == 0 || n > buf.len() {
        return PathBuf::from(r"C:\Windows\System32");
    }
    PathBuf::from(OsString::from_wide(&buf[..n]))
}

fn registry(
    root: windows_sys::Win32::System::Registry::HKEY,
    key: &str,
    value: &str,
) -> Option<String> {
    let mut buf = [0u16; 1024];
    let mut size = (buf.len() * 2) as u32;
    // SAFETY: the strings end with NUL and the size of the buffer is passed in bytes.
    let rc = unsafe {
        RegGetValueW(
            root,
            wide(key).as_ptr(),
            wide(value).as_ptr(),
            RRF_RT_REG_SZ,
            null_mut(),
            buf.as_mut_ptr() as *mut c_void,
            &mut size,
        )
    };
    (rc == NO_ERROR).then(|| {
        let n = (size as usize / 2).min(buf.len());
        String::from_utf16_lossy(&buf[..n])
            .trim_end_matches('\0')
            .to_string()
    })
}

/// Git for Windows' bash: from its registry entry, else next to `git` on PATH.
fn git_bash() -> Option<PathBuf> {
    let from_registry = [HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE]
        .into_iter()
        .filter_map(|r| registry(r, r"SOFTWARE\GitForWindows", "InstallPath"))
        .map(PathBuf::from);
    let from_path = which("git").and_then(|g| {
        // …\Git\cmd\git.exe or …\Git\mingw64\bin\git.exe
        g.ancestors()
            .skip(2)
            .take(2)
            .find(|d| d.join(r"bin\bash.exe").is_file())
            .map(Path::to_path_buf)
    });
    from_registry
        .chain(from_path)
        .map(|d| d.join(r"bin\bash.exe"))
        .find(|p| p.is_absolute() && p.is_file())
}

pub fn shells() -> Vec<Shell> {
    let sys = system_dir();
    let mut out = Vec::new();
    let mut add = |id: &str, label: &str, program: Option<PathBuf>, args: &[&str]| {
        if let Some(program) = program.filter(|p| p.is_file()) {
            out.push(Shell {
                id: id.into(),
                label: label.into(),
                program,
                args: args.iter().map(|a| a.to_string()).collect(),
            });
        }
    };
    add("pwsh", "PowerShell", which("pwsh"), &["-NoLogo"]);
    add(
        "powershell",
        "Windows PowerShell",
        Some(sys.join(r"WindowsPowerShell\v1.0\powershell.exe")),
        &["-NoLogo"],
    );
    add("cmd", "Command Prompt", Some(sys.join("cmd.exe")), &[]);
    add("git-bash", "Git Bash", git_bash(), &["--login", "-i"]);
    // wsl.exe exists without a distribution and would then offer to install one
    let has_distribution = registry(
        HKEY_CURRENT_USER,
        r"Software\Microsoft\Windows\CurrentVersion\Lxss",
        "DefaultDistribution",
    )
    .is_some_and(|v| !v.is_empty());
    if has_distribution {
        add("wsl", "WSL", Some(sys.join("wsl.exe")), &[]);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quoting_follows_the_c_runtime() {
        assert_eq!(quote("-i"), "-i");
        assert_eq!(
            quote(r"C:\Program Files\a.exe"),
            r#""C:\Program Files\a.exe""#
        );
        assert_eq!(quote(r#"a "b\"#), r#""a \"b\\""#);
        assert_eq!(quote(""), "\"\"");
    }

    #[test]
    fn environment_block_is_sorted_and_terminated() {
        let e = |k: &str, v: &str| (OsString::from(k), OsString::from(v));
        let b = env_block(&[e("b", "2"), e("A", "1")]);
        assert_eq!(String::from_utf16_lossy(&b), "A=1\0b=2\0\0");
        assert_eq!(env_block(&[]), [0, 0]);
    }
}
