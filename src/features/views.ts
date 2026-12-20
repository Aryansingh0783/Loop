import { late } from '../late';
import { $, active, label, agent, autoGrow, effortLabel, emit, esc, ICONS, modelLabel, ollamaRouteAdvice, pick, preferredTarget, prefs, renderComposerStatus, sessionDot, space, spaceSessions, state, tabCount, Usage } from '../app';
/* ------------------------------------------------------------------ views */

export function renderView() {
  const s = active();
  $('home').classList.toggle('is-hidden', Boolean(s));
  $('workspace').classList.toggle('is-active', Boolean(s));
  renderSessionAgentNotice(s);
  renderHead();
  renderStatus();
  emit('view', s);
}

export function renderSessionAgentNotice(s = active()) {
  const notice = $('sessionAgentNotice');
  if (!notice) return;
  const isGemini = Boolean(s && s.agentId === 'gemini');
  const isOllamaCloud = Boolean(s && s.agentId === 'ollama-cloud');
  notice.hidden = !isGemini && !isOllamaCloud;
  if (!isGemini) notice.classList.remove('gem-notice');
  if (isGemini && typeof late.GeminiSetup !== 'undefined') {
    late.GeminiSetup.render(notice, s);
  } else {
    notice.innerHTML = isOllamaCloud
      ? '<strong>Ollama Cloud:</strong> This tab launches a remote model. It requires an Ollama sign-in from your own terminal (<code>ollama signin</code>); Loop never handles your account or API key.'
      : '';
  }
}

/* The home greeting changes the way Claude's does: a line for the time of day, now and then a
 * friendlier one, with your name. One line is chosen per launch (and re-chosen when the part of
 * the day changes), so it never flickers when the screen redraws. The name is the one set in
 * Settings, else the folder name of your user account. */
const GREETINGS = {
  early: ['Working late, {n}?', 'Burning the midnight oil, {n}?', 'Still up, {n}?', 'Night owl hours, {n}', 'Late one, {n}?'],
  morning: ['Good morning, {n}', 'Morning, {n}', 'Early start, {n}?', 'Ready for a good one, {n}?', 'Hi {n}, fresh start'],
  afternoon: ['Good afternoon, {n}', 'Afternoon, {n}', 'Back at it, {n}', 'How is the day going, {n}?', 'Hi {n}, keep it rolling'],
  evening: ['Good evening, {n}', 'Evening, {n}', 'Still building, {n}?', 'Winding down, {n}?', 'Hi {n}, one more thing?'],
  any: ['Welcome back, {n}', 'Hello, {n}', "What's on your mind, {n}?", 'Ready when you are, {n}', 'What shall we make, {n}?']
};
function homeName() {
  // Only a name the person gave. Guessing from the Windows account folder showed whatever
  // name the PC was set up with, which is often not theirs.
  return String(prefs.displayName || '').trim().slice(0, 24);
}
const greetingCache = { key: '', text: '' };
function homeGreeting() {
  const h = new Date().getHours();
  const part = h < 5 ? 'early' : h < 12 ? 'morning' : h < 18 ? 'afternoon' : 'evening';
  const name = homeName();
  const key = `${part}|${name}`;
  if (greetingCache.key !== key) {
    // the time-of-day lines are twice as likely as the general ones
    const pool = [...GREETINGS[part], ...GREETINGS[part], ...GREETINGS.any];
    let line = pool[Math.floor(Math.random() * pool.length)];
    // Without a name, most lines read oddly ("One more thing?"); use the plain greeting.
    if (!name) line = { early: 'Working late?', morning: 'Good morning', afternoon: 'Good afternoon', evening: 'Good evening' }[part];
    greetingCache.key = key;
    greetingCache.text = line.replace(/\{n\}/g, name).replace(/\s+([?,])/g, '$1').trim();
    greetingCache.text = greetingCache.text.charAt(0).toUpperCase() + greetingCache.text.slice(1);
  }
  return greetingCache.text;
}

