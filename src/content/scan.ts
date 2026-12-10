import { cleanFamilyName, familyGroupName } from '../shared/catalog';
import type { NotLoadedFont, PageFontUsage, PageScan, Role, TypeSample } from '../shared/types';
import { clearRenderCache, fontKey, facesFor, fontFacts, isGeneric, loadFaceMap, parseFamilyList, resolveRendered, roleOf, type Rendered } from './detect';

const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'MATH', 'IFRAME', 'CANVAS', 'VIDEO', 'AUDIO']);
export const MAX_ELEMENTS = 6000;
const MAX_HIDDEN = 3000;
const SVG_TEXT = new Set(['TEXT', 'TSPAN', 'TEXTPATH']);

/**
 * Words drawn as pictures: SVG drawings with a name but no real text (common
 * for logos and font specimens), and images inside headings. These have no
 * font to read.
 */
function pictureText(): { count: number; examples: string[] } {
  const examples: string[] = [];
  let count = 0;
  const seen = new Set<string>();
  for (const svg of document.querySelectorAll('svg')) {
    if (svg.querySelector('text') || svg.closest('#ffp-root')) continue;
    const r = svg.getBoundingClientRect();
    if (r.width < 100 || r.height < 24) continue;
    const label = (svg.getAttribute('aria-label') ?? svg.querySelector('title')?.textContent ?? svg.querySelector('desc')?.textContent ?? '').trim();
    if (!label || label.length > 60) continue;
    count++;
    if (!seen.has(label) && examples.length < 4) {
      seen.add(label);
      examples.push(label);
    }
  }
  for (const img of document.querySelectorAll<HTMLImageElement>('h1 img, h2 img, h3 img')) {
    const label = img.alt.trim();
    if (!label) continue;
    count++;
    if (!seen.has(label) && examples.length < 4) {
      seen.add(label);
      examples.push(label);
    }
  }
  return { count, examples };
}

// Names that icon fonts use. These draw symbols, not text, so they are left
// out of the font list and out of "Show on page".
const ICON_NAME = /(^|[\s_-])(icons?|ikons?|iconfont|glyphs?|symbols?)([\s_-]|$)|font ?awesome|material ?(icons|symbols)|ionicons|feather|dashicons|glyphicons|lucide|phosphor|remixicon|codicon|tabler|bootstrap-icons|icomoon/i;
// Text made only of Private Use Area characters is how most icon fonts draw icons.
const ONLY_PUA = /^[\s\uE000-\uF8FF\u{F0000}-\u{FFFFD}\u{100000}-\u{10FFFD}]+$/u;

export function isIconFamily(family: string): boolean {
  return ICON_NAME.test(family);
}

export function isIconText(text: string): boolean {
  return !!text.trim() && ONLY_PUA.test(text);
}

/** The page's own font stack, even while the extension is showing a trial font on this element. */
export function familyOf(el: Element, cs: CSSStyleDeclaration): string {
  const own = el.getAttribute('data-ffp-orig');
  if (own) return own;
  // Text inside a swapped element inherits our stand-in font: report the page's own font instead.
  if (cs.fontFamily.includes('FFP ')) {
    const orig = el.closest('[data-ffp-orig]')?.getAttribute('data-ffp-orig');
    if (orig) return orig;
    return parseFamilyList(cs.fontFamily).filter((f) => !f.startsWith('FFP ')).map((f) => (/^[a-z-]+$/.test(f) ? f : `"${f}"`)).join(', ') || 'sans-serif';
  }
  return cs.fontFamily;
}

export function isOurNode(node: Node | null): boolean {
  let n: Node | null = node;
  while (n) {
    if (n instanceof Element && (n.id === 'ffp-root' || n.id === 'ffp-select')) return true;
    n = n instanceof ShadowRoot ? n.host : n.parentNode;
  }
  return false;
}

