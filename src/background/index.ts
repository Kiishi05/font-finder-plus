import { hasText } from '../shared/textdetect';
import { explainInjectError } from '../shared/pageaccess';
import { googleFamily } from '../shared/catalog';
import { saveFont } from '../shared/db';
import { arrayBufferToBase64, sendToTab, type PingReply, type ToExtension } from '../shared/messages';
import { recordFromInfo, sampleFromInfo } from '../shared/records';
import { recordSeen } from '../shared/seen';
import { getSettings } from '../shared/settings';
import type { PageScan } from '../shared/types';

const MENU_ID = 'ffp-inspect';
const IMAGE_MENU_ID = 'ffp-identify-image';

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: MENU_ID,
    title: 'Inspect fonts on this page',
    contexts: ['page', 'selection', 'link'],
  });
  chrome.contextMenus.create({
    id: IMAGE_MENU_ID,
    title: 'Identify the font in this image',
    contexts: ['image'],
  });
});

async function ensureInjected(tabId: number): Promise<{ ok: boolean; inspecting: boolean; error?: string }> {
  const ping = await sendToTab<PingReply>(tabId, { type: 'ffp:ping' }, 1500);
  // On but not showing (left hidden by a screenshot that never finished): the icon shows it again.
  if (ping) return { ok: true, inspecting: ping.inspecting && ping.showing !== false };
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
    await chrome.storage.session.remove(`injectError:${tabId}`);
    return { ok: true, inspecting: false };
  } catch (err) {
    const url = await chrome.tabs.get(tabId).then((t) => t.url, () => undefined);
    const fileAccess = await chrome.extension.isAllowedFileSchemeAccess().catch(() => false);
    const error = explainInjectError(String(err), url, fileAccess);
    await chrome.storage.session.set({ [`injectError:${tabId}`]: error });
    return { ok: false, inspecting: false, error };
  }
}

async function toggleInspector(tabId: number, forceOn?: boolean) {
  const state = await ensureInjected(tabId);
  if (!state.ok) return state;
  const on = forceOn ?? !state.inspecting;
  if (on) await chrome.storage.session.remove([closedKey(tabId), pausedKey(tabId)]).catch(() => undefined);
  await sendToTab(tabId, { type: 'ffp:inspect', on });
  await setTabOn(tabId, on);
  return { ok: true, inspecting: on };
}

// ------------------------------------------------------------------ on in its own tab
// The dock belongs to the tab you turned it on in. It follows you to new pages in
// that tab and is still there when you come back to it, but it never starts by
// itself in your other tabs. It stays until you turn it off (the icon, the dock's X,
// Esc or closing the side panel).

const tabOnKey = (tabId: number) => `tabon:${tabId}`;
async function tabOn(tabId: number): Promise<boolean> {
  const st = await chrome.storage.session.get(tabOnKey(tabId)).catch(() => ({}) as Record<string, unknown>);
  return !!st[tabOnKey(tabId)];
}
async function setTabOn(tabId: number, on: boolean) {
  if (on) await chrome.storage.session.set({ [tabOnKey(tabId)]: true }).catch(() => undefined);
  else await chrome.storage.session.remove(tabOnKey(tabId)).catch(() => undefined);
}
chrome.tabs.onRemoved.addListener((tabId) => {
  chrome.storage.session.remove([tabOnKey(tabId), `closed:${tabId}`, `paused:${tabId}`, `injectError:${tabId}`, `needsAccess:${tabId}`]).catch(() => undefined);
});

/** Missing access to a site (normal without "every site"); the side panel offers it. */
const NO_ACCESS = /must request permission|cannot access contents of url|permission to access/i;

// Tabs where you closed the dock yourself. Closing it in one tab leaves it on in the others,
// and it stays closed in that tab until you turn it on there again.
const closedKey = (tabId: number) => `closed:${tabId}`;
// Tabs where you paused pointing yourself: it stays paused there across pages until you resume.
const pausedKey = (tabId: number) => `paused:${tabId}`;
async function pausedIn(tabId: number): Promise<boolean> {
  const st = await chrome.storage.session.get(pausedKey(tabId)).catch(() => ({}) as Record<string, unknown>);
  return !!st[pausedKey(tabId)];
}
async function closedIn(tabId: number): Promise<boolean> {
  const st = await chrome.storage.session.get(closedKey(tabId)).catch(() => ({}) as Record<string, unknown>);
  return !!st[closedKey(tabId)];
}

