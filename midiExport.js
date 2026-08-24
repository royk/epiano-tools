// Ports exportMIDI() from https://github.com/royk/instant-loopback-recorder
// (index.js) to run server-side against messages POSTed by the browser
// client, using the same @tonejs/midi library the original used.
//
// One correctness fix versus the original: @tonejs/midi's Note.velocity is
// documented as a normalized 0-1 float, but the original passed the raw
// 0-127 MIDI velocity straight through unnormalized. Since >1 gets clamped
// internally, that means every note in the original's exported files ended
// up at (or near) maximum velocity, silently discarding dynamics. Here it's
// divided by 127.

import fs from 'fs';
import path from 'path';
import midiModule from '@tonejs/midi';

const { Midi } = midiModule;

export function buildMidiFile(messages) {
  const midi = new Midi();
  const track = midi.addTrack();

  // note -> { startTime (seconds), velocity (0-1), channel (0-indexed) }
  const activeNotes = new Map();

  const startTime = messages[0].timestamp;
  const totalDuration = messages[messages.length - 1].timestamp - startTime;

  const closeNote = (note, endTime) => {
    const info = activeNotes.get(note);
    if (!info) return;
    track.addNote({
      midi: note,
      time: info.startTime,
      duration: Math.max(0.001, endTime - info.startTime),
      velocity: info.velocity,
      channel: info.channel,
    });
    activeNotes.delete(note);
  };

  for (const m of messages) {
    const time = (m.timestamp - startTime) / 1000;
    const channel = Math.max(0, (m.channel || 1) - 1);

    if (m.type === 'noteon' && m.value > 0) {
      // A repeated noteon for a still-active note (retrigger without an
      // intervening noteoff) closes the previous instance first.
      closeNote(m.note, time);
      activeNotes.set(m.note, { startTime: time, velocity: m.value / 127, channel });
    } else if (m.type === 'noteoff' || (m.type === 'noteon' && m.value === 0)) {
      closeNote(m.note, time);
    } else if (m.type === 'cc') {
      track.addCC({ number: m.controller, value: m.value / 127, time, channel });
    }
  }

  // Anything still held at the end of the recording gets closed at the
  // recording's end time rather than dropped.
  const endTime = totalDuration / 1000;
  for (const note of [...activeNotes.keys()]) {
    closeNote(note, endTime);
  }

  return Buffer.from(midi.toArray());
}

export function saveRecording(messages, recordingsDir) {
  if (!Array.isArray(messages) || messages.length === 0) {
    throw new Error('No recorded messages to export');
  }

  fs.mkdirSync(recordingsDir, { recursive: true });

  const buffer = buildMidiFile(messages);
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, -5);
  const filename = `piano-recording-${timestamp}.mid`;
  fs.writeFileSync(path.join(recordingsDir, filename), buffer);

  return filename;
}
