// "Fonts in this image": every text style in a picture matched on its own, plus
// font names written in it ("Font: Clash Display"). Save them all at once.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { LICENSE_LABEL, allGoogleFamilies, googleFamily, googleFontsUrl, licenseBadge } from '../../../shared/catalog';
import { Bookmark02Icon, InformationCircleIcon } from '../../../shared/icons';
import { Block } from '../../components/Block';
import { SaveFontButton } from '../../components/SaveFontButton';
import { imageVerdict, type Verdict } from '../../../shared/imagerank';
import { knownFont, licenceTypeFor } from '../../../shared/licences';
import { CATALOGUES_CHECKED, SOURCE_NAME, allFreeFonts, freeFont, freeLicenceLabel } from '../../../shared/freecatalog';
import { closeSpellings, wordLooksLike } from '../../lib/wordcheck';
import { twinsFirst, rerankByDrawing } from '../../lib/renderrank';
import type { PageScan } from '../../../shared/types';
import { db } from '../../../shared/db';
import { Icon } from '../../components/Icon';
import type { TextBlock } from '../../lib/blocks';
import { findFontNames, lookupName, namesFromContext, type NamedFont } from '../../lib/fontnames';
import { useGoogleFontReady } from '../../lib/google';
import { cutGlyphs } from '../../lib/imageprep';
import { ensureRecord, newImageCollection, pageFontFiles, recordForName, saveWithImage } from '../../lib/imagefonts';
import { loadLocalFamilies, localFamiliesCount, localFontsCanAsk, matchGlyphs, type ImageMatch } from '../../lib/matcher';
import type { OcrLine } from '../../lib/ocr';
import { averaged, blockSize, blocksFor, fontList, sameFontGroups, settleWeak } from '../../lib/fontgroups';
export { blocksFor, fontList, sameFontGroups };

interface BlockResult {
  matches: ImageMatch[];
  letters: number;
  verdict: Verdict;
  /** For a block with a name written in it: do its letters look like that font? */
  nameCheck?: 'agrees' | 'differs' | 'unchecked';
  /** The name was misread; this is the font whose drawing matches the picture. */
  corrected?: { name: NamedFont; read: string };
}

let free: string[] | null = null;
/** Names of the free fonts we can draw (Google Fonts and Fontshare). */
const freeNames = () => (free ??= [...allGoogleFamilies(), ...allFreeFonts().filter((f) => f.s === 'fontshare').map((f) => f.name)]);

export const VERDICT_LABEL: Record<Verdict, string> = {
  exact: 'Likely this font',
  close: 'Closest free fonts',
  unlikely: 'Probably a commercial or custom font',
};

/** The best match of one block, for the Recent list. */
export interface BlockSummary { family: string; bold: boolean; score: number; reason: string; text: string; size: number }

const blankMatch = (family: string, bold: boolean): ImageMatch => ({ family, bold, score: 0, reason: '', best: [], missing: 0, onPage: false });

