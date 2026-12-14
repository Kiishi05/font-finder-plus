// Closest free fonts: measured proportions (similar.ts) blended with how alike
// the letters look (the glyph index used for images). Proportions alone can
// pair fonts with the same heights and widths but different letter shapes.
import { printsFromCanvas, type PrintQuery } from '../../shared/glyphprint';
import { sendToTab } from '../../shared/messages';
import type { Shape } from '../../shared/shape';
import { NOT_TEXT_FONT, isRoundedFamily, similarTo, type Match } from '../../shared/similar';
import type { Classification } from '../../shared/types';
import { lookalikeScores } from './matcher';
import { db } from '../../shared/db';
import type { FaceFile } from '../../shared/types';
import { measureOnPage, shapeFor } from './shapes';
import { blend } from '../../shared/lookalike-core';
import { FINE_CHARS, FINE_SHORTLIST, roundedRerank, roundedShortlist, fineAndScaled, fineFontScore, rerankFine, scaledFontScore, type FinePrint, type ScaledPrint } from '../../shared/finematch';

/** Both sharper prints of a font: fitted letters and letters at a shared x-height. */
interface Sharp { fine: Record<string, FinePrint | null>; scaled: Record<string, ScaledPrint | null> }
import { finePrintsFromCanvas, scaledPrintsFromCanvas } from '../../shared/glyphprint';
import { shapeFromCanvas } from '../../shared/shape';
import { facesForCoverage } from './coverage';
import { getFontBytes } from './fonts';
import { googleFamily } from '../../shared/catalog';
import { canDraw, cssFamily } from '../../shared/cssfamily';
import { sameKind } from '../../shared/kind';
import { fontshareFamily } from '../../shared/freecatalog';

const cache = new Map<string, Promise<Map<string, number> | null>>();

/** Letter prints of a font: as the page draws it, or as the panel draws an installed font. */
async function printsFor(src: { tabId: number | null; family: string; weight: string; style: string; onPage: boolean }): Promise<PrintQuery[] | null> {
  if (src.onPage && src.tabId != null) {
    const r = await sendToTab<{ ok: boolean; prints?: PrintQuery[] }>(src.tabId, { type: 'ffp:prints', family: src.family, weight: src.weight, style: src.style }, 8000);
    return r?.ok && r.prints && r.prints.length >= 10 ? r.prints : null;
  }
  const fam = `${cssFamily(src.family)}, "FFP NotDef"`;
  await document.fonts.load(`${src.style} ${src.weight} 40px ${cssFamily(src.family)}`).catch(() => undefined);
  // Not on this computer: drawing it would only give empty boxes, which match nothing real.
  if (!canDraw(src.family)) return null;
  const prints = printsFromCanvas(fam, src.weight, src.style);
  return prints.length >= 10 ? prints : null;
}

/** How much each Google Fonts family looks like this font (0 to 100), or null when its letters cannot be drawn. */
export function letterScores(src: { tabId: number | null; family: string; weight?: string; style?: string; onPage: boolean }): Promise<Map<string, number> | null> {
  const weight = src.weight ?? '400';
  const style = src.style ?? 'normal';
  const key = `${src.onPage ? src.tabId : 'panel'}|${src.family}|${weight}|${style}`;
  let p = cache.get(key);
  if (!p) {
    p = printsFor({ ...src, weight, style })
      .then((prints) => (prints ? lookalikeScores({ prints }) : null))
      .catch(() => null);
    cache.set(key, p);
  }
  return p;
}

/**
 * Closest Google Fonts families. With letter scores, the score is 30% shared
 * proportions and 70% alike letter shapes; without them, proportions only.
 */
export function blendMatches(shape: Shape, letters: Map<string, number> | null, opts: { exclude?: string; classification?: Classification; limit?: number; ignoreWeight?: boolean }): Match[] {
  const limit = opts.limit ?? 8;
  if (!letters) return similarTo(shape, opts);
  return blend(similarTo(shape, { ...opts, limit: 5000 }), letters, limit);
}

// ------------------------------------------------------------- one answer everywhere

export interface LookalikeInput {
  fontId: string;
  family: string;
  catalogFamily: string | null;
  files: FaceFile[];
  kind: string;
  classification: Classification;
  /** The weight and style the page uses most for this font. */
  weight: string;
  style: string;
  onPage: boolean;
}

