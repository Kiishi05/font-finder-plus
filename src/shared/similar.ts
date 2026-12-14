// Similar fonts and pairs, from measured shapes (see shape.ts). Only Google
// Fonts families are suggested, so every suggestion is free to use.
import { NOT_TEXT_FONT } from './nottext';
import shapesJson from './data/gf-shapes.json';
import fsShapesJson from './data/fontshare-shapes.json';
import { fontshareFamily } from './freecatalog';
import { googleFamily } from './catalog';
import { unpackShape, type Shape } from './shape';
import { measuredMono } from './kind';
import type { Classification } from './types';

const raw = (shapesJson as unknown as { families: Record<string, (number | null)[]> }).families;
const fsRaw = (fsShapesJson as unknown as { families: Record<string, (number | null)[]> }).families;
export const SHAPES_DATE = (shapesJson as { generated: string }).generated;

const SECONDARY_LATIN = new Set(['japanese', 'korean', 'chinese-simplified', 'chinese-traditional', 'chinese-hongkong', 'tibetan', 'sinhala', 'myanmar', 'khmer', 'lao']);

const SCRIPT_NAME = /\b(Devanagari|Hindi|Marathi|Tamil|Bangla|Bengali|Gujarati|Gurmukhi|Kannada|Telugu|Malayalam|Oriya|Odia|Arabic|Hebrew|Thai|Thai Looped|Armenian|Georgian|Ethiopic|Sinhala|Khmer|Lao|Myanmar|Tibetan|Mongolian|Javanese|Balinese|Cherokee|Adlam|Syriac|Kufi|Naskh|Nastaliq|Urdu|JP|KR|SC|TC|HK)\b/;

type Key = 'x' | 'cap' | 'asc' | 'desc' | 'w' | 'stem' | 'contrast' | 'round' | 'sq' | 'tl' | 'dot' | 'ap';
type Feat = Key | `p${number}`;
const KEYS: Key[] = ['x', 'cap', 'asc', 'desc', 'w', 'stem', 'contrast', 'round', 'sq', 'tl', 'dot', 'ap'];
const PROF_N = 9;
const FEATS: Feat[] = [...KEYS, ...Array.from({ length: PROF_N }, (_, i) => `p${i}` as Feat)];
// How much each measurement counts. The letter-width profile (p0 to p8) tells
// geometric fonts from grotesques; together it counts as much as width.
const WEIGHTS: Record<string, number> = { x: 2, cap: 0.8, asc: 0.6, desc: 0.6, w: 1.6, stem: 1.6, contrast: 1.6, round: 1.2, sq: 1.6, tl: 1.4, dot: 0.8, ap: 1.6 };
for (let i = 0; i < PROF_N; i++) WEIGHTS[`p${i}`] = 0.35;

// Contrast is skewed (sans about 1.1, Didones above 5), so compare it on a log scale.
const val = (s: Shape, k: Feat): number | null => {
  const v = /^p\d$/.test(k) ? s.prof?.[Number(k.slice(1))] : s[k as Key];
  if (v == null || !Number.isFinite(v)) return null;
  return k === 'contrast' ? Math.log(Math.max(0.2, v)) : v;
};

/** Some catalogue entries call a mono font sans (Cascadia Mono, Noto Sans Mono): every letter the same width says mono. */
function realKind(c: Classification, shape: Shape): Classification {
  return (c === 'sans' || c === 'script') && measuredMono(shape) ? 'mono' : c;
}

interface Entry { family: string; shape: Shape; c: Classification; p: number; source?: 'google' | 'fontshare' }
let entries: Entry[] | null = null;
const stats = {} as Record<string, { mean: number; sd: number }>;

