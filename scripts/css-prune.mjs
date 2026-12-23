/* Removes the style rules that css-effect found to have no effect anywhere (see style-snap.mjs --effect).
 *
 *   node scripts/css-prune.mjs <effect.json> [--write] [--limit N] [--offset N] [--file name.css]
 *
 * The effect run uses an unminified build, whose style sheet is the source files joined in import order, so a rule's
 * position in the sheet maps back to a file and a rule in it. The two are compared selector by selector first; any
 * mismatch stops the run. Without --write it only reports. --offset/--limit take a slice of the list, so a batch can
 * be removed, checked with style-snap and bisected if something differs. */
import fs from 'node:fs';
import path from 'node:path';
import postcss from 'postcss';

const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf(n); return i < 0 ? d : args[i + 1]; };
const effect = JSON.parse(fs.readFileSync(args[0], 'utf8'));
const write = args.includes('--write');
const limit = Number(flag('--limit', 1e9));
const offset = Number(flag('--offset', 0));
const only = flag('--file', '');
const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const main = fs.readFileSync(path.join(root, 'src/main.ts'), 'utf8');
const files = [...main.matchAll(/import '\.\/styles\/([\w.-]+\.css)'/g)].map((m) => m[1]);

const docs = {};
for (const f of files) {
  const doc = postcss.parse(fs.readFileSync(path.join(root, 'src/styles', f), 'utf8'));
  docs[f] = doc;
}
// the sheet's ids are positions among rules and at-rules of the whole joined sheet: renumber the top level
let top = 0;
const byId = new Map();
for (const f of files) {
  const doc = docs[f];
  const walkTop = (nodes, prefix) => {
    let i = 0;
    for (const n of nodes) {
      if (n.type === 'rule') { byId.set(prefix === '' ? `${top++}` : `${prefix}${i}`, { f, node: n }); i++; }
      else if (n.type === 'atrule' && n.name !== 'charset' && n.name !== 'import') {
        const k = prefix === '' ? top++ : `${prefix}${i}`;
        i++;
        if (n.name === 'media' && n.nodes) {
          let j = 0;
          for (const c of n.nodes) {
            if (c.type === 'rule') byId.set(`${k}.${j}`, { f, node: c });
            if (c.type === 'rule' || c.type === 'atrule') j++;
          }
        }
      }
    }
  };
  walkTop(doc.nodes, '');
}

// the properties style-snap compares, plus the shorthands that only set those
const snapSrc = fs.readFileSync(path.join(root, 'scripts/style-snap.mjs'), 'utf8');
const READ = new Set([...snapSrc.slice(snapSrc.indexOf('const PROPS'), snapSrc.indexOf('/** Runs in the page: {')).matchAll(/'([a-z-]+)'/g)].map((m) => m[1]));
for (const s of ['margin', 'padding', 'border', 'border-top', 'border-right', 'border-bottom', 'border-left', 'border-color', 'border-width', 'border-style', 'border-radius', 'background', 'font', 'flex', 'flex-flow', 'inset', 'overflow', 'transition', 'text-decoration', 'outline']) READ.add(s);
const norm = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/["'\s]/g, '').replace(/(^|[^:]):(before|after)\b/g, '$1::$2').toLowerCase();
const picked = [];
for (const full of effect.noEffect) {
  const id = full.replace(/^\d+:/, '');
  const hit = byId.get(id);
  if (!hit) { console.log(`no source rule for ${id}`); process.exit(2); }
  const seen = effect.selectors[full];
  if (norm(seen) !== norm(hit.node.selector)) { console.log(`rule ${id} does not line up:\n  sheet:  ${seen}\n  source: ${hit.f}: ${hit.node.selector}`); process.exit(2); }
  if (only && hit.f !== only) continue;
  // A rule whose only job is to beat another one in a state we cannot drive (hover, a rarely shown element) shows no
  // effect here, so rules that win by !important, or that set custom properties, are never judged by this run.
  // Nor are rules that set a property the run does not read (cursor-like details, scroll behaviour, z-order tricks).
  let guarded = false;
  // transitions are switched off while judging, so their rules are never judged either
  hit.node.walkDecls((d) => { if (d.important || d.prop.startsWith('--') || d.prop.startsWith('transition') || !READ.has(d.prop)) guarded = true; });
  if (guarded) continue;
  picked.push({ id, ...hit });
}
const slice = picked.slice(offset, offset + limit);
const perFile = {};
for (const p of slice) perFile[p.f] = (perFile[p.f] || 0) + 1;
console.log(`${effect.noEffect.length} rules with no effect; ${slice.length} selected:`, perFile);
if (!write) { for (const p of slice.slice(0, 15)) console.log('  ', p.f, p.node.selector.replace(/\s+/g, ' ').slice(0, 100)); process.exit(0); }
const touched = new Set();
for (const p of slice) { const parent = p.node.parent; p.node.remove(); touched.add(p.f); if (parent && parent.type === 'atrule' && !parent.nodes.length) parent.remove(); }
for (const f of touched) fs.writeFileSync(path.join(root, 'src/styles', f), docs[f].toString());
console.log(`wrote ${touched.size} files`);
