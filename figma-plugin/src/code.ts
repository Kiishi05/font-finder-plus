// Fynder for Figma. Takes what the browser extension copied (a
// website's fonts and text styles), shows which fonts this Figma has, and builds
// text styles, variables and a specimen page. Free stand-ins fill in for fonts
// that are not installed; "Check again" swaps the real fonts in once they are.
// It also fixes captured frames whose fonts Figma is missing, and copies the
// file's own text styles for the extension to try on a website.
import type { FigmaFont, FigmaPayload, FigmaStyle } from '../../src/shared/figma-payload';
import { familyIndex, findFamily, isItalicStyle, pickStyle, slug, textCase, weightOfStyle, type AvailableFont } from './match';
import { logoSvg } from '../../src/shared/logo';
import { freeAltsFor, licenceOf, type LicKind } from './licence';
import { guessRoles, letterSpacingEm, lineHeightPx, type FigmaLetterSpacing, type FigmaLineHeight, type WebStyle } from './web';

declare const __html__: string;

type Index = ReturnType<typeof familyIndex>;
interface Choice { key: string; family: string | null }
interface Opts { styles: boolean; variables: boolean; specimen: boolean; screens?: boolean; naming?: 'site' | 'role'; /** A folder in front of role names, so a Phone type system sits apart from the Website one. */ prefix?: string; /** The type system this one replaces: its page, variables and leftover styles go. */ replace?: string }
interface Saved { realNames: string[]; weight: string; italic: boolean; site: string; font: string; licence?: string }
interface Settings { variables: boolean; specimen: boolean; naming: 'site' | 'role' }
const DEFAULT_SETTINGS: Settings = { variables: true, specimen: true, naming: 'site' };

const UI_FAMILY = 'Inter';
const FALLBACKS: Record<string, string[]> = {
  mono: ['Roboto Mono', 'Source Code Pro', 'IBM Plex Mono', 'Geist Mono', 'JetBrains Mono', 'Courier New'],
  serif: ['Source Serif 4', 'Merriweather', 'Lora', 'Georgia', 'Times New Roman'],
  script: ['Dancing Script', 'Pacifico'],
};
/** Common sans serifs, for a missing font Fynder knows nothing about. */
const SANS = ['Inter', 'Arimo', 'Roboto', 'Helvetica Neue', 'Helvetica', 'Arial'];
const TIMEOUT = 8000;

figma.showUI(__html__, { width: 360, height: 640, themeColors: true });

let index: Index | null = null;
let lastPayload: FigmaPayload | null = null;
/** The specimen page made last, for "Go to the specimen page". */
let lastPageId: string | null = null;
async function getIndex(fresh = false): Promise<Index> {
  if (!index || fresh) index = familyIndex((await figma.listAvailableFontsAsync()).map((f) => f.fontName as AvailableFont));
  return index;
}

/** loadFontAsync with a time limit (it can hang on fonts that are not available). */
async function load(font: FontName): Promise<boolean> {
  try {
    await Promise.race([figma.loadFontAsync(font), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), TIMEOUT))]);
    return true;
  } catch {
    return false;
  }
}

const namesOf = (f: FigmaFont) => [f.name, f.cssFamily, f.catalogFamily];

/** What this Figma has for each font: the real family, and which stand-ins. */
async function check(p: FigmaPayload) {
  const ix = await getIndex(true);
  const status: Record<string, { real: string | null; standIns: Record<string, boolean> }> = {};
  for (const f of p.fonts) {
    const real = findFamily(ix, namesOf(f));
    const standIns: Record<string, boolean> = {};
    for (const s of [f.standIn?.family, ...f.alternatives.map((a) => a.family)]) if (s) standIns[s] = !!findFamily(ix, [s]);
    status[f.key] = { real: real?.family ?? null, standIns };
  }
  return status;
}

let uiFonts: { regular: FontName; medium: FontName; semibold: FontName; bold: FontName; mono: FontName } | null = null;
async function loadUiFonts() {
  if (uiFonts) return uiFonts;
  const ix = await getIndex();
  // Fynder's own font is Geist; Inter (always in Figma) when Geist is not available.
  const uiFam = findFamily(ix, ['Geist', UI_FAMILY]);
  const fam = uiFam ? uiFam.family : 'Inter';
  const styles = uiFam?.styles ?? ['Regular', 'Medium', 'Semi Bold', 'Bold'];
  const f = (w: number): FontName => ({ family: fam, style: pickStyle(styles, w, false) ?? 'Regular' });
  const monoFam = findFamily(ix, ['Geist Mono', 'Roboto Mono', 'JetBrains Mono', 'IBM Plex Mono', 'Source Code Pro']);
  const mono: FontName = monoFam ? { family: monoFam.family, style: pickStyle(monoFam.styles, 400, false) ?? 'Regular' } : f(400);
  uiFonts = { regular: f(400), medium: f(500), semibold: f(600), bold: f(700), mono };
  await Promise.all([load(uiFonts.regular), load(uiFonts.medium), load(uiFonts.semibold), load(uiFonts.bold)]);
  if (!(await load(mono))) uiFonts.mono = uiFonts.regular;
  return uiFonts;
}

/** The family to use for a font: the real one if installed, else the chosen stand-in, else Inter. */
function familyFor(f: FigmaFont, ix: Index, chosen: string | null): { family: string; styles: string[]; real: boolean } {
  const real = findFamily(ix, namesOf(f));
  if (real) return { ...real, real: true };
  const stand = findFamily(ix, [chosen, f.standIn?.family, ...f.alternatives.map((a) => a.family)]);
  if (stand) return { ...stand, real: false };
  // Nothing close is installed: at least keep the kind of font.
  const backup = findFamily(ix, FALLBACKS[f.classification] ?? []);
  if (backup) return { ...backup, real: false };
  return { ...(findFamily(ix, [UI_FAMILY]) ?? { family: UI_FAMILY, styles: ['Regular', 'Bold'] }), real: false };
}

function text(chars: string, font: FontName, size: number, opts: { color?: RGB; width?: number; link?: string; lineHeight?: number; tracking?: number } = {}): TextNode {
  const t = figma.createText();
  t.fontName = font;
  t.fontSize = size;
  t.characters = chars;
  if (opts.lineHeight) t.lineHeight = { unit: 'PIXELS', value: opts.lineHeight };
  if (opts.tracking) t.letterSpacing = { unit: 'PERCENT', value: opts.tracking };
  if (opts.color) t.fills = [{ type: 'SOLID', color: opts.color }];
  if (opts.width) {
    t.textAutoResize = 'HEIGHT';
    t.resize(opts.width, t.height);
  }
  if (opts.link) t.setRangeHyperlink(0, chars.length, { type: 'URL', value: opts.link });
  return t;
}

/**
 * The site's own words as a sample, when they read as a sentence. Bits of a page
 * ("Today 2 Today 2 Today 2", "• Walked through…") give way to the fallback.
 */
function sentenceOr(sample: string | null | undefined, fallback: string): string {
  const t = (sample ?? '').replace(/^[\s•·\-\u2013\u2014*>]+/, '').replace(/\s+/g, ' ').trim();
  const words = t.split(' ').filter((w) => /\p{L}{2,}/u.test(w));
  if (words.length < 5) return fallback;
  const unique = new Set(words.map((w) => w.toLowerCase()));
  if (unique.size < words.length * 0.7) return fallback;
  if (/[•·]/.test(t) || (t.match(/\d/g) ?? []).length > t.length * 0.2) return fallback;
  return t;
}

