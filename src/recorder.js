// Ports the record/playback/export state machine from
// https://github.com/royk/instant-loopback-recorder (index.js) into the
// browser: Web MIDI instead of easymidi/Node, performance.now() instead of
// Date.now(), and export is POSTed to the server (which writes the .mid
// file to disk) instead of using Node's fs directly.
//
// Differs from the original on purpose, in two ways:
//
//  1. CC27 ("record") arms/disarms rather than starting recording directly.
//     The original auto-started recording on any noteon/sustain, which
//     meant a stray note (or a duplicate MIDI message re-triggering the
//     pedal action) could silently overwrite a good take. Now: press CC27
//     while idle -> armed (waiting); play a note while armed -> recording
//     actually starts; press CC27 again while armed -> back to idle
//     (unarmed) with no recording started; press CC27 while recording or
//     playing back -> stop, returning to idle - never straight back to
//     armed. You always have to arm again on purpose before the next take,
//     so a duplicate/bouncy pedal message can at worst double up an
//     arm/unarm pair (harmless) instead of double-toggling into a fresh
//     recording that clobbers the one you just stopped.
//
//  2. Starting a new recording always cancels any pending playback first.
//     The original didn't do this, so old scheduled notes could still fire
//     into a newly started recording.

let state = 'listening'; // 'listening' | 'armed' | 'recording' | 'playback'
let recordedMessages = []; // { type, channel, note?, controller?, value?, timestamp }
let recordingStartTime = 0;
let playbackTimeouts = [];
let playbackCompleteTimeout = null;
let midiOutput = null;
let onStateChange = () => {};

export function setOutput(output) {
  midiOutput = output;
}

// Pick which MIDI output to send recorded playback to: prefer one whose
// name matches the piano input (many USB keyboards expose a matching
// in/out pair, so this plays back through the same instrument), else any
// output that isn't the pedal, else whatever's available. Mirrors the
// original's output-selection heuristic.
export function pickOutput(access, pianoInputName, pedalPattern) {
  const outputs = [...access.outputs.values()];
  if (outputs.length === 0) return null;

  if (pianoInputName) {
    const byName = outputs.find((o) => o.name.includes(pianoInputName));
    if (byName) return byName;
  }

  return outputs.find((o) => !pedalPattern.test(o.name)) || outputs[0];
}

export function getState() {
  return state;
}

export function onRecorderStateChange(fn) {
  onStateChange = fn;
}

function setState(next) {
  state = next;
  onStateChange(state);
}

function cancelPlayback() {
  playbackTimeouts.forEach(clearTimeout);
  playbackTimeouts = [];
  if (playbackCompleteTimeout) {
    clearTimeout(playbackCompleteTimeout);
    playbackCompleteTimeout = null;
  }
}

function recordMessage(msg) {
  recordedMessages.push({ ...msg, timestamp: performance.now() - recordingStartTime });
}

function startRecording() {
  cancelPlayback();
  recordedMessages = [];
  recordingStartTime = performance.now();
  setState('recording');
}

function stopRecording() {
  if (state !== 'recording') return;
  setState('listening'); // deliberately not re-arming
}

function stopPlayback() {
  if (state !== 'playback') return;
  cancelPlayback();
  setState('listening'); // deliberately not re-arming
}

// Feed every message from the piano MIDI input(s) through here. Recording
// only ever starts from the 'armed' state - no auto-start from idle, and
// nothing interrupts an in-progress playback. Both used to auto-start a new
// recording in the original; now that always requires arming first.
export function handlePianoMessage(msg) {
  const isTrigger = msg.type === 'noteon' || (msg.type === 'cc' && msg.controller === 64);

  if (state === 'armed') {
    if (isTrigger) {
      startRecording();
      recordMessage(msg);
    }
  } else if (state === 'recording') {
    recordMessage(msg);
  }
}

// CC27: arm from idle, unarm if already armed, otherwise stop whatever's
// active (recording or playback) - never straight back to armed.
export function toggleRecord() {
  if (state === 'listening') {
    setState('armed');
  } else if (state === 'armed') {
    setState('listening');
  } else if (state === 'recording') {
    stopRecording();
  } else if (state === 'playback') {
    stopPlayback();
  }
}

function toRawBytes(msg) {
  const channelNibble = (msg.channel - 1) & 0x0f;
  switch (msg.type) {
    case 'noteon':
      return [0x90 | channelNibble, msg.note, msg.value];
    case 'noteoff':
      return [0x80 | channelNibble, msg.note, msg.value || 0];
    case 'cc':
      return [0xb0 | channelNibble, msg.controller, msg.value];
    default:
      return null;
  }
}

// CC28: play back the last recording. Interrupts an in-progress recording
// (matches the original: pressing playback always wins).
export function playBack() {
  if (state === 'playback') return;
  if (recordedMessages.length === 0) return;
  if (!midiOutput) return;

  cancelPlayback();
  setState('playback');

  recordedMessages.forEach((msg) => {
    const bytes = toRawBytes(msg);
    if (!bytes) return;
    const timeout = setTimeout(() => {
      try {
        midiOutput.send(bytes);
      } catch {
        // Device may have been unplugged mid-playback - not fatal.
      }
    }, msg.timestamp);
    playbackTimeouts.push(timeout);
  });

  const totalDuration = recordedMessages[recordedMessages.length - 1].timestamp;
  playbackCompleteTimeout = setTimeout(() => {
    setState('listening');
    playbackTimeouts = [];
    playbackCompleteTimeout = null;
  }, totalDuration + 100);
}

// CC29: send the current recording to the server to be written as a .mid file.
export async function exportRecording() {
  if (recordedMessages.length === 0) {
    return { ok: false, error: 'No recording to export' };
  }

  const res = await fetch('/api/recordings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages: recordedMessages }),
  });

  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    return { ok: false, error: body.error || `HTTP ${res.status}` };
  }
  return { ok: true, filename: body.filename };
}
