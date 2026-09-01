// Third app mode: manage the .mid recordings midiExport.js wrote to disk.
// Browse them, play one back through the piano output, delete one, or move
// one (copy to the SD card, then delete the local original).
//
// Same shape as earTraining/engine.js: owns its own state and playback
// scheduling, talks to the server over /api, and reports to main.js through
// an onRender callback instead of touching the DOM. The MIDI output is
// handed in by main.js (setOutput), same output recorder.js and the
// ear-training engine play through.
//
// Destructive actions (delete, move - move deletes the source) are
// two-press: the first press arms and reports what's pending, a second
// press of the same pedal within CONFIRM_WINDOW_MS commits, and any other
// action (or the timeout) cancels. This mirrors the arm/disarm caution
// recorder.js applies to recording - a single stray footswitch press must
// not be able to destroy a take.

const CONFIRM_WINDOW_MS = 6000;
const ALL_NOTES_OFF = 123; // CC# - sent on all channels when playback is stopped early

let midiOutput = null;
let files = []; // [{ name, size, mtime }], newest first (server order)
let selected = 0;
let sdCardEnabled = false;
let playingFile = null;
let playbackTimeouts = [];
let playbackDoneTimeout = null;
let pending = null; // null | { action: 'delete' | 'move', file }
let pendingTimer = null;
let active = false; // true only while the files screen is on-screen
let status = '';
let render = () => {};

export function setOutput(output) {
  midiOutput = output;
}

function emit() {
  render({ files, selected, playingFile, pending, status, sdCardEnabled });
}

async function refresh(keepName) {
  try {
    const body = await fetch('/api/recordings').then((r) => r.json());
    files = Array.isArray(body) ? body : body.files || [];
    sdCardEnabled = Array.isArray(body) ? sdCardEnabled : !!body.sdCard;
  } catch {
    files = [];
  }
  const idx = keepName ? files.findIndex((f) => f.name === keepName) : -1;
  selected = idx >= 0 ? idx : Math.min(selected, Math.max(0, files.length - 1));
}

export async function start(onRender) {
  render = onRender || (() => {});
  active = true;
  status = '';
  clearPending();
  await refresh(files[selected]?.name);
  if (active) emit();
}

export function stop() {
  active = false;
  stopPlayback();
  clearPending();
}

function clearPending() {
  pending = null;
  if (pendingTimer) {
    clearTimeout(pendingTimer);
    pendingTimer = null;
  }
}

function cancelPlaybackTimers() {
  playbackTimeouts.forEach(clearTimeout);
  playbackTimeouts = [];
  if (playbackDoneTimeout) {
    clearTimeout(playbackDoneTimeout);
    playbackDoneTimeout = null;
  }
}

// Pedal 6, and called internally before navigating away from a playing file.
export function stopPlayback() {
  const wasPlaying = playingFile;
  cancelPlaybackTimers();
  if (wasPlaying && midiOutput) {
    try {
      for (let ch = 0; ch < 16; ch++) midiOutput.send([0xb0 | ch, ALL_NOTES_OFF, 0]);
    } catch {
      // output may be gone - not fatal
    }
  }
  playingFile = null;
  if (wasPlaying) status = `Stopped ${wasPlaying}`;
  if (active) emit();
}

function toRawBytes(msg) {
  const ch = ((msg.channel || 1) - 1) & 0x0f;
  switch (msg.type) {
    case 'noteon':
      return [0x90 | ch, msg.note, msg.value];
    case 'noteoff':
      return [0x80 | ch, msg.note, msg.value || 0];
    case 'cc':
      return [0xb0 | ch, msg.controller, msg.value];
    default:
      return null;
  }
}

export function prev() {
  clearPending();
  stopPlayback();
  if (files.length) {
    selected = (selected - 1 + files.length) % files.length;
    status = '';
  }
  emit();
}

export function next() {
  clearPending();
  stopPlayback();
  if (files.length) {
    selected = (selected + 1) % files.length;
    status = '';
  }
  emit();
}

export async function play() {
  clearPending();
  const file = files[selected];
  if (!file) return;
  if (!midiOutput) {
    status = 'No MIDI output for playback';
    emit();
    return;
  }
  stopPlayback();

  let messages;
  try {
    const res = await fetch(`/api/recordings/${encodeURIComponent(file.name)}/messages`);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
    messages = body.messages || [];
  } catch (err) {
    status = `Could not load ${file.name}: ${err.message}`;
    emit();
    return;
  }
  if (!active) return; // switched modes while the fetch was in flight
  if (!messages.length) {
    status = `${file.name} has no notes`;
    emit();
    return;
  }

  playingFile = file.name;
  status = `Playing ${file.name}`;
  const t0 = messages[0].timestamp;
  for (const msg of messages) {
    const bytes = toRawBytes(msg);
    if (!bytes) continue;
    playbackTimeouts.push(
      setTimeout(() => {
        try {
          midiOutput.send(bytes);
        } catch {
          // device unplugged mid-playback - not fatal
        }
      }, Math.max(0, msg.timestamp - t0))
    );
  }
  const duration = messages[messages.length - 1].timestamp - t0;
  playbackDoneTimeout = setTimeout(() => {
    playbackTimeouts = [];
    playbackDoneTimeout = null;
    playingFile = null;
    status = `Played ${file.name}`;
    if (active) emit();
  }, duration + 200);
  emit();
}

export function remove() {
  requestDestructive('delete');
}

export function move() {
  requestDestructive('move');
}

function requestDestructive(action) {
  const file = files[selected];
  if (!file) return;
  if (action === 'move' && !sdCardEnabled) {
    status = 'Move disabled: no sdCardDir set in config.json';
    emit();
    return;
  }

  if (pending && pending.action === action && pending.file === file.name) {
    commitDestructive();
    return;
  }

  stopPlayback();
  pending = { action, file: file.name };
  status =
    action === 'delete'
      ? `Press pedal 4 again to DELETE ${file.name}`
      : `Press pedal 5 again to MOVE ${file.name} to SD card`;
  if (pendingTimer) clearTimeout(pendingTimer);
  pendingTimer = setTimeout(() => {
    pending = null;
    pendingTimer = null;
    status = 'Cancelled';
    if (active) emit();
  }, CONFIRM_WINDOW_MS);
  emit();
}

async function commitDestructive() {
  const { action, file } = pending;
  clearPending();
  try {
    if (action === 'delete') {
      const res = await fetch(`/api/recordings/${encodeURIComponent(file)}`, { method: 'DELETE' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      status = `Deleted ${file}`;
    } else {
      const res = await fetch(`/api/recordings/${encodeURIComponent(file)}/move`, { method: 'POST' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      status = `Moved ${file} to SD card`;
    }
  } catch (err) {
    status = `${action === 'delete' ? 'Delete' : 'Move'} failed: ${err.message}`;
    if (active) emit();
    return;
  }
  await refresh();
  if (selected >= files.length) selected = Math.max(0, files.length - 1);
  if (active) emit();
}
