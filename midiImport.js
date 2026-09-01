// Inverse of midiExport.js: reads a .mid file back into the same flat
// { type, channel, note?/controller?, value, timestamp } message shape the
// browser recorder produces and plays back, so the MIDI-files management
// mode can replay a saved take through the piano output without shipping a
// MIDI parser to the client. Uses @tonejs/midi (already a dependency for
// export) for the parse.
//
// Velocities/CC values come out of @tonejs/midi normalized 0-1; we scale
// them back to 0-127 here, the exact reverse of the divide-by-127 in
// midiExport.js.

import midiModule from '@tonejs/midi';

const { Midi } = midiModule;

export function midiFileToMessages(buffer) {
  const midi = new Midi(buffer);
  const messages = [];

  for (const track of midi.tracks) {
    const channel = (track.channel ?? 0) + 1; // back to 1-indexed, matching recorder.js

    for (const note of track.notes) {
      const velocity = Math.round(note.velocity * 127);
      messages.push({ type: 'noteon', channel, note: note.midi, value: velocity, timestamp: note.time * 1000 });
      messages.push({ type: 'noteoff', channel, note: note.midi, value: 0, timestamp: (note.time + note.duration) * 1000 });
    }

    for (const list of Object.values(track.controlChanges)) {
      for (const cc of list) {
        messages.push({
          type: 'cc',
          channel,
          controller: cc.number,
          value: Math.round(cc.value * 127),
          timestamp: cc.time * 1000,
        });
      }
    }
  }

  // Note-on and note-off for the same note can share a timestamp (zero-length
  // note); keep note-off after note-on in that case so playback doesn't drop
  // a note by processing the off first.
  messages.sort((a, b) => a.timestamp - b.timestamp || rank(a) - rank(b));
  return messages;
}

function rank(msg) {
  return msg.type === 'noteoff' ? 1 : 0;
}
