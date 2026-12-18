import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState } from 'react';
import { CLASS_LABEL, SOURCE_LABEL, freeSourceOf, licenseBadge, adobeFontsUrl } from '../../shared/catalog';
import { declarationCss } from '../../shared/css';
import { COLLECTION_COLORS, db, saveFont } from '../../shared/db';
import {
  Share08Icon,
  Alert02Icon,
  ArrowDown01Icon,
  ArrowReloadHorizontalIcon,
  ArrowRight01Icon,
  ArrowRight02Icon,
  ArrowUp01Icon,
  ArrowUpRight01Icon,
  Bookmark02Icon,
  Copy01Icon,
  InformationCircleIcon,
  SourceCodeIcon,
  Target02Icon,
  Tick02Icon,
} from '../../shared/icons';
import { sendToExtension, sendToTab } from '../../shared/messages';
import { bestFileUrl, fontId, recordFromUsage } from '../../shared/records';
import { hasAllSitesAccess, requestAllSitesAccess } from '../../shared/settings';
import type { PageFontUsage, Role } from '../../shared/types';
import { CollectionPicker } from '../components/CollectionPicker';
import { MissingNote } from '../components/MissingNote';
import type { Match } from '../../shared/similar';
import { trySwap, undoSwap, useSwaps } from '../lib/google';
import { SendToFigma } from '../components/SendToFigma';
import { FILE_ACCESS_HINT, drawsTextAsPictures } from '../../shared/pageaccess';
import { freeLookalikes, type LookalikeResult } from '../lib/lookalike';
import { Icon } from '../components/Icon';
import { Cap, EmptyState, Gesture, KeyRow, Steps } from '../components/EmptyState';
import { SecLabel } from '../components/Block';
import { Tester, sampleText, type TesterState } from '../components/Tester';
import { copyToClipboard, usePageScan, type TabState, type ToastAction } from '../lib/hooks';
import { usePreviewFamily } from '../lib/preview';
import { analyzeAll } from '../lib/analyze';
import { parseFamilyList } from '../lib/stack';

const ROLE_LABEL: Record<Role, string> = {
  heading: 'Headings',
  body: 'Body',
  button: 'Buttons',
  link: 'Links',
  nav: 'Navigation',
  code: 'Code',
  caption: 'Captions',
};

export function roleSummary(f: PageFontUsage, max = 3): string {
  return Object.entries(f.roles)
    .sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))
    .slice(0, max)
    .map(([r, n]) => `${ROLE_LABEL[r as Role]} ${n}`)
    .join(' · ');
}

/** "Headings, links": what a font is used for, most used first, in a sentence. */
function roleNames(f: PageFontUsage, max = 2): string {
  const names = Object.entries(f.roles)
    .sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))
    .slice(0, max)
    .map(([r]) => ROLE_LABEL[r as Role]);
  return names.map((n, i) => (i ? n.toLowerCase() : n)).join(', ');
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/** True for about 1.6 seconds after `flash()`, for "Copied" ticks. */
function useFlash(): [boolean, () => void] {
  const [on, setOn] = useState(false);
  const t = useRef<number>();
  useEffect(() => () => window.clearTimeout(t.current), []);
  return [
    on,
    () => {
      setOn(true);
      window.clearTimeout(t.current);
      t.current = window.setTimeout(() => setOn(false), 1600);
    },
  ];
}

function useOnline(): boolean {
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(navigator.onLine);
    window.addEventListener('online', on);
    window.addEventListener('offline', on);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', on);
    };
  }, []);
  return online;
}


interface Props {
  tab: TabState;
  tester: TesterState;
  onTester: (t: TesterState) => void;
  onOpen: (usage: PageFontUsage, fontId: string) => void;
  onShare: () => void;
  toast: (m: string, action?: ToastAction) => void;
  /** A font the on-page dock asked to open: its details open once the page's fonts are read. */
  openFamily?: { family: string; at: number } | null;
  onOpenFamilyDone?: () => void;
}