export function AllFonts({ image, lines, postNames = [], scan, tabId, samePage, onOpenFontId, toast, onDone, headExtra, hidden }: {
  image: HTMLCanvasElement;
  lines: OcrLine[];
  /** Font names in the post around the picture. */
  postNames?: NamedFont[];
  scan: PageScan | null;
  tabId: number | null;
  /** The picture comes from the page in this tab, so its own fonts are compared too. */
  samePage: boolean;
  onOpenFontId: (id: string) => void;
  toast: (m: string) => void;
  /** Every block has been matched: the best match of each, best first (for the Recent list). */
  onDone?: (best: BlockSummary[]) => void;
  /** Quiet extra controls in the heading card. */
  headExtra?: ReactNode;
  /** Kept (with its results) while the picture is being adjusted. */
  hidden?: boolean;
}) {
  const blocks = useMemo(() => blocksFor(lines), [lines]);
  const names = useMemo(() => {
    const list = fontList(lines);
    // "Lil Grotesk is a geometric sans serif font family", written in the image.
    const described = namesFromContext(lines.map((l) => l.text)).map((n) => ({ ...n, line: lines.findIndex((l) => l.text.includes(n.name)) })).filter((n) => n.line >= 0);
    const found = [...(list ? [...list.values()] : []), ...findFontNames(lines).filter((n) => !list?.has(n.line)), ...described];
    // Only real fonts: a name written in the picture counts when it is in a catalogue we
    // know, or is one of the names in a list of fonts. A lone heading or a file name that
    // merely looks like a name is left out.
    const inImage = found.filter((n) => n.kind !== 'unknown' || !!list?.has(n.line));
    const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
    // The post's names come first: they are spelled out, while lettering in a picture can be misread.
    const fromPost = postNames.filter((n) => !inImage.some((m) => squash(m.name) === squash(n.name)));
    const all = [...fromPost, ...inImage.filter((n) => !(n.kind === 'unknown' && fromPost.length && n.line < 0))];
    return all.filter((n, i) => all.findIndex((m) => squash(m.name) === squash(n.name)) === i);
  }, [lines, blocks, postNames]);
  const [results, setResults] = useState<(BlockResult | null)[]>([]);
  // Blocks set in the same font, shown as one card. Null until every block is matched.
  const [groups, setGroups] = useState<number[][] | null>(null);
  const [pick, setPick] = useState<Record<number, string>>({});
  const [saving, setSaving] = useState(false);
  // How many fonts installed on this computer are compared too (0 until Chrome allows it).
  const [localN, setLocalN] = useState(localFamiliesCount());
  // The collection Save all made, once it has saved.
  const [savedTo, setSavedTo] = useState<{ id: number; name: string; n: number; fresh: string[] } | null>(null);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;

  // The page's fonts only matter for a picture from this page (a new scan of another page does not re-match).
  const pageScan = samePage ? scan : null;
  useEffect(() => {
    let live = true;
    setResults(blocks.map(() => null));
    setGroups(null);
    setSavedTo(null);
    (async () => {
      // Fonts installed on this computer are compared too, once Chrome has been allowed to list them.
      if (await loadLocalFamilies()) setLocalN(localFamiliesCount());
      const extra = pageScan ? await pageFontFiles(pageScan.fonts, tabId) : [];
      const out: BlockResult[] = [];
      const lists: ImageMatch[][] = [];
      for (let i = 0; i < blocks.length; i++) {
        const glyphs = cutGlyphs(image, blocks[i].lines, {});
        const all = glyphs.length >= 2 ? await matchGlyphs(glyphs, glyphs.length < 4 ? 600 : 80, extra).catch(() => []) : [];
        const b = blocks[i];
        // One line of a few words: the whole word can be drawn in each candidate and compared with the picture.
        const single = b.lines.length === 1 && b.text.trim().length >= 3 && b.text.length <= 40;
        let named = names.find((n) => b.lines.some((l) => l.index === n.line)) ?? null;
        // A name set in a showy font is often misread ("Lobster" as "Tobater"): try close spellings of free fonts.
        let corrected: BlockResult['corrected'];
        if (named?.kind === 'unknown' && single) {
          let best: { name: string; v: number } | null = null;
          for (const c of closeSpellings(named.name, freeNames())) {
            const v = Math.max(await wordLooksLike(image, b.box, c, c), await wordLooksLike(image, b.box, c, c, true));
            if (v >= 0.72 && (!best || v > best.v)) best = { name: c, v };
          }
          if (best) {
            const hit = lookupName(best.name);
            if (hit) {
              corrected = { name: { ...hit, line: named.line }, read: named.name };
              named = corrected.name;
            }
          }
        }
        // Re-rank by drawing: the words read here are drawn in the closest fonts (and the fonts most
        // sites use) and compared with the picture. Fonts of this page stay first.
        let ranked = all;
        if (all.length) {
          const drawnRank = await rerankByDrawing(image, b.lines.map((l) => l.line), all.filter((m) => !m.onPage), blankMatch).catch(() => null);
          if (drawnRank) ranked = [...all.filter((m) => m.onPage), ...drawnRank];
        }
        let matches = ranked.slice(0, 4);
        let verdict = imageVerdict(matches.map((m) => m.score), glyphs.length);
        // A name is written here: check it against the letters and the drawn word, when we have that font.
        let nameCheck: BlockResult['nameCheck'];
        if (named && glyphs.length >= 3) {
          const nm = named;
          const free = !!googleFamily(nm.name) || freeFont(nm.name)?.s === 'fontshare';
          if (!free) nameCheck = 'unchecked';
          else {
            const own = ranked.find((m) => m.family.toLowerCase() === nm.name.toLowerCase());
            const drawn = single ? Math.max(await wordLooksLike(image, b.box, b.text.trim(), nm.name), await wordLooksLike(image, b.box, b.text.trim(), nm.name, true)) : 0;
            const byLetters = !!own && !!ranked[0] && own.score >= Math.max(45, ranked[0].score - 12);
            if (byLetters || drawn >= 0.7) {
              nameCheck = 'agrees';
              const first: ImageMatch = own ? { ...own, score: Math.max(own.score, Math.round(drawn * 100)) } : { family: googleFamily(nm.name)?.family ?? nm.name, bold: false, score: Math.round(drawn * 100), reason: 'The words drawn in this font match the picture.', best: [], missing: 0, onPage: false };
              matches = [first, ...ranked.filter((m) => m.family !== first.family)].slice(0, 4);
              verdict = 'exact';
            } else nameCheck = 'differs';
          }
        }
        // A word or two is never a sure match: its score stops at 80%.
        if (glyphs.length < 12 && nameCheck !== 'agrees') matches = matches.map((m) => (m.onPage ? m : { ...m, score: Math.min(80, m.score) }));
        const r: BlockResult = { matches, letters: glyphs.length, verdict, nameCheck, corrected };
        if (!live) return;
        out.push(r);
        lists.push(ranked);
        setResults((prev) => prev.map((x, j) => (j === i ? r : x)));
      }
      if (!live) return;
      // Lines in the same font become one: matched again with all their letters, which is more accurate.
      const fixedBlock = blocks.map((b, i) => !!out[i]?.nameCheck || !!out[i]?.corrected || !!names.find((n) => b.lines.some((l) => l.index === n.line)));
      const letterCount = blocks.map((b) => b.text.replace(/\W/g, '').length);
      const wordCount = blocks.map((b) => b.text.trim().split(/\s+/).filter((w) => /[A-Za-z]{2}/.test(w)).length);
      const pre = sameFontGroups(lists, fixedBlock, letterCount);
      const settled = settleWeak(pre, lists, letterCount, fixedBlock, wordCount);
      if ((globalThis as { fynderDebug?: boolean }).fynderDebug) console.log('AF pre', JSON.stringify(pre), JSON.stringify(settled.groups), lists.map((l, i) => `${i}:${letterCount[i]}:${(l ?? []).slice(0, 6).map((m) => `${m.family}:${m.score}`).join(',')}`).join(' | '));
      const found = settled.groups;
      // Icons and logo marks that match nothing are left out instead of shown as "No close match".
      for (const i of settled.dropped) out[i] = { matches: [], letters: 0, verdict: imageVerdict([], 0) };
      for (const g of found) {
        if (g.length < 2) continue;
        const glyphs = cutGlyphs(image, g.flatMap((i) => blocks[i].lines), {});
        // Lines of very different sizes (a heading and a big footer word): letters compare by
        // their size, so each keeps its own comparison and the scores are averaged.
        const sizes = g.map((i) => blockSize(blocks[i]));
        const mixed = Math.max(...sizes) / Math.max(1, Math.min(...sizes)) > 1.3;
        let all = mixed ? averaged(g.map((i) => lists[i] ?? []), g.map((i) => blocks[i].text.replace(/\W/g, '').length)) : glyphs.length >= 2 ? await matchGlyphs(glyphs, 80, extra).catch(() => []) : [];
        // The fonts each line matched best on its own are always in the running for the whole group.
        // (Added with no letter score of their own, so only their drawing counts.)
        const own = g.flatMap((i) => (lists[i] ?? []).slice(0, 4)).filter((m, k, a) => !m.onPage && a.findIndex((x) => x.family === m.family) === k && !all.slice(0, 8).some((x) => x.family === m.family));
        all = [...all.slice(0, 8), ...own.map((m) => ({ ...m, score: 0 })), ...all.slice(8).filter((x) => !own.some((m) => m.family === x.family))];
        if (all.length) {
          const drawnRank = await rerankByDrawing(image, g.flatMap((i) => blocks[i].lines.map((l) => l.line)), all.filter((m) => !m.onPage), blankMatch).catch(() => null);
          if (drawnRank) all = [...all.filter((m) => m.onPage), ...drawnRank];
        }
        if (!live) return;
        if (!all.length) continue;
        const matches = twinsFirst([...all]).slice(0, 4);
        const r: BlockResult = { matches: glyphs.length < 12 ? matches.map((m) => (m.onPage ? m : { ...m, score: Math.min(80, m.score) })) : matches, letters: glyphs.length, verdict: imageVerdict(matches.map((m) => m.score), glyphs.length) };
        for (const i of g) out[i] = r;
      }
      // Two cards that end up naming the same family (a bold header row and the list under it) are one font.
      const merged: number[][] = [];
      const byFam = new Map<string, number[]>();
      for (const g of found) {
        const fam = out[g[0]]?.matches[0]?.family;
        if (!fam || !out[g[0]]!.matches[0].score || g.some((i) => fixedBlock[i])) { merged.push(g); continue; }
        const prev = byFam.get(fam);
        if (!prev) { const c = [...g]; byFam.set(fam, c); merged.push(c); continue; }
        const keep = out[prev[0]]!.letters >= out[g[0]]!.letters ? out[prev[0]]! : out[g[0]]!;
        prev.push(...g);
        for (const i of prev) out[i] = keep;
      }
      if ((globalThis as { fynderDebug?: boolean }).fynderDebug) console.log('AF', merged.map((g) => `[${g.join(',')}] ${out[g[0]]?.matches.map((m) => `${m.family}:${m.score}`).join(' ')}`).join(' || '));
      setResults([...out]);
      setGroups(merged);
      const best = out
        .map((r, i) => ({ m: r.matches[0], b: blocks[i] }))
        .filter(({ m }) => m && m.score > 0)
        .map(({ m, b }) => ({ family: m.family, bold: m.bold, score: m.score, reason: m.reason, text: b.text, size: b.size }))
        .sort((x, y) => y.score - x.score)
        .filter((x, i, a) => a.findIndex((y) => y.family === x.family) === i);
      doneRef.current?.(best);
    })();
    return () => {
      live = false;
    };
  }, [blocks, image, pageScan, tabId, names, localN]);

  // A name written inside a block names that block's font ("Clash Display" set in Clash Display).
  const nameOf = (b: TextBlock) => names.find((n) => b.lines.some((l) => l.index === n.line)) ?? null;
  const loose = names.filter((n) => n.line >= 0 && !blocks.some((b) => b.lines.some((l) => l.index === n.line)));
  const inPost = names.filter((n) => n.line < 0);
  const chosen = (i: number) => pick[i] ?? results[i]?.matches[0]?.family ?? null;

  const saveAll = async () => {
    // Saved already: a second tap undoes it (the new fonts and the new collection go away).
    if (savedTo) {
      setSaving(true);
      try {
        for (const fid of savedTo.fresh) {
          const row = await db.savedFonts.where('fontId').equals(fid).first();
          if (row?.id != null) await db.savedFonts.delete(row.id);
        }
        for (const row of await db.savedFonts.where('collectionIds').equals(savedTo.id).toArray()) {
          await db.savedFonts.update(row.id!, { collectionIds: row.collectionIds.filter((c) => c !== savedTo.id) });
        }
        await db.collections.delete(savedTo.id);
        toast(`Removed “${savedTo.name}”`);
        setSavedTo(null);
      } finally {
        setSaving(false);
      }
      return;
    }
    setSaving(true);
    try {
      const col = await newImageCollection();
      const done = new Set<string>();
      const fresh: string[] = [];
      const keep = async (name: string) => {
        const rec = recordForName(name);
        if (!(await db.savedFonts.where('fontId').equals(rec.id).first())) fresh.push(rec.id);
        await saveWithImage(rec, image, col);
        done.add(name);
      };
      for (const n of names) {
        if (done.has(n.name)) continue;
        await keep(n.name);
      }
      for (let i = 0; i < blocks.length; i++) {
        const r = results[i];
        const fam = chosen(i);
        if (!fam || !r || r.matches.find((m) => m.family === fam)?.onPage || done.has(fam)) continue;
        await keep(fam);
      }
      if (done.size) {
        const name = (await db.collections.get(col))?.name ?? 'a new collection';
        setSavedTo({ id: col, name, n: done.size, fresh });
        toast(`Saved ${done.size} ${done.size === 1 ? 'font' : 'fonts'} to a new collection`);
      } else {
        await db.collections.delete(col);
        toast('These fonts are all on the page already, so there is nothing new to save');
      }
    } finally {
      setSaving(false);
    }
  };

  const open = async (name: string) => onOpenFontId(await ensureRecord(name));
  const pending = results.some((r) => r === null);
  // Blocks where nothing could be compared (unreadable bits) are left out of the list.
  const left = (i: number) => !!results[i] && results[i]!.matches.every((m) => m.score === 0) && !nameOf(blocks[i]);
  // One card per font: the block with the biggest text stands for the others set in the same font.
  const groupOf = (i: number) => groups?.find((g) => g.includes(i)) ?? [i];
  // The card leads with the line that has the most letters: the font's everyday text, not a lone bold title.
  const repOf = (g: number[]) => [...g].sort((a, b) => blocks[b].text.replace(/\W/g, '').length - blocks[a].text.replace(/\W/g, '').length || a - b)[0];
  const isRep = (i: number) => repOf(groupOf(i)) === i;
  const shownCount = blocks.filter((_, i) => !left(i) && isRep(i)).length;
  const hiddenCount = blocks.filter((_, i) => left(i)).length;
  const total = shownCount + inPost.length + loose.length;

  // Save all: only once every line is matched and there is something to save; then it shows where they went.
  const saveAllBtn = pending || total === 0 ? null : (
    <button className={`btn wide saveall${savedTo ? ' saved' : ''}`} aria-pressed={!!savedTo} onClick={saveAll} disabled={saving} title={savedTo ? `Saved to “${savedTo.name}”. Tap again to remove it` : 'Save every font found to a new collection, with the picture'}>
      <Icon icon={Bookmark02Icon} size={16} filled={!!savedTo} />{saving ? 'Saving…' : savedTo ? `Saved ${savedTo.n} ${savedTo.n === 1 ? 'font' : 'fonts'} to a collection` : 'Save all to a collection'}
    </button>
  );
  const foot = (
    <>
      {hiddenCount > 0 && !pending && `${hiddenCount} small or blurry ${hiddenCount === 1 ? 'bit' : 'bits'} of text left out. `}
      Matched with free fonts{localN ? `, your ${localN.toLocaleString('en')} installed fonts` : ''}{samePage ? ' and this page\'s fonts' : ''}. A commercial font shows its closest free look-alike.
    </>
  );
  const footLink = !localN && localFontsCanAsk() && !pending ? (
    <button className="linkbtn ihowlink" onClick={async () => { if (await loadLocalFamilies(true)) setLocalN(localFamiliesCount()); }}>Also check my installed fonts</button>
  ) : null;
  const order = blocks.map((_, i) => i).filter((i) => !left(i) && isRep(i)).sort((a, b) => (results[b]?.matches[0]?.score ?? 0) - (results[a]?.matches[0]?.score ?? 0) || a - b);
  const cards = (
    <>
      {inPost.map((n) => <NamedCard key={`p-${n.name}`} n={n} where="post" onOpen={() => open(n.name)} image={image} toast={toast} />)}
      {loose.map((n) => <NamedCard key={`i-${n.name}`} n={n} where="picture" onOpen={() => open(n.name)} image={image} toast={toast} />)}
      {/* Cards appear once the lines are grouped by font, so the list never jumps from several cards to one. */}
      {!groups && blocks.length > 0 && <section className="section ires blockcard"><p className="iwhy">Comparing letters in {blocks.length === 1 ? 'the text' : `${blocks.length} parts of the picture`}…</p></section>}
      {/* The closest match first. */}
      {groups && order.map((i, k) => { const b = blocks[i]; return (
        <BlockCard key={i} i={k} block={b} members={groupOf(i).filter((j) => !left(j)).map((j) => blocks[j]).sort((x, y) => x.box.y0 - y.box.y0)} places={groupOf(i).length} image={image} result={results[i]} named={results[i]?.corrected?.name ?? nameOf(b)} picked={chosen(i)} onPick={(f) => { const next = { ...pick }; for (const j of groupOf(i)) next[j] = f; setPick(next); }} onOpen={open} toast={toast} />
      ); })}
    </>
  );

  // A: one card per text style, like the best match; the note at the end.
  return (
    <div className="iresults ivA" id="allfonts" hidden={hidden}>
      <Block title="Fonts in this picture" info={`Lines set in the same font are matched together, against free fonts${samePage ? ' and the fonts this page uses' : ''}.`} count={`${total} ${total === 1 ? 'font' : 'fonts'}`} className="ireshead" bare>
        {headExtra}
        <div className="iblocksa">{cards}</div>
      </Block>
      {saveAllBtn}
      <section className="section itip ihow"><Icon icon={InformationCircleIcon} size={16} /><div className="ihowt"><p>{foot}</p>{footLink}</div></section>
    </div>
  );
}

