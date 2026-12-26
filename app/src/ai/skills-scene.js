// Built-in Scene Studio skills (tool groups "Scene", "Scene understanding", "Scene automation"). SKILL.md strings parsed
// by parseSkill() in skills.js; format reference: docs/vibe-skills.md. No backticks or template placeholders inside
// the markdown. The studio guide (studio-guide-scene) explains the model; these are task workflows.

const ROUGH_CUT = `---
name: rough-cut-from-transcript
description: Make a rough cut of interviews, talks or vlogs from the transcript in the Scene Studio: transcribe, pick the best parts, cut by transcript, remove filler words and long pauses, check the cuts.
version: 1.0.0
tags: [scene, video, editing]
allowed-tools: scene_describe, scene_transcribe, scene_set_transcript, scene_transcript, scene_analyze_audio, scene_cut_transcript, scene_remove_fillers, scene_remove_silences, scene_render_frame, scene_markers, scene_search, ask_user
params:
  - "goal: What the cut is for and how long it should be"
when-to-use: rough cut, cut the interview, remove the boring parts, Rohschnitt, Interview schneiden, edit my talk, make it shorter
---
# Rough cut from the transcript

1. scene_describe. If no media with speech is on the timeline, ask the user to import and place it.
2. scene_transcribe. If no engine is available, ask for a transcript or subtitle file and store it with scene_set_transcript.
3. scene_transcript: read all segments. Decide what to keep for the goal (story order: hook, context, key points, ending). Prefer whole sentences.
4. scene_cut_transcript mode keep with the chosen segment numbers (one call). For a few unwanted sentences use mode cut instead.
5. scene_remove_fillers with dryRun, then without when the list looks right (soft fillers only on request).
6. scene_analyze_audio, then scene_remove_silences (minDur 0.6, pad 0.12) to tighten pauses.
7. Add markers at the main sections with scene_markers.

## Rules
- Never cut inside a word; keep a breath of air (the tools pad into pauses).
- Jump cuts inside one shot are normal for talking heads; for a smoother result add scene_transition dissolve 0.2 at the cuts only when the user asks.
- If the transcript says word times are estimated, tell the user and check every cut with scene_render_frame.

## Verify
scene_render_frame is your screenshot of the edit. scene_transcript reads as a coherent text; scene_describe shows the new duration; scene_render_frame at three or four cuts shows no jump in mid-gesture you did not intend.
`;

const CAPTIONS = `---
name: video-captions
description: Add readable, well-timed captions to a video in the Scene Studio from the transcript, style them for the platform and export SRT or VTT.
version: 1.0.0
tags: [scene, video, captions, accessibility]
allowed-tools: scene_describe, scene_transcribe, scene_set_transcript, scene_transcript, scene_auto_captions, scene_captions, scene_captions_export, scene_render_frame
params:
  - "style: classic, outline, bold or minimal (default classic; bold for social)"
when-to-use: captions, subtitles, Untertitel, add subtitles, burn in captions, SRT, VTT, closed captions
---
# Captions

1. scene_describe; scene_transcribe if there is no transcript (or scene_set_transcript from a file the user has).
2. scene_auto_captions with the style; vertical video gets 24 characters per line automatically, landscape 42. Use lines 2 for long-form, 1 for social. Social: style bold, anim pop, uppercase only on request.
3. Fix names and terms the recognizer got wrong with scene_captions action edit (read them in scene_describe or scene_captions_export first).
4. If a lower third or title sits at the bottom, move captions with scene_captions action style and y (for example 0.7).
5. When the user wants a file: scene_captions_export format srt or vtt and give the text.

## Rules
- At most two lines, at least about one second on screen, no caption over important on-screen text.

- Captions follow the edit: run scene_auto_captions again after cutting (it replaces the old ones).
- Read the captions aloud in your head: line breaks at natural phrase boundaries, no orphaned single words.
- Keep brand names and spelling the user gave; never invent words the speaker did not say.

## Verify
scene_render_frame (a screenshot of the frame) at three caption times: readable size, contrast, inside the safe area; scene_captions_export shows sensible cue times.
`;

