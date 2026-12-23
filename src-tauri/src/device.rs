//! What this computer can run (docs/local-models.md): memory, graphics memory, processor features and free disk space.
//! The values stay on the device: they are shown in the settings and choose a local model, and are sent nowhere.
//! Only the operating system is asked; no program is started and no graphics driver is loaded.

use std::path::Path;

use serde::Serialize;

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
pub struct Gpu {
    pub name: String,
    /// Memory of its own in bytes; None when the system does not tell.
    pub memory: Option<u64>,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Device {
    pub os: &'static str,
    pub arch: &'static str,
    pub cores: usize,
    pub memory: u64,
    pub memory_free: u64,
    pub gpus: Vec<Gpu>,
    /// The graphics chip works in the main memory at full speed (Apple silicon).
    pub unified: bool,
    /// The Vulkan loader is installed, so the engine can use the graphics chip.
    pub vulkan: bool,
    pub features: Vec<&'static str>,
}

impl Device {
    /// A graphics chip that is expected to beat the processor: one with memory of its own, or Apple silicon. Chips that
    /// share the main memory were about as fast as the processor and started slower (docs/adr/0042-local-models.md).
    pub fn fast_graphics(&self) -> bool {
        // some report a small part of the main memory as their own; Linux names NVIDIA cards without their memory
        let own = |g: &Gpu| match g.memory {
            Some(n) => n >= 3_000_000_000,
            None => g.name.to_uppercase().contains("NVIDIA"),
        };
        self.unified || self.gpus.iter().any(own)
    }
}

pub fn device() -> Device {
    let (memory, memory_free) = os::memory();
    Device {
        os: std::env::consts::OS,
        arch: std::env::consts::ARCH,
        cores: std::thread::available_parallelism().map_or(1, usize::from),
        memory,
        memory_free,
        gpus: os::gpus(),
        unified: cfg!(all(target_os = "macos", target_arch = "aarch64")),
        vulkan: os::vulkan(),
        features: features(),
    }
}

#[cfg(target_arch = "x86_64")]
fn features() -> Vec<&'static str> {
    let mut v = Vec::new();
    if is_x86_feature_detected!("avx2") {
        v.push("AVX2");
    }
    if is_x86_feature_detected!("avx512f") {
        v.push("AVX-512");
    }
    v
}
#[cfg(target_arch = "aarch64")]
fn features() -> Vec<&'static str> {
    let mut v = vec!["NEON"];
    if std::arch::is_aarch64_feature_detected!("dotprod") {
        v.push("DotProd");
    }
    if std::arch::is_aarch64_feature_detected!("i8mm") {
        v.push("I8MM");
    }
    v
}
#[cfg(not(any(target_arch = "x86_64", target_arch = "aarch64")))]
fn features() -> Vec<&'static str> {
    Vec::new()
}

/// Bytes this user can still write to the drive of `path` (its closest existing folder); None when unknown.
pub fn free_space(path: &Path) -> Option<u64> {
    path.ancestors().find(|p| p.is_dir()).and_then(os::free)
}

