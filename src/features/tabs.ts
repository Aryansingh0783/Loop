import { touchSessions } from '../stores/app';
import { $, active, agent, closeSession, copy, createSession, emit, esc, ICONS, modelLabel, openMenu, renderHead, restartSession, sessionDot, snapshotParked, spaceSessions, state, toast } from '../app';
/* ------------------------------------------------------------------- tabs */

function fmtElapsed(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

function tabMeta(s) {
  const a = agent(s.agentId);
  const model = modelLabel(a, s.modelId);
  let st;
  if (s.status === 'parked') st = 'parked';
  else if (s.status === 'starting') st = 'starting';
  else if (s.status === 'error') st = 'failed';
  else if (s.status === 'exited') st = `exited ${s.exitCode ?? ''}`.trim();
  else st = s.working ? 'working' : fmtElapsed(Date.now() - s.startedAt);
  const dot = sessionDot(s);
  return `${dot ? `<span class="status-dot ${dot}"></span>` : '<span class="status-dot"></span>'}
    <span class="tab-badge">${esc(st)}</span>${model && model !== 'Default' ? `<span class="tab-model">${esc(model)}</span>` : ''}`;
}

export function renderTabs() {
  // Whatever led here changed something a tab shows; let signal subscribers know too.
  touchSessions();
  snapshotParked();
  const list = spaceSessions();
  $('tabs').innerHTML = list
    .map((s) => {
      const a = agent(s.agentId);
      return `<div class="tab ${s.id === state.activeId ? 'active' : ''}" data-tab="${s.id}" role="tab" draggable="true"
          aria-selected="${s.id === state.activeId}" title="${esc(s.title)}, ${esc(s.cwd)}">
        <div class="tab-row"><span class="tab-icon">${ICONS[a && a.icon] || ICONS.term}</span>
          <span class="tab-title">${esc(s.title)}</span></div>
        <div class="tab-meta" data-meta="${s.id}">${tabMeta(s)}</div>
        <button class="tab-close" data-close="${s.id}" aria-label="Close ${esc(s.title)}">${ICONS.close}</button>
      </div>`;
    })
    .join('');
  const el = $('tabs').querySelector('.tab.active');
  if (el) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  emit('tabs');
}

export function updateTabMeta(s) {
  const el = $('tabs').querySelector(`[data-meta="${s.id}"]`);
  if (el) el.innerHTML = tabMeta(s);
  if (s === active()) renderComposerStatus(s);
}

/** The "backend · model · state" line under the session composer. */
export function renderComposerStatus(s) {
  const st = document.getElementById('composerStatus');
  if (!st) return;
  const a = agent(s.agentId);
  const model = a ? modelLabel(a, s.modelId) : '';
  const stateLabel =
    s.status === 'starting' ? 'Starting' : s.status === 'running' ? (s.working ? 'Working' : 'Ready') : s.status === 'exited' ? 'Exited' : s.status === 'error' ? 'Failed' : s.status === 'parked' ? 'Parked' : 'Stopped';
  st.textContent = [a ? a.label : '', model, stateLabel].filter(Boolean).join(' · ');
}

/** Extra tab-menu entries contributed by feature modules. */
export const tabMenuItems = [];
export function tabMenuExtras(s) {
  return tabMenuItems.flatMap((fn) => {
    try {
      return fn(s) || [];
    } catch {
      return [];
    }
  });
}

export function tabMenu(anchor, s, x, y) {
  const others = spaceSessions().filter((o) => o.id !== s.id);
  openMenu(anchor, {
    at: x != null ? { x, y } : null,
    items: [
      { label: 'Rename…', run: () => renameTab(s) },
      {
        label: 'Duplicate',
        run: () => createSession(s.agentId, {
          modelId: s.modelId,
          modeId: s.modeId,
          effortId: s.effortId,
          cwd: s.cwd
        })
      },
      { label: 'Restart', run: () => restartSession(s) },
      { label: 'Copy folder path', run: () => copy(s.cwd) },
      ...tabMenuExtras(s),
      { sep: true },
      { label: 'Close', hint: 'Ctrl+Alt+W', run: () => closeSession(s.id) },
      {
        label: 'Close other tabs',
        disabled: !others.length,
        run: () => {
          others.forEach((o) => closeSession(o.id, { quiet: true }));
          toast(`Closed ${others.length} tab${others.length === 1 ? '' : 's'}. Reopen them from the Closed tabs menu.`);
        }
      }
    ]
  });
}

export function renameTab(s) {
  const el = $('tabs').querySelector(`[data-tab="${s.id}"] .tab-title`);
  if (!el) return;
  const input = document.createElement('input');
  input.className = 'files-search';
  input.style.height = '18px';
  input.value = s.title;
  el.replaceWith(input);
  input.focus();
  input.select();
  const done = (commit) => {
    if (commit && input.value.trim()) s.title = input.value.trim();
    renderTabs();
    renderHead();
  };
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') done(true);
    if (e.key === 'Escape') done(false);
  });
  input.addEventListener('blur', () => done(true), { once: true });
}
