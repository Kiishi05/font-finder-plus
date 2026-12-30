// Text recognition with Tesseract, running entirely in the extension from the
// bundled files (no downloads, nothing sent anywhere).
import { createWorker, type Worker } from 'tesseract.js';
import { realLines, wordLetters } from './ocrclean';
export { realLines, wordLetters };

export interface OcrBox { x0: number; y0: number; x1: number; y1: number }
export interface OcrSymbol { text: string; confidence: number; bbox: OcrBox; /** First letter of a word (a space goes before it). */ wordStart: boolean }
export interface OcrLine { text: string; confidence: number; bbox: OcrBox; baseline: number | null; symbols: OcrSymbol[] }

let worker: Promise<Worker> | null = null;
let progressTo: ((p: number) => void) | undefined;

/** Where the reader's files come from. The extension serves its own; the Figma plugin hands in blob URLs. */
export interface OcrSource { workerPath: string; corePath: string; langPath: string }
let source: (() => OcrSource) | null = null;
export const setOcrSource = (s: () => OcrSource) => (source = s);
const extensionSource = (): OcrSource => ({
  workerPath: chrome.runtime.getURL('ocr/worker.min.js'),
  corePath: chrome.runtime.getURL('ocr/core'),
  langPath: chrome.runtime.getURL('ocr/lang'),
});

function getWorker(onProgress?: (p: number) => void): Promise<Worker> {
  progressTo = onProgress;
  const src = (source ?? extensionSource)();
  worker ??= createWorker('eng', 1, {
    workerPath: src.workerPath,
    corePath: src.corePath,
    langPath: src.langPath,
    workerBlobURL: false,
    gzip: true,
    cacheMethod: 'none',
    legacyCore: false,
    legacyLang: false,
    logger: (m) => {
      if (m.status === 'recognizing text') progressTo?.(m.progress);
    },
  });
  worker.catch(() => (worker = null));
  return worker;
}

async function readLines(canvas: HTMLCanvasElement, onProgress?: (p: number) => void, scale = 1, dx = 0, dy = 0): Promise<OcrLine[]> {
  const w = await getWorker(onProgress);
  const { data } = await w.recognize(canvas, {}, { blocks: true, text: true });
  const k = 1 / scale;
  // Whole pixels: letters are cut out of the image by these boxes.
  const box = (b: OcrBox): OcrBox => ({ x0: Math.floor(b.x0 * k + dx), y0: Math.floor(b.y0 * k + dy), x1: Math.ceil(b.x1 * k + dx), y1: Math.ceil(b.y1 * k + dy) });
  const lines: OcrLine[] = [];
  for (const block of data.blocks ?? []) {
    for (const para of block.paragraphs) {
      for (const line of para.lines) {
        const symbols: OcrSymbol[] = [];
        for (const word of line.words) word.symbols.forEach((s, i) => symbols.push({ text: s.text, confidence: s.confidence, bbox: box(s.bbox), wordStart: i === 0 }));
        const b = line.baseline;
        const baseline = b && Number.isFinite(b.y0) && Number.isFinite(b.y1) && (b.y0 || b.y1) ? ((b.y0 + b.y1) / 2) * k + dy : null;
        if (line.text.trim()) lines.push({ text: line.text.trim(), confidence: line.confidence, bbox: box(line.bbox), baseline, symbols });
      }
    }
  }
  return lines;
}

const overlap = (a: OcrBox, b: OcrBox) => {
  const w = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
  const h = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  if (w <= 0 || h <= 0) return 0;
  return (w * h) / Math.min((a.x1 - a.x0) * (a.y1 - a.y0), (b.x1 - b.x0) * (b.y1 - b.y0));
};

/** A smaller, slightly softened copy: big letters printed over dots or texture read better this way. */
function softened(canvas: HTMLCanvasElement, scale: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(canvas.width * scale));
  c.height = Math.max(1, Math.round(canvas.height * scale));
  const ctx = c.getContext('2d')!;
  ctx.filter = 'blur(1.2px)';
  ctx.drawImage(canvas, 0, 0, c.width, c.height);
  return c;
}

/**
 * A slice of the image, enlarged, and turned light-on-dark → dark-on-light when that slice is dark.
 * Small text (a website screenshot, a shop grid) is read far better this way.
 */
