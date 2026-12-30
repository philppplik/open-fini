# Live work in every studio

What happens when two or three people work in one room, measured on 2026-12-26 to 2026-12-29 with `npm run audit:live`: separate
browsers with their own storage, the real relay, real clicks and keys where text is written. After each case the documents of all
people are compared; they must be the same and hold everybody's work.

"before" is the state before the repairs, "now" after them. Each case ran once per state, on one Windows PC.

| Case | Before: faults in | Now |
| --- | --- | --- |
| Create, move, change, delete, at the same time too | Code | works |
| One moves, one changes the same object | Document, Slides, Whiteboard, Scene (one of the changes lost), Code | works |
| One deletes, one changes the same object | Code | works |
| Undo by one while the other works | Sound, Code | works |
| Reorder | none | works |
| Pages, layers, scenes | Scene (one of two new ones lost), Code | works |
| Pictures | Vector, Layout (bytes never arrived), Code | works |
| Two write in the same paragraph | every studio with text | works |
| Undo of my words after the other wrote in the same text | Document, Slides, Proto (the words of the other vanished too); other studios not tested before | works |
| Comments | none | works |
| The connection drops, both go on | every studio | works |
| Both change the same without connection | not tested | works: one change stays, both versions are kept; Code keeps the words of both in the file and says so |
| Somebody joins late, the host leaves | Code | works |

Not live at all: World. Spreadsheets have no running text, no pictures; Sound has no pictures or running text; Code has no order of files.

Large documents (2,000 objects): Vector opens in 2.1 s and shows a change after 0.7 s; Document 0.8 s and 1.0 s. Others were not
measured.

## What needs a change of the protocol

- Being away longer than a change of the room key: the way back needs a new invite, and unsent edits stay in the own copy.
- The host leaves: roles freeze, nobody can take over.
- No receipts: a member cannot know which of the last edits the others have, so the last minute is sent again after a drop.
