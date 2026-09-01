// Ear-training game: play two separated (melodic, not stacked) notes and
// ask the performer to name the interval between them, from 4 choices.
// Harmonic Interval Recognition is the same idea with the notes struck
// together - the shared question-building lives in theory.js.

import { buildIntervalChoiceQuestion, scheduleInterval } from './theory.js';

const MISTAKE_PAUSE_MS = 500; // gap between "what you picked" and "what was asked"

export const intervalRecognition = {
  id: 'interval-recognition',
  title: 'Interval Recognition',
  interactionType: 'choice',
  numOptions: 4,

  generateQuestion: buildIntervalChoiceQuestion,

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