export function renderHome() {
  const sp = space();
  const a = agent(prefs.agentId);
  const today = new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
  $('homeTitle').textContent = homeGreeting();
  $('homeGreeting').textContent = today;
  $('homeProjectLabel').textContent = sp ? sp.name : 'Choose a folder';
  const projEl = $('homeProject');
  if (projEl) projEl.title = sp ? sp.path : 'Choose a folder';
  const routeNotice = $('homeRouteNotice');
  const routeAdvice = ollamaRouteAdvice(a);
  routeNotice.hidden = !routeAdvice;
  routeNotice.textContent = routeAdvice;
  if (a) {
    const p = pick(a);
    const caret =
      '<svg class="caret" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="m6 9 6 6 6-6"/></svg>';
    const fill = (id, cap, val, show = true) => {
      const el = $(id);
      el.hidden = !show;
      el.innerHTML = `<span class="pill-cap">${cap}</span><span class="pill-val">${esc(val)}</span>${caret}`;
      // The value can be clipped (long catalog model names); keep it readable.
      el.title = `${cap}: ${val}`;
    };
    fill('homeAgent', 'Agent', a.label);
    fill('homeModel', 'Model', modelLabel(a, p.model), a.models.length > 0 || a.dynamic_models);
    fill('homeEffort', 'Effort', effortLabel(a, p.effort), (a.efforts || []).length > 1);
    fill('homeMode', 'Mode', label(a.modes, p.mode), a.modes.length > 1);
  }

  $('agentStrip').innerHTML = state.agents
    .map(
      (x) => `<button class="agent-option agent-card ${x.id === prefs.agentId ? 'selected' : ''} ${x.available ? '' : 'missing'}" data-agent="${esc(x.id)}"
        role="radio" aria-checked="${x.id === prefs.agentId}"
        title="${esc(x.available ? x.resolved || x.command : `${x.command} was not found on PATH. Click to install it.`)}">
        <span class="agent-card-ico">${ICONS[x.icon] || ICONS.term}</span>
        <span class="agent-card-text"><span class="agent-card-name">${esc(x.label)}</span>
        <span class="agent-card-meta">${x.available ? (x.free ? 'Free · ready' : 'Ready') : 'Click to install'}</span></span>
        ${x.free ? '<span class="free-badge">Free</span>' : ''}
      </button>`
    )
    .join('');

  const prompts = [
    ['Explain this codebase', 'Give me a tour of this project: what it does, how it is laid out, and where to start reading.'],
    ['Review my changes', 'Review my uncommitted changes. Point out bugs, risky edits and anything I forgot.'],
    ['Find and fix a bug', 'Find the most likely bug in this project, explain it, and fix it.'],
    ['Write tests', 'Find the least-tested important code in this project and write tests for it.']
  ];
  $('suggested').innerHTML = prompts
    .map(
      ([t, body], i) => `<button class="suggested-prompt" data-suggest="${i}">
        <span class="suggested-prompt-mark">${ICONS.spark}</span><span><b>${esc(t)}</b>${esc(body)}</span></button>`
    )
    .join('');
  $('suggested').querySelectorAll('[data-suggest]').forEach((b) =>
    b.addEventListener('click', () => {
      $('homeInput').value = prompts[Number(b.dataset.suggest)][1];
      autoGrow($('homeInput'));
      $('homeInput').focus();
    })
  );
}

export function renderHead() {
  const s = active();
  if (!s) return;
  const a = agent(s.agentId);
  const dot = sessionDot(s);
  $('headStatus').innerHTML = `<span class="status-dot ${dot}"></span>`;
  $('headTitle').textContent = `${s.title}`;
  const sp = space(s.spaceId);
  renderComposerStatus(s);
  $('headCrumb').textContent = sp ? `${sp.name || sp.path} /` : '';

  const agentEl = $('headAgent');
  if (agentEl) {
    agentEl.hidden = !a;
    agentEl.textContent = a ? a.label : '';
  }

  // Visible model pill in the session head is the quickest way to see
  // which model is actually driving the running process.
  const modelEl = $('headModel');
  if (modelEl) {
    const name = modelLabel(a, s.modelId);
    modelEl.hidden = !name;
    modelEl.textContent = name;
    modelEl.title = `Model: ${name}. Select another model to start a fresh session.`;
  }

  const g = state.git[space(s.spaceId) ? space(s.spaceId).path : ''];
  $('headBranch').hidden = !(g && g.repo);
  if (g && g.repo) $('headBranch').innerHTML = `${ICONS.branch}${esc(g.branch)}`;
  $('actStop').disabled = s.status !== 'running';
  const control = $('headControl');
  // A local model has no tool protocol of its own, so its PC control is the app's approve-each-action tools
  // (run a command, list a folder, read a file). Those need no restart, unlike the CLI agents' PC-control server.
  const localPc = Boolean(a && typeof late.WebSearch !== 'undefined' && late.WebSearch.AGENTS.has(a.id));
  const supportsPc = Boolean(a && a.pc_control) || localPc;
  const pcOn = localPc ? late.WebSearch.terminalOn() : Boolean(s.pcControl);
  control.disabled = !supportsPc || s.status !== 'running' || (!localPc && !s.ptyId);
  control.classList.toggle('granted', pcOn);
  control.textContent = pcOn ? 'PC control on' : 'PC control off';
  control.title = !supportsPc
    ? `PC control isn't available for ${a ? a.label : 'this agent'} yet`
    : localPc
      ? pcOn
        ? 'This model may ask to run a command, look in a folder or read a file. Each one waits for your click. Click to turn off.'
        : 'Let this model ask to run a command, look in a folder or read a file on your PC. Each one waits for your click.'
    : s.pcControl
      ? 'Restart this session without PC control'
      : 'Restart this session with PC control (screenshot, mouse and keyboard)';
  // Connectors (Settings → Connectors) are custom remote MCP servers the
  // user configured themselves: on by default for every compatible session
  // once at least one is enabled there, no per-session opt-in. The chip
  // only exists once one is configured, and lets you opt OUT for just this
  // one tab if you don't want them attached.
  const connectorsChip = $('headConnectors');
  const enabledConnectors = (prefs.connectors || []).filter((c) => c.enabled && c.url);
  connectorsChip.hidden = !enabledConnectors.length;
  if (enabledConnectors.length) {
    const active = s.connectorsActive || [];
    connectorsChip.disabled = !supportsPc || s.status !== 'running' || !s.ptyId;
    connectorsChip.classList.toggle('granted', Boolean(active.length));
    connectorsChip.textContent = active.length ? `Connectors on (${active.length})` : 'Connectors off';
    const names = enabledConnectors.map((c) => c.name || 'Connector').join(', ');
    connectorsChip.title = !supportsPc
      ? `Connectors aren't available for ${a ? a.label : 'this agent'} yet`
      : active.length
        ? `Restart this session without ${names} for this tab only`
        : `Restart this session with ${names} (configured in Settings)`;
  }
  $('actRestart').hidden = s.status === 'parked';
  $('actRestart').textContent = s.status === 'running' ? 'Restart' : 'Relaunch';

  const resume = $('actResume');
  if (resume) {
    resume.hidden = s.status !== 'parked';
  }

  const t = preferredTarget();
  $('openInPrimary').textContent = t ? `Open in ${t.label}` : 'Open';
  $('openInPrimary').disabled = !t;
}

