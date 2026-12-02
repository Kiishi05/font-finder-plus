import { useLiveQuery } from 'dexie-react-hooks';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { googleFamily, licenseBadge } from '../../shared/catalog';
import { db, saveFont } from '../../shared/db';
import { SaveFontButton } from '../components/SaveFontButton';
import { ensureRecord, pageFontFiles } from '../lib/imagefonts';
import { knownFont } from '../../shared/licences';
import { findFontNames, namesFromContext } from '../lib/fontnames';
import { splitSamples } from '../lib/segments';
import { AllFonts, Lic, WhereToGet, blocksFor, cutOut, type BlockSummary } from './identify/AllFonts';
import { imageVerdict } from '../../shared/imagerank';
import {
  Alert02Icon,
  ArrowDown01Icon,
  ArrowRight01Icon,
  ContrastIcon,
  Delete02Icon,
  ImageNotFound01Icon,
  ImageUploadIcon,
  InformationCircleIcon,
  PerspectiveIcon,
  RotateClockwiseIcon,
  ScanImageIcon,
  Target02Icon,
  Tick02Icon,
  ImgCloseIcon,
  ImgCropIcon,
  ImgFileIcon,
  ImgResetIcon,
  ImgStraightenIcon,
  ImgSunIcon,
} from '../../shared/icons';
import { sendToTab } from '../../shared/messages';
import type { ImageJob, LicenseType, PageFontUsage, PageScan } from '../../shared/types';
import { bestFileUrl, fontId, recordFromUsage } from '../../shared/records';
import { usePreviewFamily } from '../lib/preview';
import { Icon } from '../components/Icon';
import { Block } from '../components/Block';
import { BarSlider } from '../components/BarSlider';
import { canvasBlob } from '../lib/cards';
import { trySwap, undoSwap, useGoogleFontReady, useSwaps } from '../lib/google';
import { heicToCanvas, isHeic } from '../lib/heic';
import { NO_EDIT, cutGlyphs, finish, geometry, letterTiles, looksInverted, type Edit } from '../lib/imageprep';
import { INDEX_COUNT, matchGlyphs, type ImageMatch } from '../lib/matcher';
import { useMissing } from '../lib/missing';
import { recognize, type OcrLine } from '../lib/ocr';
import { usePageScan, type TabState } from '../lib/hooks';
import { useIvar } from '../lib/ivariant';

/** A request from the right-click menu (an image's address) or the hover card (a picture's area). */
export interface IdentifyRequest {
  srcUrl?: string;
  rect?: { x: number; y: number; w: number; h: number; dpr: number };
  tabId: number;
  pageUrl: string;
  /** Alt text and the post around the picture (from the hover card). */
  context?: string[];
}

interface Props {
  tab: TabState;
  pending: IdentifyRequest | null;
  onPendingUsed: () => void;
  onOpenFont: (usage: PageFontUsage, fontId: string) => void;
  /** Open the details of a font found in an image (Google family or a named font). */
  onOpenFontId: (fontId: string) => void;
  toast: (m: string) => void;
  /** Changes when the on-page dock asks to select an area: starts Select an area once the tab is ready. */
  selectNow?: number;
}

interface Exact {
  fonts: { key: string; name: string; family: string; licenseType: string; source: string; count: number; sample: string }[];
  pictures: number;
}

type Source = {
  canvas: HTMLCanvasElement;
  kind: NonNullable<ImageJob['source']>;
  pageUrl?: string;
  /** Alt text and the post around the picture, on a page. */
  context?: string[];
  /** What the picture card calls it: the file's name, or where it came from. */
  name?: string;
  /** Opened again from Recent: its entry there is updated instead of adding a new one. */
  jobId?: number;
};

/** The picture and its lines (Adjust, Text found), or the fonts found in it. */
type Stage = 'picture' | 'results';
type Tool = null | 'crop' | 'perspective';
/** What "Find the fonts" matched: every line on its own, or one text style (with letters that can be corrected). */
interface Run { mode: 'all' | 'line'; lines: OcrLine[] }

const KIND_NAME: Record<Source['kind'], string> = { paste: 'Pasted picture', upload: 'Uploaded picture', page: 'Area of the page', image: 'Picture from the page' };

const MAX_SIDE = 2400;
const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

async function canvasFromBlob(blob: Blob): Promise<HTMLCanvasElement> {
  const bmp = await createImageBitmap(blob);
  const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k);
  c.height = Math.round(bmp.height * k);
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  return c;
}

/** Screenshot the visible tab and cut out a rectangle (CSS pixels). */
async function captureRect(tabId: number, r: { x: number; y: number; w: number; h: number; dpr: number }): Promise<HTMLCanvasElement> {
  const tab = await chrome.tabs.get(tabId);
  const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
  await sendToTab(tabId, { type: 'ffp:hide-ui', hidden: false });
  const full = await canvasFromBlob(await (await fetch(dataUrl)).blob());
  const img = await createImageBitmap(await (await fetch(dataUrl)).blob());
  const k = full.width / img.width;
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(r.w * r.dpr * k));
  c.height = Math.max(1, Math.round(r.h * r.dpr * k));
  c.getContext('2d')!.drawImage(full, r.x * r.dpr * k, r.y * r.dpr * k, c.width, c.height, 0, 0, c.width, c.height);
  return c;
}

const hostOf = (url?: string) => {
  try {
    return url ? new URL(url).hostname : '';
  } catch {
    return '';
  }
};

/** "Today", "Yesterday" or "12 Nov". */
function when(t: number): string {
  const d = new Date(t), now = new Date();
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 86400000);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) });
}

