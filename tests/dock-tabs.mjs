// The dock belongs to its tab: it follows new pages in that tab, is there when you
// come back, and never starts by itself in other tabs.
//
//   npm run build:test && node tests/dock-tabs.mjs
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
const PORT = 8773;
const server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: path.join(root, 'tests/fixtures'), stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 800));

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};
const ctx = await chromium.launchPersistentContext(await mkdtemp(path.join(tmpdir(), 'ffp-tabs-')), {
  channel: 'chromium',
  headless: true,
  viewport: { width: 1280, height: 860 },
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
});
const dockUp = (p) => p.evaluate(() => {
  const h = document.getElementById('ffp-root');
  const d = h?.shadowRoot?.querySelector('.dock');
  return !!(h && !h.hidden && h.style.visibility !== 'hidden' && d && !d.hidden);
}).catch(() => false);
const waitDock = async (p, want, ms = 4000) => {
  const t = Date.now();
  while (Date.now() - t < ms) {
    if ((await dockUp(p)) === want) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return (await dockUp(p)) === want;
};
try {
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent('serviceworker');
  const url = (f) => `http://127.0.0.1:${PORT}/${f}`;
  const a = await ctx.newPage();
  await a.goto(url('index.html'), { waitUntil: 'networkidle' });
  const tabA = await sw.evaluate(async (u) => (await chrome.tabs.query({ url: u }))[0].id, url('index.html'));
  // Turn it on in tab A, as the icon does.
  await sw.evaluate(async (id) => {
    await chrome.scripting.executeScript({ target: { tabId: id }, files: ['content.js'] });
    await chrome.tabs.sendMessage(id, { type: 'ffp:inspect', on: true });
  }, tabA);
  check('the dock shows in the tab you turned it on in', await waitDock(a, true));

  // Another tab: no dock there.
  const b = await ctx.newPage();
  await b.goto(url('page2.html'), { waitUntil: 'networkidle' });
  await b.bringToFront();
  await new Promise((r) => setTimeout(r, 1500));
  check('it does not start by itself in another tab', !(await dockUp(b)));
  await b.goto(url('index.html'), { waitUntil: 'networkidle' });
  await new Promise((r) => setTimeout(r, 1200));
  check('nor on new pages in that other tab', !(await dockUp(b)));

  // Back to tab A: still there.
  await a.bringToFront();
  check('going back to its tab, the dock is still there', await waitDock(a, true));
  // A new page in tab A: the dock follows.
  await a.goto(url('page2.html'), { waitUntil: 'networkidle' });
  check('it follows you to a new page in its tab', await waitDock(a, true, 6000));

  // Turned off with the dock's X: stays off on new pages in that tab.
  await a.evaluate(() => document.getElementById('ffp-root').shadowRoot.querySelector('.db[data-dock="off"]').click());
  await a.goto(url('index.html'), { waitUntil: 'networkidle' });
  await new Promise((r) => setTimeout(r, 1500));
  check('turned off, it stays off on the next page in that tab', !(await dockUp(a)));
} finally {
  await ctx.close();
  server.kill();
}
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
