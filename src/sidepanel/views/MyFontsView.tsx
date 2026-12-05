// "Use with my fonts": a sub-page of the System tab in three steps.
// 1. Pick your fonts  2. Your styles (the page's styles redone in them)  3. Export
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown01Icon, ArrowLeft01Icon, ArrowRight01Icon, Copy01Icon, Download01Icon, FigmaIcon, PlusSignIcon, Search01Icon, SysComputerIcon, SysEditIcon, SysUndoIcon, Tick02Icon } from '../../shared/icons';
import { sendToTab, type ApplyTypeFace } from '../../shared/messages';
import type { AdaptKey, TypeMetrics } from '../../shared/typeadapt';
import { Icon } from '../components/Icon';
import { Block } from '../components/Block';
import { EmptyState } from '../components/EmptyState';
import { useVariant } from '../lib/ivariant';
import { applyToPage, undoOnPage } from '../lib/applytype';
import { copyToClipboard, usePageScan, useSystemScan, type TabState } from '../lib/hooks';
import { libraryFonts, localFonts, localFontsReady, measurePicked, nameFont, pageFontFor, searchFonts, type PickedFont } from '../lib/myfonts';
import { buildRows, exportMine, fEm, fLh, fPx, figmaMine, metricsKey, rowsToApply, type Edit, type Fonts, type MyFormat, type MyRow, type NameStyle, type Slot } from '../lib/mystyles';
import { localFontAccessAvailable } from '../lib/installed';
import { nameStyles } from '../lib/system';

interface Props {
  tab: TabState;
  toast: (m: string) => void;
  onBack: () => void;
}

const SLOT_LABEL: Record<Slot, string> = { heading: 'Heading font', body: 'Body font', mono: 'Mono font' };
const STEP_TITLE = ['Pick your fonts', 'Your styles', 'Export'];
const FIRST_STYLES = 3;

