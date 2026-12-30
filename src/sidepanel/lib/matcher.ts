import indexJson from '../../shared/data/glyph-index.json';
import fsShapes from '../../shared/data/fontshare-shapes.json';
import type { QueryGlyph } from './imageprep';
import type { PrintQuery } from '../../shared/glyphprint';
import { orderImageMatches } from '../../shared/imagerank';
import { recordsFromCanvas } from '../../shared/glyphprint';

const gfMeta = indexJson as unknown as { generated: string; families: string[]; weights: number[] };
const fsMeta = (fsShapes as unknown as { index: { families: string[]; weights: number[] } }).index;
// Google Fonts, then Fontshare (its letter prints are appended to the index in the worker).
const meta = { families: [...gfMeta.families, ...fsMeta.families], weights: [...gfMeta.weights, ...fsMeta.weights] };
export const INDEX_COUNT = meta.families.length;

export interface ImageMatch {
  family: string;
  bold: boolean;
  /** The weight that drew closest to the picture (100 to 900), when words were drawn. */
  weight?: number;
  /** 0 to 100. */
  score: number;
  reason: string;
  /** Letters that matched best and worst. */
  best: string[];
  missing: number;
  /** A font the page itself uses (not from Google Fonts). */
  onPage: boolean;
  /** A font built into this computer (SF Pro on a Mac, Segoe UI on Windows): drawn with this CSS. */
  system?: { css: string; where: string; installed?: true };
}

export interface PageFontFile { family: string; regular: ArrayBuffer | null; bold: ArrayBuffer | null }

/**
 * Fonts built into computers that pictures are often taken on. Their files
 * cannot be read, so their letters are drawn by the browser, which only works
 * for the ones on this computer.
 */
const SYSTEM_FONTS: { family: string; css: string; where: string; mac?: boolean; win?: boolean }[] = [
  // On a Mac, the system font (SF Pro) is only reachable by its generic name.
  { family: 'SF Pro', css: '-apple-system, system-ui', where: 'macOS', mac: true },
  { family: 'SF Pro Rounded', css: 'ui-rounded', where: 'macOS', mac: true },
  { family: 'New York', css: 'ui-serif', where: 'macOS', mac: true },
  { family: 'SF Mono', css: 'ui-monospace', where: 'macOS', mac: true },
  { family: 'Helvetica Neue', css: '"Helvetica Neue"', where: 'macOS', mac: true },
  { family: 'Avenir Next', css: '"Avenir Next"', where: 'macOS', mac: true },
  { family: 'Menlo', css: 'Menlo', where: 'macOS', mac: true },
  { family: 'Segoe UI', css: '"Segoe UI"', where: 'Windows', win: true },
  { family: 'Calibri', css: 'Calibri', where: 'Windows', win: true },
  { family: 'Consolas', css: 'Consolas', where: 'Windows', win: true },
  { family: 'Helvetica', css: 'Helvetica', where: 'macOS', mac: true },
  { family: 'Arial', css: 'Arial', where: 'this computer' },
  { family: 'Georgia', css: 'Georgia', where: 'this computer' },
  { family: 'Times New Roman', css: '"Times New Roman"', where: 'this computer' },
  { family: 'Verdana', css: 'Verdana', where: 'this computer' },
];

/** Whether a font is drawn with its own letters, not a fallback. */
function installed(css: string): boolean {
  const c = document.createElement('canvas').getContext('2d');
  if (!c) return false;
  const text = 'mmmmmmmmmmlli WQ@ 0123 abcgy';
  const width = (font: string) => {
    c.font = `40px ${font}`;
    return c.measureText(text).width;
  };
  // Different from both fallbacks: the font itself is used.
  return ['monospace', 'serif', 'sans-serif'].filter((f) => Math.abs(width(`${css}, ${f}`) - width(f)) > 0.5).length >= 2;
}

/**
 * Fonts installed on this computer that are not in the letter index (bought or downloaded fonts:
 * Gotham, Helvetica Now, a studio's own font). They cannot be read either, so their letters are
 * drawn by the browser too. Nothing is uploaded: the comparison happens here.
 */