function zoomedSlice(canvas: HTMLCanvasElement, x: number, y: number, w: number, h: number, zoom: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = Math.round(w * zoom);
  c.height = Math.round(h * zoom);
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(canvas, x, y, w, h, 0, 0, c.width, c.height);
  const img = ctx.getImageData(0, 0, c.width, c.height);
  const d = img.data;
  let sum = 0;
  for (let i = 0; i < d.length; i += 16) sum += d[i];
  if (sum / (d.length / 16) < 110) {
    for (let i = 0; i < d.length; i += 4) d[i] = d[i + 1] = d[i + 2] = 255 - d[i];
    ctx.putImageData(img, 0, 0);
  }
  return c;
}

const median = (xs: number[]) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] : 0);

/** Keep the better reading where two passes read the same place. */
function merge(out: OcrLine[], more: OcrLine[]) {
  for (const l of more) {
    // The same text read twice overlaps at about the same height. A big heading whose box touches
    // the small paragraph under it is different text, so it is kept.
    const tall = (b: OcrBox) => b.y1 - b.y0;
    const clash = out.findIndex((o) => overlap(o.bbox, l.bbox) > 0.4 && Math.max(tall(o.bbox), tall(l.bbox)) / Math.max(1, Math.min(tall(o.bbox), tall(l.bbox))) < 2);
    if (clash < 0) out.push(l);
    else if (wordLetters(l.text) > wordLetters(out[clash].text) * 1.3 && l.confidence >= out[clash].confidence - 10) out[clash] = l;
    else if (wordLetters(l.text) >= wordLetters(out[clash].text) && l.confidence > out[clash].confidence + 8) out[clash] = l;
  }
}

/**
 * Boxes read from a smaller copy are loose: a big heading's box can run down over the paragraph
 * under it. Shrink the box to the tallest band of ink inside it, so its letters are cut cleanly.
 */
function fitToInk(canvas: HTMLCanvasElement, l: OcrLine): OcrLine {
  const x0 = Math.max(0, Math.floor(l.bbox.x0)), x1 = Math.min(canvas.width, Math.ceil(l.bbox.x1));
  const y0 = Math.max(0, Math.floor(l.bbox.y0)), y1 = Math.min(canvas.height, Math.ceil(l.bbox.y1));
  if (x1 - x0 < 4 || y1 - y0 < 8) return l;
  const d = canvas.getContext('2d')!.getImageData(x0, y0, x1 - x0, y1 - y0).data;
  const w = x1 - x0, h = y1 - y0;
  const g = (x: number, y: number) => d[(y * w + x) * 4];
  // The background is the colour along the box's edge.
  const edge: number[] = [];
  for (let x = 0; x < w; x += 2) edge.push(g(x, 0), g(x, h - 1));
  edge.sort((a, b) => a - b);
  const bg = edge[Math.floor(edge.length / 2)];
  const rows: boolean[] = [];
  for (let y = 0; y < h; y++) {
    let n = 0;
    for (let x = 0; x < w; x++) if (Math.abs(g(x, y) - bg) > 60) n++;
    rows.push(n > 0);
  }
  let best: [number, number] | null = null;
  for (let y = 0; y < h; ) {
    if (!rows[y]) { y++; continue; }
    let e = y;
    while (e + 1 < h && (rows[e + 1] || rows[e + 2] || rows[e + 3])) e++;
    if (!best || e - y > best[1] - best[0]) best = [y, e];
    y = e + 1;
  }
  if (!best || best[1] - best[0] > (h - 1) * 0.92) return l;
  const ny0 = y0 + best[0], ny1 = y0 + best[1] + 1;
  return { ...l, bbox: { ...l.bbox, y0: ny0, y1: ny1 }, symbols: l.symbols.map((sy) => ({ ...sy, bbox: { ...sy.bbox, y0: Math.max(sy.bbox.y0, ny0), y1: Math.min(sy.bbox.y1, ny1) } })), baseline: null };
}

/** Read the text in an image. Returns the lines that were really read, with their letters and boxes. */
/**
 * Small words set beside one big glyph ("8 days", "$49 /month") are read as noise next to it.
 * Blank out the big glyphs and read the rest of that line again on its own.
 */
