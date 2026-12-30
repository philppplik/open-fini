// The starting points of the Sound Studio that already hold music: the source of their catalog entries (docs/templates.md).
import { N_ } from "../../i18n/index.js";

export const SOUND_TEMPLATES = Object.freeze([
  { id: "beat", label: N_("Beat"), description: N_("A drum pattern to change and grow."), icon: "grid-3x3-gap", for: ["music"], words: "schlagzeug rhythmus trommel musik drums rhythm music" },
  { id: "song", label: N_("Song"), description: N_("Drums, bass, chords and a melody to build on."), icon: "music-note-beamed", for: ["music"], words: "lied musik melodie stück komponieren music track" },
]);
