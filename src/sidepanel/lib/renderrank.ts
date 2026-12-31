// A second opinion on a picture's font: the words read in the picture are drawn
// in each likely font and compared with the picture, pixel by pixel. Letter
// shapes cut from small text (a screenshot of a web page) are often too rough
// to tell fonts apart, while whole words keep each font's widths, spacing and
// heights. Candidates are the letter matcher's best few plus the fonts most
// websites use, so a common font is found even when the letters were too small.
import { googleFamily } from '../../shared/catalog';
import { fontshareFamily } from '../../shared/freecatalog';
import type { ImageMatch } from './matcher';
import type { OcrLine } from './ocr';

const H = 32;

/** Fonts most web pages and apps are set in. Checked for every picture of text. */
export const COMMON_FONTS = [
  'Inter', 'Geist', 'Roboto', 'Open Sans', 'Lato', 'Montserrat', 'Poppins', 'Source Sans 3', 'Noto Sans', 'IBM Plex Sans',
  'DM Sans', 'Manrope', 'Work Sans', 'Nunito Sans', 'Nunito', 'Figtree', 'Plus Jakarta Sans', 'Outfit', 'Space Grotesk',
  'Instrument Sans', 'Satoshi', 'General Sans', 'Switzer', 'Raleway', 'Rubik', 'Mulish', 'Karla', 'Public Sans', 'Archivo',
  'Barlow', 'Sora', 'Urbanist', 'Lexend', 'Onest', 'Hanken Grotesk', 'Schibsted Grotesk', 'Bricolage Grotesque', 'Oswald',
  'Geist Mono', 'JetBrains Mono', 'IBM Plex Mono', 'Space Mono', 'Roboto Mono', 'DM Mono', 'Fira Code', 'Source Code Pro', 'Inconsolata',
  'Playfair Display', 'Lora', 'Merriweather', 'Instrument Serif', 'Fraunces', 'EB Garamond', 'Cormorant Garamond', 'Libre Baskerville',
  'DM Serif Display', 'Newsreader', 'Source Serif 4', 'Crimson Pro', 'PT Serif', 'Libre Caslon Text', 'Cormorant',
];

export interface RenderFont { family: string; bold: boolean; css?: string }

/**
 * How much ink each pixel holds, 0 to 1 (`px`, `aw` by `ah`), and where the letters sit in it to a
 * fraction of a pixel (`ox`, `oy`, `w`, `h`): a faint edge row counts as part of a pixel, so a word
 * drawn by the screen and the same word drawn here line up after both are scaled to one size.
 */
type Ink = { px: Float32Array; aw: number; ah: number; ox: number; oy: number; w: number; h: number };

/** Ink of a canvas region (dark on light), cropped to the ink. */
function inkOf(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): Ink | null {
  if (w < 2 || h < 2) return null;
  const d = ctx.getImageData(x, y, w, h).data;
  const g = new Uint8Array(w * h);
  let lo = 255, hi = 0;
  for (let i = 0; i < g.length; i++) {
    g[i] = (d[i * 4] * 299 + d[i * 4 + 1] * 587 + d[i * 4 + 2] * 114) / 1000;
    if (g[i] < lo) lo = g[i];
    if (g[i] > hi) hi = g[i];
  }
  if (hi - lo < 40) return null;
  // The background is fitted as a smooth slope from the box's edges (a + bx + cy), so a gradient or a
  // lit photo behind the word is not taken for ink. On a flat background this is the old midpoint cut.
  let n = 0, sx = 0, sy = 0, sg = 0, sxx = 0, syy = 0, sxy = 0, sxg = 0, syg = 0;
  const addB = (xx: number, yy: number) => { const v = g[yy * w + xx]; n++; sx += xx; sy += yy; sg += v; sxx += xx * xx; syy += yy * yy; sxy += xx * yy; sxg += xx * v; syg += yy * v; };
  for (let i = 0; i < w; i++) { addB(i, 0); addB(i, h - 1); }
  for (let j = 1; j < h - 1; j++) { addB(0, j); addB(w - 1, j); }
  // Least squares for [a, b, c].
  const M = [[n, sx, sy], [sx, sxx, sxy], [sy, sxy, syy]], R = [sg, sxg, syg];
  const det = (m: number[][]) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const D = det(M);
  const col = (k: number) => M.map((row, r) => row.map((v, c) => (c === k ? R[r] : v)));
  const [pa, pb, pc] = Math.abs(D) > 1e-6 ? [det(col(0)) / D, det(col(1)) / D, det(col(2)) / D] : [sg / n, 0, 0];
  // Ink is the side that strays furthest from the background, judged by the 2% most extreme pixels.
  const res = new Float32Array(w * h);
  for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) res[yy * w + xx] = g[yy * w + xx] - (pa + pb * xx + pc * yy);
  const sorted = Float32Array.from(res).sort();
  const q = Math.max(0, Math.floor(sorted.length * 0.02));
  const darkEnd = -sorted[q], lightEnd = sorted[sorted.length - 1 - q];
  const dark = darkEnd >= lightEnd;
  const reach = dark ? darkEnd : lightEnd;
  if (reach < 20) return null;
  const t = reach / 2;
  let top = h, bottom = -1, left = w, right = -1;
  for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) {
    const v = res[yy * w + xx];
    if (dark ? -v > t : v > t) {
      if (yy < top) top = yy;
      if (yy > bottom) bottom = yy;
      if (xx < left) left = xx;
      if (xx > right) right = xx;
    }
  }
  if (bottom < 0) return null;
  // One pixel of margin all round, for the faint edges.
  const T = Math.max(0, top - 1), B = Math.min(h - 1, bottom + 1), L = Math.max(0, left - 1), Rt = Math.min(w - 1, right + 1);
  const ah = B - T + 1, aw = Rt - L + 1;
  // How much ink, not just ink or not: a stroke 1.8px wide counts the same whether the browser drew it
  // as one dark pixel and two faint ones or as two mid-grey ones, so rendering does not decide the font.
  const faint = reach * 0.12, span = reach * 0.76;
  const px = new Float32Array(aw * ah);
  for (let yy = 0; yy < ah; yy++) for (let xx = 0; xx < aw; xx++) {
    const v = res[(yy + T) * w + xx + L];
    px[yy * aw + xx] = Math.max(0, Math.min(1, ((dark ? -v : v) - faint) / span));
  }
  const rowMax = (r: number) => { let m = 0; for (let xx = 0; xx < aw; xx++) m = Math.max(m, px[r * aw + xx]); return m; };
  const colMax = (c: number) => { let m = 0; for (let yy = 0; yy < ah; yy++) m = Math.max(m, px[yy * aw + c]); return m; };
  const oy = top > T ? 1 - rowMax(0) : 0, ey = bottom - T + 1 + (bottom < B ? rowMax(ah - 1) : 0);
  const ox = left > L ? 1 - colMax(0) : 0, ex = right - L + 1 + (right < Rt ? colMax(aw - 1) : 0);
  return { px, aw, ah, ox, oy, w: ex - ox, h: ey - oy };
}

