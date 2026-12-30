//! What the window shows: the texts of every page and where they stand. Drawing, mouse, keyboard and screen reader all use
//! the same list, so nothing can be seen that cannot be reached.

use crate::draw::{Font, Look, Palette};
use crate::install::{compare, drive, Choices, Found, Left, Problem, Step};
use std::path::PathBuf;

/// Size of the window at 100 %.
pub const W: f32 = 820.0;
pub const H: f32 = 540.0;
/// The card with the texts.
pub const CARD: [f32; 4] = [16.0, 16.0, 428.0, 428.0];
const LEFT: f32 = CARD[0] + 28.0;
const RIGHT: f32 = CARD[2] - 28.0;

#[derive(Clone, PartialEq, Debug)]
pub enum Screen {
    Welcome,
    Working,
    Done,
    Failed(Problem),
    AskRemove,
    Removing,
    Removed,
}

#[derive(Clone)]
pub struct Model {
    pub german: bool,
    pub palette: Palette,
    pub scale: f32,
    pub screen: Screen,
    /// the version inside this program
    pub version: String,
    /// bytes on the disk after the installation
    pub size: u64,
    pub found: Found,
    pub folder: PathBuf,
    pub choices: Choices,
    pub options_open: bool,
    pub app_open: bool,
    /// this copy removes the app instead of installing it
    pub remover: bool,
    pub delete_data: bool,
    pub step: Step,
    /// copied bytes, during `Step::Copy`
    pub copied: u64,
    pub may_cancel: bool,
    pub canceling: bool,
    /// how far the line has come
    pub line: f32,
    pub focus: Id,
    /// show the focus ring only after a key was used
    pub keyboard: bool,
}

/// The number is the name for the screen reader, so it stays the same from page to page.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Id {
    Title = 2,
    Progress = 4,
    Main = 10,
    Second = 11,
    Minimize = 12,
    Close = 13,
    Options = 14,
    License = 15,
    Link = 16,
    Quit = 17,
    Change = 18,
    Folder = 19,
    Assoc = 20,
    OpenWith = 21,
    FolderMenu = 22,
    StartMenu = 23,
    Desktop = 24,
    Terminal = 25,
    DeleteData = 26,
    Text0 = 30,
    Text1 = 31,
    Text2 = 32,
    Text3 = 33,
}
pub const CHECKS: [Id; 6] = [Id::Assoc, Id::OpenWith, Id::FolderMenu, Id::StartMenu, Id::Desktop, Id::Terminal];

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Kind {
    Title,
    Text { dim: bool },
    Main,
    Second,
    Link,
    /// "Options" with its arrow; true: open
    Fold(bool),
    Check(bool),
    Folder,
    Minimize,
    Close,
}
impl Kind {
    pub fn active(self) -> bool {
        !matches!(self, Kind::Title | Kind::Text { .. } | Kind::Folder)
    }
}

#[derive(Clone, Debug)]
pub struct Item {
    pub id: Id,
    pub kind: Kind,
    pub font: Font,
    pub text: String,
    pub at: [f32; 4],
}

/// Megabytes as people read them.
fn mb(bytes: u64) -> u64 {
    (bytes as f64 / 1_048_576.0).round().max(1.0) as u64
}

impl Model {
    fn say(&self, en: &str, de: &str) -> String {
        if self.german { de } else { en }.to_string()
    }
    pub fn updating(&self) -> bool {
        self.found.version.is_some()
    }
    pub fn percent(&self) -> String {
        format!("{} %", (self.line * 100.0).floor())
    }
    pub fn look(&self) -> Look {
        match &self.screen {
            Screen::Welcome | Screen::AskRemove => Look::Rest,
            Screen::Working | Screen::Removing => Look::Run,
            Screen::Failed(p) if p.before_the_start() || matches!(p, Problem::Canceled(_)) => Look::Empty,
            Screen::Failed(_) => Look::Error,
            Screen::Done => Look::Done,
            Screen::Removed => Look::Empty,
        }
    }

