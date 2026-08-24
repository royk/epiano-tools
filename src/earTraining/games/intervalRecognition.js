// First ear-training game: play two separated (not stacked) notes and ask
// the performer to name the interval between them, from 4 choices.
//
// Root note range: kept mid-keyboard (C3-C5) so both the root and the
// second note (root +/- up to a P8) land somewhere comfortably audible.

const INTERVALS = [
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

const ROOT_MIN = 48; // C3
const ROOT_MAX = 72; // C5

const NOTE_HOLD_MS = 650;
const NOTE_GAP_MS = 300;

function randomInt(min, max) {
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

export const intervalRecognition = {
  id: 'interval-recognition',
  title: 'Interval Recognition',
  interactionType: 'choice',
  numOptions: 4,

  generateQuestion() {
    const interval = INTERVALS[randomInt(0, INTERVALS.length - 1)];
    const ascending = Math.random() < 0.5;
    const rootNote = randomInt(ROOT_MIN, ROOT_MAX);
    const secondNote = ascending ? rootNote + interval.semitones : rootNote - interval.semitones;

    const distractors = pickDistractors(interval.semitones, 3);
    const choices = shuffle([interval, ...distractors]);
    const correctIndex = choices.findIndex((c) => c.semitones === interval.semitones);

    return {
      rootNote,
      secondNote,
      interval,
      ascending,
      choices: choices.map((c) => c.name),
      correctIndex,
    };
  },

  // playNote(note, delayMs) is supplied by the engine - it schedules a
  // note-on/note-off pair on the shared MIDI output.
  playQuestion(question, playNote) {
    playNote(question.rootNote, 0);
    playNote(question.secondNote, NOTE_HOLD_MS + NOTE_GAP_MS);
  },

  describeQuestion() {
    return 'Listen to the interval';
  },
};