export function MyFontsView({ tab, toast, onBack }: Props) {
  const ready = !!tab.ping;
  const { scan } = usePageScan(tab.tabId, ready, tab.ping?.url, tab.fontsVersion);
  const { system: fresh } = useSystemScan(tab.tabId, ready, tab.ping?.url, scan, tab.fontsVersion);
  // While the page is read again (its fonts finished loading), keep showing the last reading instead of flashing back to "Reading".
  const lastSystem = useRef(fresh);
  if (fresh) lastSystem.current = fresh;
  const system = fresh ?? lastSystem.current;
  const styles = useMemo(() => (system ? nameStyles(system.styles) : []), [system]);
  const siteFonts = useMemo(() => new Map((scan?.fonts ?? []).map((f) => [f.key, f])), [scan]);

  const [step, setStep] = useState(1);
  const [fonts, setFonts] = useState<Fonts>({ heading: null, body: null, mono: null });
  const [picking, setPicking] = useState<Slot | null>(null);
  const [slots, setSlots] = useState<Record<string, Slot>>({});
  const [edits, setEdits] = useState<Record<string, Edit>>({});
  const [onPage, setOnPage] = useState(false);
  const [names, setNames] = useState<NameStyle>('simple');
  const [format, setFormat] = useState<MyFormat>('css');
  const styleVar = useVariant('mstyle');
  const [allStyles, setAllStyles] = useState(false);

  // The site's fonts, measured the way the page draws them.
  const [theirs, setTheirs] = useState<Map<string, TypeMetrics | null>>(new Map());
  useEffect(() => {
    if (tab.tabId == null || !styles.length) return;
    const list = [...new Map(styles.map((s) => [metricsKey(s), { family: s.family, weight: s.weight, style: s.style }])).values()];
    sendToTab<{ ok: boolean; metrics: (TypeMetrics | null)[] }>(tab.tabId, { type: 'ffp:type-metrics', fonts: list }, 15000).then((r) => {
      if (r?.ok) setTheirs(new Map(list.map((f, i) => [metricsKey(f), r.metrics[i] ?? null])));
    });
  }, [tab.tabId, styles]);

  // Your fonts, loaded and measured in the panel.
  const [yours, setYours] = useState<Map<string, TypeMetrics | null>>(new Map());
  const [cssOf, setCssOf] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    for (const f of Object.values(fonts)) {
      if (!f || cssOf.has(f.id)) continue;
      measurePicked(f, tab.tabId).then(({ css, metrics }) => {
        setCssOf((m) => new Map(m).set(f.id, css));
        setYours((m) => new Map(m).set(f.id, metrics));
      });
    }
  }, [fonts, tab.tabId, cssOf]);

  const rows = useMemo(() => (fonts.heading && fonts.body ? buildRows(styles, fonts, siteFonts, theirs, yours, slots, edits) : []), [styles, fonts, siteFonts, theirs, yours, slots, edits]);

  // The files the page needs, fetched once per font.
  const pageFonts = useRef(new Map<string, { faces?: ApplyTypeFace[]; fontUrlCss?: string }>());
  const showOnPage = useCallback(async (list: MyRow[]) => {
    if (tab.tabId == null) return false;
    for (const f of new Set(list.map((r) => r.font))) {
      if (!pageFonts.current.has(f.id)) pageFonts.current.set(f.id, await pageFontFor(f, tab.tabId));
    }
    const r = await applyToPage(tab.tabId, 'mine', rowsToApply(list, pageFonts.current));
    return !!r?.ok;
  }, [tab.tabId]);

  // Keep the page in step with your edits while it shows your fonts.
  useEffect(() => {
    if (!onPage || !rows.length) return;
    const t = window.setTimeout(() => showOnPage(rows), 250);
    return () => window.clearTimeout(t);
  }, [onPage, rows, showOnPage]);
  // Leaving this page puts the website back.
  const tabRef = useRef(tab.tabId);
  tabRef.current = tab.tabId;
  const onPageRef = useRef(onPage);
  onPageRef.current = onPage;
  useEffect(() => () => {
    if (onPageRef.current && tabRef.current != null) undoOnPage(tabRef.current);
  }, []);

  const togglePage = async () => {
    if (tab.tabId == null) return;
    if (onPage) {
      setOnPage(false);
      await undoOnPage(tab.tabId);
      return;
    }
    setOnPage(true);
    if (!(await showOnPage(rows))) {
      setOnPage(false);
      toast('No answer. Reload the page');
    }
  };

  const back = () => {
    if (step === 1) onBack();
    else setStep(step - 1);
    window.scrollTo(0, 0);
  };
  const go = (n: number) => {
    setStep(n);
    window.scrollTo(0, 0);
  };
  const choose = (slot: Slot, f: PickedFont | null) => {
    const next = { ...fonts, [slot]: f };
    setFonts(next);
    // After the heading font, the body font list opens by itself.
    setPicking(slot === 'heading' && !next.body ? 'body' : null);
  };

  if (!ready || !system) {
    return (
      <div className="mfv mfw">
        <SubTop step={step} onBack={back} />
        {ready ? (
          <EmptyState title="Reading this page" busy><p>Finding its text styles. It takes a moment.</p></EmptyState>
        ) : (
          <EmptyState title="Open a page first"><p>Click the Font Finder Plus icon on a page, then come back here.</p></EmptyState>
        )}
      </div>
    );
  }

  return (
    <div className="mfv mfw">
      <SubTop step={step} onBack={back} />
      {step === 1 && (
        <Block id="mf-pick" title="Pick your fonts" info="Choose a heading and a body font from your Library, Google Fonts or this computer. A mono font is optional." count={`${[fonts.heading, fonts.body, fonts.mono].filter(Boolean).length} of 3`}>
          <p className="sub">Tap a slot to choose from your Library, Google Fonts or this computer.</p>
          <div className="slots">
            {(['heading', 'body', 'mono'] as Slot[]).map((slot) => (
              <div key={slot} className="slotwrap">
                <SlotButton slot={slot} font={fonts[slot]} css={fonts[slot] ? cssOf.get(fonts[slot]!.id) : undefined} open={picking === slot} onClick={() => setPicking(picking === slot ? null : slot)} />
                {picking === slot && <Picker slot={slot} current={fonts[slot]} onPick={(f) => choose(slot, f)} onClose={() => setPicking(null)} />}
              </div>
            ))}
          </div>
          <div className="acts">
            <button className="btn primary wide" disabled={!fonts.heading || !fonts.body} onClick={() => go(2)}>
              {fonts.heading && fonts.body ? 'See your styles' : 'Pick a heading and body font'}<Icon icon={ArrowRight01Icon} size={16} />
            </button>
          </div>
        </Block>
      )}
      {step === 2 && (
        <>
          <Block title="Your fonts" info="The fonts your styles use. Change one to try another." className="mfchosen">
            {(['heading', 'body', 'mono'] as Slot[]).filter((s) => s !== 'mono' || fonts.mono).map((slot) => (
              <div key={slot} className="chosen">
                <span className="aa" style={{ fontFamily: cssOf.get(fonts[slot]!.id) }} aria-hidden="true">Aa</span>
                <span className="t"><small>{SLOT_LABEL[slot]}</small><b style={{ fontFamily: cssOf.get(fonts[slot]!.id) }}>{fonts[slot]!.name}</b></span>
                <button className="btn sm" aria-label={`Change ${SLOT_LABEL[slot].toLowerCase()}`} onClick={() => { setPicking(slot); go(1); }}>Change</button>
              </div>
            ))}
          </Block>
          <Block title="See it on this page" info="Shows your fonts and sizes on the website in this tab. Turn it off to put the page back.">
            <div className="pvrow">
              <span className="t"><b id="mf-onpage-label">{onPage ? 'Showing on this page' : 'Show my fonts on this page'}</b><span>Turn it off to put the page back.</span></span>
              <button className="switch" role="switch" aria-checked={onPage} aria-labelledby="mf-onpage-label" onClick={togglePage} />
            </div>
          </Block>
          <Block id="mf-styles" title="Your styles" info="Each value is worked out from the fonts' real proportions. Tap Edit to change one." count={`${rows.length} ${rows.length === 1 ? 'style' : 'styles'}`}>
            <p className="sub">Each value is worked out from the fonts' real proportions. Tap Edit to change one.</p>
            <div className={`mfrows v${styleVar}`}>
              {(allStyles ? rows : rows.slice(0, FIRST_STYLES)).map((r) => (
                <StyleRow
                  key={r.s.id}
                  variant={styleVar}
                  r={r}
                  css={cssOf.get(r.font.id)}
                  fonts={fonts}
                  onSlot={(slot) => setSlots((m) => ({ ...m, [r.s.id]: slot }))}
                  onEdit={(k, v) => setEdits((m) => ({ ...m, [r.s.id]: { ...m[r.s.id], [k]: v } }))}
                  onReset={() => setEdits((m) => { const n = { ...m }; delete n[r.s.id]; return n; })}
                />
              ))}
            </div>
            {rows.length > FIRST_STYLES && (
              <button className="btn wide dshowall" aria-expanded={allStyles} onClick={() => setAllStyles(!allStyles)}>
                <Icon icon={ArrowDown01Icon} size={16} className={allStyles ? 'flip' : undefined} />{allStyles ? 'Show fewer' : `Show all ${rows.length} styles`}
              </button>
            )}
            <div className="acts">
              <button className="btn primary wide" onClick={() => go(3)}>Export these styles<Icon icon={ArrowRight01Icon} size={16} /></button>
            </div>
          </Block>
        </>
      )}
      {step === 3 && scan && (
        <ExportStep rows={rows} names={names} setNames={setNames} format={format} setFormat={setFormat} site={{ host: scan.host, url: scan.url, title: scan.title }} toast={toast} />
      )}
    </div>
  );
}

