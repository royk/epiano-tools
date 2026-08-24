// First ear-training game: play two separated (not stacked) notes and ask
// the performer to name the interval between them, from 4 choices.

import { INTERVALS, ROOT_MIN, ROOT_MAX, randomInt, scheduleInterval } from './theory.js';

const MISTAKE_PAUSE_MS = 500; // gap between "what you picked" and "what was asked"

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
