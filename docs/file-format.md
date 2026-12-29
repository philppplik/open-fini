# The `.ofini` file format (versions 1 to 5)

An OpenFini document is a **ZIP archive** (MIME type `application/vnd.openfini+zip`). Everything is plain
JSON plus the original image bytes, so documents can be inspected and repaired with standard tools.

```
Document.ofini
├─ mimetype              "application/vnd.openfini+zip" (stored, first entry)
├─ document.json         structure, styles and text
├─ assets/<id>.<ext>     original bytes of placed images (png, jpg, webp, gif, avif, …)
├─ pixels/<nodeId>.png   one lossless PNG per pixel layer or mask
├─ office/media/<id>.<ext>  images of an Office Studio document (only when "office" is present)
├─ office/<kind>/…          media of other project kinds; World mesh bodies as office/world/mesh/<sha256>.ofwm
└─ thumbnail.png         preview of the first page (≤ 256 px)
```

## `document.json`

```jsonc
{
  "format": "openfini",
  "version": 1,
  "id": "d_…", "name": "My Poster", "dpi": 300, "unit": "mm", "studio": "layout",
  "createdAt": 1760000000000, "modifiedAt": 1760000000000,
  "pages":   [ { "id": "p_…", "name": "Page 1", "x": 0, "y": 0, "w": 2480, "h": 3508,
                 "bg": "#ffffff", "masterId": null,
                 "margins": {"top":142,"right":142,"bottom":142,"left":142},
                 "columns": 2, "gutter": 12, "bleed": 35,
                 "guides": {"h": [], "v": []},
                 "root": { /* group node */ } } ],
  "masters": [ /* same shape as pages */ ],
  "assets":  [ { "id": "a_…", "name": "photo.jpg", "mime": "image/jpeg", "w": 4000, "h": 3000 } ],
  "stories": { "s_…": { "id": "s_…", "story": { "paragraphs": [ … ] }, "defaults": { "char": {…}, "para": {…} } } },
  "styles":  { "paragraph": { "st_…": { "name": "Body", "attrs": {…}, "char": {…} } }, "character": {} },
  "swatches": [ { "id": "sw0", "name": "#000000", "color": "#000000" } ],
  "slices":  [ { "id": "sl_…", "name": "Hero", "page": "p_…", "x": 0, "y": 0, "w": 800, "h": 400, "format": "png", "scale": 2, "quality": 0.9 } ],
  "settings": { "snap": true, "grid": { "type": "square", "size": 32, "subdivisions": 4, "visible": false }, "guidesVisible": true, "facing": false }
}
```