/** All rendered elements that directly contain text. `hidden` holds those not visible right now. */
export function textElements(): { els: Element[]; hidden: Set<Element>; truncated: boolean } {
  const set = new Set<Element>();
  const hidden = new Set<Element>();
  const walker = document.createTreeWalker(document.body ?? document.documentElement, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
      const p = node.parentElement;
      if (!p || SKIP.has(p.tagName.toUpperCase()) || p.closest('#ffp-root')) return NodeFilter.FILTER_REJECT;
      // Inside SVG, only real text elements draw with fonts (not titles or descriptions).
      if (p.closest('svg') && !SVG_TEXT.has(p.tagName.toUpperCase())) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  let truncated = false;
  // Text not drawn at all right now (a closed sidebar, menu or tab panel). It still uses the
  // page's fonts, so it is kept as hidden, with its own limit so it never crowds out what you see.
  let notDrawn = 0;
  while (walker.nextNode()) {
    const el = walker.currentNode.parentElement!;
    if (set.has(el)) continue;
    if (set.size - notDrawn >= MAX_ELEMENTS) {
      truncated = true;
      break;
    }
    if (!el.getClientRects().length) {
      if (notDrawn >= MAX_HIDDEN) continue;
      notDrawn++;
      hidden.add(el);
      set.add(el);
      continue;
    }
    // Text that is transparent or hidden right now (often waiting to animate in on scroll).
    const ev = el as Element & { checkVisibility?: (o: object) => boolean };
    if (ev.checkVisibility && !ev.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) hidden.add(el);
    else if (isTucked(el.getBoundingClientRect())) hidden.add(el);
    set.add(el);
  }
  return { els: [...set], hidden, truncated };
}

/** Text for screen readers only (a 1px box) or moved off the side of the page. */
function isTucked(r: DOMRect): boolean {
  if (r.width <= 2 || r.height <= 2) return true;
  const docW = Math.max(document.documentElement.scrollWidth, innerWidth);
  return r.right + scrollX <= 0 || r.left + scrollX >= docW;
}

/** Text drawn in a see-through colour or at size 0 (sizing helpers, text kept for screen readers). */
function seeThrough(cs: CSSStyleDeclaration): boolean {
  if (parseFloat(cs.fontSize) === 0) return true;
  // Gradient text: see-through letters filled by the background.
  if (cs.backgroundClip === 'text' || (cs as unknown as Record<string, string>).webkitBackgroundClip === 'text') return false;
  const m = /rgba?\(([^)]+)\)/.exec(cs.color);
  const a = m ? m[1].split(/[ ,/]+/).filter(Boolean)[3] : undefined;
  return a != null && parseFloat(a) === 0 && (cs.webkitTextStrokeWidth === '' || parseFloat(cs.webkitTextStrokeWidth) === 0);
}

/** Hidden by a parent that clips it (closed dropdowns, carousels, collapsed panels). */
export function isClipped(el: Element): boolean {
  const r = el.getBoundingClientRect();
  let p = el.parentElement;
  for (let i = 0; p && p !== document.body && i < 20; i++, p = p.parentElement) {
    const cs = getComputedStyle(p);
    if (cs.overflowX === 'visible' && cs.overflowY === 'visible' && cs.clipPath === 'none') continue;
    const pr = p.getBoundingClientRect();
    if (r.right <= pr.left + 1 || r.left >= pr.right - 1 || r.bottom <= pr.top + 1 || r.top >= pr.bottom - 1) return true;
  }
  return false;
}

export function ownText(el: Element): string {
  let t = '';
  el.childNodes.forEach((n) => {
    if (n.nodeType === Node.TEXT_NODE) t += n.nodeValue;
  });
  return t.trim();
}

interface Combo {
  fontFamily: string;
  weight: string;
  style: string;
  text: string;
  els: { el: Element; cs: CSSStyleDeclaration; hidden: boolean }[];
  allHidden: boolean;
}

