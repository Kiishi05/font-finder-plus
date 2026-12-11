import { CLASS_LABEL, SOURCE_LABEL, googleFamily, licenseBadge } from '../shared/catalog';
import { colorParts, declarationCss, lineHeightLabel, rgbToHex, round, seenColor, weightLabel } from '../shared/css';

/** The first solid background behind an element (see-through layers mixed in), or white. */
function backgroundBehind(el: Element): string {
  const layers: number[][] = [];
  for (let p: Element | null = el; p; p = p.parentElement) {
    const c = colorParts(getComputedStyle(p).backgroundColor);
    if (c && c[3] > 0) {
      layers.push(c);
      if (c[3] >= 1) break;
    }
  }
  let rgb = [255, 255, 255];
  for (const c of layers.reverse()) rgb = rgb.map((v, i) => Math.round(c[i] * c[3] + v * (1 - c[3])));
  return `rgb(${rgb.join(', ')})`;
}

/** The element's own opacity times its parents'. */
function opacityOf(el: Element): number {
  let o = 1;
  for (let p: Element | null = el; p && o > 0.01; p = p.parentElement) o *= Number(getComputedStyle(p).opacity) || 1;
  return o;
}
import { ArrowDown01Icon, Bookmark02Icon, Cancel01Icon, Copy01Icon, CursorPointer01Icon, PinIcon, RulerIcon, ScanImageIcon, SidebarRightIcon, SysTextFontIcon as TextFontIcon, Tick02Icon, iconSvg } from '../shared/icons';
import type { ElementFontInfo } from '../shared/types';
import { pictureContext } from './context';
import { OWN_FONT_PREFIX, elementLabel, facesFor, familyCss, fontFacts, loadFaceMap, measureMetrics, resolveRendered, roleOf, type Rendered } from './detect';
import { elementsForKey, familyOf, isClipped, isOurNode } from './scan';
import { css } from './inspector-css';
import { restyle, typedChoices } from './applytype';

declare const __FFP_TEST__: boolean;

interface Current {
  el: Element;
  info: ElementFontInfo;
  rendered: Rendered;
  fileUrl: string | null;
  /** CSS font-family to draw the name and metrics with (the swapped-in font while a swap is on). */
  css?: string;
  /** The font this element showed before a swap ("Try on page", "Make it free"). */
  swappedFrom?: string;
  /** Hovering a picture (SVG drawing, image, canvas): there is no font to read. */
  picture?: { kind: 'svg' | 'image' | 'canvas' | 'frame'; el: Element; text?: 'checking' | 'yes' | 'no' | 'unknown' };
}

let root: ShadowRoot | null = null;
let host: HTMLDivElement | null = null;
let active = false;
let pinned = false;
let current: Current | null = null;
let lastMouse = { x: 0, y: 0 };
let rafPending = false;
let copiedRow: string | null = null;
let saved = false;
let uiFontsLoaded = false;
let onStateChange: (on: boolean) => void = () => {};
/** The dock stays, but pointing at text does nothing (the Inspect button in the dock). */
let paused = false;
/** Whether the side panel is open in this window (told by the background). */
let panelOpen = false;
/**
 * Tips above the dock for new users: 0 point, 1 pin, 2 copy, 3 done. They show the first
 * three times the dock is turned on, then never again. COACH_KEY 3 means "never show"
 * (after three runs, or the tips' X). COACH_RUNS counts the runs.
 */
let coachStep = 3;
const COACH_KEY = 'ffp:coachStep';
const COACH_RUNS = 'ffp:coachRuns';
const COACH_MAX_RUNS = 3;
const isMac = /Mac|iPhone|iPad/.test(navigator.platform);

const $ = <T extends Element>(sel: string) => root!.querySelector(sel) as T;

/** Read the card's element again (after a font swap or undo changed it). */
export function refreshCard() {
  if (!current || !root) return;
  const el = current.el;
  current = infoFor(el);
  renderCard();
}

/** Hide the extension's own things on the page for a moment (for screenshots). */
export function hideUi(hidden: boolean) {
  if (host) host.style.visibility = hidden ? 'hidden' : '';
}

let onArea: (() => void) | null = null;
/** What the dock's Select an area does (set by the content script). */
export function setAreaHandler(fn: () => void) {
  onArea = fn;
}

export function setStateListener(fn: (on: boolean) => void) {
  onStateChange = fn;
}

export function isInspecting() {
  return active;
}

/** The dock can actually be seen (not left hidden after a screenshot). */
export function dockShowing(): boolean {
  return !!(active && host && !host.hidden && host.style.visibility !== 'hidden' && root && !$<HTMLElement>('.dock').hidden);
}

/** Make sure the dock shows: after a screenshot that never finished, or a page that hid it. */
export function showDock() {
  if (!active || !host) return;
  host.style.visibility = '';
  host.hidden = false;
  if (root) $<HTMLElement>('.dock').hidden = false;
}

/** The dock is on the page but pointing at text does nothing. */
export function isPaused() {
  return active && paused;
}

/** From the side panel's switch: pause or resume, keeping the dock. */
export function pause(on: boolean) {
  if (!active || !root) return;
  if (paused !== on) setPaused(on, true);
}

/** Your pause is kept for this tab, so a new page in it stays paused too. */
function rememberPause(on: boolean) {
  chrome.runtime.sendMessage({ type: 'ffp:user-pause', paused: on }, () => void chrome.runtime.lastError);
}

async function loadUiFonts() {
  if (uiFontsLoaded) return;
  uiFontsLoaded = true;
  const load = async (file: string, family: string) => {
    try {
      const buf = await (await fetch(chrome.runtime.getURL(`fonts/${file}`))).arrayBuffer();
      const face = new FontFace(`${OWN_FONT_PREFIX}${family}`, buf, { weight: '100 900', unicodeRange: file.includes('-ext') ? 'U+0100-024F, U+1E00-1EFF, U+20A0-20CF, U+2C60-2C7F, U+A720-A7FF' : 'U+0000-00FF, U+0131, U+0152-0153, U+2000-206F, U+20AC, U+2122, U+2212' });
      await face.load();
      document.fonts.add(face);
    } catch {
      /* falls back to system-ui; the tooltip still works */
    }
  };
  await Promise.all([load('Geist.woff2', 'Geist'), load('Geist-ext.woff2', 'Geist'), load('GeistMono.woff2', 'Geist Mono'), load('GeistMono-ext.woff2', 'Geist Mono')]);
}

/** The dock is light or dark to match the extension's Appearance setting (System follows the computer). */
function followTheme() {
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  let theme = 'system';
  const apply = () => {
    const dark = theme === 'dark' || (theme === 'system' && media.matches);
    root?.querySelector('.dock')?.setAttribute('data-mode', dark ? 'dark' : 'light');
  };
  chrome.storage.local.get('theme').then((r) => { if (typeof r.theme === 'string') theme = r.theme; apply(); }).catch(apply);
  chrome.storage.onChanged.addListener((c, area) => {
    if (area === 'local' && c.theme) { theme = String(c.theme.newValue ?? 'system'); apply(); }
  });
  media.addEventListener('change', apply);
  apply();
}

/** Settings → Units: the size on the card in px, rem, em or pt. */
let sizeUnit = 'px';
function followUnit() {
  chrome.storage.local.get('sizeUnit').then((r) => { if (typeof r.sizeUnit === 'string') sizeUnit = r.sizeUnit; }).catch(() => {});
  chrome.storage.onChanged.addListener((c, area) => {
    if (area === 'local' && c.sizeUnit) { sizeUnit = String(c.sizeUnit.newValue ?? 'px'); renderRows(); }
  });
}
function sizeValue(i: ElementFontInfo): string {
  const px = i.fontSize;
  if (sizeUnit === 'rem') return `${round(px / (i.rootSize || 16), 3)}rem`;
  if (sizeUnit === 'em') return `${round(px / (i.parentSize || i.rootSize || 16), 3)}em`;
  if (sizeUnit === 'pt') return `${round(px * 0.75, 2)}pt`;
  return `${round(px, 2)}px`;
}
function sizeLabel(i: ElementFontInfo): string {
  return sizeUnit === 'px' ? sizeValue(i) : `${sizeValue(i)} · ${round(i.fontSize, 2)}px`;
}

