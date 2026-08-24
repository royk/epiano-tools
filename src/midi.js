// Parses raw Web MIDI messages and matches them against the mappings in config.json.
// Also classifies inputs as "pedal" (Nektar Pacer - button/CC actions) vs
// "piano" (anything else - notes to record), same idea as the device
// detection in https://github.com/royk/instant-loopback-recorder.

const PEDAL_NAME_PATTERN = /pacer|nektar/i;

function parseMessage(data) {
  const [status, d1, d2] = data;
  const type = status & 0xf0;
  const channel = (status & 0x0f) + 1;

  switch (type) {
    case 0x90: // note on (velocity 0 counts as note off)
      return d2 > 0
        ? { type: 'noteon', channel, note: d1, value: d2 }
        : { type: 'noteoff', channel, note: d1, value: 0 };
    case 0x80:
      return { type: 'noteoff', channel, note: d1, value: d2 };
    case 0xb0:
      return { type: 'cc', channel, controller: d1, value: d2 };
    case 0xc0:
      return { type: 'pc', channel, program: d1 };
    default:
      return { type: 'other', channel, raw: [status, d1, d2] };
  }
}

function matches(msg, rule) {
  if (msg.type !== rule.type) return false;
  if (rule.note !== undefined && msg.note !== rule.note) return false;
  if (rule.controller !== undefined && msg.controller !== rule.controller) return false;
  if (rule.program !== undefined && msg.program !== rule.program) return false;
  if (rule.min !== undefined && !(msg.value >= rule.min)) return false;
  if (rule.value !== undefined && msg.value !== rule.value) return false;
  return true;
}

function describe(msg) {
  switch (msg.type) {
    case 'noteon':
      return `note on  ch${msg.channel} note=${msg.note} vel=${msg.value}`;
    case 'noteoff':
      return `note off ch${msg.channel} note=${msg.note}`;
    case 'cc':
      return `cc       ch${msg.channel} controller=${msg.controller} value=${msg.value}`;
    case 'pc':
      return `program  ch${msg.channel} program=${msg.program}`;
    default:
      return `other    raw=[${msg.raw.join(', ')}]`;
  }
}

export async function initMidi({ mappings, onAction, onMessage, onStatus, onPianoMessage, onDevicesChanged }) {
  if (!navigator.requestMIDIAccess) {
    onStatus('Web MIDI is not supported in this browser.');
    return;
  }

  let access;
  try {
    access = await navigator.requestMIDIAccess();
  } catch (err) {
    onStatus(`MIDI access denied: ${err.message}`);
    return;
  }

  const actionNames = Object.keys(mappings || {});

  // A single physical press can produce more than one matching message -
  // e.g. a pedal echoed on two MIDI ports, or a bouncy switch sending both
  // 0 and 1. Rather than trying to dedupe specific raw values (fragile -
  // depends on exactly which values a given pedal happens to bounce
  // through), just enforce a flat cooldown: once any action fires, ignore
  // every other action trigger for a short window. No legitimate use of a
  // page-turn pedal needs two actions within half a second of each other.
  const DEBOUNCE_MS = 500;
  let lastActionAt = 0;

  function handleMessage(event) {
    const msg = parseMessage(event.data);
    const description = describe(msg);
    onMessage(description);
    console.log(`[MIDI] ${description}`);

    for (const action of actionNames) {
      const rules = mappings[action] || [];
      if (rules.some((rule) => matches(msg, rule))) {
        const now = performance.now();
        if (now - lastActionAt < DEBOUNCE_MS) {
          console.log(`[MIDI] ${description} -> ${action} (debounced)`);
          break;
        }
        lastActionAt = now;
        console.log(`[MIDI] ${description} -> ${action}`);
        onAction(action);
        break;
      }
    }
  }

  // Reruns on every hot-plug (access.onstatechange fires when a device is
  // connected or disconnected, e.g. turning the piano on after the app has
  // already started) so newly-appeared devices get wired up without a
  // reload, and callers get a fresh chance to re-pick an output / update a
  // "device missing" indicator.
  function attachAll() {
    const names = [];
    let pianoInput = null;

    for (const input of access.inputs.values()) {
      // Every input gets the action dispatcher (pedal button presses can in
      // principle arrive on any port). Inputs that don't look like the
      // pedal also get their notes/sustain routed to the recorder.
      input.onmidimessage = handleMessage;
      names.push(input.name);

      const isPedal = PEDAL_NAME_PATTERN.test(input.name);
      if (!isPedal && !pianoInput) pianoInput = input;

      // addEventListener would stack a duplicate listener on each rerun for
      // an input that was already wired (unlike the .onmidimessage
      // property above, which just gets overwritten) - guard against that.
      if (onPianoMessage && !isPedal && !input._pianoWired) {
        input._pianoWired = true;
        input.addEventListener('midimessage', (event) => {
          onPianoMessage(parseMessage(event.data), input);
        });
      }
    }

    onStatus(names.length ? `Connected: ${names.join(', ')}` : 'No MIDI inputs detected.');
    onDevicesChanged?.(access, PEDAL_NAME_PATTERN, pianoInput);
  }

  access.onstatechange = attachAll;
  attachAll();
}
