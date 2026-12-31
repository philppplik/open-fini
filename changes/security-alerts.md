### Security
- A document, a shared room or an AI answer can no longer put HTML or code into OpenFini's own window. Up to 1.4.0-beta.5 a specially made file could do that when it was opened. Please update.
- FTP and mail servers with a certificate your computer does not know: OpenFini says what is wrong (unknown, made for another name, expired), and not connecting is now the default. The certificate you accept is checked before a single byte is sent.
- Vibe: messages that hold a key or a password are no longer kept among the recent prompts. Recent and saved prompts are encrypted while the app lock is on, and *Delete AI data* removes them.
- Local website preview: files that begin with a dot, such as `.env` and `.git`, are not handed out, neither to the page nor to other devices.

### Added
- Vibe, prompt library: *Clear recent prompts* and *Remember recent prompts*.