function ensureUi() {
  if (root) return;
  host = document.createElement('div');
  host.id = 'ffp-root';
  host.style.cssText = 'all: initial; position: fixed; inset: 0; pointer-events: none; z-index: 2147483647;';
  // Closed so pages cannot reach in. The test build opens it so tests can check the card.
  root = host.attachShadow({ mode: __FFP_TEST__ ? 'open' : 'closed' });
  root.innerHTML = `
    <style>${css}</style>
    <div class="hl" hidden></div>
    <div class="marks"></div>
    <div class="card" role="dialog" aria-label="Font details" hidden>
      <div class="head">
        <div class="titles">
          <div class="name"></div>
          <div class="meta"></div>
          <div class="fallback" hidden></div>
        </div>
        <div class="tools">
          <span class="chip"></span>
          <button class="pin" aria-label="Pinned. Click to unpin" title="Unpin (Esc)" hidden>${iconSvg(PinIcon, 12)}<span>Pinned</span>${iconSvg(Cancel01Icon, 11)}</button>
        </div>
      </div>
      <canvas class="metrics" width="576" height="208"></canvas>
      <div class="rows"></div>
      <label class="typed" hidden><span class="tl">Style</span><span class="tsel"><select aria-label="Style for this text"></select>${iconSvg(ArrowDown01Icon, 12)}</span></label>
      <div class="picnote" hidden>
        <p></p>
        <button class="btn primary identify">${iconSvg(ScanImageIcon, 14)}<span>Identify the font in this picture</span></button>
      </div>
      <div class="foot" hidden>
        <button class="btn primary copycss">${iconSvg(Copy01Icon, 15)}<span>Copy CSS</span></button>
        <button class="btn save">${iconSvg(Bookmark02Icon, 15)}<span>Save</span></button>
        <button class="btn sq details" aria-label="Open the details in the side panel" title="Details in the side panel">${iconSvg(SidebarRightIcon, 16)}</button>
      </div>
      <p class="hint"></p>
    </div>
    <div class="coach" role="status" hidden><span class="step"></span><span class="ctext"></span><button class="cx" aria-label="Hide the tips">${iconSvg(Cancel01Icon, 13)}</button></div>
    <div class="dock" role="toolbar" aria-label="Font Finder Plus" hidden>
      <span class="grip" title="Drag to move" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i></span>
      <button class="db" data-dock="inspect" aria-label="Inspect fonts" aria-pressed="true">${iconSvg(CursorPointer01Icon, 20)}<span class="tip">Inspect fonts<span class="k">${isMac ? 'OPTION+SHIFT+F' : 'ALT+SHIFT+F'}</span></span></button>
      <button class="db" data-dock="area" aria-label="Read a picture or an area">${iconSvg(ScanImageIcon, 20)}<span class="tip">Read a picture or an area</span></button>
      <button class="db" data-dock="fonts" aria-label="Every font on this page">${iconSvg(TextFontIcon, 20)}<span class="tip">Every font on this page</span></button>
      <button class="db" data-dock="system" aria-label="Type system">${iconSvg(RulerIcon, 20)}<span class="tip">Type system</span></button>
      <span class="sep"></span>
      <button class="db" data-dock="panel" aria-label="Side panel" aria-pressed="false">${iconSvg(SidebarRightIcon, 20)}<span class="tip">Open the side panel</span></button>
      <button class="db stop" data-dock="off" aria-label="Turn off">${iconSvg(Cancel01Icon, 20)}<span class="tip">Turn off<span class="k">Esc</span></span></button>
    </div>
    <div class="flag" hidden></div>`;
  followTheme();
  followUnit();
  document.documentElement.appendChild(host);

  $('.pin').addEventListener('click', (e) => {
    e.stopPropagation();
    setPinned(false);
  });
  $('.copycss').addEventListener('click', (e) => {
    e.stopPropagation();
    copyCss();
  });
  $('.save').addEventListener('click', (e) => {
    e.stopPropagation();
    saveCurrent();
  });
  $('.details').addEventListener('click', (e) => {
    e.stopPropagation();
    if (current) openPanel({ view: 'detail', family: current.info.displayName ?? current.info.family });
  });
  $('.rows').addEventListener('click', async (e) => {
    const btn = (e.target as Element).closest('button[data-copy]') as HTMLButtonElement | null;
    if (!btn) return;
    e.stopPropagation();
    await copyText(btn.dataset.copy!);
    copiedRow = btn.dataset.key!;
    renderRows();
    advanceCoach(3);
    setTimeout(() => {
      copiedRow = null;
      renderRows();
    }, 1400);
  });
  $('.typed select').addEventListener('change', (e) => {
    e.stopPropagation();
    if (!current) return;
    const el = current.el;
    if (restyle(el, (e.target as HTMLSelectElement).value)) {
      current = null;
      show(el);
    }
  });
  $('.typed').addEventListener('click', (e) => e.stopPropagation());
  $('.identify').addEventListener('click', (e) => {
    e.stopPropagation();
    const pic = current?.picture;
    if (!pic) return;
    const r = pic.el.getBoundingClientRect();
    const rect = { x: Math.max(0, r.left), y: Math.max(0, r.top), w: Math.min(innerWidth, r.right) - Math.max(0, r.left), h: Math.min(innerHeight, r.bottom) - Math.max(0, r.top), dpr: devicePixelRatio };
    hideCard();
    chrome.runtime.sendMessage({ type: 'ffp:identify-rect', rect, pageUrl: location.href, context: pictureContext(pic.el) }, () => void chrome.runtime.lastError);
  });
  $('.cx').addEventListener('click', (e) => {
    e.stopPropagation();
    hideCoachForGood();
  });
  $('.dock').addEventListener('click', (e) => {
    const b = (e.target as Element).closest('button[data-dock]') as HTMLButtonElement | null;
    if (!b) return;
    e.stopPropagation();
    switch (b.dataset.dock) {
      case 'inspect':
        setPaused(!paused, true);
        break;
      case 'area':
        // Start the drag at once; the panel opens on the Image tab and reads the area when it's picked.
        openPanel({ view: 'image' });
        if (onArea) onArea();
        else openPanel({ view: 'image', select: true });
        break;
      case 'fonts':
        openPanel({ view: 'page' });
        break;
      case 'system':
        openPanel({ view: 'system' });
        break;
      case 'panel':
        if (panelOpen) chrome.runtime.sendMessage({ type: 'ffp:close-panel-request' }, () => void chrome.runtime.lastError);
        else openPanel({});
        break;
      case 'off':
        // The X closes Font Finder Plus completely: the dock and the side panel.
        if (panelOpen) chrome.runtime.sendMessage({ type: 'ffp:close-panel-request' }, () => void chrome.runtime.lastError);
        userOff();
        stop();
        break;
    }
  });
  initDockDrag();
  chrome.storage?.onChanged?.addListener((changes, area) => {
    // Hidden for good in another tab (its X): hide here too.
    if (area === 'local' && COACH_KEY in changes && Number(changes[COACH_KEY].newValue) >= 3) {
      coachStep = 3;
      renderCoach();
    }
  });
}

// ------------------------------------------------------------------ moving the dock

const DOCK_KEY = 'ffp:dockPos';

