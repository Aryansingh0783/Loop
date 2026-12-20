import { appendLoadLog, crashPlan, LOAD_WINDOW_MS, loadFailureNotice } from '../core/crash';
import { echoKey } from '../core/echo';
import { freshModeId, isContinuationMode } from '../lib/session-routing';
import { late } from '../late';
import { addSession, setActive } from '../stores/app';
import type { Session } from '../stores/app';
import { $, active, agent, autoGrow, basename, createTerminal, emit, fetchCatalog, fmtAgo, invoke, isCatalogModelId, isMeaningfulTerminalTitle, listen, modelLabel, notInstalledToast, openMenu, pick, prefs, recordUsage, refreshGit, renderContext, renderHead, renderSpaces, renderStatus, renderTabs, renderView, resolveRequiredModel, safe, savePrefs, selectSpace, sendText, shownTitle, sleep, space, spaceSessions, state, syncGpu, toast, updateTabMeta, Usage, WINDOW_PARAMS } from '../app';
/* --------------------------------------------------------------- sessions */

/** Put a parked tab's saved terminal text back on screen, so closing the app
 *  does not lose what the conversation looked like. */
export async function restoreSavedText(s) {
  const dim = (t) => `\x1b[38;2;139;145;160m${t}\x1b[0m`;
  const hint = s.providerSessionId
    ? 'Resume continues the same conversation.'
    : 'Resume starts the CLI again in this folder.';
  let saved = '';
  if (s.transcriptId) {
    try {
      saved = (await invoke('read_transcript', { id: s.transcriptId })).text || '';
    } catch {
      /* no saved copy yet: the tab was never run, or the file was deleted */
    }
  }
  if (saved.trim()) {
    s.term.write(saved.replace(/\r?\n/g, '\r\n'));
    s.term.write(`\r\n${dim('── restored from your last session ──')}\r\n`);
  }
  s.term.writeln(dim(`Session from your last run. ${hint}`));
  s.term.scrollToBottom();
}

/** Materialize a parked snapshot as a session shell. No PTY, no listeners,
 *  until the user clicks Resume. Visuals and tab metadata work from the
 *  snapshot so the workspace reads the same as it did at shutdown. */
export function buildParked(sn) {
  const a = agent(sn.agentId);
  if (!a) return null;
  const host = document.createElement('div');
  host.className = 'term-host';
  host.style.visibility = 'hidden';
  $('termHosts').appendChild(host);

  const { term, fit } = createTerminal(host);


  const s: Session = {
    id: sn.id || `t${++state.seq}`,
    ptyId: null,
    launchEpoch: 0,
    spaceId: sn.spaceId,
    agentId: sn.agentId,
    modelId: sn.modelId,
    modeId: sn.modeId,
    effortId: sn.effortId || pick(a).effort,
    cwd: sn.cwd,
    title: shownTitle(sn.title, sn.modelId && a.requiresModelSelection ? modelLabel(a, sn.modelId) : a.label),
    status: 'parked',
    exitCode: sn.exitCode,
    startedAt: sn.lastActive || Date.now(),
    lastOutputAt: sn.lastActive || 0,
    working: false,
    unseen: false,
    command: '',
    pendingPrompt: '',
    draft: '',
    context: [],
    // Image paths are deliberately transient: unlike prompt history or parked
    // session metadata, a selected local image is never written to localStorage.
    imageRefs: [],
    // The CLI's own conversation id and ezCLI's saved copy of this tab, so the
    // conversation survives the app closing.
    providerSessionId: sn.providerSessionId || '',
    resumeNext: Boolean(sn.providerSessionId),
    transcriptId: sn.transcriptId || '',
    prompts: Array.isArray(sn.prompts) ? sn.prompts : [],
    usage: Usage.createUsageState(),
    pcControl: false,
    term,
    fit,
    host,
    unlisten: []
  };
  restoreSavedText(s);
  // Keep the id generator ahead of any imported id so future tabs don't collide.
  const n = Number(String(s.id).replace(/[^0-9]/g, '')) || 0;
  if (n > state.seq) state.seq = n;
  addSession(s);

  term.onData((d) => s.ptyId && invoke('send_input', { id: s.ptyId, data: d }).catch(() => {}));
  term.onScroll(() => s.id === state.activeId && updateScrollButton(s));
  return s;
}

