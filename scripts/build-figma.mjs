// Builds the Figma plugin into figma-plugin/dist (code.js and ui.html with its script inlined).
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'figma-plugin');
const out = path.join(dir, 'dist');
fs.mkdirSync(out, { recursive: true });
// Google Fonts family names (to tell a missing Google font from a paid one), from the bundled catalogue.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'src/shared/data/gf-catalog.json'), 'utf8'));
fs.mkdirSync(path.join(dir, 'src/gen'), { recursive: true });
fs.writeFileSync(path.join(dir, 'src/gen/google-names.json'), JSON.stringify(Object.keys(catalog.families)));

await build({ entryPoints: [path.join(dir, 'src/code.ts')], outfile: path.join(out, 'code.js'), bundle: true, format: 'iife', target: 'es2017', minify: true, logLevel: 'warning' });
const ui = await build({ entryPoints: [path.join(dir, 'src/ui.ts')], bundle: true, format: 'iife', target: 'es2017', minify: true, write: false, logLevel: 'warning', logOverride: { 'empty-import-meta': 'silent' } });
const js = ui.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
// Geist and Geist Mono (SIL Open Font License), inlined: the plugin window makes no network requests.
const face = (family, file, range) => `@font-face { font-family: '${family}'; src: url(data:font/woff2;base64,${fs.readFileSync(path.join(root, 'public/fonts', file)).toString('base64')}) format('woff2'); font-weight: 100 900; font-display: block;${range ? ` unicode-range: ${range};` : ''} }`;
const fonts = [face('FFP Geist', 'Geist.woff2'), face('FFP Geist Mono', 'GeistMono.woff2')].join('\n');
// Fonts in a picture: the text reader (Tesseract, English) and the letter matcher, with their data,
// inlined as inert blocks that the window turns into files only when a picture is read.
const nm = (f) => path.join(root, 'node_modules', f);
const matchWorker = await build({ entryPoints: [path.join(root, 'src/workers/match.worker.ts')], bundle: true, format: 'iife', platform: 'browser', target: 'es2020', minify: true, write: false, logLevel: 'error' });
const asText = (id, text) => `<script type="text/plain" id="${id}">${text.replace(/<\/script/gi, '<\\/script')}</script>`;
const asBytes = (id, file) => `<script type="application/octet-stream" id="${id}">${fs.readFileSync(file).toString('base64')}</script>`;
const assets = [
  asText('ffp-ocr-worker', fs.readFileSync(nm('tesseract.js/dist/worker.min.js'), 'utf8')),
  asText('ffp-ocr-core', fs.readFileSync(nm('tesseract.js-core/tesseract-core-simd-lstm.wasm.js'), 'utf8')),
  asBytes('ffp-ocr-lang', nm('@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz')),
  asBytes('ffp-glyph-index', path.join(root, 'public/data/glyph-index.bin.gz')),
  asBytes('ffp-fontshare-index', path.join(root, 'public/data/fontshare-index.bin.gz')),
  asText('ffp-match-worker', matchWorker.outputFiles[0].text),
].join('\n');
const html = fs.readFileSync(path.join(dir, 'src/ui.html'), 'utf8').replace('/*__FONTS__*/', () => fonts).replace('/*__UI_JS__*/', () => js).replace('</body>', () => `${assets}\n</body>`);
fs.writeFileSync(path.join(out, 'ui.html'), html);
console.log(`Built figma-plugin/dist (code.js ${(fs.statSync(path.join(out, 'code.js')).size / 1024).toFixed(1)} KB, ui.html ${(html.length / 1024).toFixed(1)} KB)`);
