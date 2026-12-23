/* Records the computed style of every element, in every screen and state the stand-in backend can drive, so a change to
 * the stylesheets can be proved to change nothing, which a screenshot cannot show for hover, popovers or hidden parts.
 *
 *   npm run build && PW_CHROME=/path/to/chrome node scripts/style-snap.mjs <out.json> [palette,palette,...]
 *   node scripts/style-snap.mjs --compare <before.json> <after.json>
 *
 * Per state it stores, for each element (named by its path of tag, id and class), a short hash of ~70 properties, its
 * box, and the style of its ::before and ::after. --compare lists the states and elements whose hash changed. */
import fs from 'node:fs';
import { chromium } from 'playwright';
import { agents, mockScript, serve } from './ui-smoke.mjs';
import { extraStates } from './style-states.mjs';

if (process.argv[2] === '--compare') {
  const a = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
  const b = JSON.parse(fs.readFileSync(process.argv[4], 'utf8'));
  let bad = 0;
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (!a[key] || !b[key]) { console.log(`only in one run: ${key}`); bad++; continue; }
    const diffs = [];
    // a message's clock time changes the width of its own row between runs: not a style
    for (const name of new Set([...Object.keys(a[key]), ...Object.keys(b[key])])) if (a[key][name] !== b[key][name] && !/cm-acts/.test(name)) diffs.push(name);
    if (diffs.length) { bad++; console.log(`${key}: ${diffs.length} elements differ, e.g.\n    ${diffs.slice(0, 6).join('\n    ')}`); }
  }
  console.log(bad ? `\n${bad} states differ` : `all ${Object.keys(a).length} states identical`);
  process.exit(bad ? 1 : 0);
}

const EFFECT_MODE = process.argv[2] === '--effect';
const out = EFFECT_MODE ? process.argv[3] : process.argv[2];
if (!out) throw new Error('usage: node scripts/style-snap.mjs <out.json> [palette,...]   |   --effect <out.json> [palette,...]');
const PALETTES = (process.argv[EFFECT_MODE ? 4 : 3] || 'hermes,hermes-light,hermes-black').split(',');
// Both sides of every @media breakpoint in src/styles (widths 520, 560, 700, 760, 900, 1024, 1180; heights 560, 780, 800),
// down to what a small window zoomed in gives. A rule that only matters at a size left out here looks useless.
// SIZES=1280x820,... runs a subset, so several runs can go side by side.
const SIZES = (process.env.SIZES || '1920x1080,1366x768,1280x820,1100x900,980x700,800x600,760x480,730x850,640x900,540x650,480x400')
  .split(',').map((s) => s.split('x').map(Number));
const LOCAL_MODEL = 'M:\\AI\\models\\Qwen3.8-27B-Uncensored-Q4_K_M.gguf';

const PROPS = ['display', 'position', 'top', 'right', 'bottom', 'left', 'z-index', 'float', 'width', 'height', 'min-width', 'min-height', 'max-width', 'max-height',
  'margin-top', 'margin-right', 'margin-bottom', 'margin-left', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
  'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width', 'border-top-style', 'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color',
  'border-top-left-radius', 'border-top-right-radius', 'border-bottom-left-radius', 'border-bottom-right-radius', 'outline-style', 'outline-color', 'outline-offset',
  'color', 'background-color', 'background-image', 'background-position', 'background-size', 'box-shadow', 'opacity', 'visibility', 'transform', 'filter', 'backdrop-filter',
  'font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'letter-spacing', 'text-align', 'text-transform', 'text-decoration-line', 'text-overflow', 'white-space', 'word-break',
  'overflow-x', 'overflow-y', 'flex-grow', 'flex-shrink', 'flex-basis', 'flex-direction', 'flex-wrap', 'align-items', 'justify-content', 'align-self', 'order', 'gap',
  'grid-template-columns', 'grid-template-rows', 'grid-auto-flow', 'cursor', 'pointer-events', 'transition-property', 'transition-duration', 'animation-name', 'content', 'fill', 'stroke', 'stroke-width'];

