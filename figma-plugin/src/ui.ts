// The plugin window. Two doors from Home:
// - Bring a website's type in: paste what the extension copied, preview it by font
//   (or as a type system), pick stand-ins, create styles, variables and a style guide.
// - See your type on the web: the file's text styles with a role each, then a site,
//   then "Copy for Chrome" (the extension reads it with System > Paste type from Figma).
// Plus Fix a captured page (swap fonts Figma is missing in the selection) and Settings.
import {
  Alert02Icon,
  Image01Icon,
  LaptopIcon,
  SmartPhone01Icon,
  Tablet01Icon,
  ArrowDown01Icon,
  ArrowLeft01Icon,
  ArrowRight01Icon,
  ArrowRight02Icon,
  ArrowUpRight01Icon,
  ClipboardIcon,
  Copy01Icon,
  Delete02Icon,
  Globe02Icon,
  InformationCircleIcon,
  Loading03Icon,
  MinusSignIcon,
  RefreshIcon,
  SecurityLockIcon,
  Settings02Icon,
  Tick02Icon,
  Cancel01Icon,
  Search01Icon,
  PlusSignIcon,
} from '@hugeicons/core-free-icons';
import { googleFamily } from '../../src/shared/catalog';
import { fontshareFamily } from '../../src/shared/freecatalog';
import { parsePayload, type FigmaFont, type FigmaPayload, type FigmaStyle } from '../../src/shared/figma-payload';
import { INDEX_COUNT, useLocalFamilies } from '../../src/sidepanel/lib/matcher';
import { isFree, readPicture, type PicResult } from './picture';
import { adviseType, INDUSTRIES, kindOf, makeTypeSystem, PLATFORMS, type Advice, type FontRole, type Industry, type Platform } from './typesystem';
import { buildWebPayload, payloadName, roleWhenTicked, ROLE_BREAKS, ROLES, type Role, type WebStyle } from './web';

type IconNode = [string, Record<string, string>][];
const icon = (node: unknown, size = 18) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true">${(node as IconNode)
    .map(([tag, a]) => `<${tag} ${Object.entries(a).filter(([k]) => k !== 'key').map(([k, v]) => `${k.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())}="${v}"`).join(' ')}/>`)
    .join('')}</svg>`;

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T | null;
const post = (msg: Record<string, unknown>) => parent.postMessage({ pluginMessage: msg }, '*');
const isMac = /Mac/.test(navigator.platform);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const list = (xs: string[], max = 2) => (xs.length <= 1 ? xs.join('') : xs.length <= max ? `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}` : `${xs.slice(0, max).join(', ')} and ${xs.length - max} more`);
const n0 = (n: number) => n.toLocaleString('en');
const num = (n: number) => String(Math.round(n * 10) / 10);
const cssFamily = (...fams: (string | null | undefined)[]) => [...fams.filter(Boolean).map((f) => `'${String(f).replace(/['\\<>]/g, '')}'`), 'var(--ui)'].join(', ');

type Status = Record<string, { real: string | null; standIns: Record<string, boolean> }>;
type Screen =
  | 'home' | 'settings'
  | 'paste' | 'pastebox' | 'preview' | 'system' | 'standins' | 'creating' | 'done'
  | 'fix-select' | 'fix' | 'fixed'
  | 'web-styles' | 'web-copied'
  | 'lic' | 'lic-done'
  | 'pic-select' | 'pic-reading' | 'pic' | 'pic-done'
  | 'ts';
interface Built { styles: number; variables: number; page: string | null; missing: string[]; modes?: number; modesNote?: string }
interface Step { id: 'fonts' | 'vars' | 'styles' | 'page'; label: string; n: string }
interface Settings { variables: boolean; specimen: boolean; naming: 'site' | 'role' }
interface StandIns { count: number; styles: string[]; fonts: string[] }
interface Selection { count: number; name: string; image?: { w: number; h: number } | null }
interface Candidate { family: string; score: number | null }
interface MissingFont { family: string; styles: string[]; layers: number; licence: string | null; candidates: Candidate[] }
interface Scan extends Selection { texts: number; layers: number; fonts: MissingFont[] }
type LicKind = 'paid' | 'free' | 'system' | 'unknown';
interface LicFont { family: string; kind: LicKind; note: string; styles: string[]; layers: number; textStyles: number; alts: string[] }
interface LicScan { texts: number; fonts: LicFont[] }
interface LicResult { fonts: number; styles: number; layers: number; failed: string[]; map: Record<string, string> }
interface FixResult { layers: number; linked: number; failed: string[]; map: Record<string, string> }

let screen: Screen = 'home';
let file = '';
let settings: Settings = { variables: true, specimen: true, naming: 'site' };
let recent: string[] = [];
let standIns: StandIns = { count: 0, styles: [], fonts: [] };
let stillMissing = false; // the last Check again found the real fonts still missing
let checking = false; // a Check again is running
let selection: Selection = { count: 0, name: '' };
let toastTimer = 0;
let dd: string | null = null; // the open dropdown ("s:<font key>", "f:<family>" or "r:<style id>")

// Bring a website in
let payload: FigmaPayload | null = null;
let status: Status | null = null;
const choice = new Map<string, string | null>();
const opts = { styles: true, variables: true, specimen: true, screens: true };
let pasteError = false;
let pasteText = '';
let steps: Step[] = [];
let stepNow = 0;
let built: Built | null = null;
let buildError = '';

// Fix a captured page
let scan: Scan | null = null;
let scanning = false;
const fixTo = new Map<string, string>();
let link = true;
let fixResult: FixResult | null = null;

// See it on the web
let webStyles: WebStyle[] | null = null;
const use = new Map<string, boolean>();
const roles = new Map<string, Role>();

// ------------------------------------------------------------- building blocks

const LIC: Record<string, [string, string]> = {
  OFL: ['free', 'Free'], APACHE: ['free', 'Free'], UFL: ['free', 'Free'], 'free-other': ['free', 'Free'],
  commercial: ['paid', 'Commercial'], system: ['system', 'System'], unknown: ['unknown', 'Unknown'],
};
const licBadge = (type: string | null | undefined) => {
  if (!type) return '';
  const [cls, label] = LIC[type] ?? LIC.unknown;
  return `<span class="lic ${cls}"><span class="dot"></span>${label}</span>`;
};
const kbd = (k: string) => `<span class="kbds"><span class="kbd">${isMac ? '⌘' : 'Ctrl'}</span><span class="kbd">${k}</span></span>`;
const fine = (ic: unknown, text: string, cls = '') => `<p class="fine${cls ? ` ${cls}` : ''}">${icon(ic, 14)}<span>${text}</span></p>`;
const privacy = fine(SecurityLockIcon, 'Nothing leaves your computer. This plugin makes no network requests.');
const fileTop = () => `<div class="topbar file"><div class="fileid"><small>This file</small><b>${esc(file || 'Untitled')}</b></div><button class="sqbtn" data-go="settings" aria-label="Settings">${icon(Settings02Icon)}</button></div>`;
const subTop = (back: Screen | null, crumb: string, right = '') =>
  `<div class="topbar"><button class="sqbtn" ${back ? `data-go="${back}"` : 'disabled'} aria-label="Back">${icon(ArrowLeft01Icon)}</button><span class="crumb">${crumb}</span>${right || '<span aria-hidden="true"></span>'}</div>`;
/** The drop area (Image v3 start): a plain icon, the words, then the keys. */
const dropZone = (wait = false) =>
  `<button class="drop${wait ? ' wait' : ''}" id="paste" aria-label="Paste from Chrome"><span class="ic">${icon(ClipboardIcon, 16)}</span><span class="dt"><b>${wait ? 'Waiting for your paste' : 'Paste from Chrome'}</b><span>or press ${kbd('V')}</span></span></button>`;
/** Numbered steps, one line each, under a small title (Library: How a board works). */
const howTo = (title: string, items: string[]) =>
  `<div class="howto"><p class="ltitle">${title}</p><ol class="esteps">${items.map((t, i) => `<li><span class="n">${i + 1}</span><span class="tx">${t}</span></li>`).join('')}</ol></div>`;
/** The drawing used by every empty state (a page in a browser). */
const sketch = `<div class="esk" aria-hidden="true"><div class="esk-top"><i></i><i></i><i></i><b></b></div><span class="esk-bar"></span><span class="esk-ln"></span><span class="esk-ln"></span><span class="esk-ln short"></span><div class="esk-tiles"><span></span><span></span></div></div>`;
/** An empty state (Library: No boards yet; Page: No fonts on this page): drawing, words, buttons, then steps at the bottom. */
function estate(o: { title: string; text: string; mark?: string; actions?: string; steps?: [string, string[]]; cls?: string; role?: string }) {
  return `<div class="estate${o.steps ? ' haslist' : ''}${o.cls ? ` ${o.cls}` : ''}"${o.role ? ` role="${o.role}"` : ''}><div class="ehero">${o.mark ?? sketch}<div class="etext"><b>${o.title}</b><p>${o.text}</p></div>${o.actions ? `<div class="eacts">${o.actions}</div>` : ''}</div>${o.steps ? howTo(o.steps[0], o.steps[1]) : ''}</div>`;
}
const markTile = (ic: unknown, cls = '') => `<span class="emark${cls ? ` ${cls}` : ''}">${icon(ic, 18)}</span>`;
const recheckBtn = () => `<button class="btn full" id="recheck"${checking ? ' disabled' : ''}>${icon(RefreshIcon, 16)}${checking ? 'Checking…' : 'Check again'}</button>`;
const sw = (attr: string, on: boolean, label: string) => `<button class="switch" role="switch" aria-checked="${on}" aria-label="${esc(label)}" ${attr}></button>`;
/** A setting row (Settings: Behaviour): the name, a line under it, the switch. */
const optRow = (title: string, sub: string, sw2: string) => `<div class="opt"><span class="t"><b>${title}</b><span>${sub}</span></span>${sw2}</div>`;

function previewHtml(f: FigmaFont) {
  if (f.preview?.kind === 'svg') return `<img class="pv" alt="${esc(f.name)} drawn in the font" src="data:image/svg+xml;charset=utf-8,${encodeURIComponent(f.preview.svg)}">`;
  if (f.preview?.kind === 'png') return `<img class="pv" alt="${esc(f.name)} drawn in the font" src="${esc(f.preview.data)}">`;
  return `<span class="pv none" data-fam="${esc(f.name)}" style="font-family:${esc(cssFamily(f.cssFamily))}">${esc(f.name)}</span>`;
}

const lookAlikes = (f: FigmaFont) => {
  const seen = new Set<string>();
  return [f.standIn, ...f.alternatives].filter((a): a is { family: string; score: number } => !!a && !seen.has(a.family) && !!seen.add(a.family));
};

/** The stand-in in use: the one picked, else the first look-alike this Figma has. */
function currentStandIn(f: FigmaFont): string | null {
  const st = status?.[f.key];
  if (!st) return null;
  if (!choice.has(f.key)) choice.set(f.key, lookAlikes(f).find((o) => st.standIns[o.family])?.family ?? null);
  return choice.get(f.key) ?? null;
}

const ready = () => (payload && status ? payload.fonts.filter((f) => status![f.key]?.real) : []);
const missing = () => (payload && status ? payload.fonts.filter((f) => !status![f.key]?.real) : []);
const stylesOf = (f: FigmaFont) => (payload ? payload.styles.filter((s) => s.fontKey === f.key) : []);
const styleLabel = (s: FigmaStyle) => (s.label ?? s.name).replace(/\s*\(.*\)$/, '');
const sizeText = (s: FigmaStyle) => `${num(s.size)}/${s.lineHeight ? num(s.lineHeight) : 'auto'}`;
const kindName = (f: FigmaFont) => (f.classification === 'mono' ? 'monospace' : f.classification === 'serif' ? 'serif' : 'sans serif');
const kindWord = (f: FigmaFont) => (f.classification === 'mono' ? 'Mono' : f.classification === 'serif' ? 'Serif' : f.classification === 'display' ? 'Display' : f.classification === 'script' ? 'Script' : 'Sans');

/** A dropdown of fonts: stand-ins for a pasted font, or replacements in Fix. */
/** Shows a font's name in that font: installed fonts as they are, free fonts loaded for just these letters. */
const ff = (f: string) => ` data-fam="${esc(f)}" style="font-family:'${esc(f)}',sans-serif"`;