async function besideBig(canvas: HTMLCanvasElement, raw: OcrLine[], out: OcrLine[]) {
  for (const l of raw) {
    const h = l.bbox.y1 - l.bbox.y0;
    if (h < 40 || wordLetters(l.text) >= 3 || !l.symbols.length) continue;
    const bigs = l.symbols.filter((s) => s.bbox.y1 - s.bbox.y0 >= h * 0.5);
    if (!bigs.length) continue;
    const pad = Math.round(h * 0.15);
    const x = Math.max(0, l.bbox.x0 - pad), y = Math.max(0, l.bbox.y0 - pad);
    const w = Math.min(canvas.width, l.bbox.x1 + h * 2) - x, hh = Math.min(canvas.height, l.bbox.y1 + pad) - y;
    if (w < 24 || hh < 24) continue;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = hh;
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(canvas, x, y, w, hh, 0, 0, w, hh);
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
    ctx.fillStyle = `rgb(${r},${g},${b})`;
    for (const s of bigs) ctx.fillRect(s.bbox.x0 - x - 2, s.bbox.y0 - y - 2, s.bbox.x1 - s.bbox.x0 + 4, s.bbox.y1 - s.bbox.y0 + 4);
    const more = realLines(await readLines(c, undefined, 1, x, y).catch(() => []));
    // The big glyphs stay as evidence: an "8" or "$" in the same font tells look-alikes apart.
    const keep = bigs.filter((s) => s.confidence >= 60 && /^[A-Za-z0-9]$/.test(s.text)).map((s) => ({ ...s, wordStart: true }));
    merge(out, more.filter((m) => wordLetters(m.text) >= 3).map((m) => ({ ...m, symbols: [...keep, ...m.symbols] })));
  }
}

/**
 * Rows of ink that no line read covers: the reader sometimes skips a whole line of small, spaced-out
 * capitals (a menu, a label) on a big, plain screenshot. Each such row is read again on its own,
 * enlarged. Only text-sized rows on a plain background are tried, a few at most.
 */
async function missedRows(canvas: HTMLCanvasElement, out: OcrLine[]) {
  const W = canvas.width, Hh = canvas.height;
  if (W < 40 || Hh < 20 || W * Hh > 40e6) return;
  const d = canvas.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, W, Hh).data;
  const g = (x: number, y: number) => d[(y * W + x) * 4];
  const edge: number[] = [];
  for (let x = 0; x < W; x += 4) edge.push(g(x, 0), g(x, Hh - 1));
  for (let y = 0; y < Hh; y += 4) edge.push(g(0, y), g(W - 1, y));
  edge.sort((a, b) => a - b);
  const bg = edge[edge.length >> 1];
  // Only a plain background: most edge pixels close to the usual one.
  if (edge.filter((v) => Math.abs(v - bg) < 12).length < edge.length * 0.8) return;
  const rowInk = new Uint8Array(Hh);
  for (let y = 0; y < Hh; y++) { let n = 0; for (let x = 0; x < W; x += 2) if (Math.abs(g(x, y) - bg) > 60 && ++n >= 2) break; rowInk[y] = n >= 2 ? 1 : 0; }
  const bands: [number, number][] = [];
  for (let y = 0; y < Hh; y++) {
    if (!rowInk[y]) continue;
    let e = y;
    while (e + 1 < Hh && (rowInk[e + 1] || rowInk[Math.min(Hh - 1, e + 2)])) e++;
    bands.push([y, e + 1]);
    y = e;
  }
  let tries = 0;
  for (const [y0, y1] of bands) {
    const h = y1 - y0;
    if (h < 6 || h > 160 || tries >= 8) continue;
    // The band's ink columns, and how many of them a line already read covers.
    const lines = out.filter((l) => Math.min(l.bbox.y1, y1) - Math.max(l.bbox.y0, y0) > h * 0.5);
    let ink = 0, covered = 0, x0 = W, x1 = 0;
    for (let x = 0; x < W; x += 2) {
      let on = false;
      for (let y = y0; y < y1 && !on; y++) if (Math.abs(g(x, y) - bg) > 60) on = true;
      if (!on) continue;
      ink++;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x + 2);
      if (lines.some((l) => x >= l.bbox.x0 - 4 && x <= l.bbox.x1 + 4)) covered++;
    }
    if (!ink || covered > ink * 0.7) continue;
    tries++;
    const pad = Math.round(h * 0.8);
    const sx = Math.max(0, x0 - pad), sy = Math.max(0, y0 - pad);
    const sw = Math.min(W, x1 + pad) - sx, sh = Math.min(Hh, y1 + pad) - sy;
    const zoom = Math.max(1, Math.min(4, 40 / h));
    const more = realLines(await readLines(zoomedSlice(canvas, sx, sy, sw, sh, zoom), undefined, zoom, sx, sy).catch(() => []));
    merge(out, more);
  }
}