function load(): Entry[] {
  if (entries) return entries;
  const seen = new Map<string, Entry>();
  for (const [family, arr] of Object.entries(raw)) {
    const gf = googleFamily(family);
    if (!gf || !gf.s.includes('latin')) continue;
    // Chinese, Japanese and Korean families and some other scripts carry Latin
    // letters as a secondary set; they are not good Latin suggestions.
    if (gf.s.some((x) => SECONDARY_LATIN.has(x)) || SCRIPT_NAME.test(family)) continue;
    // Little-used families made first for another alphabet often borrow their Latin
    // letters; widely used ones (Poppins, Hind, Heebo) stay.
    if ((gf.ps && (gf.p ?? 9999) > 300) || /\b(Symbols|Math|Emoji|Music)\b/.test(family)) continue;
    const shape = unpackShape(arr);
    const e: Entry = { family, shape, c: realKind(gf.c, shape), p: gf.p ?? 9999 };
    // Script versions of a family ("Noto Sans Tamil") share its Latin letters. Keep the best known one.
    const sig = arr.join(',');
    const prev = seen.get(sig);
    if (!prev || e.p < prev.p) seen.set(sig, e);
  }
  // Free Fontshare families, measured the same way.
  for (const [family, arr] of Object.entries(fsRaw)) {
    const ff = fontshareFamily(family);
    if (!ff) continue;
    const shape = unpackShape(arr);
    seen.set(`fontshare:${family}`, { family, shape, c: realKind(ff.c, shape), p: 600, source: 'fontshare' });
  }
  entries = [...seen.values()];
  for (const k of FEATS) {
    const vs = entries.map((e) => val(e.shape, k)).filter((v): v is number => v != null);
    const mean = vs.reduce((a, b) => a + b, 0) / Math.max(1, vs.length);
    const sd = Math.sqrt(vs.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, vs.length)) || 1;
    stats[k] = { mean, sd };
  }
  return entries;
}

export function shapeOf(family: string): Shape | null {
  const a = raw[family];
  return a ? unpackShape(a) : null;
}

function diffs(a: Shape, b: Shape): Partial<Record<Feat, number>> {
  const out: Partial<Record<Feat, number>> = {};
  for (const k of FEATS) {
    const va = val(a, k);
    const vb = val(b, k);
    if (va == null || vb == null) continue;
    // The top of "l" tells rounded from square ends on sans fonts; on serif fonts it
    // mostly measures the serif's angle, so it is left out there.
    if (k === 'tl' && (Math.max(a.contrast ?? 1, b.contrast ?? 1) > 1.8 || Math.max(va, vb) > 1.3)) continue;
    out[k] = (vb - va) / stats[k].sd;
  }
  return out;
}

function distance(d: Partial<Record<Feat, number>>, ignoreWeight: boolean): number {
  let sum = 0;
  let wsum = 0;
  for (const k of FEATS) {
    const z = d[k];
    if (z == null) continue;
    const w = k === 'stem' && ignoreWeight ? 0.3 : WEIGHTS[k];
    sum += w * z * z;
    wsum += w;
  }
  return wsum ? Math.sqrt(sum / wsum) : 9;
}

const LABEL: Record<Key, string> = { x: 'x-height', cap: 'cap height', asc: 'ascenders', desc: 'descenders', w: 'width', stem: 'weight', contrast: 'contrast', round: 'roundness', sq: 'squareness', tl: 'stroke ends', dot: 'i dots', ap: 'openness' };
const MORE: Partial<Record<Key, [string, string]>> = {
  x: ['taller x-height', 'shorter x-height'],
  w: ['wider', 'narrower'],
  stem: ['bolder', 'lighter'],
  contrast: ['more contrast', 'less contrast'],
  round: ['rounder', 'more oval'],
  sq: ['squarer', 'rounder curves'],
  tl: ['squarer stroke ends', 'rounder stroke ends'],
  ap: ['more open letters', 'more closed letters'],
};

/** Plain-language reason, e.g. "Same x-height and width. A little bolder." */
function reason(d: Partial<Record<Feat, number>>): string {
  const same = (['x', 'w', 'stem', 'contrast', 'round'] as Feat[]).filter((k) => KEYS.includes(k as Key)).filter((k) => d[k] != null && Math.abs(d[k]!) < 0.35).map((k) => LABEL[k as Key]);
  const differ = (Object.keys(MORE) as Key[])
    .filter((k) => d[k] != null && Math.abs(d[k]!) >= 0.8)
    .sort((a, b) => Math.abs(d[b]!) - Math.abs(d[a]!))
    .slice(0, 2)
    .map((k) => `${Math.abs(d[k]!) >= 1.6 ? '' : 'a little '}${MORE[k]![d[k]! > 0 ? 0 : 1]}`);
  const parts: string[] = [];
  if (same.length) parts.push(`Similar ${joinWords(same.slice(0, 3))}.`);
  if (differ.length) parts.push(`${cap(joinWords(differ))}.`);
  return parts.join(' ') || 'Close in overall proportions.';
}