/** Area-averaged resample of ink to `w` by H. */
function resample(a: Ink, w: number): Float32Array {
  // Exact area averaging over the letters' box, edges to a fraction of a pixel: each output pixel takes
  // the share of every source pixel that falls inside it, across and then down (fast, and nothing is
  // lost or doubled between neighbours).
  const spans = (start: number, len: number, n: number, max: number) => {
    const step = len / n;
    return Array.from({ length: n }, (_, i) => {
      const lo = start + i * step, hi = lo + step, out: [number, number][] = [];
      for (let c = Math.max(0, Math.floor(lo)); c < Math.min(max, Math.ceil(hi)); c++) {
        const wt = Math.min(hi, c + 1) - Math.max(lo, c);
        if (wt > 0) out.push([c, wt / step]);
      }
      return out;
    });
  };
  const cols = spans(a.ox, a.w, w, a.aw), rows = spans(a.oy, a.h, H, a.ah);
  const tmp = new Float32Array(a.ah * w);
  for (let r = 0; r < a.ah; r++) for (let x = 0; x < w; x++) {
    let s = 0;
    for (const [c, wt] of cols[x]) s += a.px[r * a.aw + c] * wt;
    tmp[r * w + x] = s;
  }
  const o = new Float32Array(w * H);
  for (let y = 0; y < H; y++) for (const [r, wt] of rows[y]) for (let x = 0; x < w; x++) o[y * w + x] += tmp[r * w + x] * wt;
  // A little blur: a pixel or two of difference is rasterising, not a different font.
  const b = new Float32Array(o.length);
  for (let y = 0; y < H; y++) for (let x = 0; x < w; x++) {
    let s = 0, n = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const yy = y + dy, xx = x + dx;
      if (yy < 0 || xx < 0 || yy >= H || xx >= w) continue;
      s += o[yy * w + xx];
      n++;
    }
    b[y * w + x] = s / n;
  }
  return b;
}

function overlap(a: Float32Array, b: Float32Array): number {
  let mn = 0, mx = 0;
  for (let i = 0; i < a.length; i++) { mn += Math.min(a[i], b[i]); mx += Math.max(a[i], b[i]); }
  return mx ? mn / mx : 0;
}

/** A word read in the picture. Big words are shrunk to BIG pixels tall (`fullH` keeps their height): at that size drawing them directly compares just as well, and far faster. */
interface Word { text: string; ink: Ink; fullH: number; direct: boolean; id: string }
const BIG = 40;

function shrink(a: Ink, h: number): Ink {
  const k = h / a.h;
  const aw = Math.max(1, Math.ceil(a.aw * k)), ah = Math.max(1, Math.ceil(a.ah * k));
  const px = new Float32Array(aw * ah);
  for (let y = 0; y < ah; y++) for (let x = 0; x < aw; x++) {
    const y0 = Math.floor(y / k), y1 = Math.min(a.ah, Math.max(y0 + 1, Math.floor((y + 1) / k)));
    const x0 = Math.floor(x / k), x1 = Math.min(a.aw, Math.max(x0 + 1, Math.floor((x + 1) / k)));
    let on = 0, n = 0;
    for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) { on += a.px[yy * a.aw + xx]; n++; }
    px[y * aw + x] = n ? on / n : 0;
  }
  return { px, aw, ah, ox: a.ox * k, oy: a.oy * k, w: a.w * k, h };
}

/**
 * Where each word's ink starts and ends along a row, found from the picture itself: the gaps between
 * words. The reader's letter boxes are often off on big headings (a letter given no width, a box shifted
 * by half a letter), and a word cut short cannot match any font. Gives one [start, end) per word, or
 * null when the gaps do not split the row into exactly as many words as the reader read.
 */