function row(name: string, gap: number, padX: number, padY: number): FrameNode {
  const fr = figma.createFrame();
  fr.name = name;
  fr.layoutMode = 'HORIZONTAL';
  fr.primaryAxisSizingMode = 'AUTO';
  fr.counterAxisSizingMode = 'AUTO';
  fr.counterAxisAlignItems = 'CENTER';
  fr.itemSpacing = gap;
  fr.paddingLeft = fr.paddingRight = padX;
  fr.paddingTop = fr.paddingBottom = padY;
  fr.fills = [];
  return fr;
}

function column(name: string, gap: number, pad: number): FrameNode {
  const fr = figma.createFrame();
  fr.name = name;
  fr.layoutMode = 'VERTICAL';
  fr.primaryAxisSizingMode = 'AUTO';
  fr.counterAxisSizingMode = 'AUTO';
  fr.itemSpacing = gap;
  fr.paddingTop = fr.paddingBottom = fr.paddingLeft = fr.paddingRight = pad;
  return fr;
}

const hexRgb = (h: string): RGB => ({ r: parseInt(h.slice(1, 3), 16) / 255, g: parseInt(h.slice(3, 5), 16) / 255, b: parseInt(h.slice(5, 7), 16) / 255 });
const BLACK = hexRgb('#000000');
const WHITE = hexRgb('#FFFFFF');
const TEXT = hexRgb('#181D27');
const LABEL = hexRgb('#667185');
const VALUE = hexRgb('#344054');
const HAIRLINE = hexRgb('#F7F7F7');
const CARD = hexRgb('#F3F3F3');
const INFO_BG = hexRgb('#F7F7F8');
const LINK = hexRgb('#2E46E8');
const OK = hexRgb('#147A4A');
const WARN = hexRgb('#996100');
const INK = hexRgb('#171717');
const MUTED = hexRgb('#737373');
const FAINT = hexRgb('#A3A3A3');
const CARD_BG = hexRgb('#FBFBFB');

const keyOf = (s: FigmaStyle) => slug(s.token ?? s.name);
/** Where a font comes from, in a word or two: "Google Fonts (free)" is "Google Fonts", "Red Hat (Font Squirrel)" is "Font Squirrel". */
function shortSource(label: string) {
  const plain = label.replace(/\s*\(free\)/i, '').trim();
  return /\(([^)]+)\)/.exec(plain)?.[1] ?? plain;
}
const GROUPS = ['Headings', 'Body', 'Buttons & labels', 'Code'] as const;
const WEIGHT_NAME: Record<string, string> = { '100': 'Thin', '200': 'Extra Light', '300': 'Light', '400': 'Regular', '500': 'Medium', '600': 'Semi Bold', '700': 'Bold', '800': 'Extra Bold', '900': 'Black' };
const weightName = (w: string) => WEIGHT_NAME[String(Math.round(Number(w) / 100) * 100)] ?? w;
const spacingPct = (s: FigmaStyle) => { const v = Math.round((s.letterSpacing / s.size) * 1000) / 10; return v === 0 ? '0%' : `${v}%`; };
const CASE: Record<string, string> = { uppercase: 'Uppercase', lowercase: 'Lowercase', capitalize: 'Title case' };

/** "example.com/Headings/h1" by site and tag, or "Headings/Heading 1" by role (Settings). */
function styleName(s: FigmaStyle, site: string, naming: 'site' | 'role', prefix?: string) {
  if (naming === 'role') return `${prefix ? `${prefix}/` : ''}${s.group ?? 'Body'}/${slug((s.label ?? s.name).replace(/\s*\(.*\)$/, '').replace(/\//g, '-'))}`;
  return `${site}/${s.group ? `${s.group}/` : ''}${keyOf(s)}`;
}

const lhText = (s: FigmaStyle) => (s.lineHeight ? `${Math.round(s.size)}/${Math.round(s.lineHeight)}` : `${Math.round(s.size)}/auto`);

