// Ear-training game: play two notes struck together (a harmonic / stacked
// interval, no melodic delay) and ask the performer to name the interval
// from 4 choices. Identical to Interval Recognition except the notes sound
// simultaneously - this one leads the rotation, then the melodic version,
// then Play the Interval.

import { buildIntervalChoiceQuestion, scheduleStackedInterval } from './theory.js';

const MISTAKE_PAUSE_MS = 500; // gap between "what you picked" and "what was asked"

export const harmonicInterval = {
  id: 'harmonic-interval',
  title: 'Harmonic Interval Recognition',
  interactionType: 'choice',
  numOptions: 4,

  generateQuestion: buildIntervalChoiceQuestion,

  playQuestion(question, playNote) {
    scheduleStackedInterval(question.rootNote, question.secondNote, 0, playNote);
  },

  // Wrong answer: play the stacked interval the performer picked, then the
  // one that was actually asked, back-to-back for comparison by ear.
  playMistake(question, selectedIndex, playNote) {
    const picked = question.choiceIntervals[selectedIndex];
    const pickedSecondNote = question.ascending
      ? question.rootNote + picked.semitones
      : question.rootNote - picked.semitones;

    const pickedEndsAt = scheduleStackedInterval(question.rootNote, pickedSecondNote, 0, playNote);
    scheduleStackedInterval(question.rootNote, question.secondNote, pickedEndsAt + MISTAKE_PAUSE_MS, playNote);
  },

  describeQuestion() {
    return 'Listen to the notes played together';
  },
};
