import { useMemo, useState } from 'react';
import { checkPacks, type PackResult } from '../../../shared/languages';
import { ArrowDown01Icon } from '../../../shared/icons';
import { Icon } from '../../components/Icon';
import { languageSample } from '../../lib/samples';
import type { Coverage } from '../../lib/coverage';

const FIRST = 6;

const FROM: Record<Coverage['from'], string> = {
  google: 'Checked against the full family on Google Fonts.',
  files: 'Checked against the font files this site loads. Other versions of this font may have more characters.',
  installed: 'Checked against the copy installed on this computer.',
};

/** Which languages the font can write, numbered. The first six show; the rest are one tap away. Tap a language to see a sample. */
export function LanguagesCard({ coverage, loading, empty, fontCss }: { coverage: Coverage | null; loading: boolean; empty: string; fontCss: string }) {
  const results = useMemo(() => (coverage ? checkPacks(coverage.codepoints) : []), [coverage]);
  const [open, setOpen] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  // Supported first, then those with a few letters missing, then the ones not included.
  const order = { full: 0, partial: 1, none: 2 } as Record<string, number>;
  const sorted = [...results].sort((a, b) => (order[a.status] ?? 1) - (order[b.status] ?? 1));
  const preview = [...sorted.filter((r) => r.status === 'full').slice(0, 4), ...sorted.filter((r) => r.status !== 'full' && r.status !== 'none').slice(0, 1), ...sorted.filter((r) => r.status === 'none').slice(0, 1)];
  const shown = all ? sorted : preview.length ? preview : sorted.slice(0, FIRST);
  const toggle = (code: string) => setOpen(open === code ? null : code);
  return (
    <div className="dlangs">
      {loading && !coverage && <p className="sub">Reading the font's characters…</p>}
      {!loading && !coverage && <p className="sub">{empty}</p>}
      {coverage && (
        <>
          <div className="langs">
            {shown.map((r, i) => <LangRow key={r.pack.code} n={i + 1} r={r} open={open === r.pack.code} onToggle={() => toggle(r.pack.code)} fontCss={fontCss} />)}
          </div>
          {sorted.length > shown.length || all ? (
            <button className="btn wide dshowall" aria-expanded={all} onClick={() => setAll(!all)}>
              <Icon icon={ArrowDown01Icon} size={16} className={all ? 'flip' : undefined} />{all ? 'Show fewer languages' : `Show all ${sorted.length} languages`}
            </button>
          ) : null}
          <p className="dnote">{FROM[coverage.from]} A language counts as supported when every letter of its alphabet is in the font. Boxes in a sample mean a missing character.</p>
        </>
      )}
    </div>
  );
}

/** "17 of 35 supported", for the section label. */
export function languageCount(coverage: Coverage | null): string | undefined {
  if (!coverage) return undefined;
  const r = checkPacks(coverage.codepoints);
  return `${r.filter((x) => x.status === 'full').length} of ${r.length} supported`;
}

function LangRow({ r, n, open, onToggle, fontCss }: { r: PackResult; n: number; open: boolean; onToggle: () => void; fontCss: string }) {
  const label = r.status === 'full' ? 'Supported' : r.status === 'none' ? 'Not included' : `${r.missing.length} letters missing`;
  const sample = languageSample(r.pack.code);
  return (
    <div className="lang">
      <button className="langhead" aria-expanded={open} onClick={onToggle}>
        <span className="n">{String(n).padStart(2, '0')}</span>
        <span className="grow">{r.pack.label}</span>
        <span className={`lst ${r.status}`}><i />{label}</span>
      </button>
      {open && (
        <div className="langbody">
          <p dir="auto" style={{ fontFamily: fontCss, fontSize: 26, margin: 0, lineHeight: 1.25 }}>{sample.code === r.pack.code ? sample.text : r.pack.required.slice(0, 60)}</p>
          {r.missing.length > 0 && (
            <span className="dnote">
              Missing: <span style={{ fontSize: 13, letterSpacing: '0.08em', fontFamily: 'system-ui' }}>{r.missing.slice(0, 80).join(' ')}</span>
              {r.missing.length > 80 ? ` and ${r.missing.length - 80} more` : ''}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
