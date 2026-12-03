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

// In place: every pixel becomes black ink whose opacity is its darkness after levels.
// Paper level = bright end of the page's histogram (the scan's paper tone, not pure white);
// ink level = dark end. Anything close to paper turns fully transparent (removes yellowing,
// grey cast, faint dust and bleed-through); real ink gets solid and slightly darker.
export function cleanScan(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || !canvas.width || !canvas.height) return;
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = img.data;
  const n = d.length / 4;
  const lum = new Uint8Array(n);
  const hist = new Uint32Array(256);
  for (let i = 0, j = 0; j < n; i += 4, j++) {
    const l = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8; // perceived brightness 0–255
    lum[j] = l; hist[l]++;
  }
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
    d[i] = 0; d[i + 1] = 0; d[i + 2] = 0; d[i + 3] = lut[lum[j]];
  }
  ctx.putImageData(img, 0, 0);
}