const SOCIAL = `---
name: social-cutdowns
description: Turn a long video into short social clips (Reels, Shorts, TikTok, feed) in the Scene Studio: find strong moments, build a highlight per clip, reframe to 9:16 or 1:1 around the subject, add captions and a hook title.
version: 1.0.0
tags: [scene, video, social]
allowed-tools: scene_describe, scene_transcribe, scene_transcript, scene_search, scene_detect_shots, scene_sample_frames, scene_index_note, scene_highlight_reel, scene_reframe, scene_auto_captions, scene_title, scene_audio, scene_analyze_audio, scene_render_frame
params:
  - "count: How many clips (default 3)"
  - "length: Target length in seconds (default 30)"
when-to-use: social clips, reels, shorts, tiktok, cutdown, vertical version, Hochformat, short clips from my video
---
# Social cutdowns

1. scene_describe; scene_transcribe; scene_detect_shots for the main video.
2. Find moments: scene_transcript for quotable lines with a clear point in under the target length; scene_search for topics the user named.
3. For each clip: scene_highlight_reel with newDocument true and the ranges (timeline seconds), title like the hook.
4. In the new scene: scene_sample_frames perShot to see where the subject is, then scene_reframe aspect 9:16 (or 1:1 for feeds) with focus at the subject (fractions of the frame), or a track of focus points when the subject moves.
5. scene_auto_captions style bold, then scene_title with a short hook (3 to 6 words) at the top in the first 2 seconds.
6. scene_analyze_audio and scene_audio normalize -14 on the speech.

## Rules
- The first two seconds decide: start on the strongest sentence, not on a greeting.
- Keep faces and text inside the middle 80 % of a vertical frame.
- One idea per clip; 15 to 45 seconds; end on a complete sentence, never mid-thought.
- Name the new scenes after their hook so the user can find them.

## Verify
scene_render_frame (your screenshot of the clip) at 0.5 s, the middle and the end of every clip: subject in frame, captions readable, title not covering the face.
`;

const TITLE = `---
name: title-animation
description: Create an animated title or title card in the Scene Studio with a motion preset, a subtitle and colors that match the video, then check it frame by frame.
version: 1.0.0
tags: [scene, motion, typography]
allowed-tools: scene_describe, scene_catalog, scene_templates, scene_add_template, scene_text_motion, scene_title, scene_animate_clip, scene_keyframes, scene_update_clips, scene_effect, scene_render_frame, scene_new
params:
  - "text: The title"
when-to-use: animated title, title card, intro title, Titel animieren, Vorspann, opening title, kinetic text
---
# Title animation

1. scene_describe (scene_new template title if the user wants a standalone title card).
2. Look at scene_templates query title or type first: a designed template with the user's words beats a plain title. Otherwise scene_title with text, subtitle and a preset: fade-up (calm), pop or boxed (energetic), typewriter (tech), letters or words (expressive), underline (corporate), zoom-through (cinematic), blur-in (soft). Background only for a standalone card.
3. Refine: scene_text_motion for motion per letter or word, scene_update_clips for font, size and color; scene_keyframes for exact timing; scene_effect shadow or glow for contrast over footage.

## Rules
- At most two type sizes, high contrast, on screen at least as long as it takes to read it twice.
- Match the mood: calm footage gets slow fades and light weights, sport and music get pop, boxed and short durations.
- Over footage add contrast: a shadow effect on the text or a dark solid at 40 % opacity behind it (scene_add_layer solid, opacity 0.4).
- Colors: take the accent from the brand or from a strong color in the footage; white or near-white text over dark images.

## Pitfalls
- Titles that start before the picture is ready (place them after the first cut) or end exactly on a cut.

## Verify
scene_render_frame (a contact sheet works as a screenshot of the motion) at start + 0.2 s, the middle and the end - 0.2 s: the animation moves, the title is fully visible at rest and inside the safe area.
`;