async function build(p: FigmaPayload, choices: Choice[], opts: Opts) {
  const ix = await getIndex(true);
  const ui = await loadUiFonts();
  const chosen = new Map(choices.map((c) => [c.key, c.family]));
  const used = new Map<string, { family: string; styles: string[]; real: boolean }>();
  for (const f of p.fonts) used.set(f.key, familyFor(f, ix, chosen.get(f.key) ?? null));
  const byKey = new Map(p.fonts.map((f) => [f.key, f]));
  const site = p.site.host;
  const progress = (msg: string) => figma.ui.postMessage({ type: 'progress', msg });

  // Variables: one collection per site, sizes and line heights bound to the styles.
  let collection: VariableCollection | null = null;
  const vars = new Map<string, Variable>();
  // Sizes that change with the screen: one mode each for Phone, Tablet and Desktop.
  type Sk = 'phone' | 'tablet' | 'desktop';
  const at = (s: FigmaStyle, k: Sk, f: 'size' | 'lineHeight'): number | null => {
    const sc = s.screens;
    const order: Sk[] = k === 'phone' ? ['phone', 'tablet', 'desktop'] : k === 'tablet' ? ['tablet', 'desktop'] : ['desktop'];
    for (const o of order) if (sc?.[o]) return sc[o]![f] ?? (f === 'lineHeight' ? s.lineHeight : s.size);
    return f === 'size' ? s.size : s.lineHeight;
  };
  // Replacing a type system: its style guide page and variables go (its styles are updated in place below).
  if (opts.replace) {
    const old = figma.root.children.filter((pg) => pg.name === `Typography · ${opts.replace}`);
    const keep = figma.root.children.find((pg) => !old.includes(pg));
    // Figma cannot remove the page you are on: move to another one first.
    if (keep) {
      if (old.includes(figma.currentPage)) await figma.setCurrentPageAsync(keep);
      for (const pg of old) { try { pg.remove(); } catch { /* left in place */ } }
    }
    if (opts.replace !== site) {
      try {
        for (const c of await figma.variables.getLocalVariableCollectionsAsync()) if (c.name === `Typography · ${opts.replace}`) c.remove();
      } catch { /* variables are optional */ }
    }
  }
  const differ = p.styles.some((s) => s.screens && (['phone', 'tablet'] as Sk[]).some((k) => Math.abs((at(s, k, 'size') ?? 0) - (at(s, 'desktop', 'size') ?? 0)) >= 0.5));
  const wantModes = !!opts.screens && differ;
  let modes: Record<Sk, string> | null = null;
  let modesNote = '';
  if (opts.variables || wantModes) {
    progress('Adding variables…');
    try {
      const name = `Typography · ${site}`;
      collection = (await figma.variables.getLocalVariableCollectionsAsync()).find((c) => c.name === name) ?? figma.variables.createVariableCollection(name);
      const existing = await figma.variables.getLocalVariablesAsync();
      const getVar = (n: string, type: VariableResolvedDataType, scopes: VariableScope[]) => {
        let v = existing.find((x) => x.name === n && x.variableCollectionId === collection!.id) ?? null;
        if (!v) {
          v = figma.variables.createVariable(n, collection!, type);
          v.scopes = scopes;
        }
        vars.set(n, v);
        return v;
      };
      const mode = collection.modes[0].modeId;
      if (wantModes) {
        // Desktop is the first mode (what frames show by default), then Tablet and Phone.
        try {
          const c = collection;
          const find = (n: string) => c.modes.find((m) => m.name === n)?.modeId;
          if (!find('Desktop')) c.renameMode(mode, 'Desktop');
          modes = { desktop: find('Desktop')!, tablet: find('Tablet') ?? c.addMode('Tablet'), phone: find('Phone') ?? c.addMode('Phone') };
        } catch (err) {
          modes = null;
          const why = String((err as Error)?.message ?? err);
          modesNote = /limit|plan|upgrade|mode/i.test(why) ? 'Your Figma plan cannot switch sizes by screen, so pick them from size/tablet and size/phone.' : `The styles use the desktop sizes. ${why}`;
        }
      }
      const r2 = (n: number) => Math.round(n * 100) / 100;
      const everyMode = (v: Variable, val: (k: Sk) => VariableValue) => {
        if (modes) for (const k of ['desktop', 'tablet', 'phone'] as Sk[]) v.setValueForMode(modes[k], val(k));
        else v.setValueForMode(mode, val('desktop'));
      };
      for (const f of p.fonts) {
        const u = used.get(f.key)!;
        const v = getVar(`font/${slug(f.name)}`, 'STRING', ['FONT_FAMILY']);
        everyMode(v, () => u.family);
        v.description = u.real ? `${f.name} (installed).` : `${f.name} is not installed. ${u.family} stands in for it.`;
      }
      for (const s of p.styles) {
        everyMode(getVar(`size/${keyOf(s)}`, 'FLOAT', ['FONT_SIZE']), (k) => r2(modes ? at(s, k, 'size')! : s.size));
        if (s.lineHeight) everyMode(getVar(`line-height/${keyOf(s)}`, 'FLOAT', ['LINE_HEIGHT']), (k) => r2(modes ? at(s, k, 'lineHeight') ?? s.lineHeight! : s.lineHeight!));
        // One mode only (Figma's free plan): the tablet and phone sizes are kept as their own variables.
        if (wantModes && !modes) {
          for (const k of ['tablet', 'phone'] as Sk[]) {
            getVar(`size/${k}/${keyOf(s)}`, 'FLOAT', ['FONT_SIZE']).setValueForMode(mode, r2(at(s, k, 'size')!));
            if (s.lineHeight) getVar(`line-height/${k}/${keyOf(s)}`, 'FLOAT', ['LINE_HEIGHT']).setValueForMode(mode, r2(at(s, k, 'lineHeight') ?? s.lineHeight));
          }
        }
      }
    } catch (err) {
      collection = null;
      progress(`Variables were skipped: ${String((err as Error)?.message ?? err)}`);
    }
  }

  // Text styles named after the site: "example.com/h1".
  const styleIds = new Map<string, string>();
  let made = 0;
  if (opts.styles) {
    progress('Making text styles…');
    const local = await figma.getLocalTextStylesAsync();
    for (const s of p.styles) {
      const f = byKey.get(s.fontKey);
      if (!f) continue;
      const u = used.get(f.key)!;
      const italic = s.style !== 'normal';
      const font: FontName = { family: u.family, style: pickStyle(u.styles, s.weight, italic) ?? 'Regular' };
      if (!(await load(font))) continue;
      const name = styleName(s, site, opts.naming ?? 'site', opts.prefix);
      const st = local.find((x) => x.name === name) ?? figma.createTextStyle();
      st.name = name;
      st.fontName = font;
      st.fontSize = Math.round(s.size * 100) / 100;
      st.lineHeight = s.lineHeight ? { unit: 'PIXELS', value: Math.round(s.lineHeight * 100) / 100 } : { unit: 'AUTO' };
      st.letterSpacing = { unit: 'PIXELS', value: Math.round(s.letterSpacing * 100) / 100 };
      st.textCase = textCase(s.transform);
      st.description = u.real
        ? `${f.name} ${s.weight}${italic ? ' italic' : ''}, ${lhText(s)}. From ${site}.`
        : `Real font: ${f.name} ${s.weight}${italic ? ' italic' : ''} (not installed). Stand-in: ${font.family} ${font.style}. From ${site}. Run Fynder > Check again after installing it.`;
      const saved: Saved = { realNames: namesOf(f).filter((x): x is string => !!x), weight: s.weight, italic, site, font: f.name, licence: f.licence.type };
      st.setPluginData('ffp', JSON.stringify(saved));
      if (collection) {
        try {
          const size = vars.get(`size/${keyOf(s)}`);
          if (size) st.setBoundVariable('fontSize', size);
          const lh = vars.get(`line-height/${keyOf(s)}`);
          if (lh) st.setBoundVariable('lineHeight', lh);
        } catch {
          /* binding is optional */
        }
      }
      styleIds.set(keyOf(s), st.id);
      made++;
    }
    // Styles of the replaced type system that this one does not make (a Mono it no longer has) go too.
    if (opts.replace) {
      const kept = new Set(styleIds.values());
      for (const st of await figma.getLocalTextStylesAsync()) {
        if (kept.has(st.id)) continue;
        try { if (JSON.parse(st.getPluginData('ffp') || '{}').site === opts.replace) st.remove(); } catch { /* not ours */ }
      }
    }
    progress(`Made ${made} text styles.`);
  }

  // Specimen page: the card style guide. A header with counts, one card per font
  // (Aa, name with its licence tag, roles, whether Figma has it, where to get it),
  // one row per text style (name, a sample in the style, its values), then a footer.
  let page: PageNode | null = null;
  if (opts.specimen) {
    progress('Drawing the style guide…');
    page = figma.createPage();
    lastPageId = page.id;
    page.name = `Typography · ${site}`;
    // A type system made from a picture keeps you on your page with the picture;
    // Go to the style guide opens the new page.
    const stay = !!opts.prefix;
    if (!stay) await figma.setCurrentPageAsync(page);
    const W = 1000;
    const PAD = 48;
    const INNER = W - PAD * 2;
    const root = column(`Style guide · ${site}`, 0, 0);
    root.fills = [{ type: 'SOLID', color: WHITE }];
    root.counterAxisSizingMode = 'FIXED';
    root.resize(W, root.height);
    root.setPluginData(GUIDE_MARK, '1');
    page.appendChild(root);
    const fill = <T extends SceneNode & { layoutSizingHorizontal: string }>(n: T) => {
      n.layoutSizingHorizontal = 'FILL';
      return n;
    };
    const hairline = (n: FrameNode, side: 'top' | 'bottom') => {
      n.strokes = [{ type: 'SOLID', color: BLACK, opacity: 0.08 }];
      n.strokeTopWeight = side === 'top' ? 1 : 0;
      n.strokeBottomWeight = side === 'bottom' ? 1 : 0;
      n.strokeLeftWeight = n.strokeRightWeight = 0;
    };
    const plain = (n: FrameNode) => {
      n.fills = [];
      return n;
    };

    // Header: site and date, "Typography", and the counts (each lined up on the right).
    const head = row('Header', 24, PAD, 0);
    head.paddingTop = PAD;
    head.paddingBottom = 40;
    head.primaryAxisAlignItems = 'SPACE_BETWEEN';
    head.counterAxisAlignItems = 'MAX';
    hairline(head, 'bottom');
    root.appendChild(head);
    fill(head);
    const title = plain(column('Title', 8, 0));
    head.appendChild(title);
    const when = new Date(p.scannedAt);
    const date = isNaN(when.getTime()) ? '' : ` · Copied ${when.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`;
    title.appendChild(text(`${site}${date}`, ui.regular, 13, { color: MUTED, lineHeight: 18 }));
    title.appendChild(text('Typography', ui.semibold, 40, { color: INK, lineHeight: 44, tracking: -3 }));
    const counts = plain(row('Counts', 32, 0, 0));
    counts.counterAxisAlignItems = 'MAX';
    head.appendChild(counts);
    // Counted by the font each card shows: a free stand-in is not a commercial font.
    const commercial = p.fonts.filter((f) => used.get(f.key)!.real && f.licence.type === 'commercial').length;
    const count = (n: number, one: string, many: string) => {
      const c = plain(column(one, 2, 0));
      c.counterAxisAlignItems = 'MAX';
      c.appendChild(text(String(n), ui.medium, 20, { color: INK, lineHeight: 24 }));
      c.appendChild(text(n === 1 ? one : many, ui.regular, 13, { color: MUTED, lineHeight: 18 }));
      counts.appendChild(c);
    };
    count(p.fonts.length, 'font', 'fonts');
    count(p.styles.length, 'text style', 'text styles');
    if (commercial) count(commercial, 'commercial font', 'commercial fonts');

    // Fonts: three cards a row.
    const fontsSec = plain(column('Fonts', 16, 0));
    fontsSec.paddingLeft = fontsSec.paddingRight = PAD;
    fontsSec.paddingTop = fontsSec.paddingBottom = 40;
    root.appendChild(fontsSec);
    fill(fontsSec);
    fontsSec.appendChild(text('Fonts', ui.regular, 13, { color: MUTED, lineHeight: 18 }));
    const grid = plain(row('Font cards', 16, 0, 0));
    grid.layoutWrap = 'WRAP';
    grid.counterAxisSpacing = 16;
    grid.counterAxisAlignItems = 'MIN';
    grid.primaryAxisSizingMode = 'FIXED';
    grid.resize(INNER, grid.height);
    fontsSec.appendChild(grid);
    const CARD_W = Math.floor((INNER - 32) / 3);
    const TAG: Record<string, { label: string; bg: RGB; fg: RGB }> = {
      free: { label: 'Free', bg: hexRgb('#EEF6EE'), fg: hexRgb('#2E7D32') },
      commercial: { label: 'Commercial', bg: hexRgb('#FFF5E6'), fg: hexRgb('#A15F00') },
      system: { label: 'System', bg: hexRgb('#F3F3F3'), fg: hexRgb('#525252') },
      unknown: { label: 'Check licence', bg: hexRgb('#F3F3F3'), fg: hexRgb('#525252') },
    };
    const tagOf = (t: string) => (t === 'commercial' ? TAG.commercial : t === 'system' ? TAG.system : t === 'unknown' ? TAG.unknown : TAG.free);
    for (const f of p.fonts) {
      const u = used.get(f.key)!;
      const card = column(`Font · ${f.name}`, 14, 20);
      card.cornerRadius = 20;
      card.fills = [{ type: 'SOLID', color: CARD_BG }];
      card.counterAxisSizingMode = 'FIXED';
      card.resize(CARD_W, card.height);
      card.clipsContent = false;
      grid.appendChild(card);
      const regular: FontName = { family: u.family, style: pickStyle(u.styles, 400, false) ?? 'Regular' };
      const regularOk = await load(regular);
      const semi: FontName = { family: u.family, style: pickStyle(u.styles, 600, false) ?? regular.style };
      const semiFont = (await load(semi)) ? semi : regularOk ? regular : ui.semibold;
      const aa = text('Aa', semiFont, 64, { color: INK, lineHeight: 72 });
      aa.name = 'Aa';
      card.appendChild(aa);

      // The name, with the licence tag at the far end of its line.
      // The name and its details sit close together, apart from the big "Aa".
      const about = plain(column('About', 6, 0));
      card.appendChild(about);
      fill(about);
      const nameRow = plain(row('Name', 8, 0, 0));
      nameRow.primaryAxisAlignItems = 'SPACE_BETWEEN';
      about.appendChild(nameRow);
      fill(nameRow);
      // When Figma shows a stand-in, the card is about the font in use (National Park),
      // and says which font it stands in for.
      const shownName = u.real ? f.name : u.family;
      const standKind = licenceOf(u.family).kind;
      const tag = u.real ? tagOf(f.licence.type) : tagOf(standKind === 'paid' ? 'commercial' : standKind);
      card.name = u.real ? `Font · ${f.name}` : `Font · ${u.family} (for ${f.name})`;
      const nameText = text(shownName, semiFont, 16, { color: INK, lineHeight: 22 });
      nameRow.appendChild(nameText);
      try {
        nameText.layoutSizingHorizontal = 'FILL';
        nameText.textTruncation = 'ENDING';
        nameText.maxLines = 1;
      } catch {
        /* older Figma: the name just wraps */
      }
      const pill = row('Licence', 0, 8, 0);
      pill.cornerRadius = 4;
      pill.fills = [{ type: 'SOLID', color: tag.bg }];
      pill.counterAxisSizingMode = 'FIXED';
      pill.resize(pill.width, 24);
      pill.appendChild(text(tag.label, ui.medium, 12, { color: tag.fg, lineHeight: 16 }));
      nameRow.appendChild(pill);

      const roles = f.roles.length ? f.roles.map((r, i) => (i ? r : r[0].toUpperCase() + r.slice(1))).join(', ') : 'Text';
      const weights = f.weights.map(weightName).join(', ');
      const info = plain(column('Details', 4, 0));
      about.appendChild(info);
      fill(info);
      const small = (chars: string, color: RGB = MUTED, font: FontName = ui.regular) => {
        const t = text(chars, font, 12, { color, lineHeight: 18, width: CARD_W - 40 });
        info.appendChild(t);
        return t;
      };
      small(weights ? `${roles} · ${weights}` : roles);
      const match = f.standIn && f.standIn.family === u.family ? ` · ${f.standIn.score}% match` : '';
      if (u.real) small(`In Figma · ${f.licence.name}`, OK);
      else {
        small(`Stands in for ${f.name} (not in Figma)${match}`, WARN);
      }
      // Short: one maker, then where to get it ("Rasmus Andersson · Google Fonts ↗").
      const maker = (f.foundry ?? f.designers[0] ?? '').replace(/\s*\([^)]*\)/g, '').trim();
      const by = u.real ? maker : maker ? `${f.name} by ${maker}` : f.name;
      if (f.getIt) {
        // One line that never wraps: the maker shortens with "…" and the link always shows whole.
        const src = `${shortSource(f.getIt.label)} ↗`;
        const line = plain(row('Get it', 4, 0, 0));
        info.appendChild(line);
        fill(line);
        const link = text(src, ui.regular, 12, { color: INK, lineHeight: 18 });
        link.textAutoResize = 'WIDTH_AND_HEIGHT';
        if (by && by !== shortSource(f.getIt.label)) {
          const who = text(`${by} ·`, ui.regular, 12, { color: MUTED, lineHeight: 18 });
          who.textAutoResize = 'WIDTH_AND_HEIGHT';
          line.appendChild(who);
          // Only when the line is too long: the maker gets the room that is left and ends in "…".
          const room = CARD_W - 40 - 4 - link.width;
          if (who.width > room) {
            try {
              who.textAutoResize = 'NONE';
              who.resize(Math.max(40, room), 18);
              who.textTruncation = 'ENDING';
              who.maxLines = 1;
            } catch {
              /* older Figma: the maker may wrap, the link still stays whole */
            }
          }
        }
        line.appendChild(link);
        link.setRangeHyperlink(0, src.length, { type: 'URL', value: f.getIt.url });
      } else if (by && by !== f.name) small(by); // a bare name would just repeat the line above
    }
    // Cards in a row as tall as the tallest one in it, so the row lines up.
    const cards = grid.children.filter((c): c is FrameNode => c.type === 'FRAME');
    for (let r = 0; r < cards.length; r += 3) {
      const rowCards = cards.slice(r, r + 3);
      const tallest = Math.max(0, ...rowCards.map((c) => c.height));
      for (const c of rowCards) {
        c.primaryAxisSizingMode = 'FIXED';
        c.resize(CARD_W, tallest);
      }
    }

    // Text styles: name and group, a sample in the style, then its values.
    const stylesSec = plain(column('Text styles', 0, 0));
    stylesSec.paddingLeft = stylesSec.paddingRight = PAD;
    stylesSec.paddingBottom = 40;
    root.appendChild(stylesSec);
    fill(stylesSec);
    // The label, then 8px, then the first style's line.
    const labelBox = plain(column('Label', 0, 0));
    labelBox.paddingBottom = 8;
    stylesSec.appendChild(labelBox);
    labelBox.appendChild(text('Text styles', ui.regular, 13, { color: MUTED, lineHeight: 18 }));
    const NAME_W = 120;
    const VAL_W = 260;
    const SAMPLE_W = INNER - NAME_W - VAL_W - 48;
    const ordered = GROUPS.flatMap((g) => p.styles.filter((s) => (s.group ?? 'Body') === g));
    for (const s of ordered) {
      const f = byKey.get(s.fontKey);
      if (!f) continue;
      const g = s.group ?? 'Body';
      const label = (s.label ?? s.name).replace(/\s*\(.*\)$/, '');
      const r = plain(row(label, 24, 0, 20));
      r.counterAxisAlignItems = 'MIN';
      hairline(r, 'top');
      r.clipsContent = false;
      stylesSec.appendChild(r);
      fill(r);

      const nameCol = plain(column('Style', 2, 0));
      nameCol.counterAxisSizingMode = 'FIXED';
      nameCol.resize(NAME_W, nameCol.height);
      r.appendChild(nameCol);
      nameCol.appendChild(text(label, ui.medium, 13, { color: INK, lineHeight: 18, width: NAME_W }));
      nameCol.appendChild(text(g, ui.regular, 12, { color: MUTED, lineHeight: 18, width: NAME_W }));

      const button = g === 'Buttons & labels';
      const sampleText =
        g === 'Headings' ? (s.sample && s.sample.length <= 60 && /\p{L}{2,}/u.test(s.sample) ? s.sample.trim() : 'The quick brown fox')
          : g === 'Code' ? 'const total = price * 1.2;'
            : button ? (s.sample && s.sample.length <= 24 && /\p{L}{2,}/u.test(s.sample) ? s.sample.trim() : /link/i.test(s.token ?? s.name) ? 'Read more' : 'Get started')
              : sentenceOr(s.sample, 'The quick brown fox jumps over the lazy dog.').slice(0, 140);
      const sample = text(sampleText, ui.regular, 14, { color: INK, width: SAMPLE_W });
      sample.name = 'Sample';
      const id = styleIds.get(keyOf(s));
      if (id) await sample.setTextStyleIdAsync(id);
      try {
        sample.textTruncation = 'ENDING';
        sample.maxLines = 2;
      } catch {
        /* older Figma: the whole sample shows */
      }
      r.appendChild(sample);

      const lh = s.lineHeight ? `${Math.round(s.size)}/${Math.round(s.lineHeight)}` : `${Math.round(s.size)}/auto`;
      const parts = [
        `${used.get(f.key)!.real ? f.name : used.get(f.key)!.family} ${Math.round(Number(s.weight)) || s.weight}${s.style !== 'normal' ? ' italic' : ''}`,
        lh,
        spacingPct(s).replace('-', '\u2212'),
        CASE[s.transform] ?? null,
      ].filter(Boolean) as string[];
      const vals = parts.join(' · ');
      const v = text(vals, ui.mono, 12, { color: MUTED, lineHeight: 18, width: VAL_W });
      v.name = 'Values';
      v.textAlignHorizontal = 'RIGHT';
      const at0 = vals.indexOf(lh, parts[0].length);
      v.setRangeFills(at0, at0 + lh.length, [{ type: 'SOLID', color: INK }]);
      r.appendChild(v);
    }

    // Footer: Fynder's logo and name, and the licence note.
    const foot = row('Footer', 16, PAD, 24);
    foot.primaryAxisAlignItems = 'SPACE_BETWEEN';
    foot.fills = [];
    hairline(foot, 'top');
    root.appendChild(foot);
    fill(foot);
    const madeBy = plain(row('Made by Fynder', 8, 0, 0));
    foot.appendChild(madeBy);
    try {
      const logo = figma.createNodeFromSvg(logoSvg(16));
      logo.name = 'Fynder';
      madeBy.appendChild(logo);
    } catch {
      /* the name still shows */
    }
    madeBy.appendChild(text(`Made by Fynder from ${site}`, ui.regular, 12, { color: FAINT, lineHeight: 16 }));
    foot.appendChild(text('Licence notes are a summary, not legal advice', ui.regular, 12, { color: FAINT, lineHeight: 16 }));
    if (!opts.prefix) figma.viewport.scrollAndZoomIntoView([root]);
  }
  return { styles: made, variables: vars.size, modes: modes ? 3 : 0, modesNote, page: page?.name ?? null, missing: p.fonts.filter((f) => !used.get(f.key)!.real).map((f) => f.name) };
}

