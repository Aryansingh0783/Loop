/* ------------------------------------------------------------ preferences */

export const PREFS_KEY = 'ezcli.v2';
const DEFAULT_PREFS = {
  theme: 'dark',
  palette: 'hermes',
  accent: 'hermes',
  calm: true,
  termFont: 'jetbrains',
  termLine: 'comfortable',
  termCursor: 'bar',
  termBlink: true,
  // Lines of output each terminal keeps to scroll back through. Every line costs memory in every open session, so the
  // default is half of what it was; Settings > Terminal history raises or lowers it.
  termScrollback: 10000,
  // Off by default: the GPU renderer snaps cells to whole pixels, so text can look
  // tighter than the HTML renderer at 100% display scale. Opt-in under Settings.
  gpu: false,
  pinnedSessions: [],
  homeDraft: '',
  fontSize: 13,
  zoom: 1,
  spaces: [],
  activeSpace: null,
  explorerOpen: false,
  explorerWidth: 440,
  explorerTab: 'files',
  agentId: null,
  // First-run detection is informative, not a gate. We persist dismissal too
  // so experienced users are never shown the wizard repeatedly.
  onboarded: false,
  hermesLook: false,
  picks: {},
  openTarget: null,
  closed: [],
  history: [],
  // Parked tabs persisted across restarts. Each entry is enough to relaunch
  // the exact same CLI configuration; the process itself does not survive.
  parked: [],
  // Session counters we can honestly measure (we never call model APIs).
  usage: {},
  // Custom remote MCP servers the user configured themselves (Settings →
  // Connectors), e.g. Klavis AI's Strata or any other MCP endpoint. Empty by
  // default; ezCLI never adds one itself. Each entry is { id, name, url,
  // enabled }. See public/features/connectors.js.
  connectors: [],
  // Build a Graphify graph for every project a session starts in.
  graphAuto: true
};

function loadPrefs() {
  try {
    return { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}
export const prefs = loadPrefs();
// Loop has three looks (Hermes, Black, Light). A window that saved one of the palettes removed in 5.17
// moves to Hermes.
if (!prefs.hermesLook || !['hermes', 'hermes-black', 'hermes-light'].includes(prefs.palette)) {
  prefs.hermesLook = true;
  {
    prefs.theme = 'dark';
    prefs.palette = 'hermes';
    prefs.accent = 'hermes';
  }
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* storage unavailable */ }
}
let saveTimer = 0;
export function savePrefs() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch {
      /* storage unavailable; preferences just won't persist */
    }
  }, 150);
}

// Migrate the old single-Strata-field prefs (pre-connectors-list) into one
// connector entry, once, and persist immediately so the stale `strataUrl`
// key in localStorage can't re-trigger this on a later load (e.g. after the
// user deliberately clears the connectors list down to empty).
if (typeof prefs.strataUrl === 'string') {
  if (prefs.strataUrl.trim() && !(prefs.connectors || []).length) {
    prefs.connectors = [{ id: `c${Date.now().toString(36)}`, name: 'Strata', url: prefs.strataUrl.trim(), enabled: true }];
  }
  delete prefs.strataUrl;
  savePrefs();
}