const LOWER_THIRD = `---
name: lower-third
description: Add name and role lower thirds for the people in a video in the Scene Studio, timed to when they first speak, consistent in style.
version: 1.0.0
tags: [scene, motion, graphics]
allowed-tools: scene_describe, scene_transcript, scene_search, scene_templates, scene_add_template, scene_controls, scene_lower_third, scene_update_clips, scene_render_frame, ask_user
params:
  - "people: Names and roles"
when-to-use: lower third, name tag, Bauchbinde, Namenseinblendung, show the speaker name, name and title on screen
---
# Lower thirds

1. scene_describe; if names or roles are missing ask_user once.
2. Find when each person first speaks: scene_transcript or scene_search with their topic or name.
3. scene_templates query lower: a designed one (slab, hairline, card) with scene_add_template, values name and role; or the plain scene_lower_third. One per person at that time + 1 s, dur 5, the same style and color for everybody (bar or box for business, line or minimal for documentary).
4. If captions exist, keep them apart: move captions up with scene_captions or put the lower third on the other side.

## Rules
- Same style, color, side and duration for every person; repeat a lower third only after a long absence.
- Names exactly as the user spelled them; roles short (at most five words).
- Not in the first second of a shot and never across a cut: start and end inside one shot (scene_describe shows the clip edges).
- On vertical video use a larger size and the box style, and keep it above the bottom fifth where apps place their buttons.

## Pitfalls
- A lower third over a lower-third-like graphic in the footage, or over burned-in captions; move it or shorten it.
- Several speakers in one shot: one lower third at a time, each while that person speaks.

## Verify
scene_render_frame (your screenshot) at each lower third + 1 s: text fully inside the frame, readable over the background, not covering the face.
`;

const SLIDESHOW = `---
name: photo-slideshow
description: Build a photo slideshow video in the Scene Studio with Ken Burns moves, transitions, music and changes on the beat, plus an opening title.
version: 1.0.0
tags: [scene, video, photos, music]
allowed-tools: scene_describe, scene_new, scene_import_media, scene_slideshow, scene_analyze_audio, scene_title, scene_audio, scene_render_frame, list_attachments
params:
  - "seconds: Seconds per photo (default 3)"
when-to-use: slideshow, photo video, Diashow, Fotoshow, pictures to video, memories video, ken burns
---
# Photo slideshow

1. scene_describe; scene_new if needed (vertical for phones). Import attached photos and music with scene_import_media (one call per file).
2. With music: scene_analyze_audio for it, then scene_slideshow with media in story order, music and beats 4 (or 2 for fast songs above 140 BPM). Without music: dur 3, transition dissolve.
3. scene_title at the start (preset fade-up or boxed) and, if wanted, a closing title.
4. scene_audio on the music: fadeOut 2, normalize -16.

## Rules
- Order photos as a story (chronological, or establishing shot first, close-ups after); group similar photos.
- Portrait photos in a landscape video: fit instead of fill, or the Ken Burns move cuts heads off; check them.
- 2 to 4 seconds per photo; slower for calm music, faster on the beat for energetic songs.
- Keep the Ken Burns strength low (0.6 to 1) for faces and text in photos.

## Pitfalls
- Music longer than the photos: the tool trims it to the slideshow and fades it out; check the fade.

## Verify
scene_render_frame every few seconds (one contact sheet as your screenshot): faces not cut off by the Ken Burns move, transitions where expected; scene_describe shows the music ending with the last photo.
`;

