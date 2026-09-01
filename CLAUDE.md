# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A kiosk webapp ("sheetreader") that runs on a NUC connected to an e-piano.
It displays sheet music PDFs and turns pages from a MIDI foot controller
(Nektar Pacer), records/plays back/exports practice takes from the piano,
runs ear-training exercises, and — newest addition — manages the exported
`.mid` recordings (browse/play/delete, and move them onto the NUC's SD
card). All three modes are driven by the same 6-switch MIDI controller
(remapped to a different CC block per mode — see below), with
keyboard/touch as a dev fallback. No UI framework: plain DOM manipulation,
ES modules, Vite for bundling.

## Commands

```
npm install         # first time / after pulling dependency changes
npm run dev          # server (3131) + Vite dev server (5173) together, auto-reload
npm run build         # vite build -> dist/
npm start            # node server.js, serves dist/ (run build first)
```

There is no lint or test script configured — nothing to run beyond the
above. Verify changes by actually running `npm run dev` and driving the
app (keyboard fallback works without MIDI hardware — see **Controls**
below); Web MIDI requires a Chromium browser (Chrome/Edge).

`npm install` can leave out the platform-specific `@napi-rs/canvas-*`
native binary (a known npm optional-deps resolution bug) — if
`node server.js` throws `ERR_INTERNAL_ASSERTION` or complains about
"Cannot load @napi-rs/canvas", `rm -rf node_modules && npm install` fixes
it.

## Architecture

**Split**: `server.js` (Express, Node) does PDF rasterization, setlist
building, and recording export. `src/*.js` (browser, ES modules, no
framework) does MIDI I/O, rendering, and all UI state. `index.html` /
`src/style.css` are the single-page shell — different "screens" are just
sibling `<div>`s toggled via a `.hidden` class, not routes.

**Config-driven MIDI dispatch** (`config.json` + `src/midi.js`): every
physical pedal maps to a named "action" in `config.json`'s `midi` object
(list of message matchers per action — type/note/controller/value/min).
`initMidi()` in `src/midi.js` is completely generic over whatever action
names appear in the config; it has no knowledge of what `nextPage` or
`etOption1` *mean*. Adding a new pedal-driven feature is: add action
name(s) + CC mapping to `config.json`, then wire the name to a handler in
`src/main.js`. A single flat 500ms debounce (`DEBOUNCE_MS` in
`src/midi.js`) sits in front of *all* actions, regardless of bank —
verified in earlier work that it applies uniformly to old and new pedal
groups (same-pedal bounce, cross-pedal, cross-bank all share one cooldown
clock; see git history / PR notes for the validation approach if you need
to re-verify after touching `midi.js`).

