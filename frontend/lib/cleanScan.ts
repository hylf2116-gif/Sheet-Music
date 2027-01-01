// "Clean score" look: turns a rendered PDF page (often a yellowed, grey, dusty scan) into crisp ink
// on a transparent background, so the page takes the app's own paper colour (white in light mode,
// dark in dark mode) and reads like a digital score instead of a photocopy.

const KEY = 'unino_clean_score';

export function cleanScoreOn(): boolean {
  try { return localStorage.getItem(KEY) !== 'off'; } catch { return true; }
}
export function setCleanScore(on: boolean) {
  try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch {}
  window.dispatchEvent(new Event('unino-clean-score'));
}

/** Pages where the light falls unevenly, as in a phone photo of a book. They keep a light paper in
 *  dark mode too: a photo turned to white on black looks bad. */
export const isPhotoPage = (canvas?: HTMLCanvasElement | null) => canvas?.dataset.photo === '1';

// How bright the paper is around each spot: the brightest value per small square (bigger than any
// note head), smoothed. Returns null when the light is even (a scan or a digital score).
function* paperMap(lum: Uint8Array, w: number, h: number) {
  const size = Math.max(4, Math.round(w / 90));
  const cols = Math.ceil(w / size), rows = Math.ceil(h / size);
  let map = new Float32Array(cols * rows);
  for (let y = 0; y < h; y++) {
    if (y % 64 === 63) yield;
    const r = Math.floor(y / size) * cols;
    for (let x = 0; x < w; x++) {
      const k = r + Math.floor(x / size), v = lum[y * w + x];
      if (v > map[k]) map[k] = v;
    }
  }
  const around = (from: Float32Array, pick: (vals: number[]) => number) => {
    const to = new Float32Array(from.length), vals: number[] = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      vals.length = 0;
      for (let y = Math.max(0, r - 1); y <= Math.min(rows - 1, r + 1); y++)
        for (let x = Math.max(0, c - 1); x <= Math.min(cols - 1, c + 1); x++) vals.push(from[y * cols + x]);
      to[r * cols + c] = pick(vals);
    }
    return to;
  };
  const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
  map = around(around(around(map, v => v.sort((a, b) => a - b)[v.length >> 1]), mean), mean);
  const sorted = Array.from(map).sort((a, b) => a - b);
  const low = sorted[Math.floor(sorted.length * 0.08)], high = sorted[Math.floor(sorted.length * 0.9)];
  if (low > high * 0.88) return null;
  return { map, size, cols, rows };
}

// In place: every pixel becomes black ink whose opacity is its darkness after levels.
// Paper level = bright end of the page's histogram (the scan's paper tone, not pure white);
// ink level = dark end. Anything close to paper turns fully transparent (removes yellowing,
// grey cast, faint dust and bleed-through); real ink gets solid and slightly darker.
export function cleanScan(canvas: HTMLCanvasElement) {
  const work = cleaning(canvas);
  while (!work.next().done);
}

/** The same, in short pieces with pauses between them, so a phone keeps scrolling smoothly meanwhile. */
export async function cleanScanGently(canvas: HTMLCanvasElement) {
  const work = cleaning(canvas);
  let since = performance.now();
  while (!work.next().done) {
    if (performance.now() - since < 8) continue;
    await new Promise(r => setTimeout(r, 0));
    since = performance.now();
  }
}

function* cleaning(canvas: HTMLCanvasElement): Generator<void, void> {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || !canvas.width || !canvas.height) return;
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = img.data;
  const n = d.length / 4;
  const lum = new Uint8Array(n);
  const hist = new Uint32Array(256);
  for (let i = 0, j = 0; j < n; i += 4, j++) {
    if ((j & 0x1ffff) === 0x1ffff) yield;
    const l = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8; // perceived brightness 0–255
    lum[j] = l;
  }
  const light = yield* paperMap(lum, canvas.width, canvas.height);
  if (light) {
    canvas.dataset.photo = '1';
    const { map, size, cols, rows } = light, w = canvas.width;
    for (let j = 0, y = 0; y < canvas.height; y++) {
      if (y % 32 === 31) yield;
      const fy = Math.max(0, Math.min(rows - 1, (y + 0.5) / size - 0.5)), r0 = Math.floor(fy), r1 = Math.min(rows - 1, r0 + 1), ty = fy - r0;
      for (let x = 0; x < w; x++, j++) {
        const fx = Math.max(0, Math.min(cols - 1, (x + 0.5) / size - 0.5)), c0 = Math.floor(fx), c1 = Math.min(cols - 1, c0 + 1), tx = fx - c0;
        const paper = (map[r0 * cols + c0] * (1 - tx) + map[r0 * cols + c1] * tx) * (1 - ty) + (map[r1 * cols + c0] * (1 - tx) + map[r1 * cols + c1] * tx) * ty;
        lum[j] = Math.min(255, (lum[j] / Math.max(paper, 40)) * 240);
      }
    }
  }
  for (let j = 0; j < n; j++) hist[lum[j]]++;
  // Paper: brightness most of the page is at least as dark as (the page is mostly paper).
  const pick = (frac: number) => {
    let acc = 0; const target = n * frac;
    for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= target) return v; }
    return 255;
  };
  const paper = Math.max(pick(0.5), 140);
  const ink = Math.min(pick(0.005), paper - 60);
  const span = Math.max(paper - ink, 1);
  // Lookup table: brightness → ink opacity.
  const lut = new Uint8Array(256);
  for (let v = 0; v < 256; v++) {
    let x = (paper - v) / span;          // 0 at paper, 1 at ink
    x = (x - 0.12) / 0.88;               // below ~12% of the way to ink: paper (cleans dust and tint)
    x = Math.max(0, Math.min(1, x));
    lut[v] = Math.round(255 * Math.pow(x, 0.75)); // firmer mid-tones: thin staff lines stay solid
  }
  for (let i = 0, j = 0; j < n; i += 4, j++) {
    if ((j & 0x1ffff) === 0x1ffff) yield;
    d[i] = 0; d[i + 1] = 0; d[i + 2] = 0; d[i + 3] = lut[lum[j]];
  }
  ctx.putImageData(img, 0, 0);
}