`settings.grid` may also carry `sizeY`, `angleA`, `angleB`, `rotation`, `originX`, `originY`, `spokes`, `color` (null =
the theme's grid color) and `opacity`; `type` is one of square, rect, isometric, dimetric, axonometric, triangular,
hex, polar ([grids.md](grids.md)). Missing fields take their defaults, so older files open with a square grid. A page's
`guides` may carry angled guides next to `h` and `v`: `"a": [{ "x": 0, "y": 300, "angle": 45 }]` (page coordinates,
degrees counter-clockwise); older readers ignore them.

### Master pages

A page names its master in `masterId`; on a master, `masterId` names the master it is based on. Optional fields (format
version 5, `engine/layout/masters.js`):

* master `"spread": true`: `w` is twice the page width; the left half is for left pages (even numbers), the right half for right pages;
* page or master `"overridden": ["n_…"]`: master items that are not drawn from the master here, because they were changed or hidden;
* node `"fromMaster": { "item": "n_…", "dx": 0, "own": ["fill"] }`: this item stands for master item `item`. It is stored
  complete; the properties in `own` belong to the page (`"story"`: its text), all others are kept equal to the master item
  (`dx`: horizontal shift from master to page).

Text runs with `attrs.field` show a value per page: `pageNumber`, `pageCount`, `date`, `docName`, `pageName`, `heading` or
`heading:<paragraph style id>`.

### `source` (display only)

`"source": { "name": "notes.txt", "format": "txt" }` is written when the document was opened from a file and File ▸ Save
still writes it in that format (see [file-compat.md](file-compat.md#saving-back-to-the-original-format)). It is metadata for
display: readers must ignore it, and OpenFini never restores a file location from it (a path or handle is not part of the
file). The key is absent for documents created in OpenFini or once the document became an `.ofini` document.

### Nodes

Every node has `id`, `type`, `name`, `visible`, `locked`, `opacity` (0–1), `blend` (CSS blend-mode name),
`m` (the 2×3 matrix `[a,b,c,d,e,f]` from local to parent space, same convention as Canvas
`transform()`), `fx` (live effects) and optional `children` and `mask`.

| `type` | Extra fields |
| --- | --- |
| `group` | `children` |
| `rect` | `w`, `h`, `r` (`[tl,tr,br,bl]`), `fill`, `stroke` |
| `ellipse` | `w`, `h`, `fill`, `stroke` |
| `polygon` | `w`, `h`, `sides`, `cr`, `fill`, `stroke` |
| `star` | `w`, `h`, `points`, `ratio`, `cr`, `fill`, `stroke` |
| `path` | `path` (see below), `rule` (`nonzero` \| `evenodd`), `fill`, `stroke` |
| `text` | `storyId`, `w`/`h` (`null` = artistic text), `columns`, `gutter`, `insets`, `vAlign`, `flowIndex`, `linked`, `fill`, `stroke` |
| `image` | `assetId`, `w`, `h`, `smooth` |
| `pixel` | `w`, `h` — pixels live in `pixels/<id>.png` |
| `table` | `cols` (widths), `rows` (minimum heights), `cells` (rows × cols of `{v, rs?, cs?, m?, bold?, align?, fill?, fmt?, borders?, …}`), `headerRows`, `headerCols`, `tstyle` (resolved table style), `styleId?`, `colFmt`, `autoHeight`, `repeatHeader?`, `alt?` |
| `chart` | `w`, `h`, `chart` (`{type, title, subtitle, data:{categories, series:[{name, values, color?}]}, source:{tableId, range?, seriesIn, header, labelCol}|null, options}`), `alt?` |
| `adjust` | `effect` (`{group, id}` — group is `adjustment`, `filter` or `develop`), `params` |

**Paint** (`fill`, stroke `fill`): `{"type":"solid","color":"#rrggbb","alpha":1}` or a gradient
`{"type":"linear"|"radial"|"conic", "stops":[{"o":0,"color":"#…","alpha":1}], …}` with coordinates in unit
bounding-box space (0–1): linear `x0,y0,x1,y1`; radial `cx,cy,r,fx,fy` (`r` relative to the longer side, `fx,fy` the focal
point); conic `cx,cy,angle` (radians, clockwise from the right).

Optional gradient fields (format version 4, `engine/paint/gradient.js`; absent means the default): `steps` (2–64 hard
bands), `spread` (`"repeat"`|`"reflect"`, default `"pad"`), `space` (`"linear"`|`"oklab"`, default `"srgb"`), and per stop
`mid` (0–1, the midpoint towards the next stop, default 0.5) and `ease` (`"smooth"`).

**Mesh gradient** (`fill` of shapes only, format version 3): `{"type":"mesh","rows":R,"cols":C,"smooth":true,
"points":[…]}` with (R + 1) × (C + 1) grid points in row-major order, each `{"x","y","color":"#rrggbb","alpha",
"l":[dx,dy],"r":[…],"t":[…],"b":[…]}`. Positions are in unit-bbox space like the gradients above; `l`/`r`/`t`/`b` are
the Bézier handles towards the left, right, upper and lower neighbor as offsets from the point (`[0,0]` on the outer
border). Patch (i, j) is the Coons patch of the four cubic edges around it; `smooth: true` interpolates colors
bicubically (Catmull-Rom over the grid), `false` bilinearly per patch. R and C are 1..24. Readers sanitize the grid on
open (`engine/paint/mesh-gradient.js ▸ normalizeMesh`); a grid that does not fit its `rows`/`cols` becomes no fill.
Mesh fills on text or strokes are drawn with their mean color.

**Stroke**: `{fill, width, align:"center"|"inside"|"outside", cap, join, miterLimit, dash, dashOffset}`.

**Path**: `{"subpaths":[{"closed":true,"nodes":[{"x":0,"y":0,"ix":null,"iy":null,"ox":10,"oy":0,"t":"smooth"}]}]}`
— anchors with absolute control points for the incoming (`ix`,`iy`) and outgoing (`ox`,`oy`) handles.

**Credits** (`credits`, optional): license records of placed assets on the shapes made from them, also on layers of Proto
designs: a list of at most 32 `{ source, name, set, author, license, licenseName?, licenseUrl?, url? }`, `license` an
SPDX id or empty ([Assets panel](assets.md#licenses-and-credits)).

**Effects** (`fx`): `dropShadow`, `innerShadow`, `outerGlow`, `innerGlow`, `outline`, `colorOverlay`,
`blur`, each with `enabled` and its parameters.

### Text stories

A story is a list of paragraphs, each with `runs` (`{text, attrs}`) and optional paragraph `attrs` and
`styleId`. Run attributes include `fontFamily`, `fontSize`, `fontWeight`, `fontStyle`, `color`,
`underline`, `strike`, `tracking`, `baselineShift`, `caps` and `field` (`pageNumber`, `pageCount`,
`date`). The exact schema is in [engine-contracts.md](engine-contracts.md#3-text-model).

### Tables and charts

A `table` node stores its whole model (see [layout-tables-charts.md](layout-tables-charts.md)); cell text starting with `=` is a formula, evaluated at render time. Merged cells: the origin cell has `rs` / `cs`, covered cells have `m: [row, col]`. A `chart` node stores its definition, never generated geometry; with `source` set the data comes from the table node with that id in the same document (the stored `data` is a cache). Document-level `tableStyles` is `{ id: { name, style } }`. Readers that do not know these types render nothing for them.

### Office documents (`"office"`)

**Kinds (Office Suite, additive since 0.10).** `"office"` may carry `"kind"`: `"document"` (the word processor below;
the field is then omitted, so these files are byte-for-byte what earlier versions wrote), `"sheet"`, `"slides"`,
`"board"` or another registered app kind ([office-suite.md](office-suite.md)). For any other kind the rest of the object
is that app's model (documented by the app), its media live under `office/<kind>/media/<id>.<ext>` instead of
`office/media/`, and the writer stamps `"version": 2` (see [Versioning](#versioning-and-migration)). A reader without
an app for a kind keeps the object unchanged and saves it back as it was.


**Whiteboards** can hold `ink` elements and frames with `explain` ([office-board.md](office-board.md#model)). Both are
additive.

**Scenes.** A Scene Studio document uses the same container with `"kind": "scene"` (its `studio` is `"scene"`):
the model (version 2: keyframe tangents and nested compositions; version 3: anchor points, nested keyframes, time
remapping of video; version 4: referenced media; every addition optional, so older files load unchanged) is
described in [scene-studio.md](scene-studio.md#data-model), and each media item additionally carries
`kind` (`video`, `audio`, `image`), `duration` (seconds) and `hasAudio`; its bytes are stored under
`office/scene/media/<id>.<ext>`.

*3D scenes* (scene version 5): a media item of kind `world` holds a whole World document as its bytes, and `links` says
which original it came from ([scene-studio.md](scene-studio.md#data-model)).

*Referenced media* (scene version 4, written by the desktop app, [scene-studio.md](scene-studio.md#referenced-media)):
a media item without `file` carries `path` (absolute path of the file), `size` (bytes), `hash` (`"fp1:"` + SHA-256
hex of the size as text, a colon and the first and last MiB) and, when the project was saved to a path on the same
drive, `rel` (path relative to the `.ofini` file's folder, `/`-separated). There is no archive entry for it. Readers
keep such an item without bytes and look for the file; copies written for other people (`saveOfini(doc, {
embedMedia: true })`) store the bytes as usual and drop these fields. No document format bump: OpenFini before
scene version 4 drops the item and its clips when it opens such a file. The File Doctor accepts referenced items.

A document created in or opened by the Office Studio has an `"office"` object in `document.json` (its `studio` is
`"office"`; the design `pages` hold one empty page used for the thumbnail). It is the word-processing model of
[`engine/office/model.js`](../app/src/engine/office/model.js), lengths in points:

```jsonc
"office": {
  "type": "office-document", "version": 1,
  "meta":   { "title": "", "author": "", "subject": "", "keywords": "", "created": "2026-…", "lang": "en-US" },
  "page":   { "size": "A4", "width": 595.28, "height": 841.89, "orientation": "portrait", "columns": 1, "columnGap": 36,
              "margins": { "top": 70.87, "right": 70.87, "bottom": 70.87, "left": 70.87, "header": 36, "footer": 36 } },
  "styles": { "Normal": { "name": "Normal", "type": "paragraph", "para": { "spaceAfter": 8, "lineHeight": 1.15 }, "run": { "font": "Calibri", "size": 11 } },
              "Heading1": { "name": "Heading 1", "basedOn": "Normal", "next": "Normal", "outline": 1, "para": {…}, "run": {…} } },
  "blocks": [
    { "type": "paragraph", "style": "Heading1", "runs": [ { "text": "Intro" } ] },
    { "type": "paragraph", "style": "List", "list": { "kind": "bullet", "level": 0, "id": "l1" }, "props": { "align": "left" },
      "runs": [ { "text": "bold", "b": true }, { "type": "break" }, { "type": "image", "media": "img1", "width": 120, "height": 80, "alt": "…" },
                { "type": "footnote", "id": "fn1" }, { "type": "field", "field": "page" } ] },
    { "type": "table", "cols": [150, 150], "borders": { "style": "single", "width": 0.5, "color": "#808080" },
      "rows": [ { "header": true, "cells": [ { "blocks": [ … ], "colspan": 2, "shading": "#ffeeaa" } ] } ] },
    { "type": "pageBreak" }, { "type": "rule" }
  ],
  "header": [ /* paragraphs */ ], "footer": [ /* paragraphs */ ],
  "footnotes": { "fn1": [ /* paragraphs */ ] },
  "media":  { "img1": { "id": "img1", "mime": "image/png", "name": "photo.png", "w": 800, "h": 600, "file": "office/media/img1.png" } }
}
```

Run marks are `b`, `i`, `u`, `s`, `va` (`"sub"` / `"super"`), `color`, `highlight`, `font`, `size` (pt) and `link`.
Covered cells of a merge are simply absent (HTML-style `colspan` / `rowspan`). Readers validate the object with
`normalizeDoc()`, which drops unknown fields and clamps values.

### Proto designs

A Proto Studio design (Labs; [concept](concepts/proto-studio.md#3-document-model), [ADR 0034](adr/0034-proto-studio.md))
uses the same container: `"studio": "proto"` and `"office": { "kind": "proto", …model }`, media bytes under
`office/proto/media/<id>.<ext>`. The model is pure JSON with its own integer `schema` (currently 1):

```jsonc
"office": {
  "kind": "proto",
  "schema": 1,
  "meta": { "title": "Checkout", "created": "2026-12-01T10:00:00Z", "unit": "px", "app": "OpenFini" },
  "pages": { "p1": { "id": "p1", "name": "Screens", "ord": "V", "bg": "#f4f4f5", "flows": [] } },
  "nodes": { "n1": { "id": "n1", "type": "frame", "name": "Home", "page": "p1", "parent": null, "ord": "V", "w": { "mode": "fixed", "value": 390 }, "h": { "mode": "fixed", "value": 844 }, "layout": { "type": "flex", "dir": "column", "gap": 8 } } },
  "vars": { "collections": {}, "items": {} },
  "styles": {},
  "breakpoints": [{ "id": "base", "w": 1280 }, { "id": "md", "w": 991 }, { "id": "sm", "w": 478 }],
  "code": { "links": {}, "tokensFile": null },
  "media": { "m3": { "id": "m3", "mime": "image/png", "name": "bag.png", "w": 640, "h": 480, "file": "office/proto/media/m3.png" } }
}
```

* **Nodes** are a flat map; `parent` is a node id or `null` for a top-level layer of its `page`, and `ord` is a
  fractional order key ([`collab/fractional.js`](../app/src/collab/fractional.js): base-62 digits, never ending in `0`);
  siblings sort by `ord`, then by id. Every field and its CSS meaning: the concept's
  [§3.2 to §3.5](concepts/proto-studio.md#32-nodes). Fields with a default may be omitted (`engine/proto/schema.js` ▸
  `FIELD_DEFAULTS`).
* **Validation** (`engine/proto/validate.js`) checks types, references (pages, parents, components, variables, styles,
  collections and modes), parent, component and alias cycles, and the limits (200,000 layers, nesting depth 64, 64 KiB
  per layer, 20 modes and 2,000 variables per collection, 64 options per variant property, 16 MiB per media item).
  Interactions and flows that point at a removed layer, and fills whose media is missing, are warnings. The File Doctor,
  `ofini validate` and `ofini info` run it.
* **Components, variables and styles** (task T5, additive within schema 1): an instance's own children are slot
  content and `props.<slot>` may list child ids per slot; a component binds a slot layer with
  `"bind": { "<slotLayer>.children": "<slotProp>" }`. A variable may carry `ext: { <extendingCollection>: { <mode>:
  value } }`, the overrides of a collection that `extends` its collection (whose modes mirror the base's). A `grid`
  style's value is a CSS grid definition (`cols`, `rows`, `areas`, `autoFlow`, `dense`, `gap`, `rowGap`).
* **Unknown fields are kept** (forward compatibility within a schema). A model with a newer `schema` opens read-only;
  older ones are upgraded step by step by `engine/proto/migrate.js`.
* **Stable serialization**: writers store the canonical form (`engine/proto/serialize.js`): known fields in a fixed
  order, id maps sorted by id, other keys sorted, so `ofini unpack --pretty` gives small diffs.

### Sound songs

A Sound Studio song (Labs) is an Office project of the kind `sound`: the model is JSON in the manifest, sound files are
stored under `office/sound/media/`. The model has a `schema` number (1), song settings (`tempo`, `meter`, `key`, `chords`,
`swing`, `seed`, `rate`, `start`) and flat maps by id: `sections`, `tracks`, `clips`, `patterns`, `instruments`, `effects`,
`curves`, `designs`, `markers`, `sources`, `media`, `frozen`. Times are ticks, 960 per beat; offsets into sound files are
samples. `app/src/engine/sound/model.js` lists every field with its limits. The optional `loop` says what is repeated while
playing: `{ mode: "off" | "song" | "part", at, len }`. A song with a higher schema or with an error
opens locked and is saved unchanged.

### World scenes

A World Studio scene (1.4.x; [concept](concepts/world-studio.md#3-document-model), [ADR 0035](adr/0035-world-studio.md))
uses the same container: `"studio": "world"` and `"office": { "kind": "world", …model }`. The model is pure JSON with
its own integer `schema` (currently 1). Units are meters, +Y is up, right-handed, cameras look along −Z (glTF's
conventions). Binary data lives in parts next to `document.json`:

* media bytes under `office/world/media/<id>.<ext>` (as every Office kind; World media keep their `size` and `hash`),
* mesh bodies under `office/world/mesh/<hex>.ofwm`, named by the SHA-256 of the body, so meshes with the same geometry
  share one part and an unchanged mesh is an unchanged file in Git.

```jsonc
"office": {
  "kind": "world",
  "schema": 1,
  "meta": { "title": "Bottle shot", "created": "2026-12-01T10:00:00Z", "unit": "m", "up": "+Y", "app": "OpenFini 1.4.0" },
  "scenes": { "s1": { "id": "s1", "name": "Scene", "ord": "V", "env": "e1", "camera": "n9", "render": "r1" } },
  "nodes": {
    "n1": { "id": "n1", "type": "mesh", "name": "Bottle", "scene": "s1", "parent": null, "ord": "V",
            "xf": { "p": [0, 0, 0], "r": [0, 35, 0], "s": [1, 1, 1], "ro": "XYZ" }, "mesh": "m1",
            "mods": [{ "id": "d1", "type": "subsurf", "on": true, "view": 2, "render": 3 }], "mats": ["mt1"],
            "anim": { "xf.r.1": { "kf": [{ "t": 0, "v": 0 }, { "t": 4, "v": 360 }] } } }
  },
  "meshes": { "m1": { "id": "m1", "name": "Bottle", "hash": "sha256-9f1c…", "size": 1849360,
                      "counts": { "v": 24576, "f": 24320, "c": 97280, "e": 48896 }, "bounds": [[-0.04, 0, -0.04], [0.04, 0.24, 0.04]],
                      "attrs": { "uv": ["UVMap"], "color": [], "crease": true, "seam": true, "sharp": false, "weight": [] },
                      "chunks": ["sha256-…", "…one per 64 KiB of the body"] } },
  "materials": { "mt1": { "id": "mt1", "name": "Glass", "model": "pbr", "graph": { "nodes": { "g1": { "id": "g1", "type": "output.pbr", "in": { "roughness": 0.35 } } }, "links": [] } } },
  "shaders": {}, "textures": {}, "envs": { "e1": { "id": "e1", "type": "color", "color": "#202024", "intensity": 1 } },
  "renders": { "r1": { "id": "r1", "tier": "balanced", "size": [1920, 1080] } },
  "timeline": { "fps": 30, "start": 0, "end": 4, "loop": true, "markers": [] },
  "media": {}
}
```

* **Maps** (`scenes`, `nodes`, `meshes`, `materials`, `shaders`, `textures`, `envs`, `renders`, `media`) are flat and
  keyed by id; an id is unique across all of them. Nodes have `scene`, `parent` (a node id or `null` at the scene root)
  and a fractional `ord` key, as Proto layers. Node types: `group`, `mesh` (a `mesh` id or a parametric `prim`),
  `instance` (`of`, a linked duplicate), `camera`, `light`, `text3d`, `shape3d`, `particles`, `ref` (`doc` and the
  referenced scene in `sceneRef`), `light-probe`. Rotations are Euler degrees in `xf.r` applied in the order `xf.ro`
  (three.js semantics); a quaternion in `xf.q` (from glTF) wins until the rotation is edited.
* **Animation**: `anim` on a node, material or environment maps a path to a track `{ "kf": [{ "t", "v", "e"?, "i"?, "o"? }] }`
  with the semantics of a Scene keyframe (seconds; one track per component, such as `xf.p.0`, `light.power`,
  `mods.<id>.amount`, `g1.in.roughness`). The stored constant stays and applies where a track is missing. `track` on a node
  is a constraint: `target` (look at this node) and `path` (a `shape3d` node) with `along` (the
  position on it, 0 to 1) and `align` (face along it). A timeline marker
  with `camera` cuts to that camera. `engine/world/evaluate.js ▸ evaluateAt(model, time)` returns the model at a time;
  a frame depends only on the model and the time.
* **Primitives**: `prim` is `{ "kind", …parameters }`; a missing parameter has its default from the table below. The names
  are the ones the mesh kernel generates from (`engine/world/prim-params.js` is the single table for the studio, the CLI
  and validation). An unknown parameter is an error with its path (`nodes.n1.prim.segs`); a value outside the range the
  kernel accepts is a warning and is clamped.
* **Validation** (`engine/world/validate.js`) checks types, references, parent cycles, instances that contain
  themselves, material graph cycles and one output per graph, and the limits of the concept's §3.4 and §3.6 (50,000
  nodes, 32 modifiers per node, 512 graph nodes, 32 KiB of shader source, 256 textures of at most 8192 × 8192,
  HDRIs of 8192 × 4096, 10,000 animation channels, 200,000 keyframes, 1,000,000 particles per emitter, 4 million faces
  per mesh and 16 million per document, 8 UV and 8 color sets). References that may dangle while editing (modifier
  pivots, depth-of-field targets, a scene camera that was deleted) are warnings. The File Doctor (`world-invalid`,
  `world-newer`), `ofini validate` and `ofini info` run it and also check every mesh body against its entry.
* **Unknown fields are kept** (forward compatibility within a schema). A model with a newer `schema` opens read-only;
  older ones are upgraded step by step by `engine/world/migrate.js`.
* **Stable serialization** (`engine/world/serialize.js`): known fields in a fixed order, id maps sorted by id, other
  keys sorted, transform numbers with at most six decimals; serialize → parse → serialize is byte-identical.

#### Primitive parameters

Lengths are meters. A `size` or `segments` with a list also accepts one number for every component.

| Kind | Parameters with their defaults (other choices) |
| --- | --- |
| `box` | `size` [1, 1, 1], `segments` [1, 1, 1], `radius` 0, `radiusSegments` 4 |
| `sphere` | `radius` 0.5, `segments` 32, `rings` 16 |
| `icosphere` | `radius` 0.5, `subdivisions` 2 |
| `cylinder` | `radius` 0.5, `depth` 1, `vertices` 32, `segments` 1, `cap` "ngon" ("fan", "none") |
| `cone` | `radius1` 0.5, `radius2` 0, `depth` 1, `vertices` 32, `segments` 1, `cap` "ngon" ("fan", "none") |
| `torus` | `major` 0.5, `minor` 0.15, `majorSegments` 48, `minorSegments` 12 |
| `plane` | `size` [1, 1] |
| `grid` | `size` [1, 1], `x` 10, `y` 10 |
| `capsule` | `radius` 0.25, `length` 0.5, `segments` 32, `rings` 8 |
| `disc` | `radius` 0.5, `vertices` 32, `fill` "ngon" ("fan") |
| `tube` | `outer` 0.5, `inner` 0.35, `depth` 1, `vertices` 32 |
| `pyramid` | `size` 1, `height` 1, `sides` 4 |
| `prism` | `radius` 0.5, `depth` 1, `sides` 3 |
| `stairs` | `steps` 5, `width` 1, `height` 1, `depth` 1 |
| `star` | `points` 5, `outer` 0.5, `inner` 0.25, `depth` 0.2 |
| `rounded-box` | `size` [1, 1, 1], `radius` 0.1, `segments` 4 |
| `heart` | `size` 1, `depth` 0.3, `segments` 32, `bevel` 0.03 |
| `knot` | `p` 2, `q` 3, `radius` 0.4, `tube` 0.1, `segments` 128, `sides` 12 |
| `mascot` | `size` 1, `segments` 32 |

#### Mesh bodies (`OFWM`)

Little endian; written by `engine/world/mesh-body.js`:

```
magic "OFWM" | u16 version = 1 | u16 flags (bit 0: face sizes are u8) | u32 sectionCount
section: u32 tag (four ASCII letters or digits) | u32 byteLength | bytes, zero-padded to a multiple of 4
  POSN f32[3·V] positions          VFSZ u8[F] or u32[F] face sizes   CORN u32[C] corner → vertex
  UV0n f32[2·C] UV set n (0–7)     COLn u8[4·C] or f32[4·C] color set n (0–7)
  FMAT u16[F] material slot        FSMO bitset[F] smooth             NORM f32[3·C] custom split normals
  ECRE u8[E] crease                ESEA bitset[E] seam               ESHA bitset[E] sharp
```

A `UV0n` or `COLn` section starts with `u16 nameByteLength | u8 kind (0 = u8, 1 = f32) | u8 0 | UTF-8 name`, padded to
4 bytes. Bitsets store element *i* in bit *i* & 7 of byte *i* >> 3. Edge attributes follow the canonical edge order:
edges in order of first appearance when walking the faces in order and each face's corners in order (corner *k* to
*k* + 1, the last back to the first), each edge once regardless of direction. Writers emit sections in the order
above, then unknown sections in the order they were read. Readers check every length against the counts of the mesh
entry before decoding, reject faces with fewer than three corners, corner indices out of range and trailing bytes,
and keep unknown sections. The body's SHA-256 is its name (`hash`, `"sha256-<hex>"`); `chunks` are the SHA-256 of its
64 KiB slices, used by collaboration to send only the chunks a peer lacks.

A body may carry a `PCOL` section (u8 RGBA per vertex): the colors of a point cloud (a mesh with vertices and no
faces, imported from PLY or glTF `POINTS`). Readers that do not know it keep it like any unknown section.

#### World imports and exports

The readers and writers live in `engine/world/formats/` (pure, shared by the app, the assistant, MCP and the CLI;
[concept §9](concepts/world-studio.md#9-import-and-export)):

| Format | Read | Write | Notes |
| --- | --- | --- | --- |
| glTF 2.0 (`.gltf` + `.bin` + images) | yes | yes | Sibling files are asked for by path, inside the imported folder only |
| GLB | yes | yes | The default export; images embedded |
| OBJ + MTL | yes | yes | Objects and groups become mesh nodes; n-gons kept; world space on export (no hierarchy) |
| STL (binary, ASCII) | yes | yes | Millimeters and +Z up by default, converted to meters and +Y up; export checks watertightness |
| PLY (ASCII, binary little and big endian) | yes | yes | Vertex colors; files without faces are point clouds |

`formats/index.js` lists the formats (`FORMATS`, `IMPORT_ACCEPT`, `detectFormat`, `isWorldFile`) and loads the rest on
first use: `importFile(name, bytes, { resolve, up, units, … })` returns a new World model and an import report,
`import.js ▸ importOps(model, imported, { parent })` the operations that add it to an open document as one undo step,
and `exportModel(model, { format, … })` the files and the export report `{ warnings, baked, dropped, stats }`.

**Mapping.**

* **Nodes** keep names, hierarchy and transforms. A glTF rotation stays in `xf.q` with the Euler angles in `xf.r`
  beside it; a node with a mesh and a camera or light becomes a mesh node with a child; instanced meshes
  (`EXT_mesh_gpu_instancing`) become mesh nodes sharing one mesh. glTF `extras` are kept as `extras` on nodes,
  materials and meshes, and unknown extensions whose data refers to nothing else in the file as `gltfExtensions`;
  both are written back.
* **Meshes**: the primitives of a glTF mesh become one mesh with a material slot per material (`FMAT`), vertices with
  equal positions are welded (renderer seams), normals become custom split normals, `TEXCOORD_n` the UV sets `UVMap`,
  `UVMap1`, … and `COLOR_n` the color sets `Col`, `Col1`, …. Lines are dropped and reported; skins and morph targets
  import in their rest pose and are reported. Exports triangulate faces, split vertices where corner attributes differ,
  share the vertex data between the glTF meshes of nodes with different materials and generate parametric primitives
  and shapes with the kernel (modifiers are applied once the modifier stack exists; until then the report says so).
* **Material graphs** (`materials.<id>.graph`): `nodes` by id (`{ id, type, at, in, name, off, min, show }`: position on the
  node canvas, constants of the inputs, own name, muted, collapsed, inputs offered in the simple panel) and `links` as
  `[fromNode, fromOutput, toNode, toInput]`. One node is the output: `output.pbr`, `.unlit`, `.toon` or `.matcap`. Other
  types: `texture.` (`image`, `normal`, `gradient`, `meshGradient`, `checker`, `bricks`, `wave`, `wood`, `marble`), `noise.`
  (`fbm`, `voronoi`, `white`), `normal.` (`bump`, `mix`), `color.` (`mix`, `ramp`, `adjust`, `invert`, `levels`, `blackbody`,
  `separate`, `combine`), `math.` (`calc`, `remap`), `vector.` (`mapping`, `calc`, `measure`, `separate`, `combine`), `input.`
  (`value`, `color`, `vector`, `coords`, `view`, `object`, `vertexColor`, `facing`) and `util.` (`switch`, `reroute`,
  `frame`). Inputs, ranges and defaults are in `engine/world/material/nodes/`. Gradients are
  `{ gradient: { stops, … } }` (the shared gradient model) and `{ mesh }` values. Unknown nodes and sockets are kept and reported as
  warnings; their links have no effect. A displace or scatter modifier refers to a material as `material:<id>`.
* **Materials of glTF files** become a graph with one `output.pbr` (or `output.unlit`) node whose constants are glTF's factors
  (`baseColor`, `alpha`, `metallic`, `roughness`, `emissive`, `emissiveStrength`, `normalScale`, `occlusionStrength`,
  `ior`, `transmission`, `thickness`, `attenuationColor`, `attenuationDistance`, `clearcoat`, `clearcoatRoughness`,
  `sheenColor`, `sheenRoughness`, `specular`, `specularColor`, `iridescence`, `iridescenceIor`,
  `iridescenceThicknessMin`, `iridescenceThicknessMax`, `anisotropy`, `anisotropyRotation`, `dispersion`). Colors are
  `"#rrggbb"` (sRGB) when exact, otherwise linear `[r, g, b]` lists. A textured slot is a `texture.image` node (inputs
  `image: { tex }`, `uv`, `offset`, `rotation`, `scale`, `factor` = the slot's per-channel glTF factor; outputs `color`,
  `alpha`, `r`, `g`, `b`, `a`) or a `texture.normal` node (`strength`), linked into the output: metal/roughness as `b` →
  `metallic` and `g` → `roughness`, occlusion as `r`, and so on. Texture entries get `srgb` for color slots and `linear`
  for data. Graphs with other nodes are exported with their constants and listed under `baked`.
* **Lights**: glTF candela × 4π = lumen for point and spot lights, lux for directional lights; a spot's `cone` is the
  outer half angle and `penumbra` is 1 − inner / outer. Area and hemisphere lights are not exported (reported).
* **Animations** become keyframe tracks (`xf.p.n`, `xf.r.n`, `xf.s.n`): linear keys stay keys, `STEP` becomes `hold`,
  cubic splines are sampled on the timeline's frame grid, and rotations become Euler tracks with keys at most 10° apart.
  Several glTF animations are placed one after another with a timeline marker each; export writes one animation per
  marker range, or one for the whole range without markers or with `clips: "whole"`.

**Safety and limits.** Readers check every count, offset, stride and index before allocating; an accessor without data
cannot be larger than the file; the caps of the model (§3.6) apply to vertices, faces, nodes, textures (8192 × 8192
pixels, read from the image headers), animation channels and keyframes. `http(s)` URIs are never fetched (they are
listed in the report's `external`), sibling paths that leave the imported folder are refused, `data:` URIs are capped
at 64 MiB, and a job stops after its time limit. Unsupported required extensions fail with a message; meshopt and Draco
compression decode through decoders passed in as `codecs` (the vendored WebAssembly modules), otherwise such files fail
with a message, or fall back to uncompressed data when the file has it.

**Optimization** (`engine/world/optimize.js`): dedupes media by hash, textures, meshes by body hash and materials by
settings; welds vertices (exact, or by distance); prunes entries nothing refers to; and, through hooks, simplifies and
reorders meshes (meshoptimizer) and resizes or converts images (an image codec from the app's worker). The report has
the steps, the skipped steps and the counts and bytes before and after. Quantization (`KHR_mesh_quantization`) is a
glTF export option.

## Comments

`"comments"` (optional, additive since 0.7.0, no format version bump: older readers ignore it) holds the comment threads
of the document ([collaboration.md](collaboration.md)). The key is absent when there are none.

```jsonc
"comments": [
  {
    "id": "cAbC…", "author": "<22-char member id>", "nick": "Mia", "color": "#0090ff", "ts": 1760000000000,
    "anchor": { "kind": "node", "node": "n_…", "page": "p_…", "quote": "Hero box" },
    "resolved": false, "resolvedBy": "Hana", "resolvedAt": 1760000000000,
    "messages": [ { "id": "cAbC…-0", "author": "…", "nick": "Mia", "color": "#0090ff", "text": "Bigger?", "ts": 1760000000000,
                    "edited": 1760000000000, "deleted": false, "mentions": ["<member id>"], "ai": true } ]
  }
]
```

Anchor kinds: `doc`; `page` (`page`); `node` (`node`, `page`); `region` (`page`, `rect {x,y,w,h}` in page coordinates);
`text` (Office studio: `path` = JSON paragraph path, `from`, `to` offsets, `quote`); `line` (Code studio: `path` = file,
`line`, `endLine`, `quote`). `element` (Code studio: `path` = HTML file, `sel` = element-sibling indexes from the root such as `0/1/3`, `elem` = parser id, `quote`).
Migration note: `sel` was added with 0.10 (additive; older readers drop it and keep the thread). `ai: true` on a thread
or a message (added after 1.0.0, additive, no format version bump) marks text written by the Vibe assistant (still
signed `"nick": "Vibe (AI)"`); every comment UI shows an "AI" badge next to the name. Older readers drop the field and
keep the comment; comments without it are shown as written by people. Threads from earlier versions load unchanged;
anchors without `pin` fall back to the layer's top right corner. Messages without `nick` are shown as "Unknown author".
Text is plain text (never HTML). Readers validate every thread with
`collab/comments.js ▸ normalizeThreads` (unknown fields, wrong types and oversize values drop the thread); the document
loader itself only keeps objects with an `id` (at most 2000). Comments are not undoable steps; they mark the document as
changed.

**Named versions are not in the file.** Versions (*Collaboration ▸ Versions*) are complete `.ofini` snapshots stored on
the device (IndexedDB keys `versions.index`, `versions.data.<id>`, `versions.thumb.<id>`, encrypted by the app lock).

## Versioning and migration

`document.json` carries `"version": N`. The code lives in `app/src/core/ofini-migrate.js` (pure, tested in `tests/core/ofini-migrate.test.js`):

* **Old files always open.** `migrateDocumentJson` upgrades a document from its version to `FORMAT_VERSION` one step at a time (`MIGRATIONS[n]` turns version n into n + 1). Files without a version are format 0. The upgrade happens in memory; the file on disk is untouched until you save, and the toast on open says what changed.
* **Newer files open best-effort.** A file from a newer OpenFini opens with what this version understands (unknown fields are ignored and kept in memory), the user is warned, and the first Save asks for confirmation because saving could drop data this version cannot see (use *Save As* to keep the original).
* **Writers stamp the oldest version that can represent the document** (`ofini-migrate.js ▸ writeVersion`): 1 for
  everything except Office documents of a kind other than `"document"`, which are 2. Version 1 → 2 needs no
  conversion (an absent `office.kind` means `"document"`); the bump exists so OpenFini 0.9 and earlier treat a
  spreadsheet, presentation or whiteboard as a newer file (warning before Save) instead of an empty text document.
  Documents with a mesh gradient fill are 3 (version 2 → 3 needs no conversion); OpenFini 1.3 and earlier would draw
  those shapes without their fill, so they warn before saving over such a file.
  Documents whose gradients use the optional fields (steps, repeats, midpoints, easing, blend spaces) are 4; earlier
  versions would draw those gradients plain. Version 3 → 4 tidies gradient stops (missing positions and opacities are
  filled in, stops are sorted).
  Documents with two-sided masters, masters based on others, or changed master items are 5; earlier versions would draw
  changed items twice. Files with plain masters keep their version.
* **Changing the format** (checklist): bump `FORMAT_VERSION`, add the step to `MIGRATIONS`, add a frozen sample of the old `document.json` to the tests (the version 1 sample is there already), describe the change here. Never rename zip entries without a migration that is told about the entries.

## Compatibility

* Readers must ignore unknown fields.
* Unknown node types should be preserved on a best-effort basis and rendered as nothing.
* `version` is incremented only for changes that older readers cannot ignore.
* Colors (`color`) are RGB in the document's working space (sRGB unless `settings.color.rgb` says otherwise). Additive
  color management fields (no version bump, older readers see the RGB preview): `settings.color = { mode: "rgb"|"cmyk",
  rgb: "srgb"|"display-p3"|"adobe-rgb", cmyk: <asset id>|null, cmykName, intent: 0-3, bpc }`; solid paints, gradient stops
  and swatches may carry `cmyk: [c, m, y, k]` (percent, the native value) and `spot: "Name"`; a loaded CMYK ICC profile is
  an asset with mime `application/vnd.iccprofile`, stored as `assets/<id>.icc`. See [color-management.md](color-management.md).