/** Swap stand-ins for real fonts that have been installed since. */
async function recheck() {
  const ix = await getIndex(true);
  const styles = (await figma.getLocalTextStylesAsync()).filter((s) => s.getPluginData('ffp'));
  let swapped = 0;
  const still = new Set<string>();
  for (const st of styles) {
    let saved: Saved;
    try {
      saved = JSON.parse(st.getPluginData('ffp')) as Saved;
    } catch {
      continue;
    }
    const real = findFamily(ix, saved.realNames);
    if (!real) {
      still.add(saved.font);
      continue;
    }
    if (st.fontName.family === real.family) continue;
    const font: FontName = { family: real.family, style: pickStyle(real.styles, saved.weight, saved.italic) ?? 'Regular' };
    if (!(await load(font))) continue;
    st.fontName = font;
    st.description = `${saved.font} ${saved.weight}${saved.italic ? ' italic' : ''}. From ${saved.site}. Real font installed.`;
    swapped++;
  }
  return { swapped, still: [...still], total: styles.length };
}

const readSaved = (st: BaseStyle): Saved | null => {
  try {
    const raw = st.getPluginData('ffp');
    return raw ? (JSON.parse(raw) as Saved) : null;
  } catch {
    return null;
  }
};
const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
/** True when a style made by this plugin still shows a stand-in instead of the real font. */
const usesStandIn = (st: TextStyle, saved: Saved) => !saved.realNames.some((n) => squash(n) === squash(st.fontName.family));

