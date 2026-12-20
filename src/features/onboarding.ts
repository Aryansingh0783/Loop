import { late } from '../late';
import { $, ICONS, T, agent, effortLabel, esc, invoke, modelLabel, pick, prefs, savePrefs, state, toast } from '../app';
/* ------------------------------------------------- sessions and history
 * The sheet that lists saved and imported chats lives in features/sessions.js. */
export function showImportSheet() {
  late.Sessions.open();
}

export function systemProfileSummary(profile = state.systemProfile) {
  if (!profile) return 'Hardware profile unavailable';
  const cores = Number(profile.logicalCpuCores);
  const memory = Number(profile.totalMemoryGib);
  const gpu = profile.gpuName;
  const vram = Number(profile.gpuVramMib);
  const parts = [];
  if (Number.isFinite(cores) && cores > 0) parts.push(`${cores} CPU threads`);
  if (Number.isFinite(memory) && memory > 0) parts.push(`${memory} GiB RAM`);
  if (gpu) {
    const vramText = Number.isFinite(vram) && vram > 0 ? `, ${(Math.round(vram / 102.4) / 10).toFixed(1)} GiB VRAM` : '';
    parts.push(`${gpu}${vramText}`);
  }
  return parts.length ? parts.join(' · ') : 'Hardware profile unavailable';
}

export function ollamaRouteAdvice(a) {
  if (!a || !['ollama', 'ollama-cloud'].includes(a.id)) return '';
  const profile = systemProfileSummary();
  if (a.id === 'ollama-cloud') {
    return `Ollama Cloud runs remotely. Detected: ${profile}. Your PC does not limit the cloud catalog; install Ollama and complete “ollama signin” before starting. Loop will not install, sign in, or download a model for you.`;
  }
  return `Ollama Local uses this PC: ${profile}. Choose Cloud for models that do not fit locally. Loop lists only downloaded local models and never pulls one automatically.`;
}

export function backendFacts(report) {
  if (!report) return ['Could not check your installed backends. You can choose one from the home screen.'];
  const facts = [];
  if (report.claudeCli) facts.push(report.claudeSignin || report.anthropicKey ? 'Claude Code found and signed in' : 'Claude Code found, but no sign-in. It needs a Claude Pro or Max plan, or an API key.');
  if (report.codexCli) facts.push(report.codexSignin || report.openaiKey ? 'Codex found and signed in' : 'Codex found, not signed in yet');
  if (report.chatgptCli) facts.push('ChatGPT CLI found on PATH');
  for (const id of report.freeReady || []) {
    const a = agent(id);
    if (a) facts.push(`${a.label} found (free)`);
  }
  if (report.ollama) facts.push('Ollama found, so OpenCode can also use local models');
  if (state.systemProfile) facts.push(`PC profile: ${systemProfileSummary()}`);
  if (report.anthropicKey && !report.claudeCli) facts.push('Anthropic API key configured');
  if (report.openaiKey && !report.codexCli) facts.push('OpenAI API key configured');
  return facts.length ? facts : ['No supported CLI or configured sign-in was detected yet.'];
}

/** Free agents the user doesn't have yet, with the exact install command. */
export function renderFreeInstalls(report) {
  const box = $('freeInstalls');
  if (!box) return;
  const missing = ((report && report.freeMissing) || []).map(agent).filter((a) => a && a.install && !a.available);
  box.hidden = !missing.length;
  box.innerHTML = missing.length
    ? `<p class="note">Free agents you can add, right from here, or copy the command for your own terminal:</p>${missing
        .map(
          (a) => `<div class="install-row"><span class="install-name">${esc(a.label)}</span>
          <code>${esc(a.install)}</code>
          <button class="btn quiet" data-copy-install="${esc(a.install)}">Copy</button>
          <button class="btn primary" data-install-agent="${esc(a.id)}">Install</button></div>`
        )
        .join('')}`
    : '';
}

/** Keep the optional first-run sheet explicit about the agent, model and
 * reasoning effort that will be used when the user starts their first tab. */