/** Start the dock in a tab, when Chrome lets the extension run there. Quiet when it cannot. */
async function followInto(tabId: number) {
  if (await closedIn(tabId)) return;
  const ping = await sendToTab<PingReply>(tabId, { type: 'ffp:ping' }, 600);
  if (ping) {
    // Paused by you: leave it paused (the dock still shows). Hidden or off: show it again.
    if ((!ping.inspecting && !(await pausedIn(tabId))) || ping.showing === false) await sendToTab(tabId, { type: 'ffp:inspect', on: true });
    return;
  }
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
  } catch (err) {
    const msg = String(err);
    if (NO_ACCESS.test(msg)) {
      await chrome.storage.session.set({ [`needsAccess:${tabId}`]: true }).catch(() => undefined);
      return;
    }
    const url = await chrome.tabs.get(tabId).then((t) => t.url, () => undefined);
    const fileAccess = await chrome.extension.isAllowedFileSchemeAccess().catch(() => false);
    await chrome.storage.session.set({ [`injectError:${tabId}`]: explainInjectError(msg, url, fileAccess) }).catch(() => undefined);
    return;
  }
  await chrome.storage.session.remove([`injectError:${tabId}`, `needsAccess:${tabId}`]).catch(() => undefined);
  await sendToTab(tabId, { type: 'ffp:inspect', on: true });
}

// Coming back to a tab: its dock is shown again if it was on there (a page Chrome
// put to sleep, or a dock left hidden by a screenshot, comes back too).
chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  chrome.tabs.get(tabId).then((t) => recordTab(tabId, t.url), () => undefined);
  if (await tabOn(tabId)) followInto(tabId);
});

// ------------------------------------------------------------------ Fonts I've seen
// With "Keep fonts I've seen" on and access to every site, each page you open is
// read in the background and its fonts kept, whether or not the panel is open.
// Without access to every site, only the pages you read are kept.

const recording = new Set<number>();
async function recordTab(tabId: number, url: string | undefined) {
  if (!url || !/^https?:/i.test(url) || recording.has(tabId)) return;
  const s = await getSettings();
  if (!s.seenEnabled) return;
  let host = '';
  try {
    host = new URL(url).hostname;
  } catch {
    return;
  }
  if (s.seenPaused.includes(host)) return;
  recording.add(tabId);
  try {
    // A short moment for the page's web fonts to arrive.
    await new Promise((r) => setTimeout(r, 300));
    const ping = await sendToTab<PingReply>(tabId, { type: 'ffp:ping' }, 600);
    // Not read yet: only with access to every site may it read the page by itself.
    if (!ping) {
      if (!(await chrome.permissions.contains({ origins: ['<all_urls>'] }))) return;
      await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
    }
    const r = await sendToTab<{ ok: boolean; scan?: PageScan }>(tabId, { type: 'ffp:scan' }, 30000);
    if (r?.ok && r.scan) await recordSeen(r.scan);
  } catch {
    // A page Chrome keeps extensions off: nothing to keep.
  } finally {
    recording.delete(tabId);
  }
}

// Windows whose side panel is open (the panel keeps a port connected).
const openPanels = new Set<number>();
// Windows whose panel was closed from the dock's panel button: keep the dock then.
const keepDock = new Map<number, number>();

chrome.runtime.onConnect.addListener((port) => {
  const m = /^ffp-panel:(\d+)$/.exec(port.name);
  if (!m) return;
  const windowId = Number(m[1]);
  openPanels.add(windowId);
  // Opening the panel reads the page you are on for Fonts I've seen.
  chrome.tabs.query({ active: true, windowId }).then(([t]) => { if (t?.id != null) recordTab(t.id, t.url); }, () => undefined);
  tellTabs(windowId, true);
  port.onDisconnect.addListener(async () => {
    openPanels.delete(windowId);
    // Give a reconnect (background restart) a moment before treating it as closed.
    await new Promise((r) => setTimeout(r, 600));
    if (openPanels.has(windowId)) return;
    tellTabs(windowId, false);
    // Closing the panel with its X turns Font Finder Plus off on the page too,
    // unless the dock's own panel button closed it (then only the panel goes).
    const kept = keepDock.get(windowId);
    keepDock.delete(windowId);
    if (kept && Date.now() - kept < 3000) return;
    const tabs = await chrome.tabs.query({ windowId });
    for (const t of tabs) {
      if (t.id == null || !(await tabOn(t.id))) continue;
      await setTabOn(t.id, false);
      sendToTab(t.id, { type: 'ffp:inspect', on: false }, 500);
    }
  });
});

/** Let the dock on each page in the window show whether the side panel is open. */
async function tellTabs(windowId: number, open: boolean) {
  const tabs = await chrome.tabs.query({ windowId });
  for (const t of tabs) {
    if (t.id == null) continue;
    sendToTab(t.id, { type: 'ffp:panel-state', open }, 500);
    if (!open) sendToTab(t.id, { type: 'ffp:highlight', key: null }, 500);
  }
}

