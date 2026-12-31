// Fonts in a picture, inside Figma: the same reader and matcher as the extension, run
// in the plugin window from files bundled into it (nothing is downloaded or uploaded).
import { googleFamily } from '../../src/shared/catalog';
import { freeFont } from '../../src/shared/freecatalog';
import { imageVerdict, type Verdict } from '../../src/shared/imagerank';
import { averaged, blockSize, blocksFor, sameFontGroups, settleWeak } from '../../src/sidepanel/lib/fontgroups';
import { drawnSize, rerankByDrawing, setPictureLines, twinsFirst } from '../../src/sidepanel/lib/renderrank';
import { NO_EDIT, cutGlyphs, enlarge, finish, looksInverted, readingSize, scaleLine } from '../../src/sidepanel/lib/imageprep';
import { matchGlyphs, setMatcherSource, type ImageMatch } from '../../src/sidepanel/lib/matcher';
import { recognize, setOcrSource, type OcrLine } from '../../src/sidepanel/lib/ocr';
import { splitSamples } from '../../src/sidepanel/lib/segments';

export interface PicFont {
  /** Closest fonts, best first (Google Fonts or Fontshare). */
  matches: { family: string; score: number; bold: boolean; weight?: number }[];
  verdict: Verdict;
  /** Only a word or two to go on, so the closest fonts are all likely. */
  few?: boolean;
  /** Text size in the picture's own pixels (about). */
  size: number;
  /** The lines set in this font, top to bottom, with their boxes in the picture's pixels. */
  lines: PicBox[];
  /** A crop of its longest line, as a data URL. */
  crop: string;
}
export interface PicBox { text: string; x: number; y: number; w: number; h: number; /** Ink colour, #RRGGBB. */ color?: string }
export interface PicResult {
  width: number; height: number; lines: number; fonts: PicFont[];
  /** The picture's background colour, #RRGGBB. */
  bg: string;
  /** Lines read but in no matched font (big numbers, very short words), for Copy as editable text. */
  others: PicBox[];
}

const el = (id: string) => document.getElementById(id)?.textContent ?? '';
const bytesOf = (b64: string) => Uint8Array.from(atob(b64.trim()), (c) => c.charCodeAt(0));
const urlOf = (parts: BlobPart[], type: string) => URL.createObjectURL(new Blob(parts, { type }));

let ready = false;
/** Point the reader and the matcher at the files inlined in ui.html (on first use: they are large). */
function setUp() {
  if (ready) return;
  ready = true;
  const core = urlOf([el('ffp-ocr-core')], 'text/javascript');
  const lang = urlOf([bytesOf(el('ffp-ocr-lang'))], 'application/gzip');
  // The reader fetches "<langPath>/eng.traineddata.gz": inside its worker, that address (which never goes out) is answered from memory.
  const prelude = `(()=>{const f=self.fetch.bind(self);self.fetch=(u,o)=>String(u).startsWith('https://ffp.invalid/lang/')?f(${JSON.stringify(lang)}):f(u,o);})();
`;
  const worker = urlOf([prelude, el('ffp-ocr-worker')], 'text/javascript');
  // The reader picks its core by file name; "#core.js" tells it this blob is the file itself.
  setOcrSource(() => ({ workerPath: worker, corePath: `${core}#core.js`, langPath: 'https://ffp.invalid/lang' }));
  const index = urlOf([bytesOf(el('ffp-glyph-index'))], 'application/gzip');
  const extra = urlOf([bytesOf(el('ffp-fontshare-index'))], 'application/gzip');
  const mw = urlOf([el('ffp-match-worker')], 'text/javascript');
  setMatcherSource({ worker: () => new Worker(mw), indexUrl: index, extraIndexUrl: extra });
}

/** A picture's bytes as a canvas, at most 4000px on its long side (small labels stay readable). */
async function canvasOf(bytes: Uint8Array): Promise<HTMLCanvasElement> {
  const bmp = await createImageBitmap(new Blob([bytes]));
  const k = Math.min(1, 4000 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(bmp.width * k));
  c.height = Math.max(1, Math.round(bmp.height * k));
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  return c;
}

const hex = (r: number, g: number, b: number) => '#' + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('').toUpperCase();

