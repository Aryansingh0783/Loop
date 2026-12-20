import { $, active, agent, autoGrow, closeSession, copy, createSession, hooks, isContinuationMode, pick, prefs, pushHistory, renderHome, renderOnboardingConfig, reopenClosed, resetContinuationPick, savePrefs, selectSession, setExplorerOpen, setFontSize, spaceSessions, state, toast, zoomBy } from '../app';
/* --------------------------------------------------------------- shortcuts */

/** Keys the terminal must not swallow, plus the clipboard behaviour people expect
 *  from a Windows terminal: Ctrl+C copies when text is selected (and still sends
 *  an interrupt when nothing is), Ctrl+Shift+C always copies, and a right-click
 *  copies a selection or pastes the clipboard. */
export function wireTerminalInput(term, host) {
  term.attachCustomKeyEventHandler((e) => {
    if (isAppShortcut(e)) return false;
    if (e.type !== 'keydown') return true;
    if (e.ctrlKey && !e.altKey && !e.metaKey && e.code === 'Tab') return false;
    if (e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && e.code === 'KeyF') return false;
    if (e.ctrlKey && !e.altKey && !e.metaKey && e.code === 'KeyC' && term.hasSelection()) {
      copy(term.getSelection());
      term.clearSelection();
      return false;
    }
    return true;
  });
  // Ctrl + mouse wheel resizes the terminal text, like an editor.
  host.addEventListener('wheel', (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    setFontSize(prefs.fontSize + (e.deltaY < 0 ? 1 : -1));
    toast(`Text size ${prefs.fontSize} px`);
  }, { passive: false });
  host.addEventListener('contextmenu', async (e) => {
    e.preventDefault();
    if (term.hasSelection()) {
      copy(term.getSelection());
      term.clearSelection();
      return;
    }
    try {
      const text = await navigator.clipboard.readText();
      if (text) term.paste(text);
    } catch {
      toast('Couldn’t read the clipboard. Use Ctrl+V to paste.', 'error');
    }
  });
}

export function isAppShortcut(e) {
  if (e.type !== 'keydown' || !(e.ctrlKey && e.altKey) || e.metaKey) return false;
  // AltGr reports as Ctrl+Alt on Windows; it types characters, never shortcuts.
  if (e.getModifierState && e.getModifierState('AltGraph')) return false;
  return /^(Key[NWBKTPLFEDMHG]|Digit[1-9]|ArrowLeft|ArrowRight|Slash|Equal|Minus|Digit0|NumpadAdd|NumpadSubtract|Numpad0)$/.test(e.code);
}

export function onShortcut(e) {
  if (!isAppShortcut(e)) return;
  const code = e.code;
  const list = spaceSessions();
  const idx = list.findIndex((s) => s.id === state.activeId);
  let handled = true;
  if (code === 'KeyT' && e.shiftKey) {
    if (prefs.closed[0]) reopenClosed(prefs.closed[0]);
  } else if (e.shiftKey) handled = false;
  else if (code === 'KeyN') newSession();
  else if (code === 'KeyW') state.activeId && closeSession(state.activeId);
  else if (code === 'KeyB') setExplorerOpen(!prefs.explorerOpen);
  else if (code === 'KeyK') active() && active().term.clear();
  else if (code === 'Slash') (active() ? $('ptyInput') : $('homeInput')).focus();
  else if (code === 'Equal' || code === 'NumpadAdd') zoomBy(0.1);
  else if (code === 'Minus' || code === 'NumpadSubtract') zoomBy(-0.1);
  else if (code === 'Digit0' || code === 'Numpad0') zoomBy(0);
  else if (code === 'ArrowLeft' && list.length) selectSession(list[(idx - 1 + list.length) % list.length].id);
  else if (code === 'ArrowRight' && list.length) selectSession(list[(idx + 1) % list.length].id);
  else if (/^Digit[1-9]$/.test(code)) {
    const s = list[Number(code.slice(5)) - 1];
    if (s) selectSession(s.id);
  } else handled = hooks.shortcut.some((fn) => {
    try {
      return fn(code, e) === true;
    } catch {
      return false;
    }
  });
  if (handled) {
    e.preventDefault();
    e.stopPropagation();
  }
}

export function newSession() {
  // A new tab always opens on the home screen of the current space, so the
  // agent, model and first message can be picked before anything launches.
  selectSession(null);
  $('homeInput').focus();
}

export async function startFromHome() {
  const prompt = $('homeInput').value.trim();
  const a = agent(prefs.agentId);
  const p = a && pick(a);
  const chosenMode = p ? p.mode : undefined;
  const resumesLatest = Boolean(a && isContinuationMode(a, chosenMode));
  const created = await createSession(prefs.agentId, {
    prompt,
    modeId: chosenMode,
    allowContinuation: resumesLatest
  });
  // A required-model chooser can decline a launch. Keep the draft intact so
  // the user can select a model without having to rewrite their request.
  if (!created) return;
  // Resume/Continue is deliberately a one-tab action. The next New Chat will
  // start fresh unless the person explicitly selects it again.
  if (resumesLatest && a && resetContinuationPick(a)) {
    renderHome();
    renderOnboardingConfig();
    toast('This tab resumed the latest CLI conversation. New chats will start fresh.');
  }
  if (prompt) pushHistory(prompt);
  $('homeInput').value = '';
  prefs.homeDraft = '';
  savePrefs();
  autoGrow($('homeInput'));
}
