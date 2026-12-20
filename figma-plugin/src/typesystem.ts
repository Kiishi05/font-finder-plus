// Make a type system: pick a heading, a body and (if you like) a code font, say what it is
// for and the industry, and get advice on the pairing and a full set of text styles
// (Display to Caption, labels, buttons, links, code) sized for that screen. No Figma API
// here, so it can be tested on its own; the plugin builds the styles and the style guide
// from the payload this makes, the same way it does for a website.
import { googleFamily, googleFontsUrl } from '../../src/shared/catalog';
import { FIGMA_MARK, type FigmaFont, type FigmaPayload, type FigmaStyle } from '../../src/shared/figma-payload';
import { isRoundedFamily, pairsFor, shapeOf } from '../../src/shared/similar';
import type { Classification, LicenseType } from '../../src/shared/types';
import { licenceOf } from './licence';

export type Platform = 'web' | 'phone' | 'tablet' | 'desktop';
export type Industry = 'tech' | 'finance' | 'health' | 'education' | 'kids' | 'fashion' | 'food' | 'editorial' | 'legal' | 'creative' | 'art' | 'architecture' | 'retail' | 'travel' | 'sports' | 'games' | 'music' | 'nonprofit' | 'beauty' | 'automotive' | 'advertising' | 'photography' | 'film' | 'interior' | 'realestate' | 'luxury' | 'events' | 'crypto' | 'ai' | 'science' | 'energy' | 'consulting' | 'construction' | 'pets' | 'faith' | 'marketing' | 'other';
export type FontRole = 'heading' | 'body' | 'code';
export interface TsInput { heading: string; body: string; code: string | null; platform: Platform; industry: Industry }
export interface Advice { tone: 'ok' | 'warn' | 'info'; /** A few words, shown in bold. */ title: string; text: string; swaps?: { role: FontRole; family: string }[] }

export const PLATFORMS: { id: Platform; label: string; note: string }[] = [
  { id: 'web', label: 'Website', note: 'Desktop, tablet and phone sizes, as variable modes' },
  { id: 'phone', label: 'Phone app', note: 'Sizes for a phone screen' },
  { id: 'tablet', label: 'Tablet app', note: 'Sizes for a tablet screen' },
  { id: 'desktop', label: 'Desktop app', note: 'Sizes for a desktop screen' },
];

interface IndustryInfo {
  label: string;
  /** Kinds of font this industry usually stays away from, and why. */
  avoid: { test: (f: string) => boolean; what: string; why: string }[];
  /** Looks that feel wrong here, as a heading or as body text. */
  off?: Style[];
  heading: string[];
  body: string[];
  /** Said when the fonts fit. */
  fits: string;
}
/**
 * The look of a font, the way a designer sorts them: what people feel before they read a word.
 * Measured from the letters (contrast, width, the "a"), with the catalogue's kind.
 */
export type Style = 'elegant' | 'book' | 'slab' | 'grotesk' | 'geometric' | 'humanist' | 'rounded' | 'condensed' | 'mono' | 'script' | 'display' | 'chunky';
/** Serifs drawn for big sizes: headings that stand apart from a serif made for reading. */
const SANS_BODIES = ['Inter', 'Source Sans 3', 'IBM Plex Sans', 'DM Sans', 'Work Sans', 'Public Sans'];
const DISPLAY_SERIFS = ['Playfair Display', 'DM Serif Display', 'Instrument Serif', 'Fraunces', 'Young Serif', 'Gloock', 'Bodoni Moda', 'Abril Fatface'];

export function styleOf(family: string): Style | null {
  const k = kindOf(family);
  if (k === 'mono') return 'mono';
  if (k === 'script') return 'script';
  if (isRoundedFamily(family)) return 'rounded';
  const s = shapeOf(family);
  if (k === 'unknown' || !s) return null;
  const con = s.contrast ?? 1;
  if (k === 'serif') {
    if (/\bSlab\b/i.test(family) || con < 1.35) return 'slab';
    // Capitals only (Cinzel, Trajan-like): carved, classical.
    if (s.x / s.cap >= 0.85) return 'elegant';
    return con >= 2.85 ? 'elegant' : 'book';
  }
  if (k === 'display') {
    if (con >= 4) return 'elegant';
    // Joined-up, slanted letters (Lobster): a script, whatever the catalogue says.
    if ((s.sq ?? 1) < 0.7) return 'script';
    if (s.w >= 0.68 || (s.stem ?? 0) >= 0.17 || /\b(Pixel|2P|Bit|Bungee|Blocks?)\b/i.test(family)) return 'chunky';
    if ((s.round ?? 0) >= 0.95 && (s.tl ?? 1) < 0.75) return 'rounded';
    return 'display';
  }
  // Sans.
  if (con >= 4) return 'elegant';
  if (s.w <= 0.46 || s.x / s.cap >= 0.95 || /\b(Condensed|Compressed|Narrow)\b/.test(family)) return 'condensed';
  if (s.a2 === 0 || ((s.round ?? 0) >= 0.99 && (s.ap ?? 1) < 0.4)) return 'geometric';
  if ((s.ap ?? 0) >= 0.4) return 'humanist';
  return 'grotesk';
}
/** What each look says, in a few words (shown under "may not suit"). */
const FEELS: Record<Style, string> = {
  elegant: 'High-contrast serifs feel formal and grown-up',
  book: 'Traditional book serifs feel classic and serious',
  slab: 'Slab serifs feel sturdy and rugged',
  grotesk: 'Plain sans serifs feel neutral and businesslike',
  geometric: 'Geometric sans serifs feel modern and clean',
  humanist: 'Open sans serifs feel friendly and plain',
  rounded: 'Rounded letters feel soft and playful',
  condensed: 'Tall, narrow letters feel loud and urgent',
  mono: 'Mono letters feel technical, like code',
  script: 'Handwritten letters feel casual and personal',
  display: 'Decorative letters can feel like a gimmick',
  chunky: 'Chunky display letters feel like a toy or a game',
};