/** The most common colour along the picture's edges: its background. */
function edgeColour(px: ImageData): [number, number, number] {
  const { width: w, height: h, data } = px;
  const counts = new Map<number, { n: number; r: number; g: number; b: number }>();
  const add = (x: number, y: number) => {
    const i = (y * w + x) * 4;
    const key = ((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4);
    const c = counts.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
    c.n++; c.r += data[i]; c.g += data[i + 1]; c.b += data[i + 2];
    counts.set(key, c);
  };
  const step = Math.max(1, Math.round((w + h) / 400));
  for (let x = 0; x < w; x += step) { add(x, 0); add(x, h - 1); }
  for (let y = 0; y < h; y += step) { add(0, y); add(w - 1, y); }
  const top = [...counts.values()].sort((a, b) => b.n - a.n)[0];
  return top ? [top.r / top.n, top.g / top.n, top.b / top.n] : [255, 255, 255];
}

/** A line's ink: the pixels in its box that differ most from the background, averaged. */
function inkOf(px: ImageData, b: { x: number; y: number; w: number; h: number }, bg: [number, number, number]): string {
  const { width: w, height: h, data } = px;
  const found: [number, number, number, number][] = [];
  const x0 = Math.max(0, b.x), y0 = Math.max(0, b.y), x1 = Math.min(w, b.x + b.w), y1 = Math.min(h, b.y + b.h);
  const step = Math.max(1, Math.round(Math.sqrt(((x1 - x0) * (y1 - y0)) / 4000)));
  for (let y = y0; y < y1; y += step) {
    for (let x = x0; x < x1; x += step) {
      const i = (y * w + x) * 4;
      const d = Math.abs(data[i] - bg[0]) + Math.abs(data[i + 1] - bg[1]) + Math.abs(data[i + 2] - bg[2]);
      found.push([d, data[i], data[i + 1], data[i + 2]]);
    }
  }
  if (!found.length) return '#171717';
  found.sort((a, b2) => b2[0] - a[0]);
  const top = found.slice(0, Math.max(1, Math.round(found.length * 0.08)));
  if (top[0][0] < 40) return '#171717';
  return hex(...([1, 2, 3].map((k) => top.reduce((s2, p) => s2 + p[k], 0) / top.length) as [number, number, number]));
}

function cropOf(src: HTMLCanvasElement, b: { x: number; y: number; w: number; h: number }): string {
  // A little room around the words, less above and below so the next line stays out.
  // A long line is cut to its first words, so they stay big enough to read.
  const pad = Math.round(b.h * 0.25), padY = Math.round(b.h * 0.12);
  const x = Math.max(0, b.x - pad), y = Math.max(0, b.y - padY);
  const w = Math.min(src.width - x, b.w + pad * 2, b.h * 14), h = Math.min(src.height - y, b.h + padY * 2);
  const k = Math.min(2, 128 / Math.max(1, h), 560 / Math.max(1, w));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * k));
  c.height = Math.max(1, Math.round(h * k));
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, x, y, w, h, 0, 0, c.width, c.height);
  return c.toDataURL('image/png');
}

/**
 * Read the picture and match each text style in it. `step` reports 0 (finding lines),
 * 1 (reading letters), 2 (matching) and 3 (done), with a count.
 */