/** Runs in the page: { "path": "hash" } for every element, plus its pseudo-elements. */
const SNAP = (props) => {
  const h = (s) => { let x = 5381; for (let i = 0; i < s.length; i++) x = ((x << 5) + x + s.charCodeAt(i)) | 0; return (x >>> 0).toString(36); };
  const seen = new Map();
  const res = {};
  for (const e of document.querySelectorAll('body, body *')) {
    if (e.tagName === 'SCRIPT' || e.tagName === 'STYLE' || e.closest('.xterm')) continue;
    const parts = [];
    for (let n = e; n && n !== document.body; n = n.parentElement) parts.push(n.tagName.toLowerCase() + (n.id ? '#' + n.id : '') + (typeof n.className === 'string' && n.className ? '.' + n.className.trim().split(/\s+/).slice(0, 3).join('.') : ''));
    let key = parts.reverse().join(' > ');
    const c = (seen.get(key) || 0) + 1;
    seen.set(key, c);
    if (c > 1) key += ' #' + c;
    const cs = getComputedStyle(e);
    let sig = props.map((p) => cs.getPropertyValue(p)).join('|');
    for (const ps of ['::before', '::after']) {
      const pc = getComputedStyle(e, ps);
      if (pc.content && pc.content !== 'none' && pc.content !== 'normal') sig += `|${ps}:` + props.map((p) => pc.getPropertyValue(p)).join('|');
    }
    const r = e.getBoundingClientRect();
    sig += `|${Math.round(r.width)}x${Math.round(r.height)}`;
    res[key] = h(sig);
  }
  return res;
};

/** Runs in the page, EFFECT mode: for every style rule that matches some element, does deleting it change that element's
 * computed style (or its ::before/::after)? Rules already known to matter (`skip`) are not tested again. Rules with
 * state selectors (:hover, :focus...) or inside anything but a matching @media are not judged. Returns rule ids by
 * position (sheet index, then rule path), so the bundle must be built unminified to line up with the source. */