/** Text styles that use a stand-in: how many, which styles and which real fonts. */
async function standInSummary() {
  const styles: string[] = [];
  const fonts = new Set<string>();
  for (const st of await figma.getLocalTextStylesAsync()) {
    const saved = readSaved(st);
    if (!saved || !usesStandIn(st, saved)) continue;
    styles.push(st.name.split('/').pop()!);
    fonts.add(saved.font);
  }
  return { count: styles.length, styles, fonts: [...fonts] };
}

// ------------------------------------------------------------- settings and recent sites

async function getSettings(): Promise<Settings> {
  const s = (await figma.clientStorage.getAsync('ffp-settings').catch(() => null)) as Partial<Settings> | null;
  return { ...DEFAULT_SETTINGS, ...(s ?? {}) };
}
async function getRecent(): Promise<string[]> {
  const r = await figma.clientStorage.getAsync('ffp-recent-sites').catch(() => null);
  return Array.isArray(r) ? r.filter((x): x is string => typeof x === 'string').slice(0, 6) : [];
}
async function setRecent(list: string[]) {
  const clean = [...new Set(list.filter(Boolean))].slice(0, 6);
  await figma.clientStorage.setAsync('ffp-recent-sites', clean);
  return clean;
}

// ------------------------------------------------------------- see it on the web