const joinWords = (w: string[]) => (w.length <= 1 ? w.join('') : `${w.slice(0, -1).join(', ')} and ${w[w.length - 1]}`);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * Rounded sans families (stroke ends measured as rounded, see cornerOfInk). A rounded font's
 * look-alikes must be rounded too: same proportions with sharp ends look clearly different.
 */
const ROUNDED = new Set([
  'Nunito', 'Quicksand', 'Varela Round', 'M PLUS Rounded 1c', 'Rounded Mplus 1c', 'Comfortaa', 'Fredoka', 'Baloo 2', 'Dosis',
  'Zen Maru Gothic', 'Kosugi Maru', 'Balsamiq Sans', 'Mandali', 'Itim', 'Kodchasan', 'K2D', 'Delius', 'Comic Neue', 'Huninn',
  'Tsukimi Rounded', 'Chiron GoRound TC', 'Nova Round', 'Sniglet', 'Concert One', 'Dongle', 'Madimi One', 'Pilcrow Rounded',
  'Roundo', 'Pramukh Rounded', 'Pally', 'SN Pro', 'National Park',
]);
/** True for a family drawn with rounded stroke ends (by name or from the list above). */
export function isRoundedFamily(family: string): boolean {
  return ROUNDED.has(family) || /\b(Round|Rounded|Maru|GoRound)\b/i.test(family) || /\b(VAG|Arial Rounded|SF Pro Rounded|Gotham Rounded)\b/i.test(family);
}

export interface Match {
  family: string;
  score: number;
  reason: string;
  c: Classification;
  /** Google Fonts popularity rank (1 is the most used). */
  p?: number;
  /** Where the free font comes from (Google Fonts unless said). */
  source?: 'google' | 'fontshare';
}

/**
 * Google Fonts families closest in shape. `score` is a 0 to 100 similarity of
 * measured proportions, not a guarantee that the fonts look alike.
 */
export { NOT_TEXT_FONT };

export function similarTo(target: Shape, opts: { exclude?: string; classification?: Classification; limit?: number; ignoreWeight?: boolean } = {}): Match[] {
  const list = load();
  const cls = opts.classification && opts.classification !== 'unknown' ? opts.classification : null;
  const ex = opts.exclude?.toLowerCase() ?? null;
  const scored = list
    // Leave out the font itself and its own variants ("Montserrat Alternates").
    .filter((e) => !ex || (e.family.toLowerCase() !== ex && !e.family.toLowerCase().startsWith(ex + ' ')))
    .filter((e) => !NOT_TEXT_FONT.test(e.family))
    .map((e) => {
      const d = diffs(target, e.shape);
      let dist = distance(d, !!opts.ignoreWeight);
      if (cls && e.c !== cls) dist += cls === 'mono' || e.c === 'mono' ? 1.2 : 0.5;
      // A one-bowl "g" against a two-bowl "g" is easy to see, so it counts.
      if (target.g2 != null && e.shape.g2 != null && target.g2 !== e.shape.g2) dist += 0.2;
      // Same for a one-storey "a" (as in Futura) against a two-storey "a".
      if (target.a2 != null && e.shape.a2 != null && target.a2 !== e.shape.a2) dist += 0.15;
      // Among equally close matches, prefer well-made, widely used families.
      return { e, d, dist, rank: dist + Math.min(e.p, 1500) / 1500 * 0.15 };
    })
    .sort((a, b) => a.rank - b.rank)
    .slice(0, opts.limit ?? 8);
  return scored
    .map(({ e, d, dist }) => ({
      family: e.family,
      score: Math.max(1, Math.round(100 * Math.exp(-(dist * dist) / 0.4))),
      reason: reason(d),
      c: e.c,
      p: e.p,
      source: e.source ?? 'google',
    }))
    .sort((a, b) => b.score - a.score);
}

export interface Pair {
  family: string;
  role: 'body' | 'heading';
  reason: string;
}