/** What a new tab may be given instead of the saved picks for its agent. */
export interface NewSessionOptions {
  modelId?: string;
  modeId?: string;
  effortId?: string;
  spaceId?: string;
  cwd?: string;
  title?: string;
  prompt?: string;
  /** The CLI's own conversation id to reopen. */
  resumeId?: string;
  /** A continue/resume mode is normally swapped for a fresh one; this keeps it. */
  allowContinuation?: boolean;
}
export async function createSession(agentId, opts: NewSessionOptions = {}) {
  const a = agent(agentId);
  if (!a) return null;
  if (!a.available) {
    // llama.cpp runs the model files found on this PC: offer to install it, and start this chat afterwards
    if (a.id === 'gguf' && typeof late.Models !== 'undefined') {
      late.Models.needLlama(opts.modelId);
      return null;
    }
    if (a.id === 'hermes' && typeof late.Installer !== 'undefined') {
      late.Installer.open(a.id, { then: () => void createSession(agentId, opts) });
      return null;
    }
    notInstalledToast(a);
    return null;
  }
  const p = pick(a);
  const selectedModel = await resolveRequiredModel(a, opts.modelId || p.model);
  if (a.requiresModelSelection && !selectedModel) return null;
  const requestedModeId = opts.modeId ?? p.mode;
  // Only the home picker can deliberately ask to reopen a provider-side
  // conversation. Every other source of a new tab is a fresh CLI session.
  const modeId = opts.allowContinuation && isContinuationMode(a, requestedModeId)
    ? requestedModeId
    : freshModeId(a, requestedModeId);
  const sp = space(opts.spaceId) || space();
  const host = document.createElement('div');
  host.className = 'term-host';
  host.style.visibility = 'hidden';
  $('termHosts').appendChild(host);

  const { term, fit } = createTerminal(host);

  const count = state.sessions.filter((x) => x.agentId === agentId).length + 1;
  const s: Session = {
    id: `t${++state.seq}`,
    ptyId: null,
    launchEpoch: 0,
    spaceId: sp.id,
    agentId,
    modelId: selectedModel,
    modeId,
    effortId: opts.effortId ?? p.effort,
    cwd: opts.cwd || sp.path,
    title: opts.title || (a.requiresModelSelection && selectedModel ? modelLabel(a, selectedModel) : `${a.label} ${count}`),
    status: 'starting',
    exitCode: null,
    startedAt: Date.now(),
    lastOutputAt: 0,
    working: false,
    unseen: false,
    command: '',
    pendingPrompt: opts.prompt || '',
    draft: '',
    context: [],
    // Image paths are deliberately transient: unlike prompt history or parked
    // session metadata, a selected local image is never written to localStorage.
    imageRefs: [],
    // Set when continuing a conversation the CLI already knows by id.
    providerSessionId: opts.resumeId || '',
    resumeNext: Boolean(opts.resumeId),
    transcriptId: '',
    prompts: opts.prompt ? [opts.prompt] : [],
    usage: Usage.createUsageState(),
    pcControl: false,
    term,
    fit,
    host,
    unlisten: []
  };
  addSession(s);

  term.onData((d) => s.ptyId && invoke('send_input', { id: s.ptyId, data: d }).catch(() => {}));
  term.onScroll(() => s.id === state.activeId && updateScrollButton(s));
  term.onTitleChange((t) => {
    // Some CLIs set a meaningful terminal title; adopt it unless renamed.
    if (!opts.title && isMeaningfulTerminalTitle(t)) {
      s.title = t.trim();
      renderTabs();
      if (s.id === state.activeId) renderHead();
    }
  });

  selectSession(s.id);
  requestAnimationFrame(() => launch(s));
  return s;
}

/** Invalidate an in-flight launch before replacing or closing its session. */
export function invalidateLaunch(s) {
  s.launchEpoch = Number.isSafeInteger(s.launchEpoch) ? s.launchEpoch + 1 : 1;
  return s.launchEpoch;
}