/** The block cut out of the picture, and the colour around its letters (for the box it sits in). */
function crop(image: HTMLCanvasElement, b: TextBlock['box'], only?: { x0: number; y0: number; x1: number; y1: number }[]): { url: string; bg: string; dark: boolean } {
  const pad = 4;
  const x = Math.max(0, b.x0 - pad), y = Math.max(0, b.y0 - pad);
  const w = Math.min(image.width - x, b.x1 - b.x0 + pad * 2), h = Math.min(image.height - y, b.y1 - b.y0 + pad * 2);
  const c = document.createElement('canvas');
  c.width = Math.max(1, w);
  c.height = Math.max(1, h);
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(image, x, y, w, h, 0, 0, w, h);
  // The middle value of the four corners is nearly always the background.
  const px = [[0, 0], [c.width - 1, 0], [0, c.height - 1], [c.width - 1, c.height - 1]].map(([cx, cy]) => [...ctx.getImageData(cx, cy, 1, 1).data.slice(0, 3)]);
  const mid = [0, 1, 2].map((k) => px.map((p) => p[k]).sort((p, q) => p - q)[1]);
  const luma = (0.299 * mid[0] + 0.587 * mid[1] + 0.114 * mid[2]) / 255;
  // Only these lines: anything else inside the box (a word beside them, another line) is painted over
  // with the background, so the crop shows exactly the text that was matched.
  if (only?.length) {
    const keep = document.createElement('canvas');
    keep.width = c.width;
    keep.height = c.height;
    const k = keep.getContext('2d')!;
    k.fillStyle = `rgb(${mid.join(',')})`;
    k.fillRect(0, 0, keep.width, keep.height);
    for (const r of only) {
      const rx = Math.max(0, r.x0 - 3 - x), ry = Math.max(0, r.y0 - 3 - y);
      const rw = Math.min(c.width - rx, r.x1 - r.x0 + 6), rh = Math.min(c.height - ry, r.y1 - r.y0 + 6);
      if (rw > 0 && rh > 0) k.drawImage(c, rx, ry, rw, rh, rx, ry, rw, rh);
    }
    return { url: keep.toDataURL('image/png'), bg: `rgb(${mid.join(',')})`, dark: luma < 0.5 };
  }
  return { url: c.toDataURL('image/png'), bg: `rgb(${mid.join(',')})`, dark: luma < 0.5 };
}

