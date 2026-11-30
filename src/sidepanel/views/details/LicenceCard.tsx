import { ALLOWED_LABEL, USES, knownFont, summaryFor, type Allowed } from '../../../shared/licences';
import type { LicenseType, ParsedFontFile } from '../../../shared/types';
import { Block } from '../../components/Block';

/** ok: allowed. paid: needs a licence. chk: check (grey ring). no: not allowed. */
const TONE: Record<Allowed, string> = { yes: 'ok', conditions: 'ok', licence: 'paid', check: 'chk', no: 'no', unknown: 'chk' };

/** The licence in six plain answers. The full licence is one tap away. */
export function LicenceCard({ id, name, licenseType, source, parsed, fromCatalogue }: { id?: string; name: string; licenseType: LicenseType; source: string; parsed: ParsedFontFile | null; fromCatalogue: boolean }) {
  const known = knownFont(name) ?? (parsed?.familyName ? knownFont(parsed.familyName) : null);
  const s = summaryFor(licenseType, known, source);
  const from = known ? `${known.licence === 'commercial' ? 'Sold by' : 'From'} ${known.by}.` : fromCatalogue ? 'Licence from the Google Fonts catalogue.' : '';
  return (
    <Block id={id} title="License" info="What the license lets you do with this font, in plain words. A summary, not legal advice.">
      <div className="dverdict">
        <b>{s.name.replace(/\.$/, '')}.</b>
        <p>{s.short}{from ? ` ${from}` : ''}</p>
      </div>
      <div className="duses">
        {USES.map((u, i) => {
          const v = s.uses[u.key];
          return (
            <div key={u.key} className="duse" title={v.note || undefined}>
              <span className="n">{String(i + 1).padStart(2, '0')}</span>
              <span className="grow">{u.label}</span>
              <span className={`st ${TONE[v.a]}`}><i />{ALLOWED_LABEL[v.a]}</span>
            </div>
          );
        })}
      </div>
      <div className="dfootcol">
        {s.url && <a className="btn wide" href={s.url} target="_blank" rel="noreferrer">Read the full license</a>}
        <span className="dsmall">A summary, not legal advice.</span>
      </div>
    </Block>
  );
}
