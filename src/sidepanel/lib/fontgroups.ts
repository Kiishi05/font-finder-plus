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
export function sameFontGroups(lists: (ImageMatch[] | null)[], fixed: boolean[], letters?: number[]): number[][] {
  const parent = lists.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const scoreIn = (l: ImageMatch[], fam: string) => l.find((m) => m.family === fam)?.score ?? 0;
  const near = (a: ImageMatch[], b: ImageMatch[]) => {
    const ta = a[0], tb = b[0];
    if (!ta || !tb || ta.score === 0 || tb.score === 0) return false;
    if (ta.family === tb.family) return true;
    // Each one's best is close to the top of the other's list.
    if (scoreIn(b, ta.family) >= tb.score - 6 && scoreIn(a, tb.family) >= ta.score - 6) return true;
    // Or one font is a front runner in both (within 4 points of each one's best): many plain sans
    // serifs draw almost alike, and which of them wins a short line is chance.
    const ba = Math.max(...a.slice(0, 6).map((m) => m.score)), bb = Math.max(...b.slice(0, 6).map((m) => m.score));
    if (ba >= 70 && bb >= 70 && a.slice(0, 4).some((m) => m.score >= ba - 4 && scoreIn(b, m.family) >= bb - 4)) return true;
    // Or they share most of their five closest fonts, and neither one's best is far ahead of the other's
    // in its own list (Satoshi headings and Inter text share look-alikes, but each picks its own font).
    const fa = new Set(a.slice(0, 5).map((m) => m.family));
    return b.slice(0, 5).filter((m) => fa.has(m.family)).length >= 3 && scoreIn(b, ta.family) >= tb.score - 8 && scoreIn(a, tb.family) >= ta.score - 8;
  };
  for (let i = 0; i < lists.length; i++) {
    for (let j = i + 1; j < lists.length; j++) {
      const a = lists[i], b = lists[j];
      if (!a || !b || fixed[i] || fixed[j]) continue;
      // A few stray letters ("USD", "info") look like many fonts: they never link two fonts together.
      // They find their font later (settleWeak), once the real groups are known.
      if (letters && Math.min(letters[i] ?? 99, letters[j] ?? 99) < 8) continue;
      if (near(a, b)) parent[find(j)] = find(i);
    }
  }
  const groups = new Map<number, number[]>();
  lists.forEach((_, i) => {
    const g = groups.get(find(i)) ?? [];
    g.push(i);
    groups.set(find(i), g);
  });
  return fewerFonts([...groups.values()], lists, fixed, letters);
}