/** Keep the dock fully on screen. */
function placeDock(x: number, y: number) {
  const d = $<HTMLElement>('.dock');
  const w = d.offsetWidth || 360;
  const h = d.offsetHeight || 54;
  const nx = Math.min(Math.max(8, x), innerWidth - w - 8);
  const ny = Math.min(Math.max(8, y), innerHeight - h - 8);
  d.style.left = `${nx}px`;
  d.style.top = `${ny}px`;
  d.style.bottom = 'auto';
  d.style.transform = 'none';
  d.classList.add('moved');
  return { x: nx, y: ny };
}

/** Drag the dock by its grip. Every page starts with it in the middle; a drag moves it on this page. */
function initDockDrag() {
  const grip = $<HTMLElement>('.grip');
  let start: { px: number; py: number; x: number; y: number } | null = null;
  grip.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const r = $<HTMLElement>('.dock').getBoundingClientRect();
    start = { px: e.clientX, py: e.clientY, x: r.left, y: r.top };
    grip.setPointerCapture(e.pointerId);
  });
  grip.addEventListener('pointermove', (e) => {
    if (!start) return;
    placeDock(start.x + e.clientX - start.px, start.y + e.clientY - start.py);
  });
  const end = () => {
    if (!start) return;
    start = null;
  };
  grip.addEventListener('pointerup', end);
  grip.addEventListener('pointercancel', end);
  // Double-click the grip to put the dock back in the middle.
  grip.addEventListener('dblclick', (e) => {
    e.stopPropagation();
    const d = $<HTMLElement>('.dock');
    d.removeAttribute('style');
    d.classList.remove('moved');
    try {
      chrome.storage.local.remove(DOCK_KEY);
    } catch {
      /* not available in tests */
    }
  });
}

/** Ask the background to open the side panel (it must do it at once, while the click still counts). */
function openPanel(req: { view?: 'page' | 'system' | 'image' | 'detail'; select?: boolean; family?: string }) {
  chrome.runtime.sendMessage({ type: 'ffp:open-panel', ...req }, () => void chrome.runtime.lastError);
}

export function setPanelOpen(open: boolean) {
  panelOpen = open;
  if (!root) return;
  const b = $<HTMLButtonElement>('.db[data-dock="panel"]');
  b.setAttribute('aria-pressed', String(open));
  b.querySelector('.tip')!.textContent = open ? 'Close the side panel' : 'Open the side panel';
}

function flashTip(b: HTMLElement, text: string) {
  const tip = b.querySelector('.tip') as HTMLElement;
  const prev = tip.innerHTML;
  tip.textContent = text;
  b.classList.add('saytip');
  setTimeout(() => {
    tip.innerHTML = prev;
    b.classList.remove('saytip');
  }, 1600);
}

async function copyCss() {
  if (!current || current.picture) return;
  const s = current.info;
  await copyText(
    declarationCss(s.declared, {
      fontSize: s.fontSize,
      fontWeight: s.weight,
      fontStyle: s.style,
      lineHeight: s.lineHeight,
      letterSpacing: s.letterSpacing,
      color: s.color,
    }, s.family),
  );
  if (!$<HTMLElement>('.foot').hidden) flashButton('.copycss', 'Copied');
  else flashTip($('.db[data-dock="inspect"]'), 'CSS copied');
  advanceCoach(3);
}

async function saveCurrent() {
  if (!current || current.picture) return;
  const reply = await new Promise<{ ok: boolean } | null>((resolve) =>
    chrome.runtime.sendMessage(
      { type: 'ffp:save-from-page', info: current!.info, pageUrl: location.href, fileUrl: current!.fileUrl, files: current!.info.kind === 'web' ? facesFor(current!.info.family) : [] },
      (r) => resolve(chrome.runtime.lastError ? null : r),
    ),
  );
  saved = !!reply?.ok;
  if (saved) $('.save').innerHTML = `${iconSvg(Bookmark02Icon, 15, 1.5, true)}<span>Saved</span>`;
  if (!$<HTMLElement>('.foot').hidden) flashButton('.save', saved ? 'Saved' : 'Could not save');
  else flashTip($('.db[data-dock="inspect"]'), saved ? `${current.info.displayName ?? current.info.family} saved` : 'Could not save');
}

// ------------------------------------------------------------------ tips

const COACH_TEXT = () => [
  'Point at any text to see its font',
  'Click the text or press <span class="kbd">Space</span> to pin the card',
  'Pinned. Click a value to copy it, or <span class="kbd">C</span> copies all the CSS. <span class="kbd">Esc</span> unpins',
];

function renderCoach() {
  if (!root) return;
  const c = $<HTMLElement>('.coach');
  c.hidden = !active || paused || coachStep >= 3;
  if (c.hidden) return;
  c.querySelector('.step')!.textContent = `${coachStep + 1}/3`;
  c.querySelector('.ctext')!.innerHTML = COACH_TEXT()[coachStep];
}

/** When the current tip appeared: each tip stays up long enough to read before the next replaces it. */
let coachShownAt = 0;
let coachTimer = 0;
let coachIdle = 0;
const COACH_MIN_MS = 1200;
/** A tip nobody acts on fades on to the next after this long, so none lingers. */
const COACH_IDLE_MS = 2500;

/** Move the tips on to a step (never back). Step 3 hides them for this run. */
function advanceCoach(to: number) {
  if (coachStep >= to) return;
  // Pointing at text right away would skip step 1 before anyone could read it: wait out the rest of its time.
  const wait = coachShownAt ? COACH_MIN_MS - (Date.now() - coachShownAt) : 0;
  if (wait > 0) {
    clearTimeout(coachTimer);
    coachTimer = window.setTimeout(() => advanceCoach(to), wait);
    return;
  }
  showCoachStep(to);
}

function showCoachStep(step: number) {
  coachStep = step;
  coachShownAt = step < 3 ? Date.now() : 0;
  clearTimeout(coachIdle);
  if (step < 3) coachIdle = window.setTimeout(() => showCoachStep(coachStep + 1), COACH_IDLE_MS);
  renderCoach();
}

/** The tips' X: never show them again. */
function hideCoachForGood() {
  try {
    chrome.storage.local.set({ [COACH_KEY]: 3 });
  } catch {
    /* not available in tests */
  }
  showCoachStep(3);
}

function setPaused(on: boolean, byUser = false) {
  paused = on;
  if (byUser) rememberPause(on);
  if (on) {
    pinned = false;
    current = null;
    $<HTMLElement>('.card').hidden = true;
    $<HTMLElement>('.card').classList.remove('pinned');
    $<HTMLElement>('.hl').hidden = true;
    document.documentElement.style.removeProperty('cursor');
  } else {
    document.documentElement.style.setProperty('cursor', 'crosshair', 'important');
  }
  $('.db[data-dock="inspect"]').setAttribute('aria-pressed', String(!on));
  // The panel's switch shows the same thing as the dock's Inspect button.
  onStateChange(!on);
  ($('.db[data-dock="inspect"] .tip') as HTMLElement).firstChild!.textContent = on ? 'Paused. Click to inspect again' : 'Inspect fonts';
  renderCoach();
}

function flashButton(sel: string, text: string) {
  const b = $<HTMLButtonElement>(sel);
  const span = b.querySelector('span')!;
  const prev = span.textContent;
  span.textContent = text;
  b.classList.add('done');
  setTimeout(() => {
    span.textContent = prev;
    b.classList.remove('done');
  }, 1500);
}

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return;
  } catch {
    /* fall back below */
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.cssText = 'position:fixed;left:-9999px;top:0;';
  document.body.appendChild(ta);
  ta.select();
  document.execCommand('copy');
  ta.remove();
}

// ------------------------------------------------------------------ info

