# In-app updates

The desktop app can update itself: **Help ▸ Check for Updates** (and *Settings ▸ About ▸ Check for updates*) shows the new
version, its date and release notes, then **Download and install** with its progress, then **Restart now** or **Later**.
It uses the official Tauri v2 updater plugin. Release builds carry the signing key since 1.4.0-beta.3. Builds without it
(older versions, forks) point to the release page; nothing breaks and no error is shown.

## How it works

1. The app asks `https://github.com/philppplik/open-fini/releases/latest/download/latest.json`. GitHub serves that name only
   for the latest *published* release (drafts and pre-releases are never offered).
2. `latest.json` lists, per platform, the update file and its minisign signature. The Release workflow creates it
   (tauri-action, `uploadUpdaterJson`) from the signed artifacts: Windows x64 and ARM64 (the NSIS installer),
   macOS Apple Silicon and Intel (`.app.tar.gz`), Linux x64 and ARM64 (AppImage).
3. The plugin compares versions (no downgrade), downloads over https and **verifies the signature against the public key
   built into the app**. A bad signature stops the update with a clear message; nothing is installed.
4. "Restart now" first autosaves the open documents into the recovery store (restored at the next start), then installs
   and relaunches. On Windows the NSIS installer closes the app itself, so the dialog tells people to save files first.
   "Later" keeps the downloaded update for this session only; it is offered again at the next check.

The flow is a small state machine (`app/src/core/update-flow.js`, tested with a fake plugin). The update policy is the
existing setting: automatic checks off (default), on (a quiet toast, at most once a day, at start-up) and, with
*Download updates in the background*, the update is also downloaded and verified. Nothing is ever installed or restarted
without the user choosing *Restart now*. Offline mode blocks the check; a network failure shows "could not reach github.com".

The progress is a drawing: one line through the studios that ends in the OpenFini mark (`app/src/ui/line-drawing.js`, loaded with
the dialog only). The line and the percentage are the downloaded bytes. The mark fills when the signature is checked too. After a
failed download the line stops with a red cross, and the dialog says that the installed version keeps working and offers another try or the release page.
The Windows setup draws the same line ([installer.md](installer.md)).

### Where updating is not offered

| Install | What the app shows |
| --- | --- |
| Windows, installed with the NSIS setup | in-app update |
| Windows portable copy, MSI installs, development builds | release page |
| macOS app in Applications | in-app update |
| macOS app run from a disk image or quarantined (translocated) | release page |
| Linux AppImage | in-app update |
| Linux .deb, .rpm, Flatpak, any distribution package | "Update it with your package manager" |
| Build without a public key (forks, local builds) | release page |
| Web / PWA | "Reload the page"; the service worker fetches the new version in the background |

## Switching it on (owner, once)

1. Create the key pair on your own machine (keep the private key out of the repository):

   ```
   npx tauri signer generate -w ~/.tauri/openfini.key
   ```

   Choose a password. This writes `openfini.key` (private) and `openfini.key.pub` (public).
2. In the GitHub repository, **Settings ▸ Secrets and variables ▸ Actions**:
   - Secret `TAURI_SIGNING_PRIVATE_KEY`: the content of `openfini.key`.
   - Secret `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`: the password (omit if empty).
   - **Variable** (not a secret) `TAURI_UPDATER_PUBKEY`: the content of `openfini.key.pub`.
3. Push a `v*` tag as usual. `scripts/updater-config.mjs` writes a config overlay (`plugins.updater.pubkey`, the https
   endpoint, `bundle.createUpdaterArtifacts`) for the build; the updater plugin is registered only because that public key
   is present (`src-tauri/src/updater.rs`). Without the secret or the variable the workflow prints a warning, builds the
   release exactly as before and skips update artifacts and `latest.json`.
4. Run the workflow **Update signing key** (*Actions* tab). It signs a test file and verifies it, so a wrong password or a
   key that does not belong to the public key shows before a release.
5. Lose the private key and installed apps can never be updated in place again (they would need a manual reinstall with a
   new public key), so back it up. Do not rotate it casually.

The first release built with the key cannot update older installs (they have no updater); from the next release on, apps
update themselves.

## Pre-releases

- **Stable users never get a pre-release.** The app asks for the *latest* release, and GitHub never gives that name to a
  pre-release. The `latest.json` of a beta is only attached to the beta, nobody asks for it. This depends on the mark
  *Set as a pre-release*, which the workflow sets for every tag with a suffix: leave it on when you publish.
- **A beta finds the stable release.** `1.4.0-beta.3` is older than `1.4.0`, so *Check for Updates* offers 1.4.0 once it is
  published. A smaller patch such as 1.3.4 is not offered (no downgrade).
- **A beta does not announce the next beta.** Testers get it from the release page.
- **Until a stable release has `latest.json`** the address answers 404. The app then compares with the release list and
  says that it is up to date, or opens the release page.
- *Latest* must be the highest stable version. After a patch for an older line, set it back (*Set as the latest release*).

## Verifying

- After the release build, the draft release has `latest.json` and `*.sig` files next to the installers. Check that
  `latest.json` has all six platform entries and the right version.
- Publish the release, then open `https://github.com/philppplik/open-fini/releases/latest/download/latest.json`. After a
  stable release it shows the new version. After a pre-release it must not: it still shows the last stable version, or 404
  as long as no stable release was built with the key.
- Stable releases: install the previous signed release (or a signed beta), choose *Check for Updates*: it should show the new version, download, and restart.
- Negative test: edit a `.sig` in a copy of the release; the app must refuse with the signature message.

## Security

See [security.md](security.md#in-app-updates).
