// Type sizes at phone, tablet and desktop widths, for Copy for Figma. The page is
// opened again in hidden frames of those widths (same site, so its own CSS and media
// queries apply) and each style is found by its sample text.
import { ownText } from './scan';

export interface SizeProbe { id: string; sample: string; weight: string }
export interface ScreenSize { size: number; lineHeight: number | null }
export const SCREEN_WIDTHS = { phone: 390, tablet: 768, desktop: 1440 } as const;
export type ScreenName = keyof typeof SCREEN_WIDTHS;

const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();

/** Open the page at one width; resolves with its window, or null when the site does not allow it. */
function openAt(width: number, timeout: number): Promise<{ win: Window; frame: HTMLIFrameElement } | null> {
  return new Promise((resolve) => {
    const frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true');
    frame.tabIndex = -1;
    frame.dataset.ffpScreens = '';
    frame.style.cssText = `position:fixed!important;left:-20000px!important;top:0!important;width:${width}px!important;height:900px!important;border:0!important;opacity:0!important;pointer-events:none!important;`;
    let done = false;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      let win: Window | null = null;
      try {
        // Blocked (another origin, or a page that refuses frames) throws or has no body.
        win = ok && frame.contentWindow?.document?.body ? frame.contentWindow : null;
      } catch {
        win = null;
      }
      resolve(win ? { win, frame } : (frame.remove(), null));
    };
    frame.addEventListener('load', () => window.setTimeout(() => finish(true), 1200));
    window.setTimeout(() => finish(true), timeout);
    frame.src = location.href;
    document.documentElement.appendChild(frame);
  });
}

/** The size and line height of the text that starts with this sample, in one window. */
function measure(win: Window, probes: SizeProbe[]): Record<string, ScreenSize | null> {
  const out: Record<string, ScreenSize | null> = {};
  const els: { el: Element; text: string }[] = [];
  const walker = win.document.createTreeWalker(win.document.body, NodeFilter.SHOW_ELEMENT);
  for (let n = walker.nextNode(); n && els.length < 8000; n = walker.nextNode()) {
    const t = norm(ownText(n as Element));
    if (t.length >= 2) els.push({ el: n as Element, text: t });
  }
  for (const p of probes) {
    const want = norm(p.sample).slice(0, 24);
    if (want.length < 2) {
      out[p.id] = null;
      continue;
    }
    const hits = els.filter((e) => e.text.startsWith(want) || want.startsWith(e.text.slice(0, 24)) && e.text.length >= 8);
    const best = hits.find((h) => win.getComputedStyle(h.el).fontWeight === p.weight) ?? hits[0];
    if (!best) {
      out[p.id] = null;
      continue;
    }
    const cs = win.getComputedStyle(best.el);
    const size = Math.round(parseFloat(cs.fontSize) * 100) / 100;
    out[p.id] = { size, lineHeight: cs.lineHeight === 'normal' ? null : Math.round(parseFloat(cs.lineHeight) * 100) / 100 };
  }
  return out;
}

/** Each style's size at each width. Null for a width the site would not open in a frame. */
export async function screenSizes(probes: SizeProbe[]): Promise<Record<ScreenName, Record<string, ScreenSize | null> | null>> {
  const names = Object.keys(SCREEN_WIDTHS) as ScreenName[];
  const opened = await Promise.all(names.map((n) => openAt(SCREEN_WIDTHS[n], 12000)));
  const out = {} as Record<ScreenName, Record<string, ScreenSize | null> | null>;
  names.forEach((n, i) => {
    const o = opened[i];
    try {
      out[n] = o ? measure(o.win, probes) : null;
    } catch {
      out[n] = null;
    }
    o?.frame.remove();
  });
  return out;
}
