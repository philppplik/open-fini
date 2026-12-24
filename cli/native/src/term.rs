//! Terminals: whether a stream is one, its width, single key presses for the interactive mode, Ctrl+C, and (on
//! Windows) escape sequences for colors.

use std::io::IsTerminal;
use std::sync::Mutex;

pub fn is_tty(fd: i32) -> bool {
    match fd {
        0 => std::io::stdin().is_terminal(),
        1 => std::io::stdout().is_terminal(),
        2 => std::io::stderr().is_terminal(),
        _ => false,
    }
}

#[cfg(windows)]
mod sys {
    use super::*;
    use windows_sys::Win32::Foundation::HANDLE;
    use windows_sys::Win32::System::Console::*;

    /// The input mode to go back to while keys are read one by one.
    static SAVED: Mutex<Option<u32>> = Mutex::new(None);

    fn handle(which: STD_HANDLE) -> HANDLE {
        // SAFETY: takes no pointers.
        unsafe { GetStdHandle(which) }
    }

    unsafe extern "system" fn on_ctrl(_: u32) -> windows_sys::core::BOOL {
        super::set_raw(false);
        std::process::exit(130);
    }

    pub fn init() {
        // SAFETY: plain console calls; they fail harmlessly when a stream is not a console.
        unsafe {
            for h in [STD_OUTPUT_HANDLE, STD_ERROR_HANDLE] {
                let mut mode = 0;
                if GetConsoleMode(handle(h), &mut mode) != 0 {
                    SetConsoleMode(handle(h), mode | ENABLE_VIRTUAL_TERMINAL_PROCESSING);
                }
            }
            SetConsoleCtrlHandler(Some(on_ctrl), 1);
        }
    }

    pub fn set_raw(on: bool) {
        let mut saved = SAVED.lock().unwrap_or_else(|e| e.into_inner());
        let h = handle(STD_INPUT_HANDLE);
        // SAFETY: `mode` outlives the call.
        unsafe {
            if on && saved.is_none() {
                let mut mode = 0;
                if GetConsoleMode(h, &mut mode) != 0 {
                    *saved = Some(mode);
                    let off = ENABLE_LINE_INPUT | ENABLE_ECHO_INPUT | ENABLE_PROCESSED_INPUT;
                    SetConsoleMode(h, (mode & !off) | ENABLE_VIRTUAL_TERMINAL_INPUT);
                }
            } else if !on {
                if let Some(mode) = saved.take() {
                    SetConsoleMode(h, mode);
                }
            }
        }
    }

    pub fn columns() -> Option<u32> {
        // SAFETY: a zeroed structure is valid for this output parameter.
        unsafe {
            let mut info: CONSOLE_SCREEN_BUFFER_INFO = std::mem::zeroed();
            (GetConsoleScreenBufferInfo(handle(STD_OUTPUT_HANDLE), &mut info) != 0)
                .then(|| (info.srWindow.Right - info.srWindow.Left + 1).max(1) as u32)
        }
    }
}

#[cfg(unix)]
mod sys {
    use super::*;

    static SAVED: Mutex<Option<libc::termios>> = Mutex::new(None);

    // Ctrl+C ends the program through the default signal action, which shells report as exit code 130.
    pub fn init() {}

    pub fn set_raw(on: bool) {
        let mut saved = SAVED.lock().unwrap_or_else(|e| e.into_inner());
        // SAFETY: a zeroed termios is only used after tcgetattr filled it.
        unsafe {
            if on && saved.is_none() {
                let mut t: libc::termios = std::mem::zeroed();
                if libc::tcgetattr(0, &mut t) == 0 {
                    *saved = Some(t);
                    // output processing stays on, so "\n" still returns the carriage
                    t.c_lflag &= !(libc::ICANON | libc::ECHO | libc::ISIG | libc::IEXTEN);
                    t.c_iflag &= !(libc::ICRNL | libc::IXON);
                    t.c_cc[libc::VMIN] = 1;
                    t.c_cc[libc::VTIME] = 0;
                    libc::tcsetattr(0, libc::TCSADRAIN, &t);
                }
            } else if !on {
                if let Some(t) = saved.take() {
                    libc::tcsetattr(0, libc::TCSADRAIN, &t);
                }
            }
        }
    }

    pub fn columns() -> Option<u32> {
        // SAFETY: a zeroed winsize is valid for this output parameter.
        unsafe {
            let mut w: libc::winsize = std::mem::zeroed();
            (libc::ioctl(1, libc::TIOCGWINSZ, &mut w) == 0 && w.ws_col > 0)
                .then_some(w.ws_col as u32)
        }
    }
}

pub use sys::{columns, init, set_raw};

/// Does a process with this id run? Asks only, changes nothing.
pub fn alive(pid: u32) -> bool {
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::Foundation::{
            CloseHandle, GetLastError, ERROR_ACCESS_DENIED, STILL_ACTIVE,
        };
        use windows_sys::Win32::System::Threading::{
            GetExitCodeProcess, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION,
        };
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if process.is_null() {
            return GetLastError() == ERROR_ACCESS_DENIED; // it runs for another user
        }
        let mut code = 0;
        let known = GetExitCodeProcess(process, &mut code) != 0;
        CloseHandle(process);
        !known || code == STILL_ACTIVE as u32
    }
    #[cfg(unix)]
    {
        let Ok(pid) = libc::pid_t::try_from(pid) else {
            return false;
        };
        pid > 0
            && (unsafe { libc::kill(pid, 0) } == 0
                || std::io::Error::last_os_error().raw_os_error() == Some(libc::EPERM))
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn knows_whether_a_process_runs() {
        assert!(super::alive(std::process::id()));
        assert!(!super::alive(0x7fff_fff0));
    }
}