const isKind = (k: Classification) => (f: string) => kindOf(f) === k;
const rounded = (f: string) => isRoundedFamily(f);
const SCRIPT = { test: isKind('script'), what: 'a handwritten font', why: 'reads as too casual' };
const DISPLAY_BODY = { test: isKind('display'), what: 'a decorative display font', why: 'can feel like a gimmick' };
export const INDUSTRIES: Record<Industry, IndustryInfo> = {
  tech: { label: 'Tech and software', off: ['script', 'elegant', 'chunky'], avoid: [SCRIPT], heading: ['Inter', 'Geist', 'Space Grotesk', 'Manrope'], body: ['Inter', 'Geist', 'IBM Plex Sans'], fits: 'Clean, even shapes suit software and data.' },
  finance: { label: 'Finance and banking', off: ['script', 'rounded', 'display', 'chunky', 'condensed'], avoid: [SCRIPT, DISPLAY_BODY, { test: rounded, what: 'a rounded font', why: 'reads as too playful' }], heading: ['Inter', 'IBM Plex Sans', 'Source Serif 4', 'Manrope'], body: ['Inter', 'IBM Plex Sans', 'Public Sans'], fits: 'Steady, sober shapes build trust.' },
  health: { label: 'Health and care', off: ['script', 'chunky', 'condensed', 'display'], avoid: [SCRIPT, DISPLAY_BODY], heading: ['Nunito Sans', 'Source Sans 3', 'Lora', 'DM Sans'], body: ['Source Sans 3', 'Nunito Sans', 'Atkinson Hyperlegible'], fits: 'Open, friendly shapes that stay easy to read.' },
  education: { label: 'Education', off: ['script', 'chunky', 'condensed'], avoid: [SCRIPT], heading: ['Lexend', 'Fraunces', 'Nunito', 'Literata'], body: ['Lexend', 'Atkinson Hyperlegible', 'Literata'], fits: 'Clear letters that are easy for every reader.' },
  kids: { label: 'Kids and play', off: ['elegant', 'condensed', 'mono', 'book'], avoid: [], heading: ['Baloo 2', 'Fredoka', 'Nunito', 'Sniglet'], body: ['Nunito', 'Andika', 'Lexend'], fits: 'Soft, friendly shapes suit young readers.' },
  fashion: { label: 'Fashion', off: ['rounded', 'chunky', 'mono', 'slab'], avoid: [{ test: rounded, what: 'a rounded font', why: 'reads as casual, not refined' }], heading: ['Playfair Display', 'Bodoni Moda', 'Cormorant Garamond', 'Italiana'], body: ['Jost', 'Montserrat', 'Inter'], fits: 'High contrast and fine detail feel refined.' },
  food: { label: 'Food and drink', off: ['mono', 'chunky'], avoid: [], heading: ['Fraunces', 'Young Serif', 'DM Serif Display', 'Bricolage Grotesque'], body: ['DM Sans', 'Work Sans', 'Inter'], fits: 'Warm shapes with character suit food.' },
  editorial: { label: 'News and publishing', off: ['rounded', 'chunky', 'script', 'display'], avoid: [SCRIPT, { test: rounded, what: 'a rounded font', why: 'reads as too light' }], heading: ['Newsreader', 'Playfair Display', 'Source Serif 4', 'Fraunces'], body: ['Source Serif 4', 'Newsreader', 'Literata', 'Inter'], fits: 'Book-like text faces are made for long reading.' },
  legal: { label: 'Legal and government', off: ['script', 'rounded', 'display', 'chunky', 'condensed'], avoid: [SCRIPT, DISPLAY_BODY, { test: rounded, what: 'a rounded font', why: 'reads as too playful' }], heading: ['Public Sans', 'Source Serif 4', 'Libre Baskerville', 'IBM Plex Sans'], body: ['Public Sans', 'Source Sans 3', 'Source Serif 4'], fits: 'Plain, formal shapes read as serious and fair.' },
  creative: { label: 'Creative studio', off: [], avoid: [], heading: ['Syne', 'Space Grotesk', 'Instrument Serif', 'Bricolage Grotesque'], body: ['Inter', 'DM Sans', 'Instrument Sans'], fits: 'Room for character: let the heading lead.' },
  art: { label: 'Art and design', off: [], avoid: [], heading: ['Instrument Serif', 'Syne', 'Fraunces', 'DM Serif Display'], body: ['Inter', 'DM Sans', 'Instrument Sans'], fits: 'Expressive headings with a quiet body let the work lead.' },
  architecture: { label: 'Architecture', off: ['script', 'rounded', 'chunky'], avoid: [SCRIPT, { test: rounded, what: 'a rounded font', why: 'reads as too soft' }], heading: ['Manrope', 'Archivo', 'Cormorant Garamond', 'Jost'], body: ['Inter', 'Manrope', 'Work Sans'], fits: 'Precise, geometric shapes echo built space.' },
  retail: { label: 'Shopping and retail', off: ['chunky', 'mono'], avoid: [SCRIPT], heading: ['DM Sans', 'Outfit', 'Plus Jakarta Sans', 'Playfair Display'], body: ['Inter', 'DM Sans', 'Plus Jakarta Sans'], fits: 'Clear, friendly shapes keep prices and products easy to scan.' },
  travel: { label: 'Travel and hospitality', off: ['mono', 'chunky'], avoid: [], heading: ['Fraunces', 'Playfair Display', 'Outfit', 'DM Serif Display'], body: ['Inter', 'DM Sans', 'Nunito Sans'], fits: 'Warm headings invite; a plain body keeps bookings clear.' },
  sports: { label: 'Sports and fitness', off: ['elegant', 'script', 'book'], avoid: [SCRIPT], heading: ['Oswald', 'Barlow Condensed', 'Anton', 'Archivo'], body: ['Barlow', 'Inter', 'Archivo'], fits: 'Strong, condensed headings feel fast and bold.' },
  games: { label: 'Games', off: ['elegant', 'book', 'script'], avoid: [], heading: ['Press Start 2P', 'Bungee', 'Russo One', 'Space Grotesk'], body: ['Inter', 'Rubik', 'Space Grotesk'], fits: 'Headings can play; keep the body easy to read.' },
  music: { label: 'Music and entertainment', off: [], avoid: [], heading: ['Syne', 'Bebas Neue', 'Anton', 'Unbounded'], body: ['Inter', 'DM Sans', 'Manrope'], fits: 'Loud, poster-like headings suit shows and releases.' },
  nonprofit: { label: 'Charity and non-profit', off: ['display', 'chunky', 'condensed'], avoid: [DISPLAY_BODY], heading: ['Source Serif 4', 'Nunito Sans', 'Lora', 'Public Sans'], body: ['Source Sans 3', 'Public Sans', 'Nunito Sans'], fits: 'Honest, open shapes build trust.' },
  beauty: { label: 'Beauty and wellness', off: ['chunky', 'condensed', 'mono', 'slab'], avoid: [], heading: ['Cormorant Garamond', 'Italiana', 'Playfair Display', 'Marcellus'], body: ['Jost', 'Lato', 'Nunito Sans'], fits: 'Light, elegant shapes feel calm and cared for.' },
  automotive: { label: 'Cars and transport', off: ['script', 'rounded', 'elegant', 'book'], avoid: [SCRIPT, { test: rounded, what: 'a rounded font', why: 'reads as too soft' }], heading: ['Archivo', 'Barlow', 'Saira', 'Rajdhani'], body: ['Inter', 'Barlow', 'Archivo'], fits: 'Wide, engineered shapes feel solid and fast.' },
  advertising: { label: 'Advertising and art direction', off: [], avoid: [], heading: ['Syne', 'Instrument Serif', 'Bricolage Grotesque', 'Anton'], body: ['Inter', 'DM Sans', 'Instrument Sans'], fits: 'Bold headings sell the idea; a plain body keeps it clear.' },
  marketing: { label: 'Marketing and agencies', off: ['script', 'chunky'], avoid: [SCRIPT], heading: ['Plus Jakarta Sans', 'Bricolage Grotesque', 'Outfit', 'Space Grotesk'], body: ['Inter', 'DM Sans', 'Plus Jakarta Sans'], fits: 'Confident, friendly shapes that read fast.' },
  photography: { label: 'Photography', off: ['chunky', 'rounded'], avoid: [], heading: ['Cormorant Garamond', 'Instrument Serif', 'Jost', 'Syne'], body: ['Inter', 'Jost', 'DM Sans'], fits: 'Quiet, thin type steps back so the pictures lead.' },
  film: { label: 'Film and video', off: ['rounded', 'chunky'], avoid: [], heading: ['Bebas Neue', 'Oswald', 'Playfair Display', 'Syne'], body: ['Inter', 'DM Sans', 'Manrope'], fits: 'Tall, poster-like headings feel cinematic.' },
  interior: { label: 'Interior design', off: ['chunky', 'rounded', 'mono'], avoid: [], heading: ['Cormorant Garamond', 'Marcellus', 'Jost', 'DM Serif Display'], body: ['Jost', 'Inter', 'Lato'], fits: 'Elegant, airy shapes feel styled and calm.' },
  realestate: { label: 'Real estate', off: ['script', 'rounded', 'chunky'], avoid: [SCRIPT, { test: rounded, what: 'a rounded font', why: 'reads as too casual' }], heading: ['Playfair Display', 'Manrope', 'DM Serif Display', 'Outfit'], body: ['Inter', 'Manrope', 'DM Sans'], fits: 'Solid, polished shapes build trust in big buys.' },
  luxury: { label: 'Luxury and jewellery', off: ['rounded', 'chunky', 'condensed', 'mono', 'slab'], avoid: [{ test: rounded, what: 'a rounded font', why: 'reads as casual, not refined' }], heading: ['Bodoni Moda', 'Cormorant Garamond', 'Italiana', 'Cinzel'], body: ['Jost', 'Lato', 'Inter'], fits: 'High contrast and fine serifs feel rare and costly.' },
  events: { label: 'Weddings and events', off: ['chunky', 'mono', 'condensed'], avoid: [], heading: ['Cormorant Garamond', 'Playfair Display', 'Great Vibes', 'Italiana'], body: ['Lato', 'Jost', 'Nunito Sans'], fits: 'Graceful headings feel special; keep details plain.' },
  crypto: { label: 'Crypto and Web3', off: ['script', 'book', 'elegant'], avoid: [SCRIPT], heading: ['Space Grotesk', 'Unbounded', 'Sora', 'Geist'], body: ['Inter', 'Geist', 'Sora'], fits: 'Sharp, technical shapes feel new and precise.' },
  ai: { label: 'AI products', off: ['script', 'chunky'], avoid: [SCRIPT], heading: ['Geist', 'Inter', 'Instrument Serif', 'Sora'], body: ['Inter', 'Geist', 'IBM Plex Sans'], fits: 'Calm, neutral shapes keep the product clear.' },
  science: { label: 'Science and research', off: ['script', 'display', 'chunky', 'rounded'], avoid: [SCRIPT, DISPLAY_BODY], heading: ['IBM Plex Sans', 'Source Serif 4', 'Inter', 'Newsreader'], body: ['Source Serif 4', 'IBM Plex Sans', 'Inter'], fits: 'Plain, exact shapes suit facts and data.' },
  energy: { label: 'Energy and sustainability', off: ['script', 'chunky'], avoid: [SCRIPT], heading: ['Manrope', 'Outfit', 'Fraunces', 'DM Sans'], body: ['Inter', 'DM Sans', 'Nunito Sans'], fits: 'Fresh, open shapes feel clean and hopeful.' },
  consulting: { label: 'Consulting and business', off: ['script', 'display', 'chunky', 'rounded'], avoid: [SCRIPT, DISPLAY_BODY], heading: ['Inter', 'Source Serif 4', 'Manrope', 'Libre Baskerville'], body: ['Inter', 'Source Sans 3', 'IBM Plex Sans'], fits: 'Plain, steady shapes look expert and sure.' },
  construction: { label: 'Construction and industry', off: ['script', 'rounded', 'elegant'], avoid: [SCRIPT, { test: rounded, what: 'a rounded font', why: 'reads as too soft' }], heading: ['Archivo', 'Oswald', 'Barlow Condensed', 'Roboto Condensed'], body: ['Inter', 'Barlow', 'Roboto'], fits: 'Strong, square shapes feel tough and reliable.' },
  pets: { label: 'Pets and animals', off: ['elegant', 'condensed', 'mono'], avoid: [], heading: ['Fredoka', 'Baloo 2', 'Nunito', 'Bricolage Grotesque'], body: ['Nunito', 'DM Sans', 'Nunito Sans'], fits: 'Soft, warm shapes feel friendly and caring.' },
  faith: { label: 'Faith and community', off: ['chunky', 'condensed', 'mono'], avoid: [DISPLAY_BODY], heading: ['Lora', 'Cormorant Garamond', 'Source Serif 4', 'Nunito Sans'], body: ['Source Sans 3', 'Lato', 'Nunito Sans'], fits: 'Warm, timeless shapes feel welcoming.' },
  other: { label: 'Something else', avoid: [], heading: [], body: [], fits: '' },
};

