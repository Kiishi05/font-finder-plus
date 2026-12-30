// Image preparation for identifying fonts: straighten, crop, adjust tone, and
// cut out letters as 1-bit pictures for matching.
import { GLYPH_CHARS, cellBits, cropInk, type Ink } from '../../shared/glyphprint';
import type { OcrLine } from './ocr';

export interface Edit {
  /** Quarter turns, clockwise. */
  turn: 0 | 1 | 2 | 3;
  /** Fine rotation in degrees (straighten). */
  rotate: number;
  /** Four corners (top-left, top-right, bottom-right, bottom-left) to flatten, in source pixels. */
  perspective: [number, number][] | null;
  /** Crop in the rotated image, in pixels. */
  crop: { x: number; y: number; w: number; h: number } | null;
  brightness: number;
  contrast: number;
  invert: boolean;
}

export const NO_EDIT: Edit = { turn: 0, rotate: 0, perspective: null, crop: null, brightness: 0, contrast: 0, invert: false };

export function canvasFrom(src: CanvasImageSource, w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  c.getContext('2d')!.drawImage(src, 0, 0, w, h);
  return c;
}

// ---- perspective: map the chosen quad onto a rectangle

function solve(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(M[r][i]) > Math.abs(M[p][i])) p = r;
    [M[i], M[p]] = [M[p], M[i]];
    for (let r = 0; r < n; r++) {
      if (r === i) continue;
      const f = M[r][i] / M[i][i];
      for (let c = i; c <= n; c++) M[r][c] -= f * M[i][c];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

/** Homography from rectangle (0,0)-(w,h) to the quad. */
function homography(w: number, h: number, q: [number, number][]): number[] {
  const src: [number, number][] = [[0, 0], [w, 0], [w, h], [0, h]];
  const A: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i];
    const [u, v] = q[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }
  return [...solve(A, b), 1];
}

function flatten(src: HTMLCanvasElement, q: [number, number][]): HTMLCanvasElement {
  const d = (a: [number, number], b: [number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const w = Math.round((d(q[0], q[1]) + d(q[3], q[2])) / 2);
  const h = Math.round((d(q[0], q[3]) + d(q[1], q[2])) / 2);
  if (w < 4 || h < 4) return src;
  const H = homography(w, h, q);
  const sctx = src.getContext('2d')!;
  const s = sctx.getImageData(0, 0, src.width, src.height).data;
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const octx = out.getContext('2d')!;
  const o = octx.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const den = H[6] * x + H[7] * y + H[8];
      const u = Math.round((H[0] * x + H[1] * y + H[2]) / den);
      const v = Math.round((H[3] * x + H[4] * y + H[5]) / den);
      const oi = (y * w + x) * 4;
      if (u < 0 || v < 0 || u >= src.width || v >= src.height) {
        o.data[oi] = o.data[oi + 1] = o.data[oi + 2] = 255;
        o.data[oi + 3] = 255;
        continue;
      }
      const si = (v * src.width + u) * 4;
      o.data[oi] = s[si];
      o.data[oi + 1] = s[si + 1];
      o.data[oi + 2] = s[si + 2];
      o.data[oi + 3] = 255;
    }
  }
  octx.putImageData(o, 0, 0);
  return out;
}

/** Perspective, turn and straighten: the image the crop is drawn on. */
export function geometry(src: HTMLCanvasElement, e: Edit): HTMLCanvasElement {
  let img = e.perspective ? flatten(src, e.perspective) : src;
  const rad = ((e.turn * 90 + e.rotate) * Math.PI) / 180;
  if (!rad) return img;
  const cos = Math.abs(Math.cos(rad));
  const sin = Math.abs(Math.sin(rad));
  const w = Math.round(img.width * cos + img.height * sin);
  const h = Math.round(img.width * sin + img.height * cos);
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const c = out.getContext('2d')!;
  c.fillStyle = '#fff';
  c.fillRect(0, 0, w, h);
  c.translate(w / 2, h / 2);
  c.rotate(rad);
  c.drawImage(img, -img.width / 2, -img.height / 2);
  img = out;
  return img;
}

/**
 * The image text recognition reads: cropped, in greys, with brightness,
 * contrast and invert applied, and enlarged when small.
 */