/** Several text styles, or font names, among these lines: each is matched on its own. */
const severalStyles = (lines: OcrLine[], postNames: number) => blocksFor(lines).length >= 2 || findFontNames(lines).length > 0 || postNames > 0;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function IdentifyView({ tab, pending, onPendingUsed, onOpenFont, onOpenFontId, toast, selectNow }: Props) {
  const { scan } = usePageScan(tab.tabId, !!tab.ping, tab.ping?.url, tab.fontsVersion);
  const [exact, setExact] = useState<Exact | null>(null);
  // Match the area as a picture (off when a selected area is only real text, read exactly).
  const [showEditor, setShowEditor] = useState(true);
  const [source, setSource] = useState<Source | null>(null);
  const [edit, setEdit] = useState<Edit>(NO_EDIT);
  const [autoInverted, setAutoInverted] = useState(false);
  const [stage, setStage] = useState<Stage>('picture');
  const [tool, setTool] = useState<Tool>(null);
  const [lines, setLines] = useState<OcrLine[] | null>(null);
  // The prepared picture the text was read from (adjusting reads it again).
  const [readImage, setReadImage] = useState<HTMLCanvasElement | null>(null);
  const [chosen, setChosen] = useState<number[]>([]);
  const [corrections, setCorrections] = useState<Record<string, string>>({});
  const [run, setRun] = useState<Run | null>(null);
  const [matches, setMatches] = useState<ImageMatch[] | null>(null);
  const [usedLetters, setUsedLetters] = useState(0);
  const [busy, setBusy] = useState<null | 'loading' | 'reading' | 'matching'>(null);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  // A file that is not a picture we can open.
  const [openFail, setOpenFail] = useState<{ name?: string; detail: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const autoRead = useRef<Source | null>(null);
  const readFor = useRef<HTMLCanvasElement | null>(null);
  const remembered = useRef<HTMLCanvasElement | null>(null);
  // Font names in the post around the picture ("… — Lil Grotesk").
  const postNames = useMemo(() => namesFromContext(source?.context), [source]);

  const reset = () => {
    setSource(null);
    setEdit(NO_EDIT);
    setLines(null);
    setReadImage(null);
    setChosen([]);
    setCorrections({});
    setRun(null);
    setMatches(null);
    setError(null);
    setOpenFail(null);
    setAutoInverted(false);
    setExact(null);
    setShowEditor(true);
    setStage('picture');
    setTool(null);
    readFor.current = null;
  };

  const load = useCallback(async (canvas: HTMLCanvasElement, kind: Source['kind'], pageUrl?: string, context?: string[], name?: string, jobId?: number) => {
    reset();
    setSource({ canvas, kind, pageUrl, context, name, jobId });
    // Light text on a dark background reads better inverted.
    if (looksInverted(finish(canvas, NO_EDIT))) {
      setEdit({ ...NO_EDIT, invert: true });
      setAutoInverted(true);
    }
  }, []);

  const loadFile = async (file: File | Blob, kind: Source['kind']) => {
    setBusy('loading');
    setError(null);
    setOpenFail(null);
    const name = file instanceof File && kind === 'upload' ? file.name : undefined;
    try {
      const canvas = file instanceof File && isHeic(file) ? await heicToCanvas(file) : await canvasFromBlob(file);
      await load(canvas, kind, undefined, undefined, name);
    } catch (err) {
      setOpenFail({ name: file instanceof File ? file.name : undefined, detail: err instanceof Error ? err.message : typeof err === 'string' ? `This image could not be opened: ${err}` : 'This image could not be opened.' });
    } finally {
      setBusy(null);
    }
  };

  // Paste an image anywhere in the panel while this tab is open.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const item = [...(e.clipboardData?.items ?? [])].find((i) => i.type.startsWith('image/'));
      const f = item?.getAsFile();
      if (f) {
        e.preventDefault();
        loadFile(f, 'paste');
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // "Identify the font in this image" from the right-click menu.
  useEffect(() => {
    if (!pending) return;
    onPendingUsed();
    (async () => {
      setBusy('loading');
      try {
        let canvas: HTMLCanvasElement | null = null;
        if (pending.rect) {
          // "Identify this picture" from the hover card: take that area of the screen.
          await sendToTab(pending.tabId, { type: 'ffp:hide-ui', hidden: true });
          await new Promise((r) => setTimeout(r, 120));
          canvas = await captureRect(pending.tabId, pending.rect);
        }
        if (!canvas && pending.srcUrl) {
          try {
            const res = await fetch(pending.srcUrl, { credentials: 'omit' });
            if (res.ok) canvas = await canvasFromBlob(await res.blob());
          } catch {
            /* the site blocks downloading it: take it from the screen instead */
          }
        }
        if (!canvas && pending.srcUrl) {
          const r = await sendToTab<{ rect: { x: number; y: number; w: number; h: number; dpr: number } | null }>(pending.tabId, { type: 'ffp:image-rect', src: pending.srcUrl });
          if (!r?.rect) throw new Error('The image could not be read. Try Select an area instead.');
          canvas = await captureRect(pending.tabId, r.rect);
        }
        if (!canvas) throw new Error('The picture could not be read. Try Select an area instead.');
        let context = pending.context;
        if (!context?.length && pending.srcUrl) context = (await sendToTab<{ context?: string[] }>(pending.tabId, { type: 'ffp:picture-context', src: pending.srcUrl }))?.context;
        await load(canvas, pending.rect ? 'page' : 'image', pending.pageUrl, context ?? []);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'The image could not be read.');
      } finally {
        setBusy(null);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending]);

  // The dock's "Read a picture or an area": start selecting as soon as the tab is known.
  const selectDone = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!selectNow || selectDone.current === selectNow || tab.tabId == null) return;
    selectDone.current = selectNow;
    selectArea();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectNow, tab.tabId]);

  const selectArea = async () => {
    if (tab.tabId == null) return;
    setError(null);
    setOpenFail(null);
    const r = await sendToTab<{ rect: { x: number; y: number; w: number; h: number; dpr: number } | null; inside: Exact | null }>(tab.tabId, { type: 'ffp:select-area' }, 120000);
    if (!r) {
      setError('The page did not answer. Click the Font Finder Plus icon on the page first.');
      return;
    }
    if (!r.rect) {
      sendToTab(tab.tabId, { type: 'ffp:hide-ui', hidden: false });
      return;
    }
    setBusy('loading');
    try {
      const canvas = await captureRect(tab.tabId, r.rect);
      // Same tick as load, so the area is never read as a picture when it is only real text.
      load(canvas, 'page', tab.ping?.url);
      // Real text in the area: its fonts are read exactly from the page, no guessing.
      if (r.inside?.fonts.length) {
        setExact(r.inside);
        setShowEditor(r.inside.pictures > 0);
      }
    } catch {
      setError('Chrome did not allow a screenshot of this page. Click the Font Finder Plus icon on the page and try again.');
    } finally {
      setBusy(null);
    }
  };

  const openJob = async (j: ImageJob) => {
    setBusy('loading');
    try {
      const c = await canvasFromBlob(j.image);
      await load(c, j.source ?? 'upload', j.pageUrl, undefined, 'Picture from Recent', j.id);
    } catch {
      setError('This picture could not be opened again.');
    } finally {
      setBusy(null);
    }
  };

  const geo = useMemo(() => (source ? geometry(source.canvas, edit) : null), [source, edit.turn, edit.rotate, edit.perspective]); // eslint-disable-line react-hooks/exhaustive-deps
  const prepared = useMemo(() => (geo ? finish(geo, edit) : null), [geo, edit]);

  /** Read the text. The first reading of a picture with several styles goes straight to its fonts. */
  const read = async (img: HTMLCanvasElement, first: boolean) => {
    setBusy('reading');
    setProgress(0);
    setError(null);
    setMatches(null);
    setRun(null);
    setLines(null);
    setReadImage(img);
    try {
      // Columns and runs of names become separate samples.
      const found = splitSamples(await recognize(img, setProgress));
      setLines(found);
      setCorrections({});
      const several = severalStyles(found, postNames.length);
      // Start with the clearest, longest line, or every line when there are several styles.
      const best = found.map((l, i) => [i, l.confidence * Math.min(1, l.text.length / 12)] as const).sort((a, b) => b[1] - a[1])[0];
      setChosen(several ? found.map((_, i) => i) : best ? [best[0]] : []);
      if (first && several) {
        setRun({ mode: 'all', lines: found });
        setStage('results');
      }
      if (!found.length && postNames.length) setError('No readable text was found in the picture itself. The post around it names a font, shown below.');
    } catch (err) {
      setError(`Text recognition failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(null);
    }
  };

  // Reading starts by itself once a picture is open, and again shortly after it is adjusted.
  useEffect(() => {
    if (!source || !showEditor || !prepared || busy || stage !== 'picture' || readFor.current === prepared) return;
    const first = autoRead.current !== source;
    const t = setTimeout(() => {
      autoRead.current = source;
      readFor.current = prepared;
      read(prepared, first);
    }, first ? 0 : 700);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, showEditor, prepared, busy, stage]);

  /** Keep this search in Recent (or update its entry, when it was opened from there). */
  const remember = async (image: HTMLCanvasElement, ocrText: string, results: NonNullable<ImageJob['results']>) => {
    if (source?.jobId != null) {
      await db.imageJobs.update(source.jobId, { ocrText, results });
      return;
    }
    const blob = await canvasBlob(image);
    await db.imageJobs.add({ image: blob, createdAt: Date.now(), ocrText, results, source: source?.kind, pageUrl: source?.pageUrl });
  };

  const onAllDone = (best: BlockSummary[]) => {
    if (!readImage || remembered.current === readImage || !best.length) return;
    remembered.current = readImage;
    const biggest = [...best].sort((a, b) => b.size - a.size)[0];
    remember(readImage, biggest.text.trim().slice(0, 80), best.slice(0, 10).map(({ family, bold, score, reason }) => ({ family, bold, score, reason }))).catch(() => undefined);
  };

  const chosenLines = useMemo(() => (lines ? [...chosen].sort((a, b) => a - b).map((i) => ({ line: lines[i], index: i })) : []), [lines, chosen]);
  const several = useMemo(() => severalStyles(chosenLines.map((c) => c.line), postNames.length), [chosenLines, postNames]);
  const tiles = useMemo(() => (readImage && chosenLines.length && !several ? letterTiles(readImage, chosenLines) : []), [readImage, chosenLines, several]);
  const text = tiles.map((t) => (t.space ? ' ' : '') + (corrections[t.key] ?? t.text)).join('');

  /** Match one text style (the chosen lines together), with the letters as corrected. */
  const match = async (): Promise<boolean> => {
    if (!readImage) return false;
    const glyphs = cutGlyphs(readImage, chosenLines, corrections);
    setUsedLetters(glyphs.length);
    if (glyphs.length < 2) {
      setError('Too few letters to compare. Choose a longer line, or correct letters that were read wrongly.');
      return false;
    }
    setBusy('matching');
    setError(null);
    try {
      // A picture from this tab: also compare with the fonts this page uses (often paid ones).
      const sameTab = source && (source.kind === 'page' || source.kind === 'image') && scan && (!source.pageUrl || source.pageUrl === scan.url);
      const extra = sameTab ? await pageFontFiles(scan!.fonts, tab.tabId) : [];
      const res = await matchGlyphs(glyphs, 10, extra);
      setMatches(res);
      await remember(readImage, text, res.map(({ family, bold, score, reason }) => ({ family, bold, score, reason })));
      return true;
    } catch (err) {
      setError(`Matching failed: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    } finally {
      setBusy(null);
    }
  };

  /** "Find the fonts": each chosen line on its own, or one text style letter by letter. */
  const findFonts = async () => {
    const sel = chosenLines.map((c) => c.line);
    if (several) {
      // Unchanged since the last time: keep the fonts already found.
      const same = run?.mode === 'all' && run.lines.length === sel.length && run.lines.every((l, i) => l === sel[i]);
      if (!same) setRun({ mode: 'all', lines: sel });
      setStage('results');
      return;
    }
    if (matches && run?.mode === 'line') {
      setStage('results');
      return;
    }
    if (await match()) {
      setRun({ mode: 'line', lines: sel });
      setStage('results');
    }
  };

  const toggleLine = (i: number) => {
    setChosen(chosen.includes(i) ? chosen.filter((x) => x !== i) : [...chosen, i]);
    setMatches(null);
  };

  const samePage = !!(source && (source.kind === 'page' || source.kind === 'image') && scan && (!source.pageUrl || source.pageUrl === scan.url));
  const noText = !!lines && lines.length === 0 && !postNames.length && busy !== 'reading';
  const picTitle = source ? source.name ?? KIND_NAME[source.kind] : '';
  const host = hostOf(source?.pageUrl);
  const changed = JSON.stringify(edit) !== JSON.stringify(NO_EDIT);
  const fileInput = <input ref={fileRef} type="file" accept="image/*,.heic,.heif" hidden aria-label="Upload an image" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) loadFile(f, 'upload'); }} />;
  const showResults = stage === 'results' && !!run && !!readImage && showEditor;
  const picSub = showResults
    ? run!.mode === 'all' ? `${plural(run!.lines.length, 'line')} read` : `${plural(run!.lines.length, 'line')} matched`
    : source ? `${source.canvas.width} × ${source.canvas.height}${host ? ` · from ${host}` : ''} · read on this computer` : '';

  return (
    <div className="ivw">
      {fileInput}
      {!source && !openFail && (
        <StartCard
          canSelect={!!tab.ping}
          busy={!!busy}
          onSelect={selectArea}
          onUpload={() => fileRef.current?.click()}
          onFile={(f) => loadFile(f, 'upload')}
        />
      )}

      {!source && openFail && (
        <section className="section ifail">
          <div className="iht">
            <span className="eic"><Icon icon={ImageNotFound01Icon} size={22} /></span>
            <h2>This file can't be opened</h2>
            <p title={openFail.detail}>{openFail.name ? `“${openFail.name}” isn't a picture we can read.` : "This isn't a picture we can read."} Use a JPG, PNG, WebP, GIF or HEIC, or take a screenshot of the part you want.</p>
          </div>
          <div className="irow2">
            <button className="btn primary" onClick={() => fileRef.current?.click()}><Icon icon={ImgFileIcon} size={16} />Choose another file</button>
            <button className="btn" onClick={selectArea} disabled={!tab.ping || !!busy} title={tab.ping ? undefined : 'Click the Font Finder Plus icon on the page first'}><Icon icon={ScanImageIcon} size={16} />Select an area instead</button>
          </div>
        </section>
      )}

      {busy === 'loading' && <div className="notice neutral iload" role="status">Opening the picture…</div>}

      {source && prepared && geo && (
        <PictureCard
          source={source}
          geo={geo}
          prepared={prepared}
          edit={edit}
          setEdit={setEdit}
          tool={stage === 'picture' && showEditor ? tool : null}
          compact={showResults}
          title={picTitle}
          sub={picSub}
          onAdjust={() => setStage('picture')}
          onAnother={reset}
        />
      )}

      {error && <div className="notice ierr" role="alert"><Icon icon={Alert02Icon} size={16} /><span>{error}</span></div>}

      {exact && (
        <ExactFonts exact={exact} scan={scan} tabId={tab.tabId} onOpenFont={onOpenFont} showEditor={showEditor} onShowEditor={() => setShowEditor(true)} />
      )}

      {source && prepared && showEditor && stage === 'picture' && (
        <AdjustCard
          edit={edit}
          setEdit={setEdit}
          tool={tool}
          setTool={setTool}
          source={source}
          changed={changed}
          autoInverted={autoInverted}
          onReset={() => { setEdit(NO_EDIT); setAutoInverted(false); setTool(null); }}
        />
      )}

      {source && showEditor && stage === 'picture' && busy === 'reading' && (
        <section className="section ireading" aria-live="polite">
          <div className="iht2">
            <h2>Reading the text</h2>
            <p>Read on this computer. Nothing is uploaded.</p>
          </div>
          <div className="ibarrow">
            <div className="ibar"><i style={{ transform: `scaleX(${progress})` }} /></div>
            <span className="pctnum">{Math.round(progress * 100)}%</span>
          </div>
        </section>
      )}

      {noText && showEditor && stage === 'picture' && (
        <TipCard className="inotext">
          <b>No text found.</b> Crop closer to the words, or try Contrast or Invert. It reads again after each change.
        </TipCard>
      )}

      {lines && lines.length > 0 && showEditor && stage === 'picture' && busy !== 'reading' && (
        <TextFound
          lines={lines}
          chosen={chosen}
          onToggle={toggleLine}
          tiles={tiles}
          corrections={corrections}
          onCorrect={(key, v) => { setCorrections({ ...corrections, [key]: v }); setMatches(null); }}
          several={several}
          busy={busy}
          onFind={findFonts}
        />
      )}

      {run?.mode === 'all' && readImage && showEditor && (run.lines.length > 0 || postNames.length > 0) && (
        <AllFonts
          hidden={!showResults}
          image={readImage}
          lines={run.lines}
          postNames={postNames}
          scan={scan}
          tabId={tab.tabId}
          samePage={samePage}
          onOpenFontId={onOpenFontId}
          toast={toast}
          onDone={onAllDone}
        />
      )}

      {showResults && run?.mode === 'line' && matches && readImage && (
        <Results matches={matches} usedLetters={usedLetters} text={text} lines={run.lines} image={readImage} scan={scan} tabId={tab.tabId} toast={toast} onOpenFontId={onOpenFontId} />
      )}

      {!source && <History onOpen={openJob} toast={toast} />}
    </div>
  );
}