const MONOS = ['JetBrains Mono', 'Geist Mono', 'IBM Plex Mono', 'Source Code Pro', 'Roboto Mono'];

/** Serif, sans, mono, display or script: from the font catalogue, or the name. */
export function kindOf(family: string): Classification {
  if (/\b(mono|code|courier|consol|menlo)/i.test(family)) return 'mono';
  const g = googleFamily(family);
  if (g) return g.c;
  if (/\bserif\b/i.test(family) && !/sans/i.test(family)) return 'serif';
  if (/\bsans\b|grotesk|grotesque|gothic/i.test(family)) return 'sans';
  return 'unknown';
}
const kindWord = (k: Classification) => (k === 'unknown' ? 'font' : k === 'sans' ? 'sans serif' : k === 'display' ? 'display font' : k === 'script' ? 'script' : k);
const weightsOf = (family: string) => (googleFamily(family)?.w ?? []).filter((w) => !w.endsWith('i')).map(Number);
/** "AI products" stays "AI products", "Crypto and Web3" becomes "crypto and Web3". */
const lowerLabel = (l: string) => l.split(' ').map((w) => (/^[A-Z0-9]+$|\d/.test(w) ? w : w.toLowerCase())).join(' ');
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Can this font set paragraphs? Display and script fonts, all-caps, condensed, hairline
 * or very heavy faces cannot; a body font also needs a regular and a bold weight.
 */
