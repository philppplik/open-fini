### Added
- **Videos open directly** ([guide](docs/scene-studio.md#open-a-video-directly)): *File ▸ Open*, a drop, the terminal and *Open with* turn MP4, MOV, WebM, MKV and more into a film with the size, frame rate and length of the video. **Music and recordings** (MP3, WAV, M4A, OGG, FLAC and more) open as a song in the Sound Studio; while it is off, OpenFini asks whether to turn it on or to use the Scene Studio. OpenFini never becomes the default player by itself.

- `ofini open holiday.mp4` opens files in the app from the terminal ([docs](docs/cli.md)).

### Changed
- Desktop app on Windows and macOS: videos of 64 MB and more are no longer read into memory. They open at once and play from where they are.

### Fixed
- Sound Studio: exporting a song with recordings before playing it gave silence.
- When a video or sound cannot be played on this computer, OpenFini says so in plain words and what helps.