/** A picture rather than text: an SVG drawing without real text, an image, a canvas or a video. */
function pictureOf(el: Element): Current['picture'] | undefined {
  // Drawn on a canvas, or another page shown inside this one: there is no text here to read.
  if (el instanceof HTMLIFrameElement || el.tagName === 'FRAME' || el.tagName === 'EMBED' || el.tagName === 'OBJECT') return { kind: 'frame', el };
  if (el instanceof HTMLCanvasElement) return { kind: 'canvas', el };
  const svg = el.closest('svg');
  if (svg && !svg.querySelector('text')) return { kind: 'svg', el: svg };
  if (el instanceof HTMLImageElement || el instanceof HTMLVideoElement || el instanceof HTMLPictureElement) return { kind: 'image', el };
  // A box showing a background image and no text (common on social sites).
  // Not a whole page or canvas background, though: that is the page, not a picture on it.
  if (!(el.textContent ?? '').trim() && /url\(/.test(getComputedStyle(el).backgroundImage)) {
    const r = el.getBoundingClientRect();
    if (r.width * r.height < innerWidth * innerHeight * 0.5) return { kind: 'image', el };
  }
  return undefined;
}

const hasOwnText = (el: Element) => [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && (n.nodeValue ?? '').trim());

/** Whether a picture has text in it, found by a quick check of the screen (cached per picture). */
const pictureText = new WeakMap<Element, 'yes' | 'no' | 'unknown'>();

function checkPictureText(pic: NonNullable<Current['picture']>, attempt = 0) {
  const known = pictureText.get(pic.el);
  if (known) {
    pic.text = known;
    return;
  }
  pic.text = 'checking';
  const r = pic.el.getBoundingClientRect();
  const rect = { x: Math.max(0, r.left), y: Math.max(0, r.top), w: Math.min(innerWidth, r.right) - Math.max(0, r.left), h: Math.min(innerHeight, r.bottom) - Math.max(0, r.top), dpr: devicePixelRatio };
  if (rect.w < 16 || rect.h < 10) {
    pictureText.set(pic.el, 'no');
    pic.text = 'no';
    return;
  }
  // Keep the card and toolbar out of the screenshot.
  hideUi(true);
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      chrome.runtime.sendMessage({ type: 'ffp:picture-text', rect }, (reply?: { ok: boolean; hasText?: boolean }) => {
        void chrome.runtime.lastError;
        hideUi(false);
        const v = reply?.ok ? (reply.hasText ? 'yes' : 'no') : 'unknown';
        // Chrome allows only a couple of screenshots a second: try once more before giving up.
        if (v === 'unknown' && attempt < 2 && current?.picture?.el === pic.el) {
          window.setTimeout(() => current?.picture?.el === pic.el && checkPictureText(current.picture, attempt + 1), 700);
          return;
        }
        if (v !== 'unknown') pictureText.set(pic.el, v);
        if (current?.picture?.el === pic.el) {
          current.picture.text = v;
          renderCard();
          position();
        }
      });
    }),
  );
}

function infoFor(el: Element): Current {
  const picture = pictureOf(el);
  if (picture) el = picture.el;
  const cs = getComputedStyle(el);
  let text = '';
  el.childNodes.forEach((n) => {
    if (n.nodeType === Node.TEXT_NODE) text += n.nodeValue;
  });
  if (!text.trim()) text = (el.textContent ?? '').slice(0, 200);
  const rendered = resolveRendered(familyOf(el, cs), cs.fontWeight, cs.fontStyle, text);
  const facts = fontFacts(rendered);
  const size = parseFloat(cs.fontSize);
  const rootSize = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  const parentSize = el.parentElement ? parseFloat(getComputedStyle(el.parentElement).fontSize) || rootSize : rootSize;
  const m = measureMetrics(familyCss(rendered), cs.fontWeight, cs.fontStyle, size);
  const info: ElementFontInfo = {
    family: rendered.family,
    displayName: facts.displayName,
    catalogFamily: facts.catalogFamily,
    kind: rendered.kind,
    genericName: rendered.genericName,
    source: facts.source,
    sourceHost: facts.host,
    declared: rendered.declared,
    fellBackFrom: rendered.fellBackFrom,
    role: roleOf(el),
    tag: elementLabel(el),
    weight: cs.fontWeight,
    style: cs.fontStyle,
    fontSize: size,
    rootSize,
    parentSize,
    lineHeight: cs.lineHeight,
    letterSpacing: cs.letterSpacing,
    color: seenColor(cs.color, backgroundBehind(el), opacityOf(el)),
    capHeight: m.cap ? round(m.cap, 1) : null,
    xHeight: m.x ? round(m.x, 1) : null,
    licenseType: facts.licenseType,
    classification: facts.classification,
  };
  // "Use with my fonts" or "Paste type from Figma" put another font here: name that font.
  const typedFamily = picture ? null : el.closest('[data-ffp-type-family]')?.getAttribute('data-ffp-type-family');
  if (typedFamily) {
    const gf = googleFamily(typedFamily);
    const css = cs.fontFamily;
    const tm = measureMetrics(css, cs.fontWeight, cs.fontStyle, size);
    const typedInfo: ElementFontInfo = {
      ...info,
      family: gf?.family ?? typedFamily,
      displayName: gf?.family ?? typedFamily,
      catalogFamily: gf?.family ?? null,
      kind: 'web',
      source: gf ? 'google' : info.source,
      declared: [gf?.family ?? typedFamily, rendered.genericName ?? 'sans-serif'],
      fellBackFrom: [],
      capHeight: tm.cap ? round(tm.cap, 1) : null,
      xHeight: tm.x ? round(tm.x, 1) : null,
      licenseType: gf?.l ?? 'unknown',
      classification: gf?.c ?? info.classification,
    };
    return { el, info: typedInfo, rendered, fileUrl: null, css, swappedFrom: info.displayName ?? info.family };
  }
  const swapped = el.getAttribute('data-ffp-swap');
  if (swapped && !picture) {
    // A trial font is showing here: describe that font, and say what it replaced.
    const gf = googleFamily(swapped);
    const css = cs.fontFamily;
    const sm = measureMetrics(css, cs.fontWeight, cs.fontStyle, size);
    const swappedInfo: ElementFontInfo = {
      ...info,
      family: gf?.family ?? swapped,
      displayName: gf?.family ?? swapped,
      catalogFamily: gf?.family ?? null,
      kind: 'web',
      source: 'google',
      sourceHost: 'fonts.gstatic.com',
      declared: [gf?.family ?? swapped, rendered.genericName ?? 'sans-serif'],
      fellBackFrom: [],
      capHeight: sm.cap ? round(sm.cap, 1) : null,
      xHeight: sm.x ? round(sm.x, 1) : null,
      licenseType: gf?.l ?? 'unknown',
      classification: gf?.c ?? info.classification,
    };
    return { el, info: swappedInfo, rendered, fileUrl: null, css, swappedFrom: info.displayName ?? info.family };
  }
  return { el, info, rendered, fileUrl: facts.fileUrl, picture };
}

// ------------------------------------------------------------------ render

function escapeHtml(s: string) {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}