chrome.action.onClicked.addListener(async (tab) => {
  if (tab.id == null) return;
  // The icon (and Alt + Shift + F) turns the dock on the page on and off.
  // The side panel opens from the dock, not by itself.
  const state = await toggleInspector(tab.id);
  // A page Chrome keeps extensions off (new tab, Web Store): open the panel so it can explain.
  if (!state.ok) chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => undefined);
});

// A new page in a tab: forget any "cannot read this page" message from the last one.
// Once it has loaded, the dock follows you onto it and Fonts I've seen keeps its fonts.
chrome.tabs.onUpdated.addListener(async (tabId, info, tab) => {
  if (info.status === 'loading') chrome.storage.session.remove([`injectError:${tabId}`, `needsAccess:${tabId}`]).catch(() => undefined);
  if (info.status !== 'complete') return;
  if (await tabOn(tabId)) await followInto(tabId);
  recordTab(tabId, tab.url);
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === IMAGE_MENU_ID && tab?.id != null) {
    chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => undefined);
    // The side panel picks this up and opens Identify with the image.
    chrome.storage.session.set({ 'identify:pending': { srcUrl: info.srcUrl, tabId: tab.id, pageUrl: info.pageUrl, at: Date.now() } });
    ensureInjected(tab.id);
    return;
  }
  if (info.menuItemId !== MENU_ID || tab?.id == null) return;
  toggleInspector(tab.id, true);
});

/** Does this area of the visible tab contain text? Screenshot, crop, quick check. */
async function pictureHasText(windowId: number, r: { x: number; y: number; w: number; h: number; dpr: number }): Promise<boolean> {
  const url = await chrome.tabs.captureVisibleTab(windowId, { format: 'png' });
  const bmp = await createImageBitmap(await (await fetch(url)).blob());
  const k = 1; // the screenshot is in device pixels
  const sx = Math.round(r.x * r.dpr * k), sy = Math.round(r.y * r.dpr * k);
  const sw = Math.max(1, Math.round(r.w * r.dpr * k)), sh = Math.max(1, Math.round(r.h * r.dpr * k));
  const c = new OffscreenCanvas(sw, sh);
  const ctx = c.getContext('2d')!;
  ctx.drawImage(bmp, sx, sy, sw, sh, 0, 0, sw, sh);
  return hasText(ctx.getImageData(0, 0, sw, sh));
}