let localFamilies: string[] = [];
const localSet = new Set<string>();
const NOT_LATIN_TEXT = /emoji|symbol|wingding|webding|dingbat|braille|ornament|lastresort|icon|marlett|bodoni ornaments|zapf dingbats|^\./i;
// Fonts made for another alphabet (most Mac and Windows script fonts): their Latin letters are borrowed or an afterthought.
const OTHER_SCRIPT = /sangam|devanagari|bangla|bengali|gurmukhi|gujarati|kannada|malayalam|oriya|odia|tamil|telugu|sinhala|myanmar|khmer|\blao\b|thai|thonburi|ayuthaya|krungthep|silom|sathu|tibetan|kokonor|mukta mahee|kohinoor|arabic|hebrew|kufi|naskh|nastaliq|farsi|urdu|baghdad|damascus|al bayan|al nile|al tarikh|beirut|diwan|muna|nadeem|sana|waseem|raanana|corsiva hebrew|mishafi|geeza|ethiopic|kefa|armenian|mshtakan|georgian|hiragino|pingfang|heiti|songti|kaiti|lantinghei|libian|weibei|xingkai|yuanti|hannotate|hanzipen|baoli|wawati|apple sd gothic|applemyungjo|applegothic|nanum|gungseo|pilgi|osaka|mincho|yu gothic|ms gothic|meiryo|malgun|microsoft (yahei|jhenghei)|simsun|simhei|nsimsun|dfkai|batang|gulim|dotum|sylfaen|ebrima|gadugi|javanese|leelawadee|mongolian|nirmala|tai le|yi baiti|phagspa|euphemia|plantagenet|inuktitut|cherokee|noto (sans|serif) (?!mono|display)[a-z]+ ?(ui)?$/i;
export function useLocalFamilies(families: string[]): void {
  const known = new Set(meta.families.map((f) => f.toLowerCase()));
  const next = [...new Set(families)].filter((f) => f && !known.has(f.toLowerCase()) && !NOT_LATIN_TEXT.test(f) && !OTHER_SCRIPT.test(f) && !SYSTEM_FONTS.some((x) => x.family === f)).slice(0, 600);
  if (next.join('|') === localFamilies.join('|')) return;
  localFamilies = next;
  systemPrints = null;
}
/** Asks Chrome for the fonts on this computer when it is already allowed, or when `ask` (from a click). */
export async function loadLocalFamilies(ask = false): Promise<boolean> {
  const w = window as unknown as { queryLocalFonts?: () => Promise<{ family: string }[]> };
  if (typeof w.queryLocalFonts !== 'function') return false;
  try {
    if (!ask) {
      const st = await navigator.permissions.query({ name: 'local-fonts' as PermissionName });
      if (st.state !== 'granted') return false;
    }
    useLocalFamilies((await w.queryLocalFonts()).map((f) => f.family));
    return true;
  } catch {
    return false;
  }
}
export const localFamiliesCount = () => localFamilies.length;
/** Whether this browser can list installed fonts at all (Chrome on a computer). */
export const localFontsCanAsk = () => typeof (window as unknown as { queryLocalFonts?: unknown }).queryLocalFonts === 'function';

interface SystemPrints { family: string; regular: ArrayBuffer | null; bold: ArrayBuffer | null; regularPrints: Uint8Array; boldPrints: Uint8Array | null; system: true }
let systemPrints: SystemPrints[] | null = null;
/** Letter prints of the fonts built into this computer, drawn once. */
function systemFonts(): SystemPrints[] {
  if (systemPrints) return systemPrints;
  systemPrints = [];
  if (typeof document === 'undefined') return systemPrints;
  const ua = navigator.userAgent;
  const mac = /Mac/.test(ua) && !/iPhone|iPad/.test(ua);
  const win = /Windows/.test(ua);
  const seen = new Set<string>();
  for (const f of SYSTEM_FONTS) {
    if ((f.mac && !mac) || (f.win && !win) || (!mac && !win)) continue;
    if (!installed(f.css)) continue;
    const regular = recordsFromCanvas(f.css, '400');
    if (!regular) continue;
    // Two names for the same letters (system-ui is Helvetica on an old Mac): keep the first.
    const key = Array.from(regular.subarray(0, 400)).join(',');
    if (seen.has(key)) continue;
    seen.add(key);
    systemPrints.push({ family: f.family, regular: null, bold: null, regularPrints: regular, boldPrints: recordsFromCanvas(f.css, '700'), system: true });
  }
  localSet.clear();
  for (const family of localFamilies) {
    const css = `"${family.replace(/"/g, '')}"`;
    if (!installed(css)) continue;
    const regular = recordsFromCanvas(css, '400');
    if (!regular) continue;
    const key = Array.from(regular.subarray(0, 400)).join(',');
    if (seen.has(key)) continue;
    seen.add(key);
    localSet.add(family);
    systemPrints.push({ family, regular: null, bold: null, regularPrints: regular, boldPrints: recordsFromCanvas(css, '700'), system: true });
  }
  return systemPrints;
}
const systemInfo = (family: string): { css: string; where: string; installed?: true } | undefined => {
  const f = SYSTEM_FONTS.find((x) => x.family === family);
  if (f) return { css: f.css, where: f.where };
  return localSet.has(family) ? { css: `"${family.replace(/"/g, '')}"`, where: 'this computer', installed: true } : undefined;
};

let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, (r: { ok: boolean; results?: RawResult[]; error?: string }) => void>();
interface RawResult { family: string; bold: boolean; total: number; perChar: number[]; heights: number; missing: number; onPage: boolean; system?: boolean }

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
          const system = x.system ? systemInfo(x.family) : undefined;
          if (system) parts.unshift(system.installed ? 'A font installed on this computer.' : `A font built into ${system.where}.`);
          return { family: x.family, bold: x.bold, score, reason: parts.join(' '), best, missing: x.missing, onPage: x.onPage, ...(system ? { system } : {}) };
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
      extra: [...extra, ...systemFonts()],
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
