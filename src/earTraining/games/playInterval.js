// Second ear-training game: show a root note and an interval name/direction
// (text only, no audio prompt) and wait for the performer to physically
// play both notes on the piano, in order (root first, then the target note
// in the shown direction).

import { INTERVALS, ROOT_MIN, ROOT_MAX, randomInt, noteName, scheduleInterval } from './theory.js';

export const playInterval = {
  id: 'play-interval',
  title: 'Play the Interval',
  interactionType: 'perform',

  generateQuestion() {
    const interval = INTERVALS[randomInt(0, INTERVALS.length - 1)];
    const ascending = Math.random() < 0.5;
    const rootNote = randomInt(ROOT_MIN, ROOT_MAX);
    const targetNote = ascending ? rootNote + interval.semitones : rootNote - interval.semitones;

    return { rootNote, targetNote, interval, ascending };
  },

  describeQuestion(question) {
    const direction = question.ascending ? 'ascending' : 'descending';
    return `Play ${direction} ${question.interval.name} starting on ${noteName(question.rootNote)}`;
  },

  // notes: the 2 MIDI note numbers the performer played, in play order.
  checkAnswer(question, notes) {
    return notes[0] === question.rootNote && notes[1] === question.targetNote;
  },

  // Called on a wrong answer. Unlike interval-recognition's playMistake,
  // there's no need to sonify what the performer picked - they're playing a
  // real e-piano, so they already heard their own notes live. Just replay
  // the correct interval for comparison.
  playMistake(question, notes, playNote) {
    scheduleInterval(question.rootNote, question.targetNote, 0, playNote);
  },

  describeMistake(question, notes) {
    return `You played ${noteName(notes[0])}, ${noteName(notes[1])} — expected ${noteName(question.rootNote)}, ${noteName(question.targetNote)}`;
  },
};
