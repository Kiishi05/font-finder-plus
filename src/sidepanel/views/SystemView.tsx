import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { googleFamily } from '../../shared/catalog';
import { figmaTypeToApply, parseFigmaType, type FigmaTypeClip, type FigmaTypeStyle } from '../../shared/figmatype';
import type { TypeRole } from '../../shared/messages';
import { BarSlider } from '../components/BarSlider';
import {
  Alert02Icon, ArrowReloadHorizontalIcon, InformationCircleIcon, SourceCodeIcon, ArrowDown01Icon, ArrowRight01Icon, Cancel01Icon, Copy01Icon, Download01Icon, FigmaIcon, Target02Icon, Tick02Icon,
  SysArrowReloadIcon, SysClipboardIcon, SysMagicIcon,
} from '../../shared/icons';
import { sendToExtension, sendToTab, type ApplyTypeReply } from '../../shared/messages';
import { hasAllSitesAccess, requestAllSitesAccess } from '../../shared/settings';
import { FILE_ACCESS_HINT } from '../../shared/pageaccess';
import { Cap, EmptyState, Steps } from '../components/EmptyState';
import { CLEAN_RATIOS, cleanScale, closestRatio, diffText } from '../../shared/typeadapt';
import type { PageFontUsage, PageScan, ReadabilityIssue, SystemScan } from '../../shared/types';
import { Icon } from '../components/Icon';
import { Block } from '../components/Block';
import { SectionNav } from './details/SectionNav';
import { applyToPage, undoOnPage, useAppliedOwner } from '../lib/applytype';
import { buildFigmaPayload } from '../lib/figma';
import { freeCssUrl, swapFaces } from '../lib/google';
import { healthCheck, type Health } from '../lib/health';
import { copyToClipboard, usePageScan, useSystemScan, type TabState } from '../lib/hooks';
import { usePreviewFamily } from '../lib/preview';
import { EXPORTS, cleanScaleCss, detectScale, devSummary, exportSystem, nameStyles, prettyStyleName, type ExportFormat, type NamedStyle } from '../lib/system';

interface Props {
  tab: TabState;
  toast: (m: string) => void;
  onMyFonts: () => void;
}

const COPY_FAIL = "Couldn't copy. Try again";

/** A key that reads as "copied" for 1.6s after a successful copy. */
function useCopied() {
  const [copied, setCopied] = useState<string | null>(null);
  const timer = useRef<number>();
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const mark = useCallback((key: string) => {
    setCopied(key);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(null), 1600);
  }, []);
  return [copied, mark] as const;
}

const SYS_SECTIONS: [string, string][] = [
  ['sys-styles', 'Type scale'],
  ['sys-try', 'Try other type'],
  ['sys-health', 'Readability'],
  ['sys-dev', 'Developer'],
  ['sys-parts', 'Health'],
  ['sys-export', 'Export'],
  ['sys-compare', 'Compare'],
];