/** Screenshot the visible tab and cut out one area (CSS pixels), at once, as a PNG data URL. */
async function captureArea(windowId: number, r: { x: number; y: number; w: number; h: number }, vw: number): Promise<string> {
  const full = await chrome.tabs.captureVisibleTab(windowId, { format: 'png' });
  const bmp = await createImageBitmap(await (await fetch(full)).blob());
  const k = vw > 0 ? bmp.width / vw : 1;
  const sx = Math.max(0, Math.round(r.x * k)), sy = Math.max(0, Math.round(r.y * k));
  const w = Math.max(1, Math.min(bmp.width - sx, Math.round(r.w * k))), h = Math.max(1, Math.min(bmp.height - sy, Math.round(r.h * k)));
  const c = new OffscreenCanvas(w, h);
  c.getContext('2d')!.drawImage(bmp, sx, sy, w, h, 0, 0, w, h);
  bmp.close();
  const blob = await c.convertToBlob({ type: 'image/png' });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:image/png;base64,${btoa(bin)}`;
}

chrome.runtime.onMessage.addListener((msg: ToExtension | { type: 'ffp:fetch-bg'; url: string; as: 'text' | 'base64' } | { type: 'ffp:picture-text'; rect: { x: number; y: number; w: number; h: number; dpr: number } }, sender, reply) => {
  switch (msg.type) {
    case 'ffp:open-panel': {
      const windowId = sender.tab?.windowId;
      if (windowId == null) return void reply({ ok: false });
      // Open at once: Chrome only allows it while the click on the dock still counts.
      chrome.sidePanel.open({ windowId }).catch(() => undefined);
      if (msg.view) chrome.storage.session.set({ 'panel:request': { view: msg.view, select: !!msg.select, family: msg.family, at: Date.now() } });
      reply({ ok: true });
      return false;
    }
    case 'ffp:capture-area': {
      const windowId = sender.tab?.windowId;
      if (windowId == null) return void reply({ ok: false });
      captureArea(windowId, msg.rect, msg.vw).then((shot) => reply({ ok: true, shot }), () => reply({ ok: false }));
      return true;
    }
    case 'ffp:area-picked':
      // The dock's Select an area: the Image tab picks this up and reads it.
      chrome.storage.session.set({ 'identify:pending': { ...msg.pending, tabId: sender.tab?.id ?? -1, context: [], at: Date.now() } }).then(() => reply({ ok: true }));
      return true;
    case 'ffp:close-panel-request':
      if (sender.tab?.windowId != null) keepDock.set(sender.tab.windowId, Date.now());
      chrome.runtime.sendMessage({ type: 'ffp:close-panel' }, () => void chrome.runtime.lastError);
      reply({ ok: true });
      return false;
    case 'ffp:panel-open?':
      reply({ open: sender.tab?.windowId != null && openPanels.has(sender.tab.windowId) });
      return false;
    case 'ffp:picture-text': {
      const windowId = sender.tab?.windowId;
      if (windowId == null) return void reply({ ok: false });
      pictureHasText(windowId, msg.rect)
        .then((has) => reply({ ok: true, hasText: has }))
        .catch(() => reply({ ok: false }));
      return true;
    }
    case 'ffp:save-from-page': {
      const site = safeHost(msg.pageUrl);
      const rec = recordFromInfo(msg.info, msg.fileUrl, msg.files ?? []);
      rec.designers = googleFamily(msg.info.family)?.d ?? [];
      saveFont(rec, site, sampleFromInfo(msg.info))
        .then(() => reply({ ok: true }))
        .catch(() => reply({ ok: false }));
      return true;
    }
    case 'ffp:fetch-bg':
      fetchWithPermission(msg.url, msg.as).then(reply);
      return true;
    case 'ffp:identify-rect':
      // From the hover card on a picture: the side panel (open while inspecting) takes it from here.
      if (sender.tab?.id != null) chrome.storage.session.set({ 'identify:pending': { rect: msg.rect, tabId: sender.tab.id, pageUrl: msg.pageUrl, context: Array.isArray(msg.context) ? msg.context.slice(0, 80) : [], at: Date.now() } });
      reply({ ok: true });
      return false;
    case 'ffp:inject':
      // The panel reading a new page by itself: start the dock only where you have not closed it.
      // It reads the page without starting the dock, unless the dock is on in that tab.
      if (msg.auto) {
        ensureInjected(msg.tabId).then(async (st) => {
          if (st.ok && (await tabOn(msg.tabId))) await followInto(msg.tabId);
          reply(st);
        });
        return true;
      }
      toggleInspector(msg.tabId, msg.startInspecting).then(reply);
      return true;
    case 'ffp:inspector-state':
      // You turned the dock on in a page: that page counts as read for Fonts I've seen.
      if (msg.on && sender.tab?.id != null) recordTab(sender.tab.id, sender.tab.url);
      // Turned on again in this tab (from the panel or the dock): it follows you to new pages there again.
      if (msg.on && sender.tab?.id != null) {
        chrome.storage.session.remove(closedKey(sender.tab.id)).catch(() => undefined);
        setTabOn(sender.tab.id, true);
      }
      return false;
    case 'ffp:user-pause':
      if (sender.tab?.id != null) {
        if (msg.paused) chrome.storage.session.set({ [pausedKey(sender.tab.id)]: true }).catch(() => undefined);
        else chrome.storage.session.remove(pausedKey(sender.tab.id)).catch(() => undefined);
      }
      reply({ ok: true });
      return false;
    case 'ffp:tab-paused?':
      if (sender.tab?.id == null) reply({ paused: false });
      else pausedIn(sender.tab.id).then((paused) => reply({ paused }));
      return true;
    case 'ffp:user-off':
      // Only this tab: the dock stays on in your other tabs.
      // Closed, not paused: the next time it opens there, it starts ready to point.
      if (sender.tab?.id != null) {
        setTabOn(sender.tab.id, false);
        chrome.storage.session.set({ [closedKey(sender.tab.id)]: true }).catch(() => undefined);
        chrome.storage.session.remove(pausedKey(sender.tab.id)).catch(() => undefined);
      }
      reply({ ok: true });
      return false;
  }
  void sender;
  return false;
});

async function fetchWithPermission(url: string, as: 'text' | 'base64') {
  const allowed = await chrome.permissions.contains({ origins: ['<all_urls>'] });
  if (!allowed) return { ok: false, error: 'no-permission' };
  try {
    const res = await fetch(url, { credentials: 'omit' });
    if (!res.ok) return { ok: false, error: `The server answered ${res.status}.` };
    if (as === 'text') return { ok: true, text: await res.text() };
    const buf = await res.arrayBuffer();
    if (buf.byteLength > 4 * 1024 * 1024) return { ok: false, error: 'The font file is larger than 4 MB.' };
    return { ok: true, base64: arrayBufferToBase64(buf) };
  } catch {
    return { ok: false, error: 'The file could not be downloaded.' };
  }
}

function safeHost(url: string): string | null {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

chrome.tabs.onRemoved.addListener((tabId) => {
  chrome.storage.session.remove([closedKey(tabId), pausedKey(tabId)]).catch(() => undefined);
});