/** Spawn (or respawn) the CLI behind a session. Each launch gets a fresh
 *  pty id and epoch so a late async result cannot touch a newer process. */
export async function launch(s) {
  const launchEpoch = invalidateLaunch(s);
  const isCurrentLaunch = () => s.launchEpoch === launchEpoch;
  if (s.ptyId) invoke('set_pc_control', { sessionId: s.ptyId, enabled: false }).catch(() => {});
  // The backend only passes a catalog model if it fetched that catalog itself;
  // make sure it has, or the session would quietly start on the default model.
  const la = agent(s.agentId);
  if (la && la.requiresModelSelection) {
    const selectedModel = await resolveRequiredModel(la, s.modelId, { quiet: true });
    if (!isCurrentLaunch()) return false;
    if (!selectedModel) {
      s.status = 'error';
      s.term.write(`\r\n\x1b[38;2;231;163;163mChoose a live ${la.label} model from the Model menu before launching this session.\x1b[0m\r\n`);
      updateTabMeta(s);
      renderSpaces();
      if (s.id === state.activeId) {
        renderHead();
        renderStatus();
      }
      return false;
    }
    s.modelId = selectedModel;
  } else if (la && isCatalogModelId(la, s.modelId) && !state.catalogs[la.id]) {
    await fetchCatalog(la, { quiet: true });
    if (!isCurrentLaunch()) return false;
  }
  for (const un of s.unlisten.splice(0)) safe(un);
  // A relaunch creates a fresh underlying CLI session, so observed metrics
  // must not leak from the prior process into this one.
  s.usage = Usage.createUsageState();
  s.pcControl = false;
  s.connectorsActive = [];
  // Window-unique: every window numbers its tabs from 1, and the backend
  // keeps one session table for all windows.
  const ptyId = `p${WINDOW_PARAMS.get('window') || 1}-${++state.seq}`;
  s.ptyId = ptyId;
  s.status = 'starting';
  if (s === active()) renderHead();
  s.startedAt = Date.now();
  s.exitCode = null;
  s.loadLog = ''; // a new process: nothing a previous one printed may explain how this one ends

  if (!(await attachPty(s, ptyId, isCurrentLaunch))) return false;

  try {
    s.fit.fit();
  } catch {
    /* geometry races are retried on resize */
  }
  // Conversation memory: resume the CLI's own conversation when we know its id,
  // otherwise start under an id we choose (Claude Code) so it can be resumed
  // later. Codex picks its own id; sessions.js reads it back after launch.
  const la2 = agent(s.agentId);
  let sessionId = '';
  let resuming = false;
  if (s.resumeNext && s.providerSessionId && la2 && la2.sessionResume) {
    // Only resume a conversation the CLI actually stored; a tab that ran nothing
    // but local commands has none, and starting fresh beats an empty screen.
    const stored = await invoke('provider_session_exists', { agentId: s.agentId, sessionId: s.providerSessionId }).catch(() => true);
    if (!isCurrentLaunch()) return false;
    if (stored) {
      sessionId = s.providerSessionId;
      resuming = true;
    } else {
      s.term.writeln('\x1b[38;2;106;106;112m(That conversation was never stored by the CLI, so this starts a new one.)\x1b[0m');
      s.providerSessionId = '';
    }
  }
  if (!resuming) {
    if (la2 && la2.sessionNew) {
      s.providerSessionId = crypto.randomUUID();
      sessionId = s.providerSessionId;
    } else {
      // A fresh launch is a new conversation; Codex's id is found after it starts.
      s.providerSessionId = '';
    }
  }
  s.resumeNext = false;
  // a new process: the previous one's speed readings do not describe it
  s.genSpeed = 0;
  s.tokSamples = [];
  try {
    const r = await invoke('start_session', {
      id: ptyId,
      agentId: s.agentId,
      modelId: s.modelId,
      modeId: s.modeId,
      effortId: s.effortId,
      cwd: s.cwd,
      cols: s.term.cols,
      rows: s.term.rows,
      pcControl: Boolean(s.wantPcControl),
      // Every enabled connector is on by default whenever configured in
      // Settings: no per-session opt-in. s.connectorsOff is an explicit
      // opt-OUT for one tab.
      connectors:
        !s.connectorsOff && (prefs.connectors || []).some((c) => c.enabled && c.url)
          ? prefs.connectors.filter((c) => c.enabled && c.url).map((c) => ({ name: c.name || 'Connector', url: c.url }))
          : null,
      providerSessionId: sessionId || null,
      resume: resuming
    });
    if (!isCurrentLaunch() || s.ptyId !== ptyId) {
      invoke('kill_session', { id: ptyId }).catch(() => {});
      return false;
    }
    s.status = 'running';
    s.command = r.command;
    s.cwd = r.cwd;
    s.pcControl = Boolean(r.pcControl);
    s.connectorsActive = r.connectorsActive || [];
    if (s.pendingPrompt) {
      // If the CLI never goes quiet, deliver the first message anyway.
      setTimeout(() => deliverPending(s), 10000);
    }
    emit('launched', s);
  } catch (err) {
    if (!isCurrentLaunch() || s.ptyId !== ptyId) {
      invoke('kill_session', { id: ptyId }).catch(() => {});
      return false;
    }
    s.status = 'error';
    // A failed launch must not leave a pending PC-control request behind.
    s.wantPcControl = false;
    s.connectorsOff = false;
    s.term.write(`\r\n\x1b[38;2;231;163;163m${String(err).replace(/\n/g, '\r\n')}\x1b[0m\r\n`);
  }
  updateTabMeta(s);
  renderSpaces();
  if (s.id === state.activeId) {
    renderHead();
    renderStatus();
  }
  return s.status === 'running';
}