export async function scanPage(): Promise<PageScan> {
  await document.fonts.ready.catch(() => undefined);
  await loadFaceMap(true);
  const { els, hidden, truncated } = textElements();

  const combos = new Map<string, Combo>();
  for (const el of els) {
    const cs = getComputedStyle(el);
    const ff = familyOf(el, cs);
    const key = `${ff}|${cs.fontWeight}|${cs.fontStyle}`;
    let c = combos.get(key);
    if (!c) {
      c = { fontFamily: ff, weight: cs.fontWeight, style: cs.fontStyle, text: '', els: [], allHidden: true };
      combos.set(key, c);
    }
    if (c.text.length < 300) c.text += ownText(el).slice(0, 120) + ' ';
    const isHidden = hidden.has(el) || cs.visibility === 'hidden' || seeThrough(cs) || isClipped(el);
    c.els.push({ el, cs, hidden: isHidden });
    if (!isHidden) c.allHidden = false;
  }

  await settleLazyFonts([...combos.values()]);
  clearRenderCache();

  const fonts = new Map<string, PageFontUsage & { _sampleCounts: Map<string, number> }>();
  const notLoaded = new Map<string, NotLoadedFont>();
  const iconFonts = new Set<string>();
  let elementCount = 0;

  for (const combo of combos.values()) {
    const r: Rendered = resolveRendered(combo.fontFamily, combo.weight, combo.style, combo.text);
    if (isIconFamily(r.family) || isIconFamily(parseFamilyList(combo.fontFamily)[0] ?? '') || isIconText(combo.text)) {
      iconFonts.add(cleanFamilyName(parseFamilyList(combo.fontFamily)[0] ?? r.family));
      continue;
    }
    // Text nobody can see right now (closed menus, collapsed panels) still counts: the font
    // is part of the site. It is listed after the fonts you can see, marked as hidden.
    const key = fontKey(r);
    let f = fonts.get(key);
    if (!f) {
      const facts = fontFacts(r);
      f = {
        key,
        family: r.family,
        displayName: r.kind === 'web' && !facts.catalogFamily ? familyGroupName(facts.displayName) : facts.displayName,
        catalogFamily: facts.catalogFamily,
        kind: r.kind,
        genericName: r.genericName,
        source: facts.source,
        sourceHost: facts.host,
        files: r.kind === 'web' ? facesFor(r.family) : [],
        memberFamilies: [r.family],
        styleNames: [],
        declaredStacks: [],
        roles: {},
        elementCount: 0,
        hiddenCount: 0,
        weights: [],
        styles: [],
        sizes: [],
        sample: { fontSize: 16, fontWeight: '400', fontStyle: 'normal', lineHeight: 'normal', letterSpacing: 'normal', color: '' },
        fellBackFrom: [],
        classification: facts.classification,
        licenseType: facts.licenseType,
        designers: facts.designers,
        _sampleCounts: new Map(),
      };
      fonts.set(key, f);
    }
    if (!f.declaredStacks.includes(combo.fontFamily)) f.declaredStacks.push(combo.fontFamily);
    // Another weight of the same family, loaded as its own font ("Calibre Bold").
    if (r.kind === 'web' && !f.memberFamilies!.includes(r.family)) {
      f.memberFamilies!.push(r.family);
      f.files = [...f.files, ...facesFor(r.family)];
    }
    if (r.kind === 'web') {
      const full = cleanFamilyName(r.family);
      const style = full.slice(familyGroupName(full).length).trim();
      if (style && !f.styleNames!.includes(style)) f.styleNames!.push(style);
    }
    for (const s of r.fellBackFrom) {
      if (!f.fellBackFrom.includes(s)) f.fellBackFrom.push(s);
      const nl = notLoaded.get(s) ?? { family: s, reason: r.failedWeb.includes(s) ? 'failed' : 'missing', fellBackTo: r.family, count: 0 };
      nl.count += combo.els.length;
      notLoaded.set(s, nl);
    }
    if (!f.weights.includes(combo.weight)) f.weights.push(combo.weight);
    if (!f.styles.includes(combo.style)) f.styles.push(combo.style);
    for (const { el, cs, hidden: isHidden } of combo.els) {
      elementCount++;
      f.elementCount++;
      if (isHidden) f.hiddenCount++;
      const role: Role = roleOf(el);
      f.roles[role] = (f.roles[role] ?? 0) + 1;
      const size = parseFloat(cs.fontSize);
      if (!f.sizes.includes(size)) f.sizes.push(size);
      const sample: TypeSample = {
        fontSize: size,
        fontWeight: cs.fontWeight,
        fontStyle: cs.fontStyle,
        lineHeight: cs.lineHeight,
        letterSpacing: cs.letterSpacing,
        color: cs.color,
      };
      const sk = JSON.stringify(sample);
      f._sampleCounts.set(sk, (f._sampleCounts.get(sk) ?? 0) + 1);
    }
  }

  const out: PageFontUsage[] = [...fonts.values()]
    .map(({ _sampleCounts, ...f }) => {
      const top = [..._sampleCounts.entries()].sort((a, b) => b[1] - a[1])[0];
      if (top) f.sample = JSON.parse(top[0]);
      f.weights.sort((a, b) => Number(a) - Number(b));
      f.sizes.sort((a, b) => b - a);
      return f;
    })
    .sort((a, b) => b.elementCount - b.hiddenCount - (a.elementCount - a.hiddenCount) || b.elementCount - a.elementCount);

  // Fonts the site's styles use for text that is not on the page yet (it loads as you scroll).
  const have = new Set(out.flatMap((f) => [f.family, ...(f.memberFamilies ?? []), ...f.fellBackFrom].map((x) => x.toLowerCase())));
  for (const fam of laterFamilies(have)) {
    const r: Rendered = { family: fam, kind: 'web', declared: [fam], fellBackFrom: [], failedWeb: [] };
    if (isIconFamily(fam)) continue;
    const key = fontKey(r);
    if (out.some((f) => f.key === key)) continue;
    const facts = fontFacts(r);
    out.push({
      key, family: fam,
      displayName: facts.catalogFamily ? facts.displayName : familyGroupName(facts.displayName),
      catalogFamily: facts.catalogFamily, kind: 'web', source: facts.source, sourceHost: facts.host,
      files: facesFor(fam), memberFamilies: [fam], styleNames: [], declaredStacks: [fam], roles: {},
      elementCount: 0, hiddenCount: 0, laterOnPage: true, weights: [], styles: [], sizes: [],
      sample: { fontSize: 16, fontWeight: '400', fontStyle: 'normal', lineHeight: 'normal', letterSpacing: 'normal', color: '' },
      fellBackFrom: [], classification: facts.classification, licenseType: facts.licenseType, designers: facts.designers,
    });
  }

  rememberLoadedFamilies();
  knownStacks = new Set(combos.keys());
  return {
    url: location.href,
    host: location.hostname,
    title: document.title,
    scannedAt: Date.now(),
    elementCount,
    truncated,
    fonts: out,
    notLoaded: [...notLoaded.values()].sort((a, b) => b.count - a.count),
    iconFonts: [...iconFonts],
    pictureText: pictureText(),
  };
}

