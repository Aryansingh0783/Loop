import { agent, emit, invoke, prefs, savePrefs } from '../app';
/** Put one message into a CLI's input box and submit it.
 *
 *  Terminal UIs (Codex, Claude Code, OpenCode) treat fast typed characters as
 *  a paste and swallow the Enter that follows, so a message needed a second
 *  manual Enter. When the CLI enabled bracketed paste we send the text as a
 *  real paste (one atomic insert), wait for the UI to take it, then press
 *  Enter. Without bracketed paste we type the text on one line instead.
 *  Per-agent overrides live in agents.json under "submit". */
/** How many times `text` appears as your message in the CLI's own log (when the chat reads one). */
function logged(s, text) {
  const t = String(text).trim();
  return s.chat ? s.chat.events.filter((e) => e.kind === 'user' && e.text.trim() === t).length : 0;
}

/** Local-model runners whose prompt line keeps the message echoed after Enter. */
const LINE_REPLS = new Set(['ollama', 'ollama-cloud', 'gguf', 'lmstudio']);

/** `shown` is what the chat records as your message when more than `text` is sent (web results). */
export function sendText(s, text, shown?, opts?) {
  if (!s.ptyId) return Promise.resolve(false);
  const loggedBefore = logged(s, shown || text);
  emit('sent', s, shown || text, opts);
  const cfg = (agent(s.agentId) || {}).submit || {};
  const bracketed = Boolean(s.term.modes && s.term.modes.bracketedPasteMode);
  const usePaste = cfg.paste === 'always' || (cfg.paste !== 'never' && bracketed);
  // Longer messages take the UI longer to lay out before it will accept Enter.
  const delay = Number.isFinite(cfg.delayMs) ? cfg.delayMs : Math.min(900, 220 + Math.floor(text.length / 12));
  const ptyId = s.ptyId;
  const out = (data) => invoke('send_input', { id: ptyId, data }).catch(() => {});
  if (usePaste) out(`\x1b[200~${text.replace(/\r?\n/g, '\r')}\x1b[201~`);
  else out(text.replace(/\r?\n/g, ' '));
  return new Promise((resolve) => {
    setTimeout(async () => {
      // The tab may have been restarted or closed while we waited.
      if (s.ptyId !== ptyId) return resolve(false);
      await out('\r');
      resolve(true);
      // A CLI that is still loading (a resumed conversation, a slow start) can drop that Enter
      // and leave the message sitting in its input box. Check, and press Enter again if so.
      // "Working" can't tell us: a CLI with text in its box redraws its blinking cursor
      // constantly. Instead, if the same text is still sitting in the box on two checks a second
      // apart, the Enter was lost; press it again (at most twice).
      // Not for the local-model REPLs (ollama run, llama-cli, lms chat): they echo your message on
      // the prompt line and leave it there while the model thinks, which looks exactly like a lost
      // Enter, and an extra Enter there opens a multi-line "..." input that swallows what comes next.
      if (LINE_REPLS.has(s.agentId)) return;
      const head = text.replace(/\s+/g, ' ').trim().slice(0, 24);
      let presses = 0;
      let seen = 0;
      for (let t = 0; t < 30 && head && presses < 2; t++) {
        await sleep(1000);
        if (s.ptyId !== ptyId) return;
        // It reached the CLI's own conversation log: done.
        if (logged(s, text) > loggedBefore) return;
        if (!stillInInput(s, head)) {
          seen = 0;
          if (t > 3) return; // it went through
          continue;
        }
        if (++seen < 2) continue;
        await out('\r');
        presses++;
        seen = 0;
        await sleep(1500);
      }
    }, usePaste ? delay : Math.max(120, delay));
  });
}

/** Is `head` still on the CLI's input line (the last few rows, after its prompt sign)? */
function stillInInput(s, head) {
  // Only the last prompt line counts: earlier ones are the CLI echoing messages already sent.
  const b = s.term.buffer.active;
  // Start at the last row with text: a CLI that draws its input near the top (Hermes) leaves empty rows below it.
  let last = b.length - 1;
  while (last > 0 && !(b.getLine(last)?.translateToString(true).trim())) last--;
  for (let i = last; i >= Math.max(0, last - 8); i--) {
    const line = b.getLine(i);
    if (!line) continue;
    const raw = line.translateToString(true);
    const t = raw.replace(/\s+/g, ' ');
    // A prompt sign ("> text") or the left edge of a boxed input ("│  text", "┃  text").
    const boxed = /^\s*[│┃║]\s+(\S.*)$/.exec(t);
    const at = boxed ? t.length - boxed[1].length - 2 : t.search(/[>❯›] /);
    if (at < 0) continue;
    if (boxed) {
      // a boxed line only counts when it is the input: the lowest box on the screen
      if (!boxed[1].startsWith(head)) continue;
      let below = false;
      for (let j = i + 1; j < b.length && j <= i + 3; j++) {
        const nx = b.getLine(j);
        if (nx && /^\s*[╰└╹▀]/.test(nx.translateToString(true))) below = true;
      }
      if (!below) continue;
      const col = raw.indexOf(head.slice(0, 8));
      const cell = col >= 0 ? line.getCell(col) : null;
      return !(cell && cell.isDim());
    }
    if (!t.slice(at + 2).trimStart().startsWith(head)) return false;
    // Claude Code shows a dimmed suggestion of your next prompt in the same box; that is not
    // typed text, and Enter must never be pressed for it.
    const col = raw.indexOf(head.slice(0, 8));
    const cell = col >= 0 ? line.getCell(col) : null;
    return !(cell && cell.isDim());
  }
  return false;
}

export function pushHistory(text) {
  const t = text.trim();
  if (!t) return;
  prefs.history = [t, ...prefs.history.filter((h) => h !== t)].slice(0, 100);
  savePrefs();
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Paste each image path on its own so the CLI recognises it as an image. */
export async function pasteImagePaths(s, paths) {
  if (!paths.length || !(s.term.modes && s.term.modes.bracketedPasteMode)) return;
  for (const p of paths) {
    await invoke('send_input', { id: s.ptyId, data: `\x1b[200~${p}\x1b[201~` }).catch(() => {});
    await sleep(150);
  }
}
