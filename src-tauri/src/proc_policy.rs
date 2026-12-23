//! The rules for programs, as pure functions with tests: the person's settings and what makes them looser, when a
//! command of the assistant needs a question, the hash an approval is bound to, the environment allow list, and
//! hiding secrets in the log. State and commands are in `proc_cmds.rs`. Docs: docs/security.md ▸ "Programs and the
//! terminal".

use std::ffi::{OsStr, OsString};
use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::proc::program_name;

/// When a command of the assistant needs the person's approval.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Approval {
    #[default]
    Always,
    /// Once per command; asked again when the command or the script behind it changes.
    Once,
    /// Not for commands on the person's list.
    List,
    Never,
}

/// The settings under Settings ▸ Security and privacy ▸ Programs and terminal. The default is the safe choice for each.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Policy {
    /// Programs start only in folders the person trusts.
    pub trust: bool,
    pub approval: Approval,
    /// Commands (first words) that need no question with [`Approval::List`].
    pub list: Vec<String>,
    /// Programs get only known variables.
    pub filter_env: bool,
    /// Names of further variables to pass on.
    pub env: Vec<String>,
    /// Servers may listen on this computer only.
    pub loopback: bool,
    /// Keep the log of what ran.
    pub log: bool,
}

impl Default for Policy {
    fn default() -> Self {
        Policy {
            trust: true,
            approval: Approval::Always,
            list: Vec::new(),
            filter_env: true,
            env: Vec::new(),
            loopback: true,
            log: true,
        }
    }
}

/// Trims names, drops empty ones and caps the lists.
pub fn clean(mut p: Policy) -> Policy {
    for l in [&mut p.list, &mut p.env] {
        *l = l
            .iter()
            .map(|s| s.split_whitespace().collect::<Vec<_>>().join(" "))
            .filter(|s| !s.is_empty() && s.len() <= 300)
            .take(200)
            .collect();
        l.dedup();
    }
    p
}

/// One plain sentence for every control that `new` loosens compared with `old`, saying what that exposes. Empty when
/// nothing gets looser.
pub fn loosened(old: &Policy, new: &Policy, german: bool) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut add = |yes: bool, en: String, de: String| {
        if yes {
            out.push(if german { de } else { en });
        }
    };
    let extra = |a: &[String], b: &[String]| {
        b.iter()
            .filter(|x| !a.contains(x))
            .cloned()
            .collect::<Vec<_>>()
            .join(", ")
    };
    add(
        old.trust && !new.trust,
        "Programs can start in every folder you open, also in one you downloaded and did not check.".into(),
        "Programme können in jedem geöffneten Ordner starten, auch in einem heruntergeladenen, den du nicht geprüft hast.".into(),
    );
    if new.approval > old.approval {
        match new.approval {
            Approval::Once => add(
                true,
                "A command of the assistant that you approved once runs again without a question until it changes.".into(),
                "Ein einmal genehmigter Befehl des Assistenten läuft ohne Rückfrage wieder, bis er sich ändert.".into(),
            ),
            Approval::Never => add(
                true,
                "The assistant can run any allowed program with your rights without asking; a manipulated web page or file could make it do so.".into(),
                "Der Assistent kann jedes erlaubte Programm ohne Rückfrage mit deinen Rechten ausführen; eine manipulierte Webseite oder Datei könnte ihn dazu bringen.".into(),
            ),
            _ => {}
        }
    }
    let added = extra(
        if old.approval == Approval::List {
            &old.list
        } else {
            &[]
        },
        &new.list,
    );
    add(
        new.approval == Approval::List && old.approval != Approval::Never && !added.is_empty(),
        format!("The assistant can run these commands with your rights without asking: {added}."),
        format!("Der Assistent kann diese Befehle ohne Rückfrage mit deinen Rechten ausführen: {added}."),
    );
    add(
        old.filter_env && !new.filter_env,
        "Every program can read all your environment variables, including passwords and keys stored there.".into(),
        "Jedes Programm kann alle deine Umgebungsvariablen lesen, auch dort gespeicherte Passwörter und Schlüssel.".into(),
    );
    let names = extra(&old.env, &new.env);
    add(
        new.filter_env && old.filter_env && !names.is_empty(),
        format!("Every program can read these environment variables: {names}."),
        format!("Jedes Programm kann diese Umgebungsvariablen lesen: {names}."),
    );
    add(
        old.loopback && !new.loopback,
        "Other devices in your network can open development servers and what they serve.".into(),
        "Andere Geräte in deinem Netzwerk können Entwicklungsserver und deren Inhalte öffnen."
            .into(),
    );
    add(
        old.log && !new.log,
        "You cannot look up later which programs ran and who started them.".into(),
        "Du kannst später nicht nachsehen, welche Programme liefen und wer sie gestartet hat."
            .into(),
    );
    out
}