const normName = (s: string) => s.replace(/^['"]|['"]$/g, '').trim().toLowerCase();

export function PageView({ tab, tester, onTester, onOpen, onShare, toast, openFamily, onOpenFamilyDone }: Props) {
  const [fontsOpen, setFontsOpen] = useState(true);
  const [offlineSeen, setOfflineSeen] = useState(false);
  const ready = !!tab.ping;
  const { scan, loading, error, rescan } = usePageScan(tab.tabId, ready, tab.ping?.url, tab.fontsVersion);
  const [canInject, setCanInject] = useState(false);
  const swaps = useSwaps(ready ? tab.tabId : null);
  const online = useOnline();
  const [cssCopied, flashCss] = useFlash();
  const [errCopied, flashErr] = useFlash();
  // Save all shows filled once every font on the page is in the collection named after this site.
  const pageIds = (scan?.fonts ?? []).map((f) => fontId(f.family, f.source));
  const siteName = scan?.host || 'This page';
  // Filled straight away when tapped, even before the library catches up or when
  // more fonts turn up further down the page afterwards.
  // It stays filled until one of the fonts it saved is unsaved again.
  const [justSaved, setJustSaved] = useState<{ site: string; ids: string[]; seen: boolean } | null>(null);
  const inSite = useLiveQuery(async () => {
    if (!pageIds.length || !scan) return [] as string[];
    const cols = (await db.collections.toArray()).filter((c) => c.name === siteName).map((c) => c.id!);
    if (!cols.length) return [] as string[];
    const rows = await db.savedFonts.where('fontId').anyOf(pageIds).toArray();
    return [...new Set(rows.filter((r) => r.collectionIds.some((c) => cols.includes(c))).map((r) => r.fontId))];
  }, [pageIds.join('|'), siteName]) ?? [];
  const savedQuery = pageIds.length > 0 && new Set(pageIds).size <= inSite.length;
  const justAll = !!justSaved && justSaved.site === siteName && justSaved.ids.every((id) => inSite.includes(id));
  useEffect(() => {
    if (!justSaved) return;
    if (justAll && !justSaved.seen) setJustSaved({ ...justSaved, seen: true });
    else if (!justAll && justSaved.seen) setJustSaved(null);
  }, [justAll, justSaved]);
  const allSaved = savedQuery || (!!justSaved && justSaved.site === siteName && (!justSaved.seen || justAll));
  useEffect(() => setJustSaved(null), [siteName]);

  useEffect(() => {
    hasAllSitesAccess().then(setCanInject);
    const on = () => hasAllSitesAccess().then(setCanInject);
    chrome.permissions.onAdded.addListener(on);
    chrome.permissions.onRemoved.addListener(on);
    return () => {
      (chrome.permissions.onAdded as unknown as chrome.events.Event<() => void>).removeListener(on);
      (chrome.permissions.onRemoved as unknown as chrome.events.Event<() => void>).removeListener(on);
    };
  }, [ready]);

  // Read each web font's file in the background to fill in format, foundry and style.
  useEffect(() => {
    if (!scan) return;
    const bases = scan.fonts.filter((f) => f.kind === 'web').map((f) => recordFromUsage(f, bestFileUrl(f, f.sample.fontWeight))).filter((b) => b.fileUrl);
    analyzeAll(bases, tab.tabId);
  }, [scan, tab.tabId]);

  // The dock asked for a font's details: open them when the font is on this page, or stay on the list.
  useEffect(() => {
    if (!openFamily) return;
    if (Date.now() - openFamily.at > 20000) return onOpenFamilyDone?.();
    if (!scan) {
      if (!loading && error) onOpenFamilyDone?.();
      return;
    }
    const want = normName(openFamily.family);
    const f = want ? scan.fonts.find((x) => normName(x.family) === want || normName(x.displayName ?? '') === want) : undefined;
    onOpenFamilyDone?.();
    if (f) onOpen(f, fontId(f.family, f.source));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openFamily, scan, loading, error]);

  // With access to all sites, read the page as soon as you are on it.
  const autoTried = useRef<string | null>(null);
  useEffect(() => {
    // Each new page in the tab gets its own try.
    if (ready) { autoTried.current = null; return; }
    if (!canInject || tab.tabId == null || tab.injectError) return;
    const k = String(tab.tabId);
    if (autoTried.current === k) return;
    autoTried.current = k;
    sendToExtension({ type: 'ffp:inject', tabId: tab.tabId, startInspecting: true, auto: true }).then(() => tab.refresh());
  }, [ready, canInject, tab.tabId, tab.injectError, tab]);

  // No text with a font: offer to read the letters from a picture of the area instead.
  const selectArea = async () => {
    if (tab.tabId == null) return;
    const r = await sendToTab<{ rect: { x: number; y: number; w: number; h: number; dpr: number } | null; shot?: string; inside?: unknown }>(tab.tabId, { type: 'ffp:select-area' }, 120000);
    if (!r) {
      toast('No answer. Reload the page');
      return;
    }
    if (!r.rect) return;
    // The Image tab picks this up and reads the area (already taken when the drag ended).
    await chrome.storage.session.set({ 'identify:pending': { rect: r.rect, shot: r.shot, inside: r.inside, tabId: tab.tabId, pageUrl: tab.ping?.url ?? '', context: [], at: Date.now() } });
  };

  const keysList = (
    <>
      <KeyRow what="See a font"><Gesture text="Point at text" /></KeyRow>
      <KeyRow what="Pin the card"><Cap k="Space" /></KeyRow>
      <KeyRow what="Copy one value"><Gesture text="Click on the card" /></KeyRow>
      <KeyRow what="Copy all as CSS"><Cap k="C" /></KeyRow>
      <KeyRow what="Unpin, then turn off"><Cap k="Esc" /></KeyRow>
      <KeyRow what="Turn on or off"><span className="kbds">{(IS_MAC ? ['Option', 'Shift', 'F'] : ['Alt', 'Shift', 'F']).map((k) => <Cap key={k} k={k} />)}</span></KeyRow>
    </>
  );
  const shot = () => window.dispatchEvent(new CustomEvent('ffp-goto', { detail: 'image' }));

  if (!ready) {
    if (tab.injectError) {
      if (tab.injectError.includes(FILE_ACCESS_HINT)) {
        return (
          <EmptyState
            drawing="file"
            title="Allow access to files"
            actions={<button className="btn" onClick={() => chrome.tabs.create({ url: `chrome://extensions/?id=${chrome.runtime.id}` })}>Open extension settings</button>}
            listTitle="How to turn it on"
            list={<Steps items={['Click Open extension settings', <>Turn on “{FILE_ACCESS_HINT}”</>, 'Come back and reload this page']} />}
          >
            <p>This page is a file on your computer.<br />Turn on file access to read it.</p>
          </EmptyState>
        );
      }
      const blocked = /does not let|blocks every extension/i.test(tab.injectError);
      return (
        <EmptyState
          title={blocked ? "Can't read Chrome pages" : "Can't read this page"}
          actions={<button className="btn" onClick={shot}>Use a screenshot</button>}
          list={keysList}
        >
          <p>{blocked ? <>Chrome blocks extensions on its own pages.<br />Try a screenshot instead.</> : tab.injectError}</p>
        </EmptyState>
      );
    }
    if (canInject) return <Loading host={null} />;
    return (
      <EmptyState
        drawing="hover"
        title="No page read yet"
        list={keysList}
        actions={
          <button
            className="btn"
            onClick={async () => {
              if (!(await requestAllSitesAccess())) return;
              if (tab.tabId != null) await sendToExtension({ type: 'ffp:inject', tabId: tab.tabId, startInspecting: true });
              tab.refresh();
            }}
          >
            Allow every site
          </button>
        }
      >
        <p className="presskeys">
          Press <span className="kbds">{(IS_MAC ? ['Option', 'Shift', 'F'] : ['Alt', 'Shift', 'F']).map((k) => <Cap key={k} k={k} />)}</span> to read this page. Allow every site to keep it on as you browse.
        </p>
      </EmptyState>
    );
  }

  if (tab.ping?.pdf) {
    return (
      <EmptyState
        drawing="pdf"
        title="Can't read PDFs"
        actions={<button className="btn" onClick={selectArea}>Select an area</button>}
        listTitle="Two ways to find the fonts"
        list={<Steps items={['Select an area around the text', 'Or paste a screenshot in the Image tab']} />}
      >
        <p>Chrome's PDF viewer blocks extensions. You<br />can still find a font from the text itself.</p>
      </EmptyState>
    );
  }

  const host = tab.ping!.host || tab.ping!.title;

  if (loading && !scan) return <Loading host={host} />;

  if (!online && !offlineSeen) {
    return (
      <EmptyState drawing="offline" title="You're offline" actions={<button className="btn" onClick={() => setOfflineSeen(true)}>Show the fonts</button>}>
        <p>The fonts on this page still show. Some extras come back when you reconnect.</p>
      </EmptyState>
    );
  }

  if (error && !scan) {
    return (
      <EmptyState
        title="Couldn't finish reading"
        actions={
          <>
            <button className="btn primary" onClick={rescan} disabled={loading}><Icon icon={ArrowReloadHorizontalIcon} size={16} />{loading ? 'Reading…' : 'Try again'}</button>
            <button
              className="btn"
              onClick={async () => {
                if (await copyToClipboard(`${error}\n${tab.ping?.url ?? ''}`)) {
                  flashErr();
                  toast('Copied the error details');
                }
              }}
            >
              <Icon icon={errCopied ? Tick02Icon : Copy01Icon} size={16} />{errCopied ? 'Copied' : 'Copy details'}
            </button>
          </>
        }
        listTitle="If it keeps happening"
        list={<Steps items={['Reload the page', 'Click Try again', 'Copy the details and send them to us']} />}
      >
        <p>Something on the page stopped it partway. Trying again usually works.</p>
      </EmptyState>
    );
  }

  const toggle = async () => {
    if (tab.tabId == null) return;
    // Off pauses pointing and keeps the dock on the page; on resumes (or starts it).
    if (tab.inspecting) await sendToTab(tab.tabId, { type: 'ffp:pause', paused: true });
    else await sendToTab(tab.tabId, { type: 'ffp:inspect', on: true });
    tab.refresh();
  };

  const copyAll = async () => {
    if (!scan) return;
    const css = scan.fonts
      .map((f) => `/* ${f.family} · ${roleSummary(f, 2)} */\n${declarationCss(parseFamilyList(f.declaredStacks[0] ?? f.family), f.sample, f.family)}`)
      .join('\n\n');
    if (await copyToClipboard(css)) {
      flashCss();
      toast('Copied CSS for all fonts');
    }
  };

  // Save all: every font on the page goes to the library, in a new collection named
  // after the site. Undo takes back the collection and the fonts it newly saved.
  const saveAll = async () => {
    if (!scan?.fonts.length) return;
    // Tapping the filled bookmark unsaves: the page's fonts leave the site's collection,
    // and the ones in no other collection leave your library.
    if (allSaved) {
      setJustSaved(null);
      const cols = await db.collections.filter((c) => c.name === siteName).toArray();
      const colIds = cols.map((c) => c.id!);
      const rows = await db.savedFonts.where('fontId').anyOf(pageIds).toArray();
      for (const row of rows) {
        const left = row.collectionIds.filter((c) => !colIds.includes(c));
        if (left.length) await db.savedFonts.update(row.id!, { collectionIds: left });
        else await db.savedFonts.delete(row.id!);
      }
      const emptied: typeof cols = [];
      for (const c of cols) if (!(await db.savedFonts.where('collectionIds').equals(c.id!).count())) emptied.push(c);
      await db.collections.bulkDelete(emptied.map((c) => c.id!));
      toast(`Removed ${plural(scan.fonts.length, 'font')} from “${scan.host}”`, {
        label: 'Undo',
        run: async () => {
          await db.collections.bulkPut(emptied);
          await db.savedFonts.bulkPut(rows);
        },
      });
      return;
    }
    const n = await db.collections.count();
    setJustSaved({ site: siteName, ids: [...new Set(pageIds)], seen: false });
    const colId = await db.collections.add({ name: siteName, color: COLLECTION_COLORS[n % COLLECTION_COLORS.length], createdAt: Date.now() });
    const fresh: number[] = [];
    for (const f of scan.fonts) {
      const rec = recordFromUsage(f, bestFileUrl(f, f.sample.fontWeight));
      const had = await db.savedFonts.where('fontId').equals(rec.id).first();
      const row = await saveFont(rec, scan.host, f.sample, colId);
      if (!had && row.id != null) fresh.push(row.id);
    }
    toast(`Saved ${plural(scan.fonts.length, 'font')} to “${scan.host}”`, {
      label: 'Undo',
      run: async () => {
        setJustSaved(null);
        await db.savedFonts.bulkDelete(fresh);
        for (const row of await db.savedFonts.where('collectionIds').equals(colId).toArray()) {
          await db.savedFonts.update(row.id!, { collectionIds: row.collectionIds.filter((c) => c !== colId) });
        }
        await db.collections.delete(colId);
      },
    });
  };

  const noFonts = !!scan && !scan.fonts.length;
  const asPictures = drawsTextAsPictures(scan?.url);

  return (
    <>
      <section className="section pstatus" aria-label="This page">
        <div className="st1">
          <span className={`pdot${tab.inspecting ? ' live' : ''}`} aria-hidden="true" />
          <span className="who">
            <span className="cap">{tab.inspecting ? 'Inspecting website' : 'Paused'}</span>
            <b title={host}>{host}</b>
          </span>
          {scan && <span className="count cpill">{plural(scan.fonts.length, 'font')}</span>}
          <button className="switch" role="switch" aria-checked={tab.inspecting} aria-label="Hover to inspect" onClick={toggle} />
        </div>
        {scan && !noFonts && (
          <div className="st2">
            <SendToFigma scan={scan} tabId={tab.tabId} toast={toast} label="Copy for Figma" className="btn figmabtn" primary />
            <span className="igrp">
            <button className="iconbtn sm tip" data-tip={cssCopied ? 'Copied' : 'Copy all CSS'} aria-label={cssCopied ? 'Copied' : 'Copy all CSS'} onClick={copyAll}>
              <Icon icon={cssCopied ? Tick02Icon : SourceCodeIcon} size={17} />
            </button>
            <button className="iconbtn sm tip" aria-pressed={allSaved} data-tip={allSaved ? 'Saved. Tap to unsave' : 'Save all'} aria-label={allSaved ? `Unsave all ${plural(scan.fonts.length, 'font')}` : `Save all ${plural(scan.fonts.length, 'font')}`} onClick={saveAll}>
              <Icon icon={Bookmark02Icon} size={17} filled={allSaved} />
            </button>
            <button className="iconbtn sm tip" data-tip="Share card" aria-label="Share card" onClick={onShare}>
              <Icon icon={Share08Icon} size={17} />
            </button>
            <button className={`iconbtn sm tip${loading ? ' spinning' : ''}`} data-tip={loading ? 'Reading…' : 'Scan again'} aria-label={loading ? 'Reading the page' : 'Scan again'} onClick={rescan} disabled={loading}>
              <Icon icon={ArrowReloadHorizontalIcon} size={17} />
            </button>
            </span>
          </div>
        )}
      </section>


      {error && <div className="pnote warn"><Icon icon={Alert02Icon} size={16} /><span>{error}</span></div>}

      {noFonts ? (
        <EmptyState
          title="No fonts on this page"
          actions={
            <>
              <button className="btn primary" onClick={selectArea}>Select an area</button>
              <button className="btn" onClick={rescan} disabled={loading}>{loading ? 'Reading…' : 'Check again'}</button>
            </>
          }
        >
          <p>The words here are part of pictures. Select an area to read the font from the picture.</p>
        </EmptyState>
      ) : (
        <Tester value={tester} onChange={onTester} />
      )}

      {scan && <MakeItFree fonts={scan.fonts} tabId={tab.tabId} swaps={swaps} toast={toast} />}

      {!!scan?.notLoaded.length && <NotLoaded items={scan.notLoaded} />}

      {!!scan?.fonts.length && (
        <SecLabel title="Fonts on this page" info="Every font this page uses for text, in the order it appears. Click a card for the details." open={fontsOpen} onToggle={() => setFontsOpen(!fontsOpen)} count={plural(scan.fonts.length, 'font')} />
      )}

      {!!scan?.fonts.length && fontsOpen && (
        <div className="pcards">
          {scan.fonts.map((f, i) => (
            <FontCard key={f.key} index={i} f={f} tester={tester} tabId={tab.tabId} host={scan.host} swappedTo={swaps[f.key] ?? null} onOpen={onOpen} toast={toast} />
          ))}
        </div>
      )}

      {asPictures && (
        <div className="pnote">
          <Icon icon={InformationCircleIcon} size={16} />
          <span>{asPictures} The fonts listed here are the app's own interface, not your document. To identify a font in the document, use Select an area in the Image tab.</span>
        </div>
      )}

      {(!!scan?.pictureText?.count || !!scan?.iconFonts?.length) && (
        <div className="pnote">
          <Icon icon={InformationCircleIcon} size={16} />
          <span>{notListedNote(scan.pictureText?.count ? scan.pictureText.examples : null, scan.iconFonts ?? [])}</span>
        </div>
      )}

      {scan?.truncated && (
        <div className="pnote">
          <Icon icon={InformationCircleIcon} size={16} />
          <span>This page is very large. The first 6,000 text elements were checked.</span>
        </div>
      )}
    </>
  );
}

/** Reading the page: the page drawing and a short line. */
function Loading(_: { host: string | null }) {
  return (
    <EmptyState title="Reading this page" busy>
      <p>Finding every font on this page.<br />This takes a few seconds.</p>
    </EmptyState>
  );
}

/** "2 fonts did not load": one row that opens to say which, and what shows instead. */
function NotLoaded({ items }: { items: { family: string; reason: string; fellBackTo: string; count: number }[] }) {
  const [open, setOpen] = useState(false);
  return (
    <section className={`notloaded${open ? ' open' : ''}`}>
      <button className="nlhead" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon icon={Alert02Icon} size={16} />
        <span className="grow">
          <b>{items.length === 1 ? '1 font did not load' : `${items.length} fonts did not load`}</b>
          <span className="sub">Other fonts show instead</span>
        </span>
        <span className="chev"><Icon icon={ArrowDown01Icon} size={16} /></span>
      </button>
      {open && (
        <ul className="nllist">
          {items.map((n) => (
            <li key={n.family}>
              <b>{n.family}</b>
              <span>
                {n.reason === 'failed'
                  ? 'A web font in the CSS, but it did not load.'
                  : 'In the CSS, but this page does not load it and it is not installed on this computer.'}{' '}
                {n.fellBackTo} shows instead on {plural(n.count, 'element')}.
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function FontCard({ f, index, tester, tabId, host, swappedTo, onOpen, toast }: { f: PageFontUsage; index: number; tester: TesterState; tabId: number | null; host: string; swappedTo: string | null; onOpen: Props['onOpen']; toast: (m: string) => void }) {
  const id = fontId(f.family, f.source);
  const saved = useLiveQuery(() => db.savedFonts.where('fontId').equals(id).first(), [id]);
  const record = useLiveQuery(() => db.fonts.get(id), [id]);
  // The stored record knows more once the font file has been read.
  const classification = record?.parsed ? record.classification : f.classification;
  const catalogFamily = record?.catalogFamily !== undefined ? record.catalogFamily : f.catalogFamily;
  const name = record?.displayName ?? f.displayName ?? f.family;
  const preview = usePreviewFamily(f, tabId);
  const badge = licenseBadge(record?.licenseType ?? f.licenseType);
  const text = sampleText(tester, name);
  const where = catalogFamily ? (f.source === 'google' ? 'Google Fonts' : `${SOURCE_LABEL[f.source]} · on Google Fonts`) : SOURCE_LABEL[f.source];
  const [cssCopied, flashCss] = useFlash();

  const copyCss = async () => {
    if (await copyToClipboard(declarationCss(parseFamilyList(f.declaredStacks[0] ?? f.family), f.sample, f.family))) {
      flashCss();
      toast(`Copied CSS for ${name}`);
    }
  };
  const [picking, setPicking] = useState(false);
  // Save and unsave. Right after saving, the collections appear so the font
  // can go straight into one; clicking Saved removes it from the library.
  const save = async () => {
    if (saved?.id != null) {
      await db.savedFonts.delete(saved.id);
      setPicking(false);
      toast(`Removed ${name}`);
      return;
    }
    await saveFont(recordFromUsage(f, bestFileUrl(f, f.sample.fontWeight)), host, f.sample);
    toast(`Saved ${name}`);
    setPicking(true);
  };
  const [outlined, setOutlined] = useState(false);
  const outlineTimer = useRef<number>();
  // Only one font is outlined at a time; other cards switch back to "Show on page".
  useEffect(() => {
    const on = (e: Event) => {
      if ((e as CustomEvent<string | null>).detail !== f.key) setOutlined(false);
    };
    window.addEventListener('ffp-outline', on);
    return () => window.removeEventListener('ffp-outline', on);
  }, [f.key]);
  const show = async () => {
    if (tabId == null) return;
    const r = await sendToTab<{ shown: number; hidden: number; cleared?: boolean }>(tabId, { type: 'ffp:highlight', key: f.key, label: name }, 15000);
    window.clearTimeout(outlineTimer.current);
    setOutlined(!!r?.shown);
    // The outlines fade on the page after 6 seconds; match that here.
    if (r?.shown) outlineTimer.current = window.setTimeout(() => setOutlined(false), 6000);
    window.dispatchEvent(new CustomEvent('ffp-outline', { detail: r?.shown ? f.key : null }));
    if (r && !r.shown && !r.cleared) toast(r.hidden ? `${name} is in a hidden part of the page right now` : f.laterOnPage ? `${name} didn't show up further down the page` : `${name} is not on the page any more`);
  };


  return (
    <article className={`fcard pcard fc${tester.invert ? ' invert' : ''}`}>
      <div className="fcard-head">
        <span className="idx">{String(index + 1).padStart(2, '0')}</span>
        <span className="fname">{name}</span>
        <span className={`lic ${badge.text === 'System' ? 'system' : badge.tone}`}><i />{badge.text}</span>
        <span className="grow" />
        <span className="ptools">
          <button className="iconbtn sm tip" aria-pressed={outlined} data-tip={outlined ? 'Hide outlines' : 'Show on page'} aria-label={outlined ? 'Hide outlines' : `Show ${name} on the page`} onClick={show}>
            <Icon icon={Target02Icon} size={16} />
          </button>
          <button className="iconbtn sm tip" data-tip={cssCopied ? 'Copied' : 'Copy CSS'} aria-label={cssCopied ? 'Copied' : `Copy CSS for ${name}`} onClick={copyCss}>
            <Icon icon={cssCopied ? Tick02Icon : SourceCodeIcon} size={17} />
          </button>
          <button className="iconbtn sm tip" aria-pressed={!!saved} aria-expanded={picking} data-tip={saved ? 'Saved' : 'Save'} aria-label={saved ? `Saved. Click to remove ${name} from your library` : `Save ${name} to your library`} onClick={save}>
            <Icon icon={Bookmark02Icon} size={17} filled={!!saved} />
          </button>
        </span>
      </div>
      <div
        dir="auto"
        className={`specimen clamp${tester.align === 'center' ? ' center' : ''}`}
        style={{ fontFamily: preview.css, fontSize: tester.size, fontWeight: Number(f.sample.fontWeight) || 400, fontStyle: f.sample.fontStyle }}
        title={preview.failed ? 'The font file could not be loaded here, so a fallback is shown.' : undefined}
        onClick={() => onOpen(f, id)}
      >
        {text}
      </div>
      {f.kind !== 'generic' && <MissingNote css={preview.css} text={text} ready={preview.ready && !preview.failed} tester={tester} name={name} />}
      {swappedTo && tabId != null && (
        <div className="swapnote">
          <span>Showing <b>{swappedTo}</b> on the page instead</span>
          <button className="linkbtn" onClick={() => undoSwap(tabId, f.key)}>Undo</button>
        </div>
      )}
      {f.source === 'adobe' && !catalogFamily && (
        <div className="fcard-links">
          <a className="btn sm" href={adobeFontsUrl(name)} target="_blank" rel="noreferrer">Find it on Adobe Fonts <Icon icon={ArrowUpRight01Icon} size={14} /></a>
        </div>
      )}
      <div className="fmeta">
        <span className="grow">
          <span title={`Used for ${roleSummary(f, 7) || 'text'} · ${where}`}>{[CLASS_LABEL[classification], roleNames(f) || 'Text', f.laterOnPage ? 'Further down the page' : plural(f.elementCount, 'element'), !f.laterOnPage && f.hiddenCount >= f.elementCount ? 'Hidden right now' : null].filter(Boolean).join(' · ')}</span>
        </span>
        <button className="go btn-details" aria-label={`Details for ${name}`} onClick={() => onOpen(f, id)}>
          Details<Icon icon={ArrowRight01Icon} size={14} />
        </button>
      </div>
      {picking && saved?.id != null && (
        <div className="cardpicker">
          <div className="cphead"><b>Add to collection</b><CollectionPicker savedId={saved.id} /></div>
          <button className={`cpdone${saved.collectionIds?.length ? ' on' : ''}`} onClick={() => setPicking(false)}>Done</button>
        </div>
      )}
    </article>
  );
}

const IS_MAC = /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);


/**
 * Swap paid or unknown-licence web fonts for their closest free Google Fonts
 * match, live on the page, to preview the site with free fonts.
 */
function MakeItFree({ fonts, tabId, swaps, toast }: { fonts: PageFontUsage[]; tabId: number | null; swaps: Record<string, string>; toast: (m: string) => void }) {
  const candidates = fonts.filter((f) => f.kind === 'web' && !f.catalogFamily);
  const ids = candidates.map((f) => fontId(f.family, f.source));
  const records = useLiveQuery(() => db.fonts.bulkGet(ids), [ids.join('|')]) ?? [];
  const [busy, setBusy] = useState(false);
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState(true);
  // Closest free fonts, from the same calculation as Similar fonts and Send to Figma.
  const [found, setFound] = useState<Record<string, LookalikeResult | null | 'pending'>>({});
  const rows = candidates
    .map((f, i) => {
      const r = records[i];
      const lic = r?.licenseType ?? f.licenseType;
      if (lic !== 'commercial' && lic !== 'unknown') return null;
      if (r?.catalogFamily) return null;
      const res = found[f.key];
      const match: Match | null = res && res !== 'pending' ? res.matches[0] ?? null : null;
      const state: 'ok' | 'measuring' | 'failed' = match ? 'ok' : res === undefined || res === 'pending' ? 'measuring' : 'failed';
      return { f, id: ids[i], name: r?.displayName ?? f.displayName ?? f.family, lic, match, x: res && res !== 'pending' ? res.x : null, state };
    })
    .filter((x): x is NonNullable<typeof x> => !!x);
  const toFind = rows.filter((r) => found[r.f.key] === undefined);
  useEffect(() => {
    if (tabId == null || !toFind.length) return;
    setFound((m) => ({ ...m, ...Object.fromEntries(toFind.map((r) => [r.f.key, 'pending' as const])) }));
    for (const { f, id } of toFind) {
      freeLookalikes({ fontId: id, family: f.family, catalogFamily: null, files: f.files, kind: f.kind, classification: f.classification, weight: f.sample.fontWeight, style: f.sample.fontStyle, onPage: true }, tabId).then((res) => setFound((m) => ({ ...m, [f.key]: res })));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabId, toFind.map((r) => r.f.key).join('|')]);
  if (!rows.length || tabId == null) return null;
  const anySwapped = rows.some((r) => swaps[r.f.key]);
  const swapAll = async () => {
    setBusy(true);
    let n = 0;
    for (const r of rows) {
      if (!r.match) continue;
      try {
        await trySwap(tabId, r.f.key, r.match.family, r.x);
        n++;
      } catch {
        /* keep going */
      }
    }
    setBusy(false);
    toast(n ? `Showing ${n} free ${n === 1 ? 'font' : 'fonts'}` : 'Could not swap these fonts');
  };
  return (
    <div className="secgroup">
    <SecLabel title="Make it free" info="Preview this page with free fonts that look closest to the commercial ones. Only you see the change." open={open} onToggle={() => setOpen(!open)} />
    {open && (
    <section className="section mif" aria-label="Make it free">
      <p className="info">
        {rows.length === 1 ? 'One font here is' : `${rows.length} fonts here are`} commercial or have an unknown licence. Preview the page with the closest free fonts from Google Fonts and Fontshare instead.
      </p>
      <ul className="mflist">
        {(all ? rows : rows.slice(0, 5)).map((r) => {
          const src = r.match ? freeSourceOf(r.match.family) : null;
          return (
            <li key={r.f.key}>
              <span className="from">{r.name}</span>
              <span className="to" role="img" aria-label="to"><Icon icon={ArrowRight02Icon} size={16} /></span>
              <span className="dest">
                {r.match && src ? (
                  <>
                    <span title={`Free on ${src.site} · ${src.licence}`}>
                      <b>{r.match.family}</b>
                      <span className="pct">{r.match.score}%</span>
                    </span>
                  </>
                ) : r.state === 'measuring' ? (
                  <span className="far">Measuring…</span>
                ) : (
                  <span className="far" title="The font file could not be read and the page could not draw its letters for measuring.">Could not be measured</span>
                )}
              </span>
            </li>
          );
        })}
      </ul>
      {rows.length > 5 && (
        <button className="btn sm showall" aria-expanded={all} onClick={() => setAll(!all)}>
          <Icon icon={all ? ArrowUp01Icon : ArrowDown01Icon} size={14} />
          {all ? 'Show fewer' : `Show all ${rows.length}`}
        </button>
      )}
      <div className="mifacts">
        <button className="btn primary" onClick={swapAll} disabled={busy || !rows.some((r) => r.match)}>{busy ? 'Loading fonts…' : anySwapped ? 'Swap again' : 'Swap all on the page'}</button>
        {anySwapped && <button className="btn" onClick={() => undoSwap(tabId, null)}>Undo all</button>}
      </div>
      <small>The same matches as each font's Similar fonts. Nothing changes on the real site, and reloading the page undoes it.</small>
    </section>
    )}
    </div>
  );
}

/** One short note for text the list leaves out: pictures of text and icon fonts. */
function notListedNote(examples: string[] | null, icons: string[]): string {
  const iconPart = icons.length ? `the icon ${icons.length === 1 ? 'font' : 'fonts'} ${icons.join(', ')}` : '';
  if (!examples) return `${iconPart.charAt(0).toUpperCase()}${iconPart.slice(1)} ${icons.length === 1 ? "isn't" : "aren't"} listed because ${icons.length === 1 ? 'it draws' : 'they draw'} symbols, not text.`;
  const pics = examples.length ? `Pictures of text, like ${examples.slice(0, 2).map((e) => `"${e}"`).join(' and ')},` : 'Pictures of text';
  return `${pics}${iconPart ? ` and ${iconPart}` : ''} aren't listed. Hover a picture and click Identify this picture to find its font.`;
}