function SubTop({ step, onBack }: { step: number; onBack: () => void }) {
  return (
    <div className="subtop shtop mftop">
      <button className="backbtn tip" data-tip="Back" aria-label="Back" onClick={onBack}><Icon icon={ArrowLeft01Icon} size={18} /></button>
      <h1 className="crumb"><span>Step {step} of 3</span><span className="sl" aria-hidden="true">·</span><b>{STEP_TITLE[step - 1]}</b></h1>
      <span aria-hidden="true" />
    </div>
  );
}

// ------------------------------------------------------------- step 1: slots and the font search

function SlotButton({ slot, font, css, open, onClick }: { slot: Slot; font: PickedFont | null; css?: string; open: boolean; onClick: () => void }) {
  const opt = slot === 'mono';
  if (!font) {
    return (
      <button className={`slot${opt ? ' opt' : ''}`} aria-expanded={open} onClick={onClick}>
        <span className="aa"><Icon icon={PlusSignIcon} size={18} /></span>
        <span className="t"><b>{SLOT_LABEL[slot]}{opt ? ' · optional' : ''}</b><small>{opt ? 'For labels and code' : 'Tap to choose'}</small></span>
      </button>
    );
  }
  return (
    <button className={`slot set${opt ? ' opt' : ''}`} aria-expanded={open} aria-label={`${SLOT_LABEL[slot]}: ${font.name}. Change`} onClick={onClick}>
      <span className="aa" style={{ fontFamily: css }}>Aa</span>
      <span className="t"><small>{SLOT_LABEL[slot]}</small><b className="fname" style={{ fontFamily: css }}>{font.name}</b></span>
      <span className="go chipbtn">Change</span>
    </button>
  );
}

