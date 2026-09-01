import { getNumPages, renderPage, prefetchNeighbors } from './pdfViewer.js';
import { initMidi } from './midi.js';
import {
  handlePianoMessage,
  toggleRecord,
  playBack,
  exportRecording,
  setOutput,
  pickOutput,
  getState as getRecorderState,
  onRecorderStateChange,
} from './recorder.js';
import * as earTraining from './earTraining/engine.js';
import * as fileManager from './fileManager.js';

const hud = document.getElementById('hud');
const hudTitle = document.getElementById('hud-title');
const hudPage = document.getElementById('hud-page');
const midiDebug = document.getElementById('midi-debug');
const midiStatusEl = document.getElementById('midi-status');
const midiLogEl = document.getElementById('midi-log');
const recorderStatusEl = document.getElementById('recorder-status');
const pianoStatusEl = document.getElementById('piano-status');
const pageCanvas = document.getElementById('page-canvas');
const tapZonePrev = document.getElementById('tap-zone-prev');
const tapZoneNext = document.getElementById('tap-zone-next');
const earTrainingEl = document.getElementById('ear-training');
const etGameTitleEl = document.getElementById('et-game-title');
const etPromptEl = document.getElementById('et-prompt');
const etOptionsEl = document.getElementById('et-options');
const etOptionEls = [...document.querySelectorAll('.et-option')];
const etFeedbackEl = document.getElementById('et-feedback');
const fileManagerEl = document.getElementById('file-manager');
const fmListEl = document.getElementById('fm-list');
const fmStatusEl = document.getElementById('fm-status');

const SHEET_ACTIONS = new Set([
  'nextPage',
  'prevPage',
  'nextSong',
  'prevSong',
  'record',
  'playback',
  'export',
]);
const EAR_ACTIONS = new Set(['etReplay', 'etSkip', 'etOption1', 'etOption2', 'etOption3', 'etOption4']);
const FILES_ACTIONS = new Set([
  'filesPrev',
  'filesNext',
  'filesPlay',
  'filesDelete',
  'filesMove',
  'filesStop',
]);

const state = {
  songs: [],
  songIndex: 0,
  page: 1,
  numPages: 0,
  mode: 'sheet', // 'sheet' | 'earTraining' | 'files'
};

let hudTimer = null;

function showHud() {
  hud.classList.add('visible');
  clearTimeout(hudTimer);
  hudTimer = setTimeout(() => hud.classList.remove('visible'), 2500);
}

async function render() {
  const song = state.songs[state.songIndex];
  if (!song) return;
  await renderPage(song.file, state.page);
  hudTitle.textContent = song.title;
  hudPage.textContent = `page ${state.page} / ${state.numPages}`;
  showHud();
  prefetchNeighbors(song.file, state.page, state.numPages);
}

async function loadSong(index, { page = 1 } = {}) {
  const song = state.songs[index];
  if (!song) return;
  state.songIndex = index;
  state.numPages = await getNumPages(song.file);
  state.page = page === 'last' ? state.numPages : page;
  await render();
}

async function nextPage() {
  if (state.page < state.numPages) {
    state.page += 1;
    await render();
  } else if (state.songIndex < state.songs.length - 1) {
    await loadSong(state.songIndex + 1, { page: 1 });
  }
}

async function prevPage() {
  if (state.page > 1) {
    state.page -= 1;
    await render();
  } else if (state.songIndex > 0) {
    await loadSong(state.songIndex - 1, { page: 'last' });
  }
}

async function nextSong() {
  if (state.songIndex < state.songs.length - 1) {
    await loadSong(state.songIndex + 1, { page: 1 });
  }
}

async function prevSong() {
  if (state.songIndex > 0) {
    await loadSong(state.songIndex - 1, { page: 1 });
  }
}

async function exportAction() {
  const result = await exportRecording();
  if (result.ok) {
    console.log(`[recorder] exported ${result.filename}`);
    flashRecorderMessage(`Saved ${result.filename}`);
  } else {
    console.error(`[recorder] export failed: ${result.error}`);
    flashRecorderMessage(`Export failed: ${result.error}`);
  }
}

const sheetActions = {
  nextPage,
  prevPage,
  nextSong,
  prevSong,
  record: toggleRecord,
  playback: playBack,
  export: exportAction,
};

const earActions = {
  etReplay: earTraining.replay,
  etSkip: earTraining.skip,
  etOption1: () => earTraining.selectOption(0),
  etOption2: () => earTraining.selectOption(1),
  etOption3: () => earTraining.selectOption(2),
  etOption4: () => earTraining.selectOption(3),
};

const filesActions = {
  filesPrev: fileManager.prev,
  filesNext: fileManager.next,
  filesPlay: fileManager.play,
  filesDelete: fileManager.remove,
  filesMove: fileManager.move,
  filesStop: fileManager.stopPlayback,
};