function renderCard() {
  if (!current) return;
  const { info, rendered } = current;
  const pic = current.picture;
  $<HTMLElement>('.picnote').hidden = !pic;
  $<HTMLElement>('.metrics').hidden = !!pic;
  $<HTMLElement>('.rows').hidden = !!pic;
  $<HTMLElement>('.chip').hidden = !!pic;
  const name = $<HTMLElement>('.name');
  if (pic?.kind === 'frame') {
    $<HTMLElement>('.picnote p').textContent = 'This part is a canvas or another page shown inside this one, so its fonts can\'t be read from here. Identify it from a picture instead.';
    $<HTMLElement>('.identify').hidden = false;
    name.textContent = 'Canvas or embedded page';
    name.style.fontFamily = '"FFP Geist", system-ui';
    name.style.fontWeight = '600';
    name.style.fontStyle = 'normal';
    $<HTMLElement>('.meta').textContent = 'No text to read';
    $<HTMLElement>('.fallback').hidden = true;
    renderPinState();
    return;
  }
  if (pic) {
    const t = pic.text ?? 'unknown';
    const cv = pic.kind === 'canvas';
    $<HTMLElement>('.picnote p').textContent =
      t === 'checking' ? `Checking this ${cv ? 'canvas' : 'picture'} for text…`
        : t === 'no' ? `No text found in this ${cv ? 'canvas' : 'picture'}, so there is no font here.`
          : t === 'yes' ? cv ? 'This text is drawn on a canvas, so its font can\'t be read from the page. Identify it to find the font.' : 'The text here is part of a picture, so its font cannot be read from the page. Identify it to find the font.'
            : cv ? 'Fonts on a canvas can\'t be read from the page. If it has text, identify it from a picture.' : 'This picture could not be checked for text. If it has text, right-click it and choose Identify the font in this image.';
    $<HTMLElement>('.identify').hidden = cv ? t === 'no' || t === 'checking' : t !== 'yes';
    const word = cv ? 'Canvas' : 'Picture';
    name.textContent = t === 'yes' ? `${word} with text` : t === 'no' ? `${word}, no text` : word;
    name.style.fontFamily = '"FFP Geist", system-ui';
    name.style.fontWeight = '600';
    name.style.fontStyle = 'normal';
    $<HTMLElement>('.meta').textContent = pic.kind === 'svg' ? 'SVG drawing' : cv ? 'Drawn on a canvas, not text' : 'Image';
    $<HTMLElement>('.fallback').hidden = true;
    renderPinState();
    return;
  }
  name.textContent = info.displayName ?? info.family;
  name.style.fontFamily = `${current.css ?? familyCss(rendered)}, system-ui`;
  name.style.fontWeight = info.weight;
  name.style.fontStyle = info.style;
  const src = info.kind === 'web' ? SOURCE_LABEL[info.source] : info.kind === 'generic' ? 'Browser default' : 'System font';
  $<HTMLElement>('.meta').textContent = `${info.tag} · ${src}${info.catalogFamily && info.source !== 'google' ? ' · on Google Fonts' : ''}${current.swappedFrom ? ` · showing instead of ${current.swappedFrom}` : ''}`;
  const fb = $<HTMLElement>('.fallback');
  fb.hidden = !info.fellBackFrom.length;
  fb.textContent = info.fellBackFrom.length ? `Fallback: ${info.fellBackFrom.join(', ')} did not load` : '';
  const badge = licenseBadge(info.licenseType);
  const chip = $<HTMLElement>('.chip');
  chip.className = `chip ${badge.tone}`;
  chip.innerHTML = `<span class="dot"></span>${badge.text}`;
  chip.title = `${CLASS_LABEL[info.classification]} · ${badge.text}`;
  renderPinState();
  drawMetrics();
  renderRows();
  renderTyped();
}

/** Styles from "Paste type from Figma" on the page: which one this text uses, and pick another. */
function renderTyped() {
  const box = $<HTMLElement>('.typed');
  const ch = current && !current.picture ? typedChoices(current.el) : null;
  box.hidden = !ch;
  if (!ch) return;
  const sel = $<HTMLSelectElement>('.typed select');
  const opts = [...ch.options, ''];
  const short = (n: string) => n.split('/').map((x) => x.trim()).filter(Boolean).pop() ?? n;
  sel.innerHTML = opts.map((o) => `<option value="${escapeHtml(o)}"${o === ch.current || (!o && ch.current === 'Site font') ? ' selected' : ''}>${escapeHtml(o ? short(o) : 'Site font')}</option>`).join('');
  if (!opts.includes(ch.current) && ch.current !== 'Site font') sel.insertAdjacentHTML('afterbegin', `<option value="" selected disabled>${ch.current ? escapeHtml(short(ch.current)) : 'Not one of your styles'}</option>`);
  sel.disabled = !pinned;
  box.classList.toggle('locked', !pinned);
}

/** Pinned: the "Pinned" button, the actions and the copy hint. Not pinned: how to pin. */
function renderPinState() {
  const pic = !!current?.picture;
  if (root) {
    const sel = $<HTMLSelectElement>('.typed select');
    sel.disabled = !pinned;
    $<HTMLElement>('.typed').classList.toggle('locked', !pinned);
  }
  $<HTMLElement>('.pin').hidden = !pinned;
  $<HTMLElement>('.foot').hidden = !pinned || pic;
  const hint = $<HTMLElement>('.hint');
  hint.hidden = pic && !pinned;
  hint.className = pinned ? 'hint' : 'hint pinme';
  hint.innerHTML = pinned
    ? pic ? '<span class="kbd">Esc</span> unpins' : 'Click a value to copy just that. <span class="kbd">Esc</span> unpins.'
    : `${iconSvg(PinIcon, 13)}Click or press <span class="kbd">Space</span> to pin it`;
}

function renderRows() {
  if (!current) return;
  const i = current.info;
  const italic = i.style !== 'normal' ? ` ${i.style[0].toUpperCase()}${i.style.slice(1)}` : '';
  const rows: { key: string; label: string; value: string; copy: string; swatch?: string }[] = [
    { key: 'weight', label: 'Weight', value: `${weightLabel(i.weight)}${italic}`, copy: i.weight },
    { key: 'size', label: 'Size', value: sizeLabel(i), copy: sizeValue(i) },
    { key: 'line', label: 'Line height', value: lineHeightLabel(i.lineHeight, i.fontSize), copy: i.lineHeight },
    { key: 'track', label: 'Spacing', value: i.letterSpacing === 'normal' ? 'Normal' : i.letterSpacing, copy: i.letterSpacing },
    { key: 'color', label: 'Colour', value: rgbToHex(i.color), copy: rgbToHex(i.color).split(' ')[0], swatch: i.color },
    { key: 'family', label: 'Family', value: i.displayName ?? i.family, copy: i.displayName ?? i.family },
  ];
  $<HTMLElement>('.rows').innerHTML = rows
    .map((r) => {
      const copied = copiedRow === r.key;
      return `<button class="row${copied ? ' copied' : ''}" data-copy="${escapeHtml(r.copy)}" data-key="${r.key}" title="Click to copy" aria-label="Copy ${r.label}: ${escapeHtml(r.value)}">
        <span class="k">${r.label}</span>
        <span class="v">${r.swatch ? `<span class="sw" style="background:${escapeHtml(r.swatch)}"></span>` : ''}${copied ? 'Copied' : escapeHtml(r.value)}</span>
        <span class="s">${copied ? iconSvg(Tick02Icon, 12, 2) : iconSvg(Copy01Icon, 12)}</span>
      </button>`;
    })
    .join('');
}

