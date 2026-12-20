/* Finds CSS rules that cannot match anything in the app, so legacy stylesheets can shrink without changing a pixel.
 *
 *   node scripts/css-dead.mjs                 print a count per file
 *   node scripts/css-dead.mjs --list [file]   list the dead rules (of one file)
 *   node scripts/css-dead.mjs --write         delete them from src/styles/*.css
 *
 * A selector is dead when either
 *   - it needs an attribute value the app can never set (a palette other than the three looks, any layout but calm), or
 *   - it names a class or id that appears nowhere in index.html or src/**\/*.ts (nothing can ever give an element that name).
 * A rule is dead when every selector in its list is dead. Class names built from pieces in code ('rail-' + x) would be
 * missed by the second test, so a name also counts as used when a quoted string in the code is a prefix of it, or ends
 * with a dash or underscore and the name starts with it. Pseudo-classes and pseudo-elements are ignored.
 * Always follow a --write with the proofs: scripts/ui-smoke.mjs, scripts/contrast.mjs and scripts/shots-diff.mjs. */
import fs from 'node:fs';
import path from 'node:path';
import postcss from 'postcss';

const ROOT = path.resolve(import.meta.dirname, '..');
const STYLES = path.join(ROOT, 'src/styles');

const walk = (dir, out = []) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(ts|html)$/.test(e.name) && !/\.test\.ts$/.test(e.name)) out.push(p);
  }
  return out;
};
// libraries add classes of their own (xterm): their files count as code too
const vendor = (dir, out = []) => {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) vendor(p, out);
    else if (/\.(js|mjs)$/.test(e.name) && !/\.map$/.test(e.name)) out.push(p);
  }
  return out;
};
const sources = [path.join(ROOT, 'index.html'), ...walk(path.join(ROOT, 'src')), ...vendor(path.join(ROOT, 'public/vendor')), ...vendor(path.join(ROOT, 'node_modules/@xterm'))];
const code = sources.map((f) => fs.readFileSync(f, 'utf8')).join('\n');
// every word-ish token in the code (class names are written as plain words, with dashes)
const words = new Set(code.match(/[A-Za-z_][\w-]*/g));
// string pieces that end in - or _ : the front half of a class name built at run time
const stems = [...new Set([...code.matchAll(/['"`]([a-z][\w-]*[-_])['"`$]/g)].map((m) => m[1]))];
const known = (name) => words.has(name) || stems.some((s) => name.startsWith(s));

const LOOKS = new Set(['hermes', 'hermes-black', 'hermes-light']);
const deadSelector = (sel) => {
  // names and attributes inside :not(...) :is(...) :where(...) :has(...) are alternatives or exclusions, not requirements:
  // only the plain compound parts say what an element must be
  const plain = sel.replace(/:(not|is|where|has)\((?:[^()]|\([^()]*\))*\)/g, '');
  for (const m of plain.matchAll(/\[data-palette(\^|=)'([^']*)'\]/g)) {
    if (m[1] === '=' && !LOOKS.has(m[2])) return 'palette ' + m[2];
    if (m[1] === '^' && !m[2].startsWith('hermes') && !'hermes'.startsWith(m[2])) return 'palette ' + m[2];
  }
  for (const m of plain.matchAll(/\[data-layout='([^']*)'\]/g)) if (m[1] !== 'calm') return 'layout ' + m[1];
  for (const m of plain.matchAll(/([.#])(-?[A-Za-z_][\w-]*)/g)) if (!known(m[2])) return (m[1] === '.' ? 'class ' : 'id ') + m[2];
  return null;
};

const files = fs.readdirSync(STYLES).filter((f) => f.endsWith('.css')).sort();
const args = process.argv.slice(2);
const list = args.includes('--list');
const write = args.includes('--write');
const only = args.find((a) => a.endsWith('.css'));
let total = 0;
let totalDead = 0;
for (const f of files) {
  if (only && f !== only) continue;
  const file = path.join(STYLES, f);
  const root = postcss.parse(fs.readFileSync(file, 'utf8'), { from: file });
  let rules = 0;
  const dead = [];
  root.walkRules((r) => {
    if (r.parent && r.parent.type === 'atrule' && /keyframes$/.test(r.parent.name)) return;
    rules++;
    const sels = r.selectors || [];
    const why = sels.map(deadSelector);
    if (sels.length && why.every(Boolean)) dead.push({ r, why: why[0] });
  });
  total += rules;
  totalDead += dead.length;
  console.log(`${f.padEnd(20)} ${String(dead.length).padStart(4)} dead of ${String(rules).padStart(4)} rules`);
  if (list) for (const d of dead) console.log(`    ${d.why.padEnd(28)} ${d.r.selector.replace(/\s+/g, ' ').slice(0, 110)}`);
  if (write && dead.length) {
    for (const d of dead) d.r.remove();
    // an @media / @supports / @container left empty goes too
    root.walkAtRules((a) => { if (a.nodes && a.nodes.length === 0 && !/keyframes$|font-face/.test(a.name)) a.remove(); });
    fs.writeFileSync(file, root.toString());
  }
}
console.log(`${String(totalDead).padStart(24)} dead of ${total} rules`);