/** A part of the picture cut out, and the colour around its letters (for the box it sits in). */
export function cutOut(image: HTMLCanvasElement, b: TextBlock['box']): { url: string; bg: string; dark: boolean } {
  return crop(image, b);
}

/** The line from the picture (the real crop) above the same line set in the matched font. */
export function Cmp({ cut, label, sample, css, bold, family }: { cut: { url: string; bg: string } | null; label: string; sample: string; css: string | null; bold: boolean; family: string }) {
  return (
    <div className="icmp">
      {cut && (
        <div>
          <small>Picture</small>
          <span className="from" style={{ background: cut.bg }}><img src={cut.url} alt="This line in your picture" /></span>
        </div>
      )}
      {css && (
        <div>
          <small>{label}</small>
          <span className="isample" dir="auto" style={{ fontFamily: css, fontWeight: bold ? 700 : 400 }} title={`Your text set in ${family}`}>{sample}</span>
        </div>
      )}
    </div>
  );
}

/** The licence badge for a font name: green only for free, amber for paid, a grey ring when unknown. */
/** Fonts that come with a computer: Apple's own are free to use for Apple apps, the rest are commercial. */
const APPLE_FREE = new Set(['SF Pro', 'SF Pro Rounded', 'SF Pro Display', 'SF Pro Text', 'SF Compact', 'SF Mono', 'New York']);
const BUNDLED: Record<string, string> = { 'Helvetica Neue': 'macOS', Helvetica: 'macOS', 'Avenir Next': 'macOS', Menlo: 'macOS', 'Segoe UI': 'Windows', Calibri: 'Windows', Consolas: 'Windows', Arial: 'Mac and Windows', Georgia: 'Mac and Windows', 'Times New Roman': 'Mac and Windows', Verdana: 'Mac and Windows' };

