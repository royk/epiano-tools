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
const MISTAKE_PAUSE_MS = 500; // gap between "what you picked" and "what was asked"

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

// Schedules one root-then-second-note interval starting at startAtMs, and
// returns the time (ms, relative to the same clock) it finishes ringing -
// so a caller can chain another interval right after it.
function scheduleInterval(rootNote, secondNote, startAtMs, playNote) {
  playNote(rootNote, startAtMs);
  playNote(secondNote, startAtMs + NOTE_HOLD_MS + NOTE_GAP_MS);
  return startAtMs + NOTE_HOLD_MS + NOTE_GAP_MS + NOTE_HOLD_MS;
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
    const choiceIntervals = shuffle([interval, ...distractors]);
    const correctIndex = choiceIntervals.findIndex((c) => c.semitones === interval.semitones);

    return {
      rootNote,
      secondNote,
      interval,
      ascending,
      choices: choiceIntervals.map((c) => c.name),
      choiceIntervals, // full {semitones, name} per choice, parallel to `choices` - lets playMistake look up what a given wrong pick actually sounds like
      correctIndex,
    };
  },

  // playNote(note, delayMs) is supplied by the engine - it schedules a
  // note-on/note-off pair on the shared MIDI output.
  playQuestion(question, playNote) {
    scheduleInterval(question.rootNote, question.secondNote, 0, playNote);
  },

  // Called on a wrong answer: play the interval the performer actually
  // picked (same root, same direction, wrong distance) immediately followed
  // by the interval that was actually asked, so the two are easy to compare
  // by ear back-to-back.
  playMistake(question, selectedIndex, playNote) {
    const picked = question.choiceIntervals[selectedIndex];
    const pickedSecondNote = question.ascending
      ? question.rootNote + picked.semitones
      : question.rootNote - picked.semitones;

    const pickedEndsAt = scheduleInterval(question.rootNote, pickedSecondNote, 0, playNote);
    scheduleInterval(question.rootNote, question.secondNote, pickedEndsAt + MISTAKE_PAUSE_MS, playNote);
  },

  describeQuestion() {
    return 'Listen to the interval';
  },
};
