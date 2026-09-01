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

function pickDistractors(correctSemitones, count) {
  const pool = INTERVALS.filter((i) => i.semitones !== correctSemitones);
  const picked = [];
  while (picked.length < count && pool.length) {
    const idx = randomInt(0, pool.length - 1);
    picked.push(pool.splice(idx, 1)[0]);
  }
  return picked;
}

function shuffle(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = randomInt(0, i);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

// Builds the question object shared by every "name the interval from 4
// choices" game (melodic or harmonic - they differ only in how the notes
// are scheduled). `ascending` still matters for a stacked interval: it
// decides which of the two notes is on top.
export function buildIntervalChoiceQuestion() {
  const interval = INTERVALS[randomInt(0, INTERVALS.length - 1)];
  const ascending = Math.random() < 0.5;
  const rootNote = randomInt(ROOT_MIN, ROOT_MAX);
  const secondNote = ascending ? rootNote + interval.semitones : rootNote - interval.semitones;

  const distractors = pickDistractors(interval.semitones, 3);
  const choiceIntervals = shuffle([interval, ...distractors]);
  const correctIndex = choiceIntervals.findIndex((c) => c.semitones === interval.semitones);

  return {
    rootNote,
    secondNote,
    interval,
    ascending,
    choices: choiceIntervals.map((c) => c.name),
    choiceIntervals, // full {semitones, name} per choice, parallel to `choices` - lets playMistake look up what a given wrong pick sounds like
    correctIndex,
  };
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

// Same as scheduleInterval but both notes are struck together at startAtMs
// (a harmonic / stacked interval, no melodic gap). Returns when they
// finish ringing so a caller can chain another interval after it.
export function scheduleStackedInterval(rootNote, secondNote, startAtMs, playNote) {
  playNote(rootNote, startAtMs);
  playNote(secondNote, startAtMs);
  return startAtMs + NOTE_HOLD_MS;
}
