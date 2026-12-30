mod common;
use common::*;
use of_sound::{BLOCK, Engine, Problem};

const PING: &[(&str, V)] = &[];

/// A drum track whose pad plays a single sample of level 1, so hits can be counted by the frame.
fn ping(hits: &[i64]) -> Song {
    let mut s = Song::new();
    let src = s.source("one", 48000, 1, 1);
    let i = s.with_pads("i", DRUMS, &[], &[(36, src as i32, PING)]);
    let t = s.node("t", STRIP, &[]);
    let sum = s.node("in", SUM, &[]);
    let m = s.node("master", STRIP, &[]);
    for (a, b) in [(i, t), (t, sum), (sum, m)] {
        s.connect(a, b);
    }
    s.notes = hits.iter().map(|at| (i, *at, 100, 36, 127)).collect();
    s
}
fn loaded(s: &Song) -> Engine {
    let mut e = s.engine();
    fill(&mut e, "one", 1, 1, |_| 1.0);
    e
}
fn hits(x: &[f32]) -> Vec<usize> {
    x.iter().enumerate().filter(|(_, v)| v.abs() > 0.5).map(|(i, _)| i).collect()
}

/// One audio track: player, strip, sum, master.
fn track(clips: Vec<ClipSpec>, frames: u32) -> Song {
    let mut s = Song::new();
    s.source("wav", 48000, 1, frames);
    let p = s.node("t:in", AUDIO, &[]);
    let t = s.node("t", STRIP, &[]);
    let sum = s.node("in", SUM, &[]);
    let m = s.node("master", STRIP, &[]);
    for (a, b) in [(p, t), (t, sum), (sum, m)] {
        s.connect(a, b);
    }
    clips.iter().for_each(|c| _ = s.text(c.id));
    s.clips = clips;
    s
}

#[test]
fn the_plans_of_the_model_are_read() {
    let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/../../../tests/sound/model/fixtures/");
    for name in ["empty", "beat", "song", "audio", "speech"] {
        let bytes = std::fs::read(format!("{dir}{name}.ofsp")).unwrap();
        let mut e = Engine::load(&bytes).unwrap();
        assert!(export(&mut e, 0, 9600)[0].iter().all(|x| x.is_finite()), "{name}");
    }
    let mut e = Engine::load(&std::fs::read(format!("{dir}beat.ofsp")).unwrap()).unwrap();
    e.patch(&std::fs::read(format!("{dir}beat.patch.ofsp")).unwrap()).unwrap();
}

#[test]
fn hits_stand_on_their_frame() {
    let at = [0, 1, 127, 128, 129, 1000, 44100, 48001];
    let mut e = loaded(&ping(&at));
    let [l, r] = export(&mut e, 0, 50000);
    assert_eq!(hits(&l), at.map(|x| x as usize));
    assert!(l == r && l.iter().filter(|x| **x != 0.0).count() == at.len() && l[1000] == 1.0);
    // from the middle
    assert_eq!(hits(&export(&mut e, 999, 100)[0]), [1]);
}

#[test]
fn a_track_with_a_late_effect_stays_with_the_others() {
    let mut s = ping(&[5000, 9000]);
    // the same hits on a second track through a limiter that is off, and a third with saturation
    let i2 = s.with_pads("i2", DRUMS, &[], &[(36, 0, PING)]);
    let f = s.node("f", fx("limiter"), &[]);
    let t2 = s.node("t2", STRIP, &[]);
    let sum = s.node("in2", SUM, &[]);
    let m = s.node("master2", STRIP, &[]);
    for (a, b) in [(i2, f), (f, t2), (t2, sum), (3, sum), (sum, m)] {
        s.connect(a, b);
    }
    s.notes.extend([(i2, 5000, 1, 36, 127), (i2, 9000, 1, 36, 127)]);
    s.off(f);
    let mut e = loaded(&s);
    assert!(e.latency() > 0);
    let [l, _] = export(&mut e, 0, 10000);
    assert_eq!(hits(&l), [5000, 9000]);
    assert_eq!((l[5000], l[5001]), (2.0, 0.0));
}

#[test]
fn a_loop_turns_on_its_frame() {
    let mut e = loaded(&ping(&[100, 700]));
    e.start(0, Some((100, 1101)));
    let x = run(&mut e, 40);
    let expected: Vec<usize> = (0..6).flat_map(|n| [100 + n * 1001, 700 + n * 1001]).filter(|x| *x < x_len()).collect();
    assert_eq!(hits(&x), expected);
    assert!(e.position() >= 100 && e.position() <= 1101);
}
fn x_len() -> usize {
    40 * BLOCK
}

