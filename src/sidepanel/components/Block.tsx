// A titled block (Figma "Font Finder Design"): a mono label outside the card,
// with a fold arrow, an optional explanation and an optional count pill.
import { useState, type ReactNode } from 'react';
import { ArrowDown01Icon, InformationCircleIcon } from '../../shared/icons';
import { Icon } from './Icon';

export function SecLabel({ title, info, open, onToggle, count }: { title: string; info?: string; open: boolean; onToggle?: () => void; count?: ReactNode }) {
  return (
    <div className="seclabel slab">
      {onToggle ? (
        <button className="slabbtn" aria-expanded={open} onClick={onToggle}>
          <span className={`slabchev${open ? ' open' : ''}`}><Icon icon={ArrowDown01Icon} size={16} /></span>
          <h2>{title}</h2>
        </button>
      ) : (
        <span className="slabbtn fixed"><h2>{title}</h2></span>
      )}
      {info && (
        <span className="slabinfo tip" data-tip={info} tabIndex={0} aria-label={info} role="img">
          <Icon icon={InformationCircleIcon} size={14} />
        </span>
      )}
      <span className="grow" />
      {count != null && count !== false && <span className="cpill">{count}</span>}
    </div>
  );
}

/** A label and its card. The card folds away from the label. */
/** `bare`: the children are cards of their own, so no card is drawn around them.
 *  `fixed`: no fold arrow; the card always shows (used where you make or edit something). */
export function Block({ id, title, info, count, className, children, bare, fixed }: { id?: string; title: string; info?: string; count?: ReactNode; className?: string; children: ReactNode; bare?: boolean; fixed?: boolean }) {
  const [open, setOpen] = useState(true);
  return (
    <div className="block" id={id}>
      <SecLabel title={title} info={info} open={open || !!fixed} onToggle={fixed ? undefined : () => setOpen(!open)} count={count} />
      {(open || fixed) && (bare ? <div className={`blockbody${className ? ` ${className}` : ''}`}>{children}</div> : <section className={`section${className ? ` ${className}` : ''}`}>{children}</section>)}
    </div>
  );
}
