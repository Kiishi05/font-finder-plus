// Empty, waiting and blocked screens (Figma "Font Finder Design", Page row):
// a small drawing of a page, a title, one or two lines, actions, and an
// optional list pinned to the bottom (keys, or numbered steps).
import type { ReactNode } from 'react';
import { CursorPointer02Icon, File01Icon, WifiError01Icon } from '../../shared/icons';
import { Icon } from './Icon';

export type Drawing = 'hover' | 'plain' | 'pdf' | 'file' | 'offline';

export function EmptyState({ drawing = 'plain', title, children, actions, list, listTitle, busy }: {
  drawing?: Drawing;
  title: string;
  children?: ReactNode;
  actions?: ReactNode;
  /** Rows pinned to the bottom of the panel. */
  list?: ReactNode;
  listTitle?: string;
  busy?: boolean;
}) {
  return (
    <div className={`estate${list ? ' haslist' : ''}`} role={busy ? 'status' : undefined}>
      <div className="ehero">
        <Sketch kind={drawing} />
        <div className="etext">
          <h2>{title}</h2>
          {children}
        </div>
        {actions && <div className="eacts2">{actions}</div>}
      </div>
      {list && (
        <div className="elist">
          {listTitle && <p className="elisttitle">{listTitle}</p>}
          {list}
        </div>
      )}
    </div>
  );
}

function Sketch({ kind }: { kind: Drawing }) {
  if (kind === 'offline') return <span className="esk-off" aria-hidden="true"><Icon icon={WifiError01Icon} size={56} /></span>;
  return (
    <div className={`esk esk-${kind}`} aria-hidden="true">
      <div className="esk-top"><i /><i /><i /><b /></div>
      {kind === 'pdf' ? (
        <span className="esk-addr"><Icon icon={File01Icon} size={10} />brochure.pdf<span className="x">×</span></span>
      ) : kind === 'hover' ? (
        <span className="esk-h">Aa Heading</span>
      ) : (
        <span className="esk-bar" />
      )}
      <span className="esk-ln" />
      <span className="esk-ln" />
      <span className="esk-ln short" />
      {kind !== 'pdf' && <div className="esk-tiles"><span /><span /></div>}
      {kind === 'hover' && (
        <>
          <span className="esk-cur"><svg width="12" height="12" viewBox="0 0 24 24"><path d="M5 3l14 7.5-6.2 1.6L9.6 18z" fill="currentColor" /></svg></span>
          <span className="esk-card"><b>Geist</b><small>600 · 22/24</small></span>
        </>
      )}
      {kind === 'file' && <span className="esk-tgl">Allow access to file URLs<i /></span>}
    </div>
  );
}

/** One row of the keys list: what it does, and the key or gesture. */
export function KeyRow({ what, children }: { what: string; children: ReactNode }) {
  return (
    <div className="krow">
      <span>{what}</span>
      <span className="kval">{children}</span>
    </div>
  );
}

export const Cap = ({ k }: { k: string }) => <kbd className="cap">{k}</kbd>;
export const Gesture = ({ text }: { text: string }) => (
  <span className="gesture"><Icon icon={CursorPointer02Icon} size={16} />{text}</span>
);

/** Numbered steps for the bottom list. */
export function Steps({ items }: { items: ReactNode[] }) {
  return (
    <ol className="esteps">
      {items.map((s, i) => (
        <li key={i}><span className="n">{i + 1}</span><span>{s}</span></li>
      ))}
    </ol>
  );
}