export function canSetParagraphs(family: string): boolean {
  const k = kindOf(family);
  if (k === 'display' || k === 'script' || k === 'mono') return false;
  if (/\b(Condensed|Compressed|Narrow|Display|Poster|Stencil|Inline|Outline|Shadow|Decorative|Caps|SC)\b/.test(family)) return false;
  const s = shapeOf(family);
  if (s && (s.x / s.cap >= 0.85 || s.w <= 0.46 || (s.stem != null && (s.stem < 0.06 || s.stem >= 0.14)))) return false;
  const w = weightsOf(family);
  return !w.length || (w.some((x) => x <= 450) && w.some((x) => x >= 600));
}

/** Advice on the fonts picked: the pairing, the body font, the code font and the industry. */
export function adviseType(i: TsInput, has: (family: string) => boolean): Advice[] {
  const out: Advice[] = [];
  const hk = kindOf(i.heading);
  const bk = kindOf(i.body);
  const ind0 = INDUSTRIES[i.industry];
  // Never suggest a font that the industry advice would then flag.
  const suits = (f: string) => { const st = styleOf(f); return !st || !(ind0.off ?? []).includes(st); };
  const pick = (role: FontRole, list: string[], not: string[] = []) =>
    [...new Set(list)].filter((f) => has(f) && suits(f) && ![...not, i.heading, i.body, i.code ?? ''].some((n) => n && same(n, f))).slice(0, 3).map((family) => ({ role, family }));
  const hShape = shapeOf(i.heading);
  const bShape = shapeOf(i.body);
  const ind = INDUSTRIES[i.industry];

  // The body font has to set paragraphs.
  const bodyOk = canSetParagraphs(i.body);
  if (!bodyOk) {
    const partners = hShape ? pairsFor(hShape, hk, { exclude: i.heading, usedAs: 'heading', limit: 8 }).filter((p) => p.role === 'body').map((p) => p.family) : [];
    out.push({ tone: 'warn', title: `${i.body} is hard to read in paragraphs`, text: `Made for big sizes, so long text in it is tiring.`, swaps: pick('body', [...partners, ...ind.body, 'Inter', 'Source Serif 4'], [i.heading, i.body]) });
  }

  // How the two go together.
  if (same(i.heading, i.body)) {
    out.push({ tone: 'ok', title: 'One family for everything', text: `Contrast comes from size and weight. Simple and consistent.` });
  } else if (bodyOk) {
    const proven = hShape ? pairsFor(hShape, hk, { exclude: i.heading, usedAs: 'heading', limit: 12 }).find((p) => p.role === 'body' && same(p.family, i.body)) : undefined;
    if (proven && /^(A proven pairing|From the same type family)/.test(proven.reason)) {
      out.push({ tone: 'ok', title: /^From the same/.test(proven.reason) ? 'From the same family' : 'A proven pairing', text: proven.reason.replace(/^(A proven pairing|From the same type family):\s*/, '') });
    } else if (styleOf(i.heading) === 'condensed' && styleOf(i.body) !== 'condensed') {
      out.push({ tone: 'ok', title: 'Clear contrast', text: `Tall, narrow headings stand apart from a regular-width body.` });
    } else if (hk === bk && (hk === 'sans' || hk === 'serif')) {
      // Almost the same only when the letters match too: the same a and g, the same contrast and openness.
      const close = hShape && bShape && Math.abs(hShape.x / hShape.cap - bShape.x / bShape.cap) < 0.05 && Math.abs(hShape.w - bShape.w) < 0.05
        && hShape.g2 === bShape.g2 && hShape.a2 === bShape.a2 && Math.abs((hShape.contrast ?? 1) - (bShape.contrast ?? 1)) < 0.12 && Math.abs((hShape.ap ?? 0) - (bShape.ap ?? 0)) < 0.05;
      // Headings that suit the industry first, then proven partners for the body font.
      // Only headings of another kind give the contrast asked for: a serif (or display) with a sans body,
      // a sans with a serif body. Never another sans like Poppins next to Inter.
      // With a serif body, the contrast comes from a display serif made for big sizes (Playfair, DM Serif Display),
      // not from a plain body sans like Inter or Roboto.
      const other = (f: string) => { const k = kindOf(f); return bk === 'serif' ? (k === 'serif' || k === 'display') && DISPLAY_SERIFS.includes(f) : k !== bk && k !== 'mono' && k !== 'script'; };
      const fallback = bk === 'serif' ? DISPLAY_SERIFS : ['Fraunces', 'Playfair Display', 'Instrument Serif', 'Newsreader', 'DM Serif Display'];
      const heads = [...(i.industry === 'other' ? [] : ind.heading), ...(bShape ? pairsFor(bShape, bk, { exclude: i.body, usedAs: 'body', limit: 12 }).filter((p) => p.role === 'heading').map((p) => p.family) : []), ...fallback].filter((f) => !same(f, i.heading) && styleOf(f) !== styleOf(i.body) && other(f));
      // Two serifs: keep the serif heading and offer a sans body, the usual way to get contrast.
      const sansBodies = [...(hShape ? pairsFor(hShape, hk, { exclude: i.heading, usedAs: 'heading', limit: 12 }).filter((p) => p.role === 'body').map((p) => p.family) : []), ...(i.industry === 'other' ? [] : ind.body), ...SANS_BODIES]
        .filter((f) => kindOf(f) === 'sans' && canSetParagraphs(f));
      if (close) out.push({ tone: 'warn', title: `${i.heading} and ${i.body} look almost the same`, text: bk === 'serif' ? `Two serifs this alike look like a mistake. Keep ${i.heading} for headings and use a sans for body:` : `Two ${kindWord(hk)}s this alike look like a mistake. Change the heading to one of these:`, swaps: bk === 'serif' ? pick('body', sansBodies) : pick('heading', heads) });
      else if (bk === 'serif') out.push({ tone: 'info', title: `${i.heading} and ${i.body} are both serifs`, text: `Fine for an editorial look. For more contrast, keep ${i.heading} for headings and use a sans for body:`, swaps: pick('body', sansBodies) });
      else out.push({ tone: 'info', title: `${i.heading} and ${i.body} are both ${kindWord(hk)}s`, text: `Fine when headings are clearly bolder. For more contrast, try a heading like:`, swaps: pick('heading', heads) });
    } else if (hk === 'mono') {
      out.push({ tone: 'info', title: 'A mono heading feels technical', text: `Good for developer tools. Elsewhere a ${kindWord(bk === 'serif' ? 'sans' : 'serif')} heading feels warmer.` });
    } else {
      out.push({ tone: 'ok', title: 'Clear contrast', text: `A ${kindWord(hk)} heading with a ${kindWord(bk)} body is easy to read.` });
    }
    if (hShape && bShape && !same(i.heading, i.body) && hShape.x / hShape.cap < 0.95 && Math.abs(hShape.x / hShape.cap - bShape.x / bShape.cap) > 0.12) {
      out.push({ tone: 'info', title: 'Different lowercase heights', text: `Keep them on separate lines, not in one sentence.` });
    }
  }

  // Headings need a strong weight.
  const hw = weightsOf(i.heading);
  // Fonts drawn for big sizes (Instrument Serif, Playfair) have one weight on purpose: no advice.
  const hs = styleOf(i.heading);
  if (hw.length && hk !== 'display' && hk !== 'script' && hs !== 'elegant' && (hShape?.stem ?? 0) < 0.1 && !hw.some((w) => w >= 500)) {
    const light = Math.max(...hw) < 400;
    out.push({ tone: 'info', title: 'Headings may look thin', text: light ? `${i.heading} only comes in light weights. Set headings large.` : `${i.heading} has no bold weight. Set headings large so they still lead.` });
  }

  // Code needs a monospaced font.
  if (i.code && kindOf(i.code) !== 'mono') {
    out.push({ tone: 'warn', title: `${i.code} is not a mono font`, text: `Code and numbers will not line up.`, swaps: pick('code', MONOS, [i.code]) });
  }

  // The industry.
  if (i.industry !== 'other') {
    const misses: Advice[] = [];
    for (const [role, fam] of [['heading', i.heading], ['body', i.body]] as [FontRole, string][]) {
      if (role === 'body' && same(i.body, i.heading)) continue;
      const fits = (f: string) => { const st = styleOf(f); return !st || !(ind.off ?? []).includes(st); };
      const swaps = () => pick(role, (role === 'heading' ? ind.heading : ind.body).filter(fits), [fam]);
      const st = styleOf(fam);
      const a = ind.avoid.find((x) => x.test(fam));
      if (st && (ind.off ?? []).includes(st)) misses.push({ tone: 'warn', title: `${fam} may not suit ${lowerLabel(ind.label)}`, text: `${FEELS[st]}.`, swaps: swaps() });
      else if (a) misses.push({ tone: 'warn', title: `${fam} may not suit ${lowerLabel(ind.label)}`, text: `${a.what[0].toUpperCase()}${a.what.slice(1)} ${a.why} here.`, swaps: swaps() });
    }
    if (i.industry === 'kids' && !misses.length && !rounded(i.heading) && hk !== 'display') {
      misses.push({ tone: 'info', title: 'A friendlier heading for kids', text: `A rounded or playful heading feels friendlier.`, swaps: pick('heading', ind.heading, [i.heading]) });
    }
    if (misses.length) out.push(...misses);
    else out.push({ tone: 'ok', title: `Suits ${lowerLabel(ind.label)}`, text: ind.fits });
  }
  // One note about the heading is enough: the industry's own suggestion wins over "both sans serifs".
  const both = out.find((a) => a.tone === 'info' && / are both /.test(a.title));
  if (both && out.some((a) => a !== both && a.swaps?.some((w) => w.role === 'heading'))) out.splice(out.indexOf(both), 1);
  return out;
}

