import { dismissSplash } from '../core/splash';
import { $, T, IS_MAIN_WINDOW, addSpace, agent, applyTheme, applyZoom, buildParked, emit, freshModeId, invoke, isContinuationMode, measureAutoZoom, prefs, refreshGit, renderAll, renderHead, renderOnboarding, renderOnboardingConfig, savePrefs, setExplorerOpen, showOnboarding, space, state, tick, toast, wire } from '../app';
import { applyExplorerWidth } from './explorer';

/* ------------------------------------------------------------------- boot */

/** Fresh tabs may use a saved Plan/Auto choice, but a saved Continue/Resume
 * choice must never silently reconnect every tab to one provider conversation. */
function normalizeSavedContinuationModes() {
  let changed = false;
  for (const a of state.agents) {
    const p = prefs.picks[a.id];
    if (!p || !isContinuationMode(a, p.mode)) continue;
    p.mode = freshModeId(a, p.mode);
    changed = true;
  }
  // A parked tab has no provider-side conversation identifier, only a generic
  // `resume latest` argument. Reusing it after an app restart would therefore
  // attach it to whatever unrelated conversation the CLI considers latest.
  for (const sn of prefs.parked || []) {
    const a = agent(sn.agentId);
    if (!a || !isContinuationMode(a, sn.modeId)) continue;
    sn.modeId = freshModeId(a, sn.modeId);
    changed = true;
  }
  if (changed) savePrefs();
  return changed;
}

export async function boot() {
  if (!T) {
    document.getElementById('splash')?.remove();
    $('startupRecovery').querySelector('p').textContent = 'Loop needs to run inside its desktop window.';
    return;
  }
  let info;
  try {
    info = await invoke('list_agents');
  } catch (err) {
    document.getElementById('splash')?.remove();
    $('startupRecovery').querySelector('p').textContent = 'The backend did not respond: ' + String(err);
    return;
  }
  state.agents = info.agents;
  state.homeCwd = info.cwd;
  state.sep = info.sep || '\\';
  state.configPath = info.config_path || '';
  // Older builds persisted Continue/Resume as the default for every future
  // tab. Those variants reopen a provider's globally latest conversation, so
  // reset the saved carry-over once rather than recreating one chat everywhere.
  const resetSavedResumeModes = normalizeSavedContinuationModes();
  invoke('open_targets')
    .then((t) => {
      state.openTargets = Array.isArray(t) ? t : [];
      renderHead();
    })
    .catch(() => {});

  if (!prefs.spaces.length) addSpace(info.cwd, { silent: true });
  if (!space()) prefs.activeSpace = prefs.spaces[0].id;
  if (!agent(prefs.agentId) || !agent(prefs.agentId).available) {
    const first = state.agents.find((a) => a.available) || state.agents[0];
    prefs.agentId = first ? first.id : null;
  }

  // Detection only reports installation/auth presence. It never returns a
  // credential value to the webview. A failure leaves the app fully usable.
  try {
    state.backends = await invoke('detect_backends');
    const recommended = agent(state.backends.recommended);
    if (!prefs.onboarded && recommended && recommended.available) {
      prefs.agentId = recommended.id;
    }
    // Hermes Agent is the default: a first run without it still lands on it, one click from installing it.
    const hermes = agent('hermes');
    if (!prefs.onboarded && hermes && !hermes.available) prefs.agentId = hermes.id;
  } catch {
    state.backends = null;
  }
  // Hardware facts are advisory only: they help explain when a local Ollama
  // model may fit, but they never restrict Ollama Cloud models.
  invoke('detect_system_profile')
    .then((profile) => {
      state.systemProfile = profile;
      renderOnboarding();
      renderOnboardingConfig();
    })
    .catch(() => { state.systemProfile = null; });

  // Recreate every tab that was open at last shutdown as a parked session.
  // Nothing has launched yet; the user resumes with one click.
  for (const sn of IS_MAIN_WINDOW ? prefs.parked || [] : []) {
    if (!space(sn.spaceId) || !agent(sn.agentId)) continue;
    buildParked(sn);
  }
  // Persisted per-space active tab from the last run.
  state.activeBySpace = { ...(prefs.activeBySpace || {}) };

  $('startupRecovery').remove();
  $('app').hidden = false;
  dismissSplash();

  applyTheme();
  applyZoom();
  measureAutoZoom();
  // moving to another monitor, or changing its scale, re-measures
  try {
    let t = 0;
    const again = () => {
      clearTimeout(t);
      t = window.setTimeout(measureAutoZoom, 500);
    };
    const w = T.window.getCurrentWindow();
    w.onScaleChanged(again);
    w.onMoved(again);
  } catch {
    /* no window events outside the app */
  }
  applyExplorerWidth();
  // 5.14 opened the files panel for everyone once; put it back the way it was for those people, once
  if (prefs.filesBeside) {
    delete prefs.filesBeside;
    prefs.explorerOpen = false;
    prefs.explorerWidth = 440;
  }
  setExplorerOpen(prefs.explorerOpen, { quiet: true });
  renderAll();
  wire();
  refreshGit();
  setInterval(tick, 1000);
  $('homeInput').focus();
  if (resetSavedResumeModes) {
    toast('Saved Continue/Resume modes were reset to Default. Pick one again only when you want to reopen the latest CLI conversation.');
  }
  if (IS_MAIN_WINDOW) showOnboarding();
  emit('boot');
}
