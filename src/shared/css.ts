import type { TypeSample } from './types';

export function quoteFamily(name: string): string {
  return /^[a-z-]+$/i.test(name) && !/\s/.test(name) ? name : `"${name.replace(/"/g, '\\"')}"`;
}

export function fontStackCss(declared: string[]): string {
  return declared.map((f) => (isGeneric(f) ? f : quoteFamily(f))).join(', ');
}

function isGeneric(f: string): boolean {
  return ['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'ui-serif', 'ui-sans-serif', 'ui-monospace', 'ui-rounded', 'emoji', 'math', '-apple-system', 'BlinkMacSystemFont'].includes(f);
}

const BASIC_GENERIC = ['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy'];

/**
 * A short font stack to copy: the families up to the one that actually
 * renders, then one generic fallback. Sites often list dozens of fallbacks
 * for other languages; those are left out.
 */
export function tidyStack(declared: string[], rendered?: string | null): string[] {
  if (!declared.length) return rendered ? [rendered, 'sans-serif'] : [];
  const lower = declared.map((d) => d.toLowerCase());
  let idx = rendered ? lower.indexOf(rendered.toLowerCase()) : -1;
  if (idx < 0) idx = Math.max(0, declared.findIndex((d) => !isGeneric(d)));
  let keep = declared.slice(0, idx + 1);
  if (keep.length > 4) keep = [keep[0], ...keep.slice(-3)];
  if (!isGeneric(keep[keep.length - 1])) {
    const generic = declared.slice(idx + 1).find((d) => BASIC_GENERIC.includes(d)) ?? declared.find((d) => BASIC_GENERIC.includes(d));
    if (generic) keep.push(generic);
  }
  return keep;
}

/** The CSS a designer would paste to reproduce this text style. */
export function declarationCss(declared: string[], s: TypeSample, rendered?: string | null): string {
  const lines = [
    `font-family: ${fontStackCss(tidyStack(declared, rendered))};`,
    `font-weight: ${s.fontWeight};`,
    s.fontStyle !== 'normal' ? `font-style: ${s.fontStyle};` : null,
    `font-size: ${round(s.fontSize)}px;`,
    `line-height: ${s.lineHeight};`,
    s.letterSpacing !== 'normal' ? `letter-spacing: ${s.letterSpacing};` : null,
  ];
  return lines.filter(Boolean).join('\n');
}

export function round(n: number, d = 2): number {
  const m = 10 ** d;
  return Math.round(n * m) / m;
}

/** "52.8px · 1.1" style line height text. */
export function lineHeightLabel(lineHeight: string, fontSize: number): string {
  if (lineHeight === 'normal') return 'normal';
  const px = parseFloat(lineHeight);
  if (!Number.isFinite(px) || !fontSize) return lineHeight;
  return `${round(px, 1)}px · ${round(px / fontSize, 2)}`;
}

const WEIGHT_NAMES: Record<string, string> = {
  '100': 'Thin', '200': 'ExtraLight', '300': 'Light', '400': 'Regular', '500': 'Medium',
  '600': 'SemiBold', '700': 'Bold', '800': 'ExtraBold', '900': 'Black',
};

export function weightLabel(w: string): string {
  const name = WEIGHT_NAMES[String(Math.round(Number(w) / 100) * 100)];
  return name ? `${w} ${name}` : w;
}

/** Any CSS colour (oklab, oklch, lab, color(...), named) as r, g, b, alpha, by painting one pixel. */
let px: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null = null;
function paintRgba(color: string): [number, number, number, number] | null {
  try {
    if (!px) px = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true }) : document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    if (!px) return null;
    px.clearRect(0, 0, 1, 1);
    px.fillStyle = '#000';
    px.fillStyle = color;
    px.fillRect(0, 0, 1, 1);
    const d = px.getImageData(0, 0, 1, 1).data;
    return [d[0], d[1], d[2], d[3] / 255];
  } catch {
    return null;
  }
}

/** [r, g, b, a] for any CSS colour (a from 0 to 1), or null. */
export function colorParts(color: string): number[] | null {
  const m = color.match(/^\s*rgba?\(([^)]+)\)\s*$/);
  const parts = m ? m[1].split(/[\s,/]+/).filter(Boolean).map((v) => (v.endsWith('%') ? parseFloat(v) / 100 : Number(v))) : null;
  if (parts && !parts.some((n) => Number.isNaN(n))) return parts.length === 3 ? [...parts, 1] : parts;
  const p = paintRgba(color);
  return p ? [...p] : null;
}

/**
 * The colour you actually see: a see-through text colour mixed onto the background behind it
 * (as an eyedropper in Figma would pick it), as rgb().
 */
export function seenColor(color: string, background: string | null, opacity = 1): string {
  const fg = colorParts(color);
  if (!fg) return color;
  const bg = (background && colorParts(background)) || [255, 255, 255, 1];
  const a = (fg[3] ?? 1) * opacity;
  if (a >= 1) return `rgb(${fg[0]}, ${fg[1]}, ${fg[2]})`;
  const mix = (i: number) => Math.round(fg[i] * a + bg[i] * (1 - a));
  return `rgb(${mix(0)}, ${mix(1)}, ${mix(2)})`;
}

export function rgbToHex(color: string): string {
  const m = color.match(/^\s*rgba?\(([^)]+)\)\s*$/);
  let parts: number[] | null = m ? m[1].split(/[\s,/]+/).filter(Boolean).map((v) => (v.endsWith('%') ? parseFloat(v) / 100 : Number(v))) : null;
  if (!parts || parts.some((n) => Number.isNaN(n))) {
    const p = paintRgba(color);
    if (!p) return color;
    parts = p[3] === 1 ? p.slice(0, 3) : p;
  }
  const [r, g, b, a] = parts;
  const hex = '#' + [r, g, b].map((n) => Math.round(n).toString(16).padStart(2, '0')).join('').toUpperCase();
  return a !== undefined && a < 1 ? `${hex} · ${Math.round(a * 100)}%` : hex;
}