export function finish(geo: HTMLCanvasElement, e: Edit): HTMLCanvasElement {
  const cr = e.crop ?? { x: 0, y: 0, w: geo.width, h: geo.height };
  const cw = Math.max(1, Math.round(cr.w));
  const ch = Math.max(1, Math.round(cr.h));
  const scale = Math.min(4, Math.max(1, 300 / Math.min(cw, ch)));
  const out = document.createElement('canvas');
  out.width = Math.round(cw * scale);
  out.height = Math.round(ch * scale);
  const c = out.getContext('2d', { willReadFrequently: true })!;
  c.imageSmoothingQuality = 'high';
  c.fillStyle = '#fff';
  c.fillRect(0, 0, out.width, out.height);
  c.drawImage(geo, cr.x, cr.y, cr.w, cr.h, 0, 0, out.width, out.height);
  const img = c.getImageData(0, 0, out.width, out.height);
  const d = img.data;
  const k = (259 * (e.contrast * 2.55 + 255)) / (255 * (259 - e.contrast * 2.55));
  const grey = new Float32Array(out.width * out.height);
  for (let i = 0, j = 0; i < d.length; i += 4, j++) grey[j] = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
  // Text on a gradient, a photo or a lit surface: the background is taken out first, so the letters
  // are dark on white wherever they sit. A plain background is left exactly as it is.
  const flat = evenOut(grey, out.width, out.height);
  if (flat) out.dataset.flat = '1';
  for (let i = 0; i < d.length; i += 4) {
    let g = grey[i >> 2];
    g = k * (g - 128) + 128 + e.brightness * 1.5;
    if (e.invert) g = 255 - g;
    g = Math.max(0, Math.min(255, g));
    d[i] = d[i + 1] = d[i + 2] = g;
    d[i + 3] = 255;
  }
  c.putImageData(img, 0, 0);
  // Picture pixels per pixel of the original, for checks that draw text the same way.
  out.dataset.scale = String(out.width / cw);
  return out;
}

/**
 * Takes a smooth, uneven background out of a grey picture, in place: the background is estimated
 * from a coarse grid with the letters left out, then each pixel becomes its distance from it, so
 * text turns dark on white whether it was lighter or darker than what was behind it.
 * Returns false (and changes nothing) when the background is already even.
 */