/** The kind of font a list points to: serif, sans, mono, script or display. */
function kindOf(l: ImageMatch[] | null): string {
  const votes = new Map<string, number>();
  // The best match counts three times: it is the one most likely right.
  for (const [k, m] of (l ?? []).slice(0, 5).entries()) {
    const c = googleFamily(m.family)?.c ?? (/mono/i.test(m.family) ? 'mono' : 'sans');
    votes.set(c, (votes.get(c) ?? 0) + Math.max(1, m.score) * (k === 0 ? 3 : 1));
  }
  return [...votes.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'sans';
}

/**
 * A website or a design rarely uses more than three fonts (two, plus a mono). When the lines
 * still split into more, join the closest groups of the same kind (a sans with a sans) until
 * there are three, and join any two whose closest fonts mostly agree. Lines named in the
 * picture keep their own card.
 */
function fewerFonts(groups: number[][], lists: (ImageMatch[] | null)[], fixed: boolean[], letters?: number[]): number[][] {
  const size = (g: number[]) => (letters ? g.reduce((n, i) => n + (letters[i] ?? 0), 0) : 99);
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
  // Bits that match nothing (an icon) are not a font: they do not count toward the three.
  // Nor do a few stray letters (a price, a badge): they join a font in settleWeak.
  const blank = groups.filter((g) => !(lead(g)?.[0]?.score) || (letters && size(g) < 12));
  const out = groups.filter((g) => !blank.includes(g)).map((g) => [...g]);
  for (;;) {
    let best: [number, number, number] | null = null;
    for (let i = 0; i < out.length; i++) {
      for (let j = i + 1; j < out.length; j++) {
        if (out[i].some((k) => fixed[k]) || out[j].some((k) => fixed[k])) continue;
        const ki = kindOf(lead(out[i])), kj = kindOf(lead(out[j]));
        // Too many groups: a sans read as "display" may still join a sans. A mono never joins another kind.
        // A serif never joins a sans either: only a font read as display may join another kind.
        if (ki !== kj && (out.length <= MAX || (ki !== 'display' && kj !== 'display'))) continue;
        // Too many groups: a few stray words (a price, a badge) join first, not a real heading font.
        const small = out.length > MAX && Math.min(size(out[i]), size(out[j])) < 12 ? 0.3 : 0;
        const v = sim(out[i], out[j]) - (ki !== kj ? 0.2 : 0) + small;
        if (!best || v > best[2]) best = [i, j, v];
      }
    }
    if (!best) break;
    const [i, j, v] = best;
    if (v - (out.length > MAX && Math.min(size(out[i]), size(out[j])) < 12 ? 0.3 : 0) < 0.85 && out.length <= MAX) break;
    out[i] = [...out[i], ...out[j]].sort((a, b) => a - b);
    out.splice(j, 1);
  }
  return [...out, ...blank];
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
  // Most of the names must be real fonts: a menu ("Platform Solutions Pricing Cookie") only has a few by chance.
  return named.size >= 4 && listed >= Math.max(2, named.size * 0.5) && named.size >= lines.length * 0.5 ? named : null;
}

const blockOf = (line: OcrLine, index: number): TextBlock => ({ lines: [{ line, index }], box: { ...line.bbox }, text: line.text, size: line.bbox.y1 - line.bbox.y0 });

/** Blocks worth matching (enough letters): at most 8, or one per name (up to 20) in a list of fonts. */
export function blocksFor(lines: OcrLine[]): TextBlock[] {
  const list = fontList(lines);
  if (list) {
    const rest = groupBlocks(lines.map((l, i) => (list.has(i) ? { ...l, symbols: [] } : l))).filter((b) => lettersIn(b) >= 4).slice(0, 4);
    return [...[...list.keys()].sort((a, b) => lines[a].bbox.y0 - lines[b].bbox.y0 || lines[a].bbox.x0 - lines[b].bbox.x0).map((i) => blockOf(lines[i], i)), ...rest].slice(0, 24);
  }
  // A big figure ("85%" on a slide) is often the display font: two large digits are enough to match.
  const hs = lines.map((l) => l.bbox.y1 - l.bbox.y0).sort((a, b) => a - b);
  const typical = hs[Math.floor(hs.length / 2)] ?? 0;
  const big = (b: TextBlock) => b.lines.every((l) => l.line.bbox.y1 - l.line.bbox.y0 >= Math.max(40, typical * 2.5) && l.line.confidence >= 80);
  return groupBlocks(lines)
    .filter((b) => lettersIn(b) >= 4 || (big(b) && lettersIn(b) >= 2))
    // Leave out bits that were not really read: low confidence and no real word.
    .filter((b) => big(b) || b.lines.some((l) => l.line.confidence >= 50 && /[A-Za-z0-9]{3,}/.test(l.line.text)))
    .filter((_, i, all) => keep(all).has(i));
}

const MAX_BLOCKS = 10;

/** Typical height of the lowercase letters without ascenders in a block (its text size). */
export function blockSize(b: TextBlock): number {
  const hs = b.lines.flatMap((l) => l.line.symbols.filter((s) => /[a-z]/.test(s.text) && !/[bdfhijklt]/.test(s.text)).map((s) => s.bbox.y1 - s.bbox.y0));
  const all = hs.length ? hs : b.lines.map((l) => l.line.bbox.y1 - l.line.bbox.y0);
  return [...all].sort((x, y) => x - y)[Math.floor(all.length / 2)] ?? 0;
}

/**
 * One list from several: each font's scores averaged over the lists. A family counts once per
 * list, at its best weight: a bold heading and regular body text in the same family (SF Pro
 * Bold and SF Pro) are one font, not two half-scores. Longer lines count for more, and it is called bold only when most of the letters are.
 */
export function averaged(lists: ImageMatch[][], weights: number[] = lists.map(() => 1)): ImageMatch[] {
  const by = new Map<string, { m: ImageMatch; sum: number; n: number; bold: number; w: number }>();
  const total = weights.reduce((a, b) => a + b, 0) || 1;
  for (const [li, list] of lists.entries()) {
    const wt = weights[li] ?? 1;
    const best = new Map<string, ImageMatch>();
    for (const m of list) if (!best.has(m.family) || m.score > best.get(m.family)!.score) best.set(m.family, m);
    for (const m of best.values()) {
      const e = by.get(m.family);
      if (e) { e.sum += m.score * wt; e.n++; e.w += wt; e.bold += m.bold ? wt : 0; if (m.score > e.m.score) e.m = m; }
      else by.set(m.family, { m, sum: m.score * wt, n: 1, w: wt, bold: m.bold ? wt : 0 });
    }
  }
  const need = Math.max(1, Math.ceil(lists.length / 2));
  return [...by.values()].filter((e) => e.n >= need).map((e) => ({ ...e.m, bold: e.bold > e.w / 2, score: Math.round(e.sum / total) })).sort((a, b) => b.score - a.score);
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


/**
 * Short lines often score badly (an icon glued to a word, a two-letter label). When the picture
 * already has a confident font, a weak line whose own list puts that font near its top joins it,
 * and a short line (under 12 letters) that matches nothing well is dropped as noise (an icon or a
 * logo mark), so it never shows a wrong font or "No close match" next to good results.
 */
export function settleWeak(groups: number[][], lists: (ImageMatch[] | null)[], letters: number[], fixed: boolean[], words?: number[]): { groups: number[][]; dropped: Set<number> } {
  const best = (g: number[]) => Math.max(0, ...g.map((i) => lists[i]?.[0]?.score ?? 0));
  const count = (g: number[]) => g.reduce((s, i) => s + (letters[i] ?? 0), 0);
  // A heading the reader split into words ("Quiet" and "objects"): short lines whose own best
  // font is the same, and a good match, are one line of one font, not separate logo words.
  const topOf = (g: number[]) => { const i = g.find((j) => (lists[j]?.[0]?.score ?? 0) === best(g)) ?? g[0]; return lists[i]?.[0]?.family; };
  const merged: number[][] = [];
  for (const g of groups) {
    const f = topOf(g);
    const fits = (x: number[]) => best(x) >= 60 && count(x) >= 5 && count(x) < 12 && !x.some((i) => fixed[i]);
    const into = f && fits(g) ? merged.find((m) => topOf(m) === f && fits(m)) : undefined;
    if (into) into.push(...g); else merged.push([...g]);
  }
  groups = merged;
  const strong = groups.filter((g) => best(g) >= 60 && count(g) >= 4 && !g.some((i) => fixed[i]));
  const dropped = new Set<number>();
  if (!strong.length) return { groups, dropped };
  const out = groups.map((g) => [...g]);
  for (const g of groups) {
    if (g.some((i) => fixed[i])) continue;
    const top = best(g);
    // Two or three letters (a big "85%") are too few to name a font on their own.
    const few = count(g) < 4;
    // A short line (a big "8 days") has too few letters to be sure: it joins a font
    // with many more letters when that font is also among its close ones.
    const short = count(g) < 12;
    const weak = !strong.includes(g) && (top < 45 || few);
    if (!weak && !short) continue;
    const list = lists[g.find((i) => (lists[i]?.[0]?.score ?? 0) === top) ?? g[0]] ?? [];
    // Join the confident font this line's own letters also point to.
    let home: number[] | null = null;
    let homeScore = -1;
    for (const s of strong) {
      if (s === g || (!weak && count(s) < 12)) continue;
      const leadList = lists[s.reduce((a, b) => ((lists[a]?.[0]?.score ?? 0) >= (lists[b]?.[0]?.score ?? 0) ? a : b))];
      const lead = leadList?.[0]?.family;
      // A serif heading never hides inside the sans body text (or a mono inside either):
      // only a few letters, or a font read as display, may join another kind.
      const kl = kindOf(list), ks = kindOf(leadList ?? null);
      if (!few && kl !== ks && kl !== 'display' && ks !== 'display') continue;
      const v = list.find((m) => m.family === lead)?.score ?? -1;
      if (lead && v >= 0 && (v >= top - (weak ? 10 : 25) || (few && v >= 50)) && v > homeScore) { home = s; homeScore = v; }
    }
    const target = home ? out.find((o) => o[0] === home![0]) : null;
    const self = out.findIndex((o) => o[0] === g[0]);
    if (target && self >= 0) { target.push(...g); out.splice(self, 1); continue; }
    if (weak && count(g) < 12) { for (const i of g) dropped.add(i); out.splice(self, 1); continue; }
    // A match under 40% names nothing useful: with confident fonts in the picture, it is left out as blurry bits.
    if (top < 40 && strong.some((s) => s !== g && best(s) >= 60)) { for (const i of g) dropped.add(i); out.splice(self, 1); continue; }
    // One short word on its own (a logo wordmark, a "Help" button) next to plenty of real text:
    // a logo is drawn lettering, not a font to name, and one word is too little to be sure.
    const oneWord = g.length === 1 && count(g) < 12 && (words?.[g[0]] ?? 2) <= 1;
    if (oneWord && strong.some((s) => s !== g && count(s) >= 30)) { for (const i of g) dropped.add(i); out.splice(self, 1); }
  }
  return { groups: out, dropped };
}
