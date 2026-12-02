import type { ReactNode } from 'react';

/** Hide the bar's line marker while it sits under the name or the value. */
function hideEdgeUnderText(el: HTMLLabelElement | null) {
  if (!el) return;
  requestAnimationFrame(() => {
    const edge = el.querySelector<HTMLElement>('.bsedge');
    if (!edge) return;
    const x = edge.getBoundingClientRect().left;
    const under = [...el.querySelectorAll<HTMLElement>('.bsname, .bsval')].some((t) => {
      const r = t.getBoundingClientRect();
      return r.width > 0 && x > r.left - 4 && x < r.right + 4;
    });
    edge.classList.toggle('under', under);
  });
}

/**
 * The slider (Option B, bar): the whole row is the slider. The name and value sit inside a bar
 * that fills up to a line marker. A hidden native range input keeps keyboard and screen reader support.
 */
export function BarSlider({ name, tag, value, min, max, step = 1, shown, onChange, label, className = '', title }: {
  name?: ReactNode; tag?: string; value: number; min: number; max: number; step?: number; shown?: ReactNode;
  onChange: (v: number) => void; label: string; className?: string; title?: string;
}) {
  const p = max > min ? Math.min(1, Math.max(0, (value - min) / (max - min))) : 0;
  return (
    <label className={`bslider ${className}`} ref={(el) => hideEdgeUnderText(el)} style={{ ['--p' as string]: p }} title={title}>
      <i className="bsfill" aria-hidden="true" /><i className="bsedge" aria-hidden="true" />
      {name != null && <span className="bsname">{name}{tag && <span className="bstag">{tag}</span>}</span>}
      <span className="bsval">{shown ?? value}</span>
      <input type="range" min={min} max={max} step={step} value={value} aria-label={label} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}
