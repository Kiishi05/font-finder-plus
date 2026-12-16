// What Fynder copies for its Figma plugin. The extension writes it to
// the clipboard; the plugin reads it from a paste. Shared by both sides.
import { NOT_TEXT_FONT } from './nottext';
import type { LicenseType } from './types';

/** First line of the copied text, so the plugin can tell it apart from other pastes. */
export const FIGMA_MARK = 'FYNDER/FIGMA/1';
/** What copies made before the name changed start with. Still read. */
const OLD_MARKS = ['FONT-FINDER-PLUS/FIGMA/1'];

export type FigmaPreview =
  | { kind: 'svg'; svg: string; width: number; height: number }
  | { kind: 'png'; data: string; width: number; height: number };

export interface FigmaFont {
  key: string;
  /** Readable name, e.g. "Helvetica Neue LT Pro". */
  name: string;
  /** The name the site uses in CSS. */
  cssFamily: string;
  /** Google Fonts family, when the font is one. */
  catalogFamily: string | null;
  classification: string;
  kind: 'web' | 'local';
  licence: { type: LicenseType; name: string; short: string; url: string | null };
  /** google, adobe, self-hosted, system... */
  source: string;
  host: string | null;
  foundry: string | null;
  designers: string[];
  /** Where to get the font, when known. */
  getIt: { label: string; url: string } | null;
  weights: string[];
  italic: boolean;
  roles: string[];
  elements: number;
  /** Closest free Google Fonts family (another family for Google fonts, used when Figma does not have it yet). */
  standIn: { family: string; score: number; reason: string } | null;
  alternatives: { family: string; score: number }[];
  /** The font's name drawn in the font itself. */
  preview: FigmaPreview | null;
  previewText: string;
}

export interface FigmaStyle {
  /** h1, body, button... */
  name: string;
  fontKey: string;
  fontName: string;
  cssFamily: string;
  weight: string;
  style: string;
  size: number;
  /** Line height in px, or null for normal. */
  lineHeight: number | null;
  /** Letter spacing in px. */
  letterSpacing: number;
  /** Space after a paragraph in px (older pastes lack it). */
  paragraphSpacing?: number;
  transform: string;
  sample: string;
  count: number;
  /** Style guide grouping and names (set by the extension; older pastes may lack them). */
  group?: 'Headings' | 'Body' | 'Buttons & labels' | 'Code';
  label?: string;
  token?: string;
  /** Size and line height at phone (390px), tablet (768px) and desktop (1440px) widths; null where it could not be read. */
  screens?: { phone: FigmaScreenSize | null; tablet: FigmaScreenSize | null; desktop: FigmaScreenSize | null };
}

export interface FigmaScreenSize { size: number; lineHeight: number | null }

export interface FigmaPayload {
  mark: typeof FIGMA_MARK;
  version: 1;
  site: { host: string; url: string; title: string };
  scannedAt: string;
  fonts: FigmaFont[];
  styles: FigmaStyle[];
  scale: { ratio: number; name: string } | null;
}

/** Read a paste. Returns null when it is not from Fynder. */
export function parsePayload(text: string): FigmaPayload | null {
  const t = text.trim();
  const mark = [FIGMA_MARK, ...OLD_MARKS].find((m) => t.startsWith(m));
  if (!mark) return null;
  try {
    const p = JSON.parse(t.slice(mark.length).trim()) as FigmaPayload;
    if (!(p && p.version === 1 && Array.isArray(p.fonts) && Array.isArray(p.styles))) return null;
    // Never stand in with a font that is not for text (a barcode or icon font), even from an older copy.
    const textual = (family: string | undefined) => !!family && !NOT_TEXT_FONT.test(family);
    for (const f of p.fonts) {
      const all = [f.standIn, ...(f.alternatives ?? [])].filter((x): x is { family: string; score: number } => !!x && textual(x.family));
      f.standIn = f.standIn && textual(f.standIn.family) ? f.standIn : all[0] ? { family: all[0].family, score: all[0].score, reason: '' } : null;
      f.alternatives = (f.alternatives ?? []).filter((a) => textual(a.family) && a.family !== f.standIn?.family);
    }
    return p;
  } catch {
    return null;
  }
}

export const serializePayload = (p: FigmaPayload) => `${FIGMA_MARK}\n${JSON.stringify(p)}`;
