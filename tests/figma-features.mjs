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
check('a plan with one mode still builds, and says why modes were skipped', one?.result.modes === 0 && /one mode/.test(one.result.modesNote) && oenv.log.styles.length === sp.styles.length, one?.result.modesNote);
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
const [texted] = (await run(penv, { type: 'pic-text', width: 800, lines: [{ text: 'Notes on slow', family: 'Fraunces', bold: false, size: 40, x: 10, y: 20 }] })).filter((m) => m.type === 'pic-texted');
check('Copy as editable text makes text layers next to the image', texted?.result.layers === 1 && penv.figma.currentPage.selection[0]?.name === 'Text from cafe-poster.png' && penv.figma.currentPage.selection[0].children[0].fontSize === 20 && penv.figma.currentPage.selection[0].x === 100 + 400 + 40);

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
const shot = (name) => page.screenshot({ path: path.join(out, `figma-ui-${name}.png`) });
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
check('results: counts, paid with swap, not sure and fine to use', /2 fonts need a licence/.test(lt) && (await frame.locator('.tiles.four div').count()) === 4 && /Recoleta/.test(lt) && /Not sure/.test(lt) && /Brand Sans/.test(lt) && /Fine to use/.test(lt) && /Swap 2 commercial fonts/.test(lt), lt.slice(0, 300));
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
await frame.locator('.card.fg [data-dd]').first().click();
const menu = await frame.locator('.menu').innerText().catch(() => '');
check('the font in the picture is among the closest matches', fams.some((f) => /Fraunces/.test(f)) || /Fraunces/.test(menu), `${fams.join(', ')} | ${menu.replace(/\s+/g, ' ')}`);
await shot('pic-menu');
await frame.locator('.menu [data-pick]').first().click();
check('each font has a crop of its line and Make text styles', (await frame.locator('.card.fg img.crop').count()) === fams.length && /Make \d text style/.test(await frame.locator('#picstyles').innerText()));
await shot('pic-results');
await frame.click('#picstyles');
const ps = (await sent()).find((m) => m.type === 'pic-styles');
check('Make text styles sends Picture styles', ps?.styles.length === fams.length && ps.styles.every((s) => /^Picture \//.test(s.name) && s.size > 10), JSON.stringify(ps?.styles));
await tell({ type: 'pic-styled', result: { styles: fams.length, names: ps.styles.map((s) => s.name) } });
await frame.waitForSelector('.donecard');
check('done says which styles are in the file', /text style/.test(await text()) && /Picture \//.test(await text()));
await shot('pic-done');
check('window has no script errors', errors.filter((e) => !/net::ERR|Failed to load resource|focus-without-user-activation/.test(e)).length === 0, errors.join(' | ').slice(0, 300));
await browser.close();

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
