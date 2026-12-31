# The welcome window

One window in front of the app that answers "What do you want to make?". It is drawn inside the main window (`app/src/ui/welcome/`),
has its own title bar and closes as soon as something opens. The concept and its reasons: [concepts/welcome-window.md](concepts/welcome-window.md).

| Page | What it holds |
| --- | --- |
| **Home** | Continue (recent files), Start empty, Start from a template. At most three rows. At the first start: a question, the kinds, templates and the tour |
| **New** | Every kind of document with its sizes drawn in proportion, own numbers, pages and bleed, *My sizes*, *Vibe* |
| **Templates** | All templates of all studios by purpose and studio ([templates.md](templates.md)) |
| **Recent** | Files by date, with pinned ones first; pictures made on this device |
| **Learn** | The Show me guides, the tour, help |

The field at the top searches all of them. The last row hands the words to Vibe (`Mod+Enter`); it is there only while AI is switched on.
Things of Labs studios that are switched off do not appear, also not in the counts.

## When it appears

`atStart()` in `ui/welcome/when.js` decides, once per start, after files and the last session were opened. It appears only when nothing is open.
It stays away for files opened by double click or `ofini open`, a restored session, links into the app, second windows, safe mode and automated
browsers. `?welcome` asks for it in a test, `?notour`, `?fresh` and `?studio=` keep it away.

It does not come back when the last document is closed. Then there is one quiet line with *Open welcome window* and *Open file…*.

**The way back:** the logo, *File ▸ Welcome Window*, the command palette, `Mod+Alt+Home` (command `file.welcome`). `Mod+N` opens it at **New**.

`app.run("file.welcome", { page, kind, of, purpose, studio })` opens it at a place.

## Settings

| Preference | Setting | Default |
| --- | --- | --- |
| `showWelcome` | Show the welcome window at start (also in the window itself) | on |
| `emptyStart` | When nothing is open: the empty workspace or a document | empty workspace |
| `showRecent`, `recentLimit` | Show recent files, how many | on, 12 |
| `recentPictures` | Small pictures of recent files | on |
| `mySizes`, `kindSize`, `kindUse` | Own sizes, the size used last per kind, what is used often (no setting) | |

## Pictures of recent files

`core/recent-pictures.js` draws them from the open document when a file is opened or saved: at most 20 KB, 384 × 240, stored under `recent-pic:<id>`.
They stay on this device, are encrypted while the app lock is on, and go with *Clear recent*, with the entry, and when the setting is switched off.
Websites, sounds and 3D scenes show the sign of their kind instead.

## Keyboard and screen readers

It is a dialog that does not block the menus: focus starts in the field and returns to where it was. Each group of cards is one Tab stop; arrow keys move in
it. `Mod+K` goes to the field. `Esc` stops a start, then clears the words, then closes.

## Tests

`tests/ui/welcome.test.js`, `tests/catalog/`, `tests/core/recents.test.js` and the journeys `welcome-*` (`npm run journeys -- welcome`).
