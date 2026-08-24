// Ear-training session orchestrator. Owns the current question and
// pedal-driven actions (replay/skip/select), and sends the question audio
// as raw MIDI note-on/off to whatever output main.js hands it (the same
// e-piano output recorder.js plays recordings back through). Doesn't touch
// the DOM directly - reports state via the onRender callback passed to
// start(), same pattern as recorder.js's onRecorderStateChange.
//
// Extension seam for future "perform" games (play back what you hear, play
// a given chord): main.js already receives every live piano message via
// recorder.js's handlePianoMessage. A perform-type game would declare
// `interactionType: 'perform'` and an `onPianoInput(msg)` method; main.js
// would dual-route piano messages here (in addition to the recorder) while
// state.mode === 'earTraining', and this engine would forward them to
// `currentGame.onPianoInput`. Not needed for the current choice-based game.

import { games, defaultGameId } from './games/index.js';

const NOTE_DURATION_MS = 650;
const VELOCITY = 90;
const CHANNEL_NIBBLE = 0; // channel 1
const ADVANCE_DELAY_MS = 1200;

let midiOutput = null;
let currentGame = games[defaultGameId];
let question = null;
let answered = false;
let render = () => {};
let pendingTimeouts = [];
let advanceTimeout = null;

export function setOutput(output) {
  midiOutput = output;
}

function schedule(fn, delayMs) {
  const id = setTimeout(fn, delayMs);
  pendingTimeouts.push(id);
  return id;
}

function clearScheduled() {
  pendingTimeouts.forEach(clearTimeout);
  pendingTimeouts = [];
  if (advanceTimeout) {
    clearTimeout(advanceTimeout);
    advanceTimeout = null;
  }
}

function playNote(note, delayMs) {
  schedule(() => {
    if (!midiOutput) return;
    try {
      midiOutput.send([0x90 | CHANNEL_NIBBLE, note, VELOCITY]);
    } catch {
      // Device may have been unplugged - not fatal.
    }
  }, delayMs);

  schedule(() => {
    if (!midiOutput) return;
    try {
      midiOutput.send([0x80 | CHANNEL_NIBBLE, note, 0]);
    } catch {
      // Device may have been unplugged - not fatal.
    }
  }, delayMs + NOTE_DURATION_MS);
}

function emitRender(feedback = null) {
  render({
    gameTitle: currentGame.title,
    prompt: currentGame.describeQuestion(question),
    choices: question.choices,
    answered,
    feedback, // null | { correct: boolean, correctIndex: number, selectedIndex: number }
  });
}

function playCurrentQuestion() {
  clearScheduled();
  currentGame.playQuestion(question, playNote);
}

export function start(onRender) {
  render = onRender || (() => {});
  currentGame = games[defaultGameId];
  answered = false;
  question = currentGame.generateQuestion();
  emitRender();
  playCurrentQuestion();
}

export function stop() {
  clearScheduled();
}

export function replay() {
  if (!question) return;
  playCurrentQuestion();
}

export function skip() {
  if (!question) return;
  clearScheduled();
  answered = false;
  question = currentGame.generateQuestion();
  emitRender();
  playCurrentQuestion();
}

export function selectOption(index) {
  if (!question || answered) return;
  const correct = index === question.correctIndex;
  if (correct) answered = true; // wrong answers stay open for another guess

  emitRender({ correct, correctIndex: question.correctIndex, selectedIndex: index });

  if (correct) {
    advanceTimeout = setTimeout(() => {
      answered = false;
      question = currentGame.generateQuestion();
      emitRender();
      playCurrentQuestion();
    }, ADVANCE_DELAY_MS);
  } else if (currentGame.playMistake) {
    // Cancel anything still playing (e.g. an earlier mistake sequence, if
    // they guess wrong again before it finished) so sequences never overlap.
    clearScheduled();
    currentGame.playMistake(question, index, playNote);
  }
}
