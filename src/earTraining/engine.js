// Ear-training session orchestrator. Owns the current question, the
// game-rotation/rounds state machine, and pedal-driven actions
// (replay/skip/select) plus live piano input for "perform" games. Sends
// question audio as raw MIDI note-on/off to whatever output main.js hands
// it (the same e-piano output recorder.js plays recordings back through).
// Doesn't touch the DOM directly - reports state via the onRender callback
// passed to start(), same pattern as recorder.js's onRecorderStateChange.
//
// Game interface (see games/intervalRecognition.js and games/playInterval.js
// for concrete examples):
//   id, title                        required
//   interactionType                  required: 'choice' | 'perform'
//   generateQuestion()               required - returns an opaque question object;
//                                    'choice' questions must include `choices`
//                                    (array of option labels) and `correctIndex`
//   describeQuestion(question)       required - HUD prompt text
//   numOptions                       'choice' games only
//   checkAnswer(question, notes)     'perform' games only - notes is the array
//                                    of exactly 2 MIDI note numbers played, in
//                                    play order; returns boolean
//   playQuestion(question, playNote) optional - audio prompt. playNote(note,
//                                    delayMs) schedules a note-on/off pair;
//                                    a game only decides *when* notes start
//   playMistake(question, answer, playNote)  optional - audio played on a wrong
//                                    answer. `answer` is the selected index for
//                                    choice games, or the notes array for
//                                    perform games
//   describeMistake(question, answer) optional - extra text folded into the
//                                    wrong-answer feedback
//
// Rotation: sessions cycle through games/index.js's `gameOrder`,
// ROUNDS_PER_GAME questions each, wrapping back to the start. Skipping a
// question consumes a round exactly like answering one - there's no
// separate "skip this whole game" control, since all 6 ear-training pedals
// are already spoken for (4 options + replay + skip).

import { games, gameOrder } from './games/index.js';

const NOTE_DURATION_MS = 650;
const VELOCITY = 90;
const CHANNEL_NIBBLE = 0; // channel 1
const ADVANCE_DELAY_MS = 1200;
const ROUNDS_PER_GAME = 4;

let midiOutput = null;
let gameIndex = 0;
let roundInGame = 0;
let currentGame = games[gameOrder[gameIndex]];
let question = null;
let answered = false;
let playedNotes = []; // live piano-input capture, 'perform' games only
let active = false; // true only while an ear-training session is on screen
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
    interactionType: currentGame.interactionType,
    prompt: currentGame.describeQuestion(question),
    choices: question.choices,
    answered,
    progress: { round: roundInGame, of: ROUNDS_PER_GAME },
    feedback, // null | { correct, detail?, ...game-specific fields }
  });
}

function playCurrentQuestion() {
  clearScheduled();
  currentGame.playQuestion?.(question, playNote);
}

// Advances the rotation/round counter, picks the next game if the current
// one's round budget is used up, and starts a fresh question - the shared
// "move on" path for skip, a correct choice answer, and a correct perform
// answer.
function nextQuestion() {
  roundInGame += 1;
  if (roundInGame > ROUNDS_PER_GAME) {
    gameIndex = (gameIndex + 1) % gameOrder.length;
    currentGame = games[gameOrder[gameIndex]];
    roundInGame = 1;
  }
  answered = false;
  playedNotes = [];
  question = currentGame.generateQuestion();
  emitRender();
  playCurrentQuestion();
}

export function start(onRender) {
  render = onRender || (() => {});
  active = true;
  if (!question) {
    // First-ever start in this page session: begin at round 1 of the
    // first game. Re-entering ear-training mode later (question already
    // set) resumes wherever the rotation left off instead of restarting.
    roundInGame = 1;
    currentGame = games[gameOrder[gameIndex]];
    question = currentGame.generateQuestion();
  }
  emitRender();
  playCurrentQuestion();
}

export function stop() {
  active = false;
  playedNotes = [];
  clearScheduled();
}

export function replay() {
  if (!question) return;
  playedNotes = []; // lets a perform-game attempt be abandoned/restarted
  playCurrentQuestion();
}

export function skip() {
  if (!question) return;
  nextQuestion();
}

export function selectOption(index) {
  if (!question || answered) return;
  const correct = index === question.correctIndex;
  const detail = correct ? undefined : currentGame.describeMistake?.(question, index);

  if (correct) {
    answered = true;
    clearScheduled();
    emitRender({ correct, correctIndex: question.correctIndex, selectedIndex: index, detail });
    advanceTimeout = setTimeout(nextQuestion, ADVANCE_DELAY_MS);
  } else {
    emitRender({ correct, correctIndex: question.correctIndex, selectedIndex: index, detail });
    if (currentGame.playMistake) {
      // Cancel anything still playing (e.g. an earlier mistake sequence, if
      // they guess wrong again before it finished) so sequences never overlap.
      clearScheduled();
      currentGame.playMistake(question, index, playNote);
    }
  }
}

// Feed every live piano note-on here while in ear-training mode (wired up
// by main.js). No-ops outside an active 'perform'-game question - notably
// including while a different app mode is showing, since `question` is
// deliberately not cleared on stop() (so resuming continues the same
// question) and can't by itself signal whether a session is live.
export function handlePianoMessage(msg) {
  if (!active || !question || answered) return;
  if (currentGame.interactionType !== 'perform') return;
  if (msg.type !== 'noteon') return;

  playedNotes.push(msg.note);
  if (playedNotes.length < 2) return;

  const notes = playedNotes;
  playedNotes = [];
  const correct = currentGame.checkAnswer(question, notes);
  const detail = correct ? undefined : currentGame.describeMistake?.(question, notes);

  if (correct) {
    answered = true;
    clearScheduled();
    emitRender({ correct, notes, detail });
    advanceTimeout = setTimeout(nextQuestion, ADVANCE_DELAY_MS);
  } else {
    emitRender({ correct, notes, detail });
    if (currentGame.playMistake) {
      clearScheduled();
      currentGame.playMistake(question, notes, playNote);
    }
  }
}