function wordSpans(ctx: CanvasRenderingContext2D, x0: number, x1: number, y0: number, y1: number, words: number, letterH: number): [number, number][] | null {
  const w = x1 - x0, h = y1 - y0;
  if (w < 4 || h < 4 || words < 1) return null;
  const d = ctx.getImageData(x0, y0, w, h).data;
  const g = new Float32Array(w * h);
  for (let i = 0; i < g.length; i++) g[i] = (d[i * 4] * 299 + d[i * 4 + 1] * 587 + d[i * 4 + 2] * 114) / 1000;
  // The background is what most of the row's edge pixels are; ink is what strays far from it.
  const edge: number[] = [];
  for (let x = 0; x < w; x++) edge.push(g[x], g[(h - 1) * w + x]);
  edge.sort((p, q) => p - q);
  const bg = edge[edge.length >> 1];
  let far = 0;
  for (let i = 0; i < g.length; i++) far = Math.max(far, Math.abs(g[i] - bg));
  if (far < 30) return null;
  const on = new Uint8Array(w);
  for (let x = 0; x < w; x++) for (let y = 0; y < h; y++) if (Math.abs(g[y * w + x] - bg) > far * 0.35) { on[x] = 1; break; }
  const runs: [number, number][] = [];
  for (let x = 0; x < w; x++) {
    if (!on[x]) continue;
    let e = x;
    while (e + 1 < w && on[e + 1]) e++;
    runs.push([x, e + 1]);
    x = e;
  }
  if (!runs.length) return null;
  // Gaps wider than a letter gap split words: a few widths are tried, tight to loose, and the first that
  // gives the reader's number of words is kept.
  for (const k of [0.22, 0.28, 0.35, 0.45, 0.6, 0.8]) {
    const gap = Math.max(2, letterH * k);
    const spans: [number, number][] = [[...runs[0]]];
    for (let i = 1; i < runs.length; i++) {
      if (runs[i][0] - spans[spans.length - 1][1] >= gap) spans.push([...runs[i]]);
      else spans[spans.length - 1][1] = runs[i][1];
    }
    if (spans.length === words) return spans.map(([p, q]) => [p + x0, q + x0]);
    // A dot or a comma standing apart ("4,200 · Since") is not a word the reader counts.
    const real = spans.filter(([p, q]) => q - p >= letterH * 0.35);
    if (real.length === words) return real.map(([p, q]) => [p + x0, q + x0]);
  }
  return null;
}

/**
 * The rows a word's ink fills, from its core (where most letters sit) outwards while ink carries on, so
 * ascenders, dots and descenders are kept and the line above or below is not. Gives [top, bottom).
 */
function bandOf(ctx: CanvasRenderingContext2D, x0: number, x1: number, y0: number, y1: number, core0: number, core1: number, gap: number): [number, number] | null {
  const w = x1 - x0, h = y1 - y0;
  if (w < 2 || h < 2) return null;
  const d = ctx.getImageData(x0, y0, w, h).data;
  const g = new Float32Array(w * h);
  for (let i = 0; i < g.length; i++) g[i] = (d[i * 4] * 299 + d[i * 4 + 1] * 587 + d[i * 4 + 2] * 114) / 1000;
  const c0 = Math.max(0, core0 - y0), c1 = Math.min(h, core1 - y0);
  const edge: number[] = [];
  for (let x = 0; x < w; x++) edge.push(g[x], g[(h - 1) * w + x]);
  for (let y = 0; y < h; y++) edge.push(g[y * w], g[y * w + w - 1]);
  edge.sort((p, q) => p - q);
  const bg = edge[edge.length >> 1];
  let far = 0;
  for (let y = c0; y < c1; y++) for (let x = 0; x < w; x++) far = Math.max(far, Math.abs(g[y * w + x] - bg));
  if (far < 30) return null;
  // Column by column: ink above that carries on out of the search area belongs to the line above (a "p"
  // reaching down), so only strokes that end inside it count.
  const ink = (x: number, y: number) => Math.abs(g[y * w + x] - bg) > far * 0.3;
  let top = c0, bottom = c1;
  for (let x = 0; x < w; x++) {
    let t = c0, miss = 0, y = c0 - 1;
    for (; y >= 0; y--) { if (ink(x, y)) { t = y; miss = 0; } else if (++miss > gap) break; }
    if (y >= 0) top = Math.min(top, t);
    let b = c1;
    miss = 0;
    for (y = c1; y < h; y++) { if (ink(x, y)) { b = y + 1; miss = 0; } else if (++miss > gap) break; }
    // Below, a long descender may run to the edge: it is kept, as deep as a descender goes.
    bottom = Math.max(bottom, b);
  }
  return [top + y0, bottom + y0];
}

/** Every line read in a picture, so a word's row can be found even when its line was read into another block. */
const pictureLines = new WeakMap<HTMLCanvasElement, OcrLine[]>();
export function setPictureLines(image: HTMLCanvasElement, lines: OcrLine[]): void {
  pictureLines.set(image, lines);
}