const EFFECT = ([props, skip]) => {
  const skipSet = new Set(skip);
  const STATEFUL = /:(hover|focus|focus-visible|focus-within|active|disabled|enabled|checked|indeterminate|invalid|valid|required|placeholder-shown|target|visited|link|read-only|read-write|fullscreen|autofill|user-invalid|defined|empty|first-child|last-child|only-child)\b|::(?!before|after)|:-webkit|:-moz/;
  const matched = [], effective = [], judged = [], selectorsOf = {};
  // a running transition would report the value from before the rule was deleted, so none may run while judging
  const still = document.head.appendChild(document.createElement('style'));
  still.textContent = '*, *::before, *::after { transition: none !important; }';
  const els = [...document.querySelectorAll('html, body, body *')].filter((e) => e.tagName !== 'SCRIPT' && e.tagName !== 'STYLE' && !e.closest('.xterm'));
  const sig = (e) => {
    const cs = getComputedStyle(e);
    let s = props.map((p) => cs.getPropertyValue(p)).join('|');
    for (const ps of ['::before', '::after']) { const pc = getComputedStyle(e, ps); if (pc.content && pc.content !== 'none' && pc.content !== 'normal') s += ps + props.map((p) => pc.getPropertyValue(p)).join('|'); }
    return s;
  };
  // what every element looks like with the whole sheet in place; a rule is judged against this, with the rules already
  // found to do nothing in this screen deleted, so two rules that say the same thing cannot both be judged redundant
  const base = new Map(els.map((e) => [e, sig(e)]));
  const gone = [];
  const test = (rule, parent, idx, id) => {
    const selectors = rule.selectorText.split(/,(?![^(]*\))/).map((x) => x.trim());
    const bases = selectors.map((x) => x.replace(/::?(before|after)\s*$/, ''));
    const hit = new Set();
    for (const b of bases) { try { for (const e of document.querySelectorAll(b || '*')) hit.add(e); } catch { return; } }
    if (!hit.size) return;
    matched.push(id);
    selectorsOf[id] = rule.selectorText;
    if (skipSet.has(id) || STATEFUL.test(rule.selectorText)) return;
    judged.push(id);
    const list = [...hit];
    const text = rule.cssText;
    parent.deleteRule(idx);
    if (list.some((e) => sig(e) !== base.get(e))) { parent.insertRule(text, idx); effective.push(id); return; }
    gone.push([parent, idx, text]);
  };
  const walk = (rules, owner, prefix, sheetIdx) => {
    for (let i = rules.length - 1; i >= 0; i--) {
      const r = rules[i];
      const id = `${sheetIdx}:${prefix}${i}`;
      if (r.type === 1) test(r, owner, i, id);
      else if (r.type === 4 && matchMedia(r.conditionText || r.media.mediaText).matches) walk(r.cssRules, r, `${prefix}${i}.`, sheetIdx);
    }
  };
  // only the app's own bundled sheet: ids from any other sheet would point at the wrong source rule
  [...document.styleSheets].forEach((ss, si) => { if (!/\/assets\//.test(ss.href || '')) return; walk(ss.cssRules, ss, '', si); });
  for (let k = gone.length - 1; k >= 0; k--) gone[k][0].insertRule(gone[k][2], gone[k][1]);
  still.remove();
  return { matched, effective, judged, selectorsOf };
};
const selectorsSeen = {};
const effectAcc = { matched: new Set(), effective: new Set(), judged: new Set() };

const srv = await serve();
const url = `http://127.0.0.1:${srv.address().port}/`;
const browser = await chromium.launch(process.env.PW_CHROME ? { executablePath: process.env.PW_CHROME } : {});
const result = {};

async function fresh(palette, w, h, init) {
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  await page.addInitScript(mockScript(agents));
  await page.addInitScript(([p, dark]) => { try { localStorage.setItem('ezcli.v2', JSON.stringify({ palette: p, theme: dark ? 'dark' : 'light', hermesLook: true })); } catch { /* no storage */ } }, [palette, palette !== 'hermes-light']);
  await page.addInitScript(() => { const t = setInterval(() => { const i = window.__TAURI_INTERNALS__; if (!i || i.__ls) return; i.__ls = 1; const o = i.invoke; i.invoke = (n, a, x) => n === 'live_stats' ? Promise.resolve({ cpuPct: 41.2, ramUsedMib: 11468, ramTotalMib: 32768, gpuPct: 76, vramUsedMib: 8200, vramTotalMib: 12288 }) : o(n, a, x); clearInterval(t); }, 5); });
  if (init) await page.addInitScript(init);
  await page.goto(url);
  await page.waitForTimeout(700);
  for (const t of ['text=/explore on my own/', 'text=/^Not now$/']) { const e = await page.$(t); if (e) await e.click({ timeout: 1500 }).catch(() => {}); }
  await page.waitForTimeout(300);
  return page;
}
const snap = async (page, name, tag) => {
  await page.waitForTimeout(450); // transitions and fades settle
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${tag} ${name}.png` }); // to check a state really showed
  if (EFFECT_MODE) {
    const r = await page.evaluate(EFFECT, [PROPS, [...effectAcc.effective]]);
    for (const k of Object.keys(effectAcc)) for (const id of r[k]) effectAcc[k].add(id);
    Object.assign(selectorsSeen, r.selectorsOf);
    return;
  }
  result[`${tag} ${name}`] = await page.evaluate(SNAP, PROPS);
};
const click = async (page, sel) => { const e = await page.$(sel); if (e) { await e.click({ timeout: 2000 }).catch(() => {}); await page.waitForTimeout(250); } };

for (const palette of PALETTES) {
  for (const [w, h] of SIZES) {
    const tag = `${palette}@${w}x${h}`;
    // the empty app and each dialog, page and tab
    let page = await fresh(palette, w, h);
    await snap(page, 'home', tag);
    await click(page, '#brandBtn');
    for (const [btn, name] of [['modelsBtn', 'models'], ['settingsBtn', 'settings'], ['helpBtn', 'keys']]) {
      await click(page, '#' + btn);
      await snap(page, name, tag);
      if (name === 'models') for (const t of ['mine', 'lmstudio', 'uncensored']) { await click(page, `[data-tab="${t}"]`); await snap(page, `models-${t}`, tag); }
      if (name === 'settings') {
        const navs = await page.$$eval('#settingsSheet .settings-nav button', (bs) => bs.map((b, i) => i));
        for (const i of navs.slice(0, 8)) { const bs = await page.$$('#settingsSheet .settings-nav button'); if (bs[i]) { await bs[i].click().catch(() => {}); await snap(page, `settings-page-${i}`, tag); } }
      }
      await page.keyboard.press('Escape');
      await page.waitForTimeout(200);
    }
    await page.close();

    // a running chat: reply, tools popover, usage tab, files tab, terminal view, menus
    page = await fresh(palette, w, h);
    await page.evaluate(async (m) => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const s = await window.ezcli.createSession('gguf', { modelId: m });
      await wait(700);
      const st = window.ezcli.state.sessions.find((x) => x.id === s.id);
      st.liveUsage = { model: 'Qwen3 27B', plan: 'Pro', contextTokens: 80600, contextWindow: 131072, inputTokens: 41200, outputTokens: 9800, cachedTokens: 22000, turns: 7, limits: [{ label: 'Session', usedPercent: 38, resetsAt: 4102444800 }, { label: 'Week', usedPercent: 91, resetsAt: 4102444800 }] };
      const emit = (t) => window.__emit('pty-data:' + s.ptyId, t);
      emit('llama.cpp chat\r\n> ');
      const box = document.getElementById('ptyInput');
      box.value = 'How do I merge two sorted lists in Python?';
      box.dispatchEvent(new Event('input'));
      box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await wait(1000);
      emit('How do I merge two sorted lists in Python?\r\n\r\n');
      const reply = '## Merging\r\n\r\nTwo **common** ways, one with `heapq`.\r\n\r\n1. Concatenate\r\n2. Walk both\r\n\r\n- stream\r\n- small\r\n\r\n```python\r\nimport heapq\r\nprint(list(heapq.merge(a, b)))\r\n```\r\n\r\n> Tip.\r\n\r\n| Method | Time |\r\n| --- | --- |\r\n| sorted | O(n log n) |\r\n\r\nDone.\r\n\r\n';
      for (let i = 0; i < reply.length; i += 40) { emit(reply.slice(i, i + 40)); await wait(10); }
      await wait(2800);
    }, LOCAL_MODEL);
    await snap(page, 'chat', tag);
    await click(page, '#ptyTools'); await snap(page, 'chat-tools-popover', tag); await page.keyboard.press('Escape');
    await click(page, '#ptyMeta'); await snap(page, 'chat-model-menu', tag); await page.keyboard.press('Escape');
    await click(page, '#headMore'); await snap(page, 'chat-actions-menu', tag); await page.keyboard.press('Escape');
    await click(page, '#headContext'); await snap(page, 'chat-usage-tab', tag);
    await click(page, '[data-xtab="files"]'); await snap(page, 'chat-files-tab', tag);
    await click(page, '[data-xtab="changes"]'); await snap(page, 'chat-changes-tab', tag);
    await click(page, '#explorerClose');
    await click(page, '#ptyUsage'); await snap(page, 'chat-usage-popover', tag); await page.keyboard.press('Escape');
    await click(page, '#headView [data-v="terminal"]'); await snap(page, 'terminal', tag);
    await click(page, '#headView [data-v="chat"]');
    await click(page, '#headTitle'); await snap(page, 'chat-title-edit', tag); await page.keyboard.press('Escape');
    await page.hover('.rail-session', { timeout: 1500 }).catch(() => {}); await snap(page, 'rail-hover', tag);
    await click(page, '#palette, #openPalette'); await page.keyboard.press('Control+k'); await snap(page, 'palette', tag); await page.keyboard.press('Escape');
    await page.close();
    await extraStates({ fresh, snap, click, palette, w, h, tag, model: LOCAL_MODEL, note: (m) => console.log('step failed:', m) });
  }
}
await browser.close();
srv.close();
if (EFFECT_MODE) {
  const dead = [...effectAcc.judged].filter((id) => !effectAcc.effective.has(id));
  fs.writeFileSync(out, JSON.stringify({ matched: [...effectAcc.matched], effective: [...effectAcc.effective], judged: [...effectAcc.judged], noEffect: dead, selectors: selectorsSeen }));
  console.log(`rules matched: ${effectAcc.matched.size}, judged: ${effectAcc.judged.size}, effective: ${effectAcc.effective.size}, no effect anywhere: ${dead.length}`);
  process.exit(0);
}
fs.writeFileSync(out, JSON.stringify(result));
const n = Object.values(result).reduce((a, s) => a + Object.keys(s).length, 0);
console.log(`saved ${Object.keys(result).length} states, ${n} element styles to ${out}`);