function drawMetrics() {
  if (!current) return;
  const canvas = $<HTMLCanvasElement>('.metrics');
  const c = canvas.getContext('2d')!;
  const W = canvas.width;
  const H = canvas.height;
  const scale = W / 288; // canvas is drawn at 2x
  c.clearRect(0, 0, W, H);
  c.fillStyle = '#F8F9FA';
  c.beginPath();
  c.roundRect(0, 0, W, H, 12 * scale);
  c.fill();
  const { info, rendered } = current;
  const fam = current.css ?? familyCss(rendered);
  const fs = 76 * scale;
  c.font = `${info.style} ${info.weight} ${fs}px ${fam}, serif`;
  const base = 80 * scale;
  const capA = c.measureText('H').actualBoundingBoxAscent;
  const xA = c.measureText('x').actualBoundingBoxAscent;
  const line = (y: number, color: string, dash: boolean) => {
    c.save();
    c.strokeStyle = color;
    c.lineWidth = 1 * scale;
    if (dash) c.setLineDash([4 * scale, 3 * scale]);
    c.beginPath();
    c.moveTo(0, Math.round(y) + 0.5);
    c.lineTo(W, Math.round(y) + 0.5);
    c.stroke();
    c.restore();
  };
  line(base - capA, '#878C95', true);
  line(base - xA, '#B1B6BE', true);
  line(base, '#16181C', false);
  c.fillStyle = '#16181C';
  c.textBaseline = 'alphabetic';
  c.fillText('Hxg', 14 * scale, base);
  c.font = `${10 * scale}px "${OWN_FONT_PREFIX}JetBrains Mono", ui-monospace, monospace`;
  c.textAlign = 'right';
  const label = (text: string, y: number, color: string) => {
    c.fillStyle = color;
    c.fillText(text, W - 10 * scale, y);
  };
  label(info.capHeight != null ? `CAP ${info.capHeight}PX` : 'CAP', base - capA - 5 * scale, '#5A5F68');
  label(info.xHeight != null ? `X-HEIGHT ${info.xHeight}PX` : 'X-HEIGHT', base - xA - 5 * scale, '#5A5F68');
  label('BASELINE', base - 5 * scale, '#16181C');
  c.textAlign = 'left';
}

function position() {
  if (!current) return;
  const card = $<HTMLElement>('.card');
  const w = card.offsetWidth;
  const h = card.offsetHeight;
  const vw = innerWidth;
  const vh = innerHeight;
  let x = lastMouse.x + 18;
  let y = lastMouse.y + 18;
  if (x + w > vw - 8) x = Math.max(8, lastMouse.x - w - 18);
  if (y + h + 60 > vh - 8) y = Math.max(8, lastMouse.y - h - 18);
  card.style.transform = `translate(${x}px, ${y}px)`;
  // highlight box
  const hl = $<HTMLElement>('.hl');
  const r = current.el.getBoundingClientRect();
  hl.hidden = false;
  hl.style.transform = `translate(${r.left - 4}px, ${r.top - 4}px)`;
  hl.style.width = `${r.width + 8}px`;
  hl.style.height = `${r.height + 8}px`;
}

function show(el: Element) {
  if (current?.el === el) {
    position();
    return;
  }
  current = infoFor(el);
  if (current.picture && current.picture.kind !== 'frame') checkPictureText(current.picture);
  saved = false;
  copiedRow = null;
  const card = $<HTMLElement>('.card');
  card.hidden = false;
  renderCard();
  position();
  if (!current.picture) advanceCoach(1);
}

/** Hide the card until the mouse moves over other text. Inspecting keeps going. */
function hideCard() {
  pinned = false;
  current = null;
  const card = $<HTMLElement>('.card');
  card.hidden = true;
  card.classList.remove('pinned');
  $<HTMLElement>('.hl').hidden = true;
  hiddenUntilMove = true;
}

let hiddenUntilMove = false;

function setPinned(on: boolean) {
  pinned = on;
  $<HTMLElement>('.card').classList.toggle('pinned', on);
  renderPinState();
  position();
  if (on) advanceCoach(2);
  if (on && current) {
    chrome.runtime.sendMessage({ type: 'ffp:pinned', info: current.info, pageUrl: location.href }, () => void chrome.runtime.lastError);
  }
}

// ------------------------------------------------------------------ events

function targetAt(x: number, y: number): Element | null {
  const el = document.elementFromPoint(x, y);
  if (!el || isOurNode(el) || el === document.documentElement || el === document.body) return null;
  if (hasOwnText(el) || pictureOf(el) || (el.textContent ?? '').trim()) return el;
  // An empty layer on top (sites often cover pictures with one): look underneath for a picture or text.
  for (const under of document.elementsFromPoint(x, y)) {
    if (under === el || isOurNode(under) || under === document.body || under === document.documentElement) continue;
    if (pictureOf(under)) return under;
    if (hasOwnText(under)) return under;
  }
  return null;
}

function onMove(e: MouseEvent) {
  const moved = Math.abs(e.clientX - lastMouse.x) + Math.abs(e.clientY - lastMouse.y);
  lastMouse = { x: e.clientX, y: e.clientY };
  if (hiddenUntilMove) {
    if (moved < 12) return;
    hiddenUntilMove = false;
  }
  if (paused || pinned || rafPending) return;
  rafPending = true;
  requestAnimationFrame(() => {
    rafPending = false;
    const el = targetAt(lastMouse.x, lastMouse.y);
    if (el) show(el);
    // Nothing to read under the pointer: the card goes instead of staying behind.
    else if (current) clearCard();
  });
}

/** Hide the card and outline while the pointer is over nothing readable (it comes back on text). */
function clearCard() {
  if (pinned) return;
  current = null;
  $<HTMLElement>('.card').hidden = true;
  $<HTMLElement>('.hl').hidden = true;
}

/** The pointer left the page, or went into a frame inside it, where this page hears no more moves. */
function onOut(e: MouseEvent) {
  if (paused || pinned) return;
  const to = e.relatedTarget as Element | null;
  if (!to) return clearCard();
  // Into a frame: this page hears no more moves, so say now that it can't be read.
  if (to instanceof HTMLIFrameElement || to.tagName === 'FRAME') {
    lastMouse = { x: e.clientX, y: e.clientY };
    show(to);
  }
}



function onClick(e: MouseEvent) {
  if (paused || isOurNode(e.composedPath()[0] as Node)) return;
  // Clicking the page pins the card instead of following links or pressing buttons.
  e.preventDefault();
  e.stopPropagation();
  lastMouse = { x: e.clientX, y: e.clientY };
  // Pinned: a click unpins and the card follows the mouse again.
  if (pinned) {
    setPinned(false);
    const el = targetAt(e.clientX, e.clientY);
    current = null;
    if (el) show(el);
    return;
  }
  const el = targetAt(e.clientX, e.clientY);
  if (!el) return;
  current = null;
  hiddenUntilMove = false;
  show(el);
  setPinned(true);
}

function block(e: Event) {
  if (paused || isOurNode(e.composedPath()[0] as Node)) return;
  e.preventDefault();
  e.stopPropagation();
}

function editable(t: EventTarget | null) {
  const el = t as HTMLElement | null;
  return !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
}

/** Space pins or unpins, C copies the CSS, S saves, Esc unpins and then turns off. */
function onKey(e: KeyboardEvent) {
  if (e.metaKey || e.ctrlKey || e.altKey || editable(e.composedPath()[0] ?? e.target)) return;
  const cardShown = !!current && !$<HTMLElement>('.card').hidden;
  if (e.key === 'Escape') {
    // Chrome leaves full screen with Esc: never turn off then. While selecting an
    // area, Esc only cancels the selection.
    if (document.fullscreenElement || document.getElementById('ffp-select')) return;
    if (pinned) setPinned(false);
    else {
      userOff();
      stop();
    }
    e.preventDefault();
    return;
  }
  if (paused || !cardShown) return;
  if (e.code === 'Space') {
    setPinned(!pinned);
    e.preventDefault();
    e.stopPropagation();
  } else if (e.key === 'c' || e.key === 'C') {
    copyCss();
    e.preventDefault();
    e.stopPropagation();
  } else if (e.key === 's' || e.key === 'S') {
    saveCurrent();
    e.preventDefault();
    e.stopPropagation();
  }
}

function onScroll() {
  if (current) position();
}

