// Run: npm run build:test && node tests/page-bench.mjs   (CASES='[["Inter","Inter"]]' for one page)
// Page-screenshot accuracy: a landing page set in known fonts, run through the extension's Image tab.
// Measures: how many font cards (should equal the number of fonts used), and whether each is named right.
import { createRequire } from 'node:module';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = '/home/user/font-finder-plus', ext = path.join(root, 'dist-test');
const OUT = path.join(root, 'tests/output');
fs.mkdirSync(OUT, { recursive: true });
const g = (f, w = '300;400;500;600;700') => `https://fonts.googleapis.com/css2?family=${f.replace(/ /g, '+')}:wght@${w}&display=block`;
const fs_ = (f) => `https://api.fontshare.com/v2/css?f[]=${f.toLowerCase().replace(/ /g, '-')}@300,400,500,600,700&display=block`;
const FS = ['Switzer', 'Satoshi', 'General Sans', 'Cabinet Grotesk'];
const href = (f) => (FS.includes(f) ? fs_(f) : g(f));
// [heading font, body font, dark?]
export const CASES = (process.env.CASES ? JSON.parse(process.env.CASES) : [
  ['Geist', 'Geist'], ['Inter', 'Inter'], ['Switzer', 'Switzer'], ['Manrope', 'Manrope'], ['DM Sans', 'DM Sans'],
  ['Roboto', 'Roboto'], ['Poppins', 'Poppins'], ['Work Sans', 'Work Sans'], ['IBM Plex Sans', 'IBM Plex Sans'], ['Figtree', 'Figtree'],
  ['Plus Jakarta Sans', 'Plus Jakarta Sans'], ['Space Grotesk', 'Space Grotesk'], ['Outfit', 'Outfit'], ['Satoshi', 'Satoshi'], ['Onest', 'Onest'],
  ['Playfair Display', 'Inter'], ['Fraunces', 'DM Sans'], ['Instrument Serif', 'Geist'], ['Lora', 'Lora'], ['Newsreader', 'Source Serif 4'],
  ['Geist', 'Geist', 1], ['Inter', 'Inter', 1],
]);
const page = ([h, b, dark]) => `<!doctype html><html><head><link rel="stylesheet" href="${href(h)}">${b !== h ? `<link rel="stylesheet" href="${href(b)}">` : ''}
<style>body{margin:0}#shot{width:1100px;padding:28px 56px 48px;background:${dark ? '#0a0a0a' : '#fff'};color:${dark ? '#ededed' : '#111'};font-family:'${b}'}
nav{display:flex;gap:28px;font-size:14px;color:${dark ? '#a1a1a1' : '#555'};margin-bottom:64px}nav b{color:inherit;font-weight:600;margin-right:auto;font-size:16px;color:${dark ? '#fff' : '#000'}}
h1{font-family:'${h}';font-size:60px;font-weight:${/Serif|Playfair|Fraunces|Lora|Newsreader/.test(h) ? 400 : 600};letter-spacing:${/Serif|Playfair|Fraunces|Lora|Newsreader/.test(h) ? 0 : '-0.03em'};line-height:1.05;margin:0 0 20px;max-width:900px}
.lead{font-size:20px;line-height:1.5;color:${dark ? '#a1a1a1' : '#555'};max-width:720px;margin:0 0 28px}.btns{display:flex;gap:12px;margin-bottom:56px}.btns span{font-size:15px;font-weight:500;padding:10px 18px;border-radius:8px;background:${dark ? '#fff' : '#111'};color:${dark ? '#000' : '#fff'}}
.cols{display:grid;grid-template-columns:repeat(3,1fr);gap:32px}h3{font-family:'${h}';font-size:22px;font-weight:${/Serif|Playfair|Fraunces|Lora|Newsreader/.test(h) ? 400 : 600};margin:0 0 8px}.cols p{font-size:15px;line-height:1.55;color:${dark ? '#a1a1a1' : '#555'};margin:0}</style></head>
<body><div id="shot"><nav><b>Northwind</b><span>Products</span><span>Solutions</span><span>Pricing</span><span>Documentation</span><span>Changelog</span></nav>
<h1>Build and ship your next product faster than ever</h1>
<p class="lead">Everything your team needs to design, review and publish great work, with fewer meetings and clearer handoffs between people.</p>
<div class="btns"><span>Start building</span><span>Request a demo</span></div>
<div class="cols"><div><h3>Quick previews</h3><p>Every change gets its own link, so reviewers can check the work before it goes live.</p></div>
<div><h3>Global network</h3><p>Pages are served from the closest region, keeping load times short for visitors everywhere.</p></div>
<div><h3>Clear analytics</h3><p>See which pages people read, where they leave, and what to improve next quarter.</p></div></div></div></body></html>`;
const ctx = await chromium.launchPersistentContext(await mkdtemp(path.join(tmpdir(), 'pb-')), {
  channel: 'chromium', headless: true, viewport: { width: 1280, height: 900 }, deviceScaleFactor: Number(process.env.DSF || 2),
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
});
let [sw] = ctx.serviceWorkers();
if (!sw) sw = await ctx.waitForEvent('serviceworker');
const extId = sw.url().split('/')[2];
const same = (a, b) => a.toLowerCase().replace(/ /g, '') === b.toLowerCase().replace(/ /g, '');
let right = 0, total = 0, countOk = 0;
const rows = [];
for (const c of CASES) {
  const p = await ctx.newPage();
  await p.setContent(page(c), { waitUntil: 'networkidle' });
  await p.evaluate(() => document.fonts.ready);
  await p.waitForTimeout(400);
  const shot = path.join(OUT, `pb-${c.join('-').replace(/ /g, '')}.png`);
  await p.locator('#shot').screenshot({ path: shot });
  await p.close();
  const panel = await ctx.newPage();
  await panel.goto(`chrome-extension://${extId}/sidepanel.html`);
  if (process.env.V) panel.on('console', (m) => /^(RR|RS|DBG|IDM)/.test(m.text()) && console.log('   C', m.text().slice(0, 300)));
  await panel.evaluate(() => { globalThis.fynderDebug = true; });
  await panel.locator('.tabs button', { hasText: 'Image' }).click();
  await panel.setInputFiles('input[aria-label="Upload an image"]', shot);
  await panel.waitForSelector('.ipic canvas', { timeout: 10000 });
  await panel.waitForFunction(() => document.querySelector('.ocrline') || document.querySelector('#allfonts:not([hidden])'), null, { timeout: 90000 }).catch(() => {});
  if (await panel.locator('button', { hasText: 'Find the fonts' }).count()) await panel.locator('button', { hasText: 'Find the fonts' }).click();
  await panel.waitForFunction(() => document.querySelectorAll('#allfonts .ires').length && !/Comparing letters/.test(document.querySelector('#allfonts').textContent), null, { timeout: 150000 }).catch(() => {});
  await panel.waitForTimeout(1500);
  const cards = await panel.evaluate(() => [...document.querySelectorAll('#allfonts section.ires')].map((s) => {
    const t = s.innerText.replace(/\s+/g, ' ');
    const name = s.querySelector('h3, .fname, strong')?.textContent?.trim() ?? t.split(' ').slice(0, 3).join(' ');
    const pct = /(\d+)% match/.exec(t)?.[1];
    return { t: t.slice(0, 140), name, pct };
  }));
  await panel.close();
  const want = [...new Set([c[0], c[1]])];
  const names = cards.map((k) => k.t);
  const hit = want.map((f) => cards.some((k) => k.t.startsWith(f + ' ') || same(k.name, f)));
  right += hit.filter(Boolean).length; total += want.length;
  const okCount = cards.length === want.length; if (okCount) countOk++;
  const line = `${hit.every(Boolean) && okCount ? 'OK  ' : 'MISS'} ${c.slice(0, 2).join(' + ')}${c[2] ? ' (dark)' : ''}: ${cards.length} cards → ${cards.map((k) => `${k.t.split(' Free')[0].split(' Commercial')[0].split(' System')[0].slice(0, 24)} ${k.pct}%`).join(' | ')}`;
  console.log(line); rows.push(line);
}
console.log(`\nFonts named: ${right}/${total}. Right number of cards: ${countOk}/${CASES.length}`);
fs.writeFileSync(path.join(OUT, 'last.txt'), rows.join('\n') + `\nFonts named: ${right}/${total}. Right number of cards: ${countOk}/${CASES.length}\n`);
await ctx.close();