/** Subscribe a session to a PTY's output and exit events. Used by launch()
 *  and by a window that adopts a running PTY moved from another window. */
export async function attachPty(s, ptyId, isCurrentLaunch = () => true) {
  const unlistenData = await listen(`pty-data:${ptyId}`, (e) => {
    if (!isCurrentLaunch() || s.ptyId !== ptyId) return;
    s.term.write(e.payload);
    // a local model's recent output, kept to explain a model file that will not load (see core/crash.ts)
    if (s.agentId === 'gguf' && Date.now() - (s.startedAt || 0) < LOAD_WINDOW_MS) s.loadLog = appendLoadLog(s.loadLog, e.payload);
    const usageChanged = Usage.ingest(s.usage, e.payload, false);
    s.lastOutputAt = Date.now();
    if (!s.working) {
      s.working = true;
      updateTabMeta(s);
      renderSpaces();
      if (s.id === state.activeId) renderStatus();
    }
    if (s.id !== state.activeId || !document.hasFocus()) {
      if (!s.unseen && s.id !== state.activeId) {
        s.unseen = true;
        updateTabMeta(s);
      }
    }
    if (s.id === state.activeId) {
      updateScrollButton(s);
      if (usageChanged) renderStatus();
    }
    emit('output', s, e.payload);
  });
  if (!isCurrentLaunch()) {
    safe(unlistenData);
    return false;
  }
  s.unlisten.push(unlistenData);
  const unlistenExit = await listen(`pty-exit:${ptyId}`, (e) => {
    if (!isCurrentLaunch() || s.ptyId !== ptyId) return;
    invoke('set_pc_control', { sessionId: ptyId, enabled: false }).catch(() => {});
    s.pcControl = false;
    s.connectorsActive = [];
    // Consent covers one process. Relaunching after an exit asks again.
    s.wantPcControl = false;
    s.connectorsOff = false;
    Usage.ingest(s.usage, '', true);
    s.status = 'exited';
    s.exitCode = e.payload;
    s.working = false;
    s.term.write(`\r\n\x1b[38;2;106;106;112m── process exited (code ${e.payload}) ──\x1b[0m\r\n`);
    // llama.cpp itself crashed (access violation, segfault, abort): see core/crash.ts for the policy
    const ag = agent(s.agentId);
    const plan = crashPlan({
      agentId: s.agentId,
      modeId: s.modeId,
      exitCode: e.payload,
      modes: ((ag && ag.modes) || []).map((m) => m.id),
      alreadyFailedOver: Boolean(s.crashFailover)
    });
    if (plan.kind !== 'none') s.term.write(`\r\n\x1b[38;2;230;180;80m${plan.notice.replace(/\n/g, '\r\n')}\x1b[0m\r\n`);
    if (plan.kind === 'none' && s.agentId === 'gguf' && e.payload !== 0) {
      // the last output can arrive just after the exit event: give it a moment before reading the log
      setTimeout(() => {
        if (s.ptyId !== ptyId) return;
        const loadNotice = loadFailureNotice(s.agentId, e.payload, s.loadLog);
        if (loadNotice) s.term.write(`\r\n\x1b[38;2;230;180;80m${loadNotice.replace(/\n/g, '\r\n')}\x1b[0m\r\n`);
      }, 400);
    }
    if (plan.kind === 'failover') {
      s.crashFailover = true;
      s.modeId = plan.toMode;
      toast(`${s.title}: llama.cpp crashed on the GPU. Restarting on the CPU.`, 'error');
      // after this handler has finished with the dead process
      setTimeout(() => {
        if (s.ptyId === ptyId && s.status === 'exited') restartSession(s).catch((err) => toast(String(err), 'error'));
      }, 0);
    }
    recordUsage(s);
    updateTabMeta(s);
    renderSpaces();
    if (s.id === state.activeId) {
      renderHead();
      renderStatus();
    } else {
      toast(`${s.title} exited (code ${e.payload})`, e.payload === 0 ? '' : 'error', () => {
        selectSpace(s.spaceId);
        selectSession(s.id);
      });
    }
    emit('exit', s, e.payload);
  });
  if (!isCurrentLaunch()) {
    safe(unlistenExit);
    return false;
  }
  s.unlisten.push(unlistenExit);
  return true;
}

