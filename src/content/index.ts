import { screenSizes } from './screens';
import { LOOKALIKE_CHARS, finePrintsFromCanvas, printsFromCanvas, scaledPrintsFromCanvas } from '../shared/glyphprint';
import { FINE_CHARS } from '../shared/finematch';
import type { FetchFontReply, PingReply, ScanReply, ToContent } from '../shared/messages';
import { arrayBufferToBase64 } from '../shared/messages';
import { clearRenderCache } from './detect';
import { dockShowing, hideUi, setAreaHandler, refreshCard, highlightElements, highlightKey, isInspecting, isPaused, pause, setPanelOpen, setStateListener, start, stop } from './inspector';
import { scanPage, watchNewFonts } from './scan';
import { afterPaint, imageRect } from './select';
import { pickArea, pickAreaForPanel } from './area';
import { contextForSrc } from './context';

/** Chrome's PDF viewer: the page is only a frame around the PDF, which extensions cannot read. */
function isPdf(): boolean {
  if (document.contentType === 'application/pdf') return true;
  const embeds = document.querySelectorAll('embed[type="application/pdf"], embed[type="application/x-google-chrome-pdf"]');
  return embeds.length > 0 && !(document.body?.innerText ?? '').trim();
}
import { SHAPE_TEXT, shapeFromCanvas } from '../shared/shape';
import { elementsForIssue, scanSystem } from './system';
import { activeSwaps, swapFont, unswap, varyFont } from './swap';
import { applyType, pageTypeMetrics, roleCounts, typeApplied, undoType } from './applytype';

declare global {
  interface Window {
    __ffpLoaded?: boolean;
  }
}

const MAX_FONT_BYTES = 4 * 1024 * 1024;

