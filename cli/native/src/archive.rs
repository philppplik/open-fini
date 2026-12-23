//! The embedded bundle (scripts/lib/cli-bundle.mjs ▸ packArchive): small files, each packed with raw deflate, so a
//! command unpacks only the modules it uses.

use std::collections::HashMap;
use std::io::Read;

static BUNDLE: &[u8] = include_bytes!(env!("OFINI_BUNDLE"));

pub struct Archive {
    files: HashMap<&'static str, (&'static [u8], usize)>,
}

impl Archive {
    pub fn open() -> Self {
        #[cfg(feature = "external-bundle")]
        if let Some(data) =
            std::env::var_os("OFINI_BUNDLE_FILE").and_then(|f| std::fs::read(f).ok())
        {
            return Self::parse(Box::leak(data.into_boxed_slice())).expect("damaged bundle file");
        }
        Self::parse(BUNDLE).expect("the embedded bundle is damaged")
    }

    fn parse(data: &'static [u8]) -> Option<Self> {
        let mut at = 0usize;
        let mut take = |n: usize| {
            let s = data.get(at..at.checked_add(n)?)?;
            at += n;
            Some(s)
        };
        let u32_of = |b: &[u8]| u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as usize;
        let count = u32_of(take(4)?);
        let mut files = HashMap::with_capacity(count);
        for _ in 0..count {
            let n = take(2)?;
            let name =
                std::str::from_utf8(take(u16::from_le_bytes([n[0], n[1]]) as usize)?).ok()?;
            let packed = u32_of(take(4)?);
            let size = u32_of(take(4)?);
            files.insert(name, (take(packed)?, size));
        }
        Some(Archive { files })
    }

    pub fn is_empty(&self) -> bool {
        self.files.is_empty()
    }

    pub fn read(&self, name: &str) -> Option<Vec<u8>> {
        let (packed, size) = self.files.get(name)?;
        let mut out = Vec::with_capacity(*size);
        flate2::read::DeflateDecoder::new(*packed)
            .read_to_end(&mut out)
            .ok()?;
        Some(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn reads_what_the_bundler_writes() {
        let mut enc = flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::best());
        enc.write_all(b"let a = 1;").unwrap();
        let packed = enc.finish().unwrap();
        let mut data = 1u32.to_le_bytes().to_vec();
        data.extend(4u16.to_le_bytes());
        data.extend(b"a.js");
        data.extend((packed.len() as u32).to_le_bytes());
        data.extend(10u32.to_le_bytes());
        data.extend(&packed);
        let data: &'static [u8] = Box::leak(data.into_boxed_slice());
        let a = Archive::parse(data).unwrap();
        assert_eq!(a.read("a.js").unwrap(), b"let a = 1;");
        assert!(a.read("b.js").is_none());
        assert!(Archive::parse(&data[..data.len() - 1]).is_none());
    }
}
