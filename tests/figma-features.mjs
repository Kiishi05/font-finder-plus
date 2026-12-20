// Tests the Figma plugin's licence check, screen size modes and fonts in a picture.
// The sandbox runs against the fake `figma`; the window runs in a browser, inside a
// sandboxed frame like Figma's (no network), and really reads a picture.
// Run: npm run build:figma && node tests/figma-features.mjs
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { base, fakeFigma, run, startPlugin, styles } from './lib/fake-figma.mjs';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'tests/output');
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};
const code = fs.readFileSync(path.join(root, 'figma-plugin/dist/code.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'figma-plugin/dist/ui.html'), 'utf8');
const payloadText = fs.readFileSync(path.join(out, 'figma-payload.txt'), 'utf8');
const payload = JSON.parse(payloadText.slice(payloadText.indexOf('\n') + 1));

// ------------------------------------------------------------- licence check (sandbox)
const lenv = fakeFigma([...base, ...styles('Recoleta', ['Medium', 'Semi Bold']), ...styles('Graphik', ['Regular', 'Medium']), ...styles('Brand Sans', ['Regular']), ...styles('Helvetica Neue', ['Regular'])]);
await startPlugin(lenv, code);
const r1 = lenv.textLayer([['Slow mornings', 'Recoleta', 'Semi Bold', 48]]);
const r2 = lenv.textLayer([['Good bread', 'Recoleta', 'Medium', 32], [' daily', 'Inter', 'Regular', 32]]);
const g1 = lenv.textLayer([['Order ahead', 'Graphik', 'Medium', 14]]);
const b1 = lenv.textLayer([['Brand', 'Brand Sans', 'Regular', 14]]);
lenv.textLayer([['Body', 'Inter', 'Regular', 16]]);
lenv.textLayer([['Mac', 'Helvetica Neue', 'Regular', 16]]);
await lenv.handStyle('Heading', 'Recoleta', 'Semi Bold', 48, { unit: 'AUTO' }, { unit: 'PERCENT', value: 0 });
const [scan] = (await run(lenv, { type: 'lic-scan' })).filter((m) => m.type === 'lic-scanned');
const F = Object.fromEntries((scan?.result.fonts ?? []).map((f) => [f.family, f]));
check('licence check reads every page', lenv.log.allPages === true && scan?.result.texts === 6);
check('fonts are sorted into paid, free, system and not sure', F.Recoleta?.kind === 'paid' && F.Graphik?.kind === 'paid' && F.Inter?.kind === 'free' && F['Helvetica Neue']?.kind === 'system' && F['Brand Sans']?.kind === 'unknown', Object.values(F).map((f) => `${f.family}:${f.kind}`).join(' '));
check('a paid font lists its weights, layers and text styles', F.Recoleta?.layers === 2 && F.Recoleta.styles.join(',') === 'Medium,Semi Bold' && F.Recoleta.textStyles === 1, JSON.stringify(F.Recoleta));
check('paid fonts get free look-alikes this Figma has, closest first', F.Recoleta?.alts[0] === 'Fraunces' && F.Graphik?.alts[0] === 'Inter' && F.Recoleta.alts.every((a) => base.some((b) => b.family === a)), `${F.Recoleta?.alts} | ${F.Graphik?.alts}`);
check('free fonts say their licence', F.Inter?.note === 'Open Font License', F.Inter?.note);
const [sw] = (await run(lenv, { type: 'lic-swap', map: { Recoleta: 'Fraunces', Graphik: 'Inter' } })).filter((m) => m.type === 'lic-swapped');
check('swap changes text styles and layers, keeping the weight', sw?.result.styles === 1 && sw.result.layers === 3 && r1.segments()[0].fontName.family === 'Fraunces' && r1.segments()[0].fontName.style === 'Bold' && g1.segments()[0].fontName.family === 'Inter' && g1.segments()[0].fontName.style === 'Medium' && r2.segments()[1].fontName.family === 'Inter' && lenv.textStyles[0].fontName.family === 'Fraunces', JSON.stringify(sw?.result));
check('fonts that are not swapped stay as they are', b1.segments()[0].fontName.family === 'Brand Sans');
const [und] = (await run(lenv, { type: 'lic-undo' })).filter((m) => m.type === 'lic-undone');
check('Undo the swap asks Figma to undo', und?.ok === true && lenv.log.undoTriggered === 1);
{
  // Text in a style guide Fynder drew (set in Geist) is not the design.
  const gt = lenv.textLayer([['Fonts', 'Inter', 'Regular', 13]]);
  gt.segments = undefined;
  const marked = { type: 'FRAME', name: 'Style guide · example.com', getPluginData: (k) => (k === 'fynder-guide' ? '1' : ''), parent: lenv.page };
  gt.getStyledTextSegments = () => [{ start: 0, end: 5, fontName: { family: 'Geist', style: 'Regular' }, fontSize: 13 }];
  gt.parent = marked;
  const [s2] = (await run(lenv, { type: 'lic-scan' })).filter((m) => m.type === 'lic-scanned');
  check('the licence check skips the style guide Fynder drew', !!s2 && !s2.result.fonts.some((f) => f.family === 'Geist'), (s2?.result.fonts ?? []).map((f) => f.family).join(', '));
}

// ------------------------------------------------------------- make a type system (sandbox)
{
  const tenv = fakeFigma([...base]);
  await startPlugin(tenv, code);
  const [fam] = (await run(tenv, { type: 'families' })).filter((m) => m.type === 'families');
  check('the window gets every family this Figma has', fam?.list.includes('Fraunces') && fam.list.includes('Inter'), fam?.list.slice(0, 8).join(', '));
}

// ------------------------------------------------------------- screen sizes (sandbox)
const senv = fakeFigma([...base]);
await startPlugin(senv, code);
const sp = JSON.parse(JSON.stringify(payload));
sp.styles.forEach((s, i) => { s.screens = { phone: { size: Math.round(s.size * (i === 0 ? 0.6 : 1)), lineHeight: s.lineHeight ? Math.round(s.lineHeight * (i === 0 ? 0.6 : 1)) : null }, tablet: { size: Math.round(s.size * (i === 0 ? 0.8 : 1)), lineHeight: null }, desktop: { size: s.size, lineHeight: s.lineHeight } }; });
const built = (await run(senv, { type: 'build', payload: sp, choices: [], opts: { styles: true, variables: true, specimen: false, screens: true } })).find((m) => m.type === 'built');
const coll = senv.log.vars[0] && (await senv.figma.variables.getLocalVariableCollectionsAsync())[0];
const sizeVar = senv.log.vars.find((v) => v.name === `size/${sp.styles[0].token.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`) ?? senv.log.vars.find((v) => v.name.startsWith('size/'));
check('screen sizes make Desktop, Tablet and Phone modes', built?.result.modes === 3 && coll?.modes.map((m) => m.name).join(',') === 'Desktop,Tablet,Phone', coll?.modes.map((m) => m.name).join(','));
check('each size has a value per mode', sizeVar && sizeVar.values.m1 === Math.round(sp.styles[0].size * 100) / 100 && sizeVar.values.m3 === sp.styles[0].screens.phone.size && sizeVar.values.m2 === sp.styles[0].screens.tablet.size, JSON.stringify(sizeVar?.values));
const oenv = fakeFigma([...base]);
oenv.log.oneMode = true;
await startPlugin(oenv, code);
const one = (await run(oenv, { type: 'build', payload: sp, choices: [], opts: { styles: true, variables: true, specimen: false, screens: true } })).find((m) => m.type === 'built');
check('a plan with one mode still builds, keeps tablet and phone sizes as variables, and says so', one?.result.modes === 0 && /size\/tablet/.test(one.result.modesNote) && oenv.log.styles.length === sp.styles.length && one.result.variables > built.result.variables, `${one?.result.modesNote} · ${one?.result.variables} vars vs ${built?.result.variables}`);
const plain = JSON.parse(JSON.stringify(payload));
plain.styles.forEach((s) => delete s.screens);
const flat = (await run(senv, { type: 'build', payload: plain, choices: [], opts: { styles: true, variables: true, specimen: false, screens: true } })).find((m) => m.type === 'built');
check('without screen sizes nothing changes', flat?.result.modes === 0 && !flat.result.modesNote);

// ------------------------------------------------------------- fonts in a picture (sandbox)
const penv = fakeFigma([...base]);
await startPlugin(penv, code);
const picBytes = new Uint8Array(fs.readFileSync(path.join(root, 'tests/fixtures/heading.png')));
const imgNode = penv.imageLayer('cafe-poster.png', picBytes, 400, 100);
penv.page.selection = [imgNode];
penv.handlers.selectionchange?.();
check('an image layer is seen in the selection', penv.ui.messages.at(-1)?.selection?.image?.w === 400);
const [bytesMsg] = (await run(penv, { type: 'pic-bytes' })).filter((m) => m.type === 'pic-bytes');
check('the image bytes are handed to the window', bytesMsg?.bytes?.length === picBytes.length && bytesMsg.name === 'cafe-poster.png');
const [styled] = (await run(penv, { type: 'pic-styles', styles: [{ name: 'Picture / Heading', family: 'Fraunces', bold: true, size: 52 }, { name: 'Picture / Body', family: 'Inter', bold: false, size: 16 }] })).filter((m) => m.type === 'pic-styled');
check('Make text styles creates Picture styles in the matched fonts', styled?.result.styles === 2 && penv.textStyles.some((s) => s.name === 'Picture / Heading' && s.fontName.family === 'Fraunces' && s.fontName.style === 'Bold' && s.fontSize === 52));
const [texted] = (await run(penv, { type: 'pic-text', width: 800, bg: '#F4F1EA', lines: [{ text: 'Notes on slow', family: 'Fraunces', bold: false, size: 40, x: 10, y: 20, color: '#2B2B2B' }] })).filter((m) => m.type === 'pic-texted');
if (process.env.FULL) {
  // A fuller example of editable text, drawn as HTML for design review.
  const xenv = fakeFigma([...base]);
  await startPlugin(xenv, code);
  xenv.page.selection = [xenv.imageLayer('cafe-poster.png', picBytes, 800, 240)];
  xenv.handlers.selectionchange?.();
  await run(xenv, { type: 'pic-text', width: 800, bg: '#F4F1EA', lines: [
    { text: 'Notes on slow', family: 'Fraunces', bold: true, size: 56, x: 40, y: 40, color: '#2B2B2B' },
    { text: 'Coffee, bread and long mornings', family: 'Inter', bold: false, size: 22, x: 40, y: 120, color: '#5C5346' },
    { text: 'OPEN 7AM TO 3PM', family: 'JetBrains Mono', bold: false, size: 14, x: 40, y: 176, color: '#B4532A' },
  ] });
  const fr = xenv.figma.currentPage.selection[0];
  const sx = (n) => ({ type: n.type, name: n.name, layoutMode: n.layoutMode, clipsContent: n.clipsContent, visible: n.visible, x: n.x, y: n.y, width: n.width, height: n.height, fills: (n.fills ?? []).filter((f) => f.type === 'SOLID'), characters: n.characters, fontSize: n.fontSize, fontName: n.fontName, lineHeight: n.lineHeight, children: (n.children ?? []).filter((c) => c.visible !== false).map(sx) });
  fs.writeFileSync(path.join(root, 'tests/output/figma-pictext.json'), JSON.stringify(sx(fr)));
}
check('Copy as editable text makes text layers next to the image', texted?.result.layers === 1 && penv.figma.currentPage.selection[0]?.name === 'Text from cafe-poster.png' && penv.figma.currentPage.selection[0].children.find((c) => c.type === 'TEXT')?.fontSize === 20 && penv.figma.currentPage.selection[0].x === 100 + 400 + 40);
{
  const fr = penv.figma.currentPage.selection[0];
  const t = fr?.children.find((c) => c.type === 'TEXT');
  const ref = fr?.children.find((c) => c.type === 'RECTANGLE');
  const h = (c) => '#' + [c.r, c.g, c.b].map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('').toUpperCase();
  check('editable text keeps the picture\'s background and ink colours, with the original hidden underneath', fr && h(fr.fills[0].color) === '#F4F1EA' && t && h(t.fills[0].color) === '#2B2B2B' && ref?.visible === false && ref?.locked === true && ref.fills[0].type === 'IMAGE');
}

// ------------------------------------------------------------- the window
const { chromium } = require('playwright');
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 360, height: 640 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 200)));
// Like Figma: the window lives in a sandboxed frame with no network.
await page.route('**/*', (r) => (r.request().url().startsWith('http') ? r.abort() : r.continue()));
await page.setContent('<!doctype html><body style="margin:0"><iframe id="w" sandbox="allow-scripts" style="border:0;width:360px;height:640px"></iframe></body>');
await page.evaluate((h) => { document.getElementById('w').srcdoc = h; }, html);
const frame = await (await page.waitForSelector('#w')).contentFrame();
await frame.waitForSelector('#main');
await page.evaluate(() => { window.__sent = []; window.addEventListener('message', (e) => { if (e.data?.pluginMessage) window.__sent.push(e.data.pluginMessage); }); });
const tell = (m) => frame.evaluate((x) => window.dispatchEvent(new MessageEvent('message', { data: { pluginMessage: x } })), m);
const sent = () => page.evaluate(() => window.__sent);
const text = async () => (await frame.innerText('#main')).replace(/\s+/g, ' ');
const shot = async (name) => {
  if (!process.env.FULL) return page.screenshot({ path: path.join(out, `figma-ui-${name}.png`) });
  // The whole screen, not just the first 640px: the window grows to fit, for design review.
  await page.waitForTimeout(150);
  await frame.evaluate(() => { const t = document.getElementById('toast'); if (t) t.hidden = true; });
  // Grow until nothing scrolls, so the last card shows whole with its round corners.
  let h = 640;
  for (let k = 0; k < 4; k++) {
    const sc = await frame.evaluate(() => { const m = [...document.querySelectorAll('.body')].find((x) => x.offsetParent); return m ? Math.max(0, m.scrollHeight - m.clientHeight) : 0; });
    if (!sc) break;
    h += sc;
    await page.setViewportSize({ width: 360, height: h });
    await page.evaluate((x) => { document.getElementById('w').style.height = `${x}px`; }, h);
    await page.waitForTimeout(150);
  }
  await page.screenshot({ path: path.join(out, `figma-full-${name}.png`) });
  await page.setViewportSize({ width: 360, height: 640 });
  await page.evaluate(() => { document.getElementById('w').style.height = '640px'; });
};
await tell({ type: 'init', file: 'Northwind type', settings: { variables: true, specimen: true, naming: 'site' }, recent: [], selection: { count: 0, name: '', image: null } });
await frame.waitForSelector('#licstart');
check('Home has Fonts in a picture and Check font licences', /Fonts in a picture/.test(await text()) && /Check font licences/.test(await text()));
await shot('new-home');