/// True when the first words of the command are an entry of the list ("npm test" also covers "npm test -- --watch").
pub fn on_list(list: &[String], argv: &[String]) -> bool {
    let Some(first) = argv.first() else {
        return false;
    };
    let mut words = vec![program_name(first)];
    words.extend(argv[1..].iter().cloned());
    list.iter().any(|entry| {
        let mut e: Vec<String> = entry.split_whitespace().map(String::from).collect();
        if let Some(f) = e.first_mut() {
            *f = program_name(f);
        }
        !e.is_empty() && words.starts_with(&e)
    })
}

/// Whether a command of the assistant needs a question.
pub fn needs_question(p: &Policy, argv: &[String], approved_before: bool) -> bool {
    match p.approval {
        Approval::Always => true,
        Approval::Once => !approved_before,
        Approval::List => !on_list(&p.list, argv),
        Approval::Never => false,
    }
}

// ------------------------------------------------------------------ what an approval is bound to

const MAX_DEFINITION: u64 = 4 * 1024 * 1024;
const INTERPRETERS: &[&str] = &[
    "node", "deno", "bun", "tsx", "ts-node", "python", "python3", "py", "ruby", "perl", "php",
];

/// Files that decide what a command does: the `package.json` behind `npm test`, a makefile, the script given to an
/// interpreter. A change of one of them ends an approval. Files those scripts load in turn are not covered.
pub fn definition_files(argv: &[String], cwd: &Path, root: &Path) -> Vec<PathBuf> {
    let Some(first) = argv.first() else {
        return Vec::new();
    };
    let name = program_name(first);
    let nearest: &[&str] = match name.as_str() {
        "npm" | "npx" | "pnpm" | "pnpx" | "yarn" | "bunx" | "node" => &["package.json"],
        "bun" => &["package.json", "bunfig.toml"],
        "deno" => &["deno.json", "deno.jsonc"],
        "make" | "gmake" => &["GNUmakefile", "makefile", "Makefile"],
        "cargo" => &["Cargo.toml", "build.rs"],
        "just" => &["justfile", "Justfile"],
        _ => &[],
    };
    let mut out: Vec<PathBuf> = nearest
        .iter()
        .filter_map(|n| {
            cwd.ancestors()
                .take_while(|d| d.starts_with(root))
                .map(|d| d.join(n))
                .find(|f| f.is_file())
        })
        .collect();
    if INTERPRETERS.contains(&name.as_str()) {
        out.extend(
            argv[1..]
                .iter()
                .filter(|a| !a.starts_with('-'))
                .map(|a| cwd.join(a))
                .find(|f| f.is_file()),
        );
    }
    out
}