**One physical 6-pedal set, switched to a different CC range per app
mode**: the Nektar Pacer has only 6 footswitches, but its onboard programs
let you remap what CCs those same 6 switches send — so "18 pedals" isn't
real hardware, it's three *programs* sharing one set of switches:
CC27-32 for sheet music, CC33-38 for ear training, CC39-44 for MIDI-files
management. The intended workflow is: the performer flips the Pacer to a
program, and the app mode follows — so each app mode is designed to claim
up to 6 CCs (one program's worth), never more. This generalizes cleanly to
further modes later (a fourth would just be CC45-50) without changing the
dispatch pattern. Pressing any pedal in a mode's CC block switches
`src/main.js`'s `state.mode` (`'sheet' | 'earTraining' | 'files'`) to that
mode (idempotent if already there) *and* performs that pedal's action in
the same press — see `doSheetAction` / `doEarAction` / `doFilesAction` and
`switchToSheetMode` / `switchToEarTraining` / `switchToFilesMode` in
`src/main.js` (each switch hides the other two screens and calls the other
engines' `stop()` so nothing they scheduled fires after the mode is gone).
Keyboard fallback keys route through the exact same wrapper functions as
MIDI actions, so pedal and keyboard behavior can't drift apart.

**Ear training is a game-plugin system with a fixed rotation**
(`src/earTraining/`), built this way on purpose because more games are
planned (chord ID, "play this chord", scale-degree ID, chord
progressions). A session plays `ROUNDS_PER_GAME` (4) questions of one
game, then auto-advances to the next game in `games/index.js`'s
`gameOrder`, wrapping around — there's no pedal free for a "switch game"
control (all 6 are used by 4 options + replay + skip), so skipping a
question is also how you fast-forward past a game you don't want right
now.
- A game is a plain object (see `games/intervalRecognition.js` for
  `interactionType: 'choice'`, `games/playInterval.js` for `'perform'`)
  exposing `generateQuestion()` and `describeQuestion(question)`. Choice
  games put `choices`/`correctIndex` on the question; perform games
  instead implement `checkAnswer(question, notes)` (`notes` = the 2 MIDI
  note numbers played, in order — there's no pedal index to compare
  against for a perform game). `playQuestion`, `playMistake(question,
  answer, playNote)`, and `describeMistake(question, answer)` are all
  optional — a perform game with no audio prompt (like Play the Interval)
  just omits `playQuestion` and relies on `playMistake` to play the
  correct answer once for reference on a wrong attempt (no need to echo
  back what the performer played - they already heard it live from the
  instrument). None of this touches MIDI I/O or the DOM directly —
  `playNote(note, delayMs)` is handed in by the engine, so a game only
  decides *when* notes start.
- `games/theory.js` holds the shared interval table, MIDI note-name
  formatting, and audio-scheduling helper both current games use — pull
  something in here rather than duplicating it when adding a third game.
- `games/index.js` is the registry (game id -> game object) plus the
  explicit `gameOrder` rotation array — adding a game is one new file +
  one entry in each, no changes to dispatch plumbing.
- `engine.js` owns the rotation/rounds state machine (`nextQuestion()` is
  the single place that advances a round and, when the budget's used up,
  swaps `currentGame`) alongside the per-question orchestration
  (replay/skip/score), MIDI note-on/off scheduling, and reporting state to
  `main.js` via a render callback rather than touching the DOM — same
  pattern as `recorder.js`'s `onRecorderStateChange`.
- **Perform games need live piano input**: `engine.js` exports
  `handlePianoMessage(msg)`, and `main.js`'s `onPianoMessage` callback
  (already feeding `recorder.js` on every piano note) now also calls it,
  but only when `state.mode === 'earTraining'`. `engine.js` additionally
  guards internally with its own `active` flag (true only between
  `start()`/`stop()`) rather than trusting that mode check alone — `question`
  is deliberately *not* cleared on `stop()` (so resuming continues an
  in-progress question), so a stale non-null `question` can't by itself
  prove a session is live. Without both guards, piano notes played during
  ordinary sheet-music practice could silently complete a dormant perform
  question in the background.

**Recorder** (`src/recorder.js` + `midiExport.js`, ported from
[instant-loopback-recorder](https://github.com/royk/instant-loopback-recorder)):
a state machine (`listening -> armed -> recording -> listening`, or
`-> playback -> listening`) that captures raw MIDI messages from whichever
input isn't the pedal (device detection: anything not matching
`/pacer|nektar/i` in `src/midi.js` is treated as the piano). Export POSTs
recorded messages to `/api/recordings`, which `midiExport.js` turns into a
`.mid` file server-side via `@tonejs/midi` — note velocities/CC values
must be divided by 127 before handing them to that library (it wants
normalized 0-1 floats; the original CLI this was ported from didn't do
this and silently lost all dynamics).

**MIDI-files management** (`src/fileManager.js` + `midiImport.js`, the
third app mode): browse the `.mid` files `midiExport.js` wrote to
`recordings/`, play one back through the piano output, delete one, or
"move" one (copy to the SD card at `config.sdCardDir`, then delete the
local original). `src/fileManager.js` mirrors `earTraining/engine.js`:
owns its own state + playback scheduling, reports to `main.js` via an
`onRender` callback, gets its MIDI output from `onDevicesChanged`.
Playback needs the saved take as timed messages, but the browser has no
MIDI parser — so `midiImport.js` runs `@tonejs/midi` server-side to turn a
`.mid` back into the exact `{ type, channel, note?/controller?, value,
timestamp }` shape `recorder.js` records and replays (the precise inverse
of `midiExport.js`, ×127 instead of ÷127). Server endpoints:
`GET /api/recordings` (list, newest first, + whether `sdCardDir` is set),
`GET /api/recordings/:file/messages`, `POST /api/recordings/:file/move`,
`DELETE /api/recordings/:file` — all guarded by `resolveRecordingFile()`
(basename only, must end `.mid`, must exist), same pattern as
`resolveMusicFile()`. Delete and move are **two-press**: the first pedal
press arms and shows what's pending, a second press of the *same* pedal
within `CONFIRM_WINDOW_MS` (6s) commits, any other action or the timeout
cancels — a single stray footswitch press must not destroy a take (same
caution as `recorder.js`'s arm/disarm). Pedals (CC39-44): 1/2 prev/next,
3 play, 4 delete, 5 move-to-SD, 6 stop playback.

**PDF rendering is entirely server-side** (`pdfRenderer.js`, via pdf.js's
Node build + `@napi-rs/canvas` for a prebuilt-binary canvas, avoiding
native compilation on the Windows kiosk PC). Rendered pages are cached to
disk (`.cache/pages/`, keyed by file content mtime + page + resolution) —
`server.js`'s `warmupSetlist()` pre-renders the entire setlist in the
background at the kiosk's actual screen resolution as soon as it's known
from the first page request, so a performance never hits a cold render.
The browser (`src/pdfViewer.js`) just fetches and draws PNGs; it never
runs pdf.js itself.

**Device hot-plug**: `src/midi.js`'s `access.onstatechange` re-runs device
detection/wiring on every MIDI connect/disconnect (e.g. turning the piano
on after the kiosk has already booted), not just at page load — no reload
needed. `main.js`'s `onDevicesChanged` callback re-picks the MIDI output
for the recorder, the ear-training engine, and the file-manager every time
this fires.

## Key files

| File | Role |
|---|---|
| `config.json` | Pedal-to-action MIDI mappings, setlist config, port, `sdCardDir` |
| `src/midi.js` | Raw MIDI parsing, config-driven action dispatch, debounce |
| `src/main.js` | App state, mode switching, all UI wiring (keyboard/pedal/touch) |
| `src/recorder.js` | Record/playback state machine |
| `src/earTraining/engine.js` | Ear-training session orchestration |
| `src/earTraining/games/` | Game plugins (one file per game + registry) |
| `src/fileManager.js` | MIDI-files mode: browse/play/delete/move recordings |
| `server.js` | Express API, setlist building, PDF cache warmup, recordings API |
| `pdfRenderer.js` | Server-side PDF -> PNG rasterization + disk cache |
| `midiExport.js` | Recorded messages -> `.mid` file |
| `midiImport.js` | `.mid` file -> timed messages (for files-mode playback) |
| `scripts/start-kiosk.*` | Boots Chrome/Edge in kiosk mode against the app |

`scripts/start-kiosk.ps1` also self-updates before launching: best-effort
`git fetch` + fast-forward merge, and only rebuilds (`npm install` +
`npm run build`) if that actually moved `HEAD`. Every step there is
wrapped to warn-and-continue rather than block startup (no network at a
venue must never prevent the app from launching with whatever's already on
disk). The server process itself is started minimized (not hidden) with
`process.title` set in `server.js`, specifically so it has a taskbar/Task
Manager entry and can be found and killed on purpose.

## Gotchas worth knowing before touching things

- **Finding real pedal CC/note numbers**: run the app, press `d` for the
  on-screen MIDI debug log, step on the pedal. Don't guess numbers.
- **`config.json` requires a server restart** (`npm start`/`npm run dev`)
  to take effect — it's read once at server startup and served via
  `/api/config`.
- **`config.sdCardDir`** is where files-mode "move to SD card" copies
  recordings (default `E:/sheetreader-recordings`). Server-only (not sent
  to the client); the drive letter is a guess — set it to the kiosk's
  actual SD slot. Move returns a clean 400 if that drive isn't mounted;
  the directory itself is created on first move.
- Kiosk has no mouse/keyboard at showtime — `src/main.js`'s `start()`
  deliberately has no "click to begin" gate. The one unavoidable manual
  step is the browser's one-time "Allow MIDI devices?" permission prompt
  (see README's **Running at boot** section for how that's made a
  one-time cost).
- `music/`, `recordings/`, `.cache/`, and `dist/` are all git-ignored
  (generated/local content, not source).
