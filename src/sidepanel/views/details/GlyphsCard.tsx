import { useEffect, useMemo, useState } from 'react';
import { ArrowDown01Icon, ArrowRight01Icon, Copy01Icon, Search01Icon, SourceCodeIcon } from '../../../shared/icons';
import { Icon } from '../../components/Icon';
import { Select } from '../../components/Select';
import { copyToClipboard } from '../../lib/hooks';
import { blockOf, charName, hex, isCombining, isDrawable } from '../../lib/unicode';

const PAGE = 240;
/** Three rows of eight before "Show all". */
const PREVIEW = 24;

/** The drawable characters of a font, for the count in the section heading. */
export function glyphCount(codepoints: Set<number> | null): number {
  if (!codepoints) return 0;
  let n = 0;
  for (const cp of codepoints) if (isDrawable(cp)) n++;
  return n;
}

/**
 * The font's letters: search and groups on top, three rows of eight, then
 * every character. Pick one for a close-up you can copy.
 */
export function GlyphsCard({ codepoints, fontCss, note, toast }: { codepoints: Set<number> | null; fontCss: string; note: string; toast: (m: string) => void }) {
  const [open, setOpen] = useState(false);
  const [block, setBlock] = useState('all');
  const [query, setQuery] = useState('');
  const [shown, setShown] = useState(PAGE);
  const [sel, setSel] = useState<number | null>(null);
  const [dev, setDev] = useState(false);

  // Capitals first, then small letters and digits: what people look for.
  const list = useMemo(() => {
    const rank = (cp: number) => (cp >= 0x41 && cp <= 0x5a ? 0 : cp >= 0x61 && cp <= 0x7a ? 1 : cp >= 0x30 && cp <= 0x39 ? 2 : 3);
    return [...(codepoints ?? [])].filter(isDrawable).sort((a, b) => rank(a) - rank(b) || a - b);
  }, [codepoints]);
  const blocks = useMemo(() => {
    const m = new Map<string, number>();
    for (const cp of list) m.set(blockOf(cp), (m.get(blockOf(cp)) ?? 0) + 1);
    return [...m.entries()];
  }, [list]);

  const filtered = useMemo(() => {
    const q = query.trim();
    let out = block === 'all' ? list : list.filter((cp) => blockOf(cp) === block);
    if (q) {
      const m = /^(?:u\+|0x)?([0-9a-f]{2,6})$/i.exec(q);
      const asHex = m ? parseInt(m[1], 16) : null;
      const chars = new Set([...q].map((c) => c.codePointAt(0)!));
      out = out.filter((cp) => chars.has(cp) || cp === asHex);
    }
    return out;
  }, [list, block, query]);

  if (!codepoints) return <p className="sub">{note}</p>;

  const ch = (cp: number) => (isCombining(cp) ? '◌' : '') + String.fromCodePoint(cp);
  const grid = open ? filtered.slice(0, shown) : filtered.slice(0, PREVIEW);
  const copy = async (text: string, what: string) => (await copyToClipboard(text)) && toast(`Copied ${what}`);
  return (
    <div className="dglyphs">
      <div className="dsearch">
        <label className="dfind grow">
          <Icon icon={Search01Icon} size={16} />
          <input aria-label="Find a character" placeholder="Type a letter or character" value={query} onChange={(e) => { setQuery(e.target.value); setShown(PAGE); }} />
        </label>
        <div className="dgroup">
          <Select label="Character group" value={block} onChange={(v) => { setBlock(v); setShown(PAGE); }} options={[{ value: 'all', label: `All (${list.length})` }, ...blocks.map(([b, n]) => ({ value: b, label: `${b} (${n})` }))]} />
        </div>
      </div>
      <div className="glyphs" style={{ fontFamily: fontCss }}>
        {grid.map((cp) => (
          <button key={cp} className={sel === cp ? 'on' : ''} title={`U+${hex(cp)}`} aria-pressed={sel === cp} onClick={() => setSel(sel === cp ? null : cp)}>{ch(cp)}</button>
        ))}
      </div>
      {filtered.length === 0 && <p className="sub">No matching characters in this font.</p>}
      {sel != null && (
        <div className="glyphsel">
          <div className="gsrow">
            <span className="big" style={{ fontFamily: fontCss }}>{ch(sel)}</span>
            <div className="gsinfo">
              <div className="gsname"><CharName cp={sel} /><span>{blockOf(sel)}</span></div>
              <button className="btn sm" onClick={() => copy(String.fromCodePoint(sel), 'character')}><Icon icon={Copy01Icon} size={16} />Copy character</button>
            </div>
          </div>
          <button className="btn wide devbtn" aria-expanded={dev} onClick={() => setDev(!dev)}>
            <Icon icon={SourceCodeIcon} size={16} /><span className="grow">For developers</span><Icon icon={dev ? ArrowDown01Icon : ArrowRight01Icon} size={16} />
          </button>
          {dev && (
            <div className="devrows">
              <DevRow k="Unicode" v={`U+${hex(sel)}`} onCopy={() => copy(`U+${hex(sel)}`, 'the code')} />
              <DevRow k="CSS" v={`\\${hex(sel)}`} onCopy={() => copy(`\\${hex(sel)}`, 'CSS code')} />
              <DevRow k="HTML" v={`&#x${hex(sel)};`} onCopy={() => copy(`&#x${hex(sel)};`, 'HTML code')} />
            </div>
          )}
        </div>
      )}
      {open && filtered.length > shown && <button className="btn wide dshowall" onClick={() => setShown(shown + PAGE * 2)}>Show more ({filtered.length - shown} left)</button>}
      {filtered.length > PREVIEW && (
        <button className="btn wide dshowall" aria-expanded={open} onClick={() => { setOpen(!open); setShown(PAGE); }}>
          <Icon icon={ArrowDown01Icon} size={16} className={open ? 'flip' : undefined} />{open ? 'Show fewer letters' : `Show all ${filtered.length} letters`}
        </button>
      )}
    </div>
  );
}

/** One code for the picked character, with a copy button. */
export function DevRow({ k, v, onCopy }: { k: string; v: string; onCopy: () => void }) {
  return (
    <div className="devrow">
      <div className="dvk"><span>{k}</span><code>{v}</code></div>
      <button className="iconbtn sm tip" data-tip={`Copy ${k}`} aria-label={`Copy ${k}`} onClick={onCopy}><Icon icon={Copy01Icon} size={16} /></button>
    </div>
  );
}

function CharName({ cp }: { cp: number }) {
  const [name, setName] = useState<string | null>(null);
  useEffect(() => {
    let off = false;
    setName(null);
    charName(cp).then((n) => !off && setName(n)).catch(() => undefined);
    return () => { off = true; };
  }, [cp]);
  return <b>{name ? name.charAt(0) + name.slice(1).toLowerCase() : ' '}</b>;
}
