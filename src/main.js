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

const hud = document.getElementById('hud');
const hudTitle = document.getElementById('hud-title');
const hudPage = document.getElementById('hud-page');
const midiDebug = document.getElementById('midi-debug');
const midiStatusEl = document.getElementById('midi-status');
const midiLogEl = document.getElementById('midi-log');
const recorderStatusEl = document.getElementById('recorder-status');
const pianoStatusEl = document.getElementById('piano-status');

const state = {
  songs: [],
  songIndex: 0,
  page: 1,
  numPages: 0,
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

const actions = {
  nextPage,
  prevPage,
  nextSong,
  prevSong,
  record: toggleRecord,
  playback: playBack,
  export: exportAction,
};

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
  document.getElementById('tap-zone-next').addEventListener('click', nextPage);
  document.getElementById('tap-zone-prev').addEventListener('click', prevPage);

  window.addEventListener('keydown', (e) => {
    switch (e.key) {
      case 'ArrowRight':
      case ' ':
      case 'PageDown':
        nextPage();
        break;
      case 'ArrowLeft':
      case 'PageUp':
        prevPage();
        break;
      case 'ArrowDown':
      case 'n':
        nextSong();
        break;
      case 'ArrowUp':
      case 'p':
        prevSong();
        break;
      case 'd':
        midiDebug.classList.toggle('hidden');
        break;
      case 'r':
        toggleRecord();
        break;
      case 'y':
        playBack();
        break;
      case 'x':
        exportAction();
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
    onAction: (action) => actions[action]?.(),
    onMessage: appendMidiLog,
    onStatus: (status) => {
      midiStatusEl.textContent = status;
      console.log(`[MIDI] ${status}`);
    },
    onPianoMessage: handlePianoMessage,
    // Reruns on every hot-plug, not just at startup - so turning the
    // e-piano on after the app has already loaded still gets it detected
    // and wired up for both recording (input) and playback (output),
    // without needing a page reload.
    onDevicesChanged: (access, pedalPattern, pianoInput) => {
      const output = pickOutput(access, pianoInput?.name, pedalPattern);
      setOutput(output);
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