// Licence check
await frame.click('#licstart');
check('Check font licences asks the plugin to scan', (await sent()).some((m) => m.type === 'lic-scan'));
await tell({ type: 'lic-progress', step: 1, n: '9 fonts' });
check('checking shows progress', /Checking this file/.test(await text()) && /9 fonts/.test(await text()));
await shot('lic-checking');
await tell({ type: 'lic-scanned', result: scan.result });
await frame.waitForSelector('#licswap');
const lt = await text();
check('results: counts, paid with swap, not sure and fine to use', /2 fonts need a licence/.test(lt) && (await frame.locator('.tiles.lic4 div').count()) === 4 && /^Free$/.test(await frame.locator('.tiles.lic4 div span').first().innerText()) && /Recoleta/.test(lt) && /Not sure/.test(lt) && /Brand Sans/.test(lt) && /Fine to use/.test(lt) && /Swap 2 commercial fonts/.test(lt), lt.slice(0, 300));
const gap = await frame.evaluate(() => { const c = [...document.querySelectorAll('.card.fg')].find((x) => /Recoleta/.test(x.textContent)); const a = c.querySelector('.fg-t').getBoundingClientRect(); const b = c.querySelector('.meta').getBoundingClientRect(); return Math.round(b.top - a.bottom); });
check('the font name and the line under it sit 6px apart', gap === 6, `${gap}px`);
await frame.locator('.card.fg', { hasText: 'Recoleta' }).locator('[data-dd]').click();
await frame.locator('.menu [data-pick][data-family="Young Serif"], .menu [data-pick]').last().click();
await shot('lic-results');
await frame.click('#licswap');
const swapMsg = (await sent()).find((m) => m.type === 'lic-swap');
check('Swap sends the chosen free fonts', !!swapMsg?.map.Recoleta && swapMsg.map.Graphik === 'Inter', JSON.stringify(swapMsg?.map));
await tell({ type: 'lic-swapped', result: { fonts: 2, styles: 1, layers: 3, failed: [], map: { Recoleta: 'Fraunces', Graphik: 'Inter' } } });
await frame.waitForSelector('#licundo');
check('swapped: what changed, Undo and the font still not sure', /No commercial fonts left/.test(await text()) && /Recoleta is now Fraunces and Graphik is now Inter/.test(await text()) && /Brand Sans is still not sure/.test(await text()));
await shot('lic-done');
await frame.click('#licundo');
check('Undo the swap asks the plugin', (await sent()).some((m) => m.type === 'lic-undo'));
await tell({ type: 'lic-undone', ok: true });
await frame.click('.topbar [data-go]');

