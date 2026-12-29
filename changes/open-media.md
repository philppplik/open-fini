### Added
- **Videos open directly** ([guide](docs/scene-studio.md#open-a-video-directly)): *File ▸ Open*, a drop, the terminal and *Open with* turn MP4, MOV, WebM, MKV and more into a film with the size, frame rate and length of the video. **Music and recordings** (MP3, WAV, M4A, OGG, FLAC and more) open as a song in the Sound Studio; while it is off, OpenFini asks whether to turn it on or to use the Scene Studio. OpenFini never becomes the default player by itself. For now a file may have up to 500 MB.

- `ofini open holiday.mp4` opens files in the app from the terminal ([docs](docs/cli.md)).

### Fixed
- Sound Studio: exporting a song with recordings before playing it gave silence.
- When a video or sound cannot be played on this computer, OpenFini says so in plain words and what helps.