const FROM_LABEL = { library: 'Your Library', google: 'Google Fonts', local: 'This computer' } as const;
const FIRST_CARDS = 8;

function Picker({ slot, current, onPick, onClose }: { slot: Slot; current: PickedFont | null; onPick: (f: PickedFont | null) => void; onClose: () => void }) {
  const variant = useVariant('mpick');
  const [q, setQ] = useState('');
  const [finding, setFinding] = useState(false);
  const [more, setMore] = useState(false);
  const [from, setFrom] = useState<'all' | 'library' | 'google' | 'local'>('all');
  const [library, setLibrary] = useState<PickedFont[]>([]);
  const [local, setLocal] = useState<PickedFont[]>([]);
  const [localAsked, setLocalAsked] = useState(localFontsReady());
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    libraryFonts().then(setLibrary).catch(() => undefined);
    if (localFontsReady()) localFonts().then(setLocal).catch(() => undefined);
  }, []);
  useEffect(() => { if (finding) input.current?.focus(); }, [finding]);
  const results = useMemo(() => searchFonts(q, slot, library, local, 60), [q, slot, library, local]);
  const askLocal = async () => {
    setLocalAsked(true);
    try {
      setLocal(await localFonts());
    } catch {
      setLocal([]);
    }
  };
  const canLocal = localFontAccessAvailable();
  const none = slot === 'mono' && current;
  const searchBox = (
    <label className="search">
      <Icon icon={Search01Icon} size={16} />
      <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Type a font name" aria-label={`Find a font for the ${SLOT_LABEL[slot].toLowerCase()}`} autoComplete="off" spellCheck={false} />
    </label>
  );

  if (variant === 'b') {
    // B: chips for where the fonts come from, then a plain list.
    const list = results.filter((r) => from === 'all' || r.from === from);
    return (
      <div className="picker pickb" onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}>
        <div className="seg srcs" role="group" aria-label="Where the fonts come from">
          {(['all', 'library', 'google'] as const).map((k) => (
            <button key={k} aria-pressed={from === k} onClick={() => setFrom(k)}>{k === 'all' ? 'Suggested' : k === 'library' ? 'Library' : 'Google'}</button>
          ))}
          {canLocal && <button aria-pressed={from === 'local'} onClick={() => { setFrom('local'); if (!localAsked) askLocal(); }}>Computer</button>}
        </div>
        {searchBox}
        <ul className="flist" aria-label="Fonts">
          {none && <li><button className="fitem" onClick={() => onPick(null)}><span className="fn none">No mono font</span><small>Labels and code use your body font</small></button></li>}
          {list.map(({ font }) => <li key={font.id}><FontItem font={font} on={current?.id === font.id} onPick={() => onPick(font)} /></li>)}
          {!list.length && <li className="nores">{from === 'local' && !local.length ? 'Allow Chrome to share the fonts on this computer to see them here.' : q ? `No fonts match “${q}”.` : 'No fonts here yet.'}</li>}
        </ul>
      </div>
    );
  }

  // A: font cards with a plus; dots show the weights. Search hides behind "Find another font".
  const shown = finding || more ? results : results.slice(0, FIRST_CARDS);
  let last: string | null = null;
  return (
    <div className="picker picka" onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}>
      {finding && searchBox}
      <ul className="fcards" aria-label="Fonts">
        {none && <li><button className="fcard2 nonecard" onClick={() => onPick(null)}><span className="plus"><Icon icon={PlusSignIcon} size={16} /></span><span className="t"><span className="fn none">No mono font</span><small>Labels and code use your body font</small></span></button></li>}
        {shown.map(({ font, from: f }) => {
          const head = f !== last ? FROM_LABEL[f] : null;
          last = f;
          return (
            <li key={font.id}>
              {head && <span className="grp">{head}</span>}
              <FontCard font={font} on={current?.id === font.id} onPick={() => onPick(font)} />
            </li>
          );
        })}
        {!shown.length && <li className="nores">No fonts match “{q}”.</li>}
      </ul>
      <div className="pickacts">
        {!finding && !more && results.length > FIRST_CARDS && <button className="btn wide" onClick={() => setMore(true)}><Icon icon={ArrowDown01Icon} size={16} />Show more fonts</button>}
        {!finding && <button className="btn wide" onClick={() => setFinding(true)}><Icon icon={Search01Icon} size={16} />Find another font</button>}
        {canLocal && !localAsked && (
          <button className="localcard" onClick={askLocal}>
            <Icon icon={SysComputerIcon} size={16} />
            <span className="t"><b>Add fonts from this computer</b><small>Chrome asks first. They stay on this computer.</small></span>
            <Icon icon={ArrowRight01Icon} size={16} />
          </button>
        )}
      </div>
    </div>
  );
}