// The three modes are mutually exclusive; each switch hides the other two
// screens and tells their engines to stand down (cancel audio/playback) so
// nothing they scheduled can fire after the mode is gone.
function switchToSheetMode() {
  if (state.mode === 'sheet') return;
  state.mode = 'sheet';
  earTraining.stop();
  fileManager.stop();
  earTrainingEl.classList.add('hidden');
  fileManagerEl.classList.add('hidden');
  pageCanvas.classList.remove('hidden');
  tapZonePrev.classList.remove('hidden');
  tapZoneNext.classList.remove('hidden');
  render();
}

function switchToEarTraining() {
  if (state.mode === 'earTraining') return;
  state.mode = 'earTraining';
  fileManager.stop();
  pageCanvas.classList.add('hidden');
  tapZonePrev.classList.add('hidden');
  tapZoneNext.classList.add('hidden');
  fileManagerEl.classList.add('hidden');
  earTrainingEl.classList.remove('hidden');
  earTraining.start(renderEarTraining);
}

function switchToFilesMode() {
  if (state.mode === 'files') return;
  state.mode = 'files';
  earTraining.stop();
  pageCanvas.classList.add('hidden');
  tapZonePrev.classList.add('hidden');
  tapZoneNext.classList.add('hidden');
  earTrainingEl.classList.add('hidden');
  fileManagerEl.classList.remove('hidden');
  fileManager.start(renderFiles);
}

function renderEarTraining(etState) {
  etGameTitleEl.textContent = `${etState.gameTitle} — round ${etState.progress.round}/${etState.progress.of}`;
  etPromptEl.textContent = etState.prompt;

  const isChoice = etState.interactionType === 'choice';
  etOptionsEl.classList.toggle('hidden', !isChoice);

  if (isChoice) {
    etOptionEls.forEach((el, i) => {
      el.textContent = etState.choices[i];
      el.classList.remove('correct', 'incorrect');
      if (etState.feedback) {
        if (i === etState.feedback.correctIndex) el.classList.add('correct');
        else if (etState.feedback.correct === false && i === etState.feedback.selectedIndex) el.classList.add('incorrect');
      }
    });
  }

  if (etState.feedback) {
    const headline = etState.feedback.correct ? 'Correct!' : 'Not quite - try again';
    etFeedbackEl.textContent = etState.feedback.detail ? `${headline} ${etState.feedback.detail}` : headline;
    etFeedbackEl.classList.toggle('correct', etState.feedback.correct);
    etFeedbackEl.classList.toggle('incorrect', !etState.feedback.correct);
  } else {
    etFeedbackEl.textContent = '';
    etFeedbackEl.classList.remove('correct', 'incorrect');
  }
}

function renderFiles(fmState) {
  fmListEl.innerHTML = '';
  if (!fmState.files.length) {
    const li = document.createElement('li');
    li.className = 'fm-empty';
    li.textContent = 'No recordings on disk';
    fmListEl.appendChild(li);
  } else {
    fmState.files.forEach((f, i) => {
      const li = document.createElement('li');
      li.className = 'fm-item';
      if (i === fmState.selected) li.classList.add('selected');
      if (f.name === fmState.playingFile) li.classList.add('playing');
      const kb = Math.max(1, Math.round(f.size / 1024));
      li.textContent = `${f.name === fmState.playingFile ? '▶ ' : ''}${f.name}  ·  ${kb} KB`;
      fmListEl.appendChild(li);
      if (i === fmState.selected) li.scrollIntoView({ block: 'nearest' });
    });
  }
  fmStatusEl.textContent = fmState.status || '';
  fmStatusEl.classList.toggle('pending', !!fmState.pending);
}

function doSheetAction(name) {
  if (state.mode !== 'sheet') {
    switchToSheetMode();
    return;
  }
  sheetActions[name]?.();
}

function doEarAction(name) {
  if (state.mode !== 'earTraining') {
    switchToEarTraining();
    return;
  }
  earActions[name]?.();
}

function doFilesAction(name) {
  if (state.mode !== 'files') {
    switchToFilesMode();
    return;
  }
  filesActions[name]?.();
}

function updateRecorderStatus(recState) {
  recorderStatusEl.classList.remove('armed', 'recording', 'playback');
  if (recState === 'armed') {
    recorderStatusEl.textContent = '● ARMED (waiting for a note)';
    recorderStatusEl.classList.add('armed');
  } else if (recState === 'recording') {
    recorderStatusEl.textContent = '● REC';
    recorderStatusEl.classList.add('recording');
  } else if (recState === 'playback') {
    recorderStatusEl.textContent = '▶ PLAYBACK';
    recorderStatusEl.classList.add('playback');
  } else {
    recorderStatusEl.classList.add('hidden');
    return;
  }
  recorderStatusEl.classList.remove('hidden');
}

function updatePianoStatus(connected) {
  pianoStatusEl.classList.toggle('hidden', connected);
}

let recorderMessageTimer = null;