export function licOf(name: string): { tone: 'free' | 'warn' | 'neutral'; text: string; title: string } {
  if (APPLE_FREE.has(name)) return { tone: 'free', text: 'Free from Apple', title: 'Free from Apple to design and build Apple apps. It comes with macOS. Not licensed for websites or other platforms.' };
  if (BUNDLED[name]) return { tone: 'warn', text: 'Commercial', title: `Comes with ${BUNDLED[name]}, but it is a commercial font. Using it anywhere else needs a licence.` };
  const gf = googleFamily(name);
  if (gf) return { tone: 'free', text: 'Free', title: `Free · ${gf.l && gf.l in LICENSE_LABEL ? LICENSE_LABEL[gf.l as keyof typeof LICENSE_LABEL] : 'Google Fonts'}` };
  const free = freeFont(name);
  if (free) return { tone: 'free', text: 'Free', title: `Free · ${freeLicenceLabel(free)} · ${SOURCE_NAME[free.s]}` };
  const k = knownFont(name);
  if (k) {
    const t = licenceTypeFor(k);
    const b = licenseBadge(t);
    return { tone: b.tone, text: b.tone === 'neutral' ? 'Not in our lists' : b.text, title: t in LICENSE_LABEL ? LICENSE_LABEL[t as keyof typeof LICENSE_LABEL] : `${b.text}, from ${k.by}` };
  }
  return { tone: 'neutral', text: 'Not in our lists', title: `Not in ${CATALOGUES_CHECKED.join(', ')}` };
}