/** Clear words of the lines (three letters or more, read with confidence), their ink cut from the picture. */
function wordsOf(image: HTMLCanvasElement, lines: OcrLine[], max = 5): Word[] {
  const ctx = image.getContext('2d', { willReadFrequently: true })!;
  const out: (Word & { conf: number })[] = [];
  const med = (v: number[]) => [...v].sort((p, q) => p - q)[v.length >> 1];
  // Each line's words as the reader split them, and where most of its letters sit (so one letter with
  // a box twice too tall, an "e" that takes in the line above, does not stretch every word).
  const context = [...lines, ...(pictureLines.get(image) ?? []).filter((o) => !lines.some((l) => l === o || (l.text === o.text && l.bbox.x0 === o.bbox.x0 && l.bbox.y0 === o.bbox.y0)))];
  const info = context.map((l) => {
    const groups: OcrLine['symbols'][] = [];
    for (const s of l.symbols) {
      if (s.wordStart || !groups.length) groups.push([]);
      groups[groups.length - 1].push(s);
    }
    const all = groups.flat();
    const y0 = all.length ? med(all.map((s) => s.bbox.y0)) : l.bbox.y0, y1 = all.length ? med(all.map((s) => s.bbox.y1)) : l.bbox.y1;
    return { l, groups, y0, y1, h: Math.max(1, y1 - y0) };
  });
  // Lines on one row (the reader often splits a heading line in two) find their word edges together.
  const spanOf = new Map<OcrLine['symbols'], [number, number]>();
  const done = new Set<number>();
  info.forEach((a, i) => {
    if (done.has(i) || !a.groups.length) return;
    // Same row: overlapping, and letters of about the same size (a card's title beside a big heading is not).
    const row = info.map((b, j) => ({ b, j })).filter(({ b, j }) => !done.has(j) && b.groups.length && Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > 0.5 * Math.min(a.h, b.h) && Math.max(a.h, b.h) / Math.min(a.h, b.h) < 1.35);
    row.forEach(({ j }) => done.add(j));
    const rl = row.map(({ b }) => b).sort((p, q) => p.l.bbox.x0 - q.l.bbox.x0);
    const groups = rl.flatMap((b) => b.groups);
    const mh = med(rl.map((b) => b.h));
    const x0 = Math.max(0, Math.min(...groups.flat().map((s) => s.bbox.x0)) - Math.round(mh * 0.6));
    const x1 = Math.min(image.width, Math.max(...groups.flat().map((s) => s.bbox.x1)) + Math.round(mh * 0.6));
    const y0 = Math.max(0, Math.round(Math.min(...rl.map((b) => b.y0)))), y1 = Math.min(image.height, Math.round(Math.max(...rl.map((b) => b.y1))));
    const spans = wordSpans(ctx, x0, x1, y0, y1, groups.length, mh);
    if (!spans) return;
    groups.forEach((g, k) => {
      const gx0 = Math.min(...g.map((s) => s.bbox.x0)), gx1 = Math.max(...g.map((s) => s.bbox.x1));
      // Only where the reader put the word, give or take a letter, and about as wide.
      const sw = spans[k][1] - spans[k][0], gw = Math.max(1, gx1 - gx0);
      const near = Math.abs((spans[k][0] + spans[k][1]) / 2 - (gx0 + gx1) / 2) < Math.max(sw, gw) * 0.75;
      if (near && sw / gw > 0.55 && sw / gw < 1.8) spanOf.set(g, spans[k]);
    });
  });
  for (const { l, groups, y0: mY0, y1: mY1, h: mH } of info.slice(0, lines.length)) {
    groups.forEach((cur, gi) => {
      const text = cur.map((s) => s.text).join('');
      const word = cur.length >= 3 && /^[A-Za-z0-9$%&-]+$/.test(text) && /[A-Za-z]{2}/.test(text);
      // A big number or a two-letter word ("8", "24") also tells fonts apart, when there is little else.
      const bit = !word && cur.length >= 1 && cur.length <= 2 && /^[A-Za-z0-9]+$/.test(text);
      if (!word && !bit) return;
      const conf = Math.min(...cur.map((s) => s.confidence));
      if (conf < 60) return;
      let x0 = Math.min(...cur.map((s) => s.bbox.x0));
      let x1 = Math.max(...cur.map((s) => s.bbox.x1));
      const sp = spanOf.get(cur);
      // The word's edges from the gaps in the picture, when they agree with the reader's count of words.
      if (sp) [x0, x1] = sp;
      else if (cur.some((s) => s.bbox.x1 - s.bbox.x0 < mH * 0.08)) {
        // A letter with no width: the word runs on to where the next word starts (or the line ends).
        const nxt = groups[gi + 1]?.[0];
        x1 = Math.max(x1, nxt ? nxt.bbox.x0 - 2 : l.bbox.x1);
      }
      // Up and down: from where the line's letters sit, out to the word's own ascenders and descenders.
      const band = bandOf(ctx, x0, x1, Math.max(0, Math.round(mY0 - mH * 1.1)), Math.min(image.height, Math.round(mY1 + mH * 0.7)), Math.round(mY0), Math.round(mY1), Math.max(1, Math.round(mH * 0.12)));
      // The reader's own letter boxes count too, when they agree with the line: the crop is never smaller.
      const rTop = Math.min(...cur.map((s) => s.bbox.y0).filter((v) => v >= mY0 - mH * 0.9), Math.round(mY0));
      const rBottom = Math.max(...cur.map((s) => s.bbox.y1).filter((v) => v <= mY1 + mH * 0.8), Math.round(mY1));
      const y0 = band ? Math.min(band[0], rTop) : Math.min(...cur.map((s) => s.bbox.y0)), y1 = band ? Math.max(band[1], rBottom) : Math.max(...cur.map((s) => s.bbox.y1));
      const pad = 2;
      const ink = inkOf(ctx, Math.max(0, x0 - pad), Math.max(0, y0 - pad), Math.min(image.width, x1 + pad) - Math.max(0, x0 - pad), Math.min(image.height, y1 + pad) - Math.max(0, y0 - pad));
      if (ink && ink.h >= (bit ? 24 : 6)) out.push({ text, ink: ink.h > BIG ? shrink(ink, BIG) : ink, fullH: ink.h, direct: ink.h > BIG, id: `${text}|${Math.round(ink.w * 4)}x${Math.round(ink.h * 4)}`, conf });
    });
  }
  const seen = new Set<string>();
  const words = out.filter((w) => w.text.length >= 3).length;
  return out.filter((w) => w.text.length >= 3 || words < 3).sort((a, b) => b.conf * b.text.length - a.conf * a.text.length).filter((w) => (seen.has(w.text) ? false : (seen.add(w.text), true))).slice(0, max);
}

const drawCanvas = document.createElement('canvas');
drawCanvas.width = 2400;
drawCanvas.height = 400;
const drawCtx = drawCanvas.getContext('2d', { willReadFrequently: true })!;

function drawn(text: string, font: string, spacing = 0): Ink | null {
  const ls = drawCtx as unknown as { letterSpacing: string };
  drawCtx.font = font;
  ls.letterSpacing = `${spacing}px`;
  const m = drawCtx.measureText(text);
  const w = Math.min(drawCanvas.width, Math.ceil(m.actualBoundingBoxLeft + m.actualBoundingBoxRight) + 8);
  const h = Math.min(drawCanvas.height, Math.ceil(m.actualBoundingBoxAscent + m.actualBoundingBoxDescent) + 8);
  drawCtx.fillStyle = '#fff';
  drawCtx.fillRect(0, 0, w, h);
  drawCtx.fillStyle = '#000';
  drawCtx.fillText(text, 4 + m.actualBoundingBoxLeft, 4 + m.actualBoundingBoxAscent);
  ls.letterSpacing = '0px';
  return inkOf(drawCtx, 0, 0, w, h);
}