// ------------------------------------------------------------- the styles

type Group = NonNullable<FigmaStyle['group']>;
interface RoleSpec { token: string; label: string; group: Group; font: FontRole; d: number; t: number; p: number; sample: string }
const ROLES: RoleSpec[] = [
  { token: 'display', label: 'Display', group: 'Headings', font: 'heading', d: 64, t: 52, p: 40, sample: 'Type that sets the tone' },
  { token: 'h1', label: 'Heading 1', group: 'Headings', font: 'heading', d: 48, t: 40, p: 32, sample: 'A clear heading for the page' },
  { token: 'h2', label: 'Heading 2', group: 'Headings', font: 'heading', d: 36, t: 32, p: 28, sample: 'A section heading' },
  { token: 'h3', label: 'Heading 3', group: 'Headings', font: 'heading', d: 28, t: 24, p: 22, sample: 'A smaller section' },
  { token: 'h4', label: 'Heading 4', group: 'Headings', font: 'heading', d: 22, t: 20, p: 18, sample: 'A card title' },
  { token: 'body-lg', label: 'Body large', group: 'Body', font: 'body', d: 18, t: 18, p: 17, sample: 'An opening paragraph, a little larger, that leads the reader into the page.' },
  { token: 'body', label: 'Body', group: 'Body', font: 'body', d: 16, t: 16, p: 16, sample: 'Good type is easy to read. It sets a steady pace and lets the words do the work, line after line.' },
  { token: 'body-sm', label: 'Body small', group: 'Body', font: 'body', d: 14, t: 14, p: 14, sample: 'Smaller text for notes, help and secondary details that still need to be read.' },
  { token: 'caption', label: 'Caption', group: 'Body', font: 'body', d: 12, t: 12, p: 12, sample: 'Caption under a picture · Updated 2 hours ago' },
  { token: 'label', label: 'Label', group: 'Buttons & labels', font: 'body', d: 14, t: 14, p: 13, sample: 'Email address' },
  { token: 'button', label: 'Button', group: 'Buttons & labels', font: 'body', d: 16, t: 16, p: 16, sample: 'Get started' },
  { token: 'link', label: 'Link', group: 'Buttons & labels', font: 'body', d: 16, t: 16, p: 16, sample: 'Read the full story' },
  { token: 'code', label: 'Code', group: 'Code', font: 'code', d: 14, t: 14, p: 13, sample: 'const total = price * 1.2;' },
];

