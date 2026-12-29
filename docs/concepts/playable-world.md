# Concept: playable World

Status: **plan**, approved as A4, A5, P3 and P7 in the [backlog](ideas-backlog.md), not built. Checked on 2026-12-26 against
1.4.0-beta.3.

Four wishes, one base: let objects **fall** into place, **snap** a level together, **walk** through it and add things that
**happen**, then share it as a web page. No code, and no scripts inside documents.

## What exists

* Scene model with an allow-list of operations, checks and migration (`engine/world/`), animation over time, a fly camera,
  picking, instances, `world_lint` with budgets for the web, 16 `world_*` tools and `ofini world`.
* Missing: physics, collision, behavior, a walking person, a web player. The player is package **C15** of the [creative lab](creative-lab.md)
  concept; this plan adds play to that player and does not build a second one.

## One physics decision: Rapier, loaded when needed

Sizes were read from the published packages on 2026-12-26, compressed as a server sends them.

| | License | Size (gzip) | For us |
| --- | --- | --- | --- |
| **Rapier** 0.21 | Apache-2.0 | 1,149 KiB, plus its JavaScript part | Falling, stacking, moving platforms and a controller for walking persons in one package. **Recommended** |
| Jolt 1.1 | MIT | 737 KiB, plus its JavaScript part | Strong and smaller. Second choice if Rapier fails our tests |
| cannon-es 0.20 | MIT | 73 KiB | Small; the published version seems to be from 2022. We would carry it alone |
| Own solver | ours | about 20 to 40 KiB, a guess | Walking against walls: feasible. A bowl full of fruit that comes to rest: the hard part of every engine, months of tuning |

* **One engine for all three uses.** Two would mean that something stands in the editor and falls through the floor in the player.
* **Start-up stays untouched:** the file loads with the first *Let It Fall* or *Play*. It counts toward the total (7,060 KiB allowed,
  5,432 at beta.3), not toward start-up. We ship the `.wasm` file itself, not the version packed into text, which is 40 % larger. A
  shared page contains it only when the scene can be walked in or has moving bodies.
* All calls go through one file, `engine/world/physics.js`, so the engine can be exchanged.
* The normal build of Rapier promises equal results only on the same computer. Therefore the **result** is stored (positions or keys), never "simulate again when opening".
* Still objects collide with their real surface; falling ones with their hull, and hollow ones with several hulls.

## Let it fall

Select objects ▸ **Let It Fall**. They drop at once, live. Then three buttons: **Keep Position**, **Keep Movement** (writes keys),
**Cancel**. One undo step. Under *More*: bounce, grip, weight, "only these" or "everything loose". Things without a floor get an
invisible one at the lowest point. *Scatter Into…* throws 20 copies into a bowl. If something has not come to rest after 20 seconds, OpenFini says so.

## Level kit

Parts: floor, wall, wall with door, wall with window, door, stairs, ramp, pillar, railing, roof, fence, platform, on a 1 m grid
with 3 m walls. They are made from parameters, so a wall can be 2.37 m long.

* **Draw a Room:** drag a rectangle; floor and walls appear. A door or window dragged onto a wall cuts its own opening.
* **Snap points** `{ at, facing, kind }` on every part; near a fitting point the part turns and clicks in. Alt switches it off.
  Keyboard: choose a part, arrow keys walk through the free points, Enter places it.
* **Own parts:** *Make This a Part* proposes snap points from the edges; the person moves them.
* A look changes materials for all parts at once. Equal parts are instances, so a big level stays light.

## Walk and play

**Play** (P) in World starts a person of 1.70 m at the *Start* marker: WASD or arrows, mouse or touch, or click on the floor to go there. Esc ends it; nothing
in the document changes while playing.

Blocks are attached to objects from a list with pictures. Each has at most three settings and is a sentence that can be read:

| Block | Sentence |
| --- | --- |
| Door | *When somebody comes near*, opens *to the left* |
| Collect | *When touched*, disappears and counts as *coin* |
| Key and lock | Opens only with *red key* |
| Lift, moving platform | Moves between *A* and *B*, *4* seconds |
| Sign, talking figure | *When clicked*, shows a *text* |
| Jump pad, teleport, light switch, sound | One target, one strength |
| Goal | Ends the game when *5 coins* are collected |

