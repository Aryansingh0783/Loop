import { SCROLLBACK_CHOICES, pickScrollback } from '../core/scrollback';
import { TERM_LIGHT, TERM_THEMES } from '../core/term-themes';
import { T, active, fitSession, invoke, prefs, renderExplorer, setExplorerOpen, space, state, toast, wireTerminalInput } from '../app';
/* ----------------------------------------------------------------- themes */

/* ---------------------------------------------------------- terminal setup */

export const TERM_FONTS = {
  jetbrains: { label: 'JetBrains Mono', stack: "'JetBrains Mono', 'Cascadia Code', Consolas, ui-monospace, monospace" },
  cascadia: { label: 'Cascadia Code', stack: "'Cascadia Code', 'Cascadia Mono', Consolas, ui-monospace, monospace" },
  consolas: { label: 'Consolas', stack: "Consolas, 'Cascadia Mono', ui-monospace, monospace" },
  system: { label: 'System monospace', stack: "ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace" }
};
export const TERM_LINES = { compact: 1.15, comfortable: 1.35, relaxed: 1.55 };

/** The terminal paints an opaque background that matches its pane exactly (the pane
 *  colour changes with the palette). A transparent terminal looks fine in the HTML
 *  renderer but the GPU renderer composites it as black boxes behind the text. */
/** How the terminal pane is painted:
 *   clear  fully transparent; on a light window the text switches to dark ink so the
 *          terminal simply sits on the page, on a dark window it stays light text
 *   glass  a translucent, blurred dark pane
 *   solid  an opaque dark pane
 *  Transparency needs the HTML renderer; the GPU renderer always draws solid. */
export const termLook = () => (prefs.gpu === true || prefs.termLook === 'solid' || (!prefs.termLook && prefs.termGlass === false) ? 'solid' : 'clear');

export function cssRgb(value, fallback) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(value).trim());
  if (!m) return fallback;
  const n = parseInt(m[1], 16);
  return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
}

export function syncTermBackground() {
  const cs = getComputedStyle(document.documentElement);
  const bg = cs.getPropertyValue('--term-bg').trim() || '#15171d';
  const panel = cs.getPropertyValue('--panel').trim() || '#ffffff';
  const look = termLook();
  const lightInk = look === 'clear' && resolvedTheme() === 'light';
  // The channels of a transparent background still tell the contrast fixer what the text sits on.
  TERM_THEMES.dark.background = look === 'solid' ? bg : `rgba(${look === 'clear' ? cssRgb(bg, '21, 23, 29') : '0, 0, 0'}, 0)`;
  TERM_THEMES.dark.cursorAccent = bg;
  TERM_THEMES.light = lightInk
    ? { ...TERM_LIGHT, background: `rgba(${cssRgb(panel, '255, 255, 255')}, 0)`, cursorAccent: panel }
    : TERM_THEMES.dark;
  const root = document.documentElement.dataset;
  root.termGlass = look === 'clear' ? 'clear' : 'off';
}

export { SCROLLBACK_CHOICES };
export const scrollbackLines = (): number => pickScrollback(prefs.termScrollback);

/** One configuration for every terminal in the app. */
export function termOptions(extra = {}) {
  syncTermBackground();
  return {
    fontFamily: (TERM_FONTS[prefs.termFont] || TERM_FONTS.jetbrains).stack,
    fontSize: prefs.fontSize,
    fontWeight: '400',
    fontWeightBold: '600',
    lineHeight: TERM_LINES[prefs.termLine] || TERM_LINES.comfortable,
    letterSpacing: 0,
    cursorStyle: prefs.termCursor || 'bar',
    cursorWidth: 2,
    cursorBlink: prefs.termBlink !== false,
    cursorInactiveStyle: 'outline',
    // Lifts any colour a CLI picks that would be hard to read on the pane.
    minimumContrastRatio: 4.5,
    drawBoldTextInBrightColors: false,
    rescaleOverlappingGlyphs: true,
    smoothScrollDuration: 70,
    allowProposedApi: true,
    allowTransparency: termLook() !== 'solid',
    theme: TERM_THEMES[resolvedTheme()],
    scrollback: scrollbackLines(),
    ...extra
  };
}

/** Open a path printed in terminal output in the explorer's file view. */
export async function openTerminalPath(raw) {
  const path = raw.replace(/:\d+(?::\d+)?$/, '').replaceAll('\\', '/');
  const s = active();
  const base = ((s && s.cwd) || (space() && space().path) || '').replaceAll('\\', '/').replace(/\/$/, '');
  const abs = /^[A-Za-z]:\//.test(path) || path.startsWith('/') ? path : `${base}/${path.replace(/^\.\//, '')}`;
  try {
    await invoke('read_file', { path: abs });
  } catch {
    return toast(`Couldn’t open ${path}`, 'error');
  }
  // Open first: opening the explorer resets it to the file list.
  setExplorerOpen(true);
  state.explorer.view = 'file';
  state.explorer.file = abs;
  renderExplorer();
}