const round = (v: number, step: number) => Math.round(v / step) * step;

/** Line height for a size: tight for big headings, open for reading. Kept on a 2px (4px when large) grid. */
export function lineHeightFor(token: string, size: number, xr: number | null): number {
  let k: number;
  if (['display', 'h1', 'h2', 'h3', 'h4'].includes(token)) k = size >= 48 ? 1.1 : size >= 32 ? 1.15 : size >= 24 ? 1.25 : 1.3;
  else if (token === 'button') k = 1.25;
  else if (token === 'label') k = 1.3;
  else if (token === 'caption') k = 1.35;
  else if (token === 'code') k = 1.6;
  else k = token === 'body-sm' ? 1.45 : 1.5;
  // Fonts with tall lowercase (a big x-height) need a little more room between lines.
  if (xr != null && xr > 0.74 && !['display', 'h1', 'h2', 'h3', 'h4', 'button', 'label'].includes(token)) k += 0.05;
  return round(size * k, size >= 32 ? 4 : 2);
}

/** Letter spacing as a share of the size: tighter as type gets bigger (less for serifs), a touch looser when small. */
export function trackingFor(token: string, size: number, kind: Classification): number {
  if (kind === 'mono') return 0;
  if (['display', 'h1', 'h2', 'h3', 'h4'].includes(token)) {
    const serif = kind === 'serif' || kind === 'display' || kind === 'script';
    if (size >= 48) return serif ? -0.015 : -0.025;
    if (size >= 32) return serif ? -0.01 : -0.02;
    if (size >= 24) return serif ? -0.005 : -0.015;
    return serif ? 0 : -0.01;
  }
  if (token === 'caption') return 0.01;
  if (token === 'label') return 0.005;
  return 0;
}