/** What is on a session's visible terminal screen, as plain text. A TUI draws
 *  a question wherever it likes (Codex puts its prompt at the top of an
 *  otherwise empty screen), so look at every visible row, not just the bottom. */
export function screenTail(s, count = s.term.rows) {
  const b = s.term.buffer.active;
  const lines = [];
  for (let i = Math.max(0, b.length - count); i < b.length; i++) {
    const l = b.getLine(i);
    const t = l ? l.translateToString(true).trim() : '';
    if (t) lines.push(t);
  }
  return lines.join('\n');
}

/** A CLI can stop on its own question (update, trust this folder, sign in)
 *  where Enter means "yes". Text sent then would answer it by accident: Codex's
 *  update prompt defaults to "Update now", which runs `npm install -g`. */
export function cliBlocker(s) {
  const text = screenTail(s);
  if (/update available/i.test(text) && /esc skip|skip until next version/i.test(text)) return { kind: 'update' };
  if (/yes, i trust this folder|do you trust the files in this folder|trust this folder/i.test(text)) return { kind: 'trust', hint: 'confirm whether you trust this folder' };
  if (/press enter to log ?in|please (log|sign) ?in to continue/i.test(text)) return { kind: 'login', hint: 'sign in' };
  return null;
}

/** True when it is safe to send. An update prompt is skipped with Esc (the
 *  harmless choice); every other question is left for the user to answer. */
export async function prepareToSend(s, { quiet = false } = {}) {
  for (let i = 0; i < 3; i++) {
    const block = cliBlocker(s);
    if (!block) return true;
    if (block.kind !== 'update') {
      if (!quiet) toast(`${(agent(s.agentId) || {}).label || 'The CLI'} is waiting for you to ${block.hint}. Answer it in the terminal, then send again.`, 'error');
      return false;
    }
    await invoke('send_input', { id: s.ptyId, data: '\x1b' }).catch(() => {});
    await sleep(700);
  }
  return !cliBlocker(s);
}

/** A CLI that is still drawing its first screen can swallow what is typed at it (OpenCode does). After
 *  the first message is sent, look for it on screen; if it is not there, the CLI never got it, so type
 *  it again once the screen has settled. Seen on screen means delivered, so nothing is sent twice. */