/** A: one font as a card: a plus, its name in its own letters, and a dot for each weight. */
function FontCard({ font, on, onPick }: { font: PickedFont; on: boolean; onPick: () => void }) {
  const css = useFontCss(font);
  const n = font.weights === 'any' ? 0 : font.weights.length;
  return (
    <button ref={css.ref} className="fcard2 fitem" aria-pressed={on} onClick={onPick}>
      <span className="plus" aria-hidden="true"><Icon icon={on ? Tick02Icon : PlusSignIcon} size={16} /></span>
      <span className="t">
        <span className="fn" style={{ fontFamily: css.css }}>{font.name}</span>
        <small>
          {n ? <span className="dots" aria-hidden="true">{Array.from({ length: Math.min(n, 9) }, (_, i) => <i key={i} />)}</span> : null}
          {font.weights === 'any' ? 'Variable · all weights' : n === 1 ? '1 weight' : `${n} weights`}{font.from === 'google' || font.catalogFamily ? ' · Free' : ''}
        </small>
      </span>
    </button>
  );
}

/** The font's own letters for its name, loaded when it scrolls into view. */
function useFontCss(font: PickedFont) {
  const [css, setCss] = useState<string | undefined>(font.from === 'local' ? `"${font.name}"` : undefined);
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (font.from === 'local') return;
    const el = ref.current;
    if (!el) return;
    let off = false;
    const io = new IntersectionObserver((e) => {
      if (!e[0]?.isIntersecting) return;
      io.disconnect();
      if (font.catalogFamily) nameFont(font.catalogFamily).then((c) => !off && c && setCss(c));
      else measurePicked(font, null).then(({ css: c }) => !off && setCss(c));
    });
    io.observe(el);
    return () => {
      off = true;
      io.disconnect();
    };
  }, [font]);
  return { css, ref };
}