#[test]
fn a_loop_changes_while_the_song_goes_on() {
    let mut e = loaded(&ping(&[100, 700, 5000]));
    let mut same = loaded(&ping(&[100, 700, 5000]));
    e.start(0, None);
    same.start(0, Some((0, 1000)));
    // inside the new loop: not one sample is different from a song that had it from the start
    let mut x = run(&mut e, 3);
    e.set_loop(Some((0, 1000)), true);
    x.extend(run(&mut e, 60));
    assert_eq!(x, run(&mut same, 63));
    // off: the song goes on from there
    let at = e.position();
    e.set_loop(None, true);
    run(&mut e, 10);
    assert_eq!(e.position(), at + 10 * BLOCK as i64);
    // outside: the same place of a turn, or left alone
    e.start(5300, None);
    e.set_loop(Some((1000, 2000)), false);
    assert_eq!(e.position(), 5300);
    e.set_loop(Some((1000, 2000)), true);
    assert_eq!(e.position(), 1300);
    // a loop that is set while a start waits for old sound to fade is kept
    e.stop();
    e.start(0, None);
    assert_eq!(e.position(), 0);
    e.set_loop(Some((0, 1000)), true);
    run(&mut e, 40);
    assert!(e.position() <= 1000);
}

#[test]
fn a_clip_is_copied_exactly_with_its_fades() {
    let noise = |i: usize| ((i * 7919 % 2003) as f32 - 1000.0) / 2000.0;
    let mut a = clip(0, "a", 0, 333, 5000);
    a.offset = 100;
    let mut b = clip(0, "b", 0, 8000, 2000);
    (b.fade, b.shape) = ([400, 800], [0, 0]);
    let mut c = clip(0, "c", 0, 12000, 3000);
    (c.reverse, c.offset) = (true, 50);
    let mut e = track(vec![a, b, c], 70000).engine();
    fill(&mut e, "wav", 1, 70000, noise);
    let [l, _] = export(&mut e, 0, 16000);
    assert!((0..5000).all(|i| l[333 + i] == noise(100 + i)));
    assert!(l[..333].iter().chain(&l[5333..8000]).all(|x| *x == 0.0));
    assert!((l[8200] - noise(200) * 0.5).abs() < 1e-6 && (l[9600] - noise(1600) * 0.5).abs() < 1e-6);
    assert!((0..3000).all(|i| l[12000 + i] == noise(50 + 2999 - i)));
    assert!(e.next_problem().is_none());
}

#[test]
fn other_rates_and_speeds_keep_the_pitch_they_should() {
    let ups = |x: &[f32]| x.windows(2).filter(|w| w[0] <= 0.0 && w[1] > 0.0).count() as f32;
    // (rate of the file, speed, stretch, semitones) and the pitch of a tone of 440 Hz at 48 kHz
    let cases = [
        (48000, 2.0, 1.0, 0.0, 880.0),
        (44100, 1.0, 1.0, 0.0, 440.0 * 44100.0 / 48000.0),
        (96000, 1.0, 1.0, 0.0, 880.0),
        (48000, 1.0, 1.5, 0.0, 440.0),
        (48000, 1.0, 1.0, 12.0, 880.0),
        (48000, 1.0, 0.8, -5.0, 329.6),
    ];
    for (rate, speed, stretch, semitones, hz) in cases {
        let mut c = clip(0, "a", 0, 0, 48000);
        (c.speed, c.stretch, c.semitones) = (speed, stretch, semitones);
        let mut s = track(vec![c], 200000);
        s.sources[0][1] = rate;
        let mut e = s.engine();
        fill(&mut e, "wav", 1, 200000, tone(440.0));
        let [l, _] = export(&mut e, 0, 48000);
        let (n, peak) = (ups(&l), top(&l[1000..47000]));
        assert!((n - hz).abs() < 4.0, "{rate} {speed} {stretch} {semitones}: {n} instead of {hz}");
        assert!((0.45..0.56).contains(&peak), "{rate} {speed} {stretch} {semitones}: {peak}");
        assert!(bend(&l) < 0.02, "{rate} {speed} {stretch} {semitones}: {}", bend(&l));
    }
}