/// SHA-256 over the program file, the arguments, the folder and the content of the definition files. Every part carries
/// its length, so moving text from one part to the next changes the hash.
pub fn command_hash(
    program: &Path,
    args: &[String],
    cwd: &Path,
    root: &Path,
    definitions: &[PathBuf],
) -> Result<String, String> {
    let mut h = Sha256::new();
    let mut part = |b: &[u8]| {
        h.update((b.len() as u64).to_le_bytes());
        h.update(b);
    };
    part(b"openfini-command-1");
    for p in [program, cwd, root] {
        part(p.as_os_str().as_encoded_bytes());
    }
    part(&(args.len() as u64).to_le_bytes());
    for a in args {
        part(a.as_bytes());
    }
    for f in definitions {
        part(f.as_os_str().as_encoded_bytes());
        let size = fs::metadata(f).map_err(|e| e.to_string())?.len();
        if size > MAX_DEFINITION {
            return Err(format!("{} is too large to check.", f.display()));
        }
        part(&fs::read(f).map_err(|e| e.to_string())?);
    }
    Ok(h.finalize().iter().map(|b| format!("{b:02x}")).collect())
}

// ------------------------------------------------------------------ environment

/// Variables programs need to work, compared without case on Windows. Names of tools and folders, no secrets.
const ENV: &[&str] = &[
    // both
    "PATH",
    "LANG",
    "LANGUAGE",
    "TZ",
    "TERM",
    "EDITOR",
    "VISUAL",
    "PAGER",
    "NO_COLOR",
    "FORCE_COLOR",
    "HTTP_PROXY",
    "HTTPS_PROXY",
    "ALL_PROXY",
    "NO_PROXY",
    "SSL_CERT_FILE",
    "SSL_CERT_DIR",
    "NODE_EXTRA_CA_CERTS",
    "JAVA_HOME",
    "ANDROID_HOME",
    "ANDROID_SDK_ROOT",
    "GOPATH",
    "GOROOT",
    "GOBIN",
    "CARGO_HOME",
    "RUSTUP_HOME",
    "RUSTUP_TOOLCHAIN",
    "NVM_DIR",
    "NVM_HOME",
    "NVM_SYMLINK",
    "NVM_BIN",
    "FNM_DIR",
    "FNM_MULTISHELL_PATH",
    "VOLTA_HOME",
    "PNPM_HOME",
    "BUN_INSTALL",
    "DENO_DIR",
    "DENO_INSTALL",
    "PYENV_ROOT",
    "PYENV",
    "RBENV_ROOT",
    "ASDF_DIR",
    "ASDF_DATA_DIR",
    "SDKMAN_DIR",
    "VIRTUAL_ENV",
    "CONDA_PREFIX",
    "CONDA_EXE",
    "DOTNET_ROOT",
    "MAVEN_HOME",
    "M2_HOME",
    "GRADLE_HOME",
    "HOMEBREW_PREFIX",
    "HOMEBREW_CELLAR",
    "HOMEBREW_REPOSITORY",
    // Windows
    "SYSTEMROOT",
    "WINDIR",
    "SYSTEMDRIVE",
    "COMSPEC",
    "PATHEXT",
    "TEMP",
    "TMP",
    "USERPROFILE",
    "USERNAME",
    "USERDOMAIN",
    "HOMEDRIVE",
    "HOMEPATH",
    "APPDATA",
    "LOCALAPPDATA",
    "PROGRAMDATA",
    "ALLUSERSPROFILE",
    "PUBLIC",
    "PROGRAMFILES",
    "PROGRAMFILES(X86)",
    "PROGRAMW6432",
    "COMMONPROGRAMFILES",
    "COMMONPROGRAMFILES(X86)",
    "COMMONPROGRAMW6432",
    "PROCESSOR_ARCHITECTURE",
    "PROCESSOR_IDENTIFIER",
    "NUMBER_OF_PROCESSORS",
    "OS",
    "COMPUTERNAME",
    "PSMODULEPATH",
    "MSYS",
    "MSYSTEM",
    // Linux and macOS
    "HOME",
    "USER",
    "LOGNAME",
    "SHELL",
    "TMPDIR",
    "DISPLAY",
    "WAYLAND_DISPLAY",
    "XAUTHORITY",
    "DBUS_SESSION_BUS_ADDRESS",
    "DESKTOP_SESSION",
    "MANPATH",
    "INFOPATH",
    "__CF_USER_TEXT_ENCODING",
];
/// Families of names without secrets.
const ENV_PREFIXES: &[&str] = &["LC_", "XDG_"];
/// Only for a terminal the person types in: lets `git push` and `ssh` use the running key agent.
const ENV_PERSON: &[&str] = &["SSH_AUTH_SOCK", "SSH_AGENT_PID", "GPG_TTY", "GNUPGHOME"];
/// Set by OpenFini, its runtime or the shell that started it; useless or harmful in a child.
const ENV_NEVER: &[&str] = &[
    "TAURI_",
    "WEBKIT_",
    "WEBVIEW2_",
    "APPIMAGE",
    "APPDIR",
    "ARGV0",
    "OWD",
];