const PARTNERS: Record<Classification, Classification[]> = {
  serif: ['sans'],
  sans: ['serif', 'display'],
  mono: ['sans', 'serif'],
  display: ['sans', 'serif'],
  script: ['sans', 'serif'],
  unknown: ['sans', 'serif'],
};

/**
 * Pairings designers use again and again (heading font, then body fonts), from type
 * specimens and the Google Fonts pairing guides. These come first: a proven pair beats
 * a measured guess.
 */
const PROVEN: [string, string[]][] = [
  ['Playfair Display', ['Source Sans 3', 'Lato', 'Inter']],
  ['Merriweather', ['Open Sans', 'Source Sans 3']],
  ['Montserrat', ['Merriweather', 'Lora', 'Open Sans', 'Hind']],
  ['Oswald', ['Open Sans', 'Lato', 'Roboto']],
  ['Bebas Neue', ['Montserrat', 'Open Sans', 'Lato']],
  ['Anton', ['Roboto', 'Open Sans']],
  ['Poppins', ['Lora', 'Open Sans', 'Inter']],
  ['Raleway', ['Merriweather', 'Lora', 'Open Sans']],
  ['Fraunces', ['Inter', 'Work Sans', 'DM Sans']],
  ['DM Serif Display', ['DM Sans', 'Inter']],
  ['Libre Baskerville', ['Source Sans 3', 'Lato']],
  ['Cormorant Garamond', ['Montserrat', 'Lato', 'Proza Libre']],
  ['EB Garamond', ['Lato', 'Inter', 'Work Sans']],
  ['Abril Fatface', ['Poppins', 'Lato', 'Open Sans']],
  ['Space Grotesk', ['Inter', 'IBM Plex Sans']],
  ['Archivo Black', ['Archivo', 'Roboto']],
  ['Instrument Serif', ['Inter', 'Instrument Sans', 'Geist']],
  ['Newsreader', ['Inter']],
  ['Bricolage Grotesque', ['Inter', 'DM Sans']],
  ['Syne', ['Inter']],
  ['Young Serif', ['Inter']],
  ['Prata', ['Lato']],
  ['Libre Caslon Display', ['Libre Caslon Text', 'Inter']],
  ['Libre Franklin', ['Libre Baskerville']],
  ['Work Sans', ['Crimson Pro', 'Lora']],
  ['Karla', ['Spectral']],
  ['Inter', ['Source Serif 4', 'Merriweather']],
  ['Lato', ['Merriweather']],
  ['Open Sans', ['Lora', 'Merriweather']],
  ['Roboto', ['Roboto Slab', 'Lora']],
];

/** "IBM Plex Serif" and "IBM Plex Sans" share a base: superfamilies drawn to work together. */
const baseName = (f: string) => f.replace(/(\s+(Sans|Serif|Slab|Display|Text|Mono|Pro|SC|\d+))+$/i, '').trim();

/**
 * Suggested pairs, in order of how sure we are:
 * 1. A sister family from the same superfamily (IBM Plex Sans with IBM Plex Serif).
 * 2. A proven pairing designers use widely.
 * 3. A measured match among the most used families: contrast in style (a serif with a
 *    sans), a similar x-height so the two sit well on a line.
 * Body partners are always text faces with regular and bold weights; heading partners are
 * families made for headings or strong enough at large sizes.
 */