const BEAT_EDIT = `---
name: beat-synced-edit
description: Cut a montage to the beat of a song in the Scene Studio: analyse the music, pick the cut rate, fill the cuts with the best shots, add an energetic title.
version: 1.0.0
tags: [scene, video, music, montage]
allowed-tools: scene_describe, scene_analyze_audio, scene_detect_shots, scene_sample_frames, scene_beat_cuts, scene_transition, scene_title, scene_audio, scene_render_frame
when-to-use: cut to the beat, beat sync, music video, montage, Schnitt im Takt, auf den Beat schneiden, highlight montage
---
# Beat-synced edit

1. scene_describe: note the music id and the footage ids.
2. scene_analyze_audio for the music (tempo and beat grid). Cut rate: every 2 beats for 90 to 130 BPM, every 4 above 130, every beat only for short bursts.
3. Optional: scene_detect_shots and scene_sample_frames to order the sources from calm to intense.
4. scene_beat_cuts with music, sources in that order and every; limit with from and to for a build-up section.
5. scene_title with preset pop on the first downbeat; scene_audio fadeOut on the music.

## Rules
- If the tempo confidence is low (below 0.2), the beat grid may be off: check two cuts by rendering frames around them and fall back to every 4 beats.
- Mix close-ups and wide shots; avoid the same source twice in a row (the tool alternates sources in order).
- Sound of the footage stays off (the cuts are picture only); keep the music at -14 LUFS for social, -16 otherwise.
- Hard cuts on the beat; transitions only at section changes (scene_transition dissolve).

## Pitfalls
- Sources shorter than the montage loop from their start; give more sources for long songs.

## Verify
scene_describe: the cut clips start on beat times; scene_render_frame contact sheet (your screenshot of the montage) over the montage shows variety and no black frames.
`;

const SUMMARY = `---
name: video-summary
description: Watch and summarize a video in the Scene Studio: transcript, shots and sampled frames become a written summary with chapters and time codes, and the scene index becomes searchable.
version: 1.0.0
tags: [scene, video, analysis]
allowed-tools: scene_describe, scene_transcribe, scene_transcript, scene_detect_shots, scene_sample_frames, scene_index_note, scene_search, scene_markers
when-to-use: summarize the video, what happens in this video, chapters, Zusammenfassung des Videos, Kapitel, video notes, find where
---
# Video summary

1. scene_describe; scene_transcribe the main item (skip silently if no engine and say the summary is visual only).
2. scene_detect_shots, then scene_sample_frames perShot (several sheets with from/to for long videos). Write one short note per shot with scene_index_note: who, what, where, on-screen text.
3. Read scene_transcript. Write the summary: one paragraph, then chapters as time code plus title (use timeline times), then key quotes with time codes.
4. If the user wants, add the chapters as markers with scene_markers.

## Rules
- Only state what the transcript or the frames show; mark guesses as such.
- Notes are for search: concrete nouns and visible text, one sentence each, no opinions.
- Long videos: sample per shot in windows of 10 minutes (from/to) so each sheet stays readable.
- Chapters at topic changes, not at every shot; 3 to 10 chapters for most videos.

## Pitfalls
- Time codes from the source instead of the timeline after edits: scene_transcript shows both; use the timeline ones.
- Summarizing only the transcript of a mostly visual video: sample frames first.

## Verify
Look at one sampled sheet again as a screenshot check of your notes. scene_search for two facts from your summary returns the matching times.
`;

const TEMPLATES = `---
name: scene-from-templates
description: Make a finished short video from the designed templates and assets of the Scene Studio - opener, content, lower thirds, end card - filled with the user's words, colors, numbers and pictures.
version: 1.0.0
tags: [scene, video, templates]
allowed-tools: scene_describe, scene_new, scene_set_format, scene_templates, scene_add_template, scene_controls, scene_import_media, scene_place_media, scene_move_clips, scene_trim_clip, scene_transition, scene_render_frame, ask_user
params:
  - "goal: What the video is for, where it is shown and how long it should be"
when-to-use: make a promo, intro, opener, end card, product video, event video, reel from a template, Vorlage, Intro, Werbevideo, Abspann, animated logo
---
# A video from templates

1. Fix the format first (scene_new or scene_set_format: 16:9 wide, 9:16 vertical, 1:1, 4:5). Templates are drawn for the format they are added to.
2. scene_templates without a query: read the whole list once. Choose by idea, not by name: one opener, at most two or three content pieces, one ending. Mix quiet and loud ones.
3. scene_templates with id for each choice: see its controls. Then scene_add_template with values: the user's own words, one accent color for the whole film, real numbers.
4. Overlays (lower thirds, callouts, captions, the news band) go over footage: start = the moment in the video.
5. Single assets (arrow, sticker, counter, chart, figures) add one idea to a picture: x, y and scale place them.
6. Order and rhythm: scene_move_clips; let a short piece follow a long one; a transition only where the subject changes.

## Rules
- Short words: a title has two to five words. A template shrinks long text to fit; when it looks small, cut words instead.
- One accent color and one background family in all templates of a film.
- Never leave example words: check every text control. Ask the user for names, dates and prices instead of inventing them.
- 3D scenes are made and animated in the World Studio (world tools, world_to_scene) and arrive here as clips; do not imitate 3D with templates.

## Pitfalls
- Five templates in a row look like a sample reel. Two good ones with footage between them look like a film.
- A 9:16 film: keep words out of the lowest quarter, where apps place their buttons.

## Verify
scene_render_frame (your screenshot) with two or three times per template: words complete, nothing cut off, colors belong together. scene_controls shows what is still an example.
`;