    fn title(&self) -> String {
        let order = self.found.version.as_deref().and_then(|v| compare(v, &self.version));
        match &self.screen {
            Screen::Welcome if !self.updating() => self.say("Install OpenFini", "OpenFini installieren"),
            Screen::Welcome if order == Some(std::cmp::Ordering::Equal) => self.say("Install OpenFini again", "OpenFini erneut installieren"),
            Screen::Welcome if order == Some(std::cmp::Ordering::Greater) => self.say("Go back to an older version", "Zu einer älteren Version zurück"),
            Screen::Welcome => self.say("Update OpenFini", "OpenFini aktualisieren"),
            Screen::Working if self.updating() => self.say("Updating OpenFini", "OpenFini wird aktualisiert"),
            Screen::Working => self.say("Installing OpenFini", "OpenFini wird installiert"),
            Screen::Done => self.say("OpenFini is ready", "OpenFini ist bereit"),
            Screen::AskRemove => self.say("Remove OpenFini?", "OpenFini entfernen?"),
            Screen::Removing => self.say("Removing OpenFini", "OpenFini wird entfernt"),
            Screen::Removed => self.say("OpenFini is removed", "OpenFini ist entfernt"),
            Screen::Failed(p) => match p {
                Problem::Canceled(_) => self.say("Canceled", "Abgebrochen"),
                Problem::Damaged => self.say("This file is damaged", "Diese Datei ist beschädigt"),
                Problem::NoSpace(at, ..) => {
                    let d = drive(at);
                    self.say(&format!("Not enough space on drive {d}"), &format!("Auf Laufwerk {d} ist zu wenig Platz"))
                }
                Problem::NotWritable(_) => self.say("This folder cannot be used", "Dieser Ordner geht nicht"),
                Problem::Msi => self.say("Another OpenFini is installed", "Ein anderes OpenFini ist installiert"),
                Problem::WebViewLoad | Problem::WebViewInstall => self.say("A part from Microsoft is missing", "Ein Teil von Microsoft fehlt"),
                Problem::AppRuns => self.say("OpenFini is still open", "OpenFini ist noch offen"),
                Problem::Files(..) => self.say("A file is in use", "Eine Datei wird gerade benutzt"),
                Problem::Other(_) => self.say("That did not work", "Das hat nicht geklappt"),
            },
        }
    }

    /// What a fault left behind, in one or two sentences.
    fn left(&self, l: Left) -> String {
        match l {
            Left::Nothing => self.say("Nothing was changed on your computer.", "An deinem Computer wurde nichts geändert."),
            Left::Undone => self.say(
                "What was copied so far is deleted again, nothing is left of it.",
                "Was schon kopiert war, ist wieder gelöscht. Es bleibt nichts zurück.",
            ),
            Left::Unfinished if self.remover => self.say(
                "A part of the program is still there. Your saved files are untouched.",
                "Ein Teil des Programms ist noch da. Deine gespeicherten Dateien sind unberührt.",
            ),
            Left::Unfinished => self.say(
                "Some files are new already, so OpenFini may not start before this is finished. Your documents and settings are untouched.",
                "Einige Dateien sind schon neu, deshalb startet OpenFini vielleicht erst wieder, wenn das hier fertig ist. Deine Dokumente und Einstellungen sind unberührt.",
            ),
        }
    }

