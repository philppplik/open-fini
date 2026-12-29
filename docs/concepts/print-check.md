# Concept: print traffic light and catalog from a table

Status: **plan**, approved as A6 and A7 in the [backlog](ideas-backlog.md), not built. Checked on 2026-12-26 against 1.4.0-beta.3.

Two parts that share the Layout studio and nothing else. They can be built by two agents at the same time.

## Part 1: traffic light

### What exists

`engine/color/preflight.js` finds RGB, spot colors, too much ink, pictures under 300 ppi, transparency, missing bleed, fonts that are not embedded and a missing print profile. It is shown in a dialog
(*Preflight*) and as the tool `preflight_pdf`. Each finding has a page, but **no object, no repair and no advice**, and nothing says "you can send this now".

### The first useful version

A light in the status bar of Layout, for Vector and Pixel in the export dialog:

* **Green, "Ready for print"**: nothing found that we can check. **Yellow, "Look at this"**: may be on purpose. **Red, "Will go wrong"**.
  Each has its own shape and word, not only a color.
* A click opens the list: one sentence per finding, *Show* (selects the object) and, where possible, *Fix*. *Fix All* repairs what is safe and says what it did.
* First question, once per document: "Who prints it?" *Online print shop*, *Office printer*, *Print shop with own rules*. This sets profile, bleed and ink limit.

| Finding | Repair | Where |
| --- | --- | --- |
| RGB, wrong profile, missing print profile | Convert | Only in the exported file |
| Too much ink | Reduce with the same look | Only in the exported file |
| No bleed, but the picture is larger than its frame | Extend the frame 3 mm | Document, one undo |
| No bleed, plain color at the edge | Extend the area | Document |
| No bleed, picture ends at the edge | Offer: scale up 3 %, or mirror the edge | Asks first |
| Picture too coarse | Shows how large it may be; never invents detail silently | Asks first |
| Text closer than 3 mm to the edge, line thinner than 0.25 pt, small text in four colors, white that overprints | Move, thicken, set black; new checks | Asks first |
| Font may not be embedded | Text as outlines (EX6) | Only in the exported file |

**Honest:** green means "none of our 14 checks found a fault". It does not promise a good print, and the list links to what we do not check (trapping, folding, paper).

**Data:** a finding becomes `{ code, severity, page, nodes: [id], params, fix?: { id, safe } }`. The old fields stay, so extensions keep working. In the document only `print: { purpose, ignore: [{ code, node, why }] }` is new and optional.

**Assistant, `ofini`, MCP:** `print_check`, `print_fix { fixes }`, `print_ignore` (asks for a reason); `preflight_pdf` stays as a short form. `ofini check flyer.ofini --print offset --json`, `--fix -o flyer-fixed.ofini`, exit code 2 on red. Skill `print-ready`.

## Part 2: catalog from a table

### What exists

Data merge fills `<<Field>>` in **one copy of the page per row**. A price list with 200 articles becomes 200 pages. Master pages, tables and a spreadsheet exist.

### The first useful version

1. *Insert ▸ Catalog*: choose a table (CSV, XLSX or a sheet of the project).
2. Design **one** entry: picture, name, price. Fields are chips that can be dragged in.
3. Pull the frame on the page; entries fill it by columns and rows and go on to further pages. *Sort by*, *Group by* (with a heading per group) and *Only where…* are three menus.
4. The table changes: "3 prices changed, 1 article is new, 2 pictures are missing", with *Show* and *Update*. Changes by hand on single entries stay and are marked.

```jsonc
{ "type": "catalog", "source": { "file": "articles.xlsx", "sheet": "2027", "hash": "…" }, "key": "sku",
  "entry": "g12", "cols": 3, "gap": 12, "sort": ["name"], "group": "category", "where": [],
  "own": { "A-1007": { "price": { "fill": "#c00" } } }, "rows": [ "…last read rows…" ] }
```

* **The key** (article number) connects row and entry. Without a unique column OpenFini says so before anything is placed.
* The rows last read are in the file, so a catalog opens without its table. Limits: 5,000 rows, 100 fields.
* Texts from a table are text: no HTML, no formulas; pictures only from the project folder, addresses only after a yes.
* **Migration:** a new object type means a new `.ofini` version, written only for files that use it. *Release Catalog* turns it into normal objects.
* Text too long for its place is reported by the light. Contents and index come from the existing functions.

**Assistant, `ofini`, MCP:** `catalog_create`, `catalog_update` (first the list of changes, then a yes), `catalog_describe`. `ofini catalog update prices.ofini --data new.csv --pdf out.pdf` for the monthly price list. Skill `catalog-design`.

## Packages

| # | Package | Files (main) | Needs | Done when | Size |
| --- | --- | --- | --- | --- | --- |
| PC1 | Findings with object, light, list, safe repairs | `engine/color/preflight.js`, new `engine/export/fixes.js`, `ui/color-settings.js` | — | 30 files with known faults: found, repaired, clean on a second run; undo restores everything | M |
| PC2 | New checks, repairs that ask, in the export dialog | same, `ui/export-dialog.js` | PC1, EX1 | No false alarm in 20 good files | M |
| PC3 | Catalog object, flow, sort, group | new `engine/layout/catalog.js`, `engine/layout/data-merge.js`, `ui/panels/` | — | 1,000 rows placed in under 3 seconds on a normal laptop; same result from `ofini` | L |
| PC4 | Update with list of changes, own changes, menus with allergens (A13) | same | PC3 | 50 changed rows: exactly these entries change | M |

PC1 and EX3 of the [export plan](export.md) are the same work: whoever starts first builds it, the other uses it. Sample projects: plant catalog (made-up nursery), café menu.

**Left out:** trapping, a promise in the name of a print shop, live connections to shop systems, two-way editing from page to table.

## Owner decision

None that blocks the start.