// Screen sizes in the paste preview
await frame.evaluate((t) => { const dt = new DataTransfer(); dt.setData('text/plain', t); document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true })); }, `FONT-FINDER-PLUS/FIGMA/1\n${JSON.stringify(sp)}`);
await frame.waitForSelector('.bp');
check('the preview shows sizes by screen and a Screen size modes switch', /Sizes by screen/.test(await text()) && (await frame.locator('.bp th').count()) === 4 && (await frame.locator('[data-opt="screens"]').count()) === 1);
await frame.locator('.bp').scrollIntoViewIfNeeded();
await shot('sizes-preview');

// Fonts in a picture: select, read for real, results.
await frame.click('.topbar [data-go]');
await frame.click('[data-go="pic-select"]');
check('no image selected: the white empty state with steps', /Select an image/.test(await text()) && (await frame.locator('.estate .esteps li').count()) === 3);
await shot('pic-select');
await tell({ type: 'selection', selection: { count: 1, name: 'cafe-poster.png', image: { w: 400, h: 100 } } });
await page.waitForFunction(() => window.__sent.some((m) => m.type === 'pic-bytes'));
await frame.evaluate((b) => window.dispatchEvent(new MessageEvent('message', { data: { pluginMessage: { type: 'pic-bytes', bytes: new Uint8Array(b), name: 'cafe-poster.png', w: 400, h: 100 } } })), Array.from(picBytes));
await frame.waitForSelector('.picimg');
await shot('pic-selected');
const t0 = Date.now();
await frame.click('#picread');
await frame.waitForSelector('[data-screen="pic-reading"]', { timeout: 5000 }).catch(() => {});
await shot('pic-reading');
await frame.waitForSelector('[data-screen="pic"]', { timeout: 120000 }).catch(() => {});
const pt = await text();
const fams = await frame.locator('.card.fg .fg-t b').allTextContents();
check('the picture is read inside the plugin, with no network', (await frame.locator('[data-screen="pic"]').count()) === 1 && fams.length >= 1, `${((Date.now() - t0) / 1000).toFixed(1)}s, ${pt.slice(0, 160)}`);
// Other matches only show when they are close to the best one (30% or more, within 5 points).
const hasDd = (await frame.locator('.card.fg [data-dd]').count()) > 0;
let menu = '';
if (hasDd) {
  await frame.locator('.card.fg [data-dd]').first().click();
  menu = await frame.locator('.menu').innerText().catch(() => '');
  await shot('pic-menu');
  await frame.locator('.menu [data-pick]').first().click();
}
check('the font in the picture is among the closest matches', fams.some((f) => /Fraunces/.test(f)) || /Fraunces/.test(menu), `${fams.join(', ')} | ${menu.replace(/\s+/g, ' ')}`);
const shown = await frame.locator('.card.fg .score').allTextContents();
const offered = [...menu.matchAll(/(\d+)%/g)].map((x) => Number(x[1]));
check('no weak look-alikes are offered: 30% or more, within 5 points of the best', offered.every((n) => n >= 30 && n >= Math.max(...offered) - 5) && shown.every((t) => /^\d+% match$/.test(t)), `${shown.join(', ')} | ${offered.join(' ')}`);
check('each font has a crop of its line and Make a type system', (await frame.locator('.card.fg img.crop').count()) === fams.length && /Make a type system/.test(await frame.locator('#picstyles').innerText()));
await shot('pic-results');
await frame.click('#picstyles');
await frame.waitForSelector('[data-screen="ts"]');
const slotVal = (r) => frame.getAttribute(`[data-tsslot="${r}"]`, 'data-value');
const picHead = await slotVal('heading'), picBody = await slotVal('body');
check('from a picture, its fonts fill the heading and body', !!picHead && !!picBody && fams.some((f) => f.includes(picHead)) && fams.some((f) => f.includes(picBody)), `${picHead} / ${picBody} | ${fams.join(', ')}`);