export async function start() {
  if (active) return showDock();
  active = true;
  ensureUi();
  host!.hidden = false;
  paused = false;
  $<HTMLElement>('.dock').hidden = false;
  setPaused(false);
  addEventListener('keydown', onKey, true);
  try {
    chrome.storage.local.get([COACH_KEY, COACH_RUNS], (v) => {
      const runs = Number(v?.[COACH_RUNS] ?? 0);
      if (Number(v?.[COACH_KEY] ?? 0) >= 3 || runs >= COACH_MAX_RUNS) return showCoachStep(3);
      chrome.storage.local.set({ [COACH_RUNS]: runs + 1 });
      showCoachStep(0);
    });
  } catch {
    coachStep = 3;
  }
  // Paused in this tab before (on another page): stay paused.
  chrome.runtime.sendMessage({ type: 'ffp:tab-paused?' }, (r?: { paused: boolean }) => {
    void chrome.runtime.lastError;
    if (r?.paused && active && !paused) setPaused(true);
  });
  chrome.runtime.sendMessage({ type: 'ffp:panel-open?' }, (r?: { open: boolean }) => {
    void chrome.runtime.lastError;
    setPanelOpen(!!r?.open);
  });
  loadUiFonts();
  loadFaceMap();
  addEventListener('mousemove', onMove, true);
  addEventListener('mouseout', onOut, true);
  addEventListener('click', onClick, true);
  addEventListener('mousedown', block, true);
  addEventListener('mouseup', block, true);
  addEventListener('scroll', onScroll, true);
  document.documentElement.style.setProperty('cursor', 'crosshair', 'important');
  onStateChange(true);
}

/** You closed it on this page: it stays closed in this tab, and stays on in your other tabs. */
function userOff() {
  chrome.runtime.sendMessage({ type: 'ffp:user-off' }, () => void chrome.runtime.lastError);
}

export function stop() {
  if (!active) return;
  active = false;
  pinned = false;
  current = null;
  removeEventListener('mousemove', onMove, true);
  removeEventListener('mouseout', onOut, true);
  removeEventListener('click', onClick, true);
  removeEventListener('mousedown', block, true);
  removeEventListener('mouseup', block, true);
  removeEventListener('scroll', onScroll, true);
  removeEventListener('keydown', onKey, true);
  paused = false;
  document.documentElement.style.removeProperty('cursor');
  if (root) {
    $<HTMLElement>('.card').hidden = true;
    $<HTMLElement>('.card').classList.remove('pinned');
    $<HTMLElement>('.dock').hidden = true;
    $<HTMLElement>('.coach').hidden = true;
    $<HTMLElement>('.hl').hidden = true;
  }
  onStateChange(false);
}

// ------------------------------------------------------------------ show on page

let markGroups: { root: Element; members: Element[]; block: boolean }[] = [];
let markTimer = 0;
let markRaf = 0;

/** Rectangles around the text itself (not the whole block it sits in). */
function textRects(el: Element): DOMRect[] {
  const out: DOMRect[] = [];
  el.childNodes.forEach((n) => {
    if (n.nodeType !== Node.TEXT_NODE || !n.nodeValue?.trim()) return;
    const range = document.createRange();
    range.selectNodeContents(n);
    for (const r of range.getClientRects()) if (r.width > 1 && r.height > 1) out.push(r);
  });
  if (!out.length) {
    // A paragraph whose text sits in child elements: use all of its text.
    const range = document.createRange();
    range.selectNodeContents(el);
    for (const r of range.getClientRects()) if (r.width > 1 && r.height > 1) out.push(r);
  }
  return out;
}

/**
 * Group the matching text into blocks. A paragraph or list whose text all uses
 * this font gets one outline; where the font is mixed with others (a link
 * inside a paragraph set in another font) only the words are outlined.
 */
function groupMarks(shown: Element[], all: Element[]) {
  const marked = new Set(shown);
  const total = new Map<Element, number>();
  const hits = new Map<Element, number>();
  for (const el of all) {
    let p: Element | null = el;
    for (let i = 0; p && p !== document.body && i < 5; i++, p = p.parentElement) {
      total.set(p, (total.get(p) ?? 0) + 1);
      if (marked.has(el)) hits.set(p, (hits.get(p) ?? 0) + 1);
    }
  }
  const byRoot = new Map<Element, Element[]>();
  for (const el of shown) {
    let root: Element = el;
    let p = el.parentElement;
    for (let i = 0; p && p !== document.body && i < 4; i++, p = p.parentElement) {
      const t = total.get(p) ?? 0;
      if (t > 14 || t !== (hits.get(p) ?? 0)) break;
      root = p;
    }
    const list = byRoot.get(root) ?? [];
    list.push(el);
    byRoot.set(root, list);
  }
  // Merge groups that sit inside another group.
  const roots = [...byRoot.keys()];
  for (const r of roots) {
    const outer = roots.find((o) => o !== r && byRoot.has(o) && o.contains(r));
    if (outer) {
      byRoot.get(outer)!.push(...byRoot.get(r)!);
      byRoot.delete(r);
    }
  }
  markGroups = [...byRoot.entries()].map(([root, members]) => ({
    root,
    members,
    // One box only when every piece of text inside uses this font. If another
    // font is mixed in (a code word in a sentence), each piece gets its own outline.
    block: (total.get(root) ?? 1) === (hits.get(root) ?? 1) && !getComputedStyle(root).display.startsWith('inline'),
  }));
}

function drawMarks() {
  if (!root) return;
  const marks = $<HTMLElement>('.marks');
  const frag = document.createDocumentFragment();
  const box = (r: { left: number; top: number; width: number; height: number }) => {
    if (r.top + r.height < 0 || r.top > innerHeight) return;
    const d = document.createElement('div');
    d.className = 'mark';
    d.style.transform = `translate(${r.left - 4}px, ${r.top - 3}px)`;
    d.style.width = `${r.width + 8}px`;
    d.style.height = `${r.height + 6}px`;
    frag.appendChild(d);
  };
  for (const g of markGroups) {
    const rects = g.members.flatMap(textRects);
    if (!rects.length) continue;
    if (g.block) {
      const left = Math.min(...rects.map((r) => r.left));
      const top = Math.min(...rects.map((r) => r.top));
      const right = Math.max(...rects.map((r) => r.right));
      const bottom = Math.max(...rects.map((r) => r.bottom));
      box({ left, top, width: right - left, height: bottom - top });
    } else {
      rects.forEach(box);
    }
  }
  marks.replaceChildren(frag);
}

function onMarkScroll() {
  cancelAnimationFrame(markRaf);
  markRaf = requestAnimationFrame(drawMarks);
}

let markKey: string | null = null;

// Hidden parts opened for a moment by "Show on page", put back when the outlines go.
let revealed: { el: HTMLElement; style: string | null; hiddenAttr: boolean; details?: boolean }[] = [];

/** Open the closed menu, drawer or section that holds this element, just for a moment. */
function reveal(target: Element): boolean {
  const chain: HTMLElement[] = [];
  for (let n: Element | null = target; n && n !== document.documentElement; n = n.parentElement) if (n instanceof HTMLElement) chain.push(n);
  for (const el of chain.reverse()) {
    if (isOurNode(el)) return false;
    const cs = getComputedStyle(el);
    const rec = { el, style: el.getAttribute('style'), hiddenAttr: el.hasAttribute('hidden') };
    let changed = false;
    if (el instanceof HTMLDetailsElement && !el.open) {
      el.open = true;
      revealed.push({ ...rec, details: true });
      continue;
    }
    if (rec.hiddenAttr) {
      el.removeAttribute('hidden');
      changed = true;
    }
    const now = getComputedStyle(el);
    if (now.display === 'none') {
      el.style.setProperty('display', 'block', 'important');
      changed = true;
    }
    if (cs.visibility === 'hidden') {
      el.style.setProperty('visibility', 'visible', 'important');
      changed = true;
    }
    if (Number(cs.opacity) < 0.1) {
      el.style.setProperty('opacity', '1', 'important');
      changed = true;
    }
    // Collapsed sections (height 0 with the overflow cut off).
    if (/hidden|clip/.test(cs.overflow) && (parseFloat(cs.maxHeight) === 0 || parseFloat(cs.height) === 0)) {
      el.style.setProperty('max-height', 'none', 'important');
      el.style.setProperty('height', 'auto', 'important');
      changed = true;
    }
    // Drawers slid off the screen.
    if ((cs.position === 'fixed' || cs.position === 'absolute') && cs.transform !== 'none') {
      const r = el.getBoundingClientRect();
      if (r.right <= 0 || r.left >= innerWidth || r.bottom <= 0 || r.top >= innerHeight) {
        el.style.setProperty('transform', 'none', 'important');
        changed = true;
      }
    }
    if (changed) revealed.push(rec);
  }
  return !!target.getClientRects().length && !isClipped(target);
}