export function Lic({ name }: { name: string }) {
  const l = licOf(name);
  return <span className={`lic ${l.tone}`} title={l.title}><i />{l.text}</span>;
}

/** Where to get a font: Google Fonts (free), its foundry (paid or free elsewhere), or a web search. */
export function WhereToGet({ name }: { name: string }) {
  const gf = googleFamily(name);
  if (gf) return <a className="btn sm getlink" href={googleFontsUrl(gf.family)} target="_blank" rel="noreferrer" title="Get it free on Google Fonts">Open Google Fonts</a>;
  const k = knownFont(name);
  if (k) return <a className="btn sm getlink" href={k.url} target="_blank" rel="noreferrer">{k.licence === 'commercial' ? `Buy from ${k.by}` : `Get it from ${k.by}`}</a>;
  return (
    <a className="btn sm getlink" href={`https://www.google.com/search?q=${encodeURIComponent(`"${name}" font`)}`} target="_blank" rel="noreferrer" title="Not in the catalogues Fynder knows. Opens a web search.">
      Search the web
    </a>
  );
}

/** One plain sentence about a match. */
export const Tick = ({ children }: { children: ReactNode }) => <span className="istatus">{children}</span>;
export const Note = ({ children }: { children: ReactNode }) => <span className="inote">{children}</span>;

