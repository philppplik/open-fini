# Concept: the creator kit of Scene Studio

Status: **plan**, 2026-12-25, for the releases after 1.4.0-beta.3. It answers: *what do people need who make finance
videos, webinars, live shows, livestreams and films from stock footage, and in which order do we build it?*
Based on [scene-next.md](scene-next.md); how things work today is in [scene-studio.md](../scene-studio.md). The needs in
section 1 are our own reasoning from the owner's request. No users were interviewed and no market figures were looked up.

## 1. Who makes what

| People | A typical piece | What takes them long today |
|---|---|---|
| Finance and business explainers | 3 to 10 minutes: hook, agenda, chart after chart, table, conclusion, disclaimer; the same as 9:16 shorts | Charts are screenshots; new numbers mean new pictures; number formats are wrong in the second language |
| Webinar hosts | Waiting screen with countdown, speaker cards, agenda, poll, questions, break, thanks | One look across ten slides and overlays, changed for every date |
| Live shows and streams | Start soon, lower thirds, score, question of the audience, "back soon", end | Values that change *while* it runs, and a transparent ground in the streaming program |
| Films from stock footage | Clips, a voice, captions, chapter cards, a call to act, credits | Rhythm, captions word by word, and a common look over foreign pictures |

They usually combine a template subscription, a chart tool, a caption service and a streaming overlay service. Each has
its own look, its own account and a copy of the data. Scene can hold all of it in one editable file, offline.

## 2. What we have and what is missing

| Area | There | Missing |
|---|---|---|
| Charts | Columns, bars, line, area, ring; one row of values; build-up | Several series, axis with unit, candles, race, waterfall, heat map, gauge, tile map; a line that *runs* while its axis follows |
| Numbers | Counter with separators and unit | Currencies and short forms (1.2 bn / 1,2 Mrd.) in German and English |
| Data | Lines "Mon: 3" typed in | Tables with headers, CSV, a range of our Spreadsheet, a web address; refresh |
| Overlays | Lower thirds, news band, callout, follow, progress | Price tag, ticker with values, countdown, scoreboard, poll, question, speaker cards, split screens |
| Live use | Video and GIF export | One offline web page with transparent ground and values that change while it runs |
| Captions | SRT/VTT, four styles, transcript through a speech engine | Word by word styles, editing words, speakers, safe zones, translation in place |
| Credits | One rolling template with rows | Reading a pasted script; columns, groups, logos, cards, a speed without flicker |

## 3. Rules for finance

* **A chart names what it shows.** Headline, unit, period and source are controls of every chart. The example source says
  that the data is invented.
* **The axis is honest.** Columns, bars and areas start at zero. A line may start higher, and then the axis shows its
  numbers. Two measures never share one plot with two scales; several lines are compared as an index.
* **No advice.** Examples use invented names, never real companies, and no forecasts. A disclaimer block is part of the kit;
  its words are the user's own responsibility, and the assistant says so.
* **Up and down are never told by color alone**: there is a sign or an arrow as well.
* **Nothing is fetched by itself.** Data comes from what is typed or pasted, from an open Spreadsheet, or from an address
  the user enters and allows. The film keeps the last values, so it renders offline and the same every time.

## 4. How it is built

* **Tables as a control.** A new control type `table` holds column names and rows. The same table feeds a chart, a race, a
  heat map or a list. Pasted cells, CSV, German and English numbers are read by one parser.
* **Charts stay shapes.** The chart shape gets the new kinds and one progress value `p`; the frame stays a pure function of
  model and time. Old charts draw exactly as before.
* **Number formats by name** (`eur`, `usd`, `pct`, `short` …) and by language, shared by texts, counters and axes.
* **A link beside the values.** A clip remembers where a table came from (spreadsheet range or address) and can refresh it.
* **Overlay page.** The export writes model, engine and font into one HTML file. Values change through the address, through
  a small control page, or through messages; nothing leaves the computer.
* **Captions from words.** A caption clip keeps its words with times; the style draws them. Editing a word keeps its time.
* **Extensions.** The interface reaches into Scene already: an extension with a panel may call the `scene_*` tools
  (except import, transcription and export) as one undo step. The credits tool is built that way.

## 5. Waves

| Wave | For people | Parts |
|---|---|---|
| **A Finance** | A finance explainer from a pasted table | Tables, number formats, chart kinds, links, 16 or more templates, assets, tools, skill |
| **B Creator and live** | A stream or webinar with one look | Subscribe, like, bell, chapter, waiting and break screens, score, poll, question, speakers, split screens; overlay page |
| **C Captions** | Captions like the big apps, editable | Word styles, transcript panel, speakers, safe zones, translation, SRT and VTT |
| **D Credits** | A script becomes credits | Parser, layouts, roll and cards, extension |

Then short films made from the kit, and the general generators (pattern, logo reveal, scenery).

Each wave is one pull request with contact sheets. Every template exists in English and German and in 16:9, 9:16, 1:1
and 4:5. A template that looks like a stock slide is dropped, not counted.
