/* README screenshots. Loads the built front end in headless Chromium with the same stand-in backend the UI
 * smoke test uses, so every picture shows demo data and nothing from a real PC.
 *
 *   npm run build && PW_CHROME=/usr/bin/google-chrome node scripts/screenshots.mjs <picture.b64>
 *
 * <picture.b64> is a data: URL for the demo picture shown as "made by the agent". Output goes to docs/.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { agents, mockScript, serve } from './ui-smoke.mjs';

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'docs');
const pic = process.argv[2] ? fs.readFileSync(process.argv[2], 'utf8') : '';
const srv = await serve();
const url = `http://127.0.0.1:${srv.address().port}/`;
const browser = await chromium.launch(process.env.PW_CHROME ? { executablePath: process.env.PW_CHROME } : {});

/** palette: 'hermes' (the default look), 'hermes-black' or 'hermes-light'. */
async function open(palette, height = 900) {
  const page = await browser.newPage({ viewport: { width: 1440, height }, deviceScaleFactor: 1 });
  await page.addInitScript(mockScript(agents));
  await page.addInitScript((p) => {
    try { localStorage.setItem('ezcli.v2', JSON.stringify({ palette: p, theme: p === 'hermes-light' ? 'light' : 'dark', hermesLook: true })); } catch { /* no storage */ }
  }, palette);
  if (pic) await page.addInitScript((p) => { window.__pic = p; }, pic);
  await page.goto(url);
  await page.waitForTimeout(900);
  const skip = await page.$('text=/explore on my own/');
  if (skip) await skip.click({ timeout: 2000 }).catch(() => {});
  const later = await page.$('text=/^Not now$/');
  if (later) await later.click({ timeout: 2000 }).catch(() => {}); // the ask-for-a-name prompt
  await page.waitForTimeout(300);
  return page;
}
const shot = (page, name) => page.screenshot({ path: path.join(out, name) });

// home in the three Loop looks
for (const [theme, name] of [['hermes', 'screenshot-launcher.png'], ['hermes-black', 'screenshot-launcher-dark.png'], ['hermes-light', 'screenshot-launcher-light.png']]) {
  const page = await open(theme);
  await shot(page, name);
  await page.close();
}

// a session: a streamed reply, a picture the agent made, and the explorer docked beside it
{
  const page = await open('hermes', 1100);
  await page.evaluate(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const s = await window.ezcli.createSession('gguf', { modelId: 'M:\\AI\\models\\Qwen3.8-27B-Uncensored-Q4_K_M.gguf' });
    await wait(700);
    const emit = (t) => window.__emit('pty-data:' + s.ptyId, t);
    emit('llama.cpp chat\r\n> ');
    const box = document.getElementById('ptyInput');
    box.value = 'How do I merge two sorted lists in Python?';
    box.dispatchEvent(new Event('input'));
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await wait(1200);
    emit('How do I merge two sorted lists in Python?\r\n\r\n');
    emit('# Merging sorted lists\r\n\r\nWalk both lists with two pointers and take the smaller head each time, or let the standard library do it:\r\n\r\n```python\r\nimport heapq\r\nmerged = list(heapq.merge(a, b))\r\n```\r\n\r\n- Runs in O(n + m)\r\n- Keeps the order stable\r\n\r\n');
    await wait(2800);
  });
  await page.waitForTimeout(900);
  await shot(page, 'screenshot-session.png');
  await page.close();
}

// Settings and My models
for (const [btn, name] of [['settingsBtn', 'screenshot-settings.png'], ['modelsBtn', 'screenshot-models.png']]) {
  const page = await open('hermes');
  await page.click('#' + btn);
  await page.waitForTimeout(700);
  if (btn === 'modelsBtn') {
    await page.click('[data-tab="mine"]').catch(() => {});
    await page.waitForTimeout(500);
  }
  await shot(page, name);
  await page.close();
}

await browser.close();
srv.close();
console.log('screenshots written to docs/');