export function evenOut(g: Float32Array, w: number, h: number): boolean {
  if (w < 64 || h < 64) return false;
  // Wider than any stroke, narrower than a section of the page.
  const cell = Math.max(4, Math.round(Math.min(w, h) / 160));
  const gw = Math.ceil(w / cell), gh = Math.ceil(h / cell);
  const blur = (m: Float32Array, r: number) => {
    const t = new Float32Array(m.length);
    for (let pass = 0; pass < 3; pass++) {
      for (let y = 0; y < gh; y++) { let acc = 0, n = 0; for (let x = -r; x < gw + r; x++) { if (x + r < gw) { acc += m[y * gw + x + r]; n++; } if (x - r - 1 >= 0) { acc -= m[y * gw + x - r - 1]; n--; } if (x >= 0 && x < gw) t[y * gw + x] = acc / n; } }
      for (let x = 0; x < gw; x++) { let acc = 0, n = 0; for (let y = -r; y < gh + r; y++) { if (y + r < gh) { acc += t[(y + r) * gw + x]; n++; } if (y - r - 1 >= 0) { acc -= t[(y - r - 1) * gw + x]; n--; } if (y >= 0 && y < gh) m[y * gw + x] = acc / n; } }
    }
    return m;
  };
  const means = (skip: ((i: number) => boolean) | null, fallback: Float32Array | null) => {
    const sum = new Float32Array(gw * gh), cnt = new Float32Array(gw * gh);
    for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) {
      const i = y * w + x;
      if (skip && skip(i)) continue;
      const c = ((y / cell) | 0) * gw + ((x / cell) | 0);
      sum[c] += g[i]; cnt[c]++;
    }
    for (let c = 0; c < sum.length; c++) sum[c] = cnt[c] ? sum[c] / cnt[c] : fallback ? fallback[c] : 255;
    return sum;
  };
  const r = Math.max(2, Math.round(Math.min(gw, gh) / 40));
  let bg = blur(means(null, null), r);
  const at = (m: Float32Array, x: number, y: number) => {
    const fx = Math.min(gw - 1, Math.max(0, x / cell - 0.5)), fy = Math.min(gh - 1, Math.max(0, y / cell - 0.5));
    const x0 = fx | 0, y0 = fy | 0, x1 = Math.min(gw - 1, x0 + 1), y1 = Math.min(gh - 1, y0 + 1), ax = fx - x0, ay = fy - y0;
    return (m[y0 * gw + x0] * (1 - ax) + m[y0 * gw + x1] * ax) * (1 - ay) + (m[y1 * gw + x0] * (1 - ax) + m[y1 * gw + x1] * ax) * ay;
  };
  // Twice more with the letters (anything far from the estimate) left out of it.
  for (let pass = 0; pass < 2; pass++) {
    const prev = bg;
    bg = blur(means((i) => Math.abs(g[i] - at(prev, i % w, (i / w) | 0)) > 28, prev), r);
  }
  // Even enough already? A plain page, or a page with one flat dark band, keeps its own pixels.
  const vals = Array.from(bg).sort((a, b) => a - b);
  const spread = vals[Math.floor(vals.length * 0.95)] - vals[Math.floor(vals.length * 0.05)];
  // How much of the background changes smoothly (a gradient) rather than in flat bands.
  let smooth = 0, tot = 0;
  for (let y = 1; y < gh - 1; y++) for (let x = 1; x < gw - 1; x++) {
    const dx = Math.abs(bg[y * gw + x + 1] - bg[y * gw + x - 1]), dy = Math.abs(bg[(y + 1) * gw + x] - bg[(y - 1) * gw + x]);
    const gr = Math.max(dx, dy);
    if (gr > 0.6 && gr < 12) smooth++;
    tot++;
  }
  if (spread < 40 || smooth / Math.max(1, tot) < 0.35) return false;
  const diff = new Float32Array(g.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; diff[i] = Math.abs(g[i] - at(bg, x, y)); }
  const sample: number[] = [];
  for (let i = 0; i < diff.length; i += 7) sample.push(diff[i]);
  sample.sort((a, b) => a - b);
  const top = Math.max(30, sample[Math.floor(sample.length * 0.995)]);
  const gain = 255 / top;
  for (let i = 0; i < g.length; i++) g[i] = Math.max(0, 255 - diff[i] * gain);
  return true;
}

/** True when the image looks like light text on a dark background (judged by its edges). */
export function looksInverted(c: HTMLCanvasElement): boolean {
  const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
  let sum = 0;
  let n = 0;
  const add = (x: number, y: number) => {
    const i = (y * c.width + x) * 4;
    sum += d[i];
    n++;
  };
  for (let x = 0; x < c.width; x += 2) {
    add(x, 0);
    add(x, c.height - 1);
  }
  for (let y = 0; y < c.height; y += 2) {
    add(0, y);
    add(c.width - 1, y);
  }
  if (!n) return false;
  const bg = sum / n;
  if (bg < 90) return true;
  if (bg > 170) return false;
  // A mid-tone background (orange, a brand colour): the letters are whichever side of it holds the
  // ink. Count the pixels clearly lighter and clearly darker than the background.
  let lighter = 0, darker = 0;
  const step = Math.max(1, Math.floor(Math.sqrt((c.width * c.height) / 40000)));
  for (let y = 0; y < c.height; y += step) {
    for (let x = 0; x < c.width; x += step) {
      const v = d[(y * c.width + x) * 4];
      if (v > bg + 45) lighter++;
      else if (v < bg - 45) darker++;
    }
  }
  return lighter > darker * 1.5 ? true : darker > lighter * 1.5 ? false : bg < 110;
}

/** Threshold that best splits dark from light (Otsu). */
function otsu(gray: Uint8Array): number {
  const hist = new Array(256).fill(0);
  for (const g of gray) hist[g]++;
  const total = gray.length;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0, wB = 0, best = 0, t = 128;
  for (let i = 0; i < 256; i++) {
    wB += hist[i];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += i * hist[i];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) ** 2;
    if (between > best) {
      best = between;
      t = i;
    }
  }
  return t;
}