// ------------------------------------------------------------- start

function StartCard({ canSelect, busy, onSelect, onUpload, onFile }: { canSelect: boolean; busy: boolean; onSelect: () => void; onUpload: () => void; onFile: (f: File) => void }) {
  const [over, setOver] = useState(false);
  return (
    <div className="istartwrap">
      <section className="section istart">
        <div className="iht2">
          <h2>Find the font in a picture</h2>
          <p>A screenshot, logo or poster. It's read on this computer. Nothing is uploaded.</p>
        </div>
        <button
          className={`idrop${over ? ' over' : ''}`}
          onClick={onUpload}
          disabled={busy}
          aria-label="Drop a picture here, paste one, or click to choose a file"
          onDragOver={(e) => { e.preventDefault(); setOver(true); }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setOver(false);
            const f = [...e.dataTransfer.files].find((x) => x.type.startsWith('image/') || isHeic(x)) ?? e.dataTransfer.files[0];
            if (f) onFile(f);
          }}
        >
          <Icon icon={ImageUploadIcon} size={16} className="dicon" />
          <span className="dtext">
            <b>Drop a picture here</b>
            <span className="dsub">or paste it <kbd>{IS_MAC ? 'Cmd' : 'Ctrl'}</kbd><kbd>V</kbd></span>
          </span>
        </button>
        <div className="irow2">
          <button className="btn primary" onClick={onSelect} disabled={!canSelect || busy} title={canSelect ? 'Drag over the text you want on the page' : 'Click the Font Finder Plus icon on the page first'}>
            <Icon icon={ScanImageIcon} size={16} />Select an area
          </button>
          <button className="btn" onClick={onUpload} disabled={busy}>
            <Icon icon={ImgFileIcon} size={16} />Choose a file
          </button>
        </div>
      </section>
      <TipCard>
        On any page, right-click a picture and choose Identify the font in this image.
        {!canSelect && ' To select an area, first click the Font Finder Plus icon on the page.'}
      </TipCard>
    </div>
  );
}

