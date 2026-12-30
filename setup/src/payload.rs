//! The installer inside this program. scripts/setup-wrap.mjs appends it and fills in the block below.

use std::fs::File;
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::path::Path;
use windows::Win32::Security::Cryptography::{
    BCryptCreateHash, BCryptDestroyHash, BCryptFinishHash, BCryptGenRandom, BCryptHashData, BCRYPT_HASH_HANDLE,
    BCRYPT_SHA256_ALG_HANDLE, BCRYPT_USE_SYSTEM_PREFERRED_RNG,
};

/// 16 bytes mark, start, length (8 bytes each, little endian), SHA-256, installed size in KB, version (32 bytes).
#[used]
static BLOCK: [u8; 128] = {
    let mark = b"OPENFINI-PAYLOAD";
    let mut b = [0; 128];
    let mut i = 0;
    while i < mark.len() {
        b[i] = mark[i];
        i += 1;
    }
    b
};

#[derive(Clone, Debug)]
pub struct Payload {
    pub start: u64,
    pub length: u64,
    pub sha256: [u8; 32],
    /// bytes on the disk after the installation
    pub installed: u64,
    pub version: String,
}

/// What this program carries; None for the copy that only removes the app.
pub fn find() -> Option<Payload> {
    // the file on the disk was changed after the compiler saw it, so it must not reason about the content
    parse(&std::hint::black_box(unsafe { std::ptr::read_volatile(&BLOCK) }))
}

fn parse(b: &[u8; 128]) -> Option<Payload> {
    let number = |i: usize| u64::from_le_bytes(b[i..i + 8].try_into().unwrap());
    let version = std::str::from_utf8(&b[72..104]).ok()?.trim_end_matches('\0').to_string();
    (number(24) > 0).then(|| Payload { start: number(16), length: number(24), sha256: b[32..64].try_into().unwrap(), installed: number(64) * 1024, version })
}

/// A name nobody can guess.
pub fn random_name() -> io::Result<String> {
    let mut b = [0; 12];
    unsafe { BCryptGenRandom(None, &mut b, BCRYPT_USE_SYSTEM_PREFERRED_RNG) }.ok()?;
    Ok(b.iter().map(|v| format!("{v:02x}")).collect())
}

/// SHA-256 by Windows.
struct Hash(BCRYPT_HASH_HANDLE);
impl Hash {
    fn new() -> io::Result<Self> {
        let mut h = BCRYPT_HASH_HANDLE::default();
        unsafe { BCryptCreateHash(BCRYPT_SHA256_ALG_HANDLE, &mut h, None, None, 0) }.ok()?;
        Ok(Self(h))
    }
    fn add(&mut self, data: &[u8]) -> io::Result<()> {
        Ok(unsafe { BCryptHashData(self.0, data, 0) }.ok()?)
    }
    fn end(self) -> io::Result<[u8; 32]> {
        let mut out = [0; 32];
        unsafe { BCryptFinishHash(self.0, &mut out, 0) }.ok()?;
        Ok(out)
    }
}
impl Drop for Hash {
    fn drop(&mut self) {
        let _ = unsafe { BCryptDestroyHash(self.0) };
    }
}

#[derive(Debug)]
pub enum Fault {
    /// the download is not complete or was changed
    Damaged,
    Canceled,
    Disk(io::Error),
}
impl From<io::Error> for Fault {
    fn from(e: io::Error) -> Self {
        Fault::Disk(e)
    }
}

/// Copies the installer out and compares it with its checksum. `told` gets how much is done and says whether to go on.
pub fn unpack(p: &Payload, program: &Path, to: &Path, mut told: impl FnMut(f32) -> bool) -> Result<(), Fault> {
    let mut from = File::open(program)?;
    from.seek(SeekFrom::Start(p.start))?;
    let mut to = std::fs::OpenOptions::new().write(true).create_new(true).open(to)?;
    let mut hash = Hash::new()?;
    let mut part = vec![0; 256 * 1024];
    let mut done = 0;
    while done < p.length {
        let want = part.len().min((p.length - done) as usize);
        match from.read(&mut part[..want])? {
            0 => return Err(Fault::Damaged),
            n => {
                hash.add(&part[..n])?;
                to.write_all(&part[..n])?;
                done += n as u64;
            }
        }
        if !told(done as f32 / p.length as f32) {
            return Err(Fault::Canceled);
        }
    }
    if hash.end()? != p.sha256 {
        return Err(Fault::Damaged);
    }
    Ok(())
}

/// Is this open file really the installer?
pub fn same(p: &Payload, file: &mut File) -> io::Result<bool> {
    let mut hash = Hash::new()?;
    let mut part = vec![0; 256 * 1024];
    loop {
        match file.read(&mut part)? {
            0 => return Ok(hash.end()? == p.sha256),
            n => hash.add(&part[..n])?,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unpacks_and_notices_damage() {
        let dir = std::env::temp_dir().join(format!("openfini-setup-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let program = dir.join("program");
        std::fs::write(&program, b"headabc").unwrap();
        // SHA-256 of "abc" (FIPS 180-2)
        let mut sha256 = [0; 32];
        for (i, h) in "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad".as_bytes().chunks(2).enumerate() {
            sha256[i] = u8::from_str_radix(std::str::from_utf8(h).unwrap(), 16).unwrap();
        }
        let good = Payload { start: 4, length: 3, sha256, installed: 0, version: String::new() };
        unpack(&good, &program, &dir.join("good"), |_| true).unwrap();
        assert_eq!(std::fs::read(dir.join("good")).unwrap(), b"abc");
        let long = Payload { length: 4, ..good.clone() };
        assert!(matches!(unpack(&long, &program, &dir.join("long"), |_| true), Err(Fault::Damaged)));
        let other = Payload { start: 3, ..good.clone() };
        assert!(matches!(unpack(&other, &program, &dir.join("other"), |_| true), Err(Fault::Damaged)));
        assert!(matches!(unpack(&good, &program, &dir.join("stop"), |_| false), Err(Fault::Canceled)));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn an_empty_block_has_no_installer() {
        assert!(find().is_none());
        let mut b = BLOCK;
        b[16] = 200;
        b[24] = 5;
        b[64] = 3;
        b[72..77].copy_from_slice(b"1.4.0");
        let p = parse(&b).unwrap();
        assert_eq!((p.start, p.length, p.installed, p.version.as_str()), (200, 5, 3072, "1.4.0"));
    }
}