function ddField(key: string, current: string, options: { family: string; score: number | null; has: boolean }[], label: string) {
  const open = dd === key;
  const cur = options.find((o) => o.family === current);
  return `<div class="dd"><button class="ddbtn" data-dd="${esc(key)}" aria-haspopup="listbox" aria-expanded="${open}" aria-label="${esc(label)}: ${esc(current)}"><span${ff(current)}>${esc(current)}</span>${cur?.score != null ? `<em>${cur.score}%</em>` : ''}<span class="chev">${icon(ArrowDown01Icon, 15)}</span></button>
    ${open ? `<ul class="menu" role="listbox" aria-label="${esc(label)}">${options
      .map((o) => `<li role="option" tabindex="-1" aria-selected="${o.family === current}"${o.has ? '' : ' aria-disabled="true"'} data-pick="${esc(key)}" data-family="${esc(o.family)}"><span${ff(o.family)}>${esc(o.family)}</span>${o.has ? (o.score != null ? `<em>${o.score}%</em>` : '') : '<span class="ni">Not in Figma</span>'}${o.family === current ? icon(Tick02Icon, 15) : '<span class="sp"></span>'}</li>`)
      .join('')}</ul>` : ''}</div>`;
}

/**
 * The plugin window can only draw fonts installed on this computer. Google and Fontshare fonts that
 * Figma serves itself are fetched for the letters of their name alone (a few hundred bytes each),
 * so every font name is shown in its own letters. Nothing about the file is sent.
 */
const nameFonts = new Set<string>();
function loadNameFonts() {
  document.querySelectorAll<HTMLElement>('[data-fam]').forEach((el) => {
    const f = el.dataset.fam!;
    if (!f || nameFonts.has(f)) return;
    nameFonts.add(f);
    let href = '';
    const gf = googleFamily(f);
    const fs = fontshareFamily(f);
    if (gf) {
      const up = gf.w.filter((w) => !w.endsWith('i'));
      const w = up.includes('400') || !up.length ? '' : `:wght@${up[0]}`;
      href = `https://fonts.googleapis.com/css2?family=${gf.family.replace(/ /g, '+')}${w}&text=${encodeURIComponent(f)}&display=swap`;
    } else if (fs?.slug) href = `https://api.fontshare.com/v2/css?f[]=${fs.slug}@${fs.w?.includes(400) || !fs.w?.length ? 400 : fs.w[0]}&display=swap`;
    if (!href) return;
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    document.head.appendChild(link);
  });
}
new MutationObserver(loadNameFonts).observe(document.body, { childList: true, subtree: true });

// ------------------------------------------------------------- home and settings

function standInCard() {
  if (!standIns.count) return '';
  const fonts = list(standIns.fonts);
  const n = standIns.count;
  const text = stillMissing
    ? `${esc(fonts)} ${standIns.fonts.length === 1 ? 'is' : 'are'} still not installed. Install ${standIns.fonts.length === 1 ? 'it' : 'them'}, restart Figma, then check again.`
    : `Installed ${esc(fonts)}? Check again swaps ${standIns.fonts.length === 1 ? 'it' : 'them'} into ${n === 1 ? `the ${esc(standIns.styles[0])} style` : `${n} text styles`}.`;
  return `<section class="card" id="standin-note"><div class="ht"><h3>${plural(n, 'text style')} ${n === 1 ? 'uses' : 'use'} a stand-in</h3><p>${text}</p></div>${recheckBtn()}</section>`;
}

function homeHtml() {
  return {
    body: `${fileTop()}
    <section class="card"><div class="ht"><h3>Bring a website's type in</h3><p>Text styles, variables and a style guide from any site you check in Chrome.</p></div>${dropZone()}</section>
    <section class="card"><div class="ht"><h3>See your type on the web</h3><p>Try this file's text styles on any website. Nothing changes for anyone else.</p></div><button class="btn full" data-go="web-styles">${icon(Globe02Icon, 16)}Choose text styles</button></section>
    <button class="rowlink" id="tsstart"><span class="t"><b>Make a type system</b><span>Pick your fonts, get every text style and a style guide</span></span>${icon(ArrowRight01Icon)}</button>
    <button class="rowlink" data-go="pic-select"><span class="t"><b>Fonts in a picture</b><span>Find the fonts in an image layer</span></span>${icon(ArrowRight01Icon)}</button>
    <button class="rowlink" id="licstart"><span class="t"><b>Check font licences</b><span>See which fonts in this file are commercial</span></span>${icon(ArrowRight01Icon)}</button>
    <button class="rowlink" data-go="fix-select"><span class="t"><b>Fix a captured page</b><span>Swap fonts Figma is missing in a frame</span></span>${icon(ArrowRight01Icon)}</button>
    ${standInCard()}
    ${privacy}`,
  };
}

function settingsHtml() {
  const host = payload?.site.host ?? 'example.com';
  return {
    body: `${subTop('home', '<b>Settings</b>')}
    <div class="label"><h2>When creating</h2></div>
    <section class="card rows">
      ${optRow('Variables', `${settings.variables ? 'On' : 'Off'} by default`, sw('data-def="variables"', settings.variables, 'Variables on by default'))}
      ${optRow('Style guide page', `${settings.specimen ? 'On' : 'Off'} by default`, sw('data-def="specimen"', settings.specimen, 'Style guide page on by default'))}</section>
    <div class="label"><h2>Name text styles</h2></div>
    <section class="card"><div class="ht"><p>Like <b>${settings.naming === 'site' ? `${esc(host)}/Headings/H1` : 'Headings/Heading 1'}</b></p></div>
      <div class="seg" role="group" aria-label="Name text styles"><button data-naming="site" aria-pressed="${settings.naming === 'site'}">By site and tag</button><button data-naming="role" aria-pressed="${settings.naming === 'role'}">By role</button></div></section>
    ${privacy}`,
  };
}

// ------------------------------------------------------------- bring a website in

function pasteHtml() {
  return {
    body: `${subTop('home', '<b>Bring a website in</b>')}
    <section class="card pastecard">
      ${pasteError ? `<div class="alert" role="alert">${icon(Alert02Icon, 16)}<span>Not from Fynder. Press Copy for Figma in Chrome first.</span></div>` : ''}
      <div class="ht"><h3>Paste a website's type</h3><p>Copy it in Chrome, then paste it here.</p></div>
      ${dropZone(true)}
      ${howTo('How it works', ['In Chrome, open Fynder', 'Press Copy for Figma', `Come back and press ${kbd('V')}`])}
      <button class="btn full" data-go="pastebox" id="showmanual">Paste into a box instead</button>
    </section>`,
  };
}

function pasteBoxHtml() {
  return {
    body: `${subTop('paste', '<b>Bring a website in</b>')}
    <section class="card">
      ${pasteError ? `<div class="alert" role="alert">${icon(Alert02Icon, 16)}<span>Not from Fynder. Press Copy for Figma in Chrome first.</span></div>` : ''}
      <div class="ht"><h3>Paste into a box</h3><p>For when ${kbd('V')} doesn't reach this window.</p></div>
      <textarea class="field" id="manual" placeholder="Paste here" aria-label="Paste here">${esc(pasteText)}</textarea>
      <button class="btn pri full" id="readbox"${pasteText.trim() ? '' : ' disabled'}>Read it</button>
    </section>`,
  };
}

function fontGroup(f: FigmaFont, i: number) {
  const st = status?.[f.key];
  const uses = stylesOf(f).map(styleLabel);
  const stand = st && !st.real ? currentStandIn(f) : null;
  return `<section class="card fg fcard" data-font="${esc(f.key)}"><div class="fg-t"><span class="idx">${String(i + 1).padStart(2, '0')}</span><b title="${esc(f.name)}">${esc(f.name)}</b>${licBadge(f.licence.type)}<span class="grow"></span><span class="state">${!st ? 'Checking' : st.real ? 'In Figma' : 'Not in Figma'}</span></div>
    ${previewHtml(f)}
    <p class="meta">${kindWord(f)} · ${uses.length ? esc(list(uses, 3)) : 'No text style'}</p>
    ${st && !st.real ? `<button class="swaprow" data-go="standins"><span class="k">Stands in</span><span class="v">${esc(stand ?? `A ${kindName(f)} font`)}</span>${icon(ArrowRight01Icon, 16)}</button>` : ''}
  </section>`;
}

function stepCounts() {
  const p = payload!;
  return { vars: p.fonts.length + p.styles.length + p.styles.filter((s) => s.lineHeight).length };
}

const createCard = () => {
  const p = payload!;
  const rows: [keyof typeof opts, string, string][] = [
    ['styles', 'Text styles', `${plural(p.styles.length, 'style')}, named ${settings.naming === 'site' ? 'like the site' : 'by role'}`],
    ['variables', 'Variables', 'Sizes and line heights, linked to the styles'],
    ['specimen', 'Style guide page', 'Every font, its licence and where to get it'],
  ];
  if (screensDiffer()) rows.splice(2, 0, ['screens', 'Screen size modes', 'Phone, Tablet and Desktop modes for the sizes']);
  return `<div class="label"><h2>Create</h2></div><section class="card rows">${rows.map(([k, t, s]) => optRow(t, s, sw(`data-opt="${k}"`, opts[k], t))).join('')}</section>`;
};
// ------------------------------------------------------------- screen sizes

type ScreenKey = 'phone' | 'tablet' | 'desktop';
const SCREEN_KEYS: [ScreenKey, string, unknown][] = [['phone', 'Phone', SmartPhone01Icon], ['tablet', 'Tablet', Tablet01Icon], ['desktop', 'Desktop', LaptopIcon]];
const sizeAt = (s: FigmaStyle, k: ScreenKey) => {
  const sc = s.screens;
  if (!sc) return s.size;
  const order: ScreenKey[] = k === 'phone' ? ['phone', 'tablet', 'desktop'] : k === 'tablet' ? ['tablet', 'desktop'] : ['desktop'];
  for (const o of order) if (sc[o]) return sc[o]!.size;
  return s.size;
};
const hasScreens = () => !!payload?.styles.some((s) => s.screens);
const screensDiffer = () => hasScreens() && payload!.styles.some((s) => SCREEN_KEYS.some(([k]) => Math.abs(sizeAt(s, k) - sizeAt(s, 'desktop')) >= 0.5));
/** Each font suggestion once: a later piece of advice drops a swap an earlier one already offers. */
function dedupeSwaps(list: Advice[]): Advice[] {
  const seen = new Set<string>();
  return list.map((a) => ({ ...a, swaps: a.swaps?.filter((w) => { const k = `${w.role}:${w.family}`; if (seen.has(k)) return false; seen.add(k); return true; }) }));
}
const shortLabel = (s: FigmaStyle) => (s.token ? s.token.charAt(0).toUpperCase() + s.token.slice(1) : styleLabel(s));

/** The sizes table (Screen sizes: paste preview), or one column when every screen is the same. */
function screensCard() {
  if (!hasScreens()) return '';
  const p = payload!;
  const list = p.styles.slice(0, 12);
  if (!screensDiffer()) {
    return `<div class="label"><h2>Sizes</h2><span class="count">px</span></div>
    <section class="card"><p class="sub">Text is the same size on every screen, so you get one set of styles and no modes.</p><table class="bp"><thead><tr><th>Style</th><th><span>Size</span></th><th><span>Line height</span></th></tr></thead><tbody>${list.map((s) => `<tr><td>${esc(shortLabel(s))}</td><td>${num(s.size)}</td><td>${s.lineHeight ? num(s.lineHeight) : 'Auto'}</td></tr>`).join('')}</tbody></table></section>`;
  }
  return `<div class="label"><h2>Sizes by screen</h2><span class="count">px</span></div>
  <section class="card"><p class="sub">The text gets ${list.some((s) => sizeAt(s, 'phone') < sizeAt(s, 'desktop')) ? 'bigger' : 'a different size'} on wider screens. With Screen size modes on, each style changes with the screen.</p>
    <table class="bp"><thead><tr><th>Style</th>${SCREEN_KEYS.map(([, l, ic]) => `<th><span>${icon(ic, 14)}${l}</span></th>`).join('')}</tr></thead><tbody>${list.map((s) => `<tr><td>${esc(shortLabel(s))}</td>${SCREEN_KEYS.map(([k]) => `<td${k !== 'desktop' && Math.abs(sizeAt(s, k) - sizeAt(s, 'desktop')) < 0.5 ? ' class="same"' : ''}>${Math.round(sizeAt(s, k))}</td>`).join('')}</tr>`).join('')}</tbody></table>
    <p class="meta">Grey sizes are the same as on desktop.</p></section>`;
}

const createFoot = () => `<button class="btn pri wide" id="build"${status && (opts.styles || opts.variables || opts.specimen) ? '' : ' disabled'}>${buildError ? 'Try again' : 'Create in Figma'}</button>`;