/** A quiet card: an info icon and a sentence or two. */
function TipCard({ children, className = '', role }: { children: React.ReactNode; className?: string; role?: string }) {
  return (
    <section className={`section itip ${className}`} role={role}>
      <Icon icon={InformationCircleIcon} size={16} />
      <p>{children}</p>
    </section>
  );
}

// ------------------------------------------------------------- picture

/** The picture as it is read. With Crop or Perspective on, it is the place to drag. */
function PictureCard({ source, geo, prepared, edit, setEdit, tool, compact, title, sub, onAdjust, onAnother }: {
  source: Source; geo: HTMLCanvasElement; prepared: HTMLCanvasElement; edit: Edit; setEdit: (e: Edit) => void; tool: Tool;
  compact: boolean; title: string; sub: string; onAdjust: () => void; onAnother: () => void;
}) {
  return (
    <section className={`section ipic${compact ? ' compact' : ''}`}>
      {tool ? <EditStage source={source} geo={geo} edit={edit} setEdit={setEdit} tool={tool} /> : <Preview canvas={prepared} />}
      <div className="ifile">
        <div>
          <b title={title}>{title}</b>
          <span>{sub}</span>
        </div>
        {compact ? (
          <>
            <button className="btn sm" onClick={onAdjust}><Icon icon={ImgCropIcon} size={16} />Adjust</button>
            <button className="iconbtn sm iclose" aria-label="Use another picture" title="Use another picture" onClick={onAnother}><Icon icon={ImgCloseIcon} size={17} /></button>
          </>
        ) : (
          <button className="btn sm" onClick={onAnother}>Use another</button>
        )}
      </div>
    </section>
  );
}

function Preview({ canvas }: { canvas: HTMLCanvasElement }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    c.width = canvas.width;
    c.height = canvas.height;
    c.getContext('2d')!.drawImage(canvas, 0, 0);
  }, [canvas]);
  return <div className="istage"><canvas ref={ref} className="prepared" aria-label="The picture, as it is read" /></div>;
}

