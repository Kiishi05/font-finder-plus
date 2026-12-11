// Fonts in a picture, inside Figma: the same reader and matcher as the extension, run
// in the plugin window from files bundled into it (nothing is downloaded or uploaded).
import { googleFamily } from '../../src/shared/catalog';
import { freeFont } from '../../src/shared/freecatalog';
import { imageVerdict, type Verdict } from '../../src/shared/imagerank';
import { averaged, blockSize, blocksFor, sameFontGroups } from '../../src/sidepanel/lib/fontgroups';
import { NO_EDIT, cutGlyphs, enlarge, finish, looksInverted, scaleLine } from '../../src/sidepanel/lib/imageprep';
import { matchGlyphs, setMatcherSource, type ImageMatch } from '../../src/sidepanel/lib/matcher';
import { recognize, setOcrSource, type OcrLine } from '../../src/sidepanel/lib/ocr';
import { splitSamples } from '../../src/sidepanel/lib/segments';

export interface PicFont {
  /** Closest fonts, best first (Google Fonts or Fontshare). */
  matches: { family: string; score: number; bold: boolean }[];
  verdict: Verdict;
  /** Text size in the picture's own pixels (about). */
  size: number;
  /** The lines set in this font, top to bottom, with their boxes in the picture's pixels. */
  lines: { text: string; x: number; y: number; w: number; h: number }[];
  /** A crop of its first line, as a data URL. */
  crop: string;
}
export interface PicResult { width: number; height: number; lines: number; fonts: PicFont[] }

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

/** A picture's bytes as a canvas, at most 2400px on its long side. */
async function canvasOf(bytes: Uint8Array): Promise<HTMLCanvasElement> {
  const bmp = await createImageBitmap(new Blob([bytes]));
  const k = Math.min(1, 2400 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(bmp.width * k));
  c.height = Math.max(1, Math.round(bmp.height * k));
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  return c;
}

function cropOf(src: HTMLCanvasElement, b: { x: number; y: number; w: number; h: number }): string {
  const pad = Math.round(b.h * 0.25);
  const x = Math.max(0, b.x - pad), y = Math.max(0, b.y - pad);
  const w = Math.min(src.width - x, b.w + pad * 2), h = Math.min(src.height - y, b.h + pad * 2);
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
  if (typical && typical < 16 && img.width * img.height * 4 < 30e6) {
    img = enlarge(img, 2);
    lines = lines.map((l) => scaleLine(l, 2));
    k *= 2;
  }
  const blocks = blocksFor(lines);
  step(1, `${lines.length} ${lines.length === 1 ? 'line' : 'lines'}`);
  const lists: ImageMatch[][] = [];
  for (let i = 0; i < blocks.length; i++) {
    const glyphs = cutGlyphs(img, blocks[i].lines, {});
    lists.push(glyphs.length >= 2 ? await matchGlyphs(glyphs, 80).catch(() => []) : []);
    step(2, `${i + 1} of ${blocks.length}`, (i + 1) / blocks.length);
  }
  const groups = sameFontGroups(lists, blocks.map(() => false)).filter((g) => g.some((i) => lists[i]?.length));
  const fonts: PicFont[] = [];
  for (const g of groups) {
    let all = lists[g[0]];
    let letters = cutGlyphs(img, blocks[g[0]].lines, {}).length;
    if (g.length > 1) {
      const glyphs = cutGlyphs(img, g.flatMap((i) => blocks[i].lines), {});
      letters = glyphs.length;
      const sizes = g.map((i) => blockSize(blocks[i]));
      const mixed = Math.max(...sizes) / Math.max(1, Math.min(...sizes)) > 1.3;
      all = mixed ? averaged(g.map((i) => lists[i] ?? [])) : await matchGlyphs(glyphs, 80).catch(() => all);
    }
    const top = all.slice(0, 4);
    if (!top.length) continue;
    const ls = g.flatMap((i) => blocks[i].lines.map((l) => l.line)).sort((a, b) => a.bbox.y0 - b.bbox.y0 || a.bbox.x0 - b.bbox.x0);
    const box = (l: OcrLine) => ({ text: l.text, x: Math.round(l.bbox.x0 / k), y: Math.round(l.bbox.y0 / k), w: Math.round((l.bbox.x1 - l.bbox.x0) / k), h: Math.round((l.bbox.y1 - l.bbox.y0) / k) });
    // Lowercase letters without ascenders are about half the font size in most fonts.
    const size = Math.round(Math.max(...g.map((i) => blockSize(blocks[i]))) / 0.52 / k);
    fonts.push({ matches: top.map((m) => ({ family: m.family, score: m.score, bold: m.bold })), verdict: imageVerdict(top.map((m) => m.score), letters), size, lines: ls.map(box), crop: cropOf(original, box(ls[0])) });
  }
  fonts.sort((a, b) => b.size - a.size);
  step(3, `${fonts.length} ${fonts.length === 1 ? 'font' : 'fonts'}`);
  return { width: original.width, height: original.height, lines: lines.length, fonts };
}

/** Free to use (Google Fonts or Fontshare): every font the matcher knows is. */
export const isFree = (family: string) => !!googleFamily(family) || !!freeFont(family);