function FontItem({ font, on, onPick }: { font: PickedFont; on: boolean; onPick: () => void }) {
  const [css, setCss] = useState<string | undefined>(font.from === 'local' ? `"${font.name}"` : undefined);
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (font.from === 'local') return;
    // Load the name's letters only when the row scrolls into view.
    const el = ref.current;
    if (!el) return;
    let off = false;
    const io = new IntersectionObserver((e) => {
      if (!e[0]?.isIntersecting) return;
      io.disconnect();
      if (font.catalogFamily) nameFont(font.catalogFamily).then((c) => !off && c && setCss(c));
      else measurePicked(font, null).then(({ css: c }) => !off && setCss(c));
    });
    io.observe(el);
    return () => {
      off = true;
      io.disconnect();
    };
  }, [font]);
  const w = font.weights === 'any' ? 'All weights' : font.weights.length === 1 ? '1 weight' : `${font.weights.length} weights`;
  return (
    <button ref={ref} className="fitem" aria-pressed={on} onClick={onPick}>
      <span className="fn" style={{ fontFamily: css }}>{font.name}</span>
      <small>{w}{font.from === 'google' || font.catalogFamily ? ' · Free' : ''}</small>
      {on && <span className="tick" aria-label="Chosen"><Icon icon={Tick02Icon} size={16} /></span>}
    </button>
  );
}

// ------------------------------------------------------------- step 2: one style

const KEYS: { k: AdaptKey; label: string; f: (n: number) => string; unit: string; step: number }[] = [
  { k: 'size', label: 'Size', f: fPx, unit: 'px', step: 0.5 },
  { k: 'lh', label: 'Line height', f: fLh, unit: '', step: 0.05 },
  { k: 'ls', label: 'Letter spacing', f: fEm, unit: 'em', step: 0.005 },
  { k: 'weight', label: 'Weight', f: String, unit: '', step: 100 },
];

