/** The session header's context pill and the explorer's Usage tab.
 *
 *   header:    ● Title          …          [Chat|Terminal]  (◔ 62% context)  Restart Stop Open
 *   side pane: Files | Changes | Usage     (context window, plan limits and this session's totals)
 *
 * The numbers are the ones meters.ts already reads from each CLI's own files; nothing new is measured or sent
 * anywhere. The pill shows only when the CLI reports a context size (a guess lives in the message box ring). */
import { $, active, hooks, openInMenu, openMenu, prefs, savePrefs, state } from '../app';
import { everyWhileVisible } from '../core/timers';
import { explorerTabs, renderExplorer, setExplorerOpen } from './explorer';
import { isStaleUsage, readUsage, showAllAgents, usageHtml } from './meters';

const R = 7;
const C = 2 * Math.PI * R;

let pill: HTMLButtonElement;
let tab: HTMLButtonElement;

function openUsage() {
  prefs.explorerTab = 'usage';
  savePrefs();
  state.explorer.view = 'list';
  if (!prefs.explorerOpen) setExplorerOpen(true);
  else renderExplorer();
}

let panel: Element | null = null;
let panelHtml = '';

function drawPanel() {
  const box = $('explorerContent');
  const s = active();
  if (!box) return;
  const html =
    !s || s.status !== 'running'
      ? '<div class="explorer-empty"><b>No running session</b>Start a chat and its context window and plan limits appear here.</div>'
      : `<div class="usage-panel">${usageHtml(s)}</div>`;
  // This runs on a timer: rewriting the same markup would drop the keyboard focus and any selected text.
  if (html === panelHtml && panel && box.firstElementChild === panel) return;
  const hadFocus = Boolean(document.activeElement?.closest('#explorerContent .usage-panel [data-all]'));
  box.innerHTML = html;
  panel = box.firstElementChild;
  panelHtml = html;
  if (hadFocus) (box.querySelector('[data-all]') as HTMLElement | null)?.focus({ preventScroll: true });
}

/** Redraw the panel in place without losing its scroll position. */
function refreshPanel() {
  if (!prefs.explorerOpen || prefs.explorerTab !== 'usage' || state.explorer.view !== 'list') return;
  const box = $('explorerContent');
  const top = box ? box.scrollTop : 0;
  drawPanel();
  if (box) box.scrollTop = top;
}

let drawn = '';

/** Writes only what changed: a rewrite of the same value still wakes anything watching the header. */
function drawPill() {
  if (!pill) return;
  const s = active();
  const d = s && s.status === 'running' && !isStaleUsage(s) ? readUsage(s) : null;
  const pct = d && d.real && d.ctxPct != null ? Math.round(d.ctxPct) : null;
  if (pill.hidden !== (pct == null)) pill.hidden = pct == null;
  if (pct == null) return;
  const hot = pct >= 85;
  const html =
    `<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><circle class="ring-track" cx="10" cy="10" r="${R}"/>` +
    `<circle class="ring-fill${hot ? ' hot' : ''}" cx="10" cy="10" r="${R}" stroke-dasharray="${((Math.max(2, pct) / 100) * C).toFixed(2)} ${C.toFixed(2)}" transform="rotate(-90 10 10)"/></svg>` +
    `<span>${pct}% context</span>`;
  if (html === drawn) return;
  drawn = html;
  pill.classList.toggle('hot', hot);
  pill.innerHTML = html;
  pill.title = `Context window ${pct}% full. Click for the details.`;
  pill.setAttribute('aria-label', `Context window ${pct} percent full. Open usage.`);
}

/** The session's actions (Restart, Stop, Export, Open) live behind one ⋯ button so the header always fits. The real
 * buttons stay in the page, out of sight, because other code finds them by id: the menu just clicks them. */
const ACTIONS: { id: string; label: string; hint?: string; danger?: boolean }[] = [
  { id: 'actResume', label: 'Resume', hint: 'launch it again' },
  { id: 'actRestart', label: 'Restart', hint: 'stop and launch again' },
  { id: 'actStop', label: 'Stop', hint: 'end the running process', danger: true },
  { id: 'actExport', label: 'Export chat' },
  { id: 'openInPrimary', label: 'Open folder' },
  { id: 'openInMenu', label: 'Open in…' }
];

function openActions(anchor: HTMLElement) {
  const sid = active() ? active().id : '';
  const items = ACTIONS.map((a) => ({ a, el: $(a.id) as HTMLButtonElement | null }))
    .filter(({ el }) => el && !el.hidden)
    .map(({ a, el }) => ({
      label: a.label,
      hint: a.hint,
      danger: a.danger,
      disabled: Boolean(el && el.disabled),
      // after the menu has closed, so a menu that opens from the target is not closed by the same click.
      // The real buttons act on whichever session is active then, so a change of session since the menu opened,
      // or a button that has since been disabled (Stop after the process exited), does nothing rather than the wrong thing.
      run: () =>
        setTimeout(() => {
          const now = active();
          if (!el || el.disabled || !now || now.id !== sid) return;
          if (a.id === 'openInMenu') openInMenu(anchor, now.cwd);
          else el.click();
        }, 0)
    }));
  if (!items.length) return;
  openMenu(anchor, { items });
}

function refresh() {
  drawPill();
  refreshPanel();
}

hooks.boot.push(() => {
  const head = document.querySelector('.session-head');
  const tabs = document.querySelector('.explorer-tabs');
  if (!head || !tabs || $('headContext')) return;

  pill = document.createElement('button');
  pill.type = 'button';
  pill.id = 'headContext';
  pill.className = 'head-context';
  pill.hidden = true;
  pill.addEventListener('click', openUsage);
  // right after the spacer, so it sits beside the Chat / Terminal switch
  const grow = head.querySelector('.grow');
  if (grow) grow.after(pill);
  else head.append(pill);

  const more = document.createElement('button');
  more.type = 'button';
  more.id = 'headMore';
  more.className = 'head-more';
  more.title = 'Restart, stop, export and open';
  more.setAttribute('aria-label', 'Session actions');
  more.setAttribute('aria-haspopup', 'menu');
  more.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>';
  more.addEventListener('click', () => openActions(more));
  head.append(more);

  tab = document.createElement('button');
  tab.type = 'button';
  tab.id = 'usageTab';
  tab.className = 'explorer-tab';
  tab.dataset.xtab = 'usage';
  tab.setAttribute('role', 'tab');
  tab.textContent = 'Usage';
  tab.addEventListener('click', () => {
    prefs.explorerTab = 'usage';
    savePrefs();
    state.explorer.view = 'list';
    renderExplorer();
  });
  tabs.append(tab);

  explorerTabs.usage = drawPanel;
  // the panel's "All agents" link
  $('explorerContent').addEventListener('click', (e) => {
    if ((e.target as HTMLElement).closest('.usage-panel [data-all]')) showAllAgents();
  });
  // boot drew the explorer before this tab existed: draw it again so a saved Usage tab is selected
  if (prefs.explorerTab === 'usage') renderExplorer();
  refresh();
});
hooks.view.push(refresh);
hooks.tabs.push(refresh);
hooks.idle.push(refresh);
hooks.launched.push(refresh);
hooks.exit.push(refresh);
everyWhileVisible(refresh, 3000);
