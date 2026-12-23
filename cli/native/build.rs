//! Finds the bundle that scripts/ofini-bin.mjs wrote. Without it (a plain `cargo check`, `cargo test`) an empty
//! archive is embedded, so the Rust code builds and tests on its own; such a program says that it is incomplete.
use std::{env, fs, path::PathBuf};

fn main() {
    let made = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap()).join("gen/bundle.bin");
    println!("cargo:rerun-if-changed=gen/bundle.bin");
    println!("cargo:rerun-if-changed=build.rs");
    let path = if made.is_file() {
        made
    } else {
        let empty = PathBuf::from(env::var("OUT_DIR").unwrap()).join("empty.bin");
        fs::write(&empty, 0u32.to_le_bytes()).unwrap();
        empty
    };
    println!("cargo:rustc-env=OFINI_BUNDLE={}", path.display());
}
