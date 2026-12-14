// Pure helpers for "Fonts in this image": which text blocks to match, and which
// blocks are set in the same font. Shared by the extension and the Figma plugin.
import { googleFamily } from '../../shared/catalog';
import { groupBlocks, type TextBlock } from './blocks';
import { lookupName, nameLike, plausibleName, type NamedFont } from './fontnames';
import type { ImageMatch } from './matcher';
import type { OcrLine } from './ocr';

/**
 * Most designs use one or two fonts. Lines whose closest fonts agree are the same font: each line's
 * best match sits near the top of the other's list. Returns groups of block indexes.
 */
export function sameFontGroups(lists: (ImageMatch[] | null)[], fixed: boolean[]): number[][] {
  const parent = lists.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const scoreIn = (l: ImageMatch[], fam: string) => l.find((m) => m.family === fam)?.score ?? 0;
  const near = (a: ImageMatch[], b: ImageMatch[]) => {
    const ta = a[0], tb = b[0];
    if (!ta || !tb || ta.score === 0 || tb.score === 0) return false;
    if (ta.family === tb.family) return true;
    // Each one's best is close to the top of the other's list.
    if (scoreIn(b, ta.family) >= tb.score - 6 && scoreIn(a, tb.family) >= ta.score - 6) return true;
    // Or they share most of their five closest fonts.
    const fa = new Set(a.slice(0, 5).map((m) => m.family));
    return b.slice(0, 5).filter((m) => fa.has(m.family)).length >= 3;
  };
  for (let i = 0; i < lists.length; i++) {
    for (let j = i + 1; j < lists.length; j++) {
      const a = lists[i], b = lists[j];
      if (!a || !b || fixed[i] || fixed[j]) continue;
      if (near(a, b)) parent[find(j)] = find(i);
    }
  }
  const groups = new Map<number, number[]>();
  lists.forEach((_, i) => {
    const g = groups.get(find(i)) ?? [];
    g.push(i);
    groups.set(find(i), g);
  });
  return fewerFonts([...groups.values()], lists, fixed);
}

/** The kind of font a list points to: serif, sans, mono, script or display. */
function kindOf(l: ImageMatch[] | null): string {
  const votes = new Map<string, number>();
  for (const m of (l ?? []).slice(0, 5)) {
    const c = googleFamily(m.family)?.c ?? 'sans';
    votes.set(c, (votes.get(c) ?? 0) + Math.max(1, m.score));
  }
  return [...votes.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'sans';
}

/**
 * A website or a design rarely uses more than three fonts (two, plus a mono). When the lines
 * still split into more, join the closest groups of the same kind (a sans with a sans) until
 * there are three, and join any two whose closest fonts mostly agree. Lines named in the
 * picture keep their own card.
 */
function fewerFonts(groups: number[][], lists: (ImageMatch[] | null)[], fixed: boolean[]): number[][] {
  const MAX = 3;
  const scoreIn = (l: ImageMatch[], fam: string) => l.find((m) => m.family === fam)?.score ?? 0;
  const lead = (g: number[]) => g.map((i) => lists[i]).filter((l): l is ImageMatch[] => !!l && !!l[0]).sort((a, b) => (b[0].score ?? 0) - (a[0].score ?? 0))[0] ?? null;
  const sim = (a: number[], b: number[]) => {
    const la = lead(a), lb = lead(b);
    if (!la || !lb || !la[0].score || !lb[0].score) return 0;
    const mutual = (scoreIn(lb, la[0].family) / lb[0].score + scoreIn(la, lb[0].family) / la[0].score) / 2;
    const fa = new Set(la.slice(0, 8).map((m) => m.family));
    const shared = lb.slice(0, 8).filter((m) => fa.has(m.family)).length / 8;
    return Math.max(mutual, shared);
  };
  const out = groups.map((g) => [...g]);
  for (;;) {
    let best: [number, number, number] | null = null;
    for (let i = 0; i < out.length; i++) {
      for (let j = i + 1; j < out.length; j++) {
        if (out[i].some((k) => fixed[k]) || out[j].some((k) => fixed[k])) continue;
        const ki = kindOf(lead(out[i])), kj = kindOf(lead(out[j]));
        // Too many groups: a sans read as "display" may still join a sans. A mono never joins another kind.
        if (ki !== kj && (out.length <= MAX || ki === 'mono' || kj === 'mono')) continue;
        const v = sim(out[i], out[j]) - (ki !== kj ? 0.2 : 0);
        if (!best || v > best[2]) best = [i, j, v];
      }
    }
    if (!best) break;
    const [i, j, v] = best;
    if (v < 0.85 && out.length <= MAX) break;
    out[i] = [...out[i], ...out[j]].sort((a, b) => a - b);
    out.splice(j, 1);
  }
  return out;
}

const LETTERS = /[A-Za-z0-9]/;
const lettersIn = (b: TextBlock) => b.lines.reduce((n, l) => n + l.line.symbols.filter((s) => LETTERS.test(s.text)).length, 0);

/** Lines that are font names in a list of fonts ("Helvetica Neue", "Coolvetica", "Inter"...), or null if this is not such a list. */
export function fontList(lines: OcrLine[]): Map<number, NamedFont> | null {
  const named = new Map<number, NamedFont>();
  let listed = 0;
  lines.forEach((l, i) => {
    const t = l.text.replace(/^\s*\d+[.)]\s*/, '').trim();
    if (!nameLike(t)) return;
    const hit = lookupName(t);
    if (hit) listed++;
    if (!hit && !plausibleName(t)) return;
    named.set(i, hit ? { ...hit, line: i } : { name: t, kind: 'unknown', known: null, line: i });
  });
  // A list: several short lines that read as names, at least two of them fonts we know.
  return named.size >= 4 && listed >= 2 && named.size >= lines.length * 0.5 ? named : null;
}

