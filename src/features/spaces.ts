import { $, active, basename, copy, esc, invoke, openInMenu, openMenu, prefs, refreshGit, renderExplorer, renderHead, renderHome, savePrefs, selectSession, space, spaceIdFor, spaceSessions, state, T, toast } from '../app';
/* ------------------------------------------------------------------ spaces */

export function addSpace(path, { silent = false } = {}) {
  const id = spaceIdFor(path);
  if (!prefs.spaces.some((x) => x.id === id)) prefs.spaces.push({ id, path, name: basename(path) });
  prefs.activeSpace = id;
  savePrefs();
  if (!silent) {
    selectSpace(id);
    toast(`Opened ${basename(path)}`, 'ok');
  }
}

function initials(name) {
  const parts = String(name).split(/[\s._-]+/).filter(Boolean);
  const s = parts.length > 1 ? parts[0][0] + parts[1][0] : String(name).slice(0, 2);
  return s.toUpperCase();
}

export function sessionDot(s) {
  if (s.status === 'error') return 'error';
  if (s.status === 'parked') return 'parked';
  if (s.status !== 'running') return '';
  if (s.working) return 'working';
  if (s.unseen) return 'unseen';
  return 'running';
}

function spaceDot(id) {
  const list = spaceSessions(id);
  if (list.some((s) => s.status === 'running' && s.working)) return 'working';
  if (list.some((s) => s.unseen)) return 'unseen';
  if (list.some((s) => s.status === 'running')) return 'running';
  return '';
}

export function renderSpaces() {
  $('spaces').innerHTML = prefs.spaces
    .map((sp) => {
      const dot = spaceDot(sp.id);
      return `<button class="space ${sp.id === prefs.activeSpace ? 'active' : ''}" data-space="${esc(sp.id)}" title="${esc(
        sp.name
      )}\n${esc(sp.path)}" aria-label="${esc(sp.name)}"><span class="space-ini">${esc(initials(sp.name))}</span><span class="space-name">${esc(sp.name)}</span>${
        dot ? `<span class="status-dot ${dot}"></span>` : ''
      }</button>`;
    })
    .join('');
}

export function selectSpace(id) {
  if (!space(id)) return;
  if (state.activeId) state.activeBySpace[prefs.activeSpace] = state.activeId;
  prefs.activeSpace = id;
  savePrefs();
  const remembered = state.activeBySpace[id];
  const next = spaceSessions(id).find((s) => s.id === remembered) || null;
  state.explorer.root = null;
  selectSession(next ? next.id : null);
  renderSpaces();
  renderHome();
  refreshGit();
  if (prefs.explorerOpen) renderExplorer(true);
}

export async function chooseFolder() {
  const defaultPath = space() ? space().path : state.homeCwd;
  try {
    const dir = T.dialog && T.dialog.open
      ? await T.dialog.open({ directory: true, multiple: false, defaultPath })
      : await invoke('plugin:dialog|open', { options: { directory: true, multiple: false, defaultPath } });
    if (dir) addSpace(Array.isArray(dir) ? dir[0] : dir);
  } catch (err) {
    // No native dialog (plugin missing): fall back to typing a path.
    const typed = window.prompt('Folder to open as a space:', defaultPath);
    if (!typed) return;
    try {
      const r = await invoke('list_dir', { path: typed });
      addSpace(r.path);
    } catch (e) {
      toast(String(e), 'error');
    }
  }
}

export function spaceMenu(anchor, sp) {
  const n = spaceSessions(sp.id).length;
  openMenu(anchor, {
    title: sp.name,
    items: [
      { label: 'Rename…', run: () => renameSpace(sp) },
      { label: 'Open in…', run: () => openInMenu(anchor, sp.path) },
      { label: 'Copy path', run: () => copy(sp.path) },
      { sep: true },
      {
        label: n ? `Remove space (close ${n} tab${n > 1 ? 's' : ''} first)` : 'Remove space',
        danger: true,
        disabled: n > 0 || prefs.spaces.length < 2,
        run: () => {
          prefs.spaces = prefs.spaces.filter((x) => x.id !== sp.id);
          if (prefs.activeSpace === sp.id) prefs.activeSpace = prefs.spaces[0].id;
          savePrefs();
          selectSpace(prefs.activeSpace);
        }
      }
    ]
  });
}

function renameSpace(sp) {
  const name = window.prompt('Space name:', sp.name);
  if (!name || !name.trim()) return;
  sp.name = name.trim();
  savePrefs();
  renderSpaces();
  renderHome();
  if (active()) renderHead();
}

/** Lets a feature module wrap or replace `selectSpace` (ES imports are read-only). */
export function __set_selectSpace(value) {
  // @ts-expect-error A function declaration can be reassigned at run time; this is how a feature wraps a core function.
  selectSpace = value;
  return value;
}
