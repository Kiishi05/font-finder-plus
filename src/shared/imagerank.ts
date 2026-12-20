// Final order of image matches, shared by the panel and the accuracy test:
// leave out families made first for another alphabet (they borrow their Latin
// letters from other fonts), and on a tie put the better known family first.
import { googleFamily } from './catalog';

export interface Ranked { family: string; total: number; onPage?: boolean; system?: boolean }

const skip = (family: string) => {
  const gf = googleFamily(family);
  // Little-used families made first for another alphabet often borrow their Latin letters.
  // Barcodes, redaction and line fonts are not lettering anyone sets text in.
  return (!!gf?.ps && (gf.p ?? 9999) > 300) || /\b(Symbols|Math|Emoji|Music)\b/.test(family) || /Barcode|Redacted|^Flow (Block|Circular|Rounded)$|Wavefont|Linefont|^Blank/.test(family);
};

/** Shown score, 0 to 100. Raw similarity runs from about 0.75 (unrelated) to 1 (same font). */
export const shownScore = (total: number) => Math.round(Math.max(0, Math.min(1, (total - 0.75) / 0.23)) * 100);

const TIE = 0.0025;
/** About 4 points of the shown score. */
const SYSTEM_LIFT = 0.009;

export function orderImageMatches<T extends Ranked>(list: T[], limit: number): T[] {
  // A font built into this computer wins a near tie: a screenshot of this computer is set in it
  // (SF Pro over Miranda Sans for a Mac Finder window).
  // The lift is part of the score shown: the browser draws these fonts a little differently from a
  // screenshot (smoothing, hinting), so their raw score runs low by about this much.
  list = list.map((r) => (r.system ? { ...r, total: r.total + SYSTEM_LIFT } : r));
  const lift = (r: T) => r.total;
  const sorted = list.filter((r) => r.onPage || r.system || !skip(r.family)).sort((a, b) => lift(b) - lift(a));
  // Near ties (the same drawings, e.g. Inter and Inter Tight): the better known family first.
  const out: T[] = [];
  for (let i = 0; i < sorted.length; ) {
    let j = i + 1;
    while (j < sorted.length && lift(sorted[i]) - lift(sorted[j]) < TIE) j++;
    out.push(...sorted.slice(i, j).sort((a, b) => (googleFamily(a.family)?.p ?? 9999) - (googleFamily(b.family)?.p ?? 9999)));
    i = j;
  }
  // The order always follows the score people see: a font shown at 89% never sits under one at 87%.
  // The tie rules above only decide between fonts that show the same score.
  const shown = (r: T) => shownScore(r.total);
  return out.map((r, k) => ({ r, k })).sort((a, b) => shown(b.r) - shown(a.r) || a.k - b.k).map((x) => x.r).slice(0, limit);
}

export type Verdict = 'exact' | 'close' | 'unlikely';

/**
 * How sure an image match is. Set from tests/image-bench.mjs: matches labelled
 * "exact" this way were right every time in that test (50 fonts, 3 qualities).
 */
export function imageVerdict(scores: number[], letters: number): Verdict {
  const [a = 0, b = 0] = scores;
  if (letters < 4 || a < 45) return 'unlikely';
  // Short text (a single word) can look like many fonts: never call it the exact font.
  if (letters < 12) return 'close';
  if (a >= 80 || (a >= 70 && a - b >= 8)) return 'exact';
  return 'close';
}
