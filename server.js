import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { getNumPages, makeDiskCache } from './pdfRenderer.js';
import { saveRecording } from './midiExport.js';
import { midiFileToMessages } from './midiImport.js';

// On Windows this also renames the console window (kiosk startup runs it
// minimized rather than hidden - see scripts/start-kiosk.ps1 - specifically
// so it can be found in the taskbar/Task Manager and killed/restarted
// without hunting through a list of bare "node.exe" entries).
process.title = 'sheetreader-server';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const configPath = path.join(__dirname, 'config.json');

function loadConfig() {
  const raw = fs.readFileSync(configPath, 'utf-8');
  return JSON.parse(raw);
}

const config = loadConfig();
const musicDir = path.resolve(__dirname, config.musicDir || './music');
const distDir = path.join(__dirname, 'dist');
const port = config.port || 3131;
const pageCache = makeDiskCache(path.join(__dirname, '.cache', 'pages'));
const recordingsDir = path.join(__dirname, 'recordings');
// Where "move to SD card" copies recordings before deleting the local copy.
// Absolute (e.g. "E:/sheetreader-recordings") on the Windows kiosk; a
// relative value is resolved against the app dir. Null disables the feature.
const sdCardDir = config.sdCardDir ? path.resolve(__dirname, config.sdCardDir) : null;

function resolveRecordingFile(rawName) {
  const name = path.basename(rawName || ''); // strip any path components - no traversal
  if (!name.toLowerCase().endsWith('.mid')) return null;
  const filePath = path.join(recordingsDir, name);
  return fs.existsSync(filePath) ? filePath : null;
}

function resolveMusicFile(rawName) {
  const name = path.basename(rawName); // strip any path components - no traversal
  if (!name.toLowerCase().endsWith('.pdf')) return null;
  const filePath = path.join(musicDir, name);
  return fs.existsSync(filePath) ? filePath : null;
}

// The first page request tells us the kiosk's actual screen resolution.
// Once we know it, pre-render every page of every song in the background at
// that same resolution, so pages the performer hasn't reached yet are
// already cached by the time they get there (rendering a scanned page can
// take several seconds - this moves that cost off the critical path).
const warmedResolutions = new Set();

async function warmupSetlist(maxWidth, maxHeight) {
  const key = `${maxWidth}x${maxHeight}`;
  if (warmedResolutions.has(key)) return;
  warmedResolutions.add(key);

  const songs = buildSetlist();
  let rendered = 0;
  let skipped = 0;

  for (const song of songs) {
    const filePath = resolveMusicFile(song.file);
    if (!filePath) continue;

    try {
      const numPages = await getNumPages(filePath);
      for (let p = 1; p <= numPages; p++) {
        if (await pageCache.has(filePath, p, maxWidth, maxHeight)) {
          skipped++;
          continue;
        }
        await pageCache.get(filePath, p, maxWidth, maxHeight);
        rendered++;
      }
    } catch (err) {
      console.error(`[warmup] failed on "${song.file}":`, err);
    }
  }

  console.log(`[warmup] done at ${key}: rendered ${rendered} page(s), ${skipped} already cached`);
}

function titleFromFilename(filename) {
  return filename
    .replace(/\.pdf$/i, '')
    .replace(/[_-]+/g, ' ')
    .trim();
}

function buildSetlist() {
  const files = fs
    .readdirSync(musicDir)
    .filter((f) => f.toLowerCase().endsWith('.pdf'));

  let entries;

  if (!config.setlist || config.setlist === 'auto') {
    entries = files
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }))
      .map((file) => ({ file, title: titleFromFilename(file) }));
  } else {
    // Explicit order: array of filenames, or { file, title } objects.
    entries = config.setlist
      .map((item) => (typeof item === 'string' ? { file: item, title: titleFromFilename(item) } : item))
      .filter((item) => files.includes(item.file));
  }

  return entries.map((entry, index) => ({
    id: index,
    file: entry.file,
    title: entry.title || titleFromFilename(entry.file),
    url: `/music/${encodeURIComponent(entry.file)}`,
  }));
}

const app = express();
app.use(express.json({ limit: '10mb' }));

app.get('/api/config', (_req, res) => {
  res.json({ midi: config.midi || {} });
});

app.get('/api/setlist', (_req, res) => {
  try {
    res.json(buildSetlist());
  } catch (err) {
    res.status(500).json({ error: `Could not read music folder: ${err.message}` });
  }
});

app.get('/api/pages/:file', async (req, res) => {
  const filePath = resolveMusicFile(req.params.file);
  if (!filePath) return res.status(404).json({ error: 'PDF not found' });

  try {
    const numPages = await getNumPages(filePath);
    res.json({ numPages });
  } catch (err) {
    console.error(`[api] /api/pages/${req.params.file}:`, err);
    res.status(500).json({ error: `Could not read PDF: ${err.message}` });
  }
});