const blockOf = (line: OcrLine, index: number): TextBlock => ({ lines: [{ line, index }], box: { ...line.bbox }, text: line.text, size: line.bbox.y1 - line.bbox.y0 });

/** Blocks worth matching (enough letters): at most 8, or one per name (up to 20) in a list of fonts. */
export function blocksFor(lines: OcrLine[]): TextBlock[] {
  const list = fontList(lines);
  if (list) {
    const rest = groupBlocks(lines.map((l, i) => (list.has(i) ? { ...l, symbols: [] } : l))).filter((b) => lettersIn(b) >= 4).slice(0, 4);
    return [...[...list.keys()].sort((a, b) => lines[a].bbox.y0 - lines[b].bbox.y0 || lines[a].bbox.x0 - lines[b].bbox.x0).map((i) => blockOf(lines[i], i)), ...rest].slice(0, 24);
  }
  return groupBlocks(lines)
    .filter((b) => lettersIn(b) >= 4)
    // Leave out bits that were not really read: low confidence and no real word.
    .filter((b) => b.lines.some((l) => l.line.confidence >= 50 && /[A-Za-z0-9]{3,}/.test(l.line.text)))
    .filter((_, i, all) => keep(all).has(i));
}

const MAX_BLOCKS = 10;

/** Typical height of the lowercase letters without ascenders in a block (its text size). */
export function blockSize(b: TextBlock): number {
  const hs = b.lines.flatMap((l) => l.line.symbols.filter((s) => /[a-z]/.test(s.text) && !/[bdfhijklt]/.test(s.text)).map((s) => s.bbox.y1 - s.bbox.y0));
  const all = hs.length ? hs : b.lines.map((l) => l.line.bbox.y1 - l.line.bbox.y0);
  return [...all].sort((x, y) => x - y)[Math.floor(all.length / 2)] ?? 0;
}

/** One list from several: each font's scores averaged over the lists that have it. */
export function averaged(lists: ImageMatch[][]): ImageMatch[] {
  const by = new Map<string, { m: ImageMatch; sum: number; n: number }>();
  for (const list of lists) for (const m of list) {
    const k = `${m.family}|${m.bold}`;
    const e = by.get(k);
    if (e) { e.sum += m.score; e.n++; }
    else by.set(k, { m, sum: m.score, n: 1 });
  }
  const need = Math.max(1, Math.ceil(lists.length / 2));
  return [...by.values()].filter((e) => e.n >= need).map((e) => ({ ...e.m, score: Math.round(e.sum / lists.length) })).sort((a, b) => b.score - a.score);
}

/**
 * Which blocks to match when there are many (a whole web page): every different text size first,
 * biggest first, so a heading at the bottom is never dropped; then the rest in reading order.
 */
function keep(blocks: TextBlock[]): Set<number> {
  if (blocks.length <= MAX_BLOCKS) return new Set(blocks.map((_, i) => i));
  const sizes = blocks.map(blockSize);
  const order = blocks.map((_, i) => i).sort((a, b) => sizes[b] - sizes[a]);
  const chosen = new Set<number>();
  const seen: number[] = [];
  for (const i of order) {
    if (chosen.size >= MAX_BLOCKS) break;
    if (seen.some((v) => Math.abs(Math.log(v / Math.max(1, sizes[i]))) < 0.14)) continue;
    seen.push(sizes[i]);
    chosen.add(i);
  }
  for (let i = 0; i < blocks.length && chosen.size < MAX_BLOCKS; i++) chosen.add(i);
  return chosen;
}

