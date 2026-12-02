import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowReloadHorizontalIcon, SourceCodeIcon, Target02Icon } from '../../../shared/icons';
import { sendToTab } from '../../../shared/messages';
import { Icon } from '../../components/Icon';
import { useGoogleFont } from '../../lib/google';
import { Block } from '../../components/Block';
import { CopyButton } from './CopyButton';

export interface Axis { tag: string; name: string; min: number; max: number; default: number }

const NAMES: Record<string, string> = { wght: 'Weight', wdth: 'Width', opsz: 'Optical size', slnt: 'Slant', ital: 'Italic', GRAD: 'Grade', XHGT: 'x-height', SOFT: 'Softness', WONK: 'Wonky' };

/**
 * Variable font playground. Uses the site's own file when it is variable
 * (and can then apply settings on the page), or the Google Fonts version.
 */
/** Hide the bar's line marker while it sits under the name or the value. */
function hideEdgeUnderText(el: HTMLLabelElement | null) {
  if (!el) return;
  requestAnimationFrame(() => {
    const edge = el.querySelector<HTMLElement>('.axedge'); const n = el.querySelector<HTMLElement>('.axn'); const v = el.querySelector<HTMLElement>('.axv');
    if (!edge || !n || !v) return;
    const x = edge.getBoundingClientRect().left; const r = n.getBoundingClientRect(); const rv = v.getBoundingClientRect();
    edge.classList.toggle('under', (x > r.left - 4 && x < r.right + 4) || (x > rv.left - 4 && x < rv.right + 4));
  });
}

export function PlaygroundCard({ id, axes, fromFile, fontCss, googleFamily, pageKey, tabId, text, toast }: { id?: string; axes: Axis[]; fromFile: boolean; fontCss: string; googleFamily: string | null; pageKey: string | null; tabId: number | null; text: string; toast: (m: string) => void }) {
  const gfCss = useGoogleFont(!fromFile ? googleFamily : null, { axes: true });
  const css = fromFile ? fontCss : gfCss;
  const initial = useMemo(() => Object.fromEntries(axes.map((a) => [a.tag, a.default])), [axes]);
  const [vals, setVals] = useState<Record<string, number>>(initial);
  const [live, setLive] = useState(false);
  const timer = useRef<number>();
  useEffect(() => setVals(initial), [initial]);

  const settings = axes.map((a) => `"${a.tag}" ${vals[a.tag] ?? a.default}`).join(', ');
  const canLive = fromFile && !!pageKey && tabId != null;

  useEffect(() => {
    if (!live || !canLive) return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      sendToTab(tabId!, { type: 'ffp:vary', key: pageKey!, settings, weight: vals.wght != null ? String(Math.round(vals.wght)) : null });
    }, 60);
  }, [live, canLive, settings, tabId, pageKey, vals.wght]);

  const stopLive = () => {
    setLive(false);
    if (canLive) sendToTab(tabId!, { type: 'ffp:unswap', key: pageKey! });
  };

  if (!axes.length) return null;
  return (
    <Block id={id} title="Variable" className="dvar" info="Move the sliders to try the font's variable axes, then copy the settings or try them on the page." count={`${axes.length} ${axes.length === 1 ? 'axis' : 'axes'}`}>
      <p className="dplay" dir="auto" style={{ fontFamily: css, fontVariationSettings: settings }}>{text}</p>
      <div className="axes">
        {axes.map((a) => {
          const step = a.max - a.min > 20 ? 1 : 0.1;
          const v = vals[a.tag] ?? a.default;
          const pct = a.max > a.min ? (v - a.min) / (a.max - a.min) : 0;
          return (
            <label key={a.tag} className="axis axbar" ref={(el) => hideEdgeUnderText(el)} style={{ ['--p' as string]: pct }}>
              <i className="axfill" aria-hidden="true" /><i className="axedge" aria-hidden="true" />
              <span className="axn">{NAMES[a.tag] ?? a.name} <span className="axt">{a.tag}</span></span>
              <span className="axv">{Math.round(v * 10) / 10}</span>
              <input type="range" min={a.min} max={a.max} step={step} value={v} aria-label={NAMES[a.tag] ?? a.name} onChange={(e) => setVals({ ...vals, [a.tag]: Number(e.target.value) })} />
            </label>
          );
        })}
      </div>
      <div className="dfoot">
        {canLive && (
          <button className={`btn sm${live ? ' primary' : ''}`} aria-pressed={live} onClick={() => (live ? stopLive() : setLive(true))}>
            <Icon icon={Target02Icon} size={15} />{live ? 'Showing on page' : 'Apply on page'}
          </button>
        )}
        <CopyButton className="btn sm" icon={SourceCodeIcon} label="Copy CSS" text={`font-variation-settings: ${settings};`} onFail={() => toast('Could not copy')} />
        <button className="btn sm" onClick={() => setVals(initial)}><Icon icon={ArrowReloadHorizontalIcon} size={16} />Reset</button>
      </div>
      <p className="dnote">
        {fromFile ? 'Using the font file from this site.' : 'Using the Google Fonts version. The site loads a fixed weight, so these settings cannot be shown on the page.'}
      </p>
    </Block>
  );
}