/** The weight for each role: headings bold enough for their kind, text regular. */
function weightFor(token: string, family: string): number {
  const k = kindOf(family);
  const have = weightsOf(family);
  const near = (w: number) => (have.length ? have.reduce((a, b) => (Math.abs(b - w) < Math.abs(a - w) ? b : a)) : w);
  if (['display', 'h1', 'h2', 'h3', 'h4'].includes(token)) {
    // Serifs and display faces look heavy when bold at large sizes; sans headings want weight.
    if (k === 'serif' || k === 'display' || k === 'script') return near(['h3', 'h4'].includes(token) ? 600 : 500);
    if (k === 'mono') return near(500);
    return near(token === 'display' ? 700 : 600);
  }
  if (token === 'button') return near(k === 'serif' ? 600 : 600);
  if (token === 'label' || token === 'link') return near(500);
  return near(400);
}

const LIC_NAME: Record<string, string> = { OFL: 'SIL Open Font License', APACHE: 'Apache License 2.0', UFL: 'Ubuntu Font Licence' };

function fontEntry(family: string, roles: string[], weights: number[]): FigmaFont {
  const g = googleFamily(family);
  let licence: FigmaFont['licence'];
  if (g) licence = { type: (g.l ?? 'OFL') as LicenseType, name: LIC_NAME[g.l ?? 'OFL'] ?? 'Free licence', short: 'Free to use, also in commercial work.', url: googleFontsUrl(family) };
  else {
    const info = licenceOf(family);
    const type: LicenseType = info.kind === 'paid' ? 'commercial' : info.kind === 'free' ? 'free-other' : info.kind;
    licence = { type, name: info.note || (type === 'commercial' ? 'Commercial licence' : 'Licence not known'), short: type === 'commercial' ? 'Needs a licence for each use.' : '', url: null };
  }
  return {
    key: family.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    name: family,
    cssFamily: family,
    catalogFamily: g ? family : null,
    classification: kindOf(family),
    kind: 'local',
    licence,
    source: g ? 'google' : 'figma',
    host: null,
    foundry: null,
    designers: g?.d ?? [],
    getIt: g ? { label: 'Google Fonts (free)', url: googleFontsUrl(family) } : null,
    weights: [...new Set(weights)].sort((a, b) => a - b).map(String),
    italic: false,
    roles,
    elements: 0,
    standIn: null,
    alternatives: [],
    preview: null,
    previewText: family,
  };
}

