/* Dumps the value of every CSS custom property a palette ends up with, so a refactor of the stylesheets can be
 * proved to change nothing: dump before, dump after, compare.
 *
 *   npm run build && PW_CHROME=/path/to/chrome node scripts/css-vars.mjs <out.json> [palette,palette,...]
 *   node scripts/css-vars.mjs --compare <before.json> <after.json>
 *
 * Values are compared with whitespace collapsed. A property that exists in only one file is reported too
 * (adding new --tk-* tokens is expected; losing or changing an old one is not).
 *
 * Scope: it reads each property from the document root only. A property declared or overridden on a descendant
 * selector (a card, a dialog) is not seen, so it proves the palette tables unchanged, not every component.
 */
import fs from 'node:fs';
import { chromium } from 'playwright';
import { agents, mockScript, serve } from './ui-smoke.mjs';

const norm = (v) => v.replace(/\s+/g, ' ').trim();

if (process.argv[2] === '--compare') {
  const a = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
  const b = JSON.parse(fs.readFileSync(process.argv[4], 'utf8'));
  let changed = 0;
  let added = 0;
  for (const palette of Object.keys(a)) {
    for (const [name, value] of Object.entries(a[palette])) {
      if (!(name in b[palette])) { console.log(`${palette}: ${name} was removed (was: ${value})`); changed++; }
      else if (norm(b[palette][name]) !== norm(value)) { console.log(`${palette}: ${name}\n    before: ${value}\n    after:  ${b[palette][name]}`); changed++; }
    }
    for (const name of Object.keys(b[palette])) if (!(name in a[palette])) added++;
  }
  console.log(changed ? `${changed} custom properties changed` : `no custom property changed (${added} new)`);
  process.exit(changed ? 1 : 0);
}

const out = process.argv[2];
if (!out) throw new Error('usage: node scripts/css-vars.mjs <out.json> [palette,...]');
const PALETTES = (process.argv[3] || 'hermes,hermes-black,hermes-light').split(',');
const DARK = new Set(['hermes', 'hermes-black']);
const srv = await serve();
const url = `http://127.0.0.1:${srv.address().port}/`;
const browser = await chromium.launch(process.env.PW_CHROME ? { executablePath: process.env.PW_CHROME } : {});
const result = {};
for (const palette of PALETTES) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.addInitScript(mockScript(agents));
  await page.addInitScript(([p, dark]) => { try { localStorage.setItem('ezcli.v2', JSON.stringify({ palette: p, theme: dark ? 'dark' : 'light', hermesLook: true })); } catch { /* no storage */ } }, [palette, DARK.has(palette)]);
  await page.goto(url);
  await page.waitForTimeout(700);
  result[palette] = await page.evaluate(() => {
    const names = new Set();
    const walk = (rules) => {
      for (const r of rules) {
        if (r.style) for (const n of r.style) if (n.startsWith('--')) names.add(n);
        if (r.cssRules) walk(r.cssRules);
      }
    };
    for (const sheet of document.styleSheets) { try { walk(sheet.cssRules); } catch { /* cross-origin sheet */ } }
    const cs = getComputedStyle(document.documentElement);
    // A value that passed through var() is printed as written (a color-mix() stays a color-mix()), so a colour is
    // compared as the colour it resolves to. Probe: use the property as `color` under two parents; a colour gives
    // the same answer under both, anything else (a shadow, a font) falls back to the inherited colour and differs.
    const probe = (n, parentColor) => {
      const outer = document.createElement('div');
      outer.style.color = parentColor;
      const inner = document.createElement('span');
      inner.style.color = `var(${n})`;
      outer.append(inner);
      document.body.append(outer);
      const c = getComputedStyle(inner).color;
      outer.remove();
      return c;
    };
    // color-mix() and rgba() print differently for the same colour, so a colour is reduced to its 8-bit pixel.
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    const pixel = (c) => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1); return `rgba(${ctx.getImageData(0, 0, 1, 1).data.join(', ')})`; };
    const values = {};
    for (const n of [...names].sort()) {
      const a = probe(n, 'rgb(1, 2, 3)');
      values[n] = a === probe(n, 'rgb(4, 5, 6)') ? pixel(a) : cs.getPropertyValue(n);
    }
    return values;
  });
  await page.close();
}
await browser.close();
srv.close();
fs.writeFileSync(out, JSON.stringify(result, null, 1));
console.log(`saved ${PALETTES.map((p) => `${p}: ${Object.keys(result[p]).length}`).join(', ')} custom properties to ${out}`);
