/* Screens and states style-snap drives on top of its base set: the ones that need data (changes, diffs, saved sessions,
 * a chat with tool cards) or a particular action (dialogs, the command palette, an ended session). A rule is only ever
 * judged if something on screen matches it, so more states here means fewer rules nobody has looked at.
 * A step that fails is reported and skipped; it never stops the run. */

/** Runs in the page before the app: answers for the commands the plain stand-in leaves empty. */
const RICH = () => {
  const now = Date.now();
  const cwd = '/home/demo/project';
  const meta = (i, over) => ({ id: 'm' + i, title: ['Fix the login redirect', 'Add CSV export', 'Explain the build', 'Refactor the parser'][i % 4], agentId: i % 2 ? 'gguf' : 'claude-code', agentLabel: i % 2 ? 'Local model' : 'Claude Code', model: 'demo', cwd: i === 3 ? '/home/demo/other' : cwd, startedAt: now - 9e6 * (i + 1), endedAt: now - 8e6 * (i + 1), providerSessionId: 'p' + i, ...over });
  const rich = {
    git_status: { repo: true, root: cwd, branch: 'main', files: [{ code: ' M', file: 'src/app.ts', untracked: false, added: 12, removed: 3 }, { code: 'A ', file: 'src/new.ts', untracked: false, added: 40, removed: 0 }, { code: ' D', file: 'old.md', untracked: false, added: 0, removed: 9 }, { code: '??', file: 'notes/todo.txt', untracked: true, added: null, removed: null }] },
    git_diff: { diff: 'diff --git a/src/app.ts b/src/app.ts\nindex 1..2\n--- a/src/app.ts\n+++ b/src/app.ts\n@@ -1,3 +1,4 @@\n const a = 1;\n-const b = 2;\n+const b = 3;\n+const c = 4;', note: null },
    read_file: { binary: false, text: 'line one\nline two\n\nline four', truncated: true, size: 400000 },
    list_saved_sessions: [0, 1, 2, 3].map((i) => meta(i)),
    list_imports: { sources: [{ id: 'claude', label: 'Claude', available: true, detail: 'found', count: 2 }, { id: 'codex', label: 'Codex', available: false, detail: 'not found', count: 0 }], conversations: [{ id: 'c1', source: 'claude', title: 'Imported chat', project: 'demo', cwd, updatedAt: now - 1e6, sessionId: 'x1', sizeKb: 12 }], hiddenAutomatic: 2, truncated: true },
    read_imported_chat: { messages: [{ role: 'user', text: 'Hello' }, { role: 'assistant', text: '## Hi\n\nThere.' }] },
    read_transcript: { meta: meta(0), text: '> hello\nworld\n' },
    search_transcripts: [{ meta: meta(0), matches: 2, snippets: ['the login redirect', 'redirect loop'] }],
    health_report: { appVersion: '5.0.0', os: 'linux', agents: [{ id: 'claude-code', label: 'Claude Code', command: 'claude', path: '/usr/bin/claude', version: '2.0', signedIn: 'yes', signInHint: null, install: null }, { id: 'codex', label: 'Codex', command: 'codex', path: '/usr/bin/codex', version: '1', signedIn: 'no', signInHint: 'Run codex login', install: null }, { id: 'gemini', label: 'Gemini', command: 'gemini', path: null, version: null, signedIn: 'unknown', signInHint: null, install: 'npm i -g gemini' }], tools: [{ name: 'git', purpose: 'Changes view', path: '/usr/bin/git', version: '2', install: '' }, { name: 'rg', purpose: 'Search', path: null, version: null, install: 'apt install ripgrep' }] },
    check_update: { current: '5.0.0', latest: '5.1.0', available: true, pageUrl: 'https://example.com', notes: '- one\n- two', installerUrl: 'https://example.com/a', installerName: 'a.deb', installerSize: 4e6, checksumUrl: 'https://example.com/a.sha256', method: 'deb' },
    rag_sources: [{ path: '/home/demo/docs', chunks: 120, files: 8 }],
    gemini_status: { connected: false, hint: '' },
  };
  const wrap = () => {
    const core = window.__TAURI__ && window.__TAURI__.core;
    if (!core || core.__rich) return !!core;
    core.__rich = true;
    const o = core.invoke;
    core.invoke = async (n, a) => (n in rich ? structuredClone(rich[n]) : o(n, a));
    return true;
  };
  // the stand-in is installed by an earlier init script, so this normally succeeds at once
  if (!wrap()) { const t = setInterval(() => wrap() && clearInterval(t), 1); }
  try {
    const p = JSON.parse(localStorage.getItem('ezcli.v2') || '{}');
    localStorage.setItem('ezcli.v2', JSON.stringify({ ...p, pinnedSessions: ['m1'] }));
  } catch { /* no storage */ }
};