export async function confirmFirstMessage(s, text) {
  const key = echoKey(text);
  if (key.length < 6) return;
  const ptyId = s.ptyId;
  const shown = () => screenTail(s, s.term.rows * 3).replace(/\s+/g, ' ').includes(key);
  for (let tries = 0; tries < 3; tries++) {
    await sleep(2500);
    if (s.ptyId !== ptyId || s.status !== 'running' || shown()) return;
    if (cliBlocker(s)) return;
    const bracketed = Boolean(s.term.modes && s.term.modes.bracketedPasteMode);
    const body = text.replace(/\r?\n/g, bracketed ? '\r' : ' ');
    await invoke('send_input', { id: ptyId, data: bracketed ? `\x1b[200~${body}\x1b[201~` : body }).catch(() => {});
    await sleep(600);
    if (s.ptyId !== ptyId) return;
    await invoke('send_input', { id: ptyId, data: '\r' }).catch(() => {});
  }
}

/** Deliver the first message typed on the home screen once the CLI is ready.
 *  If the CLI is stuck on a question, keep the message and try again. */
export async function deliverPending(s) {
  if (!s.pendingPrompt || s.status !== 'running' || s.delivering) return;
  s.delivering = true;
  try {
    for (let tries = 0; tries < 60 && s.pendingPrompt && s.status === 'running'; tries++) {
      if (await prepareToSend(s, { quiet: tries !== 0 })) {
        const text = s.pendingPrompt;
        s.pendingPrompt = '';
        await sendText(s, text);
        await confirmFirstMessage(s, text);
        return;
      }
      await sleep(2500);
    }
  } finally {
    s.delivering = false;
  }
}

/** Stop a process immediately and invalidate any launch that has not finished. */
export function stopSession(s) {
  if (!s || !s.ptyId) return false;
  const ptyId = s.ptyId;
  invalidateLaunch(s);
  if (s.status === 'running') recordUsage(s);
  s.ptyId = null;
  s.status = 'exited';
  s.exitCode = null;
  s.working = false;
  s.wantPcControl = false;
  s.pcControl = false;
  s.connectorsOff = false;
  s.connectorsActive = [];
  for (const un of s.unlisten.splice(0)) safe(un);
  s.term.write('\r\n\x1b[38;2;106;106;112m── stopped by user ──\x1b[0m\r\n');
  updateTabMeta(s);
  renderSpaces();
  if (s.id === state.activeId) {
    renderHead();
    renderStatus();
  }
  invoke('kill_session', { id: ptyId }).catch(() => {});
  return true;
}

export async function restartSession(s, { keepPcControl = false, keepConnectorsOff = false } = {}) {
  const a = agent(s.agentId);
  const selectedModel = await resolveRequiredModel(a, s.modelId);
  if (a && a.requiresModelSelection && !selectedModel) return false;
  if (selectedModel) s.modelId = selectedModel;
  // PC-control consent covers one process; only its own chip may carry a
  // fresh grant into the next launch. Connectors are the opposite: on by
  // default, so a restart not triggered by the Connectors chip itself drops
  // any opt-out and reattaches them.
  if (!keepPcControl) s.wantPcControl = false;
  if (!keepConnectorsOff) s.connectorsOff = false;
  invalidateLaunch(s);
  if (s.ptyId) await invoke('kill_session', { id: s.ptyId }).catch(() => {});
  s.term.write('\r\n\x1b[38;2;106;106;112m── restarting ──\x1b[0m\r\n');
  return launch(s);
}

export function selectSession(id) {
  const prev = active();
  if (prev) prev.draft = $('ptyInput').value;
  // The store ignores a tab that no longer exists, so a late callback cannot select nothing.
  const s = setActive(id);
  id = s ? s.id : null;
  for (const x of state.sessions) x.host.style.visibility = x.id === id ? 'visible' : 'hidden';
  $('ptyInput').value = s ? s.draft : '';
  autoGrow($('ptyInput'));
  renderContext();
  renderTabs();
  renderSpaces();
  renderView();
  if (s) {
    requestAnimationFrame(() => {
      fitSession(s);
      syncGpu();
      s.term.focus();
      updateScrollButton(s);
    });
  } else {
    syncGpu();
  }
}

