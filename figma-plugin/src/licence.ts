// Sorting the fonts a Figma file uses by licence (free, paid, system, not sure),
// and the free fonts to swap a paid one for. No Figma API here, so it can be tested on its own.
import { googleFamily, systemClassification } from '../../src/shared/catalog';
import { freeFont } from '../../src/shared/freecatalog';
import { knownFont } from '../../src/shared/licences';

export type LicKind = 'paid' | 'free' | 'system' | 'unknown';
export interface LicInfo { kind: LicKind; /** One line: who makes it, or the licence. */ note: string; family: string }

const squash = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');

/**
 * Free fonts that look closest to well-known paid ones, closest first. Chosen by eye
 * (proportions, the shape of a, g and R, stroke ends), not by name.
 */
const PAID_ALT: [string[], string[]][] = [
  [['Söhne', 'Soehne', 'Söhne Breit', 'Soehne Breit'], ['Inter', 'Inter Tight', 'Public Sans']],
  [['Circular', 'Circular Std', 'Circular XX', 'Euclid Circular A', 'Euclid Circular B'], ['DM Sans', 'Plus Jakarta Sans', 'Outfit']],
  [['Graphik', 'Graphik Compact'], ['Inter', 'Figtree', 'Public Sans']],
  [['GT Walsheim', 'Cera Pro', 'Gilroy'], ['Plus Jakarta Sans', 'DM Sans', 'Outfit']],
  [['GT America', 'Neue Haas Grotesk', 'Neue Haas Grotesk Display', 'Helvetica Neue', 'Helvetica Now', 'Helvetica Now Display', 'Helvetica Now Text', 'Neue Helvetica', 'Neue Haas Unica', 'Univers', 'Univers Next'], ['Inter', 'Arimo', 'Public Sans']],
  [['Neue Montreal', 'PP Neue Montreal', "Suisse Int'l", 'Suisse Intl', 'ABC Diatype', 'Diatype', 'Akkurat', 'Maison Neue', 'Monument Grotesk', 'ABC Monument Grotesk', 'Untitled Sans', 'Calibre', 'Theinhardt'], ['Inter', 'Public Sans', 'Inter Tight']],
  [['Founders Grotesk', 'Aktiv Grotesk', 'Trade Gothic Next', 'Acumin Pro'], ['Archivo', 'Inter Tight', 'Public Sans']],
  [['Gotham', 'Proxima Nova', 'Mont', 'Nexa'], ['Montserrat', 'Figtree', 'Nunito Sans']],
  [['Gotham Rounded', 'Proxima Soft', 'GT Maru', 'Cera Round Pro'], ['Nunito', 'Varela Round', 'M PLUS Rounded 1c']],
  [['Avenir Next', 'Avenir'], ['Nunito Sans', 'Mulish', 'Figtree']],
  [['Futura Now', 'Futura PT', 'Futura'], ['Jost', 'League Spartan', 'Outfit']],
  [['Frutiger', 'Neue Frutiger', 'Whitney', 'Myriad Pro'], ['Source Sans 3', 'Hind', 'PT Sans']],
  [['DIN Next'], ['Barlow', 'Titillium Web']],
  [['Apercu', 'Apercu Pro', 'Brown'], ['Work Sans', 'DM Sans', 'Outfit']],
  [['Aeonik', 'Aeonik Pro', 'Whyte', 'ABC Whyte', 'Styrene A', 'Styrene B'], ['Manrope', 'Inter', 'Space Grotesk']],
  [['ABC Favorit', 'Favorit', 'Sharp Grotesk', 'Right Grotesk', 'PP Right Grotesk'], ['Space Grotesk', 'Work Sans', 'Archivo']],
  [['Degular', 'Obviously'], ['Rubik', 'Figtree', 'Archivo']],
  [['Druk', 'Druk Text', 'Knockout', 'Tungsten'], ['Anton', 'Oswald', 'Bebas Neue']],
  [['Druk Wide'], ['Archivo Black', 'Dela Gothic One']],
  [['Recoleta', 'Recoleta Alt'], ['Fraunces', 'Young Serif']],
  [['Canela', 'Canela Text', 'Ogg', 'Ogg Text', 'GT Super', 'GT Sectra', 'Domaine Display'], ['Playfair Display', 'Fraunces', 'Gloock']],
  [['Editorial New', 'PP Editorial New'], ['Instrument Serif', 'Newsreader', 'Playfair Display']],
  [['Tiempos', 'Tiempos Text', 'Publico', 'Publico Text', 'Lyon Text', 'Mercury', 'Mercury Text', 'GT Alpina', 'Domaine Text', 'Signifier'], ['Source Serif 4', 'Newsreader', 'Merriweather']],
  [['Tiempos Headline', 'Publico Headline', 'Lyon Display', 'Financier Display'], ['Newsreader', 'Playfair Display', 'Source Serif 4']],
  [['Minion Pro'], ['Crimson Pro', 'EB Garamond']],
  [['Sentinel', 'Archer', 'Guardian Egyptian'], ['Roboto Slab', 'Zilla Slab']],
  [['Söhne Mono', 'Soehne Mono', 'GT America Mono', 'Akkurat Mono', 'Maison Neue Mono', 'Aeonik Mono', 'Berkeley Mono', 'Operator Mono', 'SF Mono', 'Founders Grotesk Mono', 'ABC Diatype Mono', 'Basis Grotesque Mono', 'Apercu Mono', 'Atlas Typewriter', 'Vulf Mono', 'PP Supply Mono'], ['JetBrains Mono', 'IBM Plex Mono', 'Roboto Mono']],
  [['SF Pro', 'SF Pro Display', 'SF Pro Text', 'San Francisco', 'SF Compact'], ['Inter', 'Public Sans']],
  [['SF Pro Rounded'], ['Nunito', 'Varela Round']],
  [['New York'], ['Source Serif 4', 'Newsreader']],
];
const ALT = new Map<string, string[]>();
for (const [names, alts] of PAID_ALT) for (const n of names) ALT.set(squash(n), alts);