check('the font field is called Mono, not Code', /Mono · optional/.test(await frame.innerText('[data-screen="ts"]')) && !/Code \(optional\)/.test(await frame.innerText('[data-screen="ts"]')));
check('the type system window asks for the families', (await sent()).some((m) => m.type === 'families'));
const FIGMA = [...new Set(['DM Sans', 'Fraunces', 'Geist', 'Geist Mono', 'Inter', 'JetBrains Mono', 'Lobster', 'Roboto', 'Source Serif 4', fams[0]])].sort();
await tell({ type: 'families', list: FIGMA, styles: { Fraunces: 9, Inter: 9, 'Source Serif 4': 6, Lobster: 1 } });
// Pick a font: click the box, type, tap the font.
const pick = async (role, q, fam) => {
  await frame.click(`[data-tsslot="${role}"]`);
  await frame.fill('#ts-q', q);
  await frame.click(`[data-tsfill="${role}:${fam}"]`);
};
await shot('ts-empty');
check('the font boxes are plain searches: no cards under them', (await frame.locator('.tschip').count()) === 0 && /Type a font name\./.test(await frame.innerText('[data-screen="ts"]')));
await frame.click('[data-tsslot="heading"]');
await shot('ts-open');
check('clicking the box opens no list until you type', (await frame.locator('#tspicklist .tsit').count()) === 0 && (await frame.locator('#ts-q').evaluate((i) => i === document.activeElement)));
await frame.fill('#ts-q', 'in');
const recRows = await frame.locator('#tspicklist .tsit').evaluateAll((b) => b.map((x) => [x.dataset.tsfill.split(':')[1], x.querySelector('small').textContent]));
check('recommended fonts that match come first, marked "Recommended · N weights" in the same grey', recRows[0][0] === 'Inter' && /^Recommended · 9 weights$/.test(recRows[0][1]) && recRows.filter((r) => /Recommended/.test(r[1])).every((r, k) => recRows[k][1] === r[1]) && (await frame.locator('#tspicklist .tsit small').first().evaluate((e) => e.children.length === 0)), recRows.slice(0, 4).map((r) => r.join(' ')).join(' | '));
await frame.fill('#ts-q', 'e');
check('typing lists matches in a list of fixed height that scrolls', (await frame.locator('#tspicklist').evaluate((l) => getComputedStyle(l).overflowY === 'auto' && parseFloat(getComputedStyle(l).maxHeight) > 200 && parseFloat(getComputedStyle(l).maxHeight) < 360)));
await shot('ts-typed');
const listed = await frame.locator('#tspicklist [data-tsfill]').evaluateAll((b) => b.map((x) => x.dataset.tsfill.split(':')[1]));
check('only fonts this Figma has are offered', listed.every((f) => FIGMA.includes(f)) && !/Not in this Figma/.test(await frame.innerText('[data-screen="ts"]')), listed.join(', '));
check('every match shows its name in its own letters', await frame.locator('#tspicklist .fn').evaluateAll((s) => s.every((x) => x.style.fontFamily.includes(x.textContent))));
await frame.fill('#ts-q', 'sour');
check('typing shows the closest fonts in this Figma, with weights', (await frame.locator('#tspicklist [data-tsfill="heading:Source Serif 4"]').count()) === 1 && (await frame.locator('#tspicklist .tsit').count()) === 1 && /6 weights/.test(await frame.innerText('#tspicklist')));
await frame.fill('#ts-q', 'e');
check('typing lists every match, in the scrolling list', (await frame.locator('#tspicklist .tsit').count()) === FIGMA.filter((f) => f.toLowerCase().includes('e')).length);
await frame.fill('#ts-q', 'ffffff');
check('a search with no result says so plainly', /No fonts match “ffffff”/.test(await frame.innerText('#tspicklist')));
await frame.fill('#ts-q', 'fra');
await frame.press('#ts-q', 'Enter');
check('Enter picks the top match', (await slotVal('heading')) === 'Fraunces');
await frame.click('[data-tsslot="heading"]');
await frame.fill('#ts-q', 'sour');
await shot('ts-pick');
await frame.press('#ts-q', 'Escape');
await pick('heading', 'frau', 'Fraunces');
await pick('body', 'lob', 'Lobster');
check('picked fonts show in their boxes, in their own letters, with Change', (await slotVal('heading')) === 'Fraunces' && (await slotVal('body')) === 'Lobster' && (await frame.locator('.tsfield.set .chg').count()) === 2 && /Fraunces/.test(await frame.getAttribute('[data-tsslot="heading"] .fn', 'style')));
await frame.click('#ts-industry');
check('the industry list is a menu of fixed height that scrolls', await frame.locator('.dd .menu').evaluate((m) => getComputedStyle(m).overflowY === 'auto' && m.scrollHeight > m.clientHeight && m.clientHeight <= 280));
await shot('ts-industry');
await frame.click('[data-ind="finance"]');
await frame.waitForSelector('.tsissues');
const adv = await frame.innerText('.tsissues');
const advHead = await frame.locator('.label', { hasText: 'Advice' }).innerText();
check('advice: a count tag, then each problem with fonts to try', /2 changes/i.test(advHead) && /Lobster is hard to read in paragraphs/.test(adv) && /Lobster may not suit finance and banking/.test(adv) && (await frame.locator('[data-tsswap^="body:"]').count()) >= 1, adv.replace(/\s+/g, ' ').slice(0, 240));
const advLines = await frame.locator('.tsissue p').evaluateAll((ps) => ps.map((p) => { p.style.webkitLineClamp = 'none'; const n = Math.round(p.scrollHeight / 18); p.style.webkitLineClamp = ''; return n; }));
check('every advice text fits in two lines, without cutting', advLines.length >= 2 && advLines.every((n) => n <= 2), advLines.join(' '));
check('each suggested font is offered once', (await frame.locator('[data-tsswap]').evaluateAll((b) => b.map((x) => x.dataset.tsswap))).every((v, k, a) => a.indexOf(v) === k));
await shot('ts-advice');
await frame.locator('[data-tsswap^="body:"]').first().click();
const bodyNow = await slotVal('body');
check('a suggested font swaps in', bodyNow !== 'Lobster' && bodyNow.length > 0, bodyNow);
await pick('code', 'jet', 'JetBrains Mono');
check('when everything looks good there is no Advice section', (await frame.locator('.tsissues').count()) === 0 && !/Advice/.test(await frame.innerText('[data-screen="ts"]')));
check('what you get is short: one row per group, Mono included', (await frame.locator('.tsg').count()) === 4 && /Heading 1 to 4/.test(await frame.innerText('.tsgroups')) && /Mono/.test(await frame.innerText('.tsgroups')) && (await frame.locator('.tslist').count()) === 0, (await frame.innerText('.tsgroups')).replace(/\s+/g, ' '));
await frame.click('#tsall');
check('See every size lists every style, with phone sizes for a website', (await frame.locator('.tslist > div').count()) === 13 && /on phones/.test(await frame.innerText('.tslist')));
await frame.click('#tsall');
await shot('ts-ready');
await frame.click('[data-tsplat="phone"]');
await frame.click('#tsall');
check('a phone app gets phone sizes and no modes', (await frame.locator('.tslist > div').count()) === 13 && !/on phones/.test(await frame.innerText('.tslist')) && /Display/.test(await frame.innerText('.tslist')));
await frame.click('[data-tsplat="web"]');
await tell({ type: 'ts-sites', list: ['Bricolage Grotesque and Geist · Website'], folders: { 'Bricolage Grotesque and Geist · Website': 'Website' } });
check('another website type system in the file: Replace it or Keep both, naming the one there', (await frame.locator('#tsreplace').count()) === 1 && (await frame.locator('#tskeep').count()) === 1 && (await frame.locator('#tsmake').count()) === 0 && /already has a website type system: Bricolage Grotesque and Geist\. Replace it, or keep both\./.test(await frame.innerText('.tsagain')), await frame.innerText('.tsagain').catch(() => ''));
await shot('ts-replace-or-keep');
await tell({ type: 'ts-sites', list: ['Fraunces and Source Serif 4 · Phone'] });
check('a type system for another screen is new, not an update', (await frame.innerText('#tsmake')) === 'Make type system' && (await frame.locator('.tsagain').count()) === 0, await frame.innerText('#tsmake'));
await tell({ type: 'ts-sites', list: ['Fraunces and Source Serif 4 · Phone', `${await slotVal('heading')} and ${await slotVal('body')} · Website`] });
check('the same fonts for the same screen say it is already in the file, with no way to make it twice', (await frame.locator('#tsmake').count()) === 0 && (await frame.locator('#tsreplace').count()) === 0 && /already has this type system/.test(await frame.innerText('.tsagain')) && (await frame.locator('button[disabled]', { hasText: 'Already in this file' }).count()) === 1, await frame.innerText('.tsagain').catch(() => ''));
await tell({ type: 'ts-sites', list: ['Fraunces and Source Serif 4 · Phone'] });
await frame.click('#tsmake');
const tb = (await sent()).filter((m) => m.type === 'build').at(-1);
check('Make type system builds 13 styles with the style guide and screen modes, named by role', tb && tb.payload.styles.length === 13 && tb.opts.specimen && tb.opts.screens && tb.opts.naming === 'role' && tb.payload.styles.find((x) => x.token === 'h1')?.fontName === 'Fraunces', JSON.stringify(tb?.opts));
{
  // The sandbox builds that payload: styles, Desktop/Tablet/Phone modes and the style guide.
  const benv = fakeFigma([...base]);
  await startPlugin(benv, code);
  const [bt] = (await run(benv, { type: 'build', payload: tb.payload, choices: [], opts: tb.opts })).filter((m) => m.type === 'built');
  const names = benv.log.styles.map((x) => x.name);
  if (process.env.FULL) {
    const ser = (n) => ({ type: n.type, name: n.name, layoutMode: n.layoutMode, layoutWrap: n.layoutWrap, counterAxisSpacing: n.counterAxisSpacing, clipsContent: n.clipsContent, x: n.x, y: n.y, lineHeight: n.lineHeight, letterSpacing: n.letterSpacing, strokes: n.strokes, strokeWeight: n.strokeWeight, rangeFills: n.rangeFills, primaryAxisSizingMode: n.primaryAxisSizingMode, itemSpacing: n.itemSpacing, padding: [n.paddingTop, n.paddingRight, n.paddingBottom, n.paddingLeft], width: n.width, height: n.height, fills: n.fills, strokeBottomWeight: n.strokeBottomWeight, strokeTopWeight: n.strokeTopWeight, textAlignHorizontal: n.textAlignHorizontal, maxLines: n.maxLines, textAutoResize: n.textAutoResize, textTruncation: n.textTruncation, rangeAt: n.rangeFills ? 1 : 0, cornerRadius: n.cornerRadius, counterAxisAlignItems: n.counterAxisAlignItems, primaryAxisAlignItems: n.primaryAxisAlignItems, layoutSizingHorizontal: n.layoutSizingHorizontal, counterAxisSizingMode: n.counterAxisSizingMode, characters: n.characters, fontSize: n.fontSize, fontName: n.fontName, textStyle: n.textStyleId ? (() => { const st = benv.log.styles.find((x) => x.id === n.textStyleId); return st && { size: st.fontSize, family: st.fontName.family, style: st.fontName.style, lineHeight: st.lineHeight, textCase: st.textCase }; })() : null, children: (n.children ?? []).map(ser) });
    fs.writeFileSync(path.join(out, 'figma-ts-specimen.json'), JSON.stringify(ser(benv.log.pages[0]).children[0]));
    await tell({ type: 'built', result: bt.result });
    await page.waitForTimeout(200);
    await shot('ts-done');
  }
  {
    // A second website type system: Replace takes the old one's place, Keep both sits beside it.
    const renv = fakeFigma([...base]);
    await startPlugin(renv, code);
    // The old one has a Mono too, so a leftover style can be seen going.
    const oldWithMono = JSON.parse(JSON.stringify(tb.payload));
    oldWithMono.site.host = 'Old Pair · Website';
    await run(renv, { type: 'build', payload: oldWithMono, choices: [], opts: tb.opts });
    const before = renv.log.styles.length;
    const newOne = JSON.parse(JSON.stringify(tb.payload));
    newOne.styles = newOne.styles.filter((x) => x.group !== 'Code');
    // You are on the old style guide page: Figma cannot remove the page you are on.
    renv.figma.currentPage = renv.log.pages[0];
    await run(renv, { type: 'build', payload: newOne, choices: [], opts: { ...tb.opts, prefix: 'Website', replace: 'Old Pair · Website' } });
    const left = (await renv.figma.getLocalTextStylesAsync()).map((x) => x.name);
    check('Replace it: one style guide page, the old variables gone, styles updated in place, leftovers removed', renv.log.pages.length === 1 && renv.log.pages[0].name === `Typography · ${newOne.site.host}` && (renv.log.removedCollections ?? []).includes('Typography · Old Pair · Website') && !left.some((n) => /Code/.test(n)) && left.length === newOne.styles.length && before === 13, `${renv.log.pages.map((x) => x.name)} | ${left.length} styles | ${renv.log.removedCollections}`);
    const kenv = fakeFigma([...base]);
    await startPlugin(kenv, code);
    await run(kenv, { type: 'build', payload: oldWithMono, choices: [], opts: tb.opts });
    await run(kenv, { type: 'build', payload: tb.payload, choices: [], opts: { ...tb.opts, prefix: 'Website 2' } });
    const all = (await kenv.figma.getLocalTextStylesAsync()).map((x) => x.name);
    check('Keep both: two pages, two sets of styles in their own folders', kenv.log.pages.length === 2 && all.filter((n) => n.startsWith('Website/')).length === 13 && all.filter((n) => n.startsWith('Website 2/')).length === 13, `${kenv.log.pages.map((x) => x.name).join(' | ')} | ${all.length}`);
  }
  check('the type system lands in Figma: every style, modes and a style guide page', bt?.result.styles === 13 && bt.result.modes === 3 && !!bt.result.page && names.includes('Website/Headings/Heading 1') && names.includes('Website/Code/Code') && / · Website$/.test(tb.payload.site.host), `${bt?.result.styles} ${bt?.result.modes} ${names.slice(0, 4).join(' | ')}`);
  // Then a phone version of the same fonts: it is added next to the website one, not over it.
  const phone = { ...tb.payload, site: { ...tb.payload.site, host: tb.payload.site.host.replace(/Website$/, 'Phone'), title: tb.payload.site.host.replace(/Website$/, 'Phone') } };
  await run(benv, { type: 'build', payload: phone, choices: [], opts: { ...tb.opts, prefix: 'Phone', screens: false, replace: undefined } });
  const after = benv.log.styles.map((x) => x.name);
  check('a phone type system sits next to the website one, nothing replaced', after.includes('Website/Headings/Heading 1') && after.includes('Phone/Headings/Heading 1') && after.filter((n) => n.startsWith('Website/')).length === 13 && benv.log.pages.length === 2, `${after.length} styles, ${benv.log.pages.length} pages`);
  const [sites] = (await run(benv, { type: 'ts-sites' })).filter((m) => m.type === 'ts-sites');
  check('the file reports both type systems', sites?.list.some((x) => / · Website$/.test(x)) && sites.list.some((x) => / · Phone$/.test(x)), JSON.stringify(sites?.list));
}
check('window has no script errors', errors.filter((e) => !/net::ERR|Failed to load resource|focus-without-user-activation/.test(e)).length === 0, errors.join(' | ').slice(0, 300));
await browser.close();

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