type Box = { x: number; y: number; w: number; h: number };
type CropMode = 'move' | 'new' | 'n' | 's' | 'e' | 'w' | 'nw' | 'ne' | 'se' | 'sw';
const CROP_HANDLES: CropMode[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
const HANDLE_NAME: Record<string, string> = { nw: 'Top left corner', n: 'Top edge', ne: 'Top right corner', e: 'Right edge', se: 'Bottom right corner', s: 'Bottom edge', sw: 'Bottom left corner', w: 'Left edge' };

/** Resize or move a crop box, kept inside the picture and at least `min` across. */
function dragBox(b: Box, mode: CropMode, dx: number, dy: number, W: number, H: number, min: number): Box {
  let { x, y, w, h } = b;
  if (mode === 'move') {
    x = Math.max(0, Math.min(W - w, x + dx));
    y = Math.max(0, Math.min(H - h, y + dy));
    return { x, y, w, h };
  }
  let x1 = x + w, y1 = y + h;
  if (mode.includes('w')) x = Math.max(0, Math.min(x1 - min, x + dx));
  if (mode.includes('e')) x1 = Math.min(W, Math.max(x + min, x1 + dx));
  if (mode.includes('n')) y = Math.max(0, Math.min(y1 - min, y + dy));
  if (mode.includes('s')) y1 = Math.min(H, Math.max(y + min, y1 + dy));
  return { x, y, w: x1 - x, h: y1 - y };
}

function EditStage({ source, geo, edit, setEdit, tool }: { source: Source; geo: HTMLCanvasElement; edit: Edit; setEdit: (e: Edit) => void; tool: 'crop' | 'perspective' }) {
  const view = tool === 'perspective' ? source.canvas : geo;
  const ref = useRef<HTMLCanvasElement>(null);
  const full: Box = { x: 0, y: 0, w: view.width, h: view.height };
  // Crop like Photos: a frame over the whole picture, with corners and edges to drag and a grid while dragging.
  const [box, setBox] = useState<Box>(edit.crop ?? full);
  const [drag, setDrag] = useState<{ mode: CropMode; x: number; y: number; from: Box } | null>(null);
  const [handle, setHandle] = useState<number | null>(null);
  useEffect(() => setBox(edit.crop ?? { x: 0, y: 0, w: view.width, h: view.height }), [edit.crop, view]);

  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    c.width = view.width;
    c.height = view.height;
    c.getContext('2d')!.drawImage(view, 0, 0);
  }, [view]);

  const toImage = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * view.width, y: ((e.clientY - r.top) / r.height) * view.height };
  };
  const minSide = Math.max(8, Math.min(view.width, view.height) * 0.06);
  const startCrop = (mode: CropMode) => (e: React.PointerEvent) => {
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    const p = toImage(e);
    setDrag({ mode, ...p, from: mode === 'new' ? { x: p.x, y: p.y, w: 0, h: 0 } : box });
  };
  const commit = (b: Box) => {
    const isFull = b.x < 1 && b.y < 1 && b.w > view.width - 2 && b.h > view.height - 2;
    setEdit({ ...edit, crop: isFull ? null : b });
  };
  const corners: [number, number][] = edit.perspective ?? [[0, 0], [source.canvas.width, 0], [source.canvas.width, source.canvas.height], [0, source.canvas.height]];
  const pct = (v: number, of: number) => `${(v / of) * 100}%`;

  return (
    <div className="istage editing">
      <div
        className={`editbox${tool === 'crop' ? ' cropping' : ''}${drag ? ' dragging' : ''}`}
        onPointerDown={(e) => {
          if (tool !== 'crop') return;
          // Outside the frame: draw a new one from here.
          startCrop('new')(e);
        }}
        onPointerMove={(e) => {
          if (tool === 'crop' && drag) {
            const p = toImage(e);
            if (drag.mode === 'new') {
              const x = Math.max(0, Math.min(drag.x, p.x)), y = Math.max(0, Math.min(drag.y, p.y));
              setBox({ x, y, w: Math.min(view.width, Math.max(drag.x, p.x)) - x, h: Math.min(view.height, Math.max(drag.y, p.y)) - y });
            } else setBox(dragBox(drag.from, drag.mode, p.x - drag.x, p.y - drag.y, view.width, view.height, minSide));
          }
          if (tool === 'perspective' && handle != null) {
            const p = toImage(e);
            const next = corners.map((c, i) => (i === handle ? [Math.max(0, Math.min(view.width, p.x)), Math.max(0, Math.min(view.height, p.y))] : c)) as [number, number][];
            setEdit({ ...edit, perspective: next });
          }
        }}
        onPointerUp={() => {
          if (tool === 'crop' && drag) {
            if (drag.mode !== 'new' || (box.w > minSide && box.h > minSide)) commit(box);
            else setBox(edit.crop ?? full);
            setDrag(null);
          }
          setHandle(null);
        }}
      >
        <canvas ref={ref} aria-label={tool === 'crop' ? 'Drag the corners or edges of the frame to crop the picture' : 'Drag the corners to flatten the picture'} />
        {tool === 'crop' && (
          <div className="cropbox" style={{ left: pct(box.x, view.width), top: pct(box.y, view.height), width: pct(box.w, view.width), height: pct(box.h, view.height) }} onPointerDown={startCrop('move')}>
            <i className="cgrid v1" /><i className="cgrid v2" /><i className="cgrid h1" /><i className="cgrid h2" />
            {CROP_HANDLES.map((h) => (
              <span key={h} className={`ch ${h}`} role="slider" aria-label={HANDLE_NAME[h]} aria-valuenow={Math.round(h.includes('w') ? box.x : h.includes('e') ? box.x + box.w : h.includes('n') ? box.y : box.y + box.h)} onPointerDown={startCrop(h)} />
            ))}
          </div>
        )}
        {tool === 'perspective' && (
          <>
            <svg className="quad" viewBox={`0 0 ${view.width} ${view.height}`} preserveAspectRatio="none">
              <polygon points={corners.map((c) => c.join(',')).join(' ')} />
            </svg>
            {corners.map((c, i) => (
              <span
                key={i}
                className="handle"
                role="slider"
                aria-label={['Top left corner', 'Top right corner', 'Bottom right corner', 'Bottom left corner'][i]}
                aria-valuenow={Math.round(c[0])}
                style={{ left: pct(c[0], view.width), top: pct(c[1], view.height) }}
                onPointerDown={(e) => { e.stopPropagation(); (e.target as Element).setPointerCapture?.(e.pointerId); setHandle(i); }}
              />
            ))}
          </>
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------------- adjust

function AdjustCard({ edit, setEdit, tool, setTool, source, changed, autoInverted, onReset }: {
  edit: Edit; setEdit: (e: Edit) => void; tool: Tool; setTool: (t: Tool) => void; source: Source; changed: boolean; autoInverted: boolean; onReset: () => void;
}) {
  const corners: [number, number][] = [[0, 0], [source.canvas.width, 0], [source.canvas.width, source.canvas.height], [0, source.canvas.height]];
  return (
    <Block title="Adjust" info="Crop, flatten, turn or invert the picture so its letters read cleanly." className="iadj">
      <div className="itools" role="group" aria-label="Tools">
        <button className="itool" aria-pressed={tool === 'crop'} onClick={() => setTool(tool === 'crop' ? null : 'crop')}><Icon icon={ImgCropIcon} size={18} />Crop</button>
        <button className="itool" aria-pressed={tool === 'perspective'} onClick={() => { if (tool === 'perspective') return setTool(null); setTool('perspective'); if (!edit.perspective) setEdit({ ...edit, perspective: corners, crop: null }); }}><Icon icon={PerspectiveIcon} size={18} />Perspective</button>
        <button className="itool" onClick={() => setEdit({ ...edit, turn: (((edit.turn + 1) % 4) as Edit['turn']), crop: null })}><Icon icon={RotateClockwiseIcon} size={18} />Turn 90°</button>
        <button className="itool" aria-pressed={edit.invert} onClick={() => setEdit({ ...edit, invert: !edit.invert })} title="For light text on a dark background"><Icon icon={ContrastIcon} size={18} />Invert</button>
      </div>
      {(tool || autoInverted) && (
        <div className="ehint">
          {tool === 'crop' && <p>Drag the corners or edges in to the text you want. Drag inside the frame to move it. A tight crop gives better matches.</p>}
          {tool === 'perspective' && <p>Drag the four corners onto the corners of a slanted sign or page to flatten it.</p>}
          {!tool && autoInverted && <p>Invert is on because the picture looks like light text on a dark background.</p>}
          {tool === 'crop' && edit.crop && <button className="linkbtn" onClick={() => setEdit({ ...edit, crop: null })}>Clear crop</button>}
          {tool === 'perspective' && edit.perspective && <button className="linkbtn" onClick={() => { setEdit({ ...edit, perspective: null, crop: null }); setTool(null); }}>Clear perspective</button>}
        </div>
      )}
      <div className="isliders">
        <Slider icon={ImgStraightenIcon} label="Straighten" value={edit.rotate} min={-20} max={20} step={0.5} shown={`${edit.rotate}°`} onChange={(v) => setEdit({ ...edit, rotate: v, crop: null })} />
        <Slider icon={ImgSunIcon} label="Brightness" value={edit.brightness} min={-100} max={100} step={1} shown={`${100 + edit.brightness}%`} onChange={(v) => setEdit({ ...edit, brightness: v })} />
        <Slider icon={ContrastIcon} label="Contrast" value={edit.contrast} min={-100} max={100} step={1} shown={`${100 + edit.contrast}%`} onChange={(v) => setEdit({ ...edit, contrast: v })} />
      </div>
      <button className="btn sm wide ireset" onClick={onReset} disabled={!changed && !tool}><Icon icon={ImgResetIcon} size={16} />Reset</button>
    </Block>
  );
}

function Slider({ label, value, min, max, step, shown, onChange }: { icon?: unknown; label: string; value: number; min: number; max: number; step: number; shown: string; onChange: (v: number) => void }) {
  return <BarSlider className="isl" name={label} value={value} min={min} max={max} step={step} shown={shown} label={label} onChange={onChange} />;
}

// ------------------------------------------------------------- text found

function TextFound({ lines, chosen, onToggle, tiles, corrections, onCorrect, several, busy, onFind }: {
  lines: OcrLine[]; chosen: number[]; onToggle: (i: number) => void;
  tiles: { key: string; text: string; thumb: string; confidence: number }[]; corrections: Record<string, string>; onCorrect: (key: string, v: string) => void;
  several: boolean; busy: string | null; onFind: () => void;
}) {
  const [letters, setLetters] = useState(false);
  const unsure = tiles.filter((t) => t.confidence < 60).length;
  return (
    <Block title="Text found" info="The lines of text read from the picture. Pick the ones to match." count={plural(lines.length, 'line')} className="iline">
      <p className="isub">Pick the lines to match. Each one is matched on its own.</p>
      <div className="ocrlines">
        {lines.map((l, i) => (
          <label key={i} className={`ocrline${chosen.includes(i) ? ' on' : ''}`} title={`Read with ${Math.round(l.confidence)}% confidence`}>
            <input type="checkbox" checked={chosen.includes(i)} onChange={() => onToggle(i)} />
            <span className="bx" aria-hidden="true"><Icon icon={Tick02Icon} size={13} stroke={2} /></span>
            <span className="lt" dir="auto">{l.text}</span>
            {l.confidence < 55 && <span className="lsure">Hard to read</span>}
          </label>
        ))}
      </div>
      {tiles.length > 0 && (
        <div className={`iletters${letters ? ' open' : ''}`}>
          <button className="btn wide ifold" aria-expanded={letters} onClick={() => setLetters(!letters)}>
            <span className="grow">
              <b>Check the letters</b>
              <small>{unsure ? `${plural(unsure, 'letter was', 'letters were')} hard to read. Fix any that are wrong.` : 'Fix any that were read wrongly.'}</small>
            </span>
            <Icon icon={letters ? ArrowDown01Icon : ArrowRight01Icon} size={16} />
          </button>
          {letters && (
            <>
              <div className="tiles">
                {tiles.map((t) => (
                  <label key={t.key} className={`tile${t.confidence < 60 ? ' unsure' : ''}`} title={`Read as "${t.text}" (${Math.round(t.confidence)}% sure)`}>
                    <img src={t.thumb} alt="" />
                    <input aria-label={`Letter read as ${t.text}`} maxLength={1} value={corrections[t.key] ?? t.text} onChange={(e) => onCorrect(t.key, e.target.value)} />
                  </label>
                ))}
              </div>
              <p className="sub">Letters with a dashed edge were hard to read. Only a to z, A to Z and 0 to 9 are compared.</p>
            </>
          )}
        </div>
      )}
      <button className="btn primary wide ifind" onClick={onFind} disabled={!!busy || !chosen.length}>
        {busy === 'matching' ? 'Comparing letters…' : 'Find the fonts'}
      </button>
      {!several && chosen.length > 1 && <p className="sub ifindnote">These lines look like one text style, so they are matched together.</p>}
    </Block>
  );
}

// ------------------------------------------------------------- results (one text style)

function Results({ matches, usedLetters, text, lines, image, scan, tabId, toast, onOpenFontId }: { matches: ImageMatch[]; usedLetters: number; text: string; lines: OcrLine[]; image: HTMLCanvasElement; scan: PageScan | null; tabId: number | null; toast: (m: string) => void; onOpenFontId: (id: string) => void }) {
  const variant = useIvar();
  const [pick, setPick] = useState(0);
  const verdict = imageVerdict(matches.map((m) => m.score), usedLetters);
  const top = matches[0] ?? null;
  const close = matches.length > 2 && (matches[0]?.score ?? 0) - matches[2].score <= 3;
  const onPage = matches.some((m) => m.onPage);
  const topUsage = top?.onPage ? scan?.fonts.find((f) => (f.displayName || f.family) === top.family) ?? null : null;
  const topKnown = topUsage ? knownFont(topUsage.displayName || topUsage.family) : null;
  // The real crop of the chosen lines.
  const cut = useMemo(() => {
    if (!lines.length) return null;
    const box = { x0: Math.min(...lines.map((l) => l.bbox.x0)), y0: Math.min(...lines.map((l) => l.bbox.y0)), x1: Math.max(...lines.map((l) => l.bbox.x1)), y1: Math.max(...lines.map((l) => l.bbox.y1)) };
    return cutOut(image, box);
  }, [image, lines]);
  let say = '';
  if (verdict === 'exact' && top) say = `Likely ${top.family}: its letters match very closely.${top.onPage && topUsage ? ` It is a font this page uses${topKnown ? `, sold by ${topKnown.by}` : ''}.` : ''}`;
  else if (verdict === 'close') say = 'No free font is a clear match. It may be one of these, or a paid font that looks like them.';
  else say = `${usedLetters < 4 ? `Only ${plural(usedLetters, 'letter was', 'letters were')} compared. ` : 'No free font matches closely, so it is probably paid or made for this design. '}Crop tightly around one line, straighten it, and fix letters read wrongly.`;
  if (close && verdict !== 'unlikely') say += ' Several are almost the same: compare a, g, R and y.';
  const how = `Compared letter by letter on this computer with ${INDEX_COUNT.toLocaleString()} free Google Fonts families${onPage ? ' and the fonts this page uses' : ''}. A paid font that is not on this page gets its closest free look-alikes, not its own name.`;
  const shared = { matches, verdict, text, image, scan, tabId, toast, onOpenFontId };
  const list = matches.slice(0, 6);

  if (variant === 'b') {
    // B: one card, the picture on top, every match in a list; the chosen one opens.
    return (
      <div className="iresults ivB">
        <Block title="Fonts in this picture" info="Free fonts whose letters match the picture, closest first. Pick one to see it closer." count={plural(list.length, 'match', 'matches')} className="ireshead" bare>
          <section className="section ires ilistb">
            {cut && <PicStrip cut={cut} />}
            <p className="iwhy">{say}{topKnown && <> <a className="linkbtn inl" href={topKnown.url} target="_blank" rel="noreferrer">{topKnown.licence === 'commercial' ? `Buy from ${topKnown.by}` : `Get it from ${topKnown.by}`}</a></>}</p>
            <div className="iopts" role="radiogroup" aria-label="Matches">
              {list.map((m, j) => <MatchOption key={m.family + j} n={j + 1} pick={j} open={j === pick} onOpen={() => setPick(j)} {...shared} />)}
            </div>
          </section>
        </Block>
        <p className="ifoot">{how}</p>
      </div>
    );
  }

  // A: the best (or chosen) match large, the others in a list below.
  const others = list.map((m, j) => ({ m, j })).filter(({ j }) => j !== pick);
  return (
    <div className="iresults ivA">
      <Block title={pick === 0 ? 'Best match' : 'Chosen match'} info="The free font whose letters match the picture most closely." className="ireshead" bare>
        <MatchHero key={pick} pick={pick} cut={cut} {...shared} />
      </Block>
      {others.length > 0 && (
        <Block title="Other matches" info="Other free fonts close to the picture. Pick one to see it larger." count={plural(others.length, 'font')} className="iothers" bare>
          <section className="section ilista">
            {others.map(({ m, j }) => <MatchRowA key={m.family + j} m={m} text={text} onPick={() => setPick(j)} />)}
          </section>
        </Block>
      )}
      <TipCard className="ihow">{say} {how}</TipCard>
    </div>
  );
}

/** The chosen lines cut out of the picture, on their own background. */
function PicStrip({ cut }: { cut: { url: string; bg: string } }) {
  return (
    <div className="ipicstrip">
      <small>Your picture</small>
      <span className="from" style={{ background: cut.bg }}><img src={cut.url} alt="The lines from your picture" /></span>
    </div>
  );
}

/** Where "Try it live on the page" puts a match: the page's heading font, or its most used font. */
function liveTarget(scan: PageScan | null): PageFontUsage | null {
  const fonts = (scan?.fonts ?? []).filter((f) => f.kind !== 'generic');
  return [...fonts].sort((a, b) => (b.roles.heading ?? 0) - (a.roles.heading ?? 0) || b.elementCount - a.elementCount)[0] ?? null;
}

interface MatchProps { matches: ImageMatch[]; pick: number; verdict: ReturnType<typeof imageVerdict>; text: string; image: HTMLCanvasElement; scan: PageScan | null; tabId: number | null; toast: (msg: string) => void; onOpenFontId: (id: string) => void }

/** Everything about one match: its font for drawing, what it is, trying it on the page, saving it. */
function useMatch({ matches, pick, verdict, text, image, scan, tabId, toast }: MatchProps) {
  const m = matches[pick] ?? matches[0];
  const usage = m.onPage ? scan?.fonts.find((f) => (f.displayName || f.family) === m.family) ?? null : null;
  const target = !m.onPage ? liveTarget(scan) : null;
  const swaps = useSwaps(tabId);
  const [trying, setTrying] = useState(false);
  const live = !!target && swaps[target.key] === m.family;
  const tryLive = async () => {
    if (!target || tabId == null) return;
    if (live) return undoSwap(tabId, target.key);
    setTrying(true);
    try {
      await trySwap(tabId, target.key, m.family, null);
      toast(`Showing ${m.family}`);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not try it on the page');
    } finally {
      setTrying(false);
    }
  };
  const google = useGoogleFontReady(m.onPage ? null : m.family);
  const page = usePreviewFamily(usage, tabId);
  const css = m.onPage ? page.css : google.css;
  const ready = m.onPage ? page.ready && !page.failed : google.ready;
  const sample = text.trim() || m.family;
  const missing = useMissing(css, sample, ready);
  const gf = googleFamily(m.family);
  const id = m.onPage && usage ? fontId(usage.family, usage.source) : `${m.family}::google`;
  const likely = pick === 0 && verdict === 'exact';
  const save = async () => {
    if (m.onPage && usage) await saveFont(recordFromUsage(usage, bestFileUrl(usage, usage.sample.fontWeight)), null, usage.sample);
    else await saveFont({ id, family: m.family, displayName: m.family, catalogFamily: m.family, source: 'google', kind: 'web', classification: gf?.c ?? 'unknown', licenseType: gf?.l ?? 'unknown', designers: [], files: [] }, null, null);
    // Keep the image it was found from with the font.
    const blob = await canvasBlob(image);
    const shot = await db.screenshots.add({ blob, pageUrl: 'Identified from an image', createdAt: Date.now() });
    const sp = await db.specimens.where('fontId').equals(id).first();
    if (sp?.id) await db.specimens.update(sp.id, { screenshotIds: [...sp.screenshotIds, shot] });
    else await db.specimens.add({ fontId: id, screenshotIds: [shot], pairing: null, notes: '', createdAt: Date.now() });
  };
  const why = m.onPage
    ? 'A font this page uses. Its letters match the picture.'
    : likely ? 'Exact match. The letters line up very closely.'
      : pick === 0 && verdict === 'unlikely' ? 'Nearest free font. The real one is probably paid or made for this design.'
        : pick === 0 ? 'Closest free font by its letters.' : 'Another close free font.';
  const coverage = !ready ? '' : missing.length ? ` Missing ${missing.length} of your letters (${missing.slice(0, 6).map((c) => `“${c}”`).join(' ')}).` : ' Has every letter of your text.';
  return { m, usage, target, live, trying, tryLive, css: ready ? css : null, sample, id, save, why: why + coverage };
}

function MatchBadge({ m, usage }: { m: ImageMatch; usage: PageFontUsage | null }) {
  return m.onPage ? <span className="gtag">On this page{usage ? ` · ${licenseBadge(usage.licenseType).text}` : ''}</span> : <Lic name={m.family} />;
}

/** Try on page, then Save, Details and where to get it. */
function MatchActions({ x, onOpenFontId, toast }: { x: ReturnType<typeof useMatch>; onOpenFontId: (id: string) => void; toast: (m: string) => void }) {
  const { m, target, live, trying, tryLive, id, save } = x;
  return (
    <>
      {target && (
        <button className={`btn wide itry${live ? ' primary' : ''}`} aria-pressed={live} onClick={tryLive} disabled={trying} title={`Shows ${m.family} on the page in place of ${target.displayName || target.family}`}>
          <Icon icon={Target02Icon} size={16} />{trying ? 'Loading…' : live ? 'Showing on page' : 'Try on page'}
        </button>
      )}
      <div className="iacts">
        <SaveFontButton fontId={id} name={m.family} onSave={save} toast={toast} />
        {!m.onPage && <button className="btn sm" onClick={async () => onOpenFontId(await ensureRecord(m.family))}>Details</button>}
        {!m.onPage && <WhereToGet name={m.family} />}
      </div>
    </>
  );
}

/** A: the match, large: your picture, the font drawn big, one sentence, then actions. */
function MatchHero(p: MatchProps & { cut: ReturnType<typeof cutOut> | null }) {
  const x = useMatch(p);
  return (
    <section className="section ires ihero match">
      {p.cut && <PicStrip cut={p.cut} />}
      <div className="ihbody">
        <div className="nmrow">
          <b>{x.m.family}{x.m.bold ? ' Bold' : ''}</b>
          <MatchBadge m={x.m} usage={x.usage} />
          <span className="grow" />
          <span className="pct" title={x.m.reason}>{x.m.score}% match</span>
        </div>
        <div className="ispec isample" dir="auto" style={{ fontFamily: x.css ?? undefined, fontWeight: x.m.bold ? 700 : 400 }}>{x.sample}</div>
        <p className="iwhy">{x.why}</p>
      </div>
      <MatchActions x={x} onOpenFontId={p.onOpenFontId} toast={p.toast} />
    </section>
  );
}

/** A: another match, as a row: its name, licence and score, and your text drawn in it. */
function MatchRowA({ m, text, onPick }: { m: ImageMatch; text: string; onPick: () => void }) {
  const g = useGoogleFontReady(m.onPage ? null : m.family);
  return (
    <button className="irowa" onClick={onPick} aria-label={`See ${m.family}`}>
      <span className="nmrow"><b>{m.family}{m.bold ? ' Bold' : ''}</b>{m.onPage ? <span className="gtag">On this page</span> : <Lic name={m.family} />}<span className="grow" /><span className="pct">{m.score}%</span></span>
      <span className="ipv" dir="auto" style={{ fontFamily: g.ready ? g.css : undefined, fontWeight: m.bold ? 700 : 400 }}>{text.trim() || m.family}</span>
    </button>
  );
}

/** B: a match in the list. The chosen one opens with its sentence and actions. */
function MatchOption(p: MatchProps & { n: number; open: boolean; onOpen: () => void }) {
  const x = useMatch(p);
  return (
    <div className={`iopt${p.open ? ' open match' : ''}`}>
      <button className="iopthead" role="radio" aria-checked={p.open} onClick={p.onOpen}>
        <span className="nmrow">
          <span className="n">{String(p.n).padStart(2, '0')}</span>
          <b>{x.m.family}{x.m.bold ? ' Bold' : ''}</b>
          <MatchBadge m={x.m} usage={x.usage} />
          <span className="grow" />
          <span className="pct" title={x.m.reason}>{x.m.score}%</span>
        </span>
        <span className="ipv isample" dir="auto" style={{ fontFamily: x.css ?? undefined, fontWeight: x.m.bold ? 700 : 400 }}>{x.sample}</span>
      </button>
      {p.open && (
        <div className="ioptbody">
          <p className="iwhy">{x.why}</p>
          <MatchActions x={x} onOpenFontId={p.onOpenFontId} toast={p.toast} />
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------- read exactly from the page

/** Fonts of the real text inside the selected area, read exactly from the page. */
function ExactFonts({ exact, scan, tabId, onOpenFont, showEditor, onShowEditor }: { exact: Exact; scan: PageScan | null; tabId: number | null; onOpenFont: Props['onOpenFont']; showEditor: boolean; onShowEditor: () => void }) {
  const variant = useIvar();
  const note = (
    <>
      This area has real text, so its fonts are read exactly from the page. No guessing needed.
      {exact.pictures > 0 && ` It also has ${exact.pictures === 1 ? 'a picture' : `${exact.pictures} pictures`} (images or drawings), which are matched below.`}
    </>
  );
  return (
    <>
      <Block title="Fonts in this area" info="This area has real text, so its fonts are read exactly from the page." count={plural(exact.fonts.length, 'font')} className={`iexact iv${variant.toUpperCase()}`} bare>
        <section className={`section ${variant === 'b' ? 'iexb' : 'iexa'}`}>
          {exact.fonts.map((f) => <ExactRow key={f.key} f={f} usage={scan?.fonts.find((u) => u.key === f.key) ?? null} tabId={tabId} onOpenFont={onOpenFont} variant={variant} />)}
        </section>
      </Block>
      <section className="section itip iexnote">
        <Icon icon={InformationCircleIcon} size={16} />
        <div className="itipcol">
          <p>{note}</p>
          {!showEditor && <button className="btn sm" onClick={onShowEditor}><Icon icon={ScanImageIcon} size={16} />Match it as a picture instead</button>}
        </div>
      </section>
    </>
  );
}

/** One font in the area: its name and licence, the text drawn in it, and Details and Show on page. */
function ExactRow({ f, usage, tabId, onOpenFont, variant }: { f: Exact['fonts'][number]; usage: PageFontUsage | null; tabId: number | null; onOpenFont: Props['onOpenFont']; variant: 'a' | 'b' }) {
  const badge = licenseBadge(f.licenseType as LicenseType);
  const pv = usePreviewFamily(usage, tabId);
  const css = pv.ready && !pv.failed ? pv.css : undefined;
  const show = () => tabId != null && sendToTab(tabId, { type: 'ffp:highlight', key: f.key, label: f.name });
  const open = () => usage && onOpenFont(usage, fontId(usage.family, usage.source));
  if (variant === 'b') {
    return (
      <div className="match iexrow">
        <div className="nmrow">
          <b>{f.name}</b>
          <span className={`lic ${badge.tone}`}><i />{badge.text}</span>
          <span className="grow" />
          {usage && tabId != null && <button className="iconbtn sm tip" data-tip="Show on page" aria-label="Show on page" onClick={show}><Icon icon={Target02Icon} size={16} /></button>}
          {usage && <button className="iconbtn sm tip" data-tip="Details" aria-label={`Details for ${f.name}`} onClick={open}><Icon icon={ArrowRight01Icon} size={16} /></button>}
        </div>
        <span className="ipv" dir="auto" style={{ fontFamily: css }} title={`“${f.sample}”`}>{f.sample}</span>
      </div>
    );
  }
  return (
    <div className="match iexcard">
      <div className="nmrow">
        <b>{f.name}</b>
        <span className={`lic ${badge.tone}`}><i />{badge.text}</span>
      </div>
      <span className="ispec" dir="auto" style={{ fontFamily: css }}>{f.sample}</span>
      {usage && (
        <div className="iacts">
          <button className="btn sm" onClick={open}>Details</button>
          {tabId != null && <button className="btn sm" onClick={show}><Icon icon={Target02Icon} size={16} />Show on page</button>}
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------- recent

function History({ onOpen, toast }: { onOpen: (j: ImageJob) => void; toast: (m: string) => void }) {
  const jobs = useLiveQuery(() => db.imageJobs.orderBy('createdAt').reverse().limit(20).toArray(), []) ?? [];
  const urls = useMemo(() => jobs.map((j) => URL.createObjectURL(j.image)), [jobs]);
  useEffect(() => () => urls.forEach((u) => URL.revokeObjectURL(u)), [urls]);
  if (!jobs.length) return null;
  return (
    <Block title="Recent" info="Pictures you matched before. Open one to see its fonts again." count={plural(jobs.length, 'picture')} className="irecent">
      <div className="rlist">
        {jobs.map((j, i) => {
          const res = j.results ?? [];
          const top = res[0];
          const fonts = [...new Set(res.slice(0, 3).map((r) => `${r.family}${r.bold ? ' Bold' : ''}`))];
          const title = j.ocrText ? `“${j.ocrText}”` : KIND_NAME[j.source ?? 'upload'];
          return (
            <div key={j.id} className="histrow">
              <button className="histmain" onClick={() => onOpen(j)} aria-label={`Open ${top?.family ?? 'this picture'} again`}>
                <span className="rthumb"><img src={urls[i]} alt="" /></span>
                <span className="rt">
                  <b dir="auto">{title}</b>
                  <span>{when(j.createdAt)} · {fonts.length ? `${fonts.join(', ')}${top ? ` · ${top.score}%` : ''}` : 'No match'}</span>
                </span>
              </button>
              <button className="iconbtn sm rdel" title="Delete from Recent" aria-label="Delete from Recent" onClick={async () => { await db.imageJobs.delete(j.id!); toast('Deleted from Recent'); }}><Icon icon={Delete02Icon} size={17} /></button>
            </div>
          );
        })}
      </div>
      <button className="btn sm wide" onClick={async () => { await db.imageJobs.clear(); toast('Recent cleared'); }}>Clear all</button>
    </Block>
  );
}