function StyleRow({ variant, r, css, fonts, onSlot, onEdit, onReset }: { variant: 'a' | 'b' | 'c'; r: MyRow; css?: string; fonts: Fonts; onSlot: (s: Slot) => void; onEdit: (k: AdaptKey, v: number) => void; onReset: () => void }) {
  const [editing, setEditing] = useState(false);
  const [open, setOpen] = useState(false);
  const val = (k: AdaptKey) => (k === 'size' ? r.size : k === 'lh' ? r.lh : k === 'ls' ? r.ls : r.weight);
  const from = (k: AdaptKey) => (k === 'size' ? r.from.size : k === 'lh' ? r.from.lh : k === 'ls' ? r.from.ls : r.from.weight);
  const slotOptions = (['heading', 'body', 'mono'] as Slot[]).filter((s) => s !== 'mono' || fonts.mono);
  const edited = Object.keys(r.edited).length > 0;
  const editBlock = editing && (
    <div className="edit">
      <div className="seg" role="group" aria-label={`Font for ${r.name}`}>
        {slotOptions.map((s) => (
          <button key={s} aria-pressed={r.slot === s} onClick={() => onSlot(s)}>{SLOT_LABEL[s].replace(' font', '')}</button>
        ))}
      </div>
      <div className="fields">
        {KEYS.map(({ k, label, unit, step }) => (
          <NumField key={k} label={`${label}${unit ? ` (${unit})` : ''}`} value={val(k)} step={step} onChange={(v) => onEdit(k, v)} />
        ))}
      </div>
      {edited && <button className="linkbtn" onClick={onReset}><Icon icon={SysUndoIcon} size={16} />Use our values</button>}
    </div>
  );
  const editBtn = <button className="btn sm" aria-expanded={editing} onClick={() => setEditing(!editing)}><Icon icon={editing ? Tick02Icon : SysEditIcon} size={16} />{editing ? 'Done' : 'Edit'}</button>;
  const sample = <div className="smp" dir="auto" style={{ fontFamily: css, fontSize: Math.min(r.size, 26), fontWeight: r.weight, letterSpacing: `${r.ls}em`, lineHeight: 1.2, textTransform: r.caps ? 'uppercase' : undefined }}>{r.s.sample || r.name}</div>;
  const changes = KEYS.map(({ k, label, f }) => ({ k, label, a: f(from(k)), b: f(val(k)), mine: r.edited[k] != null, why: r.edited[k] != null ? `You set this. Ours was ${f(r.auto[k])}.` : r.auto.why[k] }));

  if (variant === 'b') {
    // B: one line each: name, sample, the size change; tap to see every change and edit.
    const size = changes[0];
    return (
      <div className={`mfrow rowb${open ? ' open' : ''}`} data-style={r.s.name}>
        <button className="rhead" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className="nm"><b>{r.name}</b><small>{r.font.name}</small></span>
          <span className="sz">{size.a !== size.b ? <><s>{size.a}</s> → <b>{size.b}</b></> : size.b}</span>
          <Icon icon={open ? ArrowDown01Icon : ArrowRight01Icon} size={16} />
        </button>
        {open && (
          <div className="rbody">
            {sample}
            <div className="chgs">
              {changes.map((c) => (
                <div key={c.k} className={`chg${c.a !== c.b ? '' : ' same'}`}>
                  <span className="l">{c.label}</span>
                  <span className="v">{c.a !== c.b ? <><s>{c.a}</s><span className="arr" aria-label="to">→</span><b>{c.b}</b></> : <>Same · {c.b}</>}</span>
                </div>
              ))}
            </div>
            <div className="rbtns">{editBtn}</div>
            {editBlock}
          </div>
        )}
      </div>
    );
  }
  if (variant === 'c') {
    // C: the sample first, the changes as small chips, Edit beside the name.
    return (
      <div className="mfrow rowc" data-style={r.s.name}>
        <div className="top">
          <span className="nm"><b>{r.name}</b><small>{r.font.name} · {SLOT_LABEL[r.slot].replace(' font', '').toLowerCase()} font</small></span>
          {editBtn}
        </div>
        {sample}
        <div className="cchips">
          {changes.map((c) => (
            <span key={c.k} className={`cchip${c.a !== c.b ? ' on' : ''}`} title={c.why}><em>{c.label}</em>{c.a !== c.b ? <>{c.a} → <b>{c.b}</b></> : c.b}</span>
          ))}
        </div>
        {editBlock}
      </div>
    );
  }
  return (
    <div className="mfrow" data-style={r.s.name}>
      <div className="top">
        <span className="nm"><b>{r.name}</b><small>{r.font.name} · {SLOT_LABEL[r.slot].replace(' font', '').toLowerCase()} font</small></span>
        {editBtn}
      </div>
      {sample}
      <div className="chgs">
        {changes.map((c) => (
          <div key={c.k} className={`chg${c.a !== c.b ? '' : ' same'}`}>
            <span className="l">{c.label}</span>
            <span className="v">{c.a !== c.b ? <><s>{c.a}</s><span className="arr" aria-label="to">→</span><b>{c.b}</b></> : <>Same · {c.b}</>}</span>
            {(c.a !== c.b || c.mine) && <span className="why">{c.why}</span>}
          </div>
        ))}
      </div>
      {editBlock}
    </div>
  );
}

function NumField({ label, value, step, onChange }: { label: string; value: number; step: number; onChange: (v: number) => void }) {
  const [text, setText] = useState(String(value));
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setText(String(value));
  }, [value]);
  const commit = (t: string) => {
    const n = Number(t.replace(',', '.').replace('−', '-'));
    if (Number.isFinite(n) && t.trim() !== '') onChange(step >= 100 ? Math.round(n) : n);
  };
  return (
    <label className="nf">
      <span>{label}</span>
      <input
        className="field"
        inputMode="decimal"
        value={text}
        onFocus={() => { focused.current = true; }}
        onBlur={() => { focused.current = false; setText(String(value)); }}
        onChange={(e) => { setText(e.target.value); commit(e.target.value); }}
      />
    </label>
  );
}

