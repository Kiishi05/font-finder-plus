import { recordSeen } from '../../shared/seen';
import { useCallback, useEffect, useRef, useState } from 'react';
import { sendToTab, type PingReply, type ScanReply, type ToExtension } from '../../shared/messages';
import { DEFAULT_SETTINGS, getSettings, onSettingsChanged, setSettings, type Settings } from '../../shared/settings';
import type { ElementFontInfo, PageScan, SystemScan } from '../../shared/types';

export interface TabState {
  tabId: number | null;
  ping: PingReply | null;
  injectError: string | null;
  inspecting: boolean;
  pinned: ElementFontInfo | null;
  /** Goes up when the page starts using new fonts (lazy loading), so the scan refreshes. */
  fontsVersion: number;
  refresh: () => void;
}

/** Follows the active tab of this window and whether our script is running in it. */
export function useActiveTab(): TabState {
  const [tabId, setTabId] = useState<number | null>(null);
  const [ping, setPing] = useState<PingReply | null>(null);
  const [injectError, setInjectError] = useState<string | null>(null);
  const [inspecting, setInspecting] = useState(false);
  const [pinned, setPinned] = useState<ElementFontInfo | null>(null);
  const [fontsVersion, setFontsVersion] = useState(0);
  const tabRef = useRef<number | null>(null);

  const check = useCallback(async (id: number | null) => {
    if (id == null) return;
    const p = await sendToTab<PingReply>(id, { type: 'ffp:ping' }, 800);
    if (tabRef.current !== id) return;
    setPing(p);
    setInspecting(!!p?.inspecting);
    const key = `injectError:${id}`;
    const st = await chrome.storage.session.get(key).catch(() => ({} as Record<string, string>));
    setInjectError(p ? null : (st[key] as string | undefined) ?? null);
  }, []);

  const follow = useCallback(async () => {
    // ?tab=<id> pins the panel to one tab. Used by the automated tests, which
    // open the panel as a normal page.
    const forced = Number(new URLSearchParams(location.search).get('tab'));
    const [tab] = forced ? [{ id: forced }] : await chrome.tabs.query({ active: true, currentWindow: true });
    const id = tab?.id ?? null;
    const prev = tabRef.current;
    tabRef.current = id;
    setTabId(id);
    setPinned(null);
    // Switching tabs moves the dock (off in the tab you left, on in the tab you
    // opened): the background worker does that, panel open or not.
    void prev;
    check(id);
  }, [check]);

  useEffect(() => {
    follow();
    const onActivated = () => follow();
    const onUpdated = (id: number, info: chrome.tabs.TabChangeInfo) => {
      if (id !== tabRef.current) return;
      if (info.status === 'loading') {
        setPing(null);
        setInspecting(false);
        setPinned(null);
      }
      // A new page loaded in this tab. The background worker starts the dock on it
      // when Chrome allows; the panel then hears from the page.
      // The page script may still be starting: ask again shortly until it answers.
      if (info.status === 'complete') {
        check(id);
        for (const ms of [250, 600, 1200, 2500]) setTimeout(() => { if (tabRef.current === id) check(id); }, ms);
      }
    };
    const onMsg = (msg: ToExtension, sender: chrome.runtime.MessageSender) => {
      if (sender.tab?.id !== tabRef.current) return;
      if (msg.type === 'ffp:inspector-state') {
        setInspecting(msg.on);
        check(tabRef.current);
      }
      if (msg.type === 'ffp:pinned') setPinned(msg.info);
      if (msg.type === 'ffp:page-changed') check(tabRef.current);
      if (msg.type === 'ffp:fonts-changed') setFontsVersion((v) => v + 1);
    };
    const onSession = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'session' && tabRef.current != null && changes[`injectError:${tabRef.current}`]) check(tabRef.current);
    };
    chrome.tabs.onActivated.addListener(onActivated);
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.runtime.onMessage.addListener(onMsg);
    chrome.storage.onChanged.addListener(onSession);
    return () => {
      chrome.tabs.onActivated.removeListener(onActivated);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.runtime.onMessage.removeListener(onMsg);
      chrome.storage.onChanged.removeListener(onSession);
    };
  }, [follow, check]);

  return { tabId, ping, injectError, inspecting, pinned, fontsVersion, refresh: () => check(tabRef.current) };
}

// One scan per tab and address, shared by the Page and System tabs.
const scanCache = new Map<string, PageScan>();
// One read per page at a time: the Page tab and Fonts I've seen share it.
const inflight = new Map<string, Promise<ScanReply | null>>();
function scanOnce(tabId: number, key: string): Promise<ScanReply | null> {
  let p = inflight.get(key);
  if (!p) {
    p = sendToTab<ScanReply>(tabId, { type: 'ffp:scan' }, 30000).finally(() => inflight.delete(key));
    inflight.set(key, p);
  }
  return p;
}

/**
 * Fonts I've seen: read the page you are on as soon as Fynder can
 * reach it, whichever view the panel shows, and keep its fonts.
 */