export async function closeSession(id, { quiet = false } = {}) {
  const i = state.sessions.findIndex((s) => s.id === id);
  if (i === -1) return;
  const s = state.sessions[i];
  emit('closing', s);
  invalidateLaunch(s);
  if (s.status === 'running') recordUsage(s);
  if (s.ptyId) invoke('set_pc_control', { sessionId: s.ptyId, enabled: false }).catch(() => {});
  if (s.ptyId) invoke('kill_session', { id: s.ptyId }).catch(() => {});
  for (const un of s.unlisten) safe(un);
  s.term.dispose();
  s.host.remove();
  state.sessions = state.sessions.filter((x) => x !== s);

  const entry = {
    agentId: s.agentId,
    modelId: s.modelId,
    modeId: s.modeId,
    effortId: s.effortId,
    cwd: s.cwd,
    spaceId: s.spaceId,
    title: s.title,
    closedAt: Date.now()
  };
  prefs.closed.unshift(entry);
  prefs.closed = prefs.closed.slice(0, 25);
  savePrefs();
  if (!quiet) toast(`Closed “${s.title}”`, '', () => reopenClosed(entry), 'Undo');

  if (state.activeId === id) {
    const siblings = spaceSessions(s.spaceId);
    const next = siblings.length ? siblings[Math.min(i, siblings.length - 1)] : null;
    // index above is global; fall back to the last sibling if it overshot
    selectSession(next ? next.id : null);
  } else {
    renderTabs();
    renderSpaces();
  }
}

export function reopenClosed(entry) {
  prefs.closed = prefs.closed.filter((c) => c !== entry);
  savePrefs();
  if (entry.spaceId && space(entry.spaceId) && entry.spaceId !== prefs.activeSpace) selectSpace(entry.spaceId);
  createSession(entry.agentId, {
    modelId: entry.modelId,
    modeId: entry.modeId,
    effortId: entry.effortId,
    cwd: entry.cwd,
    title: entry.title
  });
}

export function closedTabsMenu(anchor) {
  openMenu(anchor, {
    title: 'Closed tabs',
    search: 'Search closed tabs',
    empty: 'Nothing closed yet.',
    items: prefs.closed.map((c) => ({
      label: c.title,
      hint: `${basename(c.cwd)} · ${fmtAgo(c.closedAt)}`,
      run: () => reopenClosed(c)
    }))
  });
}

export function fitSession(s) {
  if (!s) return;
  try {
    s.fit.fit();
  } catch {
    return;
  }
  if (s.ptyId && s.status === 'running') {
    invoke('resize_session', { id: s.ptyId, cols: s.term.cols, rows: s.term.rows }).catch(() => {});
  }
  if (s.id === state.activeId) renderStatus();
}
// A declaration, not a const, so the compare grid can extend it.
export function fitActive() {
  return fitSession(active());
}

export function updateScrollButton(s) {
  const b = s.term.buffer.active;
  $('scrollBottom').hidden = b.viewportY >= b.baseY;
}

/** One-second heartbeat: settles "working" into idle and ticks tab clocks. */
export function tick() {
  const now = Date.now();
  let changed = false;
  for (const s of state.sessions) {
    if (s.working && now - s.lastOutputAt > 1500) {
      s.working = false;
      changed = true;
      onIdle(s);
    }
    if (s.status === 'running') updateTabMeta(s);
  }
  if (changed) {
    renderSpaces();
    renderStatus();
  }
}

let gitTimer = 0;
export function onIdle(s) {
  // A conservative multi-line summary is held until the terminal goes quiet,
  // so a single labelled value can never be mistaken for complete telemetry.
  Usage.ingest(s.usage, '', true);
  deliverPending(s);
  emit('idle', s);
  // The agent probably just edited files; refresh the change count.
  if (s.spaceId === prefs.activeSpace) {
    clearTimeout(gitTimer);
    gitTimer = setTimeout(refreshGit, 400);
  }
}

/** Lets a feature module wrap or replace `fitActive` (ES imports are read-only). */
export function __set_fitActive(value) {
  // @ts-expect-error A function declaration can be reassigned at run time; this is how a feature wraps a core function.
  fitActive = value;
  return value;
}
