// Draws the specimen page the Figma plugin builds (saved by tests/figma.mjs) as
// HTML, to look at its layout without Figma. Writes tests/output/figma-specimen.png.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const inFile = process.argv[2] ?? path.join(root, 'tests/output/figma-specimen.json');
const outFile = process.argv[3] ?? path.join(root, 'tests/output/figma-specimen.png');
const tree = JSON.parse(fs.readFileSync(inFile, 'utf8'));
const rgb = (c) => `rgb(${Math.round(c.r * 255)},${Math.round(c.g * 255)},${Math.round(c.b * 255)})`;
const esc = (t) => String(t).replace(/[&<]/g, (c) => (c === '&' ? '&amp;' : '&lt;')).replace(/\n/g, '<br>');
const weight = (st) => (/black/i.test(st) ? 900 : /extra ?bold/i.test(st) ? 800 : /semi ?bold/i.test(st) ? 600 : /bold/i.test(st) ? 700 : /medium/i.test(st) ? 500 : /light/i.test(st) ? 300 : 400);
function draw(n, parent) {
  const fill = n.fills?.find?.((f) => f.type === 'SOLID');
  const abs = parent && !parent.layoutMode && parent.type === 'FRAME' ? `position:absolute;left:${n.x ?? 0}px;top:${n.y ?? 0}px;white-space:nowrap;` : '';
  if (n.type === 'TEXT') {
    const ts = n.textStyle;
    const fam = ts?.family ?? n.fontName?.family ?? 'Inter';
    const st = ts?.style ?? n.fontName?.style ?? 'Regular';
    const size = ts?.size ?? n.fontSize ?? 14;
    const lhv = ts?.lineHeight ?? n.lineHeight;
    const lh = lhv?.unit === 'PIXELS' ? `${lhv.value}px` : 'normal';
    const ls = n.letterSpacing?.unit === 'PERCENT' ? `letter-spacing:${n.letterSpacing.value / 100}em;` : '';
    const tc = ts?.textCase === 'UPPER' ? 'uppercase' : 'none';
    const w = n.layoutSizingHorizontal === 'FILL' ? 'flex:1 1 0;min-width:0;' : n.width && n.width !== 100 ? `width:${n.width}px;flex:none;` : '';
    const ta = n.textAlignHorizontal === 'RIGHT' ? 'text-align:right;' : '';
    // Hug text never wraps in Figma; a truncated one ends in "…" and gives way first.
    // The fake Figma can't measure text, so in the "Get it" row the maker stands in for Figma's own truncation.
    const cut = n.textTruncation === 'ENDING' || (parent?.name === 'Get it' && parent.children?.[0] === n && parent.children.length > 1);
    const hug = cut ? `white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;${n.textAutoResize === 'WIDTH_AND_HEIGHT' ? 'flex:0 1 auto;width:auto;' : ''}` : n.textAutoResize === 'WIDTH_AND_HEIGHT' ? 'white-space:nowrap;flex:none;width:auto;' : '';
    const clamp = n.maxLines && !n.textTruncation ? `display:-webkit-box;-webkit-line-clamp:${n.maxLines};-webkit-box-orient:vertical;overflow:hidden;` : '';
    let body = esc(n.characters ?? '');
    // A label coloured differently at the start ("Licence  ...").
    if (n.rangeFills?.[0] && !n.rangeAt) {
      const k = (n.characters ?? '').indexOf('  ');
      if (k > 0) body = `<span style="color:${rgb(n.rangeFills[0].color)}">${esc(n.characters.slice(0, k))}</span>${esc(n.characters.slice(k))}`;
    }
    return `<div style="${abs}${w}font-family:'${fam}',Inter,sans-serif;font-weight:${weight(st)};font-style:${/italic/i.test(st) ? 'italic' : 'normal'};font-size:${size}px;line-height:${lh};${ls}${ta}${clamp}${hug}text-transform:${tc};color:${fill ? rgb(fill.color) : '#111'}">${body}</div>`;
  }
  // A picture of the real font's name: draw that name in the font, as Figma shows the picture.
  const real = /^(.+), drawn in the real font$/.exec(n.name ?? '');
  if (real) return `<div style="height:24px;font:400 22px/24px '${real[1]}',${/serif|caslon|garamond|times/i.test(real[1]) && !/sans/i.test(real[1]) ? 'serif' : 'sans-serif'};color:#111;white-space:nowrap">${esc(real[1])}</div>`;
  if (n.type === 'RECTANGLE') return `<div style="width:${n.width}px;height:${n.height}px;background:#ddd"></div>`;
  if (!n.layoutMode) {
    // A frame without auto layout: children placed by x and y (the "Aa" card).
    return `<div title="${esc(n.name)}" style="position:relative;flex:none;width:${n.width}px;height:${n.height}px;${fill ? `background:${rgb(fill.color)};` : ''}border-radius:${n.cornerRadius ?? 0}px;overflow:${n.clipsContent ? 'hidden' : 'visible'}">${(n.children ?? []).map((c) => draw(c, n)).join('')}</div>`;
  }
  const dir = n.layoutMode === 'HORIZONTAL' ? 'row' : 'column';
  const [pt = 0, pr = 0, pb = 0, pl = 0] = n.padding ?? [];
  const bg = fill ? `background:${rgb(fill.color)};` : '';
  const stroke = n.strokes?.[0];
  const sc = stroke ? `rgba(${Math.round(stroke.color.r * 255)},${Math.round(stroke.color.g * 255)},${Math.round(stroke.color.b * 255)},${stroke.opacity ?? 1})` : '';
  const border = stroke && n.strokeWeight ? `border:${n.strokeWeight}px solid ${sc};` : stroke && n.strokeBottomWeight ? `border-bottom:1px solid ${sc};` : stroke && n.strokeTopWeight ? `border-top:1px solid ${sc};` : '';
  const fixedW = (n.layoutMode === 'VERTICAL' && n.counterAxisSizingMode === 'FIXED') || (n.primaryAxisSizingMode === 'FIXED' && n.layoutMode === 'HORIZONTAL') ? `width:${n.width}px;flex:none;` : '';
  const fillW = n.layoutSizingHorizontal === 'FILL' ? 'align-self:stretch;flex:1 1 auto;' : 'flex:none;';
  // A vertical frame with a fixed height inside a wrapping row (the font cards, sized to the tallest): the
  // fake Figma does not measure text, so the browser stretches it to the row's height instead.
  const fixedH = n.layoutMode === 'VERTICAL' && n.primaryAxisSizingMode === 'FIXED' && parent?.layoutWrap === 'WRAP' ? 'align-self:stretch;' : '';
  const align = n.counterAxisAlignItems === 'CENTER' ? 'align-items:center;' : n.counterAxisAlignItems === 'MAX' ? 'align-items:flex-end;' : 'align-items:flex-start;';
  const justify = n.primaryAxisAlignItems === 'SPACE_BETWEEN' ? 'justify-content:space-between;' : '';
  const gap = n.layoutWrap === 'WRAP' ? `gap:${n.counterAxisSpacing ?? 0}px ${n.itemSpacing ?? 0}px;flex-wrap:wrap;` : `gap:${n.itemSpacing ?? 0}px;`;
  return `<div title="${esc(n.name)}" style="display:flex;flex-direction:${dir};${gap}padding:${pt}px ${pr}px ${pb}px ${pl}px;${bg}${border}${fixedW}${fillW}${fixedH}${align}${justify}border-radius:${n.cornerRadius ?? 0}px;box-sizing:border-box">${(n.children ?? []).map((c) => draw(c, n)).join('')}</div>`;
}
const fams = new Set();
JSON.stringify(tree, (k, v) => { if (k === 'family' && typeof v === 'string') fams.add(v); return v; });
const link = `https://fonts.googleapis.com/css2?${[...fams].map((f) => `family=${f.replace(/ /g, '+')}:wght@400;500;600;700`).join('&')}&display=block`;
const html = `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="${link}"><body style="margin:0;background:#f0f0f0;padding:24px">${draw(tree)}</body>`;
const { chromium } = require('playwright');
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1260, height: 900 } });
await p.setContent(html);
await p.evaluate(() => document.fonts.ready);
await p.waitForTimeout(1500);
await p.screenshot({ path: outFile, fullPage: true });
await b.close();
console.log('Wrote tests/output/figma-specimen.png');