export function renderOnboardingConfig() {
  const box = $('onboardingConfig');
  const geminiNotice = $('onboardingGeminiNotice');
  const ollamaNotice = $('onboardingOllamaNotice');
  const a = agent(prefs.agentId);
  if (!a || !a.available) {
    box.hidden = true;
    if (geminiNotice) geminiNotice.hidden = true;
    if (ollamaNotice) ollamaNotice.hidden = true;
    return;
  }
  const p = pick(a);
  box.hidden = false;
  $('onboardingAgentLabel').textContent = a.label;
  $('onboardingModelValue').textContent = modelLabel(a, p.model);
  const effort = $('onboardingEffort');
  effort.hidden = (a.efforts || []).length < 2;
  $('onboardingEffortValue').textContent = effortLabel(a, p.effort);
  if (geminiNotice) geminiNotice.hidden = a.id !== 'gemini';
  if (ollamaNotice) {
    const advice = ollamaRouteAdvice(a);
    ollamaNotice.hidden = !advice;
    ollamaNotice.textContent = advice;
  }
}

export function renderOnboarding() {
  const report = state.backends;
  const recommended = report && agent(report.recommended);
  $('onboardingSummary').textContent = recommended && recommended.available
    ? `${recommended.label} is the recommended start. ${report.reason || ''}`.trim()
    : (report && report.reason) || 'Choose a local CLI when you are ready. You can change it for each session.';
  const facts = backendFacts(report);
  $('backendFacts').innerHTML = facts.map((fact) => `<li>${esc(fact)}</li>`).join('');
  $('backendFoundSummary').textContent = `What Loop found (${facts.length})`;
  renderFreeInstalls(report);
  // Installed agents first; the ones you would have to install come last.
  const ordered = [...state.agents].sort((x, y) => Number(y.available) - Number(x.available));
  $('backendChoices').innerHTML = ordered
    .map((a) => {
      const selected = a.id === prefs.agentId;
      const recommendedClass = recommended && a.id === recommended.id ? ' recommended' : '';
      return `<button class="backend-choice${selected ? ' selected' : ''}${recommendedClass}" data-onboarding-agent="${esc(a.id)}"
        role="radio" aria-checked="${selected}" ${a.available ? '' : 'disabled'}>
        <span class="backend-choice-main">${ICONS[a.icon] || ICONS.term}<span>${esc(a.label)}</span>${a.free ? '<span class="free-badge">Free</span>' : ''}</span>
        <span class="backend-choice-status">${a.available ? (recommended && a.id === recommended.id ? 'Recommended' : 'Installed') : 'Not installed'}</span>
      </button>`;
    })
    .join('');
  renderOnboardingConfig();
}

export function finishOnboarding() {
  prefs.onboarded = true;
  savePrefs();
  if ($('onboardingSheet').open) $('onboardingSheet').close();
}

export function showOnboarding() {
  if (prefs.onboarded) return;
  renderOnboarding();
  // It is a modeless dialog by design: users can start working immediately
  // instead of being forced through setup before they reach a real terminal.
  ($('onboardingSheet') as HTMLDialogElement).show();
}

export function confirmDialog(title, body, okLabel = 'Confirm') {
  const d = $('confirmSheet') as HTMLDialogElement;
  $('confirmTitle').textContent = title;
  $('confirmBody').textContent = body;
  $('confirmOk').textContent = okLabel;
  d.returnValue = '';
  d.showModal();
  return new Promise((resolve) => d.addEventListener('close', () => resolve(d.returnValue === 'ok'), { once: true }));
}

export async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('Copied');
  } catch {
    toast('Could not copy to the clipboard.', 'error');
  }
}

/** Open a URL in the user's real browser via the Tauri opener plugin. */
export function openUrl(url) {
  if (!/^https?:\/\//i.test(url)) return;
  try {
    (T.opener && T.opener.openUrl ? T.opener.openUrl(url) : invoke('plugin:opener|open_url', { url })).catch(() =>
      toast('Could not open the link.', 'error')
    );
  } catch {
    window.open(url, '_blank', 'noopener');
  }
}