// ------------------------------------------------------------- step 3: export

function ExportStep({ rows, names, setNames, format, setFormat, site, toast }: { rows: MyRow[]; names: NameStyle; setNames: (n: NameStyle) => void; format: MyFormat; setFormat: (f: MyFormat) => void; site: { host: string; url: string; title: string }; toast: (m: string) => void }) {
  const [copied, setCopied] = useState(false);
  const code = useMemo(() => (format === 'figma' ? '' : exportMine(format, rows, names, site.host)), [format, rows, names, site.host]);
  const copy = async () => {
    const text = format === 'figma' ? figmaMine(rows, names, site).text : code;
    if (await copyToClipboard(text)) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
      if (format === 'figma') toast('Copied for Figma');
    } else toast("Couldn't copy. Try again");
  };
  const download = () => {
    const file = format === 'css' ? 'my-type.css' : 'my-theme.css';
    const url = URL.createObjectURL(new Blob([code], { type: 'text/css' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = file;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    toast(`Downloaded ${file}`);
  };
  const first = rows[0];
  return (
    <Block id="mf-export" title="Export" info="Copy your styles as CSS or Tailwind, or paste them into the Font Finder Plus Figma plugin." count={`${rows.length} ${rows.length === 1 ? 'style' : 'styles'}`}>
      <div className="lab">
        <span id="mf-names">Style names</span>
        <div className="seg" role="group" aria-labelledby="mf-names">
          <button aria-pressed={names === 'simple'} onClick={() => setNames('simple')}>Simple{first ? `: ${first.name}` : ''}</button>
          <button aria-pressed={names === 'site'} onClick={() => setNames('site')}>The site's{first ? `: ${first.s.name}` : ''}</button>
        </div>
      </div>
      <div className="lab">
        <span id="mf-format">Format</span>
        <div className="seg" role="group" aria-labelledby="mf-format">
          {([['css', 'CSS'], ['tailwind', 'Tailwind'], ['figma', 'Figma']] as [MyFormat, string][]).map(([k, l]) => (
            <button key={k} aria-pressed={format === k} onClick={() => setFormat(k)}>{l}</button>
          ))}
        </div>
      </div>
      {format === 'figma' ? (
        <>
          <div className="figlist">
            {rows.map((r) => (
              <div key={r.s.id}><span>{names === 'simple' ? r.name : r.s.name}</span><em>{r.font.name} {r.weight} · {fPx(r.size)} / {fLh(r.lh)}</em></div>
            ))}
          </div>
          <button className="btn wide" onClick={copy}><Icon icon={copied ? Tick02Icon : FigmaIcon} size={16} />{copied ? 'Copied' : 'Copy for Figma'}</button>
          <p className="sub foot">Copies {rows.length} text {rows.length === 1 ? 'style' : 'styles'}. In Figma, run the Font Finder Plus plugin and paste.</p>
        </>
      ) : (
        <>
          <div className="codebox">
            <div className="codehead">
              <span>{format === 'css' ? 'my-type.css' : 'my-theme.css'}</span>
              <button className="btn sm codecopy" onClick={copy} aria-label={`Copy ${format === 'css' ? 'CSS' : 'Tailwind'}`}><Icon icon={copied ? Tick02Icon : Copy01Icon} size={14} />{copied ? 'Copied' : 'Copy'}</button>
            </div>
            <pre className="code" tabIndex={0} aria-label={`${format === 'css' ? 'CSS' : 'Tailwind'} code`}>{code}</pre>
          </div>
          <button className="btn wide" onClick={download}><Icon icon={Download01Icon} size={16} />Download {format === 'css' ? 'my-type.css' : 'my-theme.css'}</button>
        </>
      )}
    </Block>
  );
}