function previewHtmlScreen() {
  const p = payload!;
  const r = ready();
  const order = [...p.fonts].sort((a, b) => stylesOf(b).length - stylesOf(a).length);
  return {
    body: `${subTop('home', `<span>Page /</span><b>${esc(p.site.host)}</b>`)}
    ${buildError ? `<div class="alert" role="alert" id="builderr">${icon(Alert02Icon, 16)}<span>${/read-only|view|permission/i.test(buildError) ? "Couldn't create the styles. This file is view-only, so duplicate it to your drafts first." : `Couldn't create the styles. ${esc(/[.!?]$/.test(buildError) ? buildError : `${buildError}.`)}`}</span></div>` : ''}
    <section class="card"><div class="stline"><div class="t"><small>Captured page</small><b>${esc(p.site.host)}</b></div><span class="count">${plural(p.fonts.length, 'font')}</span></div>
      <p class="sub">${status ? `${r.length} of ${p.fonts.length} fonts are in Figma.${r.length < p.fonts.length ? ' Free look-alikes stand in for the rest.' : ''}` : 'Checking which fonts this Figma has…'}</p>
      ${p.scale ? `<button class="btn full" data-go="system">See the type system</button>` : ''}</section>
    <div class="label"><h2>By font</h2><span class="count">${plural(p.fonts.length, 'font')}</span></div>
    <div class="fonts">${order.map(fontGroup).join('')}</div>
    ${screensCard()}
    ${createCard()}`,
    foot: createFoot(),
  };
}

function systemHtml() {
  const p = payload!;
  const byKey = new Map(p.fonts.map((f) => [f.key, f]));
  const sorted = [...p.styles].sort((a, b) => b.size - a.size);
  const m = missing();
  const MAXPX = 24;
  return {
    body: `${subTop('preview', `<span>System /</span><b>${esc(p.site.host)}</b>`)}
    <div class="label"><h2>Type scale</h2><span class="count">${plural(sorted.length, 'size')}</span></div>
    <section class="card">
      <div class="trows">${sorted.map((s) => {
        const f = byKey.get(s.fontKey);
        const fam = f ? cssFamily(status?.[f.key]?.real ?? f.cssFamily, currentStandIn(f)) : cssFamily();
        return `<div class="trow"><span class="s" style="font-family:${esc(fam)};font-weight:${esc(s.weight)};font-size:${Math.min(s.size, MAXPX)}px">${esc(styleLabel(s))}</span><em>${num(s.size)}px</em></div>`;
      }).join('')}</div>
      <p class="sub">${p.scale ? `${esc(p.scale.name)}: each step is ${p.scale.ratio}× the one before.` : 'The sizes this page uses.'}${sorted.some((s) => s.size > MAXPX) ? ` Sizes over ${MAXPX} are drawn smaller here.` : ''}</p></section>
    <div class="label"><h2>Fonts</h2><span class="count">${plural(p.fonts.length, 'font')}</span></div>
    <section class="card"><p class="sub">${status ? (m.length ? `${plural(m.length, 'font')} ${m.length === 1 ? "isn't" : "aren't"} in Figma. Free look-alikes stand in.` : 'Every font is in Figma.') : 'Checking which fonts this Figma has…'}</p>
      <div class="trows">${p.fonts.map((f) => `<div class="trow"><span>${esc(f.name)}</span><em>${!status ? '…' : status[f.key]?.real ? 'In Figma' : esc(currentStandIn(f) ?? 'Stand-in')}</em></div>`).join('')}</div>
      ${m.length ? '<button class="btn full" data-go="standins">Change stand-ins</button>' : ''}</section>
    ${createCard()}`,
    foot: createFoot(),
  };
}

function standinsHtml() {
  const m = missing();
  return {
    body: `${subTop('preview', '<b>Stand-ins</b>')}
    <section class="card"><div class="ht"><h3>${m.length ? `${plural(m.length, 'font')} ${m.length === 1 ? "isn't" : "aren't"} in Figma` : 'Every font is in Figma'}</h3><p>A free look-alike stands in until you install the real one. Check again swaps it in later.</p></div></section>
    ${m.length ? `<div class="label"><h2>Not in Figma</h2><span class="count">${plural(m.length, 'font')}</span></div>` : ''}
    ${m.map((f) => {
      const st = status![f.key];
      const options = lookAlikes(f).map((o) => ({ family: o.family, score: o.score, has: !!st.standIns[o.family] }));
      const cur = currentStandIn(f);
      const uses = stylesOf(f).map(styleLabel);
      return `<section class="card fg fcard"><div class="fg-t"><b title="${esc(f.name)}">${esc(f.name)}</b>${licBadge(f.licence.type)}</div>
        ${previewHtml(f)}
        <p class="meta">${kindWord(f)} · ${uses.length ? esc(list(uses, 3)) : 'No text style'}</p>
        ${cur ? `<div class="fl"><b>Stands in</b>${ddField(`s:${f.key}`, cur, options, `Stand-in for ${f.name}`)}</div>` : `<div class="swaprow static"><span class="k">Stands in</span><span class="v">${options.length ? `A ${kindName(f)} font` : 'Inter'}</span></div>`}
        <p class="meta">${esc(f.licence.name)}. ${esc(f.licence.short)} This is a summary, not legal advice.</p>
        ${f.getIt ? `<button class="btn full" data-url="${esc(f.getIt.url)}">Get it from ${esc(f.getIt.label)}${icon(ArrowUpRight01Icon, 15)}</button>` : ''}</section>`;
    }).join('')}`,
    foot: `<button class="btn pri wide" data-go="preview">Done</button>`,
  };
}

function creatingHtml() {
  const p = Math.min(stepNow, steps.length);
  return {
    body: `${subTop(null, `<span>Page /</span><b>${esc(payload?.site.host ?? '')}</b>`)}
    <section class="card" aria-busy="true"><div class="ht"><h3>Creating in Figma</h3><p>Keep this window open. It takes a few seconds.</p></div>
      <div class="bar"><i style="transform:scaleX(${steps.length ? (p + (p < steps.length ? 0.5 : 0)) / steps.length : 0})"></i></div>
      <ul class="plist" role="status">${steps
        .map((s, i) => `<li class="${i < p ? 'done' : i === p ? 'now' : ''}"><span class="pi">${icon(i < p ? Tick02Icon : Loading03Icon, i < p ? 10 : 14)}</span>${esc(s.label)}<em>${esc(s.n)}</em></li>`)
        .join('')}</ul></section>`,
  };
}

/** What the screen size modes did (Screen sizes: done): the first heading's values per mode. */
function modesCard(r: Built) {
  if (r.modesNote) return `<section class="card"><div class="ht"><h3>Tablet and phone sizes are separate variables</h3><p>${esc(r.modesNote)}</p></div></section>`;
  if (!r.modes || !payload) return '';
  const s = payload.styles.find((x) => x.screens) ?? payload.styles[0];
  const lhAt = (k: ScreenKey) => s.screens?.[k]?.lineHeight ?? null;
  return `<section class="card"><div class="ht"><h3>Your styles change with the screen</h3><p>Set a frame's mode to Phone, Tablet or Desktop and its text resizes to match the site.</p></div>
    <table class="bp"><thead><tr><th>${esc(shortLabel(s))}</th><th><span>Size</span></th><th><span>Line height</span></th></tr></thead><tbody>${SCREEN_KEYS.map(([k, l]) => `<tr><td>${l}</td><td>${num(sizeAt(s, k))}</td><td>${lhAt(k) != null ? num(lhAt(k)!) : s.lineHeight ? num(s.lineHeight) : 'Auto'}</td></tr>`).join('')}</tbody></table></section>`;
}

function doneHtml() {
  const r = built!;
  const m = r.missing;
  return {
    body: `${subTop('home', `<span>Page /</span><b>${esc(payload?.site.host ?? '')}</b>`)}
    <section class="card donecard"><span class="bigic">${icon(Tick02Icon, 22)}</span><div class="ht"><h3>${r.styles ? `${plural(r.styles, 'text style')} ${r.styles === 1 ? 'is' : 'are'} in this file` : 'Done'}</h3><p>${r.page ? 'The style guide shows each one with its font, licence and where to get it.' : 'Everything is in this file.'}</p></div>
      <div class="tiles"><div><b>${r.styles}</b><span>${r.styles === 1 ? 'Text style' : 'Text styles'}</span></div><div><b>${r.variables}</b><span>${r.variables === 1 ? 'Variable' : 'Variables'}</span></div><div><b>${r.page ? 1 : 0}</b><span>Page</span></div></div></section>
    ${modesCard(r)}
    ${m.length ? `<section class="card"><div class="ht"><h3>${plural(m.length, 'font')} ${m.length === 1 ? 'uses a stand-in' : 'use stand-ins'}</h3><p>Install ${esc(list(m))}, then check again. Every layer using those styles updates.</p></div>${recheckBtn()}</section>` : ''}
    ${tsMade ? '' : `<button class="rowlink" data-go="web-styles"><span class="t"><b>See these styles on the web</b><span>Try them on any website in Chrome</span></span>${icon(ArrowRight01Icon)}</button>`}`,
    foot: `${r.page ? '<button class="btn pri wide" id="gotopage">Go to the style guide</button>' : ''}${tsMade ? '<button class="btn sec wide" id="tsstart">Make another type system</button>' : '<button class="btn sec wide" id="again">Bring another site in</button>'}`,
  };
}

// ------------------------------------------------------------- fix a captured page

const frameCard = (sub: string, name: string) =>
  `<section class="card"><div class="stline"><div class="t"><small>${sub}</small><b>${esc(name)}</b></div></div></section>`;
const FIX_STEPS: [string, string[]] = ['How it works', ['Select a captured frame on the canvas', 'Press Find missing fonts', 'Pick a font Figma has for each']];

function fixSelectHtml() {
  const has = selection.count > 0;
  return {
    body: `${subTop('home', '<b>Fix a captured page</b>')}
    ${has
      ? `${frameCard('Selected', selection.name)}${fine(InformationCircleIcon, 'Works with any text layers, including pages captured with other plugins.')}`
      : estate({ title: 'Select a captured frame', text: "Pick a frame you brought in from the web.<br>We'll find the fonts Figma is missing.", actions: '<button class="btn pri" id="fixscan" disabled>Find missing fonts</button>', steps: FIX_STEPS })}`,
    foot: has ? `<button class="btn pri wide" id="fixscan"${scanning ? ' disabled' : ''}>${scanning ? 'Looking…' : 'Find missing fonts'}</button>` : undefined,
  };
}

function fixHtml() {
  const s = scan!;
  const card = frameCard(`Selected · ${plural(s.texts, 'text layer')}`, s.name);
  if (!s.fonts.length) {
    return {
      body: `${subTop('fix-select', '<b>Fix a captured page</b>')}${card}
      ${estate({ title: s.texts ? 'Nothing to fix' : 'No text here', text: s.texts ? 'Every font in this frame is already in Figma.<br>Select another frame to check it.' : 'This selection has no text layers.', actions: '<button class="btn" data-go="fix-select">Select another frame</button>' })}`,
    };
  }
  const can = s.fonts.filter((f) => fixTo.get(f.family));
  return {
    body: `${subTop('fix-select', '<b>Fix a captured page</b>')}${card}
    <div class="label"><h2>Missing fonts</h2><span class="count">${plural(s.fonts.length, 'font')}</span></div>
    ${s.fonts.map((f) => `<section class="card fg"><div class="fg-t"><b title="${esc(f.family)}"${ff(f.family)}>${esc(f.family)}</b>${licBadge(f.licence)}<span class="grow"></span><span class="state">${plural(f.layers, 'layer')}</span></div>
      <p class="meta">${esc(f.styles.join(', '))}</p>
      ${f.candidates.length ? ddField(`f:${f.family}`, fixTo.get(f.family)!, f.candidates.map((c) => ({ ...c, has: true })), `Replacement for ${f.family}`) : '<p class="sub">No font in this Figma to swap in.</p>'}</section>`).join('')}
    <section class="card rows">${optRow('Link to text styles', "Use this file's Fynder styles where font and size match", sw('id="link"', link, 'Link to text styles'))}</section>`,
    foot: `<button class="btn pri wide" id="fixapply"${can.length ? '' : ' disabled'}>Fix ${plural(s.layers, 'layer')}</button>`,
  };
}

function fixedHtml() {
  const r = fixResult!;
  const pairs = Object.entries(r.map);
  return {
    body: `${subTop('fix-select', '<b>Fix a captured page</b>')}
    <section class="card"><span class="bigic">${icon(Tick02Icon, 22)}</span><div class="ht"><h3>Fixed ${plural(r.layers, 'layer')}</h3><p>${r.failed.length ? `${esc(list(r.failed))} could not be loaded, so some layers still miss a font.` : 'Every layer in the selection now shows a font Figma has.'}</p></div>
      <div class="tiles"><div><b>${r.layers}</b><span>${r.layers === 1 ? 'Layer' : 'Layers'}</span></div><div><b>${pairs.length}</b><span>${pairs.length === 1 ? 'Font swapped' : 'Fonts swapped'}</span></div><div><b>${r.linked}</b><span>Linked</span></div></div>
      <div class="swaps">${pairs.map(([from, to]) => `<div><span class="a">${esc(from)}</span><span class="to" role="img" aria-label="to">${icon(ArrowRight02Icon, 14)}</span><span class="b">${esc(to)}</span></div>`).join('')}</div>
      <button class="btn full" data-go="fix-select">Fix another frame</button></section>
    ${fine(InformationCircleIcon, `To undo, press ${kbd('Z')}`, 'mid')}`,
  };
}