export interface LookalikeResult {
  matches: Match[];
  /** Letter shapes were compared (otherwise proportions only, a rougher guess). */
  letters: boolean;
  /** The font's x-height (em), to size a swapped font to match. */
  x: number | null;
}

const results = new Map<string, Promise<LookalikeResult | null>>();

/**
 * Closest free Google Fonts families for a font. Make it free, Similar fonts and
 * Send to Figma all use this, so they always agree. On a page, the font is
 * measured as the page draws it, at the weight it uses (variable fonts often
 * store a different default weight in the file).
 */
// Fonts built into phones and computers have well-known free stand-ins. Measuring them
// on a page is unreliable (the page may draw something else), so these are fixed.
const SYSTEM_STAND_INS: [RegExp, string[], string][] = [
  [/^(?:san francisco|sf pro(?: (?:text|display|rounded))?|sf ui(?: (?:text|display))?|-apple-system|system-ui|blinkmacsystemfont|\.?sf ns(?: text| display)?)$/i, ['Inter', 'Geist', 'Roboto'], "Close to Apple's system font"],
  [/^sf (?:mono|ns mono)$|^menlo$|^monaco$/i, ['JetBrains Mono', 'Roboto Mono', 'IBM Plex Mono'], "Close to Apple's code font"],
  [/^new york(?: (?:small|medium|large))?$/i, ['Source Serif 4', 'Newsreader', 'Literata'], "Close to Apple's serif"],
  [/^segoe ui(?: variable)?$/i, ['Noto Sans', 'Open Sans', 'Lato'], 'Close to the Windows system font'],
  [/^helvetica(?: neue)?$/i, ['Inter', 'Arimo', 'Figtree'], 'Close to Helvetica'],
  [/^arial$/i, ['Arimo', 'Inter', 'Roboto'], 'Same widths as Arial'],
  [/^times(?: new roman)?$/i, ['Tinos', 'Libre Baskerville', 'Source Serif 4'], 'Same widths as Times'],
  [/^courier(?: new)?$/i, ['Cousine', 'Courier Prime', 'IBM Plex Mono'], 'Same widths as Courier'],
  [/^georgia$/i, ['Gelasio', 'Source Serif 4', 'Lora'], 'Same widths as Georgia'],
];

