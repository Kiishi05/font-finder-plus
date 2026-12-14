// Speed checks for Select an area: the overlay appears at once from the dock, dragging
// stays light, and the picture is taken and opened quickly.
//
//   npm run build:test && node tests/speed.mjs
import { createRequire } from 'node:module';
import { execSync, spawn } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {
  ({ chromium } = require(path.join(execSync('npm root -g').toString().trim(), 'playwright')));
}
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ext = path.join(root, 'dist-test');
const PORT = 8771;
const server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: path.join(root, 'tests/fixtures'), stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 800));

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};

const ctx = await chromium.launchPersistentContext(await mkdtemp(path.join(tmpdir(), 'ffp-speed-')), {
  channel: 'chromium',
  headless: true,
  viewport: { width: 1280, height: 860 },
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
});
try {
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent('serviceworker');
  const extId = new URL(sw.url()).host;
  const page = await ctx.newPage();
  await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  const tabId = await sw.evaluate(async (url) => (await chrome.tabs.query({ url }))[0].id, `http://127.0.0.1:${PORT}/index.html`);
  await sw.evaluate(async (id) => {
    await chrome.scripting.executeScript({ target: { tabId: id }, files: ['content.js'] });
    await chrome.tabs.sendMessage(id, { type: 'ffp:inspect', on: true });
  }, tabId);
  await page.waitForTimeout(400);

  // 1. The dock's Select an area: the overlay shows at once, without waiting for the side panel.
  const t0 = Date.now();
  await page.evaluate(() => document.getElementById('ffp-root').shadowRoot.querySelector('.db[data-dock="area"]').click());
  await page.waitForSelector('#ffp-select', { timeout: 3000 }).catch(() => {});
  const overlayMs = Date.now() - t0;
  check('the dock starts the selection at once (under 150ms)', overlayMs < 150, `${overlayMs}ms`);
  const dockHidden = await page.evaluate(() => document.getElementById('ffp-root').style.visibility === 'hidden');
  check('the dock is hidden while selecting', dockHidden);

  // 2. Dragging: each move only asks for one paint a frame.
  const cost = await page.evaluate(() => {
    const c = document.getElementById('ffp-select');
    c.dispatchEvent(new PointerEvent('pointerdown', { clientX: 10, clientY: 10, button: 0, bubbles: true }));
    const t = performance.now();
    for (let i = 0; i < 200; i++) c.dispatchEvent(new PointerEvent('pointermove', { clientX: 20 + i, clientY: 20 + i, bubbles: true }));
    return performance.now() - t;
  });
  check('200 drag moves cost under 20ms in total', cost < 20, `${cost.toFixed(2)}ms`);
  // Let go of that test drag without picking anything, then drag for real over the heading.
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  // A side panel already showing (in real use the dock opens it while you drag).
  const panel = await ctx.newPage();
  panel.on('pageerror', (e) => console.log('  [panel error]', e.message));
  await panel.goto(`chrome-extension://${extId}/sidepanel.html?tab=${tabId}`);
  await panel.waitForTimeout(800);
  await page.bringToFront();
  await page.evaluate(() => document.getElementById('ffp-root').shadowRoot.querySelector('.db[data-dock="area"]').click());
  await page.waitForSelector('#ffp-select', { timeout: 3000 });
  const hb = await page.locator('h1').boundingBox();
  await page.mouse.move(hb.x - 4, hb.y - 4);
  await page.mouse.down();
  await page.mouse.move(hb.x + hb.width * 0.6, hb.y + hb.height * 0.5, { steps: 20 });
  // Note the moment the picture reaches the extension (the side panel may take it straight away).
  await sw.evaluate(() => {
    self.__pend = null;
    chrome.storage.onChanged.addListener((c, area) => {
      if (area === 'session' && c['identify:pending']?.newValue && !self.__pend) self.__pend = { at: Date.now(), v: c['identify:pending'].newValue };
    });
  });
  let prof = null;
  if (process.env.PROF) { prof = await panel.context().newCDPSession(panel); await prof.send('Profiler.enable'); await prof.send('Profiler.setSamplingInterval', { interval: 500 }); await prof.send('Profiler.start'); }
  const up = await sw.evaluate(() => Date.now());
  await page.mouse.up();
  // 3. The picture is taken the moment you let go and handed to the Image tab.
  let got = null;
  for (let i = 0; i < 120 && !got; i++) {
    got = await sw.evaluate(() => self.__pend);
    if (!got) await new Promise((r) => setTimeout(r, 25));
  }
  const pending = got?.v ?? null;
  const shotMs = got ? got.at - up : -1;
  check('the area is taken in under 600ms after letting go', !!pending?.shot && shotMs >= 0 && shotMs < 600, `${shotMs}ms`);
  check('the overlay is gone and the dock is back', await page.evaluate(() => !document.getElementById('ffp-select') && document.getElementById('ffp-root').style.visibility !== 'hidden'));
  check('the fonts of the real text in the area come with it', /Fraunces/.test(JSON.stringify(pending?.inside ?? null)), JSON.stringify(pending?.inside?.fonts?.map((f) => f.name) ?? null));

  // 4. The Image tab opens that picture quickly.
  // Poll by asking the page directly: Playwright's own wait polls on animation frames, which a
  // background panel page in the test browser runs late, so it would time the test, not the panel.
  for (let i = 0; i < 320; i++) {
    const t0 = Date.now(); const st = await panel.evaluate(() => [!!document.querySelector('.ipic canvas'), document.querySelector('.tabs [aria-selected=true], [role=tab][aria-selected=true]')?.textContent, document.body.innerText.slice(0, 80).replace(/\s+/g, ' ')]);
    if (process.env.TRACE) console.log(Date.now() - up, Date.now() - t0, JSON.stringify(st));
    if (st[0]) break;
    await new Promise((r) => setTimeout(r, 25));
  }
  const openMs = (await sw.evaluate(() => Date.now())) - up;
  if (prof) { const { profile } = await prof.send('Profiler.stop'); (await import("node:fs")).writeFileSync(process.env.PROF, JSON.stringify(profile)); }
  const size = await panel.evaluate(() => { const c = document.querySelector('.ipic canvas'); return c ? [c.width, c.height] : null; });
  check('the Image tab shows the area in under 1.5 seconds of letting go', !!size && openMs < 1500, `${openMs}ms, ${JSON.stringify(size)}`);
  await panel.waitForSelector('.iexact', { timeout: 5000 }).catch(() => {});
  const bodyText = await panel.locator('body').innerText();
  check('the Image tab lists the real fonts in the area', /Fonts in this area/i.test(bodyText) && /Fraunces/.test(bodyText), bodyText.replace(/\s+/g, ' ').slice(0, 120));
} finally {
  await ctx.close();
  server.kill();
}
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
