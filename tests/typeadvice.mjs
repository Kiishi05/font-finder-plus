// Type system advice is right for the industry: wrong looks are flagged, and nothing the
// plugin suggests is then flagged itself. Run: node tests/typeadvice.mjs
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { build } = require('esbuild');
const out = path.join(root, 'node_modules/.cache/typeadvice.mjs');
await build({ stdin: { contents: "export * from './figma-plugin/src/typesystem.ts';", resolveDir: root, loader: 'ts' }, outfile: out, bundle: true, format: 'esm', platform: 'node', logLevel: 'silent', loader: { '.json': 'json' } });
const m = await import(`${out}?t=${Date.now()}`);
let pass = 0, fail = 0;
const check = (name, ok, detail = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); };
const advise = (heading, body, industry) => m.adviseType({ heading, body, code: null, platform: 'web', industry }, () => true);
const flags = (a, fam) => a.some((x) => x.tone === 'warn' && x.title.startsWith(`${fam} may not suit`));

const styles = { 'Playfair Display': 'elegant', 'Instrument Serif': 'elegant', Lora: 'book', 'Roboto Slab': 'slab', Inter: 'grotesk', Poppins: 'geometric', 'Open Sans': 'humanist', Nunito: 'rounded', 'Bebas Neue': 'condensed', 'JetBrains Mono': 'mono', 'Great Vibes': 'script', Lobster: 'script', 'Press Start 2P': 'chunky', Cinzel: 'elegant' };
for (const [f, st] of Object.entries(styles)) check(`${f} looks ${st}`, m.styleOf(f) === st, m.styleOf(f));

for (const [k, ind] of Object.entries(m.INDUSTRIES)) {
  const own = [...ind.heading, ...ind.body].filter((f) => (ind.off ?? []).includes(m.styleOf(f)));
  check(`${ind.label}: its own suggestions fit`, own.length === 0, own.join(', '));
}
const wrong = [['Playfair Display', 'Inter', 'kids'], ['Instrument Serif', 'Inter', 'kids'], ['Fredoka', 'Inter', 'finance'], ['Great Vibes', 'Inter', 'legal'], ['Bebas Neue', 'Inter', 'luxury'], ['Cinzel', 'Inter', 'crypto'], ['Press Start 2P', 'Inter', 'finance'], ['Nunito', 'Inter', 'construction']];
for (const [h, b, ind] of wrong) {
  const a = advise(h, b, ind);
  const w = a.find((x) => x.title.startsWith(`${h} may not suit`));
  check(`${h} is flagged for ${ind}`, flags(a, h), a.map((x) => x.title).join(' | '));
  check(`  and its swaps fit ${ind}`, !!w?.swaps?.length && w.swaps.every((s) => !(m.INDUSTRIES[ind].off ?? []).includes(m.styleOf(s.family))), w?.swaps?.map((s) => s.family).join(', '));
}
const right = [['Baloo 2', 'Nunito', 'kids'], ['Bodoni Moda', 'Jost', 'fashion'], ['Inter', 'Inter', 'finance'], ['Instrument Serif', 'Inter', 'art'], ['Space Grotesk', 'Inter', 'crypto'], ['Oswald', 'Barlow', 'sports'], ['Press Start 2P', 'Inter', 'games']];
for (const [h, b, ind] of right) {
  const a = advise(h, b, ind);
  check(`${h} + ${b} suits ${ind}`, !a.some((x) => x.tone === 'warn'), a.filter((x) => x.tone === 'warn').map((x) => x.title).join(' | '));
}
check('one-weight display serif gets no "thin" note', !advise('Instrument Serif', 'Inter', 'art').some((x) => /thin/i.test(x.title)));
check('labels keep AI and Web3', advise('Inter', 'Inter', 'ai').some((x) => x.title === 'Suits AI products') && advise('Space Grotesk', 'Inter', 'crypto').some((x) => x.title === 'Suits crypto and Web3'));
// "Almost the same" names both fonts, and only when their letters really match.
{
  const a = m.adviseType({ heading: 'Bricolage Grotesque', body: 'Geist', code: 'Geist Mono', platform: 'web', industry: 'kids' }, () => true);
  check('Bricolage Grotesque and Geist are not called almost the same', !a.some((x) => /almost the same/.test(x.title)), a.map((x) => x.title).join(' | '));
  check('no advice suggests a font already picked', a.every((x) => !(x.swaps ?? []).some((w) => ['Bricolage Grotesque', 'Geist', 'Geist Mono'].includes(w.family))));
  check('one heading note for kids, not two', a.filter((x) => (x.swaps ?? []).some((w) => w.role === 'heading')).length === 1);
  const r = advise('Roboto', 'Inter', 'tech');
  const w = r.find((x) => /almost the same/.test(x.title));
  check('Roboto and Inter are flagged, naming both', w?.title === 'Roboto and Inter look almost the same', r.map((x) => x.title).join(' | '));
  check('  and the swaps are not more of the same', !!w?.swaps?.length && w.swaps.every((s) => !['Roboto', 'Inter'].includes(s.family) && m.styleOf(s.family) !== 'grotesk'), w?.swaps?.map((s) => s.family).join(', '));
  // Two serifs: the headings offered are display serifs made for big sizes, never a body sans.
  for (const [h, b] of [['Newsreader', 'Source Serif 4'], ['Lora', 'Merriweather'], ['EB Garamond', 'Libre Baskerville']]) {
    const x = advise(h, b, 'other').find((y) => / are both | almost the same/.test(y.title));
    check(`${h} + ${b}: swaps are display serifs`, !x || (!!x.swaps?.length && x.swaps.every((s) => ['Playfair Display', 'DM Serif Display', 'Instrument Serif', 'Fraunces', 'Young Serif', 'Gloock', 'Bodoni Moda', 'Abril Fatface'].includes(s.family))), x ? x.swaps?.map((s) => s.family).join(', ') : 'no advice');
  }
  // Two sans serifs: the fonts offered for more contrast are never another sans.
  for (const [h, b, ind] of [['Instrument Sans', 'Inter', 'other'], ['Instrument Sans', 'Inter', 'tech'], ['Bricolage Grotesque', 'Geist', 'other'], ['Roboto', 'Inter', 'finance']]) {
    const x = advise(h, b, ind).find((y) => /sans serif/.test(y.title) || /almost the same/.test(y.title));
    check(`${h} + ${b} (${ind}): swaps are serif or display, not sans`, !!x?.swaps?.length && x.swaps.every((s) => ['serif', 'display'].includes(m.kindOf(s.family))), x?.swaps?.map((s) => `${s.family}:${m.kindOf(s.family)}`).join(', '));
  }
}
console.log(`\n${pass}/${pass + fail} checks passed`);
process.exit(fail ? 1 : 0);