export async function recognize(canvas: HTMLCanvasElement, onProgress?: (p: number) => void): Promise<OcrLine[]> {
  const big = canvas.width > 500 || canvas.height > 500;
  const raw0 = await readLines(canvas, (p) => onProgress?.(p * (big ? 0.35 : 1)));
  const first = realLines(raw0);
  const out = [...first];
  await besideBig(canvas, raw0, out);
  if (!big) {
    await missedRows(canvas, out);
    return out.sort((a, b) => a.bbox.y0 - b.bbox.y0 || a.bbox.x0 - b.bbox.x0);
  }
  // A second look at a smaller copy finds big headings that the full-size pass sees as noise.
  const scale = Math.max(0.25, Math.min(0.5, 700 / Math.max(canvas.width, canvas.height)));
  merge(out, realLines(await readLines(softened(canvas, scale), (p) => onProgress?.(0.35 + p * 0.1), scale).catch(() => [])).map((l) => fitToInk(canvas, l)));
  // Very big headings (a poster, a hero) are only read at a quarter of that again. The copy is small, so it is quick.
  const smaller = scale / 2;
  if (Math.max(canvas.width, canvas.height) * smaller >= 240) {
    merge(out, realLines(await readLines(softened(canvas, smaller), (p) => onProgress?.(0.45 + p * 0.05), smaller).catch(() => [])).map((l) => fitToInk(canvas, l)));
  }
  // A closer look, slice by slice: small text in a screenshot of a whole page or a dark section.
  const small = median(out.map((l) => l.bbox.y1 - l.bbox.y0));
  const tall = canvas.height > canvas.width * 1.6;
  if (!out.length || small < 22 || tall) {
    // Zoom for the smallest text too (labels in tiny caps), not only the usual line.
    const tiny = Math.min(...out.map((l) => l.bbox.y1 - l.bbox.y0), small || 12);
    let zoom = Math.min(tiny < 10 ? 4 : 3, Math.max(3, 26 / Math.max(6, tiny < 10 ? tiny : small || 12)));
    // A big screenshot keeps the old zoom so its slices still cover the whole picture.
    const count = (z: number) => Math.ceil(canvas.width / (Math.round(1100 / z) - 60)) * Math.ceil(canvas.height / (Math.round(1100 / z) - 60));
    if (count(zoom) > 24) zoom = Math.min(3, Math.max(2, 26 / Math.max(8, small || 12)));
    const side = Math.round(1100 / zoom);
    const step = side - 60;
    const slices: [number, number, number, number][] = [];
    for (let y = 0; y < canvas.height; y += step) {
      for (let x = 0; x < canvas.width; x += step) {
        slices.push([x, y, Math.min(side, canvas.width - x), Math.min(side, canvas.height - y)]);
        if (x + side >= canvas.width) break;
      }
      if (y + side >= canvas.height) break;
    }
    const limited = slices.slice(0, 24);
    for (let i = 0; i < limited.length; i++) {
      const [x, y, w, h] = limited[i];
      if (w < 24 || h < 24) continue;
      const part = realLines(
        await readLines(zoomedSlice(canvas, x, y, w, h, zoom), (p) => onProgress?.(0.5 + ((i + p) / limited.length) * 0.5), zoom, x, y).catch(() => []),
      );
      merge(out, part);
    }
  }
  await missedRows(canvas, out);
  return out.sort((a, b) => a.bbox.y0 - b.bbox.y0 || a.bbox.x0 - b.bbox.x0);
}