app.get('/api/page/:file/:page', async (req, res) => {
  const filePath = resolveMusicFile(req.params.file);
  if (!filePath) return res.status(404).json({ error: 'PDF not found' });

  const pageNumber = parseInt(req.params.page, 10);
  const maxWidth = Math.min(parseInt(req.query.w, 10) || 1600, 4000);
  const maxHeight = Math.min(parseInt(req.query.h, 10) || 1200, 4000);

  if (!Number.isInteger(pageNumber) || pageNumber < 1) {
    return res.status(400).json({ error: 'Invalid page number' });
  }

  try {
    const png = await pageCache.get(filePath, pageNumber, maxWidth, maxHeight);
    res.set('Content-Type', 'image/png');
    res.set('Cache-Control', 'public, max-age=31536000, immutable');
    res.send(png);
    warmupSetlist(maxWidth, maxHeight).catch((err) => console.error('[warmup] unexpected failure:', err));
  } catch (err) {
    console.error(`[api] /api/page/${req.params.file}/${req.params.page}:`, err);
    res.status(500).json({ error: `Could not render page: ${err.message}` });
  }
});

app.post('/api/recordings', (req, res) => {
  try {
    const filename = saveRecording(req.body?.messages, recordingsDir);
    console.log(`[recorder] saved ${filename}`);
    res.json({ ok: true, filename });
  } catch (err) {
    console.error('[api] /api/recordings:', err);
    res.status(400).json({ error: err.message });
  }
});

// --- MIDI-files management mode -------------------------------------------
// List the exported .mid recordings on disk, newest first.
app.get('/api/recordings', (_req, res) => {
  try {
    if (!fs.existsSync(recordingsDir)) return res.json({ files: [], sdCard: !!sdCardDir });
    const files = fs
      .readdirSync(recordingsDir)
      .filter((f) => f.toLowerCase().endsWith('.mid'))
      .map((name) => {
        const st = fs.statSync(path.join(recordingsDir, name));
        return { name, size: st.size, mtime: st.mtimeMs };
      })
      .sort((a, b) => b.mtime - a.mtime);
    res.json({ files, sdCard: !!sdCardDir });
  } catch (err) {
    console.error('[api] GET /api/recordings:', err);
    res.status(500).json({ error: err.message });
  }
});

// A recording's contents as timed MIDI messages, for client-side playback
// (the browser has no MIDI parser - see midiImport.js).
app.get('/api/recordings/:file/messages', (req, res) => {
  const filePath = resolveRecordingFile(req.params.file);
  if (!filePath) return res.status(404).json({ error: 'Recording not found' });
  try {
    res.json({ messages: midiFileToMessages(fs.readFileSync(filePath)) });
  } catch (err) {
    console.error(`[api] /api/recordings/${req.params.file}/messages:`, err);
    res.status(500).json({ error: `Could not read MIDI file: ${err.message}` });
  }
});

// Move (copy + delete the local original) a recording to the SD card.
app.post('/api/recordings/:file/move', (req, res) => {
  const filePath = resolveRecordingFile(req.params.file);
  if (!filePath) return res.status(404).json({ error: 'Recording not found' });
  if (!sdCardDir) return res.status(400).json({ error: 'No sdCardDir configured' });

  const drive = path.dirname(sdCardDir); // e.g. "E:/" - present only if the card is in
  if (!fs.existsSync(drive)) {
    return res.status(400).json({ error: `SD card not found (${drive} is not mounted)` });
  }

  try {
    fs.mkdirSync(sdCardDir, { recursive: true });
    const dest = path.join(sdCardDir, path.basename(filePath));
    fs.copyFileSync(filePath, dest);
    fs.unlinkSync(filePath);
    console.log(`[recordings] moved ${path.basename(filePath)} -> ${dest}`);
    res.json({ ok: true, dest });
  } catch (err) {
    console.error(`[api] /api/recordings/${req.params.file}/move:`, err);
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/recordings/:file', (req, res) => {
  const filePath = resolveRecordingFile(req.params.file);
  if (!filePath) return res.status(404).json({ error: 'Recording not found' });
  try {
    fs.unlinkSync(filePath);
    console.log(`[recordings] deleted ${path.basename(filePath)}`);
    res.json({ ok: true });
  } catch (err) {
    console.error(`[api] DELETE /api/recordings/${req.params.file}:`, err);
    res.status(500).json({ error: err.message });
  }
});

app.use('/music', express.static(musicDir));

if (fs.existsSync(distDir)) {
  // index.html references the current build's content-hashed JS/CSS
  // filenames, so it must always be revalidated - otherwise a browser that
  // cached it keeps loading an old JS bundle even after `npm run build`.
  // The hashed asset files themselves are safe to cache forever, since any
  // code change gives them a new filename.
  app.use(
    express.static(distDir, {
      setHeaders(res, filePath) {
        if (path.basename(filePath) === 'index.html') {
          res.setHeader('Cache-Control', 'no-cache');
        } else {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        }
      },
    })
  );
  app.get(/^(?!\/api|\/music).*/, (_req, res) => {
    res.set('Cache-Control', 'no-cache');
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

app.listen(port, () => {
  console.log(`sheetreader server running at http://localhost:${port}`);
  console.log(`serving PDFs from ${musicDir}`);
});