if (!window.__ffpLoaded) {
  window.__ffpLoaded = true;

  setAreaHandler(() => void pickAreaForPanel());
  setStateListener((on) => {
    chrome.runtime.sendMessage({ type: 'ffp:inspector-state', on, url: location.href }, () => void chrome.runtime.lastError);
  });

  chrome.runtime.onMessage.addListener((msg: ToContent, _sender, reply) => {
    switch (msg.type) {
      case 'ffp:ping': {
        const r: PingReply = { ok: true, inspecting: isInspecting() && !isPaused(), showing: dockShowing(), url: location.href, host: location.hostname, title: document.title, pdf: isPdf() };
        reply(r);
        return false;
      }
      case 'ffp:panel-state':
        setPanelOpen(msg.open);
        // Closing Font Finder puts back the page's own fonts after "See it on the web".
        if (!msg.open && typeApplied()) {
          undoType();
          refreshCard();
        }
        reply({ ok: true });
        return false;
      case 'ffp:pause':
        pause(msg.paused);
        reply({ ok: true });
        return false;
      case 'ffp:inspect':
        // Turning on while the dock is paused resumes it.
        if (msg.on && !isPdf()) {
          if (isPaused()) pause(false);
          else start();
        } else stop();
        reply({ ok: true });
        return false;
      case 'ffp:scan':
        clearRenderCache();
        scanPage()
          .then((scan) => reply({ ok: true, scan } satisfies ScanReply))
          .catch((err) => reply({ ok: false, error: String(err?.message ?? err) } satisfies ScanReply));
        return true;
      case 'ffp:fetch-font':
        fetchFont(msg.url).then(reply);
        return true;
      case 'ffp:swap':
        swapFont(msg.key, msg.family, msg.faces, msg.generic, msg.aspect)
          .then((count) => {
            refreshCard();
            reply({ ok: true, count });
          })
          .catch((err) => reply({ ok: false, error: String(err?.message ?? err) }));
        return true;
      case 'ffp:unswap':
        unswap(msg.key);
        refreshCard();
        reply({ ok: true });
        return false;
      case 'ffp:vary':
        reply({ ok: true, count: varyFont(msg.key, msg.settings, msg.weight) });
        return false;
      case 'ffp:swaps':
        reply({ ok: true, swaps: activeSwaps() });
        return false;
      case 'ffp:measure': {
        // Measure the font the way this page draws it (works even when its file cannot be downloaded).
        const fam = `"${msg.family.replace(/"/g, '')}"`;
        document.fonts
          .load(`${msg.style} ${msg.weight} 40px ${fam}`, SHAPE_TEXT)
          .catch(() => undefined)
          .then(() => reply({ ok: true, shape: shapeFromCanvas(fam, msg.weight, msg.style) }))
          .catch(() => reply({ ok: false }));
        return true;
      }
      case 'ffp:prints': {
        // Letter prints of a font as this page draws it, for finding look-alikes.
        const fam = `"${msg.family.replace(/"/g, '')}"`;
        document.fonts
          .load(`${msg.style} ${msg.weight} 40px ${fam}`, LOOKALIKE_CHARS)
          .catch(() => undefined)
          .then(() => reply({ ok: true, prints: printsFromCanvas(fam, msg.weight, msg.style) }))
          .catch(() => reply({ ok: false }));
        return true;
      }
      case 'ffp:fine-prints': {
        // Sharper letter prints of a font as this page draws it (second look at look-alikes).
        const fam = `"${msg.family.replace(/"/g, '')}"`;
        document.fonts
          .load(`${msg.style} ${msg.weight} 40px ${fam}`, FINE_CHARS)
          .catch(() => undefined)
          .then(() => {
            const prints = finePrintsFromCanvas(fam, msg.weight, msg.style);
            const scaled = scaledPrintsFromCanvas(fam, msg.weight, msg.style);
            reply({
              ok: true,
              prints: Object.fromEntries(Object.entries(prints).map(([k, v]) => [k, v ? { px: Array.from(v.px), aspect: v.aspect, corner: v.corner } : null])),
              scaled: Object.fromEntries(Object.entries(scaled).map(([k, v]) => [k, v ? { px: Array.from(v.px), sk: v.sk ? Array.from(v.sk) : null, adv: v.adv } : null])),
            });
          })
          .catch(() => reply({ ok: false }));
        return true;
      }
      case 'ffp:specimen': {
        // A line of text drawn in the font the way this page draws it (preview for Figma).
        const fam = `"${msg.family.replace(/"/g, '')}"`;
        document.fonts
          .load(`${msg.style} ${msg.weight} 48px ${fam}`, msg.text)
          .catch(() => undefined)
          .then(() => {
            const font = `${msg.style} ${msg.weight} 96px ${fam}`;
            const c = document.createElement('canvas');
            const ctx = c.getContext('2d')!;
            ctx.font = font;
            const m = ctx.measureText(msg.text);
            const asc = Math.ceil(m.actualBoundingBoxAscent || 90);
            const desc = Math.ceil(m.actualBoundingBoxDescent || 24);
            c.width = Math.min(4000, Math.ceil(m.width) + 8);
            c.height = asc + desc + 8;
            ctx.font = font;
            ctx.fillStyle = '#111111';
            ctx.fillText(msg.text, 4, asc + 4);
            reply({ ok: true, png: c.toDataURL('image/png'), width: c.width / 2, height: c.height / 2 });
          })
          .catch(() => reply({ ok: false }));
        return true;
      }
      case 'ffp:select-area':
        pickArea().then((a) => reply({ ok: true, rect: a?.rect ?? null, inside: a?.inside ?? null, shot: a?.shot }));
        return true;
      case 'ffp:image-rect': {
        const r = imageRect(msg.src);
        hideUi(true);
        afterPaint(() => reply({ ok: true, rect: r }));
        return true;
      }
      case 'ffp:picture-context':
        reply({ ok: true, context: contextForSrc(msg.src) });
        return false;
      case 'ffp:hide-ui':
        hideUi(msg.hidden);
        // Hiding: answer once the page has repainted without the dock, so a screenshot can follow at once.
        if (msg.hidden) {
          afterPaint(() => reply({ ok: true }));
          return true;
        }
        reply({ ok: true });
        return false;
      case 'ffp:system':
        try {
          reply({ ok: true, system: scanSystem() });
        } catch (err) {
          reply({ ok: false, error: String((err as Error)?.message ?? err) });
        }
        return false;
      case 'ffp:screens':
        screenSizes(msg.probes).then((sizes) => reply({ ok: true, sizes }), (err) => reply({ ok: false, error: String((err as Error)?.message ?? err) }));
        return true;
      case 'ffp:highlight-issue':
        reply({ ok: true, ...highlightElements(`issue:${msg.id}`, elementsForIssue(msg.id), msg.label) });
        return false;
      case 'ffp:highlight':
        highlightKey(msg.key, msg.label).then((r) => reply({ ok: true, ...r }));
        return true;
      case 'ffp:role-counts':
        reply({ ok: true, counts: roleCounts() });
        return false;
      case 'ffp:apply-type':
        applyType(Array.isArray(msg.styles) ? msg.styles : [], !!msg.on)
          .then((r) => {
            refreshCard();
            reply(r);
          })
          .catch((err) => reply({ ok: false, applied: [], error: String(err?.message ?? err) }));
        return true;
      case 'ffp:type-metrics':
        pageTypeMetrics(msg.fonts.slice(0, 40))
          .then((metrics) => reply({ ok: true, metrics }))
          .catch(() => reply({ ok: false, metrics: [] }));
        return true;
    }
    return false;
  });

  watchNewFonts();

  // Tell the side panel when a single-page app changes its URL.
  let lastUrl = location.href;
  setInterval(() => {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      chrome.runtime.sendMessage({ type: 'ffp:page-changed', url: lastUrl }, () => void chrome.runtime.lastError);
    }
  }, 1000);
}

/** Fetch a font file from the page's own origin (works for same-site and CORS-enabled files). */
async function fetchFont(url: string): Promise<FetchFontReply> {
  try {
    const res = await fetch(url, { credentials: 'same-origin' });
    if (!res.ok) return { ok: false, error: `The server answered ${res.status}.` };
    const buf = await res.arrayBuffer();
    if (buf.byteLength > MAX_FONT_BYTES) return { ok: false, error: 'The font file is larger than 4 MB.' };
    return { ok: true, base64: arrayBufferToBase64(buf) };
  } catch {
    return { ok: false, error: 'The site does not allow this file to be read from another page.' };
  }
}
