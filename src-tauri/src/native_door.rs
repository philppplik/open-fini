//! How a second window asks the main window for something only the main window may do (computer use, its settings):
//! docs/vibe-computer-use.md ▸ More than one window, web side `app/src/platform/native-door.js`.
//!
//! The question goes through this process, not through a channel between the pages: the label of the asking window is
//! the one Tauri knows, so no script that happens to run at the app's address can pose as a window. The answer goes
//! to the asking window alone. This module moves messages and does nothing else; the main window decides what passes.

use std::collections::HashMap;
use std::sync::{Mutex, MutexGuard, PoisonError};

use serde::Serialize;
use serde_json::{json, Value};
use tauri::ipc::Channel;
use tauri::{Manager, State, WebviewWindow};

use crate::MAIN_WINDOW;

/// Questions that wait at the same time, for all windows together.
const MAX_WAITING: usize = 64;

/// A question for the main window.
#[derive(Clone, Serialize)]
pub struct Question {
    key: u64,
    /// Label of the asking window.
    from: String,
    message: Value,
}

#[derive(Default)]
struct Inner {
    main: Option<Channel<Question>>,
    waiting: HashMap<u64, Channel<Value>>,
    next: u64,
}

#[derive(Default)]
pub struct Door(Mutex<Inner>);

impl Door {
    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// The main window (again, after a reload) answers from now on. Nobody answers what the page before it was asked.
    fn open(&self, questions: Channel<Question>) {
        self.close();
        self.lock().main = Some(questions);
    }

    /// The main window is gone.
    pub fn close(&self) {
        let mut inner = self.lock();
        inner.main = None;
        for (_, answers) in inner.waiting.drain() {
            let _ = answers.send(json!({ "type": "gone" }));
        }
    }

    fn ask(&self, from: &str, message: Value, answers: Channel<Value>) -> Result<(), String> {
        if !is_second_window(from) {
            return Err(format!("native_door_ask not allowed on window {from}"));
        }
        let mut inner = self.lock();
        let Some(main) = inner.main.clone() else {
            return answers
                .send(json!({ "type": "gone" }))
                .map_err(|e| e.to_string());
        };
        if inner.waiting.len() >= MAX_WAITING {
            return Err("Too many questions wait for the main window.".into());
        }
        inner.next += 1;
        let key = inner.next;
        inner.waiting.insert(key, answers);
        drop(inner);
        main.send(Question {
            key,
            from: from.into(),
            message,
        })
        .map_err(|e| {
            self.lock().waiting.remove(&key);
            e.to_string()
        })
    }

    /// Passes an answer on; `last` ends the question.
    fn answer(&self, key: u64, answer: Value, last: bool) -> Result<(), String> {
        let answers = {
            let mut inner = self.lock();
            if last {
                inner.waiting.remove(&key)
            } else {
                inner.waiting.get(&key).cloned()
            }
        };
        match answers {
            Some(answers) => answers.send(answer).map_err(|e| e.to_string()),
            None => Ok(()), // the question ended meanwhile
        }
    }
}

/// `popout-<n>`: a second window with the whole app (`app/src/ui/popout.js`).
fn is_second_window(label: &str) -> bool {
    label
        .strip_prefix("popout-")
        .is_some_and(|n| (1..=4).contains(&n.len()) && n.bytes().all(|b| b.is_ascii_digit()))
}

fn main_only(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == MAIN_WINDOW {
        Ok(())
    } else {
        Err(format!("not allowed on window {}", window.label()))
    }
}

/// The main window takes questions from now on.
#[tauri::command]
pub fn native_door_open(
    window: WebviewWindow,
    door: State<'_, Door>,
    questions: Channel<Question>,
) -> Result<(), String> {
    main_only(&window)?;
    door.open(questions);
    Ok(())
}

/// A second window asks. The answers arrive on `answers`.
#[tauri::command]
pub fn native_door_ask(
    window: WebviewWindow,
    door: State<'_, Door>,
    message: Value,
    answers: Channel<Value>,
) -> Result<(), String> {
    door.ask(window.label(), message, answers)
}

/// The main window answers a question.
#[tauri::command]
pub fn native_door_answer(
    window: WebviewWindow,
    door: State<'_, Door>,
    key: u64,
    answer: Value,
    last: bool,
) -> Result<(), String> {
    main_only(&window)?;
    door.answer(key, answer, last)
}

/// A second window shows the main window, or opens it again when it was closed.
#[tauri::command]
pub fn native_door_main_window(window: WebviewWindow) -> Result<(), String> {
    if !is_second_window(window.label()) {
        return Err(format!("not allowed on window {}", window.label()));
    }
    crate::show_main_window(window.app_handle());
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;
    use tauri::ipc::InvokeResponseBody;

    type Heard = Arc<Mutex<Vec<Value>>>;

    fn channel<T>() -> (Channel<T>, Heard) {
        let heard = Heard::default();
        let list = heard.clone();
        let channel = Channel::new(move |body| {
            if let InvokeResponseBody::Json(text) = body {
                list.lock()
                    .unwrap()
                    .push(serde_json::from_str(&text).unwrap());
            }
            Ok(())
        });
        (channel, heard)
    }

    #[test]
    fn only_second_windows_ask() {
        assert!(is_second_window("popout-1") && is_second_window("popout-9999"));
        for label in [
            "main",
            "collab",
            "panel-1",
            "splash",
            "popout-",
            "popout-x",
            "popout-12345",
            "popout-1 ",
        ] {
            assert!(!is_second_window(label), "{label}");
            let door = Door::default();
            assert!(door.ask(label, json!({}), channel().0).is_err(), "{label}");
        }
    }

    #[test]
    fn a_question_carries_the_real_label_and_its_answer_goes_to_the_asking_window() {
        let door = Door::default();
        let (main, asked) = channel();
        door.open(main);
        let (one, first) = channel();
        let (two, second) = channel();
        door.ask(
            "popout-1",
            json!({ "cmd": "computer_status", "from": "main" }),
            one,
        )
        .unwrap();
        door.ask("popout-2", json!({}), two).unwrap();
        assert_eq!(asked.lock().unwrap()[0]["from"], "popout-1");
        let key = asked.lock().unwrap()[0]["key"].as_u64().unwrap();
        door.answer(key, json!({ "type": "heard" }), false).unwrap();
        door.answer(key, json!({ "type": "done" }), true).unwrap();
        door.answer(key, json!({ "type": "done" }), true).unwrap();
        assert_eq!(first.lock().unwrap().len(), 2);
        assert!(second.lock().unwrap().is_empty());
    }

    #[test]
    fn without_a_main_window_or_after_its_reload_the_question_ends() {
        let door = Door::default();
        let (a, early) = channel();
        door.ask("popout-1", json!({}), a).unwrap();
        assert_eq!(early.lock().unwrap()[0]["type"], "gone");
        door.open(channel().0);
        let (b, open) = channel();
        door.ask("popout-1", json!({}), b).unwrap();
        assert!(open.lock().unwrap().is_empty());
        door.open(channel().0);
        assert_eq!(open.lock().unwrap()[0]["type"], "gone");
        door.close();
        let (c, closed) = channel();
        door.ask("popout-1", json!({}), c).unwrap();
        assert_eq!(closed.lock().unwrap()[0]["type"], "gone");
        door.open(channel().0);
        for _ in 0..MAX_WAITING {
            door.ask("popout-1", json!({}), channel().0).unwrap();
        }
        assert!(door.ask("popout-1", json!({}), channel().0).is_err());
    }
}
