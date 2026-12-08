// "See it on the web": the file's text styles, turned into what the Chrome
// extension reads with System > Paste type from Figma. Pure functions, shared by
// code.ts (reads the styles) and ui.ts (builds the copied text), and tested.
import { weightOfStyle } from './match';

/** Where a style goes on a web page, named the way designs and code name text. */
export type Role = 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6' | 'body' | 'small' | 'caption' | 'button' | 'link' | 'nav' | 'label' | 'none';
export const ROLES: [Role, string][] = [
  ['h1', 'H1'],
  ['h2', 'H2'],
  ['h3', 'H3'],
  ['h4', 'H4'],
  ['h5', 'H5'],
  ['h6', 'H6'],
  ['body', 'Body text'],
  ['small', 'Small text'],
  ['caption', 'Caption'],
  ['button', 'Button'],
  ['link', 'Link'],
  ['nav', 'Menu'],
  ['none', 'Not used'],
];
/** Roles that start a new group in the menu (a line above them). */
export const ROLE_BREAKS = new Set<Role>(['body', 'button', 'none']);

export type FigmaLineHeight = { unit: 'AUTO' } | { unit: 'PIXELS' | 'PERCENT'; value: number };
export type FigmaLetterSpacing = { unit: 'PIXELS' | 'PERCENT'; value: number };

/** One text style as the window shows it, with values already in web units. */
export interface WebStyle {
  id: string;
  /** The full Figma style name, e.g. "Headings/Display". */
  name: string;
  family: string;
  /** The font style, e.g. "Semi Bold Italic". */
  style: string;
  weight: number;
  size: number;
  /** px */
  lineHeight: number;
  /** em */
  letterSpacing: number;
  role: Role;
  /** Paid, when Font Finder Plus made the style and knew the licence. */
  paid: boolean;
  /** The real font, when this style uses a stand-in for it. */
  standInFor: string | null;
}

/** The JSON the extension reads ("Paste type from Figma"). Keys in this order. */
export interface WebPayload {
  ffp: 'figma-type';
  v: 1;
  name: string;
  site: string;
  styles: { name: string; role: Role; family: string; weight: number; size: number; lineHeight: number; letterSpacing: number }[];
}

const round = (n: number, places: number) => {
  const k = 10 ** places;
  const r = Math.round(n * k) / k;
  return Object.is(r, -0) ? 0 : r;
};

/** Figma line height to px. AUTO is 1.2 times the size, like a browser's "normal". */
export function lineHeightPx(lh: FigmaLineHeight | null | undefined, size: number): number {
  if (!lh || lh.unit === 'AUTO') return round(size * 1.2, 2);
  if (lh.unit === 'PERCENT') return round((size * lh.value) / 100, 2);
  return round(lh.value, 2);
}

/** Figma letter spacing to em. */
export function letterSpacingEm(ls: FigmaLetterSpacing | null | undefined, size: number): number {
  if (!ls || !ls.value) return 0;
  if (ls.unit === 'PERCENT') return round(ls.value / 100, 4);
  return round(ls.value / Math.max(1, size), 4);
}

/** CSS weight from a font style name: Regular 400, Medium 500, Semi Bold 600, Bold 700... */
export const weightFromStyle = (style: string) => weightOfStyle(style);

const last = (name: string) => name.split('/').pop()!.trim();

const HEADINGS: Role[] = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'];
const isHeading = (r: Role | null) => !!r && HEADINGS.includes(r);

/** A role from the style's name alone, or null when the name says nothing. */
export function roleFromName(name: string): Role | null {
  // Look at the last part first ("Headings/Caption" is a caption), then the whole path.
  for (const part of [last(name), name]) {
    const n = part.toLowerCase().replace(/[_\-.]+/g, ' ');
    if (/\b(code|mono|pre|kbd)\b/.test(n)) return 'none';
    const h = /\bh ?([1-6])\b|heading ?([1-6])\b/.exec(n);
    if (h) return `h${h[1] ?? h[2]}` as Role;
    if (/\b(caption|footnote|legal|fine ?print)s?\b/.test(n)) return 'caption';
    if (/\b(overline|eyebrow|kicker|label|tag|chip|badge|small|meta)s?\b/.test(n)) return 'small';
    if (/\b(button|btn|cta)s?\b/.test(n)) return 'button';
    if (/\b(menu|nav|navigation|tab)s?\b/.test(n)) return 'nav';
    if (/\blinks?\b/.test(n)) return 'link';
    if (/\b(display|hero|headline|jumbo|title)\b|main heading/.test(n)) return 'h1';
    if (/\b(subtitle|subheading|subhead|section|heading|header)s?\b/.test(n)) return 'h2';
    if (/\b(quote|blockquote)\b/.test(n)) return 'none';
    if (/\b(body|paragraph|text|copy|lede|lead|intro|p|regular|base|default|article|content)\b/.test(n)) return 'body';
  }
  return null;
}

/** Names with an exact level (H2, Heading 3) are sure; "Display" or "Heading" alone is a guess. */
const exactLevel = (name: string) => [last(name), name].some((p) => /\bh ?[1-6]\b|heading ?[1-6]\b/.test(p.toLowerCase().replace(/[_\-.]+/g, ' ')));
/** A variant for small screens ("Mobile/H1", "H1 Tablet"). */
const smallScreen = (name: string) => /\b(mobile|tablet|phone|small screen)\b/i.test(name.replace(/[_\-./]+/g, ' '));
const largeScreen = (name: string) => /\b(desktop|large screen|web)\b/i.test(name.replace(/[_\-./]+/g, ' '));

