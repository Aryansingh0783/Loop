import { IS_MAIN_WINDOW, active, prefs, savePrefs, space, state } from '../app';
/* ------------------------------------------------------------- persistence
 *
 * Sessions themselves cannot survive the app dying: the PTY and the agent
 * process go with it. What we persist is enough metadata to recreate the
 * tab in the same configuration (agent, model, mode, cwd, title) so a
 * restart does not lose the user's workspace. Restored tabs are "parked"
 * and show a Resume button that calls launch() to spawn a fresh CLI. */

export function snapshotParked() {
  if (!IS_MAIN_WINDOW) return;
  prefs.activeBySpace = { ...state.activeBySpace };
  if (state.activeId && active()) prefs.activeBySpace[active().spaceId] = state.activeId;
  prefs.parked = state.sessions
    .filter((s) => space(s.spaceId))
    .map((s) => ({
      id: s.id,
      lastActive: s.lastOutputAt || s.startedAt,
      spaceId: s.spaceId,
      agentId: s.agentId,
      modelId: s.modelId,
      modeId: s.modeId,
      effortId: s.effortId,
      cwd: s.cwd,
      title: s.title,
      exitCode: s.exitCode,
      providerSessionId: s.providerSessionId || '',
      transcriptId: s.transcriptId || '',
      prompts: (s.prompts || []).slice(-30),
      wasRunning: s.status === 'running',
      durationMs: Math.max(0, (s.lastOutputAt || Date.now()) - s.startedAt)
    }));
  savePrefs();
}

/** Count a finished session against the per-agent totals shown in Usage. */
export function recordUsage(s) {
  if (!s || !s.agentId) return;
  const row = (prefs.usage[s.agentId] ||= { sessions: 0, seconds: 0, lastAt: 0 });
  row.sessions += 1;
  row.seconds += Math.max(0, Math.round(((s.lastOutputAt || Date.now()) - s.startedAt) / 1000));
  row.lastAt = Date.now();
  savePrefs();
}
