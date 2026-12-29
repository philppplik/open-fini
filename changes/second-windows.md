### Fixed
- Computer use and MCP: when the main window was closed and a second window stayed open, the second one looked like the main one but every step was refused. OpenFini now says so, opens the main window again with one button, and starting OpenFini again brings it back. A second window has its number in the taskbar.
- A document moved to a second window is no longer opened twice when the main window is closed right afterwards, or when the second window is busy while the main one starts.
- A refusal names the exact step, and *Copy technical details* gives you the facts for a report, without anything from your documents.

### Security
- A second window asks the main window through the desktop side, which adds the name of the asking window.
- Repair: since 1.0.1, a script the assistant wrote and ran could reach one part of the app's storage, the folder with downloaded speech models. It could read, change or delete those models. Your documents, settings and keys are not stored there. This way is closed.