/** The fixed free stand-ins for a font built into phones and computers, or null. */
export function systemStandIns(...names: (string | null | undefined)[]): Match[] | null {
  for (const n of names) {
    const t = (n ?? '').trim().replace(/^["']|["']$/g, '');
    const hit = SYSTEM_STAND_INS.find(([re]) => re.test(t));
    if (hit) return hit[1].map((family, k) => ({ family, score: 90 - k * 6, reason: hit[2], c: (/mono|code/i.test(hit[2]) ? 'mono' : /serif|times|georgia/i.test(hit[2]) ? 'serif' : 'sans') as Classification, p: 1, source: 'google' as const }));
  }
  return null;
}

export function freeLookalikes(i: LookalikeInput, tabId: number | null): Promise<LookalikeResult | null> {
  const key = `${i.onPage ? tabId : 'saved'}|${i.fontId}|${i.weight}|${i.style}|${i.catalogFamily ?? ''}`;
  let p = results.get(key);
  if (!p) {
    p = (async () => {
      const rec = await db.fonts.get(i.fontId).catch(() => undefined);
      const classification = rec?.classification ?? i.classification;
      const pageDraws = i.onPage && i.kind === 'web' && tabId != null;
      let shape: Shape | null = null;
      let notRegular = false;
      if (pageDraws) shape = await measureOnPage(tabId!, i.family, i.weight, i.style);
      let letters = shape ? await letterScores({ tabId, family: i.family, weight: i.weight, style: i.style, onPage: true }) : null;
      // The page could not draw it (or it is saved, not on a page): draw the font's own file here instead.
      let local: string | null = null;
      if (!letters && i.kind === 'web' && i.files.length) {
        local = await panelFace(i, tabId);
        if (local) {
          shape = shapeFromCanvas(`"${local}"`, i.weight, i.style) ?? shape;
          const prints = printsFromCanvas(`"${local}", "FFP NotDef"`, i.weight, i.style);
          letters = prints.length >= 10 ? await lookalikeScores({ prints }).catch(() => null) : null;
        }
      }
      if (!shape) {
        const r = await shapeFor({ catalogFamily: i.catalogFamily, files: i.files, kind: i.kind, family: i.family }, tabId).catch(() => null);
        shape = r?.shape ?? null;
        notRegular = r?.notRegular ?? false;
      }
      if (!letters && i.kind !== 'web') letters = await letterScores({ tabId, family: i.family, weight: i.weight, style: i.style, onPage: false });
      if (!shape) {
        // Nothing could be measured. Only a font built into computers gets its well-known free equivalent then.
        const fixed = i.catalogFamily ? null : systemStandIns(i.family);
        return fixed ? { matches: fixed, letters: false, x: null } : null;
      }
      const all = blendMatches(shape, letters, { exclude: i.catalogFamily ?? undefined, classification, limit: 400, ignoreWeight: notRegular });
      // Same kind of font first (mono with mono, serif with serif), before the closer look.
      const kind = sameKind(all, classification, shape);
      const wide = kind.length >= 5 ? kind : all;
      const coarse = wide.slice(0, FINE_SHORTLIST + 5);
      if (!letters) {
        // Proportions alone can pair fonts with different letter shapes (rounded with sharp): never call these close.
        const named = isRoundedFamily(i.family);
        const list = named ? [...wide].sort((a, b) => Number(isRoundedFamily(b.family)) - Number(isRoundedFamily(a.family))) : coarse;
        return { matches: sameKind(list, classification, shape).slice(0, 10).map((m) => ({ ...m, score: Math.min(m.score, CLOSE_MATCH - 6) })), letters: false, x: shape.x ?? null };
      }
      // A sharper second look at the best candidates.
      const drawHere = (css: string): Sharp => ({ fine: finePrintsFromCanvas(css, i.weight, i.style), scaled: scaledPrintsFromCanvas(css, i.weight, i.style) });
      const query = pageDraws && !local ? await pageFinePrints(tabId!, i) : local ? drawHere(`"${local}"`) : i.kind !== 'web' && canDraw(i.family) ? drawHere(`${cssFamily(i.family)}, "FFP NotDef"`) : null;
      // Rounded stroke ends (Nunito, Arial Rounded) are the first thing people see: a rounded font
      // gets rounded look-alikes, even when sharper fonts share its proportions.
      const qCorner = query?.fine.H?.corner ?? null;
      const { pool, shortlist } = roundedShortlist(wide, coarse, qCorner, i.family);
      const fine = query ? await fineScores(query, shortlist.map((m) => m.family), i.weight) : null;
      let matches = fine && fine.scores.size ? rerankFine(pool, fine.scores) : pool;
      if (fine) matches = roundedRerank(matches, qCorner, fine.corners, i.family);
      const clean = matches.filter((m) => !NOT_TEXT_FONT.test(m.family));
      const kept = sameKind(clean, classification, shape);
      matches = (kept.length ? kept : clean).slice(0, 10);
      return { matches, letters: true, x: shape.x ?? null };
    })().catch(() => null);
    results.set(key, p);
    p.then((r) => { if (!r) results.delete(key); });
  }
  return p;
}

/** True when a unicode-range includes basic Latin letters (or there is none). */
function coversLatin(range: string | null): boolean {
  if (!range) return true;
  return range.split(',').some((part) => {
    const [a, b] = part.trim().replace(/^u\+/i, '').split('-');
    const start = parseInt(a.replace(/\?/g, '0'), 16);
    const end = b ? parseInt(b, 16) : parseInt(a.replace(/\?/g, 'F'), 16);
    return start <= 0x78 && end >= 0x78;
  });
}

/** Loads the font's regular file into this panel, so its letters can be drawn here. Returns the name it is loaded under. */
async function panelFace(i: LookalikeInput, tabId: number | null): Promise<string | null> {
  const group = facesForCoverage(i.files, i.weight, i.style);
  const face = group.find((f) => f.url && coversLatin(f.unicodeRange)) ?? group.find((f) => f.url);
  if (!face?.url) return null;
  const name = `FFP query ${i.fontId.replace(/[^\w]/g, '').slice(0, 40)}`;
  try {
    const bytes = await getFontBytes(face.url, tabId);
    const ff = new FontFace(name, bytes.slice(0), { weight: face.weight || '1 1000', style: face.style || 'normal' });
    await ff.load();
    document.fonts.add(ff);
    await document.fonts.load(`${i.style} ${i.weight} 40px "${name}"`).catch(() => undefined);
    return name;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------- the sharper second look

const candidatePrints = new Map<string, Promise<Sharp | null>>();

/** Sharper prints of a Google Fonts family, drawn in this panel (only the needed letters are downloaded). */
function googleFinePrints(family: string, weight: string): Promise<Sharp | null> {
  const gf = googleFamily(family);
  const wght = gf?.a.find((a) => a[0] === 'wght');
  const w = Number(weight) || 400;
  const want = wght ? Math.max(wght[1], Math.min(wght[2], w)) : gf?.w.includes(String(w)) ? w : 400;
  const key = `${family}|${want}`;
  let p = candidatePrints.get(key);
  if (!p) {
    p = (async () => {
      const fs = fontshareFamily(family);
      let cssUrl: string;
      if (fs?.slug) {
        const w = fs.w?.length ? fs.w.reduce((a, b) => (Math.abs(b - want) < Math.abs(a - want) ? b : a), fs.w[0]) : 400;
        cssUrl = `https://api.fontshare.com/v2/css?f[]=${fs.slug}@${w}&display=swap`;
      } else {
        cssUrl = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(family).replace(/%20/g, '+')}${want !== 400 ? `:wght@${want}` : ''}&text=${encodeURIComponent(FINE_CHARS)}`;
      }
      const css = await (await fetch(cssUrl)).text();
      let url = /url\('?((?:https:)?\/\/[^')]+)'?\)/.exec(css)?.[1];
      if (url?.startsWith('//')) url = `https:${url}`;
      if (!url) return null;
      const name = `FFP fine ${family} ${want}`;
      const face = new FontFace(name, await (await fetch(url)).arrayBuffer(), { weight: String(want) });
      await face.load();
      document.fonts.add(face);
      await breathe();
      const fine = finePrintsFromCanvas(`"${name}"`, String(want));
      await breathe();
      const prints: Sharp = { fine, scaled: scaledPrintsFromCanvas(`"${name}"`, String(want)) };
      document.fonts.delete(face);
      return prints;
    })().catch(() => null);
    candidatePrints.set(key, p);
  }
  return p;
}

async function pageFinePrints(tabId: number, i: LookalikeInput): Promise<Sharp | null> {
  type Wire = Record<string, { px: number[]; sk?: number[] | null; aspect?: number; adv?: number; corner?: number | null } | null>;
  const r = await sendToTab<{ ok: boolean; prints?: Wire; scaled?: Wire }>(tabId, { type: 'ffp:fine-prints', family: i.family, weight: i.weight, style: i.style }, 15000);
  if (!r?.ok || !r.prints) return null;
  return {
    fine: Object.fromEntries(Object.entries(r.prints).map(([k, v]) => [k, v ? { px: Uint8Array.from(v.px), aspect: v.aspect ?? 1, corner: v.corner } : null])),
    scaled: Object.fromEntries(Object.entries(r.scaled ?? {}).map(([k, v]) => [k, v ? { px: Uint8Array.from(v.px), sk: v.sk ? Uint8Array.from(v.sk) : undefined, adv: v.adv ?? 0 } : null])),
  };
}

/**
 * Look-alikes are worked out in the side panel while you use it. Give the panel a
 * turn between each heavy step, so a click or a new picture is never kept waiting.
 */
async function breathe(): Promise<void> {
  await new Promise((r) => setTimeout(r, 0));
  while (performance.now() < holdUntil) await new Promise((r) => setTimeout(r, Math.max(16, holdUntil - performance.now())));
}

let holdUntil = 0;
/** Something you asked for is on its way (a picture you just picked): background matching waits for it. */
export function holdBackgroundWork(ms = 2500, replace = false): void {
  holdUntil = replace ? performance.now() + ms : Math.max(holdUntil, performance.now() + ms);
}

async function fineScores(q: Sharp, families: string[], weight: string): Promise<{ scores: Map<string, number>; corners: Map<string, number> } | null> {
  if (Object.values(q.fine).filter(Boolean).length < 15) return null;
  const scores = new Map<string, number>();
  const corners = new Map<string, number>();
  await Promise.all(
    families.map(async (f) => {
      const c = await googleFinePrints(f, weight);
      await breathe();
      const v = c ? fineAndScaled(fineFontScore(q.fine, c.fine), scaledFontScore(q.scaled, c.scaled)) : null;
      if (v != null) scores.set(f, v);
      if (c?.fine.H?.corner != null) corners.set(f, c.fine.H.corner);
    }),
  );
  return { scores, corners };
}

/** Shown next to a match below this score: still offered, but marked as not a close match. */
export const CLOSE_MATCH = 70;
