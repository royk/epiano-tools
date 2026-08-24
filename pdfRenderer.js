// Server-side PDF page rasterization, using pdf.js's Node/legacy build with
// a custom canvas factory backed by @napi-rs/canvas.
//
// pdf.js's own optional Node canvas support uses the `canvas` package
// (node-canvas), which needs native compilation (Cairo/GTK via node-gyp) -
// painful to install on a Windows kiosk PC without build tools. @napi-rs/canvas
// ships prebuilt binaries instead, so we wire it in ourselves.
//
// This is still not fast on a first view of a scanned/raster-heavy page:
// the slow part is pdf.js's own image decoder (JPEG/CCITT/etc.), which runs
// regardless of which canvas backend receives the decoded pixels. Results
// are cached to disk so each page is only ever decoded once; server.js also
// pre-renders the whole setlist in the background once it learns the
// kiosk's screen resolution, so pages are ready before they're needed.

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { createRequire } from 'module';
import { pathToFileURL } from 'url';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { createCanvas } from '@napi-rs/canvas';

// Deliberately not setting GlobalWorkerOptions.workerSrc: the legacy Node
// build of pdf.js detects it's running in Node and renders in-process
// without a real worker. Pointing workerSrc at pdf.worker.mjs makes it try
// to spin up an actual worker from a file that isn't built for that
// environment, which throws.

const require = createRequire(import.meta.url);
const pdfjsDistDir = path.dirname(require.resolve('pdfjs-dist/package.json'));
const CMAP_URL = pathToFileURL(path.join(pdfjsDistDir, 'cmaps') + path.sep).href;
const STANDARD_FONT_DATA_URL = pathToFileURL(path.join(pdfjsDistDir, 'standard_fonts') + path.sep).href;

class NodeCanvasFactory {
  create(width, height) {
    const canvas = createCanvas(width, height);
    return { canvas, context: canvas.getContext('2d') };
  }

  reset(canvasAndContext, width, height) {
    canvasAndContext.canvas.width = width;
    canvasAndContext.canvas.height = height;
  }

  destroy(canvasAndContext) {
    canvasAndContext.canvas.width = 0;
    canvasAndContext.canvas.height = 0;
    canvasAndContext.canvas = null;
    canvasAndContext.context = null;
  }
}

const documentCache = new Map(); // absolute file path -> pdfjs document promise

function loadPdfDocument(filePath) {
  if (!documentCache.has(filePath)) {
    // pdf.js rejects a Node Buffer here even though it's a Uint8Array
    // subclass - it wants a plain Uint8Array.
    const data = new Uint8Array(fs.readFileSync(filePath));
    const loadingTask = pdfjsLib.getDocument({
      data,
      cMapUrl: CMAP_URL,
      cMapPacked: true,
      standardFontDataUrl: STANDARD_FONT_DATA_URL,
      // Without this, doc.canvasFactory falls back to pdf.js's default,
      // which needs the native-compiled `canvas` package - avoided here in
      // favor of the prebuilt-binary @napi-rs/canvas (see file header).
      canvasFactory: new NodeCanvasFactory(),
    });
    documentCache.set(filePath, loadingTask.promise);
    // If loading fails, don't keep a rejected promise cached forever.
    loadingTask.promise.catch((err) => {
      documentCache.delete(filePath);
      console.error(`[pdf] failed to load ${filePath}:`, err);
    });
  }
  return documentCache.get(filePath);
}

export async function getNumPages(filePath) {
  const doc = await loadPdfDocument(filePath);
  return doc.numPages;
}

export async function renderPageToPng(filePath, pageNumber, { maxWidth, maxHeight }) {
  const doc = await loadPdfDocument(filePath);
  const page = await doc.getPage(pageNumber);

  const base = page.getViewport({ scale: 1 });
  const scale = Math.min(maxWidth / base.width, maxHeight / base.height);
  const viewport = page.getViewport({ scale });

  const canvasFactory = doc.canvasFactory;
  const canvasAndContext = canvasFactory.create(
    Math.max(1, Math.round(viewport.width)),
    Math.max(1, Math.round(viewport.height))
  );

  const label = `[pdf] render "${path.basename(filePath)}" page ${pageNumber} (${canvasAndContext.canvas.width}x${canvasAndContext.canvas.height})`;
  console.time(label);
  await page.render({ canvasContext: canvasAndContext.context, viewport }).promise;
  console.timeEnd(label);

  const buffer = canvasAndContext.canvas.toBuffer('image/png');
  canvasFactory.destroy(canvasAndContext);
  page.cleanup();
  return buffer;
}

export function makeDiskCache(cacheDir) {
  fs.mkdirSync(cacheDir, { recursive: true });

  function cachePathFor(filePath, pageNumber, maxWidth, maxHeight, mtimeMs) {
    const key = crypto
      .createHash('md5')
      .update(`${filePath}:${mtimeMs}:${pageNumber}:${maxWidth}x${maxHeight}`)
      .digest('hex');
    return path.join(cacheDir, `${key}.png`);
  }

  return {
    async has(filePath, pageNumber, maxWidth, maxHeight) {
      const { mtimeMs } = fs.statSync(filePath);
      return fs.existsSync(cachePathFor(filePath, pageNumber, maxWidth, maxHeight, mtimeMs));
    },

    async get(filePath, pageNumber, maxWidth, maxHeight) {
      const { mtimeMs } = fs.statSync(filePath);
      const cachePath = cachePathFor(filePath, pageNumber, maxWidth, maxHeight, mtimeMs);

      if (fs.existsSync(cachePath)) {
        return fs.readFileSync(cachePath);
      }

      const buffer = await renderPageToPng(filePath, pageNumber, { maxWidth, maxHeight });
      fs.writeFileSync(cachePath, buffer);
      return buffer;
    },
  };
}
