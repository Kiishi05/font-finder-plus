// Splits lines read from an image into separate samples. Text recognition
// often joins things that are not one piece of text: two columns on the same
// row ("Helvetica Neue      Inter"), or two names in a list set side by side
// ("Instrument Serif Tusker Grotesk"). Each sample is matched on its own.
import { splitNames } from './fontnames';
import type { OcrLine, OcrSymbol } from './ocr';

const LETTER = /[\p{L}0-9]/u;

/** Words of a line, as runs of its letters. */
function wordsOf(l: OcrLine): OcrSymbol[][] {
  const out: OcrSymbol[][] = [];
  for (const s of l.symbols) {
    if (s.wordStart || !out.length) out.push([]);
    out[out.length - 1].push(s);
  }
  return out.filter((w) => w.some((s) => LETTER.test(s.text)));
}

function lineFrom(base: OcrLine, words: OcrSymbol[][]): OcrLine {
  const symbols = words.flat();
  const box = {
    x0: Math.min(...symbols.map((s) => s.bbox.x0)),
    y0: Math.min(...symbols.map((s) => s.bbox.y0)),
    x1: Math.max(...symbols.map((s) => s.bbox.x1)),
    y1: Math.max(...symbols.map((s) => s.bbox.y1)),
  };
  return {
    text: words.map((w) => w.map((s) => s.text).join('')).join(' '),
    confidence: symbols.reduce((a, s) => a + s.confidence, 0) / symbols.length,
    bbox: box,
    // A piece of a longer line keeps its own baseline: the line's may sit under other text (a bigger title beside it).
    baseline: words.flat().length === base.symbols.length ? base.baseline : null,
    symbols,
  };
}

/** Typical letter height of a line, for judging gaps. */
function letterHeight(l: OcrLine): number {
  const hs = l.symbols.filter((s) => LETTER.test(s.text)).map((s) => s.bbox.y1 - s.bbox.y0).sort((a, b) => a - b);
  return hs.length ? hs[Math.floor(hs.length / 2)] : l.bbox.y1 - l.bbox.y0;
}

/** Height of a word's small letters without ascenders (x, a, e...), or its capitals and ascenders when it has none. */
function wordSize(w: OcrSymbol[]): { x: number; cap: number } {
  const med = (v: number[]) => (v.length ? [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)] : 0);
  const x = med(w.filter((s) => /^[acemnorsuvwxz]$/.test(s.text)).map((s) => s.bbox.y1 - s.bbox.y0));
  const cap = med(w.filter((s) => /^[A-Zbdfhklt0-9]$/.test(s.text)).map((s) => s.bbox.y1 - s.bbox.y0));
  return { x, cap };
}

/** Whether two neighbouring words are set at clearly different sizes (a title beside a label). */
function differentSize(a: OcrSymbol[], b: OcrSymbol[]): boolean {
  const sa = wordSize(a), sb = wordSize(b);
  const r = (p: number, q: number) => (p && q ? Math.max(p, q) / Math.min(p, q) : 1);
  return r(sa.x, sb.x) > 1.22 || r(sa.cap, sb.cap) > 1.22;
}

/**
 * Cuts a line where words are much further apart than word spaces (separate columns, a sidebar
 * beside a window) or where the text size changes. A word space is about half a letter's height,
 * so a gap of one and a half letters is a new column even on a line of two words.
 */
function byGaps(l: OcrLine): OcrSymbol[][][] {
  const words = wordsOf(l);
  if (words.length < 2) return [words];
  const h = letterHeight(l);
  const gaps = words.slice(1).map((w, i) => w[0].bbox.x0 - words[i][words[i].length - 1].bbox.x1);
  const typical = Math.min([...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 2)], h * 0.7);
  const out: OcrSymbol[][][] = [[words[0]]];
  gaps.forEach((g, i) => {
    if (g > Math.max(h * 1.5, typical * 2.5) || (g > h * 0.6 && differentSize(words[i], words[i + 1]))) out.push([]);
    out[out.length - 1].push(words[i + 1]);
  });
  return out;
}

const SHORT_WORDS = /^(a|A|I|an|An|as|at|be|by|do|go|he|if|in|is|it|me|my|no|of|on|or|so|to|up|us|we|Hi|OK|AI|UK|US|TV)$/;
/**
 * Icons in a screenshot (a folder, a bin, a tick) are read as stray letters: "m", "B", "®m", "O".
 * A word of one or two marks that is not a real short word, or a mark taller than the letters
 * around it, is left out so its shape never counts as a letter.
 */
function dropIcons(words: OcrSymbol[][]): OcrSymbol[][] {
  if (words.length < 2) return words;
  const caps = words.map((w) => wordSize(w).cap).filter(Boolean).sort((a, b) => a - b);
  const cap = caps[Math.floor(caps.length / 2)] ?? 0;
  return words.filter((w, k) => {
    const text = w.map((s) => s.text).join('');
    const tall = cap > 0 && w.every((s) => s.bbox.y1 - s.bbox.y0 > cap * 1.3);
    const lowConf = w.some((s) => s.confidence < 75);
    const edge = k === 0 || k === words.length - 1;
    if (tall) return false;
    if (text.length <= 2 && !/^\d+$/.test(text) && !SHORT_WORDS.test(text) && (edge || lowConf)) return false;
    if (/[®©™]/.test(text) && text.length <= 3) return false;
    return true;
  });
}

/** The lines as separate samples (columns split apart, runs of names split into names). */
export function splitSamples(lines: OcrLine[]): OcrLine[] {
  const out: OcrLine[] = [];
  for (const l of lines) {
    for (const raw of byGaps(l)) {
      const part = dropIcons(raw);
      if (!part.length) continue;
      // A lone icon read as a letter or two ("m", "B") is not text.
      const only = part.length === 1 ? part[0].map((s) => s.text).join('') : '';
      if (only && only.length <= 2 && !SHORT_WORDS.test(only) && !/^\d+$/.test(only)) continue;
      const texts = part.map((w) => w.map((s) => s.text).join('').replace(/[^\p{L}0-9'’&.-]+$/u, ''));
      const names = part.length >= 2 ? splitNames(texts) : null;
      if (names) for (const [a, b] of names) out.push(lineFrom(l, part.slice(a, b)));
      else out.push(lineFrom(l, part));
    }
  }
  return out;
}