export interface QueryGlyph {
  char: string;
  ci: number;
  bits: Uint8Array;
  aspect: number;
  /** Ink height and bottom (distance below the baseline is negative), in pixels. */
  h: number;
  bottom: number;
  /** Small picture of the cut-out letter, for checking and correcting. */
  thumb: string;
  box: { x0: number; y0: number; x1: number; y1: number };
}

/** A copy of the image `k` times the size, smoothed. */
export function enlarge(img: HTMLCanvasElement, k: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = img.width * k;
  c.height = img.height * k;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, c.width, c.height);
  c.dataset.scale = String((Number(img.dataset.scale) || 1) * k);
  return c;
}

/** The same line, its boxes `k` times the size (to go with an enlarged image). */
export function scaleLine(l: OcrLine, k: number): OcrLine {
  const b = (x: OcrLine['bbox']) => ({ x0: x.x0 * k, y0: x.y0 * k, x1: x.x1 * k, y1: x.y1 * k });
  return { ...l, bbox: b(l.bbox), baseline: l.baseline == null ? null : l.baseline * k, symbols: l.symbols.map((s) => ({ ...s, bbox: b(s.bbox) })) };
}

interface Piece { x0: number; y0: number; x1: number; y1: number; px: Uint8Array }

/**
 * Letter boxes from recognition can be off by part of a letter, worst with small text and big
 * headings. Each word is split into its own ink shapes here; when the number of shapes equals the
 * number of letters, each letter gets exactly its own shape. Otherwise the recognised boxes stay.
 */
function splitLetters(gray: Uint8Array, W: number, H: number, line: OcrLine, isInk: (v: number) => boolean): Map<number, Piece> {
  const out = new Map<number, Piece>();
  const y0 = Math.max(0, Math.floor(line.bbox.y0) - 2);
  const y1 = Math.min(H, Math.ceil(line.bbox.y1) + 2);
  // Words: runs of symbols, each starting at a word start.
  const words: number[][] = [];
  line.symbols.forEach((s, i) => {
    if (s.wordStart || !words.length) words.push([]);
    if (s.text.trim()) words[words.length - 1].push(i);
  });
  for (const word of words) {
    if (!word.length) continue;
    const boxes = word.map((i) => line.symbols[i].bbox);
    const x0 = Math.max(0, Math.floor(Math.min(...boxes.map((b) => b.x0))) - 1);
    const x1 = Math.min(W, Math.ceil(Math.max(...boxes.map((b) => b.x1))) + 1);
    const w = x1 - x0, h = y1 - y0;
    if (w < 3 || h < 4) continue;
    const ink = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) ink[y * w + x] = isInk(gray[(y0 + y) * W + x0 + x]) ? 1 : 0;
    // Connected shapes of ink (touching corners count).
    const label = new Int32Array(w * h).fill(-1);
    const shapes: { x0: number; x1: number; y0: number; y1: number; n: number; cells: number[] }[] = [];
    for (let start = 0; start < ink.length; start++) {
      if (!ink[start] || label[start] >= 0) continue;
      const id = shapes.length;
      const sh = { x0: w, x1: 0, y0: h, y1: 0, n: 0, cells: [] as number[] };
      const stack = [start];
      label[start] = id;
      while (stack.length) {
        const c = stack.pop()!;
        const cx = c % w, cy = (c - cx) / w;
        sh.cells.push(c);
        sh.n++;
        if (cx < sh.x0) sh.x0 = cx;
        if (cx > sh.x1) sh.x1 = cx;
        if (cy < sh.y0) sh.y0 = cy;
        if (cy > sh.y1) sh.y1 = cy;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const nx = cx + dx, ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const n = ny * w + nx;
          if (ink[n] && label[n] < 0) {
            label[n] = id;
            stack.push(n);
          }
        }
      }
      shapes.push(sh);
    }
    // Shapes touching the top or bottom edge belong to the lines around, and specks are noise.
    const big = Math.max(1, ...shapes.map((sh) => sh.n));
    let parts = shapes.filter((sh) => sh.n >= Math.max(2, big * 0.004));
    // Dots of i and j, accents and broken strokes stack above one another: one letter.
    parts.sort((a, b) => a.x0 - b.x0);
    const merged: typeof parts = [];
    for (const p of parts) {
      const last = merged[merged.length - 1];
      const ov = last ? Math.min(last.x1, p.x1) - Math.max(last.x0, p.x0) + 1 : 0;
      if (last && ov > 0 && ov >= Math.min(last.x1 - last.x0 + 1, p.x1 - p.x0 + 1) * 0.5) {
        last.x0 = Math.min(last.x0, p.x0);
        last.x1 = Math.max(last.x1, p.x1);
        last.y0 = Math.min(last.y0, p.y0);
        last.y1 = Math.max(last.y1, p.y1);
        last.n += p.n;
        last.cells = last.cells.concat(p.cells);
      } else merged.push({ ...p, cells: [...p.cells] });
    }
    parts = merged;
    if (parts.length !== word.length) continue;
    parts.forEach((p, k) => {
      const pw = p.x1 - p.x0 + 1, ph = p.y1 - p.y0 + 1;
      const px = new Uint8Array(pw * ph);
      for (const c of p.cells) {
        const cx = c % w, cy = (c - cx) / w;
        px[(cy - p.y0) * pw + (cx - p.x0)] = 1;
      }
      out.set(word[k], { x0: x0 + p.x0, y0: y0 + p.y0, x1: x0 + p.x1 + 1, y1: y0 + p.y1 + 1, px });
    });
  }
  return out;
}

