# Sound Studio (Labs)

Make beats and songs: pads and a step grid, a timeline, a mixing desk, your own recordings. Turn it on with
*Settings ▸ Labs ▸ Sound Studio*; it then appears in the *More* menu of the studio switcher.

## Start

*New ▸ Sound* offers a **Song** (drums, bass, chords and melody that already play), a **Beat** and an empty song. Music and
recordings also open directly: *File ▸ Open*, a drop, or `ofini open song.mp3` makes a new song with the file on a track.

* **Space** plays and stops, **Enter** goes back to the start.
* *Sounds* on the left has patterns and drum kits. The small play button lets you **hear one first**, in the tempo of your song
  and without changing anything. A click on the name takes it over.
  The round arrows next to the tabs repeat what you listen to, or play it once.
* *Make a Song from This* turns a beat into a song with intro, verses, choruses and an end. *Undo* brings the loop back.

## Repeat without end

The **Loop** button at the top always says what it does: *Off*, *Whole song* or *Part*. Each click, or the key **L**, goes one
further. *Part* is what you selected, or the last part you marked. **Shift+L** repeats the selection at once, and dragging in
the strip above the bars marks any other part.

* The music goes on without a gap, for as long as you like. You can change notes, tempo, tracks and the loop meanwhile.
* *Whole song* ends with the last bar and grows with your song. A song of recordings only ends with the last sound.
* The loop is saved with the song. It is no step of *Undo*, and when you edit together each person has their own.

## The assistant

Ask Vibe, for example *"Make a calm beat with bass and chords, 80 BPM"*, *"Let the chorus come at bar 9"* or *"Repeat bars 5 to 8"*.
It writes notes and drum steps, changes tracks, clips, tempo and sections, sets the loop, plays, stops and exports. Everything
stays editable, and each step can be undone. It cannot hear, so tell it what you like.

The same tools work for other programs through the [MCP server](mcp-server.md) and in the terminal with
[`ofini sound`](cli.md#sound).

## When you hear nothing

OpenFini notices when the sound output is gone, for example unplugged headphones or a computer that slept, and starts it again
in the same place. When that does not help, a red line says why, with one button: **Restart Audio**. It is also in the
*Playback* menu. Your song is never affected.

## Pads and step grid

Tap a pad, or press **K** and use the typing keys shown on the pads. *Record* (Shift+R, also the round button at the top)
writes down what you play. It records pads and keys; recording a microphone is not possible yet.

## Timeline

| You want to | Do this |
| --- | --- |
| Move or copy a clip | Drag it, with Alt for a copy. It can go to another track |
| Shorten or lengthen it | Drag an edge |
| Split it | Put the playhead there, press **S** |
| Fade a recording in or out | Drag the small square at its upper corner, or type seconds in *Details* |
| Blend two recordings | Select two that follow each other, *Edit ▸ Crossfade* |
| Repeat it | **Mod+D** once, **Mod+Shift+D** up to the end of the loop, or four times without one |
| Loop a part | Drag in the strip above the bars, or **Shift+L** around the selection |
| Zoom | Mod+wheel, the magnifiers, or two fingers |
| Change volume over time | Select the track, press **A**, click into the lane |
| Add recordings | Drop files where they should start, or *Track ▸ Import Audio Files…*. On an audio track they follow each other; elsewhere each gets a track of its own and they start together |

The magnet switches the grid (**G**); hold Alt to place something freely. All of this also works by keyboard: Tab goes to the
timeline, the arrow keys choose clips, and every command is in the *Edit*, *Track* and *Playback* menus and in the palette.

## Mixing desk

The *Mixer* tab shows a strip per track: fader in dB, level with the highest peak, position, mute (**M**) and solo (**Shift+S**).
The selected strip opens its effects and sends. Double-click a control to reset it, click a number to type it. A **bus** is a
track that several others can be sent to, for example one reverb for all. The master ends with a limiter, so a loud song does
not distort at the output.

## Export

*Export* writes a WAV with 16 or 24 bits: the whole song, or exactly its bars as a loop. Solo is ignored.

## Limits

* No recording from a microphone, no speech tracks, no piano roll, no MP3 or FLAC export yet.
* A recording may be 90 minutes long and 500 MB large; it is held in memory.
* Which files open depends on the computer. MP3, WAV, M4A, OGG and FLAC work in most browsers.
