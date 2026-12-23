/* UI smoke test. Loads the app's own front end in headless Chromium with a stand-in for the Tauri backend,
 * opens each main screen at three window sizes, and fails on: a script error, a console error, a page that
 * scrolls sideways, or an open dialog with something drawn outside the window.
 *
 *   npx playwright install chromium   (once)
 *   npm run build && npm run test:smoke
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// The built window (npm run build), exactly what Tauri embeds.
const root = process.env.DIST ? path.resolve(process.env.DIST) : path.join(__dirname, '..', 'dist');
if (!fs.existsSync(path.join(root, 'index.html'))) {
  console.error('dist/ is missing. Run `npm run build` first.');
  process.exit(1);
}
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.json': 'application/json' };
// The agents as the backend sends them to the screen (see AgentOut in agents.rs): a live model catalog is
// `dynamic_models`, and one with no safe default is `requiresModelSelection`.
export const agents = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'agents.json'), 'utf8')).agents.map((a) => ({
  ...a,
  available: true,
  dynamic_models: Boolean(a.modelsFrom),
  requiresModelSelection: Boolean(a.modelsFrom && a.modelsFrom.requireSelection),
  catalogAvailableWithoutCommand: false
}));
const WIN_MODEL = 'M:\\AI\\models\\Qwen3.8-27B-Uncensored-Q4_K_M.gguf';
const POSIX_MODEL = '/home/demo/models/Qwen3-8B-Q4_K_M.gguf';

const SIZES = [[1280, 800], [900, 600], [760, 480]];
const SCREENS = [['modelsBtn', 'Local models'], ['settingsBtn', 'Settings'], ['helpBtn', 'Keys']];

export function serve() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      let p = decodeURIComponent(req.url.split('?')[0]);
      if (p === '/') p = '/index.html';
      const file = path.join(root, p);
      if (!file.startsWith(root)) return res.writeHead(403).end();
      fs.readFile(file, (e, d) => {
        if (e) return res.writeHead(404).end();
        res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' }).end(d);
      });
    }).listen(0, '127.0.0.1', () => resolve(srv));
  });
}

/** The backend as the front end sees it: plausible answers, never an error. Plain data, so it can be sent to the page. */
export function mockScript(agentList) {
  const answers = {
    list_agents: { agents: agentList, cwd: '/home/demo/project', sep: '/', config_path: '' },
    git_status: { repo: false, files: [] },
    live_stats: { cpuPct: 41.2, ramUsedMib: 11468, ramTotalMib: 32768, gpuPct: 76, vramUsedMib: 8200, vramTotalMib: 12288 },
    list_dir: { entries: [{ name: 'src', path: '/home/demo/project/src', dir: true, size: null }, { name: 'README.md', path: '/home/demo/project/README.md', dir: false, size: 1200 }, { name: 'package.json', path: '/home/demo/project/package.json', dir: false, size: 800 }] },
    open_targets: [{ id: 'files', label: 'File manager' }, { id: 'terminal', label: 'Terminal' }],
    graphify_status: { installed: true, installer: '', agents: ['claude'], version: '1' },
    brain_status: { projects: 0, built: false },
    llama_status: { installed: false, path: '', plan: 'the Vulkan build' },
    pc_selftest: { platform: 'linux', screenshot: { ok: false, detail: 'No screenshot tool is installed. Install a screenshot tool: maim or scrot.' }, input: { ok: true, detail: 'Mouse and keyboard are driven with xdotool.' } },
    detect_system_profile: { logicalCpuCores: 8, totalMemoryGib: 32, gpuName: 'Demo GPU', gpuVramMib: 12288 },
    local_models_scan: [{ path: '/m/a-Q4_K_M.gguf', name: 'a-Q4_K_M', bytes: 5e9, quant: 'Q4_K_M', source: 'Downloads', problem: null }, { path: '/m/broken-Q4_K_M.gguf', name: 'broken-Q4_K_M', bytes: 4e9, quant: 'Q4_K_M', source: 'Downloads', problem: 'the file does not start with a GGUF header' }],
    llama_latest: 'b9999',
    model_delete: '/m/a-Q4_K_M.gguf',
    hub_default_dir: '/home/demo/.ezcli/models',
    hub_status: [],
    hub_files: [{ path: 'm-Q4_K_M.gguf', size: 2.5e9, sha256: 'a', quant: 'Q4_K_M' }],
    hub_search: [{ id: 'demo/Model-GGUF', downloads: 10, likes: 1 }],
    lms_action: '[]',
    local_skills: [],
    rag_sources: []
  };
  return `(() => {
    const answers = ${JSON.stringify(answers)};
    const win = { label: 'main', onResized: async () => () => {}, isMaximized: async () => false, show: async () => {}, setFocus: async () => {}, listen: async () => () => {}, onCloseRequested: async () => () => {} };
    window.__emit = (name, payload) => { for (const h of ((window.__handlers || {})[name] || [])) h({ payload }); };
    window.__TAURI__ = {
      core: { invoke: async (n, a) => {
        (window.__calls = window.__calls || []).push([n, a]);
        await new Promise((r) => setTimeout(r, 150));
        // the backend only offers (and launches) model files it found by scanning
        if (n === 'agent_models') return a && a.agentId === 'gguf' ? ${JSON.stringify([WIN_MODEL, POSIX_MODEL])} : [];
        // pictures and video: window.__studio picks the situation the Create panel is in
        if (n === 'studio_info') {
          const mode = window.__studio || 'ready';
          const models = [['sdxl', 'image', 'Stable Diffusion XL', 6.9], ['wan-model', 'video', 'Wan 2.2 video model', 10], ['wan-text', 'video', 'Wan text encoder', 6.7], ['wan-vae', 'video', 'Wan 2.2 decoder', 1.4]]
            .map(([id, kind, label, gib]) => ({ id, kind, label, name: id + '.safetensors', gib, present: mode === 'ready' && kind === 'image' }));
          const running = mode !== 'fresh';
          return { status: { supported: true, installed: running, running, port: running ? 8317 : 0, managed: running, models, folder: 'C:/Users/demo/.ezcli/studio' }, checkpoints: mode === 'ready' ? ['sd_xl_base_1.0.safetensors'] : [], videoReady: false };
        }
        if (n === 'media_make') return 'job1';
        if (n === 'media_job') return { state: 'done', seconds: 3, path: 'C:/Users/demo/Pictures/ezCLI/ezCLI_00001_.png', why: '' };
        if (n === 'media_read') return { path: a.path, mime: 'image/png', dataUrl: window.__pic || 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==' };
        if (n === 'studio_install' || n === 'studio_model') return 'studio';
        if (n === 'start_session') return { command: 'llama-cli', cwd: '/home/demo/project', pcControl: false, connectorsActive: [] };
        if (n in answers) return answers[n];
        if (/^(list|detect|sessions|spaces)/.test(n)) return [];
        return null;
      }, convertFileSrc: (x) => x },
      // events the test can fire: window.__emit('pty-data:<id>', text)
      event: {
        listen: async (name, handler) => {
          const map = (window.__handlers = window.__handlers || {});
          (map[name] = map[name] || []).push(handler);
          return () => { map[name] = (map[name] || []).filter((h) => h !== handler); };
        },
        emit: async () => {}
      },
      window: { getCurrentWindow: () => win },
      webviewWindow: { getCurrentWebviewWindow: () => win }, dialog: {}, opener: {}
    };
  })();`;
}