export function pairsFor(target: Shape, cls: Classification, opts: { exclude?: string; limit?: number; usedAs?: 'heading' | 'body' | null } = {}): Pair[] {
  const list = load();
  const byName = new Map(list.map((e) => [e.family.toLowerCase(), e]));
  const xr = target.x / target.cap;
  // The partner takes the other role. How the page uses the font decides first (a body font gets a
  // heading partner); with no page, its style decides (display and script fonts are headings).
  // A font that cannot set paragraphs (all caps, condensed, very heavy: Bebas Neue, Anton) is a heading font.
  const headingOnly = cls === 'display' || cls === 'script' || xr >= 0.85 || target.w < 0.46 || (target.stem != null && target.stem >= 0.14);
  const role: Pair['role'] = opts.usedAs === 'body' && !headingOnly ? 'heading' : opts.usedAs === 'heading' || headingOnly ? 'body' : cls === 'sans' ? 'heading' : 'body';
  const partners = (PARTNERS[cls] ?? PARTNERS.unknown).filter((c) => role === 'heading' || c === 'serif' || c === 'sans');
  const weights = (f: string) => googleFamily(f)?.w ?? [];
  // Body text needs a text face: no display or script fonts, nothing all-caps, condensed or very heavy,
  // with a regular and a bold weight to set paragraphs and their emphasis.
  const textFace = (e: Entry) =>
    !/\b(Condensed|Compressed|Narrow|Display|Poster|Stencil|Inline|Outline|Shadow|Decorative|Caps|SC)\b/.test(e.family) &&
    (e.c === 'serif' || e.c === 'sans') &&
    e.shape.x / e.shape.cap < 0.85 && // real lowercase: in all-caps fonts (Bebas Neue, Cinzel) it is small caps
    e.shape.asc > 0.65 && // ascenders taller than the x-height, as body text needs
    e.shape.w > 0.46 && // not condensed (Oswald, Rajdhani, Barlow Condensed)
    (e.shape.stem == null || (e.shape.stem >= 0.06 && e.shape.stem < 0.14)) && // neither hairline nor heavy (Anton)
    (e.source === 'fontshare' || (weights(e.family).includes('400') && weights(e.family).includes('700')));
  // A heading partner: a display or serif made for large sizes, or any family with a bold weight.
  const headingFace = (e: Entry) => e.c !== 'mono' && e.c !== 'script' && (e.c === 'display' || weights(e.family).some((w) => Number(w) >= 600));
  const fits = (e: Entry) => (role === 'body' ? textFace(e) : headingFace(e));
  const self = (opts.exclude ?? '').toLowerCase();
  const out: Pair[] = [];
  const taken = new Set<string>();
  // Proven pairs skip the heading test (Instrument Serif has one weight and is still a fine heading),
  // but a body partner must always be able to set paragraphs.
  const add = (e: Entry | undefined, reason: string, proven = false) => {
    if (!e || out.length >= (opts.limit ?? 6)) return;
    const k = e.family.toLowerCase();
    if (k === self || taken.has(k) || (proven && role === 'heading' ? false : !fits(e))) return;
    taken.add(k);
    out.push({ family: e.family, role, reason });
  };
  const kindOf = (e: Entry) => (e.c === 'serif' ? 'serif' : e.c === 'sans' ? 'sans' : e.c);
  // 1. Sister families.
  if (self) {
    const base = baseName(opts.exclude!).toLowerCase();
    for (const e of list) {
      if (e.family.toLowerCase() !== self && baseName(e.family).toLowerCase() === base && e.c !== cls && e.p <= 1500) {
        add(e, `From the same type family as ${opts.exclude}, drawn to work together.`);
      }
    }
  }
  // 2. Proven pairings, in the direction the role asks for.
  if (self) {
    for (const [heading, bodies] of PROVEN) {
      if (role === 'body' && heading.toLowerCase() === self) for (const b of bodies) add(byName.get(b.toLowerCase()), `A proven pairing: ${opts.exclude} headings with ${b} body text are used together widely.`, true);
      if (role === 'heading' && bodies.some((b) => b.toLowerCase() === self)) add(byName.get(heading.toLowerCase()), `A proven pairing: ${heading} headings with ${opts.exclude} body text are used together widely.`, true);
    }
  }
  // 3. A measured match among the most used, well-made families.
  const candidates = list
    .filter((e) => partners.includes(e.c) && e.p <= 150 && fits(e))
    .map((e) => {
      const ex = e.shape.x / e.shape.cap;
      const fit = Math.abs(ex - xr) * 8 + Math.abs(e.shape.w - target.w) * 2;
      return { e, fit: fit + e.p / 150 };
    })
    .sort((a, b) => a.fit - b.fit);
  const firstWords = new Set(out.map((p) => p.family.split(' ')[0]));
  for (const { e } of candidates) {
    const fw = e.family.split(' ')[0];
    if (firstWords.has(fw)) continue;
    firstWords.add(fw);
    add(e, `A ${kindOf(e)} for ${role === 'body' ? 'body text' : 'headings'}, with a similar x-height ratio so the two sit well together.`);
  }
  return out;
}