/**
 * Guess a role for each style, as a designer would set up a page:
 * - When the file has desktop and mobile versions, the desktop ones are used.
 * - Each role goes to one style only (the first one); its other versions, like a
 *   second weight of the same heading, start as "Not used".
 * - Styles named with an exact level (H1, Heading 2) keep it. Other headings
 *   (Display, unnamed big text) fill the levels left, largest first.
 */
export function guessRoles(styles: { name: string; size: number }[]): Role[] {
  const both = styles.some((s) => smallScreen(s.name)) && styles.some((s) => largeScreen(s.name) || !smallScreen(s.name));
  const out: Role[] = styles.map(() => 'none');
  const live = styles.map((s, i) => ({ s, i })).filter(({ s }) => !(both && smallScreen(s.name)));
  const named = new Map(live.map(({ s, i }) => [i, roleFromName(s.name)]));
  const taken = new Set<Role>();
  const give = (i: number, r: Role) => {
    if (r === 'none' || taken.has(r)) return false;
    taken.add(r);
    out[i] = r;
    return true;
  };
  // 1. Exact heading levels from the names.
  for (const { s, i } of live) if (isHeading(named.get(i)!) && exactLevel(s.name)) give(i, named.get(i)!);
  // 2. Other headings: named like one, or big unnamed text. Largest first into the free levels,
  //    one style per size, and never above a level that is already larger.
  const loose = live
    .filter(({ s, i }) => out[i] === 'none' && ((isHeading(named.get(i)!) && !exactLevel(s.name)) || (named.get(i) == null && s.size >= 20)))
    .sort((a, b) => b.s.size - a.s.size);
  const levelSize = (r: Role) => styles[out.findIndex((x) => x === r)]?.size;
  const seenSizes = new Set<number>();
  for (const { s, i } of loose) {
    if (seenSizes.has(Math.round(s.size))) continue;
    // The first free level whose neighbours keep sizes in order (H1 largest).
    const free = HEADINGS.find((r, k) => {
      if (taken.has(r)) return false;
      const above = HEADINGS.slice(0, k).map(levelSize).filter((x): x is number => x != null);
      const below = HEADINGS.slice(k + 1).map(levelSize).filter((x): x is number => x != null);
      return above.every((x) => x >= s.size) && below.every((x) => x <= s.size);
    });
    if (free && give(i, free)) seenSizes.add(Math.round(s.size));
  }
  // 3. Body text: the named body style closest to 16px; then smaller text.
  const bodies = live.filter(({ i }) => out[i] === 'none' && (named.get(i) === 'body' || (named.get(i) == null && styles[i].size >= 14 && styles[i].size < 20)));
  const body = [...bodies].sort((a, b) => Math.abs(a.s.size - 16) - Math.abs(b.s.size - 16))[0];
  if (body) give(body.i, 'body');
  // 4. Everything else named for a role takes it when it is still free.
  for (const { s, i } of live) {
    if (out[i] !== 'none') continue;
    const r = named.get(i);
    if (r && !isHeading(r) && r !== 'body') give(i, r);
    else if (r == null && s.size < 14) give(i, 'small');
  }
  return out;
}

/** A role for a style the user just ticked: never "none". */
export function roleWhenTicked(s: { name: string; size: number }): Role {
  const r = roleFromName(s.name);
  if (r && r !== 'none') return r;
  return s.size >= 28 ? 'h2' : s.size >= 20 ? 'h3' : s.size >= 14 ? 'body' : 'small';
}

/** The name the payload carries: the styles' shared top folder, else the file's name. */
export function payloadName(fileName: string, styleNames: string[]): string {
  const tops = new Set(styleNames.map((n) => (n.includes('/') ? n.split('/')[0].trim() : '')));
  if (tops.size === 1) {
    const [t] = [...tops];
    if (t) return t;
  }
  return fileName;
}

/** A site the user typed, as a URL and a short label. Null when it is not a web address. */
export function normalizeSite(input: string): { url: string; label: string } | null {
  const t = input.trim();
  if (!t || /\s/.test(t)) return null;
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `https://${t}`);
    if (!/^https?:$/.test(u.protocol) || !u.hostname.includes('.') && u.hostname !== 'localhost') return null;
    const path = u.pathname === '/' ? '' : u.pathname.replace(/\/$/, '');
    return { url: `${u.protocol}//${u.host}${path}${u.search}`, label: `${u.host}${path}` };
  } catch {
    return null;
  }
}

/** The copied payload, from the ticked styles and their roles. */
export function buildWebPayload(
  name: string,
  site: string,
  styles: WebStyle[],
  chosen: { id: string; role: Role }[],
): WebPayload {
  const byId = new Map(styles.map((s) => [s.id, s]));
  const group = payloadName('', chosen.map((c) => byId.get(c.id)?.name ?? ''));
  const strip = (n: string) => (group && n.startsWith(`${group}/`) ? n.slice(group.length + 1) : n);
  return {
    ffp: 'figma-type',
    v: 1,
    name,
    site,
    styles: chosen
      .filter((c) => c.role !== 'none' && byId.has(c.id))
      .map((c) => {
        const s = byId.get(c.id)!;
        return { name: strip(s.name), role: c.role, family: s.family, weight: s.weight, size: round(s.size, 2), lineHeight: s.lineHeight, letterSpacing: s.letterSpacing };
      }),
  };
}
