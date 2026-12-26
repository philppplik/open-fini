# Backlog of ideas

A growing list. **Approved** means the owner said yes; **being built** means a branch exists; **proposed** waits for a yes. The proposed ideas are ordered by how much they give for the work, strongest first. Before an idea was called missing, the code of 1.4.0-beta.3 was searched; *Builds on* names what is there.

Size: **S** one package for one agent · **M** two to four · **L** five or more, or a new engine.

## Approved

| # | Idea | For whom | What it does | Studio | Builds on | Size | State |
| --- | --- | --- | --- | --- | --- | --- | --- |
| A1 | Show me | Beginners | You ask "How do I cut somebody out?", and the pointer leads you through the real interface while you click | All | Pointer of the assistant (#273), tours, command list | M | Being built by another agent |
| A2 | Point and speak | Everybody, hands busy | Pointer on an object, "make this bigger and put it there" | All | Voice mode, hands-free, computer use | M | Approved |
| A3 | Project brain | Anyone with more than one file | Goal, audience, brand and decisions in one place that every AI in the project knows | All | Memory (`vibe/memory.js`), brand skill, provenance concept | M | Approved, plan next |
| A4 | Playable World | 3D beginners, teachers | Walk through your scene and add blocks such as "door opens" or "collect a coin", without code | World | Scene model, animation, fly camera | L | Approved, plan next |
| A5 | Share World as a web page, with a "runs smoothly" check | Same, and web designers | One page that others open in the browser; a check says beforehand what is too heavy | World, Code | GLB export, `world_lint`, optimizer, publishing | M | Approved, part of A4's plan |
| A6 | Print traffic light | Anyone who prints | Green means ready for print; at red, one click repairs what can be repaired | Layout, Vector, Pixel | Print preflight, PDF/X, CMYK | M | Approved, plan next |
| A7 | Catalog from a table | Shops, makers | Every row becomes an entry, page after page, and follows when a price changes | Layout, Spreadsheet | Data merge (today one copy of the document for each row), master pages | M | Approved, with A6 |
| A8 | Live patterns and symmetry | Illustrators, textile | What you draw repeats at once: tile, mirror, wheel | Vector | Pattern Maker extension (finished patterns only) | M | Approved, plan next |
| A9 | Strokes that change in width | Illustrators, logos | Pull a line thicker or thinner at any point, still a line | Vector | Expand Stroke, pressure in Pixel | M | Approved, with A8 |
| A10 | Accessibility and plain-language checker | Offices, authorities | Finds long sentences, hard words and missing picture texts and proposes better ones | Document, Layout, Code | Accessibility Checker extension | S | Approved |
| A11 | Stage and light plans | Theater, clubs, events | Symbols, seats, lamps with channel list, plan to scale | Vector, Layout | Technical Shapes extension | M | Approved |
| A12 | Real estate brochures | Agents, private sellers | Photos and facts become brochure, web page and film | Layout, Code, Scene | Templates, data merge | M | Approved |
| A13 | Menus with allergens | Restaurants | Dishes in a table, allergens as symbols and legend, always the same on every menu | Layout | A7 | S | Approved, after A7 |
| A14 | One message in all formats | Clubs, small firms | One text and picture become poster, post, slide, web page and video, and stay connected | All | Social Media Sizes, smart layer concept | L | Approved |
| A15 | Critic before "done" | Everybody who uses AI | A second look compares the result with the request before the assistant says it is done | All | Design lint, screenshots, field research: checks | M | Approved |
| A16 | `ofini` check as a GitHub Action | Developers, teams | Every pull request shows whether files are readable, accessible and ready for print | CLI | `ofini` lint and export | S | Approved |

## Proposed

| # | Idea | For whom | What it does | Studio | Builds on | Size | State |
| --- | --- | --- | --- | --- | --- | --- | --- |
| P1 | Packaging you can fold | Makers, small brands | Draw on the flat box, see it fold in 3D, export the cutting line and a product picture | Vector, World | Box & Envelope Maker, textures, turntable | M | Proposed |
| P2 | PDF that screen readers understand | Offices, authorities, schools | Headings, lists, tables, reading order and picture texts go into the PDF; today our PDF has no structure | Document, Layout | PDF writer, checker A10 | M | Proposed |
| P3 | Let it fall | 3D beginners | Throw objects into a bowl or stack them; the computer lets them settle, then you keep the picture or the movement | World | Transform, keyframes | M | Proposed |
| P4 | Publish a book | Authors, clubs | EPUB for readers plus cover with the right spine width from page count and paper | Document, Layout | Contents, styles, barcodes | M | Proposed |
| P5 | Cut and engrave | Makers, sign shops | Files for laser and cutting plotter: real sizes, cutting width, inner parts first, parts packed to save material | Vector | Path operations, SVG; DXF is missing | M | Proposed |
| P6 | Game asset export | Game developers | One click for Godot, Unity or Unreal: right scale and axes, simpler copies for far away, collision shapes, texture sizes | World | GLB, decimate, optimizer | M | Proposed |
| P7 | Level kit | Game beginners, teachers | Walls, floors, stairs and doors that snap together like toy bricks; also your own parts | World | Grid, instances; needed by A4 | M | Proposed |
| P8 | Sprite and tile workshop | 2D game makers | Animate small figures, make tiles whose edges fit by themselves, export sheet and map | Pixel | Pixel layers, GIF work, indexed colors | M | Proposed |
| P9 | One text, two studios | Magazines, reports | The author writes in Document, the page in Layout follows with its own styles and shows what changed | Document, Layout | Linked text frames, styles | M | Proposed |
| P10 | 3D print check | Makers | Is it closed, thick enough, does it need supports, how big is it in millimeters; repairs what it can | World | STL export, check for open edges | M | Proposed |
| P11 | Material from a photo | 3D, interior design | A photo of wood becomes a seamless surface with depth and gloss, on the object at once | Pixel, World | Healing, material graph, baking | M | Proposed |
| P12 | Icon family | App and web designers | Rules for grid, corners and stroke; every icon is checked and exported in all sizes and states | Vector | App Icon Set extension, lint | S | Proposed |
| P13 | Vector into 3D and back | Logo and product designers | A logo becomes a body with depth and stays linked; a 3D view comes back as clean lines | Vector, World | Shapes from paths are in the file format, but not shown yet | M | Proposed |
| P14 | Blend and bend | Illustrators | Steps between two shapes, and a net to bend a drawing or lettering, both can be changed later | Vector | Path operations, transform | M | Proposed |
| P15 | Story map | Teachers, game writers | Boxes and arrows on the whiteboard become a playable story with choices | Whiteboard, World, Code | Diagrams, A4 | M | Proposed |
| P16 | Drawing in perspective | Illustrators, product design | Isometric and vanishing point grids that shapes and text snap to | Vector | Snapping, perspective in Pixel | S | Proposed |
| P17 | Posable figure | Illustrators, 3D beginners | A neutral figure with ready poses, walk and wave, as a stand-in or drawing aid | World | glTF animations play already; rigging is missing | L | Proposed |
| P18 | Your handwriting as a font | Everybody, brands | Fill in a sheet, photograph it, get a font file | Pixel, Vector | Image tracing, font reader; writing fonts is missing | L | Proposed |
| P19 | Magazine for the phone | Clubs, schools | The same Layout file also becomes a page that reads well on a phone, without zooming | Layout, Code | HTML export, publishing | M | Proposed |
| P20 | Numbers that stay right | Finance, reports | One table feeds chart, slide, page and video; when it changes, you see every place and confirm once | All | Links between spreadsheet and chart, smart layer concept | L | Proposed |

## Which proposals first

**P1, P2 and P3.** P1 joins three things we have into something hardly any free program offers. P2 closes a gap that hurts people and keeps offices from using us. P3 makes 3D fun in the first five minutes. P7 should come with A4: a playable scene needs a place to walk in.

## Rules for this list

* A new idea gets: for whom, one sentence, what it builds on, a size. No idea without a person who would use it.
* Nothing is called missing before somebody searched for it.
* When work starts, the state changes to *being built* with the branch; when it is released, the row moves to the changelog.
* An idea that nobody picks for three releases is questioned.