// ------------------------------------------------------------- fonts in a picture

let pic: { bytes: Uint8Array; name: string; w: number; h: number; url: string } | null = null;
let picStep = 0;
let picN: string[] = ['', '', '', ''];
let picP = 0;
let picRes: PicResult | null = null;
const picTo = new Map<number, string>();
let picDone: { styles: number; names: string[] } | null = null;
let picBusy = false;
let picAsked = '';
const PIC_STEPS = ['Finding lines of text', 'Reading the letters', `Matching against ${n0(INDEX_COUNT)} fonts`, 'Choosing the closest'];
const PIC_SEL_STEPS: [string, string[]] = ['How it works', ['Select an image layer on the canvas', 'Press Find fonts', 'Make text styles from what it finds']];
/**
 * What each font does in the picture, from its text: short lines in capitals are
 * labels, the font with the most running text is the body, the biggest of the
 * rest is the heading. Fonts come biggest first.
 */
function picRoles(fonts: PicResult['fonts']): string[] {
  if (fonts.length === 1) return ['Text'];
  const info = fonts.map((f) => {
    const text = f.lines.map((l) => l.text).join(' ');
    const letters = text.replace(/[^A-Za-z]/g, '');
    const caps = letters.length ? letters.replace(/[^A-Z]/g, '').length / letters.length : 0;
    const words = text.split(/\s+/).filter(Boolean).length / Math.max(1, f.lines.length);
    return { chars: text.length, label: caps > 0.8 && words <= 4, running: words >= 4 };
  });
  const roles: string[] = fonts.map((_, i) => (info[i].label ? 'Label' : ''));
  const free = () => roles.map((r, i) => (r ? -1 : i)).filter((i) => i >= 0);
  const head = free()[0];
  if (head != null && free().length > 1) roles[head] = 'Heading';
  const rest = free();
  const body = rest.filter((i) => info[i].running).sort((a, b) => info[b].chars - info[a].chars)[0] ?? rest[rest.length - 1];
  if (body != null) roles[body] = 'Body';
  const subs = free();
  subs.forEach((i, k) => (roles[i] = subs.length > 1 ? `Subheading ${k + 1}` : 'Subheading'));
  if (!roles.includes('Heading') && roles[0] === 'Label' && roles.filter((r) => r === 'Label').length > 1) roles[0] = 'Heading';
  return roles;
}
const picFamily = (i: number) => picTo.get(i) ?? picRes!.fonts[i].matches[0].family;
/**
 * Every line read in the picture, for Copy as editable text: each in its matched font,
 * sized by its own height, in its own colour. Lines in no matched font (a big "85%")
 * take the font whose size is closest.
 */
function picTextLines(r: PicResult) {
  const out: { text: string; family: string; bold: boolean; size: number; x: number; y: number; color: string }[] = [];
  r.fonts.forEach((f, i) => {
    const hs = f.lines.map((l) => l.h).sort((a, b) => a - b);
    const mid = hs[Math.floor(hs.length / 2)] || 1;
    for (const l of f.lines) out.push({ text: l.text, family: picFamily(i), bold: picBold(i), size: Math.round(f.size * Math.min(1.6, Math.max(0.6, l.h / mid))), x: l.x, y: l.y, color: l.color ?? '#171717' });
  });
  for (const l of r.others ?? []) {
    const size = Math.round(/[a-z]/.test(l.text) ? l.h / 1.05 : l.h / 0.74);
    const near = r.fonts.map((f, i) => ({ i, d: Math.abs(f.size - size) })).sort((a, b) => a.d - b.d)[0];
    out.push({ text: l.text, family: near ? picFamily(near.i) : 'Inter', bold: near ? picBold(near.i) : false, size, x: l.x, y: l.y, color: l.color ?? '#171717' });
  }
  return out;
}
// A picture tells Regular from Bold well, but 400 from 500 poorly: only the bold end is split.
const picWeight = (m: { bold: boolean; weight?: number }) => (m.weight ? (m.weight >= 700 ? 'Bold' : m.weight >= 600 ? 'Semi Bold' : 'Regular') : m.bold ? 'Bold' : 'Regular');
const picBold = (i: number) => picRes!.fonts[i].matches.find((m) => m.family === picFamily(i))?.bold ?? false;
const picThumb = () => (pic ? `<img class="thumb" alt="" src="${pic.url}">` : '<span class="thumb"></span>');

/** Ask for the selected image's bytes (once per selection), to show it and read it. */
function askPicture() {
  const key = `${selection.name}|${selection.image?.w}|${selection.image?.h}`;
  if (!selection.image || picAsked === key) return;
  picAsked = key;
  post({ type: 'pic-bytes' });
}

function picSelectHtml() {
  const top = subTop('home', '<b>Fonts in a picture</b>');
  if (!selection.image) {
    return { body: `${top}${estate({ title: 'Select an image', text: "Pick an image layer with text in it.<br>We'll find the fonts it uses.", actions: '<button class="btn pri" id="picread" disabled>Find fonts</button>', steps: PIC_SEL_STEPS })}` };
  }
  return {
    body: `${top}
    <section class="card"><div class="thumbrow">${picThumb()}<div class="stline"><div class="t"><small>Selected</small><b>${esc(selection.name)}</b></div></div></div></section>
    ${pic ? `<section class="card"><img class="picimg" alt="The selected image" src="${pic.url}"></section>` : ''}
    ${fine(SecurityLockIcon, 'The image is read on your computer. It is never uploaded.')}`,
    foot: `<button class="btn pri wide" id="picread"${pic && !picBusy ? '' : ' disabled'}>Find fonts</button>`,
  };
}

function picReadingHtml() {
  return {
    body: `${subTop(null, '<b>Fonts in a picture</b>')}
    <section class="card" aria-busy="true"><div class="ht"><h3>Reading the picture</h3><p>This takes a few seconds. Nothing is uploaded.</p></div>
      <div class="bar"><i style="transform:scaleX(${Math.min(1, (picStep + picP) / PIC_STEPS.length)})"></i></div>
      <ul class="plist" role="status">${PIC_STEPS.map((l, i) => `<li class="${i < picStep ? 'done' : i === picStep ? 'now' : ''}"><span class="pi">${icon(i < picStep ? Tick02Icon : Loading03Icon, i < picStep ? 10 : 14)}</span>${esc(l)}<em>${esc(picN[i])}</em></li>`).join('')}</ul></section>`,
  };
}

function picHtml() {
  const r = picRes!;
  const top = subTop('pic-select', '<b>Fonts in a picture</b>');
  if (!r.fonts.length) {
    return { body: `${top}${estate({ title: r.lines ? 'No font to match' : 'No text found', text: r.lines ? 'The text is too short or too small to match.<br>Try a closer crop of the words.' : 'Try a picture with clearer or larger text.', actions: '<button class="btn" data-go="pic-select">Pick another image</button>' })}` };
  }
  const roles = picRoles(r.fonts);
  return {
    body: `${top}
    <section class="card"><div class="thumbrow">${picThumb()}<div class="stline"><div class="t"><small>${esc(pic?.name ?? 'Picture')} · ${plural(r.lines, 'line')}</small><b>${plural(r.fonts.length, 'font')} found</b></div></div></div></section>
    <div class="label"><h2>Fonts</h2><span class="count">${plural(r.fonts.length, 'font')}</span></div>
    ${r.fonts.map((f, i) => {
      const fam = picFamily(i);
      const m = f.matches.find((x) => x.family === fam) ?? f.matches[0];
      return `<section class="card fg"><div class="fg-t"><b title="${esc(fam)}"${ff(fam)}>${esc(fam)}</b>${licBadge(isFree(fam) ? 'OFL' : 'unknown')}<span class="grow"></span><span class="score">${m.score}% match</span></div>
      <p class="meta">${roles[i]} · ${picWeight(m)} · about ${f.size}px in the picture</p>
      <img class="crop" alt="${esc(f.lines[0]?.text ?? '')}" src="${f.crop}">
      ${f.verdict === 'unlikely' ? '<p class="meta">Probably a commercial or custom font. These are the closest free fonts.</p>' : f.few ? `<p class="meta">Only a few letters to go on, so this is not certain.${f.matches.length > 1 ? ' Compare the others in Use.' : ''}</p>` : f.verdict === 'close' ? `<p class="meta">A close match, not certain.${f.matches.length > 1 ? ' Compare the others in Use.' : ''}</p>` : ''}
      ${f.matches.length > 1 ? `<div class="pairline"><span class="k">Use</span>${ddField(`p:${i}`, fam, f.matches.map((x) => ({ family: x.family, score: x.score, has: true })), `Font for ${roles[i]}`)}</div>` : ''}</section>`;
    }).join('')}`,
    foot: `<button class="btn pri wide" id="picstyles"${picBusy ? ' disabled' : ''}>Make a type system</button><button class="btn sec wide" id="pictext"${picBusy ? ' disabled' : ''}>Copy as editable text</button>`,
  };
}

function picDoneHtml() {
  const d = picDone!;
  const r = picRes!;
  return {
    body: `${subTop('pic', '<b>Fonts in a picture</b>')}
    <section class="card donecard"><span class="bigic">${icon(Tick02Icon, 22)}</span><div class="ht"><h3>${d.styles ? `${plural(d.styles, 'text style')} ${d.styles === 1 ? 'is' : 'are'} in this file` : 'No styles were made'}</h3><p>${d.styles ? `${esc(list(d.names, 3))}.` : 'None of the matched fonts could be loaded in Figma.'}</p></div>
      <div class="tiles"><div><b>${d.styles}</b><span>${d.styles === 1 ? 'Text style' : 'Text styles'}</span></div><div><b>${r.fonts.length}</b><span>${r.fonts.length === 1 ? 'Font' : 'Fonts'}</span></div><div><b>${r.lines}</b><span>${r.lines === 1 ? 'Line' : 'Lines'}</span></div></div></section>
    <button class="rowlink" data-go="pic-select"><span class="t"><b>Check another image</b><span>Select it on the canvas</span></span>${icon(ArrowRight01Icon)}</button>`,
    foot: `<button class="btn pri wide" data-go="home">Done</button>`,
  };
}

async function startPicture() {
  if (!pic) return;
  picRes = null;
  picTo.clear();
  picStep = 0;
  picP = 0;
  picN = ['', '', '', ''];
  // Fonts in this Figma that are installed on the computer (bought ones too) are compared as well.
  if (!tsFams) post({ type: 'families' });
  go('pic-reading');
  try {
    picRes = await readPicture(pic.bytes, (i, n, p) => {
      picStep = i;
      picP = p ?? 0;
      if (n) picN[Math.max(0, i - 1)] = n;
      if (i === 3) picN[3] = n;
      if (screen === 'pic-reading') render();
    });
    go('pic');
  } catch (err) {
    toast("Couldn't read the picture");
    console.error(err);
    go('pic-select');
  }
}

// ------------------------------------------------------------- licence check

let lic: LicScan | null = null;
let licStep = 0;
let licN = '';
const licTo = new Map<string, string>();
let licRes: LicResult | null = null;
let licAll = false;
let licBusy = false;
const LIC_STEPS = ['Listing fonts', 'Checking licences', 'Finding free look-alikes'];
const licOf = (k: LicKind) => (lic?.fonts ?? []).filter((f) => f.kind === k);
const swapField = (f: LicFont) => (f.alts.length
  ? `<div class="pairline"><span class="k">Swap for</span>${ddField(`l:${f.family}`, licTo.get(f.family) ?? f.alts[0], f.alts.map((a) => ({ family: a, score: null, has: true })), `Swap ${f.family} for`)}</div>`
  : '<p class="sub">No free look-alike in this Figma.</p>');
const usedLine = (f: LicFont) => [esc(f.styles.join(', ')), f.textStyles ? plural(f.textStyles, 'text style') : ''].filter(Boolean).join(' · ');