    /// The texts under the title: dim, strong, words.
    fn texts(&self) -> Vec<(bool, bool, String)> {
        let dim = |s: String| (true, false, s);
        match &self.screen {
            Screen::Welcome if self.options_open => vec![],
            Screen::Welcome => {
                let mut all = Vec::new();
                match &self.found.version {
                    None => all.push(dim(self.say(
                        "Drawing, photos, layout, office, sound, film and code in one app.",
                        "Zeichnen, Fotos, Layout, Office, Ton, Film und Code in einer App.",
                    ))),
                    Some(old) => {
                        let same = *old == self.version;
                        all.push((false, true, if same { format!("Version {old}") } else { format!("{old} \u{2192} {}", self.version) }));
                        all.push(dim(self.say("Your documents and settings stay as they are.", "Deine Dokumente und Einstellungen bleiben, wie sie sind.")));
                    }
                }
                if self.app_open {
                    all.push((false, false, self.say("OpenFini is open. Save your work first, the setup closes it.", "OpenFini ist offen. Speichere zuerst deine Arbeit, das Setup schließt die App.")));
                }
                all
            }
            Screen::Working | Screen::Removing => {
                let removing = self.screen == Screen::Removing;
                let step = if self.canceling {
                    self.say("Canceling", "Wird abgebrochen")
                } else if removing {
                    match self.step {
                        Step::StartMenu => self.say("Tidying up the start menu", "Startmenü wird aufgeräumt"),
                        Step::CloseApp | Step::Unpack => self.say("Closing OpenFini", "OpenFini wird geschlossen"),
                        _ => self.say("Deleting the program and its file types", "Programm und Dateitypen werden gelöscht"),
                    }
                } else {
                    match self.step {
                        Step::Unpack => self.say("Unpacking and checking", "Wird ausgepackt und geprüft"),
                        Step::CheckWebView => self.say("Looking for Microsoft WebView2", "Microsoft WebView2 wird gesucht"),
                        Step::LoadWebView => self.say("Downloading WebView2 from Microsoft", "WebView2 wird von Microsoft geladen"),
                        Step::InstallWebView => self.say("Installing Microsoft WebView2", "Microsoft WebView2 wird installiert"),
                        Step::CloseApp if self.app_open => self.say("Closing OpenFini", "OpenFini wird geschlossen"),
                        Step::CloseApp => self.say("Preparing the folder", "Ordner wird vorbereitet"),
                        Step::Copy => self.say("Copying the program", "Programm wird kopiert"),
                        Step::FileTypes => self.say("Setting up file types", "Dateitypen werden eingerichtet"),
                        Step::StartMenu => self.say("Adding OpenFini to the start menu", "OpenFini kommt ins Startmenü"),
                        Step::Terminal => self.say("Setting up the terminal and the menus", "Terminal und Menüs werden eingerichtet"),
                    }
                };
                let mut all = vec![(false, true, step)];
                match self.step {
                    _ if removing || self.canceling => {}
                    Step::Copy => {
                        let (a, b) = (mb(self.copied).min(mb(self.size)), mb(self.size));
                        all.push(dim(self.say(&format!("{a} of {b} MB"), &format!("{a} von {b} MB"))));
                    }
                    Step::LoadWebView | Step::InstallWebView => all.push(dim(self.say(
                        "OpenFini shows its windows with it. Windows usually has it already. This can take a few minutes.",
                        "Damit zeigt OpenFini seine Fenster. Meistens hat Windows es schon. Das kann ein paar Minuten dauern.",
                    ))),
                    _ => {}
                }
                all
            }
            Screen::Done => vec![dim(self.say(
                "Everything stays on your computer until you share it.",
                "Alles bleibt auf deinem Computer, bis du es teilst.",
            ))],
            Screen::AskRemove => vec![dim(self.say("Your saved files stay where they are.", "Deine gespeicherten Dateien bleiben, wo sie sind."))],
            Screen::Removed => vec![dim(self.say("Your saved files are still there.", "Deine gespeicherten Dateien sind noch da."))],
            Screen::Failed(p) => {
                let why = match p {
                    Problem::Canceled(l) => return vec![dim(self.left(*l))],
                    Problem::Damaged => self.say("The download is not complete. Please load the setup again.", "Der Download ist nicht vollständig. Bitte lade das Setup noch einmal."),
                    Problem::NoSpace(_, need, free) => {
                        let (n, f) = (mb(*need), free / 1_048_576);
                        self.say(&format!("OpenFini needs {n} MB, {f} MB are free."), &format!("OpenFini braucht {n} MB, frei sind {f} MB."))
                    }
                    Problem::NotWritable(at) => {
                        let at = at.display();
                        self.say(&format!("You may not write to {at}."), &format!("Du darfst nicht in {at} schreiben."))
                    }
                    Problem::Msi => self.say(
                        "It was installed for the whole computer. Remove it in the Windows settings first, then start this setup again.",
                        "Es wurde für den ganzen Computer installiert. Entferne es zuerst in den Windows-Einstellungen und starte dieses Setup dann noch einmal.",
                    ),
                    Problem::WebViewLoad => self.say(
                        "OpenFini needs Microsoft WebView2, and it could not be downloaded. Check your internet connection.",
                        "OpenFini braucht Microsoft WebView2, und das ließ sich nicht laden. Prüfe deine Internetverbindung.",
                    ),
                    Problem::WebViewInstall => self.say(
                        "OpenFini needs Microsoft WebView2, and its setup did not finish. Restart Windows and try again.",
                        "OpenFini braucht Microsoft WebView2, und dessen Setup wurde nicht fertig. Starte Windows neu und versuche es noch einmal.",
                    ),
                    Problem::AppRuns => self.say("It could not be closed. Save your work, close OpenFini and try again.", "Es ließ sich nicht schließen. Speichere deine Arbeit, schließe OpenFini und versuche es noch einmal."),
                    Problem::Files(at, _) => {
                        let at = at.display();
                        self.say(
                            &format!("Not everything in {at} could be changed. Close programs that use OpenFini and try again."),
                            &format!("In {at} ließ sich nicht alles ändern. Schließe Programme, die OpenFini benutzen, und versuche es noch einmal."),
                        )
                    }
                    Problem::Other(_) => self.say("The setup ended early. Try it again.", "Das Setup ist vorzeitig zu Ende gegangen. Versuche es noch einmal."),
                };
                let left = match p {
                    Problem::Files(_, l) | Problem::Other(l) => *l,
                    _ => Left::Nothing,
                };
                vec![dim(why), (false, false, self.left(left))]
            }
        }
    }

