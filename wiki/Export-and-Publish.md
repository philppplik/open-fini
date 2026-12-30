# Export and Publish

Export is a popup available from every studio, not a studio of its own: images, PDF, slices and, for documents with a website project, the website. Publishing deploys a website to a hosting target from the Code studio. This page covers both, with the limits of each target.

## The Export popup

Press the **Export** button in the header or `Mod+Shift+E` (*File ▸ Export…*). *File ▸ Quick Export* suggests the current page with default settings.

**Every export asks first, in every studio:** a window shows the format, the settings and the file name, and nothing is rendered or saved before you confirm. This also holds for World, code files and websites, tables, whiteboards, and code and variables from Proto. While it works you see the progress and can cancel.

### Pixel: export for a goal

Pixel has an Export window of its own. Open it, look at the preview, press **Export**. The goal you used last for this document is already chosen; for another one click it in the sidebar first.

| Goal | What you get |
| --- | --- |
| For the web | WebP (or AVIF, JPEG), at most 1600 px wide, without metadata |
| For Instagram | JPEG, at most 1080 px wide; a note when Instagram would cut off a part |
| For print | TIFF (or PDF, JPEG) with every pixel, a print resolution of 300 ppi and the color profile |
| App icon | One ICO file with seven sizes, or a PNG for each size up to 1024 px |
| For email | JPEG of at most 1 MB |
| Edit elsewhere | PSD for Photoshop, OpenRaster for Krita and GIMP, or TIFF |
| Best quality | PNG or TIFF in full size, without loss |

- **The preview is the file.** Drag the line to compare with the original. The size below is measured. For very large pictures (more than 40 megapixels) a smaller version comes first and the size says "about"; *Make the real file* makes the whole one.
- **My presets:** set everything as you like it and press *Save as preset*. Presets can be renamed, shared as a file and imported.
- **Settings:** every single option, on pages. A dot marks a page you changed, *Back to the goal* undoes it. *Find a setting* (`Mod+F`) also knows words such as "dpi" or "exif".
- **Keyboard:** arrow keys move in the sidebar, `Mod+Enter` exports, `Esc` closes.

### The other studios

| Tab | What it does |
| --- | --- |
| Image and PDF | PNG, JPEG, WebP, SVG or PDF of the current page, all pages or the selection; scale, quality, transparency, bleed and crop marks |
| Slices | Draw slices with the Slice tool (`S`, in the Vector and Layout toolboxes) or create them from the selection or layers; format and scale per slice; one file or a ZIP |
| Website | Appears when the document has a Code project: ZIP archive, single-file pages, or a folder, with minify and sitemap options |
| Publish | One-click deployment (see below) |

Limits: image export is capped at 16,384 px per side and 140 megapixels. PDF output is DeviceRGB with standard or embedded fonts ([[Layout Studio]]); CMYK documents and the PDF/X-1a and PDF/X-4 options write DeviceCMYK with an output intent and a preflight report, not validated by a certified PDF/X validator ([[Color Management]]). There is no tagged PDF. SVG and PDF contain real paths and text for charts and tables ([[Tables and Charts]]).

## Website export

| Option | Result |
| --- | --- |
| ZIP archive | Upload to any static host |
| Single-file pages | CSS, JavaScript and images inlined into each HTML file |
| Folder | Writes into a folder you choose (browsers with the File System Access API, desktop app) |

Options: minify HTML and CSS; generate `sitemap.xml` and `robots.txt` from a site address. The export contains only your project files, no OpenFini code or preview bridge, and warnings list broken links and missing files. JavaScript is not minified. Design pages can become assets (*Assets ▸ Add a design page as SVG or PNG*).

## Publish

The *Publish* button in the Code toolbar (or Export's Publish tab) uses a saved **target** (type, settings, include and exclude patterns; the secret is stored only on this device).

1. **Check and list files:** a dry run lists exactly what would upload and runs the pre-publish checks.
2. **Publish…:** a confirmation names the destination host, file count and size.
3. Progress with Cancel, then the address with Copy and Open. Every deploy is added to the deploy history.

Pre-publish checks cover broken links and missing files, dead `#anchors`, images without alt text, missing title, description, viewport or `lang`, `http://` resources on https sites, files over 10 MB and a missing entry page. Errors do not block publishing but the confirmation says so.

| Target | How | Needs |
| --- | --- | --- |
| Netlify | Creates a site, then a ZIP deploy polled until ready | Personal access token |
| Vercel | Uploads files, then creates a deployment | Access token (optional team id) |
| GitHub Pages | One commit with the whole site to a branch (default `gh-pages`), then enables Pages | Token with Contents and Pages access |
| WebDAV / HTTP PUT | `MKCOL` and `PUT` per file | Password or token; the server must send CORS headers |
| FTP / FTPS server (desktop app) | Built into the desktop app: FTPS with explicit TLS (default), implicit TLS or plain FTP; *Test connection* | Password, kept in this device's key store |
| SFTP server (desktop app) | Not built in yet: use FTPS, or the helper | |
| FTP, FTPS, SFTP, rsync, SMTP | Through the **publish helper** (`npm run publish:helper`), a small local Node program | Helper token; server credentials per upload |
| Cloudflare Pages | Not available (its direct upload cannot be called from web pages) | Use GitHub Pages or Netlify |

**Send by email** (*Export ▸ Send by email…*, desktop app): exports with the *Image & PDF* settings and mails the file through your own SMTP server (STARTTLS, TLS or none for a local server; set the account once, *Test connection*). The password stays in this device's key store and is sent only over an encrypted connection. Self-signed server certificates show *Trust this certificate?* with the SHA-256 fingerprint; once trusted, exactly that certificate is accepted and a change is reported. In the browser these features say they need the desktop app.

The helper listens on `127.0.0.1` only, checks the browser origin, requires a bearer token, accepts one upload at a time (256 MB limit) and never writes passwords to disk. SFTP and rsync use your system `ssh` tools with key authentication only.

## Honest verification status

Request shapes of the HTTP targets are unit tested against mock servers; live calls to the vendors and their current cross-origin policy were not verified in CI. FTPS handshakes against real servers, real SFTP and rsync, and real mail servers are untested. If a request is blocked the dialog says so and suggests the helper or another target.

## Security

Tokens and passwords never go into documents; they live in this device's storage, encrypted when the app lock is on. Every upload, push and clone asks for confirmation naming the destination, and offline mode blocks them ([[Security and Privacy]]). The Vibe assistant never receives a token: `add_publish_target` stores settings only, and `publish_site` always asks.

## See also

- [[Code Studio]]
- [[Git in the Code Studio]]
- [[Frameworks and Libraries]]
- [[Security and Privacy]]