#[cfg(windows)]
mod os {
    use super::Gpu;
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use std::path::Path;
    use std::ptr::null_mut;
    use windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
    use windows_sys::Win32::System::Registry::{
        RegGetValueW, HKEY_LOCAL_MACHINE, RRF_RT_REG_BINARY, RRF_RT_REG_QWORD, RRF_RT_REG_SZ,
    };
    use windows_sys::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};

    /// The class of display adapters; every adapter has a numbered key below it.
    const ADAPTERS: &str =
        r"SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}";

    fn wide(s: impl AsRef<OsStr>) -> Vec<u16> {
        s.as_ref().encode_wide().chain(Some(0)).collect()
    }

    pub fn memory() -> (u64, u64) {
        // SAFETY: a plain structure of numbers whose size field is set as the call requires.
        unsafe {
            let mut m: MEMORYSTATUSEX = std::mem::zeroed();
            m.dwLength = std::mem::size_of::<MEMORYSTATUSEX>() as u32;
            if GlobalMemoryStatusEx(&mut m) == 0 {
                return (0, 0);
            }
            (m.ullTotalPhys, m.ullAvailPhys)
        }
    }

    pub fn free(dir: &Path) -> Option<u64> {
        let mut n = 0u64;
        // SAFETY: the path ends with NUL and `n` outlives the call; the other results are not wanted.
        let ok = unsafe { GetDiskFreeSpaceExW(wide(dir).as_ptr(), &mut n, null_mut(), null_mut()) };
        (ok != 0).then_some(n)
    }

    fn value(key: &str, name: &str, kind: u32) -> Option<Vec<u8>> {
        let mut buf = vec![0u8; 512];
        let mut size = buf.len() as u32;
        // SAFETY: the strings end with NUL and the size of the buffer is passed in bytes.
        let rc = unsafe {
            RegGetValueW(
                HKEY_LOCAL_MACHINE,
                wide(key).as_ptr(),
                wide(name).as_ptr(),
                kind,
                null_mut(),
                buf.as_mut_ptr().cast(),
                &mut size,
            )
        };
        buf.truncate(size as usize);
        (rc == 0).then_some(buf)
    }

    pub fn gpus() -> Vec<Gpu> {
        let mut out: Vec<Gpu> = Vec::new();
        for i in 0..16 {
            let key = format!(r"{ADAPTERS}\{i:04}");
            let Some(name) = value(&key, "DriverDesc", RRF_RT_REG_SZ) else {
                continue;
            };
            let name: Vec<u16> = name
                .as_chunks::<2>()
                .0
                .iter()
                .map(|c| u16::from_le_bytes(*c))
                .take_while(|c| *c != 0)
                .collect();
            let memory = value(
                &key,
                "HardwareInformation.qwMemorySize",
                RRF_RT_REG_QWORD | RRF_RT_REG_BINARY,
            )
            .and_then(|b| {
                b.get(..8)
                    .map(|b| u64::from_le_bytes(b.try_into().unwrap()))
            })
            .filter(|n| *n > 0);
            let g = Gpu {
                name: String::from_utf16_lossy(&name),
                memory,
            };
            // remote desktop and virtual display drivers are no graphics chips
            if !g.name.starts_with("Microsoft ") && !out.contains(&g) {
                out.push(g);
            }
        }
        out
    }

    pub fn vulkan() -> bool {
        std::env::var_os("SystemRoot").is_some_and(|r| {
            Path::new(&r)
                .join("System32")
                .join("vulkan-1.dll")
                .is_file()
        })
    }
}

#[cfg(unix)]
mod os {
    use super::Gpu;
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;
    use std::path::Path;

    #[allow(clippy::unnecessary_cast)] // the field types differ between Linux and macOS
    pub fn free(dir: &Path) -> Option<u64> {
        let c = CString::new(dir.as_os_str().as_bytes()).ok()?;
        // SAFETY: a C string and a zeroed structure the call fills.
        unsafe {
            let mut s: libc::statvfs = std::mem::zeroed();
            (libc::statvfs(c.as_ptr(), &mut s) == 0).then(|| s.f_bavail as u64 * s.f_frsize as u64)
        }
    }

    #[cfg(target_os = "macos")]
    fn sysctl(name: &str, buf: &mut [u8]) -> Option<usize> {
        let name = CString::new(name).ok()?;
        let mut len = buf.len();
        // SAFETY: the buffer and its length belong together; nothing is written to the system.
        let rc = unsafe {
            libc::sysctlbyname(
                name.as_ptr(),
                buf.as_mut_ptr().cast(),
                &mut len,
                std::ptr::null_mut(),
                0,
            )
        };
        (rc == 0).then_some(len)
    }

    #[cfg(target_os = "macos")]
    pub fn memory() -> (u64, u64) {
        let mut b = [0u8; 8];
        if sysctl("hw.memsize", &mut b) != Some(8) {
            return (0, 0);
        }
        let total = u64::from_ne_bytes(b);
        // the share of memory the system calls available, in percent
        let mut l = [0u8; 4];
        let level = match sysctl("kern.memorystatus_level", &mut l) {
            Some(4) => u64::from(u32::from_ne_bytes(l)).min(100),
            _ => 50,
        };
        (total, total / 100 * level)
    }