#[test]
fn an_effect_that_is_off_changes_nothing() {
    let noise = |i: usize| ((i * 7919 % 2003) as f32 - 1000.0) / 2000.0;
    for kind in of_sound_dsp::effects::KINDS {
        let mut s = track(vec![clip(1, "a", 0, 0, 20000)], 20000);
        // the effect goes between player and strip
        let mut n = Song::new();
        n.source("wav", 48000, 1, 20000);
        n.text("a");
        let f0 = n.node("t:in", AUDIO, &[]);
        let f1 = n.node("f", fx(kind.id), &[("mix", V::N(1.0)), ("gain", V::N(12.0))]);
        let f2 = n.node("master", STRIP, &[]);
        n.connect(f0, f1);
        n.connect(f1, f2);
        n.off(f1);
        n.clips = vec![clip(0, "a", 0, 0, 20000)];
        s.clips[0].node = 0;
        let mut plain = s.engine();
        let mut with = n.engine();
        fill(&mut plain, "wav", 1, 20000, noise);
        fill(&mut with, "wav", 1, 20000, noise);
        assert!(export(&mut plain, 0, 20000) == export(&mut with, 0, 20000), "{}", kind.id);
    }
}

#[test]
fn a_pad_stops_the_others_of_its_group() {
    let song = |group: f64| {
        let mut s = Song::new();
        let choke = [("choke", V::N(group)), ("voice", V::T("hat-open"))];
        let short = [("choke", V::N(1.0)), ("voice", V::T("hat-closed")), ("gain", V::N(-200.0))];
        let i = s.with_pads("i", DRUMS, &[], &[(46, -1, &choke), (42, -1, &short)]);
        let m = s.node("master", STRIP, &[]);
        s.connect(i, m);
        s.notes = vec![(i, 0, 10, 46, 127), (i, 2400, 10, 42, 127)];
        export(&mut s.engine(), 0, 9600)[0].clone()
    };
    let (choked, free) = (song(1.0), song(2.0));
    assert_eq!(choked[..2400], free[..2400]);
    assert!(top(&free[2700..4000]) > 0.02);
    assert!(top(&choked[2700..]) < 1e-6);
}

#[test]
fn start_stop_seek_and_changes_do_not_click() {
    let build = |gain: f64, pan: f64, mute: bool, clips: i64, eq: bool, second: bool| {
        let mut s = Song::new();
        s.source("wav", 48000, 1, 480000);
        ["a", "b"].iter().for_each(|x| _ = s.text(x));
        let p = s.node("t:in", AUDIO, &[]);
        let mut last = p;
        if eq {
            let f = s.node("eq", fx("saturation"), &[("drive", V::N(0.4))]);
            s.connect(last, f);
            last = f;
        }
        let t = s.node("t", STRIP, &[("gain", V::N(gain)), ("pan", V::N(pan)), ("mute", V::B(mute))]);
        s.connect(last, t);
        let sum = s.node("in", SUM, &[]);
        s.connect(t, sum);
        if second {
            // a send, as a new connection
            s.conns.push((p, sum, 0, -6.0));
        }
        let m = s.node("master", STRIP, &[]);
        s.connect(sum, m);
        s.clips = vec![clip(p, "a", 0, clips, 400000)];
        s
    };
    let base = build(0.0, 0.0, false, 0, false, false);
    let mut e = base.engine();
    fill(&mut e, "wav", 1, 480000, tone(100.0));
    let quiet = |what: &str, x: Vec<f32>| {
        // The tone itself bends by 0.00009, a cut at its top would by 0.5. New connections meet the old sound at the
        // same level, but not in the same direction: a corner and no step.
        let limit = if what.contains("ed") && !what.contains("clip") { 0.01 } else { 0.0012 };
        assert!(bend(&x) < limit, "{what}: {}", bend(&x));
        x[x.len() - 3..].to_vec()
    };
    // the first start in the middle of a clip, a seek, stop and start again
    e.start(11111, None);
    let mut all = run(&mut e, 20);
    e.start(200033, None);
    all.extend(run(&mut e, 20));
    e.stop();
    all.extend(run(&mut e, 20));
    assert_eq!(top(&all[all.len() - 512..]), 0.0);
    e.start(5000, None);
    all.extend(run(&mut e, 2));
    e.stop();
    e.start(77777, None); // before the first sound is gone
    all.extend(run(&mut e, 20));
    let mut all = quiet("transport", all);
    all.clear();
    for (what, song) in [
        ("gain", build(-20.0, 0.0, false, 0, false, false)),
        ("pan", build(0.0, 1.0, false, 0, false, false)),
        ("mute", build(0.0, 0.0, true, 0, false, false)),
        ("clip moved", build(0.0, 0.0, false, 37, false, false)),
        ("effect added", build(0.0, 0.0, false, 0, true, false)),
        ("effect removed", base.clone()),
        ("send added", build(0.0, 0.0, false, 0, false, true)),
        ("send removed", base.clone()),
    ] {
        all.extend(run(&mut e, 7));
        e.patch(&song.bytes()).unwrap();
        all.extend(run(&mut e, 20));
        all = quiet(what, all);
    }
    // a loop whose ends do not fit together
    e.start(1000, Some((300, 9777)));
    all.extend(run(&mut e, 300));
    // another loop inside it, then one somewhere else
    e.set_loop(Some((2000, 8111)), true);
    all.extend(run(&mut e, 100));
    e.set_loop(Some((100033, 108111)), true);
    all.extend(run(&mut e, 100));
    quiet("loop", all);
}