    /// The large button and the one below it.
    pub fn buttons(&self) -> (Option<String>, Option<String>) {
        let again = || self.say("Try again", "Noch einmal");
        match &self.screen {
            Screen::Welcome if self.updating() => {
                let newer = self.found.version.as_deref().and_then(|v| compare(v, &self.version)) == Some(std::cmp::Ordering::Less);
                (Some(if newer { self.say("Update", "Aktualisieren") } else { self.say("Install", "Installieren") }), None)
            }
            Screen::Welcome => (Some(self.say("Install", "Installieren")), None),
            Screen::Working if self.may_cancel && !self.canceling => (None, Some(self.say("Cancel", "Abbrechen"))),
            Screen::Working | Screen::Removing => (None, None),
            Screen::Done => (Some(self.say("Open OpenFini", "OpenFini öffnen")), Some(self.say("Close", "Schließen"))),
            // the inviting button, which Enter presses, is the one that destroys nothing
            Screen::AskRemove => (Some(self.say("Keep OpenFini", "Behalten")), Some(self.say("Remove", "Entfernen"))),
            Screen::Removed => (Some(self.say("Close", "Schließen")), None),
            Screen::Failed(p) => match p {
                Problem::NoSpace(..) | Problem::NotWritable(_) if !self.updating() => (Some(self.say("Choose another folder", "Anderen Ordner wählen")), Some(again())),
                Problem::Damaged => (Some(self.say("Open the download page", "Download-Seite öffnen")), None),
                Problem::Msi => (Some(self.say("Open Windows settings", "Windows-Einstellungen öffnen")), Some(again())),
                _ => (Some(again()), None),
            },
        }
    }

