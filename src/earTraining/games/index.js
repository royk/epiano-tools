// Registry of ear-training games. Add a new game by dropping a file next
// to this one that implements the same interface as intervalRecognition
// (generateQuestion, playQuestion, describeQuestion, numOptions,
// interactionType) and adding one line below - the engine and pedal
// dispatch in main.js don't need to change.

import { intervalRecognition } from './intervalRecognition.js';

export const games = {
  [intervalRecognition.id]: intervalRecognition,
};

export const defaultGameId = intervalRecognition.id;
