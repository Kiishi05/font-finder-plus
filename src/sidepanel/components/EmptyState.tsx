// Empty, waiting and blocked screens (Figma "Font Finder Design", Page row):
// a small drawing of a page, a title, one or two lines, actions, and an
// optional list pinned to the bottom (keys, or numbered steps).
import type { ReactNode } from 'react';
import { CursorPointer02Icon, File01Icon } from '../../shared/icons';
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
  if (kind === 'offline') return <OfflineMark />;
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

/** The offline drawing from the Figma design: wifi arcs with a warning sign in front. Colours follow the theme. */
function OfflineMark() {
  const tri = 'M29.9835 38.1473V41.9251M29.9835 46.8523V46.9301M30.3612 30.7028C31.2335 30.6696 33.4377 31.0916 35.5875 34.8903L40.9712 44.1196C43.0275 47.1646 44.0387 52.6286 36.4685 53.0386L30.0002 53.1846L23.4605 52.9991C15.8904 52.5893 17.0554 47.1686 18.9578 44.0803L24.3415 34.8508C26.4912 31.0523 28.6955 30.6301 29.568 30.6636L30.3612 30.7028Z';
  const back = 'M32.9024 37.4633V41.241M32.9024 46.1683V46.246M33.2802 30.0188C34.1524 29.9855 36.3567 30.4075 38.5064 34.2063L43.8902 43.4355C45.9464 46.4805 46.9577 51.9445 39.3874 52.3545L32.9192 52.5005L26.3794 52.315C18.8093 51.9053 19.9744 46.4845 21.8767 43.3963L27.2605 34.1668C29.4102 30.3683 31.6144 29.946 32.4869 29.9795L33.2802 30.0188Z';
  return (
    <svg className="esk-off" width="63" height="61" viewBox="0 0 63 61" fill="none" aria-hidden="true">
      <path d={back} fill="var(--off-line)" stroke="var(--off-line)" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M49.1699 24.9938C39.7509 16.6632 26.6699 16.6632 16.6699 24.9938" stroke="var(--off-line)" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M7.91992 17.4963C23.7094 4.1673 42.1304 4.16727 57.9199 17.496" stroke="var(--off-line)" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
      <path d={tri} fill="var(--off-fill)" stroke="var(--off-line)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