const bigHeights = new Map<string, number>();
const upCanvas = document.createElement('canvas');
const upCtx = upCanvas.getContext('2d', { willReadFrequently: true })!;

/**
 * The word drawn the way the picture was made: at the picture's own pixel size
 * (`k` times smaller than the image being read), then enlarged by `k` like the
 * picture was. Small text drawn big looks thinner than small text enlarged, so
 * drawing it big would make every small picture look bold.
 */
function drawnLike(text: string, weight: number, css: string, inkH: number, k: number, spacing = 0): Ink | null {
  const key = `${text}|${weight}|${css}`;
  let bigH = bigHeights.get(key);
  if (bigH === undefined) {
    bigH = drawn(text, `${weight} 64px ${css}`)?.h ?? 0;
    bigHeights.set(key, bigH);
  }
  if (!bigH) return null;
  const size = (64 * inkH) / bigH / k;
  const ls = drawCtx as unknown as { letterSpacing: string };
  drawCtx.font = `${weight} ${size}px ${css}`;
  ls.letterSpacing = `${spacing / k}px`;
  const m = drawCtx.measureText(text);
  const w = Math.min(drawCanvas.width, Math.ceil(m.actualBoundingBoxLeft + m.actualBoundingBoxRight) + 4);
  const h = Math.min(drawCanvas.height, Math.ceil(m.actualBoundingBoxAscent + m.actualBoundingBoxDescent) + 4);
  drawCtx.fillStyle = '#fff';
  drawCtx.fillRect(0, 0, w, h);
  drawCtx.fillStyle = '#000';
  drawCtx.fillText(text, 2 + m.actualBoundingBoxLeft, 2 + m.actualBoundingBoxAscent);
  ls.letterSpacing = '0px';
  if (k <= 1.05) return inkOf(drawCtx, 0, 0, w, h);
  upCanvas.width = Math.round(w * k);
  upCanvas.height = Math.round(h * k);
  upCtx.imageSmoothingQuality = 'high';
  upCtx.drawImage(drawCanvas, 0, 0, w, h, 0, 0, upCanvas.width, upCanvas.height);
  return inkOf(upCtx, 0, 0, upCanvas.width, upCanvas.height);
}

/** 0 to 1: one word drawn in a font against the picture of it. Spacing is fitted, so tracked-out labels still compare. */
const wordScores = new Map<string, number>();
function wordScore(word: Word, weight: number, css: string, scale: number): number {
  const key = `${word.id}|${weight}|${css}|${scale}`;
  const hit = wordScores.get(key);
  if (hit !== undefined) return hit;
  const v = wordScoreOf(word, weight, css, word.direct ? 1 : scale);
  if (wordScores.size > 20000) wordScores.clear();
  wordScores.set(key, v);
  return v;
}

function wordScoreOf(word: Word, weight: number, css: string, k: number): number {
  // A big word is drawn at its own size and then shrunk the same way as the picture when the font has
  // optical sizes (it changes its shapes with size), so a heading drawn small still looks like itself.
  const draw = (spacing = 0) => {
    if (!word.direct) return drawnLike(word.text, weight, css, word.ink.h, k, spacing);
    if (!sizedCss.has(css)) return drawnLike(word.text, weight, css, word.ink.h, 1, spacing);
    // Past about 64 pixels the shapes barely change, and drawing bigger only costs time.
    const dh = Math.min(word.fullH, 64);
    const big = drawnLike(word.text, weight, css, dh, 1, (spacing * dh) / word.ink.h);
    return big && shrink(big, word.ink.h);
  };
  const plain = draw();
  if (!plain) return 0;
  const picW = Math.max(4, Math.round((word.ink.w / word.ink.h) * H));
  const ownW = (plain.w / plain.h) * H;
  const ratio = Math.abs(Math.log(picW / ownW));
  const pic = resample(word.ink, picW);
  let best = overlap(pic, resample(plain, picW)) * (1 - Math.min(0.6, ratio * 1.5));
  // Letters spread out (or squeezed): draw again with the spacing that makes the widths agree.
  if (ratio > 0.01 && word.text.length > 2) {
    const extra = ((word.ink.w - plain.w * (word.ink.h / plain.h)) / (word.text.length - 1));
    const spaced = draw(extra);
    if (spaced) {
      const r2 = Math.abs(Math.log(picW / ((spaced.w / spaced.h) * H)));
      // Spreading letters is common in labels; squeezing them is rarer, except in big headings.
      const squeeze = word.fullH >= 30 ? 1.2 : 2.5;
      // Capitals are often tracked out on purpose (menus, buttons, labels): up to about 0.1em of extra
      // spacing costs nothing there, so a naturally wide font does not beat the right one on width alone.
      const caps = /^[^a-z]*[A-Z][^a-z]*$/.test(word.text);
      const free = caps ? 0.14 : 0;
      const cost = extra > 0 ? Math.min(0.25, Math.max(0, extra / word.ink.h - free) * 0.6) : Math.min(0.5, (-extra / word.ink.h) * squeeze);
      best = Math.max(best, overlap(pic, resample(spaced, picW)) * (1 - cost) * (1 - Math.min(0.6, r2 * 1.5)));
    }
  }
  return best;
}

const LETTERS = encodeURIComponent('abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789$%&-');
const famCss = new Map<string, string>();
const famWeight = new Map<string, number>();
const loaded = new Map<string, Promise<string | null>>();
/** Fonts loaded with their optical sizes: only these change shape with size, so only these are drawn big. */
const sizedCss = new Set<string>();

