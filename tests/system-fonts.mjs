// Fonts built into the computer (SF Pro on a Mac) are matched from pictures.
// Pretends to be a Mac, so the system font (system-ui) stands in for SF Pro.
//
//   npm run build:test && node tests/system-fonts.mjs
import { createRequire } from 'node:module';
import { execSync, spawn } from 'node:child_process';
import { mkdtemp, writeFile } from 'node:fs/promises';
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
const out = path.join(root, 'tests/output');
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};
// The system font here is a font that is not in Google Fonts (DejaVu Sans), as SF Pro is not.
const conf = path.join(await mkdtemp(path.join(tmpdir(), 'ffp-fc-')), 'fonts.conf');
await writeFile(conf, `<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "fonts.dtd"><fontconfig><include ignore_missing="yes">/etc/fonts/fonts.conf</include><match target="pattern"><test name="family"><string>sans-serif</string></test><edit name="family" mode="prepend_first" binding="strong"><string>DejaVu Sans</string></edit></match></fontconfig>`);
const ctx = await chromium.launchPersistentContext(await mkdtemp(path.join(tmpdir(), 'ffp-sys-')), {
  channel: 'chromium',
  headless: true,
  viewport: { width: 1280, height: 860 },
  userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  env: { ...process.env, FONTCONFIG_FILE: conf },
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
});
try {
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent('serviceworker');
  const extId = sw.url().split('/')[2];
  // A Finder-like window title and sidebar, in the system font.
  const page = await ctx.newPage();
  await page.setContent(`<body style="margin:0;background:#fff"><div id="shot" style="padding:24px 32px;font:400 30px -apple-system, system-ui;color:#1d1d1f;width:760px">Recents Applications Desktop Documents Downloads</div></body>`);
  const shotPath = path.join(out, 'system-font.png');
  await page.locator('#shot').screenshot({ path: shotPath });
  const panel = await ctx.newPage();
  await panel.goto(`chrome-extension://${extId}/sidepanel.html`);
  await panel.locator('.tabs button', { hasText: 'Image' }).click();
  await panel.setInputFiles('input[aria-label="Upload an image"]', shotPath);
  await panel.waitForSelector('.ipic canvas', { timeout: 10000 });
  await panel.waitForFunction(() => document.querySelector('.ocrline') || document.querySelector('#allfonts:not([hidden])'), null, { timeout: 90000 }).catch(() => {});
  if (await panel.locator('button', { hasText: 'Find the fonts' }).count()) await panel.locator('button', { hasText: 'Find the fonts' }).click();
  await panel.waitForFunction(() => /Built into|%/.test(document.querySelector('.iresults, #allfonts')?.textContent ?? ''), null, { timeout: 90000 }).catch(() => {});
  await panel.waitForTimeout(1500);
  const text = await panel.evaluate(() => (document.querySelector('.iresults') ?? document.querySelector('#allfonts'))?.textContent ?? '');
  const names = await panel.evaluate(() => [...document.querySelectorAll('.iresults .nmrow, #allfonts .nmrow')].map((b) => b.querySelector('b').textContent + ' ' + (b.querySelector('.pct')?.textContent ?? '')));
  check('a picture in the computer\'s own font is matched to SF Pro first', /^SF Pro/.test(names[0] ?? ''), names.slice(0, 4).join(', '));
  check('it says SF Pro comes with macOS and is free from Apple', /SF Pro comes with macOS/.test(text) && /Free from Apple/.test(text), text.slice(0, 160));
  await panel.screenshot({ path: path.join(out, 'panel-system-font.png'), fullPage: true });
} finally {
  await ctx.close();
}
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
