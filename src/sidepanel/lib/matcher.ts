import indexJson from '../../shared/data/glyph-index.json';
import fsShapes from '../../shared/data/fontshare-shapes.json';
import type { QueryGlyph } from './imageprep';
import type { PrintQuery } from '../../shared/glyphprint';
import { orderImageMatches } from '../../shared/imagerank';

const gfMeta = indexJson as unknown as { generated: string; families: string[]; weights: number[] };
const fsMeta = (fsShapes as unknown as { index: { families: string[]; weights: number[] } }).index;
// Google Fonts, then Fontshare (its letter prints are appended to the index in the worker).
const meta = { families: [...gfMeta.families, ...fsMeta.families], weights: [...gfMeta.weights, ...fsMeta.weights] };
export const INDEX_COUNT = meta.families.length;

export interface ImageMatch {
  family: string;
  bold: boolean;
  /** 0 to 100. */
  score: number;
  reason: string;
  /** Letters that matched best and worst. */
  best: string[];
  missing: number;
  /** A font the page itself uses (not from Google Fonts). */
  onPage: boolean;
}

export interface PageFontFile { family: string; regular: ArrayBuffer | null; bold: ArrayBuffer | null }

let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, (r: { ok: boolean; results?: RawResult[]; error?: string }) => void>();
interface RawResult { family: string; bold: boolean; total: number; perChar: number[]; heights: number; missing: number; onPage: boolean }

/** Where the matcher's worker and letter index come from (the Figma plugin hands in its own). */
export interface MatcherSource { worker: () => Worker; indexUrl: string; extraIndexUrl: string }
let source: MatcherSource | null = null;
export const setMatcherSource = (s: MatcherSource) => (source = s);
const indexUrl = () => source?.indexUrl ?? chrome.runtime.getURL('data/glyph-index.bin.gz');
const extraIndexUrl = () => source?.extraIndexUrl ?? chrome.runtime.getURL('data/fontshare-index.bin.gz');

function getWorker() {
  if (worker) return worker;
  worker = source ? source.worker() : new Worker(new URL('../../workers/match.worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (e) => {
    const cb = pending.get(e.data.id);
    if (cb) {
      pending.delete(e.data.id);
      cb(e.data);
    }
  };
  return worker;
}

/** The closest Google Fonts families for letters cut from an image. */
export function matchGlyphs(glyphs: QueryGlyph[], limit = 10, extra: PageFontFile[] = []): Promise<ImageMatch[]> {
  const id = ++seq;
  return new Promise((resolve, reject) => {
    pending.set(id, (r) => {
      if (!r.ok || !r.results) return reject(new Error(r.error ?? 'Matching failed.'));
      resolve(
        orderImageMatches(r.results, limit).map((x) => {
          const ranked = glyphs.map((g, i) => [g.char, x.perChar[i]] as const).sort((a, b) => b[1] - a[1]);
          const best = [...new Set(ranked.slice(0, 3).map(([c]) => c))];
          const parts = [`Closest letters: ${best.join(', ')}.`];
          if (x.heights > 0.8) parts.push('Letter heights match.');
          if (x.bold) parts.push('Matched its Bold.');
          if (x.missing) parts.push(`${x.missing} of your letters are not in this font.`);
          // Raw similarity runs from about 0.75 (unrelated) to 1 (same font); shown on a 0 to 100 scale.
          const score = Math.round(Math.max(0, Math.min(1, (x.total - 0.75) / 0.23)) * 100);
          if (x.onPage) parts.unshift('A font this page uses.');
          return { family: x.family, bold: x.bold, score, reason: parts.join(' '), best, missing: x.missing, onPage: x.onPage };
        }),
      );
    });
    getWorker().postMessage({
      id,
      type: 'match',
      indexUrl: indexUrl(),
      extraIndexUrl: extraIndexUrl(),
      families: meta.families,
      weights: meta.weights,
      glyphs: glyphs.map((g) => ({ ci: g.ci, bits: g.bits, aspect: g.aspect, h: g.h, bottom: g.bottom })),
      // A few more than needed: families made for other alphabets are left out afterwards.
      limit: limit + 40,
      extra,
    });
  });
}

/**
 * How much each Google Fonts family looks like a font, from its letters'
 * shapes (0 to 100). The font is given as its file, or as prints of its
 * letters drawn by the browser.
 */
export function lookalikeScores(src: { file?: ArrayBuffer; prints?: PrintQuery[] }): Promise<Map<string, number>> {
  const id = ++seq;
  return new Promise((resolve, reject) => {
    pending.set(id, (r) => {
      if (!r.ok || !r.results) return reject(new Error(r.error ?? 'Matching failed.'));
      resolve(new Map(r.results.map((x) => [x.family, Math.round(Math.max(0, Math.min(1, (x.total - 0.75) / 0.23)) * 100)])));
    });
    getWorker().postMessage({
      id,
      type: 'match',
      indexUrl: indexUrl(),
      extraIndexUrl: extraIndexUrl(),
      families: meta.families,
      weights: meta.weights,
      glyphs: src.prints ?? [],
      file: src.file,
      lookalike: true,
      limit: meta.families.length,
    });
  });
}
