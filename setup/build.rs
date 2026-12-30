//! Icon, version and manifest of the program.
fn main() {
    println!("cargo:rerun-if-changed=../package.json");
    println!("cargo:rerun-if-changed=setup.manifest");
    // the releases are built with the Microsoft tools; other builds are only for trying and have no icon
    if std::env::var("CARGO_CFG_TARGET_ENV").as_deref() != Ok("msvc") {
        return;
    }
    // The setup is started from the download folder: look for the libraries it is linked with only in System32, not beside
    // the program, where anybody's file could lie. `main` does the same for those that are loaded later.
    println!("cargo:rustc-link-arg-bins=/DEPENDENTLOADFLAG:0x800");
    let package = std::fs::read_to_string("../package.json").expect("package.json");
    let version = package.split("\"version\": \"").nth(1).and_then(|v| v.split('"').next()).expect("version");
    let mut numbers = version.split(['.', '-']).filter_map(|n| n.parse::<u64>().ok());
    let mut next = || numbers.next().unwrap_or(0);
    let number = (next() << 48) | (next() << 32) | (next() << 16) | next();
    let mut r = winresource::WindowsResource::new();
    r.set_icon("../src-tauri/icons/icon.ico").set_manifest_file("setup.manifest");
    r.set("CompanyName", "OpenFini contributors").set("OriginalFilename", "openfini-setup.exe").set("InternalName", "openfini-setup");
    r.set("ProductName", "OpenFini").set("FileDescription", "OpenFini").set("LegalCopyright", "Copyright (c) 2026 OpenFini contributors");
    r.set("ProductVersion", version).set("FileVersion", version);
    r.set_version_info(winresource::VersionInfo::FILEVERSION, number).set_version_info(winresource::VersionInfo::PRODUCTVERSION, number);
    r.compile().expect("the resource compiler of Windows");
}
