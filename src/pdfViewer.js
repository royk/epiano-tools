// Pages are rasterized server-side (see pdfRenderer.js) and served as PNGs -
// the browser just fetches and draws an image, it never runs pdf.js itself.
// This avoids pdf.js's slow pure-JS image decoder for scanned/raster PDFs.

const canvas = document.getElementById('page-canvas');
const ctx = canvas.getContext('2d');

const MAX_DPR = 2;

// Round the requested render size up to this grid. Without it, tiny,
// meaningless jitter in window.innerWidth/innerHeight (browser chrome
// settling after entering fullscreen, DPI rounding, etc. - often just 1px)
// would produce a "new" size on every render, defeating the disk cache and
// re-triggering a full setlist re-render each time.
const SIZE_BUCKET = 32;

const numPagesCache = new Map(); // file -> numPages
const imageCache = new Map(); // `${file}:${page}:${w}x${h}` -> Promise<HTMLImageElement>

function targetSize() {
  const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
  return {
    w: Math.ceil((window.innerWidth * dpr) / SIZE_BUCKET) * SIZE_BUCKET,
    h: Math.ceil((window.innerHeight * dpr) / SIZE_BUCKET) * SIZE_BUCKET,
  };
}

export async function getNumPages(file) {
  if (numPagesCache.has(file)) return numPagesCache.get(file);
  const res = await fetch(`/api/pages/${encodeURIComponent(file)}`);
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(`Failed to load page count for ${file}: ${body.error || res.status}`);
  }
  const data = await res.json();
  numPagesCache.set(file, data.numPages);
  return data.numPages;
}

function loadImage(file, pageNumber) {
  const { w, h } = targetSize();
  const key = `${file}:${pageNumber}:${w}x${h}`;

  if (!imageCache.has(key)) {
    const promise = new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error(`Failed to load page ${pageNumber} of ${file}`));
      img.src = `/api/page/${encodeURIComponent(file)}/${pageNumber}?w=${w}&h=${h}`;
    });
    imageCache.set(key, promise);
  }

  return imageCache.get(key);
}

let renderChain = Promise.resolve();

export function renderPage(file, pageNumber) {
  renderChain = renderChain.catch(() => {}).then(() => doRenderPage(file, pageNumber));
  return renderChain;
}

async function doRenderPage(file, pageNumber) {
  const img = await loadImage(file, pageNumber);
  const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);

  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  canvas.style.width = `${img.naturalWidth / dpr}px`;
  canvas.style.height = `${img.naturalHeight / dpr}px`;
  ctx.drawImage(img, 0, 0);
}

export function prefetchNeighbors(file, pageNumber, numPages) {
  const targets = [pageNumber + 1, pageNumber - 1].filter((p) => p >= 1 && p <= numPages);
  for (const p of targets) {
    loadImage(file, p).catch(() => {});
  }
}