function licHtml() {
  const top = subTop('home', '<b>Check font licences</b>');
  if (!lic) {
    return {
      body: `${top}<section class="card" aria-busy="true"><div class="ht"><h3>Checking this file</h3><p>All pages${licN ? `, ${esc(licN)}` : ''}.</p></div>
      <div class="bar"><i style="transform:scaleX(${(licStep + 0.5) / LIC_STEPS.length})"></i></div>
      <ul class="plist" role="status">${LIC_STEPS.map((l, i) => `<li class="${i < licStep ? 'done' : i === licStep ? 'now' : ''}"><span class="pi">${icon(i < licStep ? Tick02Icon : Loading03Icon, i < licStep ? 10 : 14)}</span>${l}<em>${i === 0 && licStep > 0 ? esc(licN) : ''}</em></li>`).join('')}</ul></section>`,
    };
  }
  if (!lic.fonts.length) {
    return { body: `${top}${estate({ title: 'No text in this file', text: 'Add some text, then check again.', actions: '<button class="btn" id="licscan">Check again</button>' })}` };
  }
  const paid = licOf('paid'), unsure = licOf('unknown');
  const fine2 = [...licOf('free'), ...licOf('system')].sort((a, b) => b.layers - a.layers);
  const shown = licAll ? fine2 : fine2.slice(0, 4);
  const head = paid.length ? `${plural(paid.length, 'font')} ${paid.length === 1 ? 'needs' : 'need'} a licence` : unsure.length ? 'No commercial fonts found' : 'Every font is free to use';
  const card = (f: LicFont, body: string) => `<section class="card fg"><div class="fg-t"><b title="${esc(f.family)}"${ff(f.family)}>${esc(f.family)}</b>${licBadge(f.kind === 'paid' ? 'commercial' : 'unknown')}<span class="grow"></span><span class="state">${plural(f.layers, 'layer')}</span></div>${body}</section>`;
  return {
    body: `${top}
    <section class="card"><div class="stline"><div class="t"><small>Whole file · ${plural(lic.fonts.length, 'font')}</small><b>${head}</b></div></div>
      <div class="tiles lic4"><div${licOf('free').length ? '' : ' class="z"'}><b>${licOf('free').length}</b><span>Free</span></div><div${paid.length ? '' : ' class="z"'}><b>${paid.length}</b><span>Commercial</span></div><div${licOf('system').length ? '' : ' class="z"'}><b>${licOf('system').length}</b><span>System</span></div><div${unsure.length ? '' : ' class="z"'}><b>${unsure.length}</b><span>Unknown</span></div></div></section>
    ${paid.length ? `<div class="label"><h2>Commercial</h2><span class="count">${plural(paid.length, 'font')}</span></div>${paid.map((f) => card(f, `<p class="meta">${usedLine(f)}</p>${swapField(f)}`)).join('')}` : ''}
    ${unsure.length ? `<div class="label"><h2>Not sure</h2><span class="count">${plural(unsure.length, 'font')}</span></div>${unsure.map((f) => card(f, `<p class="meta">${esc(f.note)}</p><button class="btn full" data-licshow="${esc(f.family)}">Show its layers</button>`)).join('')}` : ''}
    ${fine2.length ? `<div class="label"><h2>Fine to use</h2><span class="count">${plural(fine2.length, 'font')}</span></div>
    <section class="card lrows">${shown.map((f) => `<div class="lrow"><span class="t"><b${ff(f.family)}>${esc(f.family)}</b><span>${esc(f.note)} · ${plural(f.layers, 'layer')}</span></span>${licBadge(f.kind === 'free' ? 'OFL' : 'system')}</div>`).join('')}${fine2.length > 4 ? `<button class="lrow more" id="licall">${licAll ? 'Show less' : `Show ${fine2.length - 4} more`}${icon(ArrowDown01Icon, 16)}</button>` : ''}</section>` : ''}`,
    foot: paid.length ? `<button class="btn pri wide" id="licswap"${licBusy || !paid.some((f) => f.alts.length) ? ' disabled' : ''}>${licBusy ? 'Swapping…' : `Swap ${plural(paid.filter((f) => f.alts.length).length, 'commercial font')}`}</button>` : undefined,
  };
}