export function SystemView({ tab, toast, onMyFonts }: Props) {
  const ready = !!tab.ping;
  const { scan } = usePageScan(tab.tabId, ready, tab.ping?.url, tab.fontsVersion);
  const { system, loading, error, rerun } = useSystemScan(tab.tabId, ready, tab.ping?.url, scan, tab.fontsVersion);
  const styles = useMemo(() => (system ? nameStyles(system.styles) : []), [system]);
  const health = useMemo(() => (system && scan ? healthCheck({ scan, styles, issues: system.issues, dev: devSummary(system.dev, scan), scale: detectScale(styles) }) : null), [scan, styles, system]);

  if (!ready) return <SystemNotRead tab={tab} />;

  return (
    <div className="sys svw">
      {loading && !system && <div className="notice neutral">Reading the page's text styles…</div>}
      {error && <div className="notice neutral"><Icon icon={Alert02Icon} size={15} />{error}</div>}
      {system && scan && health && (
        <>
          <SectionNav items={SYS_SECTIONS} />
          <ScaleCard styles={styles} scan={scan} tabId={tab.tabId} toast={toast} onAgain={rerun} loading={loading} />
          <Block id="sys-try" title="Try other type" info="Put your own fonts, or type from the Figma plugin, on this page to see how it looks." className="strybox">
            <button className="mfentry" onClick={onMyFonts}>
              <Icon icon={SysMagicIcon} size={16} className="ic" />
              <span className="t"><b>Use with my fonts</b></span>
              <span className="tip tipr inf" data-tip="Pick a heading and body font. Sizes and spacing are adjusted to fit them." aria-label="Pick a heading and body font. Sizes and spacing are adjusted to fit them."><Icon icon={InformationCircleIcon} size={14} /></span>
              <Icon icon={ArrowRight01Icon} size={16} className="chev" />
            </button>
            <FigmaPasteRow tabId={tab.tabId} toast={toast} />
          </Block>
          <ReadabilityCard system={system} styles={styles} health={health} tabId={tab.tabId} toast={toast} />
          <DevCard system={system} scan={scan} />
          <HealthCard health={health} />
          <ExportCard styles={styles} scan={scan} system={system} tabId={tab.tabId} toast={toast} />
          <CompareCard tabId={tab.tabId} scan={scan} system={system} styles={styles} />
        </>
      )}
    </div>
  );
}

// ------------------------------------------------------------- clean scale

const FIRST = 8;

const RATIO_NAME: Record<string, string> = { '1.2': 'minor third', '1.25': 'major third', '1.333': 'perfect fourth' };

function ScaleCard({ styles, scan, tabId, toast, onAgain, loading }: { styles: NamedStyle[]; scan: PageScan; tabId: number | null; toast: (m: string) => void; onAgain: () => Promise<void>; loading: boolean }) {
  const sorted = useMemo(() => [...styles].sort((a, b) => b.size - a.size || b.count - a.count), [styles]);
  const base = styles.find((s) => s.name === 'body')?.size ?? 16;
  const best = useMemo(() => closestRatio(sorted.map((s) => s.size), base), [sorted, base]);
  const [ratio, setRatio] = useState<number>(best);
  useEffect(() => setRatio(best), [best]);
  const rows = useMemo(() => cleanScale(sorted, (s) => s.size, base, ratio), [sorted, base, ratio]);
  const off = rows.filter((r) => r.diff !== 0);
  const far = rows.filter((r) => r.far).length;
  const [all, setAll] = useState(false);
  const [copied, markCopied] = useCopied();
  const owner = useAppliedOwner(tabId);
  const trying = owner === 'scale';
  const fonts = useMemo(() => new Map(scan.fonts.map((f) => [f.key, f])), [scan]);
  const shown = all ? rows : rows.slice(0, FIRST);
  const fmt = (n: number) => `${+n.toFixed(1)}px`;

  const copy = async () => {
    const css = cleanScaleCss(rows.map((r) => ({ name: r.item.name, size: r.size, ideal: r.ideal })), base, ratio, scan.host);
    if (await copyToClipboard(css)) markCopied('scale');
    else toast(COPY_FAIL);
  };
  const tryOn = async () => {
    if (tabId == null) return;
    if (trying) {
      await undoOnPage(tabId);
      toast('The page is back as it was');
      return;
    }
    const r = await applyToPage(tabId, 'scale', rows.filter((x) => x.ideal !== x.size).map((x) => ({ selectorRole: x.item.name.replace(/-\d+$/, ''), styleId: x.item.id, name: prettyStyleName(x.item.name), size: x.ideal, lineHeight: x.item.lh != null ? Math.round(x.item.lh * x.ideal * 10) / 10 : undefined })));
    if (!r?.ok) toast('No answer. Reload the page');
    else toast(`Showing the ×${ratio} scale`);
  };
  const again = () => onAgain();

  return (
    <Block id="sys-styles" title="Type scale" info="Every text size this page uses, biggest first, and the size it would be on a tidy scale." count={`${styles.length} ${styles.length === 1 ? 'size' : 'sizes'}`}>
      <div className="ratio">
        <div className="seg" role="group" aria-label="How much bigger each step is">
          {CLEAN_RATIOS.map((r) => (
            <button key={r} aria-pressed={ratio === r} onClick={() => setRatio(r)} title={RATIO_NAME[String(r)] ? `A ${RATIO_NAME[String(r)]} scale` : undefined}>×{r}{r === best && <span className="n">closest</span>}</button>
          ))}
        </div>
        <button className="iconbtn sm tip tipr sysagain" aria-label="Check the page again" data-tip="Check the page again" onClick={again} disabled={loading}>
          <Icon icon={ArrowReloadHorizontalIcon} size={16} />
        </button>
      </div>
      <div className="ctbl vb">
        <div className="ch legend" aria-hidden="true"><span>Style</span><span>This site → clean scale</span></div>
        {shown.map((r) => (
          <ScaleRow key={r.item.id} s={r.item} font={fonts.get(r.item.fontKey) ?? null} tabId={tabId} ideal={r.ideal} diff={r.diff} far={r.far} toast={toast} />
        ))}
      </div>
      {rows.length > FIRST && (
        <button className="btn wide dshowall morebtn" aria-expanded={all} onClick={() => setAll(!all)}>
          <Icon icon={ArrowDown01Icon} size={16} className={all ? 'flip' : undefined} />{all ? 'Show fewer' : `Show all ${rows.length} sizes`}
        </button>
      )}
      <div className="exacts">
        <button className="btn" onClick={copy}>
          <Icon icon={copied === 'scale' ? Tick02Icon : Copy01Icon} size={16} />{copied === 'scale' ? 'Copied' : 'Copy as CSS'}
        </button>
        <button className="btn keepgrey" aria-pressed={trying} onClick={tryOn} disabled={tabId == null}><Icon icon={Target02Icon} size={16} />{trying ? 'Put page back' : 'Try on page'}</button>
      </div>
      <p className="sub foot">
        A tidy scale built from the body size ({fmt(base)}): each step is {ratio}× the one before.{' '}
        {far ? `${far} ${far === 1 ? 'size is' : 'sizes are'} far from it, marked with a dot.` : off.length ? 'The arrows show the closest size on it.' : ''}
      </p>
    </Block>
  );
}

/** One size: the style, then "48 → 51px"; a size already on the scale shows a tick. Not clickable: only Try on page changes the page. */
function ScaleRow({ s, font, tabId, ideal, diff, far }: { s: NamedStyle; font: PageFontUsage | null; tabId: number | null; ideal: number; diff: number; far: boolean; toast?: (m: string) => void }) {
  const preview = usePreviewFamily(font ?? { family: s.family, kind: 'local', files: [] }, tabId);
  const name = prettyStyleName(s.name);
  const size = +s.size.toFixed(1);
  return (
    <div className={`cr${far ? ' far' : ''}`} data-style={s.name} aria-label={`${name}: ${size}px on this site, ${ideal}px on the clean scale${far ? ', far from the scale' : ''}`}>
      <span className="cn" style={{ fontFamily: preview.css, fontWeight: Number(s.weight) || 400, fontStyle: s.style }} title={`${s.displayName} ${s.weight}`}>{name}</span>
      <span className="cs" title={diffText(diff)}>
        {diff === 0 ? <><span className="cy">{size}px</span><Icon icon={Tick02Icon} size={14} /></> : <><span className="cy">{size}</span><Icon icon={ArrowRight01Icon} size={12} /><span className="cv">{far && <i className="fardot" aria-hidden="true" />}<b>{ideal}px</b></span></>}
      </span>
    </div>
  );
}

// ------------------------------------------------------------- paste type from Figma

/** Where a style goes on the page, named the way designs and code name text. */
const ROLE_OPTS: [TypeRole, string][] = [
  ['h1', 'H1'], ['h2', 'H2'], ['h3', 'H3'], ['h4', 'H4'], ['h5', 'H5'], ['h6', 'H6'],
  ['body', 'Body text'], ['small', 'Small text'], ['caption', 'Caption'], ['button', 'Button'], ['link', 'Link'], ['nav', 'Menu'], ['label', 'Labels'],
  ['none', 'Not used'],
];
const roleName = (r: string) => ROLE_OPTS.find(([k]) => k === r)?.[1] ?? r.toUpperCase();
/** Kinds of text worth offering when the page has them and the pasted styles do not. */
const OFFER: TypeRole[] = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'body', 'small', 'caption', 'button', 'link'];
const LEVELS: TypeRole[] = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'body'];
const r1 = (n: number) => Math.round(n * 10) / 10;

/** A starting style for a kind of text the pasted styles leave out, fitted between its neighbours. */
function fillIn(role: TypeRole, styles: FigmaTypeStyle[], onPage: Record<string, number>): FigmaTypeStyle {
  const at = (r: TypeRole) => styles.find((s) => s.role === r);
  const body = at('body');
  const k = LEVELS.indexOf(role);
  let size: number;
  let near: FigmaTypeStyle | undefined;
  if (k >= 0) {
    // Only the levels this page uses (or your styles have) count as steps: a page with H1, H2 and
    // body text puts H2 halfway between them on a type scale, not five levels down.
    const present = LEVELS.filter((r) => r === role || r === 'body' || at(r) || (onPage[r] ?? 0) > 0);
    const pk = present.indexOf(role);
    let ai = pk - 1;
    while (ai >= 0 && !at(present[ai])) ai--;
    let bi = pk + 1;
    while (bi < present.length && !at(present[bi])) bi++;
    const above = ai >= 0 ? at(present[ai]) : undefined;
    const below = bi < present.length ? at(present[bi]) : undefined;
    const lo = below?.size ?? 16;
    if (above) size = lo * Math.pow(above.size / lo, (bi - pk) / (bi - ai));
    else size = lo * Math.pow(1.25, bi - pk);
    near = role === 'body' ? below ?? above : above ?? below;
  } else {
    const base = body?.size ?? 16;
    size = role === 'small' || role === 'caption' ? base * 0.8125 : role === 'button' ? base * 0.875 : base;
    near = body ?? styles[0];
  }
  size = Math.round(size);
  const heading = role.startsWith('h');
  return {
    name: roleName(role),
    role,
    family: (heading ? near : body ?? near)?.family ?? 'Inter',
    weight: heading ? near?.weight ?? 600 : role === 'button' ? 500 : 400,
    size,
    lineHeight: Math.round(size * (heading ? 1.2 : 1.5)),
    letterSpacing: 0,
  };
}