/** A paid font's closest free fonts, by name; falls back to a safe pick of the same kind. */
export function freeAltsFor(family: string): string[] {
  const s = squash(family);
  const exact = ALT.get(s);
  if (exact) return exact;
  // "Graphik Web", "Circular Std Book": the longest known name the family starts with.
  let best: [string, string[]] | null = null;
  for (const [k, v] of ALT) if (k.length >= 4 && s.startsWith(k) && (!best || k.length > best[0].length)) best = [k, v];
  if (best) return best[1];
  if (/mono|code|courier|typewriter/i.test(family)) return ['JetBrains Mono', 'IBM Plex Mono', 'Roboto Mono'];
  if (/serif|text|display|garamond|caslon|bodoni|didot/i.test(family) && !/sans|grotesk|gothic/i.test(family)) return ['Source Serif 4', 'Newsreader', 'Playfair Display'];
  return ['Inter', 'DM Sans', 'Public Sans'];
}

const LIC_NAME: Record<string, string> = { OFL: 'Open Font License', APACHE: 'Apache License', UFL: 'Ubuntu Font Licence' };

/** Which kind of licence a font family has, with a short note. */
export function licenceOf(family: string): LicInfo {
  const gf = googleFamily(family);
  if (gf) return { kind: 'free', note: gf.l ? LIC_NAME[gf.l] ?? 'Free on Google Fonts' : 'Free on Google Fonts', family };
  const known = knownFont(family);
  // Fonts that come with macOS or Windows (Helvetica Neue, Avenir, Arial) are fine in a design file.
  if (systemClassification(family) && known?.licence !== 'apple') return { kind: 'system', note: 'Comes with Mac or Windows', family };
  if (known?.licence === 'apple') return { kind: 'system', note: 'Free for Apple platforms only', family };
  if (known && known.licence !== 'commercial') return { kind: 'free', note: known.licence === 'OFL' ? 'Open Font License' : `Free from ${known.by}`, family };
  if (known) return { kind: 'paid', note: `Sold by ${known.by}`, family };
  const free = freeFont(family);
  if (free) return { kind: 'free', note: 'Free to use', family };
  return { kind: 'unknown', note: 'Not in any free or commercial list we know. Check where your team got it before you share this file.', family };
}
