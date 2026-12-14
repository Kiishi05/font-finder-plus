import type { Match } from './similar';
import type { Shape } from './shape';
import type { Classification } from './types';

/**
 * Look-alikes of the same kind only: a mono font gets mono fonts, a serif gets
 * serifs, a sans gets sans fonts. A different kind never looks alike, whatever
 * its proportions.
 */
export function sameKind(matches: Match[], cls: Classification | null | undefined, shape?: Shape | null): Match[] {
  // Catalogues sometimes call a mono font sans (Cascadia Mono): equal letter widths decide.
  if (shape && (cls === 'sans' || cls === 'script') && measuredMono(shape)) cls = 'mono';
  if (!cls || cls === 'unknown') {
    // A font we have no record of: its measured letters still tell mono from the rest.
    if (!shape) return matches;
    const mono = measuredMono(shape);
    return matches.filter((m) => (m.c === 'mono') === mono);
  }
  const same = matches.filter((m) => m.c === cls || (cls === 'display' && m.c !== 'mono' && m.c !== 'script'));
  if (cls === 'mono' || cls === 'serif' || cls === 'sans') return same;
  return same.length >= 3 ? same : matches;
}

/** Every letter the same width (n s a e r t against o, M against H): a mono font. */
export function measuredMono(shape: Shape): boolean {
  const p = (shape.prof ?? []).slice(0, 6).filter((v): v is number => v != null);
  const m = shape.prof?.[6];
  return p.length >= 4 && Math.max(...p) - Math.min(...p) < 0.06 && m != null && Math.abs(m - 1) < 0.05;
}