/** Build a terminal inside `host` with every add-on it needs. */
export function createTerminal(host, extra?) {
  const term = new Terminal(termOptions(extra));
  const fit = new FitAddon.FitAddon();
  term.loadAddon(fit);
  try {
    term.loadAddon(new WebLinksAddon.WebLinksAddon((_e, uri) => (T.opener ? T.opener.openUrl(uri) : window.open(uri))));
  } catch {
    /* optional add-on */
  }
  // File paths in the output (src/app.js:42, C:\proj\a.rs) open in the explorer.
  term.registerLinkProvider({
    provideLinks(y, cb) {
      const line = term.buffer.active.getLine(y - 1);
      if (!line) return cb(undefined);
      const text = line.translateToString(true);
      const re = /(?:[A-Za-z]:[\\/]|\.{0,2}[\\/])?(?:[\w.@-]+[\\/])*[\w.@-]+\.[A-Za-z][A-Za-z0-9]{0,5}(?::\d+(?::\d+)?)?/g;
      const links = [];
      for (let m; (m = re.exec(text)); ) {
        const raw = m[0];
        if (/^\d+\.\d+/.test(raw) || /^(?:https?|www)/i.test(raw) || !/[\\/]/.test(raw)) continue;
        if (text[m.index - 1] === '/' || text[m.index - 1] === '@') continue;
        links.push({
          range: { start: { x: m.index + 1, y }, end: { x: m.index + raw.length + 1, y } },
          text: raw,
          activate: () => openTerminalPath(raw)
        });
      }
      cb(links.length ? links : undefined);
    }
  });
  try {
    // Correct widths for emoji, CJK and box-drawing so TUIs line up.
    term.loadAddon(new Unicode11Addon.Unicode11Addon());
    term.unicode.activeVersion = '11';
  } catch {
    /* optional add-on */
  }
  term.open(host);
  // Our Ctrl+Alt shortcuts must never be swallowed by the terminal.
  wireTerminalInput(term, host);
  return { term, fit };
}

/** Optional GPU (WebGL) rendering. Browsers cap live GPU contexts, so only the tab
 *  you are looking at gets one. */
export function setGpu(s, on) {
  if (on && !s.gl && typeof WebglAddon !== 'undefined' && prefs.gpu === true) {
    try {
      const gl = new WebglAddon.WebglAddon();
      gl.onContextLoss(() => {
        gl.dispose();
        if (s.gl === gl) s.gl = null;
      });
      s.term.loadAddon(gl);
      s.gl = gl;
    } catch {
      s.gl = null;
    }
  } else if (!on && s.gl) {
    try {
      s.gl.dispose();
    } catch {
      /* already gone */
    }
    s.gl = null;
  }
}
export function syncGpu() {
  for (const s of state.sessions) setGpu(s, s.id === state.activeId);
}

/** Push the font, spacing and cursor preferences into every open terminal. */
export function applyTermPrefs() {
  const o = termOptions();
  for (const s of state.sessions) {
    for (const k of ['fontFamily', 'fontSize', 'lineHeight', 'cursorStyle', 'cursorBlink', 'allowTransparency', 'scrollback']) s.term.options[k] = o[k];
    s.term.options.theme = { ...o.theme, cursor: s.term.options.theme && s.term.options.theme.cursor };
  }
  requestAnimationFrame(() => state.sessions.forEach(fitSession));
}

/** A web font that finishes loading after a terminal measured its cells leaves
 *  the grid misaligned; nudge each terminal to measure again. */
export function remeasureTerminals() {
  for (const s of state.sessions) {
    const f = s.term.options.fontFamily;
    s.term.options.fontFamily = `${f}, monospace`;
    s.term.options.fontFamily = f;
  }
  requestAnimationFrame(() => state.sessions.forEach(fitSession));
}

export const systemDark = matchMedia('(prefers-color-scheme: dark)');
export const resolvedTheme = () => (prefs.theme === 'system' ? (systemDark.matches ? 'dark' : 'light') : prefs.theme);

/** Palettes are either light or dark. The Light / Dark / Match system switch is a mode, and a
 *  palette from the other mode would leave light text on a white window (or the reverse), so
 *  the matching palette is used instead. The saved choice is kept and returns with its mode. */
export const PALETTES = ['hermes', 'hermes-black', 'hermes-light'];
export function effectivePalette() {
  const p = PALETTES.includes(prefs.palette) ? prefs.palette : 'hermes';
  const t = resolvedTheme();
  if (t === 'light') return 'hermes-light';
  return p === 'hermes-light' ? 'hermes' : p;
}

export function applyTheme() {
  const t = resolvedTheme();
  document.documentElement.dataset.theme = t;
  document.documentElement.dataset.palette = effectivePalette();
  document.documentElement.dataset.layout = 'calm';
  syncTermBackground();
  for (const s of state.sessions) s.term.options.theme = TERM_THEMES[t];
  document.querySelectorAll('[data-theme-opt]').forEach((b) => {
    const on = b.dataset.themeOpt === prefs.theme;
    b.classList.toggle('on', on);
    b.setAttribute('aria-checked', String(on));
  });
}

/** Lets a feature module wrap or replace `applyTheme` (ES imports are read-only). */
export function __set_applyTheme(value) {
  // @ts-expect-error A function declaration can be reassigned at run time; this is how a feature wraps a core function.
  applyTheme = value;
  return value;
}
