# sheetreader

A kiosk webapp that displays sheet music PDFs from a local folder and turns
pages from a MIDI foot controller (or keyboard/touch as a fallback).

## Setup

1. Install [Node.js](https://nodejs.org) (LTS) if it isn't already installed.
2. Install dependencies:
   ```
   npm install
   ```
3. Drop your PDFs into the `music/` folder.
4. Build the frontend and start the server:
   ```
   npm run build
   npm start
   ```
5. Open `http://localhost:3131` (in Chrome or Edge — Web MIDI needs a
   Chromium browser). The app starts itself automatically, no click needed —
   except the browser's own one-time "Allow this site to access MIDI
   devices?" permission prompt, which does need a real click (see
   **Running at boot** below for why that's only ever needed once).

For development (auto-reloading frontend), run `npm run dev` instead, which
starts the API server and the Vite dev server together on
`http://localhost:5173`.

## Setlist and song titles

By default (`"setlist": "auto"` in `config.json`), songs are listed
alphabetically by filename, with the title derived from the filename
(underscores/dashes become spaces).

To control the order and/or titles explicitly, replace `"auto"` with an
array in `config.json`:

```json
"setlist": [
  "01-warmup.pdf",
  { "file": "02-song-two.pdf", "title": "Song Two" }
]
```

## MIDI mapping

`config.json` maps MIDI messages to four actions: `nextPage`, `prevPage`,
`nextSong`, `prevSong`. Each action accepts a list of message matchers, so
more than one physical control can trigger the same action:

```json
"midi": {
  "nextPage": [{ "type": "noteon", "note": 60 }],
  "prevPage": [{ "type": "noteon", "note": 62 }],
  "nextSong": [{ "type": "cc", "controller": 20, "min": 64 }],
  "prevSong": [{ "type": "cc", "controller": 21, "min": 64 }]
}
```

The default `config.json` is pre-mapped for a **Nektar Pacer** (footswitches
send CC27–CC32): CC31/32 = previous/next page, CC30 = next song, CC27/28/29
= record/playback/export (see **MIDI recording** below). Add extra rules to
an existing action's list if you want a second footswitch to trigger it too.

Matcher fields:
- `type`: `"noteon"`, `"noteoff"`, `"cc"` (control change), or `"pc"` (program change)
- `note` (for note messages), `controller` (for cc), `program` (for pc)
- `min` (optional): minimum velocity/value required — useful for pedals that
  send a CC with a high value on press and a low value on release
- `value` (optional): exact velocity/value required — useful for pedals
  (like the Nektar Pacer) that toggle between two small values (e.g. 0/1)
  rather than 0/127

**Finding your pedal's note/CC numbers:** run the app, press `d` to open the
on-screen MIDI debug log, and step on each pedal — it prints every incoming
message (type, channel, note/controller, value) so you can copy the right
numbers into `config.json`. Restart `npm start` after editing the config.

**Duplicate/bouncy presses:** some pedals report one press as more than one
MIDI message (e.g. echoed on a second port, or a switch that bounces through
a couple of values). `src/midi.js` enforces a flat 500ms cooldown after any
action fires — any further action trigger within that window is ignored, so
one press can't turn two pages regardless of how many raw messages the
pedal actually sends for it. The cooldown is global and generic over
whatever action names are in `config.json`'s `midi` map, so it covers new
action banks (e.g. ear training's CCs) automatically, with no code change.

## Controls (keyboard/touch fallback)

- Next page: → , Space, tap right half of screen
- Previous page: ← , tap left half of screen
- Next song: ↓ or `n`
- Previous song: ↑ or `p`
- Toggle MIDI debug log: `d`
- Arm/stop record: `r` — Playback: `y` — Export: `x`

Page-turns roll continuously through the setlist: pressing "next page" on
a song's last page advances to the next song's first page, and "previous
page" on a song's first page goes back to the previous song's last page.
"Next song" jumps straight to a song's first page. (There's no MIDI-mapped
"previous song" by default — CC29 was reassigned to recording; the
`prevSong` action still exists and works from the keyboard fallback (`p`)
if you want to remap a pedal to it.)

## MIDI recording

A practice-loop recorder, ported from
[instant-loopback-recorder](https://github.com/royk/instant-loopback-recorder)
(originally a macOS CLI tool) into this app: play something on a MIDI
keyboard, then instantly play it back or save it as a `.mid` file — useful
for checking your own playing against the sheet music. Implementation:
`src/recorder.js` (state machine + playback), `midiExport.js` (writes the
`.mid` file server-side via `@tonejs/midi`).

**Device detection**: any connected MIDI input whose name doesn't look like
the pedal (matched against `/pacer|nektar/i` in `src/midi.js`) is treated as
the "piano" — its notes and sustain pedal (CC 64) are recorded, and it's
excluded from page-turn button handling. Played-back notes are sent to
whichever output's name best matches that piano input (falling back to any
non-pedal output, then whatever's available) — same heuristic the original
CLI used, so a normal USB keyboard's matching in/out ports "just work."
Detection re-runs on every MIDI hot-plug event, not just at page load, so
turning the piano on *after* the app has already started still gets it
picked up automatically — no reload needed. If no piano-like input is
currently connected, an orange "⚠ No piano/keyboard detected" badge shows
bottom-right; it disappears as soon as one is found.

**Controls** — CC27/28/29 by default (keyboard fallback `r`/`y`/`x`):
- **Record** (CC27) arms/disarms rather than starting recording directly:
  press once while idle to arm (waiting badge, amber), play a note or the
  sustain pedal while armed to actually start recording, press again while
  armed to cancel back to idle without recording anything. Press while
  recording or during playback to stop — this always returns to plain idle,
  **never straight back to armed**, so you have to arm again on purpose
  before the next take. That's deliberately different from the original,
  which auto-started recording on any noteon and had no separate "armed"
  state: a duplicate/bouncy pedal message re-triggering the action could
  silently overwrite a good take (recording → listening → recording again).
  With arming as the only path in, the same duplicate at worst re-arms an
  already-idle state — harmless, and the take you just stopped stays intact
  for playback/export.
- **Playback** (CC28): replays the last recording out to the piano's MIDI
  output with the original timing. Interrupts an in-progress recording if
  pressed mid-take (so you can stop and immediately hear what you just
  played) — unlike recording, playback isn't gated behind arming, since
  there's nothing to accidentally overwrite by starting it.
- **Export** (CC29): sends the current recording to the server, which
  writes it to `recordings/piano-recording-<timestamp>.mid` (git-ignored).
  Works regardless of state, and always exports whatever was captured most
  recently.

A small status badge appears bottom-left while armed (amber), recording
(red), or playing back (green), and briefly after an export succeeds or
fails.

**Two bugs fixed versus the original** while porting:
1. The original didn't cancel a scheduled playback when a new recording
   interrupted it, so old notes could still fire into (and get picked up
   by) the new take. Fixed here — starting a new recording always cancels
   any pending playback first.
2. The original's MIDI-file export passed raw 0–127 velocity and CC values
   straight into `@tonejs/midi`, which expects normalized 0–1 floats.
   Since values >1 get silently clamped, every note in the original's
   exported files ended up at (or near) maximum velocity — dynamics were
   lost. Fixed here by dividing by 127 before writing.

## Ear training

A second kiosk mode, separate from sheet music: the app plays a short
musical example on the piano and you answer using the foot pedals. Pressing
any of the 6 ear-training pedals switches into this mode; pressing any of
the original sheet-music pedals switches straight back (and still performs
its normal page/song/record action). Switching modes cancels any
in-progress ear-training audio so a stray note can't fire later while
you're back playing.

**Controls** — CC33–38 by default (keyboard fallback `1`–`4` for the
options, `l` to replay, `k` to skip):
- **Options 1–4** (CC35–38): pick your answer.
- **Replay** (CC33): hear the current question again.
- **Skip** (CC34): give up on the current question and get a new one.

**The one game so far — Interval Recognition**: the app plays two notes on
the piano, one after the other (never stacked), and you pick the interval's
name from 4 choices. A correct answer shows green feedback and
auto-advances to a new question after a moment. An incorrect answer shows
red, then plays the interval you actually picked (same root note, same
direction, just the wrong distance) immediately followed by the interval
that was actually asked — so the two are easy to compare by ear back to
back — and lets you try again on the same question.

**Architecture** (`src/earTraining/`), built so more games can be added
without touching the pedal-dispatch plumbing in `src/main.js`:
- `games/intervalRecognition.js` — a game is a plain object exposing
  `generateQuestion()`, `playQuestion(question, playNote)`, and
  `describeQuestion(question)`, plus an optional `playMistake(question,
  selectedIndex, playNote)` the engine calls on a wrong answer (interval
  recognition uses it for the picked-then-correct playback above; a game
  without one just skips that step). `playNote(note, delayMs)` is provided
  by the engine, so a game only needs to say *when* notes start; the
  engine owns sending the actual MIDI and how long each note rings.
- `games/index.js` — registry mapping game id → game object. Adding a new
  game (stacked intervals, chord ID, "play this chord", scale-degree ID,
  chord progressions, etc.) means adding one file here and one line to the
  registry.
- `engine.js` — orchestrates the current game: generates/replays/skips
  questions, scores multiple-choice answers, and schedules the MIDI
  note-on/off (reusing whichever output `recorder.js` already picked for
  playback). Reports state to `main.js` via a render callback rather than
  touching the DOM itself, so the UI layer stays swappable.

A future "perform" style game (play back what you hear, play a given
chord) would need live piano input rather than pedal choices — `engine.js`
has a comment marking where `main.js`'s existing `handlePianoMessage` piano
feed would plug in for that case; not built yet since the current game
doesn't need it.

## Page rendering

Pages are rasterized to PNG on the server (`pdfRenderer.js`, using pdf.js
with a native Skia canvas via `@napi-rs/canvas`) rather than in the browser.
Each rendered page is cached to disk under `.cache/pages/` (git-ignored)
keyed by file content + page + target resolution, so a page is only ever
rendered once — after that it's an instant static file. Replacing a PDF
automatically invalidates its cache (the key includes the file's modified
time); deleting `.cache/` forces everything to re-render.

Even server-side, the *first* view of a scanned/photographed page can still
take a few seconds — that cost is pdf.js's own image decoder (JPEG/CCITT/
etc.) doing the actual decode work, independent of which canvas library
receives the pixels afterward. To keep that off the critical path during a
performance: as soon as the app loads its first page, the server learns the
kiosk's screen resolution and kicks off a background job that pre-renders
**every page of every song in the setlist** at that resolution (see
`warmupSetlist` in `server.js`; progress logs to the terminal as
`[warmup] ...`). So open the app and let it sit for a bit before a gig, and
by showtime every page should already be cached — the on-stage experience is
then always the fast, cached path.

The app also silently pre-renders the next/previous page in the background
after showing the current one, so flipping through a piece stays smooth even
before the whole song has been viewed once.

## Running at boot (kiosk mode)

`scripts/start-kiosk.ps1` starts the server and opens Chrome/Edge in
`--kiosk` fullscreen mode pointed at it. `scripts/start-kiosk.bat` is a
double-clickable wrapper around it.

**Auto-update on launch**: before starting anything, the script tries to
`git fetch` + fast-forward merge from the tracked remote branch, and only
if that actually moved `HEAD` does it run `npm install` and `npm run
build`. Both the git step and the rebuild are best-effort — a venue with
no network, a dirty working tree, or a failed build all just log a warning
and fall through to starting the app with whatever code/build is already
on disk. Nothing here ever blocks the show.

**Finding and restarting the server process**: the Node server is started
minimized rather than hidden, and sets its own console window title to
`sheetreader-server` (see `process.title` near the top of `server.js`) —
so unlike before, it shows up in the taskbar and in Task Manager (search
for "sheetreader-server" or look under `node.exe`) instead of running as
an invisible background process. Ending that task and re-running
`start-kiosk.bat`/`.ps1` is the way to force a restart (e.g. to pick up a
config change, or after a manual `git pull`).

To run automatically when the kiosk PC turns on:

1. Enable auto-login for the Windows account (Settings → Accounts → Sign-in
   options, or `netplwiz`), since a Startup-folder app only runs after a
   user logs in.
2. Press `Win+R`, run `shell:startup`, and place a shortcut to
   `scripts\start-kiosk.bat` in that folder.

For more reliable behavior (e.g. running before login, or retrying if the
browser is closed), use Task Scheduler instead: create a task triggered "At
log on", action = `scripts\start-kiosk.bat`, running with highest privileges.

To exit kiosk mode on the machine, close the browser with `Alt+F4` (kiosk
mode disables most other window chrome).

### The one MIDI permission prompt

The app has no "click to begin" step — it starts itself as soon as it
loads, since a real gig setup has no mouse/keyboard, only the MIDI
controller. The one thing that can't be automated away is the browser's own
"Allow this site to access MIDI devices?" permission prompt: that's a
browser security feature, not something this app controls, and it requires
an actual click.

The good news: Chrome/Edge remembers that decision **per browser profile**,
permanently — so it only ever needs to happen once. Do initial setup with a
mouse/keyboard plugged in, click "Allow" the first time the app loads, and
every boot after that (including with no input devices attached at all) is
fully hands-off. It only prompts again if you use a fresh/reset browser
profile, clear site permissions, or run in an Incognito window.

If you want to eliminate even that one-time click (e.g. you expect to
reimage the kiosk PC between gigs), Chrome supports pre-granting site
permissions via an enterprise policy (`DefaultWebMidiSetting` under
`HKLM\SOFTWARE\Policies\Google\Chrome` for `localhost`) — ask if you want
that set up.