function flashRecorderMessage(text) {
  recorderStatusEl.textContent = text;
  recorderStatusEl.classList.remove('hidden', 'recording', 'playback');
  clearTimeout(recorderMessageTimer);
  recorderMessageTimer = setTimeout(() => updateRecorderStatus(getRecorderState()), 2500);
}

onRecorderStateChange(updateRecorderStatus);

function wireInput() {
  tapZoneNext.addEventListener('click', () => doSheetAction('nextPage'));
  tapZonePrev.addEventListener('click', () => doSheetAction('prevPage'));

  etOptionEls.forEach((el, i) => {
    el.addEventListener('click', () => doEarAction(`etOption${i + 1}`));
  });

  window.addEventListener('keydown', (e) => {
    switch (e.key) {
      case 'ArrowRight':
      case ' ':
      case 'PageDown':
        doSheetAction('nextPage');
        break;
      case 'ArrowLeft':
      case 'PageUp':
        doSheetAction('prevPage');
        break;
      case 'ArrowDown':
      case 'n':
        doSheetAction('nextSong');
        break;
      case 'ArrowUp':
      case 'p':
        doSheetAction('prevSong');
        break;
      case 'd':
        midiDebug.classList.toggle('hidden');
        break;
      case 'r':
        doSheetAction('record');
        break;
      case 'y':
        doSheetAction('playback');
        break;
      case 'x':
        doSheetAction('export');
        break;
      case '1':
      case '2':
      case '3':
      case '4':
        doEarAction(`etOption${e.key}`);
        break;
      case 'l':
        doEarAction('etReplay');
        break;
      case 'k':
        doEarAction('etSkip');
        break;
      // MIDI-files mode (dev fallback for pedals 1-6 / CC39-44)
      case '[':
        doFilesAction('filesPrev');
        break;
      case ']':
        doFilesAction('filesNext');
        break;
      case '\\':
        doFilesAction('filesPlay');
        break;
      case 'Delete':
        doFilesAction('filesDelete');
        break;
      case 'm':
        doFilesAction('filesMove');
        break;
      case '0':
        doFilesAction('filesStop');
        break;
      default:
        break;
    }
  });

  // Debounced: a fullscreen transition (or DPI/chrome settling) can fire
  // several resize events in quick succession. Rendering on each one would
  // hit the render pipeline (and disk cache) with a burst of near-duplicate
  // sizes - wait for things to settle before re-rendering.
  let resizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(render, 300);
  });
}

function appendMidiLog(line) {
  const el = document.createElement('div');
  el.textContent = line;
  midiLogEl.appendChild(el);
  while (midiLogEl.children.length > 50) {
    midiLogEl.removeChild(midiLogEl.firstChild);
  }
  midiLogEl.scrollTop = midiLogEl.scrollHeight;
}

async function start() {
  // No "click to begin" gate: this runs kiosk-only with a MIDI controller
  // and no keyboard/mouse in the room, so nothing here can wait on a user
  // gesture. The Fullscreen API requires one and would just reject - that's
  // fine, because launching the browser itself with --kiosk already makes
  // it fullscreen at the OS/browser level (see scripts/start-kiosk.ps1).
  if (document.documentElement.requestFullscreen && !document.fullscreenElement) {
    await document.documentElement.requestFullscreen().catch(() => {});
  }

  const [config, songs] = await Promise.all([
    fetch('/api/config').then((r) => r.json()),
    fetch('/api/setlist').then((r) => r.json()),
  ]);

  state.songs = songs;
  wireInput();

  if (!songs.length) {
    hudTitle.textContent = 'No PDFs found in the music folder.';
    hud.classList.add('visible');
  } else {
    await loadSong(0);
  }

  initMidi({
    mappings: config.midi,
    onAction: (action) => {
      if (EAR_ACTIONS.has(action)) doEarAction(action);
      else if (FILES_ACTIONS.has(action)) doFilesAction(action);
      else if (SHEET_ACTIONS.has(action)) doSheetAction(action);
    },
    onMessage: appendMidiLog,
    onStatus: (status) => {
      midiStatusEl.textContent = status;
      console.log(`[MIDI] ${status}`);
    },
    onPianoMessage: (msg) => {
      handlePianoMessage(msg);
      if (state.mode === 'earTraining') earTraining.handlePianoMessage(msg);
    },
    // Reruns on every hot-plug, not just at startup - so turning the
    // e-piano on after the app has already loaded still gets it detected
    // and wired up for both recording (input) and playback (output),
    // without needing a page reload.
    onDevicesChanged: (access, pedalPattern, pianoInput) => {
      const output = pickOutput(access, pianoInput?.name, pedalPattern);
      setOutput(output);
      earTraining.setOutput(output);
      fileManager.setOutput(output);
      updatePianoStatus(!!pianoInput);
      console.log(
        pianoInput
          ? `[recorder] piano input: ${pianoInput.name}`
          : '[recorder] no piano/keyboard MIDI input detected'
      );
      console.log(
        output
          ? `[recorder] playback output: ${output.name}`
          : '[recorder] no MIDI output available for playback'
      );
    },
  });
}

start();
