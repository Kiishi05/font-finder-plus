// Fonts I've seen: a local, opt-in history of the fonts on pages you read.
// Search it ("serif", "mono free", "stripe"), pause it per site, delete a site
// or everything.
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';
import { CLASS_LABEL, licenseBadge } from '../../shared/catalog';
import { db } from '../../shared/db';
import { ArrowDown01Icon, ArrowLeft01Icon, ArrowUp01Icon, Delete02Icon, Globe02Icon, PauseIcon, PlayIcon, Search01Icon } from '../../shared/icons';
import { clearSeen, deleteSeenSite, searchSeen, seenSites, setPaused, type SeenGroup } from '../../shared/seen';
import { hasAllSitesAccess, requestAllSitesAccess, type Settings } from '../../shared/settings';
import { Block } from '../components/Block';
import { EmptyState, Steps } from '../components/EmptyState';
import { Icon } from '../components/Icon';
import { useGoogleFont } from '../lib/google';
import { ensureRecord } from '../lib/imagefonts';

const when = (t: number) => {
  const days = Math.floor((Date.now() - t) / 86400000);
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : days < 7 ? `${days} days ago` : days < 14 ? 'last week' : days < 30 ? `${Math.floor(days / 7)} weeks ago` : new Date(t).toLocaleDateString();
};
const fontsWord = (n: number) => `${n} ${n === 1 ? 'font' : 'fonts'}`;
const FIRST_ROWS = 5;
const FIRST_SITES = 8;