#[test]
fn a_patch_that_changes_nothing_is_not_heard() {
    let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/../../../tests/sound/model/fixtures/");
    let bytes = std::fs::read(format!("{dir}song.ofsp")).unwrap();
    let (mut a, mut b) = (Engine::load(&bytes).unwrap(), Engine::load(&bytes).unwrap());
    a.start(0, None);
    b.start(0, None);
    for i in 0..1500 {
        if i % 97 == 5 {
            b.patch(&bytes).unwrap();
        }
        let x = *a.process();
        assert!(x == *b.process(), "block {i}");
    }
}

#[test]
fn every_render_is_the_same_also_after_playing() {
    let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/../../../tests/sound/model/fixtures/");
    let bytes = std::fs::read(format!("{dir}song.ofsp")).unwrap();
    let mut e = Engine::load(&bytes).unwrap();
    let first = export(&mut e, 0, 96000);
    assert!(top(&first[0]) > 0.05);
    e.stop();
    e.start(50000, None);
    run(&mut e, 50);
    e.stop();
    run(&mut e, 3);
    // started again while something still rings: two blocks of fading, then exactly the export
    e.start(0, None);
    run(&mut e, 2);
    let again = run(&mut e, 700);
    let late = e.latency();
    assert!(again[late..] == first[0][..again.len() - late]);
    assert!(export(&mut Engine::load(&bytes).unwrap(), 0, 96000) == first);
}

#[test]
fn notes_can_be_played_by_hand() {
    let mut e = loaded(&ping(&[]));
    let track = of_sound::plan::fnv(b"i");
    assert_eq!(e.trigger(1, 36, 100), 0);
    run(&mut e, 3);
    assert!(e.trigger(track, 36, 127) > 0);
    assert_eq!(hits(&run(&mut e, 2)), [0]); // in the very next block

    let mut s = Song::new();
    let i = s.node("i", SYNTH, &[]);
    let m = s.node("master", STRIP, &[]);
    s.connect(i, m);
    let mut e = s.engine();
    let id = e.trigger(track, 60, 100);
    let held = run(&mut e, 300);
    assert!(top(&held[38000..]) > 0.05);
    e.release(id);
    let gone = run(&mut e, 700);
    assert_eq!(top(&gone[80000..]), 0.0);
    let p = e.strips().next().unwrap().peak;
    assert!(p[0] > 0.05 && e.strips().next().unwrap().peak == [0.0, 0.0]);
}

#[test]
fn curves_move_levels_and_controls() {
    let mut s = track(vec![clip(0, "a", 0, 0, 100000)], 100000);
    s.curve(false, 1, "gain", &[(0, 0.0, 0), (48000, -20.0, 1), (72000, -6.0206, 0)]);
    let mut e = s.engine();
    fill(&mut e, "wav", 1, 100000, |_| 0.5);
    let [l, _] = export(&mut e, 0, 100000);
    let db = |x: f32| of_sound_dsp::math::to_db(x / 0.5);
    assert!(l[0] == 0.5 && (db(l[24000]) + 10.0).abs() < 0.01, "{}", db(l[24000]));
    assert!((db(l[60000]) + 20.0).abs() < 0.01 && (l[80000] - 0.25).abs() < 1e-4);
    assert!(bend(&l) < 0.003);
    // the end of the block does not matter: a render from elsewhere has the same levels
    let [m, _] = export(&mut e, 20011, 1000);
    let far = (256..1000).map(|i| (m[i] - l[20011 + i]).abs()).fold(0.0, f32::max);
    assert!(far < 1e-4, "{far}");
}

#[test]
fn a_changed_tempo_keeps_the_place_in_the_music() {
    let mut s = ping(&[]);
    let mut e = loaded(&s);
    e.start(48000, None); // the third beat at 120
    s.tempo = vec![(0, 0, 60.0)];
    e.patch(&s.bytes()).unwrap();
    assert_eq!(e.position(), 96000);
}

#[test]
fn missing_sound_is_silent_and_named() {
    let mut e = track(vec![clip(0, "a", 0, 0, 100000)], 100000).engine();
    assert_eq!(top(&export(&mut e, 0, 1000)[0]), 0.0);
    assert_eq!(e.next_problem(), Some((Problem::SoundMissing, 0)));
    assert_eq!(e.next_problem(), None);
}