    #[cfg(target_os = "macos")]
    pub fn gpus() -> Vec<Gpu> {
        let mut b = [0u8; 128];
        let Some(n) = sysctl("machdep.cpu.brand_string", &mut b) else {
            return Vec::new();
        };
        let name = String::from_utf8_lossy(&b[..n])
            .trim_end_matches('\0')
            .to_string();
        vec![Gpu { name, memory: None }]
    }

    #[cfg(target_os = "macos")]
    pub fn vulkan() -> bool {
        false
    }

    #[cfg(not(target_os = "macos"))]
    pub fn memory() -> (u64, u64) {
        super::meminfo(&std::fs::read_to_string("/proc/meminfo").unwrap_or_default())
    }

    /// AMD tells its memory in sysfs; other drivers only their presence, so their memory stays unknown.
    #[cfg(not(target_os = "macos"))]
    pub fn gpus() -> Vec<Gpu> {
        let read = |p: std::path::PathBuf| std::fs::read_to_string(p).ok();
        let mut out = Vec::new();
        for i in 0..8 {
            let dir = Path::new("/sys/class/drm").join(format!("card{i}/device"));
            let Some(vendor) = read(dir.join("vendor")) else {
                continue;
            };
            let name = match vendor.trim() {
                "0x1002" => "AMD",
                "0x10de" => "NVIDIA",
                "0x8086" => "Intel",
                other => other,
            };
            out.push(Gpu {
                name: name.to_string(),
                memory: read(dir.join("mem_info_vram_total"))
                    .and_then(|s| s.trim().parse().ok())
                    .filter(|n| *n > 0),
            });
        }
        out
    }

    #[cfg(not(target_os = "macos"))]
    pub fn vulkan() -> bool {
        let multi = format!("/usr/lib/{}-linux-gnu", std::env::consts::ARCH);
        [multi.as_str(), "/usr/lib64", "/usr/lib"]
            .iter()
            .any(|d| Path::new(d).join("libvulkan.so.1").exists())
    }
}

/// Total and available bytes from `/proc/meminfo`.
#[cfg(any(all(unix, not(target_os = "macos")), test))]
fn meminfo(text: &str) -> (u64, u64) {
    let get = |name: &str| {
        text.lines()
            .find_map(|l| l.strip_prefix(name)?.strip_prefix(':'))
            .and_then(|v| v.split_whitespace().next()?.parse::<u64>().ok())
            .map_or(0, |kb| kb * 1024)
    };
    (get("MemTotal"), get("MemAvailable"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn this_computer_has_memory_and_space() {
        let d = device();
        assert!(d.memory > 256 << 20, "{d:?}");
        assert!(d.memory_free > 0 && d.memory_free <= d.memory, "{d:?}");
        assert!(d.cores >= 1);
        assert!(free_space(&std::env::temp_dir().join("not/there/yet")).unwrap() > 0);
    }

    #[test]
    fn chips_with_shared_memory_are_not_expected_to_be_faster() {
        let fast = |name: &str, memory: Option<u64>| {
            let gpus = vec![Gpu {
                name: name.into(),
                memory,
            }];
            Device {
                gpus,
                ..Device::default()
            }
            .fast_graphics()
        };
        assert!(!fast("Qualcomm(R) Adreno(TM) X1-85 GPU", None));
        assert!(!fast("Intel(R) Iris(R) Xe Graphics", Some(1 << 30)));
        assert!(fast("Card", Some(8 << 30)) && fast("NVIDIA", None));
        assert!(!Device::default().fast_graphics());
        let apple = Device {
            unified: true,
            ..Device::default()
        };
        assert!(apple.fast_graphics());
    }

    #[test]
    fn linux_memory() {
        let t = "MemTotal:       16000 kB\nMemFree:          100 kB\nMemAvailable:    8000 kB\n";
        assert_eq!(meminfo(t), (16000 * 1024, 8000 * 1024));
        assert_eq!(meminfo(""), (0, 0));
    }
}