export function SeenView({ settings, update, host, onBack, onOpenFontId, toast }: {
  settings: Settings;
  update: (p: Partial<Settings>) => void;
  /** The site in the current tab. */
  host: string | null;
  onBack: () => void;
  onOpenFontId: (id: string) => void;
  toast: (m: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [allRows, setAllRows] = useState(false);
  const [allSites, setAllSites] = useState(false);
  const [lic, setLic] = useState('all');
  // Fonts kept by the background worker arrive as a message: read the history again at once.
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const on = (m: unknown) => { if ((m as { type?: string } | null)?.type === 'ffp:seen-changed') setTick((t) => t + 1); };
    chrome.runtime.onMessage.addListener(on);
    return () => chrome.runtime.onMessage.removeListener(on);
  }, []);
  const count = useLiveQuery(() => db.seen.count(), [tick]);
  const groups = useLiveQuery(() => searchSeen(query), [query, count, tick]) ?? [];
  const sites = useLiveQuery(() => seenSites(), [count, tick]) ?? [];
  const paused = settings.seenPaused;
  const togglePause = async (h: string) => {
    const list = await setPaused(h, !paused.includes(h));
    update({ seenPaused: list });
    toast(list.includes(h) ? `Paused on ${h}` : `Recording again on ${h}`);
  };
  // With access to every site, each page you open is kept (in the background).
  // Without it, only the pages you read with Font Finder Plus.
  const [access, setAccess] = useState<boolean | null>(null);
  useEffect(() => { hasAllSitesAccess().then(setAccess); }, []);
  const allowAll = async () => {
    const ok = await requestAllSitesAccess();
    setAccess(ok);
    if (ok) toast("Keeping fonts from every site you open");
  };
  const hostPaused = !!host && paused.includes(host);

  const top = (
    <div className="subtop shtop lbsubtop">
      <button className="backbtn tip" data-tip="Back" aria-label="Back" onClick={onBack}><Icon icon={ArrowLeft01Icon} size={18} /></button>
      <h1 className="crumb"><span>Library /</span><b>Fonts I've seen</b></h1>
      <span aria-hidden="true" />
    </div>
  );

  if (!settings.seenEnabled) {
    return (
      <div className="libv lbw seenw">
        {top}
        <div id="seen-off">
          <EmptyState
            drawing="plain"
            title="Fonts I've seen is off"
            actions={<button className="btn primary" onClick={() => { update({ seenEnabled: true }); toast("Fonts I've seen is on"); }}>Turn on</button>}
            listTitle="What it keeps"
            list={<Steps items={['The fonts on pages you read', 'Which site, and when', 'Only on this computer']} />}
          >
            <p>Keep a list of the fonts on pages you read,<br />so you can find that serif later.</p>
          </EmptyState>
        </div>
      </div>
    );
  }

  // The page in this tab, once read, is being kept; without access to every site,
  // that is the only way pages are kept, so the card offers it instead.
  const recbar = host ? (
    <section className="section seenrec">
      <i className={`recdot${hostPaused ? ' off' : ''}`} />
      <span className="grow">{hostPaused ? 'Paused on' : 'Recording on'} <b>{host}</b></span>
      <button className="btn sm2 tip tipr" data-tip={hostPaused ? `Keep fonts from ${host} again` : `Stop keeping fonts from ${host}`} aria-label={hostPaused ? `Resume recording on ${host}` : `Pause recording on ${host}`} onClick={() => togglePause(host)}>
        <Icon icon={hostPaused ? PlayIcon : PauseIcon} size={16} />{hostPaused ? 'Resume' : 'Pause'}
      </button>
    </section>
  ) : access === false ? (
    <section className="section seenrec seenask">
      <span className="eic"><Icon icon={Globe02Icon} size={18} /></span>
      <span className="grow"><b>Only pages you read are kept</b><span>Allow every site to keep fonts as you browse</span></span>
      <button className="btn sm2" onClick={allowAll}>Allow</button>
    </section>
  ) : null;

  if (count === 0) {
    return (
      <div className="libv lbw seenw">
        {top}
        {recbar}
        <EmptyState drawing="plain" title="Nothing recorded yet">
          {access === false
            ? <p>Read a site with Font Finder Plus<br />and its fonts show up here.</p>
            : <p>Browse as usual. The fonts on pages<br />you open show up here.</p>}
        </EmptyState>
      </div>
    );
  }

  const tone = (g: SeenGroup) => licenseBadge(g.licenseType).text;
  const tones = ['Free', 'Paid', 'System', 'Unknown'].map((t) => ({ t, n: groups.filter((g) => tone(g) === t).length })).filter((x) => x.n);
  const shown = lic === 'all' ? groups : groups.filter((g) => tone(g) === lic);
  const rows = allRows ? shown : shown.slice(0, FIRST_ROWS);
  const siteRows = allSites ? sites : sites.slice(0, FIRST_SITES);

  return (
    <div className="libv lbw seenw">
      {top}
      {recbar}

      <div className="libsearch">
        <span className="s"><Icon icon={Search01Icon} size={16} /></span>
        <input id="seen-search" type="text" aria-label="Search the history" placeholder="Search a name, a site or serif" value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>

      {tones.length > 1 && (
        <div className="colrow" role="group" aria-label="Licence">
          <button className="chip" aria-pressed={lic === 'all'} onClick={() => setLic('all')}>All <span className="n">{groups.length}</span></button>
          {tones.map(({ t, n }) => (
            <button key={t} className="chip" aria-pressed={lic === t} onClick={() => setLic(t)}><i className={`ldot ${t.toLowerCase()}`} />{t} <span className="n">{n}</span></button>
          ))}
        </div>
      )}

      <Block id="seen-list" title="Seen" count={fontsWord(shown.length)} className="seenfonts">
        {!shown.length && count !== undefined && (
          <div className="lbnone">
            <span className="eic"><Icon icon={Search01Icon} size={20} /></span>
            <h3>No fonts match</h3>
            <p>Try a site, “serif”, “mono” or “free”.</p>
            <button className="btn wide" onClick={() => { setQuery(''); setLic('all'); }}>Clear search</button>
          </div>
        )}
        {rows.map((g) => <SeenRow key={g.name} g={g} onOpen={async () => onOpenFontId(await ensureRecord(g.catalogFamily ?? g.name))} />)}
        {shown.length > FIRST_ROWS && (
          <button className="btn wide" onClick={() => setAllRows(!allRows)}><Icon icon={allRows ? ArrowUp01Icon : ArrowDown01Icon} size={16} />{allRows ? 'See less' : 'See more'}</button>
        )}
      </Block>

      {sites.length > 0 && (
        <Block id="seen-sites" title="Sites" info="Pause a site to stop keeping its fonts, like your bank or work tools. Fonts already kept stay until you delete them." count={String(sites.length)} className="seensites">
          {siteRows.map((s) => {
            const p = paused.includes(s.host);
            return (
              <div key={s.host} className={`site${p ? ' paused' : ''}`}>
                <span className="st2">
                  <b title={`${s.host}, last ${when(s.lastSeen)}`}>{s.host}</b>
                  <span>{p ? 'Paused · ' : ''}{fontsWord(s.fonts)} · {when(s.lastSeen)}</span>
                </span>
                <button className="iconbtn sm tip tipr" data-tip={p ? 'Keep its fonts again' : 'Pause this site'} aria-label={p ? `Record ${s.host} again` : `Stop recording ${s.host}`} onClick={() => togglePause(s.host)}>
                  <Icon icon={p ? PlayIcon : PauseIcon} size={16} />
                </button>
                <button className="iconbtn sm tip tipr del" data-tip="Delete its fonts" aria-label={`Delete ${s.host} from the history`} onClick={async () => { await deleteSeenSite(s.host); toast(`Deleted ${s.host} from the history`); }}>
                  <Icon icon={Delete02Icon} size={16} />
                </button>
              </div>
            );
          })}
          {sites.length > FIRST_SITES && (
            <button className="btn wide" onClick={() => setAllSites(!allSites)}><Icon icon={allSites ? ArrowUp01Icon : ArrowDown01Icon} size={16} />{allSites ? 'See less' : 'See more'}</button>
          )}
        </Block>
      )}

      <Block title="History">
        {!confirm ? (
          <>
          <p className="lbtext">Kept only in this browser on this computer. Nothing is sent anywhere. To stop keeping fonts, turn it off in Settings.</p>
          <button className="btn wide lbdel" onClick={() => setConfirm(true)} disabled={!count}><Icon icon={Delete02Icon} size={16} />Delete all history</button>
          </>
        ) : (
          <div className="lbconfirm" role="alert">
            <p>Delete the fonts of all {sites.length} {sites.length === 1 ? 'site' : 'sites'}? This can't be undone.</p>
            <div className="lbacts">
              <button className="btn" onClick={() => setConfirm(false)}>Cancel</button>
              <button className="btn dangerfill" onClick={async () => { await clearSeen(); setConfirm(false); toast('History deleted'); }}>Delete</button>
            </div>
          </div>
        )}
      </Block>
    </div>
  );
}