/**
 * Loads a free font for drawing, every weight from 300 to 700 (the whole range of a
 * variable font, and its optical sizes), only the letters needed. Gives the CSS family, or null.
 */
function loadFont(family: string, plainSizes = false): Promise<string | null> {
  const key = plainSizes ? `${family}|plain` : family;
  const hit = loaded.get(key);
  if (hit) return hit;
  const p = (async () => {
    const alias = `fynder-rr-${family.replace(/[^A-Za-z0-9]/g, '')}${plainSizes ? '-p' : ''}`;
    const gf = googleFamily(family);
    const fs = fontshareFamily(family);
    let url = '';
    let axes0: [string, ...unknown[]][] = [];
    if (gf) {
      const axes = (gf.a ?? []).filter(([t]) => t === 'wght' || (t === 'opsz' && !plainSizes)).sort(([x], [y]) => (x < y ? -1 : 1));
      axes0 = axes as [string, ...unknown[]][];
      const name = gf.family.replace(/ /g, '+');
      if (axes.some(([t]) => t === 'wght')) url = `${name}:${axes.map(([t]) => t).join(',')}@${axes.map(([, lo, hi]) => `${lo}..${hi}`).join(',')}`;
      else {
        const ws = gf.w.filter((w) => !w.endsWith('i')).map(Number);
        const pick = ws.filter((w) => w >= 300 && w <= 700);
        const list = pick.length ? pick : [ws.reduce((x, y) => (Math.abs(y - 400) < Math.abs(x - 400) ? y : x), ws[0] ?? 400)];
        url = list.length === 1 && list[0] === 400 ? name : `${name}:wght@${list.join(';')}`;
      }
      url = `https://fonts.googleapis.com/css2?family=${url}&text=${LETTERS}`;
    } else if (fs?.slug) {
      const ws = (fs.w?.length ? fs.w : [400]).filter((w) => w >= 300 && w <= 700);
      url = `https://api.fontshare.com/v2/css?f[]=${fs.slug}@${(ws.length ? ws : [400]).join(',')}&display=swap`;
    } else return null;
    try {
      const css = await (await fetch(url)).text();
      const faces: FontFace[] = [];
      for (const block of css.matchAll(/@font-face\s*{([^}]*)}/g)) {
        const body = block[1];
        if (/font-style:\s*italic/.test(body)) continue;
        const src = [...body.matchAll(/url\((['"]?)([^)'"]+)\1\)\s*format\((['"]?)([a-z0-9]+)\3\)/g)].find((m) => /woff2|woff|truetype|opentype/.test(m[4]));
        if (!src) continue;
        const wt = /font-weight:\s*(\d+)(?:\s+(\d+))?/.exec(body);
        const u = src[2].startsWith('//') ? `https:${src[2]}` : src[2];
        faces.push(new FontFace(alias, `url(${u})`, { weight: wt ? (wt[2] ? `${wt[1]} ${wt[2]}` : wt[1]) : '400' }));
      }
      if (!faces.length) return null;
      await Promise.all(faces.map((f) => f.load()));
      for (const f of faces) (document.fonts as unknown as { add: (x: FontFace) => void }).add(f);
      if (axes0.some(([t]) => t === 'opsz')) sizedCss.add(`"${alias}"`);
      return `"${alias}"`;
    } catch {
      return null;
    }
  })();
  loaded.set(key, p);
  return p;
}

/**
 * Most sites load a font with optical sizes (Inter, DM Sans, Playfair Display, Merriweather, Fraunces)
 * without asking for them, so it keeps one design at every size; others let it change with size.
 * Such fonts are also drawn the first way, and each word keeps whichever looks more like it.
 */
const plainCss = new Map<string, string | null>();
async function plainVersion(family: string): Promise<string | null> {
  if (plainCss.has(family)) return plainCss.get(family)!;
  const sized = googleFamily(family)?.a?.some(([t]) => t === 'opsz');
  const c = sized ? await loadFont(family, true) : null;
  plainCss.set(family, c);
  return c;
}

/** Whether a family can be drawn as it is (installed on this computer). */
function installedCss(family: string): string | null {
  const css = `"${family.replace(/"/g, '')}"`;
  const width = (font: string) => {
    drawCtx.font = font;
    return drawCtx.measureText('mmwiIl0Oq@WAgj').width;
  };
  try {
    const generics = ['monospace', 'serif', 'sans-serif'];
    const plain = generics.map((g) => width(`400 40px ${g}`));
    // Only a fallback that measures differently can tell: two that differ are needed.
    const pairs = [[0, 1], [0, 2], [1, 2]].filter(([i, j]) => plain[i] !== plain[j]);
    if (!pairs.length) return null;
    const own = generics.map((g) => width(`400 40px ${css}, ${g}`));
    // Some systems answer any name with a default font: a name that cannot exist shows what that looks like.
    const ghost = generics.map((g) => width(`400 40px "fynder-no-such-font-41", ${g}`));
    if (own.every((w, i) => w === ghost[i])) return null;
    return pairs.every(([i, j]) => own[i] === own[j]) && own.every((w, i) => w !== plain[i] || plain.filter((p) => p === w).length < 3) ? css : null;
  } catch {
    return null;
  }
}

/**
 * Scores each candidate family (0 to 1) by drawing the clear words of `lines`
 * at each weight and comparing them with the picture. Fonts that cannot be drawn
 * are left out. Each family keeps its best weight.
 */