/** The score, as in "94% match". */
const Score = ({ m, letters }: { m: ImageMatch; letters?: number }) => (
  <span className="pct" title={letters != null ? `${letters} letters compared. ${m.reason}` : m.reason}>{m.score}% match</span>
);

/** A font named in the post or the picture, with no text block of its own. */
function NamedCard({ n, where, onOpen, image, toast }: { n: NamedFont; where: 'post' | 'picture'; onOpen: () => void; image: HTMLCanvasElement; toast: (m: string) => void }) {
  const rec = recordForName(n.name);
  const free = n.kind === 'google' ? null : freeFont(n.name);
  const listed = free ? SOURCE_NAME[free.s] : n.kind === 'google' ? 'Google Fonts' : n.known?.by ?? 'a foundry we know';
  return (
    <section className="section ires named">
      <div className="nmrow"><b>{n.name}</b><Lic name={n.name} /></div>
      <p className="iwhy">
        {n.kind !== 'unknown'
          ? <>Named in the {where}. Listed on {listed}{rec.foundry && rec.foundry !== listed ? `, by ${rec.foundry}` : ''}.</>
          : <>{n.line < 0 ? 'Named in the post next to a link to its font page' : "Possibly the font's name (the biggest text in a post about a typeface)"}, but not confirmed: it is not in {CATALOGUES_CHECKED.join(', ')}. Who made it and its licence are unknown.</>}
      </p>
      <div className="iacts">
        <SaveFontButton fontId={rec.id} name={n.name} onSave={() => saveWithImage(rec, image)} toast={toast} />
        <button className="btn sm" onClick={onOpen}>Details</button>
        <WhereToGet name={n.name} />
      </div>
    </section>
  );
}