export function renderStatus() {
  const s = active();
  const st = $('stState');
  if (!s) {
    st.textContent = 'idle';
    st.className = 'st-state';
    $('stCmd').textContent = space() ? `${tabCount(spaceSessions().length)} in ${space().name}` : 'no session';
    $('stCwd').textContent = space() ? space().path : '';
    $('stSize').textContent = '';
    renderLiveUsage(null);
    return;
  }
  const label = s.status === 'running' ? (s.working ? 'working' : 'running') : s.status;
  st.textContent = label;
  st.className = `st-state ${s.status === 'running' ? (s.working ? 'working' : 'running') : s.status === 'error' ? 'error' : ''}`;
  $('stCmd').textContent = s.command || (agent(s.agentId) || {}).command || '';
  $('stCwd').textContent = s.cwd;
  $('stSize').textContent = `${s.term.cols}×${s.term.rows}`;
  renderLiveUsage(s);
}

export function renderLiveUsage(s) {
  const strip = $('liveUsage');
  const metrics = $('liveUsageMetrics');
  const announcer = $('usageAnnouncer');
  if (!s || !s.usage) {
    strip.hidden = true;
    metrics.textContent = '';
    announcer.textContent = '';
    return;
  }

  const usage = s.usage;
  if (!usage.observed) {
    // Most CLIs print no usage. A permanent "not reported" label is noise, so
    // the strip appears only once a CLI actually reports something.
    strip.hidden = true;
    metrics.textContent = '';
    announcer.textContent = '';
    return;
  }

  strip.hidden = false;
  strip.classList.remove('unavailable');
  const hasTokens = (values) => ['input', 'output', 'cached'].some((key) => values[key] != null);
  const turn = hasTokens(usage.turn) ? Usage.formatTokens(Usage.tokenTotal(usage.turn)) : '-';
  const total = hasTokens(usage.total) ? Usage.formatTokens(Usage.tokenTotal(usage.total)) : '-';
  const field = (key, label, value) =>
    `<span class="live-usage-item" data-usage="${key}"><b>${label}</b>${value}</span>`;
  const cost = usage.total.cost == null ? '' : field('cost', 'cost', Usage.formatCost(usage.total.cost));
  metrics.innerHTML = [
    field('input', 'in', Usage.formatTokens(usage.total.input)),
    field('output', 'out', Usage.formatTokens(usage.total.output)),
    field('cached', 'cache', Usage.formatTokens(usage.total.cached)),
    field('turn', '+turn', turn),
    field('total', 'total', total),
    cost
  ].join('');

  const summary = `Observed session usage: input ${Usage.formatTokens(usage.total.input)} tokens, output ${Usage.formatTokens(usage.total.output)} tokens, cached ${Usage.formatTokens(usage.total.cached)} tokens, current turn ${turn} tokens, session total ${total} tokens${usage.total.cost == null ? '' : `, cost ${Usage.formatCost(usage.total.cost)}`}.`;
  strip.title = summary;
  strip.setAttribute('aria-label', summary);
  if (usage.updatedAt !== usage.announcedAt) {
    announcer.textContent = summary;
    usage.announcedAt = usage.updatedAt;
  }
}

/** Lets a feature module wrap or replace `renderHome` (ES imports are read-only). */
export function __set_renderHome(value) {
  // @ts-expect-error A function declaration can be reassigned at run time; this is how a feature wraps a core function.
  renderHome = value;
  return value;
}

/** Lets a feature module wrap or replace `renderLiveUsage` (ES imports are read-only). */
export function __set_renderLiveUsage(value) {
  // @ts-expect-error A function declaration can be reassigned at run time; this is how a feature wraps a core function.
  renderLiveUsage = value;
  return value;
}