const DATA_STORY = `---
name: data-story-video
description: Turn numbers into an animated chart video in the Scene Studio - one message, a chart that builds up, a counted key number and a source line.
version: 1.0.0
tags: [scene, chart, data]
allowed-tools: scene_describe, scene_new, scene_templates, scene_add_template, scene_controls, scene_add_chart, scene_add_layer, scene_text_motion, scene_keyframes, scene_update_clips, scene_render_frame, sheet_read_range, ask_user
params:
  - "data: The numbers, pasted or from a spreadsheet"
when-to-use: animated chart, chart video, data story, show these numbers, Diagramm animieren, Zahlen als Video, statistics video
---
# Numbers as a short film

1. Read the numbers and say the one message in a sentence (what rose, what is largest, what surprises). Ask if it is unclear.
2. Choose the form: change over time = line or columns; comparison = bars (hbar) sorted by size; share of a whole = donut with at most five parts; one number = the counter asset.
3. scene_templates query chart: the template with a rider shows growth as a story. Otherwise scene_add_chart with data, highlight for the value the message is about, build 1.5 to 2.5 seconds.
4. The headline says the message, not the topic. scene_add_layer text, then scene_text_motion rise-words. A key number: count with to and post.
5. Order: headline (0 s), chart builds (0.6 s), highlight or number (after the build), pause to read (2 to 3 s). Name the source small at the bottom.

## Rules
- Numbers exactly as given; the scale starts at zero for columns and bars.
- One highlighted color, the rest quiet. At most seven values; group the others.

## Pitfalls
- Round a value and the parts no longer add up to 100: say "about" or keep a decimal.

## Verify
scene_render_frame (your screenshot) during the build, at rest and at the end: labels do not overlap, every value is readable at phone size, the numbers equal the input.
`;

const DRAWN = `---
name: drawn-animation
description: Build a small 2D animation in the Scene Studio from drawn layers - paths that draw themselves, morphs, repeaters, mattes, parenting and motion paths - for logos, icons and short scenes.
version: 1.0.0
tags: [scene, motion, illustration]
allowed-tools: scene_describe, scene_catalog, scene_templates, scene_add_template, scene_draw_path, scene_add_layer, scene_repeat, scene_matte, scene_motion_path, scene_parent, scene_behavior, scene_keyframes, scene_set_easing, scene_stagger, scene_precompose, scene_make_control, scene_render_frame
params:
  - "idea: What happens, in one sentence"
when-to-use: animate a logo, logo reveal, icon animation, 2D animation, draw a line, explainer figure, Zeichentrick, Logo animieren, Muster, Strichanimation
---
# A drawn animation

1. One sentence: who or what, does what, ends how. Look in scene_templates kind assets first: a finished figure saves twenty paths.
2. Choose three or four colors. Draw back to front, large shapes first (scene_draw_path with a simple coordinate box such as 100 by 100).
3. Things that belong together get one null object (scene_parent nullObject): move the null, not the parts.
4. Motion, from strong to small: the main movement (scene_keyframes or scene_motion_path), what follows it 0.1 to 0.2 seconds later (scene_stagger), then small life (scene_behavior wiggle, a blink).
5. Lines: stroke with drawIn. Rows, rays, rain and patterns: one layer with scene_repeat. A picture inside a shape: scene_matte.
6. scene_precompose the result and give it two to four controls with scene_make_control (main color, words), so it can be used again.

## Rules
- Nothing starts and stops at the same time as everything else. Arrivals ease out, departures ease in.
- A movement needs a reason a viewer can name. Leave the rest still.
- 3D objects and camera flights belong in the World Studio (world tools, world_to_scene); they arrive in Scene as clips.

## Pitfalls
- Morphs need the same commands in both paths, in the same order.
- Turning a part around the wrong point: set its anchor or parent it to a null at the joint.

## Verify
scene_render_frame (your screenshot) every 0.2 seconds over the fastest second: no jumps, no gaps between parts, nothing cut off at the edge.
`;

