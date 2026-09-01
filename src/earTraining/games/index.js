// Registry of ear-training games. Add a new game by dropping a file next
// to this one that implements the game interface described in
// engine.js's header comment, then adding it to both maps below - the
// engine and pedal dispatch in main.js don't need to change.

import { harmonicInterval } from './harmonicInterval.js';
import { intervalRecognition } from './intervalRecognition.js';
import { playInterval } from './playInterval.js';

export const games = {
  [harmonicInterval.id]: harmonicInterval,
  [intervalRecognition.id]: intervalRecognition,
  [playInterval.id]: playInterval,
};

// Rotation order for an ear-training session: engine.js cycles through
// these, ROUNDS_PER_GAME questions each, wrapping back to the start.
// Harmonic (notes together) first, then melodic (notes with a delay), then
// Play the Interval (perform it back).
export const gameOrder = [harmonicInterval.id, intervalRecognition.id, playInterval.id];