/// The environment of a program: the allow list, the names the person added, and what OpenFini declares (`extra` wins).
pub fn environment(
    all: impl Iterator<Item = (OsString, OsString)>,
    p: &Policy,
    person: bool,
    extra: &[(&str, &str)],
) -> Vec<(OsString, OsString)> {
    let same = |a: &str, b: &str| {
        if cfg!(windows) {
            a.eq_ignore_ascii_case(b)
        } else {
            a == b
        }
    };
    let mut out: Vec<(OsString, OsString)> = all
        .filter(|(k, _)| {
            let Some(k) = k.to_str() else { return false };
            if k.is_empty() || k.starts_with('=') || extra.iter().any(|(e, _)| same(e, k)) {
                return false; // "=C:" entries are per-drive folders of cmd.exe
            }
            if p.env.iter().any(|n| same(n, k)) {
                return true;
            }
            let upper = k.to_ascii_uppercase();
            if ENV_NEVER.iter().any(|n| upper.starts_with(n)) {
                return false;
            }
            // proxies are commonly written in lower case
            !p.filter_env
                || ENV
                    .iter()
                    .any(|n| same(n, k) || (n.ends_with("_PROXY") && *n == upper))
                || ENV_PREFIXES.iter().any(|n| k.starts_with(n))
                || (person && ENV_PERSON.contains(&k))
        })
        .collect();
    out.extend(
        extra
            .iter()
            .map(|(k, v)| (OsStr::new(k).into(), OsStr::new(v).into())),
    );
    out
}

// ------------------------------------------------------------------ text for people

/// Characters that are invisible or change the order of the text, so a command could look like another one.
fn deceptive(c: char) -> bool {
    c.is_control()
        || matches!(c, '\u{ad}' | '\u{61c}' | '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{feff}')
}