function licDoneHtml() {
  const r = licRes!;
  const pairs = Object.entries(r.map).filter(([from]) => !r.failed.includes(from));
  const left = licOf('paid').filter((f) => !pairs.some(([from]) => from === f.family));
  const unsure = licOf('unknown');
  const said = pairs.map(([a, b]) => `${esc(a)} is now ${esc(b)}`);
  return {
    body: `${subTop('home', '<b>Check font licences</b>')}
    <section class="card donecard"><span class="bigic">${icon(Tick02Icon, 22)}</span><div class="ht"><h3>${left.length ? `${plural(pairs.length, 'font')} swapped` : 'No commercial fonts left'}</h3><p>${said.length ? `${list(said, 3)}, in ${plural(r.styles, 'text style')} and ${plural(r.layers, 'layer')}.` : 'Nothing changed.'}${r.failed.length ? ` ${esc(list(r.failed))} could not be swapped.` : ''}</p></div>
      <div class="tiles"><div><b>${pairs.length}</b><span>${pairs.length === 1 ? 'Font swapped' : 'Fonts swapped'}</span></div><div><b>${n0(r.styles)}</b><span>${r.styles === 1 ? 'Text style' : 'Text styles'}</span></div><div><b>${n0(r.layers)}</b><span>${r.layers === 1 ? 'Layer' : 'Layers'}</span></div></div></section>
    ${unsure.length ? `<section class="card"><div class="ht"><h3>${unsure.length === 1 ? `${esc(unsure[0].family)} is still not sure` : `${plural(unsure.length, 'font')} are still not sure`}</h3><p>Check where ${unsure.length === 1 ? 'it' : 'they'} came from before you share this file.</p></div>${unsure.map((f) => `<button class="btn full" data-licshow="${esc(f.family)}">Show ${unsure.length === 1 ? 'its' : `${esc(f.family)}'s`} ${plural(f.layers, 'layer')}</button>`).join('')}</section>` : ''}`,
    foot: `<button class="btn pri wide" data-go="home">Done</button><button class="btn sec wide" id="licundo">Undo the swap</button>`,
  };
}

function startLic() {
  lic = null;
  licStep = 0;
  licN = '';
  licAll = false;
  post({ type: 'lic-scan' });
  go('lic');
}

// ------------------------------------------------------------- see it on the web

const roleOf = (s: WebStyle): Role => (use.get(s.id) ? roles.get(s.id) ?? 'none' : 'none');
const chosen = () => (webStyles ?? []).filter((s) => use.get(s.id) && roleOf(s) !== 'none');
const shortName = (n: string) => n.split('/').pop()!.trim();
const ROLE_LABEL = Object.fromEntries(ROLES) as Record<Role, string>;
// Older files may still carry "label" (Buttons and menu).
ROLE_LABEL.label = 'Small text';

function groups(styles: WebStyle[]) {
  const map = new Map<string, WebStyle[]>();
  for (const s of styles) map.set(s.family, [...(map.get(s.family) ?? []), s]);
  return [...map];
}

function roleBtn(s: WebStyle) {
  const r = roleOf(s);
  const key = `r:${s.id}`;
  const open = dd === key;
  return `<div class="dd"><button class="rolebtn${r === 'none' ? ' none' : ''}" data-dd="${esc(key)}" aria-haspopup="listbox" aria-expanded="${open}" aria-label="Role of ${esc(s.name)}: ${ROLE_LABEL[r]}">${ROLE_LABEL[r]}<span class="chev">${icon(ArrowDown01Icon, 14)}</span></button>
    ${open ? `<ul class="menu right" role="listbox" aria-label="Role of ${esc(s.name)}">${ROLES.map(([k, l]) => `${ROLE_BREAKS.has(k) ? '<hr>' : ''}<li role="option" tabindex="-1" aria-selected="${r === k}" data-role="${esc(s.id)}" data-value="${k}"><span>${l}</span>${r === k ? icon(Tick02Icon, 15) : '<span class="sp"></span>'}</li>`).join('')}</ul>` : ''}</div>`;
}

function webStylesHtml() {
  const top = subTop('home', '<b>See it on the web</b>', '<span class="count">1 of 2</span>');
  if (!webStyles) return { body: `${top}<section class="card"><p class="sub">Reading this file's text styles…</p></section>` };
  if (!webStyles.length) {
    return {
      body: `${subTop('home', '<b>See it on the web</b>')}
      ${estate({ title: 'No text styles in this file', text: "Bring a website's type in first,<br>or make text styles in Figma.", actions: '<button class="btn pri" data-go="paste">Paste from Chrome</button>', steps: ['How it works', ['Make or bring in text styles', 'Give each style a role', 'Copy it and paste it in Chrome']] })}`,
    };
  }
  return {
    body: `${top}
    <section class="card"><div class="ht"><h3>Where does each style go?</h3><p>We guessed from the names and sizes. Change any of them.</p></div></section>
    ${groups(webStyles).map(([family, items]) => {
      const paid = items.some((s) => s.paid && !s.standInFor && use.get(s.id));
      const stand = items.find((s) => s.standInFor);
      const on = items.filter((s) => use.get(s.id)).length;
      const state = on === items.length ? 'true' : on ? 'mixed' : 'false';
      return `<section class="card fg" data-family="${esc(family)}"><div class="fg-t"><button class="ck fam" role="checkbox" aria-checked="${state}" aria-label="Use every ${esc(family)} style" data-usefam="${esc(family)}">${icon(state === 'mixed' ? MinusSignIcon : Tick02Icon, 14)}</button><b data-fam="${esc(family)}" style="font-family:${esc(cssFamily(family))}">${esc(family)}</b><span class="fgn">${on} of ${items.length}</span>${items.some((s) => s.paid && !s.standInFor) ? licBadge('commercial') : ''}</div>
      ${stand ? `<p class="meta">Stands in for ${esc(stand.standInFor)}. Chrome gets ${esc(family)}.</p>` : ''}
      <div class="srows">${items.map((s) => `<div class="srow${use.get(s.id) ? '' : ' off'}"><button class="ck" role="checkbox" aria-checked="${!!use.get(s.id)}" aria-label="Use ${esc(s.name)}" data-use="${esc(s.id)}">${icon(Tick02Icon, 14)}</button><span class="si"><b title="${esc(s.name)}">${esc(shortName(s.name))}</b><span>${s.weight} · ${num(s.size)}/${num(s.lineHeight)}</span></span>${roleBtn(s)}</div>`).join('')}</div>
      ${paid ? `<div class="paidnote"><span class="dot"></span><span>Commercial. Chrome shows ${esc(family)} only on a computer that has it installed.</span></div>` : ''}</section>`;
    }).join('')}`,
    foot: `<button class="btn pri wide" id="copy"${chosen().length ? '' : ' disabled'}>${icon(Copy01Icon, 16)}Copy for Chrome</button>`,
  };
}

function webCopiedHtml() {
  return {
    body: `${subTop('web-styles', '<b>See it on the web</b>')}
    ${estate({ mark: markTile(Tick02Icon), title: 'Copied for Chrome', text: 'Works on any website. Only you see it, and the site doesn\'t change.', actions: `<button class="btn" id="copy">${icon(Copy01Icon, 16)}Copy again</button>`, steps: ['Now in Chrome', ['Open any website', 'Click Fynder', 'System, then Paste type from Figma']] })}
    <p class="sr" id="copied-how">In Chrome, open any website, click Fynder, then System → Paste type from Figma.</p>`,
  };
}

// ------------------------------------------------------------- render

const SCREENS: Record<Screen, () => { body: string; foot?: string }> = {
  home: homeHtml, settings: settingsHtml,
  paste: pasteHtml, pastebox: pasteBoxHtml, preview: previewHtmlScreen, system: systemHtml, standins: standinsHtml,
  creating: creatingHtml, done: doneHtml,
  'fix-select': fixSelectHtml, fix: fixHtml, fixed: fixedHtml,
  'web-styles': webStylesHtml, 'web-copied': webCopiedHtml,
  lic: licHtml, 'lic-done': licDoneHtml, ts: tsHtml,
  'pic-select': picSelectHtml, 'pic-reading': picReadingHtml, pic: picHtml, 'pic-done': picDoneHtml,
};

function render() {
  const sc = document.querySelector('.body');
  const y = sc ? sc.scrollTop : 0;
  const active = document.activeElement as HTMLInputElement | null;
  const focusId = active?.id;
  const caret = active && 'selectionStart' in active ? active.selectionStart : null;
  const s = SCREENS[screen]();
  $('main')!.innerHTML = `<div class="body" data-screen="${screen}">${s.body}</div>${s.foot ? `<footer class="foot">${s.foot}</footer>` : ''}`;
  document.body.classList.toggle('has-foot', !!s.foot);
  const n = document.querySelector('.body');
  if (n) n.scrollTop = y;
  if (focusId && (focusId === 'manual' || /^ts-(heading|body|code)$/.test(focusId))) {
    const el = $<HTMLInputElement>(focusId);
    el?.focus();
    if (el && caret != null) el.setSelectionRange(caret, caret);
  }
}

function go(s: Screen) {
  screen = s;
  dd = null;
  if (s === 'web-styles' && !webStyles) post({ type: 'web-styles' });
  if (s === 'pic-select') {
    picAsked = '';
    askPicture();
  }
  if (s === 'paste' || s === 'pastebox') pasteError = false;
  if (s !== 'preview' && s !== 'system' && s !== 'standins') buildError = '';
  render();
  const n = document.querySelector('.body');
  if (n) n.scrollTop = 0;
  if (s === 'home' || s === 'paste') $('paste')?.focus();
  if (s === 'pastebox') $('manual')?.focus();
}

// ------------------------------------------------------------- actions

function handleText(t: string) {
  const p = parsePayload(t);
  if (!p) {
    if (!t.trim()) return;
    pasteError = true;
    if (screen !== 'pastebox') screen = 'paste';
    render();
    toast('Not from Fynder');
    return;
  }
  payload = p;
  status = null;
  built = null;
  choice.clear();
  pasteError = false;
  pasteText = '';
  opts.styles = true;
  opts.variables = settings.variables;
  opts.specimen = settings.specimen;
  opts.screens = true;
  go('preview');
  post({ type: 'check', payload: p });
}

function startBuild(naming?: 'site' | 'role', prefix?: string, replace?: string) {
  const p = payload;
  if (!p || !status) return;
  buildError = '';
  steps = [{ id: 'fonts', label: 'Loading fonts', n: String(p.fonts.length) }];
  if (opts.variables) steps.push({ id: 'vars', label: 'Adding variables', n: String(stepCounts().vars) });
  if (opts.styles) steps.push({ id: 'styles', label: 'Making text styles', n: String(p.styles.length) });
  if (opts.specimen) steps.push({ id: 'page', label: 'Drawing the style guide', n: '1 page' });
  stepNow = 0;
  go('creating');
  post({
    type: 'build',
    payload: p,
    choices: p.fonts.map((f) => ({ key: f.key, family: currentStandIn(f) })),
    opts: { ...opts, naming: naming ?? settings.naming, prefix, replace },
  });
}

/** Move the step list on from a progress message. */
function onProgress(msg: string) {
  const at = (id: Step['id']) => steps.findIndex((s) => s.id === id);
  let i = -1;
  if (/variables were skipped/i.test(msg)) {
    toast('Variables skipped');
    i = at('vars') + 1;
  } else if (/^made \d+ text style/i.test(msg)) i = at('styles') + 1;
  else if (/variable/i.test(msg)) i = at('vars');
  else if (/text style/i.test(msg)) i = at('styles');
  else if (/specimen|style guide/i.test(msg)) i = at('page');
  if (i > stepNow) {
    stepNow = i;
    if (screen === 'creating') render();
  }
}

function recheck() {
  checking = true;
  render();
  post({ type: 'recheck' });
}

function toast(m: string) {
  const el = $('toast')!;
  el.textContent = m;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (el.hidden = true), 4000);
}

async function pasteClick() {
  try {
    const t = await navigator.clipboard.readText();
    if (t) return handleText(t);
  } catch {
    /* Figma's window usually cannot read the clipboard on a click */
  }
  if (screen === 'home') go('paste');
  else toast(`Press ${isMac ? '⌘' : 'Ctrl'} V to paste`);
}

/** Copy text from the plugin window. Figma's iframe allows execCommand on a click. */
async function copyText(t: string): Promise<boolean> {
  const ta = document.createElement('textarea');
  ta.value = t;
  ta.setAttribute('readonly', '');
  ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  ta.remove();
  if (ok) return true;
  try {
    await navigator.clipboard.writeText(t);
    return true;
  } catch {
    return false;
  }
}

async function copyForChrome() {
  const c = chosen();
  if (!webStyles || !c.length) return;
  const name = payloadName(file || 'Untitled', c.map((s) => s.name));
  // Works on any website, so no site is asked for.
  const json = JSON.stringify(buildWebPayload(name, '', webStyles, c.map((s) => ({ id: s.id, role: roleOf(s) }))));
  if (!(await copyText(json))) return toast("Couldn't copy");
  if (screen === 'web-copied') toast('Copied again');
  else go('web-copied');
}

function setRole(id: string, r: Role) {
  if (r === 'none') use.set(id, false);
  else {
    use.set(id, true);
    roles.set(id, r);
  }
}

// ------------------------------------------------------------- make a type system

const ts: { heading: string; body: string; code: string; platform: Platform; industry: Industry } = { heading: '', body: '', code: '', platform: 'web', industry: 'other' };
/** Fonts found in a picture, to give each a role. */
let tsPic: { family: string; size: number; lines: number; role?: string }[] = [];
/** Every family this Figma has, as Figma spells it. */
let tsFams: string[] | null = null;
/** How many styles each family has in this Figma. */
let tsStyles: Record<string, number> = {};
let tsMade = false;
/** Type systems already in this file ("Fraunces and Inter · Phone"). */
let tsSites: string[] = [];
/** The style folder each type system in this file uses ("Website"). */
let tsFolders: Record<string, string> = {};
const platLabel = (p: Platform) => (p === 'web' ? 'Website' : p === 'phone' ? 'Phone' : p === 'tablet' ? 'Tablet' : 'Desktop');
/** The name a type system gets: its fonts, then what it is made for. */
function tsName() {
  const i = tsInput();
  return `${same(i.heading, i.body) ? `${i.heading}` : `${i.heading} and ${i.body}`} · ${platLabel(ts.platform)}`;
}

/** The type system already in this platform's style folder ("Website"), if any. */
function tsOccupant(): string | null {
  const folder = platLabel(ts.platform);
  return tsSites.find((x) => (tsFolders[x] ?? folder) === folder && x.endsWith(`· ${folder}`)) ?? null;
}

/** A folder of its own for a second type system: "Desktop 2", then "Desktop 3". */
function tsOwnFolder(): string {
  const base = platLabel(ts.platform);
  const taken = new Set(Object.values(tsFolders));
  let k = 2;
  while (taken.has(`${base} ${k}`)) k++;
  return `${base} ${k}`;
}
const same = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();
/** The family as Figma spells it, or null when this Figma does not have it. */
const tsHas = (f: string) => (tsFams ? tsFams.find((x) => same(x, f)) ?? null : f || null);

function startTs(fromPicture: { family: string; size: number; lines: number; role?: string }[]) {
  tsOpen = null;
  tsQ = '';
  tsPic = fromPicture;
  tsMade = false;
  tsHi = 0;
  // Every slot starts empty: you add each font, then change it. From a picture, its
  // fonts fill the slots they suit (you can still change them).
  ts.heading = ts.body = ts.code = '';
  if (fromPicture.length) Object.assign(ts, picSlots(fromPicture));
  if (tsFams) for (const r of ['heading', 'body', 'code'] as const) if (ts[r] && !tsHas(ts[r])) ts[r] = '';
  if (!tsFams) post({ type: 'families' });
  post({ type: 'ts-sites' });
  go('ts');
}

/** From a picture's fonts: the heading font, the body font and a mono font for code. */
function picSlots(fonts: { family: string; size: number; lines: number; role?: string }[]) {
  const mono = fonts.filter((f) => kindOf(f.family) === 'mono');
  const text = fonts.filter((f) => kindOf(f.family) !== 'mono');
  const body = text.find((f) => f.role === 'Body') ?? [...text].sort((a, b) => b.lines - a.lines || a.size - b.size)[0];
  const others = text.filter((f) => f !== body);
  const heading = others.find((f) => f.role === 'Heading') ?? [...others].sort((a, b) => b.size - a.size)[0] ?? body;
  return { heading: heading?.family ?? '', body: body?.family ?? heading?.family ?? '', code: mono[0]?.family ?? '' };
}

function tsInput() {
  return { heading: tsHas(ts.heading) ?? ts.heading, body: tsHas(ts.body) ?? ts.body, code: ts.code ? tsHas(ts.code) ?? ts.code : null, platform: ts.platform, industry: ts.industry };
}

/** "Heading 1, Heading 2, Heading 3" reads as "Heading 1 to 3". */
function joinLabels(labels: string[]) {
  const out: string[] = [];
  for (let k = 0; k < labels.length; k++) {
    const m = /^(.*) (\d+)$/.exec(labels[k]);
    let e = k;
    while (m && e + 1 < labels.length && labels[e + 1] === `${m[1]} ${Number(m[2]) + (e + 1 - k)}`) e++;
    out.push(m && e - k >= 2 ? `${labels[k]} to ${labels[e].split(' ').pop()}` : labels[k]);
    if (m && e - k >= 2) k = e;
  }
  return out.join(', ');
}
let tsAll = false;
/** The font field being typed in, what is typed, and which suggestion the arrow keys are on. */
let tsOpen: FontRole | null = null;
let tsQ = '';
let tsHi = 0;
/** How many rows of the full list are drawn: more are added as you scroll. */
let tsLimit = 80;
/** One row: the name in its own letters, and why it is offered or how many weights it has. */
function tsItem(role: FontRole, f: string, note: string, k: number, cur = false) {
  return `<button class="tsit${k === tsHi ? ' hi' : ''}" role="option" aria-selected="${k === tsHi}" data-tsfill="${role}:${esc(f)}"><span class="fn" data-fam="${esc(f)}" style="font-family:'${esc(f)}',sans-serif">${esc(f)}</span><small>${note}</small>${cur ? icon(Tick02Icon, 15) : ''}</button>`;
}
const tsWeights = (f: string) => (tsStyles[f] ? plural(tsStyles[f], 'weight') : '');
/** Fonts that fit the slot: any font, or only mono fonts for code. */
const tsFits = (role: FontRole) => (f: string) => (role === 'code' ? kindOf(f) === 'mono' : true);
/** A few suggestions with a reason (your picture, then the industry). Typing: every font whose name matches. */
function tsOptions(role: FontRole, typed = tsQ): { f: string; note: string }[] {
  if (!tsFams) return [];
  const q = typed.trim().toLowerCase();
  const fits = tsFits(role);
  if (q) {
    // Fonts from your picture and fonts that suit the industry come first, marked Recommended.
    const rec = new Set(tsOptions(role, '').map((o) => o.f));
    const all = tsFams.filter((f) => f.toLowerCase().includes(q));
    all.sort((a, b) => Number(!rec.has(a)) - Number(!rec.has(b)) || Number(!a.toLowerCase().startsWith(q)) - Number(!b.toLowerCase().startsWith(q)) || Number(!fits(a)) - Number(!fits(b)) || a.length - b.length || a.localeCompare(b));
    return all.map((f) => ({ f, note: rec.has(f) ? `Recommended${tsWeights(f) ? ` \u00b7 ${tsWeights(f)}` : ''}` : tsWeights(f) }));
  }
  const ind = INDUSTRIES[ts.industry];
  const pic = [...new Set(tsPic.map((f) => tsHas(f.family)).filter((f): f is string => !!f))].filter(fits).map((f) => ({ f, note: 'In your picture' }));
  // Geist leads when it suits the industry: a safe, modern default.
  const geist = role !== 'code' && !ts[role] && tsHas('Geist') && !adviseType({ heading: 'Geist', body: 'Geist', code: null, platform: ts.platform, industry: ts.industry }, () => true).some((a) => a.tone === 'warn') ? ['Geist'] : [];
  const want = role === 'code' ? ['JetBrains Mono', 'IBM Plex Mono', 'Geist Mono', 'Fira Code', 'Roboto Mono', 'Source Code Pro'] : ts.industry === 'other' ? (role === 'heading' ? ['Inter', 'Fraunces', 'DM Sans', 'Playfair Display'] : ['Inter', 'DM Sans', 'Source Sans 3', 'Source Serif 4']) : role === 'heading' ? ind.heading : ind.body;
  const why = ts.industry === 'other' || role === 'code' ? 'Popular pick' : `Suits ${ind.label.split(' ')[0].toLowerCase()}`;
  const sug = [...new Set([...geist, ...want].map((f) => tsHas(f)).filter((f): f is string => !!f))].filter((f) => !pic.some((p) => same(p.f, f))).map((f) => ({ f, note: same(f, 'Geist') && geist.length ? 'Popular pick' : why }));
  return [...pic, ...sug].filter((o) => !same(o.f, ts[role])).slice(0, 5);
}
/** The rows as drawn while typing, in order, so the arrow keys and the highlight agree. */
function tsRows(role: FontRole): { f: string; note: string; cur: boolean }[] {
  if (!tsQ.trim()) return [];
  return tsOptions(role).map((o) => ({ ...o, cur: same(o.f, ts[role]) }));
}
/** Typing: every font in this Figma whose name matches, in its own letters. */
function tsPickList(role: FontRole) {
  const q = tsQ.trim();
  if (!q) return '';
  if (!tsFams) return '<p class="tsnone">Loading the fonts in this Figma\u2026</p>';
  const rows = tsRows(role);
  if (!rows.length) return `<p class="tsnone">No fonts match \u201c${esc(q)}\u201d in this Figma.</p>`;
  const shown = rows.slice(0, tsLimit);
  return `${shown.map((r, k) => tsItem(role, r.f, r.note, k, r.cur)).join('')}${shown.length < rows.length ? '<span class="tsload" aria-hidden="true"></span>' : ''}`;
}
/** Draw more of the list when it is scrolled near its end. */
document.addEventListener('scroll', (e) => {
  const l = e.target as HTMLElement;
  if (l.id !== 'tspicklist' || !tsOpen || !l.querySelector('.tsload')) return;
  if (l.scrollTop + l.clientHeight < l.scrollHeight - 200) return;
  tsLimit += 120;
  const top = l.scrollTop;
  l.innerHTML = tsPickList(tsOpen);
  l.scrollTop = top;
}, true);
/** The industry, as a menu of fixed height that scrolls (like Figma's own menus). */
function industryField() {
  const open = dd === 'ind';
  const keys = (Object.keys(INDUSTRIES) as Industry[]).sort((a, b) => (a === 'other' ? 1 : b === 'other' ? -1 : INDUSTRIES[a].label.localeCompare(INDUSTRIES[b].label)));
  const cur = INDUSTRIES[ts.industry].label;
  return `<div class="dd"><button class="ddbtn" id="ts-industry" data-dd="ind" aria-haspopup="listbox" aria-expanded="${open}" aria-label="Industry: ${esc(cur)}"><span>${esc(cur)}</span><span class="chev">${icon(ArrowDown01Icon, 15)}</span></button>
    ${open ? `<ul class="menu" role="listbox" aria-label="Industry">${keys.map((k) => `<li role="option" tabindex="-1" aria-selected="${ts.industry === k}" data-ind="${k}"><span>${esc(INDUSTRIES[k].label)}</span>${ts.industry === k ? icon(Tick02Icon, 15) : '<span class="sp"></span>'}</li>`).join('')}</ul>` : ''}</div>`;
}
const sizeRange = (sizes: number[]) => { const lo = Math.min(...sizes), hi = Math.max(...sizes); return lo === hi ? `${num(lo)}px` : `${num(lo)} to ${num(hi)}px`; };

function tsHtml() {
  const slot = (role: FontRole, label: string) => {
    const v = ts[role];
    const open = tsOpen === role;
    const search = icon(Search01Icon, 16);
    const field = open
      ? `<label class="tsfield on">${search}<input id="ts-q" value="${esc(tsQ)}" placeholder="Type a font name" aria-label="Font for ${label}" role="combobox" aria-expanded="true" aria-controls="tspicklist" autocomplete="off" spellcheck="false">${tsQ ? `<button class="tsclr" id="tsclr" aria-label="Clear">${icon(Cancel01Icon, 14)}</button>` : ''}</label><div class="tspop" id="tspicklist" role="listbox">${tsPickList(role)}</div>`
      : v
        ? `<button class="tsfield set" data-tsslot="${role}" data-value="${esc(v)}" aria-label="${label}: ${esc(v)}. Change"><span class="fn" data-fam="${esc(v)}" style="font-family:'${esc(v)}',sans-serif">${esc(v)}</span><span class="chg">Change</span></button>`
        : `<button class="tsfield" data-tsslot="${role}" data-value="">${search}<span class="ph">Type a font name</span></button>`;
    return `<div class="tsslotw${open ? ' open' : ''}${open && tsQ.trim() ? ' typing' : ''}" data-role="${role}"><span class="tslab">${label}</span>${field}</div>`;
  };
  const ready = !!ts.heading && !!ts.body && !!tsHas(ts.heading) && !!tsHas(ts.body) && (!ts.code || !!tsHas(ts.code));
  const i = tsInput();
  const advice = ready ? dedupeSwaps(adviseType(i, (f) => !!tsHas(f))) : [];
  const issues = advice.filter((a) => a.tone !== 'ok');
  const plat = PLATFORMS.find((x) => x.id === ts.platform)!;
  const occupant = ready ? tsOccupant() : null;
  // The same fonts for the same screens are already in this file (whatever the industry).
  const dup = ready && !tsMade && tsSites.includes(tsName());
  // Another type system already in this platform's folder: replace it, or keep both.
  const other = ready && !tsMade && !dup && occupant && occupant !== tsName() ? occupant : null;
  const preview = ready ? makeTypeSystem(i).styles : [];
  const roleWord: Record<FontRole, string> = { heading: 'headings', body: 'body text', code: 'mono' };
  const groups = (['Headings', 'Body', 'Buttons & labels', 'Code'] as const).map((g) => ({ g, list: preview.filter((st) => (st.group ?? 'Body') === g) })).filter((x) => x.list.length);
  return {
    body: `${subTop(tsPic.length ? 'pic' : 'home', '<b>Make a type system</b>')}
    <section class="card"><div class="ht"><h3>Your fonts</h3><p>Type a font name.</p></div>
      <div class="tsslots">${slot('heading', 'Heading')}${slot('body', 'Body')}${slot('code', 'Mono \u00b7 optional')}</div></section>
    <section class="card"><div class="ht"><h3>Made for</h3><p>${esc(plat.note)}.</p></div>
      <div class="seg four" role="group" aria-label="Made for">${PLATFORMS.map((x) => `<button data-tsplat="${x.id}" aria-pressed="${ts.platform === x.id}">${platLabel(x.id)}</button>`).join('')}</div></section>
    <section class="card"><div class="ht"><h3>Industry</h3><p>Fynder checks the fonts suit it.</p></div>
      ${industryField()}</section>
    ${issues.length ? `<div class="label"><h2>Advice</h2><span class="count">${plural(issues.length, 'change')}</span></div>
    <section class="card"><div class="tsissues">${issues.map((a) => `<div class="tsissue ${a.tone}"><b>${esc(a.title)}</b><p>${esc(a.text)}${a.swaps?.length && !a.text.endsWith(':') ? ' Try one of these:' : ''}</p>${a.swaps?.length ? `<div class="tspick">${a.swaps.map((w) => `<button class="tsswap" data-tsswap="${w.role}:${esc(w.family)}"><span${ff(w.family)}>${esc(w.family)}</span></button>`).join('')}</div>` : ''}</div>`).join('')}</div></section>` : ''}
    ${preview.length ? `<div class="label"><h2>What you get</h2><span class="count">${plural(preview.length, 'style')}</span></div>
    <section class="card tswhat"><div class="tsgroups">${groups.map(({ g, list }) => `<div class="tsg"><div class="t"><b>${g === 'Code' ? 'Mono' : esc(g)}</b><span>${esc(joinLabels(list.map((st) => st.label ?? st.name)))}</span></div><div class="f"><b>${[...new Set(list.map((st) => st.fontName))].map((f) => `<span${ff(f)}>${esc(f)}</span>`).join(', ')}</b><span>${sizeRange(list.map((st) => st.size))}</span></div></div>`).join('')}</div>
      ${tsAll ? `<div class="tslist">${preview.map((st) => `<div><span class="n">${esc(st.label ?? st.name)}</span><span class="v">${esc(st.fontName)} ${st.weight} · ${num(st.size)}/${st.lineHeight ? num(st.lineHeight) : 'auto'}${st.screens ? ` <em>${num(st.screens.phone!.size)} on phones</em>` : ''}</span></div>`).join('')}</div>` : ''}
      <button class="btn sec wide" id="tsall" aria-expanded="${tsAll}">${tsAll ? 'Hide sizes' : 'See every size'}</button>
      <p class="sub">Plus a style guide page${ts.platform === 'web' ? ', and Desktop, Tablet and Phone modes so text resizes with the frame' : ''}.</p></section>` : ''}`,
    foot: other
      ? `<p class="tsagain">${icon(InformationCircleIcon, 14)}<span>This file already has a ${esc(platLabel(ts.platform).toLowerCase())} type system: <b>${esc(other.replace(/ · [^·]+$/, ''))}</b>. Replace it, or keep both.</span></p><button class="btn pri wide" id="tsreplace">Replace it</button><button class="btn sec wide" id="tskeep">Keep both</button>`
      : dup
        ? `<p class="tsagain">${icon(InformationCircleIcon, 14)}<span>This file already has this type system: <b>${esc(tsName().replace(/ · [^·]+$/, ''))}</b> for ${esc(platLabel(ts.platform).toLowerCase())}. Change a font, or what it is made for, to make another.</span></p><button class="btn pri wide" disabled>Already in this file</button>`
        : `<button class="btn pri wide" id="tsmake"${ready ? '' : ' disabled'}>Make type system</button>`,
  };
}

/** `replace`: the type system this one takes the place of. `keep`: a folder of its own, beside the other one. */
function makeTs(mode: 'make' | 'replace' | 'keep' = 'make') {
  const i = tsInput();
  if (!i.heading || !i.body) return;
  const name = tsName();
  const p = makeTypeSystem(i, name);
  payload = p;
  built = null;
  choice.clear();
  status = Object.fromEntries(p.fonts.map((f) => [f.key, { real: f.name, standIns: {} }]));
  opts.styles = true;
  opts.variables = true;
  opts.specimen = true;
  opts.screens = i.platform === 'web';
  tsMade = true;
  const occupant = tsOccupant();
  const folder = mode === 'keep' ? tsOwnFolder() : platLabel(i.platform);
  // Making the same one again updates it: its old page goes, like a replace.
  const replace = mode === 'replace' ? occupant ?? undefined : tsSites.includes(name) ? name : undefined;
  if (replace && replace !== name) {
    tsSites = tsSites.filter((x) => x !== replace);
    delete tsFolders[replace];
  }
  if (!tsSites.includes(name)) tsSites.push(name);
  tsFolders[name] = folder;
  startBuild('role', folder, replace);
}

// ------------------------------------------------------------- events

document.addEventListener('click', (e) => {
  const t = e.target as HTMLElement;
  const q = <T extends HTMLElement = HTMLElement>(s: string) => t.closest<T>(s);
  let el: HTMLElement | null;
  if (dd && !q('.dd')) {
    dd = null;
    render();
  }
  if ((el = q('[data-go]'))) {
    if ((el as HTMLButtonElement).disabled) return;
    return go(el.dataset.go as Screen);
  }
  if (q('#paste')) return void pasteClick();
  if (q('#readbox')) return handleText(pasteText);
  if (q('#recheck')) return recheck();
  if (q('#again')) {
    payload = null;
    status = null;
    built = null;
    return go('home');
  }
  if (q('#build')) return startBuild();
  if (q('#gotopage')) return post({ type: 'goto-page' });
  if (q('#fixscan')) {
    scanning = true;
    render();
    return post({ type: 'fix-scan' });
  }
  if (q('#fixapply')) {
    const map: Record<string, string> = {};
    for (const f of scan?.fonts ?? []) {
      const to = fixTo.get(f.family);
      if (to) map[f.family] = to;
    }
    scanning = true;
    return post({ type: 'fix-apply', map, link });
  }
  if (q('#link')) {
    link = !link;
    return render();
  }
  if (q('#copy')) return void copyForChrome();
  if (q('#licstart') || q('#licscan')) return startLic();
  if (q('#picread')) return void startPicture();
  if (q('#picstyles') && picRes) { const roles = picRoles(picRes.fonts); return startTs(picRes.fonts.map((f, i) => ({ family: picFamily(i), size: f.size, lines: f.lines.length, role: roles[i] }))); }
  if (q('#tsstart')) return startTs([]);
  if (tsOpen && !q('.tsslotw.open')) {
    tsOpen = null;
    tsQ = '';
    if (!q('[data-tsslot]')) render();
  }
  if ((el = q('[data-tsslot]'))) {
    tsOpen = el.dataset.tsslot as FontRole;
    tsQ = '';
    tsLimit = 80;
    tsHi = 0;
    render();
    $<HTMLInputElement>('ts-q')?.focus();
    return;
  }
  if (q('#tsclr')) {
    tsQ = '';
    tsHi = 0;
    render();
    $<HTMLInputElement>('ts-q')?.focus();
    return;
  }
  if ((el = q('[data-tsfill]'))) {
    const i = el.dataset.tsfill!.indexOf(':');
    const role = el.dataset.tsfill!.slice(0, i) as FontRole, fam = el.dataset.tsfill!.slice(i + 1);
    ts[role] = fam;
    tsOpen = null;
    tsQ = '';
    render();
    return;
  }
  if (q('#tsall')) {
    tsAll = !tsAll;
    render();
    return;
  }

  if ((el = q('[data-tsswap]'))) {
    const [role, fam] = el.dataset.tsswap!.split(':') as [FontRole, string];
    ts[role] = fam;
    toast(`${fam} for ${role === 'heading' ? 'headings' : role === 'body' ? 'body text' : 'code'}`);
    return render();
  }
  if ((el = q('[data-tsplat]'))) {
    ts.platform = el.dataset.tsplat as Platform;
    return render();
  }
  if (q('#tsmake')) return makeTs();
  if (q('#tsreplace')) return makeTs('replace');
  if (q('#tskeep')) return makeTs('keep');
  if (q('#pictext') && picRes) {
    picBusy = true;
    render();
    return post({ type: 'pic-text', width: picRes.width, bg: picRes.bg, lines: picTextLines(picRes) });
  }
  if (q('#licall')) {
    licAll = !licAll;
    return render();
  }
  if (q('#licswap')) {
    const map: Record<string, string> = {};
    for (const f of licOf('paid')) if (f.alts.length) map[f.family] = licTo.get(f.family) ?? f.alts[0];
    licBusy = true;
    render();
    return post({ type: 'lic-swap', map });
  }
  if (q('#licundo')) return post({ type: 'lic-undo' });
  if ((el = q('[data-licshow]'))) return post({ type: 'lic-show', family: el.dataset.licshow });
  if (q('#clear-sites')) {
    recent = [];
    render();
    return post({ type: 'clear-sites' });
  }
  if ((el = q('[data-forget]'))) {
    const h = el.dataset.forget!;
    recent = recent.filter((x) => x !== h);
    render();
    toast('Removed');
    return post({ type: 'forget-site', site: h });
  }
  if ((el = q('[data-def]'))) {
    const k = el.dataset.def as 'variables' | 'specimen';
    settings = { ...settings, [k]: !settings[k] };
    render();
    return post({ type: 'settings', settings });
  }
  if ((el = q('[data-naming]'))) {
    settings = { ...settings, naming: el.dataset.naming as Settings['naming'] };
    render();
    return post({ type: 'settings', settings });
  }
  if ((el = q('[data-dd]'))) {
    dd = dd === el.dataset.dd ? null : el.dataset.dd!;
    render();
    placeMenu();
    return;
  }
  if ((el = q('[data-ind]'))) {
    ts.industry = el.dataset.ind as Industry;
    dd = null;
    render();
    return focusDd('ind');
  }
  if ((el = q('[data-pick]'))) {
    if (el.getAttribute('aria-disabled') === 'true') return;
    const key = el.dataset.pick!;
    const fam = el.dataset.family!;
    if (key.startsWith('s:')) choice.set(key.slice(2), fam);
    else if (key.startsWith('f:')) fixTo.set(key.slice(2), fam);
    else if (key.startsWith('l:')) licTo.set(key.slice(2), fam);
    else if (key.startsWith('p:')) picTo.set(Number(key.slice(2)), fam);
    dd = null;
    render();
    return focusDd(key);
  }
  if ((el = q('[data-role]'))) {
    const id = el.dataset.role!;
    setRole(id, el.dataset.value as Role);
    dd = null;
    render();
    return focusDd(`r:${id}`);
  }
  if ((el = q('[data-usefam]'))) {
    const fam = el.dataset.usefam!;
    const items = (webStyles ?? []).filter((x) => x.family === fam);
    const all = items.every((x) => use.get(x.id));
    // All on: turn the family off. Some or none on: turn every style on.
    for (const x of items) {
      if (all) use.set(x.id, false);
      else if (!use.get(x.id)) setRole(x.id, roles.get(x.id) && roles.get(x.id) !== 'none' ? roles.get(x.id)! : roleWhenTicked(x));
    }
    return render();
  }
  if ((el = q('[data-use]'))) {
    const id = el.dataset.use!;
    const s = webStyles?.find((x) => x.id === id);
    if (!s) return;
    if (use.get(id)) use.set(id, false);
    else setRole(id, roles.get(id) && roles.get(id) !== 'none' ? roles.get(id)! : roleWhenTicked(s));
    return render();
  }
  if ((el = q('[data-opt]'))) {
    const k = el.dataset.opt as keyof typeof opts;
    opts[k] = !opts[k];
    return render();
  }
  if ((el = q('[data-url]'))) post({ type: 'open', url: el.dataset.url });
});

const focusDd = (k: string | null) => k && document.querySelector<HTMLElement>(`[data-dd="${CSS.escape(k)}"]`)?.focus();

/** Open a menu upwards when there is no room below, and focus the chosen option. */
function placeMenu() {
  const ul = document.querySelector<HTMLElement>('.dd .menu');
  if (!ul) return;
  const sc = document.querySelector('.body')!.getBoundingClientRect();
  const r = ul.getBoundingClientRect();
  if (r.bottom > sc.bottom && r.top - r.height - 50 > sc.top) ul.classList.add('up');
  (ul.querySelector<HTMLElement>('[aria-selected="true"]') ?? ul.querySelector<HTMLElement>('li'))?.focus();
}

document.addEventListener('keydown', (e) => {
  const t = e.target as HTMLElement;
  if (dd && e.key === 'Escape') {
    const k = dd;
    dd = null;
    render();
    focusDd(k);
    return;
  }
  if (t.id === 'ts-q' && tsOpen) {
    const items = Array.from(document.querySelectorAll<HTMLElement>('#tspicklist .tsit'));
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!items.length) return;
      tsHi = (tsHi + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      items.forEach((x, k) => { x.classList.toggle('hi', k === tsHi); x.setAttribute('aria-selected', String(k === tsHi)); });
      items[tsHi]?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      items[tsHi]?.click();
    } else if (e.key === 'Escape') {
      const role = tsOpen;
      tsOpen = null;
      tsQ = '';
      render();
      document.querySelector<HTMLElement>(`[data-tsslot="${role}"]`)?.focus();
    }
    return;
  }
  if (t.matches('.menu li') && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
    e.preventDefault();
    const items = Array.from(t.parentElement!.querySelectorAll<HTMLElement>('li'));
    const i = items.indexOf(t) + (e.key === 'ArrowDown' ? 1 : -1);
    items[(i + items.length) % items.length].focus();
  } else if (t.matches('.menu li') && (e.key === 'Enter' || e.key === ' ')) {
    e.preventDefault();
    t.click();
  } else if (t.id === 'site' && e.key === 'Enter') {
    e.preventDefault();
    void copyForChrome();
  }
});