/** The type system as a payload the plugin builds like a website's: fonts, then one style per role. */
export function makeTypeSystem(i: TsInput, name = 'Type system'): FigmaPayload {
  const famOf = (r: FontRole) => (r === 'heading' ? i.heading : r === 'body' ? i.body : i.code ?? '');
  const roles = ROLES.filter((r) => r.font !== 'code' || !!i.code);
  const used = new Map<string, { roles: Set<string>; weights: number[] }>();
  const styles: FigmaStyle[] = [];
  for (const r of roles) {
    const family = famOf(r.font);
    const kind = kindOf(family);
    const s = shapeOf(family);
    const xr = s ? s.x / s.cap : null;
    const at = (size: number) => ({ size, lineHeight: lineHeightFor(r.token, size, xr) });
    const main = i.platform === 'phone' ? r.p : i.platform === 'tablet' ? r.t : r.d;
    const weight = weightFor(r.token, family);
    const e = used.get(family) ?? { roles: new Set<string>(), weights: [] };
    e.roles.add(r.font === 'heading' ? 'heading' : r.font === 'code' ? 'code' : r.group === 'Buttons & labels' ? 'button' : 'body');
    e.weights.push(weight);
    used.set(family, e);
    styles.push({
      name: r.token,
      fontKey: family.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      fontName: family,
      cssFamily: family,
      weight: String(weight),
      style: 'normal',
      size: main,
      lineHeight: lineHeightFor(r.token, main, xr),
      letterSpacing: Math.round(trackingFor(r.token, main, kind) * main * 100) / 100,
      paragraphSpacing: ['body-lg', 'body', 'body-sm'].includes(r.token) ? Math.round(main * 0.75) : 0,
      transform: 'none',
      sample: r.sample,
      count: 0,
      group: r.group,
      label: r.label,
      token: r.token,
      screens: i.platform === 'web' ? { desktop: at(r.d), tablet: at(r.t), phone: at(r.p) } : undefined,
    });
  }
  return {
    mark: FIGMA_MARK,
    version: 1,
    site: { host: name, url: '', title: name },
    scannedAt: new Date().toISOString(),
    fonts: [...used].map(([family, e]) => fontEntry(family, [...e.roles], e.weights)),
    styles,
    scale: null,
  };
}