/** Cut each recognised letter of the chosen lines out of the image. */
export function cutGlyphs(img: HTMLCanvasElement, chosen: { line: OcrLine; index: number }[], corrections: Record<string, string>): QueryGlyph[] {
  const ctx = img.getContext('2d')!;
  const d = ctx.getImageData(0, 0, img.width, img.height).data;
  const gray = new Uint8Array(img.width * img.height);
  for (let i = 0; i < gray.length; i++) gray[i] = d[i * 4];
  const whole = otsu(gray);
  const out: QueryGlyph[] = [];
  const starts: number[] = [];
  chosen.forEach(({ line, index: li }) => {
    starts.push(out.length);
    // Each line gets its own threshold and its own ink colour: a page can mix dark and light sections.
    const lx0 = Math.max(0, Math.floor(line.bbox.x0)), lx1 = Math.min(img.width, Math.ceil(line.bbox.x1));
    const ly0 = Math.max(0, Math.floor(line.bbox.y0)), ly1 = Math.min(img.height, Math.ceil(line.bbox.y1));
    const local = new Uint8Array(Math.max(1, (lx1 - lx0) * (ly1 - ly0)));
    let k = 0;
    for (let y = ly0; y < ly1; y++) for (let x = lx0; x < lx1; x++) local[k++] = gray[y * img.width + x];
    const t = k > 30 ? otsu(local.subarray(0, k)) : whole;
    // The background is what surrounds the line: read its colour just outside the line's box.
    let edge = 0, edgeDark = 0;
    const ex0 = Math.max(0, lx0 - 3), ex1 = Math.min(img.width - 1, lx1 + 2), ey0 = Math.max(0, ly0 - 3), ey1 = Math.min(img.height - 1, ly1 + 2);
    const at = (x: number, y: number) => { edge++; if (gray[y * img.width + x] < t) edgeDark++; };
    for (let x = ex0; x <= ex1; x++) { at(x, ey0); at(x, ey1); }
    for (let y = ey0; y <= ey1; y++) { at(ex0, y); at(ex1, y); }
    const inkIsDark = edge ? edgeDark <= edge / 2 : true;
    const isInk = (v: number) => (inkIsDark ? v < t : v >= t);
    // Baseline: given by recognition, or the usual bottom of letters without descenders.
    const bottoms = line.symbols.filter((s) => /[a-zA-Z0-9]/.test(s.text) && !/[gjpqy]/.test(s.text)).map((s) => s.bbox.y1).sort((a, b) => a - b);
    const baseline = line.baseline ?? (bottoms.length ? bottoms[Math.floor(bottoms.length / 2)] : line.bbox.y1);
    const own = splitLetters(gray, img.width, img.height, line, isInk);
    line.symbols.forEach((s, si) => {
      const char = corrections[`${li}:${si}`] ?? s.text;
      const ci = GLYPH_CHARS.indexOf(char);
      if (char.length !== 1 || ci < 0) return;
      const mine = own.get(si);
      const { x0, y0, x1, y1 } = mine ?? s.bbox;
      const w = x1 - x0;
      const h = y1 - y0;
      if (w < 2 || h < 4) return;
      let px: Uint8Array;
      if (mine) px = mine.px;
      else {
        px = new Uint8Array(w * h);
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px[y * w + x] = isInk(gray[(y0 + y) * img.width + x0 + x]) ? 1 : 0;
      }
      const ink: Ink | null = cropInk({ w, h, px });
      if (!ink || ink.h < 4) return;
      // Where the ink sits within the box, to measure from the baseline.
      let top = 0;
      outer: for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (px[y * w + x]) { top = y; break outer; }
      const inkBottom = y0 + top + ink.h;
      const tc = document.createElement('canvas');
      tc.width = w;
      tc.height = h;
      tc.getContext('2d')!.drawImage(img, x0, y0, w, h, 0, 0, w, h);
      out.push({ char, ci, bits: cellBits(ink), aspect: ink.w / ink.h, h: ink.h, bottom: baseline - inkBottom, thumb: tc.toDataURL(), box: { x0, y0, x1, y1 } });
    });
  });
  return sameScale(out, starts);
}