function weightsOf(family: string): number[] {
  const w = googleFamily(family)?.w?.filter((x) => !x.endsWith('i')).map(Number) ?? [];
  return w.length ? w : [300, 400, 500, 600, 700, 800];
}

/** A level on the page (H1, Body) and which pasted style it uses; null keeps the site's own font. */
interface Level { role: TypeRole; style: number | null }

/** Short names for the levels: H1 to H6, then Body and the rest. */
const levelName = (r: TypeRole) => (r === 'body' ? 'Body' : roleName(r));
/** A style's own name without its Figma folders ("Headings/Heading 3" is "Heading 3"). */
const shortName = (n: string) => n.split('/').map((x) => x.trim()).filter(Boolean).pop() ?? n;
/** The name a new style gets when you add it (Heading 4, Caption). */
const newStyleName = (r: TypeRole) => (/^h[1-6]$/.test(r) ? `Heading ${r.slice(1)}` : levelName(r));

/** The styles as they go on the page: each level's style, carrying that level's role. */
function placed(styles: FigmaTypeStyle[], levels: Level[]): FigmaTypeStyle[] {
  return levels.filter((l) => l.style != null && styles[l.style]).map((l) => ({ ...styles[l.style!], role: l.role }));
}

/** A small chip that opens a short menu: the pasted styles, then Site font. */
function StyleMenu({ value, options, onChange, label }: { value: string; options: { value: string; label: string }[]; onChange: (v: string) => void; label: string }) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const wrap = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const cur = options.find((o) => o.value === value);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', close);
    list.current?.focus();
    return () => document.removeEventListener('pointerdown', close);
  }, [open]);
  const openMenu = () => { setActive(Math.max(0, options.findIndex((o) => o.value === value))); setOpen(true); };
  const pick = (v: string) => { onChange(v); setOpen(false); btn.current?.focus(); };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((x) => Math.min(options.length - 1, x + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((x) => Math.max(0, x - 1)); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(options[active].value); }
    else if (e.key === 'Escape' || e.key === 'Tab') { setOpen(false); if (e.key === 'Escape') btn.current?.focus(); }
  };
  return (
    <div className="stylemenu" data-open={open || undefined} ref={wrap}>
      <button ref={btn} className="where rolesel on" aria-haspopup="listbox" aria-expanded={open} aria-label={`${label}: ${cur?.label ?? ''}`} onClick={() => (open ? setOpen(false) : openMenu())}>
        <span>{cur?.label}</span><Icon icon={ArrowDown01Icon} size={12} />
      </button>
      {open && (
        <ul role="listbox" aria-label={label} tabIndex={-1} ref={list} onKeyDown={onKey}>
          {options.map((o, i) => (
            <li key={o.value} role="option" aria-selected={o.value === value} data-active={i === active || undefined} data-site={o.value === 'site' || undefined} onPointerEnter={() => setActive(i)} onClick={() => pick(o.value)}>
              <span className="txt">{o.label}</span>
              {o.value === value && <Icon icon={Tick02Icon} size={14} />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function FigmaPasteRow({ tabId, toast }: { tabId: number | null; toast: (m: string) => void }) {
  const [mode, setMode] = useState<'idle' | 'field' | 'busy' | 'done'>('idle');
  const [clip, setClip] = useState<FigmaTypeClip | null>(null);
  // Your styles as you edit them (sizes, weights, added ones), and which style each level uses.
  const [styles, setStyles] = useState<FigmaTypeStyle[]>([]);
  const [levels, setLevels] = useState<Level[]>([]);
  const [result, setResult] = useState<ApplyTypeReply | null>(null);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [openRow, setOpenRow] = useState<number | null>(null);
  const [bad, setBad] = useState(false);
  const owner = useAppliedOwner(tabId);
  const field = useRef<HTMLInputElement>(null);
  const faces = useRef(new Map<string, Promise<Awaited<ReturnType<typeof swapFaces>> | null>>());
  const timer = useRef<number>();
  useEffect(() => {
    if (mode === 'field') field.current?.focus();
  }, [mode]);
  // Replaced by another part of the panel: show the row again.
  useEffect(() => {
    if (mode === 'done' && owner !== 'figma') setMode('idle');
  }, [owner, mode]);

  /** Put these styles on the page. Google fonts are fetched once by the panel, so the page's security rules cannot block them. */
  const put = async (list: FigmaTypeStyle[]): Promise<ApplyTypeReply | null> => {
    if (tabId == null) return null;
    // Styles no level uses still go along (on nothing), so the card on the page can offer them.
    const spare = styles.filter((st) => !list.some((x) => x.name === st.name)).map((st) => ({ ...st, role: 'body' as const }));
    const css = (fam: string) => (googleFamily(fam) ? freeCssUrl(googleFamily(fam)!.family) : undefined);
    const c: FigmaTypeClip = { ffp: 'figma-type', v: 1, name: clip?.name ?? '', styles: list };
    const base = [
      ...figmaTypeToApply(c, css),
      ...figmaTypeToApply({ ...c, styles: spare }, css).map((st) => ({ ...st, selectorRole: 'none' })),
    ];
    const withFaces = await Promise.all(base.map(async (st) => {
      const gf = st.family ? googleFamily(st.family) : null;
      if (!gf) return st;
      if (!faces.current.has(gf.family)) faces.current.set(gf.family, swapFaces(gf.family).catch(() => null));
      const f = await faces.current.get(gf.family);
      return f ? { ...st, family: gf.family, faces: f, generic: gf.c === 'serif' ? 'serif' : gf.c === 'mono' ? 'monospace' : 'sans-serif' } : st;
    }));
    const r = await applyToPage(tabId, 'figma', withFaces);
    if (r?.ok) setResult(r);
    return r;
  };

  const apply = async (text: string) => {
    const c = parseFigmaType(text);
    if (!c) {
      setBad(true);
      setMode('field');
      return;
    }
    if (tabId == null) return;
    setBad(false);
    setClip(c);
    setStyles(c.styles);
    // One row per level your styles name; the first style for a level wins.
    const lv: Level[] = [];
    c.styles.forEach((st, i) => { if (st.role !== 'none' && !lv.some((l) => l.role === st.role)) lv.push({ role: st.role, style: i }); });
    setLevels(lv);
    setOpenRow(null);
    setMode('busy');
    const r = await put(placed(c.styles, lv));
    if (!r?.ok) {
      toast('No answer. Reload the page');
      setMode('idle');
      return;
    }
    const rc = await sendToTab<{ ok: boolean; counts: Record<string, number> }>(tabId, { type: 'ffp:role-counts' }, 5000);
    setCounts(rc?.ok ? rc.counts : {});
    setMode('done');
  };
  /** Change styles or levels and show them on the page a moment later (sliders send many changes). */
  const edit = (st: FigmaTypeStyle[], lv: Level[]) => {
    setStyles(st);
    setLevels(lv);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => put(placed(st, lv)), 120);
  };
  const change = (i: number, patch: Partial<FigmaTypeStyle>) => edit(styles.map((s, k) => (k === i ? { ...s, ...patch } : s)), levels);
  const pickStyle = (row: number, v: string) => {
    const style = v === 'site' ? null : Number(v);
    if (style == null && openRow === row) setOpenRow(null);
    edit(styles, levels.map((l, k) => (k === row ? { ...l, style } : l)));
  };
  const addLevel = (r: TypeRole) => {
    const made = { ...fillIn(r, placed(styles, levels), counts), name: newStyleName(r) };
    const st = [...styles, made];
    // Keep the levels in page order: headings first, then body and the rest.
    const order = (x: TypeRole) => { const k = OFFER.indexOf(x); return k < 0 ? 99 : k; };
    const lv = [...levels, { role: r, style: st.length - 1 }].sort((a, b) => order(a.role) - order(b.role));
    edit(st, lv);
    setOpenRow(lv.findIndex((l) => l.role === r));
  };
  const start = async () => {
    setBad(false);
    try {
      const text = await navigator.clipboard.readText();
      if (text && parseFigmaType(text)) return apply(text);
    } catch {
      /* no clipboard access: paste into the field instead */
    }
    setMode('field');
  };
  const undo = async () => {
    window.clearTimeout(timer.current);
    if (tabId != null) await undoOnPage(tabId);
    setMode('idle');
    setResult(null);
    toast('The page is back as it was');
  };

  const open = mode !== 'idle';
  const landed = (l: Level) => (l.style == null ? null : result?.applied.find((x) => x.name === styles[l.style!]?.name && x.role === l.role) ?? null);
  const used = new Set(levels.map((l) => l.role));
  // Only heading levels and body text: buttons, links and captions keep the site's font.
  const offer = LEVELS.filter((r) => !used.has(r) && (counts[r] ?? 0) > 0);
  const pasted = clip?.styles.length ?? 0;
  const menu = [...styles.map((s, i) => ({ value: String(i), label: shortName(s.name) })), { value: 'site', label: 'Site font' }];
  // Only levels this page has: H4 to H6 from your styles stay out when the page has none.
  const onPage = (r: TypeRole) => counts[r] === undefined || counts[r] > 0;
  // Like For developers: the grey row stays; what it opens sits below it.
  return (
    <div className="figpaste" id="sys-figma-paste">
      <button className="mfentry small" aria-expanded={open} onClick={() => (open ? (mode === 'done' ? undo() : setMode('idle')) : start())}>
        <Icon icon={SysClipboardIcon} size={16} className="ic" />
        <span className="t"><b>{mode === 'done' && clip ? clip.name : 'Paste type from Figma'}</b></span>
        {!open && <span className="tip tipr inf" data-tip="Try text styles from the Figma plugin on this page." aria-label="Try text styles from the Figma plugin on this page."><Icon icon={InformationCircleIcon} size={14} /></span>}
        <Icon icon={open ? ArrowDown01Icon : ArrowRight01Icon} size={16} className="chev" />
      </button>
      {(mode === 'field' || mode === 'busy') && (
        <div className="fpbody">
          <ol className="fpsteps">
            <li>In Figma, open the Fynder plugin.</li>
            <li>Choose See it on the web, then paste here.</li>
          </ol>
          <div className="fpfield">
            <input
              ref={field}
              className="field"
              aria-label="Paste type from Figma"
              placeholder={mode === 'busy' ? 'Putting it on the page…' : 'Paste here'}
              disabled={mode === 'busy'}
              value=""
              onPaste={(e) => { e.preventDefault(); apply(e.clipboardData.getData('text')); }}
              onChange={(e) => apply(e.target.value)}
            />
            {bad && <p className="hint"><Icon icon={Alert02Icon} size={13} /><span>That is not type from the Figma plugin. Copy it again in Figma, then paste.</span></p>}
          </div>
        </div>
      )}
      {mode === 'done' && clip && result && (
        <div className="fpbody">
          <p className="fpnote">Your styles are on this page now. Pick which style each level uses, or edit it.</p>
          <p className="fpsub">Styles</p>
          <div className="landed">
            {levels.map((l, i) => {
              if (!onPage(l.role)) return null;
              const s = l.style != null ? styles[l.style] : null;
              const a = landed(l);
              const isOpen = openRow === i && !!s;
              return (
                <div key={l.role} className={`lrow2 ed lvrow${isOpen ? ' open' : ''}`}>
                  <span className="nm"><b>{levelName(l.role)}</b><small>{s ? `${l.style! >= pasted ? 'New · ' : ''}${s.family} ${s.weight} · ${r1(s.size)}px` : 'Site font'}</small></span>
                  <StyleMenu label={`Style for ${levelName(l.role)}`} value={l.style == null ? 'site' : String(l.style)} options={menu} onChange={(v) => pickStyle(i, v)} />
                  <button className="where rolesel on editb" aria-expanded={isOpen} disabled={!s} aria-label={`${isOpen ? 'Done editing' : 'Edit'} ${s ? shortName(s.name) : levelName(l.role)}`} onClick={() => setOpenRow(isOpen ? null : i)}>{isOpen ? 'Done' : 'Edit'}</button>
                  {s && a && !a.fontLoaded && <span className="warnnote">Font not found, so a stand-in shows</span>}
                  {isOpen && s && (
                    <div className="fpedit">
                      <BarSlider name="Size" value={s.size} min={8} max={120} step={1} shown={`${r1(s.size)}px`} label={`${s.name} size`} onChange={(v) => change(l.style!, { size: v, lineHeight: s.lineHeight ? Math.round((s.lineHeight / s.size) * v) : null })} />
                      <BarSlider name="Line height" value={s.lineHeight ?? Math.round(s.size * 1.2)} min={Math.round(s.size * 0.9)} max={Math.round(s.size * 2.2)} step={1} shown={`${s.lineHeight ?? Math.round(s.size * 1.2)}px`} label={`${s.name} line height`} onChange={(v) => change(l.style!, { lineHeight: v })} />
                      <BarSlider name="Letter spacing" value={Math.round(s.letterSpacing * 1000) / 10} min={-10} max={20} step={0.5} shown={`${Math.round(s.letterSpacing * 1000) / 10}%`} label={`${s.name} letter spacing`} onChange={(v) => change(l.style!, { letterSpacing: v / 100 })} />
                      <span className="fpwl">Weight</span>
                      <div className="fpweights" role="radiogroup" aria-label={`${s.name} weight`}>
                        {weightsOf(s.family).map((w) => <button key={w} role="radio" aria-checked={s.weight === w} className="wchip" onClick={() => change(l.style!, { weight: w })}>{w}</button>)}
                      </div>
                      {clip.styles[l.style!] && JSON.stringify(clip.styles[l.style!]) !== JSON.stringify(s) && <button className="linkbtn" onClick={() => change(l.style!, clip.styles[l.style!])}>Back to the Figma values</button>}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          {offer.length > 0 && (
            <div className="fpmissing">
              <p className="fpsub">Not in your styles</p>
              <div className="landed">
                {offer.map((r) => (
                  <div key={r} className="lrow2 lvrow">
                    <span className="nm"><b>{levelName(r)}</b><small>Uses the site's font for now</small></span>
                    <button className="where rolesel on editb" onClick={() => addLevel(r)} aria-label={`Add ${newStyleName(r)}`}>Add</button>
                  </div>
                ))}
              </div>
            </div>
          )}
          <button className="btn wide" onClick={undo}><Icon icon={SysArrowReloadIcon} size={16} />Put page back</button>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------- readability

type Status = 'pass' | 'warn' | 'fail';

function StatusIcon({ s }: { s: Status }) {
  const label = s === 'pass' ? 'Passes' : s === 'fail' ? 'Fails' : 'Check';
  return (
    <span className={`st ${s}`} role="img" aria-label={label}>
      <Icon icon={s === 'pass' ? Tick02Icon : s === 'fail' ? Cancel01Icon : Alert02Icon} size={14} />
    </span>
  );
}

interface Check { id: string; short: string; title: string; value: string; s: Status; detail: string; show: string | null; sample?: string }

const fmtN = (n: number, d = 2) => String(+n.toFixed(d));

function readabilityChecks(system: SystemScan, styles: NamedStyle[]): Check[] {
  const m = system.measures;
  const issue = (...ids: string[]) => system.issues.find((i) => ids.includes(i.id)) ?? null;
  const st = (i: ReadabilityIssue | null): Status => (!i ? 'pass' : i.level === 'fail' ? 'fail' : 'warn');
  const body = styles.find((s) => s.name === 'body') ?? null;
  const caps = styles.filter((s) => s.transform === 'uppercase');
  const out: Check[] = [];
  const add = (id: string, short: string, value: string, i: ReadabilityIssue | null, passTitle: string, passDetail: string, show: string | null) =>
    out.push({ id, short, title: i?.title ?? passTitle, value, s: st(i), detail: i?.detail ?? passDetail, show: i ? i.id : show, sample: i?.sample });

  const c = issue('contrast');
  add('contrast', 'Contrast', m?.contrast ? `${fmtN(m.contrast.ratio, 1)}:1` : '–', c, 'Enough contrast', m?.contrast ? `All text checked has enough contrast. The lowest is ${fmtN(m.contrast.ratio, 1)}:1 (${m.contrast.text}). WCAG AA asks for 4.5:1, or 3:1 for large text.` : 'No text on a plain background to check.', m?.contrast ? 'm:contrast' : null);
  const smallest = m?.smallest ?? (styles.length ? Math.min(...styles.map((s) => s.size)) : null);
  add('small', 'Small text', smallest != null ? `${fmtN(smallest, 1)}px` : '–', issue('tiny'), 'No tiny text', `The smallest text is ${smallest != null ? fmtN(smallest, 1) : '?'}px. Text under 12px is hard to read for many people.`, 'm:small');
  add('length', 'Line length', m?.perLine ? `${m.perLine} ch` : '–', issue('long', 'short'), 'Comfortable line length', m?.perLine ? `Paragraph lines run to about ${m.perLine} characters. Between 45 and 80 is easy to follow.` : 'No long paragraphs to measure.', m?.perLine ? 'm:length' : null);
  add('body', 'Body size', body ? `${fmtN(body.size, 1)}px` : '–', issue('bodysize'), 'Body text is a comfortable size', body ? (body.size >= 16 ? `Body text is ${fmtN(body.size, 1)}px. 16px or more reads well on any screen.` : `Body text is ${fmtN(body.size, 1)}px. That reads well on a desktop screen. On phones, 16px is usual.`) : 'No body text found.', body ? `style:${body.id}` : null);
  add('lh', 'Line height', body?.lh != null ? fmtN(body.lh) : body ? 'normal' : '–', issue('tight', 'loose'), 'Comfortable line height', body?.lh != null ? `Body line height is ${fmtN(body.lh)}. Around 1.4 to 1.6 is comfortable for paragraphs.` : 'Body text uses the font\'s normal line height.', body ? `style:${body.id}` : null);
  const thin = m?.thinnest ?? null;
  add('thin', 'Thin text', thin == null ? '–' : thin >= 400 ? '400+' : String(thin), issue('thin'), 'No thin text', thin == null ? 'No small text to check.' : `Small text uses weight ${thin} or heavier. Light weights fade at small sizes.`, 'm:thin');
  const capsIssue = issue('capsspace', 'caps');
  const hasCaps = caps.length > 0 || m?.capsSpacing != null || !!capsIssue;
  const capsEm = m?.capsSpacing ?? (caps.length ? Math.min(...caps.map((s) => s.em)) : null);
  add('caps', 'All caps', !hasCaps ? 'None' : capsEm != null ? `${fmtN(capsEm, 3)}em` : '–', capsIssue, hasCaps ? 'All-caps text is spaced out' : 'No all-caps text', hasCaps ? 'Short all-caps labels have some letter spacing, which helps them read.' : 'Nothing on this page is set in all caps.', hasCaps ? 'm:caps' : null);
  return out;
}

/** Good is 75 or more, Fair 60 to 74, Needs work under 60: success, warning and danger. */
const toneOf = (n: number) => (n >= 75 ? 'ok' : n >= 60 ? 'warn' : 'bad');
const ScorePill = ({ n }: { n: number }) => <span className={`scorepill ${toneOf(n)}`}>{n}/100</span>;


function ReadabilityCard({ system, styles, health, tabId, toast }: { system: SystemScan; styles: NamedStyle[]; health: Health; tabId: number | null; toast: (m: string) => void }) {
  const checks = useMemo(() => readabilityChecks(system, styles), [system, styles]);
  const score = health.parts.find((p) => p.id === 'readability')?.score ?? health.score;
  const fails = checks.filter((c) => c.s === 'fail').length;
  const warns = checks.filter((c) => c.s === 'warn').length;
  const passed = checks.filter((c) => c.s === 'pass');
  const first = checks.find((c) => c.s === 'fail') ?? checks.find((c) => c.s === 'warn') ?? null;
  const [sel, setSel] = useState<string>(() => (first ?? checks[0]).id);
  const [on, setOn] = useState(false);
  const c = checks.find((x) => x.id === sel) ?? checks[0];
  useEffect(() => setOn(false), [sel]);
  const show = async (x: Check) => {
    if (tabId == null || !x.show) return;
    const r = await sendToTab<{ shown: number; hidden: number; cleared?: boolean }>(tabId, { type: 'ffp:highlight-issue', id: x.show, label: x.title });
    setOn(!!r?.shown);
    if (r?.shown) window.setTimeout(() => setOn(false), 6000);
    if (r && !r.shown && !r.cleared) toast(r.hidden ? 'In a hidden part of the page right now' : 'Not on the page any more. Read the page again to update.');
  };
  const detail = (x: Check) => (
    <div className="tdet" aria-live="polite">
      <div className="tdtop"><StatusIcon s={x.s} /><span className="v">{x.value}</span></div>
      <div className="tdtext">
        <b title={x.title}>{x.title}</b>
        <p>{x.detail}</p>
      </div>
      {x.sample && x.s !== 'pass' && <div className="quote">“{x.sample}”</div>}
      {x.show && <button className="btn sm keepgrey" aria-pressed={on && sel === x.id} onClick={() => show(x)}><Icon icon={Target02Icon} size={16} />{on && sel === x.id ? 'Hide outlines' : 'Show on page'}</button>}
    </div>
  );
  const sumStrip = (
    <div className="tssum three">
      <div className={`tsnum${passed.length ? ' ok' : ''}`}><b>{passed.length}</b><span>passed</span></div>
      <div className={`tsnum${warns ? ' warn' : ''}`}><b>{warns}</b><span>to check</span></div>
      <div className={`tsnum${fails ? ' bad' : ''}`}><b>{fails}</b><span>to fix</span></div>
    </div>
  );

  // A: a summary strip, the checks as tiles, the chosen one's detail below.
  return (
    <Block id="sys-health" title="Readability" info="Checked against WCAG 2.1 AA contrast and common reading guidelines. Text on images or gradients is not checked." count={<ScorePill n={score} />}>
      {sumStrip}
      <div className="tiles" id="sys-read">
        {checks.map((x) => (
          <button key={x.id} className="tile" aria-pressed={sel === x.id} onClick={() => setSel(x.id)}>
            <span className="tp"><StatusIcon s={x.s} /><span className="v">{x.value}</span></span>
            <b>{x.short}</b>
          </button>
        ))}
      </div>
      {detail(c)}
      {system.viewportWidth ? (
        <p className="dnote">
          Checked at this window's width, {system.viewportWidth}px.
          {system.viewportWidth < 1024 ? ' The side panel makes the page narrower, so this site may be showing its tablet layout and text sizes. Make the browser window wider, then read the page again, to check its desktop sizes.' : ''}
        </p>
      ) : null}
    </Block>
  );
}

// ------------------------------------------------------------- developer checks

const TIPS = 3;

function DevCard({ system, scan }: { system: SystemScan; scan: PageScan }) {
  const d = useMemo(() => devSummary(system.dev, scan), [system, scan]);
  const [open, setOpen] = useState(false);
  const [fams, setFams] = useState(false);
  const [allTips, setAllTips] = useState(false);
  const kb = Math.round(d.knownBytes / 1024);
  const formats = Object.entries(d.formats);
  // Things to look at first, then what is already fine.
  const tips = [...d.tips].sort((x, y) => (x.level === 'ok' ? 1 : 0) - (y.level === 'ok' ? 1 : 0));
  const toDo = tips.filter((t) => t.level !== 'ok').length;
  const size = d.files ? (kb ? `${kb} KB${d.unknownSizes ? '+' : ''}` : 'Size hidden') : null;
  const summary = [`${d.files} ${d.files === 1 ? 'file' : 'files'}`, size, `${toDo} ${toDo === 1 ? 'tip' : 'tips'}`].filter(Boolean).join(' · ');
  const shownTips = allTips ? tips : tips.slice(0, TIPS);
  return (
    <Block id="sys-dev" title="Developer checks" info="The font files this page loads, how big they are, and tips for loading them faster.">
      <button className="btn wide fold" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="t"><span className="h">For developers</span><span className="sub">{summary}</span></span>
        <Icon icon={open ? ArrowDown01Icon : ArrowRight01Icon} size={16} />
      </button>
      {open && (
        <div className="sysload">
          <div className="stats">
            <div className="stat"><span>Files</span><b>{d.files}</b></div>
            <div className="stat"><span>Size</span><b>{d.files ? (kb ? `${kb} KB${d.unknownSizes ? '+' : ''}` : 'Hidden') : '0'}</b></div>
            <div className="stat" title={formats.map(([f, n]) => `${f.toUpperCase()}: ${n} ${n === 1 ? 'file' : 'files'}`).join(', ')}>
              <span>Formats</span><b className="wrap">{formats.map(([f]) => f.toUpperCase()).join(' · ') || 'None'}</b>
            </div>
          </div>
          {d.unknownSizes > 0 && <p className="sub">{d.unknownSizes} {d.unknownSizes === 1 ? 'file comes' : 'files come'} from a server that hides download sizes, so the total is a minimum.</p>}
          <div className="dlist">
            {shownTips.map((t, i) => (
              <div key={i} className="dtip"><StatusIcon s={t.level === 'ok' ? 'pass' : 'warn'} /><p>{t.text}</p></div>
            ))}
          </div>
          {tips.length > TIPS && (
            <button className="btn wide dshowall" aria-expanded={allTips} onClick={() => setAllTips(!allTips)}>
              <Icon icon={ArrowDown01Icon} size={16} className={allTips ? 'flip' : undefined} />{allTips ? 'Show fewer' : `Show all ${tips.length} tips`}
            </button>
          )}
          {(d.families.length > 0 || system.dev.preloads.length > 0) && (
            <div className="famsbox">
              <button className="btn wide devbtn famhead" aria-expanded={fams} onClick={() => setFams(!fams)}>
                <Icon icon={SourceCodeIcon} size={16} /><span className="grow">Each family · {d.families.length} {d.families.length === 1 ? 'family' : 'families'}</span><Icon icon={fams ? ArrowDown01Icon : ArrowRight01Icon} size={16} />
              </button>
              {fams && (
                <div className="fams">
                  {d.families.map((f) => (
                    <div key={f.family} className="fam">
                      <b title={f.family}>{f.family}</b>
                      <span className="r">{f.loaded} of {f.faces} {f.faces === 1 ? 'file' : 'files'}</span>
                      <span className="d">
                        {!f.used && f.loaded === 0
                          ? 'Not used on this page'
                          : `${f.weightsLoaded.join(', ') || 'No weights loaded'} · font-display ${f.display.join(', ') || 'auto'}${!f.used ? ' · not used here' : ''}`}
                      </span>
                    </div>
                  ))}
                  {system.dev.preloads.length > 0 && (
                    <div className="fam preloads">
                      <span className="d">Preloaded: {system.dev.preloads.map((u) => u.split('/').pop()).join(', ')}</span>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </Block>
  );
}

/** Type system health: the score ring, then every part as a line saying what was found, worst first. */
function HealthCard({ health }: { health: Health }) {
  const R = 26, L = 2 * Math.PI * R;
  const [more, setMore] = useState<string | null>(null);
  const parts = [...health.parts].sort((a, b) => a.score - b.score);
  const weakest = parts[0];
  const tone = toneOf(health.score);
  return (
    <Block id="sys-parts" title="Type system health" info="Fonts, sizes, weights, loading and readability, scored from what this page uses." count={<ScorePill n={health.score} />}>
      <div className={`rscore ${tone}`}>
        <svg viewBox="0 0 64 64" className="ring" aria-hidden="true">
          <circle cx="32" cy="32" r={R} className="rtrack" />
          <circle cx="32" cy="32" r={R} className="rfill" strokeDasharray={`${(health.score / 100) * L} ${L}`} transform="rotate(-90 32 32)" />
        </svg>
        <span className="rnum">{health.score}</span>
        <div className="rtext">
          <b>{health.score}/100 · {health.grade}</b>
          <span>{weakest && weakest.score < 85 ? `Weakest: ${weakest.label}` : 'Every part is in good shape'}</span>
        </div>
      </div>
      <ul className="hlist">
        {parts.map((p) => {
          // What needs fixing; when nothing does, the one line saying it is fine.
          const shown = p.findings.filter((f) => f.level !== 'ok');
          const lines = shown.length ? shown : p.findings.slice(0, 1);
          // One short line each; the rest only when asked for.
          const open = more === p.id;
          return (
            <li key={p.id} className="hrow" data-part={p.id}>
              <span className={`hdot ${toneOf(p.score)}`} aria-hidden="true" />
              <div className="htext">
                <b>{p.label}</b>
                {open
                  ? lines.map((f, i) => <p key={i}>{f.text}{f.fix && ` ${f.fix}`}</p>)
                  : lines[0] && <p className="clamp">{lines[0].text}</p>}
                {lines.length > 1 && (
                  <button className="hmore" aria-expanded={open} onClick={() => setMore(open ? null : p.id)}>
                    {open ? 'Show less' : `Show ${lines.length - 1} more`}
                  </button>
                )}
              </div>
              <span className="hn">{p.score}</span>
            </li>
          );
        })}
      </ul>
      <p className="sub foot">Scored from the fonts, sizes, weights, loading and readability this page uses.</p>
    </Block>
  );
}

// ------------------------------------------------------------- dropdown

interface DdOption<T extends string> { value: T; label: string; hint?: string }

/** A small custom listbox: a filled button that opens a menu with a subtle edge and shadow. */
export function Dropdown<T extends string>({ value, options, onChange, label, prefix }: { value: T; options: DdOption<T>[]; onChange: (v: T) => void; label: string; prefix?: string }) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const wrap = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const cur = options.find((o) => o.value === value) ?? options[0];

  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    list.current?.focus();
    return () => document.removeEventListener('pointerdown', close);
  }, [open]);

  const openMenu = () => {
    setActive(Math.max(0, options.findIndex((o) => o.value === value)));
    setOpen(true);
  };
  const pick = (v: T) => {
    onChange(v);
    setOpen(false);
    btn.current?.focus();
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(options.length - 1, a + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    else if (e.key === 'Home') { e.preventDefault(); setActive(0); }
    else if (e.key === 'End') { e.preventDefault(); setActive(options.length - 1); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(options[active].value); }
    else if (e.key === 'Escape' || e.key === 'Tab') { setOpen(false); if (e.key === 'Escape') btn.current?.focus(); }
  };

  return (
    <div className="sysdd" data-open={open || undefined} ref={wrap}>
      <button
        ref={btn}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${label}: ${cur?.label ?? ''}`}
        onClick={() => (open ? setOpen(false) : openMenu())}
        onKeyDown={(e) => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); openMenu(); } }}
      >
        <span className="val">{prefix && <span className="pre">{prefix}</span>}<span className="txt">{cur?.label}</span></span>
        <span className="chev"><Icon icon={ArrowDown01Icon} size={16} /></span>
      </button>
      {open && (
        <ul role="listbox" aria-label={label} tabIndex={-1} ref={list} onKeyDown={onKey} aria-activedescendant={`${label}-${active}`.replace(/\W+/g, '-')}>
          {options.map((o, i) => (
            <li
              key={o.value}
              id={`${label}-${i}`.replace(/\W+/g, '-')}
              role="option"
              aria-selected={o.value === value}
              data-active={i === active || undefined}
              onPointerEnter={() => setActive(i)}
              onClick={() => pick(o.value)}
            >
              <span className="txt">{o.label}</span>
              {o.value === value ? <Icon icon={Tick02Icon} size={14} /> : o.hint ? <span className="hint">{o.hint}</span> : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ------------------------------------------------------------- export (one dropdown, Copy and Download)

type ExportChoice = ExportFormat | 'figma';

function ExportCard({ styles, scan, system, tabId, toast }: { styles: NamedStyle[]; scan: PageScan; system: SystemScan; tabId: number | null; toast: (m: string) => void }) {
  const [format, setFormat] = useState<ExportChoice>('css');
  const [copied, markCopied] = useCopied();
  const [busy, setBusy] = useState(false);
  const meta = format === 'figma' ? null : EXPORTS.find((e) => e.id === format)!;
  const text = useMemo(() => (format === 'figma' ? '' : exportSystem(format, styles, scan.host)), [format, styles, scan.host]);

  const figma = async (): Promise<string | null> => {
    if (tabId == null) return null;
    setBusy(true);
    try {
      return (await buildFigmaPayload(scan, tabId, system)).text;
    } catch {
      toast("Couldn't copy for Figma");
      return null;
    } finally {
      setBusy(false);
    }
  };
  const copy = async () => {
    const t = format === 'figma' ? await figma() : text;
    if (t == null) return;
    if (await copyToClipboard(t)) {
      markCopied('code');
      if (format === 'figma') toast('Copied for Figma');
    } else toast(COPY_FAIL);
  };
  const download = async () => {
    const t = format === 'figma' ? await figma() : text;
    if (t == null) return;
    const file = format === 'figma' ? 'figma-type-system.txt' : meta!.file;
    const url = URL.createObjectURL(new Blob([t], { type: format === 'tokens' ? 'application/json' : 'text/plain' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = file;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    toast(`Downloaded ${file}`);
  };
  const options = [...EXPORTS.map((e) => ({ value: e.id as ExportChoice, label: e.label, hint: e.file })), { value: 'figma' as ExportChoice, label: 'Figma (Fynder plugin)', hint: 'Paste in the plugin' }];
  return (
    <Block id="sys-export" title="Use this type system" info="Copy it as code, or paste it into a design tool." count={`${styles.length} ${styles.length === 1 ? 'style' : 'styles'}`}>
      <Dropdown<ExportChoice> label="Export format" value={format} onChange={setFormat} options={options} />
      {format === 'figma' ? (
        <>
          <ol className="figsteps">
            <li>Copy for Figma below.</li>
            <li>In Figma, run the Fynder plugin.</li>
            <li>Paste. You get {styles.length} text {styles.length === 1 ? 'style' : 'styles'}, and each font with its licence and closest free stand-in.</li>
          </ol>
          <button className="btn wide" onClick={copy} disabled={busy || tabId == null}>
            <Icon icon={copied === 'code' ? Tick02Icon : FigmaIcon} size={16} />{busy ? 'Preparing…' : copied === 'code' ? 'Copied' : 'Copy for Figma'}
          </button>
        </>
      ) : (
        <>
          <div className="codebox">
            <div className="codehead">
              <span>{meta!.file}</span>
              <button className="btn sm codecopy" onClick={copy} aria-label={`Copy ${meta!.label}`}>
                <Icon icon={copied === 'code' ? Tick02Icon : Copy01Icon} size={14} />{copied === 'code' ? 'Copied' : 'Copy'}
              </button>
            </div>
            <pre className="code" tabIndex={0} aria-label={`${meta!.label} code`}>{text}</pre>
          </div>
          <button className="btn wide" onClick={download} disabled={busy}><Icon icon={Download01Icon} size={16} />Download {meta!.file}</button>
          <p className="sub foot">{meta!.note}</p>
        </>
      )}
    </Block>
  );
}

// ------------------------------------------------------------- compare

interface Saved { scan: PageScan; system: SystemScan | null; savedAt: number }

function CompareCard({ tabId, scan, system, styles }: { tabId: number | null; scan: PageScan; system: SystemScan; styles: NamedStyle[] }) {
  const [others, setOthers] = useState<{ tabId: number; title: string; saved: Saved }[]>([]);
  const [pick, setPick] = useState<string>('');
  const [open, setOpen] = useState(false);
  useEffect(() => {
    (async () => {
      const all = await chrome.storage.session.get(null);
      const tabs = await chrome.tabs.query({});
      const openTabs = new Map(tabs.map((t) => [t.id, t]));
      const list = Object.entries(all)
        .filter(([k]) => k.startsWith('compare:'))
        .map(([k, v]) => ({ tabId: Number(k.slice(8)), saved: v as Saved }))
        .filter((o) => o.tabId !== tabId && openTabs.has(o.tabId) && o.saved?.scan)
        .map((o) => ({ ...o, title: openTabs.get(o.tabId)?.title ?? o.saved.scan.host }));
      setOthers(list);
      if (list.length && !pick) setPick(String(list[0].tabId));
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabId]);
  const other = others.find((o) => String(o.tabId) === pick) ?? null;
  return (
    <Block id="sys-compare" title="Compare" info="See this page's type next to another site open in a tab." className="syscompare">
      <button className="btn wide fold" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="t"><span className="h">Compare with another tab</span><span className="sub">See this page's type next to another site.</span></span>
        <Icon icon={open ? ArrowDown01Icon : ArrowRight01Icon} size={16} />
      </button>
      {open && (!others.length ? (
        <p className="sub">Open another site in a new tab and click the Fynder icon there (or switch to it with the panel open). It then appears here to compare with this page.</p>
      ) : (
        <>
          {other && <Comparison a={{ scan, system, styles }} b={other.saved} />}
        </>
      ))}
    </Block>
  );
}

function Comparison({ a, b }: { a: { scan: PageScan; system: SystemScan; styles: NamedStyle[] }; b: Saved }) {
  const bStyles = useMemo(() => (b.system ? nameStyles(b.system.styles) : []), [b]);
  const name = (f: PageFontUsage) => f.displayName || f.family;
  const aFonts = a.scan.fonts.map(name);
  const bFonts = b.scan.fonts.map(name);
  const allFonts = [...new Set([...aFonts, ...bFonts])];
  const body = (list: NamedStyle[]) => list.find((s) => s.name === 'body');
  const h1 = (list: NamedStyle[]) => list.find((s) => s.name === 'h1') ?? list.find((s) => /^h[1-6]$|display/.test(s.name));
  const fmt = (s?: NamedStyle) => (s ? `${s.displayName} ${s.size}px / ${s.lh ?? 'normal'}` : 'None found');
  const scaleText = (list: NamedStyle[]) => {
    if (!list.length) return 'Unknown';
    const sc = detectScale(list);
    return sc.ratio ? `${sc.ratio}, ${sc.label?.toLowerCase()}` : 'No single scale';
  };
  const readText = (n: number) => (n ? `${n} to look at` : 'All clear');
  const same = a.scan.host === b.scan.host;
  const title = b.scan.title || 'Other tab';
  const hb = same ? (title.length > 28 ? `${title.slice(0, 27).trimEnd()}…` : title) : b.scan.host;
  const rows: [string, string, string][] = [
    ['Fonts', String(aFonts.length), String(bFonts.length)],
    ['Body text', fmt(body(a.styles)), b.system ? fmt(body(bStyles)) : 'Open System on that tab once'],
    ['Main heading', fmt(h1(a.styles)), b.system ? fmt(h1(bStyles)) : '…'],
    ['Text styles', String(a.styles.length), b.system ? String(bStyles.length) : '…'],
    ['Size scale', scaleText(a.styles), b.system ? scaleText(bStyles) : '…'],
    ['Readability', readText(a.system.issues.length), b.system ? readText(b.system.issues.length) : '…'],
  ];
  const mark = (yes: boolean) => (yes ? <span className="yes" role="img" aria-label="Yes"><Icon icon={Tick02Icon} size={14} /></span> : <span className="no" role="img" aria-label="No">–</span>);
  return (
    <>
      <div className="cmphead"><span /><b>This page</b><b title={b.scan.title}>{hb}</b></div>
      <div className="cmprows">
        {rows.map(([k, x, y]) => (
          <div key={k} className="cmprow"><span className="k">{k}</span><span>{x}</span><span>{y}</span></div>
        ))}
      </div>
      <div className="cmphead"><b className="k">Fonts</b><span /><span /></div>
      <div className="cmprows">
        {allFonts.map((f) => <div key={f} className="cmprow font"><span className="k" title={f}>{f}</span><span>{mark(aFonts.includes(f))}</span><span>{mark(bFonts.includes(f))}</span></div>)}
      </div>
    </>
  );
}

const IS_MAC = /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);

/** Before a page is read: the same states as the Page tab, worded for the type system. */
function SystemNotRead({ tab }: { tab: TabState }) {
  const [canInject, setCanInject] = useState<boolean | null>(null);
  useEffect(() => {
    const on = () => hasAllSitesAccess().then(setCanInject);
    on();
    chrome.permissions.onAdded.addListener(on);
    chrome.permissions.onRemoved.addListener(on);
    return () => {
      (chrome.permissions.onAdded as unknown as chrome.events.Event<() => void>).removeListener(on);
      (chrome.permissions.onRemoved as unknown as chrome.events.Event<() => void>).removeListener(on);
    };
  }, []);
  const what = <Steps items={['Every text size next to a clean scale', 'Readability checks you can show on the page', 'The type system as CSS, Tailwind or Figma']} />;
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
          <p>This page is a file on your computer.<br />Turn on file access to read its type.</p>
        </EmptyState>
      );
    }
    const blocked = /does not let|blocks every extension/i.test(tab.injectError);
    return (
      <EmptyState title={blocked ? "Can't read Chrome pages" : "Can't read this page"} listTitle="What this tab shows" list={what}>
        <p>{blocked ? <>Chrome blocks extensions on its own pages.<br />Open a website to check its type.</> : tab.injectError}</p>
      </EmptyState>
    );
  }
  if (canInject) {
    return (
      <EmptyState title="Reading this page" busy>
        <p>Measuring every text size on this page.<br />This takes a few seconds.</p>
      </EmptyState>
    );
  }
  return (
    <EmptyState
      drawing="hover"
      title="No page read yet"
      listTitle="What this tab shows"
      list={what}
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
        Press <span className="kbds">{(IS_MAC ? ['Option', 'Shift', 'F'] : ['Alt', 'Shift', 'F']).map((k) => <Cap key={k} k={k} />)}</span> on any website<br />to check its type here.
      </p>
    </EmptyState>
  );
}
