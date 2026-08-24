// Shared music-theory bits used by more than one ear-training game.

export const INTERVALS = [
  { semitones: 1, name: 'Minor 2nd' },
  { semitones: 2, name: 'Major 2nd' },
  { semitones: 3, name: 'Minor 3rd' },
  { semitones: 4, name: 'Major 3rd' },
  { semitones: 5, name: 'Perfect 4th' },
  { semitones: 6, name: 'Tritone' },
  { semitones: 7, name: 'Perfect 5th' },
  { semitones: 8, name: 'Minor 6th' },
  { semitones: 9, name: 'Major 6th' },
  { semitones: 10, name: 'Minor 7th' },
  { semitones: 11, name: 'Major 7th' },
  { semitones: 12, name: 'Octave' },
];

// Root note range: kept mid-keyboard (C3-C5) so both the root and the
// second note (root +/- up to a P8) land somewhere comfortably audible/playable.
export const ROOT_MIN = 48; // C3
export const ROOT_MAX = 72; // C5

const NOTE_HOLD_MS = 650;
const NOTE_GAP_MS = 300;

const NOTE_LETTERS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function randomInt(min, max) {
  return min + Math.floor(Math.random() * (max - min + 1));
}

// Scientific pitch notation - MIDI 60 = C4. Sharps only (no enharmonic
// flat spelling) to keep this simple.
export function noteName(midiNumber) {
  const letter = NOTE_LETTERS[midiNumber % 12];
  const octave = Math.floor(midiNumber / 12) - 1;
  return `${letter}${octave}`;
}

// Schedules one root-then-second-note interval starting at startAtMs, and
// returns the time (ms, relative to the same clock) it finishes ringing -
// so a caller can chain another interval right after it.
export function scheduleInterval(rootNote, secondNote, startAtMs, playNote) {
  playNote(rootNote, startAtMs);
  playNote(secondNote, startAtMs + NOTE_HOLD_MS + NOTE_GAP_MS);
  return startAtMs + NOTE_HOLD_MS + NOTE_GAP_MS + NOTE_HOLD_MS;
}