const direct = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (direct) (async () => {
  const srv = await serve();
  const url = `http://127.0.0.1:${srv.address().port}/`;
  // PW_CHROME lets a machine without Playwright's own download point at an installed Chrome.
  const browser = await chromium.launch(process.env.PW_CHROME ? { executablePath: process.env.PW_CHROME } : {});
  const problems = [];
  for (const [w, h] of SIZES) {
    for (const theme of ['light', 'dark']) {
      const page = await browser.newPage({ viewport: { width: w, height: h } });
      const tag = `${w}x${h} ${theme}`;
      page.on('pageerror', (e) => problems.push(`${tag}: script error: ${e.message}`));
      page.on('console', (m) => m.type() === 'error' && !/favicon|Failed to load resource/.test(m.text()) && problems.push(`${tag}: console error: ${m.text().slice(0, 160)}`));
      await page.addInitScript(mockScript(agents));
      await page.goto(url);
      await page.waitForTimeout(900);
      const skip = await page.$('text=/explore on my own/');
      if (skip) await skip.click({ timeout: 2000 }).catch(() => {}); // first-run card, when it is showing
      await page.evaluate((t) => { document.documentElement.dataset.theme = t; document.documentElement.dataset.palette = t === 'dark' ? 'hermes' : 'hermes-light'; }, theme);
      const overflow = async (name) => {
        const bad = await page.evaluate(() => {
          const out = [];
          const vw = innerWidth;
          if (document.documentElement.scrollWidth > vw + 1) out.push('page scrolls sideways');
          for (const e of document.querySelectorAll('dialog[open] *')) {
            const b = e.getBoundingClientRect();
            if (b.width < 2 || b.height < 2 || getComputedStyle(e).visibility === 'hidden') continue;
            if (b.right > vw + 2 || b.left < -2) out.push(`${e.id || e.className || e.tagName} is outside the window`);
          }
          return out.slice(0, 4);
        });
        for (const b of bad) problems.push(`${tag} ${name}: ${b}`);
      };
      await overflow('home');
      for (const [btn, name] of SCREENS) {
        const el = await page.$('#' + btn);
        if (!el) { problems.push(`${tag}: button #${btn} is missing`); continue; }
        try {
          await el.click({ timeout: 3000 });
        } catch {
          problems.push(`${tag}: #${btn} (${name}) cannot be clicked: it is hidden or covered`);
          continue;
        }
        await page.waitForTimeout(450);
        if (!(await page.$('dialog[open]'))) problems.push(`${tag}: ${name} did not open`);
        await overflow(name);
        if (btn === 'modelsBtn' && theme === 'light' && w === 1280) {
          // numbered lists: bullets under an item nest inside it, and a list that starts at 2 is not shown as 1
          const lists = await page.evaluate(() => ({
            nested: window.ezcli.ChatView.text('1. A\n   - x\n   - y\n2. B\n   - z\n3. C', true),
            restarted: window.ezcli.ChatView.text('2. B\n3. C', true),
            plain: window.ezcli.ChatView.text('- a\n- b', true)
          }));
          if ((lists.nested.match(/<ol/g) || []).length !== 1 || (lists.nested.match(/<li>C<\/li>/g) || []).length !== 1 || !/<li>A<ul><li>x<\/li><li>y<\/li><\/ul><\/li>/.test(lists.nested)) problems.push(`${tag}: bullets under numbered items did not nest: ${lists.nested}`);
          if (!/<ol start="2">/.test(lists.restarted)) problems.push(`${tag}: a numbered list starting at 2 lost its number: ${lists.restarted}`);
          if (lists.plain !== '<ul><li>a</li><li>b</li></ul>') problems.push(`${tag}: a plain bullet list changed: ${lists.plain}`);
        }
        if (btn === 'modelsBtn') {
          // every tab of the Models panel: it must open, draw something, and stay inside the window
          for (const tabId of ['mine', 'lmstudio', 'discover']) {
            const tab = await page.$(`[data-tab="${tabId}"]`);
            if (!tab) { problems.push(`${tag}: Models tab "${tabId}" is missing`); continue; }
            await tab.click({ timeout: 3000 }).catch(() => problems.push(`${tag}: Models tab "${tabId}" cannot be clicked`));
            await page.waitForTimeout(250);
            if (!(await page.$('.models-body > *'))) problems.push(`${tag}: Models tab "${tabId}" is empty`);
            await overflow(`Models/${tabId}`);
          }
          // the mock's unreadable file is listed with its reason and offers Delete, never Chat
          const broken = await page.evaluate(() => {
            window.ezcli.Models.tab = 'mine';
            window.ezcli.Models.render();
            const row = [...document.querySelectorAll('.models-body .mrow')].find((r) => r.querySelector('.merror'));
            return row ? { text: row.querySelector('.merror').textContent, buttons: [...row.querySelectorAll('button')].map((b) => b.textContent.trim()) } : null;
          });
          if (!broken) problems.push(`${tag}: My models does not list the unreadable file with its reason`);
          else if (!/^Cannot be loaded: /.test(broken.text) || broken.buttons.includes('Chat') || !broken.buttons.includes('Delete')) problems.push(`${tag}: the unreadable file's row is wrong: ${JSON.stringify(broken)}`);
          // llama.cpp already installed: the panel offers update/reinstall, and a model file is deleted only on a second click
          const buttons = await page.evaluate(async () => {
            window.ezcli.Models.llama = { installed: true, plan: '', path: '/x/llama-cli', version: 'b6000' };
            window.ezcli.Models.tab = 'mine';
            window.ezcli.Models.render();
            const labels = () => [...document.querySelectorAll('.models-setup button, .models-body button')].map((b) => b.textContent.trim());
            const first = labels();
            document.querySelector('[data-gguf-del]').click();
            const afterOne = labels();
            const deletedEarly = (window.__calls || []).some((c) => c[0] === 'model_delete');
            document.querySelector('[data-gguf-del]').click();
            await new Promise((r) => setTimeout(r, 100));
            return { first, afterOne, deletedEarly, deleted: (window.__calls || []).some((c) => c[0] === 'model_delete') };
          });
          for (const want of ['Reinstall', 'CPU-only build', 'Check for update', 'Uninstall']) if (!buttons.first.includes(want)) problems.push(`${tag}: Models panel has no "${want}" button`);
          if (!buttons.afterOne.includes('Delete the file?')) problems.push(`${tag}: the first Uninstall click did not ask again`);
          if (buttons.deletedEarly) problems.push(`${tag}: a model file was deleted on the first click`);
          if (!buttons.deleted) problems.push(`${tag}: the second click did not delete the model file`);
        }
        if (btn === 'settingsBtn') {
          // Settings > PC control: the test button reports what works and what to install, with nothing sent to the PC
          const report = await page.evaluate(async () => {
            const button = document.getElementById('pcSelfTest');
            if (!button) return null;
            button.scrollIntoView();
            button.click();
            await new Promise((r) => setTimeout(r, 150));
            return document.getElementById('pcSelfTestResult').textContent;
          });
          if (report === null) problems.push(`${tag}: Settings has no "Test PC control" button`);
          else if (!/✗ Screenshot: No screenshot tool is installed/.test(report) || !/✓ Mouse and keyboard: .*xdotool/.test(report)) problems.push(`${tag}: the PC control test did not show its report: ${report}`);
        }
        await page.keyboard.press('Escape');
        await page.waitForTimeout(120);
      }
      if (theme === 'light' && w === 1280) {
        // Starting a llama.cpp chat on a model FILE (a full path). The screen used to reject every path because
        // it only accepted provider/model names, so this agent could never start.
        const launch = await page.evaluate(async ([win, posix]) => {
          const errors = () => [...document.querySelectorAll('.toast.error')].map((e) => e.textContent);
          const started = () => (window.__calls || []).filter((c) => c[0] === 'start_session').map((c) => c[1].modelId);
          const out = {};
          const { prefs, createSession, modelLabel, agent } = window.ezcli;
          prefs.modelFolders = ['E:\\Stuff\\LLMs']; // a folder the user added earlier
          for (const [name, id] of [['windows', win], ['posix', posix]]) {
            document.querySelectorAll('.toast').forEach((t) => t.remove());
            const s = await createSession('gguf', { modelId: id });
            await new Promise((r) => setTimeout(r, 400));
            out[name] = { created: Boolean(s), sentToBackend: started().includes(id), errors: errors(), label: modelLabel(agent('gguf'), id) };
          }
          // a file the scan never found, and a name built to break out of quotes, must be refused
          for (const [name, id] of [['unknown', 'C:\\somewhere\\else.gguf'], ['quote', 'M:\\x"; calc.gguf']]) {
            document.querySelectorAll('.toast').forEach((t) => t.remove());
            const before = started().length;
            const s = await createSession('gguf', { modelId: id });
            await new Promise((r) => setTimeout(r, 300));
            out[name] = { created: Boolean(s), launched: started().length > before, errors: errors().length };
          }
          const asked = (window.__calls || []).filter((c) => c[0] === 'agent_models' && c[1] && c[1].agentId === 'gguf');
          out.foldersSent = asked.length > 0 && asked.every((c) => Array.isArray(c[1].folders) && c[1].folders.includes('E:\\Stuff\\LLMs'));
          out.otherAgentsGetNoFolders = (window.__calls || []).filter((c) => c[0] === 'agent_models' && c[1] && c[1].agentId !== 'gguf').every((c) => c[1].folders === null);
          return out;
        }, [WIN_MODEL, POSIX_MODEL]);
        if (!launch.foldersSent) problems.push('the saved model folders were not sent with the model-list request');
        if (!launch.otherAgentsGetNoFolders) problems.push('other agents must not receive model folders');
        for (const k of ['windows', 'posix']) {
          const r = launch[k];
          if (!r.created || !r.sentToBackend || r.errors.length) problems.push(`llama.cpp session on a ${k} model path did not start: ${JSON.stringify(r)}`);
        }
        if (launch.windows.label !== 'Qwen3.8-27B-Uncensored-Q4_K_M') problems.push(`model label should be the file name, got "${launch.windows.label}"`);
        for (const k of ['unknown', 'quote']) {
          const r = launch[k];
          if (r.created || r.launched || !r.errors) problems.push(`a ${k} model file must be refused: ${JSON.stringify(r)}`);
        }
      }
      await page.close();
    }
  }
  // A reply arriving in many small pieces: what is already on screen must stay the same nodes in the
  // same place. Finished blocks are compared by identity and by position; nothing above the text being
  // typed may move, and the page must not throw.
  {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    page.on('pageerror', (e) => problems.push(`stream: script error: ${e.message}`));
    await page.addInitScript(mockScript(agents));
    await page.goto(url);
    await page.waitForTimeout(900);
    const skip = await page.$('text=/explore on my own/');
    if (skip) await skip.click({ timeout: 2000 }).catch(() => {});
    const result = await page.evaluate(async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const s = await window.ezcli.createSession('gguf', { modelId: 'M:\\AI\\models\\Qwen3.8-27B-Uncensored-Q4_K_M.gguf' });
      await wait(700);
      const emit = (t) => window.__emit('pty-data:' + s.ptyId, t);
      emit('llama.cpp chat\r\n> ');
      const box = document.getElementById('ptyInput');
      box.value = 'Explain merging';
      box.dispatchEvent(new Event('input'));
      box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await wait(1200);
      emit('Explain merging\r\n\r\n');
      const reply = '# Merging lists\r\n\r\nThere are **two** common ways to do it.\r\n\r\n1. Concatenate\r\n2. Interleave\r\n\r\n```python\r\nprint(a + b)\r\n```\r\n\r\n' + Array.from({ length: 12 }, (_, i) => `Paragraph ${i} keeps the stream going with ordinary words.\r\n\r\n`).join('');
      const col = document.getElementById('chatCol');
      const seen = new Map();
      let moved = 0;
      let replaced = 0;
      let checks = 0;
      for (let i = 0; i < reply.length; i += 7) {
        emit(reply.slice(i, i + 7));
        // mostly fast, with a few long gaps: a slow machine draws half-arrived lines (an unfinished code fence, say)
        await wait(i % 140 === 0 ? 2500 : 12);
        if (!col) continue;
        const heading = col.querySelector('h1, h2, h3');
        const code = col.querySelector('.cm-code');
        for (const [key, el] of [['heading', heading], ['code', code]]) {
          if (!el) continue;
          const top = Math.round(el.getBoundingClientRect().top + col.parentElement.scrollTop);
          const was = seen.get(key);
          if (was) {
            checks++;
            if (was.el !== el) replaced++;
            if (was.top !== top) moved++;
          }
          seen.set(key, { el, top });
        }
      }
      await wait(600);
      // with nothing else happening: the sidebar stops saying "working" once the reply has ended,
      // and says it again as soon as more of a reply arrives
      await wait(2500);
      const railIdle = !document.querySelector('#railSessions .rail-working');
      emit('One more paragraph of the reply.\r\n\r\n');
      await wait(150);
      const railBusy = Boolean(document.querySelector('#railSessions .rail-working'));
      await wait(2500);
      // the live meters: speed from the streamed text, and the machine's load from the stand-in backend
      emit('Still streaming a little more text so the speed estimate has something to measure.\r\n');
      await wait(2200);
      const live = { shown: !document.getElementById('liveStats')?.hidden, cpu: document.getElementById('lsCpu')?.textContent || '', ram: document.getElementById('lsRam')?.textContent || '', gpu: document.getElementById('lsGpu')?.textContent || '', tok: document.getElementById('lsTok')?.textContent || '' };
      return { railBusy, railIdle, live, hasCol: Boolean(col), checks, moved, replaced, paragraphs: col ? col.querySelectorAll('p').length : 0 };
    });
    if (!result.railBusy) problems.push('rail: the sidebar did not show the session working while a reply arrived');
    if (!result.railIdle) problems.push('rail: the sidebar still said "working" after the reply finished');
    if (!result.hasCol || result.checks < 20) problems.push(`stream: the chat view never showed the streamed reply: ${JSON.stringify(result)}`);
    if (result.replaced) problems.push(`stream: ${result.replaced} finished blocks were replaced while text was arriving`);
    if (result.moved) problems.push(`stream: finished blocks moved ${result.moved} times while text was arriving`);
    if (!result.live.shown || result.live.cpu !== 'CPU 41%' || result.live.gpu !== 'GPU 76%' || !/^RAM 11\.2\/32\.0 GB$/.test(result.live.ram) || !/^~\d+(\.\d)? tok\/s$/.test(result.live.tok)) problems.push(`live meters: ${JSON.stringify(result.live)}`);
    if (result.paragraphs < 12) problems.push(`stream: only ${result.paragraphs} of the streamed paragraphs were drawn`);
    // the Tools popover: the toggles live behind one button, not in a row of chips
    const tools = await page.evaluate(async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const btn = document.getElementById('ptyTools');
      const pop = document.getElementById('toolsPop');
      if (!btn || btn.hidden || !pop) return { ok: false, why: 'no Tools button' };
      const loose = document.querySelectorAll('#ptyComposer .composer-row > .web-btn').length;
      btn.click();
      await wait(50);
      const opened = !pop.hidden && pop.querySelectorAll('.web-btn:not([hidden])').length >= 2;
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await wait(50);
      return { ok: loose === 0 && opened && pop.hidden, loose, opened, closed: pop.hidden };
    });
    if (!tools.ok) problems.push(`tools popover: ${JSON.stringify(tools)}`);
    // the session header's context pill, the Usage tab it opens, and the ⋯ actions menu
    const head = await page.evaluate(async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const st = window.ezcli.state;
      const s = st.sessions.find((x) => x.id === st.activeId);
      s.liveUsage = { model: 'Qwen3 27B', plan: 'Pro', contextTokens: 80600, contextWindow: 131072, inputTokens: 41200, outputTokens: 9800, cachedTokens: 22000, turns: 7, limits: [{ label: 'Session', usedPercent: 38, resetsAt: Math.floor(Date.now() / 1000) + 7400 }] };
      const pill = document.getElementById('headContext');
      for (let i = 0; i < 40 && (!pill || pill.hidden); i++) await wait(100);
      const pillText = pill && !pill.hidden ? pill.textContent.trim() : '';
      const head = document.querySelector('.session-head').getBoundingClientRect();
      const fits = pill && !pill.hidden && pill.getBoundingClientRect().right <= head.right + 1 && document.getElementById('headMore').getBoundingClientRect().right <= head.right + 1;
      if (pill) pill.click();
      await wait(400);
      const panel = document.querySelector('#explorerContent .usage-panel');
      const tabOn = document.getElementById('usageTab')?.classList.contains('active');
      const bars = panel ? panel.querySelectorAll('.meter-track').length : 0;
      document.getElementById('headMore').click();
      await wait(200);
      const items = [...document.querySelectorAll('#menu .header-menu-item .label')].map((e) => e.textContent);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      document.getElementById('explorerClose')?.click();
      return { pillText, fits, tabOn, bars, items };
    });
    if (process.env.SMOKE_DEBUG) console.log("head", JSON.stringify(head));
    if (head.pillText !== '61% context' || !head.fits || !head.tabOn || head.bars < 2 || !head.items.includes('Restart') || !head.items.includes('Stop')) problems.push(`session header: ${JSON.stringify(head)}`);
    await page.close();
  }

  // a tall window (the sizes above are all short), restored with the Usage tab open
  {
    const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
    page.on('pageerror', (e) => problems.push(`pageerror (tall window): ${e.message}`));
    await page.addInitScript(mockScript(agents));
    await page.addInitScript(() => localStorage.setItem('ezcli.v2', JSON.stringify({ palette: 'hermes', theme: 'dark', hermesLook: true, onboarded: true, explorerOpen: true, explorerTab: 'usage' })));
    await page.goto(url);
    await page.waitForTimeout(1200);
    const tall = await page.evaluate(async (m) => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const st = window.ezcli.state;
      const byId = (id) => document.getElementById(id);
      const r = { tabRestored: byId('usageTab').classList.contains('active'), footLink: byId('feedbackBtn').getBoundingClientRect().height };
      await window.ezcli.createSession('gguf', { modelId: m });
      await wait(900);
      const s = st.sessions.find((x) => x.id === st.activeId);
      r.ringBesideModel = byId('ptyUsage').parentElement.id;
      s.liveUsage = { model: 'm', contextTokens: 80600, contextWindow: 131072, inputTokens: 1, outputTokens: 1, cachedTokens: 0, turns: 1, limits: [] };
      s.liveUsageOkAt = Date.now();
      await wait(3300);
      const link = document.querySelector('.usage-panel [data-all]');
      link.focus();
      await wait(3300);
      r.focusKept = document.activeElement === link;
      const chip = byId('headChanges');
      chip.textContent = '3 files';
      chip.hidden = false;
      r.chipAfterTitle = chip.getBoundingClientRect().left >= byId('headTitle').getBoundingClientRect().right - 1;
      // five minutes without a fresh reading: no percentage is shown as current
      s.liveUsageOkAt = Date.now() - 5 * 60000;
      await wait(5300);
      r.stalePill = !byId('headContext').hidden;
      r.staleRing = byId('ptyUsage').textContent;
      r.staleNote = /out of date/.test(document.querySelector('.usage-panel').textContent);
      return r;
    }, WIN_MODEL);
    if (process.env.SMOKE_DEBUG) console.log('tall', JSON.stringify(tall));
    if (!tall.tabRestored || tall.footLink !== 32 || tall.ringBesideModel !== 'ptyRight' || !tall.focusKept || !tall.chipAfterTitle || tall.stalePill || tall.staleRing !== 'usage' || !tall.staleNote) problems.push(`tall window: ${JSON.stringify(tall)}`);
    await page.close();
  }

  // the loading screen takes the colours the app is about to open in, and stays for its minimum time
  for (const [saved, system] of [[{ palette: 'hermes', theme: 'light', hermesLook: true }, 'dark'], [{ palette: 'hermes-light', theme: 'dark', hermesLook: true }, 'dark'], [{ palette: 'hermes-black', theme: 'system', hermesLook: true }, 'light'], [{ palette: 'hermes-black', theme: 'dark', hermesLook: true }, 'light'], [{}, 'light']]) {
    const page = await browser.newPage({ colorScheme: system });
    await page.addInitScript(mockScript(agents));
    await page.addInitScript((s) => {
      localStorage.setItem('ezcli.v2', JSON.stringify(s));
      new MutationObserver((_, o) => { if (document.querySelector('#splash.done')) { window.__splashDoneAt = performance.now(); o.disconnect(); } }).observe(document, { subtree: true, childList: true, attributes: true });
    }, saved);
    await page.goto(url);
    await page.waitForFunction(() => window.__splashDoneAt, null, { timeout: 8000 }).catch(() => {});
    const r = await page.evaluate(() => ({ splash: document.documentElement.style.getPropertyValue('--splash-bg'), palette: document.documentElement.dataset.palette, shownMs: Math.round(window.__splashDoneAt - (window.__splashShownAt ?? window.__splashDoneAt)) }));
    const want = { hermes: '#0a0a25', 'hermes-black': '#000000', 'hermes-light': '#ffffff' }[r.palette];
    if (process.env.SMOKE_DEBUG) console.log('splash', JSON.stringify(saved), JSON.stringify(r));
    if (r.splash !== want || !(r.shownMs >= 290)) problems.push(`loading screen for ${JSON.stringify(saved)}: ${JSON.stringify(r)}`);
    await page.close();
  }

  // a window that is hidden while it starts gets no frames until the loading screen has gone: nothing may keep asking for them after
  {
    const page = await browser.newPage();
    await page.addInitScript(mockScript(agents));
    await page.addInitScript(() => {
      const raf = window.requestAnimationFrame.bind(window);
      let held = [];
      window.__asked = 0;
      window.requestAnimationFrame = (f) => { window.__asked++; return held ? held.push(f) : raf(f); };
      window.__showWindow = () => { const q = held; held = null; q.forEach((f) => raf(f)); };
    });
    await page.goto(url);
    await page.waitForFunction(() => !document.getElementById('splash'), null, { polling: 50, timeout: 12000 });
    const asked = await page.evaluate(async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      window.__showWindow();
      await wait(1000);
      window.__asked = 0;
      await wait(1000);
      return window.__asked;
    });
    if (process.env.SMOKE_DEBUG) console.log('frames asked for in an idle second after a hidden start', asked);
    if (asked > 10) problems.push(`after a hidden start the idle page asked for ${asked} frames in a second`);
    await page.close();
  }
  await browser.close();
  srv.close();
  if (problems.length) {
    console.error(`UI smoke test failed (${problems.length}):\n- ${[...new Set(problems)].join('\n- ')}`);
    process.exit(1);
  }
  console.log(`UI smoke test passed: ${SCREENS.length} screens x ${SIZES.length} sizes x 2 themes, no errors, no overflow; a streamed reply replaced and moved nothing.`);
})();