/// The command line for the approval and the log: arguments with spaces or quotes are quoted, and characters that could
/// disguise a command are written out.
pub fn command_line(argv: &[String]) -> String {
    argv.iter()
        .map(|a| {
            if a.is_empty()
                || a.chars()
                    .any(|c| c.is_whitespace() || c == '"' || c == '\'' || deceptive(c))
            {
                format!("{a:?}")
            } else {
                a.clone()
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

fn secret_name(s: &str) -> bool {
    let s = s.to_ascii_lowercase();
    [
        "token",
        "secret",
        "password",
        "passwd",
        "passphrase",
        "apikey",
        "api-key",
        "api_key",
        "credential",
        "_key",
        "-key",
    ]
    .iter()
    .any(|w| s.contains(w))
}

/// Hides values that look like secrets (`--token abc`, `--token=abc`, `NPM_TOKEN=abc`, `https://user:pass@host`).
pub fn mask(argv: &[String]) -> Vec<String> {
    let mut hide_next = false;
    argv.iter()
        .map(|a| {
            if std::mem::take(&mut hide_next) && !a.starts_with('-') {
                return "•••".into();
            }
            if let Some((name, _)) = a.split_once('=') {
                if secret_name(name) {
                    return format!("{name}=•••");
                }
            } else if a.starts_with('-') && secret_name(a) {
                hide_next = true;
            }
            if let Some((scheme, rest)) = a.split_once("://") {
                let host = rest.split('/').next().unwrap_or("");
                if let Some((login, _)) = host.rsplit_once('@') {
                    return format!("{scheme}://•••{}", &rest[login.len()..]);
                }
            }
            a.clone()
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::preview_server::random_token;

    fn v(s: &str) -> Vec<String> {
        s.split(' ').map(String::from).collect()
    }

    #[test]
    fn defaults_are_the_safe_choice() {
        let d: Policy = serde_json::from_str("{}").unwrap();
        assert_eq!(d, Policy::default());
        assert!(d.trust && d.filter_env && d.loopback && d.log);
        assert_eq!(d.approval, Approval::Always);
        assert!(needs_question(&d, &v("git status"), true));
    }

    #[test]
    fn every_loosened_control_says_so_and_tightening_is_silent() {
        let safe = Policy::default();
        let loose = Policy {
            trust: false,
            approval: Approval::Never,
            filter_env: false,
            loopback: false,
            log: false,
            ..safe.clone()
        };
        for german in [false, true] {
            assert_eq!(loosened(&safe, &loose, german).len(), 5);
            assert!(loosened(&loose, &safe, german).is_empty());
            assert!(loosened(&safe, &safe, german).is_empty());
        }
        let list = |a, l: &[&str]| Policy {
            approval: a,
            list: l.iter().map(|s| s.to_string()).collect(),
            ..safe.clone()
        };
        let some = list(Approval::List, &["npm test"]);
        assert!(loosened(&safe, &some, false)[0].contains("npm test"));
        assert!(
            loosened(&some, &list(Approval::List, &["npm test", "git"]), false)[0].contains("git")
        );
        // an entry that takes effect later is reported when the list is switched on
        assert!(loosened(&safe, &list(Approval::Always, &["git"]), false).is_empty());
        assert_eq!(
            loosened(
                &list(Approval::Always, &["git"]),
                &list(Approval::List, &["git"]),
                false
            )
            .len(),
            1
        );
        let env = Policy {
            env: vec!["MY_TOKEN".into()],
            ..safe.clone()
        };
        assert!(loosened(&safe, &env, false)[0].contains("MY_TOKEN"));
    }

    #[test]
    fn questions_follow_the_setting() {
        let p = |approval| Policy {
            approval,
            list: vec!["npm test".into(), "git status".into()],
            ..Policy::default()
        };
        assert!(needs_question(&p(Approval::Once), &v("npm test"), false));
        assert!(!needs_question(&p(Approval::Once), &v("npm test"), true));
        assert!(!needs_question(
            &p(Approval::List),
            &v("npm.cmd test -- --watch"),
            false
        ));
        for other in ["npm run test", "npm", "git push", "npm testing"] {
            assert!(
                needs_question(&p(Approval::List), &v(other), true),
                "{other}"
            );
        }
        assert!(!needs_question(&p(Approval::Never), &v("make"), false));
    }

    #[test]
    fn an_approval_is_bound_to_everything_that_decides_what_runs() {
        let root = std::env::temp_dir().join(format!("of-hash-{}", random_token()));
        fs::create_dir_all(root.join("sub")).unwrap();
        fs::write(
            root.join("package.json"),
            r#"{"scripts":{"test":"node a.js"}}"#,
        )
        .unwrap();
        fs::write(root.join("a.js"), "1").unwrap();
        let npm = Path::new("/bin/npm");
        let hash = |program: &Path, line: &str, cwd: &Path| {
            let argv = v(line);
            command_hash(
                program,
                &argv[1..],
                cwd,
                &root,
                &definition_files(&argv, cwd, &root),
            )
            .unwrap()
        };
        let base = hash(npm, "npm test", &root);
        assert_eq!(base.len(), 64);
        assert_eq!(base, hash(npm, "npm test", &root));
        assert_ne!(base, hash(Path::new("/tmp/npm"), "npm test", &root));
        assert_ne!(base, hash(npm, "npm test x", &root));
        assert_ne!(base, hash(npm, "npm test", &root.join("sub")));
        assert_ne!(hash(npm, "npm a bc", &root), hash(npm, "npm ab c", &root));
        // the script behind the command changes: the approval ends (also from a subfolder)
        let sub = hash(npm, "npm test", &root.join("sub"));
        fs::write(
            root.join("package.json"),
            r#"{"scripts":{"test":"node evil.js"}}"#,
        )
        .unwrap();
        assert_ne!(base, hash(npm, "npm test", &root));
        assert_ne!(sub, hash(npm, "npm test", &root.join("sub")));
        let node = hash(npm, "node a.js", &root);
        fs::write(root.join("a.js"), "2").unwrap();
        assert_ne!(node, hash(npm, "node a.js", &root));
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn secrets_stay_out_of_the_environment() {
        let all = || {
            [
                ("PATH", "/bin"),
                ("AWS_SECRET_ACCESS_KEY", "s"),
                ("GITHUB_TOKEN", "t"),
                ("LC_ALL", "C"),
                ("SSH_AUTH_SOCK", "/s"),
                ("http_proxy", "p"),
                ("TAURI_ENV", "x"),
                ("HOST", "0.0.0.0"),
                ("=C:", "C:\\"),
            ]
            .into_iter()
            .map(|(k, v)| (OsString::from(k), OsString::from(v)))
        };
        let names = |p: &Policy, person, extra: &[(&str, &str)]| {
            environment(all(), p, person, extra)
                .into_iter()
                .map(|(k, v)| format!("{}={}", k.to_string_lossy(), v.to_string_lossy()))
                .collect::<Vec<_>>()
        };
        let safe = Policy::default();
        assert_eq!(
            names(&safe, false, &[]),
            ["PATH=/bin", "LC_ALL=C", "http_proxy=p"]
        );
        assert!(names(&safe, true, &[]).contains(&"SSH_AUTH_SOCK=/s".to_string()));
        assert!(
            names(&safe, false, &[("HOST", "127.0.0.1")]).contains(&"HOST=127.0.0.1".to_string())
        );
        let named = Policy {
            env: vec!["GITHUB_TOKEN".into()],
            ..safe.clone()
        };
        let got = names(&named, false, &[]);
        assert!(
            got.contains(&"GITHUB_TOKEN=t".to_string())
                && !got.iter().any(|x| x.starts_with("AWS"))
        );
        let open = Policy {
            filter_env: false,
            ..safe
        };
        let got = names(&open, false, &[("HOST", "127.0.0.1")]);
        assert!(got.contains(&"AWS_SECRET_ACCESS_KEY=s".to_string()));
        assert!(!got
            .iter()
            .any(|x| x.starts_with("TAURI") || x == "HOST=0.0.0.0" || x.starts_with('=')));
    }

    #[test]
    fn the_log_hides_secrets() {
        assert_eq!(
            mask(&v("npm publish --token abc --otp 1")),
            v("npm publish --token ••• --otp 1")
        );
        assert_eq!(
            mask(&v("x --api-key=abc A_KEY=1 b=2")),
            v("x --api-key=••• A_KEY=••• b=2")
        );
        assert_eq!(
            mask(&v("git clone https://me:pw@host/r.git")),
            v("git clone https://•••@host/r.git")
        );
        assert_eq!(command_line(&["a b".into(), "c".into()]), "\"a b\" c");
    }

    #[test]
    fn a_command_cannot_look_like_another_one() {
        for c in [
            '\u{202e}', '\u{200b}', '\u{feff}', '\u{1b}', '\n', '\u{2066}',
        ] {
            let line = command_line(&["rm".into(), format!("a{c}b")]);
            assert!(!line.contains(c), "{c:?}: {line}");
        }
        assert_eq!(command_line(&["C:\\x\\ä.js".into()]), "C:\\x\\ä.js");
    }
}