/** The file's local text styles, in web units, with a guessed role for each. */
async function webStyles(): Promise<WebStyle[]> {
  const local = await figma.getLocalTextStylesAsync();
  const roles = guessRoles(local.map((st) => ({ name: st.name, size: Number(st.fontSize) || 16 })));
  return local.map((st, i) => {
    const size = Number(st.fontSize) || 16;
    const saved = readSaved(st);
    return {
      id: st.id,
      name: st.name,
      family: st.fontName.family,
      style: st.fontName.style,
      weight: weightOfStyle(st.fontName.style),
      size: Math.round(size * 100) / 100,
      lineHeight: lineHeightPx(st.lineHeight as FigmaLineHeight, size),
      letterSpacing: letterSpacingEm(st.letterSpacing as FigmaLetterSpacing, size),
      role: roles[i],
      paid: saved?.licence === 'commercial',
      standInFor: saved && usesStandIn(st, saved) ? saved.font : null,
    };
  });
}

// ------------------------------------------------------------- fix a captured page

interface Candidate { family: string; score: number | null }
interface MissingFont { family: string; styles: string[]; layers: number; licence: string | null; candidates: Candidate[] }

/** The text layers in the selection (the selected layers and everything inside them). */
function selectedTexts(): TextNode[] {
  const out: TextNode[] = [];
  for (const n of figma.currentPage.selection) {
    if (n.type === 'TEXT') out.push(n);
    else if ('findAllWithCriteria' in n) out.push(...(n as FrameNode).findAllWithCriteria({ types: ['TEXT'] }));
  }
  return [...new Set(out)];
}

/** The image fill of a selected layer (the top visible one), or null. */
function imageOf(n: SceneNode): { node: SceneNode & GeometryMixin & LayoutMixin; hash: string } | null {
  if (!('fills' in n) || n.fills === figma.mixed) return null;
  const fills = n.fills as readonly Paint[];
  for (let i = fills.length - 1; i >= 0; i--) {
    const f = fills[i];
    if (f.type === 'IMAGE' && f.visible !== false && f.imageHash) return { node: n as SceneNode & GeometryMixin & LayoutMixin, hash: f.imageHash };
  }
  return null;
}
const selectedImage = () => (figma.currentPage.selection.length === 1 ? imageOf(figma.currentPage.selection[0]) : null);

function selectionInfo() {
  const sel = figma.currentPage.selection;
  const img = selectedImage();
  return { count: sel.length, name: sel.length === 1 ? sel[0].name : sel.length ? `${sel.length} layers` : '', image: img ? { w: Math.round(img.node.width), h: Math.round(img.node.height) } : null };
}

// ------------------------------------------------------------- fonts in a picture

interface PicStyle { name: string; family: string; bold: boolean; size: number }
interface PicLine { text: string; family: string; bold: boolean; size: number; x: number; y: number; color?: string }

async function fontFor(ix: Index, family: string, bold: boolean): Promise<FontName | null> {
  const fam = findFamily(ix, [family, 'Inter']);
  if (!fam) return null;
  const font = { family: fam.family, style: pickStyle(fam.styles, bold ? 700 : 400, false) ?? 'Regular' };
  return (await load(font)) ? font : null;
}

/** Text styles from the fonts found in a picture ("Picture / Heading"). */
async function pictureStyles(list: PicStyle[]) {
  const ix = await getIndex(true);
  const local = await figma.getLocalTextStylesAsync();
  const names: string[] = [];
  for (const s of list) {
    const font = await fontFor(ix, s.family, s.bold);
    if (!font) continue;
    const st = local.find((x) => x.name === s.name) ?? figma.createTextStyle();
    st.name = s.name;
    st.fontName = font;
    st.fontSize = Math.max(1, Math.round(s.size));
    st.lineHeight = { unit: 'AUTO' };
    st.description = `${font.family} ${font.style}, found in a picture by Fynder.`;
    names.push(s.name);
  }
  if (names.length) figma.commitUndo();
  return { styles: names.length, names };
}