export function useRecordCurrentPage(tabId: number | null, url: string | undefined, reachable: boolean, enabled: boolean) {
  useEffect(() => {
    if (tabId == null || !url || !reachable || !enabled) return;
    const key = `${tabId}|${url}|0`;
    const cached = scanCache.get(key);
    if (cached) {
      recordSeen(cached).catch(() => undefined);
      return;
    }
    scanOnce(tabId, key).then((r) => {
      if (!r?.ok) return;
      scanCache.set(key, r.scan);
      remember(tabId, r.scan);
      recordSeen(r.scan).catch(() => undefined);
    });
  }, [tabId, url, reachable, enabled]);
}
const systemCache = new Map<string, SystemScan>();

/** Keep each tab's latest scan for this browser session, for Compare. */
function remember(tabId: number, scan: PageScan, system?: SystemScan) {
  const key = `compare:${tabId}`;
  chrome.storage.session.get(key).then((st) => {
    const prev = (st[key] as { system?: SystemScan } | undefined) ?? {};
    chrome.storage.session.set({ [key]: { scan, system: system ?? prev.system ?? null, savedAt: Date.now() } }).catch(() => undefined);
  });
}

export function usePageScan(tabId: number | null, ready: boolean, url: string | undefined, version = 0) {
  const cacheKey = `${tabId}|${url}|${version}`;
  const [scan, setScan] = useState<PageScan | null>(() => scanCache.get(cacheKey) ?? null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(async () => {
    if (tabId == null || !ready) return;
    setLoading(true);
    setError(null);
    const r = version ? await sendToTab<ScanReply>(tabId, { type: 'ffp:scan' }, 30000) : await scanOnce(tabId, `${tabId}|${url}|0`);
    setLoading(false);
    if (!r) setError('No answer. Reload the page');
    else if (!r.ok) setError(r.error);
    else {
      scanCache.set(`${tabId}|${url}|${version}`, r.scan);
      remember(tabId, r.scan);
      setScan(r.scan);
      // Fonts I've seen (only when turned on, and not paused for this site).
      recordSeen(r.scan).catch(() => undefined);
    }
  }, [tabId, ready, url, version]);

  useEffect(() => {
    const cached = scanCache.get(cacheKey);
    // Keep showing the last scan of the same page while a refresh runs.
    if (cached) {
      setScan(cached);
      // Seen again (Fonts I've seen counts it once per hour per page).
      recordSeen(cached).catch(() => undefined);
    }
    else if (!version) setScan(null);
    if (ready && !cached) run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run, ready, cacheKey]);

  return { scan, loading, error, rescan: run };
}

export function useSystemScan(tabId: number | null, ready: boolean, url: string | undefined, scan: PageScan | null, version = 0) {
  const cacheKey = `${tabId}|${url}|${version}`;
  const [system, setSystem] = useState<SystemScan | null>(() => systemCache.get(cacheKey) ?? null);
  const shownFor = useRef<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async () => {
    if (tabId == null || !ready) return;
    setLoading(true);
    setError(null);
    const r = await sendToTab<{ ok: boolean; system?: SystemScan; error?: string }>(tabId, { type: 'ffp:system' }, 30000);
    setLoading(false);
    if (!r) setError('No answer. Reload the page');
    else if (!r.ok || !r.system) setError(r.error ?? 'Could not read the page.');
    else {
      systemCache.set(`${tabId}|${url}|${version}`, r.system);
      if (scan) remember(tabId, scan, r.system);
      setSystem(r.system);
    }
  }, [tabId, ready, url, scan, version]);
  useEffect(() => {
    const cached = systemCache.get(cacheKey);
    // Keep showing the last result for the same page while a refresh runs, so the
    // view (and what is open in it, and where it is scrolled) stays put.
    const page = `${tabId}|${url}`;
    if (cached) setSystem(cached);
    else if (shownFor.current !== page) setSystem(null);
    shownFor.current = page;
    if (ready && !cached && scan) run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, cacheKey, !!scan]);
  return { system, loading, error, rerun: run };
}

export function useSettings(): [Settings, (p: Partial<Settings>) => void] {
  const [s, setS] = useState<Settings>(DEFAULT_SETTINGS);
  useEffect(() => {
    getSettings().then(setS);
    return onSettingsChanged((patch) => setS((prev) => ({ ...prev, ...patch })));
  }, []);
  const update = useCallback((p: Partial<Settings>) => {
    setS((prev) => ({ ...prev, ...p }));
    setSettings(p);
  }, []);
  return [s, update];
}

export interface ToastAction { label: string; run: () => void }
export interface ToastMsg { text: string; action?: ToastAction }
/** A short message at the bottom. With an action (like Undo) it stays 5 seconds. */
export function useToast(): [ToastMsg | null, (msg: string, action?: ToastAction) => void, () => void] {
  const [msg, setMsg] = useState<ToastMsg | null>(null);
  const timer = useRef<number>();
  const show = useCallback((text: string, action?: ToastAction) => {
    setMsg({ text, action });
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setMsg(null), action ? 5000 : 1600);
  }, []);
  const hide = useCallback(() => { window.clearTimeout(timer.current); setMsg(null); }, []);
  return [msg, show, hide];
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}
