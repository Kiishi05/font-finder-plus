import { useMemo, useState } from 'react';
import { ArrowDown01Icon, SourceCodeIcon, Target02Icon } from '../../../shared/icons';
import { pairsFor, type Pair } from '../../../shared/similar';
import type { Classification, PageFontUsage } from '../../../shared/types';
import { Icon } from '../../components/Icon';
import { trySwap, undoSwap, useGoogleFont, useSwaps } from '../../lib/google';
import type { ShapeResult } from '../../lib/shapes';
import { Block } from '../../components/Block';
import { CopyButton } from './CopyButton';

const FIRST = 3;

export function PairsCard({ id, shape, loading, classification, name, fontCss, exclude, pageKey, pageFonts, tabId, toast }: { id?: string; shape: ShapeResult | null; loading?: boolean; classification: Classification; name: string; fontCss: string; exclude: string; pageKey: string | null; pageFonts: PageFontUsage[] | null; tabId: number | null; toast: (m: string) => void }) {
  const swaps = useSwaps(tabId);
  // How the page uses this font: mostly for body text, or mostly for headings.
  const own = pageKey && pageFonts ? pageFonts.find((f) => f.key === pageKey) ?? null : null;
  const usedAs = own ? ((own.roles.body ?? 0) > (own.roles.heading ?? 0) ? 'body' : (own.roles.heading ?? 0) > 0 ? 'heading' : null) : null;
  const pairs = useMemo(() => (shape ? pairsFor(shape.shape, classification, { exclude, limit: 4, usedAs }) : []), [shape, classification, exclude, usedAs]);
  // Every partner for one font has the same role: a heading font, or a body font.
  const forBody = pairs[0]?.role === 'body';
  const [all, setAll] = useState(false);
  return (
    <Block id={id} title={forBody ? 'Pair with a body font' : 'Pair with a heading font'} info={`Fonts that go well with ${name}, shown with ${name} as the ${forBody ? 'headings' : 'body text'}.`} count={pairs.length > 0 ? `${pairs.length} fonts` : undefined}>
      {!shape && <p className="sub">{loading ? 'Measuring the font…' : 'The font could not be measured, so pairs cannot be suggested.'}</p>}
      {shape && !pairs.length && <p className="sub">No free font pairs well with this one. Its style is unusual, so it may work best on its own.</p>}
      {pairs.length > 0 && (
        <div className="dinners">
          {(all ? pairs : pairs.slice(0, FIRST)).map((p, i) => {
            // The page font that would take the partner: the other main role on this page.
            const target = pageKey && pageFonts ? partnerTarget(pageFonts, pageKey, p.role) : null;
            return <PairRow key={p.family} n={i + 1} p={p} name={name} fontCss={fontCss} target={target} active={!!target && swaps[target.key] === p.family} tabId={tabId} toast={toast} />;
          })}
        </div>
      )}
      {pairs.length > FIRST && (
        <button className="btn wide dshowall" aria-expanded={all} onClick={() => setAll(!all)}>
          <Icon icon={ArrowDown01Icon} size={16} className={all ? 'flip' : undefined} />{all ? 'Show fewer' : `Show all ${pairs.length}`}
        </button>
      )}
      {pairs.length > 0 && <p className="dnote">Proven pairings come first, then free families with a contrasting style and a similar x-height. Suggestions, not rules.</p>}
    </Block>
  );
}

/** The page's main font for headings or body text, other than this one. */
function partnerTarget(fonts: PageFontUsage[], ownKey: string, role: Pair['role']): PageFontUsage | null {
  const want = role === 'body' ? 'body' : 'heading';
  const others = fonts.filter((f) => f.key !== ownKey && f.kind !== 'generic');
  // The page's font for that role; failing that, its most used other font.
  return [...others].filter((f) => (f.roles[want] ?? 0) > 0).sort((a, b) => (b.roles[want] ?? 0) - (a.roles[want] ?? 0))[0]
    ?? [...others].sort((a, b) => b.elementCount - a.elementCount)[0] ?? null;
}

function PairRow({ n, p, name, fontCss, target, active, tabId, toast }: { n: number; p: Pair; name: string; fontCss: string; target: PageFontUsage | null; active: boolean; tabId: number | null; toast: (m: string) => void }) {
  const [busy, setBusy] = useState(false);
  const tryIt = async () => {
    if (!target || tabId == null) return;
    if (active) {
      await undoSwap(tabId, target.key);
      return;
    }
    setBusy(true);
    try {
      await trySwap(tabId, target.key, p.family, null);
      toast(`Showing ${p.family}`);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not try it on the page');
    } finally {
      setBusy(false);
    }
  };
  const css = useGoogleFont(p.family);
  const heading = p.role === 'body' ? { css: fontCss, label: name } : { css, label: p.family };
  const body = p.role === 'body' ? { css, label: p.family } : { css: fontCss, label: name };
  const pairCss = `h1, h2, h3 { font-family: "${heading.label}"; }\nbody { font-family: "${body.label}"; }`;
  return (
    <div className="dinner dpair" title={p.reason}>
      <div className="nm">
        <span className="n">{String(n).padStart(2, '0')}</span>
        <b>{p.family}</b><span className="faint">for {p.role === 'body' ? 'body text' : 'headings'}</span>
        <span className="grow" />
        <span className="lic free"><i />Free</span>
      </div>
      <div className="hd" style={{ fontFamily: heading.css }}>A quiet place to read</div>
      <div className="bd" style={{ fontFamily: body.css }}>Good type rarely announces itself. It sets a pace, gives the eye somewhere to rest, and lets the words do their work.</div>
      <div className="btns">
        {target && (
          <button className={`btn sm${active ? ' primary' : ''}`} aria-pressed={active} onClick={tryIt} disabled={busy} title={`Shows ${p.family} in place of ${target.displayName || target.family} on the page`}>
            <Icon icon={Target02Icon} size={16} />
            {busy ? 'Loading…' : active ? 'Showing on page' : 'Try on page'}
          </button>
        )}
        <CopyButton className="btn sm" icon={SourceCodeIcon} iconSize={16} label="Copy CSS" ariaLabel="Copy CSS for the pair" text={pairCss} />
      </div>
    </div>
  );
}