document.addEventListener('input', (e) => {
  const t = e.target as HTMLInputElement;
  if (t.id === 'ts-q' && tsOpen) {
    tsQ = t.value;
    tsHi = 0;
    tsLimit = 80;
    const l = $('tspicklist');
    if (l) { l.innerHTML = tsPickList(tsOpen); l.scrollTop = 0; }
    t.closest('.tsslotw')?.classList.toggle('typing', !!tsQ.trim());
    const lab = t.parentElement!;
    const has = !!lab.querySelector('#tsclr');
    if (!!tsQ !== has) { if (tsQ) lab.insertAdjacentHTML('beforeend', `<button class="tsclr" id="tsclr" aria-label="Clear">${icon(Cancel01Icon, 14)}</button>`); else lab.querySelector('#tsclr')?.remove(); }
    return;
  }
  if (t.id === 'manual') {
    pasteText = t.value;
    if (parsePayload(pasteText)) return handleText(pasteText);
    const b = $<HTMLButtonElement>('readbox');
    if (b) b.disabled = !pasteText.trim();
  }
});

// Type system fields: a font is taken when picked from the list or when the field is left.
document.addEventListener('change', (e) => {
  const t = e.target as HTMLInputElement | HTMLSelectElement;
  const m = /^ts-(heading|body|code)$/.exec(t.id);
  if (m) {
    ts[m[1] as FontRole] = tsHas(t.value.trim()) ?? t.value.trim();
    render();
  }
});