function SeenRow({ g, onOpen }: { g: SeenGroup; onOpen: () => void }) {
  const css = useGoogleFont(g.catalogFamily);
  const badge = licenseBadge(g.licenseType);
  const [more, setMore] = useState(false);
  const [first, ...rest] = g.sites;
  return (
    <div className="seenrow" onClick={(e) => { if (!(e.target as Element).closest('a, .linkbtn, .namebtn')) onOpen(); }}>
      <span className="top">
        <button className="namebtn n" style={{ fontFamily: g.catalogFamily ? css : undefined }} title={`${g.name} · ${CLASS_LABEL[g.classification]}`} onClick={onOpen}>{g.name}</button>
        <span className={`lic ${badge.tone}`}><i />{badge.text}</span>
      </span>
      <span className="w">
        {first && <><a href={first.pages[0]?.url} target="_blank" rel="noreferrer">{first.host}</a> · {when(first.lastSeen)}</>}
        {g.roles.length ? ` · ${g.roles.slice(0, 3).join(', ')}` : ''}
        {rest.length > 0 && (
          <> · <button className="linkbtn" aria-expanded={more} onClick={() => setMore(!more)}>{more ? 'fewer sites' : `${rest.length} more ${rest.length === 1 ? 'site' : 'sites'}`}</button></>
        )}
      </span>
      {more && (
        <span className="w sitesmore">
          {rest.map((s) => (
            <span key={s.host}>
              <a href={s.pages[0]?.url} target="_blank" rel="noreferrer">{s.host}</a> · {when(s.lastSeen)}{s.visits > 1 ? ` · ${s.visits.toLocaleString()} visits` : ''}
            </span>
          ))}
        </span>
      )}
    </div>
  );
}