export async function renderScores(image: HTMLCanvasElement, lines: OcrLine[], fonts: RenderFont[], scale = 1, timeLimit = 6000): Promise<Map<string, { score: number; weight: number }>> {
  const words = wordsOf(image, lines, lines.length > 2 ? 9 : 5);
  const out = new Map<string, { score: number; weight: number }>();
  if (!words.length) {
    if ((globalThis as { fynderDebug?: boolean }).fynderDebug) console.log('RB nowords', lines.map((l) => `${l.text.slice(0, 20)}@${Math.round(l.confidence)}/${l.symbols.length}`).join(' | '));
    return out;
  }
  const stop = Date.now() + timeLimit;
  const t0 = Date.now();
  // Each word takes its own best weight: one font is often set in a bold heading and a regular body,
  // and grouped lines of one family should not be judged at a single weight.
  const perWord = new Map<string, number[]>();
  // The weight shown is the one that fits most of the words on its own.
  const single = new Map<string, { sum: number; weight: number }>();
  const bestOf = (family: string, c: string, weights: number[], start: { score: number; weight: number }) => {
    const best = perWord.get(family) ?? words.map(() => 0);
    let one = single.get(family) ?? { sum: -1, weight: start.weight };
    // A font with optical sizes is drawn both ways at first; the way that fits the words better is
    // kept for the other weights (a picture uses one of them throughout, and it halves the drawing).
    const alt = altOf.get(family);
    if (alt && !picked.has(family)) {
      const total = (cc: string) => weights.reduce((t, wt) => t + words.reduce((u, w) => u + wordScore(w, wt, cc, scale) * w.text.length, 0), 0);
      picked.set(family, total(alt) > total(c) ? alt : c);
    }
    const cc = picked.get(family) ?? c;
    for (const wt of weights) {
      let sum = 0;
      words.forEach((w, i) => {
        const sc = wordScore(w, wt, cc, scale);
        if (sc > best[i]) best[i] = sc;
        sum += sc * w.text.length;
      });
      if (sum > one.sum) one = { sum, weight: wt };
    }
    perWord.set(family, best);
    single.set(family, one);
    let s = 0, n = 0;
    words.forEach((w, i) => { s += best[i] * w.text.length; n += w.text.length; });
    return { score: n ? s / n : 0, weight: one.weight };
  };
  const css = await Promise.all(fonts.map((f) => (f.css ? Promise.resolve(f.css) : Promise.race([
    (async () => installedCss(f.family) ?? loadFont(f.family))(),
    new Promise<null>((r) => setTimeout(() => r(null), Math.max(500, stop - Date.now()))),
  ]))));
  const altOf = new Map<string, string>();
  const picked = new Map<string, string>();
  await Promise.all(fonts.map(async (f, i) => {
    if (f.css || !css[i] || !css[i]!.startsWith('"fynder-rr-')) return;
    const a = await Promise.race([plainVersion(f.family), new Promise<null>((r) => setTimeout(() => r(null), Math.max(300, stop - Date.now())))]);
    if (a) altOf.set(f.family, a);
  }));
  const t1 = Date.now();
  fonts.forEach((f, i) => {
    const c = css[i];
    if (!c) return;
    famCss.set(f.family, c);
    out.set(f.family, bestOf(f.family, c, [400, 700], { score: 0, weight: 400 }));
  });
  // The way each font is drawn (with or without optical sizes) is settled: sizes are measured with it.
  for (const [fam, cc] of picked) famCss.set(fam, cc);
  // Medium and semibold for the closest few (a heading is often 500 or 600), and medium and semibold for
  // the next few too: labels and menus are often 500, and the right font must not be lost for being
  // judged only at regular and bold.
  const order = [...out].sort((x, y) => y[1].score - x[1].score);
  for (const [fam] of order.slice(0, 8)) out.set(fam, bestOf(fam, famCss.get(fam)!, [300, 500, 600], out.get(fam)!));
  for (const [fam] of order.slice(8, 14)) out.set(fam, bestOf(fam, famCss.get(fam)!, [500, 600], out.get(fam)!));
  for (const [fam, v] of out) famWeight.set(fam, v.weight);
  if ((globalThis as { fynderDebug?: boolean }).fynderDebug) console.log('RR', `load ${t1 - t0}ms draw ${Date.now() - t1}ms`, words.map((w) => `${w.text}(${Math.round(w.ink.w)}x${Math.round(w.ink.h)})`).join(' '), '|', fonts.filter((_, i) => !css[i]).map((f) => f.family).join(',') || 'all drawn', '|', [...out].sort((x, y) => y[1].score - x[1].score).slice(0, 6).map(([k, v]) => `${k}@${v.weight}:${v.score.toFixed(3)}`).join(' '));
  return out;
}

/** [same drawings, the family people use]: a picture cannot tell them apart. */
const TWINS: [string, string][] = [['Inter Tight', 'Inter'], ['Heebo', 'Roboto'], ['Roboto Flex', 'Roboto'], ['Hubot Sans', 'Mona Sans'], ['Noto Sans', 'Open Sans'], ['Inter Display', 'Inter'], ['Geist Sans', 'Geist'], ['Fira Mono', 'Fira Code'], ['Lilex', 'IBM Plex Mono'], ['Hind Siliguri', 'Hind'], ['Hind Madurai', 'Hind'], ['Hind Vadodara', 'Hind'], ['Hind Guntur', 'Hind'], ['Lexend Deca', 'Lexend']];

/**
 * Families with the same letter drawings (Inter Tight is Inter with tighter spacing, Fira Code is Fira Mono
 * with ligatures, Lilex is IBM Plex Mono with ligatures): when both are close,
 * the one people really use is named first. Sorts the list in place and returns it.
 */
export function twinsFirst<T extends { family: string; score: number }>(list: T[]): T[] {
  for (const [twin, main] of TWINS) {
    const t = list.findIndex((m) => m.family === twin), mi = list.findIndex((m) => m.family === main);
    if (t < 0 || mi < 0 || t > mi || list[t].score - list[mi].score > 15) continue;
    // The family people use takes the twin's place and score; the twin moves just under it.
    const [tw, mn] = [list[t], list[mi]];
    list.splice(mi, 1);
    list.splice(t, 1, { ...mn, score: tw.score }, { ...tw, score: Math.max(0, tw.score - 1) });
  }
  return list;
}