/** The picture's text as real text layers in the matched fonts, in a frame next to the image, laid out like it. */
async function pictureText(lines: PicLine[], picW: number, bg?: string) {
  const img = selectedImage();
  if (!img) throw new Error('Select the image again.');
  const ix = await getIndex(true);
  const k = img.node.width / Math.max(1, picW);
  const frame = figma.createFrame();
  frame.name = `Text from ${img.node.name}`;
  frame.resize(Math.max(1, img.node.width), Math.max(1, img.node.height));
  // The picture's own background, so the copy reads like the picture.
  frame.fills = [{ type: 'SOLID', color: /^#[0-9A-F]{6}$/i.test(bg ?? '') ? hexRgb(bg!) : WHITE }];
  frame.clipsContent = false;
  // The original underneath, hidden and locked: turn it on to compare.
  try {
    const ref = figma.createRectangle();
    ref.name = 'Original picture (hidden)';
    ref.resize(frame.width, frame.height);
    ref.fills = [{ type: 'IMAGE', imageHash: img.hash, scaleMode: 'FILL' }];
    ref.visible = false;
    ref.locked = true;
    frame.appendChild(ref);
  } catch {
    /* the text still comes */
  }
  frame.x = img.node.absoluteTransform[0][2] + img.node.width + 40;
  frame.y = img.node.absoluteTransform[1][2];
  let made = 0;
  for (const l of lines) {
    const font = await fontFor(ix, l.family, l.bold);
    if (!font) continue;
    const t = figma.createText();
    t.fontName = font;
    t.fontSize = Math.max(1, Math.round(l.size * k));
    t.characters = l.text;
    if (l.color && /^#[0-9A-F]{6}$/i.test(l.color)) t.fills = [{ type: 'SOLID', color: hexRgb(l.color) }];
    t.name = l.text.slice(0, 40);
    t.x = Math.round(l.x * k);
    t.y = Math.round(l.y * k);
    frame.appendChild(t);
    made++;
  }
  figma.currentPage.selection = [frame];
  figma.viewport.scrollAndZoomIntoView([img.node, frame]);
  figma.commitUndo();
  return { layers: made };
}

/** Fonts this Figma could use instead of a missing one, best first. */
function candidatesFor(family: string, ix: Index): { list: Candidate[]; licence: string | null } {
  const seen = new Set<string>();
  const list: Candidate[] = [];
  const add = (fam: string | null | undefined, score: number | null) => {
    if (!fam) return;
    const hit = findFamily(ix, [fam]);
    if (!hit || seen.has(hit.family)) return;
    seen.add(hit.family);
    list.push({ family: hit.family, score });
  };
  // The same family under another name, or with other styles (only the style is missing).
  add(family, null);
  // The look-alikes Fynder found for it, from the last paste.
  const f = lastPayload?.fonts.find((x) => namesOf(x).some((n) => n && squash(n) === squash(family)));
  if (f) {
    add(f.standIn?.family, f.standIn?.score ?? null);
    for (const a of f.alternatives) add(a.family, a.score);
  }
  // Then a font of the same kind, then Inter.
  const kind = f?.classification ?? (/mono|code|courier/i.test(family) ? 'mono' : /serif|times|garamond|caslon|georgia/i.test(family) && !/sans/i.test(family) ? 'serif' : 'sans');
  for (const fam of FALLBACKS[kind] ?? SANS) add(fam, null);
  add(UI_FAMILY, null);
  return { list, licence: f?.licence.type ?? null };
}

/** The fonts that text layers in the selection use but this Figma lacks. */
async function scanSelection() {
  const ix = await getIndex(true);
  const texts = selectedTexts();
  const missing = new Map<string, { styles: Set<string>; layers: Set<TextNode> }>();
  for (const t of texts) {
    if (!t.hasMissingFont) continue;
    for (const seg of t.getStyledTextSegments(['fontName'])) {
      const fn = seg.fontName;
      const fam = findFamily(ix, [fn.family]);
      if (fam && fam.styles.includes(fn.style)) continue;
      const m = missing.get(fn.family) ?? { styles: new Set<string>(), layers: new Set<TextNode>() };
      m.styles.add(fn.style);
      m.layers.add(t);
      missing.set(fn.family, m);
    }
  }
  const fonts: MissingFont[] = [...missing].map(([family, m]) => {
    const c = candidatesFor(family, ix);
    return { family, styles: [...m.styles], layers: m.layers.size, licence: c.licence, candidates: c.list };
  });
  fonts.sort((a, b) => b.layers - a.layers);
  const layers = new Set([...missing.values()].flatMap((m) => [...m.layers])).size;
  return { ...selectionInfo(), texts: texts.length, layers, fonts };
}

/**
 * Swap each missing font for the chosen one, keeping weight and italic. With `link`,
 * a run whose real font, weight and size match a text style this plugin made uses that
 * style instead. One undo step.
 */
async function fixSelection(map: Record<string, string>, link: boolean) {
  const ix = await getIndex(true);
  const texts = selectedTexts();
  const local = link
    ? (await figma.getLocalTextStylesAsync()).map((st) => ({ st, saved: readSaved(st) })).filter((x): x is { st: TextStyle; saved: Saved } => !!x.saved)
    : [];
  const fixed = new Set<TextNode>();
  const failed = new Set<string>();
  let linked = 0;
  for (const t of texts) {
    if (!t.hasMissingFont) continue;
    for (const seg of t.getStyledTextSegments(['fontName', 'fontSize'])) {
      const fn = seg.fontName;
      const target = map[fn.family];
      if (!target) continue;
      const have = findFamily(ix, [fn.family]);
      if (have && have.styles.includes(fn.style)) continue;
      const weight = weightOfStyle(fn.style);
      const italic = isItalicStyle(fn.style);
      const match = local.find(({ st, saved }) =>
        saved.realNames.some((n) => squash(n) === squash(fn.family)) &&
        Math.abs((Number(saved.weight) || 400) - weight) < 100 &&
        saved.italic === italic &&
        Math.abs(Number(st.fontSize) - Number(seg.fontSize)) < 0.5);
      if (match && (await load(match.st.fontName))) {
        await t.setRangeTextStyleIdAsync(seg.start, seg.end, match.st.id);
        linked++;
        fixed.add(t);
        continue;
      }
      const fam = findFamily(ix, [target]);
      const font: FontName | null = fam ? { family: fam.family, style: pickStyle(fam.styles, weight, italic) ?? 'Regular' } : null;
      if (!font || !(await load(font))) {
        failed.add(target);
        continue;
      }
      t.setRangeFontName(seg.start, seg.end, font);
      fixed.add(t);
    }
  }
  if (fixed.size) figma.commitUndo();
  return { layers: fixed.size, linked, failed: [...failed], map };
}

// ------------------------------------------------------------- licence check

interface LicFont { family: string; kind: LicKind; note: string; styles: string[]; layers: number; textStyles: number; alts: string[] }

/** Every text layer in the file, on every page. */
async function allTexts(): Promise<TextNode[]> {
  if (typeof figma.loadAllPagesAsync === 'function') await figma.loadAllPagesAsync();
  return figma.root.findAllWithCriteria({ types: ['TEXT'] });
}

const licStep = (step: number, n = '') => figma.ui.postMessage({ type: 'lic-progress', step, n });

/** The fonts the whole file uses, each with its licence, where it is used and free fonts to swap a paid one for. */
const GUIDE_MARK = 'fynder-guide';
/** True for text inside a style guide Fynder drew (marked, or named like one from an older version). */
function inGuide(n: BaseNode): boolean {
  for (let p: BaseNode | null = n.parent; p && p.type !== 'PAGE' && p.type !== 'DOCUMENT'; p = p.parent) {
    if (p.getPluginData(GUIDE_MARK) === '1' || (p.parent?.type === 'PAGE' && /^Style guide · /.test(p.name))) return true;
  }
  return false;
}

async function licenceScan(): Promise<{ texts: number; fonts: LicFont[] }> {
  licStep(0);
  const texts = await allTexts();
  const by = new Map<string, { styles: Set<string>; layers: Set<string>; textStyles: Set<string> }>();
  const entry = (fam: string) => {
    let e = by.get(fam);
    if (!e) by.set(fam, (e = { styles: new Set(), layers: new Set(), textStyles: new Set() }));
    return e;
  };
  for (const t of texts) {
    // Fynder's own style guide pages are not the design: their labels are set in Geist.
    if (inGuide(t)) continue;
    for (const seg of t.getStyledTextSegments(['fontName'])) {
      const e = entry(seg.fontName.family);
      e.styles.add(seg.fontName.style);
      e.layers.add(t.id);
    }
  }
  for (const st of await figma.getLocalTextStylesAsync()) {
    const e = entry(st.fontName.family);
    e.styles.add(st.fontName.style);
    e.textStyles.add(st.id);
  }
  licStep(1, plural(by.size, 'font'));
  const ix = await getIndex(true);
  const fonts: LicFont[] = [...by].map(([family, e]) => {
    const info = licenceOf(family);
    const alts: string[] = [];
    if (info.kind === 'paid' || info.kind === 'unknown') {
      for (const a of [...freeAltsFor(family), 'Inter']) {
        const hit = findFamily(ix, [a]);
        if (hit && !alts.includes(hit.family) && squash(hit.family) !== squash(family)) alts.push(hit.family);
      }
    }
    const order = (x: string) => weightOfStyle(x) + (isItalicStyle(x) ? 1 : 0);
    return { family, kind: info.kind, note: info.note, styles: [...e.styles].sort((a, b) => order(a) - order(b)), layers: e.layers.size, textStyles: e.textStyles.size, alts: alts.slice(0, 4) };
  });
  fonts.sort((a, b) => b.layers - a.layers || a.family.localeCompare(b.family));
  licStep(2);
  return { texts: texts.length, fonts };
}
const plural = (n: number, one: string) => `${n.toLocaleString('en')} ${n === 1 ? one : `${one}s`}`;

/** Swap each paid font for the free one picked, in text styles first, then in text layers. One undo step. */
async function licenceSwap(map: Record<string, string>) {
  const ix = await getIndex(true);
  const target = async (fn: FontName): Promise<FontName | null> => {
    const fam = findFamily(ix, [map[fn.family]]);
    if (!fam) return null;
    const font = { family: fam.family, style: pickStyle(fam.styles, weightOfStyle(fn.style), isItalicStyle(fn.style)) ?? 'Regular' };
    return (await load(font)) ? font : null;
  };
  figma.commitUndo();
  const failed = new Set<string>();
  let styles = 0;
  for (const st of await figma.getLocalTextStylesAsync()) {
    if (!map[st.fontName.family]) continue;
    const to = await target(st.fontName);
    if (!to) { failed.add(st.fontName.family); continue; }
    st.fontName = to;
    styles++;
  }
  const layers = new Set<string>();
  for (const t of await allTexts()) {
    for (const seg of t.getStyledTextSegments(['fontName'])) {
      if (!map[seg.fontName.family]) continue;
      const to = await target(seg.fontName);
      if (!to) { failed.add(seg.fontName.family); continue; }
      t.setRangeFontName(seg.start, seg.end, to);
      layers.add(t.id);
    }
    // Layers that use a swapped text style changed too.
  }
  figma.commitUndo();
  return { fonts: Object.keys(map).filter((f) => !failed.has(f)).length, styles, layers: layers.size, failed: [...failed], map };
}

/** Select the layers that use a font (on the first page that has one). */
async function licenceShow(family: string) {
  const hits = (await allTexts()).filter((t) => t.getStyledTextSegments(['fontName']).some((s) => s.fontName.family === family));
  if (!hits.length) return 0;
  let p: BaseNode | null = hits[0].parent;
  while (p && p.type !== 'PAGE') p = p.parent;
  if (p && p.type === 'PAGE' && p !== figma.currentPage) await figma.setCurrentPageAsync(p);
  const here = hits.filter((t) => { let q: BaseNode | null = t.parent; while (q && q.type !== 'PAGE') q = q.parent; return q === figma.currentPage; });
  figma.currentPage.selection = here;
  figma.viewport.scrollAndZoomIntoView(here);
  return here.length;
}

async function init() {
  const [summary, settings, recent] = await Promise.all([standInSummary(), getSettings(), getRecent()]);
  const last = (await figma.clientStorage.getAsync('ffp-last-payload').catch(() => null)) as FigmaPayload | null;
  if (last && !lastPayload) lastPayload = last;
  figma.ui.postMessage({ type: 'init', saved: summary.count, standIns: summary, file: figma.root.name, settings, recent, selection: selectionInfo() });
}

figma.on('selectionchange', () => figma.ui.postMessage({ type: 'selection', selection: selectionInfo() }));

figma.ui.onmessage = async (msg: { type: string; [k: string]: unknown }) => {
  try {
    if (msg.type === 'check') {
      lastPayload = msg.payload as FigmaPayload;
      figma.clientStorage.setAsync('ffp-last-payload', lastPayload).catch(() => undefined);
      figma.ui.postMessage({ type: 'checked', status: await check(lastPayload) });
    } else if (msg.type === 'build') {
      const r = await build(msg.payload as FigmaPayload, msg.choices as Choice[], msg.opts as Opts);
      figma.ui.postMessage({ type: 'built', result: r });
      figma.notify(`Fynder: ${r.styles} text styles${r.page ? ` and the page "${r.page}"` : ''} created.`);
    } else if (msg.type === 'recheck') {
      const result = await recheck();
      figma.ui.postMessage({ type: 'rechecked', result: { ...result, standIns: await standInSummary() } });
    } else if (msg.type === 'goto-page') {
      const node = lastPageId ? await figma.getNodeByIdAsync(lastPageId) : null;
      if (node && node.type === 'PAGE') {
        await figma.setCurrentPageAsync(node);
        if (node.children.length) figma.viewport.scrollAndZoomIntoView([node.children[0]]);
      } else figma.notify('The style guide page is no longer in this file.');
    } else if (msg.type === 'web-styles') {
      figma.ui.postMessage({ type: 'web-styles', styles: await webStyles(), file: figma.root.name });
    } else if (msg.type === 'remember-site') {
      const site = String(msg.site ?? '');
      figma.ui.postMessage({ type: 'recent', recent: await setRecent([site, ...(await getRecent()).filter((x) => x !== site)]) });
    } else if (msg.type === 'forget-site') {
      figma.ui.postMessage({ type: 'recent', recent: await setRecent((await getRecent()).filter((x) => x !== msg.site)) });
    } else if (msg.type === 'clear-sites') {
      figma.ui.postMessage({ type: 'recent', recent: await setRecent([]) });
    } else if (msg.type === 'settings') {
      const s: Settings = { ...(await getSettings()), ...(msg.settings as Partial<Settings>) };
      await figma.clientStorage.setAsync('ffp-settings', s);
      figma.ui.postMessage({ type: 'settings', settings: s });
    } else if (msg.type === 'fix-scan') {
      figma.ui.postMessage({ type: 'fix-scanned', result: await scanSelection() });
    } else if (msg.type === 'fix-apply') {
      figma.ui.postMessage({ type: 'fixed', result: await fixSelection(msg.map as Record<string, string>, !!msg.link) });
    } else if (msg.type === 'pic-bytes') {
      const img = selectedImage();
      if (!img) throw new Error('Select an image layer.');
      const image = figma.getImageByHash(img.hash);
      if (!image) throw new Error('This image could not be opened.');
      figma.ui.postMessage({ type: 'pic-bytes', bytes: await image.getBytesAsync(), name: img.node.name, w: Math.round(img.node.width), h: Math.round(img.node.height) });
    } else if (msg.type === 'pic-styles') {
      figma.ui.postMessage({ type: 'pic-styled', result: await pictureStyles(msg.styles as PicStyle[]) });
    } else if (msg.type === 'pic-text') {
      const r = await pictureText(msg.lines as PicLine[], Number(msg.width), typeof msg.bg === 'string' ? msg.bg : undefined);
      figma.notify(`Fynder: ${r.layers} text layers made from the picture.`);
      figma.ui.postMessage({ type: 'pic-texted', result: r });
    } else if (msg.type === 'pic-show-styles') {
      figma.notify('The styles are in the Text styles list (Picture).');
    } else if (msg.type === 'ts-sites') {
      // Type systems already in this file, so the plugin can say when one would be made again.
      const sites = new Set<string>();
      // Each with the folder its styles are in ("Website"), so a second one can be told apart.
      const folders = new Map<string, string>();
      for (const st of await figma.getLocalTextStylesAsync()) {
        try {
          const v = st.getPluginData('ffp');
          if (v) {
            const site = JSON.parse(v).site as string;
            sites.add(site);
            if (!folders.has(site)) folders.set(site, st.name.split('/')[0]);
          }
        } catch { /* not ours */ }
      }
      figma.ui.postMessage({ type: 'ts-sites', list: [...sites], folders: Object.fromEntries(folders) });
    } else if (msg.type === 'families') {
      const ix = await getIndex(true);
      const fams = [...ix.values()].filter((e) => !e.family.startsWith('.'));
      figma.ui.postMessage({ type: 'families', list: fams.map((e) => e.family).sort((a, b) => a.localeCompare(b)), styles: Object.fromEntries(fams.map((e) => [e.family, e.styles.length])) });
    } else if (msg.type === 'lic-scan') {
      figma.ui.postMessage({ type: 'lic-scanned', result: await licenceScan() });
    } else if (msg.type === 'lic-swap') {
      figma.ui.postMessage({ type: 'lic-swapped', result: await licenceSwap(msg.map as Record<string, string>) });
    } else if (msg.type === 'lic-undo') {
      const can = typeof figma.triggerUndo === 'function';
      if (can) figma.triggerUndo();
      figma.ui.postMessage({ type: 'lic-undone', ok: can });
    } else if (msg.type === 'lic-show') {
      const n = await licenceShow(String(msg.family));
      if (!n) figma.notify('No layers use that font any more.');
    } else if (msg.type === 'open') figma.openExternal(String(msg.url));
    else if (msg.type === 'close') figma.closePlugin();
  } catch (err) {
    figma.ui.postMessage({ type: 'error', msg: String((err as Error)?.message ?? err), during: msg.type });
  }
};

init();