function BlockCard({ i, block, members, places = 1, image, result, named, picked, onPick, onOpen, toast }: {
  i: number; block: TextBlock; members?: TextBlock[]; places?: number; image: HTMLCanvasElement; result: BlockResult | null; named: NamedFont | null;
  picked: string | null; onPick: (f: string) => void; onOpen: (name: string) => void; toast: (m: string) => void;
}) {
  // Every place in the picture this card covers (up to three), top to bottom, each showing only its own lines.
  const thumbs = useMemo(() => (members?.length ? members : [block]).slice(0, 3).map((b) => crop(image, b.box, b.lines.map((l) => l.line.bbox))), [image, block, members]);
  // Only real look-alikes: nothing under 30%, and others only within 5 points of the best.
  const best = result?.matches[0]?.score ?? 0;
  const noMatch = !!result && result.matches.length > 0 && best < 30 && !named;
  const close = result && !noMatch ? result.matches.filter((x, k) => k === 0 || (x.score >= 30 && x.score >= best - 5)) : [];
  const m = noMatch ? null : close.find((x) => x.family === picked) ?? close[0] ?? null;
  const g = useGoogleFontReady(m && !m.onPage && !m.system ? m.family : null);
  const sample = block.text.slice(0, 60);
  const isTop = m && result && m === result.matches[0];
  // The name written here is a different font from the closest match (often a font that is not
  // in Google Fonts): never call the match "likely" then.
  const nameDiffers = !!named && !!m && named.name.toLowerCase() !== m.family.toLowerCase();
  const verdict = result ? (isTop && !(nameDiffers && result.verdict === 'exact') ? result.verdict : result.verdict === 'unlikely' ? 'unlikely' : 'close') : null;
  // What the card is about: a name confirmed by its letters; a name that cannot be checked here
  // (paid, or not in our lists) with its free look-alikes; or text matched by its letters.
  const confirmed = !!named && !!m && result?.nameCheck === 'agrees' && !nameDiffers;
  const aboutName = !!named && !!m && nameDiffers && result?.nameCheck !== 'differs';
  const differs = !!named && !!m && result?.nameCheck === 'differs';
  const subjectFamily = confirmed || aboutName ? named!.name : m?.family ?? '';
  const subject = confirmed || aboutName ? named!.name : m ? `${m.family}` : '';
  const k = named ? knownFont(named.name) : null;
  const showChips = !!result && close.length > 1 && !confirmed;
  const pageFont = !!m?.onPage && !aboutName && !confirmed;
  const systemFont = !!m?.system && !aboutName && !confirmed;

  let status: ReactNode = null;
  if (result && m && verdict) {
    if (confirmed) status = result.corrected ? <>Read as “{result.corrected.read}”; the letters match {named!.name}.</> : <>Name and letters match. The picture names this font and its letters agree.</>;
    else if (aboutName) {
      status = k?.licence === 'commercial'
        ? <>Commercial, from {k.by}. Closest free: {m.family} {m.score}%.</>
        : k
          ? <>From {k.by}, so its letters cannot be compared here. Closest free: {m.family} {m.score}%.</>
          : <>{named!.name} is not in the font lists we check, so its letters cannot be compared. Closest free: {m.family} {m.score}%.</>;
    } else if (differs) status = <>The image names {named!.name}, but these letters look different. <span className="nlinks"><button className="linkbtn" onClick={() => onOpen(named!.name)}>Details for {named!.name}</button><WhereToGet name={named!.name} /></span></>;
    else if (pageFont) status = <>A font this page uses. Its letters match the picture.</>;
    else if (systemFont) status = verdict === 'exact' ? <>Exact match. {m.family} {m.system!.installed ? 'is installed on this computer' : `comes with ${m.system!.where}`}, so you already have it there.</> : <>Closest match. {m.family} {m.system!.installed ? 'is installed on this computer' : `comes with ${m.system!.where}`}.</>;
    else if (verdict === 'exact') status = <>Exact match. Likely this font: its letters line up very closely.</>;
    else if (verdict === 'unlikely') status = <>No free font is a close match, so it is probably commercial or made for this design. This is the nearest free one.</>;
    else status = <>{named ? 'Closest free font by its letters.' : 'Closest free font. No name in the picture, so it is matched by its letters.'}</>;
  }
  // The match drawn in its font (a free Google font, once loaded).
  const css = systemFont ? m!.system!.css : m && !m.onPage && g.ready && (!confirmed || !!googleFamily(subjectFamily)) ? g.css : null;

  const head = result && m ? (
    <div className="nmrow">
      <b>{subject}</b>
      {pageFont ? <span className="gtag">On this page</span> : <Lic name={subjectFamily} />}
      <span className="grow" />
      <Score m={m} letters={result.letters} />
    </div>
  ) : result && !m && named ? <div className="nmrow"><b>{named.name}</b><Lic name={named.name} /></div> : null;
  const others = result && m && showChips ? close.filter((x) => x.family !== m.family) : [];
  const acts = result && m && !pageFont ? (
    <div className="iacts">
      <SaveFontButton fontId={recordForName(subjectFamily).id} name={subjectFamily} onSave={() => saveWithImage(recordForName(subjectFamily), image)} toast={toast} />
      <button className="btn sm" onClick={() => onOpen(subjectFamily)}>Details</button>
      {!googleFamily(subjectFamily) && <WhereToGet name={subjectFamily} />}
    </div>
  ) : null;
  const alt = aboutName && m && !m.onPage && !m.system ? (
    <div className="altacts">
      <span className="grow">{m.family}</span>
      <button className="linkbtn" onClick={() => onOpen(m.family)}>Details</button>
      <SaveFontButton fontId={recordForName(m.family).id} name={m.family} onSave={() => saveWithImage(recordForName(m.family), image)} toast={toast} />
      <WhereToGet name={m.family} />
    </div>
  ) : null;

  // A: a card like the best match: your picture, the font, your text in it large, then actions.
  return (
    <section className="section ires blockcard ihero" aria-label={`Text style ${i + 1}`}>
      <div className="ipicstrip">{thumbs.map((t, k) => <span key={k} className="from" style={{ background: t.bg }}><img src={t.url} alt={thumbs.length > 1 ? `Place ${k + 1} in your picture` : 'This text in your picture'} /></span>)}</div>
      <div className="ihbody">
        {head}
        {!result && <p className="iwhy">Comparing letters…</p>}
        {noMatch && <p className="iwhy"><b className="nomatch">No close match</b> None of the fonts Fynder knows looks like this text (the nearest is only {best}%). It may be commercial or custom. A bigger, sharper crop of just this text helps.</p>}
        {result && !m && !noMatch && <p className="iwhy">Too few letters could be cut out to compare. Joined-up script lettering often cannot be split into letters.</p>}
        {result && m && css && <div className="ispec isample" dir="auto" style={{ fontFamily: css, fontWeight: m.bold ? 700 : 400 }}>{sample}</div>}
        {status && <p className="iwhy">{status}{places > 1 ? ` Used in ${places} places in the picture, so their letters were compared together.` : ''}</p>}
      </div>
      {others.length > 0 && m && (
        <div className="chips" role="radiogroup" aria-label={`Matches for text style ${i + 1}`}>
          <span className="olbl">{aboutName ? 'Closest free' : 'Also close'}</span>
          {close.map((x) => (
            <button key={x.family} role="radio" aria-checked={x.family === m.family} className={`chip${x.family === m.family ? ' on' : ''}`} onClick={() => onPick(x.family)}>{x.family}<em>{x.score}%</em></button>
          ))}
        </div>
      )}
      {alt}
      {pageFont ? <span className="inote">Compared with the fonts this page uses</span> : acts}
    </section>
  );
}