/**
 * Web fonts the page declares and its own style rules use (a font-family, or a
 * variable that holds one), but no text on the page draws with yet. Sites that
 * build sections as you scroll (Next.js, Webflow) only add that text later.
 * Fallback faces ("X Fallback") and fonts no rule names are left out.
 */
function laterFamilies(have: Set<string>): string[] {
  const declared = new Map<string, string>();
  document.fonts.forEach((f) => {
    const fam = f.family.replace(/^['"]|['"]$/g, '').trim();
    if (!fam || /fallback$/i.test(fam) || isGeneric(fam) || have.has(fam.toLowerCase())) return;
    declared.set(fam.toLowerCase(), fam);
  });
  if (!declared.size) return [];
  const rules: CSSStyleRule[] = [];
  const collect = (list: CSSRuleList) => {
    for (const rule of Array.from(list)) {
      if (rules.length > 20000) return;
      if (rule instanceof CSSFontFaceRule) continue;
      const inner = (rule as CSSGroupingRule).cssRules;
      if (inner) collect(inner);
      if (rule instanceof CSSStyleRule) rules.push(rule);
    }
  };
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      collect(sheet.cssRules);
    } catch {
      /* another site's stylesheet: cannot be read */
    }
  }
  // Variables that hold one of these fonts (--font-mono: "Brand Mono", monospace).
  const vars = new Map<string, string>();
  const famOf = (list: string) => {
    const first = parseFamilyList(list)[0];
    return first ? declared.get(first.toLowerCase()) : undefined;
  };
  for (const r of rules) {
    for (let i = 0; i < r.style.length; i++) {
      const prop = r.style[i];
      if (!prop.startsWith('--')) continue;
      const fam = famOf(r.style.getPropertyValue(prop));
      if (fam) vars.set(prop, fam);
    }
  }
  // Only rules that style something on this page now, so fonts kept for other pages of the site stay out.
  const used = new Set<string>();
  for (const r of rules) {
    const ff = r.style.fontFamily;
    if (!ff) continue;
    const v = /^\s*var\(\s*(--[\w-]+)/.exec(ff);
    const fam = v ? vars.get(v[1]) : famOf(ff);
    if (!fam || used.has(fam)) continue;
    try {
      const el = document.querySelector(r.selectorText);
      if (el && !isOurNode(el)) used.add(fam);
    } catch {
      /* a selector this browser cannot test */
    }
  }
  return [...used].slice(0, 6);
}

/**
 * Browsers fetch web fonts lazily. A face can be "unloaded" simply because it
 * has not been needed yet, which is not the same as failing. Ask the browser to
 * load the faces this page's text asks for (only faces the page itself
 * declares), wait up to 3 seconds, then decide.
 */
async function settleLazyFonts(combos: Combo[]): Promise<void> {
  const pending: Promise<unknown>[] = [];
  const seen = new Set<string>();
  for (const c of combos) {
    for (const fam of parseFamilyList(c.fontFamily)) {
      if (isGeneric(fam)) break;
      const lower = fam.toLowerCase();
      let declared = false;
      let anyUsable = false;
      document.fonts.forEach((f) => {
        if (f.family.replace(/['"]/g, '').toLowerCase() !== lower) return;
        declared = true;
        if (f.status === 'loaded') anyUsable = true;
      });
      if (!declared) continue;
      if (!anyUsable) {
        const key = `${c.style} ${c.weight} ${fam}`;
        if (!seen.has(key)) {
          seen.add(key);
          pending.push(document.fonts.load(`${c.style} ${c.weight} 16px ${JSON.stringify(fam)}`, c.text.slice(0, 100) || 'A').catch(() => undefined));
        }
      }
      break; // only the first web family in each stack matters here
    }
  }
  if (!pending.length) return;
  await Promise.race([Promise.all(pending), new Promise((r) => setTimeout(r, 1500))]);
}

/** Elements on the page that render with the given font key, split into ones you can see and ones you cannot. */
export function elementsForKey(key: string, limit = 400): { shown: Element[]; hidden: number; hiddenEls: Element[]; all: Element[] } {
  const { els, hidden } = textElements();
  const shown: Element[] = [];
  const hiddenEls: Element[] = [];
  let hiddenCount = 0;
  for (const el of els) {
    const text = ownText(el);
    if (isIconText(text)) continue;
    const cs = getComputedStyle(el);
    const r = resolveRendered(familyOf(el, cs), cs.fontWeight, cs.fontStyle, text);
    if (fontKey(r) !== key) continue;
    if (hidden.has(el) || isClipped(el)) {
      hiddenCount++;
      hiddenEls.push(el);
    } else if (shown.length < limit) shown.push(el);
  }
  return { shown, hidden: hiddenCount, hiddenEls, all: els };
}

// ------------------------------------------------------------- new fonts later
// Many sites load fonts as you scroll or after the page settles. When a font
// family the last scan did not see finishes loading, the side panel is told so
// it can read the page again.

let knownFamilies = new Set<string>();
// Font stacks (family, weight, style) the last scan saw on text.
let knownStacks = new Set<string>();

function loadedFamilies(): Set<string> {
  const out = new Set<string>();
  document.fonts.forEach((f) => {
    const fam = f.family.replace(/['"]/g, '');
    if (f.status === 'loaded' && !fam.startsWith('FFP ')) out.add(fam.toLowerCase());
  });
  return out;
}

function rememberLoadedFamilies() {
  knownFamilies = loadedFamilies();
}

let fontTimer = 0;
let mutationTimer = 0;
const added = new Set<Element>();

function notifyFontsChanged() {
  chrome.runtime.sendMessage({ type: 'ffp:fonts-changed', url: location.href }, () => void chrome.runtime.lastError);
}

/** After the page adds content, check whether any new text uses a font style the last scan did not see. */
function checkAdded() {
  const roots = [...added];
  added.clear();
  if (!knownStacks.size) return;
  let checked = 0;
  for (const root of roots) {
    if (!root.isConnected || isOurNode(root)) continue;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode() && checked < 1500) {
      const el = walker.currentNode.parentElement;
      if (!el || !walker.currentNode.nodeValue?.trim() || SKIP.has(el.tagName.toUpperCase())) continue;
      checked++;
      if (!el.getClientRects().length) continue;
      const cs = getComputedStyle(el);
      if (!knownStacks.has(`${familyOf(el, cs)}|${cs.fontWeight}|${cs.fontStyle}`)) {
        knownStacks.add(`${familyOf(el, cs)}|${cs.fontWeight}|${cs.fontStyle}`);
        notifyFontsChanged();
        return;
      }
    }
  }
}

export function watchNewFonts() {
  new MutationObserver((records) => {
    for (const r of records) r.addedNodes.forEach((n) => n instanceof Element && added.add(n));
    if (!added.size) return;
    window.clearTimeout(mutationTimer);
    mutationTimer = window.setTimeout(checkAdded, 900);
  }).observe(document.body ?? document.documentElement, { childList: true, subtree: true });
  document.fonts.addEventListener('loadingdone', () => {
    window.clearTimeout(fontTimer);
    fontTimer = window.setTimeout(() => {
      const now = loadedFamilies();
      const fresh = [...now].some((f) => !knownFamilies.has(f));
      if (!fresh) return;
      knownFamilies = now;
      notifyFontsChanged();
    }, 1200);
  });
}

// ------------------------------------------------------------- fonts in an area
/**
 * The fonts of real text inside a rectangle of the page (Identify, Select an
 * area). Text on the page can be read exactly; only pictures need matching.
 */
export function fontsInRect(r: { x: number; y: number; w: number; h: number }): {
  fonts: { key: string; name: string; family: string; licenseType: string; source: string; count: number; sample: string }[];
  pictures: number;
} {
  const { els, hidden } = textElements();
  const inRect = (b: DOMRect) => b.right > r.x && b.left < r.x + r.w && b.bottom > r.y && b.top < r.y + r.h;
  const fonts = new Map<string, { key: string; name: string; family: string; licenseType: string; source: string; count: number; sample: string }>();
  for (const el of els) {
    if (hidden.has(el)) continue;
    const text = ownText(el);
    if (!text || isIconText(text)) continue;
    if (![...el.getClientRects()].some(inRect)) continue;
    const cs = getComputedStyle(el);
    const rd = resolveRendered(familyOf(el, cs), cs.fontWeight, cs.fontStyle, text);
    const key = fontKey(rd);
    let f = fonts.get(key);
    if (!f) {
      const facts = fontFacts(rd);
      const name = rd.kind === 'web' && !facts.catalogFamily ? familyGroupName(facts.displayName) : facts.displayName;
      f = { key, name, family: rd.family, licenseType: facts.licenseType, source: facts.source, count: 0, sample: '' };
      fonts.set(key, f);
    }
    f.count++;
    if (f.sample.length < 50) f.sample = (f.sample ? f.sample + ' ' : '') + text.slice(0, 50);
  }
  let pictures = 0;
  document.querySelectorAll('svg, img, canvas, video').forEach((p) => {
    if (p.closest('#ffp-root') || (p instanceof SVGSVGElement && p.querySelector('text'))) return;
    if (p.parentElement?.closest('svg')) return;
    if (inRect(p.getBoundingClientRect())) pictures++;
  });
  return { fonts: [...fonts.values()].sort((a, b) => b.count - a.count), pictures };
}
