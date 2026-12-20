import { fitZoom, totalZoom } from '../core/uiscale';
import { $, T, fitActive, fitSession, hooks, invoke, prefs, savePrefs, state, toast } from '../app';
/* ---------------------------------------------------------- zoom and fonts */

/** The automatic part of the interface size (core/uiscale.ts), measured for the monitor the window is on. */
let autoZoom = 1;
export const interfaceZoom = () => totalZoom(autoZoom, prefs.zoom);
export function applyZoom() {
  try {
    T.webview.getCurrentWebview().setZoom(interfaceZoom());
  } catch {
    /* older runtime without webview zoom */
  }
  document.documentElement.style.setProperty('--ui-zoom', String(interfaceZoom()));
  setTimeout(fitActive, 60);
  hooks.zoom.forEach((f) => f());
}
export async function measureAutoZoom() {
  let w = 0;
  let h = 0;
  try {
    const m = await T.window.currentMonitor();
    if (m && m.scaleFactor) {
      const area = m.workArea && m.workArea.size ? m.workArea.size : m.size;
      w = area.width / m.scaleFactor;
      h = area.height / m.scaleFactor;
    }
  } catch {
    /* no window API (tests, a browser): use the screen */
  }
  if (!w) {
    const z = interfaceZoom();
    w = window.screen.availWidth * z;
    h = window.screen.availHeight * z;
  }
  const text = await invoke('ui_text_scale').catch(() => 1);
  const next = fitZoom(w, h, Number(text) || 1);
  if (next !== autoZoom) {
    autoZoom = next;
    applyZoom();
  }
}
export function zoomBy(d) {
  prefs.zoom = d === 0 ? 1 : Math.min(2, Math.max(0.6, Math.round((prefs.zoom + d) * 10) / 10));
  savePrefs();
  applyZoom();
  toast(d === 0 ? `Interface size: automatic (${Math.round(interfaceZoom() * 100)}%)` : `Interface size ${Math.round(interfaceZoom() * 100)}%`);
}
export function setFontSize(n) {
  prefs.fontSize = Math.min(24, Math.max(9, n));
  savePrefs();
  $('fontSizeLabel').textContent = `${prefs.fontSize} px`;
  for (const s of state.sessions) {
    s.term.options.fontSize = prefs.fontSize;
  }
  requestAnimationFrame(() => state.sessions.forEach(fitSession));
}