/**
 * The letter matches, checked by drawing words: the best few and the common
 * fonts are drawn, and the list is re-ordered by both. Scores stay 0 to 100.
 */
export async function rerankByDrawing(image: HTMLCanvasElement, lines: OcrLine[], matches: ImageMatch[], make: (family: string, bold: boolean) => ImageMatch | null, scale = Number(image.dataset.scale) || 1): Promise<ImageMatch[]> {
  // One entry per family (its best weight in the letters).
  const top = matches.filter((m, i) => matches.findIndex((x) => x.family === m.family) === i).slice(0, 16);
  const pool: RenderFont[] = top.map((m) => ({ family: m.family, bold: m.bold, css: m.system?.css }));
  for (const f of COMMON_FONTS) if (!pool.some((p) => p.family === f)) pool.push({ family: f, bold: false });
  // A look-alike with the same letters as a better-known family brings that family along, so the one
  // people use can be named.
  for (const [twin, main] of TWINS) if (pool.some((p) => p.family === twin) && !pool.some((p) => p.family === main)) pool.push({ family: main, bold: false });
  const drawnScores = await renderScores(image, lines, pool, scale);
  if (!drawnScores.size) { if ((globalThis as { fynderDebug?: boolean }).fynderDebug) console.log('RB none'); return matches; }
  const best = Math.max(...[...drawnScores.values()].map((v) => v.score));
  if (best < 0.35) { if ((globalThis as { fynderDebug?: boolean }).fynderDebug) console.log('RB low', best); return matches; }
  // Only a fair contest: when the letters' best fonts could not be drawn (no network), keep their order.
  if (top.slice(0, 3).filter((m) => drawnScores.has(m.family)).length < Math.min(2, top.length)) {
    if ((globalThis as { fynderDebug?: boolean }).fynderDebug) console.log('RB unfair', top.slice(0, 3).map((m) => `${m.family}:${drawnScores.has(m.family)}`).join(' '));
    return matches;
  }
  const scored: ImageMatch[] = [];
  const exact = new Map<ImageMatch, number>();
  for (const p of pool) {
    const d = drawnScores.get(p.family);
    if (!d) continue;
    const found = top.find((x) => x.family === p.family);
    const m = found ?? make(p.family, d.weight >= 600);
    if (!m) continue;
    // Drawn words carry most of the weight; the letters add to the fonts they found, never take away.
    // Drawn words decide; close letters add a little, and weak or missing letters never take away.
    const v = d.score * 0.95 + (found ? Math.max(0, found.score / 100 - 0.6) * 0.15 : 0);
    // 0.35 or less is nothing like it, 0.85 and up a word-for-word match. The exact value (which can
    // pass 100) orders the list, so two fonts that both show 100% keep their true order.
    const e = ((v - 0.35) / 0.5) * 100;
    const sm = { ...m, bold: d.weight >= 600, weight: d.weight, score: Math.round(Math.max(0, Math.min(100, e))), reason: `${m.reason} Words drawn in it match the picture.`.trim() };
    exact.set(sm, e);
    scored.push(sm);
  }
  // Close letter matches that could not be drawn stay in, a little lower.
  for (const m of top) if (!drawnScores.has(m.family)) scored.push({ ...m, score: Math.round(m.score * 0.7) });
  const used = (f: string) => googleFamily(f)?.p;
  // Near ties go to the fonts far more sites use: a small head start for the 150 and 400 most used
  // Google fonts, so Geist Mono beats a rare look-alike a few points ahead. A clearly better match still wins.
  // The order changes, the shown scores stay highest first.
  // Fontshare's fonts (Satoshi, General Sans) are as widely used as the top Google ones, so they get a
  // head start too; rare fonts from anywhere get none.
  const head = (f: string) => { const u = used(f); return u == null ? (fontshareFamily(f) ? 4 : 0) : u < 150 ? 5 : u < 400 ? 2 : 0; };
  const scores = scored.map((m) => m.score).sort((a, b) => b - a);
  const ex = (m: ImageMatch) => exact.get(m) ?? m.score;
  scored.sort((x, y) => ex(y) + head(y.family) - (ex(x) + head(x.family)) || (used(x.family) ?? 9999) - (used(y.family) ?? 9999));
  scored.forEach((m, i) => { m.score = scores[i]; });
  twinsFirst(scored);
  if ((globalThis as { fynderDebug?: boolean }).fynderDebug) console.log('RS', scored.slice(0, 6).map((m) => `${m.family}:${m.score}`).join(' '));
  const seen = new Set<string>();
  return [...scored, ...matches].filter((m) => (seen.has(m.family) ? false : (seen.add(m.family), true)));
}

/**
 * The font size (in the picture's own pixels) of these lines in a font already
 * drawn by renderScores: the size at which its words are as tall as in the picture.
 */
export function drawnSize(image: HTMLCanvasElement, lines: OcrLine[], family: string, bold: boolean, scale = Number(image.dataset.scale) || 1): number | null {
  const css = famCss.get(family);
  if (!css) return null;
  const wt = famWeight.get(family) ?? (bold ? 700 : 400);
  const all = wordsOf(image, lines, 9);
  // The size of the words, not of a big number beside them.
  const ws = all.some((w) => w.text.length >= 3) ? all.filter((w) => w.text.length >= 3) : all;
  const sizes = ws.map((w) => {
    const big = drawn(w.text, `${wt} 64px ${css}`);
    return big ? (64 * w.fullH) / big.h / scale : 0;
  }).filter((n) => n > 0).sort((a, b) => a - b);
  return sizes.length ? sizes[Math.floor(sizes.length / 2)] : null;
}