    pub fn page(&self, height: &dyn Fn(&str, Font, f32) -> f32, width: &dyn Fn(&str, Font) -> f32) -> Vec<Item> {
        let mut all: Vec<Item> = Vec::new();
        let options = self.screen == Screen::Welcome && self.options_open;
        let mut y = CARD[1] + if options { 20.0 } else { 26.0 };
        let mut put = |id, kind, font: Font, text: String, at| all.push(Item { id, kind, font, text, at });

        let title = self.title();
        let font = if options { Font::Title2 } else { Font::Title };
        let h = height(&title, font, RIGHT - LEFT);
        put(Id::Title, Kind::Title, font, title, [LEFT, y, RIGHT, y + h]);
        y += h + if options { 8.0 } else { 12.0 };

        for ((dim, strong, text), id) in self.texts().into_iter().zip([Id::Text0, Id::Text1, Id::Text2, Id::Text3]) {
            let font = if strong { Font::Strong } else { Font::Lead };
            let h = height(&text, font, RIGHT - LEFT);
            put(id, Kind::Text { dim }, font, text, [LEFT, y, RIGHT, y + h]);
            y += h + 10.0;
        }

        if options {
            let label = self.say("Folder", "Ordner");
            put(Id::Text0, Kind::Text { dim: false }, Font::Bold, label, [LEFT, y, RIGHT, y + 18.0]);
            y += 21.0;
            let change = self.say("Change", "Ändern");
            let w = width(&change, Font::Bold) + 28.0;
            put(Id::Folder, Kind::Folder, Font::Body, self.folder.display().to_string(), [LEFT, y, RIGHT - w - 8.0, y + 32.0]);
            put(Id::Change, Kind::Second, Font::Bold, change, [RIGHT - w, y, RIGHT, y + 32.0]);
            y += 42.0;
            let words = [
                self.say("Open OpenFini files with a double click", "OpenFini-Dateien per Doppelklick öffnen"),
                self.say("Show under “Open with” for pictures, PDF and code", "Unter „Öffnen mit“ für Bilder, PDF und Code"),
                self.say("“Open with OpenFini” in the menu of folders", "„Mit OpenFini öffnen“ im Menü von Ordnern"),
                self.say("Start menu", "Startmenü"),
                self.say("Desktop shortcut", "Symbol auf dem Desktop"),
                self.say("Commands ofini and openfini in the terminal", "Befehle ofini und openfini im Terminal"),
            ];
            for ((id, text), on) in CHECKS.into_iter().zip(words).zip(self.choices.on) {
                put(id, Kind::Check(on), Font::Body, text, [LEFT, y, RIGHT, y + 26.0]);
                y += 26.0;
            }
        }
        if self.screen == Screen::AskRemove {
            let text = self.say(
                "Also delete settings and drafts that exist only in the app. This cannot be undone.",
                "Auch Einstellungen und Entwürfe löschen, die nur in der App liegen. Das lässt sich nicht rückgängig machen.",
            );
            let h = height(&text, Font::Body, RIGHT - LEFT - 26.0);
            put(Id::DeleteData, Kind::Check(self.delete_data), Font::Body, text, [LEFT, y, RIGHT, y + h + 9.0]);
        }

        // from the lower edge upwards: links, second button, large button
        let mut bottom = CARD[3] - 18.0;
        let link = |text: String, right: bool, line: f32| {
            let w = width(&text, Font::Small) + 1.0;
            let x = if right { RIGHT - w } else { LEFT };
            (text, [x, line - 26.0, x + w, line])
        };
        let foot = match &self.screen {
            Screen::Welcome => {
                let text = self.say("Options", "Optionen");
                let w = width(&text, Font::Bold) + 20.0;
                put(Id::Options, Kind::Fold(self.options_open), Font::Bold, text, [LEFT, bottom - 26.0, LEFT + w, bottom]);
                let (text, at) = link(self.say("MIT license", "MIT-Lizenz"), true, bottom);
                let free = self.say("Free and open source.", "Kostenlos und quelloffen.");
                let w = width(&free, Font::Small) + 1.0;
                put(Id::Text3, Kind::Text { dim: true }, Font::Small, free, [at[0] - w - 5.0, bottom - 26.0, at[0] - 5.0, bottom]);
                put(Id::License, Kind::Link, Font::Small, text, at);
                true
            }
            Screen::Done => {
                let (text, at) = link(self.say("Quick start guide (online)", "Kurzanleitung (online)"), false, bottom);
                put(Id::Link, Kind::Link, Font::Small, text, at);
                true
            }
            Screen::Failed(p) => {
                if !matches!(p, Problem::Canceled(_)) {
                    let (text, at) = link(self.say("Show details", "Details anzeigen"), false, bottom);
                    put(Id::Link, Kind::Link, Font::Small, text, at);
                }
                let (text, at) = link(self.say("Close", "Schließen"), true, bottom);
                put(Id::Quit, Kind::Link, Font::Small, text, at);
                true
            }
            _ => false,
        };
        bottom -= if foot { 36.0 } else { 6.0 };
        if self.screen == Screen::Welcome && !options {
            let mut note = self.say("For you only, no administrator rights.", "Nur für dich, ohne Administratorrechte.");
            note += &format!(" {} MB.", mb(self.size));
            let w = width(&note, Font::Small) + 1.0;
            let x = (LEFT + RIGHT - w) / 2.0;
            // Text0 to Text2 may be taken by an update of an open app
            put(Id::Folder, Kind::Text { dim: true }, Font::Small, note, [x, bottom - 20.0, x + w, bottom]);
            bottom -= 28.0;
        }
        let (main, second) = self.buttons();
        if let Some(text) = second {
            put(Id::Second, Kind::Second, Font::Bold, text, [LEFT, bottom - 36.0, RIGHT, bottom]);
            bottom -= 46.0;
        }
        if let Some(text) = main {
            put(Id::Main, Kind::Main, Font::Button, text, [LEFT, bottom - 48.0, RIGHT, bottom]);
        }
        put(Id::Minimize, Kind::Minimize, Font::Body, self.say("Minimize", "Minimieren"), [W - 88.0, 0.0, W - 44.0, 32.0]);
        put(Id::Close, Kind::Close, Font::Body, self.say("Close window", "Fenster schließen"), [W - 44.0, 0.0, W, 32.0]);
        // Tab and screen readers go through the card as people read it, and to the buttons of the window last
        let place = |i: &Item| (matches!(i.kind, Kind::Minimize | Kind::Close), i.at[1], i.at[0]);
        all.sort_by(|a, b| place(a).partial_cmp(&place(b)).unwrap_or(std::cmp::Ordering::Equal));
        all
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::draw::Painter;

    fn sample(german: bool, screen: Screen) -> Model {
        Model {
            german,
            palette: Palette::light(),
            scale: 1.0,
            screen,
            version: "1.4.0-beta.5".into(),
            size: 23 << 20,
            found: Found::default(),
            folder: r"C:\Users\Kim\AppData\Local\OpenFini".into(),
            choices: Choices { on: [true, true, true, true, false, true] },
            options_open: false,
            app_open: false,
            remover: false,
            delete_data: false,
            step: Step::Copy,
            copied: 14 << 20,
            may_cancel: true,
            canceling: false,
            line: 0.62,
            focus: Id::Main,
            keyboard: false,
        }
    }

    /// Every page in both languages with the real fonts: inside the card, nothing on top of something else.
    #[test]
    fn every_page_fits() {
        let painter = Painter::new().unwrap();
        let long = PathBuf::from(r"D:\Programs of the whole family\Creative things\OpenFini");
        let mut problems = vec![
            Problem::Canceled(Left::Nothing),
            Problem::Canceled(Left::Undone),
            Problem::Damaged,
            Problem::NoSpace(long.clone(), 25 << 20, 9 << 20),
            Problem::NotWritable(long.clone()),
            Problem::Msi,
            Problem::WebViewLoad,
            Problem::WebViewInstall,
            Problem::AppRuns,
        ];
        for l in [Left::Nothing, Left::Undone, Left::Unfinished] {
            problems.extend([Problem::Files(long.clone(), l), Problem::Other(l)]);
        }
        for german in [false, true] {
            let mut models = Vec::new();
            for screen in [Screen::Welcome, Screen::Done, Screen::AskRemove, Screen::Removing, Screen::Removed] {
                models.push(sample(german, screen));
            }
            models.extend(problems.iter().map(|p| sample(german, Screen::Failed(p.clone()))));
            for n in 0..=8 {
                models.push(Model { step: Step::from_number(n).unwrap_or(Step::Unpack), ..sample(german, Screen::Working) });
            }
            for old in ["1.4.0-beta.4", "1.4.0-beta.5", "1.4.0"] {
                models.push(Model { found: Found { version: Some(old.into()), folder: None }, app_open: true, ..sample(german, Screen::Welcome) });
            }
            models.push(Model { options_open: true, folder: long.clone(), ..sample(german, Screen::Welcome) });
            for m in models {
                let page = m.page(&|t, f, w| painter.height(t, f, w), &|t, f| painter.width(t, f));
                let name = format!("{german} {:?} {:?}", m.screen, m.step);
                for (i, a) in page.iter().enumerate() {
                    let caption = matches!(a.kind, Kind::Minimize | Kind::Close);
                    let room = if caption { [0.0, 0.0, W, H] } else { CARD };
                    assert!(a.at[0] >= room[0] && a.at[1] >= room[1] && a.at[2] <= room[2] && a.at[3] <= room[3], "{name}: {a:?} is outside");
                    for b in &page[i + 1..] {
                        assert_ne!(a.id, b.id, "{name}");
                        let apart = a.at[2] <= b.at[0] || b.at[2] <= a.at[0] || a.at[3] <= b.at[1] || b.at[3] <= a.at[1];
                        assert!(apart, "{name}: {a:?} is on top of {b:?}");
                    }
                    if matches!(a.kind, Kind::Check(_) | Kind::Main | Kind::Second) {
                        let room = a.at[2] - a.at[0] - if matches!(a.kind, Kind::Check(_)) { 26.0 } else { 16.0 };
                        assert!(painter.height(&a.text, a.font, room) <= a.at[3] - a.at[1], "{name}: {a:?} is cut off");
                    }
                }
                // there is always a way on, or work in progress
                assert!(page.iter().any(|i| i.id == Id::Main) || matches!(m.screen, Screen::Working | Screen::Removing), "{name}");
            }
        }
    }

    #[test]
    fn tab_goes_in_reading_order() {
        let p = Painter::new().unwrap();
        let m = Model { options_open: true, ..sample(false, Screen::Welcome) };
        let page = m.page(&|t, f, w| p.height(t, f, w), &|t, f| p.width(t, f));
        let ids: Vec<Id> = page.iter().filter(|i| i.kind.active()).map(|i| i.id).collect();
        assert_eq!(ids, [&[Id::Change][..], &CHECKS, &[Id::Main, Id::Options, Id::License, Id::Minimize, Id::Close]].concat());
        assert_eq!(page[0].id, Id::Title);
    }

    #[test]
    fn removing_is_never_the_default() {
        let m = sample(false, Screen::AskRemove);
        assert_eq!(m.buttons(), (Some("Keep OpenFini".into()), Some("Remove".into())));
        assert!(!m.delete_data);
    }

    #[test]
    fn a_fault_before_the_start_has_no_line() {
        let look = |p| sample(false, Screen::Failed(p)).look();
        assert_eq!(look(Problem::NoSpace("C:\\".into(), 2, 1)), Look::Empty);
        assert_eq!(look(Problem::Files("C:\\".into(), Left::Undone)), Look::Error);
    }
}
