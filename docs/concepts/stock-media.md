# Brief: stock media in every studio

Status: **ready to build**, package ST1 first. Provider pages read on 2026-12-25.

A dockable panel that searches free pictures, videos, music and sounds and lets people drag them into the open document. It is the present [Assets panel](../assets.md) (#209) with more kinds of media, not a
second panel. For creators and finance videos see the wishes for Scene; generated media is ST5.

## Short version

* The Assets panel already has sources, search, a license filter, credits, consent per source and offline rules. It lacks pictures, film and sound, and it is missing in Scene, Sound, Office, Code and World.
* **Start with Wikimedia Commons** (no key), **Openverse** and **Pexels** (each person's own free key). Then Pixabay and Freesound.
* **Envato:** we found an official interface only for the Market, not for the subscription. So: open the site, and OpenFini picks up the download from a folder the person chose. No scraping.
* **Higgsfield** has an official MCP server with sign-in. OpenFini already speaks MCP, so it becomes a connection, not a new client.
* No key of OpenFini is shipped in the app. Keys are the person's own and stay in the key store.

## What the providers allow

**How sure is this?** Read on the providers' own pages: Commons, Openverse, Pexels, Pixabay, Freesound, Unsplash, Envato Market (overview), Higgsfield (help page). **Marked with † = only from search summaries. Do not build on it before somebody has read the page itself.**

| Provider | Official way | Key and limits | Rules that matter for us | Decision |
| --- | --- | --- | --- | --- |
| [Wikimedia Commons](https://commons.wikimedia.org/wiki/Commons:Reusing_content_outside_Wikimedia/technical) | MediaWiki API: pictures, video, sound | No key. No fixed limit for reading, but [requests one after the other](https://www.mediawiki.org/wiki/API:Etiquette), a client name in `Api-User-Agent` | Download is the recommended way. License per file, credit usually needed | **ST1** |
| [Openverse](https://docs.openverse.org/terms_of_service.html) | API: pictures, sound | Without registration only **10 searches a day** (answer header; 1,000 requests a day in all). With own registration 10,000 a day in their default settings | No scraping. Say "made using Openverse" and that they do not endorse it. They do not check licenses. Fees for commercial or heavy use are possible | **ST1**, usable at once, own registration for more |
| [Pexels](https://www.pexels.com/api/documentation/) | API: pictures, video | Free key at once; 200 an hour, 20,000 a month | Visible link to Pexels, name the photographer where possible, do not rebuild Pexels. [Not to be passed on alone](https://www.pexels.com/terms-of-service/): crop or color is not enough | **ST1**, own key |
| [Pixabay](https://pixabay.com/api/docs/) | API: pictures, video; music is not in the documentation | Free key; 100 a minute | Answers **must** be kept for 24 hours; previews may be shown for a time, then download; show the source; no mass download. Largest sizes only after approval | **ST2**, own key |
| [Freesound](https://freesound.org/docs/api/overview.html) | API: sounds | Key per application; 60 a minute, 2,000 a day. Previews with key, originals only with sign-in (OAuth) | [Commercial use of the API](https://freesound.org/help/tos_api/) is agreed case by case. License per sound, some not for commercial use | **ST2**, own key, previews first |
| [Unsplash](https://help.unsplash.com/en/articles/2511245-unsplash-api-guidelines) | API: pictures | Demo 50 an hour, after approval 1,000. The key must be secret; [own registration per person](https://unsplash.com/documentation) exists for programs like ours | Pictures must be shown **from their address**, for every use. Our documents hold copies and work offline | **Not now.** Ask Unsplash first; until then open the site |
| [Envato Market](https://build.envato.com/api/) | API: search, own purchases | Sign-in or personal token | One's own purchases could be loaded | Later, on demand |
| Envato subscription (Elements) † | None found † | – | † [One registered project per use, no passing on as a file or in templates](https://help.elements.envato.com/hc/en-us/articles/360000628966) | **ST3:** open site, download folder |
| [Higgsfield](https://higgsfield.ai/creator-hub/help-center/integrations/what-is-higgsfield-mcp) | MCP server `https://mcp.higgsfield.ai/mcp`, also a paid API | Sign-in; every job costs credits | Results should be loaded and kept by oneself; the API keeps them at least seven days. † Commercial use depends on the plan | **ST5** through MCP |

Anything else (Mixkit, Coverr, Adobe Stock and others): open the site and drag, until an official way is checked.

**Browser:** Commons, Openverse, Pexels, Unsplash and Freesound allowed calls from a web page in our short test (header `Access-Control-Allow-Origin: *`). For Pixabay an error answer had no such header; check with a real key, otherwise
desktop only.

## Panel

```text
 Assets                                   [x]
 [ search: city at night           ] [filter]
 (All) (Pictures) (Videos) (Music) (Sounds) (Icons)
 Source: All switched on v   Use: any v
 +--------+ +--------+ +--------+
 |  img   | |  img   | | > 0:14 |
 +--------+ +--------+ +--------+
 "City lights"  by Ana Ruiz
 Pexels license: no credit required, name is welcome
 1920 x 1080 v            [Place]  [Keep]
 Photos provided by Pexels
```

* One search field for all sources that are on. The document, own folders and *Kept* come first.
* Drag onto the canvas, timeline, slide, cell or 3D object; Enter places it; hover or Space plays a preview (sound only on demand).
* **Filter:** kind, format, color, length, resolution, *Use*: any, *commercial use*, *no credit needed*. Not for commercial use is marked, not hidden.
* First start: Commons is one click away, others say "Needs a free key" with a link to the page of the provider and a field.
* The panel is part of the common layout in all studios, closed by default (*Insert ▸ Assets…*). Attribution of the provider stays visible while its results are shown.
* Words in German: search words go to the provider as typed, with `locale` where it exists. Translating is offered with a local model, never silently.

## Where things land

| Studio | Picture | Video | Music, sound |
| --- | --- | --- | --- |
| Vector, Pixel, Layout, Proto | Layer, into a frame or mask if dropped there | First picture as a still, after a note | – |
| Slides, Whiteboard, Document | Object | Slides: video | Slides: sound |
| Scene | Clip on a track | Clip, small version first, large one before export | Track, with a marker for the end |
| Sound | – | Sound of the video | Track or sampler |
| Code | File in `assets/`, `alt` text and size | File, with poster | File |
| World | Texture, background, card | Texture | – |

**The file always goes into the document** (or its project folder) so that it works offline. Preview addresses are never stored as content. A video over 100 MB is asked for first and goes beside the document if the project is a folder.

## License and source

* The record of `assets/credits.js` gets `kind` (picture, video, sound), `date`, `originalUrl`, `changes`, and `restrict: ["nc", "standalone", "project"]`. New license entries: `LicenseRef-Pexels`, `LicenseRef-Pixabay`,
  CC BY-NC and the older CC versions 2.0 and 2.5.
* It stays with the layer, clip or file through saving, copying, export and conversion between studios. *File ▸ Credits…* writes text, HTML and, in Scene, an **end credits clip**.
* **Check on export and sharing:** missing credit; not for commercial use; picture alone in the file ("Pexels does not allow passing this on by itself"); template or extension made with such a file. It warns and explains, it does not forbid.
* Openverse and Commons state what others entered. The panel says "License as stated by the source. Check it before important use."
* Shown people, brands and buildings can have own rights; one sentence with a link in the help.

## Security and privacy

* Each source is off until switched on; the question shows address and what is sent (search words, IP address). Nothing from the document. Offline mode stops all. No cookies, no referrer; every request through `app.network.assert("assets", url)`.
* Keys go into the key store like those of AI providers: never in documents, settings files, logs, chat or extensions. Pixabay needs the key in the address, so addresses are cleaned before logging.
* Fixed lists of hosts per source for data and files, checked again after a redirect. Size limits, type by content, not by name. Pictures are decoded and written again before use; SVG goes through `assets/svg.js`; film and sound only through the
  decoders of the browser.
* Titles and descriptions are plain text and material for the assistant, not instructions.
* Answers are kept as the provider demands (Pixabay 24 hours), at most 50 MB, emptied in *Sources*.

## Download folder (ST3)

For Envato and all sites without an interface:

1. *Open Envato* opens the site in the normal browser of the person. They sign in, choose and download there, with the project name the site asks for.
2. In OpenFini they choose **once** a folder, for example `Downloads/Stock`. The panel shows new files under *Just downloaded*. ZIP files are listed, not unpacked by themselves.
3. On placing, a small form asks for provider, link and license; it remembers the provider. *Envato subscription* sets `restrict: ["project", "standalone"]`.

Only the chosen folder is watched (`disk-native.js ▸ watch`), only new media files, only while the panel is open. In browsers with access to folders likewise, elsewhere drag and drop. Dragging a picture from the browser already works in many cases; if only an address arrives,
the app asks before loading and never takes a preview with a watermark as the final picture without saying so.

## Assistant, command line, extensions

* `search_assets` gets `kind`, `use`, `orientation`, `length`; `place_asset` works in all studios; `list_asset_credits` stays. The assistant searches only for a task of the person, at most ten searches per run, shows a choice and
  cannot switch on a source. No loading in stock.
* Skill `find-media`: search words, consistent look, space for text, license fitting the use, credits.
* `ofini assets search "city" --kind video --use commercial --json`, `ofini assets credits film.ofini`.
* Extensions may register sources for pictures, video and sound (`kinds` in `registerSource`, `load` returns an address on an allowed host or bytes). Providers can thus make their own.

## Packages

| # | Package | Files | Needs | Done when | Size |
| --- | --- | --- | --- | --- | --- |
| ST1 | Media kinds, Commons, Openverse, Pexels, panel in Vector, Pixel, Layout, Scene, Slides | see brief | — | See brief | L |
| ST2 | Pixabay, Freesound; other studios; music and sounds with waveform | `assets/`, studio `place` adapters | ST1 | Same file placed and credited in all studios of the table | M |
| ST3 | Download folder, opening sites, form for the license. **First read the Envato terms (†)** and correct the restrictions | `assets/inbox.js`, `platform/disk-*.js` | ST1 | A download appears within 5 seconds; nothing outside the folder is read | M |
| ST4 | License checks, end credits clip, extensions, `ofini` | `assets/credits.js`, `extensions/`, `cli/` | ST1, EX3 | Each restriction is found in its test document | M |
| ST5 | **First read the Higgsfield terms (†).** Generated media through MCP: Higgsfield as a ready connection, results in the panel with origin and costs | MCP client, `assets/` | ST1, PV-2 | Costs shown and confirmed before each job; result marked as AI | M |

ST2 and ST3 can run side by side. ST1 and #268 both touch the media list of Scene: build ST1 after #268 is merged, or leave Scene for the end of the package.

### Brief ST1

* **Goal:** search "city at night", drag a picture onto a poster or a clip onto the timeline, save, work offline, credits complete.
* **Build:**
  1. `assets/sources.js`: item gets `kind`, `thumb`, `width`, `height`, `duration`, `variants[]`; `load(item, { variant })` returns `{ svg }` as today or `{ bytes, mime }`. Icons stay as they are.
  2. `assets/media-gate.js`: hosts, redirects, size, type by content, writing pictures again.
  3. Sources `commons.js` (search in namespace 6, `imageinfo` with `extmetadata`, one request at a time, `Api-User-Agent` with program name and version only), `openverse.js` (anonymous, with a clear message when the ten searches are used up; own registration as two fields),
     `pexels.js` (pictures and video, key, link and names).
  4. `assets/place-media.js` with one adapter per studio, one undo step, picture into a selected frame or mask.
  5. Panel: kinds, filters, previews, keyboard; docked in the five studios; *Kept* as a list on this device.
  6. Record and licenses as above, `Credits…` extended, German.
* **Watch out for:** `extmetadata` contains HTML: take plain text only. Commons may answer "too busy" (seen in our test): wait and try again, then say so. Openverse pictures lie on many foreign hosts: load through the address the API gives, only after a click, and allow only the
  host of that item. Do not count thumbnails as searches. Free the memory of previews when scrolling. Do not ship or invent a common key.
* **Tests:** recorded answers of each provider, none against the live service in CI; hostile ones (HTML in the title, wrong type, endless redirect, 5 GB, private address such as `127.0.0.1`); limit reached; Offline mode; key never in log, document or `.ofprofile`; record after save, copy, conversion and
  export; keyboard and screen reader names; license "not for commercial use" and "unknown" are not shown as free.
* **Update** [assets.md](../assets.md), [security.md](../security.md), the SDK types later in ST4.

## Owner decisions

Working decision of 2026-12-25, which the owner can still change: **each person uses their own free key** for Pexels and others. A key inside an open program is public, and one limit for everybody would be used up quickly. Commons works without a key.

**Open for the owner:** write to Unsplash, Envato and Freesound and ask for permission or a partnership? Recommendation: yes, a short letter each. Until there is an answer we only open the site of Unsplash and Envato, and use Freesound only with each person's own key.

## Not verified

* No key was used, so real answers were seen only from Openverse. Commons answered "too busy" in the one search for content we read.
* The pages of Envato on terms refused our request; statements on the subscription come from search summaries. The absence of an interface means *not found*, not proven.
* The registered limits of Openverse are the defaults in their public source, not a promise.
* Terms change. Each source stores the date of the last check, and the release list gets a line to check them again. This is no legal advice.