export async function readPicture(bytes: Uint8Array, step: (i: number, n: string, p?: number) => void): Promise<PicResult> {
  setUp();
  const original = await canvasOf(bytes);
  // Grey, light text turned dark, and small pictures enlarged: what the extension reads too.
  let img = finish(original, { ...NO_EDIT, invert: looksInverted(finish(original, NO_EDIT)) });
  let k = img.width / original.width;
  step(0, '', 0);
  let lines: OcrLine[] = splitSamples(await recognize(img, (p) => step(0, '', p)));
  const heights = lines.map((l) => l.bbox.y1 - l.bbox.y0).sort((a, b) => a - b);
  const typical = heights[Math.floor(heights.length / 2)] ?? 0;
  if (typical && (typical < 16 || readingSize(lines) < 24) && img.width * img.height * 4 < 30e6) {
    img = enlarge(img, 2);
    lines = lines.map((l) => scaleLine(l, 2));
    k *= 2;
  }
  setPictureLines(img, lines);
  const blocks = blocksFor(lines);
  step(1, `${lines.length} ${lines.length === 1 ? 'line' : 'lines'}`);
  const lists: ImageMatch[][] = [];
  for (let i = 0; i < blocks.length; i++) {
    const glyphs = cutGlyphs(img, blocks[i].lines, {});
    const raw = glyphs.length >= 2 ? await matchGlyphs(glyphs, glyphs.length < 4 ? 600 : 80).catch(() => []) : [];
    // Whole words drawn in the likely fonts (and the common ones) and compared with the picture.
    lists.push(raw.length ? await rerankByDrawing(img, blocks[i].lines.map((l) => l.line), raw, blank).catch(() => raw) : raw);
    step(2, `${i + 1} of ${blocks.length}`, (i + 1) / blocks.length);
  }
  const allGroups = settleWeak(sameFontGroups(lists, blocks.map(() => false), blocks.map((b) => b.text.replace(/\W/g, '').length)), lists, blocks.map((b) => b.text.replace(/\W/g, '').length), blocks.map(() => false), blocks.map((b) => b.text.trim().split(/\s+/).filter((w) => /[A-Za-z]{2}/.test(w)).length)).groups;
  const groups = allGroups.filter((g) => g.some((i) => lists[i]?.length));
  const px = original.getContext('2d')!.getImageData(0, 0, original.width, original.height);
  const bgRgb = edgeColour(px);
  const fonts: PicFont[] = [];
  for (const g of groups) {
    let all = lists[g[0]];
    let letters = cutGlyphs(img, blocks[g[0]].lines, {}).length;
    if (g.length > 1) {
      const glyphs = cutGlyphs(img, g.flatMap((i) => blocks[i].lines), {});
      letters = glyphs.length;
      const sizes = g.map((i) => blockSize(blocks[i]));
      const mixed = Math.max(...sizes) / Math.max(1, Math.min(...sizes)) > 1.3;
      all = mixed ? averaged(g.map((i) => lists[i] ?? []), g.map((i) => blocks[i].text.replace(/\W/g, '').length)) : await matchGlyphs(glyphs, 80).catch(() => all);
    }
    // Whole words drawn in the likely fonts (and the common ones) and compared with the picture.
    if (g.length > 1) {
      // The fonts each line matched best on its own are always in the running for the whole group.
      const own = g.flatMap((i) => (lists[i] ?? []).slice(0, 4)).filter((m, k, a) => a.findIndex((x) => x.family === m.family) === k && !all.slice(0, 8).some((x) => x.family === m.family));
      all = [...all.slice(0, 8), ...own.map((m) => ({ ...m, score: 0 })), ...all.slice(8).filter((x) => !own.some((m) => m.family === x.family))];
    }
    if (g.length > 1) all = await rerankByDrawing(img, g.flatMap((i) => blocks[i].lines.map((l) => l.line)), all, blank).catch(() => all);
    all = twinsFirst([...all]);
    if ((globalThis as { fynderDebug?: boolean }).fynderDebug) console.log('DBG', blocks[g[0]].text.slice(0, 30), '|', all.slice(0, 8).map((m) => `${m.family}:${m.score}${m.bold ? 'b' : ''}`).join(', '));
    // Only real look-alikes: the best, then others over 30% and within 5 points of it.
    // A word or two can look like many fonts: then the others within 15 points are offered too.
    const near = letters < 12 ? 15 : 5;
    const top = all.filter((m, k) => k === 0 || (m.score >= 30 && m.score >= all[0].score - near)).slice(0, 4);
    // Nothing drew close enough to name a font: say so rather than show a font at 0%.
    if (!top.length || top[0].score < 25) continue;
    const ls = g.flatMap((i) => blocks[i].lines.map((l) => l.line)).sort((a, b) => a.bbox.y0 - b.bbox.y0 || a.bbox.x0 - b.bbox.x0);
    const box = (l: OcrLine) => boxOf(l, k, px, bgRgb);
    // Lowercase letters without ascenders are about half the font size in most fonts.
    const size = Math.round(drawnSize(img, g.flatMap((i) => blocks[i].lines.map((l) => l.line)), top[0].family, top[0].bold) ?? Math.max(...g.map((i) => blockSize(blocks[i]))) / 0.52 / k);
    // A word or two is never a sure match: its score stops at 80%.
    const cap = (n: number) => (letters < 12 ? Math.min(80, n) : n);
    fonts.push({ matches: top.map((m) => ({ family: m.family, score: cap(m.score), bold: m.bold, weight: m.weight })), verdict: imageVerdict(top.map((m) => m.score), letters), few: letters < 12, size, lines: ls.map(box), crop: cropOf(original, box(ls.reduce((a, b) => (b.text.trim().length > a.text.trim().length ? b : a)))) });
  }
  // Two results naming the same family (a bold header row and the list under it) are one font.
  for (let a = 0; a < fonts.length; a++) {
    for (let b = fonts.length - 1; b > a; b--) {
      if (fonts[a].matches[0]?.family !== fonts[b].matches[0]?.family) continue;
      const [big, small] = fonts[a].lines.length >= fonts[b].lines.length ? [fonts[a], fonts[b]] : [fonts[b], fonts[a]];
      fonts[a] = { ...big, size: Math.max(big.size, small.size), lines: [...big.lines, ...small.lines].sort((x, y) => x.y - y.y || x.x - y.x) };
      fonts.splice(b, 1);
    }
  }
  fonts.sort((a, b) => b.size - a.size);
  // Lines in no matched font still belong in the editable copy.
  const used = new Set(groups.flat());
  const others = blocks.flatMap((bl, i) => (used.has(i) ? [] : bl.lines.map((l) => boxOf(l.line, k, px, bgRgb)))).filter((b) => b.text.trim());
  step(3, `${fonts.length} ${fonts.length === 1 ? 'font' : 'fonts'}`);
  return { width: original.width, height: original.height, lines: lines.length, fonts, bg: hex(...bgRgb), others };
}

const blank = (family: string, bold: boolean): ImageMatch => ({ family, bold, score: 0, reason: '', best: [], missing: 0, onPage: false });

function boxOf(l: OcrLine, k: number, px: ImageData, bg: [number, number, number]): PicBox {
  const b = { text: l.text, x: Math.round(l.bbox.x0 / k), y: Math.round(l.bbox.y0 / k), w: Math.round((l.bbox.x1 - l.bbox.x0) / k), h: Math.round((l.bbox.y1 - l.bbox.y0) / k) };
  return { ...b, color: inkOf(px, b, bg) };
}

/** Free to use (Google Fonts or Fontshare): every font the matcher knows is. */
export const isFree = (family: string) => !!googleFamily(family) || !!freeFont(family);