/**
 * Letters are compared by their heights against each other. Lines of a different size in one
 * block (a paragraph and a smaller note under it) are scaled to the size of the longest line,
 * so a 15px "x" does not look like a squat 18px one.
 */
function sameScale(out: QueryGlyph[], starts: number[]): QueryGlyph[] {
  if (starts.length < 2) return out;
  const ends = [...starts.slice(1), out.length];
  const sizeOf = (a: number, b: number) => {
    const g = out.slice(a, b);
    const small = g.filter((x) => /[acemnorsuvwxz]/.test(x.char)).map((x) => x.h).sort((p, q) => p - q);
    if (small.length >= 2) return small[Math.floor(small.length / 2)] / 0.52;
    const caps = g.filter((x) => /[A-Z0-9]/.test(x.char) && !/[QJ]/.test(x.char)).map((x) => x.h).sort((p, q) => p - q);
    return caps.length ? caps[Math.floor(caps.length / 2)] / 0.72 : 0;
  };
  const sizes = starts.map((a, i) => sizeOf(a, ends[i]));
  let ref = -1;
  starts.forEach((a, i) => { if (sizes[i] && (ref < 0 || ends[i] - a > ends[ref] - starts[ref])) ref = i; });
  if (ref < 0) return out;
  starts.forEach((a, i) => {
    const k = sizes[i] ? sizes[ref] / sizes[i] : 1;
    if (Math.abs(k - 1) < 0.06) return;
    for (let j = a; j < ends[i]; j++) out[j] = { ...out[j], h: out[j].h * k, bottom: out[j].bottom * k };
  });
  return out;
}

/** Small picture of each recognised character, for checking and correcting. */
export function letterTiles(img: HTMLCanvasElement, chosen: { line: OcrLine; index: number }[]): { key: string; text: string; thumb: string; confidence: number; space: boolean }[] {
  const out: { key: string; text: string; thumb: string; confidence: number; space: boolean }[] = [];
  for (const [ci, { line, index }] of chosen.entries()) {
    line.symbols.forEach((s, si) => {
      const { x0, y0, x1, y1 } = s.bbox;
      const w = Math.max(1, x1 - x0);
      const h = Math.max(1, y1 - y0);
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      c.getContext('2d')!.drawImage(img, x0, y0, w, h, 0, 0, w, h);
      out.push({ key: `${index}:${si}`, text: s.text, thumb: c.toDataURL(), confidence: s.confidence, space: s.wordStart && (si > 0 || ci > 0) });
    });
  }
  return out;
}

/**
 * The height of the text people read (lines of 8 letters or more), ignoring big headings and
 * tiny labels. Under about 24px, letters are cut from a copy twice the size: shapes compare better.
 */
export function readingSize(lines: { text: string; bbox: { y0: number; y1: number } }[]): number {
  const hs = lines.filter((l) => l.text.replace(/[^\p{L}0-9]/gu, '').length >= 8).map((l) => l.bbox.y1 - l.bbox.y0).sort((a, b) => a - b);
  return hs.length ? hs[Math.floor(hs.length / 2)] : Infinity;
}