document.addEventListener('paste', (e) => {
  const t = e.target as HTMLElement;
  if (t?.id === 'manual' || t?.id === 'site' || t?.tagName === 'INPUT') return;
  if (screen === 'creating') return;
  const text = e.clipboardData?.getData('text/plain') ?? '';
  e.preventDefault();
  handleText(text);
});

window.onmessage = (e: MessageEvent) => {
  const msg = e.data?.pluginMessage;
  if (!msg) return;
  if (msg.type === 'init') {
    file = msg.file ?? file;
    if (msg.settings) settings = msg.settings;
    if (msg.recent) recent = msg.recent;
    if (msg.selection) selection = msg.selection;
    standIns = msg.standIns ?? { count: msg.saved ?? 0, styles: [], fonts: [] };
    if (['home', 'settings', 'fix-select'].includes(screen)) render();
  } else if (msg.type === 'checked') {
    status = msg.status;
    if (['preview', 'system', 'standins'].includes(screen)) render();
  } else if (msg.type === 'progress') {
    onProgress(String(msg.msg ?? ''));
  } else if (msg.type === 'ts-sites' && Array.isArray(msg.list)) {
    tsSites = msg.list as string[];
    tsFolders = (msg.folders as Record<string, string>) ?? {};
    if (screen === 'ts') render();
  } else if (msg.type === 'families' && Array.isArray(msg.list)) {
    tsFams = msg.list as string[];
    tsStyles = (msg.styles as Record<string, number>) ?? {};
    useLocalFamilies(tsFams);
    // A picture's font this Figma does not have leaves its slot empty to pick.
    for (const r of ['heading', 'body', 'code'] as const) if (ts[r] && !tsHas(ts[r])) ts[r] = '';
    if (screen === 'ts') render();
  } else if (msg.type === 'built') {
    built = msg.result as Built;
    webStyles = null; // the file's styles changed
    stepNow = steps.length;
    render();
    window.setTimeout(() => go('done'), 350);
  } else if (msg.type === 'rechecked') {
    const r = msg.result as { swapped: number; still: string[]; total: number; standIns?: StandIns };
    checking = false;
    if (r.standIns) standIns = r.standIns;
    stillMissing = !r.swapped && r.still.length > 0;
    webStyles = null;
    toast(r.swapped ? `${plural(r.swapped, 'style')} updated` : r.still.length ? 'Still not installed' : 'Every font is real');
    if (built) built.missing = built.missing.filter((n) => r.still.includes(n));
    render();
  } else if (msg.type === 'web-styles' && Array.isArray(msg.styles)) {
    webStyles = msg.styles as WebStyle[];
    if (msg.file) file = msg.file;
    for (const s of webStyles) {
      if (!roles.has(s.id)) roles.set(s.id, s.role === 'none' ? roleWhenTicked(s) : s.role);
      if (!use.has(s.id)) use.set(s.id, s.role !== 'none');
    }
    if (screen === 'web-styles') render();
  } else if (msg.type === 'recent' && Array.isArray(msg.recent)) {
    recent = msg.recent;
    if (screen === 'settings') render();
  } else if (msg.type === 'settings' && msg.settings) {
    settings = msg.settings;
  } else if (msg.type === 'selection') {
    selection = msg.selection;
    if (!selection.image) {
      picAsked = '';
      if (screen === 'pic-select' && pic) {
        URL.revokeObjectURL(pic.url);
        pic = null;
      }
    } else if (screen === 'pic-select') askPicture();
    if (screen === 'fix-select' || screen === 'pic-select') render();
  } else if (msg.type === 'fix-scanned') {
    scanning = false;
    scan = msg.result as Scan;
    for (const f of scan.fonts) if (!fixTo.has(f.family) || !f.candidates.some((c) => c.family === fixTo.get(f.family))) {
      if (f.candidates[0]) fixTo.set(f.family, f.candidates[0].family);
      else fixTo.delete(f.family);
    }
    go('fix');
  } else if (msg.type === 'fixed') {
    scanning = false;
    fixResult = msg.result as FixResult;
    webStyles = null;
    go('fixed');
  } else if (msg.type === 'pic-bytes') {
    if (pic) URL.revokeObjectURL(pic.url);
    const bytes = msg.bytes as Uint8Array;
    pic = { bytes, name: String(msg.name ?? ''), w: Number(msg.w), h: Number(msg.h), url: URL.createObjectURL(new Blob([bytes])) };
    if (screen === 'pic-select') render();
  } else if (msg.type === 'pic-styled') {
    picBusy = false;
    picDone = msg.result;
    webStyles = null;
    go('pic-done');
  } else if (msg.type === 'pic-texted') {
    picBusy = false;
    toast(`${plural(msg.result.layers, 'text layer')} made`);
    render();
  } else if (msg.type === 'lic-progress') {
    licStep = Number(msg.step) || 0;
    if (msg.n) licN = String(msg.n);
    if (screen === 'lic' && !lic) render();
  } else if (msg.type === 'lic-scanned') {
    lic = msg.result as LicScan;
    licBusy = false;
    if (screen === 'lic') render();
  } else if (msg.type === 'lic-swapped') {
    licBusy = false;
    licRes = msg.result as LicResult;
    webStyles = null;
    go('lic-done');
  } else if (msg.type === 'lic-undone') {
    if (msg.ok) {
      toast('Swap undone');
      startLic();
    } else toast(`Press ${isMac ? '⌘' : 'Ctrl'} Z to undo`);
  } else if (msg.type === 'error') {
    licBusy = false;
    picBusy = false;
    if (String(msg.during ?? '').startsWith('lic') && screen === 'lic' && !lic) {
      toast("Couldn't check this file");
      return go('home');
    }
    checking = false;
    scanning = false;
    if (msg.during === 'build' || screen === 'creating') {
      buildError = String(msg.msg ?? 'Something went wrong.');
      go('preview');
    } else {
      toast('Something went wrong');
      render();
    }
  }
};

render();
$('paste')?.focus();