export async function extraStates({ fresh, snap, click, palette, w, h, tag, model, note }) {
  const wait = (page, ms) => page.waitForTimeout(ms);
  const step = async (name, fn) => { try { await fn(); } catch (e) { note(`${tag} ${name}: ${String(e.message || e).split('\n')[0]}`); } };
  const esc = async (page) => { await page.keyboard.press('Escape'); await wait(page, 150); };
  /** Run a command from the palette by its label. */
  const command = async (page, label) => {
    await page.evaluate(() => document.getElementById('paletteBtn').click());
    await page.fill('dialog.palette input', label);
    await page.keyboard.press('Enter');
    await wait(page, 500);
  };

  // home with saved sessions, the command palette and the dialogs it opens
  let page = await fresh(palette, w, h, RICH);
  await step('home-data', () => snap(page, 'home-data', tag));
  await step('palette', async () => { await page.evaluate(() => document.getElementById('paletteBtn').click()); await snap(page, 'cmd-palette', tag); await page.fill('dialog.palette input', 'zzzz'); await snap(page, 'cmd-palette-empty', tag); await esc(page); });
  for (const [name, label] of [['sessions', 'Sessions and history'], ['instructions', 'Project instructions'], ['updates', 'Check for updates'], ['health', 'Health check'], ['prompts', 'Prompt library'], ['meters', 'Usage meters'], ['search-past', 'Search past sessions']]) {
    await step(name, async () => {
      await command(page, label);
      await snap(page, name, tag);
      if (name === 'sessions') {
        await click(page, '#sessionsList > *'); await snap(page, 'sessions-selected', tag);
        const box = await page.$('dialog[open] input[type="search"], dialog[open] input');
        if (box) { await box.fill('redirect'); await wait(page, 500); await snap(page, 'sessions-search', tag); }
      }
      if (name === 'prompts') { await click(page, 'dialog[open] .prompt-list button'); await snap(page, 'prompts-selected', tag); }
      if (name === 'search-past') { const box = await page.$('dialog[open] input'); if (box) { await box.fill('redirect'); await wait(page, 500); await snap(page, 'search-results', tag); await click(page, 'dialog[open] .search-hit'); await snap(page, 'search-view', tag); } }
      for (let i = 0; i < 3; i++) await esc(page);
    });
  }
  await step('onboarding', async () => {
    await page.evaluate(() => document.getElementById('onboardingSheet').showModal());
    await snap(page, 'onboarding', tag); await esc(page);
  });
  await page.close();

  // files and changes: viewer, diff, review popover
  page = await fresh(palette, w, h, RICH);
  await step('open-chat', async () => {
    await page.evaluate(async (m) => { await window.ezcli.createSession('gguf', { modelId: m }); }, model);
    await wait(page, 1500);
  });
  await step('files', async () => {
    await page.keyboard.press('Control+Alt+b'); await wait(page, 400);
    await click(page, '[data-xtab="files"]'); await snap(page, 'files-data', tag);
    await click(page, '#explorerContent [data-path*="README"], #explorerContent button:has-text("README.md")'); await wait(page, 400); await snap(page, 'file-view', tag);
    await click(page, '#viewerBack');
    await click(page, '[data-xtab="changes"]'); await wait(page, 500); await snap(page, 'changes-data', tag);
    await click(page, '#explorerContent .change-row, #explorerContent [data-file]'); await wait(page, 500); await snap(page, 'diff-view', tag);
    await click(page, '#viewerBack');
    await click(page, '#explorerClose');
    await click(page, '#headChanges'); await snap(page, 'review-pop', tag); await esc(page);
  });
  await step('menus', async () => {
    await click(page, '#btnEffort'); await snap(page, 'effort-menu', tag); await esc(page);
    await click(page, '#ptyTools'); await click(page, '#btnKb'); await snap(page, 'knowledge', tag); await esc(page);
    await page.fill('#ptyInput', '/'); await wait(page, 300); await snap(page, 'slash', tag); await page.fill('#ptyInput', '');
    await page.keyboard.press('Control+Shift+F'); await wait(page, 300); await snap(page, 'find', tag); await esc(page);
    await page.dblclick('#headTitle', { timeout: 1500 }).catch(() => {}); await snap(page, 'head-rename', tag); await esc(page);
    await page.click('.rail-session', { button: 'right', timeout: 1500 }).catch(() => {}); await snap(page, 'rail-menu', tag); await esc(page);
  });
  await step('second-and-exited', async () => {
    const first = await page.evaluate(() => window.ezcli.state.activeId);
    await page.evaluate(async (m) => { await window.ezcli.createSession('gguf', { modelId: m }); }, model);
    await wait(page, 1200);
    await page.evaluate((id) => { const s = window.ezcli.state.sessions.find((x) => x.id === id); window.__emit('pty-data:' + s.ptyId, 'output while you were away\r\n'); }, first);
    await wait(page, 500); await snap(page, 'two-sessions', tag);
    await page.evaluate(() => { const st = window.ezcli.state; const s = st.sessions.find((x) => x.id === st.activeId); window.__emit('pty-exit:' + s.ptyId, 1); });
    await wait(page, 900); await snap(page, 'exited', tag);
  });
  await page.close();

  // a chat with every kind of card, from a CLI that keeps a readable log
  page = await fresh(palette, w, h, RICH);
  await step('cards', async () => {
    await page.evaluate(async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      await window.ezcli.createSession('claude-code', {});
      await wait(900);
      const st = window.ezcli.state, s = st.sessions.find((x) => x.id === st.activeId), chat = window.ezcli.ChatView, c = chat.st(s);
      const ev = (kind, i, over) => ({ kind, id: 'e' + i, text: '', tool: '', error: false, ts: new Date().toISOString(), detail: '', ...over });
      const events = [];
      for (let i = 0; i < 62; i++) events.push(ev(i % 2 ? 'assistant' : 'user', i, { text: 'Message ' + i }));
      events.push(ev('user', 70, { text: Array.from({ length: 20 }, (_, i) => 'pasted line ' + i).join('\n') }));
      events.push(ev('tool', 71, { tool: 'Bash', text: 'npm test', detail: '' }), ev('tool', 72, { tool: 'Edit', text: 'src/app.ts', detail: '-const b = 2;\n+const b = 3;\n+const c = 4;' }), ev('tool', 73, { tool: 'Read', text: 'README.md' }), ev('tool', 74, { tool: 'Grep', text: 'TODO' }));
      events.push(ev('assistant', 80, { text: 'A [link](https://example.com), `code`, *em* and ~~gone~~.\n\n### Smaller\n\n---\n\n- [ ] task\n\n```diff\n-a\n+b\n```' }));
      events.push(ev('user', 81, { text: 'again' }), ev('tool', 82, { tool: 'Bash', text: 'ls' }));
      c.events = events;
      c.results = new Map([['e71', { text: 'ok', error: false }], ['e72', { text: '', error: false }], ['e73', { text: 'boom', error: true }]]);
      for (const k of ['t63', 't64', 't65']) chat.open.add(k);
      c.ver = 1; s.providerSessionId = ''; s.queue = ['and then tidy up'];
      chat.apply(true);
      window.ezcli.ChatView.apply(true);
    });
    await wait(page, 700); await snap(page, 'chat-cards', tag);
    for (const e of await page.$$('.cm-tools > summary, .cm-tool summary, .cm-think > summary')) await e.click({ timeout: 800 }).catch(() => {});
    await wait(page, 300); await snap(page, 'chat-cards-open', tag);
    await click(page, '.cm-more'); await snap(page, 'chat-more', tag);
    await page.evaluate(() => { const st = window.ezcli.state, s = st.sessions.find((x) => x.id === st.activeId); s.runAsk = { kind: 'RUN', cmd: 'rm build' }; s.working = true; window.ezcli.ChatView.apply(true); });
    await wait(page, 500); await snap(page, 'chat-ask', tag);
    await page.keyboard.press('Control+Shift+F'); await wait(page, 300); await page.keyboard.type('Message'); await wait(page, 400); await snap(page, 'chat-find', tag); await esc(page);
  });
  await page.close();
}