const FINANCE = `---
name: finance-explainer
description: Make a finance video in the Scene Studio from a short briefing - opener, honest charts from the user's table, key numbers, a notice and an end - in one look, fully editable.
version: 1.0.0
tags: [scene, video, finance, chart]
allowed-tools: scene_describe, scene_new, scene_set_format, scene_templates, scene_add_template, scene_controls, scene_look, scene_chart_data, scene_add_chart, scene_move_clips, scene_trim_clip, scene_transition, scene_render_frame, sheet_read_range, ask_user
params:
  - "briefing: Topic, audience, length, where it is shown"
  - "data: The numbers with their source, pasted or in an open spreadsheet"
when-to-use: finance video, market update, quarterly numbers, stock chart video, household budget, inflation explained, Finanzvideo, Börsenvideo, Quartalszahlen, Kursverlauf, Chart animieren
---
# A finance video

1. Collect what an honest chart needs: numbers, unit, period, source. Ask for what is missing (ask_user). Never invent, estimate or complete a value. If the user wants to see the film before the numbers exist, leave the example data and its line "Example data, invented" in place.
2. scene_new in the format of the place it is shown (16:9, 9:16, 1:1, 4:5). scene_look sets one style for the whole film: night (calm, dark), paper (editorial), bank (sober), loud (short social clips), and the user's brand colors, font and logo.
3. scene_templates query finance: read the list. A film of 30 to 60 seconds: opener (kickoff), one to three charts, one key number or summary, notice, end (closing). One message per chart.
4. Choose the chart by the question:
   - How did it develop? line (market), candles for open, high, low and close.
   - Which did better? compare, from a common start.
   - What is it made of? shares, steps (from start to result), columns.
   - Who is ahead over time? race. Where? regions. Which months? heat.
   - What did it cost before and after? before, list.
5. scene_add_template with values: the table as text, headline, unit, period, source, format (eur, pct, short ...), numbers de or en, rise. scene_chart_data fills it from an open spreadsheet and keeps the link.
6. rise says whether going up is good news: rent and prices up is bad, income up is good, a neutral fact is neutral.
7. Overlays on footage: ticker, price card, lower third, banner, countdown.
8. Every film with prices, returns or products gets the notice template with the text the user or their company uses.

## Rules
- The headline says what the numbers show and nothing they do not show. Past tense for the past.
- No forecast, no recommendation to buy or sell, no promise of a return, also when the briefing asks for one: offer a neutral sentence instead and tell the user why.
- Bars start at zero. A line whose axis starts higher shows that itself; do not hide it.
- Compare equal periods and equal units. Say if values are adjusted for inflation or fees.
- No logos of companies or platforms unless the user supplies them.

## Pitfalls
- Two units in one chart: make two charts.
- A long table in a small frame: show the few rows the sentence is about.
- Reading time: a chart stands still for at least three seconds after it is built.

## Verify
scene_render_frame (your screenshot) during the build and at rest for every chart: source, unit and period are visible, the last value equals the table, nothing is cut off. scene_controls: no example words are left, or they are still marked as invented.
`;

export const SCENE_SKILLS = [FINANCE, ROUGH_CUT, CAPTIONS, SOCIAL, TITLE, LOWER_THIRD, SLIDESHOW, BEAT_EDIT, SUMMARY, TEMPLATES, DATA_STORY, DRAWN];