function unreveal() {
  for (const r of revealed.reverse()) {
    if (r.details) (r.el as HTMLDetailsElement).open = false;
    else {
      if (r.style == null) r.el.removeAttribute('style');
      else r.el.setAttribute('style', r.style);
      if (r.hiddenAttr) r.el.setAttribute('hidden', '');
    }
  }
  revealed = [];
}

function clearMarks() {
  unreveal();
  markGroups = [];
  markKey = null;
  clearTimeout(markTimer);
  removeEventListener('scroll', onMarkScroll, true);
  removeEventListener('resize', onMarkScroll);
  if (root) {
    $<HTMLElement>('.marks').replaceChildren();
    $<HTMLElement>('.flag').hidden = true;
  }
}

/**
 * Outline the text that uses a font (from "Show on page" in the side panel).
 * The outlines follow the page while it scrolls and fade after 6 seconds.
 */
/** Outline a given set of elements (readability issues). Same toggle and fade as fonts. */
export function highlightElements(id: string, els: Element[], label: string): { shown: number; hidden: number; cleared?: boolean } {
  ensureUi();
  const was = markKey;
  clearMarks();
  if (was === id) return { shown: 0, hidden: 0, cleared: true };
  host!.hidden = false;
  let shown = els.filter((e) => e.getClientRects().length && !isClipped(e));
  // Only in a closed menu or drawer: open it for a moment to show where it is.
  if (!shown.length) {
    for (const el of els.slice(0, 20)) if (reveal(el)) break;
    shown = els.filter((e) => e.getClientRects().length && !isClipped(e));
    if (!shown.length) unreveal();
  }
  // Still hidden: point at the part of the page that holds it.
  if (!shown.length) {
    const holder = els.slice(0, 20).map(drawnHolder).find(Boolean);
    if (holder) shown = [holder];
  }
  if (!shown.length) return { shown: 0, hidden: els.length };
  markGroups = shown.map((root) => ({ root, members: [root], block: !getComputedStyle(root).display.startsWith('inline') }));
  markKey = id;
  const flag = $<HTMLElement>('.flag');
  flag.textContent = `${label} · ${shown.length} on the page`;
  flag.hidden = false;
  addEventListener('scroll', onMarkScroll, true);
  addEventListener('resize', onMarkScroll);
  const first = shown[0].getBoundingClientRect();
  if (first.top < 0 || first.bottom > innerHeight) shown[0].scrollIntoView({ block: 'center', behavior: 'smooth' });
  drawMarks();
  markTimer = window.setTimeout(clearMarks, 6000);
  return { shown: shown.length, hidden: els.length - shown.length };
}

/** The nearest part of the page you can see that holds this element (a closed carousel slide, a tab). */
function drawnHolder(el: Element): Element | null {
  const chain: HTMLElement[] = [];
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) chain.push(p);
  for (const n of chain) {
    if (isOurNode(n)) return null;
    const r = n.getBoundingClientRect();
    if (r.width < 12 || r.height < 12) continue;
    const ev = n as Element & { checkVisibility?: (o: object) => boolean };
    if (ev.checkVisibility && !ev.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
    if (isClipped(n)) continue;
    // Not the whole page: that would point nowhere.
    if (r.height > innerHeight * 1.5 && r.width > innerWidth * 0.9) return null;
    return n;
  }
  return null;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Text the site only adds as you scroll: scroll down a screen at a time until it
 * appears (at most about 25 screens), then outline it there.
 */
async function scrollUntilFound(key: string): Promise<boolean> {
  const startY = scrollY;
  const maxY = () => Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight ?? 0) - innerHeight;
  for (let i = 0; i < 25; i++) {
    if (scrollY >= maxY() - 2) break;
    scrollTo({ top: scrollY + innerHeight * 0.9, behavior: 'instant' as ScrollBehavior });
    await wait(320);
    if (elementsForKey(key).shown.length) return true;
  }
  scrollTo({ top: startY, behavior: 'instant' as ScrollBehavior });
  return false;
}

export async function highlightKey(key: string | null, label?: string): Promise<{ shown: number; hidden: number; cleared?: boolean; inside?: boolean; scrolled?: boolean }> {
  ensureUi();
  // Clicking "Show on page" again for the same font removes the outlines.
  const wasShowing = markKey;
  clearMarks();
  if (!key) return { shown: 0, hidden: 0 };
  if (wasShowing === key) return { shown: 0, hidden: 0, cleared: true };
  host!.hidden = false;
  let found = elementsForKey(key);
  let scrolled = false;
  // Not on the page yet: the site adds it further down as you scroll.
  if (!found.shown.length && !found.hiddenEls.length) {
    scrolled = await scrollUntilFound(key);
    if (scrolled) found = elementsForKey(key);
  }
  let { shown } = found;
  const { hidden, hiddenEls, all } = found;
  const flag = $<HTMLElement>('.flag');
  const name = label ?? 'This font';
  // Only in a closed menu or drawer: open it for a moment to show where it is.
  let opened = false;
  if (!shown.length && hiddenEls.length) {
    for (const el of hiddenEls.slice(0, 20)) if (reveal(el)) break;
    shown = hiddenEls.filter((el) => el.getClientRects().length && !isClipped(el));
    opened = shown.length > 0;
    if (!opened) unreveal();
  }
  // Still hidden (a slide or tab that cannot be opened): point at the part that holds it.
  if (!shown.length && hiddenEls.length) {
    const holder = hiddenEls.slice(0, 40).map(drawnHolder).find(Boolean);
    if (holder) {
      markGroups = [{ root: holder, members: [holder], block: true }];
      markKey = key;
      flag.textContent = `${name} · hidden inside this part right now`;
      flag.hidden = false;
      addEventListener('scroll', onMarkScroll, true);
      addEventListener('resize', onMarkScroll);
      const r = holder.getBoundingClientRect();
      if (r.top < 0 || r.bottom > innerHeight) holder.scrollIntoView({ block: 'center', behavior: 'smooth' });
      drawMarks();
      markTimer = window.setTimeout(clearMarks, 8000);
      return { shown: 1, hidden, inside: true };
    }
  }
  // Nothing to show: the side panel explains it, so no pop-up on the page.
  if (!shown.length) return { shown: 0, hidden };
  groupMarks(shown, all);
  markKey = key;
  flag.textContent = opened
    ? `${name} · opened a hidden part of the page to show it`
    : `${name} · ${shown.length} on the page${hidden ? ` · ${hidden} hidden in menus or pop-ups` : ''}`;
  flag.hidden = false;
  addEventListener('scroll', onMarkScroll, true);
  addEventListener('resize', onMarkScroll);
  const first = shown[0].getBoundingClientRect();
  if (first.top < 0 || first.bottom > innerHeight) shown[0].scrollIntoView({ block: 'center', behavior: 'smooth' });
  drawMarks();
  markTimer = window.setTimeout(clearMarks, opened ? 8000 : 6000);
  return { shown: shown.length, hidden: opened ? 0 : hidden, scrolled };
}