```jsonc
// new optional fields, checked like everything else in validate.js
nodes.n7.play = { "body": "still",                       // still | falls | moved | none
  "blocks": [ { "id": "b1", "when": { "on": "near", "m": 2 }, "if": { "has": ["key-red", 1] },
                "do": [ { "act": "turn", "deg": 90, "s": 0.8 }, { "act": "sound", "media": "m3" } ] } ] }
scenes.s1.play = { "start": "n2", "eye": 1.6, "speed": 3, "goal": { "count": ["coin", 5] } }
```

* **Data, never code.** Our player interprets a closed list: 7 events (start, near, enter, leave, touch, click, timer), 10 actions, one condition. No expressions,
  no addresses, no HTML; texts are shown as text. Unknown entries are refused by `validate.js`. At most 32 blocks per object, 2,000 per
  scene, 200 actions per second.
* **Migration:** World schema 2, with an empty step from 1. As with `.ofini` versions, the file says 2 only if it uses `play`, so other scenes still open in older versions;
  those open a playable scene read-only.
* Working together: `play` is a normal node field and travels with the existing operations.

## Share as a web page

*Share ▸ Playable Page*: a ZIP or folder with page, player, scene and media, nothing loaded from elsewhere, or publishing as for websites. Keyboard, touch, captions
for sounds and reduced motion come with the player. Before it, a traffic light **"Runs smoothly?"**:

* **Counted:** the budgets of `world_lint` (200,000 triangles, 100 draw calls, 64 MiB of textures, 10 MiB file) and blocks that cannot work: a key that exists nowhere, a start inside a wall.
* **Measured:** a 10-second walk on this computer, shown as "60 pictures per second here". We do not promise the same for a phone.
* **Fixes with one click, on the copy:** smaller textures, simpler meshes, equal parts as instances.

## Assistant, `ofini`, MCP

* Tools (all in `capabilities/defs/world/`, so MCP has them too): `world_settle`, `world_level` (room, part on part, by name of the snap point),
  `world_play_edit` (add, change, remove blocks), `world_play_check` (can the goal be reached: every key and coin exists and can be
  walked to), `world_export` with `page`.
* Skills: `level-design` (sizes, sight lines, first success within a minute) and `scene-dressing` (settle instead of guessing positions).
* `ofini world settle scene.ofini --select fruit*`, `ofini world play-check`, `ofini world export --page out/`. Rapier runs in Node too.

## Packages

| # | Package | Files (main) | Needs | Done when | Size |
| --- | --- | --- | --- | --- | --- |
| PW1 | Physics on demand, *Let It Fall* | new `engine/world/physics.js`, `scripts/vendor.mjs`, `world/tools.js`, `capabilities/defs/world/` | — | 30 pieces of fruit rest in a bowl, none sunk in deeper than 2 mm; start-up size unchanged; one undo; the same from `ofini` | M |
| PW2 | Level kit | new `engine/world/procedural/level.js`, `world/tools.js`, library | — | Two rooms, door and stairs in under three minutes by mouse and by keyboard; no gap at any joint | M |
| PW3 | Play mode, `play` fields, blocks | `schema.js`, `validate.js`, `migrate.js`, new `engine/world/play/`, new `world/play-mode.js` | PW1 | All blocks tested without a screen; 200 broken or hostile block lists refused; the document is identical after playing | L |
| PW4 | Page, traffic light | player of C15, `lint.js`, export | PW3, C15 | Page runs from a folder without a network; faults in 12 test scenes found | M |

PW1 and PW2 can run at the same time. Sample projects: *Fruit Bowl* (PW1), *Little Castle* (PW2), *Find the Three Keys* (PW3).

**Left out:** own scripts, several players, enemies that think, scores online, vehicles, ropes and cloth.

## Risks

A person without practice may read "Play" as the animation: the timeline button is then called *Play Animation*. Hulls can look wrong on
hollow things; the light outline while falling shows them. Walking can cause nausea in a headset; comfort rules are in [creative lab](creative-lab.md).

## Decided

Rapier is shipped with its license and notice, about 1.2 MB, and loaded only when used. PW1 starts with the bowl of fruit as a trial.

## Sources

[Rapier](https://github.com/dimforge/rapier.js) · [Jolt for JavaScript](https://github.com/jrouwe/JoltPhysics.js) ·
[cannon-es](https://github.com/pmndrs/cannon-es) · sizes and licenses: package data on jsDelivr and npm. No engine was run yet; PW1
starts with the fruit bowl as a trial and switches to Jolt if Rapier fails it.
